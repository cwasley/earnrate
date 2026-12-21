import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { lockPick, useCatalog } from '../ios/engine/entry.ts'
import { SCREENS } from '../scripts/ios-sim.ts'
import { loadCatalog } from '../src/data/load.ts'
import { CARD_CHIP, cardArtTones, cardColor } from '../src/format/card-art.ts'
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

const catalog = await loadCatalog()
useCatalog(catalog)

describe('the Debug fixtures are picks as the engine words them', () => {
  const TODAY = '2026-12-06'
  const wallets: Record<string, { query: string; wallet: unknown }> = {
    credit: {
      query: 'Lyft',
      wallet: {
        cards: [
          {
            id: 'amex-delta-skymiles-reserve',
            enrolled: ['rideshare'],
            credit_usage: { rideshare: { period: '2026-12', used: 4 } },
          },
          { id: 'citi-double-cash' },
        ],
      },
    },
    cap: {
      query: 'Whole Foods Market',
      wallet: {
        cards: [
          {
            id: 'amex-blue-cash-preferred',
            cap_usage: { 'us-supermarkets': { period: '2026', spent: 5920 } },
          },
          { id: 'citi-double-cash' },
        ],
      },
    },
    rate: {
      query: 'Target',
      wallet: { cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }] },
    },
  }

  test('each fixture matches lockPick for its wallet', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    const fixture =
      /static let (\w+) = ShoppingAttributes\.Pick\(\s*store: "([^"]*)",\s*name: "([^"]*)",\s*art: CardArt\(color: "([^"]*)", chip: "([^"]*)", light: (true|false)\),\s*line: "([^"]*)",\s*limit: (nil|"[^"]*")\s*\)/g
    const found = [...views.matchAll(fixture)]
    expect(found.map((m) => m[1])).toEqual(Object.keys(wallets))
    for (const [
      ,
      name,
      store,
      card,
      color,
      chip,
      light,
      line,
      limit,
    ] of found) {
      const asked = wallets[name ?? '']
      if (!asked) throw new Error(`no wallet for ${String(name)}`)
      const { pick } = lockPick({ ...asked, today: TODAY })
      expect(pick, name).not.toBeNull()
      if (!pick) continue
      const art = cardColor(catalog, pick.cardId)
      expect(
        {
          store,
          card,
          color,
          chip,
          light: light === 'true',
          line,
          limit: limit === 'nil' ? null : limit?.slice(1, -1),
        },
        name,
      ).toEqual({
        store: pick.store,
        card: pick.name,
        color: art,
        chip: CARD_CHIP,
        light: cardArtTones(art).stripe === '#000',
        line: pick.line,
        limit: pick.limit,
      })
    }
  })
})

describe('what the layouts may show', () => {
  test('the activity carries only what a stop shows, never its ids', async () => {
    const attributes = await swift('Shared/ShoppingAttributes.swift')
    const pick = declaration(attributes, 'struct Pick: Codable, Hashable')
    const fields = [...pick.matchAll(/^ {4}let (\w+):/gm)].map((m) => m[1])
    expect(fields).toEqual(['store', 'name', 'art', 'line', 'limit'])
    expect(attributes).toMatch(
      /nonisolated struct ShoppingAttributes: ActivityAttributes \{\n {2}let started: Date\n/,
    )
    const session = await swift('earnrate/ShoppingSession.swift')
    expect(session).toContain(
      'await activities.update(trip.id, shown.state, stale: pending.expires)',
    )
    expect(session).toMatch(
      /func show\(_ pending: Pending, stores: \[Stop\.Store\], still:/,
    )
    const table = await swift('earnrate/ShoppingTable.swift')
    expect(table).toContain(
      'ShoppingAttributes.Pick(store: store, name: name, art: art, line: line, limit: limit)',
    )
  })

  test('compact and minimal layouts show only a swatch and store count', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    const mark = declaration(views, 'struct ShoppingIslandMark')
    expect(mark).not.toMatch(/\.store\b|\.name\b|\.line\b|\.limit\b/)
    expect(mark).toContain('swatch(first.art)')
    const small = declaration(views, 'struct ShoppingSmallView')
    expect(small).toContain('ShoppingStoreRows(first: first, second: second')
    const activity = await swift('earnrateWidgets/ShoppingActivity.swift')
    expect(activity).toContain('.supplementalActivityFamilies([.small])')
    expect(activity).toMatch(
      /case \.small: ShoppingSmallView\(face: face\)[\s\S]*default: ShoppingLockView\(face: face, height: /,
    )
    const island = declaration(activity, 'dynamicIsland: { context in')
    for (const position of ['leading', 'trailing', 'minimal'])
      expect(island).toContain(
        `ShoppingIslandMark(face: $0, position: .${position})`,
      )
    expect(activity).toMatch(/redacted: !redaction\.isEmpty\)\)/)
  })

  test('the whole pick is private, read in order, and gives way when it will not fit', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    const lock = declaration(views, 'struct ShoppingLockView')
    const whole = lock.slice(lock.indexOf('private func whole('))
    expect(whole).toMatch(
      /\.privacySensitive\(\)\s*\.accessibilityElement\(children: \.ignore\)\s*\.accessibilityLabel\(pick\.spoken\)\s*\.accessibilityHint\(ShoppingWords\.opens\)/,
    )
    expect(lock).toMatch(
      /HeightBudget\(height: height\) \{\s*ViewThatFits\(in: \.vertical\) \{\s*whole\(pick\)/,
    )
    expect(lock).toContain(
      'title: pick.store, detail: ShoppingWords.tap, sensitive: true',
    )
    expect(lock).toMatch(
      /static let lockPadding: CGFloat = 16\s*static let lockHeight: CGFloat = 160 - 2 \* lockPadding/,
    )
    const activity = await swift('earnrateWidgets/ShoppingActivity.swift')
    expect(activity).toContain(
      'default: ShoppingLockView(face: face, height: ShoppingLockView.lockHeight).padding(ShoppingLockView.lockPadding)',
    )
    expect(lock).toContain('.dynamicTypeSize(...DynamicTypeSize.xxxLarge)')
    expect(lock).not.toMatch(/lineLimit/)
  })

  test('the store-only fallback is private like the whole pick, to VoiceOver too', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    const lock = declaration(views, 'struct ShoppingLockView')
    const status = lock.slice(lock.indexOf('private func status('))
    expect(status).toMatch(/sensitive: Bool = false\) -> some View/)
    expect(status).toMatch(
      /\.privacySensitive\(sensitive\)\s*\.accessibilityElement\(children: \.ignore\)\s*\.accessibilityLabel\(/,
    )
    for (const call of lock.matchAll(
      /status\(glyph: [^\n]*title: pick\.[^\n]*\)/g,
    ))
      expect(call[0]).toContain('sensitive: true')
  })

  test('the expanded Island gives way within its own height budget', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    expect(views).toMatch(
      /static let islandHeight: CGFloat = 160 - 37 - lockPadding/,
    )
    expect(views).toMatch(
      /whole\(pick\)\s*if island \{\s*status\([^\n]*title: pick.name, detail: pick.store, sensitive: true\)\s*\}\s*if island \{\s*status\([^\n]*title: pick.name, detail: nil, sensitive: true\)/,
    )
    const activity = await swift('earnrateWidgets/ShoppingActivity.swift')
    const island = declaration(activity, 'dynamicIsland: { context in')
    expect(island).toContain(
      'ShoppingLockView(face: $0, island: true, height: ShoppingLockView.islandHeight)',
    )
    expect(island).not.toMatch(/ShoppingLockView\(face: \$0, island: true\)/)
    const app = await swift('earnrate/EarnrateApp.swift')
    expect(declaration(app, 'private struct ShoppingMock')).toContain(
      'island: true, height: ShoppingLockView.islandHeight)',
    )
  })

  test('a stop past its time never asks for a tap, since it can outlast the trip', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    const lock = declaration(views, 'struct ShoppingLockView')
    const expired = lock.slice(
      lock.indexOf('case .expired:'),
      lock.indexOf('case .hidden:'),
    )
    expect(expired).toContain(
      'status(glyph: "creditcard", title: ShoppingWords.cardForHere, detail: nil)',
    )
    const words = declaration(views, 'enum ShoppingWords')
    const tapping = [
      ...words.matchAll(/static let (\w+) = "([^"]*\btap\b[^"]*)"/gi),
    ].map((m) => m[1])
    expect(tapping).toEqual(['tap'])
    for (const name of tapping) {
      expect(expired).not.toContain(`ShoppingWords.${String(name)}`)
      const over = lock.slice(
        lock.indexOf('case .over:'),
        lock.indexOf('case .expired:'),
      )
      expect(over).not.toContain(`ShoppingWords.${String(name)}`)
    }
  })

  test('the compact waiting title comes from ShoppingWords', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    const words = declaration(views, 'enum ShoppingWords')
    expect(words).toContain('static let watching = "Watching"')
    expect(views).toContain('case .waiting: ShoppingWords.watching')
  })

  test('the words are short, plain and shared with the settings', async () => {
    const views = await swift('Shared/ShoppingViews.swift')
    const words = declaration(views, 'enum ShoppingWords')
    const said = [...words.matchAll(/static let \w+ = "([^"]*)"/g)].map(
      (m) => m[1] ?? '',
    )
    expect(said.length).toBeGreaterThan(5)
    for (const text of said) {
      expect(text.length, text).toBeLessThanOrEqual(24)
      expect(text, text).not.toMatch(/[-−]|\bapple\b/i)
    }
    const session = await swift('earnrate/ShoppingSession.swift')
    expect(session).toContain('static let waiting = ShoppingWords.waiting')
    expect(session).toMatch(
      /static func until\(_ deadline: Date\) -> String \{\s*ShoppingWords\.until\(deadline\)/,
    )
  })
})

describe('the Debug states draw fixtures without a trip or location', () => {
  test('the sweep opens each page of layouts', () => {
    const opened = SCREENS.map((s) => s.open)
    for (const page of [
      'widgets:shopping',
      'widgets:shopping-more',
      'widgets:shopping-island',
    ])
      expect(opened).toContain(page)
  })

  test('the pages and the demo activity start nothing', async () => {
    const app = await swift('earnrate/EarnrateApp.swift')
    const mock = declaration(app, 'private struct ShoppingMock')
    expect(mock).not.toMatch(
      /StoreNudges|ShoppingSession|CLLocation|Activity\.request/,
    )
    expect(mock).toMatch(/\[\.rate, \.expired, \.hidden, \.over\]/)
    const session = await swift('earnrate/ShoppingSession.swift')
    const demo = declaration(session, 'static func demo(')
    expect(demo).not.toMatch(/StoreNudges|ShoppingSession|CLLocation|changed/)
    expect(demo).toContain('pushType: nil')
    const model = await swift('earnrate/AppModel.swift')
    expect(model).toMatch(
      /#if DEBUG[\s\S]*if let demo = UserDefaults\.standard\.string\(forKey: "EarnrateShoppingDemo"\) \{\s*SystemShoppingActivities\.demo\(demo\)/,
    )
  })
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const HARNESS = `import Foundation

func line(_ label: String, _ value: String) { print("\\(label) \\(value)") }
let deadline = Date(timeIntervalSince1970: 1_800_003_600)
let art = CardArt(color: "#1d3f7a", chip: "#d9c08a", light: false)
let cap = ShoppingAttributes.Pick(store: "Whole Foods Market", name: "Amex Blue Cash Preferred", art: art, line: "6% cash back", limit: "$80 more spending earns this rate this year.")
let rate = ShoppingAttributes.Pick(store: "Target", name: "Citi Double Cash", art: art, line: "2% cash back", limit: nil)
let link = UUID().uuidString

func face(_ state: ShoppingAttributes.ContentState, stale: Bool = false, redacted: Bool = false, now: Date = deadline.addingTimeInterval(-60)) -> String {
    switch ShoppingFace(state, deadline: deadline, stale: stale, redacted: redacted, now: now) {
    case .waiting(let until): "waiting \\(until == deadline)"
    case .timeOnly(let until): "time only \\(until == deadline)"
    case .pick(let pick): "pick \\(pick.store)"
    case .stores(let first, let second, let more): "stores \\(first.store), \\(second.store), \\(more ?? 0) more"
    case .over: "over"
    case .expired: "expired"
    case .hidden: "hidden"
    }
}
line("waiting", face(.waiting))
line("waiting stale", face(.waiting, stale: true))
line("waiting redacted", face(.waiting, redacted: true))
line("time only", face(.timeOnly, redacted: true))
line("time only ended", face(.timeOnly, now: deadline))
line("time only link", ShoppingFace(.timeOnly, deadline: deadline, stale: false, redacted: false, now: deadline.addingTimeInterval(-60)).link(.timeOnly)!.absoluteString)
line("pick", face(.arrived(cap, link: link)))
line("pick stale", face(.arrived(cap, link: link), stale: true))
line("pick redacted", face(.arrived(cap, link: link), redacted: true))
line("pick stale redacted", face(.arrived(cap, link: link), stale: true, redacted: true))
line("ended", face(.ended))
line("pick stale at the hour", face(.arrived(cap, link: link), stale: true, now: deadline))
line("pick stale after the hour", face(.arrived(cap, link: link), stale: true, now: deadline.addingTimeInterval(3600)))
line("pick stale redacted at the hour", face(.arrived(cap, link: link), stale: true, redacted: true, now: deadline))
line("spoken cap", cap.spoken)
line("spoken rate", rate.spoken)

let long = ShoppingAttributes.Pick(
    store: String(repeating: "S", count: 200), name: String(repeating: "N", count: 120), art: art,
    line: String(repeating: "L", count: 80), limit: String(repeating: "M", count: 80)
)
let encoder = JSONEncoder()
let bytes = try! encoder.encode(ShoppingAttributes(started: deadline)).count + encoder.encode(ShoppingAttributes.ContentState.arrived(long, link: link)).count
line("bytes", "\\(bytes)")
let pair = ShoppingAttributes.ContentState.arrived(cap.withoutLimit, link: link, second: rate, more: 1)
let pairBytes = try! encoder.encode(ShoppingAttributes(started: deadline)).count + encoder.encode(pair).count
line("pair bytes", "\\(pairBytes)")
line("pair shown", face(pair))
line("pair stale", face(pair, stale: true))
line("pair redacted", face(pair, redacted: true))
let shownPair = ShoppingFace(pair, deadline: deadline, stale: false, redacted: false, now: deadline.addingTimeInterval(-60))
let hiddenPair = ShoppingFace(pair, deadline: deadline, stale: false, redacted: true, now: deadline.addingTimeInterval(-60))
line("pair link", shownPair.link(pair)!.absoluteString)
line("hidden pair link", hiddenPair.link(pair)!.absoluteString)
line("pair decodes", "\\((try! JSONDecoder().decode(ShoppingAttributes.ContentState.self, from: encoder.encode(pair))) == pair)")
let sent = try! JSONSerialization.jsonObject(with: encoder.encode(ShoppingAttributes.ContentState.arrived(cap, link: link))) as! [String: Any]
let arrived = sent["arrived"] as! [String: Any]
let legacy = try! JSONSerialization.data(withJSONObject: ["arrived": ["_0": arrived["_0"]!, "link": link]])
let decoded = try! JSONDecoder().decode(ShoppingAttributes.ContentState.self, from: legacy)
line("legacy decodes", "\\(decoded == .arrived(cap, link: link))")
let shown = (arrived["_0"] as! [String: Any]).keys.sorted()
line("keys", shown.joined(separator: ","))
line("arrived keys", arrived.keys.sorted().joined(separator: ","))
line("link is the random one", "\\(arrived["link"] as! String == link && UUID(uuidString: link) != nil)")
`

describe.skipIf(!swiftc)('the layouts decide what shows', () => {
  let dir = ''
  let lines: string[] = []
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-lock-layouts-'))
    const attributes = (await swift('Shared/ShoppingAttributes.swift'))
      .replace('import ActivityKit\n', '')
      .replace(': ActivityAttributes', ': Codable')
    const views = await swift('Shared/ShoppingViews.swift')
    const art = await swift('Shared/CardDrawing.swift')
    const sheet = await swift('Shared/SharedSheet.swift')
    const files: Record<string, string> = {
      'Attributes.swift': attributes,
      'Art.swift': `import Foundation\n\n${declaration(art, 'nonisolated struct CardArt')}\n`,
      'Faces.swift': [
        'import Foundation',
        declaration(views, 'enum ShoppingWords'),
        declaration(views, 'enum ShoppingFace: Equatable'),
        declaration(sheet, 'nonisolated enum AppLink'),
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
        path.join(dir, 'layouts'),
        ...Object.keys(files).map((name) => path.join(dir, name)),
      ],
      { timeout: 180_000 },
    )
    lines = (await run(path.join(dir, 'layouts'))).stdout.trim().split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  const said = (label: string) => {
    const found = lines.find((l) => l.startsWith(`${label} `))
    if (found === undefined) throw new Error(`${label} not printed`)
    return found.slice(label.length + 1)
  }

  test('waiting shows the trip until its hour, then that it ended', () => {
    expect(said('waiting')).toBe('waiting true')
    expect(said('waiting redacted')).toBe('waiting true')
    expect(said('waiting stale')).toBe('over')
    expect(said('ended')).toBe('over')
  })

  test('a restored session displays just the deadline and opens Card for here', () => {
    expect(said('time only')).toBe('time only true')
    expect(said('time only ended')).toBe('over')
    expect(said('time only link')).toBe('earnrate://here')
  })

  test('a pick past its time or hidden by the system shows nothing of it', () => {
    expect(said('pick')).toBe('pick Whole Foods Market')
    expect(said('pick stale')).toBe('expired')
    expect(said('pick redacted')).toBe('hidden')
    expect(said('pick stale redacted')).toBe('expired')
  })

  test("a stop that goes stale at the trip's hour shows that shopping ended", () => {
    expect(said('pick stale at the hour')).toBe('over')
    expect(said('pick stale after the hour')).toBe('over')
    expect(said('pick stale redacted at the hour')).toBe('over')
  })

  test('VoiceOver reads the store, card, rule and limit in order', () => {
    expect(said('spoken cap')).toBe(
      'Whole Foods Market. Amex Blue Cash Preferred. 6% cash back. $80 more spending earns this rate this year.',
    )
    expect(said('spoken rate')).toBe('Target. Citi Double Cash. 2% cash back.')
  })

  test('two picks stay private, expire together and preserve the old payload', () => {
    expect(said('pair shown')).toBe('stores Whole Foods Market, Target, 1 more')
    expect(said('pair stale')).toBe('expired')
    expect(said('pair redacted')).toBe('hidden')
    expect(said('pair link')).toBe('earnrate://here')
    expect(said('hidden pair link')).toBe('earnrate://here')
    expect(said('pair decodes')).toBe('true')
    expect(said('legacy decodes')).toBe('true')
    expect(Number(said('pair bytes'))).toBeLessThan(1024)
  })

  test("the activity stays well under ActivityKit's 4 KB and holds no ids", () => {
    expect(Number(said('bytes'))).toBeLessThan(1024)
    expect(said('keys')).toBe('art,limit,line,name,store')
    expect(said('arrived keys')).toBe('_0,link')
    expect(said('link is the random one')).toBe('true')
  })
})

const BUDGET_HARNESS = `import SwiftUI

func shown(_ budget: CGFloat?, first: CGFloat, offered: CGFloat? = nil) -> Int {
    let view = HeightBudget(height: budget) {
        ViewThatFits(in: .vertical) {
            Color.red.frame(width: 10, height: first)
            Color.blue.frame(width: 10, height: 40)
        }
    }
    let renderer = ImageRenderer(content: view)
    renderer.scale = 1
    if let offered { renderer.proposedSize = ProposedViewSize(width: 10, height: offered) }
    return renderer.cgImage?.height ?? -1
}
print("unbudgeted \\(shown(nil, first: 150))")
print("offered none \\(shown(100, first: 150))")
print("offered more \\(shown(100, first: 150, offered: 300))")
print("fits \\(shown(100, first: 60))")

func pair(_ face: ShoppingFace, width: CGFloat = 330, height: CGFloat = 128, size: DynamicTypeSize = .large, island: Bool = false) -> String {
    let renderer = ImageRenderer(content: ShoppingLockView(face: face, island: island, height: height)
        .dynamicTypeSize(size))
    renderer.proposedSize = ProposedViewSize(width: width, height: height)
    guard let image = renderer.cgImage,
          let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
          let bitmap = CGContext(data: nil, width: image.width, height: image.height,
              bitsPerComponent: 8, bytesPerRow: image.width * 4, space: colorSpace,
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let pixels = bitmap.data?.assumingMemoryBound(to: UInt8.self) else { return "no image" }
    bitmap.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    func contains(_ red: Int, _ green: Int, _ blue: Int) -> Bool {
        stride(from: 0, to: image.width * image.height * 4, by: 4).contains { i in
            pixels[i + 3] == 255 && abs(Int(pixels[i]) - red) < 3 &&
                abs(Int(pixels[i + 1]) - green) < 3 && abs(Int(pixels[i + 2]) - blue) < 3
        }
    }
    return "\\(image.height) \\(contains(29, 63, 122)) \\(contains(106, 167, 168))"
}

let normal = ShoppingFace.stores(.cap.withoutLimit, .rate, more: nil)
let longer = ShoppingFace.stores(.credit.withoutLimit, .rate, more: 1)
let redacted = ShoppingFace(.arrived(.cap, link: "fixture", second: .rate), deadline: .distantFuture, stale: false, redacted: true)
print("normal pair \\(pair(normal))")
print("tight pair \\(pair(normal, height: 64))")
print("island pair \\(pair(normal, island: true))")
print("hidden art \\(pair(redacted))")
print("large long pair \\(pair(longer, width: 280, size: .accessibility5))")
`

describe.skipIf(!swiftc)(
  'the Lock Screen fits its picks within the height budget',
  () => {
    let dir = ''
    let lines: string[] = []
    beforeAll(async () => {
      dir = await mkdtemp(path.join(tmpdir(), 'earnrate-lock-budget-'))
      const views = await swift('Shared/ShoppingViews.swift')
      const attributes = (await swift('Shared/ShoppingAttributes.swift'))
        .replace('import ActivityKit\n', '')
        .replace(': ActivityAttributes', ': Codable')
      const sheet = await swift('Shared/SharedSheet.swift')
      const files: Record<string, string> = {
        'Attributes.swift': attributes,
        'Art.swift': await swift('Shared/CardDrawing.swift'),
        'Budget.swift': [
          'import SwiftUI',
          ...[
            'enum ShoppingWords',
            'enum ShoppingFace: Equatable',
            'struct ShoppingLockView',
            'struct ShoppingStoreRows',
            'struct HeightBudget: Layout',
            'extension ShoppingAttributes.Pick',
          ].map((head) => declaration(views, head)),
          declaration(sheet, 'nonisolated enum AppLink'),
          '',
        ].join('\n\n'),
        'main.swift': BUDGET_HARNESS,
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
          path.join(dir, 'budget'),
          ...Object.keys(files).map((name) => path.join(dir, name)),
        ],
        { timeout: 180_000 },
      )
      lines = (await run(path.join(dir, 'budget'))).stdout.trim().split('\n')
    }, 200_000)

    afterAll(async () => {
      if (dir !== '') await rm(dir, { recursive: true, force: true })
    })

    const said = (label: string) => {
      const found = lines.find((l) => l.startsWith(`${label} `))
      if (found === undefined) throw new Error(`${label} not printed`)
      return found.slice(label.length + 1)
    }

    test('a layout taller than the budget gives way, offered no height or more', () => {
      expect(said('unbudgeted')).toBe('150')
      expect(said('offered none')).toBe('40')
      expect(said('offered more')).toBe('40')
    })

    test('a layout that fits keeps its own height', () => {
      expect(said('fits')).toBe('60')
    })

    test('two Lock Screen rows draw both cards when they fit', () => {
      expect(said('normal pair')).toMatch(/^\d+ true true$/)
    })

    test('tight rows, the Island and redaction leave out the drawings', () => {
      for (const label of ['tight pair', 'island pair', 'hidden art']) {
        expect(said(label), label).toMatch(/^\d+ false false$/)
      }
      const [height, blue, teal] = said('large long pair').split(' ')
      expect(Number(height)).toBeLessThanOrEqual(128)
      expect([blue, teal]).toEqual(['false', 'false'])
    })
  },
)
