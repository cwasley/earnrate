import { beforeAll, describe, expect, test } from 'vitest'
import { cheatSheet } from '../src/engine/cheat-sheet.ts'
import { recommend } from '../src/engine/recommend.ts'
import { needsAnniversary, setupNotes } from '../src/engine/setup.ts'
import { updateInWallet } from '../src/engine/wallet-change.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { loadCatalog } from '../src/data/load.ts'

const TODAY = '2026-12-06'
const PLACEHOLDER = /MM-DD|YYYY|\bMM\b|<id>|bonus\.opened/

let catalog: Catalog
const alone = (id: string): Wallet => WalletSchema.parse({ cards: [{ id }] })

beforeAll(async () => {
  catalog = await loadCatalog()
})

describe('no date format or field name reaches a person', () => {
  test('cheat sheets, answers and setup notes for cards with an anniversary cap', () => {
    const cards = catalog.cards.filter(needsAnniversary)
    expect(cards.length).toBeGreaterThan(0)
    const shown: string[] = []
    for (const card of cards) {
      const wallet = alone(card.id)
      const sheet = cheatSheet(catalog, wallet, TODAY)
      for (const row of sheet.rows) if (row.note) shown.push(row.note)
      shown.push(...sheet.notes)
      const held = wallet.cards[0]
      if (held)
        shown.push(
          ...setupNotes(catalog, wallet, held, TODAY).map((n) => n.text),
        )
      for (const cat of catalog.categories) {
        const rec = recommend(catalog, wallet, {
          merchant: cat.name,
          amount: null,
          channel: null,
          date: TODAY,
          country: 'US',
        })
        shown.push(...rec.warnings, ...(rec.ranked[0]?.warnings ?? []))
      }
    }
    expect(shown.filter((t) => PLACEHOLDER.test(t))).toEqual([])
  })

  test('Ink Business Preferred names its account anniversary for its travel cap', () => {
    const sheet = cheatSheet(
      catalog,
      alone('chase-ink-business-preferred'),
      TODAY,
    )
    const flights = sheet.rows.find((r) => r.label === 'Flights & travel')
    expect(flights?.note).toBe(
      "Add this card's account anniversary so its $150,000 cardmember-year cap can be tracked.",
    )
  })

  test('saving a spend or credit that resets on the anniversary asks for it plainly', () => {
    const errors: string[] = []
    for (const card of catalog.cards) {
      const wallet = alone(card.id)
      const yearly = card.milestones.filter(
        (m) => m.period === 'cardmember_year',
      )
      const credits = card.credits.filter((c) => c.period === 'cardmember_year')
      const caps = card.caps.filter((c) => c.period === 'cardmember_year')
      for (const input of [
        yearly.length > 0
          ? {
              milestoneSpent: Object.fromEntries(
                yearly.map((m) => [m.id, 100]),
              ),
            }
          : null,
        credits.length > 0
          ? { creditUsed: Object.fromEntries(credits.map((c) => [c.id, 0])) }
          : null,
        caps.length > 0
          ? { capSpent: Object.fromEntries(caps.map((c) => [c.id, 100])) }
          : null,
      ]) {
        if (input === null) continue
        const change = updateInWallet(
          catalog,
          wallet,
          { id: card.id, ...input },
          TODAY,
        )
        if (!change.ok) errors.push(change.error)
      }
    }
    expect(errors.length).toBeGreaterThan(0)
    expect(errors.filter((e) => PLACEHOLDER.test(e))).toEqual([])
  })
})
