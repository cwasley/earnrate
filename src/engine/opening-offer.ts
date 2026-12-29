import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate } from '../schema/common.ts'
import type { OfferDays } from '../schema/perks.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { addMonths, bonusTerms, offerDays, sameOffer } from './bonus.ts'
import {
  offerHistory,
  offerRecordedSince,
  type OfferPeriod,
} from './offer-history.ts'
import { addDays } from './periods.ts'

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

// The days in `offer`'s window. The record keeps a past offer's window in
// whole months only, so with no offer_days entry of its own, the days its
// bank states come from the card's offer now, when that one runs as many
// months.
export const openingDays = (
  catalog: Catalog,
  card: Card,
  offer: Offer,
): number | undefined =>
  offerDays(catalog, card.id, offer) ??
  (card.welcome_offer?.months === offer.months
    ? offerDays(catalog, card.id, card.welcome_offer)
    : undefined)

export const openingDeadline = (
  catalog: Catalog,
  card: Card,
  offer: Offer,
  opened: string,
): string => {
  const days = openingDays(catalog, card, offer)
  return days === undefined
    ? addMonths(opened, offer.months)
    : addDays(opened, days)
}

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

// The offers earnrate knows of, the one on the opening day first.
const publishedOffers = (
  catalog: Catalog,
  card: Card,
  opened: string,
  today: string,
): Offer[] =>
  [
    openingOffer(catalog, card, opened),
    card.welcome_offer,
    ...(offerHistory(catalog, card, today)?.periods ?? []).map(offerOf),
  ].filter((o) => o !== undefined)

// The offer_days entry of the offer a tracked bonus with no minimum waits
// for a first purchase on; undefined when its offer is paid on approval. It
// goes by the bonus's own terms, not `ended`, since the app keeps offer_days
// from its bundle but downloads offers. Terms that match no known offer, on a
// card that has had a first-purchase one, wait too: met is never a guess.
export function firstPurchaseOffer(
  catalog: Catalog,
  card: Card,
  bonus: Bonus,
): OfferDays | undefined {
  const { spend, by } = bonusTerms(catalog, card, bonus)
  if (spend !== 0) return undefined
  const entries = (catalog.perks?.offer_days ?? [])
    .filter((d) => d.card === card.id && d.offer.spend === 0)
    .sort((a, b) => Number(a.ended ?? false) - Number(b.ended ?? false))
  if (entries.length === 0) return undefined
  const { opened, points, dollars } = bonus
  const sameReward = (o: Pick<Offer, 'points' | 'dollars'>) =>
    (points === undefined && dollars === undefined) ||
    (o.points === points && o.dollars === dollars)
  const own = entries.filter((d) => sameReward(d.offer))
  const exact = own.find((d) => by === addDays(opened, d.days))
  if (exact) return exact
  const published = publishedOffers(catalog, card, opened, opened).find(
    (o) => o.spend === 0 && sameReward(o),
  )
  if (!published) return own[0] ?? entries[0]
  const now = card.welcome_offer
  const current = now !== undefined && sameOffer(now, published)
  return entries.find(
    (d) => sameOffer(d.offer, published) && !(current && d.ended),
  )
}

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
  return publishedOffers(catalog, card, bonus.opened, today).find((o) =>
    savedAtOffer(catalog, card, o, held),
  )
}
