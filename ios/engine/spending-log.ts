import { addDays } from '../../src/engine/periods.ts'
import { purchaseTally } from '../../src/engine/spend-tally.ts'
import {
  foldTotals,
  type SpendContribution,
} from '../../src/engine/spend-totals.ts'
import {
  categoryResolution,
  resolvePlace,
} from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

type FoldRequest = Parameters<typeof foldTotals>[1] & { totals: unknown }

export function foldSpending({ totals, ...change }: FoldRequest) {
  return foldTotals(totals, change)
}

type HistoryEntry = {
  id: string
  state: string
  merchant?: string | null
  amount: number
  cardId?: string | null
  day?: string | null
  kind?: string | null
  kindFrom?: string | null
  capturedAtMs: number
  sequence: number
}

export function backfillSpending(
  catalog: Catalog,
  request: {
    today: string
    totals: unknown
    entries: HistoryEntry[]
  },
  categoryFor: (key: string) => string | null,
) {
  const { today, entries } = request
  const initial = foldTotals(request.totals, { today })
  if (!initial.ok) return initial
  const contributions: { id: string; contribution: SpendContribution }[] = []
  if (initial.totals.migrationComplete) return { ...initial, contributions }
  const earliest = addDays(today, -180)
  const ids = new Set<string>()
  for (const entry of entries) {
    const { id, state, day, cardId, amount, capturedAtMs, sequence } = entry
    if (
      !day ||
      day < earliest ||
      day > today ||
      !cardId ||
      !entry.merchant?.trim() ||
      !['nothing', 'recorded', 'needsKind'].includes(state)
    )
      continue
    const category = entry.kind ? categoryFor(entry.kind) : null
    const merchant = category
      ? categoryResolution(catalog, category, null)
      : resolvePlace(catalog, entry.merchant, null)
    const tally = purchaseTally(catalog, {
      event: 'history',
      merchant,
      cardId,
      amount,
      day,
      amountKind: 'net',
      quality:
        state === 'needsKind' || (entry.kind && !category)
          ? 'unknown'
          : entry.kindFrom === 'guess'
            ? 'guess'
            : 'known',
    })
    if (!tally) continue
    if (!id || ids.has(id))
      return { ok: false as const, problem: 'invalid' as const }
    ids.add(id)
    contributions.push({
      id,
      contribution: {
        ...tally,
        capturedAtMs,
        sequence,
        generation: initial.totals.generation,
      },
    })
  }
  const result = foldTotals(initial.totals, {
    today,
    replacement: contributions.map((e) => e.contribution),
  })
  return result.ok
    ? {
        ...result,
        totals: { ...result.totals, migrationComplete: true },
        contributions,
      }
    : result
}
