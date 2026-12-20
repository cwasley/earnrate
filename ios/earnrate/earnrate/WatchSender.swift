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
                StoreNudges.shared.retryHeld()
                AppModel.shared.bookWatch()
                AppModel.shared.prepareWatchIfWanted()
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

    // The category a nudge with I used it is posted in: where the tap can
    // open an amount (this phone, or a paired Watch with the app) or not (a
    // paired Watch without it). Before the session is up it opens on the
    // phone, as it does with no Watch, so the tap never does nothing.
    func nudgeUse() -> String {
        guard let session, session.activationState == .activated else { return NudgeUse.open }
        return NudgeUse.category(paired: session.isPaired, watchApp: session.isWatchAppInstalled)
    }

    // The generation to work picks out for, once a Watch has asked.
    func asked() -> Int? {
        guard let link = load()?.link, link.pairing != nil else { return nil }
        return link.generation
    }

    // The active Watch's pairing, once it has asked.
    func pairing() -> String? {
        load()?.link.pairing
    }

    // The pairings ended on the active Watch, by Disconnect or by a new
    // pairing from it (`WatchLink.hear`), whose purchases wait for review.
    func retired() -> [String] {
        load()?.link.retired ?? []
    }

    // Owed until the phone can read the wallet.
    func owe() {
        owed = true
    }

    // Whether the wallet the picks were worked out from is still the saved
    // one. A read that fails (the phone locked meanwhile) owes the update to
    // the first unlock: unreadable isn't unchanged, and it isn't empty.
    func unchanged(since saved: Data?, read: () throws -> Data?) -> Bool {
        do {
            return try read() == saved
        } catch {
            owe()
            return false
        }
    }

    func send(_ tables: Data, catalog: String, generation: Int, recording: Bool = false) {
        guard let session, let (url, saved) = load() else { return }
        owed = false
        var link = saved
        guard let (data, digest) = link.snapshot(tables, catalog: catalog, generation: generation, now: .now, zone: .current,
                                                 recording: recording),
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
        guard let (url, saved) = load(), let pairing = saved.pairing else { return }
        var link = saved
        guard link.clear(now: .now, zone: .current) != nil, (try? link.save(url)) != nil else { return }
        AppModel.shared.retireWatch(pairing)
        sendClear(&link, at: url)
        // Its purchases the phone has but hasn't finished wait for review.
        if let session { prune(session, for: link) }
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

    // A paired Watch with no folder yet: before the phone's first unlock it
    // has none, so the first unlock tries again with the active Watch's
    // context then.
    private func noFolder() {
        guard let session, session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return }
        owed = true
    }

    // `watch` is the folder of the Watch that sent `request`, read when it
    // arrived: during a switch the old Watch's last callbacks can run after
    // the session is active for the new one.
    private func hear(_ request: WatchRequest?, from watch: URL?) {
        guard let request else { return }
        guard let watch else { return noFolder() }
        guard let (url, saved) = load(from: watch) else { return }
        var link = saved
        let before = link.pairing
        let heard = link.hear(request)
        sendClear(&link, at: url)
        guard heard != .refused, (try? link.save(url)) != nil else { return }
        replaced(before, by: link)
        AppModel.shared.updateWatch()
    }

    // A new pairing from the same Watch retired `before`: its tokens go,
    // and what it sent waits for review, as after Disconnect.
    private func replaced(_ before: String?, by link: WatchLink) {
        guard let before, before != link.pairing, link.retired.contains(before) else { return }
        AppModel.shared.retireWatch(before)
        if let session { prune(session, for: link) }
    }

    // On launch, and after switching to another paired Watch, which has its
    // own folder and its own ask. The Watch may have lost what it was sent.
    private func activated(_ request: WatchRequest?, from watch: URL?) {
        guard let watch else { return noFolder() }
        guard let (url, saved) = load(from: watch) else { return }
        var link = saved
        let before = link.pairing
        if let request { _ = link.hear(request) }
        sendClear(&link, at: url)
        if let session { prune(session, for: link) }
        link.resend()
        guard (try? link.save(url)) != nil else { return }
        replaced(before, by: link)
        guard link.pairing != nil else { return }
        AppModel.shared.bookWatch()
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

    nonisolated func session(_ session: WCSession, didReceiveMessage message: [String: Any],
                             replyHandler: @escaping ([String: Any]) -> Void) {
        replyHandler(receivePurchase(message, from: session)?.userInfo ?? [:])
    }

    // A purchase or cancel from the Watch, written before its receipt goes
    // back. One the phone can't write yet gets no answer, and the Watch
    // sends it again. Nothing is booked here.
    nonisolated func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any]) {
        // A nudge's I used it the Watch couldn't open an amount for: kept by
        // the delivery the phone issued, whichever Watch sent it, before
        // this returns, as the wake ends with it.
        if let used = WatchNudgeUsed.decode(userInfo) {
            Self.waitOnMain { StoreNudges.shared.used(used.delivery, place: nil, opens: false) }
            return
        }
        if let receipt = receivePurchase(userInfo, from: session), let message = receipt.userInfo {
            session.transferUserInfo(message)
        }
    }

    nonisolated private func receivePurchase(_ message: [String: Any], from session: WCSession) -> WatchReceipt? {
        guard let inbox = WatchInbox.shared() else { return nil }
        guard let folder = session.watchDirectoryURL,
              case .link(let link) = WatchLink.load(folder.appending(path: WatchLink.fileName))
        else {
            Task { @MainActor in WatchSender.shared.owe() }
            return nil
        }
        let receipt: WatchReceipt?
        do {
            receipt = try inbox.take(message, retired: link.retired)
        } catch {
            Task { @MainActor in WatchSender.shared.owe() }
            return nil
        }
        if let receipt {
            Task { @MainActor in
                AppModel.shared.refreshWatchPurchaseReview()
                if receipt.state == .pending { AppModel.shared.bookWatch() }
            }
        }
        return receipt
    }

    // Runs `work` on the main actor and returns once it has: WCSession calls
    // its delegate off the main thread, and the wake lasts until it returns.
    nonisolated private static func waitOnMain(_ work: @escaping @MainActor @Sendable () -> Void) {
        if Thread.isMainThread {
            MainActor.assumeIsolated { work() }
            return
        }
        let done = DispatchSemaphore(value: 0)
        Task { @MainActor in
            work()
            done.signal()
        }
        _ = done.wait(timeout: .now() + 10)
    }

    // Outcomes the active Watch is owed, after booking or review.
    func sendOwed() {
        defer { AppModel.shared.refreshWatchPurchaseReview() }
        guard let session, let (_, link) = load() else { return }
        prune(session, for: link)
    }

    // Purchases pending past their 30 days expire, unless Spending's log has
    // them. Each outcome goes to the Watch it came from, the next time
    // that's the active one, until a transfer of it finishes; one already in
    // the session's queue isn't queued twice.
    private func prune(_ session: WCSession, for link: WatchLink) {
        guard let receipts = try? WatchInbox.shared()?.prune(for: link.pairing, retired: link.retired,
                                                             logged: AppModel.shared.watchLogged())
        else { return }
        AppModel.shared.refreshWatchPurchaseReview()
        let queued = session.outstandingUserInfoTransfers.compactMap { Self.receipt($0.userInfo) }
        for receipt in receipts where !queued.contains(receipt) {
            if let message = receipt.userInfo { session.transferUserInfo(message) }
        }
    }

    nonisolated static func receipt(_ userInfo: [String: Any]) -> WatchReceipt? {
        (userInfo[WatchReceipt.key] as? Data).flatMap { try? WatchReceipt.decode($0) }
    }

    // A receipt that failed stays owed, and goes again at the next
    // activation or outcome.
    nonisolated func session(_ session: WCSession, didFinish userInfoTransfer: WCSessionUserInfoTransfer, error: Error?) {
        guard error == nil, let receipt = Self.receipt(userInfoTransfer.userInfo) else { return }
        try? WatchInbox.shared()?.delivered(receipt)
    }
}
