import { resolveMerchant } from '../merchants/resolve.ts'
import type { Cap, Card, Credit, Milestone } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import {
  bonusMerchantQualifies,
  bonusStatus,
  countsTowardBonus,
} from './bonus.ts'
import {
  evaluateCard,
  purchaseContext,
  usableAt,
  type Earning,
  type PurchaseContext,
} from './evaluate.ts'
import {
  counts,
  creditAt,
  creditDollars,
  tracksUse,
  type CreditState,
} from './credits.ts'
import { milestoneCounts } from './gift-cards.ts'
import { milestoneProgress } from './milestones.ts'
import type { Period } from './periods.ts'
import { roundCents, shortCardName } from './text.ts'
import type { MerchantResolution, RecordedPurchase } from './types.ts'
import { walletOn } from './wallet-on.ts'

export type CapBooking = {
  cardId: string
  capKey: string // shared cap id, or the rule id for an inline cap
  ruleId: string
  period: string
  periodKind: Cap['period']
  capAmount: number
  before: number // dollars spent this period before the purchase
  after: number
}

// Books the spend against the cap of the highest-rate rule that matches, even
// when that cap is already used up, so usage stays accurate across a reset.
// Returns null when there's nothing to track: no cap, or a cardmember-year cap
// on a card with no anniversary.
export function capBooking(
  catalog: Catalog,
  saved: Wallet,
  purchase: RecordedPurchase & { country?: string },
  merchant: MerchantResolution = resolveMerchant(
    catalog,
    purchase.merchant,
    purchase.channel,
  ),
  // The purchase's context, when the caller already has it (a simulated year
  // books thousands of these) and has set the picks for its date.
  context?: PurchaseContext,
): CapBooking | null {
  const wallet = context ? saved : walletOn(catalog, saved, purchase.date)
  const held = wallet.cards.find((c) => c.id === purchase.cardId)
  if (!held) throw new Error(`${purchase.cardId} isn't in the wallet`)
  const card = catalog.cards.find((c) => c.id === purchase.cardId)
  if (!card) throw new Error(`${purchase.cardId} isn't in the card catalog`)

  const ctx =
    context ??
    purchaseContext(catalog, wallet, merchant, merchant.category, {
      amount: purchase.amount,
      date: purchase.date,
      country: purchase.country ?? 'US',
      payment: purchase.payment ?? null,
    })
  return nominalBooking(
    card,
    held,
    evaluateCard(card, held, ctx).nominal,
    purchase.amount,
  )
}

// The booking against `nominal`, the earning `evaluateCard` books spend
// against, for a caller that has already evaluated the purchase.
export function nominalBooking(
  card: Card,
  held: WalletCard,
  nominal: Earning,
  amount: number,
): CapBooking | null {
  const { cap, rule } = nominal
  if (!cap || !rule || cap.period === null) return null

  const previous = held.cap_usage[cap.key]
  const before = previous?.period === cap.period ? previous.spent : 0
  return {
    cardId: card.id,
    capKey: cap.key,
    ruleId: rule.id,
    period: cap.period,
    periodKind: cap.cap.period,
    capAmount: cap.cap.amount,
    before,
    after: roundCents(before + amount),
  }
}

export function applyBooking(wallet: Wallet, booking: CapBooking): Wallet {
  return {
    ...wallet,
    cards: wallet.cards.map((c) =>
      c.id === booking.cardId
        ? {
            ...c,
            cap_usage: {
              ...c.cap_usage,
              [booking.capKey]: {
                period: booking.period,
                spent: booking.after,
              },
            },
          }
        : c,
    ),
  }
}

export type BonusBooking = {
  cardId: string
  before: number // dollars toward the welcome bonus before the purchase
  after: number
  spend: number
  deadline: string | null
  // YYYY-MM when this purchase reaches the spend.
  met: string | null
}

// The purchase's progress toward the card's open welcome bonus, if it counts.
function bonusBooking(
  catalog: Catalog,
  wallet: Wallet,
  purchase: RecordedPurchase,
  merchant: MerchantResolution,
): BonusBooking | null {
  const held = wallet.cards.find((c) => c.id === purchase.cardId)
  const status = held ? bonusStatus(catalog, wallet, held, purchase.date) : null
  if (
    !status ||
    status.spend === null ||
    status.state !== 'open' ||
    !countsTowardBonus(status, purchase.date) ||
    !bonusMerchantQualifies(catalog, status.cardId, merchant)
  )
    return null
  return {
    cardId: purchase.cardId,
    before: status.spent,
    after: roundCents(status.spent + purchase.amount),
    spend: status.spend,
    deadline: status.deadline,
    met:
      roundCents(status.spent + purchase.amount) >= status.spend
        ? purchase.date.slice(0, 7)
        : null,
  }
}

export function applyBonusBooking(
  wallet: Wallet,
  b: Pick<BonusBooking, 'cardId' | 'after'> & { met?: string | null },
): Wallet {
  return {
    ...wallet,
    cards: wallet.cards.map((c) =>
      c.id === b.cardId && c.bonus
        ? {
            ...c,
            bonus: {
              ...c.bonus,
              spent: b.after,
              ...(b.met ? { met: b.met } : {}),
            },
          }
        : c,
    ),
  }
}

export type MilestoneBooking = {
  cardId: string
  milestoneId: string
  period: string
  periodKind: Milestone['period']
  spend: number // the milestone's total
  before: number // tracked dollars this period before the purchase
  after: number
  started: boolean // nothing was tracked toward it before this purchase
}

// Every purchase on a card counts toward each of its spend milestones, but
// what the bank's terms leave out. None for a cardmember-year milestone on a
// card with no anniversary.
function milestoneBookings(
  catalog: Catalog,
  wallet: Wallet,
  purchase: RecordedPurchase,
  merchant: MerchantResolution,
): MilestoneBooking[] {
  const held = wallet.cards.find((c) => c.id === purchase.cardId)
  const card = catalog.cards.find((c) => c.id === purchase.cardId)
  if (!held || !card) return []
  return milestoneProgress(card, held, purchase.date).flatMap((p) =>
    p.period === null ||
    !milestoneCounts(catalog, merchant, card.id, p.milestone.id)
      ? []
      : [
          {
            cardId: card.id,
            milestoneId: p.milestone.id,
            period: p.period,
            periodKind: p.milestone.period,
            spend: p.milestone.spend,
            before: p.spent,
            after: roundCents(Math.max(0, p.spent + purchase.amount)),
            started: !p.tracked,
          },
        ],
  )
}

export function applyMilestoneBooking(
  wallet: Wallet,
  b: Pick<MilestoneBooking, 'cardId' | 'milestoneId' | 'period' | 'after'>,
): Wallet {
  return {
    ...wallet,
    cards: wallet.cards.map((c) =>
      c.id === b.cardId
        ? {
            ...c,
            milestone_usage: {
              ...c.milestone_usage,
              [b.milestoneId]: { period: b.period, spent: b.after },
            },
          }
        : c,
    ),
  }
}

export type CreditBooking = {
  cardId: string
  creditId: string
  name: string // what the credit is for, in words
  called: string | null // the bank's name for it: "Uber Cash"
  // Taken off at checkout: the card that paid was charged only the rest.
  checkout: boolean
  label: string // the card it's on, as its rows name it
  period: string
  periodKind: Credit['period']
  amount: number // the credit's dollars this period
  before: number // dollars of credit used this period before the purchase
  after: number
}

// The part of an enrolled merchant credit this purchase uses. None when the
// card has no credit here, it isn't enrolled, it's used up, or it pays a
// subscription (paid in full each period, so nothing is kept).
export function creditBooking(
  catalog: Catalog,
  wallet: Wallet,
  purchase: RecordedPurchase,
  merchant: MerchantResolution = resolveMerchant(
    catalog,
    purchase.merchant,
    purchase.channel,
  ),
): CreditBooking | null {
  const held = wallet.cards.find((c) => c.id === purchase.cardId)
  const card = catalog.cards.find((c) => c.id === purchase.cardId)
  if (!held || !card) return null
  const state = creditAt(catalog, card, held, merchant, purchase.date, 'US')
  const back = state ? creditDollars(state, purchase.amount) : null
  if (
    !state ||
    !tracksUse(state.credit) ||
    state.key === null ||
    back === null ||
    back <= 0
  )
    return null
  // A statement shows only what the card was charged, after a credit
  // taken off at checkout, so its lines never use one up.
  if (state.checkout) return null
  return toBooking(card, held, state, back)
}

const toBooking = (
  card: { id: string; name: string },
  held: { checkout_label?: string | undefined },
  state: CreditState,
  dollars: number,
): CreditBooking | null =>
  state.key === null
    ? null
    : {
        cardId: card.id,
        creditId: state.credit.id,
        name: state.name,
        called: state.called ?? null,
        checkout: state.checkout === true,
        label: held.checkout_label ?? shortCardName(card.name),
        period: state.key,
        periodKind: state.period,
        amount: state.periodAmount,
        before: state.used,
        after: roundCents(state.used + dollars),
      }

// What a purchase uses of the credits that pay on it: the paying card's own,
// or, for a balance any card on its network spends (Uber Cash), the wallet's
// cards that add to it, the most left first.
export function creditBookings(
  catalog: Catalog,
  wallet: Wallet,
  purchase: RecordedPurchase,
  merchant: MerchantResolution = resolveMerchant(
    catalog,
    purchase.merchant,
    purchase.channel,
  ),
  country = 'US',
): CreditBooking[] {
  const held = wallet.cards.find((c) => c.id === purchase.cardId)
  const card = catalog.cards.find((c) => c.id === purchase.cardId)
  if (!held || !card) return []
  const own = creditAt(catalog, card, held, merchant, purchase.date, country)
  if (own && counts(own) && !own.anyCard) {
    if (!tracksUse(own.credit)) return []
    const back = creditDollars(own, purchase.amount) ?? 0
    const booking = back > 0 ? toBooking(card, held, own, back) : null
    return booking ? [booking] : []
  }
  const sources = wallet.cards.flatMap((h) => {
    const c = catalog.cards.find((x) => x.id === h.id)
    if (!c || c.network !== card.network || !usableAt(c, merchant, country))
      return []
    const state = creditAt(catalog, c, h, merchant, purchase.date, country)
    return state?.anyCard && counts(state) && tracksUse(state.credit)
      ? [{ card: c, held: h, state }]
      : []
  })
  sources.sort((a, b) => (b.state.left ?? 0) - (a.state.left ?? 0))
  let rest = purchase.amount
  const bookings: CreditBooking[] = []
  for (const { card: c, held: h, state } of sources) {
    if (rest <= 0) break
    const dollars = roundCents(Math.min(rest, state.left ?? 0))
    const booking = dollars > 0 ? toBooking(c, h, state, dollars) : null
    if (!booking) continue
    bookings.push(booking)
    rest = roundCents(rest - dollars)
  }
  return bookings
}

export function applyCreditBooking(
  wallet: Wallet,
  b: Pick<CreditBooking, 'cardId' | 'creditId' | 'period' | 'after'>,
): Wallet {
  return {
    ...wallet,
    cards: wallet.cards.map((c) =>
      c.id === b.cardId
        ? {
            ...c,
            credit_usage: {
              ...c.credit_usage,
              [b.creditId]: { period: b.period, used: b.after },
            },
          }
        : c,
    ),
  }
}

// What a purchase would have counted toward but didn't, because the wallet
// already tracks a later period of it (`counting`, a period key).
export type StaleBooking = { counting: string; periodKind: Period } & (
  | { kind: 'cap' }
  | { kind: 'credit'; name: string; called: string | null }
  | { kind: 'milestone' }
)

export type BookedPurchase = {
  wallet: Wallet
  cap: CapBooking | null
  bonus: BonusBooking | null
  milestones: MilestoneBooking[]
  credit: CreditBooking | null // the first of `credits`
  // Uber Cash can come from several cards: one booking for each.
  credits: CreditBooking[]
  stale: StaleBooking[]
}

// The wallet keeps one period per cap, credit and milestone, so a purchase
// recorded late from an earlier one would wipe the later one's total.
const olderThan = (
  stored: { period: string } | undefined,
  period: string,
): boolean =>
  stored !== undefined &&
  stored.period.length === period.length &&
  period < stored.period

export function bookPurchase(
  catalog: Catalog,
  wallet: Wallet,
  purchase: RecordedPurchase,
  merchant = resolveMerchant(catalog, purchase.merchant, purchase.channel),
  country = 'US',
): BookedPurchase {
  const allCredits = creditBookings(
    catalog,
    wallet,
    purchase,
    merchant,
    country,
  )
  // A credit taken off at checkout was never charged to the card, so caps
  // and spending totals count only the rest.
  const off = allCredits
    .filter((c) => c.checkout)
    .reduce((sum, c) => sum + c.after - c.before, 0)
  const charged = {
    ...purchase,
    country,
    amount: roundCents(purchase.amount - off),
  }
  const anyCap =
    charged.amount > 0 ? capBooking(catalog, wallet, charged, merchant) : null
  const bonus =
    charged.amount > 0 ? bonusBooking(catalog, wallet, charged, merchant) : null
  const allMilestones =
    charged.amount > 0
      ? milestoneBookings(catalog, wallet, charged, merchant)
      : []
  const heldOf = (id: string) => wallet.cards.find((c) => c.id === id)
  const capStored =
    anyCap === null
      ? undefined
      : heldOf(anyCap.cardId)?.cap_usage[anyCap.capKey]
  const staleCap = anyCap !== null && olderThan(capStored, anyCap.period)
  const cap = staleCap ? null : anyCap
  const creditStored = (c: CreditBooking) =>
    heldOf(c.cardId)?.credit_usage?.[c.creditId]
  const credits = allCredits.filter(
    (c) => !olderThan(creditStored(c), c.period),
  )
  const milestoneStored = (m: MilestoneBooking) =>
    heldOf(m.cardId)?.milestone_usage?.[m.milestoneId]
  const milestones = allMilestones.filter(
    (m) => !olderThan(milestoneStored(m), m.period),
  )
  const staleMilestone = allMilestones.find((m) => !milestones.includes(m))
  const stale: StaleBooking[] = [
    ...(staleCap
      ? [
          {
            kind: 'cap' as const,
            counting: capStored?.period ?? anyCap.period,
            periodKind: anyCap.periodKind,
          },
        ]
      : []),
    ...allCredits
      .filter((c) => !credits.includes(c))
      .map((c) => ({
        kind: 'credit' as const,
        name: c.name,
        called: c.called,
        counting: creditStored(c)?.period ?? c.period,
        periodKind: c.periodKind,
      })),
    ...(staleMilestone === undefined
      ? []
      : [
          {
            kind: 'milestone' as const,
            counting:
              milestoneStored(staleMilestone)?.period ?? staleMilestone.period,
            periodKind: staleMilestone.periodKind,
          },
        ]),
  ]
  let next = cap ? applyBooking(wallet, cap) : wallet
  if (bonus) next = applyBonusBooking(next, bonus)
  for (const m of milestones) next = applyMilestoneBooking(next, m)
  for (const c of credits) next = applyCreditBooking(next, c)
  return {
    wallet: next,
    cap,
    bonus,
    milestones,
    credit: credits[0] ?? null,
    credits,
    stale,
  }
}
