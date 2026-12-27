import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { lateStartRow, nextChooseWindow, picksAhead } from './dated-actions.ts'
import { currentPicks } from './link-codes.ts'
import { nearDate } from './text.ts'
import { picksWaiting } from './wallet-on.ts'

// A card's Settings: the chips for this quarter's picks, and for next
// quarter's once the bank takes them. Node-free.

type Picks = Record<string, string[]>
export type PicksStart = { text: string; late: boolean } // "Starts Apr 1"

export type PicksView = {
  picks: Picks
  // When they start, said once for every choice, or by choice when the days
  // differ. Neither for picks in use.
  starts: PicksStart | null
  startsBy: Record<string, PicksStart>
  from: Record<string, string> // choice id → the first day, while it's ahead
}

export type NextPicksView = PicksView & {
  quarterStart: string
  ask: string | null // where and by when to choose, until that day passes
  same: Picks | null // this quarter's, to take again in one tap
}

export const THIS_QUARTER = 'This quarter'
export const NEXT_QUARTER = 'Next quarter'
export const SAME_PICKS = 'Same as this quarter'

function startsOf(
  picks: Picks,
  from: Record<string, string>,
  today: string,
  onTime?: string,
): Omit<PicksView, 'picks'> {
  const says = (day: string) => ({
    text: `Starts ${nearDate(day, today)}`,
    late: day !== onTime,
  })
  const [first] = Object.values(from)
  return first !== undefined &&
    Object.keys(picks).every((id) => from[id] === first)
    ? { from, starts: says(first), startsBy: {} }
    : {
        from,
        starts: null,
        startsBy: Object.fromEntries(
          Object.entries(from).map(([id, day]) => [id, says(day)]),
        ),
      }
}

// The picks for the period today is in: in use, or made late and starting in
// a few days. Older ones aren't this period's, so none of theirs.
export function picksNow(
  card: Card,
  held: WalletCard,
  today: string,
): PicksView {
  const waiting = picksWaiting(card, held, today)
  const late = waiting?.now ? waiting : null
  const picks = { ...currentPicks(card, held, today), ...late?.picks }
  return { picks, ...startsOf(picks, late?.from ?? {}, today) }
}

// Null until the bank's window opens, unless some are set.
export function picksNext(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  today: string,
  issuer: string,
): NextPicksView | null {
  const window = nextChooseWindow(catalog, card.id, today)
  const ahead = picksAhead(catalog, card.id, today)
  if (window === null || ahead === null) return null
  const waiting = picksWaiting(card, held, today)
  const set = waiting?.now === false ? waiting : null
  if (!ahead.open && set === null) return null
  const picks = set?.picks ?? {}
  const none = Object.keys(picks).length === 0
  const now = currentPicks(card, held, today)
  return {
    quarterStart: window.quarterStart,
    picks,
    ask:
      today <= window.by
        ? `Choose at ${issuer} by ${nearDate(window.by, today)}${none ? ', then here' : ' too'}`
        : none
          ? `Choose at ${issuer}, then here · ${lateStartRow(window.lateBusinessDays)}`
          : null,
    same: none && Object.keys(now).length > 0 ? now : null,
    ...startsOf(picks, set?.from ?? {}, today, window.quarterStart),
  }
}
