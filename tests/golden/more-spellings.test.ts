import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import {
  normalizeMerchantName,
  resolvePlace,
} from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()

type Held = string | ({ id: string } & Record<string, unknown>)
const answer = (typed: string, cards: Held[], memberships: string[] = []) =>
  recommend(
    catalog,
    WalletSchema.parse({
      memberships,
      cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
    }),
    purchase(typed, { amount: 50 }),
    resolvePlace(catalog, typed, null),
    { today: TODAY },
  )
const pick = (typed: string, cards: Held[], memberships?: string[]) => {
  const { decision } = answer(typed, cards, memberships)
  return [
    decision?.cardId,
    decision?.effectiveReturnPct,
    decision?.confidence,
  ] as const
}

const SAVOR = 'capital-one-savor'
const DOUBLE = 'citi-double-cash'

describe('a few more spellings', () => {
  goldenTest.each([
    ['cosco', 'costco'],
    ['at cosco', 'costco'],
    ['cosco tires', 'costco'],
    ['cosco wholesale', 'costco'],
    ['cosco gas', 'costco-gas'],
    ['cosco travel', 'costco-travel'],
    ['cosco vacation', 'costco-travel'],
    ['cosco vacation package', 'costco-travel'],
    ['cosco vacation packages to hawaii', 'costco-travel'],
    ['amazn', 'amazon'],
    ['amazn fresh', 'amazon-fresh'],
    ['amazn music', 'amazon-music'],
    ['netflx', 'netflix'],
    ['chasetravel.com', 'chase-travel'],
    ['chasetravel', 'chase-travel'],
    ['Costco vacation package', 'costco-travel'],
    ['costco vacation package to hawaii', 'costco-travel'],
    ['costco', 'costco'],
    ['costco tires', 'costco'],
  ])('%s is %s', (typed, id) => {
    expect(resolvePlace(catalog, typed, null).merchantId).toBe(id)
  })

  goldenTest.each([
    'cosco car seat',
    'cosco stroller',
    'cosco shipping',
    'COSCO SHIPPING LINES',
  ])('%s is the brand or the freight company, never Costco', (typed) => {
    const found = resolvePlace(catalog, typed, null)
    expect([found.merchantId, found.source]).toEqual([null, 'none'])
  })

  goldenTest('cosco takes only Visa in store, so never Amex Gold', () => {
    const { decision, excluded } = answer('cosco', ['amex-gold', DOUBLE, SAVOR])
    expect(decision).toBeNull()
    expect(excluded.map((e) => e.cardId)).toContain('amex-gold')
    expect(pick('cosco', ['amex-gold', 'chase-freedom-unlimited'])[0]).toBe(
      'chase-freedom-unlimited',
    )
  })

  goldenTest('Chase Travel by its address earns Sapphire Reserve’s 8x', () => {
    const { ranked } = answer('chasetravel.com', ['chase-sapphire-reserve'])
    expect(ranked[0]?.rate).toBe(8)
  })

  goldenTest('a Costco vacation earns Costco Anywhere’s 3% on travel', () => {
    expect(
      pick(
        'Costco vacation package',
        ['citi-costco-anywhere-visa'],
        ['costco'],
      ).slice(0, 2),
    ).toEqual(['citi-costco-anywhere-visa', 3])
  })

  test('no misspelling is another store’s name or the start of one', () => {
    const stores = [...catalog.merchants.overrides, ...catalog.merchants.seed]
    for (const [typo, meant] of [
      ['cosco', 'costco'],
      ['amazn', 'amazon'],
      ['netflx', 'netflix'],
      ['chasetravel', 'chase-travel'],
    ] as const)
      for (const m of stores) {
        if (m.id.startsWith(meant) || (meant === 'amazon' && m.id === 'aws'))
          continue
        for (const name of [m.name, ...m.aliases, ...m.domains])
          expect(
            normalizeMerchantName(name).startsWith(typo),
            `${name} (${m.id})`,
          ).toBe(false)
      }
  })
})
