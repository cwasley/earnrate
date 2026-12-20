#if DEBUG
import Foundation

enum SpendStoreChecks {
    nonisolated private static let today = "2026-12-01"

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
        precondition(file.holds(file == .waiting ? .completeUntilFirstUserAuthentication : .complete))
        precondition(!file.holds(file == .waiting ? .complete : .completeUntilFirstUserAuthentication) && !file.holds(nil))
        #if !targetEnvironment(simulator)
        let attributes = try url.resourceValues(forKeys: [.fileProtectionKey])
        precondition(file.holds(attributes.fileProtection))
        #endif
    }

    static func run() async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        let walletFile = WalletFile(directory: root)
        try walletFile.save(Data("{".utf8))
        try await rejects(.corrupt) { _ = try walletFile.read() }
        try walletFile.clear()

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
        try full.insert(entry("2026-06-03", state: .needsKind), now: now)
        precondition(full.entries.count == 200 && full.entries.filter(\.needsTap).count == 1)
        var sparse = ApplePayLog.Saved()
        try sparse.insert(entry("2026-06-03", state: .needsKind), now: now)
        try sparse.insert(entry("2026-06-03"), now: now)
        try sparse.insert(entry("2026-06-05"), now: now)
        precondition(sparse.entries.count == 2 && sparse.entries.last?.needsTap == true)
        try manager.removeItem(at: format)
        try files.replace(.log, with: JSONEncoder().encode(sparse))
        let partial = try await store.prepare(today: today)
        precondition(partial.saved.spending?.totals["coverageStart"] == .string("2027-01-01"))
        precondition(partial.saved.entries.last?.spending?.contribution == nil)
        try manager.removeItem(at: log)
        try manager.createDirectory(at: log, withIntermediateDirectories: false)
        try await rejects(.failed) { _ = try await store.prepare(today: today) }

        try await spendingChecks(root, engine: engine)
        try await recoveryChecks(root, engine: engine)
        try await tapChecks(root, engine: engine)
        try await manualReceipts(root, engine: engine)
        try await manualReviewReceipts(root, engine: engine)
        try await separateManualBookings(root, engine: engine)
        try await checkoutMatches(root, engine: engine)
        try await checkoutChoices(root, engine: engine)
        try await pairingChecks(root, engine: engine)
        try await capacityCheck(root, engine: engine)
        try await pairedValuation(root, engine: engine)
        try await overlappingReviews(root, engine: engine)
        try await retryManualCategories(root, engine: engine)
        try await attributionChecks(root, engine: engine)
        try await staleActions(root, engine: engine)
        try await bonusCrossing(root, engine: engine)
    }

    private final class Fixture {
        let store: SpendStore
        var unlocked = true
        var settings = PurchaseCommit.Settings(spending: [:], bills: [], against: nil)
        let restored = PurchaseCommit.Settings(spending: ["dining": 100], bills: [], against: "cards")
        let before = Data(#"{"count":0}"#.utf8)
        let after = Data(#"{"count":1}"#.utf8)
        var mirrors = 0
        var alerts = 0
        let tap = ApplePayLog.Tap(
            id: UUID(), date: Day.date(today)!, merchant: "Target", amount: 12.34,
            abroad: false, card: "Fixture", capturedDay: today, generation: 0
        )

        init(_ root: URL, _ engine: Engine) throws {
            let files = SpendFiles(directory: root.appending(path: UUID().uuidString))
            store = SpendStore(files: files, engine: engine, unlocked: { true })
            try WalletFile(directory: files.directory).save(before)
        }

        func launch() -> PurchaseCommit {
            PurchaseCommit(files: store.files, unlocked: { self.unlocked }, settings: { self.settings },
                apply: { self.settings = $0 },
                publish: { saved, changed in
                    precondition(!FileManager.default.fileExists(atPath: self.store.files.url(.journal).path))
                    precondition(saved.commitID != nil)
                    if changed { self.mirrors += 1 }
                })
        }

        func book(_ writer: PurchaseCommit, walletChanges: Bool, day: String = today, evidence: SpendEvidence? = nil) async throws {
            let committed = try await writer.change(engine: store.engine, today: day, intake: tap) { draft in
                precondition(draft.wallet == before)
                if walletChanges { draft.wallet = after }
                let row = PurchaseEntry(
                    id: tap.id, date: tap.date, merchant: tap.merchant, store: tap.merchant, amount: 12.34,
                    abroad: false, walletCard: tap.card, cardId: "apple-card", state: .recorded, message: "", spending: evidence
                )
                try draft.saved.insert(row, now: tap.date)
            }
            if committed != nil { alerts += 1 }
        }

        func restore(_ writer: PurchaseCommit, equal: Bool) async throws {
            _ = try await writer.change(engine: store.engine, today: today) { draft in
                draft.restore = .init(before: settings, after: restored)
                if !equal { draft.wallet = after }
            }
        }
    }

    private static func spendingChecks(_ root: URL, engine: Engine) async throws {
        let draft = SpendingDraft(["Dining": 0], base: 0)
        let at = draft.revision
        let delayed = Task {
            await Task.yield()
            try draft.check(at, current: 0)
        }
        draft.edit(["Dining": 325])
        draft.edit(["Dining": 0])
        try await rejects(.conflict) { try await delayed.value }
        try await rejects(.conflict) { try draft.check(draft.revision, current: 1) }
        precondition(draft.pending && draft.editedKeys == ["Dining"])

        let phone = try Fixture(root, engine)
        let writer = phone.launch()
        let wallet = Data(#"{"cards":[{"id":"apple-card"}]}"#.utf8)
        try writer.wallet.save(wallet)
        let store = phone.store
        func row(_ day: String, _ kind: String, _ amount: Double) -> PurchaseEntry {
            PurchaseEntry(id: UUID(), date: Day.date(day)!, merchant: "Fixture", store: "Fixture", amount: amount,
                          abroad: nil, walletCard: "Fixture", cardId: "apple-card", kind: kind, state: .nothing, message: "")
        }
        let log = ApplePayLog.Saved(entries: [
            row("2026-07-25", "gas", 30), row("2026-09-12", "dining", 150),
            row("2026-11-14", "grocery.supermarket", 650)
        ])
        try store.files.replace(.log, with: JSONEncoder().encode(log))
        let original = try await store.prepare(today: today)
        let totals = original.saved.spending!.totals
        var review = SpendingReview(today: "2026-10-01", spending: draft.amounts, totals: totals, evidence: [:],
                                    editedKeys: draft.editedKeys, copyOn: false)
        let screen: MySpending = try await review.call("mySpending", engine: engine, wallet: wallet)
        guard let preview = screen.preview else { throw SpendFailure.failed }
        precondition(preview.privacy.contains("stay on this iPhone"))
        review.selected = ["Dining"]
        review.revision = preview.revision
        let conflict: SpendingApplication = try await review.call("applyLogged", engine: engine, wallet: wallet)
        precondition(conflict.status == .conflict && conflict.conflicts.first?.current == 0)
        review.policy = .replace
        let dining: SpendingApplication = try await review.call("applyLogged", engine: engine, wallet: wallet)
        precondition(dining.status == .applied && dining.overrides == ["Dining": 150])
        let january = "2027-01-01"
        var next = SpendingReview(today: january, spending: dining.overrides, totals: totals, evidence: dining.evidence,
                                  selected: ["Groceries"], revision: preview.revision)
        let stale: SpendingApplication = try await next.call("applyLogged", engine: engine, wallet: wallet)
        precondition(stale.status == .review)
        next.revision = stale.preview.revision
        let both: SpendingApplication = try await next.call("applyLogged", engine: engine, wallet: wallet)
        precondition(both.status == .applied && both.evidence.count == 2)
        precondition(both.evidence["Groceries"]?.months.first?.count == 1)
        var amount = dining.overrides
        let interruptedDraft = SpendingDraft(amount, base: 0)
        let broken = SpendStore(files: SpendFiles(directory: store.files.directory, beforeReplace: { _ in throw SpendFailure.failed }),
                            engine: engine, unlocked: { true })
        interruptedDraft.saveFailed = true
        try interruptedDraft.save(both.overrides, sources: both.evidence, store: broken, snapshot: original) {
            amount = both.overrides
            return 1
        }
        let interrupted = try store.read()
        precondition(amount == both.overrides && interrupted.saved.spending?.sources == nil)
        precondition(interruptedDraft.amounts == amount && !interruptedDraft.saveFailed && !interruptedDraft.pending)
        interruptedDraft.edit(["Dining": 175, "Groceries": 650])
        try interruptedDraft.check(interruptedDraft.revision, current: 1)
        try interruptedDraft.save(interruptedDraft.amounts, sources: [:], store: store, snapshot: interrupted) {
            amount = interruptedDraft.amounts
            return 2
        }
        precondition(amount["Dining"] == 175 && interruptedDraft.base == 2 && !interruptedDraft.saveFailed)
        try interruptedDraft.save(both.overrides, sources: both.evidence, store: store, snapshot: interrupted) {
            amount = both.overrides
            return 3
        }
        let saved = try await store.prepare(today: january)
        try checkAttributes(store.files, .log)
        precondition(saved.saved.spending?.sources == both.evidence)
        let basis = SpendingReview(today: january, spending: amount, totals: totals, evidence: both.evidence)
        let explained: SpendingBasis = try await basis.call("spendingBasis", engine: engine, wallet: wallet)
        precondition(explained.lines.filter { $0.contains("Based on") }.count == 2)

        var unverifiable = saved.saved
        unverifiable.spending?.sources?["Dining"] = SpendingSource(amount: .nan, months: [], asOf: january, revision: "")
        let unattributed = try await store.checked(unverifiable, today: january)
        precondition(unattributed.spending?.sources == nil && unattributed.spending?.totals == saved.saved.spending?.totals)
        let expired = try await store.checked(saved.saved, today: "2028-09-01")
        precondition(expired.spending?.sources?.keys.sorted() == ["Groceries"])
        var corrected = saved.saved
        let prior = corrected.entries[2].spending!.contribution!
        corrected.entries[2].spending?.contribution = nil
        corrected.entries[2].state = .undone
        corrected.spending = try await store.fold(saved.saved.spending!, today: january, prior: [prior])
        let checked = try await store.checked(corrected, today: january)
        precondition(checked.spending?.sources?.keys.sorted() == ["Dining"])

        let retained = both.evidence.filter { !draft.editedKeys.contains($0.key) }
        try await rejects(.failed) {
            try store.saveSources(retained, over: saved) { _ in throw SpendFailure.failed }
        }
        let retiredSources = try store.read()
        precondition(retiredSources.saved.spending?.sources == retained)
        try store.saveSources(both.evidence, over: retiredSources) { _ in }
        try store.saveSources(retained, over: store.read()) { _ in }
        let edited = try store.read()
        precondition(edited.saved.spending?.sources?.keys.sorted() == ["Groceries"] && amount == both.overrides)
        phone.settings = .init(spending: amount, bills: [], against: nil)
        _ = try await writer.change(engine: engine, today: january) { change in
            change.restore = .init(before: phone.settings, after: phone.settings)
        }
        let restored = try store.read()
        precondition(restored.saved.spending?.sources == nil && phone.settings.spending == amount)
        try store.saveSources(both.evidence, over: restored) { _ in }
        let snapshot = try store.read()
        var withManualValuation = snapshot.saved
        guard let tally = withManualValuation.entries[0].spending?.contribution else { throw SpendFailure.failed }
        withManualValuation.entries[0].spending?.source = .manual
        withManualValuation.entries[0].tapValuation = tally
        let beforeClear = try await store.save(withManualValuation, over: snapshot, today: january)
        precondition(beforeClear.saved.entries[0].tapValuation == tally)
        let boundary = Int(Day.date(january)!.timeIntervalSince1970 * 1000)
        _ = try writer.enqueue(phone.tap)
        let cleared = try await store.clear(over: beforeClear, today: january, at: boundary)
        precondition(cleared.saved.generation == 1 && cleared.saved.spending?.sources == nil)
        precondition(cleared.saved.entries.map(\.id) == log.entries.map(\.id))
        precondition(cleared.saved.entries.allSatisfy { $0.spending?.contribution == nil })
        let retired = try await writer.change(engine: engine, today: january, intake: phone.tap) { _ in
            preconditionFailure("Retired tap")
        }
        let relaunched = try await store.prepare(today: january)
        let remaining = try writer.wallet.read()
        precondition(retired == nil && remaining == wallet && phone.settings.spending == amount)
        precondition(relaunched.saved.spending?.totals["monthly"] == .array([]))
        precondition(relaunched.saved.spending?.totals["coverageStart"] == .null)
        precondition(relaunched.saved.entries.allSatisfy { $0.tapValuation == nil })
        try await rejects(.conflict) {
            try store.saveSources(both.evidence, over: beforeClear) { _ in preconditionFailure("Stale amount save") }
        }
    }

    private static func recoveryChecks(_ root: URL, engine: Engine) async throws {
        for equal in [false, true] {
            for step in PurchaseCommit.Step.allCases where !equal || step != .wallet {
                for after in [false, true] {
                    if step != .settings {
                        let phone = try Fixture(root, engine)
                        let writer = phone.launch()
                        _ = try writer.enqueue(phone.tap)
                        _ = try writer.enqueue(phone.tap)
                        let queued = try writer.waiting()
                        precondition(queued.count == 1)
                        writer.interrupt = { if $0 == step && $1 == after { throw SpendFailure.failed } }
                        try await rejects(.failed) { try await phone.book(writer, walletChanges: !equal) }
                        precondition(phone.mirrors == 0 && phone.alerts == 0)
                        if try writer.files.read(.journal) != nil { try checkAttributes(writer.files, .journal) }
                        let again = phone.launch()
                        try await again.access { _ in }
                        let recovered = try phone.store.read().saved
                        let waiting = try again.waiting()
                        precondition(recovered.contains(phone.tap.id) != waiting.contains { $0.id == phone.tap.id })
                        try await phone.book(again, walletChanges: !equal)
                        _ = try again.enqueue(phone.tap)
                        try await phone.book(again, walletChanges: !equal)
                        let final = try phone.store.read().saved
                        let remaining = try again.waiting()
                        let wallet = try again.wallet.read()
                        precondition(final.entries.count == 1 && remaining.isEmpty && phone.alerts <= 1)
                        precondition(wallet == (equal ? phone.before : phone.after))
                        precondition(phone.alerts == (recovered.contains(phone.tap.id) ? 0 : 1))
                        try checkAttributes(again.files, .log)
                        try checkAttributes(again.files, .waiting)
                    }
                    if step != .acknowledge {
                        let phone = try Fixture(root, engine)
                        let writer = phone.launch()
                        writer.interrupt = { if $0 == step && $1 == after { throw SpendFailure.failed } }
                        try await rejects(.failed) { try await phone.restore(writer, equal: equal) }
                        precondition(phone.mirrors == 0)
                        let again = phone.launch()
                        try await again.access { _ in }
                        let log = try phone.store.read().saved
                        let wallet = try again.wallet.read()
                        let committed = step == .cleanup || step == .settings || (step == .log && (after || !equal)) || (step == .wallet && after)
                        precondition((log.restoreID != nil) == committed && log.commitID == log.restoreID)
                        precondition((phone.settings == phone.restored) == committed)
                        precondition(wallet == (committed && !equal ? phone.after : phone.before))
                    }
                }
            }
        }

        let phone = try Fixture(root, engine)
        let writer = phone.launch()
        _ = try writer.enqueue(phone.tap)
        writer.interrupt = { if $0 == .wallet && $1 { throw SpendFailure.failed } }
        try await rejects(.failed) { try await phone.book(writer, walletChanges: true) }
        let again = phone.launch()
        let journal = try again.files.read(.journal)!
        try again.files.replace(.journal, with: Data(journal.dropLast()))
        try await rejects(.corrupt) { try await again.access { _ in preconditionFailure() } }
        try again.files.replace(.journal, with: journal)
        try checkAttributes(again.files, .journal)
        phone.unlocked = false
        try await rejects(.locked) { try await again.access { _ in preconditionFailure() } }
        phone.unlocked = true
        let other = Data(#"{"count":2}"#.utf8)
        try again.wallet.save(other)
        try await rejects(.conflict) { try await again.access { _ in preconditionFailure() } }
        let kept = try again.wallet.read()
        precondition(kept == other && phone.mirrors == 0)
        try again.wallet.save(phone.after)
        try again.files.replace(.log, with: JSONEncoder().encode(ApplePayLog.Saved()))
        try await rejects(.conflict) { try await again.access { _ in preconditionFailure() } }
        try FileManager.default.removeItem(at: again.files.url(.log))
        try await again.access { before in
            precondition(phone.mirrors == 1 && before == phone.after)
            try again.saveWallet(other, over: before)
        }
        try await again.access { current in precondition(current == other) }

        let stale = try Fixture(root, engine)
        let first = stale.launch()
        try await rejects(.conflict) {
            _ = try await first.change(engine: engine, today: today) { draft in
                draft.wallet = stale.after
                await Task.yield()
                try first.wallet.save(other)
            }
        }
        let untouched = try first.wallet.read()
        precondition(untouched == other && stale.mirrors == 0)
        try await rejects(.conflict) {
            _ = try await first.change(engine: engine, today: today) { draft in
                draft.restore = .init(before: stale.settings, after: stale.restored)
                stale.settings = stale.restored
            }
        }

        let concurrent = try Fixture(root, engine)
        let gate = concurrent.launch()
        _ = try gate.enqueue(concurrent.tap)
        try await gate.access { before in try gate.saveWallet(other, over: before) }
        var second: Task<Void, Error>?
        _ = try await gate.change(engine: engine, today: today, intake: concurrent.tap) { draft in
            precondition(draft.wallet == other)
            draft.wallet = concurrent.after
            let tap = concurrent.tap
            let next = ApplePayLog.Tap(id: UUID(), date: tap.date, merchant: tap.merchant,
                                        amount: tap.amount, abroad: nil, card: tap.card, capturedDay: "2027-01-01")
            second = Task {
                _ = try gate.enqueue(next)
                try await gate.access { before in
                    precondition(before == concurrent.after)
                    try gate.saveWallet(other, over: before)
                }
            }
            await Task.yield()
            let row = PurchaseEntry(id: tap.id, date: tap.date, merchant: tap.merchant, store: tap.merchant,
                                    amount: 12.34, abroad: false, walletCard: tap.card, state: .recorded, message: "")
            try draft.saved.insert(row, now: tap.date)
        }
        try await second?.value
        let last = try gate.wallet.read()
        let extra = try gate.waiting()
        precondition(last == other && extra.count == 1 && extra[0].id != concurrent.tap.id)
        try await travel(root, engine: engine)
        await staleBills()
        try await deferredBills(root, engine: engine)
        try await settingsAndInstall(root, engine: engine)
        try await notificationClaims(root, engine: engine)
        try await interruptedNotes(root, engine: engine)
    }

    private static func staleBills() async {
        let first = BillPick(key: "first", monthly: nil)
        let second = BillPick(key: "second", monthly: 45)
        let every = BillRequest(picks: [first], scope: .every, revision: 1, attempt: 0)
        let yours = BillRequest(picks: [first, second], scope: .yours, revision: 1, attempt: 0)
        for fails in [false, true] {
            var current = every
            var calls = 0
            var installed: [[BillPick]] = []
            func apply(_ result: Result<[BillPick], Error>) {
                installed.append((try? result.get()) ?? [])
            }
            await every.load(current: { current }, calculate: {
                calls += 1
                current = yours
                await yours.load(current: { current }, calculate: { yours.picks }, apply: apply)
                if fails { throw SpendFailure.failed }
                return every.picks
            }, apply: apply)
            precondition(calls == 1 && installed == [yours.picks])

            await yours.load(current: { current }, calculate: {
                current = BillRequest(picks: yours.picks, scope: .yours, revision: 2, attempt: 0)
                if fails { throw SpendFailure.failed }
                return yours.picks
            }, apply: apply)
            let canceled = Task {
                await current.load(current: { current }, calculate: {
                    withUnsafeCurrentTask { $0?.cancel() }
                    await Task.yield()
                    if fails { throw SpendFailure.failed }
                    return current.picks
                }, apply: apply)
            }
            await canceled.value
            precondition(installed == [yours.picks])
        }
    }

    private static func deferredBills(_ root: URL, engine: Engine) async throws {
        let first = BillPick(key: "first", monthly: nil)
        let second = BillPick(key: "second", monthly: nil)
        let other = BillPick(key: "other", monthly: 25)
        let restored = BillPick(key: "restored", monthly: 30)
        let phone = try Fixture(root, engine)
        let bills = BillSelections([other])
        let writer = PurchaseCommit(files: phone.store.files, unlocked: { phone.unlocked },
            settings: { .init(spending: [:], bills: bills.committed, against: nil) },
            apply: { bills.committed = $0.bills }, publish: { _, _ in })
        var saves: [[BillPick]] = []
        func select(_ pick: BillPick) {
            bills.set(bills.picks + [pick], writer: writer) { saves.append($0) }
        }
        try await writer.access { _ in
            select(first)
            await Task.yield()
            select(second)
            precondition(bills.picks == [other, first, second] && bills.committed == [other] && saves.isEmpty)
        }
        func waitUntil(_ ready: () -> Bool) async throws {
            for _ in 0..<200 {
                if ready() { return }
                try await Task.sleep(for: .milliseconds(5))
            }
            preconditionFailure("Deferred bill edit did not drain")
        }
        try await waitUntil { saves.last == [other, first, second] }
        precondition(bills.picks == bills.committed)
        var attempts = 0
        writer.interrupt = { step, after in
            if step == .settings && !after {
                attempts += 1
                throw SpendFailure.failed
            }
        }
        try await rejects(.failed) {
            _ = try await writer.change(engine: engine, today: today) { draft in
                draft.restore = .init(before: .init(spending: [:], bills: bills.committed, against: nil),
                                      after: .init(spending: [:], bills: [restored, first, second], against: nil))
            }
        }
        let third = BillPick(key: "third", monthly: nil)
        let fourth = BillPick(key: "fourth", monthly: nil)
        select(third)
        try await waitUntil { attempts == 2 }
        select(fourth)
        try await waitUntil { attempts == 3 }
        bills.set(bills.picks.filter { $0.key != first.key }, writer: writer) { saves.append($0) }
        try await waitUntil { attempts == 4 }
        writer.interrupt = nil
        let changed = BillPick(key: second.key, monthly: 45)
        bills.set(bills.picks.map { $0.key == second.key ? changed : $0 }, writer: writer) { saves.append($0) }
        precondition(bills.committed == [other, first, second] && bills.picks == [other, changed, third, fourth])
        try await waitUntil { saves.last == [restored, changed, third, fourth] }
        precondition(saves.count == 2 && bills.picks == bills.committed)
    }

    private static func settingsAndInstall(_ root: URL, engine: Engine) async throws {
        for equal in [true, false] {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            writer.interrupt = { if $0 == .settings && !$1 { throw SpendFailure.failed } }
            try await rejects(.failed) { try await phone.restore(writer, equal: equal) }
            writer.interrupt = nil
            let newest = PurchaseCommit.Settings(spending: ["dining": 150], bills: [BillPick(key: "fixture", monthly: 10)], against: "baseline")
            writer.editSettings {
                precondition(phone.settings == phone.restored)
                phone.settings = newest
            }
            precondition(phone.settings != newest)
            try await writer.access { current in
                precondition(phone.settings == newest && current == (equal ? phone.before : phone.after))
                writer.editSettings { phone.settings = phone.restored }
                await Task.yield()
                precondition(phone.settings == newest)
            }
            try await writer.access { _ in precondition(phone.settings == phone.restored) }
            try await phone.launch().access { _ in precondition(phone.settings == phone.restored) }
        }

        let fresh = try Fixture(root, engine)
        let writer = fresh.launch()
        try writer.wallet.clear()
        fresh.unlocked = false
        var opened = false
        var settled: Bool?
        try await rejects(.locked) {
            try await writer.classifyInstall(opened: opened) { settled = $0 }
        }
        if writer.installClassified { opened = true }
        precondition(!opened && settled == nil)
        fresh.unlocked = true
        let again = fresh.launch()
        try await again.classifyInstall(opened: opened) { settled = $0 }
        precondition(again.installClassified && settled == false)
        try await writer.classifyInstall(opened: opened) { settled = $0 }
        precondition(writer.installClassified && settled == false)
        let existing = try Fixture(root, engine)
        try await existing.launch().classifyInstall(opened: false) { settled = $0 }
        precondition(settled == true)
    }

    private static func notificationClaims(_ root: URL, engine: Engine) async throws {
        for state in [PurchaseEntry.State.needsCard, .needsKind, .recorded] {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            var attempts = 0
            let log = ApplePayLog(writer: writer) { id, quiet in
                let current = try! phone.store.read().saved
                precondition(current.contains(id) && !FileManager.default.fileExists(atPath: writer.files.url(.journal).path))
                switch state {
                case .needsCard: precondition(current.asked.contains("Fixture") && !quiet)
                case .needsKind: precondition(current.askedStores == ["target"] && !quiet)
                default: precondition(current.noteClaims?["target"] != nil && quiet)
                }
                attempts += 1
                return !quiet || attempts > 1
            }
            func receive(_ id: UUID) async throws {
                let tap = ApplePayLog.Tap(id: id, date: phone.tap.date, merchant: "Target", amount: 12.34, abroad: false, card: "Fixture")
                _ = try writer.enqueue(tap)
                try await log.commit(tap, engine: engine, now: tap.date) { _ in
                    let row = PurchaseEntry(id: id, date: tap.date, merchant: tap.merchant, store: tap.merchant,
                                            amount: 12.34, abroad: false, walletCard: tap.card, state: state, message: "", ask: "Pick")
                    return (row, state == .recorded ? ("Better", "target") : nil)
                }
            }
            writer.interrupt = { if $0 == .log && !$1 { throw SpendFailure.failed } }
            try await rejects(.failed) { try await receive(phone.tap.id) }
            precondition(attempts == 0)
            writer.interrupt = nil
            try await receive(phone.tap.id)
            try await receive(phone.tap.id)
            precondition(attempts == 1)
            if state == .recorded {
                let saved = try phone.store.read().saved
                precondition(saved.noted.isEmpty && saved.noteClaims?.isEmpty == true)
            }
            try await receive(UUID())
            try await receive(UUID())
            precondition(attempts == (state == .recorded ? 2 : 1))
        }
    }

    private static func interruptedNotes(_ root: URL, engine: Engine) async throws {
        enum Outcome: CaseIterable {
            case locked, beforeLog, afterLog, replaced, posted
            case restartBeforeJournal, restartAfterJournal, restartBeforeLog, restartAfterLog, restartPosted
        }
        for outcome in Outcome.allCases {
            let phone = try Fixture(root, engine)
            var writer = phone.launch()
            var sent: [UUID] = []
            var log = ApplePayLog(writer: writer) { id, quiet in
                precondition(quiet)
                sent.append(id)
                guard sent.count == 1 else { return true }
                switch outcome {
                case .locked, .replaced, .posted, .restartPosted:
                    phone.unlocked = false
                default:
                    let stop: PurchaseCommit.Step = [.restartBeforeJournal, .restartAfterJournal].contains(outcome) ? .journal : .log
                    let written = [.afterLog, .restartAfterLog, .restartAfterJournal].contains(outcome)
                    writer.interrupt = { step, after in
                        if step == stop && after == written { throw SpendFailure.failed }
                    }
                }
                return outcome == .posted || outcome == .restartPosted
            }
            func receive(_ id: UUID) async throws {
                let tap = ApplePayLog.Tap(id: id, date: phone.tap.date, merchant: "Target", amount: 12.34, abroad: false, card: "Fixture")
                _ = try writer.enqueue(tap)
                try await log.commit(tap, engine: engine, now: tap.date) { _ in
                    let row = PurchaseEntry(id: id, date: tap.date, merchant: tap.merchant, store: tap.merchant,
                                            amount: 12.34, abroad: false, walletCard: tap.card, state: .recorded, message: "")
                    return (row, ("Better", "target"))
                }
            }
            let failure: SpendFailure = [.locked, .replaced, .posted, .restartPosted].contains(outcome) ? .locked : .failed
            try await rejects(failure) { try await receive(phone.tap.id) }
            phone.unlocked = true
            writer.interrupt = nil
            switch outcome {
            case .restartBeforeJournal, .restartAfterJournal, .restartBeforeLog, .restartAfterLog, .restartPosted:
                writer = phone.launch()
                log = ApplePayLog(writer: writer) { id, quiet in
                    precondition(quiet)
                    sent.append(id)
                    return true
                }
                try await receive(phone.tap.id)
                precondition(sent == [phone.tap.id])
            default: break
            }
            let newer = phone.tap.date.addingTimeInterval(1)
            if outcome == .replaced {
                _ = try await phone.launch().change(engine: engine, today: today) { draft in
                    draft.saved.noteClaims?["target"] = newer
                }
            }
            let next = UUID()
            try await receive(next)
            try await receive(phone.tap.id)
            try await receive(UUID())
            let saved = try phone.store.read().saved
            precondition(saved.entries.count == 3 && saved.contains(next))
            if [.posted, .replaced, .restartBeforeJournal, .restartPosted].contains(outcome) {
                precondition(sent == [phone.tap.id] && saved.noted.isEmpty)
                precondition(saved.noteClaims?["target"] == (outcome == .replaced ? newer : phone.tap.date))
            } else {
                precondition(sent == [phone.tap.id, next] && saved.noted["target"] != nil)
                precondition(saved.noteClaims?.isEmpty == true)
            }
        }
    }

    private static func overlappingReviews(_ root: URL, engine: Engine) async throws {
        for overlap in [false, true] {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            let card = "chase-sapphire-preferred"
            let wallet = Data(#"{"cards":[{"id":"chase-sapphire-preferred","bonus":{"opened":"2026-11-01","spent":200}}]}"#.utf8)
            try writer.wallet.save(wallet)
            let date = Day.date(today)!
            let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
            func manual(_ store: String, minutes: Int) async throws -> PurchaseEntry {
                try await log.manual(id: UUID(), date: date.addingTimeInterval(Double(minutes * 60)),
                                     merchant: store, amount: 20, card: card)
            }
            func pending(_ store: String) throws -> PurchaseEntry {
                guard let row = try phone.store.read().saved.entries.first(where: { $0.state == .needsMatch && $0.store == store })
                else { throw SpendFailure.failed }
                return row
            }
            let starbucks = try await manual("Starbucks", minutes: -105)
            _ = await log.receive(merchant: "Target", amount: 20, card: "Sapphire Preferred")
            let original = try pending("Target")
            if overlap { _ = await log.receive(merchant: "Starbucks", amount: 20, card: "Sapphire Preferred") }
            let target = try await manual("Target", minutes: -10)
            try await rejects(.conflict) { try await log.resolve(original, sameAs: nil) }
            let updated = try pending("Target")
            precondition(Set(updated.matchIDs ?? []) == [starbucks.id, target.id])
            if overlap { try await log.resolve(pending("Starbucks"), sameAs: starbucks) }
            let remaining = try pending("Target")
            precondition(remaining.matchIDs?.contains(target.id) == true)
            try await log.resolve(remaining, sameAs: target)
            let saved = try phone.store.read().saved
            precondition(saved.entries.count == 2 && saved.entries.allSatisfy { $0.active && $0.spending?.contribution != nil })
            precondition(saved.entries.filter { $0.spending?.pairedID != nil }.count == (overlap ? 2 : 1))
        }
    }

    private static func retryManualCategories(_ root: URL, engine: Engine) async throws {
        enum Arrival: CaseIterable { case manualOnly, manualFirst, tapFirst }
        let date = Day.date(today)!
        let merchant = "Zyxwv Qrst"
        let card = "apple-card"
        for source: String? in ["apple", "picked", nil, "guess"] {
            for order in Arrival.allCases {
                for remembered in [false, true] {
                    let phone = try Fixture(root, engine)
                    let writer = phone.launch()
                    try writer.wallet.save(Data(#"{"cards":[{"id":"apple-card"},{"id":"chase-freedom-unlimited"}]}"#.utf8))
                    _ = try await phone.store.prepare(today: today)
                    if remembered {
                        _ = try await writer.change(engine: engine, today: today) { draft in
                            draft.saved.storeKinds = [ApplePayLog.storeKey(merchant): "grocery.supermarket"]
                        }
                    }
                    let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
                    func tap() async { _ = await log.receive(merchant: merchant, amount: 12, card: "Apple Card") }
                    func row() throws -> PurchaseEntry {
                        let rows = try phone.store.read().saved.entries
                        precondition(rows.count == 1)
                        return rows[0]
                    }
                    let prefersSavedKind = source == "guess" && remembered && order != .manualOnly
                    let expectedKind = prefersSavedKind ? "grocery.supermarket" : "dining"
                    let expectedSource = prefersSavedKind ? "picked" : source
                    func verify(_ entry: PurchaseEntry) {
                        precondition(entry.active && entry.cardId == card && entry.kind == expectedKind && entry.kindFrom == expectedSource)
                        precondition(entry.kindSaid && entry.kinds != nil && entry.tap == (order != .manualOnly))
                        let tally = entry.spending?.contribution
                        precondition(tally?["kind"] == .string(expectedKind) && tally?["spentCents"] == .integer(1200))
                        precondition(tally?["skip"] == (expectedSource == "guess" ? .string("guess") : .null))
                    }
                    if order == .tapFirst {
                        await tap()
                        let original = try row()
                        precondition(remembered ? original.kindFrom == "picked" && original.kind == "grocery.supermarket" : original.state == .needsKind)
                    }
                    let manual = try await log.manual(id: UUID(), date: date, merchant: merchant, amount: 12,
                                                      card: card, kind: "dining", kindFrom: source)
                    if order == .manualFirst { await tap() }
                    if order != .manualOnly {
                        let rows = try phone.store.read().saved.entries
                        guard rows.count == 2, let pending = rows.first(where: { $0.state == .needsMatch }),
                              let other = rows.first(where: { $0.active }) else { throw SpendFailure.failed }
                        precondition(pending.id == manual.id ? order == .tapFirst : order == .manualFirst)
                        precondition(pending.matchIDs == [other.id])
                        try await log.resolve(pending, sameAs: other)
                    }
                    let first = try row()
                    verify(first)
                    try await log.undo(manual)
                    try await log.count(row(), on: card)
                    let restored = try row()
                    verify(restored)
                    precondition(restored.id == manual.id && restored.spending?.pairedID == first.spending?.pairedID)
                    guard let other = restored.kinds?.other else { throw SpendFailure.corrupt }
                    try await log.pickKind(restored, other.key)
                    let corrected = try row()
                    precondition(corrected.kind == other.key && corrected.kindFrom == "picked")
                    try await log.undo(corrected)
                    let totals = try phone.store.read().saved.spending?.totals
                    precondition(totals?["monthly"] == .array([]))
                }
            }
        }
    }

    private static func pairedValuation(_ root: URL, engine: Engine) async throws {
        for (card, name, merchant, amount, key, manualValue, tapValue) in [
            ("apple-card", "Apple Card", "Target", 100.0, "earnedCents", 100, 200),
            ("amex-gold", "Gold Card", "Uber", 20.0, "spentCents", 1000, 2000)
        ] {
            for tapFirst in [false, true] {
                let phone = try Fixture(root, engine)
                let writer = phone.launch()
                try writer.wallet.save(JSONSerialization.data(withJSONObject: ["cards": [["id": card]]]))
                let date = Day.date(today)!
                let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
                if tapFirst { _ = await log.receive(merchant: merchant, amount: amount, card: name) }
                let manual = try await log.manual(id: UUID(), date: date, merchant: merchant, amount: amount, card: card)
                precondition(manual.spending?.contribution?[key] == .integer(tapFirst ? tapValue : manualValue))
                if !tapFirst { _ = await log.receive(merchant: merchant, amount: amount, card: name) }
                let rows = try phone.store.read().saved.entries
                precondition(rows.count == 1 && rows[0].spending?.pairedID != nil)
                precondition(rows[0].spending?.contribution?[key] == .integer(tapValue))
                try await log.undo(manual)
                let totals = try phone.store.read().saved.spending?.totals
                precondition(totals?["monthly"] == .array([]))
            }
        }
    }

    private static func capacityCheck(_ root: URL, engine: Engine) async throws {
        let phone = try Fixture(root, engine)
        let writer = phone.launch()
        try writer.wallet.save(Data(#"{"cards":[{"id":"apple-card"}]}"#.utf8))
        _ = try await phone.store.prepare(today: today)
        let date = Day.date(today)!
        _ = try await writer.change(engine: engine, today: today) { draft in
            draft.saved.entries = (0..<ApplePayLog.kept).map { _ in
                var row = entry(today, state: .needsCard)
                row.cardId = nil
                row.spending = SpendEvidence(source: .tap, capturedDay: today, generation: 0, approximate: false)
                return row
            }
        }
        let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
        let tap = ApplePayLog.Tap(id: UUID(), date: date, merchant: "Target", amount: 20, abroad: false, card: "Apple Card")
        _ = try writer.enqueue(tap)
        await log.process()
        let queued = try writer.waiting()
        let full = try phone.store.read().saved
        precondition(log.atCapacity && queued.map(\.id) == [tap.id] && full.entries.count == ApplePayLog.kept && !full.contains(tap.id))
        try await log.notMine(full.entries[0])
        await log.process()
        let saved = try phone.store.read().saved
        let remaining = try writer.waiting()
        precondition(!log.atCapacity && remaining.isEmpty && saved.contains(tap.id) && saved.entries.count == ApplePayLog.kept)
    }

    private static func manualReceipts(_ root: URL, engine: Engine) async throws {
        precondition(RecordSheet.initialAmountText(10_000_000_000_000_000_000) == nil)
        precondition(RecordSheet.initialAmountText(.infinity) == nil)
        precondition(RecordSheet.initialAmountText(0.001) == nil)
        precondition(RecordSheet.initialAmountText(25) == "25")
        precondition(RecordSheet.initialAmountText(25.126) == "25.13")

        let phone = try Fixture(root, engine)
        let writer = phone.launch()
        let original = Data(#"{"cards":[{"id":"apple-card"},{"id":"chase-freedom-unlimited"}]}"#.utf8)
        try writer.wallet.save(original)
        let date = Day.date(today)!
        let id = UUID()
        let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in preconditionFailure("Manual save sent an alert") }
        func record() async throws -> PurchaseEntry {
            try await log.manual(id: id, date: date, merchant: "Target", amount: 25.126, card: "apple-card",
                                 query: "Target 80", whole: false)
        }
        writer.interrupt = { if $0 == .log && $1 { throw SpendFailure.failed } }
        try await rejects(.failed) { _ = try await record() }
        writer.interrupt = nil
        let row = try await record()
        await log.process()
        precondition(row.id == id && row.state == .nothing && row.canUndo && row.undo == nil)
        precondition(row.store == "Target" && row.merchant == "Target" && row.amount == 25.13 && row.routineNoCounter == true)
        precondition(row.spending?.contribution?["spentCents"] == .integer(2513))
        precondition(log.entries.count == 1 && log.lastLogged == nil && phone.mirrors == 0)
        try await log.undo(row)
        try await rejects(.conflict) { try await log.undo(row) }
        let after = try phone.store.read().saved
        let wallet = try writer.wallet.read()
        precondition(after.entries.first?.state == .undone && after.spending?.totals["monthly"] == .array([]))
        precondition(wallet == original)

        let expected: [(String, SpendValue)] = [("guess", .string("guess")), ("picked", .null), ("apple", .null)]
        for (source, skip) in expected {
            let place = try await log.manual(id: UUID(), date: date, merchant: "Zyxwv Qrst",
                                             amount: 30, card: "apple-card", kind: "dining", kindFrom: source)
            precondition(place.kindFrom == source && place.categoryEvidence != nil)
            precondition(place.spending?.contribution?["skip"] == skip)
        }
    }

    private static func checkoutMatches(_ root: URL, engine: Engine) async throws {
        let date = Day.date(today)!
        let cases: [(String, String, String?, Bool, Bool)] = [
            ("Target", "Target", nil, false, true),
            ("Target", "Target", "apple-pay", false, true),
            ("Target in app", "Target in app", nil, false, true),
            ("Target", "Target in app", nil, false, false),
            ("Target in store", "Target", nil, false, false),
            ("Target in store", "Target in app", nil, false, false),
            ("Target", "Target", nil, true, false),
            ("Target", "Target", "paypal", false, false)
        ]
        for (tapStore, query, payment, abroad, compatible) in cases {
            for tapFirst in [false, true] {
                let phone = try Fixture(root, engine)
                let writer = phone.launch()
                let online = query == "Target in app"
                let card = online ? "amex-blue-cash-everyday" : "apple-card"
                let name = online ? "Blue Cash Everyday" : "Apple Card"
                try writer.wallet.save(JSONSerialization.data(withJSONObject: ["cards": [["id": card]]]))
                let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
                let tap = ApplePayLog.Tap(id: UUID(), date: date, merchant: tapStore, amount: 20,
                                          abroad: false, card: name, capturedDay: today)
                if tapFirst {
                    _ = try writer.enqueue(tap)
                    await log.process()
                }
                let manual = try await log.manual(id: UUID(), date: date, merchant: "Target", amount: 20,
                                                  card: card, abroad: abroad, query: query,
                                                  whole: false, payment: payment)
                if !tapFirst {
                    if payment == "apple-pay" {
                        precondition(manual.spending?.contribution?["earnedCents"] == .integer(40))
                    }
                    _ = try writer.enqueue(tap)
                    await log.process()
                }
                let rows = try phone.store.read().saved.entries
                if compatible {
                    precondition(rows.count == 1 && rows.first?.spending?.pairedID == tap.id)
                } else {
                    let pending = rows.first { $0.state == .needsMatch }
                    precondition(rows.count == 2 && pending?.id == (tapFirst ? manual.id : tap.id))
                }
            }
        }
    }

    private static func checkoutChoices(_ root: URL, engine: Engine) async throws {
        let date = Day.date(today)!
        let card = "amex-blue-cash-everyday"
        for tapFirst in [false, true] {
            for choice in [SpendEvidence.Source.tap, .manual] {
                let phone = try Fixture(root, engine)
                let writer = phone.launch()
                try writer.wallet.save(JSONSerialization.data(withJSONObject: ["cards": [["id": card], ["id": "apple-card"]]]))
                let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
                let tap = ApplePayLog.Tap(id: UUID(), date: date, merchant: "Target in store", amount: 20,
                                          abroad: false, card: "Blue Cash Everyday", capturedDay: today)
                if tapFirst {
                    _ = try writer.enqueue(tap)
                    await log.process()
                }
                let manual = try await log.manual(id: UUID(), date: date, merchant: "Target", amount: 20,
                                                  card: card, query: "Target in app", whole: false)
                if !tapFirst { _ = try writer.enqueue(tap) }
                await log.process()
                let current = try phone.store.read().saved.entries
                guard current.count == 2,
                      let pending = current.first(where: { $0.state == .needsMatch }),
                      let first = current.first(where: { $0.active }),
                      pending.matchIDs == [first.id] else { throw SpendFailure.failed }
                try await rejects(.conflict) { try await log.resolve(pending, sameAs: first) }
                if tapFirst && choice == .manual {
                    writer.interrupt = { if $0 == .log && !$1 { throw SpendFailure.failed } }
                    try await rejects(.failed) { try await log.resolve(pending, sameAs: first, checkout: choice) }
                    writer.interrupt = nil
                    await log.process()
                } else {
                    try await log.resolve(pending, sameAs: first, checkout: choice)
                }
                let rows = try phone.store.read().saved.entries
                guard rows.count == 1, let joined = rows.first else { throw SpendFailure.failed }
                let online = choice == .manual
                precondition(joined.id == manual.id && joined.spending?.pairedID == tap.id)
                precondition(joined.channel == (online ? "online" : "in_store"))
                precondition(joined.spending?.contribution?["earnedCents"] == .integer(online ? 60 : 20))
                precondition((joined.undo?.contains("us-online-retail") == true) == online)
                try await log.undo(joined)
                try await rejects(.conflict) { try await log.undo(joined) }
                let saved = try phone.store.read().saved
                precondition(saved.spending?.totals["monthly"] == .array([]))
                try await log.count(saved.entries[0], on: "apple-card")
                let recounted = try phone.store.read().saved.entries[0]
                precondition(recounted.channel == joined.channel)
                precondition(recounted.spending?.contribution?["earnedCents"] == .integer(online ? 20 : 40))
            }
        }
    }

    private static func separateManualBookings(_ root: URL, engine: Engine) async throws {
        let cases: [(String, String, String, String, String?, Int)] = [
            ("Uber abroad", "Uber", "amex-gold", "Gold Card", nil, 2000),
            ("Uber", "Uber", "amex-gold", "Gold Card", nil, 1000),
            ("Target in app", "Target", "amex-blue-cash-everyday", "Blue Cash Everyday", "online", 2000),
            ("Target", "Target", "apple-card", "Apple Card", nil, 2000),
            ("Seasons 52", "Seasons 52", "apple-card", "Apple Card", nil, 2000),
            ("Hilton through Chase Travel", "Hilton through Chase Travel", "apple-card", "Apple Card", nil, 2000)
        ]
        for (query, store, card, name, channel, cents) in cases {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            try writer.wallet.save(JSONSerialization.data(withJSONObject: ["cards": [["id": card]]]))
            let date = Day.date("2026-11-30")!
            let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
            let tapStore = store == "Hilton through Chase Travel" ? "Marriott through Chase Travel" : "Shell"
            _ = await log.receive(merchant: tapStore, amount: 20, card: name)
            let receipt = try await log.manual(id: UUID(), date: date, merchant: store, amount: 20, card: card,
                                               query: query, whole: store == "Seasons 52",
                                               payment: query == "Target" ? "apple-pay" : nil)
            precondition(receipt.state == .needsMatch && receipt.matchIDs?.count == 1)
            let relaunched = ApplePayLog(writer: phone.launch(), clock: { Day.date(today)! }) { _, _ in true }
            await relaunched.process()
            guard let pending = relaunched.entries.first(where: { $0.id == receipt.id }) else { throw SpendFailure.failed }
            precondition(pending.store == store && pending.merchant == store && pending.merchantId != nil)
            precondition(pending.abroad == (query == "Uber abroad") && pending.channel == channel)
            if query == "Target" { precondition(pending.payment == "apple-pay") }
            try await relaunched.resolve(pending, sameAs: nil)
            let rows = try phone.store.read().saved.entries
            guard let row = rows.first(where: { $0.id == receipt.id }) else { throw SpendFailure.failed }
            precondition(rows.count == 2 && row.active && row.spending?.pairedID == nil)
            precondition(row.store == store && row.merchantId == pending.merchantId && row.channel == channel)
            precondition(row.spending?.contribution?["spentCents"] == .integer(cents))
            precondition(row.spending?.contribution?["day"] == .string("2026-11-30") && row.valuedDay == today)
            precondition(row.state == (query == "Uber" || channel == "online" ? .recorded : .nothing))
            if query == "Uber" { precondition(row.undo?.contains("2026-12") == true) }
            if query == "Target" { precondition(row.spending?.contribution?["earnedCents"] == .integer(40)) }
            try await relaunched.undo(row)
            let undone = try phone.store.read().saved.entries
            precondition(undone.filter { $0.active }.count == 1 && undone.contains { $0.id == receipt.id && $0.state == .undone })
        }
    }

    private static func manualReviewReceipts(_ root: URL, engine: Engine) async throws {
        for (same, restore) in [(true, false), (false, false), (false, true)] {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            try writer.wallet.save(Data(#"{"cards":[{"id":"apple-card"}]}"#.utf8))
            let date = Day.date(today)!
            let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in true }
            _ = await log.receive(merchant: "Target", amount: 20, card: "Apple Card")
            _ = await log.receive(merchant: "Target", amount: 20, card: "Apple Card")
            let pending = try await log.manual(id: UUID(), date: date, merchant: "Target", amount: 20, card: "apple-card")
            await log.process()
            precondition(pending.state == .needsMatch && pending.matchIDs?.count == 2)
            precondition(log.reviewedReceipt(pending) == nil)
            precondition(RecordSheet.displayReceipt(pending, in: log) == pending)
            guard let first = log.entries.first(where: { pending.matchIDs?.contains($0.id) == true }) else {
                throw SpendFailure.conflict
            }
            try await log.resolve(pending, sameAs: same ? first : nil)
            guard let resolved = log.reviewedReceipt(pending) else { throw SpendFailure.conflict }
            precondition(RecordSheet.displayReceipt(pending, in: log) == resolved)
            precondition(resolved.id == pending.id && resolved.state == .nothing && resolved.canUndo)
            precondition(resolved.spending?.pairedID == (same ? first.id : nil))
            let rowCount = log.entries.count
            precondition(rowCount == (same ? 2 : 3))
            if restore {
                try await phone.restore(writer, equal: true)
                await log.process()
                precondition(log.reviewedReceipt(pending) == nil)
                precondition(RecordSheet.displayReceipt(pending, in: log) == nil)
                try await rejects(.conflict) { try await log.undo(resolved) }
                continue
            }
            try await log.undo(resolved)
            await log.process()
            precondition(log.reviewedReceipt(pending) == nil)
            guard let displayed = RecordSheet.displayReceipt(pending, in: log) else { throw SpendFailure.conflict }
            precondition(displayed.state == .undone && !displayed.canUndo)
            try await rejects(.conflict) { try await log.undo(resolved) }
            try await log.count(displayed, on: "apple-card")
            await log.process()
            precondition(RecordSheet.displayReceipt(pending, in: log) == nil)
        }
    }

    private static func pairingChecks(_ root: URL, engine: Engine) async throws {
        let card = "chase-sapphire-preferred"
        let date = Day.date(today)!
        for mode in ["manual first", "tap first", "assigned", "outside", "multiple", "separate", "conflict", "correct", "count", "guessed", "stale"] {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            let wallet = Data(#"{"cards":[{"id":"chase-sapphire-preferred","bonus":{"opened":"2026-11-01","spent":200}},{"id":"apple-card"}]}"#.utf8)
            try writer.wallet.save(wallet)
            var notices = 0
            let log = ApplePayLog(writer: writer, clock: { date }) { _, _ in notices += 1; return true }
            let earlier = date.addingTimeInterval(mode == "outside" ? -7201 : -7200)
            let tap = ApplePayLog.Tap(id: UUID(), date: date, merchant: mode == "correct" ? "Zyxwv Qrst" : mode == "guessed" ? "Joe’s Bar & Grill" : "Target",
                                      amount: 20, abroad: false, card: ["assigned", "count"].contains(mode) ? "Fixture" : "Sapphire Preferred",
                                      capturedDay: today)
            let manualID = UUID()
            func manual(_ id: UUID) async throws -> PurchaseEntry {
                try await log.manual(id: id, date: earlier, merchant: mode == "conflict" ? "Starbucks" : "Target",
                                     amount: 20, card: card)
            }
            func saved() throws -> ApplePayLog.Saved { try phone.store.read().saved }
            func progress() throws -> Int? {
                let object = try JSONSerialization.jsonObject(with: writer.wallet.read()!) as? NSDictionary
                let row = (object?["cards"] as? [NSDictionary])?.first
                return (row?["bonus"] as? NSDictionary)?["spent"] as? Int
            }
            let tapFirst = ["tap first", "correct", "assigned"].contains(mode)
            var receipt: PurchaseEntry?
            if !tapFirst { receipt = try await manual(manualID) }
            if ["multiple", "separate", "guessed", "stale"].contains(mode) { _ = try await manual(UUID()) }
            let baselineNotices = notices
            _ = try writer.enqueue(tap)
            if mode == "manual first" {
                writer.interrupt = { if $0 == .acknowledge && !$1 { throw SpendFailure.failed } }
            }
            await log.process()
            writer.interrupt = nil
            await log.process()
            if tapFirst { _ = try await manual(manualID) }
            if mode == "correct" {
                let rows = try saved().entries
                guard let pending = rows.first(where: { $0.id == manualID }),
                      let unknown = rows.first(where: { $0.id == tap.id }) else { throw SpendFailure.failed }
                precondition(pending.state == .needsMatch && pending.matchIDs == [tap.id])
                try await log.resolve(pending, sameAs: unknown)
            }
            if mode == "assigned" {
                let unassigned = try saved().entries.first { $0.id == tap.id }!
                try await log.assign(unassigned, to: card)
            }
            if mode == "outside" {
                let count = try saved().entries.count
                let spent = try progress()
                precondition(count == 2 && spent == 240)
                continue
            }
            if mode == "count" {
                let row = try saved().entries.first { $0.id == tap.id }!
                try await log.notMine(row)
                let ignored = try saved().entries.first { $0.id == tap.id }!
                try await log.count(ignored, on: card)
            }
            if ["multiple", "separate", "conflict", "guessed", "stale"].contains(mode) {
                let rows = try saved().entries
                let pending = rows.first { $0.id == tap.id }!
                let spent = try progress()
                precondition(pending.state == .needsMatch && pending.undo == nil && pending.spending?.contribution == nil)
                precondition(pending.matchIDs?.count == rows.count - 1 && spent == 200 + (rows.count - 1) * 20)
                if mode == "stale" {
                    try await writer.access { before in
                        _ = try await writer.saveEdit(Data(#"{"cards":[{"id":"apple-card"}]}"#.utf8), over: before, engine: engine)
                    }
                    try await writer.access { before in _ = try await writer.saveEdit(wallet, over: before, engine: engine) }
                    await log.process()
                    let retired = log.entries.first { $0.id == tap.id }!
                    precondition(retired.state == .undone && retired.invalidated == true && !retired.needsTap)
                    try await rejects(.conflict) { try await log.resolve(pending, sameAs: nil) }
                    continue
                }
                if mode == "separate" || mode == "guessed" {
                    try await log.resolve(pending, sameAs: nil)
                    let count = try saved().entries.count
                    let spent = try progress()
                    precondition(count == 3 && spent == 260)
                    if mode == "guessed" {
                        let guessed = try saved().entries.first { $0.id == tap.id }!
                        precondition(guessed.kindFrom == "guess" && guessed.kinds != nil)
                    }
                    continue
                }
                try await log.resolve(pending, sameAs: rows.first { $0.id == manualID }!)
            }
            if !["assigned", "correct", "count"].contains(mode) { precondition(notices == baselineNotices) }
            _ = try writer.enqueue(tap)
            await log.process()
            _ = try await manual(manualID)
            let final = try saved()
            let joined = final.entries.first { $0.id == manualID }!
            let spent = try progress()
            guard case .array(let months) = final.spending?.totals["monthly"] else { throw SpendFailure.corrupt }
            let totalCount = months.reduce(0) { sum, bucket in
                guard case .object(let row) = bucket, case .integer(let count) = row["count"] else { return Int.min }
                return sum + count
            }
            precondition(totalCount == final.entries.count)
            let waiting = try writer.waiting()
            precondition(waiting.isEmpty && spent == 200 + final.entries.count * 20)
            precondition(joined.spending?.pairedID == tap.id && joined.spending?.capturedDay == today)
            precondition(joined.spending?.contribution?["day"] == .string(today))
            precondition(joined.store == (mode == "conflict" ? "Starbucks" : "Target"))
            precondition(final.entries.count == (mode == "multiple" ? 2 : 1))
            try await rejects(.conflict) { _ = try await manual(tap.id) }
            try await rejects(.conflict) {
                _ = try await log.manual(id: manualID, date: earlier, merchant: "Starbucks", amount: 21, card: card)
            }
            var collision = ApplePayLog.Tap(id: tap.id, date: tap.date, merchant: tap.merchant, amount: 30,
                                            abroad: tap.abroad, card: tap.card, capturedDay: today)
            collision.generation = 0
            _ = try writer.enqueue(collision)
            do {
                _ = try await writer.change(engine: engine, today: today, intake: collision) { _ in preconditionFailure() }
                preconditionFailure("Expected mismatched input")
            } catch PurchaseCommit.IntakeCollision.mismatched { }
            let unrelated = ApplePayLog.Tap(id: UUID(), date: date, merchant: "Target", amount: 13, abroad: false, card: "Apple Card")
            _ = try writer.enqueue(unrelated)
            await log.process()
            let left = try writer.waiting()
            let processed = try saved()
            precondition(left == [collision] && processed.contains(unrelated.id))
            try await log.undo(receipt ?? joined)
            try await rejects(.conflict) { try await log.undo(joined) }
            let undone = try saved()
            let after = try progress()
            precondition(after == spent! - 20 && undone.entries.first { $0.id == manualID }?.spending?.contribution == nil)
        }
    }

    private static func tapChecks(_ root: URL, engine: Engine) async throws {
        let phone = try Fixture(root, engine)
        let writer = phone.launch()
        let cards = Data(#"{"cards":[{"id":"apple-card"},{"id":"amex-gold"},{"id":"chase-sapphire-preferred","bonus":{"opened":"2026-11-01","spent":200}}]}"#.utf8)
        try writer.wallet.save(cards)
        var day = "2026-11-30"
        var alerts: [UUID] = []
        let log = ApplePayLog(writer: writer, clock: { Day.date(day)! }) { id, _ in
            alerts.append(id)
            return true
        }
        func saved() throws -> ApplePayLog.Saved { try phone.store.read().saved }
        func newest() throws -> PurchaseEntry {
            guard let row = try saved().entries.first else { throw SpendFailure.failed }
            return row
        }
        func enqueue(_ merchant: String, _ card: String, capture: String = today, amount: Double? = 20) throws -> ApplePayLog.Tap {
            let tap = ApplePayLog.Tap(id: UUID(), date: Day.date(capture)!, merchant: merchant, amount: amount,
                                       abroad: false, card: card, capturedDay: capture)
            _ = try writer.enqueue(tap)
            return tap
        }
        func bonus() throws -> Int? {
            let data = try writer.wallet.read()!
            let wallet = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            let rows = wallet?["cards"] as? [[String: Any]]
            return (rows?.last?["bonus"] as? [String: Any])?["spent"] as? Int
        }

        try FileManager.default.createDirectory(at: writer.files.url(.waiting), withIntermediateDirectories: false)
        let refusal = await log.receive(merchant: "Target", amount: 10, card: "Apple Card")
        precondition(refusal == "Couldn't save this purchase.")
        try FileManager.default.removeItem(at: writer.files.url(.waiting))

        let first = try enqueue("Target", "Apple Card")
        await log.process()
        let deferred = try writer.waiting()
        let untouched = try writer.wallet.read()
        precondition(deferred.first?.capturedDay == today && deferred.first?.generation == 0 && untouched == cards)
        day = today
        writer.interrupt = { if $0 == .acknowledge && !$1 { throw SpendFailure.failed } }
        await log.process()
        writer.interrupt = nil
        await log.process()
        _ = try writer.enqueue(first)
        await log.process()
        let initial = try saved()
        let counted = try newest()
        precondition(counted.id == first.id && counted.state == .nothing && counted.spending?.capturedDay == today)
        precondition(initial.entries.count == 1 && counted.spending?.contribution?["spentCents"] == .integer(2000))
        try await log.undo(counted)
        try await rejects(.conflict) { try await log.undo(counted) }
        let undone = try newest()
        precondition(undone.state == .undone && undone.reversedWallet == false && undone.spending?.contribution == nil)
        try await log.count(undone, on: "apple-card")
        try await rejects(.conflict) { try await log.undo(counted) }
        let replayed = try saved()
        precondition(replayed.spending == initial.spending)
        try await log.undo(newest())

        _ = try enqueue("Zyxwv Qrst", "Fixture")
        _ = try enqueue("Zyxwv Qrst", "Sapphire Preferred")
        _ = try enqueue("Zyxwv Qrst", "Apple Card")
        await log.process()
        let questions = try saved().entries.prefix(3)
        precondition(questions.map(\.state) == [.needsKind, .needsKind, .needsCard])
        precondition(questions.first?.undo == nil && questions[1].undo != nil)
        precondition(questions.first?.spending?.contribution?["kind"] == .string("unknown"))
        precondition(questions[2].spending?.contribution == nil)
        do {
            try await log.assign(questions[2], to: "missing-card")
            preconditionFailure("Assigned to a removed card")
        } catch ApplePayLog.Refusal.engine {}
        try await log.assign(questions[2], to: "amex-gold")
        try await rejects(.conflict) { try await log.assign(questions[2], to: "apple-card") }
        let assigned = try saved()
        let before = try writer.wallet.read()
        writer.interrupt = { if $0 == .journal && !$1 { throw SpendFailure.failed } }
        try await rejects(.failed) { try await log.pickKind(questions[0], "grocery.supermarket") }
        writer.interrupt = nil
        let intact = try saved()
        let same = try writer.wallet.read()
        precondition(intact.entries == assigned.entries && before == same)
        try await log.pickKind(questions[0], "grocery.supermarket")
        let corrected = try saved().entries.prefix(3)
        let progress = try bonus()
        precondition(progress == 220 && corrected.map(\.id) == questions.map(\.id))
        precondition(corrected.map(\.sequence) == questions.map(\.sequence) && Set(corrected.compactMap(\.sequence)).count == 3)
        precondition(corrected.allSatisfy { $0.spending?.contribution?["kind"] == .string("grocery.supermarket") })
        precondition(alerts.count == 2)
        try await rejects(.conflict) { try await log.undo(questions[1]) }
        for row in corrected { try await log.undo(row) }
        let emptied = try saved()
        let reversed = try bonus()
        precondition(reversed == 200 && emptied.spending?.totals["monthly"] == .array([]))

        _ = try enqueue("Zyxwv Third", "Sapphire Preferred")
        await log.process()
        try await log.undo(newest())
        let provisional = try bonus()
        precondition(provisional == 200)
        _ = try enqueue("Joe’s Bar & Grill", "Gold Card")
        _ = try enqueue("", "Gold Card")
        _ = try enqueue("Target", "Gold Card", amount: nil)
        _ = try enqueue("Target", "Other fixture")
        await log.process()
        try await log.notMine(newest())
        let inactive = try saved().entries.prefix(4)
        precondition(inactive.map(\.state) == [.notMine, .failed, .failed, .recorded])
        precondition(inactive.prefix(3).allSatisfy { $0.spending?.contribution == nil })
        precondition(inactive.last?.kindFrom == "guess")
        try await log.count(inactive[0], on: "apple-card")
        try await log.count(newest(), on: "amex-gold")

        day = "2027-01-01"
        let delayed = try enqueue("Whole Foods", "Gold Card", capture: "2026-12-31")
        await log.process()
        let year = try newest()
        precondition(year.id == delayed.id && year.valuedDay == day && year.spending?.capturedDay == "2026-12-31")
        precondition(year.undo?.contains("2027") == true)
        day = "2029-01-01"
        await log.process()
        let expired = try newest()
        precondition(expired.spending?.contribution == nil)
        try await log.undo(expired)
    }

    private static func attributionChecks(_ root: URL, engine: Engine) async throws {
        enum Edit: CaseIterable { case unrelated, removed, bonus, restore, cleared }
        for edit in Edit.allCases {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            try writer.wallet.save(Data(#"{"cards":[{"id":"chase-sapphire-preferred","bonus":{"opened":"2026-11-01","spent":200}}]}"#.utf8))
            let log = ApplePayLog(writer: writer, clock: { Day.date(today)! }) { _, _ in true }
            _ = await log.receive(merchant: "Zyxwv Qrst", amount: 20, card: "Sapphire Preferred")
            let snapshot = try phone.store.read()
            let original = snapshot.saved.entries[0]
            precondition(original.undo != nil && original.state == .needsKind)
            let booked = try writer.wallet.read()!
            func update(_ wallet: Data?) async throws {
                try await writer.access { _ = try await writer.saveEdit(wallet, over: $0, engine: engine) }
            }
            switch edit {
            case .removed:
                try await update(nil)
                try await update(booked)
            case .bonus:
                let changed = String(decoding: booked, as: UTF8.self).replacingOccurrences(of: "2026-11-01", with: "2026-11-02")
                try await update(Data(changed.utf8))
                try await update(booked)
            case .restore:
                try await phone.restore(writer, equal: true)
            case .cleared:
                var reset = snapshot.saved
                reset.spending?.totals["generation"] = .integer(1)
                reset.spending?.totals["clearedAtMs"] = .integer(Int(original.date.timeIntervalSince1970 * 1000))
                reset.spending?.totals["monthly"] = .array([])
                reset.spending?.totals["daily"] = .array([])
                reset.entries[0].spending?.contribution = nil
                _ = try await phone.store.save(reset, over: snapshot, today: today)
            case .unrelated:
                var wallet = try JSONSerialization.jsonObject(with: booked) as! [String: Any]
                var cards = wallet["cards"] as! [[String: Any]]
                cards.append(["id": "apple-card"])
                wallet["cards"] = cards
                try await update(JSONSerialization.data(withJSONObject: wallet))
            }
            let current = try phone.store.read().saved.entries[0]
            if edit == .unrelated || edit == .cleared {
                if edit == .cleared {
                    await log.process()
                    precondition(!log.canEdit(current) && log.canUndo(current))
                    try await rejects(.conflict) { try await log.pickKind(current, "dining") }
                }
                try await log.undo(current)
                let wallet = try JSONSerialization.jsonObject(with: writer.wallet.read()!) as! [String: Any]
                let cards = wallet["cards"] as! [[String: Any]]
                precondition((cards.first?["bonus"] as? [String: Any])?["spent"] as? Int == 200)
                precondition(cards.count == (edit == .unrelated ? 2 : 1))
                let after = try phone.store.read().saved
                precondition(after.spending?.totals["monthly"] == .array([]))
                if edit == .cleared {
                    try await rejects(.conflict) { try await log.count(after.entries[0], on: "chase-sapphire-preferred") }
                }
            } else {
                try await rejects(.conflict) { try await log.undo(original) }
                try await rejects(.conflict) { try await log.undo(current) }
                try await rejects(.conflict) { try await log.pickKind(current, "dining") }
                let unchanged = try writer.wallet.read()
                precondition(unchanged == booked)
            }
        }

        let phone = try Fixture(root, engine)
        let writer = phone.launch()
        try writer.wallet.save(Data(#"{"cards":[{"id":"amex-blue-cash-everyday"},{"id":"amex-gold"},{"id":"amex-platinum"}]}"#.utf8))
        let log = ApplePayLog(writer: writer, clock: { Day.date(today)! }) { _, _ in true }
        _ = await log.receive(merchant: "Uber", amount: 50, card: "Blue Cash Everyday")
        _ = await log.receive(merchant: "Walmart+", amount: 12.95, card: "Platinum Card")
        let entries = try phone.store.read().saved.entries
        precondition(entries[0].undo?.contains("walmart") == true && entries[1].undo?.contains("uber-cash") == true)
        try await log.undo(entries[1])
        try await log.undo(entries[0])
        let wallet = try JSONSerialization.jsonObject(with: writer.wallet.read()!) as! [String: Any]
        let cards = wallet["cards"] as! [[String: Any]]
        for owner in cards.dropFirst() {
            let usage = owner["credit_usage"] as? [String: [String: Any]]
            precondition(usage?["uber-cash"]?["used"] as? Int == 0)
        }
        precondition((cards.last?["enrolled"] as? [String])?.isEmpty == true)
        let final = try phone.store.read().saved
        precondition(final.spending?.totals["monthly"] == .array([]))
    }

    private static func staleActions(_ root: URL, engine: Engine) async throws {
        for restore in [false, true] {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            let wallet = Data(#"{"cards":[{"id":"amex-gold"},{"id":"apple-card"}]}"#.utf8)
            try writer.wallet.save(wallet)
            let log = ApplePayLog(writer: writer, clock: { Day.date(today)! }) { _, _ in true }
            _ = await log.receive(merchant: "Zyxwv Qrst", amount: 20, card: "Gold Card")
            let first = try phone.store.read().saved.entries[0]
            precondition(first.state == .needsKind && first.undo == nil && first.canUndo)
            if restore {
                try await phone.restore(writer, equal: true)
            } else {
                try await writer.access { _ = try await writer.saveEdit(nil, over: $0, engine: engine) }
                try await writer.access { _ = try await writer.saveEdit(wallet, over: $0, engine: engine) }
            }
            _ = await log.receive(merchant: "Zyxwv Qrst", amount: 30, card: "Gold Card")
            let rows = try phone.store.read().saved.entries
            await log.process()
            precondition(log.canEdit(rows[0]) && !log.canEdit(rows[1]) && log.canUndo(rows[1]))
            try await rejects(.conflict) { try await log.pickKind(first, "grocery.supermarket") }
            try await rejects(.conflict) { try await log.pickKind(rows[1], "grocery.supermarket") }
            try await log.pickKind(rows[0], "grocery.supermarket")
            let classified = try phone.store.read().saved.entries
            precondition(classified[0].state == .recorded && classified[1] == rows[1])
            let booked = try writer.wallet.read()
            try await log.undo(rows[1])
            let after = try writer.wallet.read()
            let undone = try phone.store.read().saved.entries[1]
            precondition(booked == after && undone.state == .undone && undone.spending?.contribution == nil)
            try await rejects(.conflict) { try await log.count(undone, on: "amex-gold") }
        }

        let phone = try Fixture(root, engine)
        let writer = phone.launch()
        try writer.wallet.save(Data(#"{"cards":[{"id":"apple-card"}]}"#.utf8))
        let log = ApplePayLog(writer: writer, clock: { Day.date(today)! }) { _, _ in true }
        _ = await log.receive(merchant: "Target", amount: 20, card: "Fixture")
        let snapshot = try phone.store.read()
        var reset = snapshot.saved
        reset.spending?.totals["generation"] = .integer(1)
        reset.spending?.totals["clearedAtMs"] = .integer(Int(Day.date(today)!.timeIntervalSince1970 * 1000))
        _ = try await phone.store.save(reset, over: snapshot, today: today)
        let again = ApplePayLog(writer: writer, clock: { Day.date(today)!.addingTimeInterval(10) }) { _, _ in true }
        _ = await again.receive(merchant: "Target", amount: 20, card: "Fixture")
        let pending = try phone.store.read().saved.entries
        precondition(pending.count == 2 && pending.allSatisfy { $0.state == .needsCard })
        try await rejects(.conflict) { try await again.notMine(pending[1]) }
        try await rejects(.conflict) { try await again.assign(pending[1], to: "apple-card") }
        try await again.notMine(pending[0])
        let result = try phone.store.read().saved.entries
        precondition(result[0].state == .notMine && result[1] == pending[1])
    }

    private static func bonusCrossing(_ root: URL, engine: Engine) async throws {
        for amount in [50, 100, 160] {
            let phone = try Fixture(root, engine)
            let writer = phone.launch()
            try writer.wallet.save(Data(#"{"cards":[{"id":"chase-sapphire-preferred","bonus":{"opened":"2026-11-01","spent":4900,"spend":5000}}]}"#.utf8))
            let log = ApplePayLog(writer: writer, clock: { Day.date(today)! }) { _, _ in true }
            _ = await log.receive(merchant: "Zyxwv Qrst", amount: 60, card: "Sapphire Preferred")
            _ = await log.receive(merchant: "Target", amount: Double(amount), card: "Sapphire Preferred")
            let original = try phone.store.read()
            let before = try writer.wallet.read()
            do {
                try await log.undo(original.saved.entries[1])
                let wallet = try JSONSerialization.jsonObject(with: writer.wallet.read()!) as! [String: Any]
                let cards = wallet["cards"] as! [[String: Any]]
                let bonus = cards[0]["bonus"] as! [String: Any]
                precondition(bonus["spent"] as? Int == 4900 + amount)
                precondition((bonus["met"] != nil) == (amount >= 100))
            } catch SpendFailure.conflict {
                let after = try writer.wallet.read()
                let saved = try phone.store.read()
                precondition(amount == 50 && before == after && saved.bytes == original.bytes)
            }
        }
    }

    private static func travel(_ root: URL, engine: Engine) async throws {
        let source = try Fixture(root, engine)
        try source.store.files.replace(.log, with: JSONEncoder().encode(ApplePayLog.Saved(entries: [entry(today)])))
        let migrated = try await source.store.prepare(today: today)
        let evidence = migrated.saved.entries[0].spending!
        for clear in [false, true] {
            let phone = try Fixture(root, engine)
            let initial = try await phone.store.prepare(today: "2026-11-30")
            let writer = phone.launch()
            _ = try writer.enqueue(phone.tap)
            try await phone.book(writer, walletChanges: true, day: "2026-11-30", evidence: evidence)
            let waiting = try writer.waiting()
            let before = try writer.wallet.read()
            precondition(waiting.first?.capturedDay == today && before == phone.before && phone.alerts == 0)
            if clear {
                var reset = initial.saved
                reset.spending?.totals["generation"] = .integer(1)
                reset.spending?.totals["clearedAtMs"] = .integer(Int(phone.tap.date.timeIntervalSince1970 * 1000))
                _ = try await phone.store.save(reset, over: initial, today: today)
            }
            let again = phone.launch()
            try await phone.book(again, walletChanges: true, evidence: evidence)
            try await phone.book(again, walletChanges: true, evidence: evidence)
            let saved = try await phone.store.prepare(today: today).saved
            let wallet = try again.wallet.read()
            let count = try again.waiting().count
            precondition(wallet == (clear ? phone.before : phone.after) && count == 0)
            precondition(phone.alerts == (clear ? 0 : 1))
            precondition(saved.entries.first?.spending?.capturedDay == (clear ? nil : today))
            precondition(saved.spending?.totals["monthly"] == (clear ? .array([]) : migrated.saved.spending?.totals["monthly"]))
        }
    }
}
#endif
