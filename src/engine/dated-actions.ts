import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { addDays, currentPeriodEnd, periodEnd } from './periods.ts'
import { bareRate } from './text.ts'

// When a card's dated actions count, from data/perks.yaml: the issuer's
// window for choosing next quarter's picks, and activations that pay only
// from the day they're made. Node-free.

// How long before the issuer's last day to choose the to-do starts asking.
export const CHOOSE_AHEAD_DAYS = 14

export type ChooseWindow = {
  quarterStart: string // the first day of the quarter the picks are for
  quarterEnd: string
  from: string // the issuer's window opens
  by: string // its last day to choose
  lateBusinessDays: number
}

// The issuer's window for the quarter after `today`'s, or null for a card
// with no window on file.
export function nextChooseWindow(
  catalog: Catalog,
  cardId: string,
  today: string,
): ChooseWindow | null {
  const entry = catalog.perks?.choose_ahead?.find((c) => c.card === cardId)
  const end = currentPeriodEnd('quarter', today, null)
  if (!entry || end === null) return null
  const quarterStart = addDays(end, 1)
  const quarter = Math.floor((Number(quarterStart.slice(5, 7)) - 1) / 3) + 1
  const window = entry.windows.find((w) => w.quarter === quarter)
  const quarterEnd = periodEnd(
    'quarter',
    `${quarterStart.slice(0, 4)}-Q${String(quarter)}`,
    null,
  )
  if (!window || quarterEnd === null) return null
  // The window is in the quarter before, so Q1's is in the year before.
  const year = end.slice(0, 4)
  return {
    quarterStart,
    quarterEnd,
    from: `${year}-${window.from}`,
    by: `${year}-${window.by}`,
    lateBusinessDays: entry.late_business_days,
  }
}

// Business days a late pick takes to start, for a card with a window.
export const lateBusinessDays = (catalog: Catalog, cardId: string) =>
  catalog.perks?.choose_ahead?.find((c) => c.card === cardId)
    ?.late_business_days ?? null

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six']
export const countWord = (n: number) => NUMBER_WORDS[n] ?? String(n)

// "they start three business days after you choose and aren't backdated"
export const lateStartText = (days: number) =>
  `they start ${countWord(days)} business ${days === 1 ? 'day' : 'days'} after you choose and aren't backdated`

// The same for a to-do row: "starts 3 business days after choosing".
export const lateStartRow = (days: number) =>
  `starts ${String(days)} business ${days === 1 ? 'day' : 'days'} after choosing`

// The rate ("5%") an activation group pays only from the day it's
// activated, or null when activating by the deadline counts the whole
// period (Chase) or nothing on file says otherwise.
export function notBackdatedRate(
  catalog: Catalog,
  card: Card,
  ruleIds: string[],
): string | null {
  const listed = catalog.perks?.activation_not_backdated?.some(
    (c) => c.card === card.id,
  )
  const rates = card.rules
    .filter((r) => ruleIds.includes(r.id))
    .map((r) => r.rate)
  if (listed !== true || rates.length === 0) return null
  return bareRate(Math.max(...rates), card.currency)
}
