import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { recommend } from '../src/engine/recommend.ts'
import { FOREIGN_ASSUMPTION, TERRITORY_FEES } from '../src/engine/text.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'

const catalog = await loadCatalog()

const ask = (text: string, country = 'US') =>
  recommend(
    catalog,
    {
      cards: ['amex-gold', 'citi-double-cash'].map((id) => ({
        id,
        cap_usage: {},
        activated: [],
      })),
      memberships: [],
      valuations: {},
    },
    {
      merchant: text,
      amount: null,
      channel: null,
      date: '2026-12-08',
      country,
    },
    resolvePlace(catalog, text, null),
    { today: '2026-12-08' },
  )

const atHome = (words: string) =>
  `Didn't use "${words}": ranked this as a U.S. purchase. If you're paying outside the U.S., say so and foreign fees are counted.`

const inState = (words: string) =>
  `Didn't use "${words}": ranked this as a U.S. purchase.`

const CASES: [
  text: string,
  category: string,
  abroad: boolean,
  line: string | null,
][] = [
  ['restaurants in paris', 'dining', false, atHome('in paris')],
  ['dinner in paris', 'dining', false, atHome('in paris')],
  [
    'restaurants abroad',
    'dining',
    true,
    'Took "abroad" to mean outside the U.S.',
  ],
  ['restaurants in france', 'dining', false, atHome('in france')],
  ['hotel in tokyo', 'travel.hotels', false, atHome('in tokyo')],
  ['groceries in london', 'grocery.supermarket', false, atHome('in london')],
  ['gas in mexico', 'gas', false, atHome('in mexico')],
  ['restaurants in new york', 'dining', false, inState('in new york')],
  ['gas in texas', 'gas', false, inState('in texas')],
  [
    'hotel in washington dc',
    'travel.hotels',
    false,
    inState('in washington dc'),
  ],
  ['restaurants in d.c.', 'dining', false, inState('in d.c.')],
  [
    'groceries in district of columbia',
    'grocery.supermarket',
    false,
    inState('in district of columbia'),
  ],
  ['restaurants in georgia', 'dining', false, atHome('in georgia')],
  ['restaurants in the us', 'dining', false, inState('in the us')],
  ['restaurants in the u.s.', 'dining', false, inState('in the u.s.')],
  ['restaurants in usa', 'dining', false, inState('in usa')],
  [
    'restaurants in the united states',
    'dining',
    false,
    inState('in the united states'),
  ],
  ['restaurants in america', 'dining', false, inState('in america')],
  [
    'groceries in washington state',
    'grocery.supermarket',
    false,
    inState('in washington state'),
  ],
  ['restaurants in russia', 'dining', false, atHome('in russia')],
  ['restaurants in new york city', 'dining', false, atHome('in new york city')],
  ['restaurants in brooklyn', 'dining', false, atHome('in brooklyn')],
  ['restaurants near me', 'dining', false, null],
  ['starbucks in paris', 'dining.fast_food', false, atHome('in paris')],
  ['paris', 'other', false, null],
  ['flights in december', 'travel.flights', false, atHome('in december')],
  ['groceries in bulk', 'grocery.supermarket', false, atHome('in bulk')],
  ['walmart in store', 'superstore', false, null],
  ['walmart in-store', 'superstore', false, null],
  ['target in store', 'superstore', false, null],
  ['target in stores', 'superstore', false, null],
  ['restaurants in store', 'dining', false, null],
  ['groceries in store', 'grocery.supermarket', false, null],
  ['groceries in-store', 'grocery.supermarket', false, null],
  ['jack in the box in store', 'dining.fast_food', false, null],
  ['starbucks in person', 'dining.fast_food', false, null],
  ['amazon in app', 'online_retail', false, null],
  ['uber in the app', 'transit.rideshare', false, null],
  [
    'restaurants overseas',
    'dining',
    true,
    'Took "overseas" to mean outside the U.S.',
  ],
  [
    'gas outside the US',
    'gas',
    true,
    'Took "outside the US" to mean outside the U.S.',
  ],
]

describe('where a purchase is paid, typed after what is bought', () => {
  test.each(CASES)('%s', (text, category, abroad, line) => {
    const r = ask(text)
    expect(r.merchant.category).toBe(category)
    expect(r.assumptions.includes(FOREIGN_ASSUMPTION)).toBe(abroad)
    const took = r.assumptions.filter(
      (a) => a.startsWith('Took ') || a.startsWith("Didn't use "),
    )
    expect(took).toEqual(line === null ? [] : [line])
  })

  test.each([
    ['groceries in store', 'grocery.supermarket', 'in_store'],
    ['groceries in-store', 'grocery.supermarket', 'in_store'],
    ['restaurants in store', 'dining', 'in_store'],
    ['target in store', 'superstore', 'in_store'],
    ['amazon in app', 'online_retail', 'online'],
    ['starbucks in person', 'dining.fast_food', 'in_store'],
  ])(
    '"%s" resolves what comes before the channel words, paid that way, with no place line',
    (text, category, channel) => {
      const m = resolvePlace(catalog, text, null)
      expect(m.source).not.toBe('none')
      expect(m.category).toBe(category)
      expect(m.channel).toBe(channel)
      expect(m.place).toBeUndefined()
      const r = ask(text)
      expect(r.assumptions.some((a) => a.startsWith('Assumes an '))).toBe(false)
    },
  )

  test.each([
    ['jack in the box', 'jack-in-the-box'],
    ['jack in the box in store', 'jack-in-the-box'],
    ['in-n-out burger', 'in-n-out'],
    ['in-n-out in store', 'in-n-out'],
  ])('a store with "in" in its own name still resolves: %s', (text, id) => {
    expect(resolvePlace(catalog, text, null).merchantId).toBe(id)
  })

  test('a channel the caller gave wins over the words', () => {
    expect(resolvePlace(catalog, 'target in store', 'online').channel).toBe(
      'online',
    )
  })

  test('a place with a country given says nothing more', () => {
    const r = ask('restaurants in paris', 'FR')
    expect(
      r.assumptions.some(
        (a) => a.startsWith('Took ') || a.startsWith("Didn't use "),
      ),
    ).toBe(false)
    expect(r.assumptions).toContain(FOREIGN_ASSUMPTION)
  })

  test('a U.S. state is never read as abroad or as a country', () => {
    const r = ask('restaurants in new york')
    expect(r.assumptions).not.toContain(FOREIGN_ASSUMPTION)
    expect(
      resolvePlace(catalog, 'restaurants in new york', null).place,
    ).toEqual({ words: 'in new york', abroad: false })
  })

  test('every-card answers count "abroad" too', () => {
    const e = exploreCards(
      catalog,
      {
        merchant: 'restaurants abroad',
        category: null,
        amount: null,
        channel: null,
        date: '2026-12-08',
        country: 'US',
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    expect(e.merchant.category).toBe('dining')
    expect(e.assumptions).toContain(FOREIGN_ASSUMPTION)
  })

  test.each(['PR', 'GU', 'VI', 'AS', 'MP'])(
    'answers for %s explain possible foreign fees once',
    (country) => {
      const held = ask('restaurants', country)
      const every = exploreCards(
        catalog,
        {
          merchant: 'restaurants',
          category: null,
          amount: null,
          channel: null,
          date: '2026-12-08',
          country,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      for (const answer of [held, every]) {
        expect(answer.assumptions).toContain(TERRITORY_FEES)
        expect(answer.assumptions).not.toContain(FOREIGN_ASSUMPTION)
      }
    },
  )

  test('stores with "in" or "at" in their names resolve as before', () => {
    for (const [text, id] of [
      ['jack in the box', 'jack-in-the-box'],
      ['fandango at home', 'fandango-at-home'],
    ]) {
      const m = resolvePlace(catalog, text ?? '', null)
      expect(m.merchantId).toBe(id)
      expect(m.place).toBeUndefined()
    }
  })

  test('"at" a place follows only a store\'s name', () => {
    expect(resolvePlace(catalog, 'gas at costco', null).place).toBeUndefined()
    expect(resolvePlace(catalog, 'Car Rental at Van Buren', null).source).toBe(
      'none',
    )
    expect(
      resolvePlace(catalog, 'starbucks at the airport', null).place,
    ).toEqual({ words: 'at the airport', abroad: false })
  })
})
