import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { useCatalog, watch } from '../ios/engine/entry.ts'
import { WATCH_HERE_MS } from '../ios/engine/watch-tables.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)

const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')
const APP = path.join(ROOT, 'ios/earnrate')
const source = (file: string) => readFile(path.join(APP, file), 'utf8')
const run = promisify(execFile)

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// A declaration's body, from its head to its closing brace.
const body = (text: string, head: string) => {
  const start = text.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  let depth = 0
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  throw new Error(`${head} has no end`)
}

const ARRIVAL = `import Foundation

let t = Date(timeIntervalSince1970: 1_000_000)
func at(_ s: TimeInterval) -> Date { t.addingTimeInterval(s) }
func e(_ place: String, _ s: TimeInterval) -> WatchArrival.Entry {
    (place, place + " query", place == "k" ? "dining" : nil, nil, at(s))
}
func line(_ label: String, _ a: WatchArrival, _ changed: Bool, _ now: Date) {
    let here = a.store(at: now).map { "\\($0.place)@\\(Int($0.seen.timeIntervalSince(t)))" } ?? "none"
    print("\\(label): \\(changed) \\(here)")
}

var a = WatchArrival()
var c = a.arrived([e("a", 0)], now: at(1)); line("arrive", a, c, at(1))
c = a.arrived([e("a", 30)], now: at(31)); line("repeat keeps the first time", a, c, at(31))
line("before five minutes", a, false, at(299))
line("at five minutes", a, false, at(300))
c = a.arrived([e("b", -10)], now: at(40)); line("older callback", a, c, at(40))
c = a.arrived([e("b", 40), e("c", 41)], now: at(42)); line("two at once", a, c, at(42))
c = a.arrived([e("b", 50)], now: at(51)); line("one stands out", a, c, at(51))
c = a.left("b", on: at(45), now: at(52)); line("exit from before the stop", a, c, at(52))
c = a.left("c", on: at(60), now: at(60)); line("exit elsewhere", a, c, at(60))
c = a.left("b", on: at(60), now: at(61)); line("exit", a, c, at(61))
c = a.arrived([e("b", 59)], now: at(62)); line("late report from before the exit", a, c, at(62))
c = a.arrived([e("b", 70)], now: at(71)); line("back after the exit", a, c, at(71))
c = a.arrived([e("b", 380)], now: at(380)); line("same place after five minutes", a, c, at(380))

var late = WatchArrival()
c = late.arrived([e("a", 0)], now: at(300)); line("five minutes late", late, c, at(300))
c = late.arrived([e("a", 0)], now: at(299)); line("just in time", late, c, at(299))
var ahead = WatchArrival()
c = ahead.arrived([e("a", 61)], now: at(0)); line("too far ahead", ahead, c, at(0))
c = ahead.arrived([e("a", 60)], now: at(0)); line("within the skew", ahead, c, at(0))
print("ahead field seen: \\(ahead.field(at: at(0))!["seen"]!)")

var mixed = WatchArrival()
c = mixed.arrived([e("a", 0), e("b", 5)], now: at(6)); line("ambiguous batch", mixed, c, at(6))
c = mixed.arrived([e("a", 3)], now: at(7)); line("older single place after it", mixed, c, at(7))

var old = WatchArrival()
_ = old.arrived([e("a", 0)], now: at(0))
_ = old.arrived([e("a", 200)], now: at(200))
c = old.expire(now: at(299)); line("expire early", old, c, at(299))
c = old.expire(now: at(300)); line("expire", old, c, at(300))
print("store kept: \\(old.store != nil)")
c = old.arrived([e("b", 150)], now: at(301)); line("late callback after expiry", old, c, at(301))

var r = WatchArrival()
_ = r.arrived([e("a", 0)], now: at(0))
c = r.arrived([e("b", 10)], now: at(10)); line("replaced", r, c, at(10))
c = r.keep(["a", "b"]); line("still watched", r, c, at(10))
c = r.keep(["a"]); line("muted or removed", r, c, at(10))
c = r.clear(); line("clear with none", r, c, at(10))
_ = r.arrived([e("k", 20)], now: at(20))
let field = r.field(at: at(20))!
print("field: " + field.keys.sorted().map { "\\($0)=\\(field[$0]!)" }.joined(separator: " "))
print("expired field: \\(r.field(at: at(320)) == nil)")
c = r.clear(); line("clear", r, c, at(20))

var reset = WatchArrival()
_ = reset.arrived([e("a", 0)], now: at(0))
c = reset.reset(now: at(10)); line("reset", reset, c, at(10))
c = reset.arrived([e("b", 9)], now: at(11)); line("queued from before the reset", reset, c, at(11))
c = reset.arrived([e("b", 12)], now: at(12)); line("after the reset", reset, c, at(12))
`

describe.skipIf(!swiftc)('the Watch’s Here follows one stop', () => {
  let dir = ''
  let lines: string[] = []
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-arrival-'))
    await writeFile(path.join(dir, 'main.swift'), ARRIVAL)
    await run(
      'xcrun',
      [
        'swiftc',
        '-swift-version',
        '5',
        '-o',
        path.join(dir, 'arrival'),
        path.join(APP, 'earnrate/WatchArrival.swift'),
        path.join(APP, 'earnrate/PreviewFeatures.swift'),
        path.join(dir, 'main.swift'),
      ],
      { timeout: 180_000 },
    )
    lines = (await run(path.join(dir, 'arrival'))).stdout.trim().split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  test('one place is Here from its first report, for five minutes at most', () => {
    expect(lines.slice(0, 4)).toEqual([
      'arrive: true a@0',
      'repeat keeps the first time: false a@0',
      'before five minutes: false a@0',
      'at five minutes: false none',
    ])
  })

  test('old callbacks, ambiguity and exits', () => {
    expect(lines.slice(4, 13)).toEqual([
      'older callback: false a@0',
      'two at once: true none',
      'one stands out: true b@50',
      'exit from before the stop: false b@50',
      'exit elsewhere: false b@50',
      'exit: true none',
      'late report from before the exit: false none',
      'back after the exit: true b@70',
      'same place after five minutes: true b@380',
    ])
  })

  test('a report too late or too far ahead is let go; one a little ahead shows now', () => {
    expect(lines.slice(13, 18)).toEqual([
      'five minutes late: false none',
      'just in time: true a@0',
      'too far ahead: false none',
      'within the skew: true a@0',
      'ahead field seen: 1000000000',
    ])
  })

  test('a callback older than the newest of an ambiguous batch can’t restore Here', () => {
    expect(lines.slice(18, 20)).toEqual([
      'ambiguous batch: false none',
      'older single place after it: false none',
    ])
  })

  test('an expired Here lets its store go and still rejects late callbacks', () => {
    expect(lines.slice(20, 24)).toEqual([
      'expire early: false a@0',
      'expire: true none',
      'store kept: false',
      'late callback after expiry: false none',
    ])
  })

  test('replacement, mute, removal and clearing; only name, kind and time leave', () => {
    expect(lines.slice(24, 31)).toEqual([
      'replaced: true b@10',
      'still watched: false b@10',
      'muted or removed: true none',
      'clear with none: false none',
      'field: kind=dining query=k query seen=1000020000',
      'expired field: true',
      'clear: true none',
    ])
  })

  test('a reset lets go of arrivals from before it, even queued ones', () => {
    expect(lines.slice(31)).toEqual([
      'reset: true none',
      'queued from before the reset: false none',
      'after the reset: true b@12',
    ])
  })
})

test('Here lasts as long on the phone as in the engine', async () => {
  const arrival = await source('earnrate/WatchArrival.swift')
  const lasts = /static let lasts: TimeInterval = (\d+) \* (\d+)\n/.exec(
    arrival,
  )
  expect(lasts).not.toBeNull()
  expect(Number(lasts?.[1]) * Number(lasts?.[2]) * 1000).toBe(WATCH_HERE_MS)
  expect(arrival).toContain(
    'static var offered: Bool { PreviewFeatures.on(.watchHere) }',
  )
})

test('the engine answers the store the phone sends as Here, and nothing once it expires', () => {
  const wallet = { cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }] }
  const sent = (store: unknown, now = NOW) =>
    watch({ wallet, today: TODAY, now, store: store as never })
  const seen = NOW - 60_000
  const here = sent({ query: 'Whole Foods Market', seen })
  expect(here.compact.here?.label).toBe('Whole Foods Market')
  expect(here.compact.here?.expires).toBe(seen + WATCH_HERE_MS)
  expect(sent(null).compact.here).toBeNull()
  expect(
    sent({ query: 'Whole Foods Market', seen }, seen + WATCH_HERE_MS).compact
      .here,
  ).toBeNull()
  expect(
    sent({ query: 'Corner Cafe', kind: 'dining', seen }).here,
  ).not.toBeNull()
  expect(JSON.stringify(here.compact)).not.toMatch(/latitude|longitude/)
})

test('a place not named exactly is never a pick: Target Optical watched as Target opens a choice', async () => {
  const wallet = { cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }] }
  const seen = NOW - 60_000
  const here = (exact?: boolean) =>
    watch({
      wallet,
      today: TODAY,
      now: NOW,
      store: {
        query: 'Target',
        seen,
        ...(exact === undefined ? {} : { exact }),
      },
    }).compact.here
  expect(here(true)).toMatchObject({ label: 'Target', open: null })
  expect(here(true)?.cardId).not.toBeNull()
  expect(here(false)).toMatchObject({
    label: 'This place',
    cardId: null,
    open: 'choice',
    expires: seen + WATCH_HERE_MS,
  })
  const nudges = await source('earnrate/StoreNudges.swift')
  expect(body(nudges, 'func watchStore(')).toMatch(
    /field\["exact"\] = WatchedPlace\.pickable\(store\.place, in: places\)/,
  )
})

describe('the app feeds Here from the arrivals store nudges take', () => {
  test('captured before the delivery decides, with no alert or count', async () => {
    const nudges = await source('earnrate/StoreNudges.swift')
    const arrived = body(nudges, 'private func arrived(at batch:')
    const capture = arrived.indexOf('self.hereArrived(batch, epoch: begun)')
    expect(capture).toBeGreaterThan(
      arrived.indexOf(
        'guard self.accepting(), self.epoch == begun else { return }',
      ),
    )
    expect(capture).toBeLessThan(
      arrived.indexOf('if ShoppingSession.shared.running'),
    )
    for (const head of [
      'private func hereArrived(',
      'private func hereLeft(',
      'private func hereChanged(',
    ]) {
      expect(body(nudges, head)).not.toMatch(
        /Notices\.|post\(|state\.log|save\(\)/,
      )
    }
    expect(body(nudges, 'private func hereArrived(')).toMatch(/!\$0\.muted/)
    expect(body(nudges, 'private func hereArrived(')).toContain(
      '!gather.left(place.id, since: entry.date, epoch: begun, departed: departures.last(near: place.location, within: reach))',
    )
  })

  test('exits, mute, removal, off, trip changes and access loss clear it', async () => {
    const nudges = await source('earnrate/StoreNudges.swift')
    const event = body(nudges, 'private func arrived(_ event: CLMonitor.Event)')
    expect(event).toMatch(
      /ShoppingSession\.shared\.left\(place\.id, on: event\.date\)\s*self\.hereLeft\(\[place\.id\], on: event\.date, shown: shown\)/,
    )
    expect(body(nudges, 'private func left(_ location')).toMatch(
      /for id in near \{ ShoppingSession\.shared\.left\(id, on: date\) \}\s*self\.hereLeft\(near, on: date, shown: shown\)/,
    )
    expect(body(nudges, 'private func keepStop(')).toContain(
      'hereChanged(here.keep(kept))',
    )
    for (const head of [
      'private func tripChanged(',
      'func setMode(',
      'private func start(',
    ]) {
      expect(body(nudges, head)).toContain('hereChanged(here.clear())')
    }
    expect(body(nudges, 'func turnOff(')).toMatch(
      /guard !ShoppingSession\.shared\.running else \{ return \}[\s\S]+start\(\)/,
    )
    expect(body(nudges, 'func refreshAccess(')).toMatch(
      /if access != \.always \{\s*ShoppingSession\.shared\.end\(\)\s*hereChanged\(here\.reset\(now: \.now\)\)/,
    )
    expect(body(nudges, 'func forgetHere(')).toContain(
      'hereChanged(here.reset(now: .now))',
    )
    expect(body(nudges, 'private func hereArrived(')).toMatch(
      /^[^\n]*\{\s*guard Self\.access\(CLLocationManager\(\)\.authorizationStatus\) == \.always else \{ return \}/,
    )
    expect(body(nudges, 'private func start(')).toMatch(
      /\} else \{\s*session\?\.invalidate\(\)\s*session = nil\s*hereChanged\(here\.clear\(\)\)/,
    )
    const live = body(nudges, 'private func live(')
    expect(live).toMatch(
      /await session\.show\([^)]*\)\s*else \{ return stands\(\) \? fallback : nil \}\s*hereChanged\(true\)\s*return nil\s*\}$/,
    )
    expect(body(nudges, 'private func hereChanged(')).toMatch(
      /self\.here\.store\?\.expires == expires,\s*self\.here\.expire\(now: \.now\)\s*else \{ return \}\s*AppModel\.shared\.updateWatch\(\)/,
    )
    expect(body(nudges, 'private func hereChanged(')).toMatch(
      /let live = watchLive\(at: \.now\)\s*guard changed \|\| live != liveSent else \{ return \}\s*liveSent = live\s*AppModel\.shared\.updateWatch\(\)/,
    )
  })

  test('the phone sends Here and the live flag, and a replaced wallet forgets Here', async () => {
    const app = await source('earnrate/AppModel.swift')
    const send = body(app, 'private func sendWatch(')
    expect(send).toContain('"store": nudges.watchStore(at: now) ?? NSNull(),')
    expect(send).toMatch(
      /if let live = nudges\.watchLive\(at: now\) \{\s*compact\["live"\] = /,
    )
    expect(app).toMatch(
      /WatchSender\.shared\.walletReplaced\(\)\s*StoreNudges\.shared\.forgetHere\(\)/,
    )
    const nudges = await source('earnrate/StoreNudges.swift')
    expect(body(nudges, 'func watchStore(')).toContain('WatchArrival.offered')
    expect(body(nudges, 'func watchLive(')).toMatch(
      /WatchArrival\.offered,\s*let stop = ShoppingSession\.shared\.stop, stop\.expires > now/,
    )
  })

  test('the Watch takes an expired Here out of its cache before redrawing', async () => {
    const receiver = await source('Watch/WatchReceiver.swift')
    expect(body(receiver, 'func refresh()')).toMatch(
      /try\? store\?\.refreshFace\(/,
    )
    const store = await source('WatchShared/SnapshotStore.swift')
    expect(body(store, 'func refreshFace(')).toMatch(
      /throws \{\s*try\? dropExpiredHere\(now: now\)/,
    )
  })
})

const CACHE = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let zone = TimeZone(identifier: WatchFixtures.zone)!
let live = try Data(contentsOf: dir.appending(path: "live.json"))
let plain = try Data(contentsOf: dir.appending(path: "plain.json"))
let s = SnapshotStore(file: dir.appending(path: "w/snapshot.json"), face: dir.appending(path: "w/group/face.json"))

func state(_ label: String) {
    guard case .snapshot(let snapshot) = s.read(), let t = snapshot.tables else { fatalError(label) }
    let face = SnapshotStore.readFace(s.face, now: now, zone: zone)
    print([label, "\\(snapshot.revision)", t.here?.label ?? "no here", "\\(t.everyday.count)", "\\(t.kinds.count)",
           t.live.map { "\\($0)" } ?? "no live", "\\(face.rows.count)"].joined(separator: "|"))
}

print("\\(try s.accept(WatchFixtures.snapshot(live, revision: 1, generation: 1, pairing: WatchFixtures.pairing, generated: now, format: WatchSnapshot.format), now: now, zone: zone))")
state("accepted")
try s.dropExpiredHere(now: now.addingTimeInterval(239))
state("before expiry")
try s.dropExpiredHere(now: now.addingTimeInterval(240))
state("expired")
print("\\(try s.accept(WatchFixtures.snapshot(plain, revision: 2, generation: 1, pairing: WatchFixtures.pairing, generated: now, format: WatchSnapshot.format), now: now.addingTimeInterval(240), zone: zone))")
state("arrived expired")
`

test.skipIf(!swiftc)(
  'an expired Here leaves the Watch’s cache; the rest and the live flag stay',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-here-'))
    try {
      const nine = JSON.parse(
        await readFile(
          path.join(ROOT, 'tests/fixtures/watch/nine.json'),
          'utf8',
        ),
      ) as { here: { expires: number } | null; everyday: unknown[] }
      expect(nine.here?.expires).toBe(NOW + 240_000)
      await Promise.all([
        writeFile(path.join(dir, 'main.swift'), CACHE),
        writeFile(
          path.join(dir, 'live.json'),
          JSON.stringify({ ...nine, live: NOW + 600_000 }),
        ),
        writeFile(path.join(dir, 'plain.json'), JSON.stringify(nine)),
      ])
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-D',
          'DEBUG',
          '-o',
          path.join(dir, 'cache'),
          path.join(APP, 'WatchShared/Snapshot.swift'),
          path.join(APP, 'WatchShared/SnapshotStore.swift'),
          path.join(APP, 'Watch/WatchFixtures.swift'),
          path.join(APP, 'Watch/WatchScreen.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      const lines = (
        await run(path.join(dir, 'cache'), [dir, String(NOW)])
      ).stdout
        .trim()
        .split('\n')
      const rest = `${String(nine.everyday.length)}|`
      const until = String(NOW + 600_000)
      expect(lines[0]).toBe('saved')
      expect(lines[1]).toMatch(
        new RegExp(
          `^accepted\\|1\\|Whole Foods Market\\|${rest}\\d+\\|${until}\\|`,
        ),
      )
      expect(lines[2]).toMatch(/^before expiry\|1\|Whole Foods Market\|/)
      expect(lines[3]).toMatch(
        new RegExp(`^expired\\|1\\|no here\\|${rest}\\d+\\|${until}\\|`),
      )
      expect(lines[3]?.split('|').slice(3)).toEqual(
        lines[1]?.split('|').slice(3),
      )
      expect(lines[4]).toBe('saved')
      expect(lines[5]).toMatch(/^arrived expired\|2\|no here\|.*\|no live\|/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  200_000,
)
