import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Spending } from '../src/engine/renewal.ts'
import {
  cardToAddPoints,
  scratchBest,
  walletScore,
  walletScoreFirst,
  withCardPoints,
  type ScoreInput,
  type ScratchBest,
} from '../src/engine/wallet-score.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  answered,
  CASHBACK_NINE,
  exampleInput,
  HOTEL_FIVE,
  ORDINARY,
  plain,
  PREMIUM_TRIO,
  SCORE_TODAY,
  typical,
} from './golden/score-wallets.ts'

const today = SCORE_TODAY
let catalog: Catalog
let scratch: ScratchBest | null
let spending: Spending

beforeAll(async () => {
  catalog = await loadCatalog()
  spending = typical(catalog)
  scratch = scratchBest(catalog, plain([]), today, spending)
}, 60_000)

// The two calls, then the one: each must give what the whole score gives
// with nothing kept.
function twoCallsAsOne(input: ScoreInput) {
  const fresh = walletScore(catalog, input, today, spending, {
    scratch,
    memo: false,
  })
  const first = walletScoreFirst(catalog, input, today, spending, { scratch })
  expect(first).not.toBeNull()
  if (first === null) return
  expect(first.cardPoints).toBeNull()
  expect(first.rows.cards.points).toBeNull()
  const card = cardToAddPoints(catalog, input, today, spending, first)
  expect(withCardPoints(first, card ?? null)).toStrictEqual(fresh)
  expect(
    walletScore(catalog, input, today, spending, { scratch }),
  ).toStrictEqual(fresh)
  // Kept now, so the first call can finish in place.
  const again = walletScoreFirst(catalog, input, today, spending, { scratch })
  if (again === null) return
  const kept = cardToAddPoints(catalog, input, today, spending, again, {
    kept: true,
  })
  expect(kept).not.toBeUndefined()
  expect(withCardPoints(again, kept ?? null)).toStrictEqual(fresh)
  const none = walletScoreFirst(catalog, input, today, spending, {
    scratch,
    memo: false,
  })
  if (none === null) return
  expect(
    withCardPoints(
      none,
      cardToAddPoints(catalog, input, today, spending, none, { memo: false }) ??
        null,
    ),
  ).toStrictEqual(fresh)
  return first
}

describe('the score in two parts', () => {
  test('the number first, then the card to add, equals the whole score', async () => {
    const example = await exampleInput(catalog)
    let pending = 0
    for (const base of [
      example,
      plain(PREMIUM_TRIO),
      plain(HOTEL_FIVE),
      plain(CASHBACK_NINE),
      plain(['amex-platinum']),
      plain(['citi-double-cash']),
    ])
      for (const used of [ORDINARY, 'all', 'none'] as const) {
        const first = twoCallsAsOne(answered(catalog, base, used))
        if (first?.pending) {
          pending++
          const row = first.raise.find((r) => r.kind === 'card')
          expect(row?.cardId).toBe(first.pending.cardId)
          expect(row?.points).toBeNull()
          expect(first.rows.cards.cardId).toBe(first.pending.cardId)
        }
      }
    expect(pending).toBeGreaterThan(0)
  }, 120_000)

  test('a search not kept yet is left for the second call', async () => {
    const fresh = await loadCatalog()
    const input = plain(PREMIUM_TRIO)
    const first = walletScoreFirst(fresh, input, today, spending, { scratch })
    expect(first?.pending).not.toBeNull()
    if (!first) return
    expect(
      cardToAddPoints(fresh, input, today, spending, first, { kept: true }),
    ).toBeUndefined()
    expect(
      cardToAddPoints(fresh, input, today, spending, first, { kept: true }),
    ).toBeUndefined()
    cardToAddPoints(fresh, input, today, spending, first)
    expect(
      cardToAddPoints(fresh, input, today, spending, first, { kept: true }),
    ).not.toBeUndefined()
  }, 60_000)
})
