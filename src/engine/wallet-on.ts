import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import {
  addDays,
  choicePeriod,
  currentPeriodEnd,
  olderThan,
  periodEnd,
  periodKey,
} from './periods.ts'

type Picks = Record<string, string[]>

// The bank's list can change after picks are saved, and a file or link can
// hold more than the card takes.
export const listedPicks = (choice: Card['choices'][number], ids: string[]) =>
  [...new Set(ids)]
    .filter((o) => Object.hasOwn(choice.options, o))
    .slice(0, choice.pick)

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
    const listed = listedPicks(choice, ahead)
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

// A held card to change on `today`. A device already in the next period may
// have saved its picks as `chosen`: here they're ones made ahead, so a change
// to this period's keeps them.
export function heldBefore(
  card: Card,
  held: WalletCard,
  today: string,
): WalletCard {
  const { chosen, next_chosen: next, ...rest } = held
  const kind = card.choices.some((c) => c.period !== 'until_changed')
    ? choicePeriod(card)
    : null
  const period = kind && periodKey(kind, today, null)
  if (!chosen || !period || !olderThan(chosen, period)) return held
  const own = Object.fromEntries(
    card.choices
      .map((c) => [c.id, listedPicks(c, chosen.picks[c.id] ?? [])] as const)
      .filter(([, ids]) => ids.length > 0),
  )
  const late = next?.period === chosen.period ? next : undefined
  const ahead = nextChosen(
    chosen.period,
    { ...late?.picks, ...own },
    Object.fromEntries(
      Object.entries(late?.starts ?? {}).filter(
        ([id]) => !Object.hasOwn(own, id),
      ),
    ),
  )
  return {
    ...rest,
    ...(next && next.period <= period
      ? { chosen: { period: next.period, picks: next.picks } }
      : {}),
    ...(ahead ? { next_chosen: ahead } : {}),
  }
}

export type PicksWaiting = {
  period: string
  now: boolean // for the period `date` is in, and starting late
  picks: Picks // as the card lists them
  from: Record<string, string> // choice id → the first day its picks count
  dropped: string[] // choices with a pick the card no longer lists
}

// Picks saved ahead that aren't in use on `date` yet, for its period or the
// next. Null when there are none.
export function picksWaiting(
  card: Card,
  held: WalletCard,
  date: string,
): PicksWaiting | null {
  const next = heldOn(card, held, date).next_chosen
  if (!next) return null
  const out: PicksWaiting = {
    period: next.period,
    now: false,
    picks: {},
    from: {},
    dropped: [],
  }
  for (const choice of card.choices) {
    const ahead = next.picks[choice.id]
    if (!ahead || choice.period === 'until_changed') continue
    const end = currentPeriodEnd(choice.period, date, null)
    if (end === null) continue
    const start = addDays(end, 1)
    const day = next.starts?.[choice.id] ?? start
    const now = periodKey(choice.period, date, null) === next.period
    // A set whose period ended, or one written by hand for a later one.
    if (!now && periodKey(choice.period, start, null) !== next.period) continue
    if (now && (day === start || day <= date)) continue
    // A pick saved for the period itself wins over one waiting for it.
    if (held.chosen?.period === next.period && held.chosen.picks[choice.id])
      continue
    const listed = listedPicks(choice, ahead)
    if (ahead.some((o) => !Object.hasOwn(choice.options, o)))
      out.dropped.push(choice.id)
    if (listed.length === 0) continue
    out.now = now
    out.picks[choice.id] = listed
    out.from[choice.id] = now || day > start ? day : start
  }
  return Object.keys(out.picks).length > 0 || out.dropped.length > 0
    ? out
    : null
}

// The same, only for picks made late for the period `date` is in.
export function lateWaiting(
  card: Card,
  held: WalletCard,
  date: string,
): PicksWaiting | null {
  const waiting = picksWaiting(card, held, date)
  return waiting?.now ? waiting : null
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

// The wallet for figures over the year from `start`, worked out on `today`:
// the picks in force on the later of the two, with ones made late for that
// period counted as begun, since a few days' wait isn't a year's. Without
// next_chosen, which can also hold the set before those: answers that count
// from an earlier start would go back to it.
export function walletForYear(
  catalog: Catalog,
  wallet: Wallet,
  start: string,
  today: string,
): Wallet {
  if (!wallet.cards.some((held) => held.next_chosen)) return wallet
  const from = start > today ? start : today
  return {
    ...wallet,
    cards: wallet.cards.map((held) => {
      const card = catalog.cards.find((c) => c.id === held.id)
      if (!card || !held.next_chosen) return held
      const late = Object.values(lateWaiting(card, held, from)?.from ?? {})
      const day = [from, ...late].reduce((a, b) => (b > a ? b : a))
      const { next_chosen: _, ...settled } = heldOn(card, held, day)
      return settled
    }),
  }
}
