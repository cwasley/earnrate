import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { shoppingTable, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const SWIFT = path.join(ROOT, 'ios/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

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

describe('a tap on the trip opens a fresh answer, never the card it showed', () => {
  test('the pick link is checked against the stop showing, else Card for here', async () => {
    const model = await swift('earnrate/AppModel.swift')
    const go = body(model, 'func go(_ destination: Destination)')
    const pick = go.slice(
      go.indexOf('case .link(.pick(let link)):'),
      go.indexOf('case .keep('),
    )
    expect(pick).toMatch(
      /if let stop = ShoppingSession\.shared\.reopen\(link\),\s*let place = StoreNudges\.shared\.places\.first\(where: \{ \$0\.id == stop\.place && !\$0\.muted \}\) \{\s*openPlace\(place, shown: stop\.card, tap: UUID\(\)\.uuidString\)\s*\} else \{\s*openHere\(\)\s*\}/,
    )
    expect(pick).not.toMatch(/record|edit\(|save|Purchase|log/i)
    expect(go).toContain('case .here, .link(.here):\n            openHere()')
    const place = body(model, 'private func openPlace(')
    expect(place).toContain(
      'Route.place(place.query, kind: place.kind, from: picked ? "picked" : nil, at: Spot(place), shown: shown, tap: tap, outside: true)',
    )
    expect(go).toMatch(/case \.watched\(let id\):[^]*?openPlace\(place\)/)
  })

  test('each accepted tap gets its own answer identity, in personal scope', async () => {
    const model = await swift('earnrate/AppModel.swift')
    expect(model).toContain(
      'openPlace(place, shown: stop.card, tap: UUID().uuidString)',
    )
    const app = await swift('earnrate/EarnrateApp.swift')
    expect(app).toContain(
      'case .place(let name, let kind, let from, let at, let shown, let tap, let use, let outside):',
    )
    expect(app).toContain(
      '.id("\\(name)|\\(kind ?? "")|\\(shown ?? "")|\\(tap ?? "")|\\(use?.delivery ?? "")|\\(outside)")',
    )
    expect(app).toContain('personal: shown != nil')
  })

  test('the answer is worked out again in personal scope and says when it changed', async () => {
    const app = await swift('earnrate/EarnrateApp.swift')
    expect(app).toContain(
      'case place(String, kind: String?, from: String? = nil, at: Spot? = nil, shown: String? = nil, tap: String? = nil,',
    )
    expect(app).toContain(
      'AnswerScreen(query: name, kind: kind, kindFrom: from, whole: true, at: at, personal: shown != nil, shown: shown, use: use, outside: outside)',
    )
    const screen = await swift('earnrate/AnswerScreen.swift')
    expect(screen).toMatch(
      /if let shown, shown != pick\.cardId, answer\.scope == \.yours \{\s*Label\(ShoppingCopy\.changed,/,
    )
    // The explanation the hard rule asks for stays on the pick.
    expect(screen).toMatch(
      /if !pairing, let pick = answer\.pick \{\s*AnswerExplanation\(title: answer\.assumesTitle, pick: pick,/,
    )
    const session = await swift('earnrate/ShoppingSession.swift')
    const copy = declaration(session, 'enum ShoppingCopy')
    const changed = /static let changed = "([^"]*)"/.exec(copy)?.[1] ?? ''
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.length).toBeLessThanOrEqual(32)
  })

  test('the activity links every face, the same whether or not the system hides it', async () => {
    const activity = await swift('earnrateWidgets/ShoppingActivity.swift')
    expect([
      ...activity.matchAll(/\.widgetURL\(link\(context\)\)/g),
    ]).toHaveLength(2)
    expect(activity).toMatch(
      /ShoppingFace\(context\.state, deadline: context\.attributes\.deadline, stale: context\.isStale, redacted: false\)\.link\(context\.state\)/,
    )
  })
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const STUB = `import Foundation

enum ActivityState: Equatable { case active, ended, dismissed, stale, pending }

class Fake: ShoppingActivities {
    var enabled = true
    var states: [String: ActivityState] = [:]
    var sent: [ShoppingAttributes.ContentState] = []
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
        sent.append(state)
        return states[id] == .active || states[id] == .stale
    }
    func end(_ id: String) async { states[id] = .ended }
    func watch(_ changed: @escaping () -> Void) {}
    func observe(_ id: String, _ changed: @escaping () -> Void) {}
}

final class SystemShoppingActivities: Fake {}
`

const HARNESS = `import Foundation

final class Clock {
    var now = Date(timeIntervalSince1970: 1_800_000_000)
    func advance(_ seconds: TimeInterval) { now = now.addingTimeInterval(seconds) }
}
func line(_ label: String, _ value: Any) { print("\\(label) \\(value)") }

let clock = Clock()
let day = Day.text(clock.now)
func row(_ card: String, _ store: String = "Costco", _ rate: String = "2% cash back") -> ShoppingRow {
    try! JSONDecoder().decode(ShoppingRow.self, from: Data("""
    {"store":"\\(store)","name":"Card","art":{"color":"#000000","chip":"#ffffff","light":false},"line":"\\(rate)","limit":null,"keys":{"day":"\\(day)","merchantId":"costco","cardId":"\\(card)","ruleId":null,"creditId":null,"capId":null,"period":null,"until":null}}
    """.utf8))
}

func show(_ session: ShoppingSession, _ pending: ShoppingSession.Pending, row: ShoppingRow, still: @escaping () -> Bool = { true }) async -> Bool {
    await session.show(pending, stores: [.init(place: pending.places.first!, row: row, meters: nil)], still: still)
}

// Links
let token = UUID().uuidString
let pickURL = AppLink.pick(token).url
line("pick url", pickURL.absoluteString == "earnrate://pick?k=\\(token)")
line("pick round trip", AppLink(pickURL) == .pick(token))
line("lowercase read as the same", AppLink(URL(string: "earnrate://pick?k=\\(token.lowercased())")!) == .pick(token))
line("here url", AppLink.here.url.absoluteString)
line("here round trip", AppLink(AppLink.here.url) == .here)
line("not a random link", AppLink(URL(string: "earnrate://pick?k=amex-gold")!) == nil)
line("no link", AppLink(URL(string: "earnrate://pick")!) == nil)
line("other scheme", AppLink(URL(string: "https://earnrate.dev/pick?k=\\(token)")!) == nil)

// Faces
let deadline = clock.now.addingTimeInterval(3600)
let pick = row("card").shown
func link(_ state: ShoppingAttributes.ContentState, stale: Bool = false, redacted: Bool = false, now: Date = clock.now) -> String {
    ShoppingFace(state, deadline: deadline, stale: stale, redacted: redacted, now: now).link(state)?.absoluteString ?? "none"
}
line("face pick", link(.arrived(pick, link: token)) == pickURL.absoluteString)
line("face hidden", link(.arrived(pick, link: token), redacted: true) == pickURL.absoluteString)
line("face expired", link(.arrived(pick, link: token), stale: true))
line("face waiting", link(.waiting))
line("face over", link(.waiting, stale: true))
line("face ended", link(.ended))
line("face expired after the hour", link(.arrived(pick, link: token), stale: true, now: deadline))

// Reopening
let fake = Fake()
let session = ShoppingSession(activities: fake, now: { clock.now })
line("no trip", session.reopen(token) == nil)
_ = session.start(foreground: true)
clock.advance(30)
_ = await show(session, session.arriving(at: ["a"], on: clock.now)!, row: row("gold"))
let first = session.stop!.link
line("sent the stop's link", fake.sent.last == .arrived(row("gold").shown, link: first))
let sentBefore = fake.sent.count
let opened = session.reopen(first)
line("reopened place", opened?.place ?? "none")
line("reopened card", opened?.card ?? "none")
line("reopen sent nothing", fake.sent.count == sentBefore)
line("reopen kept the stop", session.stop?.link == first)
line("another link", session.reopen(UUID().uuidString) == nil)
clock.advance(30)
_ = await show(session, session.arriving(at: ["b"], on: clock.now)!, row: row("cash"))
let second = session.stop!.link
line("links differ per stop", first != second)
line("replaced stop's link", session.reopen(first) == nil)
line("new stop's link", session.reopen(second)?.place ?? "none")
clock.advance(601)
line("past its ten minutes", session.reopen(second) == nil)
clock.advance(30)
_ = await show(session, session.arriving(at: ["c"], on: clock.now)!, row: row("gold"))
let third = session.stop!.link
session.left("c", on: clock.now)
line("left the store", session.reopen(third) == nil)
clock.advance(30)
_ = await show(session, session.arriving(at: ["d"], on: clock.now)!, row: row("gold"))
let fourth = session.stop!.link
session.end()
line("trip ended", session.reopen(fourth) == nil)
_ = session.start(foreground: true)
line("next trip", session.reopen(fourth) == nil)
clock.advance(30)
_ = await show(session, session.arriving(at: ["e"], on: clock.now)!, row: row("gold"))
let fifth = session.stop!.link
fake.states = fake.states.mapValues { _ in .dismissed }
line("dismissed", session.reopen(fifth) == nil)

_ = session.start(foreground: true)
let overlap = session.arriving(at: ["a", "b"], on: clock.now)!
let same: [ShoppingSession.Stop.Store] = [
    .init(place: "a", row: row("gold"), meters: nil),
    .init(place: "b", row: row("gold", "Target"), meters: nil),
]
_ = await session.show(overlap, stores: same)
line("matching", fake.sent.last?.pick?.store ?? "none")
let overlapLink = session.stop!.link
line("no guessed store", session.reopen(overlapLink) == nil)
session.left("b", on: clock.now)
await session.settled()
line("remaining store", fake.sent.last?.pick?.store ?? "none")
line("old overlap still opens Here", session.reopen(overlapLink) == nil)
line("remaining store link", session.reopen(session.stop!.link)?.place ?? "none")
let long = session.arriving(at: ["a", "b"], on: clock.now)!
_ = await session.show(long, stores: [same[0], .init(place: "b", row: row("gold", "A very long name for a supermarket"), meters: nil)])
line("long", fake.sent.last?.pick?.store ?? "none")

session.left("b", on: clock.now)
clock.advance(30)
let rates = session.arriving(at: ["a", "b"], on: clock.now)!
_ = await session.show(rates, stores: [same[0], .init(place: "b", row: row("gold", "Target", "3% cash back"), meters: nil)])
if case .arrived(let first, _, let second, _) = fake.sent.last {
    line("same card different rates", first.line == "2% cash back" && second?.line == "3% cash back")
}

session.left("b", on: clock.now)
clock.advance(30)
let split = session.arriving([("a", clock.now.addingTimeInterval(-20)), ("b", clock.now)])!
_ = await session.show(split, stores: same)
line("split expires from earliest", session.stop?.expires == clock.now.addingTimeInterval(580))
session.left("b", on: clock.now.addingTimeInterval(-10))
line("old exit kept both stores", session.stop?.places == ["a", "b"])
session.left("b", on: clock.now)
await session.settled()
line("current exit removed its store", session.stop?.places == ["a"])

func showArrivals(_ file: String, _ arrivals: [(place: String, meters: Double?)]) async -> ShoppingAttributes.ContentState? {
    clock.advance(30)
    let data = try! Data(contentsOf: URL(fileURLWithPath: file))
    let table = ShoppingTable(data, generation: session.tableGeneration, basis: "")!
    session.use(table)
    let pending = session.arriving(at: arrivals.map(\\.place), on: clock.now)!
    let stores = arrivals.compactMap { entry in
        session.row(place: entry.place, on: table.day).map {
            ShoppingSession.Stop.Store(place: entry.place, row: $0, meters: entry.meters)
        }
    }
    let shown = await session.show(pending, stores: stores)
    return shown ? fake.sent.last : nil
}

func describe(_ state: ShoppingAttributes.ContentState?) -> String {
    guard case .arrived(let first, _, let second, let more) = state else { return "nothing" }
    if let second {
        return "\\(first.name), \\(second.name), +\\(more ?? 0) more, limits omitted \\(first.limit == nil && second.limit == nil)"
    }
    return "\\(first.name) at \\(first.store)"
}

let different = CommandLine.arguments[1]
let partial = CommandLine.arguments[2]
let labels = [("target", 80.0), ("whole-foods", 15.0)]
if let pair = await showArrivals(different, labels) {
    line("different", describe(pair))
    line("pair opens Here", link(pair))
    let expires = session.stop!.expires
    line("pair lasts ten minutes", expires == clock.now.addingTimeInterval(600))
    session.left("whole-foods", on: clock.now)
    await session.settled()
    line("pair exit", describe(fake.sent.last))
    line("pair exit keeps expiry", session.stop?.expires == expires)
}
line("three", describe(await showArrivals(different, labels + [("shell", 25)])))
line("unknown distances", describe(await showArrivals(different, [("target", nil), ("whole-foods", nil)])))
line("one withheld", describe(await showArrivals(partial, [("in-n-out", 5), ("target", 10)])))
line("all withheld", describe(await showArrivals(partial, [("in-n-out", 5), ("chick-fil-a", 10)])))

// A launch since the tap: a new session never knows the old stop.
let relaunched = ShoppingSession(activities: Fake(), now: { clock.now })
line("cold open", relaunched.reopen(fifth) == nil)
`

describe.skipIf(!swiftc)('the trip link opens only the stop showing', () => {
  let dir = ''
  let lines: string[] = []
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-lock-route-'))
    const attributes = (await swift('Shared/ShoppingAttributes.swift'))
      .replace('import ActivityKit\n', '')
      .replace(': ActivityAttributes', ': Codable')
    const session = await swift('earnrate/ShoppingSession.swift')
    const views = await swift('Shared/ShoppingViews.swift')
    const sheet = await swift('Shared/SharedSheet.swift')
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
      'Faces.swift': [
        'import Foundation',
        declaration(views, 'enum ShoppingWords'),
        declaration(views, 'enum ShoppingFace: Equatable'),
        declaration(sheet, 'nonisolated enum AppLink'),
        '',
      ].join('\n\n'),
      'Session.swift': [
        'import Foundation',
        'import Observation',
        declaration(session, 'protocol ShoppingActivities'),
        declaration(session, '@Observable final class ShoppingSession'),
        declaration(session, 'enum ShoppingLength'),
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
        path.join(dir, 'route'),
        ...Object.keys(files).map((name) => path.join(dir, name)),
      ],
      { timeout: 180_000 },
    )
    useCatalog(await loadCatalog())
    const places = [
      ['target', 'Target'],
      ['whole-foods', 'Whole Foods Market'],
      ['shell', 'Shell'],
      ['in-n-out', 'In-N-Out'],
      ['chick-fil-a', 'Chick-fil-A'],
    ].flatMap(([id, query]) =>
      id && query ? [{ id, query, exact: true }] : [],
    )
    const today = '2026-12-06'
    const wallets = [
      {
        cards: [
          { id: 'amex-gold' },
          { id: 'citi-double-cash' },
          { id: 'wells-fargo-autograph' },
        ],
      },
      {
        cards: [
          { id: 'barclays-jetblue-plus' },
          { id: 'capital-one-quicksilver' },
        ],
        valuations: { 'trueblue-points': 1.35 },
      },
    ]
    const tables = await Promise.all(
      wallets.map(async (wallet, i) => {
        const file = path.join(dir, `table-${String(i)}.json`)
        const table = shoppingTable({ wallet, places, today })
        await writeFile(file, JSON.stringify(table))
        return file
      }),
    )
    lines = (await run(path.join(dir, 'route'), tables)).stdout
      .trim()
      .split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  const said = (label: string) => {
    const found = lines.find((l) => l.startsWith(`${label} `))
    if (found === undefined) throw new Error(`${label} not printed`)
    return found.slice(label.length + 1)
  }

  test('matching picks share one row without guessing which store', () => {
    expect(said('matching')).toBe('Costco, Target')
    expect(said('long')).toBe('2 stores nearby')
    expect(said('no guessed store')).toBe('true')
    expect(said('remaining store')).toBe('Costco')
    expect(said('old overlap still opens Here')).toBe('true')
    expect(said('remaining store link')).toBe('a')
    expect(said('same card different rates')).toBe('true')
    expect(said('split expires from earliest')).toBe('true')
    expect(said('old exit kept both stores')).toBe('true')
    expect(said('current exit removed its store')).toBe('true')
  })

  test('two different picks show nearest first and an exit keeps the other pick and expiry', () => {
    expect(said('different')).toBe(
      'Amex Gold, Citi Double Cash, +0 more, limits omitted true',
    )
    expect(said('pair opens Here')).toBe('earnrate://here')
    expect(said('pair lasts ten minutes')).toBe('true')
    expect(said('pair exit')).toBe('Citi Double Cash at Target')
    expect(said('pair exit keeps expiry')).toBe('true')
  })

  test('three different picks show the nearest two and count the third', () => {
    expect(said('three')).toBe(
      'Amex Gold, Wells Fargo Autograph, +1 more, limits omitted true',
    )
    expect(said('unknown distances')).toBe(
      'Citi Double Cash, Amex Gold, +0 more, limits omitted true',
    )
  })

  test('payment holds leave one ordinary pick or no pick at all', () => {
    expect(said('one withheld')).toBe(
      'Capital One Quicksilver Cash Rewards at Target',
    )
    expect(said('all withheld')).toBe('nothing')
  })

  test('a link carries only a random id, read back only as one', () => {
    expect(said('pick url')).toBe('true')
    expect(said('pick round trip')).toBe('true')
    expect(said('lowercase read as the same')).toBe('true')
    expect(said('here url')).toBe('earnrate://here')
    expect(said('here round trip')).toBe('true')
    expect(said('not a random link')).toBe('true')
    expect(said('no link')).toBe('true')
    expect(said('other scheme')).toBe('true')
  })

  test('a pick, shown or hidden, opens its store; anything else opens Card for here', () => {
    expect(said('face pick')).toBe('true')
    expect(said('face hidden')).toBe('true')
    expect(said('face expired')).toBe('earnrate://here')
    expect(said('face waiting')).toBe('earnrate://here')
    expect(said('face over')).toBe('none')
    expect(said('face ended')).toBe('none')
    expect(said('face expired after the hour')).toBe('none')
  })

  test('the stop showing reopens its place and the card it showed, changing nothing', () => {
    expect(said('no trip')).toBe('true')
    expect(said("sent the stop's link")).toBe('true')
    expect(said('reopened place')).toBe('a')
    expect(said('reopened card')).toBe('gold')
    expect(said('reopen sent nothing')).toBe('true')
    expect(said('reopen kept the stop')).toBe('true')
    expect(said('another link')).toBe('true')
    expect(said('links differ per stop')).toBe('true')
    expect(said("new stop's link")).toBe('b')
  })

  test('a replaced, expired, left, ended, dismissed or relaunched stop opens nothing of it', () => {
    expect(said("replaced stop's link")).toBe('true')
    expect(said('past its ten minutes')).toBe('true')
    expect(said('left the store')).toBe('true')
    expect(said('trip ended')).toBe('true')
    expect(said('next trip')).toBe('true')
    expect(said('dismissed')).toBe('true')
    expect(said('cold open')).toBe('true')
  })
})
