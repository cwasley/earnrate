import Foundation
import Observation

// The deals a person shared from their banks' own pages, as the engine keeps
// them (src/engine/deals.ts), and the last page of each bank that couldn't be
// read. One file in Application Support, fully protected and excluded from
// backups, never in the wallet file, its iCloud copy, the App Group, widgets,
// the Watch, a log or any request.
nonisolated struct DealsFile {
    var directory: URL = .applicationSupportDirectory
    #if DEBUG
    var beforeReplace: (() throws -> Void)?
    #endif

    var url: URL { directory.appending(path: "deals.json") }

    func read() throws -> Data? {
        do {
            let data = try Data(contentsOf: url)
            try secure(url)
            return data
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch CocoaError.fileReadNoPermission {
            throw DealsFailure.locked
        } catch {
            throw DealsFailure.failed
        }
    }

    func replace(_ bytes: Data) throws {
        let manager = FileManager.default
        let temporary = directory.appending(path: ".deals.json.writing")
        do {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            if manager.fileExists(atPath: temporary.path) { try manager.removeItem(at: temporary) }
            guard manager.createFile(atPath: temporary.path, contents: nil,
                                     attributes: [.protectionKey: FileProtectionType.complete])
            else { throw DealsFailure.failed }
            defer { try? manager.removeItem(at: temporary) }
            // Excluded before it holds a deal, so no backup can catch it.
            try secure(temporary)
            let handle = try FileHandle(forWritingTo: temporary)
            defer { try? handle.close() }
            try handle.write(contentsOf: bytes)
            try handle.synchronize()
            #if DEBUG
            try beforeReplace?()
            #endif
            guard rename(temporary.path, url.path) == 0 else { throw DealsFailure.failed }
        } catch {
            throw DealsFailure.failed
        }
    }

    func remove() throws {
        do {
            try FileManager.default.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            // Already gone.
        } catch {
            throw DealsFailure.failed
        }
    }

    private func secure(_ path: URL) throws {
        var target = path
        #if os(iOS) && !targetEnvironment(simulator)
        if try target.resourceValues(forKeys: [.fileProtectionKey]).fileProtection != .complete {
            try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: path.path)
        }
        #endif
        var changes = URLResourceValues()
        changes.isExcludedFromBackup = true
        try target.setResourceValues(changes)
        target.removeAllCachedResourceValues()
        guard try target.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true
        else { throw DealsFailure.failed }
        #if os(iOS) && !targetEnvironment(simulator)
        guard try target.resourceValues(forKeys: [.fileProtectionKey]).fileProtection == .complete
        else { throw DealsFailure.failed }
        #endif
    }
}

nonisolated enum DealsFailure: Error, Equatable {
    case off // Deals is switched off
    case locked // on the phone, but unreadable until it's unlocked
    case unreadable // damaged, or from a newer app
    case failed
}

// A page that couldn't be read, or a share that couldn't be saved: the bank,
// the day and counts, never a store or page text.
nonisolated struct DealsUnread: Codable, Equatable {
    let bank: DealsBank? // nil when the share doesn't say
    let cardId: String?
    let day: String // YYYY-MM-DD
    let reason: String // the reader's or the engine's word; never shown
    var read: Int?
    var pageSays: Int?
}

// A file that can't be used is left as it is and never read as empty: only
// Delete all deals, or a wallet emptied or replaced, removes one.
nonisolated enum DealsState: Equatable {
    case unopened
    case missing
    case kept
    case locked
    case damaged
    case newer
    case failed

    var usable: Bool { self == .missing || self == .kept }

    var failure: DealsFailure? {
        switch self {
        case .missing, .kept: nil
        case .unopened, .locked: .locked
        case .damaged, .newer: .unreadable
        case .failed: .failed
        }
    }
}

// Every change goes to the file first and shows here only once it's there.
// `revision` moves with every change; one worked out from an older revision
// is thrown away and worked out again, so nothing deleted comes back.
@MainActor @Observable final class DealsStore {
    // One engine call. Each names the wallet it's for, if it needs one.
    typealias Ask = @MainActor (_ name: String, _ fields: [String: Any]) async throws -> Data

    static let format = 1

    private(set) var state = DealsState.unopened
    private(set) var unread: [DealsUnread] = []
    private(set) var revision = 0
    // The engine's own file, as JSON objects.
    @ObservationIgnored private var saved: [String: Any]?
    @ObservationIgnored let inbox: DealsInbox
    @ObservationIgnored private let file: DealsFile
    @ObservationIgnored private let unlocked: () -> Bool
    #if DEBUG
    // Between a share's save and its removal from the inbox.
    @ObservationIgnored var beforeInboxRemove: (() throws -> Void)?
    #endif

    init(file: DealsFile = DealsFile(), inbox: DealsInbox = DealsInbox(), unlocked: @escaping () -> Bool) {
        self.file = file
        self.inbox = inbox
        self.unlocked = unlocked
    }

    // What the engine takes as `deals`: only these banks', and nil when
    // there's nothing to send.
    func sent(_ banks: Set<DealsBank>) -> [String: Any]? {
        guard state == .kept, var saved else { return nil }
        for list in ["deals", "reads"] {
            saved[list] = (saved[list] as? [[String: Any]])?.filter { row in
                (row["bank"] as? String).flatMap(DealsBank.init).map(banks.contains) == true
            }
        }
        let empty = ["deals", "reads"].allSatisfy { (saved[$0] as? [Any])?.isEmpty != false }
        return empty ? nil : saved
    }

    // Reads the file unless it's already here. The engine has the last word
    // on whether it can be used; an engine that can't answer changes nothing.
    func open(_ ask: Ask) async {
        guard !state.usable else { return }
        let at = revision
        let data: Data?
        do {
            guard unlocked() else { throw DealsFailure.locked }
            data = try file.read()
        } catch {
            state = error as? DealsFailure == .locked ? .locked : .failed
            return
        }
        guard let data else {
            state = .missing
            return
        }
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let format = object["format"] as? Int
        else {
            state = .damaged
            return
        }
        let deals = object["deals"] as? [String: Any]
        guard format <= Self.format, deals?["format"] as? Int ?? 1 <= Self.format else {
            state = .newer
            return
        }
        guard let deals, let rows = object["unread"],
              let unread = try? JSONDecoder().decode([DealsUnread].self, from: JSONSerialization.data(withJSONObject: rows))
        else {
            state = .damaged
            return
        }
        guard let screen = try? await ask("dealsScreen", ["deals": deals]), revision == at else { return }
        guard screen != Data("null".utf8) else {
            state = .damaged
            return
        }
        saved = deals
        self.unread = unread
        state = .kept
        revision += 1
    }

    // Each waiting share, oldest first: merged, written, and only then taken
    // out of the inbox. Stopped in between, the same share merges again and
    // changes nothing. A bank that's off keeps its share waiting.
    func take(wallet: () throws -> Any?, banks: Set<DealsBank>, today: String, ask: Ask) async throws {
        guard state.usable else { return }
        var passed: Set<URL> = []
        while let next = try inbox.waiting().first(where: { !passed.contains($0.url) }) {
            let at = revision
            switch next.contents {
            case .damaged:
                try note(DealsUnread(bank: nil, cardId: nil, day: today, reason: "damaged"))
            case .share(let cardId, let readOn, let bytes):
                let share = (try? JSONSerialization.jsonObject(with: bytes) as? [String: Any]) ?? [:]
                let named = share["bank"] as? String
                let bank = named.flatMap(DealsBank.init)
                if let bank, !banks.contains(bank) {
                    passed.insert(next.url)
                    continue
                }
                var unread = DealsUnread(bank: bank, cardId: cardId, day: readOn, reason: "share",
                                         read: share["read"] as? Int, pageSays: share["pageSays"] as? Int)
                if let refused = share["refused"] as? String {
                    unread = unread.because(refused)
                    try note(unread)
                } else if bank == nil {
                    try note(unread)
                } else {
                    // Flying west can put the phone's day before the share's.
                    var fields: [String: Any] = ["share": share, "cardId": cardId ?? "", "readOn": readOn, "today": max(today, readOn)]
                    fields["deals"] = saved
                    fields["wallet"] = try wallet()
                    guard let data = try? await ask("saveDeals", fields),
                          let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
                    else {
                        passed.insert(next.url)
                        continue
                    }
                    guard revision == at else { continue }
                    if result["ok"] as? Bool == true, let deals = result["deals"] as? [String: Any] {
                        try write(deals, unread: self.unread.filter { !$0.answered(by: bank, cardId) })
                    } else {
                        try note(unread.because(result["reason"] as? String ?? "share"))
                    }
                }
            }
            #if DEBUG
            try beforeInboxRemove?()
            #endif
            try inbox.remove(next.url)
        }
    }

    // After every wallet change, and at launch for one the app quit after:
    // only the deals of cards still in it. `wallet` is the file as read, nil
    // when there is none; never call it with one that couldn't be read.
    func keep(for wallet: () throws -> Any?, ask: Ask) async throws {
        while state != .unopened && state != .locked && state != .failed {
            let at = revision
            guard let held = try wallet() else {
                try empty()
                return
            }
            guard let cards = (held as? [String: Any])?["cards"] as? [[String: Any]], cards.isEmpty || state == .kept
            else { return }
            var fields: [String: Any] = ["wallet": held]
            fields["deals"] = saved
            let data = try await ask("keepDeals", fields)
            guard revision == at else { continue }
            guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  result["ok"] as? Bool == true, let deals = result["deals"] as? [String: Any]
            else { return }
            if cards.isEmpty {
                try empty()
                return
            }
            let ids = Set(cards.compactMap { $0["id"] as? String })
            let left = unread.filter { $0.cardId.map(ids.contains) ?? true }
            guard left != unread || !(deals as NSDictionary).isEqual(to: saved ?? [:]) else { return }
            try write(deals, unread: left)
            return
        }
    }

    func edit(_ key: String, _ edit: DealEdit, ask: Ask) async throws {
        while true {
            if let failure = state.failure { throw failure }
            guard let saved else { throw DealsFailure.failed }
            let at = revision
            let data = try await ask("editDeal", ["deals": saved, "key": key, "edit": edit.rawValue])
            guard revision == at else { continue }
            guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  result["ok"] as? Bool == true, let deals = result["deals"] as? [String: Any]
            else { throw DealsFailure.failed }
            try write(deals, unread: unread)
            return
        }
    }

    // An emptied wallet's: nothing to do when there's nothing here.
    private func empty() throws {
        guard state != .missing || (try? inbox.waiting().isEmpty) == false else { return }
        try reset()
    }

    // Everything goes, the shares still waiting first: a file left behind by
    // a failure still shows, and can be deleted again.
    func reset() throws {
        if inbox.directory != nil { try inbox.clear() }
        try file.remove()
        saved = nil
        unread = []
        state = .missing
        revision += 1
    }

    // One a bank and card, the latest.
    private func note(_ next: DealsUnread) throws {
        // A page older than the one saved, or for a card since removed:
        // there's nothing to read again.
        guard !["older", "card"].contains(next.reason) else { return }
        try write(saved ?? ["format": 1, "deals": [Any](), "reads": [Any]()],
                  unread: unread.filter { $0.bank != next.bank || $0.cardId != next.cardId } + [next])
    }

    private func write(_ deals: [String: Any], unread: [DealsUnread]) throws {
        guard unlocked() else { throw DealsFailure.locked }
        let rows = try JSONSerialization.jsonObject(with: JSONEncoder().encode(unread))
        try file.replace(JSONSerialization.data(withJSONObject: ["format": Self.format, "deals": deals, "unread": rows],
                                                options: [.sortedKeys]))
        saved = deals
        self.unread = unread
        state = .kept
        revision += 1
    }
}

nonisolated private extension DealsUnread {
    func because(_ reason: String) -> DealsUnread {
        DealsUnread(bank: bank, cardId: cardId, day: day, reason: reason, read: read, pageSays: pageSays)
    }

    // A page saved since: that card's, one with no card picked, or one that
    // didn't even name its bank.
    func answered(by bank: DealsBank?, _ cardId: String?) -> Bool {
        self.bank == nil || (self.bank == bank && (self.cardId == nil || self.cardId == cardId))
    }
}

@MainActor extension DealsBank {
    // Amex has no case here yet: `dealsAmex` stays off in the app itself.
    var on: Bool {
        guard PreviewFeatures.on(.deals) else { return false }
        switch self {
        case .chase: return PreviewFeatures.on(.dealsChase)
        case .usbank: return PreviewFeatures.on(.dealsUSBank)
        }
    }

    static var allOn: Set<DealsBank> { Set([DealsBank.chase, .usbank].filter(\.on)) }
}
