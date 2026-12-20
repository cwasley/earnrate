import Foundation

// The cheat sheet as the engine worked it out for the widgets (the
// `widgets` call in ios/engine/entry.ts): this quarter's and the next's.
nonisolated struct WidgetSnapshot: Codable {
    struct Row: Codable, Hashable, Identifiable {
        let label: String
        let query: String?
        let name: String
        let rate: String
        let line: String
        // Optional so a file written by an earlier build still reads.
        let short: String?
        let shortLine: String?
        // The travel site the rate needs ("Chase Travel"). Optional so a
        // file written by an earlier build still reads.
        let via: String?
        // The site without its issuer ("Travel"), for a line where the card's
        // name and the whole site don't fit. Optional like `via`.
        let viaShort: String?
        let art: CardArt?
        var id: String { label }
    }

    struct Sheet: Codable {
        let from: String
        let until: String
        let title: String
        let quarter: String
        let scope: String
        let rows: [Row]
        // Easy mode's cards for this sheet's purchases. Absent, the widget
        // shows the sheet as always.
        var easy: EasyField? = nil

        // A Lock Screen widget keeps the label it was set to, so a renamed
        // row is found by its new label; when even that is gone (or nothing
        // was picked), the first row, which says its own label.
        func row(for label: String?) -> Row? {
            var asked = label
            for _ in 0...WidgetSnapshot.renamedRows.count {
                guard let current = asked else { break }
                if let row = rows.first(where: { $0.label == current }) { return row }
                asked = WidgetSnapshot.renamedRows[current]
            }
            return rows.first
        }

        // What a purchase widget shows with Easy mode on, on `day`: the
        // saved rules' card for the label it was set to (or the label it
        // was renamed to), else the prompt to open the app, named for that
        // purchase when the sheet has it. Never another row's card. Nil
        // when Easy mode isn't on.
        func easyPick(for label: String?, on day: String) -> EasyPick? {
            guard let easy else { return nil }
            let named = current(label)
            guard case .shown(let shown) = easy else {
                return .prompt(.init(text: EasyPick.fallback.text, short: EasyPick.fallback.short, label: named))
            }
            let prompt = EasyPick.Prompt(text: shown.prompt, short: shown.promptShort, label: named)
            guard day <= shown.until, let named, let row = shown.rows.first(where: { $0.label == named }) else {
                return .prompt(prompt)
            }
            return .card(row, mode: shown.mode, prompt: prompt)
        }

        // The sheet's own label for one a widget was set to, through any
        // renames; nil, never the first row, when it's gone.
        private func current(_ label: String?) -> String? {
            var asked = label
            for _ in 0...WidgetSnapshot.renamedRows.count {
                guard let label = asked else { break }
                if rows.contains(where: { $0.label == label }) { return label }
                asked = WidgetSnapshot.renamedRows[label]
            }
            return nil
        }
    }

    // Easy mode beside one sheet (the engine's `easyWidget`). Read
    // leniently: a field this build can't read, of a newer version or with
    // an `until` the timeline can't date, shows the prompt and never costs
    // the sheet.
    struct Easy: Codable, Hashable {
        static let version = 1

        struct Row: Codable, Hashable {
            let label: String
            let name: String
            let short: String
            let art: CardArt?
        }

        let version: Int
        let until: String
        let mode: String
        let prompt: String
        let promptShort: String
        let rows: [Row]
    }

    enum EasyField: Codable, Hashable {
        case shown(Easy)
        case unreadable

        init(from decoder: Decoder) throws {
            if let easy = try? Easy(from: decoder), easy.version == Easy.version,
               Day.date(easy.until).map(Day.text) == easy.until {
                self = .shown(easy)
            } else {
                self = .unreadable
            }
        }

        func encode(to encoder: Encoder) throws {
            if case .shown(let easy) = self { try easy.encode(to: encoder) }
        }
    }

    enum EasyPick: Hashable {
        struct Prompt: Hashable {
            let text: String
            let short: String
            var label: String? = nil

            // The inline widget's line when it fits: the purchase beside the prompt.
            var inline: String? { label.map { "\($0) · \(short)" } }
        }

        // Only for a field this build can't read, which has no words of its own.
        static let fallback = Prompt(text: "Open earnrate", short: "Open earnrate")

        // The prompt comes along for a name too long to show whole.
        case card(Easy.Row, mode: String, prompt: Prompt)
        case prompt(Prompt)
    }

    // Cheat sheet rows renamed since a widget could be set to them, old
    // label to new. Add a line for each rename; never remove one.
    static let renamedRows: [String: String] = [
        "Travel": "Flights & travel",
    ]

    // What to say instead of a sheet when no cards are saved.
    struct Empty: Codable, Hashable {
        let text: String
        let short: String
    }

    let sheets: [Sheet]
    // Optional so a file written by an earlier build still reads.
    let empty: Empty?
    let purchases: [String]?

    // The sheet for a day: the last one that has started.
    func sheet(on day: String) -> Sheet? {
        sheets.last { $0.from <= day } ?? sheets.first
    }

    // The purchases a Lock Screen widget can be set to.
    var purchaseLabels: [String] {
        purchases ?? sheets.first?.rows.map(\.label) ?? []
    }

    // The morning after each entry's Easy cards run out, when that comes
    // before the next entry starts: the purchase widget's prompt from then.
    static func easyEnds(_ entries: [(date: Date, sheet: Sheet?)]) -> [(date: Date, sheet: Sheet)] {
        entries.indices.compactMap { i in
            guard let sheet = entries[i].sheet, case .shown(let easy)? = sheet.easy,
                  let end = Day.date(easy.until),
                  let after = Calendar.current.date(byAdding: .day, value: 1, to: end),
                  after > entries[i].date,
                  i + 1 == entries.count || after < entries[i + 1].date
            else { return nil }
            return (after, sheet)
        }
    }
}

// The one file the app and its widgets share, in the App Group's container.
// The app writes it whenever the wallet or the card data changes; the
// widgets only read it, so they never run the engine. It holds the cheat
// sheet alone, never the wallet.
nonisolated enum SharedSheet {
    static let group = "group.dev.earnrate.app"

    private static var url: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
            .appending(path: "cheat-sheet.json")
    }

    static func read() -> WidgetSnapshot? {
        guard let url, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
    }

    // Readable while the phone is locked after its first unlock, since Lock
    // Screen widgets draw then.
    static func write(_ data: Data) throws {
        guard let url else { throw CocoaError(.fileNoSuchFile) }
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

// Links into the app from its widgets: a purchase's answer, the cheat
// sheet itself, Easy mode's saved rules, Card for here, or the store a
// shopping trip's Live Activity shows, by the random link the app made for
// that stop. No link carries a card, rule, place or amount.
nonisolated enum AppLink: Equatable {
    case answer(String)
    case sheet
    case easy
    case here
    case pick(String)

    private static let scheme = "earnrate"

    var url: URL {
        var parts = URLComponents()
        parts.scheme = Self.scheme
        switch self {
        case .answer(let query):
            parts.host = "answer"
            parts.queryItems = [URLQueryItem(name: "q", value: query)]
        case .sheet:
            parts.host = "sheet"
        case .easy:
            parts.host = "easy"
        case .here:
            parts.host = "here"
        case .pick(let link):
            parts.host = "pick"
            parts.queryItems = [URLQueryItem(name: "k", value: link)]
        }
        return parts.url ?? URL(string: "\(Self.scheme)://sheet")!
    }

    init?(_ url: URL) {
        guard url.scheme == Self.scheme, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        switch parts.host {
        case "answer":
            guard let query = parts.queryItems?.first(where: { $0.name == "q" })?.value, !query.isEmpty else { return nil }
            self = .answer(query)
        case "sheet":
            self = .sheet
        case "easy":
            self = .easy
        case "here":
            self = .here
        case "pick":
            guard let link = parts.queryItems?.first(where: { $0.name == "k" })?.value.flatMap(UUID.init(uuidString:)) else { return nil }
            self = .pick(link.uuidString)
        default:
            return nil
        }
    }
}
