import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { ABROAD_ROW, answerPage } from '../site/app/answer-page.ts'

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
