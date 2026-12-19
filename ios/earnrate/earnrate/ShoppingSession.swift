import ActivityKit
import Foundation
import Observation
import UIKit

// The shopping trip's Live Activity as the session sees it: the system's in
// the app, a fake in ShoppingChecks.
protocol ShoppingActivities: AnyObject {
    var enabled: Bool { get }
    var ids: [String] { get }
    func state(_ id: String) -> ActivityState?
    func request(_ attributes: ShoppingAttributes, stale: Date) throws -> String
    // False when there was no running activity to update.
    @discardableResult
    func update(_ id: String, _ state: ShoppingAttributes.ContentState, stale: Date?) async -> Bool
    func end(_ id: String) async
    func watch(_ changed: @escaping () -> Void)
    func observe(_ id: String, _ changed: @escaping () -> Void)
}

final class SystemShoppingActivities: ShoppingActivities {
    typealias Trip = Activity<ShoppingAttributes>

    var enabled: Bool { ActivityAuthorizationInfo().areActivitiesEnabled }
    var ids: [String] { Trip.activities.map(\.id) }

    private func find(_ id: String) -> Trip? { Trip.activities.first { $0.id == id } }

    func state(_ id: String) -> ActivityState? { find(id)?.activityState }

    func request(_ attributes: ShoppingAttributes, stale: Date) throws -> String {
        try Trip.request(
            attributes: attributes,
            content: ActivityContent(state: .waiting, staleDate: stale),
            pushType: nil
        ).id
    }

    func update(_ id: String, _ state: ShoppingAttributes.ContentState, stale: Date?) async -> Bool {
        guard let trip = find(id), trip.activityState == .active || trip.activityState == .stale else { return false }
        await trip.update(ActivityContent(state: state, staleDate: stale))
        return true
    }

    func end(_ id: String) async {
        await find(id)?.end(ActivityContent(state: .ended, staleDate: nil), dismissalPolicy: .immediate)
    }

    func watch(_ changed: @escaping () -> Void) {
        Task {
            for await _ in NotificationCenter.default.notifications(named: UIApplication.didBecomeActiveNotification) {
                changed()
            }
        }
        Task {
            for await _ in ActivityAuthorizationInfo().activityEnablementUpdates {
                changed()
            }
        }
    }

    func observe(_ id: String, _ changed: @escaping () -> Void) {
        guard let trip = find(id) else { return }
        Task {
            for await state in trip.activityStateUpdates {
                changed()
                if state == .dismissed || state == .ended { break }
            }
        }
    }

    #if DEBUG
    // `-EarnrateShoppingDemo waiting|credit|cap|rate|expired|over`: a trip's
    // Live Activity showing that fixture, for the system's own layouts on
    // the Lock Screen, in the Island and on a paired Watch. No session,
    // location, table or nudge log: the next launch ends it, as it ends
    // any trip it didn't start. A hidden view is the system's to show.
    static func demo(_ name: String, now: Date = .now) {
        guard let fixture = ShoppingFixture(rawValue: name), fixture != .hidden else { return }
        let attributes = ShoppingAttributes(started: now)
        let stale = fixture.stale ? now.addingTimeInterval(5) : attributes.deadline
        _ = try? Trip.request(attributes: attributes, content: ActivityContent(state: fixture.state, staleDate: stale), pushType: nil)
    }
    #endif
}

// The one owner of the shopping trip: started by a tap in the app, for an
// hour, showing at most one store at a time. It never renews itself, never
// revives a dismissed trip, and depends on no timer to end: every callback
// and every return to the app checks the clock first. A trip from before
// the app's process ended is ended at launch, since what it showed is gone.
@Observable final class ShoppingSession {
    static let shared = ShoppingSession(activities: SystemShoppingActivities())

    struct Trip: Equatable {
        let id: String
        let started: Date

        var attributes: ShoppingAttributes { ShoppingAttributes(started: started) }
        var deadline: Date { attributes.deadline }
    }

    struct Stop: Equatable {
        let place: String
        let arrived: Date
        let expires: Date
        let row: ShoppingRow // the pick it shows
        let link: String // random, made for this stop alone
    }

    // An arrival accepted and not yet shown. Anything that changes the trip
    // or its stop in between makes it stale.
    struct Pending: Equatable {
        let trip: String
        let generation: Int
        let table: Int
        let place: String
        let arrived: Date
        let expires: Date
    }

    enum Start: Equatable {
        case started
        case running
        case background
        case activitiesOff
        case failed
    }

    // A callback's time can run a little ahead of the phone's clock.
    static let skew: TimeInterval = 60

    private(set) var trip: Trip?
    private(set) var stop: Stop?
    private(set) var failed = false
    private(set) var generation = 0
    // Bumped at each start and end.
    private(set) var tripGeneration = 0
    // Bumped at each start and end, and whenever something a pick is made
    // from changes: a table made before is refused, and an arrival taken
    // before isn't shown.
    @ObservationIgnored private(set) var tableGeneration = 0
    #if DEBUG
    private(set) var times: [String] = []
    #endif

    @ObservationIgnored let activities: ShoppingActivities
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let newLink: () -> String
    @ObservationIgnored private var latest: Date?
    @ObservationIgnored private var sending: Task<Void, Never>?
    // The trip's picks, made from the unlocked wallet; in memory only.
    @ObservationIgnored private var table: ShoppingTable?
    // StoreNudges watches only during a trip in Lock Screen mode.
    @ObservationIgnored var changed: (() -> Void)?

    init(activities: ShoppingActivities, now: @escaping () -> Date = { .now }, link: @escaping () -> String = { UUID().uuidString }) {
        self.activities = activities
        self.now = now
        newLink = link
    }

    var running: Bool { trip != nil }

    func launch() {
        for id in activities.ids where id != trip?.id {
            send { await $0.end(id) }
        }
        activities.watch { [weak self] in self?.reconcile() }
    }

    func start(foreground: Bool) -> Start {
        reconcile()
        if trip != nil { return .running }
        guard foreground else { return .background }
        guard activities.enabled else {
            failed = true
            return .activitiesOff
        }
        let attributes = ShoppingAttributes(started: now())
        do {
            let id = try activities.request(attributes, stale: attributes.deadline)
            trip = Trip(id: id, started: attributes.started)
            stop = nil
            latest = nil
            failed = false
            generation += 1
            tripGeneration += 1
            invalidateTable()
            #if DEBUG
            times = []
            #endif
            activities.observe(id) { [weak self] in self?.reconcile() }
            changed?()
            return .started
        } catch {
            failed = true
            return .failed
        }
    }

    // False once the trip is over: past its hour, dismissed, or Live
    // Activities turned off. A stop past its time goes back to waiting.
    @discardableResult
    func reconcile() -> Bool {
        guard let trip else { return false }
        let state = activities.state(trip.id)
        guard activities.enabled, now() < trip.deadline, state == .active || state == .stale else {
            end()
            return false
        }
        if let stop, stop.expires <= now() { retire() }
        return true
    }

    // The table for this trip, made with the `tableGeneration` read when
    // its making began: refused if anything was invalidated since.
    @discardableResult
    func use(_ table: ShoppingTable) -> Bool {
        guard trip != nil, table.generation == tableGeneration else { return false }
        self.table = table
        return true
    }

    // Before the wallet, its usage or the card data change, and when a
    // purchase is queued: no store shows until a table made after it is in.
    // A store shown goes back to waiting, so its place can be decided again.
    func invalidateTable() {
        tableGeneration += 1
        table = nil
        retire()
    }

    var tableWanted: Bool { trip != nil && table == nil }

    // A table made for another day, time zone, country or card data goes.
    // True when the trip needs a table made.
    @discardableResult
    func refresh(basis: String) -> Bool {
        if let table, table.basis != basis { invalidateTable() }
        return tableWanted
    }

    // Places Apple Maps now names differently under the same id: their rows
    // go, and a store shown at one stops showing.
    func forget(places ids: Set<String>) {
        guard !ids.isEmpty else { return }
        table?.forget(ids)
        if let stop, ids.contains(stop.place) { retire() }
    }

    func row(place: String, on day: String) -> ShoppingRow? {
        table?.row(place: place, on: day, generation: tableGeneration)
    }

    func row(store: String, on day: String) -> ShoppingRow? {
        table?.row(store: store, on: day, generation: tableGeneration)
    }

    func arriving(at places: [String], on date: Date) -> Pending? {
        arriving(places.map { (place: $0, date: date) })
    }

    // An arrival at the watched places iOS reported together, each at the
    // time it says the phone got there; one already expired (ten minutes,
    // the hour or midnight) or out of order is let go first, so it can't
    // make the others look old or hide them. Only one place can show:
    // several at once clear the store shown until one stands out.
    func arriving(_ entries: [(place: String, date: Date)]) -> Pending? {
        guard reconcile(), let trip else { return nil }
        let time = now()
        let current = entries.filter { entry in
            entry.date >= trip.started && entry.date <= time.addingTimeInterval(Self.skew)
                && trip.attributes.expiration(for: entry.date) > time
                && latest.map { entry.date >= $0 } ?? true
        }
        guard let date = current.map(\.date).min() else { return nil }
        let places = current.map(\.place)
        guard places.count == 1, let place = places.first else {
            if !places.isEmpty {
                latest = date
                retire()
            }
            return nil
        }
        if stop?.place == place { return nil }
        let expires = trip.attributes.expiration(for: date)
        latest = date
        if stop != nil { retire() }
        generation += 1
        #if DEBUG
        mark("Callback", at: time)
        #endif
        return Pending(trip: trip.id, generation: generation, table: tableGeneration, place: place, arrived: date, expires: expires)
    }

    // True once the system took the update for this trip and stop: then,
    // and only then, the stop counts in the nudge log, even if it's left
    // right after. `still` is the caller's own check (the place still
    // watched, not muted), made again as the update goes, behind any sent
    // before it. A stop shows only with its pick: nothing else reaches the
    // Lock Screen.
    @discardableResult
    func show(_ pending: Pending, row: ShoppingRow, still: @escaping () -> Bool = { true }) async -> Bool {
        guard reconcile(), let trip, stands(pending, on: trip.id) else { return false }
        let shown = Stop(place: pending.place, arrived: pending.arrived, expires: pending.expires, row: row, link: newLink())
        stop = shown
        var sent = false
        send { [weak self] activities in
            guard let self, self.stands(pending, on: trip.id), self.stop == shown, still() else { return }
            sent = await activities.update(trip.id, .arrived(row.shown, link: shown.link), stale: pending.expires)
        }
        await settled()
        if !sent, stop == shown { stop = nil }
        #if DEBUG
        if sent { mark("Update", at: now()) }
        #endif
        return sent
    }

    // The trip and this arrival are still current, and so is the table it
    // was taken with.
    private func stands(_ pending: Pending, on id: String) -> Bool {
        let time = now()
        guard let trip, trip.id == id, trip.id == pending.trip, time < trip.deadline else { return false }
        return generation == pending.generation && pending.table == tableGeneration && pending.expires > time
    }

    // A tap on the trip's pick: the place it was for and the card it showed,
    // while that stop is still the one showing, in this trip and within its
    // time. Anything else (another stop since, the trip over, a launch since
    // the tap's activity) finds nothing, so the tap opens Card for here and
    // never the card it showed. Never changes the wallet.
    func reopen(_ link: String) -> (place: String, card: String)? {
        guard reconcile(), let stop, stop.link == link, stop.expires > now() else { return nil }
        return (stop.place, stop.row.keys.cardId)
    }

    // The phone left a place: its store stops showing. An exit from before
    // the store's arrival belongs to an earlier visit. A trip found over
    // ends here, as at an arrival.
    func left(_ place: String, on date: Date) {
        guard reconcile(), let stop, stop.place == place, date >= stop.arrived else { return }
        retire()
    }

    // The places still watched and not muted; a store no longer among them
    // stops showing.
    func keep(_ places: Set<String>) {
        guard let stop, !places.contains(stop.place) else { return }
        retire()
    }

    func end() {
        guard let trip else { return }
        self.trip = nil
        stop = nil
        latest = nil
        generation += 1
        tripGeneration += 1
        invalidateTable()
        let id = trip.id
        send { await $0.end(id) }
        changed?()
    }

    func settled() async {
        await sending?.value
    }

    #if DEBUG
    func checkout() {
        mark("Checkout", at: now())
    }

    // Only times since the start: no place, card or purchase.
    private func mark(_ label: String, at date: Date) {
        guard let trip else { return }
        times.append("\(label) +\(Int(date.timeIntervalSince(trip.started))) s")
    }
    #endif

    private func retire() {
        guard stop != nil else { return }
        stop = nil
        generation += 1
        guard let trip else { return }
        send { await $0.update(trip.id, .waiting, stale: trip.deadline) }
    }

    // Updates reach the system in the order they were made.
    private func send(_ work: @escaping (ShoppingActivities) async -> Void) {
        let before = sending
        let activities = activities
        sending = Task {
            await before?.value
            await work(activities)
        }
    }
}

// Where store alerts go. Saved on this phone only, never in the wallet or
// its iCloud copy.
enum StoreDelivery: String {
    case notification
    case lockScreen = "lock"
}

// `storeNudgesOn` is what 1.2 to 1.7 read as leave to post a banner, so it's
// true only for Notification; Lock Screen keeps its own switch, and the
// switch an older app reads is written off first.
struct NudgePreference {
    static let onKey = "storeNudgesOn"
    static let deliveryKey = "storeNudgesDelivery"
    static let lockOnKey = "storeNudgesLockOn"

    // Off in Release until the Lock Screen choice ships: a choice saved by a
    // Debug build then reads as an older app reads it.
    #if DEBUG
    static let offered = true
    #else
    static let offered = false
    #endif

    let defaults: UserDefaults
    var offered = NudgePreference.offered

    // Nil for a choice saved by a later app that this one doesn't know.
    var delivery: StoreDelivery? {
        guard offered, let raw = defaults.string(forKey: Self.deliveryKey) else { return .notification }
        return StoreDelivery(rawValue: raw)
    }

    var on: Bool {
        switch delivery {
        case .notification: defaults.bool(forKey: Self.onKey)
        case .lockScreen: defaults.bool(forKey: Self.lockOnKey)
        case nil: false
        }
    }

    func save(on: Bool, delivery: StoreDelivery?) {
        switch delivery {
        case .notification:
            defaults.set(false, forKey: Self.lockOnKey)
            defaults.set(StoreDelivery.notification.rawValue, forKey: Self.deliveryKey)
            defaults.set(on, forKey: Self.onKey)
        case .lockScreen:
            defaults.set(false, forKey: Self.onKey)
            defaults.set(StoreDelivery.lockScreen.rawValue, forKey: Self.deliveryKey)
            defaults.set(on, forKey: Self.lockOnKey)
        case nil:
            defaults.set(false, forKey: Self.onKey)
            defaults.set(false, forKey: Self.lockOnKey)
        }
    }
}

// The Lock Screen choice's words: the settings, Card for here and the
// first-use sheet. The activity's own words are `ShoppingWords`, which the
// widget shares.
enum ShoppingCopy {
    static let title = "Store alerts"
    static let watchStores = "Watch stores"
    static let notification = "Notification"
    static let notificationDetail = "Get a notification at eligible stores. You don’t need to start a trip."
    static let lockScreen = "Lock Screen"
    static let lockDetail = "Start here or in Card for here. No store alerts between trips."
    static let between = "No store alerts between trips."
    static let lockHow = "Tap Start shopping before you go. No store alerts between trips."
    static let lockVisible = "Anyone who sees your Lock Screen or linked displays may see the store, card and rewards."
    static let autoMaps = "During a trip, automatic searches send your location and search terms to Apple Maps. earnrate never gets your location."
    static let pickedMaps = "During a trip, your iPhone watches only the stores you pick, with no searches in the background. earnrate never gets your location."
    static let addMaps = "Adding stores sends your location to Apple Maps."
    static let grayed = "Grayed stores can’t show on the Lock Screen. Only Apple Maps gets your location."
    static let lockNeeds = "Needs location set to Always, and Live Activities."
    static let start = "Start shopping for 1 hour"
    static let end = "End shopping"
    static let waiting = ShoppingWords.waiting
    static let notStarted = "Your trip didn’t start."
    static let tryAgain = "Try again"
    static let activitiesOff = "Not watching: Live Activities for earnrate are off."
    static let needsCards = "Store alerts need your saved cards."
    static let addCards = "Add my cards"
    static let needsStores = "Pick a store to watch first."
    static let readdStores = "Add your stores again for the Lock Screen."
    static let addStores = "Add stores near me"
    static let changed = "Changed since your Lock Screen"

    static func until(_ deadline: Date) -> String {
        ShoppingWords.until(deadline)
    }
}
