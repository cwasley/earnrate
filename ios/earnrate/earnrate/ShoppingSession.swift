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
    func attributes(_ id: String) -> ShoppingAttributes?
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
    func attributes(_ id: String) -> ShoppingAttributes? { find(id)?.attributes }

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
    // `-EarnrateShoppingDemo waiting|credit|cap|rate|two-stores|expired|over`: a trip's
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

@Observable final class ShoppingSession {
    static let shared = ShoppingSession(
        activities: SystemShoppingActivities(),
        file: ShoppingSessionFile(url: URL.applicationSupportDirectory.appending(path: "shopping-session.json"))
    )

    struct Trip: Equatable {
        let id: String
        let started: Date
        let deadline: Date

        var attributes: ShoppingAttributes { ShoppingAttributes(started: started, deadline: deadline) }
    }

    struct Stop: Equatable {
        struct Store: Equatable {
            let place: String
            let row: ShoppingRow
            let meters: Double?
        }

        var arrivals: [String: Date]
        let expires: Date
        var stores: [Store]
        var link: String // random, made for this version of the stop

        var places: Set<String> { Set(arrivals.keys) }

        var state: ShoppingAttributes.ContentState {
            guard let first = stores.first?.row else { return .waiting }
            let pick = first.shown
            guard stores.count > 1 else { return .arrived(pick, link: link) }
            if stores.allSatisfy({
                $0.row.keys.cardId == first.keys.cardId && $0.row.line == first.line
            }) {
                let names = stores.map(\.row.store).joined(separator: ", ")
                let title = names.count <= 30 ? names : "\(stores.count) stores nearby"
                let limit = stores.allSatisfy { $0.row.limit == pick.limit } ? pick.limit : nil
                let shared = ShoppingAttributes.Pick(store: title, name: pick.name, art: pick.art, line: pick.line, limit: limit)
                return .arrived(shared, link: link)
            }
            let more = stores.count > 2 ? stores.count - 2 : nil
            return .arrived(pick.withoutLimit, link: link, second: stores[1].row.shown.withoutLimit, more: more)
        }
    }

    // An arrival accepted and not yet shown. Anything that changes the trip
    // or its stop in between makes it stale.
    struct Pending: Equatable {
        let trip: String
        let generation: Int
        let table: Int
        let arrivals: [String: Date]
        let expires: Date

        var places: Set<String> { Set(arrivals.keys) }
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
    private(set) var restoringPicks = false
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
    @ObservationIgnored private let file: ShoppingSessionFile?
    @ObservationIgnored private var needsRestore = true
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let newLink: () -> String
    @ObservationIgnored private var latest: Date?
    @ObservationIgnored private var sending: Task<Void, Never>?
    // The trip's picks, made from the unlocked wallet; in memory only.
    @ObservationIgnored private var table: ShoppingTable?
    @ObservationIgnored var changed: (() -> Void)?

    init(
        activities: ShoppingActivities, file: ShoppingSessionFile? = nil,
        now: @escaping () -> Date = { .now }, link: @escaping () -> String = { UUID().uuidString }
    ) {
        self.activities = activities
        self.file = file
        self.now = now
        newLink = link
    }

    var running: Bool { trip != nil }
    var awaitingRestore: Bool { file != nil && needsRestore }

    func launch(allowed: Bool = true, unlocked: Bool = true) {
        restore(allowed: allowed, unlocked: unlocked)
        activities.watch { [weak self] in self?.reconcile() }
    }

    func restore(allowed: Bool, unlocked: Bool) {
        guard needsRestore else { return }
        let record = file?.load() ?? .missing
        switch record {
        case .unavailable where !unlocked, .missing where !unlocked && file != nil:
            return
        default:
            break
        }
        needsRestore = false
        if case .saved(let saved) = record, allowed, activities.enabled,
           saved.started <= now().addingTimeInterval(Self.skew), now() < saved.deadline,
           let attributes = activities.attributes(saved.id),
           abs(attributes.started.timeIntervalSince(saved.started)) <= 1,
           abs(attributes.deadline.timeIntervalSince(saved.deadline)) <= 1,
           runningActivity(saved.id) {
            trip = saved
            restoringPicks = true
            generation += 1
            tripGeneration += 1
            invalidateTable()
            observe(saved.id)
            send { [weak self] activities in
                let updated = await activities.update(saved.id, .timeOnly, stale: saved.deadline)
                if !updated { self?.reconcile() }
            }
        } else {
            file?.clear()
        }
        for id in activities.ids where id != trip?.id {
            send { await $0.end(id) }
        }
    }

    func start(foreground: Bool, length: ShoppingLength = .hour) -> Start {
        reconcile()
        if trip != nil { return .running }
        guard foreground else { return .background }
        guard !awaitingRestore else { return .failed }
        guard activities.enabled else {
            failed = true
            return .activitiesOff
        }
        let started = now()
        let attributes = ShoppingAttributes(started: started, deadline: started.addingTimeInterval(length.seconds))
        do {
            let id = try activities.request(attributes, stale: attributes.deadline)
            let session = Trip(id: id, started: started, deadline: attributes.deadline)
            do {
                try file?.save(session)
            } catch {
                send { await $0.end(id) }
                failed = true
                return .failed
            }
            trip = session
            stop = nil
            latest = nil
            failed = false
            generation += 1
            tripGeneration += 1
            invalidateTable()
            #if DEBUG
            times = []
            #endif
            observe(id)
            changed?()
            return .started
        } catch {
            failed = true
            return .failed
        }
    }

    // False once the trip is over: past its deadline, dismissed, or Live
    // Activities turned off. A stop past its time goes back to waiting.
    @discardableResult
    func reconcile() -> Bool {
        guard let trip else { return false }
        guard activities.enabled, now() < trip.deadline, runningActivity(trip.id) else {
            end()
            return false
        }
        if let stop, stop.expires <= now() { retire() }
        return true
    }

    private func runningActivity(_ id: String) -> Bool {
        let state = activities.state(id)
        return state == .active || state == .stale
    }

    private func observe(_ id: String) {
        activities.observe(id) { [weak self] in self?.reconcile() }
    }

    // The table for this trip, made with the `tableGeneration` read when
    // its making began: refused if anything was invalidated since.
    @discardableResult
    func use(_ table: ShoppingTable) -> Bool {
        guard let trip, table.generation == tableGeneration, reconcile() else { return false }
        self.table = table
        if restoringPicks {
            restoringPicks = false
            send { await $0.update(trip.id, .waiting, stale: trip.deadline) }
        }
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
        if let stop, !ids.isDisjoint(with: stop.places) { retire() }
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
    // make the others look old or hide them.
    func arriving(_ entries: [(place: String, date: Date)]) -> Pending? {
        guard reconcile(), let trip else { return nil }
        let time = now()
        let current = entries.filter { entry in
            entry.date >= trip.started && entry.date <= time.addingTimeInterval(Self.skew)
                && trip.attributes.expiration(for: entry.date) > time
                && latest.map { entry.date >= $0 } ?? true
        }
        guard let date = current.map(\.date).min() else { return nil }
        let arrivals = Dictionary(current.map { ($0.place, $0.date) }, uniquingKeysWith: max)
        if stop?.places == Set(arrivals.keys) { return nil }
        let expires = trip.attributes.expiration(for: date)
        latest = date
        if stop != nil { retire() }
        generation += 1
        #if DEBUG
        mark("Callback", at: time)
        #endif
        return Pending(trip: trip.id, generation: generation, table: tableGeneration, arrivals: arrivals, expires: expires)
    }

    // `still` is checked again when the update goes, behind any sent
    // before it. Each store must have a pick made from the current table.
    @discardableResult
    func show(_ pending: Pending, stores: [Stop.Store], still: @escaping () -> Bool = { true }) async -> Bool {
        guard !stores.isEmpty, reconcile(), let trip, stands(pending, on: trip.id) else { return false }
        let ordered = stores.sorted { ($0.meters ?? .infinity) < ($1.meters ?? .infinity) }
        let shown = Stop(arrivals: pending.arrivals, expires: pending.expires, stores: ordered, link: newLink())
        stop = shown
        var sent = false
        send { [weak self] activities in
            guard let self, self.stands(pending, on: trip.id), self.stop == shown, still() else { return }
            sent = await activities.update(trip.id, shown.state, stale: pending.expires)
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
        guard stop.places.count == 1, let store = stop.stores.first else { return nil }
        return (store.place, store.row.keys.cardId)
    }

    // The phone left a place: its store stops showing. An exit from before
    // the store's arrival belongs to an earlier visit. A trip found over
    // ends here, as at an arrival.
    func left(_ place: String, on date: Date) {
        guard reconcile(), var stop, let trip, let arrived = stop.arrivals[place], date >= arrived else { return }
        stop.arrivals.removeValue(forKey: place)
        stop.stores.removeAll { $0.place == place }
        guard !stop.stores.isEmpty else { return retire() }
        stop.link = newLink()
        self.stop = stop
        let remaining = stop
        generation += 1
        send { [weak self] activities in
            guard let self, self.stop == remaining, self.reconcile() else { return }
            await activities.update(trip.id, remaining.state, stale: remaining.expires)
        }
    }

    // The places still watched and not muted; a store no longer among them
    // stops showing.
    func keep(_ places: Set<String>) {
        guard let stop, !stop.places.isSubset(of: places) else { return }
        retire()
    }

    func end() {
        guard let trip else { return }
        self.trip = nil
        restoringPicks = false
        file?.clear()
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

struct NudgePreference {
    static let onKey = "storeNudgesOn"
    private static let deliveryKey = "storeNudgesDelivery"
    private static let lockOnKey = "storeNudgesLockOn"

    let defaults: UserDefaults

    var on: Bool { defaults.bool(forKey: Self.onKey) }

    func migrate() {
        let delivery = defaults.string(forKey: Self.deliveryKey)
        if delivery == "lock" || (delivery == nil && defaults.bool(forKey: Self.lockOnKey)) {
            save(on: false)
        }
        defaults.removeObject(forKey: Self.lockOnKey)
        defaults.removeObject(forKey: Self.deliveryKey)
    }

    func save(on: Bool) {
        defaults.set(on, forKey: Self.onKey)
    }
}

enum ShoppingLength: Int, CaseIterable {
    case halfHour = 30
    case hour = 60
    case twoHours = 120
    case fourHours = 240

    static let key = "shoppingLengthMinutes"

    static var saved: ShoppingLength {
        ShoppingLength(rawValue: UserDefaults.standard.integer(forKey: key)) ?? .hour
    }

    var seconds: TimeInterval { TimeInterval(rawValue * 60) }

    var title: String {
        switch self {
        case .halfHour: "30 minutes"
        case .hour: "1 hour"
        case .twoHours: "2 hours"
        case .fourHours: "4 hours"
        }
    }
}

enum ShoppingCopy {
    static let title = "Shopping"
    static let how = "Start shopping shows your card on the Lock Screen."
    static let detail = "Shows the card for every store on your Lock Screen. Anyone who sees it may see the card."
    static let lockVisible = "Anyone who sees your Lock Screen may see the card."
    static let start = "Start shopping"
    static let end = "End shopping"
    static let waiting = ShoppingWords.waiting
    static let notStarted = "Shopping didn’t start."
    static let tryAgain = "Try again"
    static let precise = "Turn on Precise Location to find stores."
    static let activitiesOff = "Not watching: Live Activities for earnrate are off."
    static let alertBenefit = "Get a heads-up when another card earns more."
    static let alertPermissions = "Uses notifications and Always location."
    static let alertPrivacy = "Location goes only to Apple Maps."
    static let continueSetup = "Continue"
    static let close = "Close"
    static let settingUpAlerts = "Setting up Store alerts…"
    static let needsCards = "Store alerts need your saved cards."
    static let emptyBenefit = "See your best card on the Lock Screen."
    static let addCards = "Add my cards"
    static let needsStores = "Pick a store to watch first."
    static let readdStores = "Add your stores again for the Lock Screen."
    static let addStores = "Add stores near me"
    static let changed = "Changed since your Lock Screen"

    static func setupMessage(_ issue: StoreNudges.SetupIssue) -> String {
        switch issue {
        case .notifications: "Store alerts need notifications."
        case .always: "Store alerts need Always location."
        case .precise: "Store alerts need Precise Location."
        case .permissions: "Check Store alerts permissions."
        }
    }

    static func until(_ deadline: Date) -> String {
        ShoppingWords.until(deadline)
    }
}
