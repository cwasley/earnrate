import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { parseWalletYaml, walletYaml } from '../src/format/wallet-yaml.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { importDone } from '../site/app/wallet-import.ts'

const catalog = await loadCatalog()

const saved = WalletSchema.parse({
  memberships: ['costco', 'amazon-prime'],
  valuations: { MR: 1.7 },
  cards: [
    { id: 'citi-double-cash', anniversary: '03-14' },
    {
      id: 'capital-one-savor',
      bonus: { opened: '2026-10-15', spent: 50, spend: 500, by: '2027-01-15' },
    },
  ],
  past_cards: [{ id: 'amex-gold', opened: '2024-02', closed: '2025-06' }],
})
const file = walletYaml(
  WalletSchema.parse({
    cards: [
      { id: 'amex-gold' },
      { id: 'chase-freedom-flex' },
      { id: 'apple-card' },
    ],
  }),
)

test('an import over a saved wallet says how many cards came in and can put the old one back', () => {
  const done = importDone(catalog, saved, file)
  expect(done.text).toBe('Imported 3 cards.')
  expect(done.restore).not.toBeNull()
  const back = parseWalletYaml(done.restore ?? '', catalog)
  expect(back).toEqual({ version: 1, ...saved })
})

test('an import into an empty wallet has nothing to undo', () => {
  expect(importDone(catalog, null, file).restore).toBeNull()
  const empty = WalletSchema.parse({ cards: [] })
  expect(importDone(catalog, empty, file).restore).toBeNull()
})

test('a wallet with only memberships saved can still be put back', () => {
  const some = WalletSchema.parse({ cards: [], memberships: ['costco'] })
  expect(importDone(catalog, some, file).restore).not.toBeNull()
})

test('one card is said as one card', () => {
  const one = walletYaml(WalletSchema.parse({ cards: [{ id: 'amex-gold' }] }))
  expect(importDone(catalog, saved, one).text).toBe('Imported 1 card.')
})
