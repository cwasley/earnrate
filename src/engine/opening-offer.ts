import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { bonusTerms, offerDeadline } from './bonus.ts'
import {
  offerHistory,
  offerRecordedSince,
  type OfferPeriod,
} from './offer-history.ts'

type Offer = NonNullable<Card['welcome_offer']>

// The public offer earnrate recorded for a card on a day, by the offer
// history's rules: null when it had none, undefined for a day before the
// record starts (or no day), which earnrate can't answer.
function recordedOffer(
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
  return period.current ? (card.welcome_offer ?? null) : offerOf(period)
}

const offerOf = ({
  points,
  dollars,
  spend,
  months,
  varies,
}: OfferPeriod): Offer => ({
  ...(points === null ? {} : { points }),
  ...(dollars === null ? {} : { dollars }),
  spend,
  months,
  ...(varies ? { varies } : {}),
})

// The offer an account opened on `opened` is tracked at, unless the person
// gives their own terms. Approval can come days after applying, so an account
// opened once the card file's offer has ended still gets that offer.
export function openingOffer(
  catalog: Catalog,
  card: Card,
  opened: string,
): Offer | undefined {
  const own = card.welcome_offer
  const recorded = recordedOffer(catalog, card, opened)
  if (recorded === undefined) return own
  if (recorded !== null) return recorded
  return own?.valid_to !== undefined && own.valid_to < opened ? own : undefined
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

type Bonus = NonNullable<WalletCard['bonus']>

// Whether a saved bonus holds exactly what tracking `offer` from its opening
// date fills in.
export const savedAtOffer = (
  catalog: Catalog,
  card: Card,
  offer: Offer,
  bonus: Bonus,
): boolean =>
  bonus.spend === offer.spend &&
  bonus.points === offer.points &&
  bonus.dollars === offer.dollars &&
  bonus.statement_credit !== true &&
  bonus.by === openingDeadline(catalog, card, offer, bonus.opened)

// The published offer a saved bonus's terms come from, its opening day's
// first; undefined when they're no offer earnrate knows of. A term the bonus
// doesn't hold is the current offer's, as bonusStatus counts it.
export function savedOffer(
  catalog: Catalog,
  card: Card,
  bonus: Bonus,
  today: string,
): Offer | undefined {
  const own = card.welcome_offer
  const noReward = bonus.points === undefined && bonus.dollars === undefined
  const held = {
    ...bonus,
    ...bonusTerms(catalog, card, bonus),
    ...(noReward ? { points: own?.points, dollars: own?.dollars } : {}),
  }
  return [
    openingOffer(catalog, card, bonus.opened),
    own,
    ...(offerHistory(catalog, card, today)?.periods ?? []).map(offerOf),
  ].find((o) => o !== undefined && savedAtOffer(catalog, card, o, held))
}
