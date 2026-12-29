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

describe('an online shopping pick covers groceries bought only online', () => {
  const ID = 'bank-of-america-customized-cash-rewards'
  const held = WalletSchema.parse({
    cards: [
      {
        id: ID,
        chosen: {
          period: '2026',
          picks: { 'three-percent': ['online-shopping'] },
        },
      },
    ],
  })
  const paid = (typed: string, channel: Channel | null = null) =>
    recommend(
      catalog,
      held,
      purchase(typed, { channel }),
      resolvePlace(catalog, typed, channel),
    )

  test.each([
    'instacart',
    'instacart.com',
    'freshdirect',
    'amazon fresh',
    'grocery delivery',
  ])('%s', (typed) => {
    expect(paid(typed).ranked[0]?.rate).toBe(3)
    expect(paid(typed).assumptions.join(' ')).toContain(
      'Assumes an online purchase',
    )
  })

  test('not when the person says it is in store', () => {
    expect(paid('instacart', 'in_store').ranked[0]?.rate).toBe(1)
    expect(rate('instacart', 'in_store')).toBe(3)
  })

  test.each(['instacart', 'freshdirect', 'amazon fresh', 'home chef'])(
    '%s in store never says online rates do not apply',
    (typed) => {
      const said = answer(typed, 'in_store')
      expect(said.ranked[0]?.rate).toBe(3)
      expect(said.assumptions.join(' ')).not.toContain("don't apply")
    },
  )

  test('a supermarket still counts as in store until said', () => {
    expect(paid('kroger').ranked[0]?.rate).toBe(2)
    expect(paid('kroger.com').ranked[0]?.rate).toBe(3)
  })
})
