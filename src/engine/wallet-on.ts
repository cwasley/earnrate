import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { periodEnd, periodKey } from './periods.ts'

type Picks = Record<string, string[]>

// A held card as it stands on `date`: each choice picked ahead takes over in
// its own period, from its own start day. A pick saved for that period itself
// wins. Once its period ends, a set newer than `chosen` stands as `chosen`,
// out of date like any other; an older one is only for its own period's dates.
// An until_changed choice has no period to pick ahead for, so one is never read.
export function heldOn(card: Card, held: WalletCard, date: string): WalletCard {
  const next = held.next_chosen
  if (!next) return held
  const chosen = held.chosen
  const same = chosen?.period === next.period
  const older = chosen !== undefined && next.period < chosen.period
  const picks: Picks = {}
  const waiting: Picks = {}
  let applied = false
  for (const choice of card.choices) {
    const own =
      same || choice.period === 'until_changed'
        ? chosen?.picks[choice.id]
        : undefined
    if (own) picks[choice.id] = own
    const ahead = next.picks[choice.id]
    if (own || !ahead || choice.period === 'until_changed') continue
    const end = periodEnd(choice.period, next.period, null)
    const day = end !== null && end < date && !older ? end : date
    if (periodKey(choice.period, day, null) !== next.period) continue
    if ((next.starts?.[choice.id] ?? day) > day) {
      waiting[choice.id] = ahead
      continue
    }
    // The bank's list can change after picks are saved, and a file or link
    // can hold more than the card takes.
    const listed = [...new Set(ahead)]
      .filter((o) => Object.hasOwn(choice.options, o))
      .slice(0, choice.pick)
    if (listed.length === 0) continue
    picks[choice.id] = listed
    applied = true
  }
  if (!applied) return held
  const { next_chosen: _, ...rest } = held
  const left = nextChosen(next.period, waiting, next.starts)
  return {
    ...rest,
    chosen: { period: next.period, picks },
    ...(left ? { next_chosen: left } : {}),
  }
}

// next_chosen with only the start days its picks need, or null with no picks.
export function nextChosen(
  period: string,
  picks: Picks,
  starts: Record<string, string> = {},
): NonNullable<WalletCard['next_chosen']> | null {
  if (Object.keys(picks).length === 0) return null
  const days = Object.entries(starts).filter(([id]) => Object.hasOwn(picks, id))
  return {
    period,
    picks,
    ...(days.length > 0 ? { starts: Object.fromEntries(days) } : {}),
  }
}

// The wallet to answer from on `date`. Only for answers, never to save: the
// picks it replaces are still the ones for a purchase from an earlier date.
// Wallets with nothing picked ahead come back as they are.
export function walletOn(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
): Wallet {
  if (!wallet.cards.some((held) => held.next_chosen)) return wallet
  const cards = wallet.cards.map((held) => {
    const card = catalog.cards.find((c) => c.id === held.id)
    return card ? heldOn(card, held, date) : held
  })
  return cards.every((held, i) => held === wallet.cards[i])
    ? wallet
    : { ...wallet, cards }
}
