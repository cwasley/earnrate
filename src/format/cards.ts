import {
  NO_OFFER_HISTORY,
  NO_PUBLISHED_OFFER,
  NO_RECENT_CHANGES,
  type CardDetails,
} from '../engine/card-details.ts'
import { membershipName } from '../engine/memberships.ts'
import { pickName } from '../engine/rule-text.ts'
import { foreignFeeText, money, NETWORK_NAMES } from '../engine/text.ts'
import {
  activationList,
  anniversaryText,
  type CardInfo,
  type SetupNote,
} from '../engine/setup.ts'
import type { Catalog } from '../schema/catalog.ts'

export function formatCardInfo(
  catalog: Catalog,
  card: CardInfo,
  details: CardDetails | null = null,
): string {
  const fee =
    card.annualFee === null
      ? ', annual fee not on file'
      : card.annualFee === 0
        ? ', no annual fee'
        : `, ${money(card.annualFee)} a year${card.firstYearFee === null ? '' : `, ${card.firstYearFee === 0 ? 'waived' : money(card.firstYearFee)} the first year`}`
  const full = catalog.cards.find((k) => k.id === card.id)
  const needs = [
    ...(details && details.earning.length > 0
      ? [`earns: ${details.earning.join('; ')}`]
      : []),
    ...(details?.pointValue ? [`point value: ${details.pointValue}`] : []),
    ...(card.ratesNote === null
      ? []
      : [`about these rates: ${card.ratesNote}`]),
    ...card.choices.map((c) => {
      // Named in words for people, with the id the picks input takes.
      const named = (ids: string[]) =>
        ids
          .map((o) => {
            const name = full ? pickName(catalog, full, c.id, o) : o
            return name === o ? o : `${name} (${o})`
          })
          .join(', ')
      return c.automatic
        ? `${c.id}: the issuer applies it to the ${c.pick === 1 ? 'one' : String(c.pick)} with the most spending; the wallet can set the expected ${c.pick === 1 ? 'one' : String(c.pick)} of ${named(c.options)}${c.default ? ` (assumed ${named(c.default)})` : ''}`
        : `${c.id}: pick ${String(c.pick)} of ${named(c.options)}${c.default ? ` (default ${named(c.default)})` : ''}`
    }),
    ...(card.requiresMembership
      ? [
          `needs ${card.requiresMembership.name} (${money(card.requiresMembership.annualFee)} a year; membership id ${card.requiresMembership.id})`,
        ]
      : []),
    ...(card.memberships.length > 0
      ? [
          `rates that need a membership: ${card.memberships.map((id) => `${membershipName(catalog, id)} (membership id ${id})`).join(', ')}`,
        ]
      : []),
    ...(card.activation.length > 0
      ? [
          `activate with the issuer: ${full ? activationList(catalog, full, card.activation, card.activationOpens) : card.activation.join(', ')}`,
        ]
      : []),
    ...(card.needsAnniversary && full ? [anniversaryText(full, 'its')] : []),
    ...card.milestones.map((m) => `spend bonus: ${m.text} (${m.id})`),
    ...card.introRates.map(
      (i) => `new accounts: ${i.text}; needs the opening date`,
    ),
    ...card.credits.map((c) => `statement credit ${c.id}: ${c.text}`),
    ...card.freeNights.map((n) => `free night ${n.id}: ${n.text}`),
    ...card.yearlyPoints.map(
      (y) => `yearly points ${y.id}: ${y.text}, with nothing to enroll in`,
    ),
    ...(card.onlyAt ? [`works only at ${card.onlyAt.join(', ')}`] : []),
    foreignFeeText(card.foreignTransactionFee).toLowerCase(),
    ...(details
      ? [
          details.welcomeOffer
            ? `welcome offer (published): ${details.welcomeOffer}`
            : `welcome offer: ${NO_PUBLISHED_OFFER}`,
          `welcome offer history: ${details.offerHigh?.text ?? NO_OFFER_HISTORY}`,
        ]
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
  return [
    `${card.id}: ${card.name} (${NETWORK_NAMES[card.network] ?? card.network}${fee})${card.held ? ' [in wallet]' : ''}`,
    ...needs.map((n) => `    ${n}`),
  ].join('\n')
}

// What a changed card still needs set, then what else is on the to-do list
// for it (credits to enroll in, a bonus to finish).
export function formatNotes(notes: SetupNote[], todo: string[] = []): string {
  const set =
    notes.length === 0
      ? `Nothing else to set up for it${todo.length === 0 ? '.' : ', but its to-do list has:'}`
      : `Still to set:\n${notes.map((n) => `- ${n.text}`).join('\n')}`
  if (todo.length === 0) return set
  const items = todo.map((t) => `- ${t}`).join('\n')
  return notes.length === 0
    ? `${set}\n${items}`
    : `${set}\nAlso on its to-do list:\n${items}`
}
