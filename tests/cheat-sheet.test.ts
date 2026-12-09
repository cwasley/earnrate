import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { catalogCheatSheet, cheatSheet } from '../src/engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { findMerchant } from '../src/merchants/resolve.ts'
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
      'Only for prepaid flights booked through Chase Travel.',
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

  test('every travel site booking is named for its site', () => {
    for (const t of catalog.travelSites ?? [])
      expect(findMerchant(catalog, t.merchant)?.name).toContain(t.site)
  })

  test("the Costco row says which network Costco's registers take", () => {
    const costco = (rows: { label: string; note: string | null }[]) =>
      rows.find((r) => r.label === 'Costco')?.note
    expect(costco(cheatSheet(catalog, example, TODAY).rows)).toMatch(
      /^Visa only in-store\./,
    )
    const all = catalogCheatSheet(catalog, TODAY, {
      filters: ALL_PERSONAL_CARDS,
      memberships: [],
      valuations: {},
    })
    expect(costco(all.rows)).toMatch(/^Visa only in-store\./)
    const visaOnly = WalletSchema.parse({
      cards: [{ id: 'chase-sapphire-preferred' }],
    })
    expect(costco(cheatSheet(catalog, visaOnly, TODAY).rows) ?? '').not.toMatch(
      /Visa only/,
    )
    expect(all.rows.find((r) => r.label === 'Amazon')?.note).not.toMatch(
      / only/,
    )
  })
})

describe('a row where a card working on its welcome bonus earns exactly as much', () => {
  const seven = WalletSchema.parse({
    cards: [
      { id: 'citi-aadvantage-platinum-select' },
      { id: 'amex-marriott-bonvoy-business' },
      {
        id: 'chase-southwest-performance-business',
        bonus: { opened: '2026-11-10', spent: 1200 },
      },
      { id: 'capital-one-quicksilverone' },
      { id: 'amex-delta-skymiles-platinum' },
      { id: 'chase-ink-business-preferred' },
      { id: 'bilt-palladium' },
    ],
  })

  test('names the bonus card, as the answer its tap opens does', () => {
    const sheet = cheatSheet(catalog, seven, '2026-12-06')
    const card = (label: string) =>
      sheet.rows.find((r) => r.label === label)?.cardId
    for (const label of ['Dining', 'Gas', 'Costco'])
      expect(card(label), label).toBe('chase-southwest-performance-business')
    expect(card('Groceries')).toBe('bilt-palladium')
    expect(sheet.notes[0]).toContain(
      'It is the listed card on dining, gas and Costco, so those are the places to use it.',
    )
  })

  test('keeps the best earner where the bonus card earns less', () => {
    const wallet = WalletSchema.parse({
      cards: [
        { id: 'chase-sapphire-preferred', bonus: { opened: '2026-11-16' } },
        { id: 'chase-freedom-unlimited' },
      ],
    })
    const sheet = cheatSheet(catalog, wallet, '2026-12-06')
    const row = (label: string) => sheet.rows.find((r) => r.label === label)
    expect(row('Groceries')?.cardId).toBe('chase-freedom-unlimited')
    expect(row('Dining')?.cardId).toBe('chase-sapphire-preferred')
  })
})

test("the assumed-pick note says a saved BofA tier's rate, and the card's own without one", () => {
  const note = (memberships: string[]) =>
    cheatSheet(
      catalog,
      WalletSchema.parse({
        memberships,
        cards: [{ id: 'bank-of-america-customized-cash-rewards' }],
      }),
      TODAY,
    ).notes.find((n) => n.includes('is assumed to be'))
  expect(note(['bofa-rewards-preferred-plus'])).toBe(
    "Bank of America Customized Cash Rewards Credit Card's 3.75% pick, with your BofA Rewards Preferred Plus tier, is assumed to be gas stations and EV charging; set it if you picked something else.",
  )
  expect(note([])).toBe(
    "Bank of America Customized Cash Rewards Credit Card's 3% pick is assumed to be gas stations and EV charging; set it if you picked something else.",
  )
})
