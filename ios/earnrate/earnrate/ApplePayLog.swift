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
    let merchantId: String?
    let channel: String?
    let abroad: Bool?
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
    let short: String?
    let routineNoCounter: Bool?
    let categoryEvidence: String?

    enum CodingKeys: String, CodingKey {
        case merchantId, channel, abroad
        case status, message, store, storeKey, better, kinds, kind, kindFrom, counted, undo, tally, short, routineNoCounter, categoryEvidence
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = try c.decode(String.self, forKey: .status)
        message = try c.decode(String.self, forKey: .message)
        store = try c.decode(String.self, forKey: .store)
        merchantId = try c.decodeIfPresent(String.self, forKey: .merchantId)
        channel = try c.decodeIfPresent(String.self, forKey: .channel)
        abroad = try c.decodeIfPresent(Bool.self, forKey: .abroad)
        storeKey = try c.decodeIfPresent(String.self, forKey: .storeKey)
        better = try c.decodeIfPresent(String.self, forKey: .better)
        kinds = try c.decodeIfPresent(PurchaseKinds.self, forKey: .kinds)
        kind = try c.decodeIfPresent(String.self, forKey: .kind)
        kindFrom = try c.decodeIfPresent(String.self, forKey: .kindFrom)
        counted = try c.decodeIfPresent(String.self, forKey: .counted)
        tally = try c.decodeIfPresent(SpendFields.self, forKey: .tally)
        short = try c.decodeIfPresent(String.self, forKey: .short)
        routineNoCounter = try c.decodeIfPresent(Bool.self, forKey: .routineNoCounter)
        categoryEvidence = try c.decodeIfPresent(String.self, forKey: .categoryEvidence)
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
        case needsMatch
        case undone
        case failed
    }

    var id: UUID
    var date: Date
    var merchant: String // as Wallet said it
    var store: String // as earnrate names it
    let amount: Double
    var abroad: Bool?
    var merchantId: String?
    var channel: String?
    var payment: String?
    var useManualCheckout: Bool?
    var walletCard: String // the card's name in Apple Wallet, never a number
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
    var matchIDs: [UUID]?
    var tapReceipt: Data?
    var manualReceipt: Data?
    var pairedRevisions: [UUID]?
    var reviewedRevision: UUID?
    var tapValuation: SpendFields?
    var short: String?
    var routineNoCounter: Bool?
    var categoryEvidence: String?
    // A purchase entered by hand: whether it was paid at a counter, as first
    // recorded, so a recount pays the same credits. Nil on rows saved before.
    var counter: Bool?
    // The Watch purchase this manual row is, by its event; nil for any other.
    var watch: String?

    var complete: Bool {
        let cents = (amount * 100).rounded()
        return !merchant.isEmpty && cents >= 1 && cents <= 9_007_199_254_740_991
    }
    var active: Bool { state == .recorded || state == .needsKind || state == .nothing }
    var canUndo: Bool { active && (undo != nil || spending?.contribution != nil) }
    var tap: Bool { spending?.source != .manual || spending?.pairedID != nil }
    var retryKind: String? { spending?.source == .manual || kindFrom == nil ? kind : nil }

    var kindSaid: Bool { kindFrom != nil || (spending?.source == .manual && kinds != nil) }
    var needsTap: Bool { state == .needsCard || state == .needsKind || state == .needsMatch }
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

        func receipt() throws -> Data {
            var original = self
            original.generation = nil
            return try PurchaseMatch.receipt(original)
        }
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

        mutating func refreshMatches() {
            for index in entries.indices where entries[index].state == .needsMatch {
                entries[index].matchIDs = PurchaseMatch.candidates(for: entries[index], in: self).map(\.id)
            }
        }

        mutating func insert(_ entry: PurchaseEntry, now: Date) throws {
            entries.insert(entry, at: 0)
            entries.sort { $0.date > $1.date }
            refreshMatches()
            let oldest = now.addingTimeInterval(-ApplePayLog.keptFor)
            let generation = generation
            let candidates = Set(entries.filter { eligible($0) }.flatMap { $0.matchIDs ?? [] })
            func protected(_ row: PurchaseEntry) -> Bool {
                guard row.invalidated != true, row.spending?.generation == generation else { return false }
                return row.needsTap || candidates.contains(row.id)
            }
            entries.removeAll { $0.date <= oldest && !protected($0) }
            if entries.count > ApplePayLog.kept {
                guard let index = entries.lastIndex(where: { !protected($0) }),
                      entries.contains(where: { $0.id != entry.id && !protected($0) }) else { throw Refusal.capacity }
                entries.remove(at: index)
            }
        }
    }

    private(set) var entries: [PurchaseEntry] = []
    private(set) var names: [String: String] = [:]
    private(set) var atCapacity = false
    private(set) var waiting = 0 // taps queued while the phone was locked
    var betterNotes: Bool {
        didSet { UserDefaults.standard.set(betterNotes, forKey: Self.notesKey) }
    }

    var attention: Int { entries.filter { $0.needsTap && canEdit($0) }.count }
    var lastLogged: PurchaseEntry? { entries.first(where: \.tap) }

    func canEdit(_ entry: PurchaseEntry) -> Bool {
        guard let generation else { return false }
        return entry.invalidated != true && entry.spending?.generation == generation
    }

    func canUndo(_ entry: PurchaseEntry) -> Bool {
        guard entry.canUndo else { return false }
        if entry.undo != nil { return entry.invalidated != true }
        return generation != nil && entry.spending?.generation == generation
    }

    func reviewedReceipt(_ receipt: PurchaseEntry) -> PurchaseEntry? {
        guard receipt.state == .needsMatch, receipt.spending?.source == .manual, let revision = receipt.revision,
              let current = entries.first(where: { $0.id == receipt.id }), current.active, canEdit(current),
              current.reviewedRevision == revision || current.pairedRevisions?.contains(revision) == true else { return nil }
        return current
    }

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
    static let capacityMessage = "Review a purchase to make room for the next one"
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
        ShoppingSession.shared.invalidateTable()
        WatchHereTable.shared.invalidate()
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
        if atCapacity { return Self.capacityMessage }
        return entries.first { $0.id == tap.id || $0.spending?.pairedID == tap.id }?.message ?? ""
    }

    func publish(_ input: Saved) {
        var saved = input
        saved.refreshMatches()
        generation = saved.generation
        entries = saved.entries.map { row in
            guard row.state == .needsMatch, !saved.eligible(row) else { return row }
            var retired = row
            retired.state = .undone
            retired.matchIDs = nil
            retired.reversedWallet = false
            retired.invalidated = true
            return retired
        }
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
            atCapacity = false
            for tap in taps {
                do {
                    try await drain(tap, engine: engine, now: clock())
                } catch PurchaseCommit.IntakeCollision.mismatched {
                    continue
                }
                if try writer.waiting().first?.id == tap.id { break }
            }
            waiting = try writer.waiting().count
        } catch Refusal.capacity {
            atCapacity = true
        } catch {
            return
        }
        await StoreNudges.shared.prepareTableIfWanted()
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
            let before = draft.wallet
            let prepared = try await prepare(draft)
            var entry = prepared.0
            entry.tapReceipt = try tap.receipt()
            if try await match(entry, before: before, draft: draft, now: now) { return }
            try draft.insert(entry, now: now)
            if draft.saved.contains(entry.id) {
                alert = claim(entry, note: prepared.1, now: now, saved: &draft.saved)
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
                        query: String? = nil, whole: Bool = true, note: (String, String) -> Void = { _, _ in }) async throws -> PurchaseEntry {
        var entry = entry
        guard var evidence = entry.spending, draft.saved.eligible(entry), entry.complete else { throw SpendFailure.conflict }
        entry.cardId = cardId
        entry.revision = UUID()
        entry.reversedWallet = nil
        entry.pairedRevisions = nil
        entry.reviewedRevision = nil
        let result: LoggedPurchase
        let manualBooking = evidence.source == .manual && (evidence.pairedID == nil || entry.useManualCheckout == true || kind != nil)
        if manualBooking {
            let manual = try await bookManual(entry, card: cardId, kind: kind, day: evidence.capturedDay, query: query, whole: whole, draft: draft)
            result = manual.result
            entry.tapValuation = manual.tapValuation
        } else {
            let picked = kind == nil
                ? draft.saved.storeKinds?[Self.storeKey(entry.merchant)] ?? PlaceKinds.shared.kind(named: entry.merchant)
                : nil
            result = try await AppModel.shared.logPurchase(cardId, merchant: entry.merchant, merchantId: entry.merchantId, channel: entry.channel, amount: entry.amount, abroad: entry.abroad ?? false, kind: kind, picked: picked, capturedDay: evidence.capturedDay, draft: draft)
        }
        entry.message = result.message
        entry.store = result.store
        entry.merchantId = result.merchantId
        entry.channel = result.channel
        entry.abroad = result.abroad ?? entry.abroad
        if manualBooking { entry.merchant = result.store }
        entry.short = result.short
        entry.routineNoCounter = result.routineNoCounter
        entry.categoryEvidence = result.categoryEvidence
        entry.undo = result.undo
        entry.kinds = result.kinds
        entry.better = result.better
        entry.kind = result.kind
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

    // The caller holds the writer. A probe may have produced a second wallet in memory;
    // only a standalone booking may publish it.
    private func match(_ input: PurchaseEntry, before: Data?, draft: PurchaseCommit.Draft, now: Date) async throws -> Bool {
        guard input.active else { return false }
        draft.saved.refreshMatches()
        let choices = PurchaseMatch.candidates(for: input, in: draft.saved)
        guard !choices.isEmpty else { return false }
        draft.wallet = before
        let reserved = draft.saved.entries.contains { $0.matchIDs?.contains(choices[0].id) == true && draft.saved.eligible($0) }
        if choices.count == 1, !reserved, PurchaseMatch.canAutoPair(choices[0], input) {
            try await pair(input, with: choices[0], draft: draft)
        } else {
            var pending = input
            pending.state = .needsMatch
            pending.matchIDs = choices.map(\.id)
            pending.undo = nil
            pending.spending?.contribution = nil
            pending.tapValuation = nil
            pending.counted = nil
            pending.better = nil
            pending.message = ""
            pending.short = nil
            pending.routineNoCounter = nil
            pending.categoryEvidence = nil
            if draft.saved.contains(input.id) { try draft.replace(pending) }
            else { try draft.insert(pending, now: now) }
        }
        return true
    }

    private func pair(_ input: PurchaseEntry, with first: PurchaseEntry, checkout: SpendEvidence.Source? = nil, draft: PurchaseCommit.Draft) async throws {
        let manual = input.spending?.source == .manual ? input : first
        let tap = input.spending?.source == .tap ? input : first
        guard let card = manual.cardId, let tapEvidence = tap.spending else { throw SpendFailure.conflict }
        let savedTapKind = draft.saved.storeKinds?[Self.storeKey(tap.merchant)]
        let prefersTapKind = manual.kindFrom == "guess" && tap.kindFrom == "picked" &&
            savedTapKind != nil && tap.kind == savedTapKind
        let useInput: Bool
        if let checkout {
            useInput = input.spending?.source == checkout
        } else if prefersTapKind {
            useInput = input.id == tap.id
        } else {
            useInput = PurchaseMatch.knownStore(input) != nil &&
                (PurchaseMatch.knownStore(first) == nil || !PurchaseMatch.sameStore(first, input) && input.id == manual.id)
                || input.id == manual.id && input.kind != nil && PurchaseMatch.knownStore(first) == nil
        }
        var joined = first
        if checkout == nil, !useInput, first.id == manual.id, var valued = first.tapValuation, let original = first.spending?.contribution {
            for key in ["sequence", "generation", "capturedAtMs"] { valued[key] = original[key] }
            joined.spending?.contribution = valued
            if joined.kindFrom == "guess" && joined.kinds == nil { joined.kinds = tap.kinds }
        } else if useInput || (checkout == nil && first.id == manual.id) {
            let bookedWallet = draft.wallet
            try await reverse(first, draft: draft)
            var corrected = useInput ? input : first
            corrected.spending?.capturedDay = tapEvidence.capturedDay
            corrected.useManualCheckout = checkout == .manual
            corrected.spending?.pairedID = tap.id
            corrected.undo = nil
            corrected.spending?.contribution = nil
            joined = try await record(corrected, on: card, kind: corrected.retryKind, draft: draft)
            guard joined.active else { throw Refusal.engine(joined.message) }
            if bookedWallet == draft.wallet { joined.undo = first.undo }
        }
        joined.useManualCheckout = checkout == .manual
        joined.id = manual.id
        joined.date = tap.date
        joined.walletCard = tap.walletCard
        joined.revision = UUID()
        joined.pairedRevisions = [first.revision, input.revision].compactMap { $0 }
        joined.reviewedRevision = manual.reviewedRevision
        joined.tapValuation = nil
        joined.manualReceipt = manual.manualReceipt
        joined.watch = manual.watch
        joined.tapReceipt = tap.tapReceipt
        joined.matchIDs = nil
        joined.spending?.source = .manual
        joined.spending?.capturedDay = tapEvidence.capturedDay
        joined.spending?.approximate = tapEvidence.approximate
        joined.spending?.pairedID = tap.id
        joined.spending?.contribution?["day"] = .string(tapEvidence.capturedDay)
        joined.spending?.contribution?["capturedAtMs"] = .integer(Int(tap.date.timeIntervalSince1970 * 1000))
        if draft.saved.contains(tap.id) { draft.removeForPair(tap) }
        if draft.saved.contains(manual.id) { try draft.replace(joined) }
        else { draft.saved.entries.append(joined) }
        draft.saved.entries.sort { $0.date > $1.date }
    }

    func resolve(_ pending: PurchaseEntry, sameAs candidate: PurchaseEntry?, checkout: SpendEvidence.Source? = nil) async throws {
        try await change(pending) { draft in
            guard pending.state == .needsMatch, draft.saved.eligible(pending), let card = pending.cardId else {
                throw SpendFailure.conflict
            }
            if let candidate {
                guard PurchaseMatch.needsCheckoutChoice(pending, candidate) == (checkout != nil),
                      pending.matchIDs?.contains(candidate.id) == true,
                      PurchaseMatch.candidates(for: pending, in: draft.saved).contains(candidate) else {
                    throw SpendFailure.conflict
                }
                try await pair(pending, with: candidate, checkout: checkout, draft: draft)
            } else {
                var row = pending
                row.matchIDs = nil
                try await replace(row, on: card, kind: row.retryKind, draft: draft, reviewedRevision: pending.revision)
            }
        }
        await process()
    }

    // A purchase entered by hand, on the phone or on the Watch (`watch`).
    struct Manual {
        let id: UUID
        let date: Date
        let merchant: String
        let amount: Double
        let card: String
        var kind: String?
        var kindFrom: String?
        var abroad = false
        var query: String?
        var whole = true
        var payment: String?
        var merchantId: String?
        var counter: Bool? // as `whole` when nil
        var capturedDay: String? // the day `date` fell on here when nil
        var watch: String?
    }

    func manual(id: UUID, date: Date, merchant: String, amount: Double, card: String, kind: String? = nil,
                kindFrom: String? = nil, abroad: Bool = false, query: String? = nil, whole: Bool = true,
                payment: String? = nil) async throws -> PurchaseEntry {
        let purchase = Manual(id: id, date: date, merchant: merchant, amount: amount, card: card, kind: kind,
                              kindFrom: kindFrom, abroad: abroad, query: query, whole: whole, payment: payment)
        try Self.checkAmount(purchase.amount)
        return try await manual(id, engine: try await AppModel.shared.purchaseEngine()) { _ in purchase }
    }

    // A Watch purchase, checked and booked in one transaction: `check` runs
    // under Spending's writer against the wallet about to change and throws
    // to book nothing. Booked once: a row already saved under `id` is the
    // answer, unchecked.
    func bookWatch(_ id: UUID, engine: Engine, check: @escaping (PurchaseCommit.Draft) async throws -> Manual) async throws -> PurchaseEntry {
        try await manual(id, engine: engine, showsCapacity: false) { draft in
            let purchase = try await check(draft)
            guard purchase.id == id, purchase.watch != nil else { throw SpendFailure.conflict }
            try Self.checkAmount(purchase.amount)
            ShoppingSession.shared.invalidateTable()
            WatchHereTable.shared.invalidate()
            return purchase
        }
    }

    private static func checkAmount(_ amount: Double) throws {
        let cents = (amount * 100).rounded()
        guard cents >= 1, cents <= 9_007_199_254_740_991 else { throw Refusal.engine("Enter the amount you paid.") }
    }

    // `showsCapacity`: a full log refusing this purchase says so in the list;
    // a background booking never does.
    private func manual(_ id: UUID, engine: Engine, showsCapacity: Bool = true,
                        purchase: @escaping (PurchaseCommit.Draft) async throws -> Manual) async throws -> PurchaseEntry {
        let today = Day.text(clock())
        try await writer.access { _ in
            let store = SpendStore(files: writer.files, engine: engine, unlocked: writer.unlocked)
            _ = try await store.prepare(today: today)
        }
        let saved: Saved?
        do {
            saved = try await writer.change(engine: engine, today: today) { draft in
                if draft.saved.contains(id) {
                    guard let existing = draft.saved.entries.first(where: { $0.id == id }),
                          existing.spending?.source == .manual else { throw SpendFailure.conflict }
                    if existing.watch != nil { return }
                    let given = try await purchase(draft)
                    guard existing.manualReceipt == (try Self.receipt(given)) else { throw SpendFailure.conflict }
                    return
                }
                try await enter(try await purchase(draft), draft: draft)
            }
        } catch Refusal.capacity {
            if showsCapacity { atCapacity = true }
            throw Refusal.capacity
        }
        guard let entry = saved?.entries.first(where: { $0.id == id }) else { throw SpendFailure.conflict }
        return entry
    }

    private static func receipt(_ purchase: Manual) throws -> Data {
        try PurchaseMatch.receipt(PurchaseMatch.Manual(id: purchase.id, date: purchase.date, merchant: purchase.merchant,
                                                       amount: (purchase.amount * 100).rounded() / 100, card: purchase.card,
                                                       kind: purchase.kind, kindFrom: purchase.kindFrom, abroad: purchase.abroad,
                                                       payment: purchase.payment))
    }

    // The caller holds the writer.
    private func enter(_ purchase: Manual, draft: PurchaseCommit.Draft) async throws {
        let id = purchase.id
        let date = purchase.date
        let amount = (purchase.amount * 100).rounded() / 100
        guard let generation = draft.saved.generation else { throw Refusal.cleared }
        if case .integer(let boundary) = draft.saved.spending?.totals["clearedAtMs"],
           (date.timeIntervalSince1970 * 1000).rounded(.down) <= Double(boundary) { throw Refusal.cleared }
        var row = PurchaseEntry(id: id, date: date, merchant: purchase.merchant, store: purchase.merchant, amount: amount,
                                abroad: purchase.abroad, merchantId: purchase.merchantId, payment: purchase.payment,
                                walletCard: "", cardId: purchase.card, kind: purchase.kind, state: .nothing,
                                message: "", kindFrom: purchase.kindFrom,
                                spending: SpendEvidence(source: .manual, capturedDay: purchase.capturedDay ?? Day.text(date),
                                                        generation: generation, approximate: false),
                                sequence: try draft.saved.nextSequence(), manualReceipt: try Self.receipt(purchase),
                                counter: purchase.counter ?? purchase.whole)
        row.watch = purchase.watch
        let before = draft.wallet
        let result = try await record(row, on: purchase.card, kind: purchase.kind, draft: draft, query: purchase.query,
                                      whole: purchase.whole)
        guard result.active else { throw Refusal.engine(result.message) }
        if try await !match(result, before: before, draft: draft, now: clock()) {
            try draft.insert(result, now: clock())
        }
        guard draft.saved.contains(id) else { throw Refusal.capacity }
    }

    private func bookManual(_ row: PurchaseEntry, card: String, kind: String?, day: String,
                            query: String?, whole: Bool, draft: PurchaseCommit.Draft) async throws -> (result: LoggedPurchase, tapValuation: SpendFields?) {
        var fields: [String: Any] = ["cardId": card, "query": query ?? row.merchant, "amount": row.amount,
                                     "abroad": row.abroad ?? false, "today": draft.today, "capturedDay": day,
                                     "whole": whole]
        fields["kind"] = kind
        fields["kindFrom"] = row.kindFrom
        fields["merchantId"] = row.merchantId
        fields["channel"] = row.channel
        fields["counter"] = row.counter
        if let wallet = draft.wallet { fields["wallet"] = try JSONSerialization.jsonObject(with: wallet) }
        if row.spending?.pairedID != nil && row.useManualCheckout != true {
            fields["payment"] = "apple-pay"
            fields["amountKind"] = "net"
        } else {
            // Freeze what a later matching tap would earn against the same available benefits.
            fields["payment"] = row.payment
            fields["includeTapValuation"] = row.spending?.pairedID == nil
        }
        let bytes = try await AppModel.shared.raw("recordPurchase", fields, wallet: false)
        guard var result = try JSONSerialization.jsonObject(with: bytes) as? [String: Any] else { throw SpendFailure.corrupt }
        guard result["ok"] as? Bool == true else { throw Refusal.engine(result["error"] as? String ?? "Couldn't save this purchase.") }
        struct Valuation: Decodable { let tapTally: SpendFields? }
        let tapValuation = try JSONDecoder().decode(Valuation.self, from: bytes).tapTally
        let changed = result["recorded"] as? Bool == true
        if changed {
            guard let wallet = result["wallet"] as? [String: Any] else { throw SpendFailure.corrupt }
            draft.wallet = try JSONSerialization.data(withJSONObject: wallet, options: [.sortedKeys])
        }
        result["status"] = changed ? "recorded" : "nothing"
        if result["kinds"] != nil {
            result["kind"] = kind
            result["kindFrom"] = row.kindFrom
        }
        return (try JSONDecoder().decode(LoggedPurchase.self, from: JSONSerialization.data(withJSONObject: result)), tapValuation)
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

    // `cleared`: from before tracked spending was last cleared, or with none
    // set up; trying again never books it.
    enum Refusal: Error { case engine(String), capacity, cleared }

    private func replace(_ entry: PurchaseEntry, on card: String, kind: String? = nil,
                         draft: PurchaseCommit.Draft, reviewedRevision: UUID? = nil) async throws {
        var next = try await record(entry, on: card, kind: kind, draft: draft)
        guard next.active else { throw Refusal.engine(next.message) }
        next.reviewedRevision = reviewedRevision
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
                let before = draft.wallet
                let next = try await record(row, on: cardId, draft: draft)
                guard next.active else { throw Refusal.engine(next.message) }
                if try await !match(next, before: before, draft: draft, now: clock()) {
                    try draft.replace(next)
                }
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
                var selected = row
                if selected.spending?.source == .manual { selected.kindFrom = "picked" }
                try await replace(selected, on: card, kind: key, draft: draft)
            }
            draft.saved.storeKinds = (draft.saved.storeKinds ?? [:]).merging([store: key]) { $1 }
        }
    }

    // A Watch purchase's row that was undone or refused is never counted
    // again here: its Watch has already heard it was canceled. One still
    // counted with nothing to track may go on another card.
    func count(_ entry: PurchaseEntry, on cardId: String) async throws {
        try await change(entry) { draft in
            guard Self.countable(entry), [.nothing, .undone, .notMine, .failed].contains(entry.state),
                  entry.undo == nil, entry.state != .nothing || entry.cardId != cardId else { throw SpendFailure.conflict }
            let before = draft.wallet
            let next = try await record(entry, on: cardId, kind: entry.retryKind, draft: draft)
            guard next.active else { throw Refusal.engine(next.message) }
            if try await !match(next, before: before, draft: draft, now: clock()) {
                try draft.replace(next)
            }
        }
    }

    static func countable(_ entry: PurchaseEntry) -> Bool {
        entry.watch == nil || entry.state == .nothing
    }

    func undo(_ receipt: PurchaseEntry) async throws {
        try await change { draft in
            guard let entry = draft.saved.entries.first(where: { $0.id == receipt.id || $0.spending?.pairedID == receipt.id }),
                  entry.canUndo,
                  entry.undo != nil || (draft.saved.generation != nil && entry.spending?.generation == draft.saved.generation),
                  entry == receipt || receipt.revision.map({ entry.pairedRevisions?.contains($0) == true }) == true
            else { throw SpendFailure.conflict }
            try await reverse(entry, draft: draft)
            var next = entry
            next.state = .undone
            next.revision = UUID()
            next.reversedWallet = entry.undo != nil
            next.undo = nil
            next.counted = nil
            next.tapValuation = nil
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
