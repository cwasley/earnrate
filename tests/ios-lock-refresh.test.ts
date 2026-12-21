import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  nudgeTargets,
  shoppingTable,
  useApplePoi,
  useCatalog,
  usePlaceWords,
} from '../ios/engine/entry.ts'
import {
  loadApplePoi,
  loadCatalog,
  loadPlaceWords,
  loadWallet,
} from '../src/data/load.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

// A declaration from the app's source, up to its closing brace.
const declaration = (source: string, head: string) => {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0)
      return source.slice(start, i + 1)
  }
  throw new Error(`${head} has no end`)
}

const body = (source: string, head: string) => {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  return source.slice(start, source.indexOf('\n    }\n', start))
}

describe('the trip table is made at the start and dropped on every change', () => {
  test('a trip start, a wallet or card data change and unlock make it again', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    const changed = body(nudges, 'private func tripChanged(')
    expect(changed).toMatch(
      /if ShoppingSession\.shared\.running \{[\s\S]*Task \{\s*await AppModel\.shared\.workOutNudgesNow\(\)/,
    )
    const app = await swift('earnrate/AppModel.swift')
    const work = body(app, 'private func workOutNudges(')
    expect(work.indexOf('await nudges.prepareTable()')).toBeGreaterThan(
      work.indexOf('nudges.useNudges(found.periods)'),
    )
    expect(nudges).toMatch(
      /protectedDataDidBecomeAvailableNotification, object: nil, queue: \.main\) \{ _ in[\s\S]*?StoreNudges\.shared\.resumeShopping\(\)[\s\S]*?Task \{ @MainActor in await StoreNudges\.shared\.prepareTableIfWanted\(\) \}/,
    )
    expect(nudges).toMatch(
      /\.NSSystemTimeZoneDidChange[\s\S]{0,160}ShoppingSession\.shared\.invalidateTable\(\)\s*WatchHereTable\.shared\.invalidate\(\)\s*await StoreNudges\.shared\.prepareTable\(\)/,
    )
  })

  test('trip transitions reset the last look and drop nearby places even with unchanged empty targets', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    const changed = body(nudges, 'private func tripChanged(')
    expect(changed).toMatch(
      /state\.looked = nil\s*state\.lookedAt = nil\s*looked = nil\s*save\(\)\s*if ShoppingSession\.shared\.running/,
    )
    expect(changed).toMatch(/else if on \{\s*dropShoppingPlaces\(\)/)
    expect(body(nudges, 'private func dropShoppingPlaces(')).toMatch(
      /if targets\?\.empty == true \{\s*dropNearby\(\)\s*return\s*\}\s*let removed/,
    )
  })

  test('the table reuses a matching preparation only after reading a settled wallet', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    const prepare = body(nudges, 'func prepareTable(')
    expect(prepare).toMatch(
      /guard still\(\), stateRead, session\.running,\s*UIApplication\.shared\.isProtectedDataAvailable, model\.isReady,\s*model\.walletLoaded, !model\.writesWaiting/,
    )
    const read = prepare.indexOf('try? model.readableWallet()')
    const reuse = prepare.indexOf(
      '!session.tableWanted, tableKey == request.key',
    )
    const engine = prepare.indexOf(
      'await model.shoppingTable(request.fields, sent: sent)',
    )
    expect(read).toBeGreaterThan(-1)
    expect(reuse).toBeGreaterThan(read)
    expect(engine).toBeGreaterThan(reuse)
    expect(prepare.slice(engine)).toMatch(
      /still\(\), UIApplication\.shared\.isProtectedDataAvailable, !model\.writesWaiting,[\s\S]*tableRequest\(current\)\?\.key == request\.key[\s\S]*session\.use\(table\)/,
    )
    const request = body(nudges, 'private func tableRequest(')
    expect(request).toContain(
      'generation: ShoppingSession.shared.tableGeneration',
    )
    expect(request).toContain('wallet: sent.walletHash, fields: encoded')
    const app = await swift('earnrate/AppModel.swift')
    expect(body(app, 'func readableWallet(')).toContain('try wallet.read()')
    expect(body(app, 'func shoppingTable(')).toMatch(
      /raw\("shoppingTable", fields, wallet: true, worker: true, sent: sent\)/,
    )
  })

  test('unreadable, pending or committing purchases block table reuse', async () => {
    const app = await swift('earnrate/AppModel.swift')
    expect(app).toMatch(
      /var writesWaiting: Bool \{ \(try\? purchases\.waiting\(\)\.isEmpty\) != true \|\| purchases\.committing \}/,
    )
    const commit = await swift('earnrate/PurchaseCommit.swift')
    expect(body(commit, 'func waiting() throws')).toMatch(
      /try files\.read\(\.waiting\)[\s\S]*else \{ throw SpendFailure\.corrupt \}/,
    )
  })

  test('targets use the same wallet and local day across compute and publish', async () => {
    const app = await swift('earnrate/AppModel.swift')
    const basis = body(app, 'private func nudgeBasis(')
    expect(basis).toContain('wallet: sent.walletHash, catalog: catalog')
    expect(basis).toContain('ShoppingTable.localDay(zone: zone)')
    expect(basis).toContain(
      'zone: zone.identifier, picked: PlaceKinds.shared.kinds',
    )
    expect(basis).toContain(
      'abroad: abroad, country: abroad ? AbroadMode.shared.country : nil',
    )
    const work = body(app, 'private func workOutNudges(')
    expect(work).toContain('self.nudgeBasis(now, catalog: catalog) == basis')
    expect(work).toContain('cached.basis == basis')
    expect(work).toMatch(
      /await raw\("nudgeTargets", fields, wallet: true, worker: isReady, sent: sent\), isCurrent\(\)/,
    )
    expect(work).toMatch(/isCurrent\(\), watched == nudges\.places/)
  })

  test('store targets require a known engine version and expire on either catalog swap', async () => {
    const app = await swift('earnrate/AppModel.swift')
    const work = body(app, 'private func workOutNudges(')
    expect(work).toMatch(
      /let catalog = try\? await purchaseEngine\(\)\.info\(\)\.version, !catalog\.isEmpty else \{ return \}\s*let basis = nudgeBasis\(sent, catalog: catalog\)/,
    )
    expect(work).toContain('!self.isReady || self.dataVersion == catalog')
    expect(body(app, 'func checkForData()')).toMatch(
      /lastTargets = nil\s*phase = \.ready\(fresh\)/,
    )
    expect(body(app, 'func refreshInBackground()')).toMatch(
      /nudging\?\.cancel\(\)\s*lastTargets = nil\s*EngineLoader\.reset\(\)/,
    )
  })

  test('a wallet, usage or card data change drops it before anything is worked out', async () => {
    const app = await swift('earnrate/AppModel.swift')
    const refresh = body(app, 'private func refreshWallet(')
    const drop = refresh.indexOf('ShoppingSession.shared.invalidateTable()')
    expect(drop).toBeGreaterThan(-1)
    expect(drop).toBeLessThan(refresh.indexOf('await raw("walletCards"'))
    expect(app).toMatch(
      /if changed \{\s*ShoppingSession\.shared\.invalidateTable\(\)\s*WatchHereTable\.shared\.invalidate\(\)\s*walletCopyChanged\(\)/,
    )
    const data = app.indexOf(
      'ShoppingSession.shared.invalidateTable()\n        WatchHereTable.shared.invalidate()\n        source = CardData.Source(catalog: stored, downloaded: true)',
    )
    expect(data).toBeGreaterThan(-1)
    expect(app.indexOf('phase = .ready(fresh)', data)).toBeGreaterThan(data)
  })

  test('a purchase queued from Apple Pay drops it before it is saved', async () => {
    const log = await swift('earnrate/ApplePayLog.swift')
    const receive = body(log, 'func receive(merchant:')
    const drop = receive.indexOf('ShoppingSession.shared.invalidateTable()')
    expect(drop).toBeGreaterThan(-1)
    expect(drop).toBeLessThan(receive.indexOf('writer.enqueue(tap)'))
    expect(body(log, 'func process()')).toMatch(
      /await StoreNudges\.shared\.prepareTableIfWanted\(\)$/,
    )
  })

  test('a stop checks the table is current before deciding', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    const live = body(nudges, 'private func live(')
    expect(live.indexOf('await prepareTableIfWanted(')).toBeLessThan(
      live.indexOf('session.arriving('),
    )
    expect(live).toMatch(
      /await session\.show\(pending, stores: stores, still: stands\)/,
    )
    expect(live).toMatch(
      /let stands = \{\s*currentBasis\(\) && picked\.allSatisfy \{ place in\s*WatchedPlace\.pickable\(place\.id, in: self\.places\) && !hasLeft\(place\)/,
    )
    expect(nudges).not.toMatch(/\bdeparted = max\(/)
  })

  test('a stop decided before Abroad mode or the day changed is withheld as it goes', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    const live = body(nudges, 'private func live(')
    expect(live).toMatch(
      /await prepareTableIfWanted\(still: \{ time\.active \}\)\s*let basis = Self\.tableBasis\(\)/,
    )
    expect(live.indexOf('let basis = Self.tableBasis()')).toBeLessThan(
      live.indexOf('session.arriving('),
    )
    expect(live).toMatch(
      /let currentBasis = \{[^}]*basis == Self\.tableBasis\(\)/,
    )
    expect(live).toMatch(
      /await session\.show\(pending, stores: stores, still: stands\)/,
    )
  })

  test('a wallet write that lands drops the picks even if its journal never finishes', async () => {
    const commit = await swift('earnrate/PurchaseCommit.swift')
    const write = body(commit, 'private func writeWallet(')
    const landed = write.indexOf('defer { landed() }')
    expect(landed).toBeGreaterThan(-1)
    expect(landed).toBeLessThan(write.indexOf('try wallet.save(next)'))
    expect(landed).toBeGreaterThan(write.indexOf('try write(.wallet)'))
    const save = body(commit, 'private func save(_ draft: Draft')
    expect(save.indexOf('try writeWallet(')).toBeLessThan(
      save.indexOf('try finish(journal'),
    )
    expect(commit).toMatch(
      /var committing: Bool \{ FileManager\.default\.fileExists\(atPath: files\.url\(\.journal\)\.path\) \}/,
    )
    const app = await swift('earnrate/AppModel.swift')
    expect(app).toMatch(
      /landed: \{\s*ShoppingSession\.shared\.invalidateTable\(\)\s*WatchHereTable\.shared\.invalidate\(\)\s*\},?\n/,
    )
  })

  test('Abroad mode turning on or off retires a store shown before the rebuild', async () => {
    const abroad = await swift('earnrate/Abroad.swift')
    for (const head of [
      'func saw(region',
      'func set(_ next',
      'func followTrip(',
    ]) {
      expect(body(abroad, head)).toContain('AppModel.shared.updateNudges()')
    }
    const app = await swift('earnrate/AppModel.swift')
    for (const head of ['func updateNudges()', 'func workOutNudgesNow()']) {
      const update = body(app, head)
      const refresh = update.indexOf(
        'ShoppingSession.shared.refresh(basis: StoreNudges.tableBasis())',
      )
      expect(refresh, head).toBeGreaterThan(-1)
      expect(refresh, head).toBeLessThan(update.indexOf('nudging?.cancel()'))
    }
  })

  test('a visit holds background time through its decision and searches only on a miss', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    const stopped = body(nudges, 'func stopped(at location: CLLocation')
    expect(stopped).toContain('await BackgroundTime.run("store visit")')
    expect(stopped.indexOf('arrived(at: known.map')).toBeGreaterThan(-1)
    expect(stopped.indexOf('arrived(at: known.map')).toBeLessThan(
      stopped.indexOf('await self.look('),
    )
    expect(stopped).toMatch(/if foundDuringWait\.isEmpty \{\s*await self\.look/)
    const live = body(nudges, 'private func live(')
    expect(live).toMatch(/guard time\.active else \{ return nil \}/)
    expect(live).toMatch(/let currentBasis = \{[^}]*time\.active/)
    const decide = body(nudges, 'private func decide(')
    expect(decide).toMatch(/let still:[\s\S]*?time\.active/)
    expect(decide).toMatch(/submit: \{\s*guard still\(\) else/)
  })

  test('a shopping visit waits for the newly found stores before arrival', async () => {
    const look = body(
      await swift('earnrate/StoreNudges.swift'),
      'private func replaceNearby(',
    )
    expect(look).toMatch(
      /if stop != nil && ShoppingSession\.shared\.running \{\s*await AppModel\.shared\.workOutNudgesNow\(\)/,
    )
  })

  test('a place renamed under the same id loses its row', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    const replace = body(nudges, 'private func replaceNearby(')
    expect(replace).toMatch(
      /ShoppingSession\.shared\.forget\(places: WatchedPlace\.flipped\(before, kept\)\)\s*keepStop\(\)/,
    )
  })
})

const catalog = await loadCatalog()
useCatalog(catalog)
useApplePoi(await loadApplePoi(undefined, catalog))
usePlaceWords(await loadPlaceWords(undefined, catalog))

describe('what making the table costs', () => {
  const TODAY = '2026-12-06'
  const queries = [
    'Whole Foods Market',
    'Trader Joes',
    'Costco',
    'Target',
    'Walmart',
    'CVS Pharmacy',
    'Walgreens',
    'Safeway',
    'Kroger',
    'Home Depot',
    'Lowes',
    'Best Buy',
    'Starbucks',
    'Chipotle',
    'Shell',
    'Chevron',
    'Exxon',
    'Uber',
    'Lululemon',
    'Sephora',
  ]
  const places = queries.map((query, i) => ({
    id: `place-${String(i)}`,
    query,
    exact: true,
  }))

  test('cold and warm builds for the nine-card wallet and 20 places', async () => {
    const wallet = await loadWallet(EXAMPLE_WALLET)
    const targets = nudgeTargets({ wallet, today: TODAY })
    const build = () => shoppingTable({ wallet, today: TODAY, places, targets })
    const time = () => {
      const started = performance.now()
      const t = build()
      return { ms: performance.now() - started, t }
    }
    const cold = time()
    const warm = Array.from({ length: 5 }, () => time().ms).sort(
      (a, b) => a - b,
    )
    const median = warm[2] ?? 0
    console.info(
      `shoppingTable benchmark: ${String(Object.keys(cold.t.stores).length)} stores, ${String(cold.t.places.length)} places, ${String(JSON.stringify(cold.t).length)} bytes; cold ${cold.ms.toFixed(0)} ms, warm median ${median.toFixed(0)} ms (Node; the phone's JavaScriptCore is timed in ShoppingChecks)`,
    )
    expect(Object.keys(cold.t.stores).length).toBeGreaterThan(0)
    expect(median).toBeLessThan(2500)
  })
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// ActivityKit's attributes are iOS only: the harness stands in for the
// system's activity with a fake, as ShoppingChecks does.
const STUB = `import Foundation

enum ActivityState: Equatable { case active, ended, dismissed, stale, pending }

class Fake: ShoppingActivities {
    var enabled = true
    var states: [String: ActivityState] = [:]
    var sent: [String] = []
    var updating: (() -> Void)?
    private var count = 0
    var ids: [String] { states.filter { $0.value == .active || $0.value == .stale }.keys.sorted() }
    func state(_ id: String) -> ActivityState? { states[id] }
    func attributes(_ id: String) -> ShoppingAttributes? { nil }
    func request(_ attributes: ShoppingAttributes, stale: Date) throws -> String {
        count += 1
        states["trip-\\(count)"] = .active
        return "trip-\\(count)"
    }
    func update(_ id: String, _ state: ShoppingAttributes.ContentState, stale: Date?) async -> Bool {
        updating?()
        sent.append("\\(state)")
        return states[id] == .active || states[id] == .stale
    }
    func end(_ id: String) async { states[id] = .ended }
    func watch(_ changed: @escaping () -> Void) {}
    func observe(_ id: String, _ changed: @escaping () -> Void) {}
}

final class SystemShoppingActivities: Fake {}
`

// UIKit's background time, which the harness gives back or takes back.
const UIKIT = `import Foundation

struct UIBackgroundTaskIdentifier: Equatable {
    let rawValue: Int
    static let invalid = UIBackgroundTaskIdentifier(rawValue: 0)
}

final class UIApplication {
    static let shared = UIApplication()
    var ended: [Int] = []
    private var handlers: [Int: @MainActor () -> Void] = [:]
    private var count = 0
    func beginBackgroundTask(withName name: String?, expirationHandler: (@MainActor () -> Void)?) -> UIBackgroundTaskIdentifier {
        count += 1
        handlers[count] = expirationHandler
        return UIBackgroundTaskIdentifier(rawValue: count)
    }
    func endBackgroundTask(_ task: UIBackgroundTaskIdentifier) {
        ended.append(task.rawValue)
        handlers[task.rawValue] = nil
    }
    func expire(_ id: Int) { handlers[id]?() }
}
`

const HARNESS = `import CoreLocation
import Foundation

final class Clock {
    var now = Date(timeIntervalSince1970: 1_800_000_000)
    func advance(_ seconds: TimeInterval) { now = now.addingTimeInterval(seconds) }
}
func line(_ label: String, _ value: Bool) { print("\\(label) \\(value)") }

let clock = Clock()
let day = Day.text(clock.now)
func table(_ generation: Int, basis: String = "") -> ShoppingTable {
    ShoppingTable(Data("""
    {"day":"\\(day)","places":[{"id":"a","merchantId":"costco"}],"stores":{"costco":{"store":"Costco","name":"Card","art":{"color":"#000000","chip":"#ffffff","light":false},"line":"2% cash back","limit":null,"keys":{"day":"\\(day)","merchantId":"costco","cardId":"card","ruleId":null,"creditId":null,"capId":null,"period":null,"until":null}}}}
    """.utf8), generation: generation, basis: basis)!
}

let pick = try! JSONDecoder().decode(ShoppingRow.self, from: Data("""
{"store":"Costco","name":"Card","art":{"color":"#000000","chip":"#ffffff","light":false},"line":"2% cash back","limit":null,"keys":{"day":"\\(day)","merchantId":"costco","cardId":"card","ruleId":null,"creditId":null,"capId":null,"period":null,"until":null}}
""".utf8))

func show(_ session: ShoppingSession, _ pending: ShoppingSession.Pending, row: ShoppingRow, still: @escaping () -> Bool = { true }) async -> Bool {
    await session.show(pending, stores: [.init(place: pending.places.first!, row: row, meters: nil)], still: still)
}

let rollover = ISO8601DateFormatter().date(from: "2026-12-21T04:00:00Z")!
line("local day in Lisbon", ShoppingTable.localDay(rollover, zone: TimeZone(identifier: "Europe/Lisbon")!) == "2026-12-21")
line("local day in Los Angeles", ShoppingTable.localDay(rollover, zone: TimeZone(identifier: "America/Los_Angeles")!) == "2026-12-20")

// Invalidation
let fake = Fake()
let session = ShoppingSession(activities: fake, now: { clock.now })
_ = session.start(foreground: true)
line("wanted at start", session.tableWanted)
let making = session.tableGeneration
session.invalidateTable()
line("begun before a change taken", session.use(table(making)))
line("made after taken", session.use(table(session.tableGeneration, basis: "b")))
line("same basis kept", !session.refresh(basis: "b") && session.row(place: "a", on: day) != nil)
line("other basis dropped", session.refresh(basis: "c") && session.row(place: "a", on: day) == nil)
session.use(table(session.tableGeneration))
clock.advance(30)
let before = session.arriving(at: ["a"], on: clock.now)!
session.invalidateTable()
let count = fake.sent.count
line("arrival from before a change shown", await show(session, before, row: session.row(place: "a", on: day) ?? pick))
line("arrival from before a change sent", fake.sent.count != count)
session.use(table(session.tableGeneration))
session.forget(places: ["a"])
line("renamed place kept its row", session.row(place: "a", on: day) != nil)
line("renamed place's store kept", session.row(store: "costco", on: day) != nil)
session.use(table(session.tableGeneration))
clock.advance(30)
let up = session.arriving(at: ["a"], on: clock.now)!
_ = await show(session, up, row: session.row(place: "a", on: day) ?? pick)
session.invalidateTable()
await session.settled()
line("invalidated stop kept", session.stop != nil)
line("invalidated stop back to waiting", fake.sent.last == "waiting")
clock.advance(5)
line("invalidated place decided again", session.arriving(at: ["a"], on: clock.now) != nil)
session.end()
line("table outlived the trip", session.row(store: "costco", on: day) != nil)

// Abroad mode or the day changed while a store shows: it goes back to
// waiting at once.
_ = session.start(foreground: true)
session.use(table(session.tableGeneration, basis: "home"))
clock.advance(30)
let abroad = session.arriving(at: ["a"], on: clock.now)!
_ = await show(session, abroad, row: session.row(place: "a", on: day)!)
line("other basis took", session.refresh(basis: "abroad"))
await session.settled()
line("other basis kept the stop", session.stop != nil)
line("other basis back to waiting", fake.sent.last == "waiting")
session.end()

// A stop shown at a place renamed since stops showing.
_ = session.start(foreground: true)
session.use(table(session.tableGeneration))
clock.advance(30)
let renamed = session.arriving(at: ["a"], on: clock.now)!
_ = await show(session, renamed, row: pick)
session.forget(places: ["a"])
line("renamed stop kept", session.stop != nil)

// Queued behind an earlier update (the store shown before going back to
// waiting): the trip ended, the place muted or removed meanwhile.
var arrivedCount: Int { fake.sent.filter { $0.hasPrefix("arrived") }.count }
func showing(_ id: String) async {
    clock.advance(5)
    _ = await show(session, session.arriving(at: [id], on: clock.now)!, row: pick)
}
await showing("b")
clock.advance(5)
let ended = session.arriving(at: ["c"], on: clock.now)!
var shownBefore = arrivedCount
fake.updating = { session.end() }
line("ended before its update counted", await show(session, ended, row: pick))
fake.updating = nil
line("ended before its update reached the trip", arrivedCount != shownBefore)

_ = session.start(foreground: true)
clock.advance(30)
await showing("c")
clock.advance(5)
var watched = true
let muted = session.arriving(at: ["d"], on: clock.now)!
shownBefore = arrivedCount
fake.updating = { watched = false }
line("muted before its update counted", await show(session, muted, row: pick, still: { watched }))
fake.updating = nil
line("muted before its update sent", arrivedCount != shownBefore)

await showing("x")
clock.advance(5)
let removed = session.arriving(at: ["e"], on: clock.now)!
shownBefore = arrivedCount
fake.updating = { session.keep(["a"]) }
line("removed before its update counted", await show(session, removed, row: pick))
fake.updating = nil
line("removed before its update sent", arrivedCount != shownBefore)

clock.advance(5)
let left = session.arriving(at: ["f"], on: clock.now)!
fake.updating = { session.left("f", on: clock.now) }
line("taken then left counted", await show(session, left, row: pick))
fake.updating = nil
line("taken then left cleared", session.stop == nil)

// Names flipped under a kept id.
func place(_ id: String, exact: Bool?) -> WatchedPlace {
    WatchedPlace(id: id, name: id, query: "Whole Foods Market", kind: nil, latitude: 40, longitude: -74, muted: false, exact: exact)
}
let flipped = WatchedPlace.flipped(
    [place("a", exact: true), place("b", exact: true), place("c", exact: false), place("gone", exact: true)],
    [place("a", exact: false), place("b", exact: true), place("c", exact: true), place("new", exact: false)]
)
print("flipped \\(flipped.sorted())")

// Departures belong to the places near them.
let t = Date(timeIntervalSince1970: 1_000_000)
let here = CLLocation(latitude: 40, longitude: -74)
let across = CLLocation(latitude: 40.003, longitude: -74) // about 330 m north
var departures = Departures()
line("none yet", departures.last(near: here, within: 150, now: t) != nil)
departures.record(here, on: t.addingTimeInterval(30), now: t.addingTimeInterval(30))
let gather = ArrivalGather(epoch: 1)
line("left here", gather.left("a", since: t, epoch: 1, departed: departures.last(near: here, within: 150, now: t.addingTimeInterval(40))))
line("left across the lot", gather.left("b", since: t, epoch: 1, departed: departures.last(near: across, within: 150, now: t.addingTimeInterval(40))))
line("left before arriving", gather.left("a", since: t.addingTimeInterval(60), epoch: 1, departed: departures.last(near: here, within: 150, now: t.addingTimeInterval(60))))
departures.record(across, on: t.addingTimeInterval(10), now: t.addingTimeInterval(60))
line("latest near here", departures.last(near: here, within: 150, now: t.addingTimeInterval(60)) == t.addingTimeInterval(30))
departures.record(across, on: t.addingTimeInterval(31 * 60), now: t.addingTimeInterval(31 * 60))
line("kept past late", departures.last(near: here, within: 150, now: t.addingTimeInterval(31 * 60)) != nil)

// Read with no departure since, a stale one still goes.
var quiet = Departures()
quiet.record(here, on: t, now: t)
line("read in time", quiet.last(near: here, within: 150, now: t.addingTimeInterval(29 * 60)) == t)
line("read past late", quiet.last(near: here, within: 150, now: t.addingTimeInterval(30 * 60)) != nil)
line("past late dropped", quiet.count == 0)
quiet.record(here, on: t.addingTimeInterval(-31 * 60), now: t)
line("late on arrival dropped", quiet.count == 0)
for i in 0..<25 { quiet.record(across, on: t.addingTimeInterval(Double(i)), now: t.addingTimeInterval(30)) }
line("at most twenty", quiet.count == 20)
quiet.clear()
line("cleared", quiet.count == 0 && quiet.last(near: across, within: 150, now: t.addingTimeInterval(30)) == nil)

// Dropped on time with no read, as a stop far from every watched place makes none.
var unread = Departures()
unread.record(here, on: t, now: t)
line("due at late", unread.expires == t.addingTimeInterval(30 * 60))
unread.prune(now: t.addingTimeInterval(31 * 60))
line("unread past late dropped", unread.count == 0 && unread.expires == nil)

// Going to the background keeps only what a trip or a watched place nearby can use.
let far = CLLocation(latitude: 41, longitude: -74)
var away = Departures()
away.record(here, on: t, now: t)
away.background(trip: true, near: [far], within: 150, now: t.addingTimeInterval(60))
line("background on a trip kept", away.count == 1)
away.background(trip: false, near: [far, here], within: 150, now: t.addingTimeInterval(60))
line("background near a watched place kept", away.count == 1)
away.background(trip: false, near: [far], within: 150, now: t.addingTimeInterval(60))
line("background far from every place dropped", away.count == 0)

// Background time is given back once, whoever gives it back first.
await BackgroundTime.run("store stop") { time in
    UIApplication.shared.expire(1)
    line("cut short expired", !time.active)
    line("cut short given back", UIApplication.shared.ended == [1])
    do {
        try await Task.sleep(for: .seconds(1))
        line("cut short wait canceled", false)
    } catch {
        line("cut short wait canceled", true)
    }
}
line("cut short given back once", UIApplication.shared.ended == [1])
await BackgroundTime.run("store stop") { time in
    line("done expired", !time.active)
}
line("done given back once", UIApplication.shared.ended == [1, 2])
`

describe.skipIf(!swiftc)('the app keeps the trip table current', () => {
  let dir = ''
  let lines: string[] = []
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-lock-refresh-'))
    const attributes = (await swift('Shared/ShoppingAttributes.swift'))
      .replace('import ActivityKit\n', '')
      .replace(': ActivityAttributes', '')
    const session = await swift('earnrate/ShoppingSession.swift')
    const nudges = await swift('earnrate/StoreNudges.swift')
    const art = await swift('Shared/CardDrawing.swift')
    const day = declaration(
      await swift('Shared/LedgerParts.swift'),
      'nonisolated enum Day',
    )
    const files: Record<string, string> = {
      'Stub.swift': STUB,
      'Attributes.swift': attributes,
      'Table.swift': await swift('earnrate/ShoppingTable.swift'),
      'ShoppingSessionFile.swift': await swift(
        'earnrate/ShoppingSessionFile.swift',
      ),
      'Art.swift': `import Foundation\n\n${declaration(art, 'nonisolated struct CardArt')}\n`,
      'Day.swift': `import Foundation\n\n${day}\n`,
      'Session.swift': [
        'import Foundation',
        'import Observation',
        declaration(session, 'protocol ShoppingActivities'),
        declaration(session, '@Observable final class ShoppingSession'),
        declaration(session, 'enum ShoppingLength'),
        '',
      ].join('\n\n'),
      'Places.swift': [
        'import CoreLocation',
        'import Foundation',
        declaration(nudges, 'nonisolated struct WatchedPlace'),
        declaration(nudges, 'struct ArrivalGather'),
        declaration(nudges, 'struct Departures'),
        '',
      ].join('\n\n'),
      'Background.swift': [
        UIKIT,
        declaration(nudges, 'final class BackgroundTime'),
        '',
      ].join('\n\n'),
      'main.swift': HARNESS,
    }
    for (const [name, text] of Object.entries(files))
      await writeFile(path.join(dir, name), text)
    const run = promisify(execFile)
    await run(
      'xcrun',
      [
        'swiftc',
        '-swift-version',
        '5',
        '-default-isolation',
        'MainActor',
        '-o',
        path.join(dir, 'refresh'),
        ...Object.keys(files).map((name) => path.join(dir, name)),
      ],
      { timeout: 180_000 },
    )
    lines = (await run(path.join(dir, 'refresh'))).stdout.trim().split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  const said = (label: string) => {
    const found = lines.find((l) => l.startsWith(`${label} `))
    if (found === undefined) throw new Error(`${label} not printed`)
    return found.slice(label.length + 1)
  }

  test('the same moment can be on different local days', () => {
    expect(said('local day in Lisbon')).toBe('true')
    expect(said('local day in Los Angeles')).toBe('true')
  })

  test('a change drops the table and refuses one begun before it', () => {
    expect(said('wanted at start')).toBe('true')
    expect(said('begun before a change taken')).toBe('false')
    expect(said('made after taken')).toBe('true')
    expect(said('same basis kept')).toBe('true')
    expect(said('other basis dropped')).toBe('true')
  })

  test('an arrival taken before a change is never shown', () => {
    expect(said('arrival from before a change shown')).toBe('false')
    expect(said('arrival from before a change sent')).toBe('false')
  })

  test('a change while a store shows sends the trip back to waiting', () => {
    expect(said('invalidated stop kept')).toBe('false')
    expect(said('invalidated stop back to waiting')).toBe('true')
    expect(said('invalidated place decided again')).toBe('true')
  })

  test('a basis change while a store shows sends the trip back to waiting', () => {
    expect(said('other basis took')).toBe('true')
    expect(said('other basis kept the stop')).toBe('false')
    expect(said('other basis back to waiting')).toBe('true')
  })

  test('the trip end erases the table', () => {
    expect(said('table outlived the trip')).toBe('false')
  })

  test('a place renamed under its id loses its row and its stop', () => {
    expect(said('renamed place kept its row')).toBe('false')
    expect(said("renamed place's store kept")).toBe('true')
    expect(said('renamed stop kept')).toBe('false')
    expect(said('flipped')).toBe('["a", "c"]')
  })

  test('a queued update is checked again as it goes', () => {
    expect(said('ended before its update counted')).toBe('false')
    expect(said('ended before its update reached the trip')).toBe('false')
    expect(said('muted before its update counted')).toBe('false')
    expect(said('muted before its update sent')).toBe('false')
    expect(said('removed before its update counted')).toBe('false')
    expect(said('removed before its update sent')).toBe('false')
  })

  test('an update the system took counts even if the store is left right after', () => {
    expect(said('taken then left counted')).toBe('true')
    expect(said('taken then left cleared')).toBe('true')
  })

  test('background time iOS takes back is given back once and stops the stop', () => {
    expect(said('cut short expired')).toBe('true')
    expect(said('cut short given back')).toBe('true')
    expect(said('cut short given back once')).toBe('true')
    expect(said('cut short wait canceled')).toBe('true')
    expect(said('done given back once')).toBe('true')
    expect(said('done expired')).toBe('false')
  })

  test('a departure ends only a stop near it', () => {
    expect(said('none yet')).toBe('false')
    expect(said('left here')).toBe('true')
    expect(said('left across the lot')).toBe('false')
    expect(said('left before arriving')).toBe('false')
    expect(said('latest near here')).toBe('true')
    expect(said('kept past late')).toBe('false')
  })

  test('departures are kept at most 20 and 30 minutes, read or not, and go when cleared', () => {
    expect(said('read in time')).toBe('true')
    expect(said('read past late')).toBe('false')
    expect(said('past late dropped')).toBe('true')
    expect(said('late on arrival dropped')).toBe('true')
    expect(said('at most twenty')).toBe('true')
    expect(said('cleared')).toBe('true')
  })

  test('an old departure goes with no read, and going to the background drops what nothing can use', () => {
    expect(said('due at late')).toBe('true')
    expect(said('unread past late dropped')).toBe('true')
    expect(said('background on a trip kept')).toBe('true')
    expect(said('background near a watched place kept')).toBe('true')
    expect(said('background far from every place dropped')).toBe('true')
  })

  test('every location event, the timer and the background drop old departures first', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    for (const head of [
      'private func moved(to location: CLLocation)',
      'func stopped(at location: CLLocation, arrived: Date)',
      'private func left(_ location: CLLocation, on date: Date)',
      'private func arrived(_ event: CLMonitor.Event)',
    ])
      expect(body(nudges, head)).toMatch(
        /\) async \{\n\s*pruneDepartures\(\)\n/,
      )
    expect(body(nudges, 'private func left(_ location: CLLocation')).toMatch(
      /departures\.record\(location, on: date\)\n\s*departuresDueAgain\(\)/,
    )
    expect(body(nudges, 'private func departuresDueAgain(')).toMatch(
      /departuresDue\?\.cancel\(\)[\s\S]*departures\.expires[\s\S]*Task\.sleep[\s\S]*self\?\.pruneDepartures\(\)/,
    )
    expect(nudges).toMatch(
      /didEnterBackgroundNotification, object: nil, queue: \.main\) \{ _ in\s*MainActor\.assumeIsolated \{ StoreNudges\.shared\.backgrounded\(\) \}/,
    )
    expect(body(nudges, 'private func backgrounded(')).toContain(
      'departures.background(trip: ShoppingSession.shared.running, near: places.map(\\.location), within: visitReach)',
    )
  })

  test('a trip starting or ending, or visits stopping, clears the departures', async () => {
    const nudges = await swift('earnrate/StoreNudges.swift')
    expect(body(nudges, 'private func tripChanged(')).toContain(
      'departures.clear()',
    )
    expect(body(nudges, 'private func stopMoves(')).toContain(
      'departures.clear()',
    )
    expect(declaration(nudges, 'struct Departures')).toMatch(
      /mutating func last\(near place: CLLocation, within reach: CLLocationDistance, now: Date = \.now\) -> Date\? \{\s*prune\(now: now\)/,
    )
  })
})
