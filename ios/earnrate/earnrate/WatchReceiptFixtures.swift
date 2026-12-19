#if DEBUG
import Foundation

// Watch purchases for checks and screens, never written to the app's own
// inbox.
enum WatchReceiptFixtures {
    static let pairing = "fixture-pairing"

    static func purchase(_ event: String, cents: Int = 1234, amount: WatchPurchase.Amount = .exact,
                         delivery: String? = nil, now: Date = .now) -> WatchPurchase {
        let zone = TimeZone.current
        let days = DateFormatter()
        days.calendar = Calendar(identifier: .gregorian)
        days.locale = Locale(identifier: "en_US_POSIX")
        days.timeZone = zone
        days.dateFormat = "yyyy-MM-dd"
        return WatchPurchase(
            format: WatchPurchase.format, pairing: pairing, generation: 1, event: event, delivery: delivery,
            token: "fixture-token", cardId: "wells-fargo-active-cash",
            instant: Int64((now.timeIntervalSince1970 * 1000).rounded(.down)), day: days.string(from: now),
            zone: zone.identifier, cents: cents, amount: amount
        )
    }
}

// `-EarnrateWatchReceiptChecks YES`: the phone's inbox on a real device, in
// a folder of its own: its file's protection, a repeat, a cancel, a newer
// file left as it is, and the engine reading a purchase as the Watch
// encodes it.
enum WatchReceiptChecks {
    static func run(_ engine: Engine) async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        let inbox = WatchInbox(file: root.appending(path: WatchInbox.fileName))
        let purchase = WatchReceiptFixtures.purchase("check-1")
        guard let message = purchase.userInfo else { preconditionFailure("purchase didn't encode") }

        let first = try inbox.take(message, retired: [])
        let again = try inbox.take(message, retired: [])
        precondition(first?.state == .pending && again == first, "a repeat was taken again")
        let excluded = try inbox.file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        precondition(excluded == true, "the Watch inbox is in backups")
        #if !targetEnvironment(simulator)
        let protection = try inbox.file.resourceValues(forKeys: [.fileProtectionKey]).fileProtection
        precondition(protection == .completeUntilFirstUserAuthentication, "the Watch inbox isn't protected")
        #endif
        let cancel = WatchPurchaseCancel(pairing: WatchReceiptFixtures.pairing, event: "check-1")
        let canceled = try inbox.cancel(cancel)
        let late = try inbox.take(message, retired: [])
        precondition(canceled?.state == .canceled && late == canceled, "a canceled purchase came back")

        let newer = Data(#"{"format":99,"entries":[]}"#.utf8)
        try newer.write(to: inbox.file)
        precondition((try? inbox.take(WatchReceiptFixtures.purchase("check-2").userInfo ?? [:], retired: [])) == nil)
        let kept = try Data(contentsOf: inbox.file)
        precondition(kept == newer, "a newer inbox was written over")

        guard let data = message[WatchPurchase.key] as? Data else { preconditionFailure("no purchase") }
        let request: [String: Any] = [
            "event": try JSONSerialization.jsonObject(with: data),
            "session": ["pairing": WatchReceiptFixtures.pairing, "generation": 1],
        ]
        let result = try await engine.call(
            "watchPurchase", String(decoding: try JSONSerialization.data(withJSONObject: request), as: UTF8.self)
        )
        let outcome = try JSONSerialization.jsonObject(with: result) as? [String: Any]
        precondition(outcome?["outcome"] as? String == "review", "the engine didn't read the Watch's purchase")
    }
}
#endif
