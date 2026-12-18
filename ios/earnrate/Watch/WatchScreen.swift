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
    }

    struct Row: Equatable, Identifiable {
        let id: String
        // What a pushed screen is opened for. Here's names its arrival, so a
        // newer store never shows under a screen opened for an older one.
        let key: String
        let label: String
        let pick: Pick?
        // With no pick: the phone's reason, when it sent one.
        let reason: String?
        // With no pick: the answer needs the phone (a condition the Watch
        // can't carry, or a store it isn't sure of).
        let onPhone: Bool
        let expires: Date?

        var here: Bool { id == WatchScreen.hereId }

        // The list shows one condition; the rest are a tap away.
        var more: Int { max(0, (pick?.conditions.count ?? 0) - 1) }

        // VoiceOver reads the card, what it's for and every condition together.
        var spoken: String {
            let parts = if let pick {
                [label, "\(pick.name), \(pick.rate)"] + pick.conditions
            } else {
                [label] + [reason].compactMap { $0 } + (onPhone ? [WatchScreen.checkPhone] : [])
            }
            return parts.map { $0.hasSuffix(".") ? String($0.dropLast()) : $0 }.joined(separator: ". ")
        }

        // While the Watch hides private text (locked, Always On): what the
        // row is for, never a store, card, rate or reason.
        var spokenPrivately: String { here ? "Here" : label }
    }

    enum Route: Hashable {
        case answer(String)
        case explain(String)

        var key: String {
            switch self {
            case .answer(let key), .explain(let key): key
            }
        }
    }

    static let hereId = "here"
    static let checkPhone = "Check on iPhone"

    let message: Message?
    let here: Row?
    let everyday: [Row]
    let places: [Row]
    let updated: Date
    // When this changes with no new snapshot: Here expires, or the day's
    // picks do.
    let next: Date?

    init(_ snapshot: WatchSnapshot, now: Date, zone: TimeZone = .current) {
        updated = Date(timeIntervalSince1970: Double(snapshot.generated) / 1000)
        guard let tables = snapshot.tables, tables.state != .empty, tables.state != .invalid,
              snapshot.current(at: now, zone: zone)
        else {
            message = snapshot.tables?.state == .empty ? .addCards : .openPhone
            here = nil
            everyday = []
            places = []
            next = nil
            return
        }
        message = nil
        let rules = tables.rules ?? []
        everyday = tables.everyday.map { Self.row($0, rules: rules) }
        places = tables.kinds.map { Self.row($0, rules: rules) }
        here = tables.here.flatMap { $0.fresh(at: now) ? Self.row($0, rules: rules) : nil }
        next = [here?.expires, snapshot.until].compactMap { $0 }.min()
    }

    func row(_ key: String) -> Row? {
        ([here].compactMap { $0 } + everyday + places).first { $0.key == key }
    }

    // Whether a pushed screen still has something to show: its row, and for
    // an explanation, the row's pick.
    func shows(_ route: Route) -> Bool {
        guard let row = row(route.key) else { return false }
        if case .explain = route { return row.pick != nil }
        return true
    }

    private static func row(_ row: WatchRow, rules: [WatchRule]) -> Row {
        let rule = row.rule.flatMap { rules.indices.contains($0) ? rules[$0] : nil }
        let pick: Pick? = if row.cardId != nil, let name = row.name, let rate = row.rate {
            Pick(name: name, rate: rate, conditions: row.conditions, rule: rule)
        } else {
            nil
        }
        return Row(
            id: row.id,
            key: row.id == hereId ? "\(row.id)|\(row.expires ?? 0)|\(row.label)" : row.id,
            label: row.label,
            pick: pick,
            reason: pick == nil ? row.reason : nil,
            onPhone: pick == nil && (row.open != nil || row.reason == nil),
            expires: row.expires.map { Date(timeIntervalSince1970: Double($0) / 1000) }
        )
    }
}
