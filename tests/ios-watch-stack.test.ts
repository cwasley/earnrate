import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { WATCH_HERE_UNSURE } from '../ios/engine/watch-tables.ts'
import { ROOT } from './helpers.ts'

const NOW = Date.parse('2026-12-06T18:00:00Z')
const HERE_ENDS = NOW + 4 * 60 * 1000
const FIXTURES = ['empty', 'no-pick', 'nine', 'abroad', 'choice']
const SWIFT = path.join(ROOT, 'ios/earnrate')
const fixture = (name: string) =>
  readFileSync(path.join(ROOT, `tests/fixtures/watch/${name}.json`), 'utf8')

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// The engine's fixtures, saved as the Watch saves them, and what the face
// then asks the Smart Stack to suggest at several moments.
const HARNESS = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let zone = TimeZone(identifier: WatchFixtures.zone)!
let ms = { (date: Date) in Int64(date.timeIntervalSince1970 * 1000) }
final class Count: @unchecked Sendable { var n = 0; var wakes: [Int64] = [] }
let written = Count()

func store(_ name: String) -> SnapshotStore {
    var s = SnapshotStore(file: dir.appending(path: name + "/snapshot.json"), face: dir.appending(path: name + "/group/face.json"))
    s.faceWritten = { written.n += 1 }
    s.wake = { written.wakes.append(Int64($0.timeIntervalSince1970 * 1000)) }
    return s
}
func tables(_ name: String, live: Int64? = nil) throws -> Data {
    var t = try JSONDecoder().decode(WatchTables.self, from: Data(contentsOf: dir.appending(path: name + ".json")))
    t.live = live
    return try JSONEncoder().encode(t)
}
var stores = 0
func saved(_ name: String, live: Int64? = nil, made: Date = now) throws -> SnapshotStore {
    stores += 1
    let s = store(name + "-\\(stores)")
    _ = try s.accept(WatchFixtures.snapshot(tables(name, live: live), revision: 1, generated: made), now: made, zone: zone)
    return s
}
func stack(_ s: SnapshotStore, at time: Date = now) -> String {
    let st = SnapshotStore.readFace(s.face, now: time, zone: zone).stack(at: time)
    let here = st.here.map { "here \\(ms($0.start))-\\(ms($0.end))" }
    let kinds = st.kinds.map { "\\($0.id)=\\($0.poi.joined(separator: "+"))" }
    return ([here].compactMap { $0 } + kinds).joined(separator: ",")
}
func line(_ name: String, _ steps: [String]) { print(([name] + steps).joined(separator: "|")) }

for name in ["empty", "no-pick", "nine", "abroad", "choice"] {
    line(name, [stack(try saved(name)), stack(try saved(name), at: now.addingTimeInterval(5 * 60))])
}

let nine = try saved("nine")
line("times", [
    stack(nine, at: now.addingTimeInterval(25 * 60 * 60)),
    stack(nine, at: now.addingTimeInterval(4 * 60)),
    "\\(SnapshotStore.readFace(nine.face, now: now, zone: TimeZone(identifier: "America/New_York")!).stack(at: now).kinds.count)",
])
let inTen = ms(now.addingTimeInterval(10 * 60))
let inTwo = ms(now.addingTimeInterval(2 * 60))
let gone = ms(now.addingTimeInterval(-60))
line("live", [
    stack(try saved("nine", live: inTen)),
    stack(try saved("nine", live: inTwo)),
    stack(try saved("nine", live: gone)),
    stack(try saved("choice", live: inTen)),
    stack(try saved("choice", live: inTen), at: now.addingTimeInterval(11 * 60)),
])

// A store Here names with no pick (Costco with only Amex cards, or one
// the phone answers) holds back the kinds, so no other card is suggested
// there; one the phone isn't sure of doesn't.
func here(_ label: String, open: WatchRow.Open?) throws -> SnapshotStore {
    var t = try JSONDecoder().decode(WatchTables.self, from: Data(contentsOf: dir.appending(path: "nine.json")))
    let h = t.here!
    t.here = WatchRow(id: h.id, label: label, cardId: nil, name: nil, rate: nil, conditions: [], open: open,
                      reason: open == nil ? "Costco takes Visa only." : nil, expires: h.expires)
    stores += 1
    let s = store("here-\\(stores)")
    _ = try s.accept(WatchFixtures.snapshot(try JSONEncoder().encode(t), revision: 1, generated: now), now: now, zone: zone)
    return s
}
let costco = try here("Costco Wholesale", open: nil)
let costcoFace = String(decoding: try Data(contentsOf: costco.face), as: UTF8.self)
line("no pick", [
    stack(costco),
    stack(costco, at: now.addingTimeInterval(4 * 60)),
    stack(try here("Amazon", open: .phone)),
    stack(try here(WatchRow.unsure, open: .choice)),
    costcoFace.contains("Costco Wholesale") ? "named" : "unnamed",
])

let face = SnapshotStore.readFace(nine.face, now: now, zone: zone)
line("places", [
    face.place("here", at: now)?.label ?? "none",
    face.place("here", at: now.addingTimeInterval(4 * 60))?.label ?? "none",
    face.place("kind:gas", at: now)?.name ?? "none",
    face.place("kind:dining", at: now)?.name ?? "none",
    face.place("kind:nothing", at: now)?.name ?? "none",
    SnapshotStore.readFace(try saved("choice").face, now: now, zone: zone).place("here", at: now)?.label ?? "none",
])

var twice = face
twice.places = (face.places ?? []).map { WatchFace.Place(id: $0.id, label: $0.label, name: $0.name, rate: $0.rate, conditions: $0.conditions, poi: ["MKPOICategoryFoodMarket"] + $0.poi) }
twice.here = nil
twice.hereUntil = nil
line("once", [twice.stack(at: now).kinds.map { "\\($0.id)=\\($0.poi.joined(separator: "+"))" }.joined(separator: ",")])

let spoken = face.place("here", at: now)!
let gas = face.place("kind:gas", at: now)!
line("spoken", [
    StackCard.spoken(face, place: spoken, privately: false),
    StackCard.spoken(face, place: spoken, privately: true),
    StackCard.spoken(face, place: gas, privately: true),
    StackCard.spoken(face, place: nil, privately: false),
])
line("rates", [
    "1x Chase Ultimate Rewards", "4x Hilton Honors points", "1.5x Capital One Miles",
    "2x Disney Rewards Dollars",
    "5% cash back", "1% · Gap only", "Nets about $12.50 after the IRS fee",
].map(WatchWords.stackRate))

let before = written.n
let refreshed = try saved("nine")
try refreshed.refreshFace(for: WatchFixtures.pairing, now: now.addingTimeInterval(4 * 60), zone: zone)
try refreshed.refreshFace(for: WatchFixtures.pairing, now: now.addingTimeInterval(4 * 60), zone: zone)
line("written", ["\\(written.n - before)"])

written.wakes = []
let woken = try saved("nine")
_ = try saved("nine", live: inTwo)
let later = now.addingTimeInterval(4 * 60)
try woken.refreshFace(for: WatchFixtures.pairing, now: later, zone: zone)
let ends = SnapshotStore.readFace(woken.face, now: later, zone: zone).until
try woken.refreshFace(for: WatchFixtures.pairing, now: Date(timeIntervalSince1970: Double(ends) / 1000), zone: zone)
let cached = String(decoding: try Data(contentsOf: woken.file), as: UTF8.self)
line("wake", written.wakes.map { $0 == ends ? "until" : "\\($0)" } + [cached.contains("Whole Foods") ? "kept" : "gone"])

let stuck = try saved("nine")
let folder = stuck.file.deletingLastPathComponent().path
try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: folder)
let refused = (try? stuck.refreshFace(for: WatchFixtures.pairing, now: later, zone: zone)) == nil
try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: folder)
let stuckFace = String(decoding: try Data(contentsOf: stuck.face), as: UTF8.self)
let stuckCache = String(decoding: try Data(contentsOf: stuck.file), as: UTF8.self)
line("unwritable", [refused ? "threw" : "written", stuckFace.contains("Whole Foods") ? "named" : "unnamed",
                    stuckCache.contains("Whole Foods") ? "cached" : "dropped"])
print(String(decoding: try Data(contentsOf: nine.face), as: UTF8.self))
print(String(decoding: try Data(contentsOf: refreshed.face), as: UTF8.self))

let links = [
    WatchRoute.here.url.absoluteString,
    WatchRoute.place("kind:gas").url.absoluteString,
    WatchRoute.place("kind:dining.fast_food|Coffee shop").url.absoluteString,
    "earnrate-watch://place?id=kind:grocery.supermarket", "earnrate-watch://here?id=x", "earnrate-watch://here/x",
    "earnrate-watch://place?id=category:gas", "earnrate-watch://place?id=kind:", "earnrate-watch://place?id=kind:Gas",
    "earnrate-watch://place?id=kind:gas%7C", "earnrate-watch://place?id=kind:gas&amount=12", "earnrate-watch://row?id=kind:gas",
    "earnrate-watch://place?id=here", "earnrate-watch://place?id=kind:gas%7CWhole%20Foods%201",
].map { text -> String in
    switch WatchRoute(URL(string: text)!) {
    case .row(let id): "row " + id
    case .place(let id): "place " + id
    case .here: "here"
    case .bonuses: "bonuses"
    case nil: "nil"
    }
}
line("links", links)
`

test.skipIf(!swiftc)(
  'the Smart Stack suggests one place at a time, never beside the Lock Screen’s store, and opens only its row',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-stack-'))
    try {
      await Promise.all([
        writeFile(path.join(dir, 'main.swift'), HARNESS),
        writeFile(
          path.join(dir, 'views.swift'),
          // The card's spoken words, without SwiftUI.
          extractSpoken(),
        ),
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
          path.join(dir, 'stack'),
          path.join(SWIFT, 'WatchShared/Snapshot.swift'),
          path.join(SWIFT, 'WatchShared/SnapshotStore.swift'),
          path.join(SWIFT, 'WatchShared/WatchRoute.swift'),
          path.join(SWIFT, 'Watch/WatchFixtures.swift'),
          path.join(SWIFT, 'Watch/WatchScreen.swift'),
          path.join(dir, 'views.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 120_000 },
      )
      const lines = execFileSync(path.join(dir, 'stack'), [dir, String(NOW)], {
        encoding: 'utf8',
      })
        .trim()
        .split('\n')
      const kinds =
        'kind:grocery.supermarket=MKPOICategoryFoodMarket,kind:gas=MKPOICategoryGasStation,kind:drugstore=MKPOICategoryPharmacy'
      const abroad =
        'kind:gas=MKPOICategoryGasStation,kind:drugstore=MKPOICategoryPharmacy'
      const gold = kinds.replace(
        'kind:gas',
        'kind:dining=MKPOICategoryRestaurant,kind:dining.fast_food|Coffee shop=MKPOICategoryCafe,kind:dining.bars=MKPOICategoryNightlife,kind:gas',
      )
      const here = `here ${String(NOW)}-${String(HERE_ENDS)}`
      const [nineFace, refreshedFace] = lines.slice(-3, -1)
      expect([...lines.slice(0, -3), lines.at(-1)]).toEqual([
        // Nothing for an empty wallet or one with no pick; Here alone while
        // it's fresh, then the kinds of place with a pick, each by its Apple
        // Maps kinds. A store the phone isn't sure of is never suggested.
        'empty||',
        'no-pick||',
        `nine|${here}|${kinds}`,
        // Abroad, U.S.-only picks aren't sent.
        `abroad|${abroad}|${abroad}`,
        `choice|${gold}|${gold}`,
        // Out of date or in another zone, nothing.
        `times||${kinds}|0`,
        // While the Lock Screen shows a store, nothing; Here only for what's
        // left of its time after that; a past one changes nothing.
        [
          'live',
          '',
          `here ${String(NOW + 2 * 60 * 1000)}-${String(HERE_ENDS)}`,
          here,
          '',
          gold,
        ].join('|'),
        `no pick||${kinds}||${kinds}|unnamed`,
        'places|Whole Foods Market|none|Chase Sapphire Preferred|none|none|none',
        // An Apple Maps kind goes to the first kind of place that has it.
        `once|kind:grocery.supermarket=MKPOICategoryFoodMarket,kind:gas=MKPOICategoryGasStation,kind:drugstore=MKPOICategoryPharmacy`,
        [
          'spoken',
          'Whole Foods Market, Amex Blue Cash Preferred, 6% cash back',
          'Here',
          'Gas station',
          'earnrate, Check on iPhone',
        ].join('|'),
        'rates|1x points|4x points|1.5x miles|2x|5%|1% · Gap only|Nets about $12.50 after the IRS fee',
        // Asked again after every face write, changed or not.
        'written|3',
        // Woken when Here's time is up, the Lock Screen's store goes or the
        // day ends, and not after; an expired Here leaves the snapshot too.
        `wake|${String(HERE_ENDS)}|${String(NOW + 2 * 60 * 1000)}|until|gone`,
        // A snapshot that can't be written still leaves the face without an
        // expired Here's store.
        'unwritable|written|unnamed|cached',
        [
          'links',
          'here',
          'place kind:gas',
          'place kind:dining.fast_food|Coffee shop',
          'place kind:grocery.supermarket',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
        ].join('|'),
      ])
      // The face holds Here's store only while it's fresh, and never a card
      // id, reason, rule or how sure it is.
      expect(nineFace).toContain('Whole Foods')
      expect(refreshedFace).not.toContain('Whole Foods')
      expect(refreshedFace).toContain('kind:gas')
      for (const face of [nineFace, refreshedFace])
        for (const word of [
          'cardId',
          'reason',
          '"rule',
          'confidence',
          'sure answer',
          'Activate',
        ])
          expect(face).not.toContain(word)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  120_000,
)

// StackCard's static `spoken` and EverydayRectangle's `message`, lifted out
// of the SwiftUI file so the harness compiles without it.
function extractSpoken(): string {
  const views = readFileSync(
    path.join(SWIFT, 'WatchShared/WatchFaceViews.swift'),
    'utf8',
  )
  const pick = (re: RegExp) => {
    const m = re.exec(views)
    if (!m) throw new Error(`missing ${String(re)}`)
    return m[0]
  }
  const spoken = pick(
    /static func spoken\(_ face: WatchFace, place:[\s\S]*?\n {4}\}\n/,
  )
  const message = pick(
    /static func message\(_ face: WatchFace, chosen: Bool\)[\s\S]*?\n {4}\}\n/,
  )
  return `import Foundation

enum StackCard {
    ${spoken}
}

enum EverydayRectangle {
    ${message}
}
`
}

test('the Watch knows the engine’s label for a store it isn’t sure of', () => {
  const snapshot = readFileSync(
    path.join(SWIFT, 'WatchShared/Snapshot.swift'),
    'utf8',
  )
  expect(snapshot).toContain(`static let unsure = "${WATCH_HERE_UNSURE}"`)
})

test('a Smart Stack card is redacted on a locked Watch and links only to Here or its kind', () => {
  const card = readFileSync(
    path.join(SWIFT, 'WatchShared/WatchFaceViews.swift'),
    'utf8',
  )
  const widget = readFileSync(
    path.join(SWIFT, 'WatchWidgets/StoreWidget.swift'),
    'utf8',
  )
  const app = readFileSync(path.join(SWIFT, 'Watch/WatchApp.swift'), 'utf8')
  // The store name gives way to "Here", and the card, swatch and rate are
  // private, as is the spoken label.
  expect(card).toMatch(
    /struct StackCard[\s\S]*?Text\(privately && place\.here \? "Here" : place\.label\)[\s\S]*?\.font\(\.footnote\)\s*\.privacySensitive\(\)[\s\S]*?\.accessibilityLabel\(Self\.spoken\(face, place: place, privately: privately\)\)/,
  )
  // The app is woken to redraw when the face next changes on its own.
  const receiver = readFileSync(
    path.join(SWIFT, 'Watch/WatchReceiver.swift'),
    'utf8',
  )
  expect(app).toMatch(
    /\.backgroundTask\(\.appRefresh\(WatchReceiver\.refreshTask\)\) \{\s*await WatchReceiver\.shared\.refreshed\(\)/,
  )
  expect(receiver).toMatch(
    /scheduleBackgroundRefresh\(\s*withPreferredDate: date, userInfo: refreshTask as NSString/,
  )
  expect(receiver).toMatch(
    /SnapshotStore\.shared \{ WatchReceiver\.wake\(at: \$0\) \}/,
  )
  // Suggested only, never configured on a face.
  expect(widget).toMatch(/RelevanceConfiguration\(kind: WatchStack\.kind/)
  expect(widget).not.toMatch(/supportedFamilies|AppIntentConfiguration/)
  expect(widget).toMatch(
    /place\.here \? WatchRoute\.here : WatchRoute\.place\(place\.id\)/,
  )
  // A tap rechecks the row: a kind still on the list, Here while fresh.
  expect(app).toMatch(
    /case \.place\(let id\):\s*path = current\.places\.first \{ \$0\.id == id \}/,
  )
  expect(app).toMatch(
    /case \.here:[\s\S]*?path = current\.here\.map \{ \[\.answer\(\$0\.key\)\] \} \?\? \[\]/,
  )
})
