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

    enum CodingKeys: String, CodingKey {
        case status, message, store, storeKey, better, kinds, kind, kindFrom, counted, undo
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

    struct Tap: Codable {
        let id: UUID
        let date: Date
        let merchant: String
        let amount: Double?
        let abroad: Bool?
        let card: String
    }

    struct Saved: Codable {
        var entries: [PurchaseEntry] = []
        // Apple Wallet's name → saved card id, or "" for a card that isn't one.
        var names: [String: String] = [:]
        var asked: [String] = [] // names already asked about by notification
        var noted: [String: Date] = [:] // store → its last better-card note
        // Optional, so a log saved without them still reads.
        var askedStores: [String]? // stores already asked about by notification
        var storeKinds: [String: String]? // store → the kind picked in the list
        var spending: SpendSection?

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
    var lastLogged: PurchaseEntry? { entries.first }

    @ObservationIgnored private var saved = Saved()
    @ObservationIgnored private var loaded = false
    @ObservationIgnored private var processing: Task<Void, Never>?

    private static let notesKey = "applePayBetterNotes"
    static let kept = 200
    private static let keptFor: TimeInterval = 180 * 24 * 60 * 60
    private static let noteEvery: TimeInterval = 7 * 24 * 60 * 60

    private init() {
        betterNotes = UserDefaults.standard.object(forKey: Self.notesKey) as? Bool ?? true
        waiting = Self.readTaps().count
        NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in await ApplePayLog.shared.process() }
        }
    }

    // MARK: From the automation

    // Queues the tap, and records it now if the phone is unlocked. The
    // answer is for anyone who builds their own shortcut around it.
    func receive(merchant: String?, amount: Double?, card: String?) async -> String {
        AbroadMode.shared.followTrip()
        let tap = Tap(
            id: UUID(),
            date: .now,
            merchant: (merchant ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
            amount: amount,
            abroad: AbroadMode.shared.on,
            card: Self.cleanName(card ?? "")
        )
        var taps = Self.readTaps()
        taps.append(tap)
        Self.writeTaps(taps)
        waiting = taps.count
        guard UIApplication.shared.isProtectedDataAvailable else { return "Saved. earnrate counts it once your iPhone is unlocked." }
        await process()
        return entries.first { $0.id == tap.id }?.message ?? ""
    }

    // Records every queued tap. Needs the phone unlocked.
    func process() async {
        if let processing { return await processing.value }
        // Cleared by the task itself: a caller resumed after it finished
        // must not find it and skip taps queued since.
        let task = Task {
            await drain()
            processing = nil
        }
        processing = task
        await task.value
    }

    private func drain() async {
        guard UIApplication.shared.isProtectedDataAvailable else { return }
        load()
        let taps = Self.readTaps()
        guard !taps.isEmpty else { return }
        for tap in taps where !saved.entries.contains(where: { $0.id == tap.id }) {
            var entry = PurchaseEntry(
                id: tap.id, date: tap.date, merchant: tap.merchant, store: tap.merchant,
                amount: tap.amount ?? 0, abroad: tap.abroad, walletCard: tap.card, state: .failed, message: ""
            )
            if tap.merchant.isEmpty || !(tap.amount.map { $0 > 0 && $0.isFinite } ?? false) {
                entry.message = tap.merchant.isEmpty ? "Wallet didn't say the store." : "Wallet didn't say the amount."
                insert(entry)
                continue
            }
            entry = await place(entry)
            insert(entry)
            await notify(after: entry)
        }
        // A tap can arrive while these are recorded; it stays queued.
        let done = Set(taps.map(\.id))
        let left = Self.readTaps().filter { !done.contains($0.id) }
        Self.writeTaps(left)
        waiting = left.count
        save()
        if !left.isEmpty { await drain() }
    }

    // Which card it was, then the record.
    private func place(_ entry: PurchaseEntry) async -> PurchaseEntry {
        var entry = entry
        if let known = saved.names[entry.walletCard] {
            if known.isEmpty {
                entry.state = .notMine
                entry.message = ""
                return entry
            }
            let recorded = await record(entry, on: known, note: true)
            if recorded.state != .failed { return recorded }
            // The card has left My wallet since.
            saved.names[entry.walletCard] = nil
        }
        guard let match = try? await AppModel.shared.matchCard(entry.walletCard) else {
            entry.message = "Couldn't read My wallet."
            return entry
        }
        if let id = match.cardId { return await record(entry, on: id, note: true) }
        entry.state = .needsCard
        entry.ask = match.ask
        entry.candidates = match.candidates
        entry.message = ""
        return entry
    }

    // `note`: the better-card note may go out as a notification, for a
    // purchase that just came from the automation. On the list it shows
    // under the purchase either way.
    // With no kind picked in the list, a place by this name the person
    // picked a kind for in Card for here counts as that kind.
    private func record(_ entry: PurchaseEntry, on cardId: String, kind: String? = nil, note: Bool = false) async -> PurchaseEntry {
        var entry = entry
        entry.cardId = cardId
        entry.kind = kind
        let picked = kind == nil
            ? saved.storeKinds?[Self.storeKey(entry.merchant)] ?? PlaceKinds.shared.kind(named: entry.merchant)
            : nil
        do {
            let result = try await AppModel.shared.logPurchase(cardId, merchant: entry.merchant, amount: entry.amount, abroad: entry.abroad ?? false, kind: kind, picked: picked)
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
            if note, let better = result.better, let key = result.storeKey {
                await noteBetter(better, store: result.store, key: key, entry: entry.id)
            }
        } catch {
            entry.state = .failed
            entry.message = error.localizedDescription
        }
        return entry
    }

    // MARK: From the list

    // The card a Wallet name is, remembered, and every purchase waiting on
    // that name recorded on it.
    func assign(_ entry: PurchaseEntry, to cardId: String) async {
        load()
        saved.names[entry.walletCard] = cardId
        names = saved.names
        for waiting in saved.entries where waiting.state == .needsCard && waiting.walletCard == entry.walletCard {
            replace(await record(waiting, on: cardId))
        }
        save()
    }

    func notMine(_ entry: PurchaseEntry) {
        load()
        saved.names[entry.walletCard] = ""
        names = saved.names
        for i in saved.entries.indices where saved.entries[i].state == .needsCard && saved.entries[i].walletCard == entry.walletCard {
            saved.entries[i].state = .notMine
        }
        save()
    }

    // A guessed purchase, or the part of one that counted while its kind
    // was asked: it's taken back out first, then counted whole as the kind
    // picked.
    func pickKind(_ entry: PurchaseEntry, _ key: String) async {
        guard let cardId = entry.cardId else { return }
        load()
        if entry.state == .recorded || entry.state == .needsKind, let undo = entry.undo {
            do {
                try await AppModel.shared.undoLogged(undo)
            } catch {
                return
            }
        }
        replace(await record(entry, on: cardId, kind: key))
        // Remembered for the store, and every other purchase there still
        // waiting counts as it too.
        let store = Self.storeKey(entry.merchant)
        saved.storeKinds = (saved.storeKinds ?? [:]).merging([store: key]) { $1 }
        for waiting in saved.entries where waiting.id != entry.id && waiting.state == .needsKind && Self.storeKey(waiting.merchant) == store {
            guard let card = waiting.cardId else { continue }
            if let undo = waiting.undo { try? await AppModel.shared.undoLogged(undo) }
            replace(await record(waiting, on: card))
        }
        save()
    }

    // One purchase on a card picked for it alone, after Undo or for a card
    // marked as not one of the saved cards.
    func count(_ entry: PurchaseEntry, on cardId: String) async {
        load()
        replace(await record(entry, on: cardId, kind: entry.kindFrom == nil ? entry.kind : nil))
        save()
    }

    func undo(_ entry: PurchaseEntry) async -> String? {
        load()
        do {
            if entry.state == .recorded, let undo = entry.undo { try await AppModel.shared.undoLogged(undo) }
        } catch {
            return error.localizedDescription
        }
        var next = entry
        next.state = .undone
        next.undo = nil
        replace(next)
        save()
        return nil
    }

    func forget(_ name: String) {
        load()
        saved.names[name] = nil
        saved.asked.removeAll { $0 == name }
        names = saved.names
        save()
    }

    // MARK: Notifications

    // Never asks to allow notifications: the setup screen does that.
    private func canNotify() async -> Bool {
        let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        return status == .authorized || status == .provisional
    }

    private func notify(after entry: PurchaseEntry) async {
        switch entry.state {
        case .needsCard:
            guard !saved.asked.contains(entry.walletCard), let ask = entry.ask else { return }
            saved.asked.append(entry.walletCard)
            await post(title: ask, body: "\(Self.money(entry.amount)) at \(entry.store). Tap to pick it once and earnrate remembers.", id: entry.id, quiet: false)
        case .needsKind:
            // Only a store that can't be guessed waits here, and it's asked
            // about once; later purchases there wait in the list quietly.
            let store = Self.storeKey(entry.merchant)
            guard !(saved.askedStores ?? []).contains(store) else { return }
            saved.askedStores = (saved.askedStores ?? []) + [store]
            await post(title: entry.message, body: "\(Self.money(entry.amount)) at \(entry.store). Tap to pick, so it counts toward the right limits.", id: entry.id, quiet: false)
        default:
            break
        }
    }

    private func noteBetter(_ text: String, store: String, key: String, entry: UUID) async {
        guard betterNotes else { return }
        if let last = saved.noted[key], Date.now.timeIntervalSince(last) < Self.noteEvery { return }
        guard await canNotify() else { return }
        guard await post(title: store, body: text, id: entry, quiet: true) else { return }
        saved.noted[key] = .now
    }

    // A banner with no sound; the better-card note doesn't light the screen.
    // False when it wasn't posted, so a note the day's limit dropped leaves
    // no trace in when the store was last noted.
    @discardableResult
    private func post(title: String, body: String, id: UUID, quiet: Bool) async -> Bool {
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
        try? await UNUserNotificationCenter.current().add(request)
        return true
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

    private func insert(_ entry: PurchaseEntry) {
        saved.insert(entry, now: .now)
        entries = saved.entries
    }

    private func replace(_ entry: PurchaseEntry) {
        guard let i = saved.entries.firstIndex(where: { $0.id == entry.id }) else { return }
        saved.entries[i] = entry
        entries = saved.entries
    }

    func load() {
        guard !loaded, UIApplication.shared.isProtectedDataAvailable else { return }
        if let data = try? Data(contentsOf: Self.logURL), let read = try? JSONDecoder().decode(Saved.self, from: data) {
            saved = read
        }
        loaded = true
        entries = saved.entries
        names = saved.names
    }

    private func save() {
        entries = saved.entries
        names = saved.names
        guard let data = try? JSONEncoder().encode(saved) else { return }
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        try? data.write(to: Self.logURL, options: [.atomic, .completeFileProtection])
    }

    private static var logURL: URL {
        URL.applicationSupportDirectory.appending(path: "apple-pay-log.json")
    }

    private static var tapsURL: URL {
        URL.applicationSupportDirectory.appending(path: "apple-pay-waiting.json")
    }

    private static func readTaps() -> [Tap] {
        guard let data = try? Data(contentsOf: tapsURL) else { return [] }
        return (try? JSONDecoder().decode([Tap].self, from: data)) ?? []
    }

    private static func writeTaps(_ taps: [Tap]) {
        if taps.isEmpty {
            try? FileManager.default.removeItem(at: tapsURL)
            return
        }
        guard let data = try? JSONEncoder().encode(taps) else { return }
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        try? data.write(to: tapsURL, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
