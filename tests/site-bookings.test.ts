import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import { codesAs, nameInSentence } from '../src/engine/text.ts'
import { formatRecommendation } from '../src/format/recommendation.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import type { Wallet } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const date = '2026-12-11'

const resolved = (text: string) => resolvePlace(catalog, text, null).merchantId

describe('a booking on a card travel site, in everyday words', () => {
  test.each([
    [
      'activity booked through Capital One Travel',
      'capital-one-travel-activities',
    ],
    ['activities through Capital One Travel', 'capital-one-travel-activities'],
    ['Capital One Travel activities', 'capital-one-travel-activities'],
    [
      'an activity booked with Capital One Travel',
      'capital-one-travel-activities',
    ],
    ['activities via Capital One Travel', 'capital-one-travel-activities'],
    ['hotels booked through Capital One Travel', 'capital-one-travel-hotels'],
    [
      'hotel booked on the Capital One Travel site',
      'capital-one-travel-hotels',
    ],
    [
      'rental cars booked through Capital One Travel',
      'capital-one-travel-car-rentals',
    ],
    [
      'Capital One Travel vacation rentals',
      'capital-one-travel-vacation-rentals',
    ],
    ['flights booked via Capital One Travel', 'capital-one-travel-flights'],
    [
      'car rental via Capital One Business Travel',
      'capital-one-business-travel-car-rentals',
    ],
    ['hotels booked through Chase Travel', 'chase-travel-hotels'],
    ['flights on American Express Travel', 'amex-travel-flights'],
    ['airbnb booked via amex travel', 'airbnb-amex-travel'],
    [
      'car rentals booked with US Bank Travel Center',
      'usbank-travel-center-car-rentals',
    ],
    ['attractions booked with Citi Travel', 'citi-travel-attractions'],
    ['Bilt Travel flights', 'bilt-travel-flights'],
    ['book a hotel through Capital One Travel', 'capital-one-travel-hotels'],
    ['hotel bookings through Chase Travel', 'chase-travel-hotels'],
  ])('%s', (text, id) => {
    expect(resolved(text)).toBe(id)
  })

  test.each([
    ['Capital One Cafe', null],
    ['travel agency', null],
    ['Chase Sapphire Lounge', null],
    ['Capital One Travel', 'capital-one-travel'],
  ])('%s is not a booking it names', (text, id) => {
    expect(resolved(text)).toBe(id)
  })

  test('an activity through Capital One Travel earns its 5%, said lowercase mid-sentence', () => {
    const wallet: Wallet = {
      cards: [{ id: 'capital-one-venture', cap_usage: {}, activated: [] }],
      memberships: [],
      valuations: {},
    }
    const merchant = 'activity booked through Capital One Travel'
    const purchase = {
      merchant,
      amount: 100,
      channel: null,
      date,
      country: 'US',
    }
    const rec = recommend(
      catalog,
      wallet,
      purchase,
      resolvePlace(catalog, merchant, null),
      { today: date },
    )
    const out = formatRecommendation(rec, purchase, catalog)
    expect(out).toContain('5% back, about $5.00')
    expect(out).toContain('This is a sure answer.')
    expect(out).toContain(
      'Assumes an activity booked through Capital One Travel counts as travel.',
    )
    expect(out).toContain('Activity through Capital One Travel')
  })

  test.each([
    ['hotel through AAdvantage Hotels', 'AAdvantage Hotels'],
    ['AAdvantage Cars', 'AAdvantage Cars'],
  ])('%s keeps its own capitals mid-sentence', (text, name) => {
    const merchant = resolvePlace(catalog, text, null)
    expect(nameInSentence(catalog, merchant)).toBe(name)
    expect(codesAs(catalog, merchant)).toBe(`Assumes ${name} counts as travel.`)
  })
})

test.each([
  ['hotel through chase travel', 'a hotel booked through Chase Travel counts'],
  [
    'flights via capital one travel',
    'a flight booked through Capital One Travel counts',
  ],
  [
    'cruise through costco travel',
    'a cruise booked through Costco Travel counts',
  ],
  [
    'cruises through costco travel',
    'cruises booked through Costco Travel count',
  ],
  [
    'hotel through citi travel gift card',
    'a hotel through Citi Travel gift card counts',
  ],
  ['hilton through chase travel', 'Hilton through Chase Travel counts'],
  ['aadvantage hotels', 'AAdvantage Hotels counts'],
])('%s is assumed in plain English', (typed, said) => {
  expect(codesAs(catalog, resolvePlace(catalog, typed, null))).toBe(
    `Assumes ${said} as travel.`,
  )
})
