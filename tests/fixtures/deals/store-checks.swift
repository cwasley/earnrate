import Foundation
import JavaScriptCore

// Stand-ins for the app's own, which come with its screens.
nonisolated func orNull(_ value: Any?) -> Any { value ?? NSNull() }
nonisolated enum Day {
    static func date(_ text: String?) -> Date? {
        text.flatMap { try? Date.ISO8601FormatStyle().year().month().day().parse($0) }
    }
}

struct Stopped: Error {}

func check(_ ok: Bool, _ what: String) {
    guard !ok else { return }
    print("FAILED: \(what)")
    exit(1)
}

let root = URL(fileURLWithPath: CommandLine.arguments[1])
let context = JSContext()!
context.evaluateScript("var EARNRATE_APPLE_POI = {}; var EARNRATE_PLACE_WORDS = {};")
context.evaluateScript(try String(contentsOf: root.appending(path: "engine.js"), encoding: .utf8))
let engine = context.objectForKeyedSubscript("earnrate")!
engine.invokeMethod("load", withArguments: [try String(contentsOf: root.appending(path: "catalog.json"), encoding: .utf8)])
check(context.exception == nil, "the engine didn't load: \(context.exception.map { "\($0)" } ?? "")")

let ask: DealsStore.Ask = { name, fields in
    let request = String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
    let result = engine.invokeMethod(name, withArguments: [request])
    if let exception = context.exception {
        context.exception = nil
        print("\(name): \(exception)")
        throw Stopped()
    }
    return Data((result?.toString() ?? "").utf8)
}

let today = "2026-12-21"
let chase = "chase-freedom-unlimited", cash = "usbank-cash-plus"
let every: Set<DealsBank> = [.chase, .usbank]
@MainActor func wallet(_ ids: [String]) -> Any { ["version": 1, "cards": ids.map { ["id": $0] }] as [String: Any] }
let both = wallet([chase, cash])

@MainActor func page(_ bank: DealsBank, _ deals: [PageDeal]) -> DealsRead {
    .page(DealsPage(bank: bank, page: .offers, status: .full, pageSays: deals.count, deals: deals))
}
let harbor = PageDeal(store: "Harbor Drug", amount: "10% back", added: false)
let fox = PageDeal(store: "Little Fox Books", amount: "Spend $50, earn $10.25 back", ends: "Expires 12/25/26", added: true)

// A phone of its own for each check.
@MainActor struct Phone {
    let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    var file: DealsFile { DealsFile(directory: folder) }
    var inbox: DealsInbox { DealsInbox(directory: folder.appending(path: "inbox", directoryHint: .isDirectory)) }

    func open(_ unlocked: @escaping () -> Bool = { true }) async -> DealsStore {
        let store = DealsStore(file: file, inbox: inbox, unlocked: unlocked)
        await store.open(ask)
        return store
    }

    func leave(_ read: DealsRead, _ card: String?, _ day: String = today) throws {
        try inbox.leave(DealsInbox.Share(cardId: card, readOn: day, share: read))
        // A share's name sorts by the millisecond it was left.
        usleep(2000)
    }

    func bytes() -> Data? { try? Data(contentsOf: file.url) }
    func waiting() throws -> Int { try inbox.waiting().count }
}

@MainActor func stores(_ store: DealsStore, _ banks: Set<DealsBank> = every) -> [String] {
    (store.sent(banks)?["deals"] as? [[String: Any]] ?? []).compactMap { $0["store"] as? String }.sorted()
}

@MainActor func take(_ store: DealsStore, _ held: Any = both, _ banks: Set<DealsBank> = every) async throws {
    try await store.take(wallet: { held }, banks: banks, today: today, ask: ask)
}

@MainActor func checks() async throws {
    do { // A share merges once, and again changes nothing after a kill.
        let phone = Phone()
        let store = await phone.open()
        check(store.state == .missing && store.sent(every) == nil, "a new phone has no deals")
        try phone.leave(page(.chase, [harbor]), chase)
        try phone.leave(page(.usbank, [fox]), cash)
        store.beforeInboxRemove = { throw Stopped() }
        do {
            try await take(store)
            check(false, "the kill didn't stop it")
        } catch is Stopped {}
        let written = phone.bytes()
        check(written != nil, "a share left the inbox before it was saved")
        let left = try phone.waiting()
        check(left == 2, "a killed merge lost a share")

        let again = await phone.open()
        check(stores(again) == ["Harbor Drug"], "the save before the kill was lost")
        var merges: [Data?] = []
        again.beforeInboxRemove = { merges.append(phone.bytes()) }
        try await take(again)
        check(merges.first == written, "the same share twice changed the file")
        let after = try phone.waiting()
        check(after == 0 && merges.count == 2, "the inbox wasn't emptied")
        check(stores(again) == ["Harbor Drug", "Little Fox Books"], "a share is missing")
        let excluded = try phone.file.url.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        check(excluded == true, "deals.json is in backups")
        check(!FileManager.default.fileExists(atPath: phone.folder.appending(path: ".deals.json.writing").path), "a half-written file stayed")

        // Edits, and taking them back.
        let key = (again.sent([.chase])?["deals"] as? [[String: Any]])?.first?["key"] as? String ?? ""
        let before = phone.bytes()
        try await again.edit(key, .added, ask: ask)
        check(phone.bytes() != before, "I added it wasn't saved")
        try await again.edit(key, DealEdit.added.undo, ask: ask)
        check(phone.bytes() == before, "taking I added it back left a trace")
        try await again.edit(key, .hide, ask: ask)
        let hidden = await phone.open()
        check((hidden.sent([.chase])?["deals"] as? [[String: Any]])?.first?["hidden"] as? Bool == true, "a hidden deal came back")

        // What the engine answers, as the screens and Siri read it.
        func read<T: Decodable>(_ name: String, _ more: [String: Any], as type: T.Type) async throws -> T {
            let fields = more.merging(["deals": again.sent(every)!, "wallet": both, "today": today]) { mine, _ in mine }
            return try JSONDecoder().decode(type, from: try await ask(name, fields))
        }
        let screen = try await read("dealsScreen", [:], as: DealsScreen?.self)
        check(screen?.rows.map(\.store) == ["Little Fox Books"] && screen?.updated?.text == "Updated Dec 21", "the list didn't decode")
        check(screen?.soon.first?.ends == "ends Fri" && screen?.banks.map(\.bank) == every.sorted { $0.rawValue < $1.rawValue }, "the block didn't decode")
        let amex = try await read("dealsScreen", ["wallet": wallet([chase, "amex-gold"])], as: DealsScreen.self)
        check(amex.banks.map(\.bank) == [.chase], "an Amex card is listed")
        let answer = try await read("answer", ["query": "Little Fox Books $62"], as: Answer.self)
        check(answer.deals?.lead?.figure == "$10.25 back" && answer.deals?.lead?.without.card.id == answer.pick?.cardId, "a sure deal didn't decode")
        let shoes = try await read("answer", ["query": "Little Fox Books"], as: Answer.self)
        check(shoes.deals?.rows.first?.hideButton == "Hide deal" && shoes.deals?.rows.first?.bank == .usbank, "a deal's row didn't decode")
        let none = try await read("answer", ["query": "Fern Bakery"], as: Answer.self)
        check(none.deals == nil, "a store with no deal has some")
        let said = try await read("dealsAtStore", ["query": "Little Fox Books"], as: SpokenDeals?.self)
        check(said?.rows.count == 1 && said?.say.hasPrefix("Yes, one.") == true, "Siri's words didn't decode")

        // A bank that's off is left out and its share waits.
        check(stores(again, [.usbank]) == ["Little Fox Books"], "a bank that's off showed its deals")
        try phone.leave(page(.chase, [fox]), chase)
        try await take(again, both, [.usbank])
        let kept = try phone.waiting()
        check(kept == 1 && stores(again, [.chase]) == ["Harbor Drug"], "a bank that's off saved a share")
        try await take(again)
        check(stores(again, [.chase]) == ["Little Fox Books"], "a bank back on didn't take its share")

        // Wallet changes.
        let saved = phone.bytes()
        try await again.keep(for: { both }, ask: ask)
        check(phone.bytes() == saved, "an unchanged wallet rewrote the file")
        do {
            try await again.keep(for: { throw Stopped() }, ask: ask)
            check(false, "an unreadable wallet was used")
        } catch is Stopped {}
        try await again.keep(for: { ["cards": "?"] }, ask: ask)
        check(phone.bytes() == saved, "an unreadable wallet counted as empty")
        try await again.keep(for: { wallet([cash]) }, ask: ask)
        check(stores(again) == ["Little Fox Books"], "a removed card kept its deals")
        check((again.sent(every)?["reads"] as? [Any])?.count == 1, "a removed card kept its last read")
        try phone.leave(page(.usbank, [harbor]), cash)
        try await again.keep(for: { wallet([]) }, ask: ask)
        let emptied = try phone.waiting()
        check(again.state == .missing && phone.bytes() == nil && emptied == 0, "an emptied wallet kept deals")
    }

    do { // No wallet file at all is an emptied wallet too.
        let phone = Phone()
        let store = await phone.open()
        try phone.leave(page(.chase, [harbor]), chase)
        try await take(store)
        try await store.keep(for: { nil }, ask: ask)
        check(phone.bytes() == nil && store.state == .missing, "a cleared wallet kept deals")
    }

    do { // Flown west over midnight: read on a day this phone hasn't reached.
        let phone = Phone()
        let store = await phone.open()
        try phone.leave(page(.chase, [harbor]), chase, "2026-12-22")
        try await take(store)
        let left = try phone.waiting()
        check(stores(store) == ["Harbor Drug"] && store.unread.isEmpty && left == 0, "a share dated tomorrow was lost")
    }

    do { // Pages and shares that can't be read.
        let phone = Phone()
        let store = await phone.open()
        try phone.leave(page(.chase, [harbor]), chase, "2026-11-21")
        try await take(store)
        let good = store.sent(every)! as NSDictionary
        try phone.leave(.refused(DealsRefusal(reason: .tooLittle, bank: .chase, read: 3, pageSays: 112)), chase)
        try await take(store)
        check(store.unread == [DealsUnread(bank: .chase, cardId: chase, day: today, reason: "too_little", read: 3, pageSays: 112)], "a refusal wasn't remembered")
        check(good.isEqual(to: store.sent(every)!), "a refusal changed the deals")
        // Every amount misread: the engine won't have it.
        try phone.leave(page(.chase, [PageDeal(store: "Fern Bakery", amount: "-5% back")]), chase)
        try await take(store)
        check(store.unread.map(\.reason) == ["deals"], "the engine's reason wasn't kept")
        check(good.isEqual(to: store.sent(every)!), "a refused share changed the deals")
        try Data("{".utf8).write(to: phone.inbox.directory!.appending(path: "\(DealsInbox.timeOrdered().uuidString).json"))
        try await take(store)
        check(store.unread.count == 2 && store.unread.last?.bank == nil && store.unread.last?.day == today, "a damaged share wasn't counted")
        let read = await phone.open()
        check(read.unread == store.unread, "a refusal didn't survive a restart")
        let left = try phone.waiting()
        check(left == 0, "an unreadable share stayed")
        // Read before the page already saved, and for a card since removed.
        try phone.leave(page(.chase, [fox]), chase, "2026-11-01")
        try phone.leave(page(.usbank, [fox]), cash)
        try await take(store, wallet([chase]))
        check(store.unread.count == 2 && good.isEqual(to: store.sent(every)!), "an old or orphaned share counted")
        try phone.leave(page(.chase, [fox]), chase)
        try await take(store)
        check(store.unread.isEmpty && stores(store) == ["Little Fox Books"], "a good page didn't clear the bad one")
    }

    do { // Files that can't be used.
        let phone = Phone()
        var unlocked = true
        let store = await phone.open { unlocked }
        try phone.leave(page(.chase, [harbor]), chase)
        try await take(store)
        let good = phone.bytes()!
        try phone.leave(page(.usbank, [fox]), cash)

        func untouched(_ state: DealsState, _ bytes: Data, _ what: String) async throws {
            let read = await phone.open { unlocked }
            check(read.state == state && read.sent(every) == nil && read.state.failure != nil, "\(what) read as \(read.state)")
            try await take(read)
            try await read.keep(for: { both }, ask: ask)
            let left = try phone.waiting()
            check(left == 1, "\(what) used up a share")
            do {
                try await read.edit("x", .hide, ask: ask)
                check(false, "\(what) was edited")
            } catch is DealsFailure {}
            check(!unlocked || phone.bytes() == bytes || state == .locked, "\(what) was written over")
        }
        unlocked = false
        try await untouched(.locked, good, "a locked file")
        unlocked = true
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: phone.file.url.path)
        try await untouched(.locked, good, "an unreadable file")
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: phone.file.url.path)
        for (text, state) in [
            ("{", DealsState.damaged), ("", .damaged), (#"{"format":1}"#, .damaged),
            (#"{"format":1,"deals":{"format":1,"deals":[{"key":"x"}],"reads":[]},"unread":[]}"#, .damaged),
            (#"{"format":2,"deals":{}}"#, .newer),
            (#"{"format":1,"deals":{"format":2},"unread":[]}"#, .newer),
        ] {
            try Data(text.utf8).write(to: phone.file.url)
            try await untouched(state, Data(text.utf8), text)
        }
        // Only a delete, or an emptied wallet, removes one.
        let damaged = await phone.open()
        try await damaged.keep(for: { wallet([]) }, ask: ask)
        check(phone.bytes() == nil, "an emptied wallet kept a damaged file")

        try good.write(to: phone.file.url)
        let back = await phone.open()
        check(stores(back) == ["Harbor Drug"], "the file didn't come back")
        try back.reset()
        check(phone.bytes() == nil && back.state == .missing && back.sent(every) == nil, "Delete all deals left some")
    }

    do { // A save that fails keeps the share; a delete during a merge wins.
        let phone = Phone()
        var file = phone.file
        file.beforeReplace = { throw Stopped() }
        let store = DealsStore(file: file, inbox: phone.inbox, unlocked: { true })
        await store.open(ask)
        try phone.leave(page(.chase, [harbor]), chase)
        do {
            try await take(store)
            check(false, "a failed save passed")
        } catch is DealsFailure {}
        let left = try phone.waiting()
        check(left == 1 && store.state == .missing, "a failed save lost the share")

        let next = await phone.open()
        try await next.take(wallet: { both }, banks: every, today: today) { name, fields in
            let data = try await ask(name, fields)
            try next.reset()
            return data
        }
        check(phone.bytes() == nil && next.state == .missing, "a deleted deal came back")
    }

    do { // The switches.
        check(DealsBank.allOn == every && !PreviewFeatures.on(.dealsAmex), "the wrong banks are on")
        PreviewFeatures.use(["dealsChase"])
        check(DealsBank.allOn == [.usbank], "Chase didn't switch off")
        PreviewFeatures.use(["dealsUSBank", "dealsAmex"])
        check(DealsBank.allOn == [.chase] && !PreviewFeatures.on(.dealsAmex), "U.S. Bank didn't switch off")
        PreviewFeatures.use(["deals"])
        check(DealsBank.allOn.isEmpty, "Deals didn't switch off")
        PreviewFeatures.use([])
        check(DealsBank.allOn == every, "Deals didn't come back")
    }
}

try await checks()
print("passed")
