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

// `-EarnrateWatchBookingChecks YES`: Watch purchases booked through
// Spending's writer and log in a folder of their own, never the app's: an
// exact one booked once with no wallet delta, retried after a write that
// failed between steps, an estimate kept until it's confirmed, Undo, a
// replaced wallet sending what's queued to review, a cancel waiting on a
// booking, both orders of a matching Wallet tap, and a log row saved
// before Watch rows decoding.
enum WatchBookingChecks {
    static let card = "wells-fargo-active-cash"
    static let row = "category:grocery.supermarket"

    static func run(_ engine: Engine) async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        let files = SpendFiles(directory: root)
        let writer = PurchaseCommit(files: files, unlocked: { true },
                                    settings: { PurchaseCommit.Settings(spending: [:], bills: [], against: nil) },
                                    apply: { _ in }, publish: { _, _ in })
        let log = ApplePayLog(writer: writer) { _, _ in true }
        let booking = WatchBooking(file: root.appending(path: WatchBooking.fileName), log: { log }, commit: { writer })
        let inbox = WatchInbox(file: root.appending(path: WatchInbox.fileName))
        let wallet = Data(#"{"cards":[{"added":"2026-11-01","id":"wells-fargo-active-cash"}]}"#.utf8)
        try writer.wallet.save(wallet)
        let now = Date.now
        let today = Day.text(now)
        let ms = Int64((now.timeIntervalSince1970 * 1000).rounded(.down))
        let spend = SpendStore(files: files, engine: engine, unlocked: { true })
        _ = try await spend.prepare(today: today)
        // Tracked spending cleared half a minute before these purchases.
        let fresh = try spend.read()
        var clearedLog = fresh.saved
        clearedLog.spending?.totals["generation"] = .integer((fresh.saved.generation ?? 0) + 1)
        clearedLog.spending?.totals["clearedAtMs"] = .integer(Int(ms - 30_000))
        _ = try await spend.save(clearedLog, over: fresh, today: today)

        let request = String(decoding: try JSONSerialization.data(withJSONObject: [
            "wallet": try JSONSerialization.jsonObject(with: wallet), "today": today, "now": ms,
            "store": ["query": "Kroger", "merchantId": "kroger", "exact": true, "seen": ms],
        ]), as: UTF8.self)
        let watch = try JSONSerialization.jsonObject(with: try await engine.call("watch", request)) as? [String: Any]
        let routes = watch?["routes"] as? [[String: Any]] ?? []
        precondition(routes.contains { $0["rowId"] as? String == row }, "no route for the fixture row")
        let pairing = WatchReceiptFixtures.pairing
        // A card change before the rows go: the wallet's generation is past
        // the Watch link's, which stays 1.
        _ = try await writer.access { _ in
            try await booking.saved(Data(#"{"cards":[{"added":"2026-11-01","id":"apple-card"}]}"#.utf8), engine: engine)
        }
        let tokens = try await booking.issue(routes, wallet: wallet, pairing: pairing, expires: { _ in ms + 3_600_000 },
                                             engine: engine, now: now)
        let again = try await booking.issue(routes, wallet: wallet, pairing: pairing, expires: { _ in ms + 3_600_000 },
                                            engine: engine, now: now)
        precondition(again == tokens, "the same route got a second token")
        // What the Watch is sent: each row's token and its generation.
        let sent = WatchBooking.stamped(watch?["compact"] as? [String: Any] ?? [:], tokens)
        let sentRows = ["everyday", "kinds"].flatMap { sent[$0] as? [[String: Any]] ?? [] }
        guard let sentRow = sentRows.first(where: { $0["id"] as? String == row }), let shown = sentRow["token"] as? String,
              let generation = (sentRow["tokenGeneration"] as? NSNumber)?.intValue
        else { preconditionFailure("the fixture row went without its token") }
        precondition(generation > 1, "the row's generation isn't the wallet's")
        #if !targetEnvironment(simulator)
        let protection = try booking.file.resourceValues(forKeys: [.fileProtectionKey]).fileProtection
        precondition(protection == .complete, "the booking file isn't fully protected")
        #endif
        let excluded = try booking.file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        precondition(excluded == true, "the booking file is in backups")

        func purchase(_ event: String, cents: Int = 1234, amount: WatchPurchase.Amount = .exact,
                      token: String? = nil, echoed: Int? = nil, at instant: Int64 = ms) -> [String: Any] {
            WatchPurchase(format: WatchPurchase.format, pairing: pairing, generation: echoed ?? generation, event: event,
                          delivery: nil, token: token ?? shown, cardId: card, instant: instant, day: today,
                          zone: TimeZone.current.identifier, cents: cents, amount: amount).userInfo ?? [:]
        }
        func state(_ event: String) throws -> WatchReceipt.State? {
            try inbox.entries().first { $0.event == event }?.state
        }
        func rows(_ event: String) throws -> [PurchaseEntry] {
            try SpendStore(files: files, engine: engine, unlocked: { true }).read().saved.entries.filter { $0.watch == event }
        }

        func book() async -> Bool { await booking.book(pairing: pairing, inbox: inbox, engine: engine) }

        // Exact: booked once, as a manual row with its spending, no wallet delta.
        let exactMessage = purchase("exact")
        let firstReceipt = try inbox.take(exactMessage, retired: [])
        let duplicateReceipt = try inbox.take(exactMessage, retired: [])
        precondition(firstReceipt != nil && firstReceipt == duplicateReceipt)
        var owed = await book()
        let exact = try rows("exact")
        let exactState = try state("exact")
        precondition(owed && exactState == .recorded && exact.count == 1, "an exact purchase wasn't recorded once")
        precondition(exact[0].id == WatchBooking.entryID(pairing: pairing, event: "exact") && exact[0].walletCard.isEmpty
                     && exact[0].spending?.source == .manual && exact[0].spending?.contribution != nil
                     && exact[0].state == .nothing && exact[0].spending?.capturedDay == today)
        let unchanged = try writer.wallet.read()
        precondition(unchanged == wallet, "an exact purchase with nothing to track changed the wallet")
        owed = await book()
        let once = try rows("exact").count
        precondition(!owed && once == 1)

        // From before spending was cleared: held for the person, not tried
        // again, and the list's full-log note left alone.
        _ = try inbox.take(purchase("cleared", cents: 1313, at: ms - 60_000), retired: [])
        owed = await book()
        let clearedEntry = try inbox.entries().first { $0.event == "cleared" }
        let clearedRows = try rows("cleared")
        precondition(owed && clearedEntry?.state == .review && clearedEntry?.review == "cleared"
                     && clearedEntry?.claimedBy == nil && clearedRows.isEmpty && !log.atCapacity,
                     "a purchase from before a clear wasn't held for review")
        owed = await book()
        precondition(!owed)

        // A write that fails after the log: tried again, recovered, still once.
        _ = try inbox.take(purchase("retried", cents: 2222), retired: [])
        writer.interrupt = { step, after in if step == .cleanup && !after { throw SpendFailure.failed } }
        owed = await book()
        let interrupted = try inbox.entries().first { $0.event == "retried" }
        precondition(!owed && interrupted?.state == .pending && interrupted?.claimedBy == nil)
        writer.interrupt = nil
        owed = await book()
        let retriedState = try state("retried")
        let retried = try rows("retried")
        precondition(owed && retriedState == .recorded && retried.count == 1, "a retried purchase was booked twice")

        // An estimate waits, counted nowhere, until it's confirmed; Undo takes it back out.
        let ticket = (routes.first { $0["rowId"] as? String == row }?["ticket"] as? NSNumber)?.intValue ?? 0
        _ = try inbox.take(purchase("estimate", cents: ticket, amount: .estimate), retired: [])
        owed = await book()
        let waitingState = try state("estimate")
        let waitingRows = try rows("estimate")
        let waitingPending = try booking.read().pending.contains { $0["event"] as? String == "estimate" }
        precondition(owed && waitingState == .review && waitingRows.isEmpty && waitingPending, "an estimate was counted")
        let confirmed = try await booking.confirm("estimate", cents: 5432, inbox: inbox, engine: engine)
        let estimate = try rows("estimate")
        let stillPending = try booking.read().pending.contains { $0["event"] as? String == "estimate" }
        precondition(confirmed?.state == .recorded && estimate.count == 1 && estimate[0].amount == 54.32 && !stillPending)
        try await log.undo(estimate[0])
        let undone = try rows("estimate").first?.state
        precondition(undone == .undone, "Undo didn't take a Watch purchase back")

        // A cancel waits while the purchase is being booked.
        _ = try inbox.take(purchase("claimed", cents: 3333), retired: [])
        let claimed = try inbox.claim("claimed")
        let cancel = WatchPurchaseCancel(pairing: pairing, event: "claimed")
        let early = try inbox.cancel(cancel)
        precondition(claimed && early == nil, "a cancel went ahead of a booking")
        try inbox.release("claimed")
        let late = try inbox.cancel(cancel)
        precondition(late?.state == .canceled)

        // A Wallet tap at the same amount: held for the person in either
        // order, then one purchase.
        _ = try inbox.take(purchase("watch-first", cents: 4444), retired: [])
        _ = await book()
        _ = await log.receive(merchant: "Kroger", amount: 44.44, card: "Active Cash")
        _ = await log.receive(merchant: "Kroger", amount: 55.55, card: "Active Cash")
        _ = try inbox.take(purchase("tap-first", cents: 5555), retired: [])
        _ = await book()
        let tapFirst = try state("tap-first")
        precondition(tapFirst == .review, "a Watch purchase matching a tap wasn't held")
        for event in ["watch-first", "tap-first"] {
            let id = WatchBooking.entryID(pairing: pairing, event: event)
            let saved = try SpendStore(files: files, engine: engine, unlocked: { true }).read().saved
            guard let held = saved.entries.first(where: {
                $0.state == .needsMatch && ($0.watch == event || $0.matchIDs?.contains(id) == true)
            }), let other = saved.entries.first(where: { held.matchIDs?.contains($0.id) == true })
            else { preconditionFailure("no match held for \(event)") }
            let checkout: SpendEvidence.Source? = PurchaseMatch.needsCheckoutChoice(held, other) ? .manual : nil
            try await log.resolve(held, sameAs: other, checkout: checkout)
            let joined = try rows(event)
            precondition(joined.count == 1 && joined[0].id == id && joined[0].spending?.pairedID != nil
                         && (joined[0].state == .recorded || joined[0].state == .nothing), "\(event) didn't become one purchase")
        }

        // A purchase echoing the Watch link's generation, not its row's, isn't booked.
        _ = try inbox.take(purchase("link-generation", cents: 1111, echoed: 1), retired: [])
        owed = await book()
        let linked = try inbox.entries().first { $0.event == "link-generation" }
        let linkedRows = try rows("link-generation")
        precondition(owed && linked?.review == "stale" && linkedRows.isEmpty, "a mismatched generation was booked")

        guard let route = routes.first(where: { $0["rowId"] as? String == "here" })
        else { preconditionFailure("no Here route for the fixture store") }
        var locked = WatchHeldTokens()
        let here = locked.issue(route, pairing: pairing, generation: generation, expires: ms + 3_600_000, now: now)
        let edited = Data(#"{"cards":[{"added":"2026-11-01","id":"wells-fargo-active-cash"},{"added":"2026-11-01","id":"apple-card"}]}"#.utf8)
        try writer.wallet.save(edited)
        let editedGeneration = try await booking.generation(wallet: edited, engine: engine)
        precondition(editedGeneration > generation)
        try await booking.adopt({ locked.take() }, pairing: pairing, engine: engine, now: now)
        _ = try inbox.take(purchase("locked-here", cents: 6789, token: here), retired: [])
        owed = await book()
        let hereState = try state("locked-here")
        let hereRows = try rows("locked-here")
        precondition(owed && hereState == .recorded && hereRows.count == 1,
                     "a locked Here purchase for a card still held wasn't booked after a wallet edit")

        // A replaced wallet: the generation moves on, its tokens go, and a
        // purchase from before goes to review.
        let old = shown
        _ = try await writer.access { current in
            try booking.replaced()
            return try await booking.saved(current, engine: engine)
        }
        let dropped = try booking.read().tokens.isEmpty
        precondition(dropped, "a replaced wallet kept its tokens")
        _ = try inbox.take(purchase("replaced", token: old), retired: [])
        owed = await book()
        let replaced = try inbox.entries().first { $0.event == "replaced" }
        let replacedRows = try rows("replaced")
        precondition(owed && replaced?.state == .review && replaced?.review == "stale" && replacedRows.isEmpty)

        // Past 30 days: one held in the log for the person never expires;
        // one with no row does.
        let logged = WatchBooking.logged(files)
        let held = try inbox.entries().first { $0.event == "tap-first" }
        precondition(logged?.contains("tap-first") == true && held?.state == .review)
        _ = try inbox.prune(for: pairing, logged: logged, now: now.addingTimeInterval(31 * 24 * 60 * 60))
        let kept30 = try inbox.entries().first { $0.event == "tap-first" }?.state
        let gone30 = try inbox.entries().first { $0.event == "replaced" }?.state
        precondition(kept30 == .review && gone30 == .expired, "a logged Watch purchase expired")

        // Reset keeps the generation.
        try booking.reset(inbox: inbox)
        let kept = (try booking.read().state?["generation"] as? NSNumber)?.intValue
        let cleared = try inbox.entries().isEmpty
        precondition(kept == editedGeneration + 1 && cleared, "a reset lost the generation or kept purchases")

        // A log row saved before Watch purchases still reads.
        var legacy = try JSONSerialization.jsonObject(with: JSONEncoder().encode(exact[0])) as? [String: Any] ?? [:]
        legacy["watch"] = nil
        let decoded = try JSONDecoder().decode(PurchaseEntry.self, from: JSONSerialization.data(withJSONObject: legacy))
        precondition(decoded.watch == nil && decoded.id == exact[0].id)
    }
}
#endif
