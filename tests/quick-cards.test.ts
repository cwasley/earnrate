import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { QUICK_CARDS } from '../src/engine/quick-cards.ts'
import { searchCards } from '../src/engine/setup.ts'
import { nameSays, pickerName, shortCardName } from '../src/engine/text.ts'

describe("My wallet's tap-to-add cards", () => {
  test('every one is a personal card earnrate knows, listed once', async () => {
    const catalog = await loadCatalog()
    for (const id of QUICK_CARDS) {
      const card = catalog.cards.find((c) => c.id === id)
      expect(card, id).toBeDefined()
      expect(card?.business, id).toBe(false)
    }
    expect(new Set(QUICK_CARDS).size).toBe(QUICK_CARDS.length)
  })

  test('the list stays short enough to scan on a phone', () => {
    expect(QUICK_CARDS.length).toBeGreaterThanOrEqual(12)
    expect(QUICK_CARDS.length).toBeLessThanOrEqual(18)
  })
})

test('Bank of America is BofA where cards are picked, and every way of typing it finds its cards', async () => {
  const catalog = await loadCatalog()
  const named = catalog.cards.filter((c) =>
    c.name.startsWith('Bank of America'),
  )
  expect(named.map((c) => pickerName(shortCardName(c.name))).sort()).toEqual([
    'BofA Customized Cash Rewards',
    'BofA Premium Rewards',
    'BofA Travel Rewards',
    'BofA Unlimited Cash Rewards',
  ])
  expect(pickerName('Bank of America')).toBe('BofA')
  expect(pickerName('Chase')).toBe('Chase')
  for (const typed of ['bank of america', 'boa', 'bofa'])
    expect(
      searchCards(catalog, typed, null, '2026-12-24').cards.map((c) => c.id),
      typed,
    ).toEqual(expect.arrayContaining(named.map((c) => c.id)))
})

test.each([
  ['Costco Anywhere Visa by Citi', 'Citi', true],
  ['Bank of America Premium Rewards', 'Bank of America', true],
  ['Prime Visa', 'Amazon', false],
  ['Royal ONE', 'Royal Caribbean', false],
  ['Citizens Cash Back', 'Citi', false],
])('whether "%s" says "%s" goes by whole words', (name, label, says) => {
  expect(nameSays(name, label)).toBe(says)
})
