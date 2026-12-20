#if DEBUG
import Foundation

// `-EarnratePartnerChecks YES`: the kept partner's file through restart,
// lock, damage, a newer format, card data that no longer knows a card, and
// a save or delete that fails, in a folder of its own.
enum PartnerStoreChecks {
    private static let today = "2026-12-16"
    private static let ids = ["capital-one-savor", "wells-fargo-active-cash"]

    private enum Injected: Error { case failure }

    private static func checkAttributes(_ file: PartnerFile) throws {
        let excluded = try file.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        precondition(excluded == true, "partner.json is in backups")
        #if !targetEnvironment(simulator)
        let protection = try file.url.resourceValues(forKeys: [.fileProtectionKey]).fileProtection
        precondition(protection == .complete, "partner.json isn't fully protected")
        #endif
    }

    static func run(_ engine: Engine) async throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        defer { try? manager.removeItem(at: root) }
        var known = true
        let validate: (PartnerSnapshot) async throws -> PartnerCheck = { snapshot in
            guard known else { return PartnerCheck(ok: false, cards: nil, saved: nil) }
            let request = try JSONSerialization.data(withJSONObject: ["ids": snapshot.ids, "saved": snapshot.saved, "today": today])
            let data = try await engine.call("whoPaysPartner", String(decoding: request, as: UTF8.self))
            return try JSONDecoder().decode(PartnerCheck.self, from: data)
        }
        var unlocked = true
        var file = PartnerFile(directory: root)
        let store = PartnerStore(file: file, unlocked: { unlocked })

        await store.load(validate: validate)
        precondition(store.state == .missing && store.cards == nil)

        try await store.keep(ids, today: today, validate: validate)
        precondition(store.cards == ids && store.check?.saved == "Saved today")
        try checkAttributes(file)
        let kept = try Data(contentsOf: file.url)
        let object = try JSONSerialization.jsonObject(with: kept) as? [String: Any]
        precondition(object.map { Set($0.keys) } == ["format", "ids", "saved"], "partner.json holds more than its list")

        let restarted = PartnerStore(file: file, unlocked: { unlocked })
        await restarted.load(validate: validate)
        precondition(restarted.cards == ids, "a restart lost the kept list")
        precondition(restarted.name == nil)

        // A name is kept beside the list, changed in place and survives a
        // restart; a file from before names reads as one without.
        try restarted.rename("  Sam  ")
        precondition(restarted.name == "Sam" && restarted.cards == ids)
        let named = try JSONSerialization.jsonObject(with: Data(contentsOf: file.url)) as? [String: Any]
        precondition(named?["name"] as? String == "Sam" && named?["format"] as? Int == 1)
        let reopened = PartnerStore(file: file, unlocked: { unlocked })
        await reopened.load(validate: validate)
        precondition(reopened.name == "Sam" && reopened.cards == ids, "a restart lost the name")
        try reopened.rename(String(repeating: "x", count: 40))
        precondition(reopened.name?.count == PersonName.limit)
        try reopened.rename(" ")
        precondition(reopened.name == nil && reopened.cards == ids)
        try kept.write(to: file.url)
        await restarted.load(validate: validate)
        precondition(restarted.name == nil && restarted.cards == ids, "a file from before names didn't load")
        try checkAttributes(file)

        unlocked = false
        await restarted.load(validate: validate)
        precondition(restarted.state == .locked && restarted.cards == nil, "a locked file read as something else")
        unlocked = true
        await restarted.load(validate: validate)
        precondition(restarted.cards == ids, "unlocking didn't bring the list back")

        known = false
        await restarted.load(validate: validate)
        guard case .invalid(let set) = restarted.state else { preconditionFailure("an unknown card didn't set the list aside") }
        precondition(set == kept && restarted.cards == nil)
        let aside = try Data(contentsOf: file.url)
        precondition(aside == kept, "setting the list aside changed its file")
        known = true
        await restarted.load(validate: validate)
        precondition(restarted.cards == ids, "new card data didn't bring the list back")

        let newer = Data(#"{"format":2,"ids":["capital-one-savor"],"saved":"2026-12-16","more":true}"#.utf8)
        try newer.write(to: file.url)
        await restarted.load(validate: validate)
        precondition(restarted.state == .unsupported(newer), "a newer file wasn't kept aside whole")
        let unread = try Data(contentsOf: file.url)
        precondition(unread == newer, "reading a newer file changed it")

        let damaged = Data("{\"format\":1,\"ids\":".utf8)
        try damaged.write(to: file.url)
        await restarted.load(validate: validate)
        precondition(restarted.state == .invalid(damaged))
        for bad in [#"{"format":1,"ids":[],"saved":"2026-12-16"}"#,
                    #"{"format":1,"ids":["a","a"],"saved":"2026-12-16"}"#,
                    #"{"format":1,"ids":["capital-one-savor"],"saved":"later"}"#] {
            try Data(bad.utf8).write(to: file.url)
            await restarted.load(validate: validate)
            guard case .invalid = restarted.state else { preconditionFailure("accepted \(bad)") }
        }

        // Replacing a set-aside list is the explicit way out of it.
        try await restarted.keep(ids, today: today, validate: validate)
        precondition(restarted.cards == ids)
        let before = restarted.revision

        let expected = try Data(contentsOf: file.url)
        file.beforeReplace = { throw Injected.failure }
        let failing = PartnerStore(file: file, unlocked: { true })
        await failing.load(validate: validate)
        do {
            try await failing.keep(["chase-sapphire-preferred"], today: today, validate: validate)
            preconditionFailure("a failed save reported success")
        } catch PartnerFailure.failed {}
        precondition(failing.cards == ids, "a failed save changed the list in memory")
        let left = try Data(contentsOf: file.url)
        precondition(left == expected, "a failed save changed the file")
        precondition(!manager.fileExists(atPath: root.appending(path: ".partner.json.writing").path))

        file.beforeReplace = nil
        file.beforeRemove = { throw Injected.failure }
        let stuck = PartnerStore(file: file, unlocked: { true })
        await stuck.load(validate: validate)
        do {
            try stuck.forget()
            preconditionFailure("a failed delete reported success")
        } catch PartnerFailure.failed {}
        precondition(stuck.cards == ids && manager.fileExists(atPath: file.url.path))

        let replacement = ["chase-sapphire-preferred"]
        await restarted.load { snapshot in
            try await restarted.keep(replacement, name: "Alex", today: today, validate: validate)
            return try await validate(snapshot)
        }
        precondition(restarted.cards == replacement && restarted.name == "Alex", "a late load undid Replace")
        await restarted.load { snapshot in
            try restarted.forget()
            return try await validate(snapshot)
        }
        precondition(restarted.state == .missing && restarted.revision > before)
        precondition(!manager.fileExists(atPath: file.url.path))
        precondition(restarted.name == nil, "Forget kept the name")
        try restarted.forget()
        await restarted.load(validate: validate)
        precondition(restarted.state == .missing)
    }
}
#endif
