#if DEBUG
import Foundation

enum SpendStoreChecks {
    private static let today = "2026-12-01"

    private static func entry(_ day: String = "2026-10-01", state: PurchaseEntry.State = .nothing) -> PurchaseEntry {
        PurchaseEntry(
            id: UUID(), date: Day.date(day)!, merchant: "Target", store: "Target",
            amount: 12.34, abroad: nil, walletCard: "Fixture name", cardId: "apple-card",
            kind: "dining", state: state, message: ""
        )
    }

    private static func rejects(_ expected: SpendFailure, _ body: () async throws -> Void) async throws {
        do {
            try await body()
            preconditionFailure("Missing storage error")
        } catch let error as SpendFailure {
            precondition(error == expected, "Unexpected storage error: \(error)")
        }
    }

    private static func checkAttributes(_ files: SpendFiles, _ file: SpendFiles.File) throws {
        let url = files.url(file)
        let excluded = try url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        precondition(excluded == true)
        let expected: FileProtectionType = file == .waiting ? .completeUntilFirstUserAuthentication : .complete
        precondition(file.protection == expected)
        #if !targetEnvironment(simulator)
        let attributes = try url.resourceValues(forKeys: [.fileProtectionKey])
        precondition(attributes.fileProtection?.rawValue == expected.rawValue)
        #endif
    }

    static func run() async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        let engine = try Engine(catalog: Engine.resource("catalog", "json"))
        let files = SpendFiles(directory: root)
        let store = SpendStore(files: files, engine: engine, unlocked: { true })
        let log = files.url(.log)
        let waiting = files.url(.waiting)
        let format = files.url(.format)

        let fresh = try await store.prepare(today: today)
        precondition(fresh.saved.spending?.totals["coverageStart"] == .string("2027-01-01"))
        try checkAttributes(files, .log)
        try checkAttributes(files, .format)
        try manager.removeItem(at: log)
        try await rejects(.corrupt) { _ = try await store.prepare(today: today) }
        try manager.removeItem(at: format)

        let legacy = ApplePayLog.Saved(entries: [
            entry(), entry("2026-11-30", state: .recorded), entry(state: .undone),
            entry(state: .needsCard), entry(state: .notMine), entry(state: .failed)
        ])
        let original = try JSONEncoder().encode(legacy)
        try original.write(to: log)
        try Data("[]".utf8).write(to: waiting)
        var locked = store
        locked.unlocked = { false }
        try await rejects(.locked) { _ = try await locked.prepare(today: today) }
        var broken = files
        broken.beforeReplace = { _ in throw SpendFailure.failed }
        let failing = SpendStore(files: broken, engine: engine, unlocked: { true })
        try await rejects(.failed) { _ = try await failing.prepare(today: today) }
        let untouched = try Data(contentsOf: log)
        precondition(untouched == original && !manager.fileExists(atPath: format.path))

        broken.beforeReplace = { file in
            if file == .format { throw SpendFailure.failed }
        }
        let interrupted = SpendStore(files: broken, engine: engine, unlocked: { true })
        try await rejects(.failed) { _ = try await interrupted.prepare(today: today) }
        let committed = try Data(contentsOf: log)
        precondition(committed != original && !manager.fileExists(atPath: format.path))
        let migrated = try await store.prepare(today: today)
        let saved = migrated.saved
        let section = saved.spending!
        let first = saved.entries[0].spending!
        precondition(section.version == 1 && section.totals["version"] == .integer(2))
        precondition(section.totals["coverageStart"] == .string("2026-11-01"))
        precondition(section.totals["migrationComplete"] == .bool(true))
        precondition(first.approximate && first.source == .tap && first.capturedDay == "2026-10-01")
        precondition(first.contribution?["kind"] == .string("dining"))
        precondition(first.contribution?["earnedCents"] == .null && first.contribution?["bestCents"] == .null)
        precondition(saved.entries.compactMap { $0.spending?.contribution }.count == 2)
        let totals = String(decoding: try JSONEncoder().encode(section.totals), as: UTF8.self)
        for value in ["Target", "Fixture name", saved.entries[0].id.uuidString, "merchant", "query"] {
            precondition(!totals.contains(value))
        }
        let bytes = try Data(contentsOf: log)
        _ = try await store.prepare(today: today)
        let repeated = try Data(contentsOf: log)
        precondition(bytes == repeated && bytes == committed)
        for file in [SpendFiles.File.log, .format, .waiting] { try checkAttributes(files, file) }
        try files.replace(.waiting, with: Data("[]".utf8))
        try checkAttributes(files, .waiting)
        try files.replace(.waiting, with: Data("[".utf8))
        try await rejects(.corrupt) { _ = try await store.prepare(today: today) }
        try files.replace(.waiting, with: Data("[]".utf8))

        func refuse(_ bad: Data, _ failure: SpendFailure) async throws {
            try files.replace(.log, with: bad)
            try await rejects(failure) { _ = try await store.prepare(today: today) }
            let retained = try Data(contentsOf: log)
            precondition(bad == retained)
        }
        try await refuse(original, .corrupt)
        try await refuse(Data(bytes.dropLast()), .corrupt)
        try await refuse(Data("{}".utf8), .corrupt)
        try await refuse(Data(#"{"spending":{"version":2}}"#.utf8), .future)
        try await refuse(Data(#"{"spending":{"version":1,"totals":{"version":3,"ratio":0.5}}}"#.utf8), .future)
        var bad = saved
        bad.spending?.totals["version"] = .integer(3)
        try await refuse(JSONEncoder().encode(bad), .future)
        bad = saved
        bad.spending?.totals["merchant"] = .string("bad")
        try await refuse(JSONEncoder().encode(bad), .corrupt)
        bad = saved
        bad.spending?.totals["clearedAtMs"] = nil
        try await refuse(JSONEncoder().encode(bad), .corrupt)
        bad = saved
        bad.entries[0].spending?.contribution?["spentCents"] = .integer(1235)
        try await refuse(JSONEncoder().encode(bad), .underflow)
        bad = saved
        bad.entries[0].spending?.contribution?["query"] = .string("bad")
        try await refuse(JSONEncoder().encode(bad), .corrupt)
        try await rejects(.conflict) { _ = try await store.save(saved, over: migrated, today: today) }

        try files.replace(.log, with: bytes)
        try files.replace(.format, with: Data("2".utf8))
        try await rejects(.future) { _ = try await store.prepare(today: today) }
        try await rejects(.conflict) { _ = try await store.save(saved, over: migrated, today: today) }
        try files.replace(.format, with: Data("1".utf8))
        var subscription = first.contribution!
        subscription["earnedCents"] = .integer(0)
        subscription["bestCents"] = .integer(0)
        subscription["skip"] = .string("credit")
        subscription["credits"] = .object(["apple-card": .integer(100)])
        subscription["subscription"] = .object([
            "creditId": .string("fixture"), "period": .string("2026-10"), "limitCents": .integer(100)
        ])
        var folded = saved
        folded.entries[0].spending?.contribution = subscription
        let replaced = try await store.fold(section, today: today, prior: [first.contribution!], replacement: [subscription])
        folded.spending = try await store.fold(replaced, today: "2028-10-01")
        let pruned = try await store.save(folded, over: migrated, today: "2028-10-01")
        precondition(pruned.saved.entries[0].spending?.contribution == nil)
        try files.replace(.log, with: bytes)
        let daily = try await store.prepare(today: "2027-11-01")
        guard case .array(let days) = daily.saved.spending?.totals["daily"] else { preconditionFailure() }
        precondition(days.count == 1 && daily.saved.entries[0].spending?.contribution != nil)
        let monthly = try await store.prepare(today: "2028-10-01")
        guard case .array(let months) = monthly.saved.spending?.totals["monthly"] else { preconditionFailure() }
        precondition(months.count == 1 && monthly.saved.spending?.totals["daily"] == .array([]))
        precondition(monthly.saved.entries[0].spending?.contribution == nil)
        precondition(monthly.saved.entries[1].spending?.contribution != nil)
        try checkAttributes(files, .log)
        let rollback = try await store.prepare(today: today)
        precondition(rollback.saved.spending == monthly.saved.spending)
        var evicted = rollback.saved
        evicted.entries = []
        evicted.names = [:]
        let noCards = try await store.save(evicted, over: rollback, today: today)
        precondition(noCards.saved.spending == monthly.saved.spending)

        try manager.removeItem(at: format)
        var full = ApplePayLog.Saved(entries: (0..<200).map { _ in entry() })
        try files.replace(.log, with: JSONEncoder().encode(full))
        let limited = try await store.prepare(today: today)
        precondition(limited.saved.spending?.totals["coverageStart"] == .string("2027-01-01"))
        precondition(limited.saved.entries.compactMap { $0.spending?.contribution }.count == 200)
        let now = Day.date(today)!
        full.insert(entry("2026-06-03", state: .needsKind), now: now)
        precondition(full.entries.count == 200 && full.entries.allSatisfy { !$0.needsTap })
        var sparse = ApplePayLog.Saved()
        sparse.insert(entry("2026-06-03", state: .needsKind), now: now)
        sparse.insert(entry("2026-06-03"), now: now)
        sparse.insert(entry("2026-06-05"), now: now)
        precondition(sparse.entries.count == 2 && sparse.entries.last?.needsTap == true)
        try manager.removeItem(at: format)
        try files.replace(.log, with: JSONEncoder().encode(sparse))
        let partial = try await store.prepare(today: today)
        precondition(partial.saved.spending?.totals["coverageStart"] == .string("2027-01-01"))
        precondition(partial.saved.entries.last?.spending?.contribution == nil)
        try manager.removeItem(at: log)
        try manager.createDirectory(at: log, withIntermediateDirectories: false)
        try await rejects(.failed) { _ = try await store.prepare(today: today) }
    }
}
#endif
