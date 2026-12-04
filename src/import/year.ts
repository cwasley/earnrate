import { daysBetween, periodKey } from '../engine/periods.ts'
import type {
  CategoryTotals,
  MonthTotals,
  StatementAnalysis,
  TopPurchase,
} from './analyze.ts'
import type { StatementLine } from './statement.ts'

// A recap needs purchases across this many calendar months, and no more
// than a year from the first to the last.
export const YEAR_MIN_MONTHS = 10
export const YEAR_MAX_DAYS = 366

const monthOf = (date: string) => periodKey('month', date, null) ?? ''

const nextMonth = (month: string) => {
  const year = Number(month.slice(0, 4))
  const m = Number(month.slice(5, 7))
  return m === 12
    ? `${String(year + 1)}-01`
    : `${String(year)}-${String(m + 1).padStart(2, '0')}`
}

// Every YYYY-MM from the month of `from` to the month of `to`.
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = []
  const last = monthOf(to)
  for (let m = monthOf(from); m <= last; m = nextMonth(m)) out.push(m)
  return out
}

export function yearSpan(from: string, to: string): 'short' | 'year' | 'long' {
  if (from === '' || to === '') return 'short'
  if (daysBetween(from, to) + 1 > YEAR_MAX_DAYS) return 'long'
  return monthsBetween(from, to).length >= YEAR_MIN_MONTHS ? 'year' : 'short'
}

// The first day of the 12 calendar months that end with `to`'s month: the
// part of files longer than a year that gets the recap.
export function lastTwelveMonthsFrom(to: string): string {
  const year = Number(to.slice(0, 4))
  const m = Number(to.slice(5, 7))
  return m === 12
    ? `${String(year)}-01-01`
    : `${String(year - 1)}-${String(m + 1).padStart(2, '0')}-01`
}

export type YearRecap = {
  from: string
  to: string
  months: MonthTotals[] // every month from the first purchase's to the last's
  purchases: number
  spend: number
  earned: number
  best: number // with the best of the cards for each purchase
  // The most spent, leaving out "everything else", which names nothing.
  category: CategoryTotals | null
  bestMonth: MonthTotals | null // the most earned; the earliest of a tie
  topPurchase: TopPurchase | null
}

export function yearRecap(analysis: StatementAnalysis): YearRecap | null {
  const a = analysis
  if (a.purchases === 0 || yearSpan(a.from, a.to) !== 'year') return null
  const byMonth = new Map(a.months.map((m) => [m.month, m]))
  const months = monthsBetween(a.from, a.to).map(
    (month) =>
      byMonth.get(month) ?? {
        month,
        purchases: 0,
        spend: 0,
        earned: 0,
        best: 0,
      },
  )
  const bestMonth = months.reduce<MonthTotals | null>(
    (top, m) => (m.earned > (top?.earned ?? 0) ? m : top),
    null,
  )
  return {
    from: a.from,
    to: a.to,
    months,
    purchases: a.purchases,
    spend: a.spend,
    earned: a.earned,
    best: a.best,
    category: a.categories.find((c) => c.category !== 'other') ?? null,
    bestMonth,
    topPurchase: a.topPurchase,
  }
}

export type FileLines = { cardId: string; lines: StatementLine[] }

export type Joins = {
  // Purchases found in two of one card's files, so counted twice.
  repeats: { cardId: string; count: number; from: string; to: string }[]
  // Months (YYYY-MM) between files that no file reaches: cardId null; or
  // that one card's files skip while another card's file covers them.
  gaps: { cardId: string | null; from: string; to: string }[]
}

const lineKey = (l: StatementLine) =>
  `${l.date}|${l.description}|${String(l.amount)}`

// Runs of consecutive months from a sorted list.
function runs(months: string[]): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  for (const m of months) {
    const last = out.at(-1)
    if (last && nextMonth(last.to) === m) last.to = m
    else out.push({ from: m, to: m })
  }
  return out
}

function uncovered(files: FileLines[], skip: Set<string>): string[] {
  const dated = files.flatMap((f) => {
    const dates = f.lines.map((l) => l.date).sort()
    const from = dates[0]
    const to = dates.at(-1)
    return from && to ? [{ from, to }] : []
  })
  if (dated.length < 2) return []
  const covered = new Set(dated.flatMap((d) => monthsBetween(d.from, d.to)))
  const from = dated.map((d) => d.from).sort()[0] ?? ''
  const to =
    dated
      .map((d) => d.to)
      .sort()
      .at(-1) ?? ''
  return monthsBetween(from, to).filter((m) => !covered.has(m) && !skip.has(m))
}

// How several files fit together. Two files of one card that hold the same
// purchase are both counted, and a month no file covers isn't counted at
// all: the page says so rather than guess which is right.
export function fileJoins(files: FileLines[]): Joins {
  const repeats: Joins['repeats'] = []
  const byCard = new Map<string, FileLines[]>()
  for (const f of files)
    byCard.set(f.cardId, [...(byCard.get(f.cardId) ?? []), f])
  for (const [cardId, own] of byCard) {
    if (own.length < 2) continue
    const seen = new Set<string>()
    const dates: string[] = []
    for (const f of own) {
      const keys = new Set(f.lines.map(lineKey))
      for (const l of f.lines) if (seen.has(lineKey(l))) dates.push(l.date)
      for (const k of keys) seen.add(k)
    }
    dates.sort()
    const from = dates[0]
    const to = dates.at(-1)
    if (from && to) repeats.push({ cardId, count: dates.length, from, to })
  }

  const overall = uncovered(files, new Set())
  const gaps: Joins['gaps'] = runs(overall).map((r) => ({
    cardId: null,
    ...r,
  }))
  const named = new Set(overall)
  for (const [cardId, own] of byCard)
    for (const r of runs(uncovered(own, named))) gaps.push({ cardId, ...r })
  return { repeats, gaps }
}
