import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { sheetMembershipNotes } from '../site/app/sheet-notes.ts'
import { TODAY } from './golden/fixtures.ts'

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

describe("My wallet's cheat sheet membership line", () => {
  test('Prime Visa without Amazon Prime saved says its rates are counted without it, as the pass does', () => {
    const w = wallet([])
    const notes = sheetMembershipNotes(catalog, w, TODAY)
    expect(notes).toEqual([
      "Some of Prime Visa's rates need Amazon Prime; they're counted without it.",
    ])
    expect(cheatSheet(catalog, w, TODAY).notes).toEqual(
      expect.arrayContaining(notes),
    )
  })

  test('with Amazon Prime saved there is no line', () => {
    expect(
      sheetMembershipNotes(catalog, wallet(['amazon-prime']), TODAY),
    ).toEqual([])
  })
})
