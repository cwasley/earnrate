import { catalog } from 'virtual:catalog'
import { enteredNone } from '../../src/engine/brand-use.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import {
  resolveSpendLines,
  spendLineFor,
  typicalSpendLines,
} from '../../src/engine/simulate.ts'
import { amountsFor, loadSpendingBasis } from './spending-range.ts'
import { isTypicalRows } from './spending-rows.ts'

// Next card's spending rows, the amount tapped there, or typical amounts
// with neither. An emptied tab says nothing about spending; typical amounts do
// better.
export function savedSpending(): Spending {
  const basis = loadSpendingBasis()
  const { rows } = basis
  const typical = isTypicalRows(rows)
  const lines = resolveSpendLines(
    catalog,
    rows.map((r) => spendLineFor(catalog, r.what, r.monthly)),
  ).filter((l) => l.merchant.source !== 'none')
  if (basis.range !== null)
    return {
      lines: amountsFor(catalog, basis, []).middle.lines,
      typical: false,
    }
  return lines.length === 0
    ? { lines: typicalSpendLines(catalog), typical: true }
    : { lines, typical, none: enteredNone(catalog, rows) }
}
