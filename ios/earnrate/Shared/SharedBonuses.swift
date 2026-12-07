import Foundation

// The welcome bonuses as the engine worked them out for the bonus widget
// (the `bonusWidget` call in ios/engine/entry.ts): each tracked bonus on
// each of the next mornings, so "days left" counts down without the app.
nonisolated struct BonusSnapshot: Codable {
    struct Pace: Codable, Hashable {
        let short: String
        let verdict: String
        let behind: Bool
    }

    struct Bonus: Codable, Hashable, Identifiable {
        let cardId: String
        let name: String
        let fullName: String
        let art: CardArt
        let progress: String
        let figure: String
        let of: String?
        let fraction: Double?
        let days: String?
        let pace: Pace?
        let posts: String?
        var id: String { cardId }
    }

    struct Morning: Codable {
        let day: String
        let bonuses: [Bonus]
    }

    let title: String
    let days: [Morning]
    let empty: WidgetSnapshot.Empty

    // A day's bonuses: the last morning worked out that has started.
    func bonuses(on day: String) -> [Bonus] {
        (days.last { $0.day <= day } ?? days.first)?.bonuses ?? []
    }
}

extension BonusSnapshot.Bonus {
    // The widget's placeholder, for the gallery and the app's preview with
    // nothing tracked. Only ever drawn redacted, so none of its words show:
    // it gives the gray bars the shape of a bonus part spent.
    static let sample = BonusSnapshot.Bonus(
        cardId: "",
        name: "Card name here",
        fullName: "",
        art: CardArt(color: "#b8b2aa", chip: "#d9c89c", light: true),
        progress: "$0,000 of $0,000",
        figure: "$0,000",
        of: "of $0,000",
        fraction: 0.45,
        days: "00 days left",
        pace: nil,
        posts: nil
    )
}

// The bonus widget's file in the App Group's container, beside the cheat
// sheet's. The app writes it with the cheat sheet; the widget only reads it.
nonisolated enum SharedBonuses {
    private static var url: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: SharedSheet.group)?
            .appending(path: "bonuses.json")
    }

    static func read() -> BonusSnapshot? {
        guard let url, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(BonusSnapshot.self, from: data)
    }

    static func write(_ data: Data) throws {
        guard let url else { throw CocoaError(.fileNoSuchFile) }
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}

// A tap on a bonus in the widget: that card's welcome bonus settings.
nonisolated enum BonusLink {
    static func url(card id: String) -> URL {
        var parts = URLComponents()
        parts.scheme = "earnrate"
        parts.host = "bonus"
        parts.queryItems = [URLQueryItem(name: "card", value: id)]
        return parts.url ?? AppLink.sheet.url
    }

    static func card(_ url: URL) -> String? {
        guard url.scheme == "earnrate", url.host() == "bonus",
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let id = parts.queryItems?.first(where: { $0.name == "card" })?.value, !id.isEmpty
        else { return nil }
        return id
    }
}
