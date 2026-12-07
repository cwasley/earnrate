import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { recommend } from '../src/engine/recommend.ts'
import { categoryResolution } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import {
  ABROAD_ROW,
  answerPage,
  rowReminder,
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
