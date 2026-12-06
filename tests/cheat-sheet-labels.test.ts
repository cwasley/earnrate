import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  catalogCheatSheet,
  cheatSheet,
  EVERYDAY_PURCHASES,
  quickPickText,
} from '../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { ABROAD_ROW } from '../site/app/answer-page.ts'

const catalog = await loadCatalog()
const QUARTERS = ['2026-12-06', '2027-02-15', '2027-05-15', '2027-08-15']
const wallet = WalletSchema.parse({
  cards: ['chase-freedom-flex', 'discover-it-cash-back', 'amex-gold'].map(
    (id) => ({ id }),
  ),
})

const found = (query: string) => {
  const r = resolvePlace(catalog, query, null)
  return {
    merchant: r.merchantId,
    category: r.category,
    confidence: r.confidence,
  }
}

describe('a cheat-sheet row label typed or passed as a merchant', () => {
  test.each(EVERYDAY_PURCHASES.map((item) => [item.label, item] as const))(
    '"%s" finds what its tap searches',
    (_, item) => {
      expect(found(item.label)).toEqual(found(quickPickText(item)))
      expect(found(item.label).confidence).toBe('high')
    },
  )

  test('every label a sheet shows, in any quarter, is an everyday purchase or Abroad, which opens a page instead', () => {
    const everyday = new Set(EVERYDAY_PURCHASES.map((i) => i.label))
    for (const date of QUARTERS) {
      const labels = [
        ...cheatSheet(catalog, wallet, date).rows,
        ...catalogCheatSheet(catalog, date, {
          filters: ALL_PERSONAL_CARDS,
          memberships: [],
          valuations: {},
        }).rows,
      ].map((r) => r.label)
      expect(
        labels.filter((l) => !everyday.has(l) && l !== ABROAD_ROW),
        date,
      ).toEqual([])
    }
  })
})
