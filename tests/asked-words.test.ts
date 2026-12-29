import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { EVERYDAY_PURCHASES, quickPickText } from '../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import {
  askedScope,
  askedWords,
  categoryAs,
  categoryScope,
  categorySingular,
  categoryTitle,
  categoryTitleMid,
} from '../src/engine/text.ts'
import { findCategory, resolvePlace } from '../src/merchants/resolve.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const place = (text: string) => resolvePlace(catalog, text, null)
const GROCERIES =
  "Ranks purchases at supermarkets; superstores and warehouse clubs don't count."

describe('everyday words for a kind of purchase', () => {
  test.each([
    ['Groceries', 'Groceries', 'groceries'],
    ['groceries', 'Groceries', 'groceries'],
    ['the grocery store', 'Grocery store', 'grocery store'],
    ['eating out', 'Eating out', 'eating out'],
    ['ev', 'EV', 'EV'],
    ['dmv', 'DMV', 'DMV'],
    ['oregon DMV', 'Oregon DMV', 'Oregon DMV'],
    ['or dmv', 'OR DMV', 'OR DMV'],
    ['NEW YORK dmv', 'New York DMV', 'New York DMV'],
    [
      'north carolina department of motor vehicles',
      'North Carolina Department of Motor Vehicles',
      'North Carolina Department of Motor Vehicles',
    ],
    [
      'colorado department of revenue',
      'Colorado Department of Revenue',
      'Colorado Department of Revenue',
    ],
    ['rv park', 'RV park', 'RV park'],
    [
      'internal revenue service',
      'Internal Revenue Service',
      'Internal Revenue Service',
    ],
    [
      'internal revenue services',
      'Internal Revenue Services',
      'Internal Revenue Services',
    ],
    [
      'us internal revenue service',
      'US Internal Revenue Service',
      'US Internal Revenue Service',
    ],
    [
      'u.s. internal revenue service',
      'U.S. Internal Revenue Service',
      'U.S. Internal Revenue Service',
    ],
    ['pay1040', 'Pay1040', 'Pay1040'],
    [
      'https://www.pay1040.com',
      'https://www.pay1040.com',
      'https://www.pay1040.com',
    ],
    ['franchise tax board', 'Franchise Tax Board', 'Franchise Tax Board'],
  ])('"%s" titles its answer "%s"', (typed, title, mid) => {
    const m = place(typed)
    expect(m.source).toBe('category')
    expect(categoryTitle(catalog, m)).toBe(title)
    expect(categoryTitleMid(catalog, m)).toBe(mid)
    expect(askedScope(catalog, m)).not.toBeNull()
  })

  test.each(['Supermarkets', 'supermarket', 'Restaurants', 'Travel'])(
    'the category\'s own name "%s" titles itself',
    (typed) => {
      const m = place(typed)
      expect(askedWords(catalog, m)).toBeNull()
      expect(askedScope(catalog, m)).toBeNull()
      expect(categoryTitle(catalog, m)).toBe(
        catalog.categories.find((c) => c.id === m.category)?.name,
      )
    },
  )

  test('a store, and a category answered by its note alone, keep their titles', () => {
    expect(askedWords(catalog, place('Whole Foods'))).toBeNull()
    expect(askedWords(catalog, place('rent'))).toBeNull()
  })

  test('the quick picks that name a category in other words say what it ranks', () => {
    const lines = EVERYDAY_PURCHASES.map((item) => {
      const m = place(quickPickText(item))
      return [categoryTitle(catalog, m), askedScope(catalog, m)]
    }).filter(([, scope]) => scope !== null)
    expect(lines).toEqual([
      ['Groceries', GROCERIES],
      ['Dining', 'Ranks purchases at restaurants.'],
      ['Gas', 'Ranks purchases at gas stations.'],
      ['Drugstores', 'Ranks purchases at drugstores and pharmacies.'],
    ])
  })

  test("a category's scope names what its data excludes", () => {
    expect(categoryScope(catalog, 'grocery.supermarket')).toBe(GROCERIES)
    expect(categoryScope(catalog, 'travel.flights')).toBe(
      'Ranks purchases on flights.',
    )
    expect(categoryScope(catalog, 'other')).toBe('Ranks everyday purchases.')
  })

  test('answers about a category state its scope among their assumptions', () => {
    const r = exploreCards(
      catalog,
      {
        merchant: 'groceries',
        category: null,
        amount: null,
        channel: null,
        date: TODAY,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    expect(r.merchant.input).toBe('groceries')
    expect(r.assumptions).toContain(GROCERIES)
  })
})

describe('a bill named by paying it', () => {
  test.each([
    ['pay my taxes', 'government.taxes'],
    ['paying taxes', 'government.taxes'],
    ['pay rent', 'housing'],
    ['pay the car insurance', 'insurance'],
  ])('"%s" is %s', (words, category) => {
    const m = place(words)
    expect(m.source).toBe('category')
    expect(m.category).toBe(category)
  })

  test('a store whose name starts with Pay keeps it', () => {
    expect(place('Payless Car Rental').merchantId).toBe('payless-car-rental')
  })

  test('the word alone names nothing', () => {
    expect(place('pay').source).toBe('none')
  })
})

describe('one of a kind of purchase', () => {
  test.each([
    ['bakery', 'Bakery', 'as a bakery'],
    ['utilities', 'Home utility', 'as a home utility'],
    ['government.taxes', 'Tax', 'as taxes'],
    ['travel.cruise', 'Cruise', 'as a cruise line'],
    ['travel.flights', 'Flight', 'as airfare'],
    ['gas', 'Gas station', 'as a gas station'],
    ['fitness', 'Gym', 'as a gym'],
    ['travel', null, 'as travel'],
    ['dining.fast_food', null, 'as fast food'],
  ])('%s reads as "%s"', (id, one, as) => {
    expect(categorySingular(catalog, id)).toBe(one)
    expect(categoryAs(catalog, id)).toBe(as)
  })

  test('every singular is a word the engine reads back as its category', () => {
    for (const c of catalog.categories) {
      const one = categorySingular(catalog, c.id)
      if (one === null) continue
      expect(one, c.id).not.toMatch(/(ie|xe)$/)
      expect(findCategory(catalog, one), c.id).toBe(c.id)
    }
  })
})
