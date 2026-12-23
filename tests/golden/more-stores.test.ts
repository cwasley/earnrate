import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'

const catalog = await loadCatalog()
const find = (typed: string) => resolvePlace(catalog, typed, null)

describe('a store by the names people type', () => {
  test.each([
    ['Blue Apron', 'blue-apron', 'meal_kit'],
    ['Hello Fresh', 'hellofresh', 'meal_kit'],
    ['HelloFresh', 'hellofresh', 'meal_kit'],
    ['AARP', 'aarp', 'membership_orgs'],
    ['AAA membership', 'aaa', 'membership_orgs'],
    ['State Farm', 'state-farm', 'insurance'],
    ['Google Fi', 'google-fi-wireless', 'phone'],
    ['CenturyLink', 'centurylink', 'tv_internet'],
    ['Crunchyroll', 'crunchyroll', 'streaming'],
    ['The Fresh Market', 'the-fresh-market', 'grocery.supermarket'],
    ["Buc-ee's", 'buc-ees', 'gas'],
    ['Krispy Kreme', 'krispy-kreme', 'dining.fast_food'],
    ['Crumbl', 'crumbl', 'bakery'],
    ['Rainforest Cafe', 'rainforest-cafe', 'dining'],
    ["Levi's", 'levis', 'clothing'],
    ['Pottery Barn', 'pottery-barn', 'furniture'],
    ['Sherwin Williams', 'sherwin-williams', 'home_improvement'],
    ['Toys R Us', 'toys-r-us', 'toy_store'],
    ['Six Flags', 'six-flags', 'entertainment.amusement_parks'],
    ['Office 365', 'microsoft-365', 'software'],
    ['Great Clips', 'great-clips', 'salons'],
    ['Autograph Collection', 'marriott', 'travel.hotels'],
  ])('%s -> %s, %s', (typed, merchantId, category) => {
    expect(find(typed)).toMatchObject({ merchantId, category })
  })

  test('a store that sells only online counts as online', () => {
    expect(find('Teleflora').channel).toBe('online')
    expect(find('Blue Apron').channel).toBe('online')
  })

  test('a shoe store counts as online retail only on its website', () => {
    expect(find('Skechers').category).toBe('other')
    expect(find('skechers.com').category).toBe('online_retail')
  })
})

describe("a name that starts with another company's", () => {
  test.each([
    ['Delta Dental', 'insurance', 'Delta', 'delta'],
    ['United Healthcare', 'insurance', 'United', 'united'],
    ['United Way', 'membership_orgs', 'United', 'united'],
    ['United Vacations', 'travel', 'United Airlines', 'united'],
    ['Southwest Gas', 'utilities', 'Southwest', 'southwest'],
    ['Express Scripts', 'drugstore', 'Express', 'express'],
    ['Express Oil Change', 'other', 'Express', 'express'],
    ['Apple Vacations', 'travel', 'Apple Store', 'apple-store'],
    ['Hotwire Communications', 'tv_internet', 'Hotwire', 'hotwire'],
    ['Ashley Stewart', 'clothing', 'Ashley', 'ashley'],
    ['bp pulse', 'ev_charging', 'BP', 'bp'],
    ['Target Field', 'entertainment', 'Target', 'target'],
    ['United Center', 'entertainment', 'United', 'united'],
    ['AT&T Stadium', 'entertainment', 'AT&T', 'att'],
    ['State Farm Arena', 'entertainment', 'State Farm', 'state-farm'],
    ["Levi's Stadium", 'entertainment', "Levi's", 'levis'],
    ['Fanatics Sportsbook', 'other', 'Fanatics', 'fanatics'],
    ['Pottery Barn Kids', 'furniture', 'Pottery Barn', 'pottery-barn'],
  ])('%s is %s, and %s is still itself', (typed, category, shorter, id) => {
    expect(find(typed).category).toBe(category)
    expect(find(typed).merchantId).not.toBe(id)
    expect(find(shorter).merchantId).toBe(id)
  })
})

describe('a store a bank may count as another kind', () => {
  test.each([
    ['Purple Mattress', 'furniture', 'online_retail'],
    ['Casper Mattress', 'furniture', 'online_retail'],
    ['Revolve Clothing', 'clothing', 'online_retail'],
    ['Bombas', 'clothing', 'online_retail'],
    ['Toys R Us', 'toy_store', 'department_store'],
    ['WeightWatchers', 'other', 'fitness'],
    ['CenturyLink', 'tv_internet', 'phone'],
  ])('%s is %s, and may code as %s', (typed, category, mayCodeAs) => {
    expect(find(typed)).toMatchObject({
      category,
      ambiguity: { mayCodeAs: [mayCodeAs] },
      confidence: 'medium',
    })
  })

  test('Quince sells only online', () => {
    expect(find('Quince Clothing')).toMatchObject({
      category: 'online_retail',
      channel: 'online',
    })
  })
})

describe('a name other businesses also start with counts only typed whole', () => {
  test.each([
    ['Puma', 'puma', 'Puma Tires'],
    ['West Elm', 'west-elm', 'West Elm Street Deli'],
    ['Cedar Point', 'cedar-point', 'Cedar Point Dental'],
    ["Rubio's", 'rubios', "Rubio's Tires"],
    ['ampm', 'ampm', 'AMPM Plumbing'],
    ['Washington Gas', 'washington-gas', 'Washington Gas Station'],
    ['Columbia Gas', 'columbia-gas', 'Columbia Gas Station'],
    ['Alabama Power', 'alabama-power', 'Alabama Power Equipment'],
    ['Patagonia', 'patagonia', 'Patagonia Grill'],
    ['Crutchfield', 'crutchfield', 'Crutchfield Dental'],
    ["Levi's", 'levis', "Levi's Barber Shop"],
    ["Lands' End", 'lands-end', 'Lands End Marina'],
    ['New Balance', 'new-balance', 'New Balance Yoga'],
    ['Cicis', 'cicis-pizza', 'Cicis Nails'],
    ['Sea World', 'seaworld', 'Sea World Nails'],
    ['Hershey Park', 'hersheypark', 'Hershey Park Dental'],
    ['Swiss Air', 'swiss-international-air-lines', 'Swiss Air Conditioning'],
    ['Washington Post', 'the-washington-post', 'Washington Post Office'],
  ])('%s is %s, but "%s" is not', (typed, id, other) => {
    expect(find(typed).merchantId).toBe(id)
    expect(find(other).source).toBe('none')
  })

  test.each([
    ['puma.com', 'puma'],
    ['Puma Outlet', 'puma'],
    ['westelm.com', 'west-elm'],
    ['Cedar Point Amusement Park', 'cedar-point'],
    ['Columbia Gas of Ohio', 'columbia-gas'],
    ['Washington Gas Light Company', 'washington-gas'],
    ['West Elm in store', 'west-elm'],
  ])('%s still finds %s', (typed, id) => {
    expect(find(typed).merchantId).toBe(id)
  })

  test('Puma Energy is a gas station', () => {
    expect(find('Puma Energy')).toMatchObject({
      merchantId: 'puma-energy',
      category: 'gas',
    })
  })
})

describe('a name too common, or too unclear, to take for a store', () => {
  test.each([
    'AAA Plumbing',
    'Coach',
    'Guess',
    'Vince',
    'Quest',
    'Quince',
    'Purple',
    'Casper',
    'Revolve',
    'Journeys',
    'Finish Line Car Wash',
    'Adobe Cafe',
    'Zoom Tan',
    'Seafood City Restaurant',
    'Fresh Market Cafe',
    '99 Restaurant Supply',
    'Blue Bottle Liquor',
    "Knott's Hardware",
    'Boot Barn',
    'Lids',
    'Kate Spade',
    'Michael Kors',
    'W.B. Mason',
    'Progressive Field',
    'Nationwide Arena',
    'Shipt',
    'Thrive Market',
    'GameStop',
    'Temu',
    'Shein',
  ])('%s stays unknown', (typed) => {
    expect(find(typed).source).toBe('none')
  })
})
