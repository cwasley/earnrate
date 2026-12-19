import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { useCatalog, watch } from '../ios/engine/entry.ts'
import {
  WATCH_COMPACT_MAX,
  WATCH_HERE_UNSURE,
  watchCompact,
  type WatchCompact,
} from '../ios/engine/watch-tables.ts'
import { cardColor } from '../src/format/card-art.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const nine = await loadWallet(EXAMPLE_WALLET)
const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')
const FIXTURES = ['empty', 'invalid', 'no-pick', 'nine', 'abroad', 'choice']
const fixture = (name: string) =>
  readFileSync(path.join(ROOT, `tests/fixtures/watch/${name}.json`), 'utf8')
const compact = (name: string) => JSON.parse(fixture(name)) as WatchCompact
const size = (value: unknown) => JSON.stringify(value).length
const withoutNulls = (value: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null))
const color = (id: string) => cardColor(catalog, id)

const bonusWallet = {
  cards: [
    {
      id: 'amex-blue-cash-preferred',
      bonus: { opened: '2026-10-01', spent: 200 },
    },
    {
      id: 'chase-sapphire-preferred',
      bonus: { opened: '2026-11-16', spent: 100 },
    },
    { id: 'citi-double-cash' },
  ],
}

test('every fixture fits what the Watch is sent', () => {
  for (const name of FIXTURES)
    expect(size(compact(name))).toBeLessThanOrEqual(WATCH_COMPACT_MAX)
})

test('the largest wallets fit with every kind of place', () => {
  const every = {
    cards: catalog.cards.filter((c) => !c.only_at).map((c) => ({ id: c.id })),
  }
  const largest = {
    cards: [
      'amex-blue-business-plus',
      'chase-ihg-one-rewards-premier-select',
      'navy-federal-cash-rewards-plus',
      'amex-business-platinum',
      'usbank-smartly',
    ].map((id) => ({ id })),
  }
  const store = {
    query: 'Whole Foods Market',
    merchantId: 'whole-foods',
    seen: NOW - 60_000,
  }
  for (const wallet of [every, largest, bonusWallet])
    for (const at of [null, store]) {
      const w = watch({ wallet, today: TODAY, now: NOW, store: at })
      expect(size(w.compact)).toBeLessThanOrEqual(WATCH_COMPACT_MAX)
      expect(w.compact.kinds).toHaveLength(w.kinds.length)
      expect(w.compact.everyday).toEqual(
        watch({ wallet, today: TODAY, now: NOW }).compact.everyday,
      )
      if (at) expect(w.compact.here).not.toBeNull()
    }
})

test('each card a kept row or bonus names has its color once, and no other card does', () => {
  for (const wallet of [nine, bonusWallet]) {
    const { compact } = watch({ wallet, today: TODAY, now: NOW })
    const named = [
      ...compact.everyday,
      ...compact.kinds,
      ...compact.bonuses,
    ].flatMap((row) => (row.cardId === null ? [] : [row.cardId]))
    expect(Object.keys(compact.cards).sort()).toEqual(
      [...new Set(named)].sort(),
    )
    for (const [id, hex] of Object.entries(compact.cards))
      expect(hex).toBe(cardColor(catalog, id))
  }
  const w = watch({ wallet: nine, today: TODAY, now: NOW })
  const [bonus] = watch({ wallet: bonusWallet, today: TODAY, now: NOW }).bonuses
  if (!bonus) throw new Error('no bonus row')
  const allGone = watchCompact(
    { ...w, bonuses: Array.from({ length: 400 }, () => bonus) },
    { ...w, here: null },
    false,
    NOW,
    color,
  )
  expect(allGone.everyday.every((row) => row.cardId === null)).toBe(true)
  expect(Object.keys(allGone.cards)).toEqual(
    allGone.bonuses.length > 0 ? [bonus.cardId] : [],
  )
})

test('over the limit, kinds go first, then everyday picks from the last, and no pick loses its conditions', () => {
  const w = watch({ wallet: nine, today: TODAY, now: NOW })
  const full = watchCompact(w, w, false, NOW, color)
  const [bonus] = watch({ wallet: bonusWallet, today: TODAY, now: NOW }).bonuses
  if (!bonus) throw new Error('no bonus row')
  const withBonuses = (n: number) => ({
    ...w,
    bonuses: Array.from({ length: n }, () => bonus),
  })
  const over = (n: number, kinds = full.kinds) =>
    size({ ...full, kinds, bonuses: withBonuses(n).bonuses }) >
    WATCH_COMPACT_MAX
  const least = (kinds = full.kinds) => {
    let n = 0
    while (!over(n, kinds)) n++
    return n
  }

  const kindsOnly = watchCompact(withBonuses(least()), w, false, NOW, color)
  expect(size(kindsOnly)).toBeLessThanOrEqual(WATCH_COMPACT_MAX)
  expect(kindsOnly.kinds.length).toBeLessThan(full.kinds.length)
  expect(kindsOnly.kinds).toEqual(full.kinds.slice(0, kindsOnly.kinds.length))
  expect(kindsOnly.everyday).toEqual(full.everyday)

  const everydayToo = watchCompact(withBonuses(least([])), w, false, NOW, color)
  expect(size(everydayToo)).toBeLessThanOrEqual(WATCH_COMPACT_MAX)
  expect(everydayToo.kinds).toEqual([])
  const dropped = everydayToo.everyday.findIndex(
    (row, i) => row.cardId === null && full.everyday[i]?.cardId != null,
  )
  expect(dropped).toBeGreaterThan(-1)
  for (const [i, row] of everydayToo.everyday.entries()) {
    if (row.cardId !== null) expect(row).toEqual(full.everyday[i])
    else expect(row).toMatchObject({ open: 'phone', conditions: [] })
    if (i > dropped) expect(row.cardId).toBeNull()
  }
  expect(everydayToo.state).toBe('ready')

  const allGone = watchCompact(withBonuses(400), w, false, NOW, color)
  expect(size(allGone)).toBeLessThanOrEqual(WATCH_COMPACT_MAX)
  expect(allGone.everyday.every((row) => row.cardId === null)).toBe(true)
  expect(allGone.state).toBe('no-pick')
})

test('a Here row too long to fit points to the phone, and the payload still fits', () => {
  const w = watch({ wallet: nine, today: TODAY, now: NOW })
  const [kind] = w.kinds
  if (!kind?.pick) throw new Error('no kind with a pick')
  const long = 'Very Long Store Name '.repeat(450)
  const places = {
    ...w,
    here: {
      ...kind,
      id: 'here',
      label: long,
      pick: { ...kind.pick, name: long },
      expires: NOW + 60_000,
    },
  }
  const fit = watchCompact(w, places, false, NOW, color)
  expect(size(fit)).toBeLessThanOrEqual(WATCH_COMPACT_MAX)
  expect(fit.here).toEqual({
    id: 'here',
    label: WATCH_HERE_UNSURE,
    cardId: null,
    name: null,
    rate: null,
    conditions: [],
    rule: null,
    open: 'phone',
    reason: null,
    tag: null,
    expires: NOW + 60_000,
  })
  expect(JSON.stringify(fit)).not.toContain('Very Long')
  const plain = watchCompact(w, { ...w, here: null }, false, NOW, color)
  expect(fit.everyday).toEqual(plain.everyday)
  expect(fit.kinds).toEqual(plain.kinds)
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// The Watch's own decoder and store, compiled on their own, fed each fixture
// and each damaged cache.
const HARNESS = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let zone = TimeZone(identifier: WatchFixtures.zone)!
let names = Array(CommandLine.arguments.dropFirst(3))
var revision: Int64 = 0

func store(_ name: String) -> SnapshotStore {
    SnapshotStore(file: dir.appending(path: name + "/snapshot.json"), face: dir.appending(path: name + "/group/face.json"))
}
func read(_ store: SnapshotStore) -> String {
    switch store.read() {
    case .missing: "missing"
    case .discarded: "discarded"
    case .snapshot(let s): "snapshot " + (s.tables?.state.rawValue ?? "cleared")
    }
}
func face(_ store: SnapshotStore, at time: Date = now, in here: TimeZone = zone) -> String {
    let face = SnapshotStore.readFace(store.face, now: time, zone: here)
    return ([face.status.rawValue] + face.rows.map(\\.id)).joined(separator: ",")
}
func send(_ store: SnapshotStore, _ tables: Data?, generation: Int = 1, pairing: String = WatchFixtures.pairing, format: Int = WatchSnapshot.format) throws -> String {
    revision += 1
    let data = try WatchFixtures.snapshot(tables, revision: revision, generation: generation, pairing: pairing, generated: now, format: format)
    return "\\(try store.accept(data, now: now, zone: zone))"
}

for name in names {
    let tables = try Data(contentsOf: dir.appending(path: name + ".json"))
    let s = store(name)
    let accepted = try send(s, tables)
    guard case .snapshot(let snapshot) = s.read(), let t = snapshot.tables else { fatalError(name) }
    let here = t.here.map { "\\($0.id):\\($0.fresh(at: now)):\\($0.fresh(at: now.addingTimeInterval(5 * 60)))" } ?? "none"
    print([name, accepted, t.state.rawValue, "\\(t.abroad)", "\\(t.everyday.count)", "\\(t.kinds.count)", here, t.bonuses.map(\\.cardId).joined(separator: "+"), face(s)].joined(separator: "|"))
}

let tables = try Data(contentsOf: dir.appending(path: "nine.json"))
for state in WatchFixtures.State.allCases {
    let s = store("inject-" + state.rawValue)
    try WatchFixtures.inject(state, into: s, tables: tables, now: now)
    let found = read(s)
    try? s.refreshFace(for: WatchFixtures.pairing, now: now, zone: zone)
    print([state.rawValue, found, face(s)].joined(separator: "|"))
}

let damaged = store("damaged")
try WatchFixtures.inject(.corrupt, into: damaged, tables: tables, now: now)
let looked = damaged.read(keep: true) == .discarded
let kept = FileManager.default.fileExists(atPath: damaged.file.path)
print(["\\(looked)", "\\(kept)", read(damaged), "\\(FileManager.default.fileExists(atPath: damaged.file.path))"].joined(separator: "|"))

let s = store("order")
var steps = [try send(s, tables)]
revision -= 1
steps.append(try send(s, tables))
steps.append(try send(s, tables, generation: 0))
steps.append(try send(s, tables, generation: 2))
revision = 0
steps.append(try send(s, tables, generation: 1))
steps.append(try send(s, tables, generation: 1, pairing: "new-pairing"))
steps.append(try send(s, tables, generation: 1, pairing: "new-pairing", format: WatchSnapshot.format + 1))
steps.append("\\(try s.accept(Data("{".utf8), now: now, zone: zone))")
steps.append(try send(s, nil, generation: 1, pairing: "new-pairing"))
revision -= 1
steps.append(try send(s, tables, generation: 1, pairing: "new-pairing"))
print((steps + [read(s), face(s)]).joined(separator: "|"))

let retry = store("retry")
_ = try send(retry, tables)
let group = retry.face.deletingLastPathComponent().path
try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: group)
let failed = (try? send(retry, nil)) == nil
try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: group)
let stuck = face(retry)
revision -= 1
print(["\\(failed)", read(retry), stuck, try send(retry, nil), face(retry)].joined(separator: "|"))

let nine = try JSONDecoder().decode(WatchTables.self, from: tables)
let havana = TimeZone(identifier: "America/Havana")!
func instant(_ text: String) -> Date { ISO8601DateFormatter().date(from: text)! }
let dst = WatchSnapshot(
    format: WatchSnapshot.format, pairing: "dst", generation: 1, revision: 1, catalog: "fixture",
    generated: Int64(instant("2026-03-08T13:00:00Z").timeIntervalSince1970 * 1000), zone: havana.identifier,
    tables: WatchTables(day: "2026-03-08", state: nine.state, abroad: nine.abroad, everyday: nine.everyday, kinds: nine.kinds, here: nine.here, bonuses: nine.bonuses)
)
print([
    "\\(Int64(dst.until.timeIntervalSince1970 * 1000))",
    "\\(dst.current(at: instant("2026-03-09T03:30:00Z"), zone: havana))",
    "\\(dst.current(at: instant("2026-03-09T04:30:00Z"), zone: havana))",
].joined(separator: "|"))

let late = store("expiry")
_ = try send(late, tables)
print([
    face(late, at: now.addingTimeInterval(13 * 60 * 60)),
    face(late, at: now.addingTimeInterval(14 * 60 * 60)),
    face(late, in: TimeZone(identifier: "America/New_York")!),
].joined(separator: "|"))
let file = String(decoding: try Data(contentsOf: late.face), as: UTF8.self)
try late.refreshFace(for: WatchFixtures.pairing, now: now, zone: TimeZone(identifier: "America/New_York")!)
print(face(late))

let gone = store("gone")
_ = try send(gone, tables)
try FileManager.default.removeItem(at: gone.file)
let left = face(gone)
try gone.refreshFace(for: WatchFixtures.pairing, now: now, zone: zone)
print([left, read(gone), face(gone)].joined(separator: "|"))

let unpaired = store("unpaired")
_ = try send(unpaired, tables)
var faces: [String] = []
for pairing in [nil, "other-pairing", WatchFixtures.pairing] {
    try unpaired.refreshFace(for: pairing, now: now, zone: zone)
    faces.append(face(unpaired))
}
print(faces.joined(separator: "|"))

let days = store("days")
print(try ["2026-02-30", "2026-04-31", "2027-02-29", "2028-02-29"].map { day in
    let t = WatchTables(day: day, state: nine.state, abroad: nine.abroad, everyday: nine.everyday, kinds: nine.kinds, here: nine.here, bonuses: nine.bonuses)
    return try send(days, JSONEncoder().encode(t))
}.joined(separator: "|"))
final class Count: @unchecked Sendable { var n = 0 }
let count = Count()
var editor = store("editor")
editor.choicesChanged = { count.n += 1 }
var asked: [Int] = []
_ = try send(editor, tables); asked.append(count.n)
_ = try send(editor, tables); asked.append(count.n)
try editor.refreshFace(for: WatchFixtures.pairing, now: now, zone: zone); asked.append(count.n)
_ = try send(editor, nil); asked.append(count.n)
_ = try send(editor, tables); asked.append(count.n)
try editor.refreshFace(for: WatchFixtures.pairing, now: now, zone: TimeZone(identifier: "America/New_York")!); asked.append(count.n)
print(asked.map { "\\($0)" }.joined(separator: "|"))
let bonusFace = SnapshotStore.readFace(store("bonus").face, now: now, zone: zone)
print(String(decoding: try JSONEncoder().encode(bonusFace.bonus), as: UTF8.self))
print(file)
`

test.skipIf(!swiftc)(
  'the Watch decodes every fixture, refuses late and damaged snapshots, and gives the face names and rates only',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-snapshot-'))
    const swift = path.join(ROOT, 'ios/earnrate')
    try {
      const bonus = watch({ wallet: bonusWallet, today: TODAY, now: NOW })
      expect(bonus.compact.bonuses).toHaveLength(2)
      await Promise.all([
        writeFile(path.join(dir, 'main.swift'), HARNESS),
        writeFile(path.join(dir, 'bonus.json'), JSON.stringify(bonus.compact)),
        ...FIXTURES.map((name) =>
          writeFile(path.join(dir, `${name}.json`), fixture(name)),
        ),
      ])
      execFileSync(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-D',
          'DEBUG',
          '-o',
          path.join(dir, 'snapshot'),
          path.join(swift, 'WatchShared/Snapshot.swift'),
          path.join(swift, 'WatchShared/SnapshotStore.swift'),
          path.join(swift, 'Watch/WatchFixtures.swift'),
          path.join(swift, 'Watch/WatchScreen.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 120_000 },
      )
      const lines = execFileSync(
        path.join(dir, 'snapshot'),
        [dir, String(NOW), ...FIXTURES, 'bonus'],
        { encoding: 'utf8' },
      )
        .trim()
        .split('\n')

      const expected = [...FIXTURES, 'bonus'].map((name) => {
        const c = name === 'bonus' ? bonus.compact : compact(name)
        const rows = c.everyday.filter((r) => r.cardId !== null)
        const status =
          c.state === 'empty'
            ? 'add-cards'
            : rows.length > 0
              ? 'picks'
              : 'open-phone'
        return [
          name,
          'saved',
          c.state,
          String(c.abroad),
          String(c.everyday.length),
          String(c.kinds.length),
          c.here ? 'here:true:false' : 'none',
          c.bonuses.map((b) => b.cardId).join('+'),
          [status, ...rows.map((r) => r.id)].join(','),
        ].join('|')
      })
      expect(lines.slice(0, expected.length)).toEqual(expected)
      expect(lines[FIXTURES.indexOf('abroad')]).toMatch(/\|picks,abroad$/)

      const nineFace = lines[FIXTURES.indexOf('nine')]?.split('|').at(-1) ?? ''
      expect(lines.slice(expected.length)).toEqual([
        'missing|missing|open-phone',
        'corrupt|discarded|open-phone',
        'old|discarded|open-phone',
        'future|discarded|open-phone',
        'stale|snapshot ready|open-phone',
        'cleared|snapshot cleared|open-phone',
        // A look from the app leaves a damaged cache for the delivery queue.
        'true|true|discarded|false',
        [
          'saved',
          'late',
          'late',
          'saved',
          'late',
          'saved',
          'newer',
          'unreadable',
          'saved',
          'late',
          'snapshot cleared',
          'open-phone',
        ].join('|'),
        `true|snapshot cleared|${nineFace}|late|open-phone`,
        `${String(Date.parse('2026-03-09T04:00:00Z'))}|true|false`,
        `${nineFace}|open-phone|open-phone`,
        'open-phone',
        `${nineFace}|missing|open-phone`,
        `open-phone|open-phone|${nineFace}`,
        'unreadable|unreadable|unreadable|saved',
        // The face editor is told only when the purchases it offers change:
        // a new day's picks, a clear, or picks that went out of date.
        '1|1|1|2|3|4',
        expect.any(String),
        expect.any(String),
      ])

      // The face keeps the first tracked bonus's progress and its card's
      // color, never the card id.
      const [first] = bonus.compact.bonuses
      if (!first) throw new Error('no bonus')
      expect(JSON.parse(lines.at(-2) ?? '')).toEqual(
        withoutNulls({
          name: first.name,
          figure: first.figure,
          of: first.of,
          fraction: first.fraction,
          days: first.days,
          color: bonus.compact.cards[first.cardId],
        }),
      )

      const file = lines.at(-1) ?? ''
      expect((JSON.parse(file) as { rows: unknown }).rows).toEqual(
        compact('nine')
          .everyday.filter((r) => r.cardId !== null)
          .map(({ id, label, name, rate, conditions, cardId }) => ({
            id,
            label,
            name,
            rate,
            conditions,
            color: compact('nine').cards[cardId ?? ''],
          })),
      )
      // Here's store and the kinds of place are the Smart Stack's
      // (ios-watch-stack.test.ts).
      for (const word of [
        'cardId',
        'reason',
        '"rule',
        'confidence',
        'sure answer',
      ])
        expect(file).not.toContain(word)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  120_000,
)
