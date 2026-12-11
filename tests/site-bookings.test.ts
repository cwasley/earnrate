import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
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
    ['activity through Citi Travel', null],
    ['Hilton with Chase Travel credit', 'hilton'],
    ['uber through chase', 'uber'],
    ['Hilton', 'hilton'],
  ])('%s is not a booking it names', (text, id) => {
    expect(resolved(text)).toBe(id)
  })

  test.each([
    ['Hilton booked through Capital One Travel', 'capital-one-travel-hotels'],
    ['Hilton through Capital One Travel', 'capital-one-travel-hotels'],
    ['Hertz through capital one travel', 'capital-one-travel-car-rentals'],
    ['Hertz via Capital One Travel', 'capital-one-travel-car-rentals'],
    [
      'Hertz rental car via Capital One Travel',
      'capital-one-travel-car-rentals',
    ],
    ['Marriott through Chase Travel', 'chase-travel-hotels'],
    ['Marriott hotel reserved thru Chase Travel', 'chase-travel-hotels'],
    ['Hilton Garden Inn through Chase Travel', 'chase-travel-hotels'],
    ['Delta flight through Amex Travel', 'amex-travel-flights'],
    ['United flights booked on Citi Travel', 'citi-travel-flights'],
    ['Carnival through Amex Travel', 'amex-travel-cruises'],
    ['Capital One Travel Hilton', 'capital-one-travel-hotels'],
    ['Chase Travel for Avis', 'chase-travel-car-rentals'],
    ['airbnb booked via amex travel', 'airbnb-amex-travel'],
  ])('%s is a brand booked on the site', (text, id) => {
    expect(resolved(text)).toBe(id)
  })

  test('a brand booked through a site rates as that site booking, not the brand', () => {
    const wallet: Wallet = {
      cards: [
        { id: 'capital-one-venture-x', cap_usage: {}, activated: [] },
        { id: 'amex-hilton-honors-aspire', cap_usage: {}, activated: [] },
      ],
      memberships: [],
      valuations: {},
    }
    const merchant = 'Hilton booked through Capital One Travel'
    const purchase = {
      merchant,
      amount: 400,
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
    expect(rec.decision?.cardId).toBe('capital-one-venture-x')
    const rates = Object.fromEntries(rec.ranked.map((r) => [r.cardId, r.rate]))
    expect(rates['capital-one-venture-x']).toBe(10)
    expect(rates['amex-hilton-honors-aspire']).not.toBe(14)
    expect(formatRecommendation(rec, purchase, catalog)).not.toContain('14x')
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
    expect(out).toContain(
      'earnrate knows activity through Capital One Travel, so this is a sure answer.',
    )
    expect(out).toContain(
      'Assumes activity through Capital One Travel counts as travel.',
    )
    expect(out).toContain('Activity through Capital One Travel')
  })
})
