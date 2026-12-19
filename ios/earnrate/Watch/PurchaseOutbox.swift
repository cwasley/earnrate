import Foundation

// Purchases entered on the Watch, written here before the Watch says
// Queued and sent to the phone as queued user info transfers, again under
// the same event id until the phone answers. The phone's receipt means it
// has the purchase: the amount is dropped here then, keeping only its
// state. Unanswered for seven days, a purchase expires and is never sent
// again; the person enters it on the phone. A cancel unanswered for seven
// days stops too, unconfirmed: it may still be on the phone.
nonisolated struct PurchaseOutbox {
    // Raise when an older Watch app would misread the file; it then leaves a
    // newer one as it is.
    static let format = 1
    // WATCH_RETRY_MS
    static let retry: TimeInterval = 7 * 24 * 60 * 60
    // A transfer the session has handed over without an answer goes again
    // after this.
    static let resend: TimeInterval = 60
    // Finished entries are forgotten after this.
    static let kept: TimeInterval = 30 * 24 * 60 * 60
    private static let lock = NSLock()

    let file: URL
    // `resend`, shorter only in tests.
    var wait: TimeInterval = PurchaseOutbox.resend

    struct Entry: Codable, Equatable {
        enum State: String, Codable {
            case queued // here only, or sent without an answer yet
            case pending, review, recorded, rejected, canceled, expired
            case unconfirmed // a cancel the phone never answered
        }

        let event: String
        let pairing: String
        let instant: Int64 // ms
        var changed: Int64 // ms
        var state: State
        var step = 0 // the last receipt's
        // Until the phone's receipt.
        var purchase: WatchPurchase?
        var sent: Int64? // when the purchase was last handed to the session
        // A cancel the phone hasn't answered, and when it last went.
        var canceling: Int64?
        var cancelAsked: Int64?
        // Kept after the receipt drops the purchase.
        var estimate: Bool?
    }

    enum Problem: Error, Equatable {
        case unreadable
        case newer
        case invalid
    }

    // What to hand the session, each with the id WCSession's queue is
    // checked against.
    struct Outgoing: Equatable {
        let id: String
        let message: [String: Any]

        static func == (a: Outgoing, b: Outgoing) -> Bool { a.id == b.id }
    }

    private struct Saved: Codable {
        var format: Int
        var entries: [Entry]
    }

    #if os(watchOS)
    static func shared() -> PurchaseOutbox? {
        guard let support = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ) else { return nil }
        return PurchaseOutbox(file: support.appending(path: "watch-outbox.json"))
    }
    #endif

    func entries() throws -> [Entry] {
        try Self.lock.withLock { try read() }
    }

    // Written before it returns, so the Watch says Queued only for a
    // purchase that survives a crash. The same event again changes nothing.
    @discardableResult
    func queue(_ purchase: WatchPurchase, now: Date = .now) throws -> Entry.State {
        guard purchase.valid, purchase.format == WatchPurchase.format else { throw Problem.invalid }
        return try change { entries in
            if let known = entries.first(where: { $0.event == purchase.event }) { return (known.state, false) }
            entries.append(Entry(
                event: purchase.event, pairing: purchase.pairing, instant: purchase.instant,
                changed: Self.ms(now), state: .queued, purchase: purchase,
                estimate: purchase.amount == .estimate ? true : nil
            ))
            return (.queued, true)
        }
    }

    // What to send now, on an activated session: purchases and cancels the
    // phone hasn't answered, not already in the session's queue
    // (`outstanding`, from `WatchMessages.event`), and not handed over in
    // the last minute. Written as sent before they're handed over. A
    // purchase past its seven days expires instead.
    func due(outstanding: Set<String>, now: Date = .now) throws -> [Outgoing] {
        try change { entries in
            let ms = Self.ms(now)
            let wait = Int64(self.wait * 1000)
            var out: [Outgoing] = []
            var expired = false
            for at in entries.indices {
                let entry = entries[at]
                if entry.canceling != nil, Double(ms - (entry.cancelAsked ?? entry.changed)) > Self.retry * 1000 {
                    entries[at].state = .unconfirmed
                    entries[at].canceling = nil
                    entries[at].purchase = nil
                    entries[at].sent = nil
                    entries[at].changed = ms
                    expired = true
                    continue
                }
                if entry.state == .queued, let purchase = entry.purchase {
                    if Double(ms - entry.instant) > Self.retry * 1000 {
                        entries[at].state = .expired
                        entries[at].changed = ms
                        entries[at].sent = nil
                        expired = true
                        continue
                    }
                    let id = WatchPurchase.key + ":" + entry.event
                    if !outstanding.contains(id), entry.sent.map({ ms - $0 >= wait }) ?? true,
                       let message = purchase.userInfo {
                        entries[at].sent = ms
                        out.append(Outgoing(id: id, message: message))
                    }
                }
                if let last = entry.canceling {
                    let id = WatchPurchaseCancel.key + ":" + entry.event
                    if !outstanding.contains(id), ms - last >= wait || last == 0,
                       let message = WatchPurchaseCancel(pairing: entry.pairing, event: entry.event).userInfo {
                        entries[at].canceling = ms
                        out.append(Outgoing(id: id, message: message))
                    }
                }
            }
            let before = entries.count
            let limit = Int64(Self.kept * 1000)
            entries.removeAll { $0.state != .queued && $0.canceling == nil && ms - $0.changed > limit }
            return (out, !out.isEmpty || expired || entries.count != before)
        }
    }

    // When a purchase or cancel not in the session's queue next goes again:
    // a transfer can finish without the phone answering (it couldn't write
    // it), and nothing else would send it.
    func next(outstanding: Set<String>) throws -> Date? {
        let wait = Int64(self.wait * 1000)
        let times = try entries().flatMap { entry -> [Int64] in
            var times: [Int64] = []
            if entry.state == .queued, entry.purchase != nil, let sent = entry.sent,
               !outstanding.contains(WatchPurchase.key + ":" + entry.event) {
                times.append(sent + wait)
            }
            if let last = entry.canceling, !outstanding.contains(WatchPurchaseCancel.key + ":" + entry.event) {
                times.append(last + wait)
            }
            return times
        }
        return times.min().map { Date(timeIntervalSince1970: Double($0) / 1000) }
    }

    // A purchase never handed to the session, or that expired here
    // unanswered, is canceled here. One that may have reached the phone
    // stays as it is until the phone answers the cancel: it may already be
    // recorded there.
    @discardableResult
    func cancel(_ event: String, now: Date = .now) throws -> Entry.State? {
        try change { entries in
            guard let at = entries.firstIndex(where: { $0.event == event }) else { return (nil, false) }
            let entry = entries[at]
            switch entry.state {
            case .queued where entry.sent == nil, .expired where entry.notSent && entry.canceling == nil:
                entries[at].state = .canceled
                entries[at].purchase = nil
                entries[at].changed = Self.ms(now)
            case .queued, .pending, .review, .expired:
                guard entry.canceling == nil else { return (entry.state, false) }
                entries[at].canceling = 0
                entries[at].cancelAsked = Self.ms(now)
            case .recorded, .rejected, .canceled, .unconfirmed:
                return (entry.state, false)
            }
            return (entries[at].state, true)
        }
    }

    // The phone's answer. Ignored when it's for another pairing, older than
    // one already applied, or after the purchase was canceled or rejected.
    @discardableResult
    func apply(_ receipt: WatchReceipt, now: Date = .now) throws -> Bool {
        try change { entries in
            guard let at = entries.firstIndex(where: { $0.event == receipt.event }) else { return (false, false) }
            let entry = entries[at]
            guard entry.pairing == receipt.pairing, receipt.step > entry.step,
                  entry.state != .canceled, entry.state != .rejected
            else { return (false, false) }
            entries[at].step = receipt.step
            entries[at].state = Entry.State(rawValue: receipt.state.rawValue) ?? .pending
            entries[at].purchase = nil
            entries[at].sent = nil
            entries[at].changed = Self.ms(now)
            if receipt.state == .canceled || receipt.state == .recorded || receipt.state == .rejected {
                entries[at].canceling = nil
            }
            return (true, true)
        }
    }

    // The pairing ended: its purchases go, sent or not, since the phone
    // refuses that pairing now.
    func retire(_ pairing: String) throws {
        try change { entries in
            let before = entries.count
            entries.removeAll { $0.pairing == pairing }
            return ((), entries.count != before)
        }
    }

    // Full reset: every purchase on this Watch.
    func clear() throws {
        try Self.lock.withLock {
            do {
                try FileManager.default.removeItem(at: file)
            } catch CocoaError.fileNoSuchFile {}
        }
    }

    private func change<T>(_ edit: (inout [Entry]) -> (T, Bool)) throws -> T {
        try Self.lock.withLock {
            var entries = try read()
            let (result, changed) = edit(&entries)
            if changed { try write(entries) }
            return result
        }
    }

    // A file this app can't read is never written over.
    private func read() throws -> [Entry] {
        let data: Data
        do {
            data = try Data(contentsOf: file)
        } catch CocoaError.fileReadNoSuchFile {
            return []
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
        #if os(watchOS)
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

// What the Watch says about a purchase, in a few words: anything the person
// settles on the phone says Check on iPhone.
nonisolated extension PurchaseOutbox.Entry {
    static let cancelingText = "Canceling"
    static let notSentText = "Not sent"

    // Expired here, unanswered: the phone never had it.
    var notSent: Bool { state == .expired && purchase != nil }

    var isEstimate: Bool { estimate == true || purchase?.amount == .estimate }

    var status: String {
        if canceling != nil, cancelable(ignoring: true) { return Self.cancelingText }
        if notSent { return Self.notSentText }
        return switch state {
        case .queued: "Waiting for iPhone"
        case .pending: "Sent to iPhone"
        case .recorded: "Recorded"
        case .rejected: "Not recorded"
        case .canceled: "Canceled"
        case .review, .expired, .unconfirmed: WatchScreen.checkPhone
        }
    }

    // Not yet final, and no cancel already on its way.
    var cancelable: Bool { cancelable(ignoring: false) }

    private func cancelable(ignoring asked: Bool) -> Bool {
        (asked || canceling == nil) && [.queued, .pending, .review, .expired].contains(state)
    }
}
