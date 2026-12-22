import Foundation

// The update sheet's list: each bank, whether its page is done, and the one
// to open next. `adding` is the first time through, when a page saved on an
// earlier day still counts; an update asks for every page again. A page that
// couldn't be read on a later day than the one saved is still to do.
nonisolated struct DealsRound: Equatable {
    enum Mark { case done, next, waiting }

    struct Row: Equatable, Identifiable {
        let bank: DealsBank
        let name: String
        let card: DealCard // the one not read, or one still to do, while there is one
        let detail: String
        let note: String?
        let mark: Mark
        let failed: Bool
        var id: DealsBank { bank }
    }

    let title: String
    let rows: [Row]
    var next: Row? { rows.first { $0.mark == .next } }

    static func adding(_ screen: DealsScreen) -> Bool {
        guard let updated = screen.updated else { return true }
        return !updated.due && screen.banks.contains { bank in bank.cards.allSatisfy { $0.read == nil } }
    }

    // `picked` is the bank tapped, done or not; otherwise the first to do.
    // `since` is the day the round began: what it did stays done past midnight.
    init(banks: [DealsScreen.Bank], unread: [DealsUnread], adding: Bool, picked: DealsBank?, since: String, today: String) {
        func left(_ bank: DealsScreen.Bank) -> [DealsScreen.Bank.Held] {
            bank.cards.filter { held in
                guard let read = held.read, adding || read.day >= since else { return true }
                return unread.contains {
                    $0.bank == bank.bank && ($0.cardId ?? held.card.id) == held.card.id && $0.day > read.day
                }
            }
        }
        let next = picked ?? banks.first { !left($0).isEmpty }?.bank
        title = next == nil ? "Your deals" : adding ? "Add your deals" : "Update your deals"
        rows = banks.compactMap { bank in
            let left = left(bank)
            let failed = left.isEmpty ? nil : unread.last { $0.bank == bank.bank }
            let refused = failed.flatMap { page in bank.cards.first { $0.card.id == page.cardId } }
            guard let card = (refused ?? left.first ?? bank.cards.first)?.card else { return nil }
            let last = bank.cards.compactMap(\.read).max { $0.day < $1.day }
            return Row(
                bank: bank.bank,
                name: bank.name,
                card: card,
                detail: failed.map { $0.day == today ? "Couldn't read it today" : "Couldn't read it last time" }
                    ?? Self.detail(bank, left: left.count, card: card),
                note: last.map { read in
                    if adding { return bank.cards.map(\.count).reduce(0, +).formatted() }
                    return read.day == today ? "Today" : read.text
                },
                mark: bank.bank == next ? .next : left.isEmpty ? .done : .waiting,
                failed: failed != nil
            )
        }
    }

    private static func detail(_ bank: DealsScreen.Bank, left: Int, card: DealCard) -> String {
        let all = bank.cards.count
        let name = card.name.hasPrefix("\(bank.name) ") ? String(card.name.dropFirst(bank.name.count + 1)) : card.name
        if all == 1 { return name }
        if left == 1 { return "\(name) is left" }
        return left == 0 || left == all ? "\(all) cards" : "\(left) cards left"
    }
}

// My wallet's offer to add deals: shown while the wallet has a card from a
// bank that Not now wasn't said for. The engine names the banks.
nonisolated struct DealsOffer: Equatable {
    private(set) var refused: [String] = []

    func shows(for banks: [DealsScreen.Bank]) -> Bool {
        banks.contains { !refused.contains($0.bank.rawValue) }
    }

    mutating func refuse(_ banks: [DealsScreen.Bank]) {
        refused = Set(refused).union(banks.map(\.bank.rawValue)).sorted()
    }
}

// What the share extension is told of the cards it may be for.
nonisolated extension DealsCards {
    init(_ screen: DealsScreen, on banks: Set<DealsBank>) {
        self.init(banks: [DealsBank.chase, .usbank].filter(banks.contains), cards: screen.banks.flatMap { bank in
            bank.cards.map {
                Card(id: $0.card.id, bank: bank.bank, name: $0.card.name, colors: $0.card.art, read: $0.read?.day, kept: $0.count > 0)
            }
        })
    }
}

nonisolated extension DealsState {
    // Why the saved deals can't be shown. Never said as having none.
    var trouble: String? {
        switch self {
        case .damaged: "Your saved deals can't be opened."
        case .failed: "Your saved deals can't be opened right now. Try again later."
        case .newer: "Your deals were saved by a newer earnrate. Update the app to see them."
        case .unopened, .missing, .kept, .locked: nil
        }
    }

    // A read that failed may work next time, so deleting is offered only in
    // Settings, for one that never does.
    func offersDelete(inSettings: Bool) -> Bool { self != .failed || inSettings }
}

// The list as shown: a deal just hidden keeps its place, with Undo, until
// the list is filtered, searched or left.
nonisolated struct DealLine: Identifiable {
    struct Hidden {
        let row: DealsScreen.Row
        let index: Int
    }

    let row: DealsScreen.Row
    let hidden: Bool
    var id: String { row.key }

    static func lines(_ rows: [DealsScreen.Row], hidden: Hidden?) -> [DealLine] {
        guard let hidden else { return rows.map { DealLine(row: $0, hidden: false) } }
        var lines = rows.filter { $0.key != hidden.row.key }.map { DealLine(row: $0, hidden: false) }
        lines.insert(DealLine(row: hidden.row, hidden: true), at: min(hidden.index, lines.count))
        return lines
    }
}

// Report a problem: an email the person reads and sends, about a page that
// couldn't be read. Never a store, a deal, a card or anything on the page.
nonisolated enum DealsReport {
    static func email(_ bank: String, _ unread: DealsUnread, version: String) -> URL? {
        var lines = ["Bank: \(bank)", "earnrate: \(version)"]
        if let read = unread.read { lines.append("Deals read: \(read)") }
        if let says = unread.pageSays { lines.append("Page says: \(says)") }
        var mail = URLComponents()
        mail.scheme = "mailto"
        mail.path = "support@earnrate.dev"
        mail.queryItems = [
            URLQueryItem(name: "subject", value: "Couldn't read my \(bank) deals"),
            URLQueryItem(name: "body", value: lines.joined(separator: "\n") + "\n\n"),
        ]
        return mail.url
    }
}
