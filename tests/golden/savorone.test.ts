import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DECEMBER = '2026-12-24'
const holder = WalletSchema.parse({ cards: [{ id: 'capital-one-savorone' }] })
const pays = (merchant: string) =>
  recommend(
    catalog,
    holder,
    purchase(merchant, { date: DECEMBER }),
    resolvePlace(catalog, merchant, null),
    { travelSites: true },
  ).ranked[0]?.effectiveReturnPct

describe('Capital One SavorOne', () => {
  goldenTest.each([
    ['Safeway', 3],
    ['Chipotle', 3],
    ['Netflix', 3],
    ['Hulu', 3],
    ['Prime Video', 1],
    ['AMC Theatres', 3],
    ['Capital One Travel', 5],
    ['Capital One Entertainment', 8],
    ['Walmart', 1],
    ['Target', 1],
    ['Shell', 1],
    ['DraftKings', 0],
  ])('%s earns %d percent', (merchant, pct) => {
    expect(pays(merchant)).toBeCloseTo(pct)
  })

  goldenTest('costs $39 a year, with no welcome offer or foreign fee', () => {
    const card = catalog.cards.find((c) => c.id === 'capital-one-savorone')
    expect(card).toMatchObject({ annual_fee: 39, foreign_transaction_fee: 0 })
    expect(card?.welcome_offer).toBeUndefined()
  })

  goldenTest('ranks after Savor, which earns the same for no fee', () => {
    for (const merchant of ['Safeway', 'Chipotle', 'Netflix']) {
      const ranked = exploreCards(
        catalog,
        {
          merchant,
          category: null,
          amount: null,
          channel: null,
          date: DECEMBER,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      ).ranked.map((e) => e.cardId)
      const savor = ranked.indexOf('capital-one-savor')
      expect(savor, merchant).toBeGreaterThanOrEqual(0)
      expect(ranked.indexOf('capital-one-savorone'), merchant).toBeGreaterThan(
        savor,
      )
    }
  })
})
