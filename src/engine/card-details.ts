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
import { offerTerms, withOfferDays } from './offers.ts'
import { addDays, inEffect } from './periods.ts'
import {
  currencyLabel,
  currencyName,
  listed,
  num,
  possessive,
  shortDate,
  YOUR_SAVED_VALUE,
} from './text.ts'
import { currencyValuation } from './valuation.ts'
import { headlineRates } from './wallet-summary.ts'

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

export type CardDetails = {
  earning: string[] // its rates now, best first, as the wallet list says them
  feeWorth: FeeCheckAnswer | null // null without an annual fee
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
  } = {},
): CardDetails[] | null {
  if (ids.length > DETAILED_UP_TO) return null
  const valuations = saved?.valuations ?? {}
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
    const basis =
      options.feeWorth === false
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
