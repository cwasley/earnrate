import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { introWindows, withIntro } from './intro.ts'
import { addDays, currentPeriodEnd, periodEnd, periodKey } from './periods.ts'
import { bareRate, listed } from './text.ts'

// When a card's dated actions count, from data/perks.yaml: the issuer's
// window for choosing next quarter's picks, activations that pay only from
// the day they're made, and the months a kept pick can be changed in.
// Node-free.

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

// The day the to-do starts asking to choose by a window's last day.
export const chooseAskFrom = (window: ChooseWindow) =>
  addDays(window.by, -CHOOSE_AHEAD_DAYS)

// The days after `from`, up to `to`, on which the to-do starts asking to
// choose a card's picks at the issuer: one a quarter, for a card with
// windows on file.
export function chooseAskDays(
  catalog: Catalog,
  cardId: string,
  from: string,
  to: string,
): string[] {
  const days: string[] = []
  for (let day = from; day <= to;) {
    const end = currentPeriodEnd('quarter', day, null)
    if (end === null) break
    const window = nextChooseWindow(catalog, cardId, day)
    const ask = window === null ? null : chooseAskFrom(window)
    if (ask !== null && ask > from && ask <= to) days.push(ask)
    day = addDays(end, 1)
  }
  return days
}

// The holidays that can fall within a late start: windows close days before a
// quarter begins, and it takes only a few business days. One on a Sunday is
// kept on the Monday after; one on a Saturday closes no Friday.
const HOLIDAYS = ['01-01', '07-04']

const isBusinessDay = (date: string) => {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay()
  const holiday = (d: string) => HOLIDAYS.includes(d.slice(5))
  if (day === 0 || day === 6 || holiday(date)) return false
  return day !== 1 || !holiday(addDays(date, -1))
}

// The day picks made on `day` start counting: that many business days later.
export function businessDaysAfter(day: string, count: number): string {
  let date = day
  for (let left = count; left > 0;) {
    date = addDays(date, 1)
    if (isBusinessDay(date)) left--
  }
  return date
}

// The quarter picks saved on `today` are for, and the day they count from
// when the issuer's last day to choose has passed and that isn't the
// quarter's first day. Null for a card with no window on file.
export function picksAhead(catalog: Catalog, cardId: string, today: string) {
  const window = nextChooseWindow(catalog, cardId, today)
  if (window === null) return null
  const late =
    today > window.by ? businessDaysAfter(today, window.lateBusinessDays) : null
  return {
    from: window.from,
    open: today >= window.from,
    quarterStart: window.quarterStart,
    period: periodKey('quarter', window.quarterStart, null) ?? '',
    starts: late !== null && late > window.quarterStart ? late : null,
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

// Whether the card's activated bonuses pay only from the day they're
// activated, not from the period's first day (Discover, not Chase).
export const activationNotBackdated = (catalog: Catalog, cardId: string) =>
  catalog.perks?.activation_not_backdated?.some((c) => c.card === cardId) ===
  true

// "the 5% counts only from the day you activate"
export const countsFromActivationText = (rate: string) =>
  `the ${rate} counts only from the day you activate`

// The same for one rule's rate as an answer gives it (a first-year boost
// included), or null when activating by the deadline counts the period.
export const notBackdatedNote = (catalog: Catalog, card: Card, rate: number) =>
  activationNotBackdated(catalog, card.id)
    ? countsFromActivationText(bareRate(rate, card.currency))
    : null

// The rate ("5%") an activation group pays only from the day it's
// activated, or null when activating by the deadline counts the whole
// period (Chase) or nothing on file says otherwise. A first-year boost
// counts only when it lasts from the day the bonus counts (today, or the
// period's first day) through the period's last day.
export function notBackdatedRate(
  catalog: Catalog,
  card: Card,
  group: { ids: string[]; from: string | null; to: string | null },
  held: WalletCard,
  today: string,
): string | null {
  const on = group.from !== null && group.from > today ? group.from : today
  const windows = introWindows(card, held, on).filter(
    (w) => group.to === null || w.until >= group.to,
  )
  const rates = card.rules
    .filter((r) => group.ids.includes(r.id))
    .map((r) => withIntro(r.rate, r.id, windows))
  if (!activationNotBackdated(catalog, card.id) || rates.length === 0)
    return null
  return bareRate(Math.max(...rates), card.currency)
}

// Picks kept until changed that the issuer lets the cardholder change only
// in some months, when today is in one: the choice and those months in
// words ("January").
export function changeMonthsNow(
  catalog: Catalog,
  cardId: string,
  today: string,
): { choice: string; months: string }[] {
  const month = Number(today.slice(5, 7))
  const monthName = (m: number) =>
    new Date(Date.UTC(2025, m - 1, 1)).toLocaleDateString('en-US', {
      month: 'long',
      timeZone: 'UTC',
    })
  return (catalog.perks?.change_months ?? [])
    .filter((c) => c.card === cardId && c.months.includes(month))
    .map((c) => ({
      choice: c.choice,
      months: listed(c.months.map(monthName)),
    }))
}
