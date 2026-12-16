import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { ROOT } from './helpers.ts'
import { beforeAll, expect, test } from 'vitest'
import {
  answer,
  bills,
  brief,
  useCatalog,
  widgets,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'

const today = '2026-12-15'
const wallet = {
  cards: [{ id: 'amex-blue-cash-preferred' }, { id: 'amex-gold' }],
}
const bonus = {
  cards: [
    {
      id: 'chase-sapphire-preferred',
      bonus: { opened: '2026-11-01', spent: 0 },
    },
    { id: 'citi-double-cash' },
  ],
}

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

test('a saved pick and its rule, cap, confidence, quote and switch point stay together', () => {
  const pick = answer({ query: 'Whole Foods', today, wallet }).pick
  expect(pick?.cardId).toBe('amex-blue-cash-preferred')
  expect(pick?.conditions).toEqual([
    'Up to $6,000 of spending a calendar year.',
  ])
  expect(pick?.explanation.title).toBe('How this is worked out')
  expect(pick?.explanation.open).toBe(false)
  expect(pick?.explanation.confidence).toContain('sure answer')
  expect(pick?.explanation.rule.join(' ')).toContain('6% cash back')
  expect(pick?.explanation.threshold).toContain('1.5¢')
  expect(pick?.explanation.evidence?.quote).toContain('$6,000')
  expect(pick?.explanation.evidence?.url).toMatch(/^https:/)
  const explored = answer({ query: 'restaurants', today }).pick
  expect(explored?.explanation.confidence).toBe(
    'Merchant match: high confidence.',
  )
  expect(explored?.conditions.join(' ')).toMatch(/activated.*1,500/)
  const siri = brief({ query: 'restaurants', today })
  for (const text of [siri.reason, siri.spoken])
    expect(text).toContain(explored?.ends)
})

test.each(['Home Depot', 'Unknown garden supplier'])(
  'both Siri modes keep the personal bonus and real fallback for %s',
  (query) => {
    const pick = answer({ query, today, wallet: bonus }).pick
    const siri = brief({ query, today, wallet: bonus })
    expect(siri.scope).toBe('Your cards')
    expect(siri.name).toBe(pick?.name)
    for (const text of [pick?.bonusLead, siri.reason, siri.spoken]) {
      expect(text).toMatch(/\$5,000 more by Feb 1, 2027.*worth about \$750/)
      expect(text).toContain('Citi Double Cash at 2% vs. 1% here')
    }
    if (query.startsWith('Unknown')) {
      expect(siri.spoken).toContain('everyday rates')
      expect(siri.note).toContain('Tap the kind of place')
      expect(siri.spoken).not.toContain('earns the most')
    }
  },
)

test('widget rows carry the qualifier and scope for the date of their actual sheet', () => {
  const snapshot = widgets({ today, wallet })
  for (const sheet of snapshot.sheets) {
    const row = sheet.rows.find((row) => row.label === 'Groceries')
    expect(row?.conditions.join(' ')).toContain('$6,000')
    expect(row?.context).toBe(`${sheet.quarter} · Your cards`)
  }
  expect(snapshot.sheets[1]?.quarter).toBe('Q1 2027')
  const empty = widgets({ today })
  expect(empty.sheets).toEqual([])
  expect(empty.empty?.queries?.Hotels).toBe('Hotels')
  expect(empty.empty?.queries?.Abroad).toBeUndefined()
})

test('ordinary bill confidence stays in Why while protection remains visible', () => {
  const [row] = bills({
    today,
    wallet: { cards: [{ id: 'citi-double-cash' }, { id: 'amex-platinum' }] },
    picked: [{ key: 'verizon', monthly: 115 }],
  }).rows
  expect(row?.why.join(' ')).toMatch(/sure answer/)
  expect(row?.alerts).toEqual([])
  expect(row?.protections.length).toBeGreaterThan(0)
})

test.skipIf(process.platform !== 'darwin')(
  'Swift reads old widget rows and routes empty configured purchases for their quarter',
  async () => {
    const run = promisify(execFile)
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-widget-rows-'))
    try {
      const snapshot = widgets({ today, wallet })
      const old = {
        sheets: snapshot.sheets.map((sheet) => ({
          ...sheet,
          rows: sheet.rows.map((row) => ({
            label: row.label,
            name: row.name,
            query: row.query,
            rate: row.rate,
            line: row.line,
            via: row.via,
          })),
        })),
      }
      await writeFile(path.join(dir, 'old.json'), JSON.stringify(old))
      await writeFile(path.join(dir, 'new.json'), JSON.stringify(snapshot))
      await writeFile(
        path.join(dir, 'empty.json'),
        JSON.stringify(widgets({ today })),
      )
      await writeFile(
        path.join(dir, 'main.swift'),
        `import Foundation
struct CardArt: Codable, Hashable { let color: String }
func read(_ file: String) throws -> WidgetSnapshot {
    try JSONDecoder().decode(WidgetSnapshot.self, from: Data(contentsOf: URL(fileURLWithPath: file)))
}
let old = try read("old.json")
let oldRow = old.sheets[0].row(for: "Groceries")!
precondition(!oldRow.mayShowRate && oldRow.query == "Groceries")
let current = try read("new.json")
let groceries = current.sheets[0].row(for: "Groceries")!
precondition(!groceries.mayShowRate && groceries.conditions?.isEmpty == false)
let empty = try read("empty.json").empty!
let formatter = ISO8601DateFormatter()
for (day, quarter) in [("2026-12-31", "Q4 2026"), ("2027-01-01", "Q1 2027")] {
    let at = formatter.date(from: day + "T12:00:00Z")!
    let hotel = empty.details(for: "Hotels", at: at)!
    precondition(hotel.context == quarter + " · Every card" && !hotel.mayShowRate)
    precondition(hotel.query.flatMap { AppLink(AppLink.answer($0).url) } == .answer("Hotels"))
    precondition(empty.details(for: nil, at: at) == nil && empty.details(for: "Old label", at: at) == nil)
}
`,
      )
      await run(
        'xcrun',
        [
          'swiftc',
          path.join(ROOT, 'ios/earnrate/Shared/SharedSheet.swift'),
          'main.swift',
          '-o',
          'decode',
        ],
        { cwd: dir, timeout: 60000 },
      )
      await run('./decode', [], { cwd: dir, timeout: 10000 })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  90000,
)

test('configured widgets for a wallet containing only retired IDs show every-card details without a rate', () => {
  const old = widgets({ today, wallet: { cards: [{ id: 'retired-card' }] } })
  expect(old).toEqual(widgets({ today }))
})

test('Siri keeps the checkout restriction and direct booking alternative on screen', () => {
  const credit = brief({
    today,
    query: 'Uber Eats',
    wallet: { cards: [{ id: 'amex-gold' }] },
  })
  expect(credit.reason).toContain(
    'Only on U.S. rides and orders paid with an Amex card',
  )
  expect(credit.spoken).toContain('Pay with Amex Gold for 4% on anything over.')
  const trip = brief({
    today,
    query: 'hotels',
    wallet: {
      cards: [
        { id: 'capital-one-venture-x' },
        { id: 'chase-sapphire-preferred' },
      ],
    },
  })
  expect(trip.reason).toContain(
    'Booked direct or at the hotel: Chase Sapphire Preferred, 2%.',
  )
  expect(trip.spoken).toContain('At the hotel, Chase Sapphire Preferred, 2%.')
})

test('unranked rent shows and speaks its fee advisory for either scope', () => {
  for (const held of [null, wallet]) {
    const result = brief({ query: 'rent', today, wallet: held })
    expect(result.scope).toBe(held ? 'Your cards' : 'Every card')
    expect(result.note).toContain('usually costs a fee')
    expect(result.spoken).toContain(result.note)
    expect(result.spoken).not.toContain('None of your cards')
  }
})

test('the small widget keeps its first purchases, card names and sheet link when rates need conditions', async () => {
  const views = await readFile(
    path.join(ROOT, 'ios/earnrate/Shared/SheetViews.swift'),
    'utf8',
  )
  const small = views.slice(
    views.indexOf('private func small('),
    views.indexOf('private func medium('),
  )
  expect(small).toContain('shown >= .xLarge ? 2 : 3')
  expect(small).toContain('ForEach(earning(sheet).prefix(capacity))')
  expect(small).toContain('.widgetURL(AppLink.sheet.url)')
  expect(views).toContain('if compact || row.mayShowRate {')
  expect(views).toMatch(
    /if !row.mayShowRate \|\| row.rate.isEmpty \{\s*label\s*\} else \{\s*LedgerLine/,
  )
  expect(views).toContain(
    '.accessibilityLabel(row.via.map { "\\(row.name), through \\($0)" } ?? row.name)',
  )
})
