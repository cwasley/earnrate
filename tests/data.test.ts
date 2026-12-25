import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { catalogProblems, walletProblems } from '../src/data/integrity.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

test(
  'repo data files parse and every reference resolves',
  { timeout: 30_000 },
  async () => {
    const catalog = await loadCatalog()
    expect(catalogProblems(catalog)).toEqual([])
  },
)

// Far above any real card's best rate (20 points a dollar), so a typo is caught
// here; the schema has no upper limit because installed apps parse with it.
const MAX_RATE = 25
const RATE_FIELDS = new Set([
  'base_rate',
  'rate',
  'then_rate',
  'add',
  'multiply',
])

function highRates(value: unknown, at: string[] = []): string[] {
  if (value === null || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, v]) =>
    RATE_FIELDS.has(key) && typeof v === 'number'
      ? v > MAX_RATE
        ? [`${[...at, key].join('.')}: ${String(v)}`]
        : []
      : highRates(v, [...at, key]),
  )
}

test('no rate in the data is too high to be real', async () => {
  expect(highRates(await loadCatalog())).toEqual([])
})

test.each([
  ['base_rate', { base_rate: 1000 }],
  ['rules.0.rate', { rules: [{ rate: 1000 }] }],
  ['rules.0.cap.then_rate', { rules: [{ rate: 5, cap: { then_rate: 100 } }] }],
  ['intro_rates.0.add', { intro_rates: [{ add: 150 }] }],
])('a typo in %s is caught', (field, card) => {
  expect(highRates(card)).toEqual([expect.stringMatching(`^${field}: `)])
})

test('the example wallet matches the card catalog', async () => {
  const catalog = await loadCatalog()
  const wallet = await loadWallet(EXAMPLE_WALLET)
  expect(walletProblems(wallet, catalog)).toEqual([])
})

test('data/VERSION has a matching changelog section', async () => {
  const read = (file: string) => readFile(path.join(ROOT, 'data', file), 'utf8')
  const version = (await read('VERSION')).trim()
  expect(version).toMatch(/^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/)
  expect(await read('CHANGELOG.md')).toContain(`## ${version}\n`)
})

// Quotes keep the issuer's words, ids are never shown, and todos and the
// change history are for maintainers.
const NOT_SHOWN = new Set([
  'evidence',
  'quote',
  'source_urls',
  'url',
  'id',
  'rule',
  'todo',
  'changes',
])

test('text shown to people never says "merchant"', async () => {
  const catalog = await loadCatalog()
  const found: string[] = []
  const walk = (value: unknown, at: string[]) => {
    if (typeof value === 'string') {
      if (/merchant/i.test(value)) found.push(`${at.join('.')}: ${value}`)
    } else if (Array.isArray(value))
      value.forEach((v, i) => {
        walk(v, [...at, String(i)])
      })
    else if (value !== null && typeof value === 'object')
      for (const [key, v] of Object.entries(value))
        if (!NOT_SHOWN.has(key)) walk(v, [...at, key])
  }
  walk(catalog, [])
  expect(found).toEqual([])
})
