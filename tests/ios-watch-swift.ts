import { execFileSync, spawnSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { ROOT } from './helpers.ts'

export const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// Stand-ins for the frameworks WatchSender and WatchReceiver import, so both
// compile and run here. The fake WCSession can refuse a send, and a test
// sets which Watch it's active for.
export const STUBS: Record<string, string> = {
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
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any])
    func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?)
}

public extension WCSessionDelegate {
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) {}
    func sessionWatchStateDidChange(_ session: WCSession) {}
    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {}
    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {}
    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {}
    func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {}
}

public final class WCSessionUserInfoTransfer: NSObject, @unchecked Sendable {
    public let userInfo: [String: Any]
    public init(_ userInfo: [String: Any]) { self.userInfo = userInfo }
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
    // Queued user info transfers, in order, until a test hands them over.
    public var outstandingUserInfoTransfers: [WCSessionUserInfoTransfer] = []

    public func activate() {}

    public func updateApplicationContext(_ applicationContext: [String: Any]) throws {
        if refuses { throw NSError(domain: "WCErrorDomain", code: 7007) }
        contexts.append(applicationContext)
    }

    @discardableResult
    public func transferUserInfo(_ userInfo: [String: Any] = [:]) -> WCSessionUserInfoTransfer {
        let transfer = WCSessionUserInfoTransfer(userInfo)
        outstandingUserInfoTransfers.append(transfer)
        return transfer
    }

    // Hands over the oldest queued transfer, as the system would.
    public func deliver() -> [String: Any]? {
        guard !outstandingUserInfoTransfers.isEmpty else { return nil }
        return outstandingUserInfoTransfers.removeFirst().userInfo
    }

    public var messageReply: (([String: Any]) throws -> [String: Any])?
    public func sendMessage(_ message: [String: Any], replyHandler: (([String: Any]) -> Void)?, errorHandler: ((Error) -> Void)?) {
        guard let messageReply else { return }
        do { replyHandler?(try messageReply(message)) }
        catch { errorHandler?(error) }
    }
}
`,
  UIKit: `import Foundation

public final class UIApplication {
    public static let protectedDataDidBecomeAvailableNotification = Notification.Name("UIApplicationProtectedDataDidBecomeAvailable")
}
`,
  WatchKit: `import Foundation

@MainActor public final class WKApplication {
    private static let app = WKApplication()
    public static func shared() -> WKApplication { app }
    // Each preferred date asked for, in order.
    public var refreshes: [Date] = []
    public func scheduleBackgroundRefresh(withPreferredDate date: Date, userInfo: (any NSSecureCoding & NSObjectProtocol)?, scheduledCompletion: @escaping (Error?) -> Void) {
        refreshes.append(date)
        scheduledCompletion(nil)
    }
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

export const FAKES = `import Foundation

nonisolated let root = URL(fileURLWithPath: CommandLine.arguments[1])

final class AppModel {
    static let shared = AppModel()
    var updates = 0
    var bookings = 0
    var retired: [String] = []
    var logged: Set<String>? = []
    func updateWatch() { updates += 1 }
    func watchLogged() -> Set<String>? { logged }
    func bookWatch() { bookings += 1 }
    func refreshWatchPurchaseReview() {}
    func prepareWatchIfWanted() {}
    func retireWatch(_ pairing: String) { retired.append(pairing) }
}

// Each I used it the phone kept, in order, readable off the main actor.
nonisolated(unsafe) var nudgeUses: [String] = []

final class StoreNudges {
    static let shared = StoreNudges()
    func used(_ id: String, place: String?, opens: Bool) { nudgeUses.append(id) }
    func retryHeld() {}
}

extension SnapshotStore {
    static func shared(wake: @escaping @Sendable (Date) -> Void = { _ in }) -> SnapshotStore? {
        SnapshotStore(file: root.appending(path: "watch/snapshot.json"), face: root.appending(path: "watch/group/face.json"), wake: wake)
    }
}

extension WatchPairing {
    static func shared() -> WatchPairing? { WatchPairing(file: root.appending(path: "watch/pairing.json")) }
}

// How long the Watch app's outbox waits before sending again; a test sets
// it before the app first reads its outbox.
nonisolated(unsafe) var outboxWait = PurchaseOutbox.resend

extension NudgeHandoffs {
    nonisolated static func shared() -> NudgeHandoffs? { NudgeHandoffs(file: root.appending(path: "watch/handoffs.json")) }
}

extension PurchaseOutbox {
    nonisolated static func shared() -> PurchaseOutbox? {
        PurchaseOutbox(file: root.appending(path: "watch/outbox.json"), wait: outboxWait)
    }
}

extension WatchInbox {
    nonisolated static func shared() -> WatchInbox? { WatchInbox(file: root.appending(path: "phone-inbox/" + WatchInbox.fileName)) }
}
`

// The phone's and the Watch's link files, compiled with the stand-ins and
// a test's own main.swift into one program, `dir`/apps.
export async function buildWatchApps(dir: string, main: string, debug = false) {
  const swift = path.join(ROOT, 'ios/earnrate')
  await mkdir(dir, { recursive: true })
  await Promise.all([
    writeFile(path.join(dir, 'fakes.swift'), FAKES),
    writeFile(path.join(dir, 'main.swift'), main),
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
      ...(debug ? ['-D', 'DEBUG'] : []),
      '-default-isolation',
      'MainActor',
      '-I',
      dir,
      '-L',
      dir,
      ...Object.keys(STUBS).map((name) => `-l${name}`),
      '-o',
      path.join(dir, 'apps'),
      ...WATCH_APP_FILES.map((file) => path.join(swift, file)),
      path.join(dir, 'fakes.swift'),
      path.join(dir, 'main.swift'),
    ],
    { timeout: 120_000 },
  )
  return path.join(dir, 'apps')
}

export const WATCH_APP_FILES = [
  'WatchShared/Snapshot.swift',
  'WatchShared/SnapshotStore.swift',
  'WatchShared/PurchaseMessage.swift',
  'WatchShared/NudgeUse.swift',
  'earnrate/WatchLink.swift',
  'earnrate/WatchSender.swift',
  'earnrate/WatchInbox.swift',
  'Watch/WatchPairing.swift',
  'Watch/WatchReceiver.swift',
  'Watch/WatchRecording.swift',
  'Watch/WatchScreen.swift',
  'Watch/PurchaseOutbox.swift',
  'Watch/NudgeHandoffs.swift',
]
