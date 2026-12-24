// The one tap for about how much goes on someone's cards a month. Kept in a
// browser storage entry of its own: it never goes in a request, a link, an
// event name, an element id or the wallet (tests/privacy-spending.test.ts).
import type { ResolvedLine } from '../../src/engine/simulate.ts'
import {
  rangeSpend,
  spendingAmounts,
  spendingRange,
  type SpendingAmounts,
  type SpendingRangeId,
} from '../../src/engine/spending-range.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { isTypicalRows, loadSpendingRows, type Row } from './spending-rows.ts'
import { walletSaved } from './wallet-events.ts'

export const RANGE_KEY = 'earnrate:spending-range'

// The rows are the person's own amounts, or typical ones. Their own always
// win, and then there's no range.
export type SpendingBasis = { rows: Row[]; range: SpendingRangeId | null }

export function savedRange(raw: string | null): SpendingRangeId | null {
  try {
    const parsed: unknown = raw === null ? null : JSON.parse(raw)
    return typeof parsed === 'string'
      ? (spendingRange(parsed)?.id ?? null)
      : null
  } catch {
    return null
  }
}

export function loadRange(): SpendingRangeId | null {
  try {
    return savedRange(localStorage.getItem(RANGE_KEY))
  } catch {
    return null
  }
}

export function saveRange(range: SpendingRangeId | null): void {
  try {
    if (range === null) localStorage.removeItem(RANGE_KEY)
    else localStorage.setItem(RANGE_KEY, JSON.stringify(range))
  } catch {
    // Storage is a convenience; without it the tap lasts until reload.
  }
  walletSaved()
}

export function loadSpendingBasis(): SpendingBasis {
  const rows = loadSpendingRows()
  return { rows, range: isTypicalRows(rows) ? loadRange() : null }
}

// A range's rows for the amounts by category, in whole dollars that still
// add up to its middle amount.
export function rangeRows(id: SpendingRangeId): Row[] {
  const range = spendingRange(id)
  if (range === null) return []
  const rows = rangeSpend(range).map((r) => ({
    ...r,
    monthly: Math.round(r.monthly),
  }))
  const last = rows.at(-1)
  if (last)
    last.monthly += range.middle - rows.reduce((t, r) => t + r.monthly, 0)
  return rows
}

// `lines`: the rows' own, used only when they're the person's.
export const amountsFor = (
  catalog: Catalog,
  { rows, range }: SpendingBasis,
  lines: ResolvedLine[],
): SpendingAmounts =>
  spendingAmounts(catalog, isTypicalRows(rows) ? { range } : { lines })
