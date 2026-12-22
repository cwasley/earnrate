#if DEBUG
import Foundation

// `-EarnrateDayOneChecks YES`: Day one's add records through restart, lock,
// damage, a newer format, a stale record and a reset, in a folder of their
// own; then the engine's held, preview, lost and unknown screens, the offer
// and its editor, and a refused save, decoded as the app decodes them.
enum DayOneStoreChecks {
    private static let today = "2026-12-17"

    static func run(_ engine: Engine) async throws {
        try await store()
        editor()
        try await answers(engine)
    }

    private static func editor() {
        precondition(DayOneOfferView.latestDay(spendBy: true) == nil, "the spend-by day stops at today")
        precondition(DayOneOfferView.latestDay(spendBy: false) != nil, "the opening day can be in the future")
        let comma = Locale(identifier: "de_DE"), point = Locale(identifier: "en_US")
        precondition(DayOneOfferView.number("12,50", locale: comma) == 12.5, "a comma reward read as cents")
        precondition(DayOneOfferView.number("12.50", locale: point) == 12.5 && DayOneOfferView.number("$1,250", locale: point) == 1250, "a point reward misread")
        precondition(DayOneOfferView.number("75000", locale: comma) == 75000 && DayOneOfferView.number("", locale: comma) == nil, "a whole reward misread")
        precondition(DayOneOfferView.plain(12.5, locale: comma) == "12,50" && DayOneOfferView.plain(75000, locale: comma) == "75000", "a reward shown in the wrong format")
        precondition(DollarField.number("12,50", locale: comma) == 12.5 && DollarField.number("2634.20", locale: point) == 2634.2, "a spending field misread its decimal separator")
        precondition(DollarField.editable(2634.2, locale: comma) == "2634,20" && DollarField.editable(0, locale: comma) == "", "a spending field typed in the wrong format")
        precondition(DollarField.typed("3000", over: 1000, locale: point) == .some(3000) && DollarField.typed("", over: 1000, locale: point) == .some(nil), "a typed spending figure wasn't sent")
        precondition(DollarField.typed("1,000.00", over: 1000, locale: point) == nil && DollarField.typed("12a", over: 1000, locale: point) == nil, "an unchanged or unreadable figure was sent")
        precondition(DollarField.editable(1e20, locale: point) == "100000000000000000000" && !DollarField.editable(.infinity, locale: point).isEmpty, "a saved amount past Int's range")

        let draft = OfferDraft(opened: "2026-07-01", unit: .points, reward: 60_000, spend: 6000, by: "2026-10-01", spent: 0)
        let same = DayOneOfferView.pick("2026-07-01", opened: true, draft: draft, offerBy: "2026-10-01", fillBy: false)
        precondition(same.draft == draft && !same.fillBy, "an unchanged opening day asked to move the spend-by day")
        let moved = DayOneOfferView.pick("2026-08-01", opened: true, draft: draft, offerBy: "2026-10-01", fillBy: false)
        precondition(moved.draft.opened == "2026-08-01" && moved.fillBy, "a new opening day kept the offer's old spend-by day")
        let own = DayOneOfferView.pick("2026-12-01", opened: false, draft: moved.draft, offerBy: "2026-10-01", fillBy: true)
        precondition(own.draft.by == "2026-12-01" && !own.fillBy, "a spend-by day picked by hand would be replaced")
        precondition(DayOneOfferView.filled(moved.draft, offerBy: "2026-11-01").by == "2026-11-01" && DayOneOfferView.filled(moved.draft, offerBy: nil) == moved.draft, "a new opening day's spend-by day wasn't taken")

        let credit = DayOneOfferView.switched("75000", from: .points, to: .credit, others: [:])
        precondition(credit.text.isEmpty, "a points reward became dollars")
        let points = DayOneOfferView.switched("200", from: .credit, to: .points, others: credit.others)
        precondition(points.text == "75000", "tapping back lost the points reward")
        precondition(DayOneOfferView.switched(points.text, from: .points, to: .credit, others: points.others).text == "200", "tapping back lost the statement credit")

        precondition(AddCardsFlow.batch(["amex-gold"], held: ["citi-double-cash", "amex-gold", "chase-freedom-unlimited"], before: ["citi-double-cash"])
            == ["amex-gold", "chase-freedom-unlimited"], "a card still saving at Done was left out of the batch")
    }

    @MainActor private static func store() async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        var unlocked = true
        let file = EasyModeFile(directory: root, name: "day-one-adds.json")
        let store = DayOneStore(file: file, unlocked: { unlocked })

        store.load()
        precondition(store.adds.isEmpty)
        store.record("amex-gold", added: today)
        store.record("amex-gold", added: today)
        store.record("not a day", added: "garbage")
        precondition(store.adds == [LocalAdd(cardId: "amex-gold", added: today)], "a record was doubled or kept a bad day")
        let excluded = try file.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        precondition(excluded == true, "day-one-adds.json is in backups")
        let object = try JSONSerialization.jsonObject(with: Data(contentsOf: file.url)) as? [String: Any]
        precondition(object.map { Set($0.keys) } == ["format", "adds"], "day-one-adds.json holds more than its records")

        let restarted = DayOneStore(file: file, unlocked: { unlocked })
        restarted.load()
        precondition(restarted.adds == store.adds, "a restart lost the records")

        unlocked = false
        restarted.load()
        precondition(restarted.locked && restarted.adds == store.adds, "a locked read dropped the records")
        restarted.forget("amex-gold")
        precondition(FileManager.default.fileExists(atPath: file.url.path), "a locked store wrote")
        unlocked = true
        restarted.load()

        restarted.reconcile(held: ["amex-gold": "2026-12-01"])
        precondition(restarted.adds.isEmpty, "a card added again on another day kept its old record")

        restarted.record("amex-gold", added: today)
        restarted.reconcile(held: ["amex-gold": today, "citi-double-cash": today])
        precondition(restarted.adds.count == 1, "reconcile changed an unchanged holding")
        try restarted.reset()
        precondition(restarted.adds.isEmpty && !FileManager.default.fileExists(atPath: file.url.path), "a reset kept records")

        for bytes in [Data("garbage".utf8), Data(#"{"format":2,"adds":[{"cardId":"amex-gold","added":"2026-12-17"}]}"#.utf8)] {
            try bytes.write(to: file.url)
            let damaged = DayOneStore(file: file, unlocked: { true })
            damaged.load()
            precondition(damaged.adds.isEmpty, "a damaged or newer file read as records")
        }
    }

    private static func call<T: Decodable>(_ engine: Engine, _ name: String, _ fields: [String: Any]) async throws -> T {
        let body = String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
        return try JSONDecoder().decode(T.self, from: try await engine.call(name, body))
    }

    private static func answers(_ engine: Engine) async throws {
        let wallet: [String: Any] = ["version": 1, "cards": [["id": "amex-gold", "added": today]]]
        let held: DayOneScreen = try await call(engine, "dayOneScreen", ["wallet": wallet, "id": "amex-gold", "today": today])
        precondition(held.state == .held && !held.pending.isEmpty && held.card?.id == "amex-gold", "no held Day one")
        let preview: DayOneScreen = try await call(engine, "dayOneScreen", ["id": "chase-sapphire-preferred", "today": today, "preview": true])
        precondition(preview.state == .preview && preview.add != nil && preview.preview != nil, "no preview")
        let gone: DayOneScreen = try await call(engine, "dayOneScreen", ["wallet": ["version": 1, "cards": []], "id": "amex-gold", "today": today])
        precondition(gone.state == .gone && gone.message != nil, "a lost card read as held")
        let unknown: DayOneScreen = try await call(engine, "dayOneScreen", ["id": "not-a-card", "today": today])
        precondition(unknown.state == .unknown && unknown.card == nil, "an unknown card read as known")

        let offer: DayOneOffer = try await call(engine, "dayOneOffer", ["wallet": wallet, "id": "amex-gold", "today": today, "opened": today])
        guard let editor = offer.editor else { preconditionFailure("no offer editor") }
        precondition(!offer.scenarios.isEmpty && offer.plan != nil, "no plan from an opening day")
        precondition(editor.offerBy != nil && editor.offerBy == editor.draft.by, "no spend-by day from the opening day")
        precondition(DayOneBonusView.picksOpened(offer), "an untracked card can't pick its opening day")
        var earlier = editor.draft
        earlier.opened = "2026-12-10"
        let reworked: DayOneOffer = try await call(engine, "dayOneOffer", ["wallet": wallet, "id": "amex-gold", "today": today, "draft": earlier.fields])
        precondition(reworked.editor?.offerBy != nil && reworked.editor?.offerBy != editor.offerBy, "a new opening day kept the old spend-by day")
        let tracking: [String: Any] = ["version": 1, "cards": [["id": "amex-gold", "added": today, "bonus": ["opened": "2026-12-01", "spent": 100]]]]
        let tracked: DayOneOffer = try await call(engine, "dayOneOffer", ["wallet": tracking, "id": "amex-gold", "today": today, "opened": today])
        precondition(tracked.saved == nil && !DayOneBonusView.picksOpened(tracked), "a tracked bonus offered an opening day that changes nothing")
        var draft = editor.draft
        draft.reward = 60_000
        let saved = try JSONSerialization.jsonObject(with: try await engine.call("dayOneOfferSave", String(decoding: try JSONSerialization.data(withJSONObject: [
            "wallet": wallet, "id": "amex-gold", "today": today, "draft": draft.fields, "savedBonus": editor.savedBonus?.any ?? NSNull(),
        ]), as: UTF8.self))) as? [String: Any]
        precondition(saved?["ok"] as? Bool == true, "a complete offer wasn't saved: \(String(describing: saved))")
        let refused = try JSONSerialization.jsonObject(with: try await engine.call("dayOneCredit", String(decoding: try JSONSerialization.data(withJSONObject: [
            "wallet": wallet, "today": today, "edit": ["id": "amex-gold", "credit": "resy", "answer": "use", "preview": true],
        ]), as: UTF8.self))) as? [String: Any]
        precondition(refused?["ok"] as? Bool == false, "a preview edit was saved")
    }
}
#endif
