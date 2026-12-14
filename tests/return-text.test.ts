import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { recommend } from '../src/engine/recommend.ts'
import {
  costMark,
  costVerdict,
  returnText,
  rowReturnText,
  rowWarning,
  sheetNote,
} from '../site/app/return-text.ts'

describe('a return on the site', () => {
  test('below zero, it says what the card costs, with no minus', () => {
    expect(returnText(-1.5)).toBe('Costs 1.5%')
    expect(returnText(2)).toBe('2%')
    expect(returnText(0)).toBe('0%')
  })

  test('a held card whose rewards are spent at another brand reads what it earns there, not 0%, unless its fee costs money', () => {
    const short = { short: '1.5x · REI only' }
    expect(rowReturnText(0, short)).toBe('1.5x · REI only')
    expect(rowReturnText(-3, short)).toBe('Costs 3%')
    expect(rowReturnText(2)).toBe('2%')
  })

  test("a row's dollar figure that costs money is marked, so it isn't shown in the reward color", () => {
    expect(costMark(-40)).toBe('')
    expect(costMark(-0.4)).toBeUndefined()
    expect(costMark(0)).toBeUndefined()
    expect(costMark(131)).toBeUndefined()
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

  test('an answer whose pick costs money abroad says so in words, once', async () => {
    const catalog = await loadCatalog()
    const rec = recommend(
      catalog,
      {
        cards: [{ id: 'citi-double-cash', cap_usage: {}, activated: [] }],
        memberships: [],
        valuations: {},
      },
      {
        merchant: 'dining',
        amount: null,
        channel: null,
        date: '2026-12-05',
        country: 'ZZ',
      },
    )
    const [row] = rec.ranked
    if (!row) throw new Error('no row')
    expect(costVerdict(row.effectiveReturnPct, null, null)).toBe(
      `It costs ${returnText(row.effectiveReturnPct).replace('Costs ', '')} here`,
    )
    expect(costVerdict(row.effectiveReturnPct, -0.5, null)).toMatch(
      /^It costs [\d.]+% here, about \$0\.50$/,
    )
    expect(costVerdict(2, 1, null)).toBeNull()
    expect(row.warnings.length).toBeGreaterThan(0)
    for (const w of row.warnings) {
      const shown = rowWarning(w, row.effectiveReturnPct)
      expect(shown).not.toMatch(/−/)
      expect(shown).not.toMatch(/costs/)
    }
    expect(rowWarning('Charges a 3% fee here, so it nets 1%.', 1)).toBe(
      'Charges a 3% fee here, so it nets 1%.',
    )
  })
})
