import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { cheatSheet, SITE_BOOKINGS } from '../src/engine/cheat-sheet.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { TODAY } from './golden/fixtures.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

const catalog = await loadCatalog()
const example = await loadWallet(EXAMPLE_WALLET)

describe('cheat sheet', () => {
  test('the best card for each everyday purchase, with the wallet as it is', () => {
    const sheet = cheatSheet(catalog, example, TODAY)
    expect(sheet.quarter).toBe('Q4 2026')
    expect(
      sheet.rows.map((r) => [r.label, r.cardId, r.effectiveReturnPct]),
    ).toEqual([
      ['Groceries', 'amex-blue-cash-preferred', 6],
      ['Dining', 'amex-gold', 4],
      ['Gas', 'chase-sapphire-preferred', 3],
      ['Amazon', 'chase-prime-visa', 5],
      ['Costco', 'chase-sapphire-preferred', 1],
      ['Flights & travel', 'chase-freedom-flex', 5],
      ['Hotels', 'chase-freedom-flex', 5],
      ['Streaming (Netflix)', 'amex-blue-cash-preferred', 6],
      ['Drugstores', 'chase-freedom-flex', 3],
      ['Everything else', 'citi-double-cash', 2],
      ['Abroad', 'sofi-unlimited-2', 2],
    ])
    expect(sheet.notes).toContainEqual(
      expect.stringMatching(
        /^Activate Freedom Flex's bonus at grocery stores, restaurants and American Red Cross by Dec 14, 2026\.$/,
      ),
    )
    expect(sheet.notes.join(' ')).not.toMatch(/q4-2026|gas-ev-charging/)
  })

  test('activating a rotating category changes the sheet', () => {
    const activated = {
      ...example,
      cards: example.cards.map((c) =>
        c.id === 'chase-freedom-flex'
          ? { ...c, activated: ['q4-2026-grocery', 'q4-2026-dining'] }
          : c,
      ),
    }
    const dining = cheatSheet(catalog, activated, TODAY).rows.find(
      (r) => r.label === 'Dining',
    )
    expect(dining?.cardId).toBe('chase-freedom-flex')
    expect(dining?.effectiveReturnPct).toBe(7)
  })

  test('says so when none of the cards work at a store', () => {
    const amexOnly = {
      ...example,
      cards: [{ id: 'amex-gold', cap_usage: {}, activated: [] }],
    }
    const costco = cheatSheet(catalog, amexOnly, TODAY).rows.find(
      (r) => r.label === 'Costco',
    )
    expect(costco?.cardId).toBeNull()
  })

  test("the travel rows count each card's own travel site and say when the rate needs it", () => {
    const rows = (ids: string[]) =>
      Object.fromEntries(
        cheatSheet(
          catalog,
          WalletSchema.parse({ cards: ids.map((id) => ({ id })) }),
          TODAY,
        ).rows.map((r) => [
          r.label,
          [r.cardId, r.effectiveReturnPct, r.note, r.via ?? null],
        ]),
      )
    const venture = rows(['capital-one-venture-x'])
    expect(venture['Hotels']).toEqual([
      'capital-one-venture-x',
      10,
      'Only for hotels booked through Capital One Travel.',
      'Capital One Travel',
    ])
    expect(venture['Flights & travel']).toEqual([
      'capital-one-venture-x',
      5,
      'Only for flights booked through Capital One Travel.',
      'Capital One Travel',
    ])
    expect(rows(['chase-sapphire-preferred'])['Flights & travel']).toEqual([
      'chase-sapphire-preferred',
      5,
      'Only when booked through Chase Travel.',
      'Chase Travel',
    ])
    expect(rows(['chase-united-explorer'])['Hotels']).toEqual([
      'chase-united-explorer',
      2,
      null,
      null,
    ])
  })

  test('at an equal return, booking direct heads a travel row over a travel site', () => {
    const [flights] = cheatSheet(
      catalog,
      WalletSchema.parse({
        cards: [{ id: 'amex-platinum' }, { id: 'chase-sapphire-preferred' }],
      }),
      TODAY,
    ).rows.filter((r) => r.label === 'Flights & travel')
    expect([
      flights?.cardId,
      flights?.effectiveReturnPct,
      flights?.via,
    ]).toEqual(['amex-platinum', 5, undefined])
  })

  test('a car-rental-only travel-site rate never heads Flights & travel', () => {
    const [flights] = cheatSheet(
      catalog,
      WalletSchema.parse({ cards: [{ id: 'citi-strata-elite' }] }),
      TODAY,
    ).rows.filter((r) => r.label === 'Flights & travel')
    expect(flights?.note).toBe('Only for flights booked through Citi Travel.')
  })

  test('every travel-site booking says what it books and on which site', () => {
    const bookings = [
      ...catalog.merchants.overrides,
      ...catalog.merchants.seed,
    ].filter((m) => m.kind === 'booking')
    expect(Object.keys(SITE_BOOKINGS).sort()).toEqual(
      [...new Set(bookings.map((m) => m.id))].sort(),
    )
    for (const m of bookings)
      expect(m.name).toContain(SITE_BOOKINGS[m.id]?.site)
  })
})
