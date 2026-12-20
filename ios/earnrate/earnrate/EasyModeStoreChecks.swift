#if DEBUG
import Foundation

// `-EarnrateEasyChecks YES`: Easy mode's saved rules through restart, lock,
// damage, a newer format, an interrupted save and a save or delete that
// fails, in a folder of its own; then the engine's answers decoded as the
// app decodes them, with the cold and warm search times printed.
enum EasyModeStoreChecks {
    private static let today = "2026-12-17"
    private static let mapping = EasyMapping(
        defaultId: "citi-double-cash",
        exception: .init(cardId: "amex-blue-cash-preferred", keys: ["category:grocery.supermarket"]))

    private enum Injected: Error { case failure }

    private static func checkAttributes(_ file: EasyModeFile) throws {
        let excluded = try file.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        precondition(excluded == true, "easy-mode.json is in backups")
        #if !targetEnvironment(simulator)
        let protection = try file.url.resourceValues(forKeys: [.fileProtectionKey]).fileProtection
        precondition(protection == .complete, "easy-mode.json isn't fully protected")
        #endif
    }

    static func run(_ engine: Engine) async throws {
        try await store()
        try await replacements(engine)
        try await answers(engine)
        try await widgetFixtures(engine)
    }

    @MainActor private static func store() async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        var unlocked = true
        var file = EasyModeFile(directory: root)
        let store = EasyModeStore(file: file, unlocked: { unlocked })

        store.load()
        precondition(store.state == .off && store.choice == nil)

        try store.turnOn(mapping, today: today)
        precondition(store.choice?.mapping == mapping)
        try checkAttributes(file)
        let kept = try Data(contentsOf: file.url)
        let object = try JSONSerialization.jsonObject(with: kept) as? [String: Any]
        precondition(object.map { Set($0.keys) } == ["format", "defaultId", "exception", "saved"],
                     "easy-mode.json holds more than its rules")

        let restarted = EasyModeStore(file: file, unlocked: { unlocked })
        restarted.load()
        precondition(restarted.choice?.mapping == mapping, "a restart lost the rules")

        unlocked = false
        restarted.load()
        precondition(restarted.state == .locked && restarted.choice == nil, "a locked file read as something else")
        unlocked = true
        restarted.load()
        precondition(restarted.choice?.mapping == mapping, "unlocking didn't bring the rules back")

        // A save cut short before its rename leaves the last rules in place.
        try Data("{".utf8).write(to: file.temporary)
        restarted.load()
        precondition(restarted.choice?.mapping == mapping && !manager.fileExists(atPath: file.temporary.path))

        let newer = Data(#"{"format":2,"defaultId":"citi-double-cash","saved":"2026-12-17"}"#.utf8)
        try newer.write(to: file.url)
        restarted.load()
        precondition(restarted.state == .unreadable && restarted.choice == nil, "a newer file read as rules")
        let unread = try Data(contentsOf: file.url)
        precondition(unread == newer, "reading a newer file changed it")

        for bad in ["{\"format\":1,\"defaultId\":",
                    #"{"format":1,"defaultId":"","saved":"2026-12-17"}"#,
                    #"{"format":1,"defaultId":"a","saved":"later"}"#,
                    #"{"format":1,"defaultId":"a","exception":{"cardId":"a","keys":["category:gas"]},"saved":"2026-12-17"}"#,
                    #"{"format":1,"defaultId":"a","exception":{"cardId":"b","keys":[]},"saved":"2026-12-17"}"#] {
            try Data(bad.utf8).write(to: file.url)
            restarted.load()
            precondition(restarted.state == .unreadable, "accepted \(bad)")
        }

        try restarted.turnOn(mapping, today: today)
        let expected = try Data(contentsOf: file.url)
        let before = restarted.revision

        file.beforeReplace = { throw Injected.failure }
        let failing = EasyModeStore(file: file, unlocked: { true })
        failing.load()
        do {
            try failing.turnOn(EasyMapping(defaultId: "amex-blue-cash-preferred"), today: today)
            preconditionFailure("a failed save reported success")
        } catch EasyFailure.failed {}
        precondition(failing.choice?.mapping == mapping, "a failed save changed the rules in memory")
        let left = try Data(contentsOf: file.url)
        precondition(left == expected, "a failed save changed the file")
        precondition(!manager.fileExists(atPath: file.temporary.path))

        file.beforeReplace = nil
        file.beforeRemove = { throw Injected.failure }
        let stuck = EasyModeStore(file: file, unlocked: { true })
        stuck.load()
        do {
            try stuck.reset(notice: "gone")
            preconditionFailure("a failed delete reported success")
        } catch EasyFailure.failed {}
        precondition(stuck.choice?.mapping == mapping && stuck.notice == nil && manager.fileExists(atPath: file.url.path))

        try restarted.reset(notice: "Your saved rules are unavailable for this wallet.")
        precondition(restarted.state == .off && restarted.revision > before && restarted.notice != nil)
        precondition(!manager.fileExists(atPath: file.url.path))
        try restarted.reset(notice: "again")
        precondition(restarted.notice == "Your saved rules are unavailable for this wallet.", "resetting nothing spoke")
        try restarted.turnOn(mapping, today: today)
        precondition(restarted.notice == nil)
        try restarted.turnOff()
        restarted.load()
        precondition(restarted.state == .off)

        // A wallet emptied before the app could check the rules clears them on load.
        try restarted.turnOn(mapping, today: today)
        let emptied = EasyModeStore(file: EasyModeFile(directory: root), unlocked: { true })
        emptied.load(hasCards: false)
        precondition(emptied.state == .off && !manager.fileExists(atPath: file.url.path), "an emptied wallet kept the rules")

        // A wallet replaced before the rules were read still clears them.
        try restarted.turnOn(mapping, today: today)
        let unloaded = EasyModeStore(file: EasyModeFile(directory: root), unlocked: { true })
        try unloaded.reset(notice: nil)
        precondition(!manager.fileExists(atPath: file.url.path), "a reset before load kept the rules")
        unloaded.load()
        precondition(unloaded.state == .off)
    }

    // A replacing wallet write clears the rules only once it commits; one cut
    // short recovers at the next launch to whichever side it reached.
    @MainActor private static func replacements(_ engine: Engine) async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        let old = Data(#"{"cards":[{"id":"citi-double-cash"},{"id":"amex-blue-cash-preferred"}]}"#.utf8)
        let new = Data(#"{"cards":[{"id":"amex-gold"}]}"#.utf8)

        func run(_ wallet: Data, replaces: Bool = true, cut: PurchaseCommit.Step? = nil) async throws -> (kept: Bool, wallet: Data?) {
            let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
            let file = EasyModeFile(directory: folder)
            try WalletFile(directory: folder).save(old)
            let rules = EasyModeStore(file: file, unlocked: { true })
            try rules.turnOn(mapping, today: today)
            func launch() -> PurchaseCommit {
                PurchaseCommit(files: SpendFiles(directory: folder), unlocked: { true },
                               settings: { .init(spending: [:], bills: [], against: nil) },
                               apply: { _ in }, publish: { _, _ in },
                               replaced: { try rules.reset(notice: nil) })
            }
            let writer = launch()
            if let cut { writer.interrupt = { if $0 == cut && !$1 { throw Injected.failure } } }
            do {
                _ = try await writer.change(engine: engine, today: today) { draft in
                    draft.wallet = wallet
                    draft.replaces = replaces
                }
                precondition(cut == nil, "a cut-short replacement reported success")
            } catch Injected.failure {}
            if cut == .wallet { precondition(rules.choice != nil, "a failed replacement turned the rules off") }
            let again = launch()
            try await again.access { _ in }
            let kept = manager.fileExists(atPath: file.url.path)
            precondition(kept == (rules.choice != nil))
            return (kept, try again.wallet.read())
        }

        var result = try await run(new, cut: .wallet)
        precondition(result.kept && result.wallet == old, "a failed replacement lost the rules")
        result = try await run(new, cut: .log)
        precondition(!result.kept && result.wallet == new, "a replacement recovered after its write kept the rules")
        result = try await run(new, cut: .cleanup)
        precondition(!result.kept && result.wallet == new)
        result = try await run(new)
        precondition(!result.kept && result.wallet == new, "a replacement kept the rules")
        result = try await run(old)
        precondition(!result.kept, "a replacement with the same cards kept the rules")
        result = try await run(new, replaces: false)
        precondition(result.kept, "a change that isn't a replacement turned the rules off")
    }

    private static func call(_ engine: Engine, _ fields: [String: Any]) async throws -> (EasyModeText, Int) {
        var fields = fields
        fields["today"] = today
        var batches = 0
        while true {
            batches += 1
            let request = String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
            let data = try await engine.call("easyModeScreen", request)
            let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            if object?["kind"] as? String == "partial", let prior = object?["prior"] {
                fields["prior"] = prior
                continue
            }
            return (try JSONDecoder().decode(EasyModeText.self, from: data), batches)
        }
    }

    private static func answers(_ engine: Engine) async throws {
        let clock = ContinuousClock()
        let wallet: [String: Any] = ["version": 1, "cards": [["id": "citi-double-cash"], ["id": "amex-blue-cash-preferred"]]]

        var began = clock.now
        let (cold, _) = try await call(engine, ["wallet": wallet])
        let heldCold = began.duration(to: clock.now)
        guard case .held(let plan) = cold else { preconditionFailure("no rules for two saved cards: \(cold)") }
        precondition(plan.rules.count == 2 && !plan.spoken.isEmpty && !plan.details.rules.isEmpty)
        began = clock.now
        let (saved, _) = try await call(engine, ["wallet": wallet, "accepted": plan.mapping.fields])
        let heldWarm = began.duration(to: clock.now)
        guard case .held(let again) = saved else { preconditionFailure("saved rules didn't check out: \(saved)") }
        precondition(again.mapping == plan.mapping && again.alternative == nil)

        let (one, _) = try await call(engine, ["wallet": ["version": 1, "cards": [["id": "citi-double-cash"]]]])
        guard case .held(let single) = one, single.action == nil else { preconditionFailure("one card offered Turn on") }
        precondition(plan.action != nil, "two cards offered no Turn on")

        let (gone, _) = try await call(engine, ["wallet": wallet, "accepted": ["defaultId": "not-a-card"]])
        guard case .unavailable(let why) = gone, why.savedChoice else { preconditionFailure("a removed card kept its rules") }
        let (broken, _) = try await call(engine, ["wallet": ["cards": 5]])
        guard case .unavailable(let unread) = broken, !unread.savedChoice, unread.code == "invalid-wallet"
        else { preconditionFailure("an unreadable wallet got an answer") }

        began = clock.now
        let (preview, batches) = try await call(engine, [:])
        let catalogCold = began.duration(to: clock.now)
        guard case .catalog(let pair) = preview else { preconditionFailure("no preview with no cards: \(preview)") }
        precondition(batches > 1 && pair.rules.count >= 1 && pair.alternative == nil)
        began = clock.now
        _ = try await call(engine, ["spending": ["Groceries": 800]])
        let catalogWarm = began.duration(to: clock.now)
        print("easy held cold \(heldCold) warm \(heldWarm); catalog \(batches) batches cold \(catalogCold) warm \(catalogWarm)")
    }

    // The widgets' file with and without Easy mode beside a sheet, as the
    // widget extension reads it: old files, a newer version and a damaged
    // field keep the sheet; only the label a widget was set to (or renamed
    // to) shows a card.
    private static func widgetFixtures(_ engine: Engine) async throws {
        let wallet: [String: Any] = ["version": 1, "cards": [["id": "citi-double-cash"], ["id": "amex-blue-cash-preferred"]]]
        let ask = { (name: String, fields: [String: Any]) async throws -> Any in
            let request = String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
            return try JSONSerialization.jsonObject(with: try await engine.call(name, request), options: .fragmentsAllowed)
        }
        guard var plain = try await ask("widgets", ["wallet": wallet, "today": today]) as? [String: Any],
              var sheets = plain["sheets"] as? [[String: Any]], var first = sheets.first,
              let rows = first["rows"] as? [[String: Any]], let until = first["until"] as? String
        else { preconditionFailure("no widget sheet for two cards") }
        precondition(first["easy"] == nil, "the widgets' file has Easy mode before its producer")
        let decode = { (object: Any) throws -> WidgetSnapshot in
            try JSONDecoder().decode(WidgetSnapshot.self, from: try JSONSerialization.data(withJSONObject: object))
        }
        let old = try decode(plain)
        precondition(old.sheets.first?.easyPick(for: "Groceries", on: today) == nil, "an old file read as Easy mode")
        precondition(old.sheets.first?.row(for: "Groceries")?.label == "Groceries")

        let easy = try await ask("easyWidget", ["accepted": mapping.fields, "labels": rows.compactMap { $0["label"] }, "until": until])
        let withEasy = { (field: Any) throws -> WidgetSnapshot.Sheet? in
            first["easy"] = field
            sheets[0] = first
            plain["sheets"] = sheets
            return try decode(plain).sheets.first
        }
        guard let sheet = try withEasy(easy) else { preconditionFailure("Easy mode cost the sheet") }
        guard case .card(let groceries, let mode, _) = sheet.easyPick(for: "Groceries", on: today) else {
            preconditionFailure("the exception's purchase showed no card")
        }
        precondition(groceries.name.contains("Blue Cash") && !mode.isEmpty)
        guard case .card(let travel, _, _) = sheet.easyPick(for: "Travel", on: today), travel.label == "Flights & travel" else {
            preconditionFailure("a renamed label wasn't followed")
        }
        for (label, day) in [("Abroad", today), (nil, today), ("Groceries", "2099-01-01"), ("Not a row", today)] {
            guard case .prompt(let prompt) = sheet.easyPick(for: label, on: day), !prompt.text.isEmpty,
                  prompt.label == (label == "Not a row" ? nil : label),
                  prompt.inline == prompt.label.map({ "\($0) · Open earnrate" })
            else { preconditionFailure("\(label ?? "no label") on \(day) showed a card or another purchase") }
        }
        var newer = easy as? [String: Any] ?? [:]
        newer["version"] = 2
        var undated = easy as? [String: Any] ?? [:]
        undated["until"] = "unknown"
        for field in [newer, undated, 5, ["rows": "x"]] as [Any] {
            guard let kept = try withEasy(field), kept.rows.count == rows.count,
                  case .prompt = kept.easyPick(for: "Groceries", on: today)
            else { preconditionFailure("an unreadable Easy field showed a card or lost the sheet: \(field)") }
        }
        precondition(AppLink(AppLink.easy.url) == .easy && AppLink(URL(string: "earnrate://easy?card=amex-gold")!) == .easy)

        // Each sheet's cards end the morning after its own `until`, also
        // when the next sheet starts later.
        guard sheets.count > 1, let next = Day.date(sheets[1]["from"] as? String),
              let nextUntil = sheets[1]["until"] as? String, let now = Day.date(today)
        else { preconditionFailure("no next sheet for the widgets") }
        var early = easy as? [String: Any] ?? [:]
        early["until"] = today
        first["easy"] = early
        sheets[0] = first
        let nextLabels = (sheets[1]["rows"] as? [[String: Any]])?.compactMap { $0["label"] } ?? []
        sheets[1]["easy"] = try await ask("easyWidget", ["accepted": mapping.fields, "labels": nextLabels, "until": nextUntil])
        plain["sheets"] = sheets
        let dated = try decode(plain).sheets
        let dayAfter = { (day: String) in Day.date(day).flatMap { Calendar.current.date(byAdding: .day, value: 1, to: $0) }.map(Day.text) }
        let ends = WidgetSnapshot.easyEnds([(now, dated[0]), (next, dated[1])])
        precondition(ends.map { Day.text($0.date) } == [dayAfter(today), dayAfter(nextUntil)].compactMap { $0 },
                     "an Easy field ran past its until: \(ends.map { Day.text($0.date) })")
        guard let end = ends.first, case .prompt = end.sheet.easyPick(for: "Groceries", on: Day.text(end.date))
        else { preconditionFailure("the morning after an Easy until still showed a card") }
    }
}
#endif
