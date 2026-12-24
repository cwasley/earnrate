// About how much goes on someone's cards a month, as one tap: five ranges,
// each a low, middle and top amount split like the typical month. Node-free.
import type { Catalog } from '../schema/catalog.ts'
import {
  countedLines,
  resolveSpendLines,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
  type ResolvedLine,
} from './simulate.ts'
import { lowerFirst, wholeDollars } from './text.ts'

export type RangeLevel = 'low' | 'middle' | 'top'

// Dollars a month.
export const SPENDING_RANGES = [
  { id: 'under-500', name: 'Under $500', low: 200, middle: 300, top: 500 },
  {
    id: '500-to-1000',
    name: '$500 to $1,000',
    low: 500,
    middle: 750,
    top: 1000,
  },
  {
    id: '1000-to-2000',
    name: '$1,000 to $2,000',
    low: 1000,
    middle: 1500,
    top: 2000,
  },
  {
    id: '2000-to-4000',
    name: '$2,000 to $4,000',
    low: 2000,
    middle: 3000,
    top: 4000,
  },
  { id: 'over-4000', name: 'Over $4,000', low: 4000, middle: 5000, top: 6000 },
] as const

export type SpendingRange = (typeof SPENDING_RANGES)[number]
export type SpendingRangeId = SpendingRange['id']

export const spendingRange = (id: string): SpendingRange | null =>
  SPENDING_RANGES.find((r) => r.id === id) ?? null

// The range a monthly total falls in. One that ends a range starts the
// next, so the low amount is never above it, but $4,000 isn't over $4,000.
export function rangeForMonthly(monthly: number): SpendingRangeId {
  const last = SPENDING_RANGES[4]
  if (monthly > last.low) return last.id
  return (
    SPENDING_RANGES.slice(1, 4).findLast((r) => r.low <= monthly)?.id ??
    SPENDING_RANGES[0].id
  )
}

const TYPICAL_TOTAL = TYPICAL_MONTHLY_SPEND.reduce((t, l) => t + l.monthly, 0)

// The typical month scaled to one of a range's amounts, unrounded.
export const rangeSpend = (
  range: SpendingRange,
  level: RangeLevel = 'middle',
): { what: string; monthly: number }[] =>
  TYPICAL_MONTHLY_SPEND.map((t) => ({
    what: t.what,
    monthly: (t.monthly * range[level]) / TYPICAL_TOTAL,
  }))

// `monthly` is the amount an answer names, and what a bonus is tested at.
export type SpendingAmount = { monthly: number; lines: ResolvedLine[] }

const toHundred = (monthly: number) => Math.round(monthly / 100) * 100

// `yours`: exact amounts by category. For those and the typical month, low,
// middle and top are the same object.
export type SpendingAmounts = {
  kind: 'yours' | 'range' | 'typical'
  range: SpendingRange | null
} & Record<RangeLevel, SpendingAmount>

// The same without its lines, for wording.
export type SpendingSummary = Pick<SpendingAmounts, 'kind' | 'range'> &
  Record<RangeLevel, { monthly: number }>

// Exact amounts win over a range; with neither, the typical month.
export function spendingAmounts(
  catalog: Catalog,
  given: {
    range?: SpendingRangeId | null | undefined
    lines?: ResolvedLine[] | null | undefined
  } = {},
): SpendingAmounts {
  const range = given.range == null ? null : spendingRange(given.range)
  const yours = given.lines != null && given.lines.length > 0
  if (yours || range === null) {
    const lines = yours ? (given.lines ?? []) : typicalSpendLines(catalog)
    const total = countedLines(catalog, lines).reduce(
      (t, l) => t + l.monthly,
      0,
    )
    // The typical month is said as "about $2,000", so a bonus that needs
    // exactly that is reached, though its lines add up to $10 less.
    const one = { monthly: yours ? total : toHundred(total), lines }
    return {
      kind: yours ? 'yours' : 'typical',
      range: null,
      low: one,
      middle: one,
      top: one,
    }
  }
  // `monthly` is the range's own number: scaled lines can add up to a hair
  // less, and a bonus reached exactly at it would be missed.
  const at = (level: RangeLevel): SpendingAmount => ({
    monthly: range[level],
    lines: resolveSpendLines(
      catalog,
      rangeSpend(range, level).map((l) =>
        spendLineFor(catalog, l.what, l.monthly),
      ),
    ),
  })
  return {
    kind: 'range',
    range,
    low: at('low'),
    middle: at('middle'),
    top: at('top'),
  }
}

// What "few groceries and restaurants" means: this share of the typical
// month's, with the rest spent on everything else, so the total stays.
const FEW_SHARE = 0.25
export type FoodLine = 'Groceries' | 'Dining'

export function withFew(
  catalog: Catalog,
  spending: SpendingAmount,
  few: readonly FoodLine[],
): SpendingAmount {
  const categoryOf = (what: string) =>
    spendLineFor(catalog, what, 1).category ?? null
  const cut = new Set(few.map(categoryOf))
  const rest = categoryOf('Everything else')
  const isCut = (l: ResolvedLine) => cut.has(l.merchant.category)
  const freed = spending.lines
    .filter(isCut)
    .reduce((t, l) => t + l.monthly * (1 - FEW_SHARE), 0)
  return {
    monthly: spending.monthly,
    lines: spending.lines.map((l) =>
      isCut(l)
        ? { ...l, monthly: l.monthly * FEW_SHARE }
        : l.merchant.category === rest
          ? { ...l, monthly: l.monthly + freed }
          : l,
    ),
  }
}

export const SPENDING_ASK = 'About how much goes on your cards a month?'
export const SPENDING_BY_CATEGORY = 'Set it by category'
export const SPENDING_REPLACE = 'Replace your amounts?'
export const SPENDING_ROW = 'On your cards'

// Beside an amount: "If about $2,000 a month goes on your cards", "$500 to
// $1,000 a month", "Your $2,340 a month".
export const spendingLine = (s: SpendingSummary): string =>
  s.range !== null
    ? `${s.range.name} a month`
    : s.kind === 'yours'
      ? `Your ${wholeDollars(s.middle.monthly)} a month`
      : `If about ${wholeDollars(s.middle.monthly)} a month goes on your cards`

// The same, starting a sentence: "If you spend under $500 a month".
export const spendingLead = (s: SpendingSummary): string =>
  s.range !== null
    ? `If you spend ${lowerFirst(spendingLine(s))}`
    : s.kind === 'yours'
      ? `On ${lowerFirst(spendingLine(s))}`
      : spendingLine(s)
