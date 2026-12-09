// Next cards and Best setups, in the words earnrate.dev's Best setups tab and
// the iPhone app's Next card tab both show. Node-free.
import type { Catalog } from '../schema/catalog.ts'
import type { CardFilters, Picks } from './explore.ts'
import { pickName } from './rule-text.ts'
import type { Simulation } from './simulate.ts'
import {
  CREDITS_APART,
  categoryPhrase,
  listed,
  shortDate,
  wholeDollars,
  words,
} from './text.ts'
import { OFFERS_MAY_DIFFER } from './offers.ts'

// Which cards an answer compares.
export const REWARD_KINDS: { id: CardFilters['kind']; label: string }[] = [
  { id: 'any', label: 'Cash back and points' },
  { id: 'cash', label: 'Cash back only' },
  { id: 'points', label: 'Points and miles only' },
]
export const NO_FEE_FILTER = 'No annual fee'
export const BUSINESS_FILTER = 'Business cards instead'
export const SKIP_ISSUERS = 'Banks to leave out'

export const spendingBasisText = (typical: boolean, monthly: number) =>
  typical
    ? `On typical U.S. spending, about ${wholeDollars(monthly)} a month.`
    : `On your spending, ${wholeDollars(monthly)} a month.`

// A dollar figure that adds to something: "+$1,050", or "Costs $40".
export const signedDollars = (n: number) =>
  Math.round(n) < 0
    ? `Costs ${wholeDollars(-Math.round(n))}`
    : `${n > 0 ? '+' : ''}${wholeDollars(n)}`

// A year's figure under a row, never with a minus: "$893 year one",
// "costs $7 year two".
const yearFigure = (n: number, year: string) =>
  Math.round(n) < 0
    ? `costs ${wholeDollars(-Math.round(n))} ${year}`
    : `${wholeDollars(n)} ${year}`

// ---------------------------------------------------------------------------
// A new card: what each would add over its first two years.

export const NEXT_CARD_LEAD = {
  yours: 'What each card would add to yours over its first two years.',
  every: 'What each card would earn over its first two years.',
}
export const TWO_YEARS_LEAD =
  "With each card's welcome bonus, if the minimum spend fits, less its fees."
export const NO_OFFER_AHEAD =
  "No card's first two years would add more than its fees cost."
export const TWO_YEARS_PER = '/2 yrs'
// What a card would add before its fee, under its row: "$40 more back a
// year before its fee.", or in words when it rounds to nothing.
export const beforeFeeText = (extra: number) =>
  Math.round(extra) < 1
    ? 'It earns no more than your cards before its fee.'
    : `${wholeDollars(extra)} more back a year before its fee.`
export const yearOneText = (n: number) => yearFigure(n, 'year one')
export const yearTwoText = (n: number) => yearFigure(n, 'year two')
// Both years under a row, one figure when they round the same ("costs
// $866 a year"), or year one alone when year two adds nothing.
export const yearTexts = (yearOne: number, yearTwo: number): string[] =>
  Math.round(yearOne) === Math.round(yearTwo)
    ? [yearFigure(yearTwo, 'a year')]
    : Math.round(yearTwo) === 0
      ? [yearOneText(yearOne)]
      : [yearOneText(yearOne), yearTwoText(yearTwo)]
export const HOW_RANKED = 'How this is worked out'

type OfferDates = {
  validTo: string | null
  lastVerified: string
  checked?: string | undefined
  checkedBy?: string | undefined
}

// The day a source check last saw the offer on the issuer's page, when it
// did after the review (OfferSummary.checked, hosted server and site only).
const seenOn = (o: OfferDates): string | null =>
  o.checked !== undefined &&
  o.checkedBy !== undefined &&
  o.checkedBy !== 'review'
    ? o.checked
    : null

// "Offer ends Dec 31, 2026. Public offer as of Nov 18, 2026.", or after a
// check "… Public offer seen on the issuer's page Dec 4, 2026."
export const offerAsOfText = (o: OfferDates) => {
  const seen = seenOn(o)
  return `${o.validTo ? `Offer ends ${shortDate(o.validTo)}. ` : ''}${seen === null ? `Public offer as of ${shortDate(o.lastVerified)}` : `Public offer seen on the bank's page ${shortDate(seen)}`}.`
}

// The same, short, under a row's offer: "Offer as of Nov 18, 2026, ends
// Dec 31", or "Offer seen Dec 4, 2026, ends Dec 31".
export const offerAsOfShortText = (o: OfferDates) => {
  const seen = seenOn(o)
  return `${seen === null ? `Offer as of ${shortDate(o.lastVerified)}` : `Offer seen ${shortDate(seen)}`}${o.validTo ? `, ends ${shortDate(o.validTo)}` : ''}`
}

// Cards an issuer counts together for its repeat-bonus rule share one note,
// under the first of them; the others point to it.
export const sameRuleText = (name: string) =>
  `Same bonus rule as the ${name}, above.`

// "With a membership: Sam's Club Mastercard +$36, Costco Anywhere Visa +$29
// a year": cards that need one the wallet doesn't have, in one line.
export const withMembershipText = (items: string[], per: string) =>
  `With a membership: ${items.join(', ')} ${per}.`

export const showMoreText = (n: number) => `Show ${String(n)} more`

// ---------------------------------------------------------------------------
// Best setups: every card alone and in pairs.

export const BEST_SETUPS = 'Best setups'
export const BEST_SETUPS_WORKING = 'Comparing every card and pair'
export const BEST_SETUPS_LEAD =
  'Every card alone, and the best pairs, on a year of typical spending.'
export const BEST_SETUPS_LEAD_YOURS =
  'Every card alone, and the best pairs, on a year of your spending.'
export const SINGLE_CARD = 'Single card'
export const TWO_CARDS = 'Two cards'
export const PER_YEAR = '/yr'
export const HOW_CALCULATED = 'How this is worked out'
export const BONUS_UNLIKELY = 'bonus unlikely'
export const BONUS_OUT_OF_REACH = 'bonus out of reach'
export const BONUS_UNSURE = 'bonus may not apply'
export const SEE_CARD_DETAILS = 'See card details'
export const ADD_TO_MY_WALLET = 'Add to my wallet'

export const firstYearText = (n: number) => yearFigure(n, 'first year')

// A card's annual fee on a row: "$95/yr", "$0, then $95/yr" when the first
// year's is different, "No annual fee".
export function shortFeeText(card: {
  annual_fee?: number | undefined
  first_year_fee?: number | undefined
}): string {
  const fee = card.annual_fee
  if (fee === undefined) return 'Fee not on file'
  if (fee === 0) return NO_FEE_FILTER
  const first = card.first_year_fee
  const year = `${wholeDollars(fee)}${PER_YEAR}`
  return first === undefined || first === fee
    ? year
    : `${wholeDollars(first)}, then ${year}`
}
export const tiesText = (n: number) =>
  `${String(n)} more ${n === 1 ? 'ties' : 'tie'}`
export const feesText = (n: number) => `${wholeDollars(n)} in fees`
export const backBeforeFeeText = (n: number) =>
  `${wholeDollars(n)} back a year before the fee.`
export const backBeforeFeesText = (n: number) =>
  `${wholeDollars(n)} back a year before fees.`
export const welcomeOfferText = (terms: string) => `Welcome offer: ${terms}.`
export const noPairBeatsText = (name: string) =>
  `No pair beats the ${name} alone.`
export const sameResultText = (names: string[]) =>
  `Same result with ${listed(names, 'or')} instead.`

export const HOW_SETUPS = [
  'Rewards minus annual fees over the next 12 months, with caps filling and resetting as they would. Each card uses its best category picks, with any bonus activations done.',
  `Welcome offers pay once, so they don't change the order. A card's first-year figure adds its public offer if this spending, all on that card, reaches the minimum in time, and uses the first year's fee. Pairs leave offers out. ${OFFERS_MAY_DIFFER}`,
  CREDITS_APART,
]

// "Picks: grocery stores and gas stations".
export function picksText(
  catalog: Catalog,
  cardId: string,
  picks: Picks,
): string | null {
  const card = catalog.cards.find((c) => c.id === cardId)
  const all = Object.entries(picks).flatMap(([choice, options]) =>
    options.map((o) => (card ? pickName(catalog, card, choice, o) : words(o))),
  )
  return all.length === 0 ? null : `Picks: ${listed(all)}`
}

const OTHER = (catalog: Catalog) =>
  catalog.categories.find((c) => c.id === 'other')?.name

// Category names read mid-sentence in lower case; store names keep theirs.
function phrase(catalog: Catalog, label: string): string {
  const category = catalog.categories.find((c) => c.name === label)
  return category ? categoryPhrase(catalog, category.id) : label
}

// Each card in a setup with the spending lines it takes, "Everything else"
// last.
export function splitParts(
  catalog: Catalog,
  sim: Simulation,
): { id: string; covers: string }[] {
  const other = OTHER(catalog)
  const byCard = new Map<string, string[]>()
  for (const line of sim.lines) {
    const first = line.cards[0]
    if (first !== undefined)
      byCard.set(first, [...(byCard.get(first) ?? []), line.label])
  }
  return [...byCard].map(([id, labels]) => ({
    id,
    covers: listed(
      [...labels]
        .sort((a, b) => Number(a === other) - Number(b === other))
        .map((l) => phrase(catalog, l)),
    ),
  }))
}

// The pair's cards with what each covers; the one that takes "Everything
// else" covers the rest.
export function pairParts(
  catalog: Catalog,
  sim: Simulation,
): { id: string; covers: string }[] {
  const other = OTHER(catalog)
  const byCard = new Map<string, string[]>()
  for (const line of sim.lines) {
    const first = line.cards[0]
    if (first !== undefined)
      byCard.set(first, [...(byCard.get(first) ?? []), line.label])
  }
  return [...byCard]
    .map(([id, labels]) => ({
      id,
      covers:
        other !== undefined && labels.includes(other)
          ? 'the rest'
          : listed(labels.map((l) => phrase(catalog, l))),
    }))
    .sort(
      (a, b) =>
        Number(a.covers === 'the rest') - Number(b.covers === 'the rest'),
    )
}

// "Amex Gold for dining and groceries; Double Cash for the rest".
export const pairSplitText = (
  parts: { id: string; covers: string }[],
  shortName: (id: string) => string,
) => parts.map((p) => `${shortName(p.id)} for ${p.covers}`).join('; ')
