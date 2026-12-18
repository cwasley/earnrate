import Foundation
import Observation
import WatchConnectivity
import WidgetKit

// The Watch's end of the link to the phone. The phone sends nothing until
// this Watch asks (Show picks), then replaces one application context with
// each newer snapshot; the Watch asks again whenever its picks are missing
// or out of date.
@Observable final class WatchReceiver: NSObject, WCSessionDelegate {
    enum Status: Equatable {
        case ask // never asked, or the phone ended the pairing
        case syncing // asked, nothing from the phone yet
        case face(WatchFace)
    }

    static let shared = WatchReceiver()

    private(set) var status: Status = .ask
    @ObservationIgnored private let store = SnapshotStore.shared()
    @ObservationIgnored private let pairing = WatchPairing.shared()
    // The pairing whose ask waits for activation; a clear that ends it
    // first drops the ask.
    @ObservationIgnored private var askOnActivation: String?

    private var session: WCSession? { WCSession.isSupported() ? .default : nil }

    func start() {
        show()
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

    // At launch, back in front and after a zone change: the picks as of
    // now, and a fresh ask when they're missing or out of date.
    func refresh() {
        try? store?.refreshFace(for: pairing?.current)
        WidgetCenter.shared.reloadAllTimelines()
        show()
        if status != .ask, !current { ask() }
    }

    // A WatchConnectivity wake ends when this returns, so it waits until
    // the session has handed over what it had and that's been written.
    func settle() async {
        guard let session else { return }
        while !Task.isCancelled, session.activationState != .activated || session.hasContentPending {
            try? await Task.sleep(for: .milliseconds(100))
        }
        // Lets the delivery tasks the session's callbacks queued run first.
        await Task.yield()
    }

    private var current: Bool {
        guard case .snapshot(let snapshot) = store?.read(), snapshot.pairing == pairing?.current else { return false }
        return snapshot.current(at: .now)
    }

    private func show() {
        guard let store, let current = pairing?.current else {
            status = .ask
            return
        }
        guard case .snapshot(let snapshot) = store.read(), snapshot.pairing == current else {
            status = .syncing
            return
        }
        status = .face(WatchFace(snapshot, now: .now))
    }

    private func receive(_ data: Data?) {
        guard let data, let store, let received = try? pairing?.receive(data, into: store)
        else { return }
        if received == .saved || received == .cleared { WidgetCenter.shared.reloadAllTimelines() }
        show()
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        let data = session.receivedApplicationContext[WatchSnapshot.key] as? Data
        Task { @MainActor in
            guard state == .activated else { return }
            self.receive(data)
            let waiting = self.askOnActivation
            self.askOnActivation = nil
            if let waiting, waiting == self.pairing?.current {
                self.ask()
            } else {
                self.refresh()
            }
        }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        let data = context[WatchSnapshot.key] as? Data
        Task { @MainActor in self.receive(data) }
    }
}
