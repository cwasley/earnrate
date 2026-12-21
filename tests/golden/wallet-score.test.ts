import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  raiseRowText,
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
  HOTEL_FIVE,
  NO_FEE_FOUR,
  ORDINARY,
  plain,
  PREMIUM_TRIO,
  SCORE_TODAY,
  typical,
  withAdded,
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

    test('Citi Double Cash alone: Blue Cash Preferred adds 16, to 87, or 89 with its Disney+ credit used', () => {
      const input = plain(['citi-double-cash'])
      const s = score(input)
      const row = s.raise.at(-1)
      if (row?.kind !== 'card') throw new Error('no card row')
      expect(row).toMatchObject({
        cardId: 'amex-blue-cash-preferred',
        points: 16,
      })
      expect(Math.round(row.dollars)).toBe(185)
      expect(s.rows.cards).toEqual({
        points: 16,
        cardId: 'amex-blue-cash-preferred',
      })
      const after = withAdded(input, row)
      expect(score(after).score).toBe(87)
      expect(score(answered(catalog, after, 'none')).score).toBe(87)
      expect(
        score(
          answered(catalog, after, {
            'amex-blue-cash-preferred': ['disney-streaming'],
          }),
        ).score,
      ).toBe(89)
    })

    test('Freedom Unlimited + Freedom Flex: 77 with the quarter activated, 75 without', () => {
      const ids = ['chase-freedom-unlimited', 'chase-freedom-flex']
      const set = withCard(plain(ids), 'chase-freedom-flex', {
        activated: FLEX_Q4,
      })
      expect(score(set).score).toBe(77)
      expect(score(set).yardstickKind).toBe('add')
      expect(score(plain(ids)).score).toBe(75)
    })

    test('the Chase trio: 81 with the hotel credit used, 79 with the quarter not activated', () => {
      const base = answered(catalog, plain(CHASE_TRIO), ORDINARY)
      const set = withCard(base, 'chase-freedom-flex', { activated: FLEX_Q4 })
      const now = score(set)
      expect(now.score).toBe(81)
      expect(now.todos).toEqual([])
      const left = score(base)
      expect(left.score).toBe(79)
      expect(Math.round(left.net)).toBe(564)
      expect(Math.round(left.netSetUp)).toBe(581)
      const [todo] = left.raise
      expect(todo).toMatchObject({
        kind: 'todo',
        action: 'activate',
        cardId: 'chase-freedom-flex',
        points: 2,
      })
      expect(left.rows.setUp).toEqual({ points: 2, todos: 1 })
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
      expect(ordinary.rows.cards).toEqual({
        points: 6,
        cardId: 'usbank-cash-plus',
      })
      const row = ordinary.raise.at(-1)
      if (row?.kind !== 'card') throw new Error('no card row')
      expect(Math.round(row.dollars)).toBe(85)
      expect(
        score(withAdded(answered(catalog, base, ORDINARY), row)).score,
      ).toBe(94)
      expect(score(answered(catalog, base, 'all')).score).toBe(92)
    })

    test('the nine-card example wallet: 62 and 95 as the file stands, 63 and 95 with the quarter activated', async () => {
      const file = await exampleInput(catalog)
      const middle = answered(catalog, file, ORDINARY)
      expect(score(file).score).toBe(62)
      expect(score(middle).score).toBe(95)
      const active = (i: ScoreInput) =>
        withCard(i, 'chase-freedom-flex', { activated: FLEX_Q4 })
      expect(score(active(file)).score).toBe(63)
      const s = score(active(middle))
      expect(s.score).toBe(95)
      expect(s.rank).toBe('5x')
      expect(s.yardstickKind).toBe('add')
      expect(s.rows.cards.cardId).toBe('usbank-altitude-connect')
      expect(Math.round(s.yardstick - s.netSetUp)).toBe(42)
      const row = s.raise.at(-1)
      expect(row).toMatchObject({
        kind: 'card',
        cardId: 'usbank-altitude-connect',
        points: 5,
      })
      if (row?.kind !== 'card') throw new Error('no card row')
      expect(score(withAdded(active(middle), row)).score).toBe(100)
    })

    test('the no-fee four: 81 with the Cash+ picks not made, 90 once made', () => {
      const base = answered(catalog, plain(NO_FEE_FOUR), ORDINARY)
      const left = score(base)
      expect(left.score).toBe(81)
      expect(left.raise[0]).toMatchObject({
        kind: 'todo',
        action: 'pick',
        cardId: 'usbank-cash-plus',
        points: 9,
      })
      const made = withCard(base, 'usbank-cash-plus', {
        picks: CASH_PLUS_PICKS,
      })
      expect(score(made).score).toBe(90)
    })

    test('Platinum + Gold + Sapphire Reserve: 0 with no credits used, and no minus anywhere', () => {
      const none = score(answered(catalog, plain(PREMIUM_TRIO), 'none'))
      expect(none.score).toBe(0)
      expect(none.rank).toBe('1x')
      expect(none.net).toBeLessThan(0)
      expect(score(plain(PREMIUM_TRIO)).score).toBe(0)
    })

    test('Platinum alone, no credits used: 0, and the card worth adding is still named, with no points', () => {
      const input = answered(catalog, plain(['amex-platinum']), 'none')
      const s = score(input)
      expect(s.score).toBe(0)
      expect(s.rows.cards).toEqual({
        points: 0,
        cardId: 'amex-blue-cash-preferred',
      })
      const row = s.raise.at(-1)
      if (row?.kind !== 'card') throw new Error('no card row')
      expect(row.points).toBe(0)
      expect(Math.round(row.dollars)).toBe(271)
      expect(raiseRowText(row)).toBe('A card to add')
      expect(score(withAdded(input, row)).score).toBe(0)
    })

    test('the cash-back nine: 97, and 100 with Altitude Connect, which adds $32 a year', () => {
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
      expect(s.score).toBe(97)
      expect(s.rank).toBe('10x')
      expect(s.rows.cards).toEqual({
        points: 3,
        cardId: 'usbank-altitude-connect',
      })
      expect(Math.round(s.net)).toBe(1050)
      const row = s.raise.at(-1)
      if (row?.kind !== 'card') throw new Error('no card row')
      expect(Math.round(row.dollars)).toBe(32)
      expect(score(withAdded(input, row)).score).toBe(100)
    })

    test('three hotel cards, Sapphire Preferred and Freedom Unlimited, every credit used: no card row, since Blue Cash Preferred would take it from 96 to 95', () => {
      // Without Credit One Wander, which adds a little to this wallet (the
      // next test), so the best card left is one that would lower it.
      const without = {
        ...catalog,
        cards: catalog.cards.filter((c) => c.id !== 'credit-one-wander-amex'),
      }
      const own = scratchBest(without, plain([]), SCORE_TODAY, typical(without))
      const at = (i: ScoreInput) => {
        const s = walletScore(without, i, SCORE_TODAY, typical(without), {
          scratch: own,
        })
        if (s === null) throw new Error('no score')
        return s
      }
      const input = answered(without, plain(HOTEL_FIVE), 'all')
      const s = at(input)
      expect(s.score).toBe(96)
      expect(s.rows.cards.cardId).toBe('amex-blue-cash-preferred')
      expect(s.raise.some((r) => r.kind === 'card')).toBe(false)
      expect(s.cardPoints).toEqual([])
      const after = withAdded(input, {
        cardId: 'amex-blue-cash-preferred',
        done: { picks: {}, activated: [] },
      })
      expect(at(after).score).toBe(95)
    })

    test('the same five: Credit One Wander adds under a point, so its card row has none', () => {
      const s = score(answered(catalog, plain(HOTEL_FIVE), 'all'))
      expect(s.score).toBe(96)
      expect(s.rows.cards).toEqual({
        points: 0,
        cardId: 'credit-one-wander-amex',
      })
      expect(s.cardPoints).toEqual([
        expect.objectContaining({
          cardId: 'credit-one-wander-amex',
          points: 0,
        }),
      ])
    })

    test('Blue Cash Everyday + Cash+ + Active Cash with ThankYou points at 1.9¢: Strata Premier adds 28, since Double Cash then pools into it', () => {
      const input: ScoreInput = {
        ...plain([
          'amex-blue-cash-everyday',
          'usbank-cash-plus',
          'wells-fargo-active-cash',
        ]),
        valuations: { TYP: 1.9 },
      }
      const own = scratchBest(catalog, input, SCORE_TODAY, typical(catalog))
      const at = (i: ScoreInput) => {
        const s = walletScore(catalog, i, SCORE_TODAY, typical(catalog), {
          scratch: own,
        })
        if (s === null) throw new Error('no score')
        return s
      }
      const s = at(input)
      const row = s.raise.at(-1)
      if (row?.kind !== 'card') throw new Error('no card row')
      expect(row.cardId).toBe('citi-strata-premier')
      expect(s.score).toBe(53)
      expect(row.points).toBe(28)
      const after = at(withAdded(input, row))
      expect(after.score).toBe(81)
      expect(after.rows.cards.cardId).toBe('citi-double-cash')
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
