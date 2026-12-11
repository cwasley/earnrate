import {
  listed,
  shortCardName,
  wholeDollars,
  type Voice,
} from '../../src/engine/text.ts'
import {
  assumedPicksText,
  pairBeats,
  reportNotes,
  type BestCards,
  type ReportStart,
} from '../../src/engine/wallet-report.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// What follows the headline figure, which counts only the credits marked
// as used: "a year in rewards, after fees".
export function perYear(
  start: { counted: readonly unknown[] },
  voice: Voice = 'you',
): string {
  if (start.counted.length === 0)
    return ' a\u00a0year in rewards, after\u00a0fees'
  return voice === 'neutral'
    ? ' a\u00a0year in rewards and credits used, after\u00a0fees'
    : ` a\u00a0year in rewards and credits ${voice} use, after\u00a0fees`
}

type Answered = {
  creditChoices?: readonly { choices: readonly { answer: unknown }[] }[]
}

// The "Up to" figure adds the credits not yet answered, so once one is
// answered it's no longer every credit: one marked not used drops out.
const answeredAny = (start: Answered) =>
  (start.creditChoices ?? []).some((c) =>
    c.choices.some((x) => x.answer !== null),
  )

const ifUsed = (voice: Voice, rest: boolean) =>
  voice === 'neutral'
    ? rest
      ? 'if the rest of the credits are\u00a0used'
      : 'if every credit is\u00a0used'
    : rest
      ? 'if you use the rest of your\u00a0credits'
      : 'if you use every\u00a0credit'

// Under the figure while some credits aren't answered: what the cards
// would net with each of those used. "Up to +$3,150 if you use every
// credit", and once one is answered, "if you use the rest of your credits".
export function upToText(
  start: Pick<ReportStart, 'range'> & Answered,
  voice: Voice = 'you',
): string | null {
  if (start.range === null) return null
  const { low, high } = start.range
  const amount = `${low < 0 && high > 0 ? '+' : ''}${wholeDollars(high)}`
  return `Up to ${amount} ${ifUsed(voice, answeredAny(start))}`
}

// The room the "Up to" line keeps from the first credit to the last: its
// longest wording with a wide amount, so the line never changes height.
export const upToRoom = (voice: Voice = 'you') =>
  `Up to +$8,888 ${ifUsed(voice, true)}`

// A figure that can fall below zero, said without a minus: what the cards
// cost. "Costs $1,290"
export function amountText(n: number): string {
  return Math.round(n) < 0 ? `Costs ${wholeDollars(-n)}` : wholeDollars(n)
}

export type Headline = {
  figure: string
  per: string
  upTo: string | null // under the figure, while it leaves credits out
  // What the figure is: the net, the net with every credit used, or the
  // rewards before fees.
  kind: 'net' | 'credits' | 'rewards'
}

// After a figure that counts the credits not yet answered as used.
export const withCreditsPer = (voice: Voice = 'you', rest = false) =>
  ` a\u00a0year ${ifUsed(voice, rest)}, after\u00a0fees`

// What the cards net after fees, never below zero (Collin's call,
// 2026-12-05). Below zero, what they'd net with every credit used; when
// that's below zero too, or there are no credits to use, the year's
// rewards with the fees named.
export function rateHeadline(
  start: Pick<ReportStart, 'net' | 'range'> &
    Answered & {
      counted: readonly unknown[]
      simulation: { annualFees: number; membershipFees: number }
    },
  voice: Voice = 'you',
): Headline {
  if (Math.round(start.net) >= 0)
    return {
      figure: wholeDollars(start.net),
      per: perYear(start, voice),
      upTo: upToText(start, voice),
      kind: 'net',
    }
  const high = start.range?.high ?? null
  if (high !== null && Math.round(high) > 0)
    return {
      figure: `Up to ${wholeDollars(high)}`,
      per: withCreditsPer(voice, answeredAny(start)),
      upTo: null,
      kind: 'credits',
    }
  const fees = start.simulation.annualFees + start.simulation.membershipFees
  const what =
    start.counted.length === 0
      ? 'rewards'
      : voice === 'neutral'
        ? 'rewards and credits used'
        : `rewards and credits ${voice} use`
  return {
    figure: wholeDollars(start.net + fees),
    per: ` a\u00a0year in ${what}, before ${wholeDollars(fees)} in\u00a0fees`,
    upTo: null,
    kind: 'rewards',
  }
}

export type CompareRow = { label: string; value: number | null; mine: boolean }

// The cards rated, the best two, and the best no-fee card with one rate, on
// one scale.
// A value is null while it's being worked out.
export function comparisonRows(
  start: ReportStart,
  best: BestCards | null,
  cardName: (cardId: string) => string,
  voice: Voice = 'you',
): CompareRow[] {
  const top = best === null ? null : pairBeats(best) ? best.pair : best.single
  const cards =
    start.cards.length === 1
      ? cardName(start.cards[0]?.cardId ?? '')
      : voice === 'you'
        ? 'Your cards'
        : 'These cards'
  const beforeCredits = start.range !== null && start.counted.length === 0
  return [
    {
      label: beforeCredits ? `${cards} before credits` : cards,
      value: start.net,
      mine: true,
    },
    {
      label:
        top === null
          ? 'The best two cards'
          : top.cards.length === 2
            ? `Best two: ${top.cards.map((c) => cardName(c.cardId)).join(' + ')}`
            : `Best one: ${cardName(top.cards[0]?.cardId ?? '')}`,
      value: top?.net ?? null,
      mine: false,
    },
    ...(start.flat === null
      ? []
      : [
          {
            label: `${cardName(start.flat.cardId)} alone`,
            value: start.flat.net,
            mine: false,
          },
        ]),
  ]
}

export const countedNote = (voice: Voice = 'you') =>
  voice === 'you'
    ? 'Credits count only in your figure.'
    : 'Credits count only in the first figure.'

// "Counts this quarter's activations as done: Chase Freedom Flex and
// Discover it." The figure does; the score doesn't, so they can differ.
// Only dated rules count: an undated one (Bilt's Lyft linking) is set up
// once, not each quarter.
export function activationsText(
  catalog: Catalog,
  start: Pick<ReportStart, 'cards'>,
  today: string,
): string {
  const names = start.cards.flatMap((c) => {
    const card = catalog.cards.find((x) => x.id === c.cardId)
    const now = card?.rules.some(
      (r) =>
        r.requires?.activation === true &&
        r.valid_from !== undefined &&
        r.valid_to !== undefined &&
        r.valid_from <= today &&
        r.valid_to >= today,
    )
    return card && now ? [shortCardName(card.name)] : []
  })
  return names.length === 0
    ? ''
    : `Counts this quarter's activations as done: ${listed(names)}.`
}

// The page's notes: the report's, with the activations after its picks.
export function rateNotes(
  catalog: Catalog,
  start: ReportStart,
  dataVersion: string,
  voice: Voice,
  today: string,
): string[] {
  const notes = reportNotes(catalog, start, dataVersion, voice)
  const activations = activationsText(catalog, start, today)
  if (activations === '') return notes
  const picks = notes.indexOf(assumedPicksText(catalog, start))
  const at = picks === -1 ? 1 : picks + 1
  return [...notes.slice(0, at), activations, ...notes.slice(at)]
}
