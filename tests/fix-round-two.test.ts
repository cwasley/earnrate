import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cardDetails } from '../src/engine/card-details.ts'
import { catalogCheatSheet } from '../src/engine/cheat-sheet.ts'
import { creditTiles } from '../src/engine/credits.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { pointValuesText } from '../src/engine/text.ts'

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

describe('credit tiles', () => {
  const tiles = (id: string) => {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    return creditTiles(catalog, card, '2026-12-08').map((t) => t.name)
  }

  test('a credit that pays at several places names the first and a count', () => {
    expect(tiles('amex-gold')).toContain('Grubhub and 4 more')
    expect(tiles('amex-platinum')).toContain('Disney+ and 8 more')
  })

  test('a credit with its own name keeps it', () => {
    expect(tiles('amex-gold')).toContain('Uber Cash')
  })
})

describe("a card's recent changes", () => {
  const changes = (sourceAddresses: boolean) =>
    cardDetails(catalog, ['chase-prime-visa'], null, '2026-12-08', {
      feeWorth: false,
      sourceAddresses,
    })?.[0]?.changes ?? []

  test("the iPhone's lines leave the bank's address out; the CLI's keep it", () => {
    expect(changes(true).some((c) => c.includes('(https://'))).toBe(true)
    expect(changes(false).some((c) => c.includes('https://'))).toBe(false)
    expect(changes(false)[0]).toMatch(/^Nov 7, 2026, Chase changed it: /)
    expect(changes(false).every((c) => /[^.]\.$/.test(c))).toBe(true)
  })
})

describe('the points line', () => {
  test('one clause per value when a saved value equals a default one', () => {
    expect(
      pointValuesText(
        catalog,
        [
          { currency: 'UR', centsPerUnit: 1.5 },
          { currency: 'sofi-rewards', centsPerUnit: 1 },
          { currency: 'MR', centsPerUnit: 1 },
        ],
        ['UR', 'sofi-rewards'],
      ),
    ).toBe(
      'Points count at 1.5¢ for Chase Ultimate Rewards (your saved value); at 1¢ for SoFi Member Rewards (your saved value) and Amex Membership Rewards.',
    )
  })
})
