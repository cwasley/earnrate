import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { checklistRows } from '../src/engine/checklist.ts'
import type { Wallet, WalletCard } from '../src/schema/wallet.ts'
import { groupCredits } from '../site/app/group-credits.ts'

const catalog = await loadCatalog()
const TODAY = '2026-12-05'

const TWELVE = [
  'chase-sapphire-preferred',
  'chase-freedom-flex',
  'amex-gold',
  'amex-platinum',
  'citi-custom-cash',
  'bank-of-america-customized-cash-rewards',
  'discover-it-cash-back',
  'capital-one-venture-x',
  'citi-costco-anywhere-visa',
  'chase-prime-visa',
  'chase-sapphire-reserve',
  'usbank-cash-plus',
]
const PLATINUM_CREDITS = [
  'lululemon',
  'resy',
  'digital-entertainment',
  'equinox',
  'oura',
  'airline-fee',
]

function wallet(enrolled: string[]): Wallet {
  return {
    cards: TWELVE.map((id): WalletCard => ({
      id,
      cap_usage: {},
      activated: [],
      ...(id === 'amex-platinum' ? { enrolled } : {}),
    })),
    memberships: [],
    valuations: {},
  }
}

const rows = (w: Wallet) =>
  groupCredits(checklistRows(catalog, w, TODAY)).filter(
    (i) => i.row.note !== true,
  )

describe("the to-do's credit rows, one a card", () => {
  test('the 12-card wallet with credits in use fits in fewer than 23 rows', () => {
    expect(rows(wallet(PLATINUM_CREDITS)).length).toBeLessThan(23)
  })

  test('a card with several credits to use is one row naming how many', () => {
    const platinum = rows(wallet(PLATINUM_CREDITS)).filter(
      (i) => i.kind === 'credit' && i.cardId === 'amex-platinum',
    )
    expect(platinum).toHaveLength(1)
    expect(platinum[0]?.row.title).toMatch(/^Use \d+ credits$/)
    expect(platinum[0]?.row.button).toBe('Mark used')
    expect(platinum[0]?.ref?.split(',').length).toBeGreaterThan(1)
  })

  test('marking more credits as used adds no rows', () => {
    expect(rows(wallet(PLATINUM_CREDITS)).length).toBeLessThanOrEqual(
      rows(wallet(PLATINUM_CREDITS.slice(0, 2))).length,
    )
  })

  test('a lone credit keeps its own row', () => {
    const one = rows(wallet(['lululemon'])).filter(
      (i) => i.kind === 'credit' && i.cardId === 'amex-platinum',
    )
    expect(one.map((i) => i.ref)).toEqual(['lululemon'])
  })
})
