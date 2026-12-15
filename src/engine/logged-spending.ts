import { findCategory } from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import { addMonthsTo } from './repeat-bonus.ts'
import { spendLineFor, TYPICAL_MONTHLY_SPEND } from './simulate.ts'
import { foldTotals } from './spend-totals.ts'
import { categoryUnranked } from './text.ts'

type Options = {
  rows?: readonly { what: string; monthly: number }[]
  current?: Readonly<Record<string, number>>
  maximum?: number
}

type Activity = { month: string; count: number; spentCents: number }
export type SpendingSuggestion = {
  key: string
  what: string
  months: Activity[]
  missingMonths: string[]
  rawCents: number
  amount: number
}

const onlineStore = 'row:online-store'

function rowKey(catalog: Catalog, what: string, monthly: number) {
  const line = spendLineFor(catalog, what, monthly)
  if (line.merchant === 'Amazon') return onlineStore
  return (
    line.category ?? (line.label ? findCategory(catalog, line.label) : null)
  )
}

function matchRow(catalog: Catalog, keys: Set<string>, kind: string) {
  if (kind === onlineStore) return keys.has(kind) ? kind : null
  if (
    kind === 'unknown' ||
    !catalog.categories.some((c) => c.id === kind) ||
    categoryUnranked(catalog, kind)
  )
    return null
  let id = kind
  while (!keys.has(id)) {
    const dot = id.lastIndexOf('.')
    if (dot === -1) return id === 'grocery' ? 'grocery.supermarket' : 'other'
    id = id.slice(0, dot)
  }
  return id
}

export function loggedSpending(
  catalog: Catalog,
  stored: unknown,
  today: string,
  { rows = TYPICAL_MONTHLY_SPEND, current = {}, maximum = 20000 }: Options = {},
) {
  const checked = foldTotals(stored, { today })
  if (!checked.ok) return { ...checked, suggestions: [] }
  const { coverageStart, monthly, migrationComplete, retentionMonth } =
    checked.totals
  const window = [-3, -2, -1].map((offset) =>
    addMonthsTo(today.slice(0, 7), offset),
  )
  const eligibleMonths = window.filter(
    (month) =>
      migrationComplete &&
      coverageStart !== null &&
      coverageStart <= month + '-01' &&
      (!retentionMonth || month >= addMonthsTo(retentionMonth, -23)),
  )
  const coverageGaps = window.filter((month) => !eligibleMonths.includes(month))
  const definitions = new Map<string, { what: string; monthly: number }>()
  for (const row of rows) {
    const key = rowKey(catalog, row.what, row.monthly)
    if (key) definitions.set(key, row)
  }
  const keys = new Set(definitions.keys())
  const activity = new Map<string, Map<string, Activity>>()
  for (const bucket of monthly) {
    const { month, kind, spentCents, count } = bucket
    if (!eligibleMonths.includes(month) || !spentCents) continue
    const key = matchRow(catalog, keys, kind)
    if (!key) continue
    const byMonth = activity.get(key) ?? new Map<string, Activity>()
    const total = byMonth.get(month) ?? { month, count: 0, spentCents: 0 }
    total.spentCents += spentCents
    total.count += count
    if (
      !Number.isSafeInteger(total.count) ||
      !Number.isSafeInteger(total.spentCents)
    )
      return {
        ok: false as const,
        problem: 'overflow' as const,
        suggestions: [],
      }
    byMonth.set(month, total)
    activity.set(key, byMonth)
  }
  const suggestions: SpendingSuggestion[] = []
  for (const [key, { what, monthly: typical }] of definitions) {
    const byMonth = activity.get(key)
    if (!byMonth) continue
    const months = eligibleMonths.flatMap((month) => byMonth.get(month) ?? [])
    const rawCents =
      months.reduce((sum, m) => sum + m.spentCents, 0) / months.length
    const step = typical >= 300 ? 50 : typical >= 100 ? 25 : 10
    const amount = Math.round(rawCents / (100 * step)) * step
    if (
      !amount ||
      amount > maximum ||
      amount === typical ||
      amount === current[what]
    )
      continue
    suggestions.push({
      key,
      what,
      months,
      missingMonths: eligibleMonths.filter((month) => !byMonth.has(month)),
      rawCents,
      amount,
    })
  }
  return {
    ok: true as const,
    coverageStart,
    eligibleMonths,
    coverageGaps,
    suggestions,
  }
}
