import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import { offerDeadline } from './bonus.ts'
import { offerHistory, offerRecordedSince } from './offer-history.ts'

type Offer = NonNullable<Card['welcome_offer']>

// The public offer earnrate recorded for a card on a day, by the offer
// history's rules: null when it had none, undefined for a day before the
// record starts (or no day), which earnrate can't answer.
export function recordedOffer(
  catalog: Catalog,
  card: Card,
  day: string,
): Offer | null | undefined {
  const since = offerRecordedSince(catalog, card.id)
  if (since === undefined || !IsoDate.safeParse(day).success || day < since)
    return undefined
  const period = offerHistory(catalog, card, day)?.periods.find(
    (p) => p.from <= day && (p.current || day <= p.to),
  )
  if (period === undefined) return null
  if (period.current) return card.welcome_offer ?? null
  const { points, dollars, spend, months, varies } = period
  return {
    ...(points === null ? {} : { points }),
    ...(dollars === null ? {} : { dollars }),
    spend,
    months,
    ...(varies ? { varies } : {}),
  }
}

// The offer an account opened on `opened` is tracked at, unless the person
// gives their own terms.
export function openingOffer(
  catalog: Catalog,
  card: Card,
  opened: string,
): Offer | undefined {
  const recorded = recordedOffer(catalog, card, opened)
  return recorded === undefined ? card.welcome_offer : (recorded ?? undefined)
}

// The offer whose window stands for `offer`'s. The record keeps a past
// offer's window in whole months only, so the days its bank states come from
// the card's offer now, when that one runs as many months.
export const windowOffer = (card: Card, offer: Offer): Offer =>
  card.welcome_offer?.months === offer.months ? card.welcome_offer : offer

export const openingDeadline = (
  catalog: Catalog,
  card: Card,
  offer: Offer,
  opened: string,
): string | undefined =>
  offerDeadline(
    catalog,
    { id: card.id, welcome_offer: windowOffer(card, offer) },
    opened,
  )
