// "Is this card worth it for me?" in words, for Next card and card pages on
// every surface. No headline is a minus. Node-free.
import { ABOUT_EVEN_DOLLARS } from './compare.ts'
import { signedDollars } from './next-card-text.ts'
import { TYPICAL_SPEND_NOTE } from './simulate.ts'
import {
  spendingLead,
  spendingLine,
  type FoodLine,
  type SpendingSummary,
} from './spending-range.ts'
import {
  irsCardFees,
  itsBonusAfterFeeText,
  listed,
  pct,
  wholeDollars,
} from './text.ts'

// What a card is worth to someone who gets it.
export type WorthMerit = 'keep' | 'bonus' | 'even' | 'credits' | 'not'
// `unlikely`: the bank likely won't open it for this person, whatever it's
// worth.
export type WorthVerdict = WorthMerit | 'unlikely'

// What a card is counted next to: the person's cards, a no-fee card at
// `fee_baseline`'s rate, or no card at all.
export type WorthAgainst =
  | { kind: 'cards' }
  | { kind: 'baseline'; rate: number } // percent
  | { kind: 'nothing' }

export const VERDICT_TITLES: Record<WorthVerdict, string> = {
  keep: 'Worth keeping',
  bonus: 'Just for the bonus',
  even: 'About even',
  credits: 'Only if you use its credits',
  not: 'Not worth it for you',
  unlikely: 'Likely not eligible',
}

// In place of "About even" when the gain is all in year one.
export const FIRST_YEAR_TITLE = 'Good for the first year'

export const WORTH_TITLE = 'Is it worth it for you?'
export const NO_CARD_YET = "I don't have a credit card"
export const ASK_FOR_LINK = 'Know someone who has it? Ask for their link.'
export const WORTH_EARNS = 'Earns'
export const WORTH_FEES = 'Fees'
export const WORTH_NO_FEE = 'No fee'
export const YEAR_ONE = 'Year one'
export const EACH_YEAR_AFTER = 'Each year after'
export const WORTH_CREDITS = "Credits you'd use"
export const NO_NEW_CARD = "You don't need a new card"
export const NONE_KEEP = 'None of these is worth keeping'
export const BONUS_NOT_COUNTED =
  "That may be more than you spend, so it isn't counted."
export const BONUS_LEAVES_OUT_TAXES =
  "Taxes don't count toward it, so it isn't counted."
export const BONUS_UNLIKELY =
  "The bank likely won't give you its bonus, so it isn't counted."
export const CREDITS_NOT_COUNTED =
  "Statement credits and free nights aren't counted."
export const CREDITS_TICKED =
  'Counts only the statement credits and free nights you ticked.'
// The same for a card with Bilt Cash, which is no statement credit.
export const ANY_CREDITS_NOT_COUNTED = "Credits and free nights aren't counted."
export const ANY_CREDITS_TICKED =
  'Counts only the credits and free nights you ticked.'

const FOOD_WORDS: Record<FoodLine, string> = {
  Groceries: 'groceries',
  Dining: 'restaurants',
}

// "With few groceries and restaurants, it may not cover its fee."
export const fewFoodText = (few: readonly FoodLine[]) =>
  `With few ${listed(few.map((f) => FOOD_WORDS[f]))}, it may not cover its fee.`

// `needs`: membershipText's "a Robinhood Gold membership ($50 a year)".
export const membershipCounted = (needs: string) =>
  `Needs ${needs}, counted as a fee.`

// Beside the amount.
export const againstText = (a: WorthAgainst): string | null =>
  a.kind === 'cards'
    ? 'next to your cards'
    : a.kind === 'baseline'
      ? `next to a no-fee ${pct(a.rate)} card`
      : null

const short = (n: number) => Math.round(n) <= -ABOUT_EVEN_DOLLARS
const ahead = (n: number) => Math.round(n) >= ABOUT_EVEN_DOLLARS

// Under an offer: "Then +$93 a year", "Then $136 short a year".
export const thenText = (keep: boolean, yearTwo: number): string =>
  short(yearTwo)
    ? `Then ${wholeDollars(-yearTwo)} short a year`
    : !ahead(yearTwo)
      ? 'Then about even'
      : keep
        ? `Then ${signedDollars(yearTwo)} a year`
        : 'Then may not cover its fee'

// The same beside "Each year after": "+$93", "$136 short", "About even".
export const afterText = (yearTwo: number): string =>
  short(yearTwo)
    ? `${wholeDollars(-yearTwo)} short`
    : ahead(yearTwo)
      ? signedDollars(yearTwo)
      : 'About even'

type Months = { from: number; to: number }

// "That's 3 to 6 months of your spending."
export const bonusTimeText = (months: Months) =>
  months.from === months.to
    ? `About ${monthsText(months)}.`
    : `That's ${monthsText(months)}.`

// In its place where the minimum takes federal taxes that cost a fee: those
// are paid a few times a year, so no number of months would be true.
export const bonusAfterFeeText = (irsFee: number) =>
  `Counted after ${irsCardFees(irsFee)}.`

// For a bonus that takes federal taxes whose card fee is more than it's worth.
export const bonusBelowFeeText = (irsFee: number) =>
  belowFee('Reaching it', irsFee)
const belowFee = (what: string, irsFee: number) =>
  `${what} would cost ${irsCardFees(irsFee)}, more than it's worth, so it isn't counted.`

const monthsText = ({ from, to }: Months) =>
  `${from === to ? '' : `${String(from)} to `}${String(to)} month${to === 1 ? '' : 's'} of your spending`

// The same with the offer's terms on another line. `months`: null when it
// may take more than the person spends.
export const itsBonusText = (b: {
  counted: boolean
  months: Months | null
  irsFee?: number
  taxesLeftOut?: true
}) =>
  b.irsFee !== undefined
    ? b.counted
      ? itsBonusAfterFeeText(b.irsFee)
      : belowFee('Its bonus', b.irsFee)
    : b.months === null
      ? b.taxesLeftOut
        ? "Taxes don't count toward its bonus, so it isn't counted."
        : "Its bonus may take more than you spend, so it isn't counted."
      : `Its bonus takes ${b.months.from === b.months.to ? 'about ' : ''}${monthsText(b.months)}.`

// What to say of a bonus beside its offer: how long it takes gives way to
// the line about the card's fee, and why it isn't counted never does. Null
// when the bank likely won't give it, which the answer says already.
export const bonusSaid = (
  lines: { bonusLine: string | null; feeLine: string | null },
  bonus: { counted: boolean; unlikely: boolean },
): string | null =>
  bonus.unlikely || (bonus.counted && lines.feeLine !== null)
    ? null
    : lines.bonusLine

// Under "You don't need a new card". `sure`: false when the amount doesn't
// hold across the person's range.
export function bestYearText(
  yearTwo: number,
  sure: boolean,
  against: WorthAgainst,
): string {
  const to =
    against.kind === 'cards'
      ? ' to yours'
      : against.kind === 'baseline'
        ? ` to a no-fee ${pct(against.rate)} card`
        : ''
  return Math.round(yearTwo) < 1
    ? `None would add anything${to} after its fee.`
    : `The best one ${sure ? 'would' : 'might'} add about ${wholeDollars(yearTwo)} a year${to}.`
}

// `dollars`: how far it falls short. `more`: some are ticked already.
export const creditsNeededText = (dollars: number, more: boolean) =>
  `You'd need about ${wholeDollars(dollars)} ${more ? 'more' : 'of them'} over two years.`

// Under "Not worth it for you", and "Only if you use its credits" once it
// isn't short.
export const notWorthText = (twoYears: number) =>
  Math.round(twoYears) < 0
    ? `About ${wholeDollars(-twoYears)} short over two years.`
    : Math.round(twoYears) === 0
      ? 'Adds nothing over two years.'
      : `Adds about ${wholeDollars(twoYears)} over two years.`

// Under "About even" when the amount above it doesn't hold at one end of the
// person's range: "Closer to $2,000 a month, it's about even."
export function rangeEndText(monthly: number, twoYears: number): string {
  const lead = `Closer to ${wholeDollars(monthly)} a month, it's`
  return short(twoYears)
    ? `${lead} ${wholeDollars(-twoYears)} short.`
    : `${lead} about even.`
}

// The same when only the years after the first don't hold there.
export const yearEndText = (monthly: number, yearTwo: number) =>
  `Closer to ${wholeDollars(monthly)} a month, each year after is ${short(yearTwo) ? `${wholeDollars(-yearTwo)} short` : 'about even'}.`

// "None of $2,794/yr", "3 of 11 · $900/yr", or "1 of 3 · $130 over two years"
// when the two years differ.
export const creditsSummary = (
  picked: number,
  pickedYearly: number,
  pickedTwoYears: number,
  count: number,
  yearly: number,
) =>
  picked === 0
    ? `None of ${wholeDollars(yearly)}/yr`
    : `${String(picked)} of ${String(count)} · ${
        Math.round(pickedTwoYears) === Math.round(pickedYearly * 2)
          ? `${wholeDollars(pickedYearly)}/yr`
          : `${wholeDollars(pickedTwoYears)} over two years`
      }`

const month = (n: number) => `${wholeDollars(n)} a month`

export const keepMeansText = (s: SpendingSummary) =>
  `Worth keeping means it adds ${wholeDollars(ABOUT_EVEN_DOLLARS)} or more a year after the first${
    s.range === null
      ? ''
      : `, and covers its fee at ${wholeDollars(s.low.monthly)} and at ${month(s.top.monthly)}`
  }.`

export const spendingCountedText = (s: SpendingSummary) =>
  s.kind === 'yours'
    ? `Counts your ${month(s.middle.monthly)}.`
    : `Counts about ${month(s.middle.monthly)}, split like a typical U.S. household's.`

// The spending a year's simulation assumed; null for exact amounts.
export const spendingNote = (s: SpendingSummary): string | null =>
  s.kind === 'yours'
    ? null
    : s.kind === 'typical'
      ? TYPICAL_SPEND_NOTE
      : `${spendingLine(s)}. ${spendingCountedText(s)}`

// "How this is worked out", but for the line about credits.
export function howWorthText(
  s: SpendingSummary,
  against: WorthAgainst,
): string[] {
  return [
    spendingCountedText(s),
    `The amount is two years: what a card ${
      against.kind === 'cards'
        ? 'adds to yours'
        : against.kind === 'baseline'
          ? `adds to a no-fee ${pct(against.rate)} card`
          : 'earns'
    }, plus its bonus, minus its fees.`,
    `A bonus counts only if ${month(s.low.monthly)} reaches it, with everything on the new card. Better rates you'd give up on other cards to do that aren't counted.`,
    keepMeansText(s),
  ]
}

const inYear = (n: number, when: string) =>
  Math.round(n) < 0
    ? `costs ${wholeDollars(-n)} ${when}`
    : `${wholeDollars(n)} ${when}`

// The answer in words, for chats and the command line.
export function worthSentence(p: {
  merit: WorthMerit
  title: string // the merit's: "Worth keeping"
  name: string // "Amex Blue Cash Preferred"
  spending: SpendingSummary
  against: WorthAgainst
  twoYears: number
  yearOne: number
  yearTwo: number
  needed: number | null // dollars of credits it's short over two years
  ticked: boolean // some credits are counted already
  // Where the amount doesn't hold, or fewFoodText.
  detail: string | null
  bonusUnlikely: boolean
  // The bank likely won't open the card at all: said first, as the verdict.
  refused: string | null
  membership: string | null // the line naming one it needs
  side?: string | undefined // `sideLine`
}): string {
  const unlikely = p.refused === null && p.bonusUnlikely
  const last =
    (unlikely ? ` ${BONUS_UNLIKELY}` : '') +
    (p.side === undefined ? '' : ` ${p.side}`) +
    (p.membership === null ? '' : ` ${p.membership}`)
  const lead = `${
    p.refused === null
      ? `${p.title}.`
      : `${VERDICT_TITLES.unlikely}. ${p.refused}`
  } ${spendingLead(p.spending)}, `
  const beside = againstText(p.against)
  const next = beside === null ? '' : ` ${beside}`
  if (p.needed !== null)
    return `${lead}the ${p.name} pays off${next} only if you'd use about ${wholeDollars(p.needed)} ${p.ticked ? 'more ' : ''}of its credits over two years.${last}`
  if (p.merit === 'credits' || p.merit === 'not')
    return `${lead}the ${p.name} ${
      Math.round(p.twoYears) < 0
        ? `comes out about ${wholeDollars(-p.twoYears)} short${next} over two years`
        : Math.round(p.twoYears) === 0
          ? `adds nothing${next} over two years`
          : `adds only about ${wholeDollars(p.twoYears)}${next} over two years`
    }.${last}`
  const after = afterText(p.yearTwo)
  return `${lead}the ${p.name} comes out about ${wholeDollars(p.twoYears)} ahead${next} over two years: ${inYear(p.yearOne, 'in year one')}, then ${
    after === 'About even' ? 'about even' : after.replace('+', '')
  } each year after.${p.detail === null ? '' : ` ${p.detail}`}${last}`
}
