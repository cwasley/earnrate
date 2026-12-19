import CryptoKit
import Foundation

// The phone's side of booking Watch purchases: the wallet generation the
// engine keeps (`watchSaved`), the tokens issued with the rows the Watch
// shows, and estimates waiting for the person. One file, read and written
// only under Spending's writer (`PurchaseCommit`), completely protected and
// excluded from backup; a file this app can't read is never written over.
// A purchase is booked through ApplePayLog's manual path, in the same
// transaction that checked it, so a Watch purchase pairs with a Wallet tap,
// undoes and recovers as a phone one does. A preview until the Watch's
// review and purchase screens ship (`enabled`).
@MainActor final class WatchBooking {
    static let shared: WatchBooking = WatchBooking(file: URL.applicationSupportDirectory.appending(path: fileName),
                                     log: { .shared }, commit: { AppModel.shared.purchases })
    static let fileName = "watch-booking.json"
    // Raise when an older app would misread the file.
    static let format = 1
    // WATCH_RETRY_MS: a token outlives its row by the Watch's retry window.
    static let retry: TimeInterval = 7 * 24 * 60 * 60

    // Debug builds book only with `-EarnrateWatchBooking YES`; other builds
    // book where previews are on (TestFlight), never from the App Store.
    #if DEBUG
    static var enabled: Bool { UserDefaults.standard.bool(forKey: "EarnrateWatchBooking") }
    #else
    static var enabled: Bool { PreviewFeatures.on }
    #endif

    // Watch purchases' review on the phone: with booking, and only where a
    // Watch may be sent a store.
    static var shown: Bool { enabled && WatchArrival.offered }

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
        // The route each purchase held for review was sent with (`event`,
        // `route`, `at` ms), so the person can still count it once its token
        // is gone. Tidied with the inbox (`tidy`).
        var held: [[String: Any]] = []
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
        // The route's typical purchase in cents, which the Watch offers as
        // its estimate.
        var ticket: Int? = nil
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
                    issued[row] = Issued(token: token, generation: generation, ticket: Self.ticket(route))
                    continue
                }
                var token = route
                let name = UUID().uuidString
                token["token"] = name
                token["pairing"] = pairing
                token["generation"] = generation
                token["expires"] = NSNumber(value: until)
                kept.tokens.append(token)
                issued[row] = Issued(token: name, generation: generation, ticket: Self.ticket(route))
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

    nonisolated static func ticket(_ route: [String: Any]) -> Int? {
        (route["ticket"] as? NSNumber).map(\.intValue).flatMap { $0 > 0 ? $0 : nil }
    }

    private static func sameRoute(_ token: [String: Any], _ route: [String: Any]) -> Bool {
        WatchPrepared.sameRoute(token, route)
    }

    // The compact table with each row's token and the wallet generation it
    // was issued under, which the Watch sends back as a purchase's `token`
    // and `generation`, and its ticket, which an estimate sends back as its
    // cents. Not the snapshot's generation: that one is the Watch link's,
    // and moves on only with a replacing move or restore.
    static func stamped(_ compact: [String: Any], _ tokens: [String: Issued]) -> [String: Any] {
        var compact = compact
        func stamp(_ row: [String: Any]) -> [String: Any] {
            guard let id = row["id"] as? String, let issued = tokens[id] else { return row }
            var row = row
            row["token"] = issued.token
            row["tokenGeneration"] = issued.generation
            if let ticket = issued.ticket { row["ticket"] = ticket }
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
        _ = try? await commit().access { _ in try self.tidy(inbox: inbox, now: now) }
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
                await keepRoute(entry, now: now)
                owed = (try? inbox.resolve(entry.event, to: .review, reason: reason)) != nil || owed
            } catch NotBooked.rejected {
                owed = (try? inbox.resolve(entry.event, to: .rejected)) != nil || owed
            } catch let refusal as ApplePayLog.Refusal {
                // Trying again wouldn't book it: the person decides.
                await keepRoute(entry, now: now)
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
        // From a nudge's I used it: the store and card that nudge named.
        let used = event["delivery"] as? String
        let delivery = used.flatMap { StoreNudges.shared.bookable($0, event: entry.event) }
        let result = try await call(engine, "watchPurchase", [
            "delivery": delivery ?? NSNull(),
            "event": event,
            "token": token ?? NSNull(),
            "session": ["pairing": pairing, "generation": generation],
            "wallet": try draft.wallet.map { try JSONSerialization.jsonObject(with: $0) } ?? NSNull(),
            "today": draft.today,
            "now": Int64((now.timeIntervalSince1970 * 1000).rounded(.down)),
            "seen": seen,
        ])
        // Checked under the writer: taken by this event, so the phone can't
        // open it too. Unsaved, it's tried again; taken meanwhile, held.
        if let used, delivery is [String: String] {
            switch StoreNudges.shared.watchTook(used, event: entry.event) {
            case true?: break
            case false?: throw NotBooked.review(NudgeDeliveries.used)
            case nil: throw CocoaError(.fileWriteUnknown)
            }
        }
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
    // it (`watchSettle`). Throws the engine's reason when it can't be: it
    // then stays in review as a held purchase with that reason, its route
    // kept with its estimate.
    func confirm(_ event: String, cents: Int, inbox: WatchInbox, engine: Engine) async throws -> WatchReceipt? {
        guard let entry = try inbox.entries().first(where: { $0.event == event }),
              try inbox.claim(event) else { throw SpendFailure.conflict }
        let id = Self.entryID(pairing: entry.pairing, event: event)
        let row: PurchaseEntry
        do {
            row = try await confirmed(entry, id: id, cents: cents, engine: engine)
        } catch NotBooked.review(let reason) where reason != "amount" {
            Self.heldAgain(event, reason: reason, inbox: inbox)
            throw NotBooked.review(reason)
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

    // MARK: Review on the phone

    // A Watch purchase waiting on the person, as Watch purchases lists it.
    struct Review: Identifiable, Equatable {
        enum Kind: Equatable {
            case estimate // a typical amount, kept apart until confirmed
            case held(String) // held back, and why (`WatchReview`, `WatchPhoneReview`)
            case match // might be an Apple Pay tap: settled in the purchase log
            case expired // waited past the inbox's 30 days: its details are gone
        }

        let event: String
        let kind: Kind
        let date: Date
        var store: String?
        var cardId: String?
        var cents: Int?
        // The Watch sent its typical estimate, not an amount paid.
        var estimate = false
        // Confirm can try to book it: there's a route for it, it's not
        // abroad, and it's held for a reason confirming can settle.
        var countable = false

        var id: String { event }
    }

    // What waits on the person, newest first: estimates, purchases held for
    // review (a disconnected Watch's included) and possible matches with an
    // Apple Pay tap, from `log`, Spending's rows. Takes the writer.
    func review(inbox: WatchInbox, retired: [String], log: [PurchaseEntry], now: Date = .now) async throws -> [Review] {
        try await commit().access { _ in
            try self.tidy(inbox: inbox, now: now)
            let kept = try self.read()
            var rows: [String: PurchaseEntry] = [:]
            for row in log { if let event = row.watch, rows[event] == nil { rows[event] = row } }
            var queue: [Review] = []
            for entry in try inbox.entries() {
                let date = Date(timeIntervalSince1970: Double(entry.instant) / 1000)
                if entry.state == .expired {
                    queue.append(Review(event: entry.event, kind: .expired, date: date))
                    continue
                }
                let retired = entry.retired == true || retired.contains(entry.pairing)
                guard entry.state == .review || (entry.state == .pending && retired),
                      let data = entry.purchase else { continue }
                if let row = rows[entry.event] {
                    guard row.needsTap else { continue }
                    queue.append(Review(event: entry.event, kind: .match, date: date, store: row.store, cardId: row.cardId,
                                        cents: Int((row.amount * 100).rounded())))
                    continue
                }
                let purchase = try? WatchPurchase.decode(data)
                let pending = kept.pending.first { $0["event"] as? String == entry.event }
                let route = Self.route(for: entry, purchase: purchase, in: kept)
                let kind: Review.Kind
                if pending != nil, entry.review == nil, !retired {
                    kind = .estimate
                } else {
                    kind = .held(entry.review ?? (retired ? "retired" : "stale"))
                }
                let cents = (pending?["cents"] as? NSNumber)?.intValue ?? purchase?.cents
                queue.append(Review(
                    event: entry.event, kind: kind, date: date, store: route?["query"] as? String,
                    cardId: route?["cardId"] as? String ?? purchase?.cardId, cents: cents,
                    estimate: purchase?.amount == .estimate,
                    countable: route != nil && route?["abroad"] as? Bool != true && cents != nil
                        && (kind == .estimate || Self.countable.contains(entry.review ?? (retired ? "retired" : "stale")))
                ))
            }
            return queue.sorted { $0.date > $1.date }
        }
    }

    // A purchase held for review, counted as the person confirms it on the
    // phone, at its own amount or one they enter: the route its row was sent
    // with, checked again by the engine (`watchCount`) and booked as a
    // purchase entered on the phone, on the day it was paid, in one
    // transaction. Its estimate and kept route go once it's booked. One the
    // checks still hold stays for review with their reason; Spending's
    // refusal leaves it as it was.
    func count(_ event: String, cents: Int, inbox: WatchInbox, engine: Engine) async throws -> WatchReceipt? {
        guard cents > 0, let entry = try inbox.entries().first(where: { $0.event == event }),
              entry.state == .review || entry.state == .pending,
              Self.countable.contains(entry.review ?? (entry.state == .pending ? "retired" : "stale")),
              let data = entry.purchase,
              let purchase = try? WatchPurchase.decode(data), try inbox.claim(event) else { throw SpendFailure.conflict }
        let id = Self.entryID(pairing: entry.pairing, event: event)
        let row: PurchaseEntry
        do {
            row = try await log().bookWatch(id, engine: engine) { draft in
                guard let route = Self.route(for: entry, purchase: purchase, in: try self.read()),
                      route["cardId"] as? String == purchase.cardId
                else { throw NotBooked.review("route") }
                let result = try await self.call(engine, "watchCount", [
                    "route": route,
                    "cents": cents,
                    "day": purchase.day,
                    "wallet": try draft.wallet.map { try JSONSerialization.jsonObject(with: $0) } ?? NSNull(),
                    "today": draft.today,
                ])
                guard result["ok"] as? Bool == true, let request = result["request"] as? [String: Any] else {
                    throw NotBooked.review(result["reason"] as? String ?? "route")
                }
                return try Self.manual(request, id: id, event: event, instant: entry.instant)
            }
        } catch NotBooked.review(let reason) where reason != "amount" {
            Self.heldAgain(event, reason: reason, inbox: inbox)
            throw NotBooked.review(reason)
        } catch {
            try? inbox.release(event)
            throw error
        }
        return try await settled(event, to: Self.state(of: row), inbox: inbox)
    }

    // Still held after the person tried to count it, now for `reason`.
    private static func heldAgain(_ event: String, reason: String, inbox: WatchInbox) {
        _ = try? inbox.resolve(event, to: .review, reason: reason)
        try? inbox.release(event)
    }

    // Held reasons confirming on the phone can settle: the checks run again
    // as it's counted. A turned period, a later day, another route, a
    // condition or Spending's refusal can't be.
    static let countable: Set<String> = ["stale", "retired", "late", "wallet", "no-ticket", "ticket", "capacity"]

    // Discarded on the phone: canceled, so it never counts, and its Watch
    // hears so. Not one with a row in Spending's log: that one's Undo is there.
    func dismiss(_ event: String, inbox: WatchInbox) async throws -> WatchReceipt? {
        guard try inbox.entries().contains(where: { $0.event == event && [.pending, .review, .expired].contains($0.state) }),
              WatchBooking.logged(commit().files)?.contains(event) == false else { throw SpendFailure.conflict }
        return try await settled(event, to: .canceled, inbox: inbox)
    }

    private func settled(_ event: String, to state: WatchReceipt.State, inbox: WatchInbox) async throws -> WatchReceipt? {
        do {
            try await commit().access { _ in
                var kept = try self.read()
                kept.pending.removeAll { $0["event"] as? String == event }
                kept.held.removeAll { $0["event"] as? String == event }
                try self.write(kept)
            }
            return try inbox.resolve(event, to: state)
        } catch {
            try? inbox.release(event)
            throw error
        }
    }

    // The route to book a held purchase on: its estimate's, the one kept for
    // it, or its row's token while that lasts.
    private static func route(for entry: WatchInbox.Entry, purchase: WatchPurchase?, in kept: Kept) -> [String: Any]? {
        if let pending = kept.pending.first(where: { $0["event"] as? String == entry.event }),
           let route = pending["route"] as? [String: Any] { return route }
        if let held = kept.held.first(where: { $0["event"] as? String == entry.event }),
           let route = held["route"] as? [String: Any] { return route }
        guard let name = purchase?.token,
              let token = kept.tokens.first(where: { $0["token"] as? String == name }) else { return nil }
        return routeOf(token)
    }

    // A token without what makes it one: the route alone can't book from a Watch.
    private static func routeOf(_ token: [String: Any]) -> [String: Any] {
        token.filter { !["token", "pairing", "generation", "expires"].contains($0.key) }
    }

    // The route of a purchase going to review, kept while its token lasts.
    private func keepRoute(_ entry: WatchInbox.Entry, now: Date) async {
        _ = try? await commit().access { _ in
            var kept = try self.read()
            guard Self.hold(entry, in: &kept, now: now) else { return }
            try self.write(kept)
        }
    }

    @discardableResult
    private static func hold(_ entry: WatchInbox.Entry, in kept: inout Kept, now: Date) -> Bool {
        guard entry.state == .pending || entry.state == .review, let data = entry.purchase,
              !kept.held.contains(where: { $0["event"] as? String == entry.event }),
              let name = (try? WatchPurchase.decode(data))?.token,
              let token = kept.tokens.first(where: { $0["token"] as? String == name }) else { return false }
        kept.held.append(["event": entry.event, "route": routeOf(token),
                          "at": NSNumber(value: Int64((now.timeIntervalSince1970 * 1000).rounded(.down)))])
        return true
    }

    // Estimates and kept routes go with their purchase: once it's settled,
    // or past the inbox's 30 days (`WatchInbox.kept`), when the inbox lets
    // its details go, or 90 days (`WatchInbox.retiredKept`) for one whose
    // Watch was disconnected first. With the inbox unreadable, by age
    // alone. The caller holds Spending's writer.
    func tidy(inbox: WatchInbox, now: Date = .now) throws {
        var kept = try read()
        let entries = try? inbox.entries()
        let window = WatchInbox.kept * 1000
        let ms = (now.timeIntervalSince1970 * 1000).rounded(.down)
        func stays(_ event: String?, since: Double?) -> Bool {
            let young = since.map { ms - $0 <= window } ?? false
            guard let entries else { return young }
            guard let entry = entries.first(where: { $0.event == event }) else { return young }
            guard [.pending, .review].contains(entry.state), entry.purchase != nil else { return false }
            let limit = entry.retired == true ? WatchInbox.retiredKept * 1000 : window
            return ms - Double(entry.received) <= limit
        }
        let pending = kept.pending.filter {
            stays($0["event"] as? String, since: Day.date($0["day"] as? String).map { $0.timeIntervalSince1970 * 1000 })
        }
        let held = kept.held.filter { stays($0["event"] as? String, since: ($0["at"] as? NSNumber)?.doubleValue) }
        guard pending.count != kept.pending.count || held.count != kept.held.count else { return }
        kept.pending = pending
        kept.held = held
        try write(kept)
    }

    // Spending's log after a commit: each Watch purchase with a row there
    // moves on to what the row says, however it was settled (booked,
    // matched with an Apple Pay tap, undone). Runs inside the writer, so it
    // touches only the inbox. True when an outcome is owed to a Watch.
    static func follow(_ saved: ApplePayLog.Saved, inbox: WatchInbox) -> Bool {
        guard let entries = try? inbox.entries() else { return false }
        var owed = false
        for row in saved.entries {
            guard let event = row.watch, let entry = entries.first(where: { $0.event == event }),
                  let next = followed(row, from: entry.state), next != entry.state else { continue }
            owed = (try? inbox.resolve(event, to: next, reason: entry.review)) != nil || owed
        }
        return owed
    }

    static func followed(_ row: PurchaseEntry, from state: WatchReceipt.State) -> WatchReceipt.State? {
        switch state {
        case .pending, .review:
            if [.undone, .notMine, .failed].contains(row.state) { return .canceled }
            return row.active && !row.needsTap ? .recorded : .review
        case .recorded:
            return [.undone, .notMine, .failed].contains(row.state) ? .canceled : nil
        case .rejected, .canceled, .expired:
            return nil
        }
    }

    // MARK: Reset

    // The pairing ended: its tokens go. Its purchases stay in the inbox for
    // review, each with the route its token held. The caller holds
    // Spending's writer.
    func retire(_ pairing: String, inbox: WatchInbox?, now: Date = .now) throws {
        var kept = try read()
        for entry in (try? inbox?.entries()) ?? [] where entry.pairing == pairing {
            Self.hold(entry, in: &kept, now: now)
        }
        kept.tokens.removeAll { $0["pairing"] as? String == pairing }
        try write(kept)
        WatchHereTable.shared.invalidate()
    }

    // Retired pairings that still have tokens: their retire couldn't be
    // written (the phone was locked), so it runs now. The caller holds
    // Spending's writer.
    func retireLeft(_ retired: [String], inbox: WatchInbox?, now: Date = .now) throws {
        let tokens = try read().tokens
        for pairing in retired where tokens.contains(where: { $0["pairing"] as? String == pairing }) {
            try retire(pairing, inbox: inbox, now: now)
        }
    }

    // Every Watch purchase on this phone, its tokens and estimates. The
    // generation stays, so no token from before can match again. The caller
    // holds Spending's writer.
    func reset(inbox: WatchInbox) throws {
        try inbox.clear()
        var kept = try read()
        kept.tokens = []
        kept.pending = []
        kept.held = []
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
                    held: saved["held"] as? [[String: Any]] ?? [], replaced: saved["replaced"] as? Bool == true)
    }

    private func write(_ kept: Kept) throws {
        var saved: [String: Any] = ["format": Self.format, "tokens": kept.tokens, "pending": kept.pending]
        if let state = kept.state { saved["state"] = state }
        if !kept.held.isEmpty { saved["held"] = kept.held }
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
