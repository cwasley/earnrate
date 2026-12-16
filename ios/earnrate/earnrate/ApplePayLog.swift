import Foundation
import Observation
import UIKit
import UserNotifications

// What the engine said about one logged purchase (`logPurchase` in
// ios/engine/entry.ts).
struct LoggedPurchase: Decodable {
    let status: String
    let message: String
    let store: String
    let storeKey: String?
    let better: String?
    let kinds: PurchaseKinds?
    // For a store earnrate doesn't know: the kind it counted as, and
    // whether that was the person's pick or a guess from the name.
    let kind: String?
    let kindFrom: String?
    // While the kind is asked: what the purchase already counted toward,
    // whatever the store (a welcome bonus).
    let counted: String?
    // The engine's record of what the purchase added, kept as it came for Undo.
    let undo: String?
    let tally: SpendFields?

    enum CodingKeys: String, CodingKey {
        case status, message, store, storeKey, better, kinds, kind, kindFrom, counted, undo, tally
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = try c.decode(String.self, forKey: .status)
        message = try c.decode(String.self, forKey: .message)
        store = try c.decode(String.self, forKey: .store)
        storeKey = try c.decodeIfPresent(String.self, forKey: .storeKey)
        better = try c.decodeIfPresent(String.self, forKey: .better)
        kinds = try c.decodeIfPresent(PurchaseKinds.self, forKey: .kinds)
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        kindFrom = try c.decodeIfPresent(String.self, forKey: .kindFrom)
        counted = try c.decodeIfPresent(String.self, forKey: .counted)
        tally = try c.decodeIfPresent(SpendFields.self, forKey: .tally)
        undo = try c.decodeIfPresent(JSONText.self, forKey: .undo)?.text
    }
}

struct PurchaseKinds: Codable, Hashable {
    struct Kind: Codable, Hashable {
        let key: String
        let label: String
    }

    let quick: [Kind]
    let moreLabel: String
    let more: [Kind]
    let other: Kind
}

struct CardNameMatch: Decodable {
    let name: String
    let cardId: String?
    let candidates: [String]
    let ask: String
}

// Any JSON value, kept as its text.
private struct JSONText: Decodable {
    let text: String

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer().decode(AnyJSON.self)
        let data = try JSONSerialization.data(withJSONObject: value.object, options: [.sortedKeys, .fragmentsAllowed])
        text = String(decoding: data, as: UTF8.self)
    }
}

private struct AnyJSON: Decodable {
    let object: Any

    init(from decoder: Decoder) throws {
        if let keyed = try? decoder.container(keyedBy: AnyKey.self) {
            var dict: [String: Any] = [:]
            for key in keyed.allKeys { dict[key.stringValue] = try keyed.decode(AnyJSON.self, forKey: key).object }
            object = dict
        } else if var list = try? decoder.unkeyedContainer() {
            var items: [Any] = []
            while !list.isAtEnd { items.append(try list.decode(AnyJSON.self).object) }
            object = items
        } else {
            let single = try decoder.singleValueContainer()
            if single.decodeNil() { object = NSNull() }
            else if let b = try? single.decode(Bool.self) { object = b }
            else if let n = try? single.decode(Double.self) { object = n }
            else { object = try single.decode(String.self) }
        }
    }
}

private struct AnyKey: CodingKey {
    var stringValue: String
    var intValue: Int? { nil }
    init(stringValue: String) { self.stringValue = stringValue }
    init?(intValue: Int) { nil }
}

// One Apple Pay purchase, as the list shows it.
struct PurchaseEntry: Codable, Identifiable, Hashable {
    enum State: String, Codable {
        case recorded // counted in My wallet
        case nothing // nothing to track on this card here
        case needsCard // which saved card Wallet's name is
        case needsKind // what kind of place an unknown store is
        case notMine // a card that isn't one of the saved cards
        case undone
        case failed
    }

    let id: UUID
    let date: Date
    let merchant: String // as Wallet said it
    var store: String // as earnrate names it
    let amount: Double
    let abroad: Bool?
    let walletCard: String // the card's name in Apple Wallet, never a number
    var cardId: String?
    var kind: String?
    var state: State
    var message: String
    var undo: String?
    var ask: String?
    var candidates: [String] = []
    var kinds: PurchaseKinds?
    var better: String?
    var kindFrom: String? // "guess" or "picked", for a store earnrate doesn't know
    var counted: String? // counted already while the kind waits (needsKind)

    var spending: SpendEvidence?
    var sequence: Int?
    var valuedDay: String?
    var revision: UUID?
    var invalidated: Bool?
    var reversedWallet: Bool?

    var complete: Bool {
        let cents = (amount * 100).rounded()
        return !merchant.isEmpty && cents >= 1 && cents <= 9_007_199_254_740_991
    }
    var active: Bool { state == .recorded || state == .needsKind || state == .nothing }
    var canUndo: Bool { active && (undo != nil || spending?.contribution != nil) }
    var tap: Bool { spending?.source != .manual || spending?.pairedID != nil }

    // Counted as a kind the app guessed or remembered, which a tap can change.
    var kindSaid: Bool { kindFrom != nil }
    var needsTap: Bool { state == .needsCard || state == .needsKind }
}

// Apple Pay purchases that Shortcuts' Transaction automation hands the app
// (LogPurchaseIntent), recorded in the wallet through the engine's record
// rules. The automation can run while the phone is locked, when the wallet
// (complete file protection) can't be read: the tap waits in a small queue
// readable after the first unlock, and is recorded once the phone is
// unlocked or the app opens. Nothing leaves the phone.
@Observable final class ApplePayLog {
    static let shared = ApplePayLog()

    struct Tap: Codable, Equatable {
        let id: UUID
        let date: Date
        let merchant: String
        let amount: Double?
        let abroad: Bool?
        let card: String
        var capturedDay: String?
        var generation: Int?
    }

    struct Saved: Codable {
        var entries: [PurchaseEntry] = []
        // Apple Wallet's name → saved card id, or "" for a card that isn't one.
        var names: [String: String] = [:]
        var asked: [String] = [] // names already asked about by notification
        var noted: [String: Date] = [:] // store → its last better-card note
        // Optional, so a log saved without them still reads.
        var noteClaims: [String: Date]?
        var askedStores: [String]? // stores already asked about by notification
        var storeKinds: [String: String]? // store → the kind picked in the list
        var spending: SpendSection?
        var commitID: UUID?
        var restoreID: UUID?
        var lastSequence: Int?

        mutating func nextSequence() throws -> Int {
            // Backfill uses the original row index as its tie breaker.
            let last = lastSequence ?? ApplePayLog.kept
            guard last >= 0, last < 9_007_199_254_740_991 else { throw SpendFailure.corrupt }
            lastSequence = last + 1
            return last + 1
        }

        var generation: Int? {
            guard case .integer(let value) = spending?.totals["generation"] else { return nil }
            return value
        }

        func eligible(_ entry: PurchaseEntry) -> Bool {
            guard let generation else { return false }
            return entry.invalidated != true && entry.spending?.generation == generation
        }

        func contains(_ id: UUID) -> Bool {
            entries.contains { $0.id == id || $0.spending?.pairedID == id }
        }

        mutating func insert(_ entry: PurchaseEntry, now: Date) {
            entries.insert(entry, at: 0)
            entries.sort { $0.date > $1.date }
            let oldest = now.addingTimeInterval(-ApplePayLog.keptFor)
            entries = Array(entries.filter { $0.date > oldest || $0.needsTap }.prefix(ApplePayLog.kept))
        }
    }

    private(set) var entries: [PurchaseEntry] = []
    private(set) var names: [String: String] = [:]
    private(set) var waiting = 0 // taps queued while the phone was locked
    var betterNotes: Bool {
        didSet { UserDefaults.standard.set(betterNotes, forKey: Self.notesKey) }
    }

    var attention: Int { entries.filter(\.needsTap).count }
    var lastLogged: PurchaseEntry? { entries.first(where: \.tap) }

    private let writer: PurchaseCommit
    @ObservationIgnored private var generation: Int?
    @ObservationIgnored private var clock = { Date.now }
    #if DEBUG
    @ObservationIgnored private var send: ((UUID, Bool) -> Bool)?

    init(writer: PurchaseCommit, clock: @escaping () -> Date = { .now }, send: @escaping (UUID, Bool) -> Bool) {
        self.writer = writer
        self.clock = clock
        self.send = send
        betterNotes = true
    }
    #endif

    private static let notesKey = "applePayBetterNotes"
    static let kept = 200
    private static let keptFor: TimeInterval = 180 * 24 * 60 * 60
    private static let noteEvery: TimeInterval = 7 * 24 * 60 * 60

    private init() {
        writer = AppModel.shared.purchases
        betterNotes = UserDefaults.standard.object(forKey: Self.notesKey) as? Bool ?? true
        waiting = (try? writer.waiting().count) ?? 0
        NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await ApplePayLog.shared.process() }
        }
    }

    // MARK: From the automation

    // Queues the tap, and records it now if the phone is unlocked. The
    // answer is for anyone who builds their own shortcut around it.
    func receive(merchant: String?, amount: Double?, card: String?) async -> String {
        let now = clock()
        AbroadMode.shared.followTrip()
        let tap = Tap(
            id: UUID(),
            date: now,
            merchant: (merchant ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            amount: amount,
            abroad: AbroadMode.shared.on,
            card: Self.cleanName(card ?? ""),
            capturedDay: Day.text(now), generation: generation
        )
        do {
            waiting = try writer.enqueue(tap)
        } catch {
            return "Couldn't save this purchase."
        }
        guard writer.unlocked() else { return "Saved. earnrate counts it once your iPhone is unlocked." }
        await process()
        return entries.first { $0.id == tap.id }?.message ?? ""
    }

    func publish(_ saved: Saved) {
        generation = saved.generation
        entries = saved.entries
        names = saved.names
        if let count = try? writer.waiting().count { waiting = count }
    }

    func process() async {
        guard writer.unlocked() else { return }
        do {
            let engine = try await AppModel.shared.purchaseEngine()
            let taps = try await writer.access { _ in
                let store = SpendStore(files: writer.files, engine: engine, unlocked: writer.unlocked)
                let saved = try await store.prepare(today: Day.text(clock())).saved
                publish(saved)
                return try writer.pending(generation: saved.generation)
            }
            for tap in taps {
                try await drain(tap, engine: engine, now: clock())
                if try writer.waiting().first?.id == tap.id { break }
            }
            waiting = try writer.waiting().count
        } catch {
            return
        }
    }

    private func drain(_ tap: Tap, engine: Engine, now: Date) async throws {
        try await commit(tap, engine: engine, now: now) { draft in
            guard let generation = draft.saved.generation else { throw SpendFailure.corrupt }
            var note: (String, String)?
            var entry = PurchaseEntry(
                id: tap.id, date: tap.date, merchant: tap.merchant, store: tap.merchant,
                amount: tap.amount ?? 0, abroad: tap.abroad, walletCard: tap.card, state: .failed, message: "",
                spending: SpendEvidence(source: .tap, capturedDay: tap.capturedDay ?? Day.text(tap.date),
                                        generation: generation, approximate: tap.capturedDay == nil),
                sequence: try draft.saved.nextSequence()
            )
            if !entry.complete {
                entry.message = tap.merchant.isEmpty ? "Wallet didn't say the store." : "Wallet didn't say the amount."
            } else {
                entry = try await place(entry, draft: draft, note: &note)
            }
            return (entry, note)
        }
    }

    func commit(_ tap: Tap, engine: Engine, now: Date,
                prepare: (PurchaseCommit.Draft) async throws -> (PurchaseEntry, (String, String)?)) async throws {
        var alert: Alert?
        let committed = try await writer.change(engine: engine, today: Day.text(now), intake: tap) { draft in
            let (entry, note) = try await prepare(draft)
            draft.insert(entry, now: now)
            if draft.saved.contains(entry.id) {
                alert = claim(entry, note: note, now: now, saved: &draft.saved)
            }
        }
        guard committed != nil, let alert else { return }
        guard let key = alert.key else {
            await post(title: alert.title, body: alert.body, id: tap.id, quiet: false)
            return
        }
        var delivery = Saved()
        await noteBetter(alert, key: key, entry: tap.id, saved: &delivery)
        guard let posted = delivery.noted[key] else {
            try await writer.releaseFailedNote(key: key, claim: now, engine: engine)
            return
        }
        _ = try await writer.change(engine: engine, today: Day.text(now)) { draft in
            guard draft.saved.noteClaims?[key] == now else { throw SpendFailure.conflict }
            draft.saved.noteClaims?[key] = nil
            draft.saved.noted[key] = posted
        }
    }

    private func place(_ entry: PurchaseEntry, draft: PurchaseCommit.Draft, note: inout (String, String)?) async throws -> PurchaseEntry {
        var entry = entry
        if let known = draft.saved.names[entry.walletCard] {
            if known.isEmpty {
                entry.state = .notMine
                entry.message = ""
                return entry
            }
            let recorded = try await record(entry, on: known, draft: draft) { note = ($0, $1) }
            if recorded.state != .failed { return recorded }
            draft.saved.names[entry.walletCard] = nil
        }
        let match = try await AppModel.shared.matchCard(entry.walletCard, draft: draft)
        if let id = match.cardId {
            return try await record(entry, on: id, draft: draft) { note = ($0, $1) }
        }
        entry.state = .needsCard
        entry.ask = match.ask
        entry.candidates = match.candidates
        entry.message = ""
        return entry
    }

    private func record(_ entry: PurchaseEntry, on cardId: String, kind: String? = nil, draft: PurchaseCommit.Draft,
                        note: (String, String) -> Void = { _, _ in }) async throws -> PurchaseEntry {
        var entry = entry
        guard var evidence = entry.spending, draft.saved.eligible(entry), entry.complete else { throw SpendFailure.conflict }
        entry.cardId = cardId
        entry.revision = UUID()
        entry.reversedWallet = nil
        let picked = kind == nil
            ? draft.saved.storeKinds?[Self.storeKey(entry.merchant)] ?? PlaceKinds.shared.kind(named: entry.merchant)
            : nil
        let result = try await AppModel.shared.logPurchase(cardId, merchant: entry.merchant, amount: entry.amount, abroad: entry.abroad ?? false, kind: kind, picked: picked, capturedDay: evidence.capturedDay, draft: draft)
        entry.message = result.message
        entry.store = result.store
        entry.undo = result.undo
        entry.kinds = result.kinds
        entry.better = result.better
        entry.kind = result.kind ?? kind
        entry.kindFrom = result.kindFrom
        entry.counted = result.counted
        switch result.status {
        case "recorded": entry.state = .recorded
        case "nothing": entry.state = .nothing
        case "store": entry.state = .needsKind
        default: entry.state = .failed
        }
        if entry.active {
            guard var contribution = result.tally, result.undo != nil || entry.state != .recorded else {
                throw SpendFailure.corrupt
            }
            let sequence: Int
            if let fixed = entry.sequence { sequence = fixed }
            else if case .integer(let original) = evidence.contribution?["sequence"] { sequence = original }
            else { sequence = try draft.saved.nextSequence() }
            entry.sequence = sequence
            let ms = entry.date.timeIntervalSince1970 * 1000
            guard ms >= 0, ms <= 9_007_199_254_740_991 else { throw SpendFailure.corrupt }
            contribution["capturedAtMs"] = .integer(Int(ms))
            contribution["sequence"] = .integer(sequence)
            contribution["generation"] = .integer(evidence.generation)
            evidence.contribution = contribution
            entry.spending = evidence
            entry.valuedDay = draft.today
            if let better = result.better, let key = result.storeKey { note(better, key) }
        }
        return entry
    }

    // MARK: From the list

    private func change(_ entry: PurchaseEntry? = nil, _ edit: (PurchaseCommit.Draft) async throws -> Void) async throws {
        let engine = try await AppModel.shared.purchaseEngine()
        _ = try await writer.change(engine: engine, today: Day.text(clock())) { draft in
            if let entry, !draft.saved.entries.contains(entry) { throw SpendFailure.conflict }
            try await edit(draft)
        }
    }

    private func reverse(_ entry: PurchaseEntry, draft: PurchaseCommit.Draft) async throws {
        guard entry.active else { throw SpendFailure.conflict }
        if let undo = entry.undo {
            guard entry.invalidated != true else { throw SpendFailure.conflict }
            try await AppModel.shared.undoLogged(undo, draft: draft)
        } else if entry.state == .recorded || entry.counted != nil {
            throw SpendFailure.conflict
        }
    }

    enum Refusal: Error { case engine(String) }

    private func replace(_ entry: PurchaseEntry, on card: String, kind: String? = nil,
                         draft: PurchaseCommit.Draft) async throws {
        let next = try await record(entry, on: card, kind: kind, draft: draft)
        guard next.active else { throw Refusal.engine(next.message) }
        try draft.replace(next)
    }

    func assign(_ entry: PurchaseEntry, to cardId: String) async throws {
        try await change(entry) { draft in
            guard entry.state == .needsCard, draft.saved.eligible(entry) else {
                throw SpendFailure.conflict
            }
            let waiting = draft.saved.entries.filter {
                $0.state == .needsCard && $0.walletCard == entry.walletCard && draft.saved.eligible($0)
            }
            for row in waiting.reversed() {
                try await replace(row, on: cardId, draft: draft)
            }
            draft.saved.names[entry.walletCard] = cardId
        }
    }

    func notMine(_ entry: PurchaseEntry) async throws {
        try await change(entry) { draft in
            guard entry.state == .needsCard, draft.saved.eligible(entry) else { throw SpendFailure.conflict }
            draft.saved.names[entry.walletCard] = ""
            for i in draft.saved.entries.indices {
                let row = draft.saved.entries[i]
                if row.state == .needsCard, row.walletCard == entry.walletCard, draft.saved.eligible(row) {
                    draft.saved.entries[i].state = .notMine
                }
            }
        }
    }

    func pickKind(_ entry: PurchaseEntry, _ key: String) async throws {
        try await change(entry) { draft in
            guard let kinds = entry.kinds, (kinds.quick + kinds.more + [kinds.other]).contains(where: { $0.key == key }),
                  entry.active, draft.saved.eligible(entry) else { throw SpendFailure.conflict }
            let store = Self.storeKey(entry.merchant)
            let batch = draft.saved.entries.filter {
                $0.id == entry.id || ($0.state == .needsKind && draft.saved.eligible($0) &&
                    Self.storeKey($0.merchant) == store)
            }
            // Release every provisional claim before spending the available counters in intake order.
            for row in batch { try await reverse(row, draft: draft) }
            for row in batch.reversed() {
                guard let card = row.cardId else { throw SpendFailure.conflict }
                try await replace(row, on: card, kind: key, draft: draft)
            }
            draft.saved.storeKinds = (draft.saved.storeKinds ?? [:]).merging([store: key]) { $1 }
        }
    }

    func count(_ entry: PurchaseEntry, on cardId: String) async throws {
        try await change(entry) { draft in
            guard [.nothing, .undone, .notMine, .failed].contains(entry.state),
                  entry.undo == nil, entry.state != .nothing || entry.cardId != cardId else { throw SpendFailure.conflict }
            try await replace(entry, on: cardId, kind: entry.kindFrom == nil ? entry.kind : nil, draft: draft)
        }
    }

    func undo(_ entry: PurchaseEntry) async throws {
        try await change(entry) { draft in
            guard entry.canUndo else { throw SpendFailure.conflict }
            try await reverse(entry, draft: draft)
            var next = entry
            next.state = .undone
            next.revision = UUID()
            next.reversedWallet = entry.undo != nil
            next.undo = nil
            next.counted = nil
            next.spending?.contribution = nil
            try draft.replace(next)
        }
    }

    func forget(_ name: String) async throws {
        try await change { draft in
            draft.saved.names[name] = nil
            draft.saved.asked.removeAll { $0 == name }
        }
    }

    // MARK: Notifications

    // Never asks to allow notifications: the setup screen does that.
    private func canNotify() async -> Bool {
        let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        return status == .authorized || status == .provisional
    }

    private struct Alert {
        let title: String
        let body: String
        var key: String?
    }

    private func claim(_ entry: PurchaseEntry, note: (String, String)?, now: Date, saved: inout Saved) -> Alert? {
        switch entry.state {
        case .needsCard:
            guard !saved.asked.contains(entry.walletCard), let ask = entry.ask else { return nil }
            saved.asked.append(entry.walletCard)
            return Alert(title: ask, body: "\(Self.money(entry.amount)) at \(entry.store). Tap to pick it once and earnrate remembers.")
        case .needsKind:
            let store = Self.storeKey(entry.merchant)
            guard !(saved.askedStores ?? []).contains(store) else { return nil }
            saved.askedStores = (saved.askedStores ?? []) + [store]
            return Alert(title: entry.message, body: "\(Self.money(entry.amount)) at \(entry.store). Tap to pick, so it counts toward the right limits.")
        default:
            guard betterNotes, let (text, key) = note else { return nil }
            // An interrupted delivery may have already posted. Reserve its cooldown
            // until a confirmed result can either record or release the claim.
            for last in [saved.noted[key], saved.noteClaims?[key]].compactMap({ $0 }) {
                if now.timeIntervalSince(last) < Self.noteEvery { return nil }
            }
            saved.noteClaims = (saved.noteClaims ?? [:]).merging([key: now]) { $1 }
            return Alert(title: entry.store, body: text, key: key)
        }
    }

    private func noteBetter(_ alert: Alert, key: String, entry: UUID, saved: inout Saved) async {
        guard await post(title: alert.title, body: alert.body, id: entry, quiet: true) else { return }
        saved.noted[key] = .now
    }

    // A banner with no sound; the better-card note doesn't light the screen.
    // False when it wasn't posted, so a note the day's limit dropped leaves
    // no trace in when the store was last noted.
    @discardableResult
    private func post(title: String, body: String, id: UUID, quiet: Bool) async -> Bool {
        #if DEBUG
        if let send { return send(id, quiet) }
        #endif
        guard await canNotify() else { return false }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = nil
        content.interruptionLevel = quiet ? .passive : .active
        content.threadIdentifier = "applePay"
        content.userInfo = ["applePay": id.uuidString]
        // A question about the purchase just made always goes; a note
        // only within the day's limit.
        guard await Notices.ask(quiet ? .note : .question) == .now else { return false }
        let request = UNNotificationRequest(identifier: "applePay.\(id.uuidString)", content: content, trigger: nil)
        do {
            try await UNUserNotificationCenter.current().add(request)
            return true
        } catch {
            return false
        }
    }

    // MARK: Storage

    // A card's name in Wallet with any run of four or more digits taken out,
    // so a last four or a card number is never written down.
    nonisolated static func cleanName(_ name: String) -> String {
        name.replacing(/[•·*]+/, with: " ")
            .replacing(/\d[\d\s.-]{2,}\d/, with: " ")
            .replacing(/\s+/, with: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // One store however Wallet spaces or capitalizes its name.
    nonisolated static func storeKey(_ merchant: String) -> String {
        merchant.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    static func money(_ amount: Double) -> String {
        amount.formatted(.currency(code: "USD"))
    }

}
