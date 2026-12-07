import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { rentalCompany } from '../../src/engine/protections.ts'
import { recommend } from '../../src/engine/recommend.ts'
import type { MerchantResolution } from '../../src/engine/types.ts'
import {
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-07'
const CARS = 'travel.car_rental'

const wallet = WalletSchema.parse({
  cards: ['chase-sapphire-preferred', 'citi-double-cash', 'amex-gold'].map(
    (id) => ({ id }),
  ),
})

// What an assistant does for a place earnrate doesn't know: passes the
// kind of business it is.
const place = (name: string, category: string | null = null) =>
  withCallerCategory(resolvePlace(catalog, name, null), category, catalog)

const ask = (merchant: MerchantResolution) =>
  recommend(
    catalog,
    wallet,
    {
      merchant: merchant.input,
      amount: 300,
      channel: null,
      date: DATE,
      country: 'US',
    },
    merchant,
    { today: DATE },
  )

const every = (merchant: MerchantResolution) =>
  exploreCards(
    catalog,
    {
      merchant: merchant.input,
      category: null,
      amount: null,
      channel: null,
      date: DATE,
    },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    merchant,
  )

const advice = (merchant: MerchantResolution) => [
  ...ask(merchant).protections.map((p) => p.kind),
  ...every(merchant).protections.map((p) => p.kind),
]

describe('rental car coverage advice only at a known car rental company', () => {
  goldenTest('Hertz gets the advice', () => {
    const hertz = place('Hertz')
    expect(rentalCompany(catalog, hertz)).toBe(true)
    expect(ask(hertz).protections[0]?.text).toContain(
      "decline the counter's collision waiver",
    )
    expect(every(hertz).protections.length).toBeGreaterThan(0)
  })

  goldenTest(
    'car rentals as a kind of purchase get the advice: the question is about renting a car',
    () => {
      const cars = place('car rental')
      expect(cars.source).toBe('category')
      expect(advice(cars)).toContain('car_rental')
    },
  )

  goldenTest.each(['Gotham Dream Cars', 'Kyte'])(
    '%s, unknown but passed as a car rental, gets car rental rates and no coverage advice',
    (name) => {
      const unknown = place(name, CARS)
      expect(unknown.category).toBe(CARS)
      expect(rentalCompany(catalog, unknown)).toBe(false)
      expect(advice(unknown)).toEqual([])
      const rec = ask(unknown)
      const rental = ask(place('car rental'))
      expect(rec.decision?.effectiveReturnPct).toBe(
        rental.decision?.effectiveReturnPct,
      )
      expect(JSON.stringify(rec)).not.toMatch(/rental car coverage/)
    },
  )

  goldenTest('U-Haul is a moving truck rental: no coverage advice', () => {
    const uhaul = place('U-Haul')
    expect(uhaul.merchantId).toBe('u-haul')
    expect(uhaul.category).toBe('other')
    expect(advice(uhaul)).toEqual([])
  })

  goldenTest(
    'Enterprise Truck Rental is its own merchant, a truck rental like Budget Truck Rental: no coverage advice',
    () => {
      const trucks = place('Enterprise Truck Rental')
      expect(trucks.merchantId).toBe('enterprise-truck-rental')
      expect(trucks.category).toBe('other')
      expect(advice(trucks)).toEqual([])
      expect(place('Enterprise').merchantId).toBe('enterprise')
    },
  )

  goldenTest.each([
    ['Budget', 'budget'],
    ['budget', 'budget'],
    ['National', 'national-car-rental'],
    ['Dollar Rent A Car', 'dollar-car-rental'],
  ])('bare "%s" is the car rental company, with the advice', (name, id) => {
    const company = place(name)
    expect(company.merchantId).toBe(id)
    expect(company.category).toBe(CARS)
    expect(advice(company)).toContain('car_rental')
  })

  goldenTest.each([
    ['Budget Inn', null],
    ['Budget Blinds', null],
    ['National Grid', 'national-grid'],
    ['National Park Service', null],
    ['Dollar General', 'dollar-general'],
  ])(
    '"%s" only starts with a rental company\'s name: not that company',
    (name, id) => {
      const other = place(name)
      expect(other.merchantId).toBe(id)
      expect(advice(other)).toEqual([])
    },
  )
})

goldenTest.each(['The National', 'the national', 'my budget', 'dollar'])(
  '"%s" is not taken for a car rental company',
  (name) => {
    const found = place(name)
    expect(found.category).not.toBe(CARS)
    expect(advice(found)).toEqual([])
  },
)
