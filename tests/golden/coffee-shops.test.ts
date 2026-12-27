import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { askedScope, purchaseScope } from '../../src/engine/text.ts'
import { formatExploration } from '../../src/format/explore.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import {
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-27'
const place = (typed: string) => resolvePlace(catalog, typed, null)
const walletOf = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const answer = (typed: string, ids: string[], country = 'US') =>
  recommend(
    catalog,
    walletOf(...ids),
    { ...purchase(typed, { date: DATE }), country },
    place(typed),
    { today: DATE },
  )
const everyCard = (typed: string, country = 'US') =>
  exploreCards(
    catalog,
    {
      merchant: typed,
      category: null,
      amount: null,
      channel: null,
      date: DATE,
      country,
    },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )

describe('#75 a cafe is ranked at coffee shops, not on fast food', () => {
  const COFFEE = 'Ranks purchases at coffee shops.'
  const FAST = 'Ranks purchases on fast food.'

  goldenTest.each(['cafe', 'Café', 'cafes', 'coffee', 'a coffee shop'])(
    '#75a "%s"',
    (typed) => {
      const m = place(typed)
      expect(m.category).toBe('dining.fast_food')
      expect(purchaseScope(catalog, m)).toBe(COFFEE)
      expect(askedScope(catalog, m)).toBe(COFFEE)
      const own = formatRecommendation(
        answer(typed, ['amex-gold']),
        purchase(typed, { date: DATE }),
        catalog,
      )
      const every = formatExploration(everyCard(typed), catalog, false)
      for (const text of [own, every]) {
        expect(text.split(COFFEE)).toHaveLength(2)
        expect(text).not.toContain(FAST)
      }
    },
  )

  goldenTest('#75b fast food says fast food, and dining restaurants', () => {
    expect(purchaseScope(catalog, place('fast food'))).toBe(FAST)
    expect(purchaseScope(catalog, place('fast food restaurants'))).toBe(FAST)
    expect(
      purchaseScope(
        catalog,
        withCallerCategory(place('cafe'), 'dining', catalog),
      ),
    ).toBe('Ranks purchases at restaurants.')
  })

  goldenTest.each([
    'fast-food restaurants',
    'takeout',
    'restaurant',
    'dining',
    'lunch',
    'groceries',
  ])('#75c "%s" taken as fast food says fast food', (typed) => {
    const m = withCallerCategory(place(typed), 'dining.fast_food', catalog)
    expect(m.category).toBe('dining.fast_food')
    expect(purchaseScope(catalog, m)).toBe(FAST)
  })
})
