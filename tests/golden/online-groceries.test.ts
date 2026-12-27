import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { PICKUP_ASSUMPTION } from '../../src/engine/text.ts'
import type { Channel } from '../../src/engine/types.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const catalog = await loadCatalog()
const wallet = WalletSchema.parse({
  cards: [{ id: 'chase-sapphire-preferred' }],
})

const answer = (typed: string, channel: Channel | null = null) =>
  recommend(
    catalog,
    wallet,
    purchase(typed, { channel }),
    resolvePlace(catalog, typed, channel),
  )
const rate = (typed: string, channel: Channel | null = null) =>
  answer(typed, channel).ranked[0]?.rate

describe('Sapphire Preferred earns 3x on groceries ordered online', () => {
  test.each([
    ['kroger.com', null],
    ['kroger online', null],
    ['kroger', 'online'],
    ['whole foods', 'online'],
    ['groceries', 'online'],
    ['instacart', null],
    ['home chef', null],
  ] as const)('%s, channel %s', (typed, channel) => {
    expect(rate(typed, channel)).toBe(3)
    expect(answer(typed, channel).decision?.confidence).toBe('high')
  })

  test('at every supermarket but a pharmacy counter', () => {
    const { seed, overrides } = catalog.merchants
    const stores = [...seed, ...overrides].filter(
      (m) => m.category === 'grocery.supermarket',
    )
    const left = stores.filter((m) => rate(m.name, 'online') !== 3)
    expect(stores.length).toBeGreaterThan(100)
    expect(left.map((m) => m.id).sort()).toEqual([
      'h-e-b-pharmacy',
      'kroger-pharmacy',
      'publix-pharmacy',
    ])
  })
})

describe('and 1x on the rest', () => {
  test.each([
    ['kroger', null],
    ['kroger', 'in_store'],
    ['groceries', null],
    ['walmart.com', null],
    ['target.com', null],
    ['costco.com', null],
    ['sams club', 'online'],
    ['total wine', 'online'],
    ['kroger gift card', 'online'],
    ['kroger.com gift card', null],
    ['instacart gift card', null],
  ] as const)('%s, channel %s', (typed, channel) => {
    expect(rate(typed, channel)).toBe(1)
  })

  test('a pickup order is likely, since paying online would earn more', () => {
    const said = answer('kroger pickup')
    expect(said.decision).toMatchObject({
      effectiveReturnPct: 1,
      confidence: 'medium',
    })
    expect(said.assumptions).toContain(PICKUP_ASSUMPTION)
  })
})
