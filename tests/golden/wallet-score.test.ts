import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  scratchBest,
  walletScore,
  type ScoreInput,
  type ScratchBest,
  type WalletScore,
} from '../../src/engine/wallet-score.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import {
  answered,
  CASH_PLUS_PICKS,
  CASHBACK_NINE,
  CHASE_TRIO,
  DISCOVER_Q4,
  exampleInput,
  FLEX_Q4,
  GOLD_CSP_DC,
  NO_FEE_FOUR,
  ORDINARY,
  plain,
  PREMIUM_TRIO,
  SCORE_TODAY,
  typical,
  withCard,
} from './score-wallets.ts'

let catalog: Catalog
let scratch: ScratchBest | null
let prime: ScratchBest | null

beforeAll(async () => {
  catalog = await loadCatalog()
  scratch = scratchBest(catalog, plain([]), SCORE_TODAY, typical(catalog))
  prime = scratchBest(
    catalog,
    plain([], ['amazon-prime']),
    SCORE_TODAY,
    typical(catalog),
  )
}, 60_000)

function score(input: ScoreInput): WalletScore {
  const s = walletScore(catalog, input, SCORE_TODAY, typical(catalog), {
    scratch: input.memberships.includes('amazon-prime') ? prime : scratch,
  })
  if (s === null) throw new Error('no score')
  return s
}

describe(
  'the earnrate score, pinned from the 1.5 score table',
  { timeout: 60_000 },
  () => {
    test('the from-scratch best is the Blue Cash Preferred and Cash+ pair', () => {
      expect(scratch?.cardIds).toEqual([
        'amex-blue-cash-preferred',
        'usbank-cash-plus',
      ])
      expect(scratch?.net).toBeCloseTo(698.2, 1)
    })

    test('Citi Double Cash alone: 71, against the from-scratch best', () => {
      const s = score(plain(['citi-double-cash']))
      expect(s.score).toBe(71)
      expect(s.rank).toBe('3x')
      expect(s.yardstickKind).toBe('scratch')
      expect(Math.round(s.net)).toBe(499)
      expect(s.creditsUnanswered).toBe(0)
    })

    test('Freedom Unlimited + Freedom Flex: 77 with the quarter activated, 73 without', () => {
      const ids = ['chase-freedom-unlimited', 'chase-freedom-flex']
      const set = withCard(plain(ids), 'chase-freedom-flex', {
        activated: FLEX_Q4,
      })
      expect(score(set).score).toBe(77)
      expect(score(set).yardstickKind).toBe('add')
      expect(score(plain(ids)).score).toBe(73)
    })

    test('the Chase trio: 82 with the hotel credit used, 79 with the quarter not activated', () => {
      const base = answered(catalog, plain(CHASE_TRIO), ORDINARY)
      const set = withCard(base, 'chase-freedom-flex', { activated: FLEX_Q4 })
      const now = score(set)
      expect(now.score).toBe(82)
      expect(now.todos).toEqual([])
      const left = score(base)
      expect(left.score).toBe(79)
      expect(Math.round(left.net)).toBe(555)
      expect(Math.round(left.netSetUp)).toBe(582)
      const [todo] = left.raise
      expect(todo).toMatchObject({
        kind: 'todo',
        action: 'activate',
        cardId: 'chase-freedom-flex',
        points: 3,
      })
      expect(left.rows.setUp).toEqual({ points: 3, todos: 1 })
    })

    test('Gold + Sapphire Preferred + Double Cash: 43, 88, 92 as credits are answered', () => {
      const base = plain(GOLD_CSP_DC)
      const unanswered = score(base)
      expect(unanswered.score).toBe(43)
      expect(unanswered.creditsUnanswered).toBeGreaterThan(0)
      expect(unanswered.raise.at(-1)).toMatchObject({
        kind: 'card',
        cardId: 'usbank-cash-plus',
      })
      const ordinary = score(answered(catalog, base, ORDINARY))
      expect(ordinary.score).toBe(88)
      expect(ordinary.creditsUnanswered).toBe(0)
      expect(Math.round(ordinary.net)).toBe(644)
      expect(Math.round(ordinary.yardstick)).toBe(729)
      expect(ordinary.yardstickKind).toBe('add')
      expect(ordinary.cardPoints[0]).toMatchObject({
        cardId: 'usbank-cash-plus',
        points: 12,
      })
      for (const c of ordinary.cardPoints)
        expect(Math.round(c.dollars)).toBeGreaterThanOrEqual(25)
      expect(score(answered(catalog, base, 'all')).score).toBe(92)
    })

    test('the nine-card example wallet: 60 and 96 as the file stands, 61 and 97 with the quarter activated', async () => {
      const file = await exampleInput(catalog)
      const middle = answered(catalog, file, ORDINARY)
      expect(score(file).score).toBe(60)
      expect(score(middle).score).toBe(96)
      const active = (i: ScoreInput) =>
        withCard(i, 'chase-freedom-flex', { activated: FLEX_Q4 })
      expect(score(active(file)).score).toBe(61)
      const s = score(active(middle))
      expect(s.score).toBe(97)
      expect(s.rank).toBe('10x')
      // Altitude Connect adds about $25 a year: at the line, so it counts.
      expect(s.yardstickKind).toBe('add')
      expect(s.rows.cards.cardId).toBe('usbank-altitude-connect')
      expect(Math.round(s.yardstick - s.netSetUp)).toBe(25)
      expect(s.raise.at(-1)).toMatchObject({
        kind: 'card',
        cardId: 'usbank-altitude-connect',
      })
    })

    test('the no-fee four: 84 with the Cash+ picks not made, 94 once made', () => {
      const base = answered(catalog, plain(NO_FEE_FOUR), ORDINARY)
      const left = score(base)
      expect(left.score).toBe(84)
      expect(left.raise[0]).toMatchObject({
        kind: 'todo',
        action: 'pick',
        cardId: 'usbank-cash-plus',
        points: 10,
      })
      const made = withCard(base, 'usbank-cash-plus', {
        picks: CASH_PLUS_PICKS,
      })
      expect(score(made).score).toBe(94)
    })

    test('Platinum + Gold + Sapphire Reserve: 0 with no credits used, and no minus anywhere', () => {
      const none = score(answered(catalog, plain(PREMIUM_TRIO), 'none'))
      expect(none.score).toBe(0)
      expect(none.rank).toBe('1x')
      expect(none.net).toBeLessThan(0)
      expect(score(plain(PREMIUM_TRIO)).score).toBe(0)
    })

    test('the cash-back nine reaches 100: no card adds $25 a year', () => {
      let input = answered(catalog, plain(CASHBACK_NINE, ['amazon-prime']), {
        'amex-blue-cash-preferred': ['disney-streaming'],
      })
      input = withCard(input, 'chase-freedom-flex', { activated: FLEX_Q4 })
      input = withCard(input, 'discover-it-cash-back', {
        activated: DISCOVER_Q4,
      })
      input = withCard(input, 'usbank-cash-plus', { picks: CASH_PLUS_PICKS })
      input = withCard(input, 'citi-custom-cash', {
        picks: { 'top-category': ['restaurants'] },
      })
      input = withCard(input, 'bank-of-america-customized-cash-rewards', {
        picks: { 'three-percent': ['travel'] },
      })
      const s = score(input)
      expect(s.score).toBe(100)
      expect(s.rank).toBe('10x')
      expect(s.next).toBeNull()
      expect(s.rows.cards).toEqual({ points: 0, cardId: null })
      expect(s.raise).toEqual([])
      expect(Math.round(s.net)).toBe(1041)
    })

    test('no cards, no score', () => {
      expect(
        walletScore(catalog, plain([]), SCORE_TODAY, typical(catalog)),
      ).toBeNull()
      expect(
        walletScore(
          catalog,
          plain(['no-such-card']),
          SCORE_TODAY,
          typical(catalog),
        ),
      ).toBeNull()
    })

    test('the from-scratch best gives the same score passed in or worked out', () => {
      const input = plain(['citi-double-cash'])
      const worked = walletScore(catalog, input, SCORE_TODAY, typical(catalog))
      expect(worked?.score).toBe(score(input).score)
      expect(worked?.scratch).toEqual(score(input).scratch)
    })
  },
)
