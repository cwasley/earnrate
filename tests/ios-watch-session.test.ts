import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const NOW = Date.parse('2026-12-06T18:00:00Z')
const fixture = (name: string) =>
  readFileSync(path.join(ROOT, `tests/fixtures/watch/${name}.json`), 'utf8')

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// The phone's link and the Watch's pairing, compiled on their own, talking
// through a fake WCSession: each phone keeps one application context per
// Watch, replaced by each send, and a Watch reads it only when it's back.
const HARNESS = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let start = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let nine = try Data(contentsOf: dir.appending(path: "nine.json"))
let empty = try Data(contentsOf: dir.appending(path: "empty.json"))
let zone = TimeZone(identifier: "America/Los_Angeles")!
var clock = start

final class Phone {
    let url: URL
    var context: Data?

    init(_ name: String) { url = dir.appending(path: "phone-" + name + "/" + WatchLink.fileName) }

    var link: WatchLink {
        guard case .link(let link) = WatchLink.load(url) else { fatalError("locked") }
        return link
    }

    func hear(_ message: [String: Any]) throws -> String {
        guard let request = WatchRequest(message) else { return "bad" }
        var link = self.link
        let heard = link.hear(request)
        try link.save(url)
        return "\\(heard)"
    }

    func send(_ tables: Data = nine, generation: Int? = nil) throws -> String {
        var link = self.link
        guard let (data, digest) = link.snapshot(tables, catalog: "fixture", generation: generation ?? link.generation, now: clock, zone: zone) else {
            return "none"
        }
        try link.save(url)
        context = data
        link.delivered(digest)
        try link.save(url)
        clock = clock.addingTimeInterval(1)
        return "sent"
    }

    func clear() throws -> String {
        var link = self.link
        guard let data = link.clear(now: clock, zone: zone) else { return "none" }
        try link.save(url)
        context = data
        return "cleared"
    }

    func change(_ edit: (inout WatchLink) -> Void) throws {
        var link = self.link
        edit(&link)
        try link.save(url)
    }
}

final class Watch {
    let pairing: WatchPairing
    let store: SnapshotStore

    init(_ name: String) {
        pairing = WatchPairing(file: dir.appending(path: "watch-" + name + "/pairing.json"))
        store = SnapshotStore(file: dir.appending(path: "watch-" + name + "/snapshot.json"), face: dir.appending(path: "watch-" + name + "/group/face.json"))
    }

    func ask() throws -> [String: Any] { try pairing.ask(store).message }

    func receive(_ data: Data?) throws -> String {
        guard let data else { return "nothing" }
        return "\\(try pairing.receive(data, into: store, now: clock, zone: zone))"
    }

    var face: String { SnapshotStore.readFace(store.face, now: clock, zone: zone).status.rawValue }

    func wipe() throws { try FileManager.default.removeItem(at: pairing.file.deletingLastPathComponent()) }
}

func line(_ name: String, _ steps: [String]) { print(([name] + steps).joined(separator: "|")) }

let phone = Phone("a")
let watch = Watch("a")
var steps = [try phone.send()]
let first = try watch.ask()
steps += [try phone.hear(first), try phone.send(), try watch.receive(phone.context), watch.face, try phone.send()]
let sent = phone.context!
let again = try watch.ask()
steps += [
    again["pairing"] as? String == first["pairing"] as? String ? "same" : "new",
    "\\((again["revision"] as? NSNumber)?.int64Value == phone.link.revision)",
    try phone.hear(again), try phone.send(), try watch.receive(phone.context),
]
try phone.change { $0.resend() }
steps += [try phone.send(), try watch.receive(phone.context)]
line("ask", steps)

_ = try phone.send(empty)
let older = phone.context
_ = try phone.send(nine)
line("newest", [try watch.receive(phone.context), watch.face, try watch.receive(older), watch.face])
if case .snapshot(let kept) = watch.store.read() {
    line("rules", [kept.tables?.rules?.first?.rule ?? "none", "\\(kept.tables?.everyday.first?.rule ?? -1)"])
}

let before = phone.link.generation
try phone.change { $0.replaced() }
line("generation", [
    try phone.send(empty, generation: before), try phone.send(empty), try watch.receive(phone.context), watch.face,
    try watch.receive(older),
])

try FileManager.default.removeItem(at: phone.url)
clock = start
steps = [try phone.send(), try phone.hear(try watch.ask()), try phone.send(), try watch.receive(phone.context), watch.face]
try watch.wipe()
let leftOver = phone.context
let renewed = try watch.ask()
steps += [
    renewed["pairing"] as? String == first["pairing"] as? String ? "same" : "new",
    try phone.hear(renewed), try watch.receive(leftOver), watch.face, try phone.send(), try watch.receive(phone.context), watch.face,
]
line("restore", steps)

let phoneB = Phone("b")
let watchB = Watch("b")
let askB = try watchB.ask()
line("second", [
    try phoneB.send(), try phoneB.hear(askB), try phoneB.send(), try watchB.receive(phoneB.context), watchB.face,
    try watch.receive(phoneB.context), try phone.send(empty), try watch.receive(phone.context), watch.face,
    try watchB.receive(phone.context), watchB.face,
])

let stale = try watch.ask()
_ = try phone.send(nine)
let offline = phone.context
line("clear", [
    try phone.clear(), try watch.receive(phone.context), watch.face, watch.pairing.current == nil ? "forgotten" : "kept",
    try watch.receive(offline), try phone.hear(stale), try phone.send(), try phone.clear(),
    try phone.hear(try watch.ask()), try phone.send(), try watch.receive(phone.context), watch.face,
])

let phoneC = Phone("c")
let watchC = Watch("c")
_ = try phoneC.hear(try watchC.ask())
_ = try phoneC.send()
steps = [try watchC.receive(phoneC.context)]
var early = phoneC.link
let earlyClear = early.clear(now: clock, zone: zone)
clock = clock.addingTimeInterval(1)
_ = try phoneC.send(empty)
steps += [try watchC.receive(phoneC.context), try watchC.receive(earlyClear), watchC.pairing.current == nil ? "forgotten" : "kept"]
_ = try phoneC.clear()
let group = watchC.store.face.deletingLastPathComponent().path
try FileManager.default.setAttributes([.posixPermissions: 0o555], ofItemAtPath: group)
steps.append((try? watchC.receive(phoneC.context)) == nil ? "failed" : "received")
try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: group)
steps += [watchC.pairing.current == nil ? "forgotten" : "kept", try watchC.receive(phoneC.context), watchC.face, watchC.pairing.current == nil ? "forgotten" : "kept"]
line("replay", steps)

let path = phone.url.path
try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: path)
let locked = WatchLink.load(phone.url) == .locked
try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: path)
try Data("{".utf8).write(to: phone.url)
let damaged = phone.link.pairing == nil
try Data(#"{"format":2,"generation":1,"revision":1,"retired":[],"pairing":"x"}"#.utf8).write(to: phone.url)
let newer = phone.link.pairing == nil
let requests: [[String: Any]] = [
    ["format": 2, "pairing": "p"],
    ["format": 1, "pairing": ""],
    ["format": 1, "pairing": String(repeating: "p", count: 65)],
    ["format": 1, "pairing": "p", "revision": -1],
    ["format": 1, "pairing": "p", "generation": -1],
    ["format": 1, "pairing": "p"],
]
line("files", ["\\(locked)", "\\(damaged)", "\\(newer)"] + requests.map { WatchRequest($0) == nil ? "bad" : "ok" })

print(String(decoding: sent, as: UTF8.self))
`

type Sent = Record<string, unknown> & { tables: unknown }

const withoutNulls = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withoutNulls)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, v]) => v !== null)
            .map(([k, v]) => [k, withoutNulls(v)]),
        )
      : value

test.skipIf(!swiftc)(
  'the phone sends a Watch only what it asked for, newest first, and a Watch keeps only its own pairing',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-session-'))
    const swift = path.join(ROOT, 'ios/earnrate')
    try {
      await Promise.all([
        writeFile(path.join(dir, 'main.swift'), HARNESS),
        writeFile(path.join(dir, 'nine.json'), fixture('nine')),
        writeFile(path.join(dir, 'empty.json'), fixture('empty')),
      ])
      execFileSync(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'session'),
          path.join(swift, 'WatchShared/Snapshot.swift'),
          path.join(swift, 'WatchShared/SnapshotStore.swift'),
          path.join(swift, 'earnrate/WatchLink.swift'),
          path.join(swift, 'Watch/WatchPairing.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 120_000 },
      )
      const lines = execFileSync(
        path.join(dir, 'session'),
        [dir, String(NOW)],
        { encoding: 'utf8' },
      )
        .trim()
        .split('\n')

      expect(lines.slice(0, -1)).toEqual([
        // Nothing before the ask; an unchanged table isn't sent again unless
        // the Watch asks or the session starts over.
        'ask|none|granted|sent|saved|picks|none|same|true|again|sent|saved|sent|saved',
        // Only the newest context reaches a Watch that was away.
        'newest|saved|picks|late|picks',
        // The phone passes each pick's rule line through to the Watch.
        'rules|6% cash back at supermarkets|0',
        // Work started for a replaced wallet is dropped, and the Watch
        // refuses the old generation.
        'generation|none|sent|saved|add-cards|late',
        // A phone that lost its link waits for an ask, and its counts start
        // from the Watch's; a wiped Watch asks with a new pairing and
        // ignores the old one's snapshot.
        'restore|none|granted|sent|saved|picks|new|granted|ignored|open-phone|sent|saved|picks',
        // Each Watch has its own link and ignores the other's snapshots.
        'second|none|granted|sent|saved|picks|ignored|sent|saved|add-cards|ignored|picks',
        // A clear made while the Watch was away is what it gets back; the
        // old pairing can't ask again, and a new ask starts over.
        'clear|cleared|cleared|open-phone|forgotten|ignored|refused|none|none|granted|sent|saved|picks',
        // A clear whose face write failed ends the pairing when it comes
        // again; an older clear never takes newer picks off.
        'replay|saved|saved|late|kept|failed|kept|cleared|open-phone|forgotten',
        'files|true|true|true|bad|bad|bad|bad|bad|ok',
      ])

      const sent = JSON.parse(lines.at(-1) ?? '') as Sent
      expect(Object.keys(sent).sort()).toEqual([
        'catalog',
        'format',
        'generated',
        'generation',
        'pairing',
        'revision',
        'tables',
        'zone',
      ])
      expect(sent).toMatchObject({
        format: 1,
        generation: 1,
        catalog: 'fixture',
        generated: NOW,
        zone: 'America/Los_Angeles',
      })
      expect(sent.tables).toEqual(withoutNulls(JSON.parse(fixture('nine'))))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  120_000,
)

// Stand-ins for the frameworks WatchSender and WatchReceiver import, so both
// compile and run here. The fake WCSession can refuse a send, and a test
// sets which Watch it's active for.
const STUBS: Record<string, string> = {
  WatchConnectivity: `import Foundation

public enum WCSessionActivationState: Int, Sendable {
    case notActivated, inactive, activated
}

public protocol WCSessionDelegate: NSObjectProtocol {
    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?)
    func sessionDidBecomeInactive(_ session: WCSession)
    func sessionDidDeactivate(_ session: WCSession)
    func sessionWatchStateDidChange(_ session: WCSession)
    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any])
    func session(_ session: WCSession, didReceiveMessage message: [String: Any])
}

public extension WCSessionDelegate {
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) {}
    func sessionWatchStateDidChange(_ session: WCSession) {}
    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {}
    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {}
}

public final class WCSession: NSObject, @unchecked Sendable {
    nonisolated(unsafe) public static var \`default\` = WCSession()
    public static func isSupported() -> Bool { true }

    public weak var delegate: WCSessionDelegate?
    public var activationState = WCSessionActivationState.notActivated
    public var isPaired = true
    public var isWatchAppInstalled = true
    public var isReachable = false
    public var hasContentPending = false
    public var watchDirectoryURL: URL?
    public var receivedApplicationContext: [String: Any] = [:]
    public var refuses = false
    public var contexts: [[String: Any]] = []

    public func activate() {}

    public func updateApplicationContext(_ applicationContext: [String: Any]) throws {
        if refuses { throw NSError(domain: "WCErrorDomain", code: 7007) }
        contexts.append(applicationContext)
    }

    public func sendMessage(_ message: [String: Any], replyHandler: (([String: Any]) -> Void)?, errorHandler: ((Error) -> Void)?) {}
}
`,
  UIKit: `import Foundation

public final class UIApplication {
    public static let protectedDataDidBecomeAvailableNotification = Notification.Name("UIApplicationProtectedDataDidBecomeAvailable")
}
`,
  WidgetKit: `import Foundation

public final class WidgetCenter: @unchecked Sendable {
    public static let shared = WidgetCenter()
    public var reloads = 0
    // Holds each reload until the test signals it.
    public var hold: DispatchSemaphore?
    public func reloadAllTimelines() {
        hold?.wait()
        reloads += 1
    }
}
`,
}

const FAKES = `import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1])

final class AppModel {
    static let shared = AppModel()
    var updates = 0
    func updateWatch() { updates += 1 }
}

extension SnapshotStore {
    static func shared() -> SnapshotStore? {
        SnapshotStore(file: root.appending(path: "watch/snapshot.json"), face: root.appending(path: "watch/group/face.json"))
    }
}

extension WatchPairing {
    static func shared() -> WatchPairing? { WatchPairing(file: root.appending(path: "watch/pairing.json")) }
}
`

const APPS = `import Foundation
import WatchConnectivity
import WidgetKit

func settle() async { try? await Task.sleep(for: .milliseconds(30)) }
func line(_ name: String, _ steps: [String]) { print(([name] + steps).joined(separator: "|")) }

let phone = WCSession()
WCSession.default = phone
phone.activationState = .activated
let watchA = root.appending(path: "phone-a")
let watchB = root.appending(path: "phone-b")
phone.watchDirectoryURL = watchA
let sender = WatchSender.shared
sender.start()

func paired(_ folder: URL) -> String {
    guard case .link(let link) = WatchLink.load(folder.appending(path: WatchLink.fileName)) else { return "locked" }
    return link.pairing ?? "none"
}

sender.session(phone, didReceiveApplicationContext: WatchRequest(pairing: "a").message)
await settle()
var steps = [paired(watchA)]
sender.session(phone, didReceiveApplicationContext: WatchRequest(pairing: "a-again").message)
phone.watchDirectoryURL = watchB
await settle()
steps += [paired(watchA), paired(watchB)]
phone.watchDirectoryURL = watchA
phone.receivedApplicationContext = WatchRequest(pairing: "a-again").message
sender.sessionWatchStateDidChange(phone)
phone.watchDirectoryURL = watchB
await settle()
steps += [paired(watchA), paired(watchB)]
line("switch", steps)

func last() -> String {
    guard let data = phone.contexts.last?[WatchSnapshot.key] as? Data, let sent = try? WatchSnapshot.decode(data) else {
        return "nothing"
    }
    return sent.pairing + (sent.tables == nil ? " cleared" : " picks")
}
phone.watchDirectoryURL = watchA
phone.receivedApplicationContext = [:]
phone.refuses = true
sender.disconnect()
steps = [paired(watchA), "\\(phone.contexts.count)"]
phone.refuses = false
sender.sessionWatchStateDidChange(phone)
await settle()
sender.sessionWatchStateDidChange(phone)
await settle()
steps += ["\\(phone.contexts.count)", last()]
sender.session(phone, didReceiveMessage: WatchRequest(pairing: "c").message)
await settle()
phone.refuses = true
sender.disconnect()
phone.refuses = false
sender.session(phone, didReceiveMessage: WatchRequest(pairing: "c").message)
await settle()
steps += [paired(watchA), "\\(phone.contexts.count)", last()]
line("refused", steps)

let watch = WCSession()
WCSession.default = watch
let receiver = WatchReceiver.shared
let pairing = WatchPairing.shared()!
receiver.start()
receiver.ask()
var link = WatchLink()
_ = link.hear(WatchRequest(pairing: pairing.current!))
watch.receivedApplicationContext = [WatchSnapshot.key: link.clear(now: .now, zone: .current)!]
watch.activationState = .activated
receiver.session(watch, activationDidCompleteWith: .activated, error: nil)
await settle()
steps = [pairing.current == nil ? "forgotten" : "paired", "\\(watch.contexts.count)", "\\(receiver.status)"]
watch.activationState = .notActivated
receiver.ask()
watch.activationState = .activated
receiver.session(watch, activationDidCompleteWith: .activated, error: nil)
await settle()
steps += [pairing.current == nil ? "forgotten" : "paired", "\\(watch.contexts.count)", "\\(receiver.status)"]
line("offline", steps)

let nine = try JSONDecoder().decode(WatchTables.self, from: Data(contentsOf: root.appending(path: "nine.json")))
let days = DateFormatter()
days.calendar = Calendar(identifier: .gregorian)
days.locale = Locale(identifier: "en_US_POSIX")
days.dateFormat = "yyyy-MM-dd"
let today = try JSONEncoder().encode(WatchTables(
    day: days.string(from: .now), state: nine.state, abroad: nine.abroad, everyday: nine.everyday,
    kinds: nine.kinds, here: nine.here, bonuses: nine.bonuses
))
link = WatchLink()
_ = link.hear(WatchRequest(pairing: pairing.current!))
let picks = link.snapshot(today, catalog: "fixture", generation: link.generation, now: .now, zone: .current)!.data
let reloads = WidgetCenter.shared.reloads
let hold = DispatchSemaphore(value: 0)
WidgetCenter.shared.hold = hold
watch.hasContentPending = true
let wake = Task { await receiver.settle() }
Thread.detachNewThread {
    usleep(100_000)
    receiver.session(watch, didReceiveApplicationContext: [WatchSnapshot.key: picks])
    watch.hasContentPending = false
    usleep(400_000)
    hold.signal()
}
await wake.value
WidgetCenter.shared.hold = nil
var shown = "none"
if case .screen(let screen) = receiver.status { shown = screen.message == nil ? "picks" : "message" }
line("wake", [SnapshotStore.readFace(SnapshotStore.shared()!.face).status.rawValue, "\\(WidgetCenter.shared.reloads > reloads)", shown])

watch.isReachable = true
receiver.sessionReachabilityDidChange(watch)
await settle()
steps = ["\\(receiver.nearby)"]
watch.isReachable = false
receiver.sessionReachabilityDidChange(watch)
await settle()
steps += ["\\(receiver.nearby)", "\\(receiver.status == .syncing || receiver.status == .ask ? "message" : "screen")"]
line("reach", steps)

let away = TimeZone(identifier: TimeZone.current.identifier == "Asia/Tokyo" ? "Europe/Paris" : "Asia/Tokyo")!
_ = try SnapshotStore.shared()!.accept(link.snapshot(today, catalog: "fixture", generation: link.generation, now: .now, zone: away)!.data)
let asked = watch.contexts.count
let tapped = receiver.recheck()?.message.map { $0.text } ?? "picks"
await settle()
line("tap", [tapped, "\\(watch.contexts.count > asked)"])

try Data("{".utf8).write(to: pairing.file)
receiver.refresh()
await settle()
line("unpaired", [SnapshotStore.readFace(SnapshotStore.shared()!.face).status.rawValue, "\\(receiver.status)"])
`

test.skipIf(!swiftc)(
  'through a fake WCSession, the phone and Watch apps keep each ask to its own Watch and pairing',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-apps-'))
    const swift = path.join(ROOT, 'ios/earnrate')
    try {
      await Promise.all([
        writeFile(path.join(dir, 'fakes.swift'), FAKES),
        writeFile(path.join(dir, 'main.swift'), APPS),
        writeFile(path.join(dir, 'nine.json'), fixture('nine')),
        ...Object.entries(STUBS).map(([name, source]) =>
          writeFile(path.join(dir, `${name}.swift`), source),
        ),
      ])
      for (const name of Object.keys(STUBS))
        execFileSync(
          'xcrun',
          [
            'swiftc',
            '-swift-version',
            '5',
            '-parse-as-library',
            '-emit-library',
            '-static',
            '-emit-module',
            '-module-name',
            name,
            '-emit-module-path',
            path.join(dir, `${name}.swiftmodule`),
            '-o',
            path.join(dir, `lib${name}.a`),
            path.join(dir, `${name}.swift`),
          ],
          { cwd: dir, timeout: 120_000 },
        )
      execFileSync(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-default-isolation',
          'MainActor',
          '-I',
          dir,
          '-L',
          dir,
          ...Object.keys(STUBS).map((name) => `-l${name}`),
          '-o',
          path.join(dir, 'apps'),
          path.join(swift, 'WatchShared/Snapshot.swift'),
          path.join(swift, 'WatchShared/SnapshotStore.swift'),
          path.join(swift, 'earnrate/WatchLink.swift'),
          path.join(swift, 'earnrate/WatchSender.swift'),
          path.join(swift, 'Watch/WatchPairing.swift'),
          path.join(swift, 'Watch/WatchReceiver.swift'),
          path.join(swift, 'Watch/WatchScreen.swift'),
          path.join(dir, 'fakes.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 120_000 },
      )
      const lines = execFileSync(path.join(dir, 'apps'), [dir], {
        encoding: 'utf8',
      })
        .trim()
        .split('\n')

      expect(
        readFileSync(path.join(swift, 'Watch/WatchApp.swift'), 'utf8'),
      ).toMatch(
        /\.backgroundTask\(\.watchConnectivity\) \{\s*await WatchReceiver\.shared\.settle\(\)\s*\}/,
      )
      // Only the delivery queue deletes a damaged cache; the app's own
      // reads and its ask leave it.
      expect(
        readFileSync(path.join(swift, 'Watch/WatchReceiver.swift'), 'utf8'),
      ).not.toMatch(/\.read\(\)/)
      expect(
        readFileSync(path.join(swift, 'Watch/WatchPairing.swift'), 'utf8'),
      ).toMatch(
        /func ask\([^{]*\{(?:(?!func )[\s\S])*?store\.read\(keep: true\)/,
      )
      expect(lines).toEqual([
        // An ask that arrives from one Watch just before the person switches
        // to another is dropped, not granted in the new Watch's folder.
        'switch|a|a|none|a|none',
        // A clear the session refused is kept and sent once, at the next
        // activation or ask from the cleared pairing.
        'refused|none|0|1|a cleared|none|2|c cleared',
        // An ask waiting for activation belongs to its pairing: a clear
        // that arrives first ends both, so nothing is sent without another
        // Show picks.
        'offline|forgotten|0|ask|paired|1|syncing',
        // A wake for WatchConnectivity lasts until what the session had is
        // written, the complication reloaded and the app shown it, however
        // long that takes after the session has handed it over.
        'wake|picks|true|picks',
        // Out of iPhone's reach, the cached picks stay on screen.
        'reach|true|false|screen',
        // A tap that finds the picks expired before the boundary task's turn
        // asks for new ones.
        'tap|Open earnrate on iPhone|true',
        // A Watch that lost its pairing file shows no picks, even with a
        // current snapshot left.
        'unpaired|open-phone|ask',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  120_000,
)
