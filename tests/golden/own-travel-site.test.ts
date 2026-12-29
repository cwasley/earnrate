import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const catalog = await loadCatalog()
const DATE = '2026-12-28'
const find = (typed: string) => resolvePlace(catalog, typed, null)
const pick = (typed: string) =>
  recommend(
    catalog,
    WalletSchema.parse({ cards: [{ id: 'citi-costco-anywhere-visa' }] }),
    purchase(typed, { date: DATE }),
    find(typed),
    { today: DATE },
  ).decision

describe('#82 a trip bought at a store with a travel site of its own', () => {
  test.each([
    'Costco cruise',
    'costco cruises',
    'Costco rental car',
    'costco car rental',
    'Costco hotel',
    'Costco flights',
    'costco plane tickets',
    'costco cruise to alaska',
    'costco hotel in paris',
    'costco cruise deposit',
    'costco.com hotel',
    'costco wholesale cruise',
    'cosco cruise',
    'costco hotel online',
    'costco hotel room',
    'costco hotel stay',
    'costco cruise package',
    'costco online cruise',
    'hotel at costco',
    'cruise through costco',
    'book a hotel at costco',
    'costco alaska cruise',
    'costco new york hotel',
    'costco hawaii flights to maui',
    'alaska cruise through costco',
  ])('#82a "%s" is Costco Travel', (typed) => {
    expect(find(typed)).toMatchObject({
      merchantId: 'costco-travel',
      confidence: 'high',
    })
    expect(pick(typed)?.effectiveReturnPct).toBe(3)
  })

  test.each([
    'costco cheap flights',
    'costco cheap cruises',
    'cheap flights at costco',
  ])('#82f "%s" is Costco Travel, never less than likely', (typed) => {
    expect(find(typed).merchantId).toBe('costco-travel')
    expect(find(typed).confidence).not.toBe('low')
    expect(pick(typed)?.effectiveReturnPct).toBe(3)
  })

  test.each([
    ['costco disney cruise', 'Disney Cruise Line'],
    ['costco royal caribbean cruise', 'Royal Caribbean'],
    ['costco delta flights', 'Delta Air Lines'],
    ['costco united airlines tickets', 'United Airlines'],
    ['costco hertz rental car', 'Hertz'],
    ['disney cruise through costco', 'Disney Cruise Line'],
    ['royal caribbean through costco', 'Royal Caribbean'],
    ['hilton through costco', 'Hilton'],
    ['hilton hotel at costco', 'Hilton'],
    ['delta flights through costco', 'Delta Air Lines'],
  ])('#82g "%s" is that brand through Costco Travel', (typed, brand) => {
    expect(find(typed)).toMatchObject({
      merchantId: 'costco-travel',
      resolvedName: `${brand} through Costco Travel`,
      confidence: 'high',
    })
    expect(pick(typed)?.effectiveReturnPct).toBe(3)
  })

  test.each([
    ['costco', 'costco'],
    ['costco gas', 'costco-gas'],
    ['gas at costco', 'costco-gas'],
    ['costco tires', 'costco'],
    ['costco hot dog', 'costco'],
    ['costco hotel sheets', 'costco'],
    ['costco hotel towels', 'costco'],
    ['costco cruise wear', 'costco'],
    ['costco hotel room spray', 'costco'],
    ['costco cruise gift card', 'costco'],
    ['costco flight simulator', 'costco'],
    ['costco car', 'costco'],
    ['costco car battery', 'costco'],
    ['costco luggage', 'costco'],
    ['costco delta faucet', 'costco'],
    ['costco delta', 'costco'],
    ['costco viking range', 'costco'],
    ['costco hilton towels', 'costco'],
    ['costco disney', 'costco'],
    ['costco alaska salmon', 'costco'],
    ['costco pet hotel', 'costco'],
    ['costco disney cruise gift card', 'costco'],
    ['costco cheap hotel sheets', 'costco'],
  ])('#82b "%s" is not', (typed, merchantId) => {
    expect(find(typed).merchantId).toBe(merchantId)
    expect(pick(typed)?.effectiveReturnPct).toBe(
      pick(merchantId)?.effectiveReturnPct,
    )
  })

  test.each([
    ['sams club hotel', 'sams-club'],
    ['target hotel', 'target'],
    ['walmart cruise', 'walmart'],
    ['delta hotel', 'delta'],
    ['shell through costco', 'shell'],
    ['delta faucet through costco', 'delta'],
    ['hilton through target', 'hilton'],
    ['hilton with costco', 'hilton'],
    ['delta using costco', 'delta'],
    ['hertz with costco', 'hertz'],
  ])('#82c a store with no such site stays itself: %s', (typed, merchantId) => {
    expect(find(typed).merchantId).toBe(merchantId)
  })

  test.each([
    ['chase travel.com', 'chase-travel'],
    ['travel.chase.com', 'chase-travel'],
    ['https://travel.chase.com/hotels', 'chase-travel'],
    ['costco travel.com', 'costco-travel'],
    ['citi travel.com', 'citi-travel'],
  ])('#82d "%s" is that travel site', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId, channel: 'online' })
  })

  test.each(['travel.walmart.com', 'travel.chase.com.example.com'])(
    '#82e "%s" is nobody’s',
    (typed) => {
      expect(find(typed).source).toBe('none')
    },
  )
})
