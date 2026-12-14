import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { FileWalletStore } from '../src/data/file-store.ts'
import { loadCatalog } from '../src/data/load.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import { setValuationsText } from '../src/data/wallet-edit.ts'
import { currencyChanges, withValuations } from '../src/engine/wallet-change.ts'
import { compareOffers } from '../src/engine/offers.ts'
import { walletSummary } from '../src/engine/wallet-summary.ts'
import { formatOffers } from '../src/format/offers.ts'
import { formatWalletSummary } from '../src/format/wallet.ts'
import { walletYaml } from '../src/format/wallet-yaml.ts'
import { WALLET_VERSION, WalletSchema } from '../src/schema/wallet.ts'
import { memoryBackend } from './helpers.ts'

const catalog = await loadCatalog()

test('point values are set, cleared and checked', () => {
  const wallet = WalletSchema.parse({ cards: [{ id: 'amex-gold' }] })
  const set = withValuations(catalog, wallet, { UR: 1.5, MR: 1.6 })
  if (!set.ok) throw new Error(set.error)
  expect(set.wallet.valuations).toEqual({ UR: 1.5, MR: 1.6 })
  const cleared = withValuations(catalog, set.wallet, { UR: null })
  if (!cleared.ok) throw new Error(cleared.error)
  expect(cleared.wallet.valuations).toEqual({ MR: 1.6 })
  const unknown = withValuations(catalog, wallet, { XX: 2 })
  expect(unknown.ok ? '' : unknown.error).toMatch(/Unknown currency 'XX'/)
  const high = withValuations(catalog, wallet, { UR: 9 })
  expect(high.ok ? '' : high.error).toMatch(/at most 5¢/)
})

test('a point value set again keeps its place; a new one goes last', () => {
  const wallet = WalletSchema.parse({
    cards: [{ id: 'amex-gold' }],
    valuations: { 'sofi-rewards': 1, MR: 1.7, 'hilton-honors': 0.5 },
  })
  const set = withValuations(catalog, wallet, { MR: 1.5, UR: 1.4 })
  if (!set.ok) throw new Error(set.error)
  expect(Object.keys(set.wallet.valuations)).toEqual([
    'sofi-rewards',
    'MR',
    'hilton-honors',
    'UR',
  ])
  const cleared = withValuations(catalog, set.wallet, { MR: null })
  if (!cleared.ok) throw new Error(cleared.error)
  expect(Object.keys(cleared.wallet.valuations)).toEqual([
    'sofi-rewards',
    'hilton-honors',
    'UR',
  ])
})

test('a set and a restore leave the export as it was, in both saved wallets', async () => {
  const valuations = { 'sofi-rewards': 1, MR: 1.7, 'hilton-honors': 0.5 }
  const backend = memoryBackend(
    JSON.stringify({
      version: WALLET_VERSION,
      cards: [{ id: 'amex-gold' }],
      valuations,
    }),
  )
  const json = new JsonWalletStore(catalog, backend, 'your saved wallet')
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-values-'))
  const file = path.join(dir, 'wallet.yaml')
  const original = `version: ${String(WALLET_VERSION)}\nvaluations: { sofi-rewards: 1, MR: 1.7, hilton-honors: 0.5 }\ncards:\n  - id: amex-gold\n`
  await writeFile(file, original)
  const yamlStore = new FileWalletStore(catalog, file)
  for (const store of [json, yamlStore]) {
    const before = walletYaml((await store.load()) ?? WalletSchema.parse({}))
    expect((await store.setValuations({ MR: 1.5 })).ok).toBe(true)
    expect((await store.setValuations({ MR: 1.7 })).ok).toBe(true)
    expect(walletYaml((await store.load()) ?? WalletSchema.parse({}))).toBe(
      before,
    )
  }
  expect(await readFile(file, 'utf8')).toBe(original)
})

test('wallet file edits keep comments and the rest of the file', () => {
  const text =
    'version: 1\nvaluations:\n  UR: 1.5 # mine\n  MR: 1.2\nmemberships: [amazon-prime]\n# my cards\ncards:\n  - id: amex-gold\n'
  expect(setValuationsText(text, { UR: 1.7, MR: null, TYP: 1.3 })).toBe(
    'version: 1\nvaluations:\n  UR: 1.7 # mine\n  TYP: 1.3\nmemberships: [amazon-prime]\n# my cards\ncards:\n  - id: amex-gold\n',
  )
  expect(
    setValuationsText('version: 1\n# my cards\ncards:\n  - id: amex-gold\n', {
      UR: 1.5,
    }),
  ).toBe(
    'version: 1\nvaluations:\n  UR: 1.5\n# my cards\ncards:\n  - id: amex-gold\n',
  )
  expect(
    setValuationsText('valuations:\n  UR: 1.5\ncards:\n  - id: amex-gold\n', {
      UR: null,
    }),
  ).toBe('cards:\n  - id: amex-gold\n')
})

test('a redemption choice in the wallet reads as one, not as a set value', () => {
  const wallet = WalletSchema.parse({
    valuations: { 'sofi-rewards': { redemption: 'sofi-account' } },
    cards: [{ id: 'sofi-unlimited-2' }],
  })
  const summary = walletSummary(catalog, wallet, '2026-11-01')
  expect(summary.pointValues).toEqual([
    {
      currency: 'sofi-rewards',
      name: 'SoFi Member Rewards',
      centsPerUnit: 1,
      redemption: 'into a SoFi account',
    },
  ])
  expect(formatWalletSummary(summary)).toMatch(
    /Point values in the wallet: SoFi Member Rewards at 1¢ \(redeemed into a SoFi account\)/,
  )
})

test('offers ruled out by a held card stay in view past the top ten', () => {
  const holder = WalletSchema.parse({ cards: [{ id: 'amex-platinum' }] })
  const comparison = compareOffers(
    catalog,
    holder,
    { kind: 'any', noAnnualFee: false, business: false, includeHeld: false },
    '2026-11-01',
  )
  const text = formatOffers(comparison, (id) => id, false)
  expect(text).toMatch(
    /more left out as likely not eligible for you: American Express Gold Card/,
  )
})

test('point values can be keyed the way people say them', () => {
  const keys = (changes: Record<string, number | null>) => {
    const r = currencyChanges(catalog, changes)
    return r.ok ? Object.keys(r.changes) : r.error
  }
  expect(keys({ ur: 1.5 })).toEqual(['UR'])
  expect(keys({ 'Chase points': 1.5 })).toEqual(['UR'])
  expect(keys({ 'Ultimate Rewards': 1.5 })).toEqual(['UR'])
  expect(keys({ 'Amex Membership Rewards': 1.6 })).toEqual(['MR'])
  expect(keys({ 'ThankYou points': 1.6 })).toEqual(['TYP'])
  expect(keys({ 'Capital One miles': 1.7 })).toEqual(['C1'])
  expect(keys({ 'best buy': null })).toEqual(['best-buy-rewards'])
  expect(keys({ rewards: 1 })).toMatch(/could be .* give the currency id/)
  expect(keys({ 'Choice Privileges': 0.5 })).toMatch(
    /Unknown currency 'Choice Privileges'.*UR \(Chase Ultimate Rewards\)/,
  )
  expect(keys({ UR: 1.5, 'chase points': 1.6 })).toMatch(/More than one value/)
})
