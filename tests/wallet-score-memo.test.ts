import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Spending } from '../src/engine/renewal.ts'
import {
  scratchBest,
  walletScore,
  type ScoreInput,
  type ScratchBest,
} from '../src/engine/wallet-score.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  answered,
  CASH_PLUS_PICKS,
  exampleInput,
  ORDINARY,
  plain,
  PREMIUM_TRIO,
  SCORE_TODAY,
  typical,
  withCard,
} from './golden/score-wallets.ts'

let catalog: Catalog
let scratch: ScratchBest | null

beforeAll(async () => {
  catalog = await loadCatalog()
  scratch = scratchBest(catalog, plain([]), SCORE_TODAY, typical(catalog))
}, 60_000)

function sameAsFresh(
  input: ScoreInput,
  spending: Spending = typical(catalog),
  today = SCORE_TODAY,
  given: ScratchBest | null = scratch,
) {
  const kept = walletScore(catalog, input, today, spending, { scratch: given })
  const fresh = walletScore(catalog, input, today, spending, {
    scratch: given,
    memo: false,
  })
  expect(kept).not.toBeNull()
  expect(kept).toStrictEqual(fresh)
  return kept
}

describe('the kept card-to-add search', () => {
  test('a run of credit answers scores exactly as from scratch at every step', async () => {
    for (const base of [
      await exampleInput(catalog),
      plain(PREMIUM_TRIO),
      plain(['amex-platinum']),
    ]) {
      const scores = new Set<number>()
      for (const used of [ORDINARY, 'all', 'none', ORDINARY] as const)
        scores.add(sameAsFresh(answered(catalog, base, used))?.score ?? -1)
      scores.add(sameAsFresh(base)?.score ?? -1)
      expect(scores.size).toBeGreaterThan(1)
    }
  }, 60_000)

  test('a change to the cards, picks, memberships, point values, spending or date is searched again', () => {
    const base = answered(catalog, plain(PREMIUM_TRIO), ORDINARY)
    sameAsFresh(base)
    sameAsFresh({ ...base, cards: base.cards.slice(0, 2) })
    sameAsFresh({ ...base, memberships: ['amazon-prime'] })
    sameAsFresh({ ...base, valuations: { MR: 2.2 } })
    const cashPlus = plain(['usbank-cash-plus', 'amex-gold'])
    sameAsFresh(cashPlus)
    sameAsFresh(
      withCard(cashPlus, 'usbank-cash-plus', { picks: CASH_PLUS_PICKS }),
    )
    const heavy = typical(catalog)
    sameAsFresh(base, {
      ...heavy,
      lines: heavy.lines.map((l) => ({ ...l, monthly: l.monthly * 3 })),
    })
    const january = '2027-01-04'
    sameAsFresh(
      base,
      typical(catalog),
      january,
      scratchBest(catalog, plain([]), january, typical(catalog)),
    )
  }, 60_000)
})
