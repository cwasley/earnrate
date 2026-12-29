import { ifMemberLines } from '../engine/memberships.ts'
import { offerAsOfText } from '../engine/next-card-text.ts'
import {
  offerYearText,
  viewOf,
  type NamedCard,
  type OfferAnswer,
  type ShownOffers,
} from '../engine/offer-answer.ts'
import type { WorthOffer } from '../engine/offer-worth.ts'
import {
  againstText,
  bonusSaid,
  VERDICT_TITLES,
} from '../engine/offer-worth-text.ts'
import { offerTerms, type OfferSummary } from '../engine/offers.ts'
import { spendingLine } from '../engine/spending-range.ts'
import {
  aboutDollars,
  aheadText,
  bonusAloneText,
  capitalize,
  currencyName,
  feeText,
  heldCardText,
  money,
  offerPerksText,
} from '../engine/text.ts'
import type { Catalog } from '../schema/catalog.ts'

// "3 matching cards have", "1 matching card has"
const matching = (n: number) =>
  n === 1 ? '1 matching card has' : `${String(n)} matching cards have`

export function formatOffers(
  a: OfferAnswer,
  shown: ShownOffers,
  catalog: Catalog,
  // `cardsNamed`: the cards held were named for this answer, not saved.
  // `more`: how to see the rest of a group.
  { cardsNamed = false, more = '' } = {},
): string {
  const { worth, named, spending } = a
  const sentences = (parts: (string | null)[]) =>
    parts.filter((p) => p !== null).join(' ')
  const terms = (o: WorthOffer | OfferSummary) =>
    `${offerTerms(o, currencyName(catalog, o.currency))}.`
  const perks = (o: WorthOffer | OfferSummary) =>
    offerPerksText(o.credits, o.freeNights).map((t) => `${capitalize(t)}.`)

  const block = (o: WorthOffer | OfferSummary, head: string): string[] => {
    const worthIt = 'group' in o ? o : null
    const own = viewOf(named, o.cardId) !== null
    const bonus =
      worthIt === null
        ? null
        : bonusSaid(worthIt, {
            counted: worthIt.bonusCounted,
            unlikely: o.ineligible !== null && own,
          })
    const counted = worthIt === null || worthIt.bonusCounted
    return [
      head,
      ...(own && worthIt ? [offerYearText(worthIt, named)] : []),
      sentences([
        terms(o),
        bonus,
        `${capitalize(feeText(o))}.`,
        own ? null : (worthIt?.feeLine ?? null),
        own ? null : (worthIt?.sideLine ?? null),
        ...perks(o),
        o.held ? heldCardText(cardsNamed) : null,
      ]),
      sentences([
        offerAsOfText(o),
        counted
          ? bonusAloneText(
              o.firstYearValue,
              o.firstYearFee,
              o.brandOnly,
              o.plan?.minimumSpend?.irsFee,
            )
          : null,
      ]),
      ...[
        o.offerHigh?.text ?? null,
        worthIt?.refused === null || worthIt === null ? o.ineligible : null,
        o.eligibilityNote,
        o.note,
      ].filter((l) => l !== null),
    ].map((line, i) => (i === 0 ? line : `    ${line}`))
  }
  const beside = (o: WorthOffer | OfferSummary) =>
    'group' in o
      ? offerYearText(o, null)
      : o.ineligible !== null
        ? 'likely not eligible'
        : aheadText(o.firstYearValue, 'the first year', true)
  const placeOf = (i: number) => `${String(i + 1).padStart(2)}. `
  const ranked = (offers: (WorthOffer | OfferSummary)[]) => {
    const width = Math.max(...offers.map((o) => o.cardName.length))
    return offers.flatMap((o, i) =>
      block(o, `${placeOf(i)}${o.cardName.padEnd(width)}  ${beside(o)}`),
    )
  }
  const inOrder = (cards: NamedCard[]) =>
    cards.flatMap(({ cardId, cardName, view, why }, i) => {
      const head = `${placeOf(i)}${cardName}`
      const o = shown.offers.find((x) => x.cardId === cardId)
      if (o !== undefined && why === null)
        return block(o, view === null ? `${head}  ${beside(o)}` : head)
      return [
        head,
        `    ${view?.sentence ?? why ?? heldCardText(cardsNamed)} No published offer on file.`,
      ]
    })
  const members = ifMemberLines(
    catalog,
    shown.membersOnly.map((o) => ({
      membership: o.membership,
      text: `${o.cardName} is worth ${aboutDollars(o.plan.twoYears)} over the first two years${o.membershipFee > 0 ? `, counting its ${money(o.membershipFee)} a year` : ''}`,
    })),
  )
  // Why comes first: these are never picks.
  const ruledOut = (title: string, offers: WorthOffer[]) =>
    offers.length === 0
      ? []
      : [
          '',
          `${title}:`,
          ...offers.map(
            (o) =>
              `  ${o.cardName}: ${sentences([
                o.refused?.text ?? o.ineligible,
                o.group === null ? null : offerYearText(o, null),
              ])}`,
          ),
        ]
  const group = (id: 'keep' | 'bonus') =>
    shown[id].length === 0
      ? []
      : [
          '',
          `${VERDICT_TITLES[id]}:`,
          ...ranked(shown[id]),
          ...(shown.more[id] > 0
            ? [`  + ${String(shown.more[id])} more${more}`]
            : []),
        ]

  const noOffer = named === null ? worth.withoutOffer : []
  const lines: string[] = []
  if (named === null) {
    if (
      [
        worth.keep,
        worth.bonus,
        worth.leftOut,
        worth.unlikely,
        worth.held,
      ].every((l) => l.length === 0)
    )
      return `${[`No published welcome offers match.${noOffer.length > 0 ? ` ${matching(noOffer.length)} none on file.` : ''}`, ...members].join('\n')}\n`
    const beside = againstText(worth.against) ?? 'with no card yet'
    lines.push(
      `${spendingLine(spending)}, ${beside}:`,
      ...(worth.none === null
        ? []
        : ['', `${worth.none.title}. ${worth.none.line}`]),
      ...group('keep'),
      ...group('bonus'),
      ...ruledOut('Likely no bonus', shown.noBonus),
      ...ruledOut(VERDICT_TITLES.unlikely, shown.unlikely),
      ...(shown.held.length === 0 ? [] : ['', ...ranked(shown.held)]),
    )
  } else {
    lines.push(...inOrder(named))
  }
  if (members.length > 0) lines.push('', ...members)
  if (noOffer.length > 0)
    lines.push('', `${matching(noOffer.length)} no published offer on file.`)
  lines.push('', ...worth.notes)
  return `${lines.join('\n').replace(/^\n+/, '')}\n`
}
