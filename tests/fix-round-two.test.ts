import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { catalogCheatSheet } from '../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'

const catalog = await loadCatalog()

describe('every-card cheat sheet', () => {
  test('a row whose card earns more with a membership says so, as the answer does', () => {
    const sheet = catalogCheatSheet(catalog, '2026-12-08', {
      filters: ALL_PERSONAL_CARDS,
      memberships: [],
      valuations: {},
    })
    const amazon = sheet.rows.find((r) => r.label === 'Amazon')
    expect(amazon?.cardId).toBe('chase-prime-visa')
    expect(amazon?.note).toMatch(/^5% with Amazon Prime\. /)
  })
})
