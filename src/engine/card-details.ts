import { noteStatesWait, repeatRuleSentence } from './repeat-bonus.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { WalletCardSchema, type Wallet } from '../schema/wallet.ts'
import {
  feeCheckBasis,
  feeCheckView,
  type FeeCheckKind,
  type FeeCheckView,
} from './fee-check.ts'
import {
  changeHeadline,
  changeSeen,
  datedChanges,
  HOLDER_NEWS_DAYS,
  holderNews,
} from './changes.ts'
import { offerHigh, type OfferHigh } from './offer-history.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthRuns,
  type CardWorthBasis,
  type CardWorthView,
} from './offer-worth.ts'
import { bonusSaid, CREDITS_NOT_COUNTED } from './offer-worth-text.ts'
import {
  historyOf,
  offerShortTerms,
  offerTerms,
  withOfferDays,
} from './offers.ts'
import { addDays, inEffect } from './periods.ts'
import {
  currencyLabel,
  currencyName,
  listed,
  lowerFirst,
  num,
  possessive,
  shortDate,
  wholeDollars,
  YOUR_SAVED_VALUE,
} from './text.ts'
import type { CardInfo } from './setup.ts'
import { membershipText } from './memberships.ts'
import { currencyValuation } from './valuation.ts'
import { headlineRates } from './wallet-summary.ts'
import { EMPTY_WALLET } from './transient.ts'
import type { SpendingAmounts } from './spending-range.ts'

// A search weighs each card's fee only when it finds this many cards or
// fewer: the fee math simulates a year of spending at many amounts.
export const DETAILED_UP_TO = 3

// The cards a search details, in its order: all of them up to
// DETAILED_UP_TO, or else the card the query names, when there is one.
export function searchDetailIds(search: {
  cards: { id: string }[]
  named: boolean
}): string[] {
  const ids = search.cards.map((c) => c.id)
  return ids.length > DETAILED_UP_TO && search.named ? ids.slice(0, 1) : ids
}

// Why credits named with a search can't be counted, or null: each has to be
// on a card it weighs that the person doesn't have.
export function wouldUseProblem(
  cards: Pick<CardInfo, 'id' | 'held' | 'credits' | 'freeNights'>[],
  detailed: string[],
  ids: readonly string[],
): string | null {
  const weighed =
    detailed.length > DETAILED_UP_TO
      ? []
      : cards.filter((c) => !c.held && detailed.includes(c.id))
  const known = weighed.flatMap((c) =>
    [...c.credits, ...c.freeNights].map((x) => x.id),
  )
  const unknown = ids.filter((id) => !known.includes(id))
  if (unknown.length === 0) return null
  if (weighed.length === 0)
    return "Credits you'd use count only for a card you don't have, found by name."
  return `${listed(unknown.map((id) => `"${id}"`))} ${unknown.length === 1 ? "isn't a credit or free night" : "aren't credits or free nights"} on ${listed(
    weighed.map((c) => c.id),
    'or',
  )}.${known.length === 0 ? '' : ` Known: ${[...new Set(known)].join(', ')}.`}`
}

export const DETAILS_LEFT_OUT = `To see a card's earning rates and whether its annual fee is worth it, search for it by name: those show when a search finds ${String(DETAILED_UP_TO)} cards or fewer.`

// What a detailed search says when there's nothing to show.
export const noPublishedOffer = (issuer: string) =>
  `there's no published welcome offer on ${possessive(issuer)} pages right now`
export const NO_OFFER_HISTORY = "earnrate hasn't recorded a public offer for it"
export const NO_RECENT_CHANGES = `none in the last ${String(HOLDER_NEWS_DAYS)} days`

// "Is the fee worth it?" as the card page's section answers it, with no
// dropdown open: what covers the fee, how far ahead or short that leaves it
// and the perks named but not counted, then the same in a sentence with
// what it counts.
export type FeeCheckAnswer = {
  annualFee: number // whole dollars, a membership it needs included
  headline: string // "Covers $95 of its $229 fee"
  result: string // "$136 ahead", "$134 short", "About even"
  kind: FeeCheckKind
  // Cents a point would have to be worth to cover the fee, for a points
  // card that comes up short at earnrate's value.
  pointValueToCover: number | null
  notCounted: { shown: string[]; more: string[] } | null
  text: string
}

// "Is it worth it for you?" as the card page answers it for a card the
// person doesn't have: two years beside their cards, or beside a no-fee card
// with none saved.
export type CardWorthAnswer = Pick<
  CardWorthView,
  | 'verdict'
  | 'title'
  | 'amount'
  | 'twoYears'
  | 'yearOne'
  | 'yearAfter'
  | 'bonusLine'
  | 'feeLine'
  | 'refusedLine'
  | 'notes'
> & {
  // Its credits and free nights with a dollar value over the two years.
  credits: { id: string; name: string; twoYears: number; counted: boolean }[]
  text: string
}

export type CardDetails = {
  earning: string[] // its rates now, best first, as the wallet list says them
  // Null without an annual fee, or when `worth` answers.
  feeWorth: FeeCheckAnswer | null
  // Only when asked for, for a card the person doesn't have and can get.
  worth: CardWorthAnswer | null
  // The issuer's changes and earnrate's corrections in the last
  // HOLDER_NEWS_DAYS, newest first, as the to-do list points to them.
  changes: string[]
  // The published welcome offer, with its end date and fine print.
  welcomeOffer: string | null
  // The highest public offer earnrate has recorded for the card.
  offerHigh: OfferHigh | null
  // "Amex Membership Rewards (MR) at 1¢ (earnrate's default)" for a points
  // card when asked for `valued`, which also gives each rate its % back.
  pointValue: string | null
}

function welcomeOfferText(catalog: Catalog, card: Card, today: string) {
  const o = card.welcome_offer
  if (!o || !inEffect(o, today)) return null
  return `${offerTerms(withOfferDays(catalog, card.id, o), currencyName(catalog, card.currency))}${o.valid_to === undefined ? '' : `; the offer ends ${shortDate(o.valid_to)}`}.${o.note === undefined ? '' : ` ${o.note}`}${noteStatesWait(card) ? '' : ` ${repeatRuleSentence(catalog, card)}`}`
}

function recentChanges(
  catalog: Catalog,
  card: Card,
  today: string,
  addresses: boolean,
) {
  const id = card.id
  const issuer =
    catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer
  const from = addDays(today, -HOLDER_NEWS_DAYS)
  return datedChanges(catalog.changes ?? [])
    .filter(
      (d) =>
        holderNews(d.change) &&
        d.change.cards?.includes(id) === true &&
        d.date <= today &&
        changeSeen(d) >= from,
    )
    .sort((a, b) => changeSeen(b).localeCompare(changeSeen(a)))
    .map((d) =>
      d.change.cause === 'correction'
        ? `${shortDate(d.date)}, earnrate corrected its own data (${issuer} didn't change anything): ${d.change.summary ?? ''}`
        : `${shortDate(changeSeen(d))}, ${issuer} changed it: ${changeHeadline(catalog, d.change)}${!addresses ? '.' : d.change.source === undefined ? '' : ` (${d.change.source})`}`,
    )
}

// "Not counted: Seat upgrades (Extra Legroom), Priority boarding and 1
// more."
function notCountedText(n: { shown: string[]; more: string[] }): string {
  const shown = n.shown.map((line) =>
    line.replace(/^([^:]+): (.+)$/, '$1 ($2)'),
  )
  const more = n.more.length === 0 ? [] : [`${String(n.more.length)} more`]
  if (shown.length === 0) return ''
  return `Not counted: ${listed([...shown, ...more])}.`
}

// The section as an answer gives it: the sentence, then what it counts.
export function feeCheckAnswer(view: FeeCheckView): FeeCheckAnswer {
  return {
    annualFee: view.fee,
    headline: view.headline,
    result: view.zero?.note ?? view.result,
    kind: view.kind,
    pointValueToCover: view.pointValue,
    notCounted: view.notCounted,
    text: [
      view.sentence,
      view.ifMarked ?? '',
      view.breakEven === null ? '' : `${view.breakEven}.`,
      view.notCounted === null ? '' : notCountedText(view.notCounted),
      ...view.said,
    ]
      .filter((t) => t !== '')
      .join(' '),
  }
}

// "Needs a Robinhood Gold membership ($50 a year), not counted here."
const membershipNeed = (catalog: Catalog, id: string) =>
  `Needs ${membershipText(catalog, id)}${
    (catalog.memberships.find((m) => m.id === id)?.annual_fee ?? 0) > 0
      ? ', not counted here'
      : ''
  }.`

// The answer in words, what its bonus takes or why it isn't counted, and
// which credits are.
export function cardWorthAnswer(
  catalog: Catalog,
  card: Card,
  basis: CardWorthBasis,
  picked: readonly string[],
): CardWorthAnswer {
  const view = cardWorthView(basis, picked)
  const tiles = view.credits?.tiles ?? []
  const counted = tiles.filter((t) => t.picked)
  const { ineligible, eligibilityNote } = basis.eligibility
  const offer = card.welcome_offer
  const bonus = basis.bonus === null ? null : bonusSaid(view, basis.bonus)
  const text = [
    view.sentence,
    // The sentence says a refusal of its own.
    ...(ineligible === null || view.refusedLine !== null ? [] : [ineligible]),
    ...(bonus === null || offer === undefined
      ? []
      : [
          `Its bonus: ${offerShortTerms(withOfferDays(catalog, card.id, offer), currencyName(catalog, card.currency))}. ${bonus}`,
        ]),
    ...(eligibilityNote === null ? [] : [eligibilityNote]),
    ...(basis.membership === null
      ? []
      : [membershipNeed(catalog, basis.membership)]),
    ...(counted.length > 0
      ? [
          `Counts these over two years: ${listed(counted.map((t) => `${t.name} ${wholeDollars(t.twoYears)}${t.needs === null ? '' : ` (${lowerFirst(t.needs)})`}`))}. No other credits or free nights.`,
        ]
      : tiles.length > 0
        ? [CREDITS_NOT_COUNTED]
        : []),
  ].join(' ')
  return {
    verdict: view.verdict,
    title: view.title,
    amount: view.amount,
    twoYears: view.twoYears,
    yearOne: view.yearOne,
    yearAfter: view.yearAfter,
    bonusLine: view.bonusLine,
    feeLine: view.feeLine,
    refusedLine: view.refusedLine,
    notes: view.notes,
    credits: tiles.map((t) => ({
      id: t.id,
      name: t.name,
      twoYears: t.twoYears,
      counted: t.picked,
    })),
    text,
  }
}

// One set of runs for every card asked about. Null for a card held, closed
// to applicants, or with no fee on file.
function worthAnswers(
  catalog: Catalog,
  saved: Wallet | null,
  today: string,
  {
    spending,
    credits,
  }: { spending: SpendingAmounts; credits: readonly string[] },
) {
  const wallet = saved ?? EMPTY_WALLET
  const history = wallet.cards.length > 0 ? null : historyOf(wallet)
  let runs: ReturnType<typeof worthRuns> | null = null
  return (card: Card): CardWorthAnswer | null => {
    if (card.annual_fee === undefined) return null
    runs ??= worthRuns(catalog, wallet, spending, today)
    const basis = cardWorthBasis(catalog, wallet, card.id, today, spending, {
      history,
      runs,
    })
    return basis === null
      ? null
      : cardWorthAnswer(catalog, card, basis, credits)
  }
}

// Rates count the saved memberships (and one the card itself needs); the
// fee section counts the saved cards, point values and credits marked used,
// as the card page's does. It's the slow part: `feeWorth: false` leaves it
// out, for a page that shows it once it's worked out.
export function cardDetails(
  catalog: Catalog,
  ids: string[],
  saved: Wallet | null,
  today: string,
  // `sourceAddresses: false` for a screen with no room for a bare address.
  options: {
    feeWorth?: boolean
    valued?: boolean
    sourceAddresses?: boolean
    // Answers `worth` in place of `feeWorth` for a card not held, counting
    // the credits and free nights named.
    worth?: { spending: SpendingAmounts; credits: readonly string[] }
  } = {},
): CardDetails[] | null {
  if (ids.length > DETAILED_UP_TO) return null
  const valuations = saved?.valuations ?? {}
  const worthOf =
    options.worth && worthAnswers(catalog, saved, today, options.worth)
  return ids.map((id) => {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(`unknown card '${id}'`)
    const held =
      saved?.cards.find((c) => c.id === id) ?? WalletCardSchema.parse({ id })
    const wallet: Wallet = {
      valuations,
      memberships: saved?.memberships ?? [],
      cards: [held],
    }
    const worth = worthOf?.(card) ?? null
    const basis =
      options.feeWorth === false || worth !== null
        ? null
        : feeCheckBasis(catalog, card, today, { wallet: saved })
    const view = basis === null ? null : feeCheckView(basis)
    const value =
      options.valued === true && card.currency !== 'cash'
        ? currencyValuation(catalog, wallet, card.currency)
        : null
    return {
      earning: headlineRates(
        catalog,
        wallet,
        card,
        held,
        card.currency,
        today,
        value?.centsPerUnit ?? null,
      ),
      feeWorth: view === null ? null : feeCheckAnswer(view),
      worth,
      changes: recentChanges(
        catalog,
        card,
        today,
        options.sourceAddresses ?? true,
      ),
      welcomeOffer: welcomeOfferText(catalog, card, today),
      offerHigh: offerHigh(catalog, card, today),
      pointValue:
        value === null
          ? null
          : `${currencyLabel(catalog, card.currency)} at ${num(value.centsPerUnit)}¢ (${valuations[card.currency] === undefined ? "earnrate's default" : YOUR_SAVED_VALUE})`,
    }
  })
}
