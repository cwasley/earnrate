import Foundation
import Observation
import WatchConnectivity
import WatchKit
import WidgetKit

// The Watch's end of the link to the phone. The phone sends nothing until
// this Watch asks (Show picks), then replaces one application context with
// each newer snapshot; the Watch asks again whenever its picks are missing
// or out of date.
@Observable final class WatchReceiver: NSObject, WCSessionDelegate {
    enum Status: Equatable {
        case ask // never asked, or the phone ended the pairing
        case syncing // asked, nothing from the phone yet
        case screen(WatchScreen)
    }

    static let shared = WatchReceiver()

    private(set) var status: Status = .ask
    // Whether iPhone is in reach, as of activation or its last change.
    private(set) var nearby = true
    // The purchases entered here, as the outbox has them.
    private(set) var purchases: [PurchaseOutbox.Entry] = []
    // A nudge's I used it tapped here, until the screen takes it.
    var used: NudgeUse.Asked?
    // I used it handed to the phone that its file couldn't keep: sent
    // from memory once the session is up.
    @ObservationIgnored private var handing: [String] = []
    @ObservationIgnored private let handoffs = NudgeHandoffs.shared()
    @ObservationIgnored private let store = SnapshotStore.shared { WatchReceiver.wake(at: $0) }
    @ObservationIgnored private let pairing = WatchPairing.shared()
    @ObservationIgnored private let outbox = PurchaseOutbox.shared()
    @ObservationIgnored private let deliveries = Deliveries()
    @ObservationIgnored private var boundary: Task<Void, Never>?
    @ObservationIgnored private var retry: Task<Void, Never>?
    // The pairing whose ask waits for activation; a clear that ends it
    // first drops the ask.
    @ObservationIgnored private var askOnActivation: String?

    private var session: WCSession? { WCSession.isSupported() ? .default : nil }

    func start() {
        _ = try? handoffs?.owed(now: .now)
        show()
        reload()
        NotificationCenter.default.addObserver(forName: .NSSystemTimeZoneDidChange, object: nil, queue: .main) { _ in
            Task { @MainActor in WatchReceiver.shared.refresh() }
        }
        guard let session else { return }
        session.delegate = self
        session.activate()
    }

    // Show picks, and Try again.
    func ask() {
        guard let store, let request = try? pairing?.ask(store) else { return }
        show()
        guard let session, session.activationState == .activated else {
            askOnActivation = request.pairing
            return
        }
        try? session.updateApplicationContext(request.message)
        if session.isReachable {
            session.sendMessage(request.message, replyHandler: nil, errorHandler: nil)
        }
    }

    // A purchase the person entered, written before this returns true, so
    // the Watch says Queued only for one it keeps. It goes once the session
    // is up.
    func queue(_ purchase: WatchPurchase) -> Bool {
        if case .screen(let screen) = status, !WatchRecording.enabled(screen) || (purchase.delivery != nil && screen.nudgeUsedOff) { return false }
        guard let outbox, (try? outbox.queue(purchase)) != nil else { return false }
        flush()
        reload()
        return true
    }

    func cancel(_ event: String) {
        _ = try? outbox?.cancel(event)
        flush()
        reload()
    }

    // A nudge's I used it this Watch can't open an amount for: the phone
    // keeps it in Watch purchases. Kept here until a transfer of it
    // finishes (`NudgeHandoffs`), and sent once the session is up.
    func handOff(_ delivery: String) {
        if (try? handoffs?.add(delivery, now: .now)) == nil, !handing.contains(delivery) { handing.append(delivery) }
        handOver()
    }

    // What the phone hasn't had, on an activated session only, leaving
    // what's still in the session's queue.
    private func handOver() {
        guard let session, session.activationState == .activated else { return }
        let queued = Set(session.outstandingUserInfoTransfers.compactMap { WatchNudgeUsed.decode($0.userInfo)?.delivery })
        let kept = (try? handoffs?.owed(now: .now)) ?? []
        let owed = kept + handing.filter { !kept.contains($0) }
        handing = []
        for delivery in owed where !queued.contains(delivery) {
            if let message = WatchNudgeUsed(delivery: delivery).userInfo { session.transferUserInfo(message) }
        }
    }

    // The pairing a purchase entered now goes with.
    var paired: String? { pairing?.current }

    private func reload() {
        let entries = (try? outbox?.entries()) ?? []
        if entries != purchases { purchases = entries }
    }

    // What the phone hasn't answered, on an activated session only, leaving
    // what's still in the session's queue (but `finished`, the transfer
    // whose callback this is). The rest goes when its minute is up.
    nonisolated func flush(finished: String? = nil) {
        guard let outbox, WCSession.isSupported() else { return }
        let session = WCSession.default
        guard session.activationState == .activated else { return }
        var outstanding = Set(session.outstandingUserInfoTransfers.compactMap { WatchMessages.event($0.userInfo) })
        if let finished { outstanding.remove(finished) }
        guard let due = try? outbox.due(outstanding: outstanding) else { return }
        for out in due {
            guard session.isReachable, out.message[WatchPurchase.key] != nil else {
                session.transferUserInfo(out.message)
                continue
            }
            session.sendMessage(out.message, replyHandler: { reply in
                if !self.receiveReceipt(reply) { session.transferUserInfo(out.message) }
            }, errorHandler: { _ in
                session.transferUserInfo(out.message)
            })
        }
        Task { @MainActor in self.retryLater(finished: finished) }
    }

    // While the app runs; a suspended one picks it up when it's back in
    // front (`refresh`). Read when it runs, so the latest flush decides.
    private func retryLater(finished: String?) {
        reload()
        retry?.cancel()
        guard let outbox, let session, session.activationState == .activated else { return }
        var outstanding = Set(session.outstandingUserInfoTransfers.compactMap { WatchMessages.event($0.userInfo) })
        if let finished { outstanding.remove(finished) }
        guard let next = try? outbox.next(outstanding: outstanding) else { return }
        retry = Task {
            try? await Task.sleep(for: .seconds(max(0, next.timeIntervalSinceNow)))
            if !Task.isCancelled { self.flush() }
        }
    }

    // At launch, back in front, after a zone change and when Here or the
    // day's picks expire: the picks as of now, and a fresh ask when they're
    // missing or out of date.
    func refresh() {
        flush()
        handOver()
        deliveries.add { [self] in
            try? store?.refreshFace(for: pairing?.current)
            WidgetCenter.shared.reloadAllTimelines()
            await MainActor.run {
                self.reach()
                self.show()
                if self.status != .ask, !self.current { self.ask() }
            }
        }
    }

    // A background refresh ends when this returns, so it waits for the
    // face to be written.
    func refreshed() async {
        refresh()
        await deliveries.drained()
    }

    // The one background refresh the system keeps, asked for when the face
    // next changes on its own; each face write replaces it. The system runs
    // it soon after, not on the dot.
    nonisolated static let refreshTask = "face"

    nonisolated static func wake(at date: Date) {
        Task { @MainActor in
            WKApplication.shared().scheduleBackgroundRefresh(
                withPreferredDate: date, userInfo: refreshTask as NSString, scheduledCompletion: { _ in }
            )
        }
    }

    // Before a tap opens a row: the system may have kept an old frame. A tap
    // that finds the picks or Here expired refreshes, as the boundary task
    // it cancels would have.
    func recheck() -> WatchScreen? {
        let shown = status
        show()
        if status != shown { refresh() }
        guard case .screen(let screen) = status else { return nil }
        return screen
    }

    // A WatchConnectivity wake ends when this returns, so it waits until
    // the session has handed over what it had, and then for those
    // snapshots to be written and the complication reloaded.
    func settle() async {
        guard let session else { return }
        while !Task.isCancelled, session.activationState != .activated || session.hasContentPending {
            try? await Task.sleep(for: .milliseconds(100))
        }
        await deliveries.drained()
    }

    private var current: Bool {
        guard case .snapshot(let snapshot) = store?.read(keep: true), snapshot.pairing == pairing?.current else { return false }
        return snapshot.current(at: .now)
    }

    private func reach() {
        guard let session, session.activationState == .activated else { return }
        nearby = session.isReachable
    }

    private func show() {
        boundary?.cancel()
        guard let store, let current = pairing?.current else {
            status = .ask
            return
        }
        guard case .snapshot(let snapshot) = store.read(keep: true), snapshot.pairing == current else {
            status = .syncing
            return
        }
        let screen = WatchScreen(snapshot, now: .now)
        status = .screen(screen)
        guard let next = screen.next else { return }
        boundary = Task {
            try? await Task.sleep(for: .seconds(max(0, next.timeIntervalSinceNow) + 1))
            if !Task.isCancelled { self.refresh() }
        }
    }

    // Off the main actor, in the order the session handed them over. A clear
    // ends the pairing: its purchases go from the outbox and its retry
    // stops before anything else is sent. True for a clear.
    nonisolated private func save(_ data: Data?) async -> Bool {
        let ended = pairing?.current
        guard let data, let store, let received = try? pairing?.receive(data, into: store),
              received == .saved || received == .cleared
        else { return false }
        if received == .cleared, let ended {
            _ = try? outbox?.retire(ended)
            await MainActor.run {
                self.retry?.cancel()
                self.retry = nil
                self.reload()
            }
        }
        WidgetCenter.shared.reloadAllTimelines()
        return received == .cleared
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        guard state == .activated else { return }
        let data = session.receivedApplicationContext[WatchSnapshot.key] as? Data
        deliveries.add { [self] in
            _ = await save(data)
            flush()
            await MainActor.run {
                self.reach()
                self.show()
                self.handOver()
                let waiting = self.askOnActivation
                self.askOnActivation = nil
                if let waiting, waiting == self.pairing?.current {
                    self.ask()
                } else {
                    self.refresh()
                }
            }
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        Task { @MainActor in self.reach() }
    }

    // The phone is up: anything still waiting goes too, once the snapshot
    // is in, so a clear's pairing sends nothing more.
    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        let data = context[WatchSnapshot.key] as? Data
        deliveries.add { [self] in
            _ = await save(data)
            flush()
            await MainActor.run { self.show() }
        }
    }

    // The phone's receipt or outcome for a purchase.
    nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
        _ = receiveReceipt(userInfo)
    }

    nonisolated private func receiveReceipt(_ userInfo: [String: Any]) -> Bool {
        guard let data = userInfo[WatchReceipt.key] as? Data, let receipt = try? WatchReceipt.decode(data),
              let outbox, (try? outbox.apply(receipt)) != nil
        else { return false }
        Task { @MainActor in self.reload() }
        return true
    }

    // Delivered or not, a purchase still without an answer goes again once
    // its minute is up.
    nonisolated func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {
        // A hand-off that failed goes again at the next activation or
        // refresh.
        if let used = WatchNudgeUsed.decode(userInfoTransfer.userInfo) {
            if error == nil { try? handoffs?.remove(used.delivery) }
            return
        }
        flush(finished: WatchMessages.event(userInfoTransfer.userInfo))
    }
}

// The Watch's snapshot and face writes, one at a time in the order they
// were added, so a refresh never writes an older face over a delivery's.
nonisolated final class Deliveries: @unchecked Sendable {
    private let lock = NSLock()
    private var tail: Task<Void, Never>?

    func add(_ work: @escaping @Sendable () async -> Void) {
        lock.withLock {
            let previous = tail
            tail = Task.detached {
                await previous?.value
                await work()
            }
        }
    }

    // Returns once every write added so far, and any added meanwhile, is done.
    func drained() async {
        while let last = lock.withLock({ tail }) {
            await last.value
            if lock.withLock({ tail == last }) { return }
        }
    }
}
