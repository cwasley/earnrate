import {
  NO_OFFER_HISTORY,
  noPublishedOffer,
  NO_RECENT_CHANGES,
  type CardDetails,
} from '../engine/card-details.ts'
import { closedText } from '../engine/closed.ts'
import { effectiveMemberships, membershipName } from '../engine/memberships.ts'
import { WORTH_TITLE } from '../engine/offer-worth-text.ts'
import { choiceLabel } from '../engine/wallet-summary.ts'
import { issuerName } from './card-text.ts'
import { merchantName, pickName } from '../engine/rule-text.ts'
import {
  choiceName,
  foreignFeeText,
  idsLine,
  listed,
  lowerFirst,
  money,
  NETWORK_NAMES,
  optionList,
} from '../engine/text.ts'
import {
  activationList,
  anniversaryText,
  type CardInfo,
  type SetupNote,
} from '../engine/setup.ts'
import type { Catalog } from '../schema/catalog.ts'

// A card's `accountTerms` beside its other answers, less the line its "is it
// worth it?" says already; undefined when that's all there was.
export function termsBeside(
  card: Pick<CardInfo, 'accountTerms'>,
  details: Pick<CardDetails, 'worth'> | null | undefined,
): string | undefined {
  const said = details?.worth?.sideLine
  const rest =
    said === undefined
      ? card.accountTerms
      : card.accountTerms?.replace(said, '').trim()
  return rest === '' ? undefined : rest
}

// `saved` has the wallet's memberships, which its picks count as
// cardDetails counts them in its rates.
export function formatCardInfo(
  catalog: Catalog,
  card: CardInfo & { matched?: string },
  details: CardDetails | null = null,
  saved: { memberships: readonly string[]; today: string } | null = null,
): string {
  const fee =
    card.annualFee === null
      ? ', annual fee not on file'
      : card.annualFee === 0
        ? ', no annual fee'
        : `, ${money(card.annualFee)} a year${card.firstYearFee === null ? '' : `, ${card.firstYearFee === 0 ? 'waived' : money(card.firstYearFee)} the first year`}`
  const full = catalog.cards.find((k) => k.id === card.id)
  const issuer = full ? issuerName(catalog, full.issuer) : 'the bank'
  const closed = full ? closedText(catalog, full) : null
  const terms = termsBeside(card, details)
  const needs = [
    ...(details && details.earning.length > 0
      ? [`earns: ${details.earning.join('; ')}`]
      : []),
    ...(details?.pointValue ? [`point value: ${details.pointValue}`] : []),
    ...(card.ratesNote === null
      ? []
      : [`about these rates: ${card.ratesNote}`]),
    ...card.choices.map((c) => {
      const named = (ids: string[]) =>
        optionList(
          ids.map((o) => (full ? pickName(catalog, full, c.id, o) : o)),
        )
      const one = c.pick === 1 ? 'one' : String(c.pick)
      const label =
        full && saved
          ? choiceLabel(
              catalog,
              full,
              c.id,
              effectiveMemberships(catalog, [...saved.memberships], [full.id]),
              saved.today,
            )
          : choiceName(c.id)
      return c.automatic
        ? `${label}: ${issuer} pays it on the ${one} you spend the most on, and the wallet can save the ${one} you expect. Options: ${named(c.options)}${c.default ? ` (assumed ${named(c.default)})` : ''}`
        : `${label}: pick ${String(c.pick)} of ${named(c.options)}${c.default ? ` (default ${named(c.default)})` : ''}`
    }),
    ...(card.requiresMembership
      ? [
          `needs ${card.requiresMembership.name} (${money(card.requiresMembership.annualFee)} a year)`,
        ]
      : []),
    ...(card.memberships.length > 0
      ? [
          `rates that need a membership: ${card.memberships.map((id) => membershipName(catalog, id)).join(', ')}`,
        ]
      : []),
    ...(card.activation.length > 0
      ? [
          `activate with ${issuer}: ${full ? activationList(catalog, full, card.activation, card.activationOpens) : card.activation.join(', ')}`,
        ]
      : []),
    ...(card.needsAnniversary && full ? [anniversaryText(full, 'its')] : []),
    ...card.milestones.map((m) => `spend bonus: ${m.text}`),
    ...card.introRates.map(
      (i) => `new accounts: ${i.text}; needs the opening date`,
    ),
    ...card.credits.map(
      (c) =>
        `${c.checkout || c.currency !== undefined ? 'credit' : 'statement credit'}: ${c.text}`,
    ),
    ...(terms === undefined ? [] : [terms.replace(/\.$/, '')]),
    ...card.perks.map((p) => `perk: ${p.text}`),
    ...card.freeNights.map((n) => `free night: ${n.text}`),
    ...card.yearlyPoints.map(
      (y) => `yearly points: ${y.text}, with nothing to enroll in`,
    ),
    ...(card.onlyAt
      ? [
          `works only at ${listed(
            card.onlyAt.map((m) => merchantName(catalog, m)),
            'or',
          )}`,
        ]
      : []),
    foreignFeeText(card.foreignTransactionFee).toLowerCase(),
    ...(details
      ? [
          details.welcomeOffer
            ? `welcome offer (published): ${details.welcomeOffer}`
            : `welcome offer: ${closed ?? noPublishedOffer(issuer)}`,
          `welcome offer history: ${details.offerHigh?.text ?? NO_OFFER_HISTORY}`,
        ]
      : []),
    ...(details?.worth
      ? [`${lowerFirst(WORTH_TITLE)} ${details.worth.text}`]
      : []),
    ...(details?.feeWorth
      ? [`is the fee worth it? ${details.feeWorth.text}`]
      : []),
    ...(details
      ? details.changes.length === 0
        ? [`recent changes: ${NO_RECENT_CHANGES}`]
        : details.changes.map((c) => `recent change: ${c}`)
      : []),
  ]
  const ids = idsLine([
    ...card.choices.map((c) => [`${c.id} options`, c.options] as const),
    ['activations', card.activation],
    [
      'memberships',
      [
        ...(card.requiresMembership ? [card.requiresMembership.id] : []),
        ...card.memberships,
      ],
    ],
    ['spend bonuses', card.milestones.map((m) => m.id)],
    ['credits', card.credits.map((c) => c.id)],
    ['free nights', card.freeNights.map((n) => n.id)],
    ['yearly points', card.yearlyPoints.map((y) => y.id)],
  ])
  return [
    `${card.name} (${card.id})${card.matched === undefined ? '' : `, ${card.matched}`}: ${NETWORK_NAMES[card.network] ?? card.network}${fee}${card.held ? ' [in wallet]' : ''}`,
    ...[...needs, ...(ids === null ? [] : [ids])].map((n) => `    ${n}`),
  ].join('\n')
}

// What a changed card still needs set, then what else is on the to-do list
// for it (credits to enroll in, a bonus to finish), then the ids to set them
// with; empty when there's nothing.
export function formatNotes(notes: SetupNote[], todo: string[] = []): string {
  const list = (items: string[]) => items.map((t) => `- ${t}`).join('\n')
  const ids = idsLine(notes.flatMap((n) => n.ids ?? []))
  return [
    ...(notes.length > 0
      ? [`Still to set:\n${list(notes.map((n) => n.text))}`]
      : []),
    ...(todo.length > 0
      ? [
          `${notes.length > 0 ? 'Also on' : 'Still on'} its to-do list:\n${list(todo)}`,
        ]
      : []),
    ...(ids === null ? [] : [ids]),
  ].join('\n')
}
