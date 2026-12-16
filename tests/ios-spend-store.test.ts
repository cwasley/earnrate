import { readFileSync } from 'node:fs'
import { beforeAll, expect, test } from 'vitest'
import { useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { foldTotals, type SpendTotals } from '../src/engine/spend-totals.ts'

beforeAll(async () => useCatalog(await loadCatalog()))

const today = '2026-12-01'
const initial = {
  version: 2,
  generation: 0,
  migrationComplete: false,
  coverageStart: null,
  clearedAtMs: null,
  monthly: [],
  daily: [],
} satisfies SpendTotals

const entry = {
  id: 'synthetic-id',
  state: 'nothing',
  merchant: 'Target',
  kind: 'dining',
  day: '2026-06-04',
  cardId: 'apple-card',
  amount: 12.34,
  capturedAtMs: 1780617600000,
  sequence: 0,
}

function migrate(totals: SpendTotals, entries: (typeof entry)[]) {
  const { earnrate } = globalThis as unknown as {
    earnrate: { backfillSpending: (request: string) => string }
  }
  return JSON.parse(
    earnrate.backfillSpending(JSON.stringify({ totals, entries, today })),
  ) as { totals: SpendTotals; contributions: unknown[] }
}

test('S4 migration excludes ineligible history, keeps the 180th day and never values past rewards', () => {
  const result = migrate(initial, [
    entry,
    { ...entry, day: '2026-06-03' },
    { ...entry, day: '2026-12-02' },
    { ...entry, state: 'needsCard' },
    { ...entry, state: 'failed' },
    { ...entry, state: 'undone' },
    { ...entry, state: 'notMine' },
    { ...entry, amount: 0 },
    { ...entry, cardId: 'retired-product' },
  ])
  expect(result.contributions).toHaveLength(1)
  expect(result.contributions[0]).toMatchObject({
    id: entry.id,
    contribution: {
      day: entry.day,
      spentCents: 1234,
      kind: 'dining',
      earnedCents: null,
      bestCents: null,
      bestCardId: null,
      credits: {},
    },
  })
  expect(result.totals).toMatchObject({
    version: 2,
    migrationComplete: true,
    retentionMonth: '2026-12',
    monthly: [{ unavailable: 1 }],
  })
  expect(JSON.stringify(result.totals)).not.toMatch(/Target|synthetic-id/)
  expect(migrate(result.totals, [entry])).toEqual({
    ok: true,
    totals: result.totals,
    contributions: [],
  })
})

test('stored totals must reach the strict engine decoder with unknown and nullable fields intact', () => {
  const { totals } = migrate(initial, [entry])
  for (const bad of [
    { ...totals, merchant: 'unexpected' },
    { ...totals, coverageStart: undefined },
    { ...totals, clearedAtMs: undefined },
    { ...totals, daily: [] },
    { ...totals, monthly: [{ ...totals.monthly[0], count: -1 }] },
    { ...totals, monthly: [{ ...totals.monthly[0], id: entry.id }] },
  ]) {
    expect(foldTotals(bad, { today })).toEqual({
      ok: false,
      problem: 'corrupt',
    })
  }
  expect(foldTotals({ ...totals, version: 3 }, { today })).toEqual({
    ok: false,
    problem: 'unsupported-version',
  })
})

test('staging has no live wallet, intake, shared storage or network path', () => {
  const swift = (file: string) =>
    readFileSync(
      new URL('../ios/earnrate/earnrate/' + file, import.meta.url),
      'utf8',
    )
  const store = swift('SpendTotals.swift')
  expect(store).toContain('"backfillSpending"')
  expect(store).toContain('"foldSpending"')
  expect(store).not.toMatch(
    /AppModel|WalletFile|WalletCopy|UserDefaults|URLSession|logPurchase|recordPurchase/,
  )
  expect(swift('SpendStoreChecks.swift').trim()).toMatch(
    /^#if DEBUG\b[\s\S]+#endif$/,
  )
})
