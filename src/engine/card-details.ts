import { noteStatesWait, repeatRuleSentence } from './repeat-bonus.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { WalletCardSchema, type Wallet } from '../schema/wallet.ts'
import {
  feeWorthAnswer,
  feeWorthKit,
  TRANSFER_VALUES,
  type FeeWorthAnswer,
} from './fee-worth.ts'
import { feeVerdict } from './fee-verdict.ts'
import {
  changeHeadline,
  changeSeen,
  datedChanges,
  HOLDER_NEWS_DAYS,
  holderNews,
} from './changes.ts'
import { offerHigh, type OfferHigh } from './offer-history.ts'
import { offerTerms } from './offers.ts'
import { addDays, inEffect } from './periods.ts'
import {
  currencyLabel,
  currencyName,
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

export type CardDetails = {
  earning: string[] // its rates now, best first, as the wallet list says them
  feeWorth: FeeWorthAnswer | null // null without an annual fee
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
  return `${offerTerms(o, currencyName(catalog, card.currency))}${o.valid_to === undefined ? '' : `; the offer ends ${shortDate(o.valid_to)}`}.${o.note === undefined ? '' : ` ${o.note}`}${noteStatesWait(card) ? '' : ` ${repeatRuleSentence(catalog, card)}`}`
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

// Rates count the saved memberships (and one the card itself needs); the
// fee math counts the saved point values and what the person says a held
// card's free night is worth to them, and is run again at transfer value
// for points that transfer, as the card page does, unless the wallet sets
// their value. The fee math is the slow part: `feeWorth: false` leaves it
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
  const heldCards = saved?.cards ?? []
  const { feeWorth } = feeWorthKit(catalog, today, valuations, heldCards)
  let transferred: ReturnType<typeof feeWorthKit> | null = null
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
    const worth = options.feeWorth === false ? null : feeWorth(card)
    const cents = TRANSFER_VALUES[card.currency]
    const transfer =
      worth === null ||
      cents === undefined ||
      valuations[card.currency] !== undefined
        ? null
        : {
            worth: (transferred ??= feeWorthKit(
              catalog,
              today,
              { ...valuations, ...TRANSFER_VALUES },
              heldCards,
            )).feeWorth(card),
            cents,
          }
    const verdict =
      worth === null
        ? null
        : feeVerdict(
            catalog,
            worth,
            today,
            valuations,
            saved?.cards.find((c) => c.id === id) ?? null,
          )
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
      feeWorth:
        worth === null || verdict === null
          ? null
          : feeWorthAnswer(
              catalog,
              worth,
              valuations,
              verdict.sentence,
              transfer,
              verdict.headline,
            ),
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
