import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { shortCardName } from '../src/engine/text.ts'

const catalog = await loadCatalog()

test("no card goes by a store's own name", () => {
  const stores = new Set(
    catalog.merchants.seed.flatMap((m) =>
      [m.name, ...m.aliases].map((n) => n.toLowerCase()),
    ),
  )
  const clashes = catalog.cards
    .map((c) => shortCardName(c.name))
    .filter((name) => stores.has(name.toLowerCase()))
  expect(clashes).toEqual([])
  expect(shortCardName('Nordstrom Credit Card')).toBe('Nordstrom Card')
  expect(shortCardName("Kohl's Credit Card")).toBe("Kohl's Card")
})

test('an airline card keeps the word that says it is a card', () => {
  expect(shortCardName('Iberia Visa Signature Card')).toBe('Iberia Visa')
  expect(shortCardName('Fidelity Rewards Visa Signature Card')).toBe(
    'Fidelity Rewards',
  )
})
