import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { ABROAD, recommend } from '../src/engine/recommend.ts'
import { categoryResolution, resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import {
  ABROAD_ROW,
  answerPage,
  answeredAbroad,
  foldedAssumptions,
  rowReminder,
  underHeading,
  verdictReminder,
} from '../site/app/answer-page.ts'

describe("the page an answer's last line leads to", () => {
  test('an answer abroad leads to cards with no foreign fee', () => {
    expect(answerPage('dining', true)).toEqual({
      href: '/abroad',
      label: 'Cards with no foreign fee',
    })
  })

  test('a bill leads to the card for each bill', () => {
    const bills = { href: '/bills', label: 'Which card for each bill' }
    expect(answerPage('phone', false)).toEqual(bills)
    expect(answerPage('streaming', false)).toEqual(bills)
  })

  test('a store under a bill category leads there too', () => {
    expect(answerPage('streaming.music', false)?.href).toBe('/bills')
  })

  test('groceries gets no page', () => {
    expect(answerPage('groceries', false)).toBeNull()
  })

  test('abroad wins over a bill', () => {
    expect(answerPage('phone', true)?.href).toBe('/abroad')
  })

  test("the cheat sheet's abroad row is the one that links to /abroad", async () => {
    const catalog = await loadCatalog()
    const sheet = cheatSheet(
      catalog,
      {
        cards: [{ id: 'citi-double-cash', cap_usage: {}, activated: [] }],
        memberships: [],
        valuations: {},
      },
      '2026-12-05',
    )
    expect(sheet.rows.at(-1)?.label).toBe(ABROAD_ROW)
  })
})

describe("a travel site's reminder in an answer", () => {
  test('is said once, under the verdict, not again on the pick', async () => {
    const catalog = await loadCatalog()
    const wallet = WalletSchema.parse({
      cards: [{ id: 'chase-sapphire-preferred' }, { id: 'citi-double-cash' }],
    })
    const rec = recommend(
      catalog,
      wallet,
      {
        merchant: 'Flights',
        amount: null,
        channel: null,
        date: '2026-12-06',
        country: 'US',
      },
      categoryResolution(catalog, 'travel.flights', null),
      { travelSites: true },
    )
    const verdict = verdictReminder(rec)
    expect(verdict).toMatch(/Chase Travel/)
    const shown = [verdict, ...rec.ranked.map((r) => rowReminder(rec, r))]
    expect(shown.filter((t) => t === verdict)).toHaveLength(1)
  })
})

describe('a place named in the search', () => {
  const NOT_USED = (words: string) =>
    `Didn't use "${words}": ranked this as a U.S. purchase. If you're paying outside the U.S., say so and foreign fees are counted.`
  const ABROAD_LINE = 'Took "abroad" to mean outside the U.S.'
  const every = async (merchant: string, abroad = false) =>
    exploreCards(
      await loadCatalog(),
      {
        merchant,
        category: null,
        amount: null,
        channel: null,
        date: '2026-12-08',
        country: abroad ? ABROAD : 'US',
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
  const yours = async (merchant: string) => {
    const catalog = await loadCatalog()
    return recommend(
      catalog,
      WalletSchema.parse({
        cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }],
      }),
      {
        merchant,
        amount: null,
        channel: null,
        date: '2026-12-08',
        country: 'US',
      },
      resolvePlace(catalog, merchant, null),
    )
  }

  test.each([
    ['groceries in london', NOT_USED('in london')],
    ['restaurants in paris', NOT_USED('in paris')],
    ['gas in december', NOT_USED('in december')],
    ['restaurants abroad', ABROAD_LINE],
    ['amazon.co.uk', 'Assumes amazon.co.uk charges in the U.K.'],
  ])(
    'every-card answer to "%s" says it under the heading, not in its assumptions',
    async (search, line) => {
      const catalog = await loadCatalog()
      const answer = await every(search)
      expect(answer.assumptions).toContain(line)
      expect(underHeading(catalog, answer)).toContain(line)
      expect(foldedAssumptions(catalog, answer)).not.toContain(line)
    },
  )

  test.each([
    ['groceries in london', NOT_USED('in london')],
    ['restaurants abroad', ABROAD_LINE],
    ['amazon.co.uk', 'Assumes amazon.co.uk charges in the U.K.'],
  ])(
    'own-card answer to "%s" says it under the heading too',
    async (search, line) => {
      const catalog = await loadCatalog()
      const rec = await yours(search)
      expect(rec.assumptions).toContain(line)
      expect(underHeading(catalog, rec)).toContain(line)
      expect(foldedAssumptions(catalog, rec)).not.toContain(line)
    },
  )

  test('groceries still says what it ranks first', async () => {
    const catalog = await loadCatalog()
    const notes = underHeading(catalog, await every('groceries in london'))
    expect(notes).toEqual([
      "Ranks purchases at supermarkets; superstores and warehouse clubs don't count.",
      NOT_USED('in london'),
    ])
  })

  test('a place already counted abroad adds nothing under the heading', async () => {
    const catalog = await loadCatalog()
    const answer = await every('restaurants in paris', true)
    expect(underHeading(catalog, answer)).toEqual([])
  })

  test.each([
    'restaurants abroad',
    'restaurants overseas',
    'restaurants internationally',
    'restaurants outside the US',
  ])(
    '"%s" with the toggle off shows the abroad note and leads to /abroad, as the answer was ranked',
    async (search) => {
      const answer = await every(search)
      expect(answeredAbroad(answer, false)).toBe(true)
      expect(
        answerPage(answer.merchant.category, answeredAbroad(answer, false))
          ?.href,
      ).toBe('/abroad')
      expect(answeredAbroad(await yours(search), false)).toBe(true)
    },
  )

  test('a place that is only words stays at home unless the toggle is on', async () => {
    const answer = await every('restaurants in paris')
    expect(answeredAbroad(answer, false)).toBe(false)
    expect(answeredAbroad(answer, true)).toBe(true)
  })

  test('a search with no place adds nothing under the heading', async () => {
    const catalog = await loadCatalog()
    expect(underHeading(catalog, await every('starbucks'))).toEqual([])
  })
})
