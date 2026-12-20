import CryptoKit
import Foundation

@MainActor final class PurchaseCommit {
    typealias Saved = ApplePayLog.Saved
    typealias Tap = ApplePayLog.Tap

    struct Settings: Codable, Equatable {
        let spending: [String: Double]
        let bills: [BillPick]
        let against: String?
    }

    struct Restore: Codable {
        let before: Settings
        let after: Settings
    }

    final class Draft {
        var wallet: Data?
        var saved: Saved
        var restore: Restore?
        // A replaced wallet clears Easy mode's rules when it commits, never before.
        var replaces = false
        let today: String
        private var merged: Set<UUID> = []
        private var evicted: [SpendFields] = []

        init(wallet: Data?, saved: Saved, today: String) {
            self.today = today
            self.wallet = wallet
            self.saved = saved
        }

        fileprivate func stage(over original: Saved, store: SpendStore, today: String) async throws {
            guard let section = original.spending else {
                guard saved.spending == nil else { throw SpendFailure.conflict }
                return
            }
            guard saved.spending == section else { throw SpendFailure.conflict }
            saved.refreshMatches()
            let previous = Dictionary(uniqueKeysWithValues: original.entries.map { ($0.id, $0) })
            var prior = merged.compactMap { previous[$0]?.spending?.contribution }
            var replacement = evicted
            // Eviction shortens the raw history without subtracting from totals.
            for entry in saved.entries {
                let old = previous[entry.id]?.spending?.contribution
                let new = entry.spending?.contribution
                if old == new { continue }
                if let old { prior.append(old) }
                if let new { replacement.append(new) }
            }
            saved.spending = try await store.fold(section, today: today, prior: prior, replacement: replacement)
            saved = try await store.checked(saved, today: today)
        }

        func removeForPair(_ entry: PurchaseEntry) {
            saved.entries.removeAll { $0.id == entry.id }
            merged.insert(entry.id)
        }

        func insert(_ entry: PurchaseEntry, now: Date) throws {
            try saved.insert(entry, now: now)
            // An old queued tap can fall outside raw retention on its very first save.
            if !saved.contains(entry.id), let value = entry.spending?.contribution { evicted.append(value) }
        }

        func replace(_ entry: PurchaseEntry) throws {
            guard let i = saved.entries.firstIndex(where: { $0.id == entry.id }) else { throw SpendFailure.conflict }
            saved.entries[i] = entry
        }
    }

    private struct FailedNote: Codable {
        let key: String
        let claim: Date
    }

    private struct Journal: Codable {
        let version: Int
        let id: UUID
        let before: Data?
        let after: Data?
        let priorLog: Data?
        let marker: Data?
        let log: Data
        let intake: Set<UUID>
        let restore: Restore?
        let failedNote: FailedNote?
        let replaces: Bool?
    }

    let files: SpendFiles
    let wallet: WalletFile
    let unlocked: () -> Bool
    private let settings: () -> Settings
    private let apply: (Settings) throws -> Void
    private let publish: (Saved, Bool) async -> Void
    private let replaced: () throws -> Void
    // As the wallet file changes, before the journal finishes: whatever was
    // worked out from the old wallet goes even if finishing fails.
    private let landed: () -> Void
    // Before the writer is let go, with the wallet as it is then and whether
    // this access changed it.
    private let saved: (Data?, Bool) async -> Void
    private var busy = false
    private var pending: [CheckedContinuation<Void, Never>] = []
    private var deferredSettings: [() -> Void] = []
    private var failedNotes: [(key: String, claim: Date, engine: Engine)] = []
    private(set) var installClassified = false

    init(files: SpendFiles, unlocked: @escaping () -> Bool, settings: @escaping () -> Settings,
         apply: @escaping (Settings) throws -> Void, publish: @escaping (Saved, Bool) async -> Void,
         replaced: @escaping () throws -> Void = {}, landed: @escaping () -> Void = {},
         saved: @escaping (Data?, Bool) async -> Void = { _, _ in }) {
        self.files = files
        wallet = WalletFile(directory: files.directory)
        self.unlocked = unlocked
        self.settings = settings
        self.apply = apply
        self.publish = publish
        self.replaced = replaced
        self.landed = landed
        self.saved = saved
    }

    // Main actor isolation alone permits another writer while the engine is suspended.
    func access<T>(_ body: (Data?) async throws -> T) async throws -> T {
        if busy {
            await withCheckedContinuation { pending.append($0) }
        } else {
            busy = true
        }
        defer {
            if pending.isEmpty { busy = false } else { pending.removeFirst().resume() }
        }
        guard unlocked() else { throw SpendFailure.locked }
        if let bytes = try files.read(.journal), let (saved, changed) = try recover(bytes) {
            await publish(saved, changed)
        }
        guard unlocked() else { throw SpendFailure.locked }
        try await releaseFailedNotes()
        let current = try wallet.read()
        let edits = deferredSettings
        deferredSettings.removeAll()
        for edit in edits { edit() }
        let result = try await body(current)
        let after: Data?
        do { after = try wallet.read() } catch { return result }
        await saved(after, after != current)
        return result
    }

    func classifyInstall(opened: Bool, note: (Bool) -> Void) async throws {
        try await access { before in
            note(opened || before != nil)
            installClassified = true
        }
    }

    // Settings bindings need immediate readback when idle. A restore still in
    // flight must finish before any of those same defaults can be overwritten.
    func editSettings(_ edit: @escaping () -> Void) {
        if !busy, unlocked(), deferredSettings.isEmpty, (try? files.read(.journal) == nil) == true {
            edit()
            return
        }
        deferredSettings.append(edit)
        retrySettings()
    }

    func retrySettings() {
        Task {
            guard !deferredSettings.isEmpty else { return }
            try? await access { _ in }
        }
    }

    func validate(_ before: Data?) throws {
        guard unlocked() else { throw SpendFailure.locked }
        guard try wallet.read() == before, try files.read(.journal) == nil else { throw SpendFailure.conflict }
    }

    func saveWallet(_ next: Data?, over before: Data?) throws {
        try validate(before)
        try writeWallet(next, over: before)
    }

    // A removed product can return with the same ID and even the same balance.
    // Retire affected receipts in the same journal as the edit that breaks attribution.
    @discardableResult
    func saveEdit(_ next: Data?, over before: Data?, engine: Engine, replaces: Bool = false) async throws -> Bool {
        let store = SpendStore(files: files, engine: engine, unlocked: unlocked)
        let snapshot = try store.read()
        var saved = snapshot.saved
        var changed = false
        if saved.entries.contains(where: { $0.cardId != nil }) {
            let old = try cards(before)
            let new = try cards(next)
            for i in saved.entries.indices {
                let entry = saved.entries[i]
                guard let id = entry.cardId, entry.invalidated != true else { continue }
                let sameProduct = old[id] != nil && new[id] != nil && (old[id]?["bonus"] as? NSDictionary) == (new[id]?["bonus"] as? NSDictionary)
                let sameDelta = entry.undo.map { preserved($0, from: old, to: new) } ?? true
                if !sameProduct || !sameDelta {
                    saved.entries[i].invalidated = true
                    changed = true
                }
            }
        }
        guard changed || replaces else {
            try saveWallet(next, over: before)
            return false
        }
        let today = Day.text(.now)
        let draft = Draft(wallet: next, saved: saved, today: today)
        draft.replaces = replaces
        try await save(draft, over: before, snapshot: snapshot, store: store, today: today, ids: [])
        return true
    }

    private typealias Cards = [String: NSDictionary]

    private func cards(_ bytes: Data?) throws -> Cards {
        guard let bytes else { return [:] }
        guard let wallet = try JSONSerialization.jsonObject(with: bytes) as? NSDictionary,
              let rows = wallet["cards"] as? [NSDictionary] else { throw SpendFailure.corrupt }
        var cards: Cards = [:]
        for row in rows {
            guard let id = row["id"] as? String, cards[id] == nil else { throw SpendFailure.corrupt }
            cards[id] = row
        }
        return cards
    }

    private func preserved(_ undo: String, from old: Cards, to new: Cards) -> Bool {
        guard let delta = try? JSONSerialization.jsonObject(with: Data(undo.utf8)) as? NSDictionary,
              let id = delta["cardId"] as? String, let after = new[id] else { return false }
        func same(_ owner: String, _ field: String, _ key: String) -> Bool {
            guard let from = old[owner]?[field] as? NSDictionary, let to = new[owner]?[field] as? NSDictionary else { return false }
            return (from[key] as? NSDictionary) == (to[key] as? NSDictionary)
        }
        if let mark = delta["enrolled"] as? String, (after["enrolled"] as? [String])?.contains(mark) != true { return false }
        if let cap = delta["cap"] as? NSDictionary, let key = cap["key"] as? String, !same(id, "cap_usage", key) { return false }
        for item in delta["milestones"] as? [NSDictionary] ?? [] {
            guard let key = item["id"] as? String, same(id, "milestone_usage", key) else { return false }
        }
        for item in delta["credits"] as? [NSDictionary] ?? [] {
            guard let owner = item["cardId"] as? String, let key = item["id"] as? String,
                  same(owner, "credit_usage", key) else { return false }
        }
        return true
    }

    private func writeWallet(_ next: Data?, over before: Data?) throws {
        try write(.wallet) {
            guard try wallet.read() == before else { throw SpendFailure.conflict }
            defer { landed() }
            if let next { try wallet.save(next) } else { try wallet.clear() }
            guard try wallet.read() == next else { throw SpendFailure.failed }
        }
    }

    // A journal not yet finished: the wallet file may hold a write that
    // isn't committed, so nothing is worked out from it until it is.
    var committing: Bool { FileManager.default.fileExists(atPath: files.url(.journal).path) }

    // A locked intake may append while a writer awaits the engine. Acknowledgment
    // rereads this file synchronously and removes only the committed identities.
    func waiting() throws -> [Tap] {
        guard let bytes = try files.read(.waiting) else { return [] }
        guard let taps = try? JSONDecoder().decode([Tap].self, from: bytes) else { throw SpendFailure.corrupt }
        return taps
    }

    func pending(generation: Int?) throws -> [Tap] {
        var taps = try waiting()
        guard let generation else { throw SpendFailure.corrupt }
        if taps.contains(where: { $0.generation == nil }) {
            for i in taps.indices where taps[i].generation == nil { taps[i].generation = generation }
            try files.replace(.waiting, with: JSONEncoder().encode(taps))
        }
        return taps
    }

    func enqueue(_ tap: Tap) throws -> Int {
        var taps = try waiting()
        if let existing = taps.first(where: { $0.id == tap.id }) {
            guard try existing.receipt() == tap.receipt() else { throw SpendFailure.conflict }
        } else {
            taps.append(tap)
            try files.replace(.waiting, with: JSONEncoder().encode(taps))
        }
        return taps.count
    }

    private func acknowledge(_ ids: Set<UUID>) throws {
        guard !ids.isEmpty else { return }
        let taps = try waiting()
        let left = taps.filter { !ids.contains($0.id) }
        guard left.count != taps.count else { return }
        try write(.acknowledge) { try files.replace(.waiting, with: JSONEncoder().encode(left)) }
    }

    // Until a confirmed drop reaches the journal, termination must leave
    // the cooldown in force because delivery could have succeeded.
    func releaseFailedNote(key: String, claim: Date, engine: Engine) async throws {
        failedNotes.append((key, claim, engine))
        try await access { _ in }
    }

    private func releaseFailedNotes() async throws {
        while let note = failedNotes.first {
            let store = SpendStore(files: files, engine: note.engine, unlocked: unlocked)
            let snapshot = try store.read()
            if snapshot.saved.noteClaims?[note.key] == note.claim {
                let before = try wallet.read()
                let draft = Draft(wallet: before, saved: snapshot.saved, today: Day.text(.now))
                draft.saved.noteClaims?[note.key] = nil
                try await save(draft, over: before, snapshot: snapshot, store: store, today: Day.text(.now),
                               ids: [], failedNote: FailedNote(key: note.key, claim: note.claim))
            }
            failedNotes.removeFirst()
            guard unlocked() else { throw SpendFailure.locked }
        }
    }

    enum IntakeCollision: Error { case mismatched }

    func change(engine: Engine, today: String, intake: Tap? = nil,
                _ edit: (Draft) async throws -> Void) async throws -> Saved? {
        try await access { before in
            let store = SpendStore(files: files, engine: engine, unlocked: unlocked)
            let snapshot = try store.read()
            let draft = Draft(wallet: before, saved: snapshot.saved, today: today)
            var ids = Set<UUID>()
            if let intake {
                ids.insert(intake.id)
                guard let queued = try waiting().first(where: { $0.id == intake.id }) else { return nil }
                guard queued == intake else { throw SpendFailure.conflict }
                if draft.saved.entries.contains(where: { $0.id == intake.id && $0.spending?.source == .manual }) {
                    throw IntakeCollision.mismatched
                }
                if let row = draft.saved.entries.first(where: { $0.id == intake.id || $0.spending?.pairedID == intake.id }),
                   let receipt = row.tapReceipt, receipt != (try intake.receipt()) { throw IntakeCollision.mismatched }
                if draft.saved.contains(intake.id) || retired(intake, in: draft.saved) {
                    try acknowledge(ids)
                    return nil
                }
                // A local day across the date line may be in next month's bucket.
                // Keep the original input until the engine can accept that month.
                if let day = intake.capturedDay, day.prefix(7) > today.prefix(7) { return nil }
            }
            draft.saved.refreshMatches()
            try await edit(draft)
            try await save(draft, over: before, snapshot: snapshot, store: store, today: today, ids: ids)
            return draft.saved
        }
    }

    private func save(_ draft: Draft, over before: Data?, snapshot: SpendStore.Snapshot,
                      store: SpendStore, today: String, ids: Set<UUID>, failedNote: FailedNote? = nil) async throws {
        let restore = draft.restore
        let id = UUID()
        draft.saved.commitID = id
        if restore != nil {
            draft.saved.restoreID = id
            for i in draft.saved.entries.indices where draft.saved.entries[i].cardId != nil {
                draft.saved.entries[i].invalidated = true
            }
        }
        try await draft.stage(over: snapshot.saved, store: store, today: today)
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        let journal = Journal(version: 1, id: id, before: fingerprint(before), after: fingerprint(draft.wallet),
                              priorLog: fingerprint(snapshot.bytes), marker: snapshot.marker,
                              log: try encoder.encode(draft.saved), intake: ids, restore: restore, failedNote: failedNote,
                              replaces: draft.replaces ? true : nil)
        let payload = try encoder.encode(journal)
        let bytes = Data(SHA256.hash(data: payload)) + payload
        try validate(before)
        guard try files.read(.log) == snapshot.bytes, try files.read(.format) == snapshot.marker,
              restore == nil || restore?.before == settings() else { throw SpendFailure.conflict }
        try write(.journal) { try files.replace(.journal, with: bytes) }
        if before != draft.wallet { try writeWallet(draft.wallet, over: before) }
        try finish(journal, logCommitted: false)
        await publish(draft.saved, before != draft.wallet || restore != nil)
    }

    private func retired(_ tap: Tap, in saved: Saved) -> Bool {
        guard let totals = saved.spending?.totals else { return false }
        if let generation = tap.generation, totals["generation"] != .integer(generation) { return true }
        if case .integer(let boundary) = totals["clearedAtMs"] {
            return (tap.date.timeIntervalSince1970 * 1000).rounded(.down) <= Double(boundary)
        }
        return false
    }

    private func fingerprint(_ bytes: Data?) -> Data? {
        bytes.map { Data(SHA256.hash(data: $0)) }
    }

    private func recover(_ bytes: Data) throws -> (Saved, Bool)? {
        let payload = bytes.dropFirst(SHA256.byteCount)
        guard bytes.prefix(SHA256.byteCount) == Data(SHA256.hash(data: payload)) else { throw SpendFailure.corrupt }
        let journal = try JSONDecoder().decode(Journal.self, from: payload)
        guard journal.version == 1 else { throw SpendFailure.future }
        let saved = try JSONDecoder().decode(Saved.self, from: journal.log)
        guard saved.commitID == journal.id, try files.read(.format) == journal.marker else { throw SpendFailure.conflict }
        let current = fingerprint(try wallet.read())
        let log = try files.read(.log)
        let committed = log == journal.log
        guard committed || fingerprint(log) == journal.priorLog else { throw SpendFailure.conflict }
        // A durable failed delivery can finish without reposting. Other
        // equal-wallet writes still need the log's operation ID as proof.
        if current == journal.before && !committed {
            guard let note = journal.failedNote else {
                try cleanup()
                return nil
            }
            guard journal.restore == nil, journal.intake.isEmpty, let log,
                  try JSONDecoder().decode(Saved.self, from: log).noteClaims?[note.key] == note.claim,
                  saved.noteClaims?[note.key] == nil else { throw SpendFailure.conflict }
        }
        guard current == journal.after else { throw SpendFailure.conflict }
        try finish(journal, logCommitted: committed)
        return (saved, journal.before != journal.after || journal.restore != nil)
    }

    private func finish(_ journal: Journal, logCommitted: Bool) throws {
        if let restore = journal.restore {
            let current = settings()
            guard [restore.before.spending, restore.after.spending].contains(current.spending),
                  [restore.before.bills, restore.after.bills].contains(current.bills),
                  [restore.before.against, restore.after.against].contains(current.against)
            else { throw SpendFailure.conflict }
        }
        if !logCommitted {
            try write(.log) {
                guard fingerprint(try files.read(.log)) == journal.priorLog,
                      fingerprint(try wallet.read()) == journal.after,
                      try files.read(.format) == journal.marker else { throw SpendFailure.conflict }
                try files.replace(.log, with: journal.log)
            }
        }
        if let restore = journal.restore {
            try write(.settings) { try apply(restore.after) }
            guard settings() == restore.after else { throw SpendFailure.failed }
        }
        if journal.replaces == true {
            guard unlocked() else { throw SpendFailure.locked }
            try replaced()
        }
        try acknowledge(journal.intake)
        try cleanup()
    }

    private func cleanup() throws {
        try write(.cleanup) { try FileManager.default.removeItem(at: files.url(.journal)) }
    }

    enum Step: CaseIterable { case journal, wallet, log, settings, acknowledge, cleanup }
    #if DEBUG
    var interrupt: ((Step, Bool) throws -> Void)?
    #endif

    private func write(_ step: Step, _ body: () throws -> Void) throws {
        guard unlocked() else { throw SpendFailure.locked }
        #if DEBUG
        try interrupt?(step, false)
        #endif
        try body()
        #if DEBUG
        try interrupt?(step, true)
        #endif
    }
}
