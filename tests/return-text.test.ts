import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { returnText, sheetNote } from '../site/app/return-text.ts'

describe('a return on the site', () => {
  test('below zero, it says what the card costs, with no minus', () => {
    expect(returnText(-1.5)).toBe('Costs 1.5%')
    expect(returnText(2)).toBe('2%')
    expect(returnText(0)).toBe('0%')
  })

  test("the cheat sheet's Abroad row for a card with a foreign fee reads Costs", async () => {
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
    const abroad = sheet.rows.at(-1)?.effectiveReturnPct ?? NaN
    expect(abroad).toBeLessThan(0)
    expect(returnText(abroad)).toMatch(/^Costs \d/)
    expect(
      sheetNote(sheet.rows.at(-1) ?? { note: null, effectiveReturnPct: null }),
    ).toBeNull()
    for (const row of sheet.rows) expect(sheetNote(row) ?? '').not.toMatch(/−/)
  })
})
