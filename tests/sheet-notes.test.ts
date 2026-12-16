import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { sheetNote } from '../site/app/return-text.ts'
import { sheetMembershipNotes } from '../site/app/sheet-notes.ts'
import { TODAY } from './golden/fixtures.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
const wallet = (memberships: string[]) =>
  WalletSchema.parse({
    cards: [
      { id: 'chase-prime-visa' },
      { id: 'citi-double-cash' },
      { id: 'chase-marriott-bonvoy-boundless' },
    ],
    memberships,
  })
const ofCards = (ids: string[], memberships: string[] = []) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })), memberships })
const FOUR = [
  'chase-prime-visa',
  'bank-of-america-customized-cash-rewards',
  'bank-of-america-unlimited-cash-rewards',
  'sams-club-mastercard',
]

describe("My wallet's cheat sheet membership line", () => {
  test('Prime Visa without Amazon Prime saved says its rates are counted without it, as the pass does', () => {
    const w = wallet([])
    const notes = sheetMembershipNotes(catalog, w)
    expect(notes).toEqual([
      "Some of Prime Visa's rates need Amazon Prime; they're counted without it.",
    ])
    expect(cheatSheet(catalog, w, TODAY).notes).toEqual(
      expect.arrayContaining(notes),
    )
  })

  test('with Amazon Prime saved there is no line', () => {
    expect(sheetMembershipNotes(catalog, wallet(['amazon-prime']))).toEqual([])
  })

  test('cards needing the same group of tiers share one line that names the group and the cards by their short names', () => {
    const w = ofCards(FOUR)
    const notes = sheetMembershipNotes(catalog, w)
    expect(notes).toEqual([
      "Some of Prime Visa's rates need Amazon Prime; they're counted without it.",
      "Some of BofA Customized Cash's and BofA Unlimited Cash's rates need a BofA Rewards tier; they're counted without one.",
      "Some of Sam's Club Mastercard's rates need Sam's Club Plus membership; they're counted without it.",
    ])
    const sheet = cheatSheet(catalog, w, TODAY).notes
    expect(sheet).toEqual(expect.arrayContaining(notes))
    expect(sheet.filter((n) => n.includes("they're counted without"))).toEqual(
      notes,
    )
  })

  test("a group's tiers are named by the group, not listed", () => {
    expect(sheetMembershipNotes(catalog, ofCards(['usbank-smartly']))).toEqual([
      "Some of U.S. Bank Smartly's rates need a U.S. Bank Smartly Earning Bonus tier; they're counted without one.",
    ])
  })

  test('with every membership saved there is no membership line', () => {
    const w = ofCards(
      [...FOUR, 'usbank-smartly'],
      catalog.memberships.map((m) => m.id),
    )
    expect(sheetMembershipNotes(catalog, w)).toEqual([])
    expect(
      cheatSheet(catalog, w, TODAY).notes.filter((n) =>
        n.includes('counted without'),
      ),
    ).toEqual([])
  })

  test('each note is its own paragraph, a few pixels from the next', () => {
    const tsx = readFileSync(path.join(ROOT, 'site/app/MyWallet.tsx'), 'utf8')
    expect(tsx).not.toContain('memberNotes.join(')
    expect(tsx).toMatch(
      /<div class="muted sheet-notes">\s*\{memberNotes\.map\(\(note\) => \(\s*<p key=\{note\}>\{note\}<\/p>/,
    )
    const css = readFileSync(path.join(ROOT, 'site/app/app.css'), 'utf8')
    expect(css).toMatch(/^\.sheet-notes p \+ p \{\s*margin-top: [1-8]px;\s*\}/m)
  })
})

describe('booking notes on the wallet and received sheets', () => {
  const rows = cheatSheet(
    catalog,
    ofCards(['amex-gold', 'citi-double-cash']),
    TODAY,
  ).rows
  const flight = rows.find((row) => row.label === 'Flights & travel')
  test('only a travel pick without a portal says booked direct', () => {
    expect(rows.filter((row) => sheetNote(row) === 'Booked direct.')).toEqual([
      flight,
    ])
    const hotel = rows.find((row) => row.label === 'Hotels')
    if (!hotel) throw new Error('Missing hotel row')
    expect(sheetNote(hotel)).toBe(
      'Only for prepaid hotels booked through Amex Travel.',
    )
  })
  test('keeps existing warnings once, skips missing picks and preserves the cost exception', () => {
    if (!flight) throw new Error('Missing flight row')
    for (const note of [
      'Cap nearly used.',
      'Booked direct. Cap nearly used.',
    ]) {
      expect(sheetNote({ ...flight, note })).toBe(
        'Booked direct. Cap nearly used.',
      )
    }
    expect(sheetNote({ ...flight, cardId: null })).toBeNull()
    expect(sheetNote({ ...flight, effectiveReturnPct: null })).toBeNull()
    expect(
      sheetNote({ ...flight, effectiveReturnPct: -1, note: 'Costs 1%.' }),
    ).toBeNull()
  })
})
