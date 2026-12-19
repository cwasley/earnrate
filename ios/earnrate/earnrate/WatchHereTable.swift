import Foundation

// The Watch's picks worked out while the wallet could be read (the engine's
// `watchPrepared`), so an arrival or exit while the phone is locked still
// reaches the Watch: the table with no Here, and for each watched place the
// table with its Here and that Here's route. In memory only, never in a
// file, the wallet or its iCloud copy. Good only for the generation it was
// made in (`WatchHereTable`), the day, zone, country and card data it was
// made for (`basis`), and the Watch link and pairing it was made for.
nonisolated struct WatchPrepared {
    // A token issued for one of the table's rows, as `WatchBooking.Issued`,
    // with the card it's for.
    struct Token: Equatable {
        let token: String
        let generation: Int
        let cardId: String
        var ticket: Int? = nil
    }

    struct Place {
        let query: String
        let kind: String?
        let exact: Bool
        let merchantId: String?
        let compact: [String: Any]? // nil: the table with no Here stands
        let route: [String: Any]?
    }

    // Here as store nudges have it now: the place, its name, kind,
    // exactness and store as it's watched now, and when the phone got there.
    struct Here: Equatable {
        let place: String
        let query: String
        let kind: String?
        let exact: Bool
        let merchantId: String?
        let seen: Date
    }

    let generation: Int
    let basis: String
    let link: Int // the Watch link's generation
    let pairing: String?
    let catalog: String
    // The wallet generation the tokens were issued under; nil without
    // booking, and then no Here gets a token either.
    let booking: Int?
    let tokens: [String: Token] // by row id
    let base: [String: Any]
    let places: [String: Place]

    // `result` is the engine's `watchPrepared`; `asked` the places it was
    // asked for, as watched then.
    init?(_ result: [String: Any], asked: [Watched], generation: Int,
          basis: String, link: Int, pairing: String?, catalog: String, booking: Int?, tokens: [String: Token]) {
        guard let base = result["compact"] as? [String: Any], let found = result["places"] as? [String: Any] else { return nil }
        var places: [String: Place] = [:]
        for place in asked {
            guard let entry = found[place.id] as? [String: Any] else { continue }
            places[place.id] = Place(query: place.query, kind: place.kind, exact: place.exact, merchantId: place.merchantId,
                                     compact: entry["compact"] as? [String: Any], route: entry["route"] as? [String: Any])
        }
        self.generation = generation
        self.basis = basis
        self.link = link
        self.pairing = pairing
        self.catalog = catalog
        self.booking = booking
        self.tokens = tokens
        self.base = base
        self.places = places
    }

    // What the Watch is sent for Here now: that place's table with Here's
    // time moved to the stop's, while the place is watched as it was when
    // the table was made; otherwise, or with no Here, the table with no
    // Here. The tokens go only on rows that still pick their card. `stale`:
    // a Here the table wasn't made for, which the unlock still owes.
    func shown(_ here: Here?) -> (compact: [String: Any], route: [String: Any]?, tokens: [String: Token], stale: Bool) {
        var compact = base
        var route: [String: Any]?
        var stale = false
        if let here {
            if let place = places[here.place], place.query == here.query, place.kind == here.kind, place.exact == here.exact,
               place.merchantId == here.merchantId {
                if var table = place.compact, var row = table["here"] as? [String: Any] {
                    // WATCH_HERE_MS after the stop, as the engine's `hereRow` has it.
                    row["expires"] = NSNumber(value: Self.ms(here.seen) + Int64(WatchArrival.lasts * 1000))
                    table["here"] = row
                    compact = table
                    route = place.route
                }
            } else {
                stale = true
            }
        }
        var cards: [String: String] = [:]
        for list in ["everyday", "kinds"] {
            for row in compact[list] as? [[String: Any]] ?? [] {
                if let id = row["id"] as? String, let card = row["cardId"] as? String { cards[id] = card }
            }
        }
        return (compact, route, tokens.filter { cards[$0.key] == $0.value.cardId }, stale)
    }

    typealias Watched = (id: String, query: String, kind: String?, exact: Bool, merchantId: String?)

    // Whether two lists of watched places, as `StoreNudges.watchPlaces`
    // gives them, have the same places, names, kinds, exactness and stores.
    static func samePlaces(_ a: [Watched], _ b: [Watched]) -> Bool {
        let key = { (list: [Watched]) in
            Dictionary(list.map {
                ($0.id, [$0.query, $0.kind.map { "k" + $0 } ?? "", $0.exact ? "exact" : "", $0.merchantId ?? ""])
            }, uniquingKeysWith: { first, _ in first })
        }
        return a.count == b.count && key(a) == key(b)
    }

    static func ms(_ date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 * 1000).rounded(.down))
    }

    // What a token adds to its route.
    static let issueKeys: Set<String> = ["token", "pairing", "generation", "expires", "issued"]

    static func sameRoute(_ token: [String: Any], _ route: [String: Any]) -> Bool {
        let a = token.filter { !issueKeys.contains($0.key) }
        let b = route.filter { !issueKeys.contains($0.key) }
        return NSDictionary(dictionary: a).isEqual(to: b)
    }
}

// Here tokens issued while the booking file couldn't be read (it's
// completely protected), as the engine's `WatchToken`: kept in memory until
// the next unlock saves them (`WatchBooking.adopt`). One already held for the
// same route, pairing and generation is kept, with the later expiry.
nonisolated struct WatchHeldTokens {
    // WatchBooking.retry: a token outlives its row by the Watch's retry window.
    static let retry: TimeInterval = 7 * 24 * 60 * 60

    private(set) var tokens: [[String: Any]] = []

    mutating func issue(_ route: [String: Any], pairing: String, generation: Int, expires: Int64, now: Date,
                        name: () -> String = { UUID().uuidString }) -> String {
        let ms = WatchPrepared.ms(now)
        let keep = Int64(Self.retry * 1000)
        tokens.removeAll { (($0["expires"] as? NSNumber)?.int64Value ?? 0) + keep < ms }
        if let at = tokens.firstIndex(where: {
            $0["pairing"] as? String == pairing && ($0["generation"] as? NSNumber)?.intValue == generation
                && (($0["expires"] as? NSNumber)?.int64Value ?? 0) >= ms && WatchPrepared.sameRoute($0, route)
        }), let token = tokens[at]["token"] as? String {
            let was = (tokens[at]["expires"] as? NSNumber)?.int64Value ?? 0
            tokens[at]["expires"] = NSNumber(value: max(was, expires))
            return token
        }
        var token = route
        let named = name()
        token["token"] = named
        token["pairing"] = pairing
        token["generation"] = generation
        token["expires"] = NSNumber(value: expires)
        token["issued"] = NSNumber(value: ms)
        tokens.append(token)
        return named
    }

    mutating func take() -> [[String: Any]] {
        defer { tokens = [] }
        return tokens
    }

    // Ones the unlock couldn't save yet, kept for the next.
    mutating func putBack(_ taken: [[String: Any]]) {
        let names = Set(tokens.compactMap { $0["token"] as? String })
        tokens = taken.filter { !names.contains($0["token"] as? String ?? "") } + tokens
    }
}

// The one prepared table and the Here tokens held while locked, as
// ShoppingSession keeps the trip's table: `invalidate` before the wallet,
// its spending, the card data or the watched places change, so a table
// begun before is refused and no Here shows until one made after is in.
final class WatchHereTable {
    static let shared = WatchHereTable()

    private(set) var generation = 0
    private var prepared: WatchPrepared?
    var held = WatchHeldTokens()

    func invalidate() {
        generation += 1
        prepared = nil
    }

    @discardableResult
    func use(_ table: WatchPrepared) -> Bool {
        guard table.generation == generation else { return false }
        prepared = table
        return true
    }

    // The table for this day, zone, country and card data, and this Watch
    // link and pairing; nil when one must be made first.
    func current(basis: String, link: Int, pairing: String?) -> WatchPrepared? {
        guard let prepared, prepared.generation == generation, prepared.basis == basis,
              prepared.link == link, prepared.pairing == pairing
        else { return nil }
        return prepared
    }
}
