import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { LIKELY_ANSWER, PICKUP_ASSUMPTION } from '../../src/engine/text.ts'
import type { Channel } from '../../src/engine/types.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const catalog = await loadCatalog()
const walletOf = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const paysMoreOnline = walletOf('citi-double-cash', 'amex-blue-cash-everyday')
const sameOnline = walletOf('citi-double-cash')

const answer = (
  typed: string,
  wallet = paysMoreOnline,
  channel: Channel | null = null,
) =>
  recommend(
    catalog,
    wallet,
    purchase(typed, { channel }),
    resolvePlace(catalog, typed, channel),
  )
const everyCard = (merchant: string, channel: Channel | null = null) =>
  exploreCards(
    catalog,
    { merchant, category: null, amount: null, date: TODAY, channel },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )
const inStoreLines = (r: { assumptions: string[] }) =>
  r.assumptions.filter((a) => a.includes('in-store purchase'))

describe('a pickup order the online rate would change is likely', () => {
  test.each([
    ['best buy online pickup', 'best buy'],
    ['best buy pickup', 'best buy'],
    ['best buy pick-up order', 'best buy'],
    ['best buy, buy online pick up in store', 'best buy'],
    ['best buy in store pickup', 'best buy'],
    ['bestbuy.com pickup', 'best buy'],
    ['walmart pickup order', 'walmart'],
    ['target curbside', 'target'],
    ['target curbside pickup in texas', 'target'],
  ])('%s keeps the in-store card', (typed, store) => {
    const [said, inStore] = [answer(typed), answer(store)]
    expect(said.decision).toEqual({ ...inStore.decision, confidence: 'medium' })
    expect(said.ranked).toEqual(inStore.ranked)
    expect(inStoreLines(said)).toEqual([PICKUP_ASSUMPTION])
  })

  test('the answer says so once, with the reason', () => {
    const text = formatRecommendation(
      answer('best buy online pickup'),
      purchase('best buy online pickup'),
      catalog,
    )
    expect(text).toContain(`Double Cash Card: 2% back. ${LIKELY_ANSWER}`)
    expect(text.split(PICKUP_ASSUMPTION)).toHaveLength(2)
  })

  test('a store that takes other cards online already says why', () => {
    const wallet = walletOf('chase-sapphire-preferred', 'citi-double-cash')
    const said = answer('costco pickup', wallet)
    expect(said.decision).toMatchObject({
      cardId: 'chase-sapphire-preferred',
      confidence: 'medium',
    })
    expect(inStoreLines(said)).toEqual([
      'Assumes an in-store purchase. Costco takes cards differently online.',
    ])
  })
})

describe('a pickup order that’s the same either way stays sure', () => {
  test.each([
    'best buy online pickup',
    'best buy in store pickup',
    'walmart pickup order',
    'kroger pickup',
    'cvs pickup',
  ])('%s', (typed) => {
    const said = answer(typed, sameOnline)
    expect(said.decision?.confidence).toBe('high')
    expect(inStoreLines(said)).toEqual([])
  })

  test('groceries, on a card that pays the same online', () => {
    const said = answer('kroger pickup')
    expect(said.decision).toEqual(answer('kroger').decision)
    expect(inStoreLines(said)).toEqual([])
  })

  test('a store that only sells online', () => {
    expect(answer('amazon pickup').decision).toEqual(answer('amazon').decision)
  })
})

test.each(['online', 'in_store'] as const)('%s given stays sure', (channel) => {
  const said = answer('best buy online pickup', paysMoreOnline, channel)
  expect(said.decision).toEqual(
    answer('best buy', paysMoreOnline, channel).decision,
  )
  expect(said.decision?.confidence).toBe('high')
  expect(inStoreLines(said)).toEqual([])
})

describe('from every card', () => {
  test('likely where the best card online is another one', () => {
    const said = everyCard('costco pickup')
    expect(said.ranked).toEqual(everyCard('costco').ranked)
    expect(said.assumptions).toContain(LIKELY_ANSWER)
    expect(inStoreLines(said)).toEqual([PICKUP_ASSUMPTION])
  })

  test.each([
    ['best buy pickup', null],
    ['costco pickup', 'in_store'],
  ] as const)('%s with channel %s stays sure', (typed, channel) => {
    const said = everyCard(typed, channel)
    expect(said.assumptions).not.toContain(LIKELY_ANSWER)
    expect(inStoreLines(said)).toEqual([])
  })
})

test('paid with PayPal, the order is online', () => {
  const typed = 'best buy pickup'
  const said = recommend(
    catalog,
    paysMoreOnline,
    purchase(typed, { payment: 'paypal' }),
    resolvePlace(catalog, typed, null),
  )
  expect(said.decision?.confidence).toBe('high')
  expect(inStoreLines(said)).toEqual([])
})

test('a pickup truck isn’t a pickup order', () => {
  expect(
    resolvePlace(catalog, 'u-haul pickup truck', null).pickup,
  ).toBeUndefined()
})
