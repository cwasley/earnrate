import Foundation

// The one store a paired Watch's Here may name: the latest stop at a single
// watched place, taken from the same arrivals store nudges and a Lock Screen
// trip decide, whether or not that stop nudged, and never counted or
// alerted. In memory only, for five minutes from when the phone got there
// at most; the place's id and where it is stay on the phone, and only its
// name, kind and the store its nudge is about (earnrate's id) go to the
// engine's `watch`.
nonisolated struct WatchArrival: Equatable {
    struct Store: Equatable {
        let place: String // the watched place's id
        let query: String
        let kind: String?
        // The store its nudge is about, when that names one (`Arrival`):
        // the same store the stop's nudge and Lock Screen pick name.
        let merchantId: String?
        let seen: Date

        var expires: Date { seen.addingTimeInterval(WatchArrival.lasts) }
    }

    typealias Entry = (place: String, query: String, kind: String?, merchantId: String?, date: Date)

    // WATCH_HERE_MS in ios/engine/watch-tables.ts.
    static let lasts: TimeInterval = 5 * 60
    // A callback's time can run a little ahead of the phone's clock.
    static let skew: TimeInterval = 60

    // Off in Release until the Watch's privacy copy ships: no store goes to
    // a Watch from a Release build.
    #if DEBUG
    static let offered = true
    #else
    static let offered = false
    #endif

    private(set) var store: Store?
    // The newest time reported: a callback older than it never replaces Here.
    private var latest: Date?
    // Each place's last exit, so a late callback from before it is let go;
    // kept only as long as an arrival could still show.
    private var exits: [String: Date] = [:]

    init() {}

    // Each change below returns true when what the Watch should show changed.

    // Places iOS reported together, each at the time it says the phone got
    // there. One place is Here, from its first report; a repeat for the
    // store shown keeps that time. Several at once are ambiguous: Here goes
    // until one stands out. Late, out-of-order or already-left reports are
    // let go first, so they can't hide the others.
    mutating func arrived(_ entries: [Entry], now: Date) -> Bool {
        prune(now)
        let current = entries.filter { entry in
            entry.date <= now.addingTimeInterval(Self.skew)
                && now < entry.date.addingTimeInterval(Self.lasts)
                && latest.map { entry.date >= $0 } ?? true
                && exits[entry.place].map { entry.date > $0 } ?? true
        }
        guard let date = current.map(\.date).min(), let newest = current.map(\.date).max() else { return false }
        latest = max(latest ?? newest, newest)
        let places = Set(current.map(\.place))
        guard places.count == 1, let entry = current.first else { return clear() }
        if let shown = self.store(at: now), shown.place == entry.place { return false }
        // The engine's `hereRow` takes no stop later than its `now`.
        let next = Store(place: entry.place, query: entry.query, kind: entry.kind, merchantId: entry.merchantId,
                         seen: min(date, now))
        let changed = store != next
        store = next
        return changed
    }

    // The phone left a place. An exit from before its stop belongs to an
    // earlier visit.
    mutating func left(_ place: String, on date: Date, now: Date) -> Bool {
        prune(now)
        exits[place] = max(exits[place] ?? date, date)
        guard let store, store.place == place, date >= store.seen else { return false }
        return clear()
    }

    // The places still watched and not muted: a store no longer among them
    // stops being Here.
    mutating func keep(_ places: Set<String>) -> Bool {
        guard let store, !places.contains(store.place) else { return false }
        return clear()
    }

    // Here's five minutes are up: the store goes, and what orders later
    // callbacks stays.
    mutating func expire(now: Date) -> Bool {
        guard let store, now >= store.expires else { return false }
        return clear()
    }

    // Location access lost or the wallet replaced: as `clear`, and an
    // arrival from before now, even one already queued, is let go.
    mutating func reset(now: Date) -> Bool {
        latest = max(latest ?? now, now)
        return clear()
    }

    // Monitoring off, a trip started or ended, or the delivery or mode
    // changed.
    mutating func clear() -> Bool {
        guard store != nil else { return false }
        store = nil
        return true
    }

    // Here as of `now`: nil once its five minutes are up.
    func store(at now: Date) -> Store? {
        guard let store, store.seen <= now.addingTimeInterval(Self.skew), now < store.expires else { return nil }
        return store
    }

    // The engine's `WatchStore`.
    func field(at now: Date) -> [String: Any]? {
        guard let store = store(at: now) else { return nil }
        var field: [String: Any] = [
            "query": store.query,
            "seen": Int64((store.seen.timeIntervalSince1970 * 1000).rounded(.down)),
        ]
        if let kind = store.kind { field["kind"] = kind }
        if let merchantId = store.merchantId { field["merchantId"] = merchantId }
        return field
    }

    private mutating func prune(_ now: Date) {
        exits = exits.filter { now < $0.value.addingTimeInterval(Self.lasts + Self.skew) }
    }
}
