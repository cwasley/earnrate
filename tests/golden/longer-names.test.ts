import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolveLine } from '../../src/import/analyze.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const catalog = await loadCatalog()
const find = (typed: string) => resolvePlace(catalog, typed, null)
const line = (description: string) =>
  resolveLine(catalog, {
    date: TODAY,
    description,
    amount: 20,
    issuerCategory: null,
    category: null,
  }).known

describe("another business whose name starts with a store's", () => {
  test.each([
    'Apple Valley Plumbing',
    'Shell Vacations Club',
    'Six Flags Dental',
    'Costco Family Dentistry',
    'Apple Valley Dental Group',
    'Apple Valley Community Church',
    'APPLE VALLEY PLUMBING 760-555-0100 CA',
    'Apple Tree Preschool',
    'Apple Hardware',
    'Shell Beach Realty',
    'Shell Beach Inn',
    'Shell Island Resort',
    'Target Pest Control',
    'Target Roofing LLC',
    'Delta Pizza',
    'Delta Community Credit Union',
    'Delta Auto Body',
    'United Heating and Cooling',
    'United Funeral Home',
    'Marathon Physical Therapy',
    'Sprouts Child Care',
    'Gap Insurance',
    'Delta Insurance Agency',
    'Delta Motel',
    'Express Pizza',
    'Express Dry Cleaners',
    'Enterprise Law Group',
    'Chipotle Family Dentistry',
    'Hilton Chiropractic',
    'Starbucks Tax Service',
    'Marriott Plumbing Supply',
    'Whole Foods Veterinary Clinic',
    'Subway Tattoo',
  ])('%s is unknown', (typed) => {
    expect(find(typed)).toMatchObject({
      merchantId: null,
      category: 'other',
      confidence: 'low',
      source: 'none',
    })
    expect(line(typed).source).toBe('none')
  })

  test('an answer for one is a guess at everyday rates', () => {
    const { decision, excluded } = recommend(
      catalog,
      WalletSchema.parse({
        cards: [{ id: 'apple-card' }, { id: 'amex-gold' }],
      }),
      purchase('Costco Family Dentistry', { amount: 100 }),
      find('Costco Family Dentistry'),
      { today: TODAY },
    )
    expect(decision).toMatchObject({
      effectiveReturnPct: 1,
      confidence: 'low',
    })
    expect(excluded).toEqual([])
  })
})

describe('a store and something bought there is still that store', () => {
  test.each([
    ['Best Buy coffee maker', 'best-buy'],
    ['Best Buy furniture', 'best-buy'],
    ['Best Buy laundry', 'best-buy'],
    ['Best Buy air conditioning', 'best-buy'],
    ['Best Buy insurance', 'best-buy'],
    ['Target church candles', 'target'],
    ['Target school supplies', 'target'],
    ['Walmart college dorm stuff', 'walmart'],
    ['Costco hotel sheets', 'costco'],
    ['Amazon moving boxes', 'amazon'],
    ['Amazon insurance', 'amazon'],
    ['Kroger laundry detergent', 'kroger'],
    ['Nike travel bags', 'nike'],
    ['Old Navy school uniforms', 'old-navy'],
    ["Macy's coffee machine", 'macys'],
    ['Home Depot gas grill', 'home-depot'],
    ['Apple gym bag', 'apple-store'],
    ['Airbnb apartments', 'airbnb'],
    ['Expedia lodge', 'expedia'],
  ])('%s', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId, confidence: 'high' })
  })

  test('a store that sells no goods is only likely', () => {
    expect(find('Delta travel bags')).toMatchObject({ merchantId: 'delta' })
    expect(find('Marriott coffee maker')).toMatchObject({
      merchantId: 'marriott',
    })
    expect(find('Apple Furniture')).toMatchObject({ merchantId: null })
  })
})

describe('a name that may be another business is likely, not sure', () => {
  test.each([
    ['Delta College', 'delta'],
    ['Shell University Hospital', 'shell'],
    ['Apple Market', 'apple-store'],
    ['Shell Trading Company', 'shell'],
  ])('%s', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId, confidence: 'medium' })
  })
})

describe('a store with more words after its name is still that store', () => {
  test.each([
    ['SHELL OIL 57444', 'shell'],
    ['SHELL OIL 57444 VACAVILLE CA', 'shell'],
    ['SHELL SERVICE STATION', 'shell'],
    ['SHELL CAR WASH', 'shell'],
    ['Shell Food Mart', 'shell'],
    ['SHELL TRAVEL CENTER', 'shell'],
    ['CHEVRON 0098765 FALLS CHURCH VA', 'chevron'],
    ['CIRCLE K LIQUOR', 'circle-k'],
    ['TARGET 00012345', 'target'],
    ['TARGET T-1234', 'target'],
    ['TARGET #0912 CHURCH HILL TN', 'target'],
    ['TARGET FALLS CHURCH VA', 'target'],
    ['TARGET COLLEGE STATION TX', 'target'],
    ['TARGET RED BANK NJ', 'target'],
    ['Target Church Street', 'target'],
    ['target 4200 old church rd', 'target'],
    ['Target Optical', 'target'],
    ['Target Pharmacy', 'target'],
    ['target brooklyn', 'target'],
    ['WHOLEFDS #10234', 'whole-foods'],
    ['WHOLEFDS SMO 10234 SANTA MONICA CA', 'whole-foods'],
    ['whole foods market santa monica', 'whole-foods'],
    ['Whole Foods Catering', 'whole-foods'],
    ['COSTCO WHSE', 'costco'],
    ['COSTCO WHSE #0123', 'costco'],
    ['COSTCO WHOLESALE', 'costco'],
    ['Costco Tire Center', 'costco'],
    ['Costco Food Court', 'costco'],
    ['Costco Pharmacy', 'costco'],
    ['Costco Vision Center', 'costco'],
    ['Costco Gas', 'costco-gas'],
    ['Walmart Pharmacy', 'walmart-pharmacy'],
    ['Walmart Auto Care Center', 'walmart'],
    ['Walmart Vision Center', 'walmart'],
    ['Walmart Neighborhood Market', 'walmart'],
    ['Walmart Hair Salon', 'walmart'],
    ['WALMART SUPERCENTER #1234', 'walmart'],
    ['WALMART.COM 8009256278', 'walmart'],
    ['Sams Club Optical', 'sams-club'],
    ['CVS/PHARMACY #04567', 'cvs'],
    ['Walgreens Photo', 'walgreens'],
    ['Kroger Bakery', 'kroger'],
    ['Safeway Pharmacy', 'safeway'],
    ['The Home Depot Tool Rental', 'home-depot'],
    ['HOME DEPOT 0612 BURBANK CA', 'home-depot'],
    ['Ikea Restaurant', 'ikea'],
    ['Nordstrom Cafe', 'nordstrom'],
    ["Macy's Furniture Gallery", 'macys'],
    ['Pep Boys Auto Repair', 'pep-boys'],
    ['PetSmart Grooming', 'petsmart'],
    ['Petco Vet Clinic', 'petco'],
    ['STARBUCKS STORE 00456', 'starbucks'],
    ['Starbucks Coffee', 'starbucks'],
    ['Starbucks Travel Plaza', 'starbucks'],
    ['STARBUCKS PARK PLAZA HOTEL', 'starbucks'],
    ['Starbucks University Hospital', 'starbucks'],
    ['Airbnb cleaning fee', 'airbnb'],
    ['Target school supplies', 'target'],
    ['Costco car rental', 'costco'],
    ['CHIPOTLE 1234 LOS ANGELES CA', 'chipotle'],
    ['Chipotle Mexican Grill', 'chipotle'],
    ['Olive Garden Italian Restaurant', 'olive-garden'],
    ['DOORDASH MARIOS PIZZA', 'doordash'],
    ['DD *DOORDASH LUCKY LIQUOR', 'doordash'],
    ['UBER EATS CVS PHARMACY', 'uber-eats'],
    ['Hilton Hotel', 'hilton'],
    ['Hilton Vacation Club', 'hilton'],
    ['Hilton San Diego Bayfront', 'hilton'],
    ['Marriott Resort & Spa', 'marriott'],
    ['Hyatt Regency Suites', 'hyatt-regency'],
    ['Six Flags Magic Mountain', 'six-flags'],
    ['Six Flags Great Adventure', 'six-flags'],
    ['DELTA AIR 0062345678901', 'delta'],
    ['delta baggage fee', 'delta'],
    ['UNITED AIRLINES', 'united'],
    ['Hertz Car Rental', 'hertz'],
    ['Enterprise Truck Rental', 'enterprise-truck-rental'],
    ['APPLE.COM/BILL', 'apple-services'],
    ['APPLE.COM/US', 'apple-store'],
    ['APPLE STORE R123', 'apple-store'],
    ['NETFLIX.COM LOS GATOS CA', 'netflix'],
    ['Geico Auto Insurance', 'geico'],
    ['Delta Dental', 'delta-dental'],
    ['Target Field', 'target-field'],
    ['AAA membership', 'aaa'],
    ['Radisson Red Bank NJ', 'radisson'],
    ['Delta travel insurance', 'delta'],
  ])('%s', (typed, merchantId) => {
    expect(find(typed)).toMatchObject({ merchantId })
    expect(find(typed).confidence).not.toBe('low')
  })
})
