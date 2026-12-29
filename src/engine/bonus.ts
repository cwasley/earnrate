import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { findMerchant } from '../merchants/resolve.ts'
import { categoryMatches } from './evaluate.ts'
import { earnsNothingOn, type Sold } from './gift-cards.ts'
import { firstPurchaseOffer } from './opening-offer.ts'
import { addDays, daysBetween } from './periods.ts'
import { roundCents } from './text.ts'
import type { MerchantResolution } from './types.ts'
import { cardValuation } from './valuation.ts'

export type BonusStatus = {
  cardId: string
  opened: string
  spent: number
  // null when neither the card's published offer nor the wallet says
  spend: number | null
  deadline: string | null
  remaining: number | null
  daysLeft: number | null
  value: number | null // dollars, at the wallet's point values
  // 'met' too once it has posted, however little spending was tracked
  state: 'open' | 'met' | 'expired' | 'incomplete'
}

// "Within 3 months of opening": the same day of the month, three months on,
// or the month's last day when that day doesn't exist (Nov 30 + 3 → Feb 28).
export function addMonths(date: string, months: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number)
  const total = m - 1 + months
  const year = y + Math.floor(total / 12)
  const month = (total % 12) + 1
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const day = Math.min(d, last)
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

// A welcome bonus in dollars at the given point value; null when it has
// neither points nor dollars.
export function bonusDollars(
  card: Card,
  centsPerUnit: number,
  points: number | undefined,
  dollars: number | undefined,
): number | null {
  if (points !== undefined) return (points * centsPerUnit) / 100
  if (dollars === undefined) return null
  // A cash back card's bonus is paid like its rewards, so it pools when they
  // do; a points card's dollar bonus is a statement credit.
  return card.currency === 'cash' ? dollars * centsPerUnit : dollars
}

type OfferKey = {
  points?: number | null | undefined
  dollars?: number | null | undefined
  spend: number
  months: number
}

// The window in days of a card's welcome offer, where its issuer states one
// (data/perks.yaml's offer_days) for this very offer: the app keeps that
// file from its bundle but downloads offers, and a new offer's window may
// differ, so the entry's quotes must still be the loaded card's. The card's
// `months` otherwise. An offer the card no longer has goes by its entry.
export function offerDays(
  catalog: Pick<Catalog, 'perks' | 'cards'>,
  cardId: string,
  offer: OfferKey,
): number | undefined {
  return offerDaysEntry(catalog, cardId, offer)?.days
}

// The stores (merchant ids) the issuer says the qualifying purchase must be
// outside of, for this very offer, as offerDays.
export function offerOutside(
  catalog: Pick<Catalog, 'perks' | 'cards'>,
  cardId: string,
  offer: OfferKey,
): string[] | undefined {
  return offerDaysEntry(catalog, cardId, offer)?.outside
}

// "outside of REI", "outside REI" or "non-REI", by the store's name or an
// alias.
export function saysOutside(
  catalog: Catalog,
  id: string,
  quote: string,
): boolean {
  const m = findMerchant(catalog, id)
  return [m?.name, ...(m?.aliases ?? [])].some(
    (name) =>
      name !== undefined &&
      new RegExp(
        `(?:\\boutside (?:of )?|\\bnon-)${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`,
        'i',
      ).test(quote),
  )
}

function offerDaysEntry(
  catalog: Pick<Catalog, 'perks' | 'cards'>,
  cardId: string,
  offer: OfferKey,
) {
  const entries = (catalog.perks?.offer_days ?? []).filter(
    (d) => d.card === cardId && sameOffer(d.offer, offer),
  )
  const card = catalog.cards.find((c) => c.id === cardId)
  if (!card?.welcome_offer || !sameOffer(card.welcome_offer, offer))
    return entries[0]
  return entries.find(
    (d) =>
      !d.ended &&
      d.evidence.every((e) =>
        card.evidence.some(
          (q) =>
            q.rule === 'welcome_offer' &&
            q.url === e.url &&
            q.quote === e.quote,
        ),
      ),
  )
}

export const sameOffer = (a: OfferKey, b: OfferKey) =>
  (a.points ?? null) === (b.points ?? null) &&
  (a.dollars ?? null) === (b.dollars ?? null) &&
  a.spend === b.spend &&
  a.months === b.months

// The last day of a welcome offer opened on `opened`: "within the first 90
// days" is the opening day plus 90, "within 3 months" as addMonths says.
export function offerDeadline(
  catalog: Pick<Catalog, 'perks' | 'cards'>,
  card: Pick<Card, 'id' | 'welcome_offer'>,
  opened: string,
): string | undefined {
  const offer = card.welcome_offer
  if (!offer) return undefined
  const days = offerDays(catalog, card.id, offer)
  return days === undefined
    ? addMonths(opened, offer.months)
    : addDays(opened, days)
}

export function bonusTerms(
  catalog: Pick<Catalog, 'perks' | 'cards'>,
  card: Card,
  bonus: NonNullable<WalletCard['bonus']>,
) {
  return {
    spend: bonus.spend ?? card.welcome_offer?.spend,
    by: bonus.by ?? offerDeadline(catalog, card, bonus.opened),
  }
}

// Whether the tracked bonus has posted, which ends it whatever spending was
// tracked. `false` can mean "not yet", and a month before the account opened,
// or over a year before the deadline, is an earlier bonus's: a new one on an
// old card is saved with the card's own opening date.
export function bonusPosted(
  held: Pick<WalletCard, 'bonus' | 'bonus_received'>,
): boolean {
  const { bonus, bonus_received: month } = held
  return (
    bonus !== undefined &&
    typeof month === 'string' &&
    month >= bonus.opened.slice(0, 7) &&
    (bonus.by === undefined || month >= addMonths(bonus.by, -12).slice(0, 7))
  )
}

// Whether the posted month belongs to a bonus before the one met since. It
// would hide the newer month, which the wait for the next one counts from.
export function postedBeforeMet(
  held: Pick<WalletCard, 'bonus' | 'bonus_received'>,
): boolean {
  const { bonus, bonus_received: month } = held
  return (
    bonus?.met !== undefined &&
    typeof month === 'string' &&
    month < bonus.met &&
    !bonusPosted(held)
  )
}

export function bonusStatus(
  catalog: Catalog,
  wallet: Wallet,
  held: WalletCard,
  today: string,
): BonusStatus | null {
  const bonus = held.bonus
  if (!bonus) return null
  const card = catalog.cards.find((c) => c.id === held.id)
  if (!card) return null
  const offer = card.welcome_offer

  const { spend = null, by } = bonusTerms(catalog, card, bonus)
  const first = firstPurchaseOffer(catalog, card, bonus)
  const firstPurchase = first !== undefined
  const deadline =
    bonus.by ?? (first ? addDays(bonus.opened, first.days) : by) ?? null

  const valuation = cardValuation(catalog, wallet, card)
  const points =
    bonus.points ?? (bonus.dollars === undefined ? offer?.points : undefined)
  const dollars =
    bonus.dollars ?? (bonus.points === undefined ? offer?.dollars : undefined)
  const value =
    bonus.statement_credit && bonus.dollars !== undefined
      ? bonus.dollars
      : bonusDollars(card, valuation.centsPerUnit, points, dollars)

  const base = {
    cardId: held.id,
    opened: bonus.opened,
    spent: bonus.spent,
    spend,
    deadline,
    value: value === null ? null : roundCents(value),
  }
  const daysLeft = deadline === null ? null : daysBetween(today, deadline)
  if (bonusPosted(held))
    return {
      ...base,
      remaining: firstPurchase ? null : 0,
      daysLeft,
      state: 'met',
    }
  if (spend === null || daysLeft === null) {
    return {
      ...base,
      remaining: null,
      daysLeft: null,
      state: 'incomplete',
    }
  }
  const remaining = firstPurchase
    ? null
    : roundCents(Math.max(0, spend - bonus.spent))
  const met = firstPurchase ? bonus.spent > 0 : remaining === 0
  return {
    ...base,
    remaining,
    daysLeft,
    state: met ? 'met' : daysLeft < 0 ? 'expired' : 'open',
  }
}

export function firstPurchaseBonus(status: BonusStatus): boolean {
  return (
    status.spend === 0 &&
    status.remaining === null &&
    status.state !== 'incomplete'
  )
}

export function countsTowardBonus(
  window: Pick<BonusStatus, 'opened' | 'deadline'>,
  date: string,
): boolean {
  return (
    date >= window.opened &&
    (window.deadline === null || date <= window.deadline)
  )
}

// With the tracked `bonus`, a first-purchase one goes by its own offer's
// stores, which can differ from the card's offer now.
export function bonusMerchantQualifies(
  catalog: Catalog,
  cardId: string,
  merchant: Sold & Partial<Pick<MerchantResolution, 'category'>>,
  bonus?: WalletCard['bonus'],
): boolean {
  if (earnsNothingOn(catalog, merchant, cardId)) return false
  const { merchantId, category } = merchant
  if (
    category !== undefined &&
    (catalog.purchaseTerms?.bonus_leaves_out ?? []).some(
      (b) =>
        b.card === cardId &&
        b.categories.some((c) => categoryMatches(c, category)),
    )
  )
    return false
  if (merchantId === null) return true
  const card = catalog.cards.find((c) => c.id === cardId)
  const first = card && bonus && firstPurchaseOffer(catalog, card, bonus)
  const outside = first
    ? first.outside
    : card?.welcome_offer && offerOutside(catalog, cardId, card.welcome_offer)
  return outside?.includes(merchantId) !== true
}

// How far spending is behind a steady pace to the deadline, in dollars
// (zero or less when it's even or ahead), and a week's share of the spend.
function shortfall(
  status: BonusStatus,
  date: string,
): { short: number; week: number } | null {
  if (status.spend === null || status.deadline === null) return null
  const window = Math.max(1, daysBetween(status.opened, status.deadline))
  const elapsed = Math.min(window, daysBetween(status.opened, date))
  return {
    short: (status.spend * elapsed) / window - status.spent,
    week: (status.spend * 7) / window,
  }
}

// Behind a steady pace by more than a week's share of the spending, or by
// anything in the last two weeks. A smaller shortfall closes with ordinary
// spending, so it doesn't justify a card that earns less.
export function behindPace(status: BonusStatus, date: string): boolean {
  const s = shortfall(status, date)
  if (s === null || s.short <= 0 || status.deadline === null) return false
  return s.short > s.week || daysBetween(date, status.deadline) <= 14
}

// Spending under way and even with or ahead of a steady pace.
export function onPace(status: BonusStatus, date: string): boolean {
  const s = shortfall(status, date)
  return s !== null && status.spent > 0 && s.short <= 0
}
