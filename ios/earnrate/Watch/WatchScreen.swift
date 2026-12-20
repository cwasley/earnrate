import Foundation

// What the Watch app shows from its cached snapshot at one moment: the rows
// while they're current, Here only while it's fresh, or the message that
// takes their place.
nonisolated struct WatchScreen: Equatable {
    enum Message: Equatable {
        case addCards, openPhone

        var text: String {
            self == .addCards ? "Add cards on iPhone" : "Open earnrate on iPhone"
        }
    }

    struct Pick: Equatable {
        let name: String
        let rate: String
        let conditions: [String]
        let rule: WatchRule?
        var color: String? = nil
    }

    // A tracked welcome bonus, in the engine's order, as recorded.
    struct Bonus: Equatable, Identifiable {
        let id: String
        let name: String
        let fullName: String
        let figure: String
        let of: String?
        let fraction: Double?
        let days: String?
        let posts: String?
        let color: String?

        var spoken: String {
            ([fullName, [figure, of].compactMap { $0 }.joined(separator: " ")] + [days, posts].compactMap { $0 })
                .joined(separator: ". ")
        }
    }

    // What a purchase from a row is sent with: the row's token, the card it
    // showed and, where the row has one, its typical ticket in cents.
    struct Record: Equatable, Hashable {
        let token: String
        let generation: Int
        let cardId: String
        let name: String
        let ticket: Int?
    }

    struct Row: Equatable, Identifiable {
        let id: String
        // What a pushed screen is opened for. Here's names its arrival, so a
        // newer store never shows under a screen opened for an older one.
        let key: String
        let label: String
        let pick: Pick?
        // With no pick: the phone's reason, when it sent one, and the few
        // words the list shows for it.
        let reason: String?
        let tag: String?
        // With no pick: the answer needs the phone (a condition the Watch
        // can't carry, or a store it isn't sure of).
        let onPhone: Bool
        let expires: Date?
        // With a pick the phone issued a token for.
        var record: Record? = nil

        var here: Bool { id == WatchScreen.hereId }

        // The list's one short line beside the rate or under the label: how
        // many conditions come with the pick, or a few words in place of
        // one. The row's own screen says them all.
        var marker: String? {
            if let pick { return WatchWords.conditions(pick.conditions.count) }
            if let tag { return tag }
            if let reason, reason.count <= WatchScreen.shortReason { return reason }
            return onPhone ? nil : "No pick"
        }

        // VoiceOver reads the card, what it's for and every condition together.
        var spoken: String {
            let parts = if let pick {
                [label, "\(pick.name), \(pick.rate)"] + pick.conditions
            } else {
                [label] + [reason].compactMap { $0 } + (needsPhonePrompt ? [WatchScreen.checkPhone] : [])
            }
            return parts.map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 }.joined(separator: ". ")
        }

        private var needsPhonePrompt: Bool {
            let ending = reason?.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            return onPhone && ending?.hasSuffix(WatchScreen.checkPhone.lowercased()) != true
        }

        // While the Watch hides private text (locked, Always On): what the
        // row is for, never a store, card, rate or reason.
        var spokenPrivately: String { here ? "Here" : label }
    }

    // A purchase's screen: its event, and the amount and card while the
    // Watch still knows them.
    struct Shown: Hashable {
        let event: String
        let cents: Int?
        let estimate: Bool
        let name: String?
    }

    enum Route: Hashable {
        case answer(String)
        case explain(String)
        case bonuses
        // Amount entry for a row, bound to the token it showed; `delivery`,
        // the nudge whose I used it opened it.
        case record(String, token: String, delivery: String? = nil)
        case purchases
        case purchase(Shown)

        var key: String {
            switch self {
            case .answer(let key), .explain(let key), .record(let key, _, _): key
            case .bonuses: "bonuses"
            case .purchases: "purchases"
            case .purchase(let shown): "purchase|" + shown.event
            }
        }

        var isRecord: Bool {
            if case .record = self { true } else { false }
        }
    }

    static let hereId = "here"
    static let checkPhone = "Check on iPhone"
    // A reason this short ("Requires Amazon Prime.") shows on the list as it is.
    static let shortReason = 30

    let message: Message?
    let here: Row?
    // Here's store by earnrate's id, when the phone sent it.
    let hereStore: String?
    let everyday: [Row]
    let places: [Row]
    let bonuses: [Bonus]
    // Each picked card's name, by id, for purchases still on the Watch.
    let names: [String: String]
    let updated: Date
    // When this changes with no new snapshot: Here expires, or the day's
    // picks do.
    let next: Date?
    // The phone books Watch purchases.
    let recording: Bool
    let nudgeUsedOff: Bool

    init(_ snapshot: WatchSnapshot, now: Date, zone: TimeZone = .current) {
        updated = Date(timeIntervalSince1970: Double(snapshot.generated) / 1000)
        recording = snapshot.recording == true
        nudgeUsedOff = snapshot.tables?.nudgeUsedOff == true
        guard let tables = snapshot.tables, tables.state != .empty, tables.state != .invalid,
              snapshot.current(at: now, zone: zone)
        else {
            message = snapshot.tables?.state == .empty ? .addCards : .openPhone
            here = nil
            hereStore = nil
            everyday = []
            places = []
            bonuses = []
            names = [:]
            next = nil
            return
        }
        message = nil
        let rules = tables.rules ?? []
        let colors = tables.cards ?? [:]
        everyday = tables.everyday.map { Self.row($0, rules: rules, colors: colors) }
        places = tables.kinds.map { Self.row($0, rules: rules, colors: colors) }
        here = tables.here.flatMap { $0.fresh(at: now) ? Self.row($0, rules: rules, colors: colors) : nil }
        hereStore = here == nil ? nil : tables.here?.store
        var names: [String: String] = [:]
        for row in tables.everyday + tables.kinds + [tables.here].compactMap({ $0 }) {
            if let card = row.cardId, let name = row.name, names[card] == nil { names[card] = name }
        }
        self.names = names
        var seen = Set<String>()
        bonuses = tables.bonuses.compactMap { bonus in
            guard seen.insert(bonus.cardId).inserted else { return nil }
            return Bonus(
                id: bonus.cardId, name: bonus.name, fullName: bonus.fullName, figure: bonus.figure, of: bonus.of,
                fraction: bonus.fraction, days: bonus.days, posts: bonus.posts, color: colors[bonus.cardId]
            )
        }
        next = [here?.expires, snapshot.until].compactMap { $0 }.min()
    }

    func row(_ key: String) -> Row? {
        ([here].compactMap { $0 } + everyday + places).first { $0.key == key }
    }

    // Whether a pushed screen still has something to show: its row, and for
    // an explanation, the row's pick. The bonuses show while the picks do.
    func shows(_ route: Route) -> Bool {
        switch route {
        case .bonuses, .purchases, .purchase: return message == nil
        case .record(let key, let token, _): return row(key)?.record?.token == token
        case .answer, .explain: break
        }
        guard let row = row(route.key) else { return false }
        if case .explain = route { return row.pick != nil }
        return true
    }

    // The everyday row a complication opens, while it's still on the list.
    func everydayRow(_ id: String) -> Row? {
        everyday.first { $0.id == id }
    }

    private static func row(_ row: WatchRow, rules: [WatchRule], colors: [String: String]) -> Row {
        let rule = row.rule.flatMap { rules.indices.contains($0) ? rules[$0] : nil }
        let pick: Pick? = if let card = row.cardId, let name = row.name, let rate = row.rate {
            Pick(name: name, rate: rate, conditions: row.conditions, rule: rule, color: colors[card])
        } else {
            nil
        }
        let record: Record? = if pick != nil, let card = row.cardId, let name = row.name, let sent = row.purchaseToken {
            Record(token: sent.token, generation: sent.generation, cardId: card, name: name,
                   ticket: row.ticket.flatMap { $0 > 0 ? $0 : nil })
        } else {
            nil
        }
        return Row(
            id: row.id,
            key: row.id == hereId ? "\(row.id)|\(row.expires ?? 0)|\(row.label)" : row.id,
            label: row.label,
            pick: pick,
            reason: pick == nil ? row.reason : nil,
            tag: pick == nil ? row.tag : nil,
            onPhone: pick == nil && (row.open != nil || row.reason == nil),
            expires: row.expires.map { Date(timeIntervalSince1970: Double($0) / 1000) },
            record: record
        )
    }
}
