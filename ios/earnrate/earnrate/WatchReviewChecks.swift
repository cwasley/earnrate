#if DEBUG
import Foundation

// `-EarnrateWatchReviewChecks YES`: Watch purchases' review on the phone,
// through Spending's writer and log in a folder of their own, never the
// app's: a purchase from a disconnected Watch counted from its kept route,
// one the engine's checks still hold kept for review, an estimate it won't
// settle held with its reason, one on a removed card held until it's back,
// one from before a clear discarded, estimates and kept routes let go with
// the inbox's 30 days, and an Undo in the log reaching the inbox, final.
enum WatchReviewChecks {
    static let card = "wells-fargo-active-cash"
    static let row = "category:grocery.supermarket"

    static func run(_ engine: Engine) async throws {
        precondition(Notices.watchPurchasesBody(1) == "A purchase from your Watch needs a look.")
        precondition(Notices.watchPurchasesBody(2) == "2 purchases from your Watch need a look.")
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
        ]), as: UTF8.self)
        let watch = try JSONSerialization.jsonObject(with: try await engine.call("watch", request)) as? [String: Any]
        let routes = watch?["routes"] as? [[String: Any]] ?? []
        let pairing = WatchReceiptFixtures.pairing
        let tokens = try await booking.issue(routes, wallet: wallet, pairing: pairing, expires: { _ in ms + 3_600_000 },
                                             engine: engine, now: now)
        guard var issued = tokens[row] else { preconditionFailure("no token for the fixture row") }
        let ticket = (routes.first { $0["rowId"] as? String == row }?["ticket"] as? NSNumber)?.intValue ?? 0

        func purchase(_ event: String, cents: Int = 1234, amount: WatchPurchase.Amount = .exact,
                      at instant: Int64 = ms, day: String = today) -> [String: Any] {
            WatchPurchase(format: WatchPurchase.format, pairing: pairing, generation: issued.generation, event: event,
                          delivery: nil, token: issued.token, cardId: card, instant: instant, day: day,
                          zone: TimeZone.current.identifier, cents: cents, amount: amount).userInfo ?? [:]
        }
        func state(_ event: String) throws -> WatchReceipt.State? {
            try inbox.entries().first { $0.event == event }?.state
        }
        func rows(_ event: String) throws -> [PurchaseEntry] {
            try SpendStore(files: files, engine: engine, unlocked: { true }).read().saved.entries.filter { $0.watch == event }
        }
        var retired: [String] = []
        func queue() async throws -> [WatchBooking.Review] {
            let saved = try SpendStore(files: files, engine: engine, unlocked: { true }).read().saved
            return try await booking.review(inbox: inbox, retired: retired, log: saved.entries, now: now)
        }

        // From before the clear: held, listed with nothing to confirm, and discarded.
        _ = try inbox.take(purchase("cleared", cents: 1313, at: ms - 60_000), retired: [])
        _ = await booking.book(pairing: pairing, inbox: inbox, engine: engine)
        let clearedItem = try await queue().first { $0.event == "cleared" }
        let clearedHeld = try booking.read().held.contains { $0["event"] as? String == "cleared" }
        precondition(clearedItem?.kind == .held("cleared") && clearedItem?.countable == false && clearedHeld,
                     "a purchase from before a clear wasn't listed for review")
        let discarded = try await booking.dismiss("cleared", inbox: inbox)
        let clearedGone = try booking.read().held.isEmpty
        let clearedListed = try await queue().contains { $0.event == "cleared" }
        precondition(discarded?.state == .canceled && clearedGone && !clearedListed, "a discarded purchase stayed")

        // An estimate waits in the queue to confirm.
        _ = try inbox.take(purchase("estimate", cents: ticket, amount: .estimate), retired: [])
        _ = await booking.book(pairing: pairing, inbox: inbox, engine: engine)
        let estimate = try await queue().first { $0.event == "estimate" }
        precondition(estimate?.kind == .estimate && estimate?.estimate == true && estimate?.cents == ticket
                     && estimate?.countable == true, "an estimate wasn't queued")

        // Disconnected before it was booked: its route is kept as its token
        // goes, it's listed, and counting it books it once.
        _ = try inbox.take(purchase("retired", cents: 2468), retired: [])
        let tomorrow = Day.text(Calendar.current.date(byAdding: .day, value: 1, to: now) ?? now)
        _ = try inbox.take(purchase("later", cents: 1500, day: tomorrow), retired: [])
        _ = try await writer.access { _ in try booking.retire(pairing, inbox: inbox, now: now) }
        retired = [pairing]
        _ = try inbox.prune(for: nil, retired: [pairing], logged: WatchBooking.logged(files), now: now)
        let retiredTokens = try booking.read().tokens.isEmpty
        let retiredItem = try await queue().first { $0.event == "retired" }
        precondition(retiredTokens && retiredItem?.kind == .held("retired") && retiredItem?.countable == true
                     && retiredItem?.store != nil, "a disconnected Watch's purchase wasn't listed to count")
        let counted = try await booking.count("retired", cents: 2468, inbox: inbox, engine: engine)
        let retiredRows = try rows("retired")
        let retiredHeld = try booking.read().held.contains { $0["event"] as? String == "retired" }
        precondition(counted?.state == .recorded && retiredRows.count == 1 && retiredRows[0].amount == 24.68
                     && retiredRows[0].spending?.capturedDay == today && !retiredHeld, "counting a held purchase failed")
        let again = try? await booking.count("retired", cents: 2468, inbox: inbox, engine: engine)
        let once = try rows("retired").count
        precondition(again == nil && once == 1, "a held purchase was counted twice")

        // Counting runs the engine's checks again: one dated after today
        // stays held for its date, with nothing to confirm, and isn't booked.
        let refused: Bool
        do {
            _ = try await booking.count("later", cents: 1500, inbox: inbox, engine: engine)
            refused = false
        } catch WatchBooking.NotBooked.review(let reason) {
            refused = reason == "day"
        }
        let laterItem = try await queue().first { $0.event == "later" }
        let laterRows = try rows("later")
        let laterClaim = try inbox.entries().first { $0.event == "later" }?.claimedBy
        precondition(refused && laterItem?.kind == .held("day") && laterItem?.countable == false && laterRows.isEmpty
                     && laterClaim == nil, "a held purchase was counted past the engine's checks")
        _ = try await booking.dismiss("later", inbox: inbox)

        // The estimate, from the same Watch, is held too, and counted at an edited amount.
        let heldEstimate = try await queue().first { $0.event == "estimate" }
        precondition(heldEstimate?.kind == .held("retired") && heldEstimate?.estimate == true)
        _ = try await booking.count("estimate", cents: 5150, inbox: inbox, engine: engine)
        let edited = try rows("estimate")
        let editedPending = try booking.read().pending.isEmpty
        precondition(edited.count == 1 && edited[0].amount == 51.5 && editedPending, "an edited estimate wasn't counted")

        // Undo in the log: the inbox follows, and its Watch would hear.
        try await log.undo(edited[0])
        let undone = try SpendStore(files: files, engine: engine, unlocked: { true }).read().saved
        let owed = WatchBooking.follow(undone, inbox: inbox)
        let undoneState = try state("estimate")
        precondition(owed && undoneState == .canceled, "an Undo didn't reach the inbox")
        // An Undo is final: the purchase log won't count the row again.
        guard let undoneRow = undone.entries.first(where: { $0.watch == "estimate" }) else {
            preconditionFailure("the undone row is gone")
        }
        let recounted = (try? await log.count(undoneRow, on: card)) != nil
        let noneCounted = try rows("estimate").filter(\.active).isEmpty
        precondition(!recounted && noneCounted, "an undone Watch purchase was counted again")

        // Estimates and kept routes go with the inbox's 30 days.
        _ = try await writer.access { _ in try booking.reset(inbox: inbox) }
        let reissued = try await booking.issue(routes, wallet: wallet, pairing: pairing, expires: { _ in ms + 3_600_000 },
                                               engine: engine, now: now)
        guard let fresh = reissued[row] else { preconditionFailure("no token after the reset") }
        issued = fresh
        _ = try inbox.take(purchase("old", cents: ticket, amount: .estimate), retired: [])
        _ = await booking.book(pairing: pairing, inbox: inbox, engine: engine)
        let waiting = try booking.read().pending.count
        _ = try await writer.access { _ in try booking.tidy(inbox: inbox, now: now.addingTimeInterval(29 * 24 * 60 * 60)) }
        let within = try booking.read().pending.count
        _ = try await writer.access { _ in try booking.tidy(inbox: inbox, now: now.addingTimeInterval(31 * 24 * 60 * 60)) }
        let past = try booking.read().pending.count
        precondition(waiting == 1 && within == 1 && past == 0, "a pending estimate didn't expire with the inbox")

        // An estimate the engine won't settle once the cards changed is held
        // with that reason, not counted; counting it then runs the checks.
        _ = try inbox.take(purchase("changed", cents: ticket, amount: .estimate), retired: [])
        _ = await booking.book(pairing: pairing, inbox: inbox, engine: engine)
        try writer.wallet.save(Data(#"{"cards":[{"added":"2026-10-01","id":"wells-fargo-active-cash"}]}"#.utf8))
        let settled: String?
        do {
            _ = try await booking.confirm("changed", cents: ticket, inbox: inbox, engine: engine)
            settled = nil
        } catch WatchBooking.NotBooked.review(let reason) {
            settled = reason
        }
        let changedItem = try await queue().first { $0.event == "changed" }
        let changedRows = try rows("changed")
        precondition(settled == "stale" && changedItem?.kind == .held("stale") && changedItem?.countable == true
                     && changedItem?.estimate == true && changedRows.isEmpty, "a stale estimate was counted unchecked")
        precondition(changedItem?.cardRemoved(held: [card]) == false && changedItem?.cardRemoved(held: nil) == false,
                     "a held card, or a wallet not loaded yet, read as removed")

        // Its card gone from My wallet: never counted, and listed as removed
        // until the card is back.
        let withCard = writer.wallet.load()
        try writer.wallet.save(Data(#"{"cards":[{"added":"2026-10-01","id":"citi-double-cash"}]}"#.utf8))
        let gone: String?
        do {
            _ = try await booking.count("changed", cents: ticket, inbox: inbox, engine: engine)
            gone = nil
        } catch WatchBooking.NotBooked.review(let reason) {
            gone = reason
        }
        let goneItem = try await queue().first { $0.event == "changed" }
        let goneRows = try rows("changed")
        precondition(gone == "stale" && goneRows.isEmpty && goneItem?.cardRemoved(held: ["citi-double-cash"]) == true
                     && goneItem?.cardRemoved(held: [card]) == false && goneItem?.countable == true,
                     "a purchase on a removed card was counted, or couldn't be once the card was back")
        if let withCard { try writer.wallet.save(withCard) }
        let changedCount = try await booking.count("changed", cents: ticket, inbox: inbox, engine: engine)
        let changedBooked = try rows("changed").count
        precondition(changedCount?.state == .recorded && changedBooked == 1, "a held estimate wasn't counted")
    }
}
#endif
