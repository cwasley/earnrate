import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'

const catalog = await loadCatalog()
const find = (typed: string) => resolvePlace(catalog, typed, null)

describe('a known store’s other web address is that store’s site', () => {
  test.each([
    ['shop.lululemon.com', 'lululemon.com'],
    ['https://shop.lululemon.com/p/leggings', 'lululemon.com'],
    ['www.shop.lululemon.com', 'lululemon.com'],
    ['m.target.com', 'target.com'],
    ['mobile.walmart.com', 'walmart.com'],
    ['smile.amazon.com', 'amazon.com'],
    ['store.nike.com', 'nike.com'],
    ['m.uber.com', 'uber.com'],
    ['m.hilton.com', 'hilton.com'],
    ['m.kroger.com', 'kroger.com'],
  ])('%s is %s', (typed, address) => {
    expect(find(address).merchantId).not.toBeNull()
    expect(find(typed)).toEqual({ ...find(address), input: typed })
  })

  test('with words after it', () => {
    expect(find('m.target.com gift card')).toEqual({
      ...find('target.com gift card'),
      input: 'm.target.com gift card',
    })
  })
})

describe('an address that isn’t the store’s own stays unknown', () => {
  test.each([
    'pharmacy.kroger.com',
    'fuel.kroger.com',
    'travel.walmart.com',
    'photos.walgreens.com',
    'gas.samsclub.com',
    'shop.netflix.com',
    'shop.hilton.com',
    'store.delta.com',
    'mobile.xfinity.com',
    'shop.starbucks.com',
    'shop.kroger.com',
    'shop.aldi.us',
    'shop.sprouts.com',
    'store.publix.com',
    'shop.app',
    'shop.joesbikes.com',
    'shop.target.myshopify.com',
    'target.myshopify.com',
    'shop.square.site',
    'target.square.site',
    'shop.m.target.com',
    'shop.target',
    'm.target',
    'shoptarget.com',
    'm-target.com',
    'm.target.com.example.com',
    'm.target.com@example.com',
  ])('%s', (typed) => {
    expect(find(typed)).toMatchObject({ source: 'none', merchantId: null })
  })
})

describe('an address that is a store of its own keeps it', () => {
  test.each([
    ['shop.tiktok.com', 'tiktok-shop'],
    ['music.amazon.com', 'amazon-music'],
    ['store.playstation.com', 'playstation-store'],
  ])('%s', (typed, id) => {
    expect(find(typed).merchantId).toBe(id)
  })

  test('every address on file is still its own merchant’s', () => {
    const { seed, overrides } = catalog.merchants
    for (const m of [...seed, ...overrides])
      for (const domain of m.domains)
        expect(find(domain).merchantId, domain).toBe(m.id)
  })
})
