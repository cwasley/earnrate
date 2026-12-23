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
