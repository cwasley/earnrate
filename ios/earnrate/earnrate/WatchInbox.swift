import Foundation

// Purchases from the Watch, kept on the phone before anything is said back:
// written atomically, protected until first unlock and excluded from
// backup, so the receipt the Watch gets means the phone has the purchase.
// A write or read that fails sends nothing, and the Watch sends it again.
// Each event is taken once; a repeat gets the answer already given. Nothing
// here books a purchase.
nonisolated struct WatchInbox {
    // Raise when an older app would misread the file; it then leaves a newer
    // one as it is.
    static let format = 1
    static let fileName = "watch-inbox.json"
    // WATCH_RECEIPT_MS: an older purchase may be one already handled and
    // forgotten, so it's refused; a pending one's details go after this.
    static let kept: TimeInterval = 30 * 24 * 60 * 60
    // One from a pairing its Watch retired waits for review this long from
    // when it arrived, then expires as any other.
    static let retiredKept: TimeInterval = 90 * 24 * 60 * 60
    // WATCH_SKEW_MS
    static let skew: TimeInterval = 5 * 60
    // Every read, change and write of the file, one at a time.
    private static let lock = NSLock()
    // This launch's: a claim from another launch was cut off by a crash or
    // kill, and holds nothing back.
    static let launch = UUID().uuidString

    let file: URL
    var launch = WatchInbox.launch

    struct Entry: Codable, Equatable {
        let event: String
        let pairing: String
        let delivery: String?
        let instant: Int64 // ms
        let received: Int64 // ms
        var changed: Int64 // ms
        var step: Int
        var state: WatchReceipt.State
        // The purchase as the Watch sent it, for booking or review; gone once
        // it's finished or expired.
        var purchase: Data?
        // An outcome its Watch hasn't had: kept until a transfer of it
        // finishes without an error (`delivered`), since that Watch may not be
        // the active one, and a transfer can fail.
        var owed: Bool?
        // Being booked, by the launch named: a cancel waits for the outcome.
        // Released when booking fails, so the next try or the cancel goes
        // ahead.
        var claimedBy: String?
        // Why the phone holds it for the person (the engine's `WatchReview`
        // or `WatchPhoneReview`).
        var review: String?
        // Its Watch was disconnected before it was finished: never booked
        // without the person, and waits for review for `retiredKept`.
        var retired: Bool?

        var receipt: WatchReceipt {
            WatchReceipt(pairing: pairing, event: event, step: step, state: state)
        }

        // Expired once its details are gone, the day review shows.
        var expires: Date {
            Date(timeIntervalSince1970: Double(received) / 1000).addingTimeInterval(WatchInbox.kept)
        }
    }

    enum Problem: Error, Equatable {
        case locked // before the phone's first unlock
        case unreadable
        case newer
    }

    private struct Saved: Codable {
        var format: Int
        var entries: [Entry]
    }

    #if os(iOS)
    static func shared() -> WatchInbox? {
        guard let support = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ) else { return nil }
        return WatchInbox(file: support.appending(path: fileName))
    }
    #endif

    func entries() throws -> [Entry] {
        try Self.lock.withLock { try read() }
    }

    func reviewEvents() throws -> Set<String> {
        Set(try entries().filter { $0.state == .review && $0.purchase != nil }.map(\.event))
    }

    // Event and delivery ids already taken, for the engine's `seen`.
    func seen() throws -> [String] {
        try entries().flatMap { [$0.event] + ($0.delivery.map { [$0] } ?? []) }
    }

    // A transfer from the Watch: a purchase or a cancel. The receipt to send
    // back once it's written, or nil when there's nothing to answer. Throws
    // when the file can't be read or written: nothing goes back, and the
    // Watch sends it again.
    func take(_ userInfo: [String: Any], retired: [String], now: Date = .now) throws -> WatchReceipt? {
        if let data = userInfo[WatchPurchase.key] as? Data {
            return try take(purchase: data, retired: retired, now: now)
        }
        if let data = userInfo[WatchPurchaseCancel.key] as? Data,
           let cancel = try? WatchPurchaseCancel.decode(data) {
            return try self.cancel(cancel, now: now)
        }
        return nil
    }

    private func take(purchase data: Data, retired: [String], now: Date) throws -> WatchReceipt? {
        let purchase: WatchPurchase
        do {
            purchase = try WatchPurchase.decode(data)
        } catch WatchPurchase.Problem.newer {
            // From a newer Watch app: kept waiting there until this app can read it.
            return nil
        } catch {
            return try refuse(data, now: now)
        }
        return try change { entries in
            if let known = entries.first(where: { $0.event == purchase.event }) {
                return (known.receipt, false)
            }
            let ms = Self.ms(now)
            let refused = retired.contains(purchase.pairing)
                || purchase.delivery.map { delivery in
                    entries.contains { $0.delivery == delivery || $0.event == delivery }
                } ?? false
                || Double(ms - purchase.instant) > Self.kept * 1000
                || Double(purchase.instant - ms) > Self.skew * 1000
            let entry = Entry(
                event: purchase.event, pairing: purchase.pairing, delivery: purchase.delivery,
                instant: purchase.instant, received: ms, changed: ms, step: 1,
                state: refused ? .rejected : .pending, purchase: refused ? nil : data
            )
            entries.append(entry)
            return (entry.receipt, true)
        }
    }

    // A purchase the phone can't read still gets an answer when it names its
    // event, so the Watch stops sending it.
    private func refuse(_ data: Data, now: Date) throws -> WatchReceipt? {
        struct Named: Decodable {
            let pairing: String
            let event: String
        }
        guard let named = try? JSONDecoder().decode(Named.self, from: data),
              (1...64).contains(named.pairing.count), (1...100).contains(named.event.count)
        else { return nil }
        return try change { entries in
            if let known = entries.first(where: { $0.event == named.event }) { return (known.receipt, false) }
            let ms = Self.ms(now)
            let entry = Entry(
                event: named.event, pairing: named.pairing, delivery: nil, instant: ms, received: ms,
                changed: ms, step: 1, state: .rejected, purchase: nil
            )
            entries.append(entry)
            return (entry.receipt, true)
        }
    }

    // Canceled unless it was recorded. One the phone hasn't had yet is kept
    // as canceled, so the purchase arriving after it is never taken.
    func cancel(_ cancel: WatchPurchaseCancel, now: Date = .now) throws -> WatchReceipt? {
        try change { entries in
            let ms = Self.ms(now)
            guard let at = entries.firstIndex(where: { $0.event == cancel.event }) else {
                let entry = Entry(
                    event: cancel.event, pairing: cancel.pairing, delivery: nil, instant: ms, received: ms,
                    changed: ms, step: 1, state: .canceled, purchase: nil
                )
                entries.append(entry)
                return (entry.receipt, true)
            }
            guard entries[at].pairing == cancel.pairing, entries[at].claimedBy != launch else { return (nil, false) }
            switch entries[at].state {
            case .recorded, .rejected, .canceled:
                return (entries[at].receipt, false)
            case .pending, .review, .expired:
                Self.move(&entries[at], to: .canceled, at: ms)
                return (entries[at].receipt, true)
            }
        }
    }

    // An outcome from booking or review, owed to its Watch until delivered.
    // Nil when the event is unknown or already rejected or canceled: nothing
    // moves on from those. One in review again keeps its state and takes
    // the new reason.
    func resolve(_ event: String, to state: WatchReceipt.State, reason: String? = nil,
                 now: Date = .now) throws -> WatchReceipt? {
        try change { entries in
            guard let at = entries.firstIndex(where: { $0.event == event }) else { return (nil, false) }
            let claimed = entries[at].claimedBy != nil
            entries[at].claimedBy = nil
            guard !entries[at].state.final else { return (nil, claimed) }
            if entries[at].state == state {
                // Still in review, now for another reason: nothing new for its Watch.
                guard state == .review, let reason, reason != entries[at].review else { return (nil, claimed) }
                entries[at].review = reason
                return (nil, true)
            }
            Self.move(&entries[at], to: state, at: Self.ms(now))
            entries[at].owed = true
            entries[at].review = state == .review ? reason : nil
            return (entries[at].receipt, true)
        }
    }

    // Taken for booking, while it's pending or in review with its details.
    func claim(_ event: String) throws -> Bool {
        try change { entries in
            guard let at = entries.firstIndex(where: { $0.event == event }),
                  entries[at].state == .pending || entries[at].state == .review, entries[at].purchase != nil
            else { return (false, false) }
            entries[at].claimedBy = launch
            return (true, true)
        }
    }

    func release(_ event: String) throws {
        try change { entries in
            guard let at = entries.firstIndex(where: { $0.event == event }), entries[at].claimedBy != nil else {
                return ((), false)
            }
            entries[at].claimedBy = nil
            return ((), true)
        }
    }

    // A transfer of `receipt` finished without an error: its Watch has it,
    // unless a later outcome is owed since.
    func delivered(_ receipt: WatchReceipt) throws {
        try change { entries in
            guard let at = entries.firstIndex(where: { $0.event == receipt.event }),
                  entries[at].pairing == receipt.pairing, entries[at].step == receipt.step,
                  entries[at].owed == true
            else { return ((), false) }
            entries[at].owed = nil
            return ((), true)
        }
    }

    // Pending purchases past their 30 days expire, keeping only the id;
    // finished ones are forgotten 30 days after their last change. One with
    // a row in Spending's log (`logged`, nil when it can't be read) was
    // recorded or is held there for the person, so it never expires. One
    // from a pairing its Watch retired stays for review for 90 days
    // (`retiredKept`). The outcomes owed
    // to `pairing`, the active Watch's, every time until one is delivered;
    // another Watch's wait until it's active, and a pairing it retired gets
    // none.
    func prune(for pairing: String?, retired: [String] = [], logged: Set<String>? = [],
               now: Date = .now) throws -> [WatchReceipt] {
        try change { entries in
            let ms = Self.ms(now)
            let limit = Int64(Self.kept * 1000)
            let retiredLimit = Int64(Self.retiredKept * 1000)
            var changed = false
            for at in entries.indices where [.pending, .review].contains(entries[at].state)
                && retired.contains(entries[at].pairing) && entries[at].retired != true
                && entries[at].claimedBy != launch && entries[at].purchase != nil {
                if entries[at].state == .pending {
                    Self.move(&entries[at], to: .review, at: ms)
                    entries[at].review = "retired"
                }
                entries[at].retired = true
                changed = true
            }
            for at in entries.indices where [.pending, .review].contains(entries[at].state)
                && entries[at].claimedBy != launch
                && ms - entries[at].received > (entries[at].retired == true ? retiredLimit : limit) {
                guard let logged, !logged.contains(entries[at].event) else { continue }
                Self.move(&entries[at], to: .expired, at: ms)
                entries[at].owed = true
                changed = true
            }
            var receipts: [WatchReceipt] = []
            for at in entries.indices where entries[at].owed == true {
                if entries[at].pairing == pairing {
                    receipts.append(entries[at].receipt)
                } else if retired.contains(entries[at].pairing) {
                    entries[at].owed = nil
                    changed = true
                }
            }
            let before = entries.count
            // One still owed waits another 30 days for a Watch that may be gone.
            entries.removeAll {
                $0.state != .pending && $0.state != .review && $0.purchase == nil
                    && ms - $0.changed > ($0.owed == true ? 2 * limit : limit)
            }
            return (receipts, changed || entries.count != before)
        }
    }

    // Full reset: every Watch purchase on this phone.
    func clear() throws {
        try Self.lock.withLock {
            do {
                try FileManager.default.removeItem(at: file)
            } catch CocoaError.fileNoSuchFile {}
        }
    }

    private static func move(_ entry: inout Entry, to state: WatchReceipt.State, at ms: Int64) {
        entry.state = state
        entry.step += 1
        entry.changed = ms
        if state != .pending, state != .review { entry.purchase = nil }
    }

    private func change<T>(_ edit: (inout [Entry]) -> (T, Bool)) throws -> T {
        try Self.lock.withLock {
            var entries = try read()
            let (result, changed) = edit(&entries)
            if changed { try write(entries) }
            return result
        }
    }

    // A file this app can't read is never written over: a damaged one would
    // forget what was taken, and a newer one holds purchases it can't read.
    private func read() throws -> [Entry] {
        let data: Data
        do {
            data = try Data(contentsOf: file)
        } catch CocoaError.fileReadNoSuchFile {
            return []
        } catch CocoaError.fileReadNoPermission {
            throw Problem.locked
        } catch {
            throw Problem.unreadable
        }
        struct Format: Decodable { let format: Int }
        guard let format = try? JSONDecoder().decode(Format.self, from: data) else { throw Problem.unreadable }
        if format.format > Self.format { throw Problem.newer }
        guard format.format == Self.format, let saved = try? JSONDecoder().decode(Saved.self, from: data) else {
            throw Problem.unreadable
        }
        return saved.entries
    }

    private func write(_ entries: [Entry]) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let data = try WatchMessages.encoder.encode(Saved(format: Self.format, entries: entries))
        #if os(iOS)
        try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: file, options: .atomic)
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = file
        try excluded.setResourceValues(values)
    }

    private static func ms(_ date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 * 1000).rounded(.down))
    }
}
