import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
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
      'Route.place(place.query, kind: place.kind, from: picked ? "picked" : nil, at: Spot(place), shown: shown, tap: tap)',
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
      'case .place(let name, let kind, let from, let at, let shown, let tap, let use):',
    )
    expect(app).toContain(
      '.id("\\(name)|\\(kind ?? "")|\\(shown ?? "")|\\(tap ?? "")|\\(use?.delivery ?? "")")',
    )
    expect(app).toContain('personal: shown != nil')
  })

  test('the answer is worked out again in personal scope and says when it changed', async () => {
    const app = await swift('earnrate/EarnrateApp.swift')
    expect(app).toContain(
      'case place(String, kind: String?, from: String? = nil, at: Spot? = nil, shown: String? = nil, tap: String? = nil,',
    )
    expect(app).toContain(
      'AnswerScreen(query: name, kind: kind, kindFrom: from, whole: true, at: at, personal: shown != nil, shown: shown, use: use)',
    )
    const screen = await swift('earnrate/AnswerScreen.swift')
    expect(screen).toMatch(
      /if let shown, shown != pick\.cardId, answer\.scope == \.yours \{\s*Label\(ShoppingCopy\.changed,/,
    )
    // The explanation the hard rule asks for stays on the pick.
    expect(screen).toMatch(
      /if !pairing, let explanation = answer\.pick\?\.compact\?\.explanation \{\s*AnswerExplanation\(/,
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
_ = await session.show(session.arriving(at: ["a"], on: clock.now)!, row: row("gold"))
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
_ = await session.show(session.arriving(at: ["b"], on: clock.now)!, row: row("cash"))
let second = session.stop!.link
line("links differ per stop", first != second)
line("replaced stop's link", session.reopen(first) == nil)
line("new stop's link", session.reopen(second)?.place ?? "none")
clock.advance(601)
line("past its ten minutes", session.reopen(second) == nil)
clock.advance(30)
_ = await session.show(session.arriving(at: ["c"], on: clock.now)!, row: row("gold"))
let third = session.stop!.link
session.left("c", on: clock.now)
line("left the store", session.reopen(third) == nil)
clock.advance(30)
_ = await session.show(session.arriving(at: ["d"], on: clock.now)!, row: row("gold"))
let fourth = session.stop!.link
session.end()
line("trip ended", session.reopen(fourth) == nil)
_ = session.start(foreground: true)
line("next trip", session.reopen(fourth) == nil)
clock.advance(30)
_ = await session.show(session.arriving(at: ["e"], on: clock.now)!, row: row("gold"))
let fifth = session.stop!.link
fake.states = fake.states.mapValues { _ in .dismissed }
line("dismissed", session.reopen(fifth) == nil)

_ = session.start(foreground: true)
if let overlap = session.arriving(at: ["a", "b"], on: clock.now) {
    let firstRow = row("gold")
    let same = overlap.pick([firstRow, row("gold", "Target")])
    line("matching", same?.store ?? "none")
    line("long", overlap.pick([firstRow, row("gold", "A very long name for a supermarket")])?.store ?? "none")
    line("different cards", overlap.pick([firstRow, row("cash")]) == nil)
    line("different rates", overlap.pick([firstRow, row("gold", "Target", "3% cash back")]) == nil)
    line("missing", overlap.pick([firstRow]) == nil)
    if let same, await session.show(overlap, row: same), let stop = session.stop {
        line("no guessed store", session.reopen(stop.link) == nil)
        session.left("b", on: clock.now)
        line("either exit", session.stop == nil)
    }
}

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
    lines = (await run(path.join(dir, 'route'))).stdout.trim().split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  const said = (label: string) => {
    const found = lines.find((l) => l.startsWith(`${label} `))
    if (found === undefined) throw new Error(`${label} not printed`)
    return found.slice(label.length + 1)
  }

  test('overlapping stores show only a shared card and rate without guessing a store', () => {
    expect(said('matching')).toBe('Costco, Target')
    expect(said('long')).toBe('2 stores nearby')
    expect(said('different cards')).toBe('true')
    expect(said('different rates')).toBe('true')
    expect(said('missing')).toBe('true')
    expect(said('no guessed store')).toBe('true')
    expect(said('either exit')).toBe('true')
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
