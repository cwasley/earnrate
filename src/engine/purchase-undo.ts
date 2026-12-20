// Taking one recorded purchase back out of a wallet later, after other
// purchases and changes have been saved, so a snapshot of the wallet from
// before it can't be put back. Node-free (the iPhone app's engine).
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { bonusTerms } from './bonus.ts'
import type { BookedPurchase } from './record.ts'
import { roundCents } from './text.ts'

// What one purchase added, by counter and period.
export type PurchaseUndo = {
  cardId: string
  cap: { key: string; period: string; amount: number } | null
  // `met` is the month this purchase reached the bonus's spend, if it did.
  bonus: { amount: number; met: string | null } | null
  milestones: { id: string; period: string; amount: number }[]
  // A credit can be on another card than the one that paid (Uber Cash).
  credits: { cardId: string; id: string; period: string; amount: number }[]
  // A subscription credit the purchase marked as used.
  enrolled: string | null
}

export function purchaseUndo(
  cardId: string,
  booked: BookedPurchase,
  enrolled: string | null,
): PurchaseUndo {
  const added = (b: { before: number; after: number }) =>
    roundCents(b.after - b.before)
  return {
    cardId,
    cap: booked.cap
      ? {
          key: booked.cap.capKey,
          period: booked.cap.period,
          amount: added(booked.cap),
        }
      : null,
    bonus: booked.bonus
      ? { amount: added(booked.bonus), met: booked.bonus.met }
      : null,
    milestones: booked.milestones.map((m) => ({
      id: m.milestoneId,
      period: m.period,
      amount: added(m),
    })),
    credits: booked.credits.map((c) => ({
      cardId: c.cardId,
      id: c.creditId,
      period: c.period,
      amount: added(c),
    })),
    enrolled,
  }
}

const less = (spent: number, amount: number) =>
  Math.max(0, roundCents(spent - amount))

// The wallet with the purchase taken back out. A counter whose period has
// since rolled over is left alone: the purchase is no longer in it. A card
// removed since is skipped.
export function undoPurchase(
  catalog: Catalog,
  wallet: Wallet,
  undo: PurchaseUndo,
): Wallet {
  const credits = (held: WalletCard): WalletCard => {
    let next = held
    for (const c of undo.credits) {
      const usage = next.credit_usage?.[c.id]
      if (c.cardId !== held.id || usage?.period !== c.period) continue
      next = {
        ...next,
        credit_usage: {
          ...next.credit_usage,
          [c.id]: { period: c.period, used: less(usage.used, c.amount) },
        },
      }
    }
    return next
  }
  const paying = (held: WalletCard): WalletCard => {
    let next = held
    const cap = undo.cap ? next.cap_usage[undo.cap.key] : undefined
    if (undo.cap && cap?.period === undo.cap.period)
      next = {
        ...next,
        cap_usage: {
          ...next.cap_usage,
          [undo.cap.key]: {
            period: cap.period,
            spent: less(cap.spent, undo.cap.amount),
          },
        },
      }
    if (undo.bonus && next.bonus) {
      const { met, ...rest } = next.bonus
      const card = catalog.cards.find((c) => c.id === held.id)
      const goal = card
        ? bonusTerms(catalog, card, next.bonus).spend
        : next.bonus.spend
      const spent = less(next.bonus.spent, undo.bonus.amount)
      const unmet =
        goal === undefined
          ? undo.bonus.met !== null && met === undo.bonus.met
          : spent < goal || (goal === 0 && spent === 0)
      next = {
        ...next,
        bonus: {
          ...rest,
          spent,
          ...(met === undefined || unmet ? {} : { met }),
        },
      }
    }
    for (const m of undo.milestones) {
      const usage = next.milestone_usage?.[m.id]
      if (usage?.period !== m.period) continue
      next = {
        ...next,
        milestone_usage: {
          ...next.milestone_usage,
          [m.id]: { period: m.period, spent: less(usage.spent, m.amount) },
        },
      }
    }
    if (undo.enrolled !== null && next.enrolled !== undefined)
      next = {
        ...next,
        enrolled: next.enrolled.filter((id) => id !== undo.enrolled),
      }
    return next
  }
  return {
    ...wallet,
    cards: wallet.cards.map((held) =>
      credits(held.id === undo.cardId ? paying(held) : held),
    ),
  }
}
