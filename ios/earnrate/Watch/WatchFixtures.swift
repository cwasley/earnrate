#if DEBUG
import Foundation

// Snapshots and damaged caches for checks and screenshots, built around the
// engine's compact tables (tests/fixtures/watch).
nonisolated enum WatchFixtures {
    enum State: String, CaseIterable {
        case missing, corrupt, old, future, stale, cleared
    }

    static let pairing = "fixture-pairing"
    static let zone = "America/Los_Angeles"

    static func snapshot(
        _ tables: Data?,
        revision: Int64,
        generation: Int = 1,
        pairing: String = pairing,
        generated: Date,
        format: Int = WatchSnapshot.format
    ) throws -> Data {
        var object: [String: Any] = [
            "format": format,
            "pairing": pairing,
            "generation": generation,
            "revision": revision,
            "catalog": "fixture",
            "generated": Int64(generated.timeIntervalSince1970 * 1000),
            "zone": zone,
        ]
        if let tables { object["tables"] = try JSONSerialization.jsonObject(with: tables) }
        return try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    }

    // Puts `state` where the Watch app reads its snapshot, over what's there.
    static func inject(_ state: State, into store: SnapshotStore, tables: Data, now: Date) throws {
        let fresh = { (format: Int, generated: Date, tables: Data?) in
            try snapshot(tables, revision: 1, generated: generated, format: format)
        }
        let bytes: Data?
        switch state {
        case .missing: bytes = nil
        case .corrupt: bytes = try fresh(WatchSnapshot.format, now, tables).prefix(40)
        case .old: bytes = try fresh(WatchSnapshot.format - 1, now, tables)
        case .future: bytes = try fresh(WatchSnapshot.format + 1, now, tables)
        case .stale: bytes = try fresh(WatchSnapshot.format, now.addingTimeInterval(-25 * 60 * 60), tables)
        case .cleared: bytes = try fresh(WatchSnapshot.format, now, nil)
        }
        try? FileManager.default.removeItem(at: store.file)
        try? FileManager.default.removeItem(at: store.face)
        guard let bytes else { return }
        try FileManager.default.createDirectory(
            at: store.file.deletingLastPathComponent(), withIntermediateDirectories: true
        )
        try bytes.write(to: store.file, options: .atomic)
    }

    // Screens for the simulator, from `-EarnrateWatch <screen>`: the
    // picks as the app shows them, never written to the Watch's files.
    enum Screen: String, CaseIterable {
        case picks, here, long, choice, abroad
        case noPick = "no-pick"
        case empty, invalid, expired, bonus
    }

    static func launchScreen(_ arguments: [String] = ProcessInfo.processInfo.arguments, now: Date = Date()) -> WatchScreen? {
        argument("-EarnrateWatch", arguments).flatMap(Screen.init(rawValue:)).map { screen($0, now: now) }
    }

    // `-EarnrateWatchOpen <link>`: a complication's tap on the fixture screen,
    // such as `earnrate-watch://bonuses`.
    static func launchLink(_ arguments: [String] = ProcessInfo.processInfo.arguments) -> URL? {
        argument("-EarnrateWatchOpen", arguments).flatMap(URL.init(string:))
    }

    // `-EarnrateWatchFace <screen>`: the complications drawn from that
    // screen's face, never written to the widgets' file.
    static func launchFace(_ arguments: [String] = ProcessInfo.processInfo.arguments, now: Date = Date()) -> WatchFace? {
        argument("-EarnrateWatchFace", arguments).flatMap(Screen.init(rawValue:)).map { face($0, now: now) }
    }

    // `-EarnrateWatchStack <screen>`: the Smart Stack cards drawn from that
    // screen's face, never written to the widgets' file.
    static func launchStack(_ arguments: [String] = ProcessInfo.processInfo.arguments, now: Date = Date()) -> WatchFace? {
        argument("-EarnrateWatchStack", arguments).flatMap(Screen.init(rawValue:)).map { face($0, now: now) }
    }

    // `-EarnrateWatchPrivate YES`: the fixture screen or face as a locked
    // Watch draws it.
    static func launchPrivate(_ arguments: [String] = ProcessInfo.processInfo.arguments) -> Bool {
        argument("-EarnrateWatchPrivate", arguments) == "YES"
    }

    static func face(_ screen: Screen, now: Date) -> WatchFace {
        WatchFace(snapshot(screen, now: now), now: now, zone: TimeZone(identifier: zone)!)
    }

    private static func argument(_ flag: String, _ arguments: [String]) -> String? {
        guard let i = arguments.firstIndex(of: flag), i + 1 < arguments.count else { return nil }
        return arguments[i + 1]
    }

    static func screen(_ screen: Screen, now: Date) -> WatchScreen {
        WatchScreen(snapshot(screen, now: now), now: now, zone: TimeZone(identifier: zone)!)
    }

    private static func snapshot(_ screen: Screen, now: Date) -> WatchSnapshot {
        let zone = TimeZone(identifier: zone)!
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = calendar.dateComponents([.year, .month, .day], from: now)
        let day = String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
        let soon = Int64(now.addingTimeInterval(4 * 60).timeIntervalSince1970 * 1000)
        let state: WatchTables.State
        var everyday = rows
        var kinds = places
        var here: WatchRow?
        var abroad = false
        var tracked: [WatchBonus] = []
        switch screen {
        case .picks, .expired: state = .ready
        case .bonus:
            state = .ready
            tracked = bonuses
        case .here:
            state = .ready
            here = row("here", "Whole Foods Market", grocery, expires: soon)
        case .long:
            state = .ready
            let long = Pick("Credit One Bank Platinum Rewards Visa with No Annual Fee", "1% cash back", ["Purchases through PayPal earn nothing."], "1% cash back on everything", card: "credit-one-platinum-rewards-no-fee")
            here = row("here", "Whole Foods Market Columbus Circle", long, expires: soon)
            everyday[0] = row("category:grocery.supermarket", "Groceries", long)
        case .choice:
            state = .ready
            here = WatchRow(id: "here", label: WatchRow.unsure, cardId: nil, name: nil, rate: nil, conditions: [], open: .choice, reason: nil, expires: soon)
        case .abroad:
            state = .ready
            abroad = true
            everyday = [row("abroad", "Abroad", Pick("SoFi Unlimited 2%", "2x SoFi Member Rewards", [], "2x SoFi Member Rewards on everything", card: "sofi-unlimited-2"))]
        case .noPick:
            state = .noPick
            let none = "None of your cards earns rewards you can spend here."
            everyday = rows.map { WatchRow(id: $0.id, label: $0.label, cardId: nil, name: nil, rate: nil, conditions: [], open: nil, reason: none, expires: nil) }
            kinds = []
        case .empty, .invalid:
            state = screen == .empty ? .empty : .invalid
            everyday = []
            kinds = []
        }
        let named = Set(([here].compactMap { $0 } + everyday + kinds).compactMap(\.cardId) + tracked.map(\.cardId))
        let tables = WatchTables(
            day: day, state: state, abroad: abroad, everyday: everyday, kinds: kinds, here: here, bonuses: tracked,
            rules: ruleLines.map { WatchRule(rule: $0, confidence: "This is a sure answer.") },
            cards: colors.filter { named.contains($0.key) }
        )
        let made = screen == .expired ? now.addingTimeInterval(-25 * 60 * 60) : now.addingTimeInterval(-60)
        return WatchSnapshot(
            format: WatchSnapshot.format, pairing: pairing, generation: 1, revision: 1, catalog: "fixture",
            generated: Int64(made.timeIntervalSince1970 * 1000), zone: zone.identifier, tables: tables
        )
    }

    private struct Pick {
        let name: String
        let rate: String
        let conditions: [String]
        let rule: String
        let card: String

        init(_ name: String, _ rate: String, _ conditions: [String], _ rule: String, card: String) {
            self.name = name
            self.rate = rate
            self.conditions = conditions
            self.rule = rule
            self.card = card
        }
    }

    // The cards' colors as data/ gives them (src/format/card-art.ts).
    private static let colors = [
        "amex-blue-cash-preferred": "#1d3f7a",
        "amex-gold": "#d4af6a",
        "chase-sapphire-preferred": "#1f4f9c",
        "chase-freedom-flex": "#22314f",
        "citi-double-cash": "#6aa7a8",
        "credit-one-platinum-rewards-no-fee": "#1c2f5c",
        "sofi-unlimited-2": "#2d2f36",
    ]

    // A bonus partway, one whose spend isn't known, and one met.
    private static let bonuses = [
        WatchBonus(
            cardId: "amex-gold", name: "Amex Gold", fullName: "Amex Gold", progress: "$1,240 of $4,000",
            figure: "$1,240", of: "of $4,000", fraction: 0.31, days: "41 days left", pace: nil, posts: nil
        ),
        WatchBonus(
            cardId: "chase-freedom-flex", name: "Freedom Flex", fullName: "Freedom Flex", progress: "$200 spent",
            figure: "$200", of: "spent", fraction: nil, days: "62 days left", pace: nil, posts: nil
        ),
        WatchBonus(
            cardId: "chase-sapphire-preferred", name: "Sapphire Preferred", fullName: "Sapphire Preferred",
            progress: "Spend met", figure: "Spend met", of: nil, fraction: 1, days: nil, pace: nil,
            posts: "Bonus posts Dec 2026 or later"
        ),
    ]

    private static let ruleLines = [
        "6% cash back at supermarkets",
        "3x Chase Ultimate Rewards at gas stations and EV charging",
        "1x Chase Ultimate Rewards on everything else",
        "2% cash back on everything",
        "3x Chase Ultimate Rewards at drugstores and pharmacies",
        "1% cash back on everything",
        "2x SoFi Member Rewards on everything",
    ]

    private static let grocery = Pick("Amex Blue Cash Preferred", "6% cash back", [
        "U.S. purchases only.",
        "Up to $6,000 of spending a calendar year.",
        "Superstores, convenience stores, warehouse clubs and meal-kit delivery services are not supermarkets.",
    ], "6% cash back at supermarkets", card: "amex-blue-cash-preferred")
    private static let gas = Pick("Chase Sapphire Preferred", "3x Chase Ultimate Rewards", [], "3x Chase Ultimate Rewards at gas stations and EV charging", card: "chase-sapphire-preferred")

    // A row with a pick has a purchase token, as the phone stamps one while
    // booking is on, and the typical ticket where earnrate has one.
    private static func row(_ id: String, _ label: String, _ pick: Pick?, open: WatchRow.Open? = nil, reason: String? = nil, tag: String? = nil, expires: Int64? = nil, poi: [String]? = nil) -> WatchRow {
        var row = WatchRow(
            id: id, label: label, cardId: pick?.card, name: pick?.name, rate: pick?.rate,
            conditions: pick?.conditions ?? [], open: open, reason: reason, expires: expires,
            rule: pick.flatMap { ruleLines.firstIndex(of: $0.rule) }, tag: tag, poi: poi
        )
        if pick != nil {
            row.token = "fixture-token-\(id)"
            row.tokenGeneration = 1
            row.ticket = tickets[id]
        }
        return row
    }

    // ios/engine/watch-estimates.ts's tickets for these rows, in cents.
    private static let tickets = [
        "here": 6000, "category:grocery.supermarket": 6000, "kind:grocery.supermarket": 6000,
        "category:gas": 2500, "kind:gas": 2500, "kind:drugstore": 2500, "merchant:costco": 10000,
    ]

    private static let rows = [
        row("category:grocery.supermarket", "Groceries", grocery),
        row("category:dining", "Dining", nil, open: .phone, reason: "Activate Freedom Flex's bonus by Dec 14 to earn 7% here.", tag: "Activate first"),
        row("category:gas", "Gas", gas),
        row("merchant:costco", "Costco", Pick("Chase Sapphire Preferred", "1x Chase Ultimate Rewards", ["Visa only in-store.", "Assumes an in-store purchase."], "1x Chase Ultimate Rewards on everything else", card: "chase-sapphire-preferred")),
        row("merchant:netflix", "Streaming (Netflix)", nil, open: .phone),
        row("category:other", "Everything else", Pick("Citi Double Cash", "2% cash back", [], "2% cash back on everything", card: "citi-double-cash")),
    ]

    private static let places = [
        row("kind:grocery.supermarket", "Supermarket", grocery, poi: ["MKPOICategoryFoodMarket"]),
        row("kind:gas", "Gas station", gas, poi: ["MKPOICategoryGasStation"]),
        row("kind:drugstore", "Drugstore", Pick("Chase Freedom Flex", "3x Chase Ultimate Rewards", [], "3x Chase Ultimate Rewards at drugstores and pharmacies", card: "chase-freedom-flex"), poi: ["MKPOICategoryPharmacy"]),
    ]
}
#endif
