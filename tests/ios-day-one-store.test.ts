import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { useCatalog, walletHome } from '../ios/engine/entry.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const swift = (file: string) =>
  readFileSync(
    new URL(`../ios/earnrate/earnrate/${file}`, import.meta.url),
    'utf8',
  )
const added = '2026-12-15'
const gold = { version: 1, cards: [{ id: 'amex-gold', added }] }
const setupRows = (adds: unknown, today = added, wallet: unknown = gold) =>
  walletHome({ wallet, today, adds }).todo.filter((r) => r.opens === 'day-one')

describe("the to-do's setup rows", () => {
  test('a picker add dates its setup rows with the review and opens Day one', () => {
    const rows = setupRows([{ cardId: 'amex-gold', added }])
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) expect(row.when).toBe('Review Dec 16')
  })

  test('no add, a stale add or a past review leaves the rows as they were', () => {
    expect(setupRows(undefined)).toEqual([])
    expect(setupRows([{ cardId: 'amex-gold', added: '2026-12-01' }])).toEqual(
      [],
    )
    expect(setupRows([{ cardId: 'amex-gold', added }], '2026-12-20')).toEqual(
      [],
    )
    expect(setupRows([{ cardId: 7 }, 'garbage'])).toEqual([])
  })

  test('an answered credit is no longer dated', () => {
    const answered = {
      version: 1,
      cards: [
        { id: 'amex-gold', added, enrolled: ['dining', 'resy', 'dunkin'] },
      ],
    }
    for (const row of setupRows(
      [{ cardId: 'amex-gold', added }],
      added,
      answered,
    ))
      expect(row.title).not.toMatch(/Resy|Dunkin/)
  })
})

describe('the local add records', () => {
  test('live outside the wallet, its iCloud copy and backups', () => {
    const store = swift('DayOneStore.swift')
    expect(store).toContain('"day-one-adds.json"')
    expect(store).toContain('EasyModeFile(')
    expect(swift('WalletCopy.swift')).not.toContain('day-one')
  })

  test('only the regular picker records an add, and removal forgets it', () => {
    const app = swift('AppModel.swift')
    expect(app).toContain('func add(_ id: String, fromPicker: Bool = false)')
    expect(swift('AddCardsFlow.swift')).toContain('fromPicker: true')
    expect(app).toContain('dayOne.forget(id)')
    expect(app).toContain('try dayOne.reset()')
  })

  test('a launch reads the records before it builds My wallet', () => {
    const app = swift('AppModel.swift')
    const load = app.indexOf('dayOne.load()\n')
    expect(load).toBeGreaterThan(-1)
    expect(load).toBeLessThan(app.indexOf('try await refreshWallet()'))
  })
})

test('the store checks run from a launch argument', () => {
  expect(swift('AppModel.swift')).toContain('DayOneStoreChecks.run(engine)')
  expect(swift('DayOneStoreChecks.swift')).toContain('a locked read dropped')
})
