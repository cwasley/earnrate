import { readFile } from 'node:fs/promises'
import { DATA_DIR } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { BenchCase } from './cases.ts'
import { buildCase, caseDate } from './question.ts'

export type RankedRow = {
  cardId: string
  cardName: string
  returnPct: number
  matchedRule: string | null
}

// The engine's answer to a case, as the grader and report use it.
export type Expected = {
  dataVersion: string
  cardId: string | null
  cardName: string | null
  returnPct: number | null
  matchedRule: string | null
  why: string | null
  ranked: RankedRow[]
  excluded: { cardId: string; cardName: string; reason: string }[]
  assumptions: string[]
  warnings: string[]
}

export async function readDataVersion(dir = DATA_DIR): Promise<string> {
  return (await readFile(`${dir}/VERSION`, 'utf8')).trim()
}

export function expectedFor(
  catalog: Catalog,
  c: BenchCase,
  dataVersion: string,
): Expected {
  const { wallet, purchase, merchant } = buildCase(catalog, c)
  const rec = recommend(catalog, wallet, purchase, merchant, {
    today: caseDate(c),
  })
  const ranked = rec.ranked.map((r) => ({
    cardId: r.cardId,
    cardName: r.cardName,
    returnPct: r.effectiveReturnPct,
    matchedRule: r.matchedRule,
  }))
  const pick = rec.decision
    ? rec.ranked.find((r) => r.cardId === rec.decision?.cardId)
    : undefined
  return {
    dataVersion,
    cardId: pick?.cardId ?? null,
    cardName: pick?.cardName ?? null,
    returnPct: pick?.effectiveReturnPct ?? null,
    matchedRule: pick?.matchedRule ?? null,
    why: pick?.reasoning[0] ?? null,
    ranked,
    excluded: rec.excluded.map((e) => ({
      cardId: e.cardId,
      cardName: e.cardName,
      reason: e.reason,
    })),
    assumptions: rec.assumptions,
    warnings: rec.warnings,
  }
}
