import CryptoKit
import Foundation

// The phone's side of booking Watch purchases: the wallet generation the
// engine keeps (`watchSaved`), the tokens issued with the rows the Watch
// shows, and estimates waiting for the person. One file, read and written
// only under Spending's writer (`PurchaseCommit`), completely protected and
// excluded from backup; a file this app can't read is never written over.
// A purchase is booked through ApplePayLog's manual path, in the same
// transaction that checked it, so a Watch purchase pairs with a Wallet tap,
// undoes and recovers as a phone one does. Debug-gated until the Watch's
// review and purchase screens ship.
@MainActor final class WatchBooking {
    static let shared: WatchBooking = WatchBooking(file: URL.applicationSupportDirectory.appending(path: fileName),
                                     log: { .shared }, commit: { AppModel.shared.purchases })
    static let fileName = "watch-booking.json"
    // Raise when an older app would misread the file.
    static let format = 1
    // WATCH_RETRY_MS: a token outlives its row by the Watch's retry window.
    static let retry: TimeInterval = 7 * 24 * 60 * 60

    #if DEBUG
    // `-EarnrateWatchBooking YES`
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "EarnrateWatchBooking") }
    #else
    static let enabled = false
    #endif

    let file: URL
    // Spending's one writer and its log: the app's own, or a check's.
    private let log: () -> ApplePayLog
    private let commit: () -> PurchaseCommit

    init(file: URL, log: @escaping () -> ApplePayLog, commit: @escaping () -> PurchaseCommit) {
        self.file = file
        self.log = log
        self.commit = commit
    }

    enum Problem: Error, Equatable {
        case unreadable
        case newer
    }

    // What `watchSaved` keeps, as the engine gives it.
    struct Kept {
        var state: [String: Any]?
        var tokens: [[String: Any]] = []
        var pending: [[String: Any]] = []
        // A replacing move or restore committed, not yet passed to watchSaved.
        var replaced = false
    }

    // The engine's outcome for a purchase that isn't booked now.
    enum NotBooked: Error {
        case estimate
        case review(String)
        case rejected
    }

    // The log row for a Watch event: the same id however often it's tried.
    nonisolated static func entryID(pairing: String, event: String) -> UUID {
        var bytes = Array(SHA256.hash(data: Data("watch\u{0}\(pairing)\u{0}\(event)".utf8)).prefix(16))
        bytes[6] = (bytes[6] & 0x0F) | 0x50
        bytes[8] = (bytes[8] & 0x3F) | 0x80
        return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                           bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
    }

    // MARK: The wallet generation

    // In PurchaseCommit's `replaced`, as the journal that replaced the wallet
    // commits: the next watchSaved moves the generation on, whatever the cards.
    func replaced() throws {
        var kept = try read()
        guard !kept.replaced else { return }
        kept.replaced = true
        try write(kept)
    }

    var replacing: Bool { (try? read().replaced) == true }

    // `watchSaved` for the wallet as saved: tokens from an older generation
    // go, and estimates from one are marked stale. Never resets the
    // generation, so a token from before can't match again. The caller
    // holds Spending's writer.
    @discardableResult
    func saved(_ wallet: Data?, engine: Engine) async throws -> Int {
        var kept = try read()
        let result = try await call(engine, "watchSaved", [
            "wallet": try wallet.map { try JSONSerialization.jsonObject(with: $0) } ?? NSNull(),
            "state": kept.state ?? NSNull(),
            "tokens": kept.tokens,
            "pending": kept.pending,
            "replaced": kept.replaced,
        ])
        guard let state = result["state"] as? [String: Any], let generation = (state["generation"] as? NSNumber)?.intValue,
              let tokens = result["tokens"] as? [[String: Any]], let pending = result["pending"] as? [[String: Any]]
        else { throw Problem.unreadable }
        kept.state = state
        kept.tokens = tokens
        kept.pending = pending
        kept.replaced = false
        try write(kept)
        return generation
    }

    // MARK: Tokens

    // A token and the wallet generation it was issued under, for one row.
    struct Issued: Equatable {
        let token: String
        let generation: Int
    }

    // A token for each route the engine's `watch` gave (`routes`), stamped
    // with the generation of `wallet`, which must still be the saved one.
    // One already issued to the pairing for the same route is kept, with the
    // later expiry. Row id → token, for the rows sent.
    func issue(_ routes: [[String: Any]], wallet: Data?, pairing: String, expires: (String) -> Int64,
               engine: Engine, now: Date = .now) async throws -> [String: Issued] {
        try await commit().access { current in
            guard current == wallet else { throw SpendFailure.conflict }
            let generation = try await saved(current, engine: engine)
            var kept = try read()
            let ms = Int64((now.timeIntervalSince1970 * 1000).rounded(.down))
            let keep = Int64(Self.retry * 1000)
            kept.tokens.removeAll { (($0["expires"] as? NSNumber)?.int64Value ?? 0) + keep < ms }
            var issued: [String: Issued] = [:]
            for route in routes {
                guard let row = route["rowId"] as? String else { continue }
                let until = expires(row)
                if let at = kept.tokens.firstIndex(where: {
                    $0["pairing"] as? String == pairing && ($0["generation"] as? NSNumber)?.intValue == generation
                        && (($0["expires"] as? NSNumber)?.int64Value ?? 0) >= ms && Self.sameRoute($0, route)
                }), let token = kept.tokens[at]["token"] as? String {
                    let was = (kept.tokens[at]["expires"] as? NSNumber)?.int64Value ?? 0
                    kept.tokens[at]["expires"] = NSNumber(value: max(was, until))
                    issued[row] = Issued(token: token, generation: generation)
                    continue
                }
                var token = route
                let name = UUID().uuidString
                token["token"] = name
                token["pairing"] = pairing
                token["generation"] = generation
                token["expires"] = NSNumber(value: until)
                kept.tokens.append(token)
                issued[row] = Issued(token: name, generation: generation)
            }
            try write(kept)
            return issued
        }
    }

    // The generation tokens for `wallet`, still the saved one, are issued
    // under, for a table with no row to issue for.
    func generation(wallet: Data?, engine: Engine) async throws -> Int {
        try await commit().access { current in
            guard current == wallet else { throw SpendFailure.conflict }
            return try await saved(current, engine: engine)
        }
    }

    // Here tokens issued while this file couldn't be read (`WatchHeldTokens`),
    // saved now: only the pairing's, under the generation the saved wallet
    // has, and not past their retry window; a purchase on a row sent with
    // any other goes to review.
    func adopt(_ held: [[String: Any]], pairing: String, engine: Engine, now: Date = .now) async throws {
        try await commit().access { current in
            let generation = try await saved(current, engine: engine)
            var kept = try read()
            let ms = Int64((now.timeIntervalSince1970 * 1000).rounded(.down))
            let keep = Int64(Self.retry * 1000)
            let names = Set(kept.tokens.compactMap { $0["token"] as? String })
            let adopted = held.filter {
                $0["pairing"] as? String == pairing && ($0["generation"] as? NSNumber)?.intValue == generation
                    && (($0["expires"] as? NSNumber)?.int64Value ?? 0) + keep >= ms
                    && ($0["token"] as? String).map { !names.contains($0) } == true
            }
            guard !adopted.isEmpty else { return }
            kept.tokens.append(contentsOf: adopted)
            try write(kept)
        }
    }

    private static func sameRoute(_ token: [String: Any], _ route: [String: Any]) -> Bool {
        WatchPrepared.sameRoute(token, route)
    }

    // The compact table with each row's token and the wallet generation it
    // was issued under, which the Watch sends back as a purchase's `token`
    // and `generation`. Not the snapshot's generation: that one is the
    // Watch link's, and moves on only with a replacing move or restore.
    static func stamped(_ compact: [String: Any], _ tokens: [String: Issued]) -> [String: Any] {
        var compact = compact
        func stamp(_ row: [String: Any]) -> [String: Any] {
            guard let id = row["id"] as? String, let issued = tokens[id] else { return row }
            var row = row
            row["token"] = issued.token
            row["tokenGeneration"] = issued.generation
            return row
        }
        for list in ["everyday", "kinds"] {
            if let rows = compact[list] as? [[String: Any]] { compact[list] = rows.map(stamp) }
        }
        if let here = compact["here"] as? [String: Any] { compact["here"] = stamp(here) }
        return compact
    }

    // MARK: Booking

    // Each purchase from `pairing` (the active Watch's) still pending in the
    // inbox: checked by the engine against the wallet in the transaction
    // that books it. An exact one is booked as a manual purchase, an
    // estimate waits for the person, and anything else goes to review or is
    // refused. True when an outcome is owed to the Watch.
    func book(pairing: String, inbox: WatchInbox, engine: Engine, now: Date = .now) async -> Bool {
        guard let waiting = try? inbox.entries().filter({
            $0.state == .pending && $0.pairing == pairing && $0.purchase != nil && $0.retired != true
        }) else { return false }
        var owed = false
        for entry in waiting {
            guard (try? inbox.claim(entry.event)) == true else { continue }
            do {
                let row = try await log().bookWatch(Self.entryID(pairing: pairing, event: entry.event),
                                                                 engine: engine) { draft in
                    try await self.check(entry, pairing: pairing, inbox: inbox, draft: draft, engine: engine, now: now)
                }
                owed = try inbox.resolve(entry.event, to: Self.state(of: row)) != nil || owed
            } catch NotBooked.estimate {
                owed = (try? inbox.resolve(entry.event, to: .review)) != nil || owed
            } catch NotBooked.review(let reason) {
                owed = (try? inbox.resolve(entry.event, to: .review, reason: reason)) != nil || owed
            } catch NotBooked.rejected {
                owed = (try? inbox.resolve(entry.event, to: .rejected)) != nil || owed
            } catch let refusal as ApplePayLog.Refusal {
                // Trying again wouldn't book it: the person decides.
                owed = (try? inbox.resolve(entry.event, to: .review, reason: Self.reason(refusal))) != nil || owed
            } catch {
                // Locked, a failed read or write, or a booking file this app
                // can't read: tried again at the next unlock, activation or
                // purchase.
                try? inbox.release(entry.event)
            }
        }
        return owed
    }

    // Review reasons the phone gives beside the engine's (`WatchPhoneReview`).
    static func reason(_ refusal: ApplePayLog.Refusal) -> String {
        switch refusal {
        case .engine: "refused"
        case .capacity: "capacity"
        case .cleared: "cleared"
        }
    }

    // The Watch events with a row in Spending's log, recorded or held there
    // for the person (a joined row keeps its Watch event); nil when the log
    // can't be read.
    static func logged(_ files: SpendFiles) -> Set<String>? {
        do {
            guard let data = try files.read(.log) else { return [] }
            return Set(try JSONDecoder().decode(ApplePayLog.Saved.self, from: data).entries.compactMap(\.watch))
        } catch {
            return nil
        }
    }

    // Recorded once counted; a row waiting on the person (a possible match
    // with a Wallet tap) is review.
    private static func state(of row: PurchaseEntry) -> WatchReceipt.State {
        row.active && !row.needsTap ? .recorded : .review
    }

    private func check(_ entry: WatchInbox.Entry, pairing: String, inbox: WatchInbox, draft: PurchaseCommit.Draft,
                       engine: Engine, now: Date) async throws -> ApplePayLog.Manual {
        let generation = try await saved(draft.wallet, engine: engine)
        var kept = try read()
        guard let data = entry.purchase, let event = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { throw NotBooked.rejected }
        let named = event["token"] as? String
        let token = kept.tokens.first { $0["token"] as? String == named }
        let seen = try inbox.entries().filter { $0.event != entry.event }.flatMap { [$0.event] + ($0.delivery.map { [$0] } ?? []) }
        let result = try await call(engine, "watchPurchase", [
            "event": event,
            "token": token ?? NSNull(),
            "session": ["pairing": pairing, "generation": generation],
            "wallet": try draft.wallet.map { try JSONSerialization.jsonObject(with: $0) } ?? NSNull(),
            "today": draft.today,
            "now": Int64((now.timeIntervalSince1970 * 1000).rounded(.down)),
            "seen": seen,
        ])
        switch result["outcome"] as? String {
        case "exact":
            guard let request = result["request"] as? [String: Any] else { throw NotBooked.rejected }
            return try Self.manual(request, id: Self.entryID(pairing: pairing, event: entry.event), event: entry.event,
                                   instant: entry.instant)
        case "estimate":
            guard let pending = result["pending"] as? [String: Any] else { throw NotBooked.rejected }
            if !kept.pending.contains(where: { $0["event"] as? String == entry.event }) {
                kept.pending.append(pending)
                try write(kept)
            }
            throw NotBooked.estimate
        case "review":
            throw NotBooked.review(result["reason"] as? String ?? "route")
        default:
            throw NotBooked.rejected
        }
    }

    // A pending estimate the person confirmed on the phone, as is or edited:
    // booked as an exact purchase would be, in the transaction that settles
    // it (`watchSettle`). Throws the engine's reason when it can't be;
    // the estimate stays for review.
    func confirm(_ event: String, cents: Int, inbox: WatchInbox, engine: Engine) async throws -> WatchReceipt? {
        guard let entry = try inbox.entries().first(where: { $0.event == event }),
              try inbox.claim(event) else { throw SpendFailure.conflict }
        let id = Self.entryID(pairing: entry.pairing, event: event)
        let row: PurchaseEntry
        do {
            row = try await confirmed(entry, id: id, cents: cents, engine: engine)
        } catch {
            try? inbox.release(event)
            throw error
        }
        // After the commit, so a crash before this leaves it to confirm again,
        // which finds the row already booked.
        do {
            try await commit().access { _ in
                var kept = try self.read()
                kept.pending.removeAll { $0["event"] as? String == event }
                try self.write(kept)
            }
            return try inbox.resolve(event, to: Self.state(of: row))
        } catch {
            try? inbox.release(event)
            throw error
        }
    }

    private func confirmed(_ entry: WatchInbox.Entry, id: UUID, cents: Int, engine: Engine) async throws -> PurchaseEntry {
        let event = entry.event
        return try await log().bookWatch(id, engine: engine) { draft in
            let generation = try await self.saved(draft.wallet, engine: engine)
            guard let pending = try self.read().pending.first(where: { $0["event"] as? String == event }) else {
                throw SpendFailure.conflict
            }
            let result = try await self.call(engine, "watchSettle", [
                "pending": pending,
                "settle": ["by": "confirmed", "cents": cents],
                "generation": generation,
                "wallet": try draft.wallet.map { try JSONSerialization.jsonObject(with: $0) } ?? NSNull(),
                "today": draft.today,
            ])
            guard result["ok"] as? Bool == true, let request = result["request"] as? [String: Any] else {
                throw NotBooked.review(result["reason"] as? String ?? "stale")
            }
            return try Self.manual(request, id: id, event: event, instant: entry.instant)
        }
    }

    // The engine's booking request, as a manual purchase.
    private static func manual(_ request: [String: Any], id: UUID, event: String, instant: Int64) throws -> ApplePayLog.Manual {
        guard let card = request["cardId"] as? String, let query = request["query"] as? String,
              let amount = (request["amount"] as? NSNumber)?.doubleValue, let day = request["capturedDay"] as? String,
              request["abroad"] as? Bool == false, request["counter"] as? Bool == true
        else { throw NotBooked.rejected }
        return ApplePayLog.Manual(
            id: id, date: Date(timeIntervalSince1970: Double(instant) / 1000), merchant: query, amount: amount, card: card,
            kind: request["kind"] as? String, kindFrom: request["kindFrom"] as? String, abroad: false, query: query,
            whole: request["whole"] as? Bool ?? false, payment: nil, merchantId: request["merchantId"] as? String,
            counter: true, capturedDay: day, watch: event
        )
    }

    // MARK: Reset

    // The pairing ended: its tokens go. Its purchases stay in the inbox. The
    // caller holds Spending's writer.
    func retire(_ pairing: String) throws {
        var kept = try read()
        kept.tokens.removeAll { $0["pairing"] as? String == pairing }
        try write(kept)
        WatchHereTable.shared.invalidate()
    }

    // Every Watch purchase on this phone, its tokens and estimates. The
    // generation stays, so no token from before can match again. The caller
    // holds Spending's writer.
    func reset(inbox: WatchInbox) throws {
        try inbox.clear()
        var kept = try read()
        kept.tokens = []
        kept.pending = []
        try write(kept)
        WatchHereTable.shared.invalidate()
    }

    // MARK: Storage

    private func call(_ engine: Engine, _ name: String, _ request: [String: Any]) async throws -> [String: Any] {
        let text = String(decoding: try JSONSerialization.data(withJSONObject: request), as: UTF8.self)
        guard let result = try JSONSerialization.jsonObject(with: try await engine.call(name, text)) as? [String: Any] else {
            throw Problem.unreadable
        }
        return result
    }

    func read() throws -> Kept {
        let data: Data
        do {
            data = try Data(contentsOf: file)
        } catch CocoaError.fileReadNoSuchFile {
            return Kept()
        } catch CocoaError.fileReadNoPermission {
            throw SpendFailure.locked
        } catch {
            throw Problem.unreadable
        }
        guard let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let format = (saved["format"] as? NSNumber)?.intValue else { throw Problem.unreadable }
        if format > Self.format { throw Problem.newer }
        guard format == Self.format, let tokens = saved["tokens"] as? [[String: Any]],
              let pending = saved["pending"] as? [[String: Any]] else { throw Problem.unreadable }
        return Kept(state: saved["state"] as? [String: Any], tokens: tokens, pending: pending,
                    replaced: saved["replaced"] as? Bool == true)
    }

    private func write(_ kept: Kept) throws {
        var saved: [String: Any] = ["format": Self.format, "tokens": kept.tokens, "pending": kept.pending]
        if let state = kept.state { saved["state"] = state }
        if kept.replaced { saved["replaced"] = true }
        let data = try JSONSerialization.data(withJSONObject: saved, options: [.sortedKeys])
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = file
        try excluded.setResourceValues(values)
    }
}
