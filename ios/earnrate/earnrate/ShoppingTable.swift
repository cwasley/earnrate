import CryptoKit
import Foundation

// One Lock Screen pick, as the engine's shoppingTable made it: what the
// trip may show (store, card, one rule or limit) and the ids it was checked
// against. Lives in memory only: never in a file, the wallet or its iCloud
// copy, and the activity gets only what it shows (`shown`), never the ids.
nonisolated struct ShoppingRow: Codable, Hashable {
    struct Keys: Codable, Hashable {
        let day: String
        let merchantId: String
        let cardId: String
        let ruleId: String?
        let creditId: String?
        let capId: String?
        let period: String?
        let until: String?
    }

    let store: String
    let name: String
    let art: CardArt
    let line: String
    let limit: String?
    let keys: Keys

    // What the trip's Live Activity shows: the row without its keys.
    var shown: ShoppingAttributes.Pick {
        ShoppingAttributes.Pick(store: store, name: name, art: art, line: line, limit: limit)
    }
}

// The picks for one trip on one day, made when the trip starts with the
// phone unlocked. An arrival finds its row by the watched place's id, or by
// the named store (the engine's shoppingStore) a place found later is.
// A row is only good on the day and for the trip generation it was made
// for; anything else finds nothing rather than an old card.
nonisolated struct ShoppingTable: Equatable {
    private struct Rows: Decodable {
        struct Place: Decodable {
            let id: String
            let merchantId: String
        }

        let day: String
        let places: [Place]
        let stores: [String: ShoppingRow]
    }

    let generation: Int
    let day: String
    // What else it was made for besides the wallet (`basis(...)`): one made
    // for another day, time zone, country or card data is never used.
    let basis: String
    private var places: [String: String]
    private let stores: [String: ShoppingRow]

    init?(_ json: Data, generation: Int, basis: String = "") {
        guard let rows = try? JSONDecoder().decode(Rows.self, from: json) else { return nil }
        self.generation = generation
        self.basis = basis
        day = rows.day
        var places: [String: String] = [:]
        for place in rows.places where rows.stores[place.merchantId] != nil {
            places[place.id] = place.merchantId
        }
        self.places = places
        stores = rows.stores.filter { $0.value.keys.day == rows.day && $0.value.keys.merchantId == $0.key }
    }

    struct RequestKey: Equatable {
        let generation: Int
        let basis: String
        let wallet: SHA256.Digest?
        let fields: Data
    }

    static func localDay(_ date: Date = .now, zone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    var isEmpty: Bool { stores.isEmpty }

    static func basis(day: String, zone: String, country: String?, data: String) -> String {
        [day, zone, country ?? "US", data].joined(separator: "|")
    }

    // Places whose name changed since the table was made: their rows go.
    // A place still named exactly finds its store's row again by name.
    mutating func forget(_ ids: Set<String>) {
        for id in ids { places[id] = nil }
    }

    func row(place: String, on day: String, generation: Int) -> ShoppingRow? {
        places[place].flatMap { row(store: $0, on: day, generation: generation) }
    }

    func row(store: String, on day: String, generation: Int) -> ShoppingRow? {
        guard day == self.day, generation == self.generation else { return nil }
        return stores[store]
    }

    // What shoppingTable is asked with. A place goes by its id, name and
    // kind only: never where it is.
    static func fields(
        places: [(id: String, query: String, kind: String?, muted: Bool, exact: Bool)],
        targets: String?,
        day: String,
        zone: String = TimeZone.current.identifier,
        abroad: Bool
    ) -> [String: Any] {
        var fields: [String: Any] = [
            "places": places.map { place in
                [
                    "id": place.id,
                    "query": place.query,
                    "kind": place.kind ?? NSNull(),
                    "muted": place.muted,
                    "exact": place.exact,
                ] as [String: Any]
            },
            "today": day,
            "zone": zone,
            "abroad": abroad,
        ]
        if let targets, let parsed = try? JSONSerialization.jsonObject(with: Data(targets.utf8)) {
            fields["targets"] = parsed
        }
        return fields
    }
}

#if DEBUG
extension ShoppingRow {
    // A row that shows one of the layouts' fixtures, for the Debug probe
    // and ShoppingChecks.
    init(fixture pick: ShoppingAttributes.Pick, day: String = "") {
        self.init(
            store: pick.store, name: pick.name, art: pick.art, line: pick.line, limit: pick.limit,
            keys: Keys(day: day, merchantId: "fixture", cardId: "fixture", ruleId: nil, creditId: nil, capId: nil, period: nil, until: nil)
        )
    }
}
#endif
