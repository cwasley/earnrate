import Foundation

// What the phone sends the Watch: the engine's `watch().compact`, wrapped
// with where it came from. `tables` is nil for a clear.
nonisolated struct WatchSnapshot: Codable, Equatable {
    // Raise when an older Watch app would misread a snapshot.
    static let format = 1
    // The phone's application context holds one snapshot, as JSON, here.
    static let key = "snapshot"

    let format: Int
    let pairing: String
    let generation: Int
    let revision: Int64
    let catalog: String
    let generated: Int64 // ms
    let zone: String
    var tables: WatchTables?

    enum Problem: Error {
        case unreadable
        case newer
    }

    static func decode(_ data: Data) throws -> WatchSnapshot {
        struct Format: Decodable { let format: Int }
        guard let format = try? JSONDecoder().decode(Format.self, from: data) else {
            throw Problem.unreadable
        }
        if format.format > Self.format { throw Problem.newer }
        guard format.format == Self.format,
              let snapshot = try? JSONDecoder().decode(WatchSnapshot.self, from: data),
              snapshot.valid
        else { throw Problem.unreadable }
        return snapshot
    }

    private var valid: Bool {
        guard revision > 0, !pairing.isEmpty, TimeZone(identifier: zone) != nil else {
            return false
        }
        guard let tables else { return true }
        return Self.civilDay(tables.day) != nil
    }

    // Accepted over `older` when it's for a new pairing, or later in the
    // same one. A retired wallet generation never comes back.
    func supersedes(_ older: WatchSnapshot) -> Bool {
        if pairing != older.pairing { return true }
        if generation != older.generation { return generation > older.generation }
        return revision > older.revision
    }

    // When these picks stop being shown: the end of their day, or a day after
    // they were made, whichever is first.
    var until: Date {
        let made = Date(timeIntervalSince1970: Double(generated) / 1000)
        let dayAfter = made.addingTimeInterval(24 * 60 * 60)
        guard let tables, let zone = TimeZone(identifier: zone),
              let start = Self.civilDay(tables.day)
        else { return made }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let day = calendar.date(from: DateComponents(year: start.year, month: start.month, day: start.day))
        // Not a day added to `day`: where DST skips midnight, `day` is 1 a.m.
        guard let end = day.flatMap({ calendar.dateInterval(of: .day, for: $0)?.end }) else {
            return made
        }
        return min(end, dayAfter)
    }

    // A zone change means the day may be a different one.
    func current(at now: Date, zone here: TimeZone = .current) -> Bool {
        guard tables != nil, here.identifier == zone else { return false }
        let made = Date(timeIntervalSince1970: Double(generated) / 1000)
        return now >= made.addingTimeInterval(-5 * 60) && now < until
    }

    // This snapshot without Here once Here's time is up, so the store's name
    // is kept only while it can show; nil when there's nothing to take out.
    func withoutExpiredHere(at now: Date) -> WatchSnapshot? {
        guard var tables, let here = tables.here, !here.fresh(at: now) else { return nil }
        tables.here = nil
        var snapshot = self
        snapshot.tables = tables
        return snapshot
    }

    // Foundation turns 2026-02-30 into March 2, so a day must come back as
    // it went in.
    static func civilDay(_ text: String) -> (year: Int, month: Int, day: Int)? {
        let parts = text.split(separator: "-", omittingEmptySubsequences: false)
        guard text.count == 10, parts.count == 3,
              let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]),
              (1...12).contains(month), (1...31).contains(day)
        else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        guard let date = calendar.date(from: DateComponents(year: year, month: month, day: day)) else { return nil }
        let back = calendar.dateComponents([.year, .month, .day], from: date)
        guard back.year == year, back.month == month, back.day == day else { return nil }
        return (year, month, day)
    }
}

// What the Watch asks the phone for: the person tapped Show picks, or its
// picks are missing or out of date. `pairing` is the Watch's own; a new one
// starts over on the phone. The newest generation and revision the Watch
// has go with it, so a phone that lost its count never sends one the Watch
// calls late.
nonisolated struct WatchRequest: Equatable {
    static let format = 1

    let pairing: String
    let generation: Int
    let revision: Int64

    init(pairing: String, generation: Int = 0, revision: Int64 = 0) {
        self.pairing = pairing
        self.generation = generation
        self.revision = revision
    }

    init?(_ message: [String: Any]) {
        guard message["format"] as? Int == Self.format,
              let pairing = message["pairing"] as? String, (1...64).contains(pairing.count)
        else { return nil }
        let generation = (message["generation"] as? NSNumber)?.intValue ?? 0
        let revision = (message["revision"] as? NSNumber)?.int64Value ?? 0
        guard generation >= 0, revision >= 0 else { return nil }
        self.init(pairing: pairing, generation: generation, revision: revision)
    }

    var message: [String: Any] {
        [
            "format": Self.format,
            "pairing": pairing,
            "generation": NSNumber(value: generation),
            "revision": NSNumber(value: revision),
        ]
    }
}

// `watchCompact` in ios/engine/watch-tables.ts.
nonisolated struct WatchTables: Codable, Equatable {
    enum State: String, Codable {
        case empty, invalid
        case noPick = "no-pick"
        case ready
    }

    let day: String
    let state: State
    let abroad: Bool
    let everyday: [WatchRow]
    let kinds: [WatchRow]
    var here: WatchRow?
    let bonuses: [WatchBonus]
    // Each pick's rule and confidence, by its row's `rule`; nil from a phone
    // that sent none.
    var rules: [WatchRule]? = nil
    // ms: until when the trip's Lock Screen pick shows a store, which the
    // Watch shows as a Live Activity; nil when none is known to show.
    var live: Int64? = nil
    // Card id to its color, once for each card a row or bonus names; nil
    // from a phone that sent none, and then no swatch shows.
    var cards: [String: String]? = nil
}

nonisolated struct WatchRule: Codable, Equatable {
    let rule: String
    let confidence: String
}

nonisolated struct WatchRow: Codable, Equatable {
    enum Open: String, Codable {
        case choice, phone
    }

    let id: String
    let label: String
    let cardId: String?
    let name: String?
    let rate: String?
    let conditions: [String]
    let open: Open?
    let reason: String?
    let expires: Int64? // ms; Here only
    var rule: Int? = nil
    // With no pick: a few words the lists show in the reason's place.
    var tag: String? = nil
    // The phone's token for a purchase from this row and the wallet
    // generation it was issued under; nil when none was issued.
    var token: String? = nil
    var tokenGeneration: Int? = nil

    // What a purchase from this row sends back: its token, and the token's
    // generation as the purchase's `generation`, never the snapshot's.
    var purchaseToken: (token: String, generation: Int)? {
        guard let token, let tokenGeneration else { return nil }
        return (token, tokenGeneration)
    }

    func fresh(at now: Date) -> Bool {
        guard let expires else { return true }
        return now < Date(timeIntervalSince1970: Double(expires) / 1000)
    }
}

nonisolated struct WatchBonus: Codable, Equatable {
    struct Pace: Codable, Equatable {
        let short: String
        let verdict: String
        let behind: Bool
    }

    let cardId: String
    let name: String
    let fullName: String
    let progress: String
    let figure: String
    let of: String?
    let fraction: Double?
    let days: String?
    let pace: Pace?
    let posts: String?
}

// What the face and Smart Stack may read, in the group the widgets share:
// the everyday rows' cards, colors, rates and conditions, and the first
// tracked bonus's progress, nothing else.
nonisolated struct WatchFace: Codable, Equatable {
    enum Status: String, Codable {
        case picks
        case addCards = "add-cards"
        case openPhone = "open-phone"
    }

    struct Row: Codable, Equatable {
        let id: String
        let label: String
        let name: String
        let rate: String
        let conditions: [String]
        var color: String? = nil
    }

    // The first tracked bonus in the engine's order, as recorded: estimates
    // never reach the wallet until they're confirmed.
    struct Bonus: Codable, Equatable {
        let name: String
        let figure: String
        let of: String?
        let fraction: Double?
        let days: String?
        var color: String? = nil
    }

    let status: Status
    let rows: [Row]
    let until: Int64 // ms
    let zone: String // the snapshot's
    var bonus: Bonus? = nil

    static let none = WatchFace(status: .openPhone, rows: [], until: 0, zone: "")

    init(status: Status, rows: [Row], until: Int64, zone: String, bonus: Bonus? = nil) {
        self.status = status
        self.rows = rows
        self.until = until
        self.zone = zone
        self.bonus = bonus
    }

    init(_ snapshot: WatchSnapshot?, now: Date, zone: TimeZone = .current) {
        guard let snapshot, let tables = snapshot.tables else {
            self = .none
            return
        }
        let until = Int64(snapshot.until.timeIntervalSince1970 * 1000)
        if tables.state == .empty {
            self.init(status: .addCards, rows: [], until: until, zone: snapshot.zone)
            return
        }
        guard snapshot.current(at: now, zone: zone) else {
            self = .none
            return
        }
        let colors = tables.cards ?? [:]
        let rows = tables.everyday.compactMap { row -> Row? in
            guard let name = row.name, let rate = row.rate, let card = row.cardId else { return nil }
            return Row(id: row.id, label: row.label, name: name, rate: rate, conditions: row.conditions, color: colors[card])
        }
        let bonus = tables.bonuses.first.map {
            Bonus(name: $0.name, figure: $0.figure, of: $0.of, fraction: $0.fraction, days: $0.days, color: colors[$0.cardId])
        }
        self.init(status: rows.isEmpty ? .openPhone : .picks, rows: rows, until: until, zone: snapshot.zone, bonus: bonus)
    }

    // A zone change means the day may be a different one.
    func shown(at now: Date, zone here: TimeZone = .current) -> WatchFace {
        here.identifier == zone && now.timeIntervalSince1970 * 1000 < Double(until) ? self : .none
    }

    // The row a complication was set to, while it has a pick; with none
    // set, the first pick.
    func row(_ id: String?) -> Row? {
        guard status == .picks else { return nil }
        guard let id else { return rows.first }
        return rows.first { $0.id == id }
    }

    // What the face editor offers: one purchase per everyday pick, as
    // written, whatever the time.
    var choices: [String] {
        status == .picks ? rows.map { "\($0.id)|\($0.label)" } : []
    }

    // What the face says in place of a pick.
    var message: String {
        status == .addCards ? "Add cards on iPhone" : "Open earnrate on iPhone"
    }
}

// Words the Watch app and its face share.
nonisolated enum WatchWords {
    // How many conditions come with a pick, where only the count shows: the
    // row's own screen lists them.
    static func conditions(_ count: Int) -> String? {
        switch count {
        case 0: nil
        case 1: "1 condition"
        default: "\(count) conditions"
        }
    }

    // Whole percent toward a bonus, rounded down so a bonus a dollar short
    // never reads 100%. $1,160 of $4,000 is 0.29, which times 100 is just
    // under 29 in floating point, so the nudge keeps it 29%.
    static func percent(_ fraction: Double) -> String {
        let clamped = min(max(fraction, 0), 1)
        let whole = Int((clamped * 100 + 1e-6).rounded(.down))
        return "\(clamped < 1 ? min(whole, 99) : 100)%"
    }
}
