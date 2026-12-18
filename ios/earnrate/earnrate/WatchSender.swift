import Foundation
import UIKit
import WatchConnectivity

// Sends a paired Watch its picks once its app has asked (Show picks): one
// application context, replaced by each newer snapshot, so a Watch away
// from the phone gets only the latest when it's back. Only the engine's
// compact table goes, and only to the paired Watch.
final class WatchSender: NSObject, WCSessionDelegate {
    static let shared = WatchSender()

    // An ask or a send that had to wait for the phone's first unlock or a
    // working session; the first unlock tries again.
    private var owed = false

    private var session: WCSession? { WCSession.isSupported() ? .default : nil }

    func start() {
        NotificationCenter.default.addObserver(forName: .NSSystemTimeZoneDidChange, object: nil, queue: .main) { _ in
            Task { @MainActor in AppModel.shared.updateWatch() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in
                let sender = WatchSender.shared
                guard sender.owed, let session = sender.session else { return }
                sender.owed = false
                sender.activated(WatchRequest(session.receivedApplicationContext), from: session.watchDirectoryURL)
            }
        }
        guard let session else { return }
        session.delegate = self
        session.activate()
    }

    // In this Watch's own folder, while one is paired and has the app; nil
    // with none, or before the phone's first unlock. With `watch`, nil once
    // the person has switched away from that Watch.
    private func load(from watch: URL? = nil) -> (url: URL, link: WatchLink)? {
        guard let session, session.activationState == .activated, session.isPaired, session.isWatchAppInstalled,
              let folder = session.watchDirectoryURL, watch == nil || watch == folder
        else { return nil }
        let url = folder.appending(path: WatchLink.fileName)
        guard case .link(let link) = WatchLink.load(url) else {
            owed = true
            return nil
        }
        return (url, link)
    }

    // The generation to work picks out for, once a Watch has asked.
    func asked() -> Int? {
        guard let link = load()?.link, link.pairing != nil else { return nil }
        return link.generation
    }

    // Owed until the phone can read the wallet.
    func owe() {
        owed = true
    }

    func send(_ tables: Data, catalog: String, generation: Int) {
        guard let session, let (url, saved) = load() else { return }
        owed = false
        var link = saved
        guard let (data, digest) = link.snapshot(tables, catalog: catalog, generation: generation, now: .now, zone: .current),
              (try? link.save(url)) != nil
        else { return }
        do {
            try session.updateApplicationContext([WatchSnapshot.key: data])
        } catch {
            owed = true
            return
        }
        link.delivered(digest)
        try? link.save(url)
    }

    // A replacing move or restore: anything started for the wallet before
    // is dropped, and the Watch refuses it.
    func walletReplaced() {
        guard let (url, saved) = load() else { return }
        var link = saved
        link.replaced()
        try? link.save(url)
    }

    // Takes the picks off this Watch and ends its pairing; Show picks on
    // the Watch starts a new one.
    func disconnect() {
        guard let (url, saved) = load() else { return }
        var link = saved
        guard link.clear(now: .now, zone: .current) != nil, (try? link.save(url)) != nil else { return }
        sendClear(&link, at: url)
    }

    // A clear the session refuses stays with the link, and goes at the next
    // activation or ask from the Watch.
    private func sendClear(_ link: inout WatchLink, at url: URL) {
        guard let session, let data = link.clearing else { return }
        do {
            try session.updateApplicationContext([WatchSnapshot.key: data])
        } catch {
            owed = true
            return
        }
        link.clearDelivered()
        try? link.save(url)
    }

    // `watch` is the folder of the Watch that sent `request`, read when it
    // arrived: during a switch the old Watch's last callbacks can run after
    // the session is active for the new one.
    private func hear(_ request: WatchRequest?, from watch: URL?) {
        guard let request, let watch, let (url, saved) = load(from: watch) else { return }
        var link = saved
        let heard = link.hear(request)
        sendClear(&link, at: url)
        guard heard != .refused, (try? link.save(url)) != nil else { return }
        AppModel.shared.updateWatch()
    }

    // On launch, and after switching to another paired Watch, which has its
    // own folder and its own ask. The Watch may have lost what it was sent.
    private func activated(_ request: WatchRequest?, from watch: URL?) {
        guard let watch, let (url, saved) = load(from: watch) else { return }
        var link = saved
        if let request { _ = link.hear(request) }
        sendClear(&link, at: url)
        link.resend()
        guard (try? link.save(url)) != nil, link.pairing != nil else { return }
        AppModel.shared.updateWatch()
    }

    nonisolated func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        let request = WatchRequest(session.receivedApplicationContext)
        let watch = session.watchDirectoryURL
        Task { @MainActor in
            guard state == .activated else { return }
            self.activated(request, from: watch)
        }
    }

    nonisolated func sessionDidBecomeInactive(_ session: WCSession) {}

    // The person switched Watches: activate again for the new one.
    nonisolated func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    nonisolated func sessionWatchStateDidChange(_ session: WCSession) {
        let request = WatchRequest(session.receivedApplicationContext)
        let watch = session.watchDirectoryURL
        Task { @MainActor in self.activated(request, from: watch) }
    }

    nonisolated func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        let request = WatchRequest(context)
        let watch = session.watchDirectoryURL
        Task { @MainActor in self.hear(request, from: watch) }
    }

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        let request = WatchRequest(message)
        let watch = session.watchDirectoryURL
        Task { @MainActor in self.hear(request, from: watch) }
    }
}
