import { describe, expect, expectTypeOf, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { usableAt } from '../../src/engine/evaluate.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { ABROAD, recommend } from '../../src/engine/recommend.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const catalog = await loadCatalog()
const gold = 'amex-gold'
const double = 'citi-double-cash'
const visa = 'citi-costco-anywhere-visa'
const wallet = WalletSchema.parse({
  cards: [{ id: gold }, { id: double }, { id: visa }],
})
const unchecked = 'Card acceptance unchecked here.'
const japan = purchase('Costco', { country: 'JP', channel: 'in_store' })

describe('#4 Costco network acceptance', () => {
  test('network checks require an explicit country', () => {
    expectTypeOf(usableAt).parameter(2).toEqualTypeOf<string>()
  })

  test('in Japan, ranks all three cards after foreign fees and flags unchecked acceptance once', () => {
    const rec = recommend(catalog, wallet, japan)
    expect(rec.decision).toMatchObject({ cardId: visa, confidence: 'medium' })
    expect(rec.excluded).toEqual([])
    expect(rec.merchant.accepts).toBeNull()
    expect(rec.ranked.map((r) => [r.cardId, r.effectiveReturnPct])).toEqual([
      [visa, 2],
      [gold, 1],
      [double, -1],
    ])
    const text = formatRecommendation(rec, japan, catalog)
    expect(text.split(unchecked)).toHaveLength(2)
    expect(text).not.toMatch(/takes only|Warehouse registers|Can't use here/)
  })

  test.each(['US', 'PR'])(
    'in %s, still takes only Visa in-store',
    (country) => {
      const rec = recommend(catalog, wallet, { ...japan, country })
      expect(rec.decision?.cardId).toBe(visa)
      expect(rec.excluded.map((e) => e.cardId)).toEqual([gold, double])
      expect(rec.notes).not.toContain(unchecked)
    },
  )

  test.each(['Costco', 'Costco Gas', 'Costco.com', 'Costco Travel'])(
    '%s abroad ignores channel and store network limits',
    (merchant) => {
      const asked = purchase(merchant, { country: ABROAD })
      const rec = recommend(catalog, wallet, asked)
      expect(rec.excluded).toEqual([])
      expect(rec.notes).toContain(unchecked)
      expect(formatRecommendation(rec, asked, catalog)).not.toMatch(
        /takes cards differently|Warehouse registers/,
      )
    },
  )

  test('with only Mastercard, suggests ordering online only at home', () => {
    const one = WalletSchema.parse({ cards: [{ id: double }] })
    const abroad = recommend(catalog, one, japan)
    expect(abroad.decision?.cardId).toBe(double)
    expect(abroad.warnings.join(' ')).not.toContain('Ordering online instead?')
    const home = recommend(catalog, one, { ...japan, country: 'US' })
    expect(home.warnings.join(' ')).toContain('Ordering online instead?')
  })

  test('every-card answers flag only stores with network limits', () => {
    const answer = (merchant: string) =>
      exploreCards(
        catalog,
        { ...japan, merchant, category: null },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
    const costco = answer('Costco')
    expect(costco.merchant.accepts).toBeNull()
    expect(costco.excluded).toEqual([])
    expect(costco.notes).toContain(unchecked)
    expect(answer('Target').notes ?? []).not.toContain(unchecked)
  })
})
