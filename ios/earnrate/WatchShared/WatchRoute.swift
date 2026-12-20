import Foundation

// Where a complication's or Smart Stack card's tap opens the Watch app: one
// everyday row or kind of place, by the engine's id for it, Here, or the
// tracked bonuses. A link never names a store, card or amount, and one that
// isn't exactly this shape opens the list.
nonisolated enum WatchRoute: Equatable {
    case row(String)
    case place(String)
    case here
    case bonuses

    static let scheme = "earnrate-watch"

    var url: URL {
        var parts = URLComponents()
        parts.scheme = Self.scheme
        switch self {
        case .bonuses:
            parts.host = "bonuses"
        case .here:
            parts.host = "here"
        case .row(let id):
            parts.host = "row"
            parts.queryItems = [URLQueryItem(name: "id", value: id)]
        case .place(let id):
            parts.host = "place"
            parts.queryItems = [URLQueryItem(name: "id", value: id)]
        }
        return parts.url!
    }

    init?(_ url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == Self.scheme, parts.path.isEmpty, parts.fragment == nil
        else { return nil }
        let items = parts.queryItems ?? []
        switch parts.host {
        case "bonuses" where items.isEmpty:
            self = .bonuses
        case "here" where items.isEmpty:
            self = .here
        case "row", "place":
            guard items.count == 1, let item = items.first, item.name == "id", let id = item.value else { return nil }
            if parts.host == "row", Self.everyday(id) {
                self = .row(id)
            } else if parts.host == "place", Self.kind(id) {
                self = .place(id)
            } else {
                return nil
            }
        default:
            return nil
        }
    }

    // The ids the engine gives everyday rows: `category:<id>`,
    // `merchant:<id>` and `abroad`. Here and kinds of place have none here.
    static func everyday(_ id: String) -> Bool {
        if id == "abroad" { return true }
        let parts = id.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
        guard id.count <= 64, parts.count == 2, ["category", "merchant"].contains(parts[0]) else { return false }
        let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789._-")
        return !parts[1].isEmpty && parts[1].allSatisfy { allowed.contains($0) }
    }

    // A kind of place's row id: `kind:<category>`, or `kind:<category>|<place>`
    // for a place a category names ("Coffee shop").
    static func kind(_ id: String) -> Bool {
        guard id.count <= 64, id.hasPrefix("kind:") else { return false }
        let key = id.dropFirst(5).split(separator: "|", maxSplits: 1, omittingEmptySubsequences: false)
        let allowed = Set("abcdefghijklmnopqrstuvwxyz0123456789._-")
        let words = Set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ ")
        guard let category = key.first, !category.isEmpty, category.allSatisfy({ allowed.contains($0) }) else { return false }
        guard key.count == 2 else { return true }
        let place = key[1]
        return !place.isEmpty && place.first != " " && place.allSatisfy { words.contains($0) }
    }
}
