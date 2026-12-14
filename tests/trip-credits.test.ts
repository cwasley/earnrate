import { beforeAll, describe, expect, test } from 'vitest'
import { catalogProblems } from '../src/data/integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { PerksFileSchema, type TripCredit } from '../src/schema/perks.ts'

let real: Catalog

beforeAll(async () => {
  real = await loadCatalog()
})

const withTags = (trip_credits: TripCredit[]): Catalog => ({
  ...real,
  perks: {
    ...(real.perks ?? { checkout: [], perks: [], activate: [] }),
    trip_credits,
  },
})

const tagProblems = (tags: TripCredit[]) =>
  catalogProblems(withTags(tags)).filter((p) =>
    p.startsWith('perks trip_credits'),
  )

const hotel: TripCredit = {
  card: 'chase-sapphire-preferred',
  credit: 'chase-travel-hotels',
  books: ['travel.hotels'],
}

describe('trip_credits', () => {
  test('the data on file passes', () => {
    expect(real.perks?.trip_credits?.length).toBeGreaterThan(0)
    expect(catalogProblems(real)).toEqual([])
  })

  test('a perks file from before the section still reads', () => {
    expect(
      PerksFileSchema.parse({ checkout: [], perks: [], activate: [] })
        .trip_credits,
    ).toBeUndefined()
  })

  test('a credit on a travel site, in a category or anywhere it books passes', () => {
    expect(
      tagProblems([
        hotel,
        { card: 'chase-sapphire-reserve', credit: 'travel', books: ['travel'] },
        {
          card: 'capital-one-venture-x',
          credit: 'capital-one-travel',
          books: ['travel'],
        },
        {
          card: 'amex-hilton-honors-aspire',
          credit: 'flight-credit',
          books: ['travel.flights'],
        },
      ]),
    ).toEqual([])
  })

  test("a kind the credit's quotes don't name, or its match doesn't cover, is refused", () => {
    expect(tagProblems([{ ...hotel, books: ['travel.flights'] }])).toEqual([
      'perks trip_credits chase-sapphire-preferred chase-travel-hotels: no quote for the credit names travel.flights',
      "perks trip_credits chase-sapphire-preferred chase-travel-hotels: the credit's match doesn't cover travel.flights",
    ])
  })

  test('a store credit is no credit for everything a site books', () => {
    expect(
      tagProblems([
        { card: 'amex-gold', credit: 'uber-cash', books: ['travel'] },
      ]),
    ).toEqual([
      'perks trip_credits amex-gold uber-cash: no quote for the credit names travel',
      "perks trip_credits amex-gold uber-cash: the credit's match doesn't cover travel",
    ])
  })

  test('a store of the kind the credit matches, named in its quotes, names the kind', () => {
    const uber: TripCredit = {
      card: 'amex-gold',
      credit: 'uber-cash',
      books: ['transit.rideshare', 'dining'],
      us_only: true,
    }
    expect(tagProblems([uber])).toEqual([])
    expect(tagProblems([{ ...uber, books: ['grocery'] }])).toEqual([
      'perks trip_credits amex-gold uber-cash: no quote for the credit names grocery',
      "perks trip_credits amex-gold uber-cash: the credit's match doesn't cover grocery",
    ])
  })

  test('a store or kind named only inside another word names nothing', () => {
    const quoted = (quote: string): Catalog => ({
      ...withTags([
        {
          card: 'amex-gold',
          credit: 'uber-cash',
          books: ['transit.rideshare'],
        },
      ]),
      cards: real.cards.map((c) =>
        c.id === 'amex-gold'
          ? {
              ...c,
              evidence: [
                ...c.evidence.filter((e) => e.rule !== 'uber-cash'),
                { rule: 'uber-cash', url: c.evidence[0]?.url ?? '', quote },
              ],
            }
          : c,
      ),
    })
    const named = (quote: string) =>
      catalogProblems(quoted(quote)).filter((p) =>
        p.endsWith('no quote for the credit names transit.rideshare'),
      )
    expect(named('use it in the Uberish app for ridesharers')).toHaveLength(1)
    expect(named('use it in the Uber app')).toEqual([])
    expect(named('good for taxis')).toEqual([])
  })

  test('only in the U.S. needs a quote that says so', () => {
    expect(tagProblems([{ ...hotel, us_only: true }])).toEqual([
      'perks trip_credits chase-sapphire-preferred chase-travel-hotels: no quote for the credit names the U.S.',
    ])
  })

  test('a listed credit, an unknown card or credit, and a repeat are refused', () => {
    expect(
      tagProblems([
        hotel,
        hotel,
        { card: 'amex-platinum', credit: 'hotel', books: ['travel.hotels'] },
        { card: 'no-card', credit: 'hotel', books: ['travel.hotels'] },
        { ...hotel, credit: 'no-credit' },
        {
          ...hotel,
          card: 'chase-sapphire-reserve',
          credit: 'travel',
          books: ['travel.nowhere'],
        },
      ]),
    ).toEqual([
      'perks trip_credits chase-sapphire-preferred chase-travel-hotels: listed twice',
      'perks trip_credits amex-platinum hotel: a listed credit pays on no booking earnrate can match',
      "perks trip_credits no-card hotel: card 'no-card' is not in the catalog",
      "perks trip_credits chase-sapphire-preferred no-credit: chase-sapphire-preferred has no credit 'no-credit'",
      "perks trip_credits chase-sapphire-reserve travel: 'travel.nowhere' is not a category",
    ])
  })
})
