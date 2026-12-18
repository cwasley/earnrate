// Watching a card's public welcome offer in the iPhone app: what the phone
// keeps for each watched card (and nowhere else), and whether a new card
// data release brings news worth a notification. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { bonusDollars } from './bonus.ts'
import { offerHigh, periodTerms } from './offer-history.ts'
import { withOfferDays } from './offers.ts'
import { inEffect } from './periods.ts'
import { roundCents, shortCardName } from './text.ts'
import { currencyValuation } from './valuation.ts'

export type WatchedOffer = {
  id: string // card id
  // The public offer at the last look, at earnrate's default point value,
  // and its terms; both null when the card had none.
  value: number | null
  terms: string | null
  notified: string | null // the terms last notified about
}

export type OfferNews = {
  cardId: string
  title: string
  body: string
}

export const WATCH_OFFER = {
  label: 'Tell me when this offer goes up',
  note: 'Checked on this phone whenever the app gets new card data. Which offers you watch stays on this phone.',
}

type Live = { value: number; terms: string; card: Card }

function live(catalog: Catalog, card: Card, today: string): Live | null {
  const o = card.welcome_offer
  if (!o || !inEffect(o, today)) return null
  const cents = currencyValuation(
    catalog,
    { valuations: {} },
    card.currency,
  ).centsPerUnit
  return {
    value: roundCents(bonusDollars(card, cents, o.points, o.dollars) ?? 0),
    terms: [
      o.points ?? '',
      o.dollars ?? '',
      o.spend,
      o.months,
      o.varies === true,
    ]
      .map(String)
      .join('|'),
    card,
  }
}

// A card can be watched while it has a public offer and takes applications.
export const watchable = (card: Card, today: string) =>
  card.applications_closed === undefined &&
  card.welcome_offer !== undefined &&
  inEffect(card.welcome_offer, today)

export function watchOffer(
  catalog: Catalog,
  card: Card,
  today: string,
): WatchedOffer {
  const now = live(catalog, card, today)
  return {
    id: card.id,
    value: now?.value ?? null,
    terms: now?.terms ?? null,
    notified: null,
  }
}

// Each watched card's offer against the last look: news when it's worth
// more than it was (or is back after none), or when it changed to the
// highest earnrate has recorded; never twice for the same terms. The
// returned watches replace the ones kept.
export function offerNews(
  catalog: Catalog,
  watched: WatchedOffer[],
  today: string,
): { news: OfferNews[]; watched: WatchedOffer[] } {
  const news: OfferNews[] = []
  const next = watched.map((w): WatchedOffer => {
    const card = catalog.cards.find((c) => c.id === w.id)
    if (!card) return w
    const now = live(catalog, card, today)
    if (now === null) return { ...w, value: null, terms: null }
    const high = offerHigh(catalog, card, today)
    const atHigh =
      high !== null && high.isCurrent && !high.only && w.terms !== now.terms
    const up = w.value === null || now.value > w.value + 0.005
    const tell = (up || atHigh) && w.notified !== now.terms
    if (tell) news.push(newsText(catalog, now, atHigh, w.value === null))
    return {
      id: w.id,
      value: now.value,
      terms: now.terms,
      notified: tell ? now.terms : w.notified,
    }
  })
  return { news, watched: next }
}

function newsText(
  catalog: Catalog,
  now: Live,
  atHigh: boolean,
  again: boolean,
): OfferNews {
  const o = now.card.welcome_offer
  const short = shortCardName(now.card.name)
  const terms =
    o === undefined
      ? ''
      : periodTerms(
          catalog,
          now.card,
          withOfferDays(catalog, now.card.id, {
            points: o.points ?? null,
            dollars: o.dollars ?? null,
            spend: o.spend,
            months: o.months,
            varies: o.varies === true,
          }),
        )
  return {
    cardId: now.card.id,
    title: short,
    body: atHigh
      ? `Its public offer is now ${terms}, the highest earnrate has recorded.`
      : again
        ? `It has a public offer again: ${terms}.`
        : `Its public offer went up: ${terms}.`,
  }
}
