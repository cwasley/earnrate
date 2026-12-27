import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { LIKELY_ANSWER } from '../../src/engine/text.ts'
import type { Channel } from '../../src/engine/types.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolveLine } from '../../src/import/analyze.ts'
import { byAmount, resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const catalog = await loadCatalog()
const wallet = WalletSchema.parse({
  cards: [{ id: 'citi-double-cash' }, { id: 'amex-blue-cash-everyday' }],
})
const find = (typed: string, channel: Channel | null = null) =>
  resolvePlace(catalog, typed, channel)
const answer = (typed: string, channel: Channel | null = null) =>
  recommend(catalog, wallet, purchase(typed, { channel }), find(typed, channel))
const everyCard = (merchant: string) =>
  exploreCards(
    catalog,
    { merchant, category: null, amount: null, date: TODAY, channel: null },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )
const rate = (e: { cardId: string; effectiveReturnPct: number }) => [
  e.cardId,
  e.effectiveReturnPct,
]
const pick = (typed: string, channel: Channel | null = null) => {
  const top = answer(typed, channel).ranked[0]
  return [top?.cardId, top?.effectiveReturnPct]
}

describe('a store typed with words for its website is that store online', () => {
  test.each([
    ['best buy online', 'bestbuy.com'],
    ['Best Buy (online)', 'bestbuy.com'],
    ['best buy website', 'bestbuy.com'],
    ["Best Buy's website", 'bestbuy.com'],
    ['best buy on the web', 'bestbuy.com'],
    ['best buy on their website', 'bestbuy.com'],
    ['best buy online order', 'bestbuy.com'],
    ['best buy online store', 'bestbuy.com'],
    ['online best buy', 'bestbuy.com'],
    ['ordering online from best buy', 'bestbuy.com'],
    ['walmart online order', 'walmart.com'],
    ['gap online', 'gap.com'],
    ["macy's website", 'macys.com'],
    ['online target', 'target.com'],
    ['online order at target', 'target.com'],
    ['shop online at target', 'target.com'],
    ['groceries at target online', 'target.com'],
    ['online petsmart', 'petsmart.com'],
    ['petsmart online', 'petsmart.com'],
    ['shopping online at target', 'target.com'],
    ['online On The Border', 'ontheborder.com'],
    ['costco online', 'costco.com'],
    ['kroger online', 'kroger.com'],
  ])('%s is %s', (typed, address) => {
    const [said, site] = [find(typed), find(address)]
    expect(said).toMatchObject({
      merchantId: site.merchantId,
      category: site.category,
      likelyMcc: site.likelyMcc,
      accepts: site.accepts,
      channel: 'online',
      confidence: site.confidence,
      input: typed,
    })
    expect(pick(typed)).toEqual(pick(address))
  })

  test('the answer says online, and not that an address was given', () => {
    const text = formatRecommendation(
      answer('best buy online'),
      purchase('best buy online'),
      catalog,
    )
    expect(text).toMatch(/^Best Buy · online\n/)
    expect(text).toContain('Blue Cash Everyday Card: 3% back')
    expect(text).not.toContain('web address')
  })

  test('a place typed too is kept', () => {
    expect(find('best buy online in canada')).toMatchObject({
      merchantId: 'best-buy',
      channel: 'online',
      place: { words: 'in canada', abroad: false },
    })
  })

  test('a store’s full name without the word is that store', () => {
    expect(find('costco online travel').merchantId).toBe('costco-travel')
    expect(find('verizon online store').merchantId).toBe('verizon-store')
  })

  test('a gift card bought there is too', () => {
    expect(find('best buy gift card online')).toEqual({
      ...find('bestbuy.com gift card'),
      input: 'best buy gift card online',
      channelWords: 'online',
    })
  })
})

describe('a kind of purchase typed with them is that kind online', () => {
  test.each([
    ['clothing stores online', 'clothing stores'],
    ['online clothing store', 'clothing store'],
    ['Pet store website', 'Pet store'],
    ['order online from a restaurant', 'restaurant'],
    ['tickets online', 'tickets'],
    ['clothes online in texas', 'clothes in texas'],
  ])('%s is %s', (typed, kind) => {
    const { source, category } = find(kind)
    expect(source).toBe('category')
    expect(find(typed)).toMatchObject({ source, category, channel: 'online' })
    expect(answer(typed).ranked).toEqual(answer(kind, 'online').ranked)
    expect(answer(typed).decision).toEqual(answer(kind, 'online').decision)
  })

  // A supermarket's own site or a delivery service, which some cards pay less on.
  test.each([
    'groceries online',
    'online groceries',
    'online grocery',
    'grocery online',
    'online grocery store',
    'grocery online in texas',
    'groceries in texas online',
  ])('%s is a supermarket’s site, likely', (typed) => {
    const [said, site] = [answer(typed), answer('kroger.com')]
    expect(find(typed)).toMatchObject({
      source: 'category',
      category: 'grocery.supermarket',
      channel: 'online',
    })
    expect(said.decision).toEqual({ ...site.decision, confidence: 'medium' })
    expect(everyCard(typed).ranked.map(rate)).toEqual(
      everyCard('kroger.com').ranked.map(rate),
    )
    expect(
      everyCard(typed).assumptions.filter((a) => a === LIKELY_ANSWER),
    ).toHaveLength(1)
  })

  test('grocery delivery is still a delivery service, sure', () => {
    expect(find('grocery delivery online')).toMatchObject({
      category: 'grocery.online',
      confidence: 'high',
    })
  })

  test('the title names the kind, bought online', () => {
    const text = formatRecommendation(
      answer('clothing stores online'),
      purchase('clothing stores online'),
      catalog,
    )
    expect(text).toMatch(/^Clothing stores · online\n/)
    expect(text).toContain('Blue Cash Everyday Card: 3% back')
  })

  test('a channel given still wins', () => {
    expect(find('groceries online', 'in_store')).toMatchObject({
      channel: 'in_store',
      confidence: 'high',
    })
  })

  test('a phone at a phone’s price is still a phone bought', () => {
    expect(byAmount(catalog, find('phone online'), 900)).toMatchObject({
      category: 'electronics',
      channel: 'online',
    })
  })

  test.each([
    'groceries not online',
    'groceries in store, not online',
    'clothing store app online',
  ])('%s isn’t taken as online', (typed) => {
    expect(find(typed).channel).not.toBe('online')
  })
})

test('a channel given wins over the words', () => {
  expect(find('best buy online', 'in_store').channel).toBe('in_store')
  expect(pick('best buy online', 'in_store')).toEqual(
    pick('best buy', 'in_store'),
  )
  expect(find('petsmart online', 'in_store').category).toBe(
    find('petsmart', 'in_store').category,
  )
})

describe('words that leave the answer as it was', () => {
  test.each([
    'best buy not online',
    'best buy in store, not online',
    'best buy, buy online pick up in store',
    'best buy online order pickup',
    'walmart online pick-up',
    'target online curbside',
    'best buy ordered online paid at the store',
  ])('%s isn’t taken as online', (typed) => {
    expect(find(typed).channel).not.toBe('online')
  })

  test.each([
    'booking online',
    'online course',
    'joes corner shop online',
    'website',
    'movies online',
    'online movies',
    'movie online',
    'coffee online',
    'online coffee',
    'everything online',
  ])('%s is still unknown', (typed) => {
    expect(find(typed)).toMatchObject({ source: 'none', channel: null })
  })

  test.each(['online', 'online retail', 'online shopping', 'shopping online'])(
    '%s is still the category',
    (typed) => {
      const found = find(typed)
      expect(found).toMatchObject({
        source: 'category',
        category: 'online_retail',
      })
      expect(found.channelWords).toBeUndefined()
    },
  )

  test('a store with the word in its own name', () => {
    expect(find('quince online store').channelWords).toBeUndefined()
  })

  test('a web address with the word in it', () => {
    expect(find('online.target.com')).toMatchObject({
      source: 'none',
      channel: null,
    })
  })

  test('an app', () => {
    expect(find('starbucks app').channel).toBeNull()
    expect(find('starbucks app online order').channel).toBeNull()
  })

  test('a store’s gas', () => {
    expect(find('kroger gas').channel).toBe('in_store')
  })

  test('a map’s name for a place', () => {
    expect(resolvePlace(catalog, 'Best Buy Online', null, 'store')).toEqual({
      ...find('best buy'),
      input: 'Best Buy Online',
    })
  })

  test('a statement line', () => {
    const { known } = resolveLine(catalog, {
      date: TODAY,
      description: 'GAP ONLINE',
      amount: 20,
      issuerCategory: null,
      category: null,
    })
    expect(known).toMatchObject({ merchantId: 'gap', channel: null })
  })
})
