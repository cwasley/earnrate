import Foundation

// Where a complication's tap opens the Watch app: one everyday row, by the
// engine's id for it, or the tracked bonuses. A link never names a store,
// card or amount, and one that isn't exactly this shape opens the list.
nonisolated enum WatchRoute: Equatable {
    case row(String)
    case bonuses

    static let scheme = "earnrate-watch"

    var url: URL {
        var parts = URLComponents()
        parts.scheme = Self.scheme
        switch self {
        case .bonuses:
            parts.host = "bonuses"
        case .row(let id):
            parts.host = "row"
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
        case "row":
            guard items.count == 1, let item = items.first, item.name == "id",
                  let id = item.value, Self.everyday(id)
            else { return nil }
            self = .row(id)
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
}
