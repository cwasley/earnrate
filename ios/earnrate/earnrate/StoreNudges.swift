import CoreLocation
import MapKit
import Observation
import UIKit
import UserNotifications

// A place to watch for store nudges, as Card for here or Add stores near me
// found it: its name, where it is, and how far the phone was from it then.
struct Spot: Hashable {
    let name: String
    let latitude: Double
    let longitude: Double
    let meters: Double
    var mapID: String? = nil
    var appleKind: String? = nil
    // Apple Maps' name for it is its store's own (the engine's `exact`),
    // kept by a place watched from here.
    var exact: Bool? = nil

    init?(_ name: String, place: Int, in found: [FoundPlace], exact: Bool? = nil) {
        guard found.indices.contains(place) else { return nil }
        let found = found[place]
        self.name = name
        latitude = found.coordinate.latitude
        longitude = found.coordinate.longitude
        meters = found.meters
        mapID = found.mapID
        appleKind = found.category
        self.exact = exact
    }

    init(_ place: WatchedPlace) {
        name = place.name
        latitude = place.latitude
        longitude = place.longitude
        meters = .infinity
        exact = place.exact
    }

    var location: CLLocation { CLLocation(latitude: latitude, longitude: longitude) }
}

nonisolated struct WatchedPlace: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let query: String // what its answer opens with
    let kind: String? // for a place known only by its kind
    let latitude: Double
    let longitude: Double
    var muted: Bool
    // Found by automatic nudges, not picked; replaced on the next look.
    var auto: Bool? = nil
    // Apple Maps named the store itself, not a part of it (the engine's
    // `exact`); only such a place gets a Lock Screen pick.
    var exact: Bool? = nil

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }

    var location: CLLocation { CLLocation(latitude: latitude, longitude: longitude) }

    var picked: Bool { auto != true }

    // A picked store a Lock Screen trip can watch: named exactly, as every
    // arrival needs (`pickable`).
    var lockReady: Bool { picked && !muted && exact == true }

    // Picked before names were checked; adding it again checks its name.
    var unchecked: Bool { picked && !muted && exact == nil }

    // One Add stores can make a Lock Screen pick: a kind of place never can.
    var readdable: Bool { unchecked && kind == nil }

    // A store as Apple Maps names it now can be a Lock Screen pick: its
    // own name, not a part of it or only its kind.
    static func lockable(exact: Bool?, kind: String?) -> Bool {
        exact == true && kind == nil
    }

    // Whether the store picker shows a watched place as added: with Lock
    // Screen, only one that can be its pick, so the rest can be added again.
    static func added(_ place: WatchedPlace?, lock: Bool) -> Bool {
        guard let place else { return false }
        return !lock || lockable(exact: place.exact, kind: place.kind)
    }

    // A store picker row's mark: added, a plus, a gray plus the Lock Screen
    // can't take, or nothing for a watched place it can't show.
    enum Mark { case added, add, unavailable, none }

    static func mark(_ place: WatchedPlace?, exact: Bool?, kind: String?, lock: Bool) -> Mark {
        if added(place, lock: lock) { return .added }
        if !lock || lockable(exact: exact, kind: kind) { return .add }
        return place == nil ? .unavailable : .none
    }

    // A later look can keep a place's id for a department of the store, so
    // a pick decided for it is sent only while it's still named exactly.
    static func pickable(_ id: String, in places: [WatchedPlace]) -> Bool {
        places.contains { $0.id == id && !$0.muted && $0.exact == true }
    }

    // A picked place added again from Apple Maps as it is now: one whose
    // name was never checked, or checked otherwise, takes the result's name,
    // check and place, so its circle sits where the store is. Nil when
    // nothing changes.
    func rechecked(name: String, latitude: Double, longitude: Double, exact: Bool?) -> WatchedPlace? {
        guard picked, let exact, exact != self.exact else { return nil }
        return WatchedPlace(
            id: id, name: name, query: query, kind: kind, latitude: latitude, longitude: longitude,
            muted: muted, auto: auto, exact: exact
        )
    }

    // The ids a later look kept whose name went from the store's own to a
    // part of it, or back.
    static func flipped(_ before: [WatchedPlace], _ after: [WatchedPlace]) -> Set<String> {
        Set(after.filter { place in before.contains { $0.id == place.id && $0.exact != place.exact } }.map(\.id))
    }
}

// Everything store nudges keep, in one file on this phone: the watched
// places, what each one's arrival says (worked out ahead by the engine,
// since an arrival can come while the phone is locked and the wallet can't
// be read), the engine's log of nudges shown, the notification's Mute here
// label, and for automatic nudges what to look for and when it last looked.
// Fields added after 1.2's first builds are optional, so their files still
// read.
nonisolated struct NudgeState: Codable {
    var places: [WatchedPlace] = []
    var periods: [ArrivalPeriod] = []
    var mute: String?
    var log: String? // the engine's NudgeLog, as it wrote it
    var targets: String? // the engine's NudgeTargets, as it wrote it
    var looked: Date? // automatic nudges' last look near the phone
    var lookedAt: [Double]? // …and where, as latitude and longitude
    var autoNudges: [String: [Arrival?]]? // by place, one for each of the targets' periods
    var mutedNearby: [WatchedPlace]? // automatic places muted, kept out of later looks
    var useLabel: String? // the notification's I used it, in the engine's words
}

// What the engine worked out for automatic nudges: the part Swift reads.
nonisolated struct NudgeTargets: Decodable, Equatable {
    struct Period: Decodable, Equatable {
        let from: String
        let until: String
    }

    let kinds: [String]
    let search: String?
    let credits: [String]? // stores with a credit running out, searched by name
    let watching: String?
    let periods: [Period]
    let picks: [String]? // kinds the person picked for places, that nudge

    var empty: Bool { kinds.isEmpty && search == nil && (credits ?? []).isEmpty && (picks ?? []).isEmpty }

    static func read(_ json: String?) -> NudgeTargets? {
        json.flatMap { try? JSONDecoder().decode(NudgeTargets.self, from: Data($0.utf8)) }
    }
}

nonisolated struct NudgeWatchRow: Decodable {
    let place: Int
    let title: String
    let query: String
    let kind: String?
    let exact: Bool?
    let nudges: [Arrival?]
}

nonisolated struct NudgeWatchRows: Decodable {
    let rows: [NudgeWatchRow]
}

// Store nudges: off until the person turns them on. Then, automatically,
// the phone looks for the stores near it where the usual card isn't the
// best each time it has moved a good way or stopped somewhere (through
// Apple Maps), and watches them and any the person picked (CLMonitor, one
// circle each). On arriving at one, or stopping at one, it shows the nudge
// the engine worked out for it, unless the engine's log says to stay quiet. Where the stores are and
// when the phone is at one stay on this phone: nothing is sent to earnrate.
@Observable final class StoreNudges {
    static let shared = StoreNudges()

    enum Access: Equatable {
        case unasked
        case always
        case whileUsing
        case denied
    }

    enum Mode: String {
        case auto
        case picked
    }

    // Watch stores, for the delivery chosen.
    private(set) var on: Bool
    private(set) var mode: Mode
    // Nil when a later app saved a choice this one doesn't know: off.
    private(set) var delivery: StoreDelivery?
    private(set) var activitiesOff = false
    private(set) var places: [WatchedPlace]
    private(set) var access: Access = .unasked
    private(set) var notificationsDenied = false
    // What automatic nudges look for, once the engine has worked it out.
    private(set) var targets: NudgeTargets?
    private(set) var mutedNearby: [WatchedPlace]
    private(set) var looked: Date?
    // Nudges posted with I used it, as their file last read.
    private var storedDeliveries: [NudgeDelivery]
    private var openingDeliveries: Set<String> = []
    var deliveries: [NudgeDelivery] {
        storedDeliveries.filter { !openingDeliveries.contains($0.id) }
    }
    // I used it with no amount that couldn't be saved yet (`used`).
    @ObservationIgnored private var held: [String] = []
    // The state file isn't observed: bumped when its nudges change, so the
    // setting's rows show a store's nudge once it's worked out.
    private var nudgesWorkedOut = 0

    var picked: [WatchedPlace] { places.filter(\.picked) }
    var nearby: [WatchedPlace] { places.filter { !$0.picked } }

    // Whether anything watches for stores: always for Notification, only
    // during a trip for Lock Screen. Off, nothing looks, listens or searches.
    var monitoring: Bool {
        Self.monitors(on: on, delivery: delivery, trip: ShoppingSession.shared.running)
    }

    static func monitors(on: Bool, delivery: StoreDelivery?, trip: Bool) -> Bool {
        switch delivery {
        case .notification: on
        case .lockScreen: on && trip
        case nil: false
        }
    }

    // A location callback can come before ActivityKit reports the trip's
    // end, so the trip is checked against its clock and Live Activity
    // first; one found over ends there and stops the watching.
    static func accepts(on: Bool, delivery: StoreDelivery?, session: ShoppingSession) -> Bool {
        monitors(on: on, delivery: delivery, trip: delivery == .lockScreen && session.reconcile())
    }

    private func accepting() -> Bool {
        Self.accepts(on: on, delivery: delivery, session: ShoppingSession.shared)
    }

    @ObservationIgnored private var state: NudgeState
    @ObservationIgnored private var preference: NudgePreference { NudgePreference(defaults: .standard) }
    // False while the file exists but can't be read yet (before the phone's
    // first unlock): nothing is saved over it until it's read.
    @ObservationIgnored private var stateRead: Bool
    @ObservationIgnored private var session: CLServiceSession?
    @ObservationIgnored private var monitor: CLMonitor?
    @ObservationIgnored private var watching: Task<Void, Never>?
    @ObservationIgnored private var moves: MoveWatcher?
    @ObservationIgnored private var accessWatcher: AccessWatcher?
    // Kept for the app's life: iOS takes a location prompt down when the
    // manager that asked goes away.
    @ObservationIgnored private let locationAsk = LocationAsk()
    @ObservationIgnored private var looking = false
    // Arrivals are decided one at a time: circles and a stop at one
    // building or lot can come together, and the log only knows of the
    // first once it's done.
    @ObservationIgnored private let deciding = Serial()
    // Circle changes one at a time, each reading the state when its turn
    // comes, so the newest is applied last.
    @ObservationIgnored private let syncing = Serial()
    // Circles entered together, decided as one stop after a moment.
    @ObservationIgnored private var gather = ArrivalGather()
    // Bumped when anything that decides where an arrival goes changes: work
    // begun before is dropped, never sent another way.
    @ObservationIgnored private var epoch = 0
    // Visit departures, each for the places near where it was: a stop at
    // one of them it doesn't come before was left while its Maps search ran.
    @ObservationIgnored private var departures = Departures()
    @ObservationIgnored private var departuresDue: Task<Void, Never>?
    // A place added while the phone is at it starts as arrived, so adding
    // it doesn't nudge then and there.
    @ObservationIgnored private var assumed: [String: CLMonitor.Event.State] = [:]
    // Places moved under the same id, whose circles go before they're added again.
    @ObservationIgnored private var recentered: Set<String> = []
    @ObservationIgnored private var readings = CircleReadings()
    // The paired Watch's Here, from the same arrivals and exits.
    @ObservationIgnored private var here = WatchArrival()
    @ObservationIgnored private var hereExpiry: Task<Void, Never>?
    // The Lock Screen pick's end the Watch was last sent (`watchLive`), so a
    // pick that stops showing reaches the Watch even when Here didn't change.
    @ObservationIgnored private var liveSent: Date?
    // The places changed while locked: the Watch's prepared table goes at the unlock.
    @ObservationIgnored private var preparedOwed = false

    // A store's circle. Around 100 m is what region monitoring resolves
    // reliably; the store's own door is usually well inside it.
    static let radius: CLLocationDistance = 100
    // An arrival delivered this late (the phone was off, or locked before
    // its first unlock) is let go.
    static let late: TimeInterval = 30 * 60
    // A fix less sure than this (meters) says too little about where the
    // phone is to change abroad mode.
    private static let roughest: CLLocationAccuracy = 5000
    // How long circles entered together are gathered before deciding.
    private static let gather: TimeInterval = 2
    static let category = "storeNudge"
    nonisolated static let muteAction = "mute"
    private static let modeKey = "storeNudgesMode"
    private static let offerKey = "storeNudgesOfferDismissed"
    private static let monitorName = "earnrateStores"
    // Two places this close with the same answer are the same place.
    static let samePlace: CLLocationDistance = 150
    // Automatic nudges' defaults, until the engine's wording has loaded.
    private static let lookRadius: CLLocationDistance = 1000
    private static let lookEvery: TimeInterval = 2 * 60
    private static let lookMoved: CLLocationDistance = 500
    private static let visitNear: CLLocationDistance = 150
    private static let mutedKept = 50

    private(set) var offerDismissed: Bool

    private init() {
        let read = Self.read()
        state = read.state ?? NudgeState()
        stateRead = read.state != nil || !read.exists
        places = state.places
        targets = NudgeTargets.read(state.targets)
        mutedNearby = state.mutedNearby ?? []
        looked = state.looked
        storedDeliveries = NudgeDeliveryFile.shared.read() ?? []
        let preference = NudgePreference(defaults: .standard)
        on = preference.on
        delivery = preference.delivery
        mode = Mode(rawValue: UserDefaults.standard.string(forKey: Self.modeKey) ?? "") ?? .auto
        offerDismissed = UserDefaults.standard.bool(forKey: Self.offerKey)
        access = Self.access(CLLocationManager().authorizationStatus)
    }

    // At every launch, before anything else: the session that lets Always
    // be used, the monitor under the same name, so an arrival that launched
    // the app in the background is received, and for automatic nudges the
    // significant-change service, so a move that launched it is too.
    func launch() {
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "EarnrateShoppingChecks") {
            Task {
                await ShoppingChecks.run()
                print("ShoppingChecks passed")
            }
        }
        #endif
        ShoppingSession.shared.changed = { [weak self] in self?.tripChanged() }
        on = preference.on
        delivery = preference.delivery
        ShoppingSession.shared.launch()
        NotificationCenter.default.addObserver(forName: .NSSystemTimeZoneDidChange, object: nil, queue: .main) { _ in
            Task { @MainActor in
                ShoppingSession.shared.invalidateTable()
                WatchHereTable.shared.invalidate()
                await StoreNudges.shared.prepareTable()
            }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
            // Synchronous, so before WatchSender's unlock work, which runs in a Task.
            MainActor.assumeIsolated { StoreNudges.shared.unlockedIfOwed() }
            Task { @MainActor in await StoreNudges.shared.prepareTableIfWanted() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { StoreNudges.shared.backgrounded() }
        }
        registerCategory()
        accessWatcher = AccessWatcher { [weak self] in
            Task { await self?.refreshAccess() }
        }
        if on { start() }
    }

    func featureOffChanged(lockChanged: Bool) {
        registerCategory()
        guard lockChanged else { return }
        let preference = preference
        guard delivery != preference.delivery else { return }
        delivery = preference.delivery
        on = preference.on
        if !NudgePreference.offered { ShoppingSession.shared.end() }
        start()
    }

    // MARK: Turning on and off

    // The explainer's button: notifications, then location, one prompt at a
    // time. Location comes second because its Always prompt is the one iOS
    // doesn't report the end of, so nothing may be asked after it. Lock
    // Screen asks for location only; Live Activities have no prompt, only a
    // switch in Settings. Nudges are on either way, automatic unless the
    // person chose only their own stores; the setting says what's missing
    // until it's given.
    func turnOn(mode: Mode? = nil, delivery chosen: StoreDelivery? = nil) async {
        let delivery = chosen ?? self.delivery ?? .notification
        guard delivery != .lockScreen || NudgePreference.offered else { return }
        if delivery == .notification {
            notificationsDenied = !(await ReminderSchedule.allow())
        }
        access = await locationAsk.always()
        guard delivery != .lockScreen || NudgePreference.offered else { return }
        if delivery == .lockScreen {
            activitiesOff = !ShoppingSession.shared.activities.enabled
        }
        if let mode {
            self.mode = mode
            UserDefaults.standard.set(mode.rawValue, forKey: Self.modeKey)
        }
        epoch += 1
        on = true
        self.delivery = delivery
        preference.save(on: true, delivery: delivery)
        dismissOffer()
        start()
        AppModel.shared.updateNudges()
    }

    func turnOff() async {
        epoch += 1
        ShoppingSession.shared.end()
        on = false
        hereChanged(here.clear())
        preference.save(on: false, delivery: delivery)
        stopMoves()
        dropNearby()
        session?.invalidate()
        session = nil
        await sync()
    }

    // Choosing Notification ends a trip first. Switching back asks for
    // notifications only if never asked; a refusal shows the way to Settings.
    // Lock Screen starts nothing: a trip waits for its own tap.
    func setDelivery(_ next: StoreDelivery) async {
        guard next != delivery, next != .lockScreen || NudgePreference.offered else { return }
        epoch += 1
        ShoppingSession.shared.end()
        hereChanged(here.clear())
        delivery = next
        preference.save(on: on, delivery: next)
        if next == .notification {
            if on { notificationsDenied = !(await ReminderSchedule.allow()) }
        } else {
            activitiesOff = !ShoppingSession.shared.activities.enabled
        }
        if on { start() }
    }

    enum TripStart: Equatable {
        case started
        case needsAlways
        case needsActivities
        case needsCards
        case needsStores
        case failed
    }

    // What stands in the way of a trip, before asking the system for one.
    static func blocker(on: Bool, delivery: StoreDelivery?, access: Access, hasCards: Bool, mode: Mode, watchable: Bool) -> TripStart? {
        guard on, delivery == .lockScreen else { return .failed }
        guard access == .always else { return .needsAlways }
        guard hasCards else { return .needsCards }
        if mode == .picked, !watchable { return .needsStores }
        return nil
    }

    // A tap in the app, never an arrival, starts a trip.
    func startTrip() -> TripStart {
        guard NudgePreference.offered else { return .failed }
        let watchable = places.contains(where: \.lockReady)
        if let blocker = Self.blocker(on: on, delivery: delivery, access: access, hasCards: AppModel.shared.hasCards, mode: mode, watchable: watchable) {
            return blocker
        }
        switch ShoppingSession.shared.start(foreground: UIApplication.shared.applicationState == .active) {
        case .started, .running:
            activitiesOff = false
            return .started
        case .activitiesOff:
            activitiesOff = true
            return .needsActivities
        case .background, .failed:
            return .failed
        }
    }

    func endTrip() {
        ShoppingSession.shared.end()
    }

    // A trip started or ended: the first move of a new one looks again, and
    // arrivals gathered before don't carry over.
    private func tripChanged() {
        epoch += 1
        gather = ArrivalGather(epoch: epoch)
        departures.clear()
        hereChanged(here.clear())
        if ShoppingSession.shared.running {
            state.looked = nil
            state.lookedAt = nil
            looked = nil
            save()
            Task { await prepareTable() }
        }
        if on { start() }
    }

    func setMode(_ mode: Mode) {
        guard mode != self.mode else { return }
        epoch += 1
        hereChanged(here.clear())
        self.mode = mode
        UserDefaults.standard.set(mode.rawValue, forKey: Self.modeKey)
        if mode == .auto {
            state.looked = nil
            state.lookedAt = nil
            looked = nil
            save()
            startMoves()
        } else {
            stopMoves()
            dropNearby()
            Task { await sync() }
        }
    }

    // The card on My wallet that offers nudges, closed for good.
    func dismissOffer() {
        offerDismissed = true
        UserDefaults.standard.set(true, forKey: Self.offerKey)
    }

    // Whether location or notifications were changed in the Settings app.
    func refreshAccess() async {
        access = Self.access(CLLocationManager().authorizationStatus)
        notificationsDenied = await ReminderSchedule.denied()
        activitiesOff = !ShoppingSession.shared.activities.enabled
        if access != .always {
            ShoppingSession.shared.end()
            hereChanged(here.reset(now: .now))
        }
        if on { start() }
    }

    // The setting's button when nudges are on but location was never asked
    // (or was reset in the Settings app): the same questions as turning on.
    func askLocation() async {
        _ = await locationAsk.always()
        await refreshAccess()
    }

    // MARK: The places

    func watched(query: String, kind: String?, near spot: Spot) -> WatchedPlace? {
        places.first { place in
            place.query == query && place.kind == kind && place.location.distance(from: spot.location) < Self.samePlace
        }
    }

    // A picked place comes before the automatic ones: when the phone's
    // places are full, the farthest automatic place makes room. False when
    // as many places as the setting allows are picked already.
    @discardableResult
    func add(_ spot: Spot, query: String, kind: String?, exact: Bool? = nil, max: Int) -> Bool {
        if let place = watched(query: query, kind: kind, near: spot) {
            if place.picked {
                if let next = place.rechecked(name: spot.name, latitude: spot.latitude, longitude: spot.longitude, exact: exact),
                   let i = places.firstIndex(where: { $0.id == place.id }) {
                    if next.latitude != place.latitude || next.longitude != place.longitude {
                        recentered.insert(place.id)
                        if spot.meters <= Self.radius { assumed[place.id] = .satisfied }
                    }
                    places[i] = next
                    ShoppingSession.shared.forget(places: [place.id])
                    changed()
                }
                return true
            }
            places.removeAll { $0.id == place.id }
        }
        guard picked.count < max else { return false }
        let place = WatchedPlace(
            id: UUID().uuidString, name: spot.name, query: query, kind: kind,
            latitude: spot.latitude, longitude: spot.longitude, muted: false, exact: exact
        )
        if spot.meters <= Self.radius { assumed[place.id] = .satisfied }
        places = picked + [place] + nearby
        while places.count > max, let last = places.last, !last.picked {
            places.removeLast()
        }
        changed()
        return true
    }

    func remove(_ id: String) {
        places.removeAll { $0.id == id }
        changed()
    }

    // An automatic place muted stays muted on later looks.
    func setMuted(_ id: String, _ muted: Bool) {
        if let i = places.firstIndex(where: { $0.id == id }) {
            places[i].muted = muted
            if muted, !places[i].picked {
                mutedNearby = Array(([places[i]] + mutedNearby.filter { $0.id != id }).prefix(Self.mutedKept))
            }
        }
        if !muted { mutedNearby.removeAll { $0.id == id } }
        changed()
    }

    private func changed() {
        state.places = places
        state.mutedNearby = mutedNearby
        WatchHereTable.shared.invalidate()
        keepStop()
        save()
        Task { await sync() }
        AppModel.shared.updateNudges()
    }

    private func keepStop() {
        let kept = Set(places.filter { !$0.muted }.map(\.id))
        ShoppingSession.shared.keep(kept)
        hereChanged(here.keep(kept))
    }

    // What each place's arrival says, from the engine (AppModel).
    func useNudges(_ periods: [ArrivalPeriod]) {
        let watched = watchPlaces()
        state.periods = periods
        save()
        nudgesWorkedOut += 1
        if dropPrepared(since: watched) { AppModel.shared.updateWatch() }
    }

    // What automatic nudges look for, from the engine (AppModel). When it
    // changes (a card added, a new quarter), the next move looks again
    // without waiting.
    func useTargets(_ json: String) {
        let next = NudgeTargets.read(json)
        state.targets = json
        if next?.kinds != targets?.kinds || next?.search != targets?.search || next?.credits != targets?.credits || next?.picks != targets?.picks {
            state.looked = nil
            state.lookedAt = nil
            looked = nil
        }
        targets = next
        if !AppModel.shared.hasCards { ShoppingSession.shared.end() }
        if next?.empty ?? true { dropNearby() }
        save()
    }

    // The notification's actions, in the engine's words.
    func useText(_ text: NudgeText) {
        guard state.mute != text.mute || state.useLabel != text.used else { return }
        state.mute = text.mute
        state.useLabel = text.used
        save()
        registerCategory()
    }

    private func dropNearby() {
        guard !nearby.isEmpty || state.autoNudges != nil else { return }
        let watched = watchPlaces()
        places = picked
        state.places = places
        state.autoNudges = nil
        let moved = dropPrepared(since: watched)
        keepStop()
        save()
        Task { await sync() }
        if moved { AppModel.shared.updateWatch() }
    }

    // The Watch's prepared Here is for the places as they were watched.
    // While locked it can't be made again, so it stays for the places that
    // didn't change: `WatchPrepared.shown` checks Here's place against the
    // table, so a place changed or added since shows no Here and waits for
    // the unlock, which drops the table then (`unlockedIfOwed`).
    @discardableResult
    private func dropPrepared(since watched: [WatchPrepared.Watched]) -> Bool {
        guard !WatchPrepared.samePlaces(watched, watchPlaces()) else { return false }
        if UIApplication.shared.isProtectedDataAvailable {
            preparedOwed = false
            WatchHereTable.shared.invalidate()
        } else {
            preparedOwed = true
        }
        return true
    }

    // At the unlock, and whenever the wallet reads again first.
    func unlockedIfOwed() {
        guard preparedOwed else { return }
        preparedOwed = false
        WatchHereTable.shared.invalidate()
    }

    // MARK: Looking near the phone (automatic)

    private var lookingAllowed: Bool { monitoring && mode == .auto && access == .always }

    private func startMoves() {
        guard lookingAllowed, CLLocationManager.significantLocationChangeMonitoringAvailable() else {
            stopMoves()
            return
        }
        if moves == nil {
            moves = MoveWatcher { [weak self] location in
                Task { await self?.moved(to: location) }
            } stopped: { [weak self] visit in
                Task { await self?.stopped(at: visit.location, arrived: visit.arrivalDate) }
            } left: { [weak self] visit in
                Task { await self?.left(visit.location, on: visit.departureDate) }
            }
        }
        moves?.start()
    }

    // Visits stop coming, so the departures they left go too.
    private func stopMoves() {
        moves?.stop()
        moves = nil
        departures.clear()
    }

    // A significant change: the phone has moved several hundred meters or
    // more. A look, if it's far enough from the last one.
    private func moved(to location: CLLocation) async {
        pruneDepartures()
        await look(near: location, fresh: Self.usable(location))
    }

    // iOS hands over the last place it knew when the service starts, which
    // after a flight is the country the phone left. A look from such a fix
    // still finds stores, but only a recent, close enough fix may turn
    // abroad mode on or off.
    static func usable(_ location: CLLocation, now: Date = .now) -> Bool {
        location.horizontalAccuracy >= 0
            && location.horizontalAccuracy <= roughest
            && now.timeIntervalSince(location.timestamp) < late
    }

    // A stop (iOS's visits): the phone has stayed somewhere a few minutes.
    // Moves come on the way, so the last look may not have reached this
    // store: a look here now, then one arrival at the watched places within
    // reach of the stop, through the same quiet rules as a circle's.
    func stopped(at location: CLLocation, arrived: Date) async {
        pruneDepartures()
        guard accepting(), mode == .auto, Date.now.timeIntervalSince(arrived) < Self.late else { return }
        // A visit's wake is short: held through the look and the arrival
        // (whose table rebuild takes its own), so neither is cut off between.
        let time = BackgroundTime("store visit")
        defer { time.end() }
        let begun = epoch
        for _ in 0..<50 where looking {
            try? await Task.sleep(for: .milliseconds(200))
        }
        guard epoch == begun else { return }
        await look(near: location, now: true, stop: true)
        let reach = visitReach
        let near = places.filter {
            $0.location.distance(from: location) <= reach
                && !gather.left($0.id, since: arrived, epoch: begun, departed: departures.last(near: $0.location, within: reach))
        }
        guard !near.isEmpty else { return }
        await self.arrived(at: near.map { ($0, arrived) }, near: location, epoch: begun)
    }

    private var visitReach: CLLocationDistance {
        (AppModel.shared.home?.nudges.auto.visit).map { CLLocationDistance($0) } ?? Self.visitNear
    }

    private func pruneDepartures() {
        departures.prune()
        departuresDueAgain()
    }

    private func departuresDueAgain() {
        departuresDue?.cancel()
        guard let due = departures.expires else {
            departuresDue = nil
            return
        }
        departuresDue = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, due.timeIntervalSinceNow)))
            guard !Task.isCancelled else { return }
            self?.pruneDepartures()
        }
    }

    private func backgrounded() {
        departures.background(trip: ShoppingSession.shared.running, near: places.map(\.location), within: visitReach)
        departuresDueAgain()
    }

    static func left(_ departed: Date?, since arrived: Date) -> Bool {
        departed.map { $0 >= arrived } ?? false
    }

    // A visit's end: the store shown there, if any, stops showing. Never
    // relied on: a stop also ends with its time or the next store. Like an
    // arrival, it checks the trip first.
    private func left(_ location: CLLocation, on date: Date) async {
        pruneDepartures()
        guard accepting() else { return }
        departures.record(location, on: date)
        departuresDueAgain()
        let reach = visitReach
        let near = places.filter { $0.location.distance(from: location) <= reach }.map(\.id)
        guard !near.isEmpty else { return }
        await serially {
            let shown = ShoppingSession.shared.stop
            for id in near { ShoppingSession.shared.left(id, on: date) }
            self.hereLeft(near, on: date, shown: shown)
        }
    }

    // The stores near the phone to watch: one Apple Maps search for the
    // kinds of place the wallet needs, one by name for a store that turns a
    // saved card away, if any, and one by name for each of a few stores
    // where a credit runs out this month; then the engine picks the nearest
    // that would nudge, and as many as fit beside the picked stores replace
    // the last look's.
    func look(near location: CLLocation, now: Bool = false, stop: Bool = false, fresh: Bool = true) async {
        guard accepting(), lookingAllowed || now, mode == .auto, stateRead, !looking,
              let first = targets, !first.empty, let firstJSON = state.targets
        else { return }
        let begun = epoch
        let current = { self.epoch == begun && self.accepting() && self.mode == .auto }
        var targets = first
        var json = firstJSON
        let text = AppModel.shared.home?.nudges
        if !now, let last = state.looked {
            let every = text.map { TimeInterval($0.auto.every) } ?? Self.lookEvery
            let moved = text.map { CLLocationDistance($0.auto.moved) } ?? Self.lookMoved
            if Date.now.timeIntervalSince(last) < every { return }
            if let at = state.lookedAt, at.count == 2,
               CLLocation(latitude: at[0], longitude: at[1]).distance(from: location) < moved { return }
        }
        looking = true
        defer { looking = false }
        let task = UIApplication.shared.beginBackgroundTask(withName: "store nudges look")
        defer { UIApplication.shared.endBackgroundTask(task) }
        state.looked = .now
        state.lookedAt = [location.coordinate.latitude, location.coordinate.longitude]
        looked = .now
        save()
        let radius = text.map { CLLocationDistance($0.auto.radius) } ?? Self.lookRadius
        // Offline, the last look's places stay.
        let names = ([targets.search].compactMap { $0 } + (targets.credits ?? []))
        guard var searched = await Self.find(near: location, radius: radius, kinds: targets.kinds, names: names, while: current), current() else { return }
        // In or back from another country: what to look for changes (cards
        // compare after foreign fees), so it's worked out again and looked
        // for once more here before choosing.
        if fresh, AbroadMode.shared.saw(searched) {
            await AppModel.shared.workOutNudgesNow()
            guard current(), let next = self.targets, let nextJSON = state.targets, !next.empty else { return }
            targets = next
            json = nextJSON
            let names = ([targets.search].compactMap { $0 } + (targets.credits ?? []))
            guard let again = await Self.find(near: location, radius: radius, kinds: targets.kinds, names: names, while: current), current() else { return }
            searched = again
        }
        let found = searched + Self.picked(near: location, radius: radius, kinds: targets.picks ?? [], besides: searched)
        guard let parsed = try? JSONSerialization.jsonObject(with: Data(json.utf8)),
              let data = try? await AppModel.shared.raw("nudgeWatch", ["places": found.map(\.engine), "targets": parsed], wallet: false),
              let rows = try? JSONDecoder().decode(NudgeWatchRows.self, from: data).rows,
              current()
        else { return }
        replaceNearby(rows, found: found, max: text?.max ?? 19, stoppedAt: stop ? location : nil)
    }

    // Places the person said the kind of, of a kind that nudges, that the
    // searches didn't find: Apple Maps files most under "store", which
    // automatic nudges don't search for.
    private static func picked(near location: CLLocation, radius: CLLocationDistance, kinds: [String], besides found: [FoundPlace]) -> [FoundPlace] {
        guard !kinds.isEmpty else { return [] }
        return PlaceKinds.shared.near(location, within: radius)
            .filter { pick in
                kinds.contains(pick.kind)
                    && !found.contains { PlaceKinds.same(pick, name: $0.name, mapID: $0.mapID, at: $0.location) }
            }
            .map { pick in
                FoundPlace(
                    name: pick.name, category: nil, meters: pick.location.distance(from: location),
                    coordinate: pick.coordinate, mapID: pick.mapID
                )
            }
    }

    private static func find(near location: CLLocation, radius: CLLocationDistance, kinds: [String], names: [String], while going: () -> Bool) async -> [FoundPlace]? {
        var requests: [MKLocalSearch] = []
        if !kinds.isEmpty {
            let request = MKLocalPointsOfInterestRequest(center: location.coordinate, radius: radius)
            request.pointOfInterestFilter = MKPointOfInterestFilter(including: kinds.map { MKPointOfInterestCategory(rawValue: $0) })
            requests.append(MKLocalSearch(request: request))
        }
        for search in names {
            let request = MKLocalSearch.Request()
            request.naturalLanguageQuery = search
            request.resultTypes = .pointOfInterest
            request.region = MKCoordinateRegion(center: location.coordinate, latitudinalMeters: radius * 2, longitudinalMeters: radius * 2)
            requests.append(MKLocalSearch(request: request))
        }
        return await search(requests, while: going) { places(try await $0.start(), from: location, within: radius) }
    }

    // Nil when every search failed (offline), or when `going` turns false
    // (the trip ended) before one starts; none found is an empty list.
    static func search<Request>(_ requests: [Request], while going: () -> Bool, _ run: (Request) async throws -> [FoundPlace]) async -> [FoundPlace]? {
        var found: [FoundPlace] = []
        var failures = 0
        for request in requests {
            guard going() else { return nil }
            do {
                found += try await run(request)
            } catch let error as MKError where error.code == .placemarkNotFound {
                continue
            } catch {
                failures += 1
            }
        }
        return failures == requests.count && !requests.isEmpty ? nil : found
    }

    private static func places(_ response: MKLocalSearch.Response, from location: CLLocation, within radius: CLLocationDistance) -> [FoundPlace] {
        response.mapItems.compactMap { item in
            guard let name = item.name else { return nil }
            let meters = item.location.distance(from: location)
            guard meters <= radius else { return nil }
            return FoundPlace(name: name, category: item.pointOfInterestCategory?.rawValue, meters: meters, coordinate: item.location.coordinate, mapID: item.identifier?.rawValue, region: item.addressRepresentations?.region?.identifier)
        }
    }

    // Keeps a place's id (and so its circle and what the log remembers of
    // it) when the same store turns up again. A new place found by a stop's
    // look starts as arrived when the stop is inside its circle: the stop
    // nudges for the places there itself, and a circle added around the
    // phone would otherwise report an arrival at once, one for each.
    private func replaceNearby(_ rows: [NudgeWatchRow], found: [FoundPlace], max: Int, stoppedAt stop: CLLocation? = nil) {
        let before = nearby
        let watched = watchPlaces()
        var kept: [WatchedPlace] = []
        var quiet: [WatchedPlace] = [] // muted ones found again: listed, not watched
        var nudges: [String: [Arrival?]] = [:]
        let room = Swift.max(0, max - picked.count)
        for row in rows where kept.count < room {
            guard let spot = Spot(row.title, place: row.place, in: found) else { continue }
            let same = { (p: WatchedPlace) in
                p.query == row.query && p.kind == row.kind && p.location.distance(from: spot.location) < Self.samePlace
            }
            if picked.contains(where: same) || kept.contains(where: same) || quiet.contains(where: same) { continue }
            if let muted = mutedNearby.first(where: same) {
                quiet.append(muted)
                continue
            }
            let id = before.first(where: same)?.id ?? UUID().uuidString
            if let stop, !before.contains(where: same), spot.location.distance(from: stop) <= Self.radius {
                assumed[id] = .satisfied
            }
            kept.append(WatchedPlace(
                id: id, name: spot.name, query: row.query, kind: row.kind,
                latitude: spot.latitude, longitude: spot.longitude, muted: false, auto: true, exact: row.exact
            ))
            nudges[id] = row.nudges
        }
        places = picked + kept + quiet
        state.places = places
        state.autoNudges = nudges
        dropPrepared(since: watched)
        ShoppingSession.shared.forget(places: WatchedPlace.flipped(before, kept))
        keepStop()
        save()
        Task { await sync() }
        AppModel.shared.updateNudges()
    }

    // MARK: Watching

    // Nothing that uses location starts before location has been asked:
    // the monitor, like the session, would make iOS ask at launch, before
    // the person has seen why.
    private func start() {
        if monitoring {
            holdSession()
        } else {
            session?.invalidate()
            session = nil
            hereChanged(here.clear())
        }
        if watching == nil {
            if access != .unasked {
                watching = Task { [weak self] in await self?.watch() }
            }
        } else {
            Task { await sync() }
        }
        startMoves()
    }

    // Only once Always is given: a session that asks for more than the app
    // has makes iOS ask.
    private func holdSession() {
        guard session == nil, access == .always else { return }
        session = CLServiceSession(authorization: .always)
    }

    // One monitor for the process's life: only one of a name can be open,
    // and its conditions are kept by the system between launches.
    private func watch() async {
        // CLMonitor keeps its conditions in a protected file, so it can be
        // opened only once the phone has been unlocked.
        if !UIApplication.shared.isProtectedDataAvailable {
            for await _ in NotificationCenter.default.notifications(named: UIApplication.protectedDataDidBecomeAvailableNotification) {
                break
            }
        }
        reread()
        let monitor = await CLMonitor(Self.monitorName)
        self.monitor = monitor
        for id in await monitor.identifiers {
            if await monitor.record(for: id)?.lastEvent.state == .unknown { readings.added(id, assuming: nil) }
        }
        await sync()
        do {
            for try await event in await monitor.events {
                await arrived(event)
            }
        } catch { return }
    }

    // The file, if it couldn't be read at launch.
    private func reread() {
        guard !stateRead else { return }
        let read = Self.read()
        guard read.state != nil || !read.exists else { return }
        state = read.state ?? NudgeState()
        stateRead = true
        places = state.places
        targets = NudgeTargets.read(state.targets)
        mutedNearby = state.mutedNearby ?? []
        looked = state.looked
        WatchHereTable.shared.invalidate()
    }

    // The monitor's circles: one for each place that isn't muted, while on.
    private func sync() async {
        await syncing.run { await self.applyCircles() }
    }

    private func applyCircles() async {
        guard let monitor else { return }
        let wanted = monitoring ? places.filter { !$0.muted } : []
        let ids = Set(wanted.map(\.id))
        let moved = recentered
        recentered = []
        for id in await monitor.identifiers where !ids.contains(id) || moved.contains(id) {
            await monitor.remove(id)
            readings.removed(id)
        }
        let have = Set(await monitor.identifiers)
        for place in wanted where !have.contains(place.id) {
            let circle = CLMonitor.CircularGeographicCondition(center: place.coordinate, radius: Self.radius)
            let state = assumed.removeValue(forKey: place.id)
            readings.added(place.id, assuming: state)
            if let state {
                await monitor.add(circle, identifier: place.id, assuming: state)
            } else {
                await monitor.add(circle, identifier: place.id)
            }
        }
    }

    // Places in one building or lot have circles that overlap, so one
    // arrival can satisfy several: they're gathered for a moment and make one
    // notification, and the log's stop rule keeps a later one there quiet.
    private func arrived(_ event: CLMonitor.Event) async {
        pruneDepartures()
        let exited = readings.read(event.identifier, event.state)
        guard let place = places.first(where: { $0.id == event.identifier }) else { return }
        if event.state == .unsatisfied {
            guard exited, accepting() else { return }
            gather.leave(place.id, on: event.date, epoch: epoch)
            await serially {
                let shown = ShoppingSession.shared.stop
                ShoppingSession.shared.left(place.id, on: event.date)
                self.hereLeft([place.id], on: event.date, shown: shown)
            }
            return
        }
        guard event.state == .satisfied, accepting(), Date.now.timeIntervalSince(event.date) < Self.late else { return }
        enter(place, on: event.date)
    }

    private func enter(_ place: WatchedPlace, on date: Date) {
        let begun = epoch
        guard gather.enter(place, on: date, epoch: begun) else { return }
        Task {
            let task = UIApplication.shared.beginBackgroundTask(withName: "store nudges entered")
            defer { UIApplication.shared.endBackgroundTask(task) }
            try? await Task.sleep(for: .seconds(Self.gather))
            guard epoch == begun, let batch = gather.take(epoch: begun) else { return }
            await arrived(at: batch, near: Self.lastKnown(), epoch: begun)
        }
    }

    // Where the phone last was, if iOS has a recent enough fix: it has one
    // when it reports a circle entered.
    private static func lastKnown() -> CLLocation? {
        guard let location = CLLocationManager().location,
              Date.now.timeIntervalSince(location.timestamp) < 5 * 60,
              location.horizontalAccuracy >= 0, location.horizontalAccuracy <= 2 * radius
        else { return nil }
        return location
    }

    // Quiet unless nudges are on and the engine's log says to show it. The
    // engine picks the main store among the places (`nudgeStop`), and the
    // notification names the others with a different card; a tap opens the
    // main store's answer, and Mute here mutes it.
    // `epoch` is the one the arrival was received in: a change since drops it.
    private func arrived(at batch: [ArrivalGather.Entry], near here: CLLocation?, after delay: TimeInterval? = nil, again: Bool = false, epoch received: Int? = nil) async {
        let begun = received ?? epoch
        await serially {
            guard self.epoch == begun, self.on else { return }
            self.hereArrived(batch, epoch: begun)
            switch self.delivery {
            case .lockScreen:
                await self.live(batch, epoch: begun)
                // `arriving` may have retired the stop shown, with no new one.
                self.hereChanged(false)
            case .notification: await self.decide(batch.map(\.place), near: here, after: delay, again: again, epoch: begun)
            case nil: return
            }
        }
    }

    // Arrivals and exits are handled one at a time, in the order they came.
    private func serially(_ work: @escaping () async -> Void) async {
        await deciding.run(work)
    }

    // MARK: The Watch's Here

    // The engine's `WatchStore` for the paired Watch, while a stop is fresh.
    // A place not named exactly as it's watched now opens a choice.
    func watchStore(at now: Date) -> [String: Any]? {
        guard WatchArrival.offered, var field = here.field(at: now), let store = here.store(at: now) else { return nil }
        field["exact"] = WatchedPlace.pickable(store.place, in: places)
        field["merchantId"] = nil
        if let id = merchantId(of: store.place, on: Day.text(now)) { field["merchantId"] = id }
        return field
    }

    // Here's place as it's watched now, for the picks prepared while the
    // phone was unlocked (`WatchPrepared`).
    func watchHere(at now: Date) -> WatchPrepared.Here? {
        guard WatchArrival.offered, let store = here.store(at: now) else { return nil }
        return WatchPrepared.Here(place: store.place, query: store.query, kind: store.kind,
                                  exact: WatchedPlace.pickable(store.place, in: places),
                                  merchantId: merchantId(of: store.place, on: Day.text(now)),
                                  seen: store.seen)
    }

    // The places an arrival can make Here, as `watchPrepared` takes them.
    func watchPlaces() -> [WatchPrepared.Watched] {
        let day = Day.text(.now)
        return places.filter { !$0.muted }.map {
            (id: $0.id, query: $0.query, kind: $0.kind, exact: WatchedPlace.pickable($0.id, in: places),
             merchantId: merchantId(of: $0.id, on: day))
        }
    }

    // The store a place's nudge is about, by earnrate's id: one identity
    // for its nudge, its Lock Screen pick and the Watch's Here. Nil for a
    // nudge worked out before 1.8, or one with nothing to say; a place known
    // by its kind has one when its name is a known store's. Consumers check
    // the kind and `exact` first, and go by the exact name without one.
    func merchantId(of id: String, on day: String) -> String? {
        nudge(for: id, on: day)?.merchantId
    }

    // When the trip's Lock Screen pick stops showing its store, while it
    // shows one: the Watch's Smart Stack promotes nothing beside it.
    func watchLive(at now: Date) -> Date? {
        guard WatchArrival.offered, delivery == .lockScreen,
              let stop = ShoppingSession.shared.stop, stop.expires > now
        else { return nil }
        return stop.expires
    }

    // A replaced wallet starts a new Watch generation.
    func forgetHere() {
        hereChanged(here.reset(now: .now))
    }

    // Before the arrival is decided, so a quiet stop, or one past the day's
    // limits, is still Here. Only while Always is still given; a place muted
    // or removed since is let go, and in a Lock Screen trip so is a stop
    // from before the trip. An exit or departure recorded while the batch
    // waited lets its place go, as `live` checks before its pick.
    private func hereArrived(_ batch: [ArrivalGather.Entry], epoch begun: Int) {
        guard Self.access(CLLocationManager().authorizationStatus) == .always else { return }
        let since = delivery == .lockScreen ? ShoppingSession.shared.trip?.started : nil
        let reach = visitReach
        let day = Day.text(.now)
        let entries = batch.compactMap { entry -> WatchArrival.Entry? in
            guard let place = places.first(where: { $0.id == entry.place.id && !$0.muted }),
                  since.map({ entry.date >= $0 }) ?? true,
                  !gather.left(place.id, since: entry.date, epoch: begun, departed: departures.last(near: place.location, within: reach))
            else { return nil }
            return (place.id, place.query, place.kind, merchantId(of: place.id, on: day), entry.date)
        }
        hereChanged(here.arrived(entries, now: .now))
    }

    // `shown` is the trip's store before the exit: the Watch hears when it
    // stops showing.
    private func hereLeft(_ ids: [String], on date: Date, shown: ShoppingSession.Stop?) {
        var changed = ShoppingSession.shared.stop != shown
        for id in ids {
            if here.left(id, on: date, now: .now) { changed = true }
        }
        hereChanged(changed)
    }

    private func hereChanged(_ changed: Bool) {
        let live = watchLive(at: .now)
        guard changed || live != liveSent else { return }
        liveSent = live
        AppModel.shared.updateWatch()
        hereExpiry?.cancel()
        guard let expires = here.store?.expires else { return }
        // Takes Here out of the Watch's payload while the app runs; never
        // relied on, since the Watch expires it on its own.
        hereExpiry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, expires.timeIntervalSinceNow) + 1))
            guard !Task.isCancelled, let self, self.here.store?.expires == expires,
                  self.here.expire(now: .now)
            else { return }
            AppModel.shared.updateWatch()
        }
    }

    // During a trip a store shows on its Live Activity, never as a banner,
    // and takes no notification's place in the day's four. A store removed
    // or muted since is let go with its time. The stop shows the trip's
    // pick for its one place only when `nudgeStop` lets it through the same
    // quiet rules and three a day as a banner, against the log as it is
    // now: another stop may have said its credit since the trip began. The
    // log is saved once the update is sent, never for a stop not shown; a
    // repeat callback for the stop shown is let go before it's counted. A
    // pick made before the day, zone, country or card data changed isn't sent.
    private func live(_ batch: [ArrivalGather.Entry], epoch begun: Int) async {
        let session = ShoppingSession.shared
        // Before the table's rebuild, which a visit's wake can be cut short in.
        let time = BackgroundTime("store stop")
        defer { time.end() }
        await prepareTableIfWanted()
        let basis = Self.tableBasis()
        guard epoch == begun, !time.expired else { return }
        let current = batch.filter { entry in places.contains { $0.id == entry.place.id && !$0.muted } }
        guard stateRead, let pending = session.arriving(current.map { ($0.place.id, $0.date) }),
              let place = places.first(where: { $0.id == pending.place })
        else { return }
        let day = Day.text(.now)
        let row = await tripRow(for: place, on: day)
        var fields: [String: Any] = [
            "places": [[
                "id": place.id,
                "nudge": nudge(for: place.id, on: day)?.engine ?? NSNull(),
                "muted": place.muted,
                "picked": place.picked,
                "query": place.query,
                "kind": place.kind ?? NSNull(),
                "exact": place.exact == true,
                "at": ["latitude": place.latitude, "longitude": place.longitude],
            ] as [String: Any]],
            "search": targets?.search ?? NSNull(),
            "now": Date.now.timeIntervalSince1970 * 1000,
            "day": day,
            "live": ["row": row.flatMap(Self.engine) ?? NSNull()],
        ]
        if let log = state.log, let parsed = try? JSONSerialization.jsonObject(with: Data(log.utf8)) {
            fields["log"] = parsed
        }
        let still = { self.epoch == begun && self.on && self.delivery == .lockScreen && WatchedPlace.pickable(place.id, in: self.places) }
        let reach = visitReach
        let stands = {
            still() && !time.expired && basis == Self.tableBasis()
                && !self.gather.left(place.id, since: pending.arrived, epoch: begun, departed: self.departures.last(near: place.location, within: reach))
        }
        guard let data = try? await AppModel.shared.raw("nudgeStop", fields, wallet: false), stands(),
              let stop = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              stop["show"] as? Bool == true,
              let picked = stop["live"] as? [String: Any], let logged = stop["log"] as? [String: Any],
              let shown = (try? JSONSerialization.data(withJSONObject: picked)).flatMap({ try? JSONDecoder().decode(ShoppingRow.self, from: $0) }),
              let log = try? JSONSerialization.data(withJSONObject: logged)
        else { return }
        guard await session.show(pending, row: shown, still: stands) else { return }
        state.log = String(decoding: log, as: UTF8.self)
        save()
        hereChanged(true)
    }

    // The trip's picks, made again from the wallet as it is now: at the
    // start, after anything they're made from changes, and on unlock. Not
    // while the wallet can't be read or a purchase waits to be recorded:
    // until then the trip shows no store rather than an old pick.
    func prepareTable() async {
        let session = ShoppingSession.shared
        session.refresh(basis: Self.tableBasis())
        guard on, delivery == .lockScreen, stateRead, session.running,
              UIApplication.shared.isProtectedDataAvailable, AppModel.shared.isReady, !AppModel.shared.writesWaiting
        else { return }
        let generation = session.tableGeneration
        let basis = Self.tableBasis()
        guard let data = try? await AppModel.shared.rawReadableWallet("shoppingTable", tableFields(on: Day.text(.now)), worker: true),
              basis == Self.tableBasis(),
              let table = ShoppingTable(data, generation: generation, basis: basis)
        else { return }
        session.use(table)
    }

    func prepareTableIfWanted() async {
        if ShoppingSession.shared.refresh(basis: Self.tableBasis()) { await prepareTable() }
    }

    func tableFields(on day: String) -> [String: Any] {
        ShoppingTable.fields(
            places: places.map { (id: $0.id, query: $0.query, kind: $0.kind, muted: $0.muted, exact: $0.exact == true) },
            targets: state.targets,
            log: state.log,
            day: day,
            abroad: AbroadMode.shared.on
        )
    }

    // Readable while the phone is locked: the day, time zone, country and
    // card data a table was made for.
    static func tableBasis(now: Date = .now) -> String {
        let abroad = AbroadMode.shared
        return ShoppingTable.basis(
            day: Day.text(now), zone: TimeZone.current.identifier,
            country: abroad.on ? abroad.country ?? "abroad" : nil, data: AppModel.shared.dataVersion
        )
    }

    // The trip's pick for a place: by its id, or for a place found since
    // the trip began, by the store its nudge is about, else the store its
    // exact name is.
    private func tripRow(for place: WatchedPlace, on day: String) async -> ShoppingRow? {
        let session = ShoppingSession.shared
        if let row = session.row(place: place.id, on: day) { return row }
        guard place.kind == nil, place.exact == true else { return nil }
        if let store = merchantId(of: place.id, on: day) { return session.row(store: store, on: day) }
        guard let data = try? await AppModel.shared.raw("shoppingStore", ["query": place.query], wallet: false),
              let found = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let store = found["merchantId"] as? String
        else { return nil }
        return session.row(store: store, on: day)
    }

    private static func engine(_ row: ShoppingRow) -> Any? {
        (try? JSONEncoder().encode(row)).flatMap { try? JSONSerialization.jsonObject(with: $0) }
    }

    private func decide(_ batch: [WatchedPlace], near here: CLLocation?, after delay: TimeInterval?, again: Bool, epoch begun: Int) async {
        guard on, stateRead, !batch.isEmpty else { return }
        let task = UIApplication.shared.beginBackgroundTask(withName: "store nudge")
        defer { UIApplication.shared.endBackgroundTask(task) }
        let day = Day.text(.now)
        let rows: [[String: Any]] = batch.map { place in
            var row: [String: Any] = [
                "id": place.id,
                "nudge": nudge(for: place.id, on: day)?.engine ?? NSNull(),
                "muted": place.muted,
                "picked": place.picked,
                "query": place.query,
                "kind": place.kind ?? NSNull(),
                "exact": place.exact == true,
                "at": ["latitude": place.latitude, "longitude": place.longitude],
            ]
            if let here { row["meters"] = place.location.distance(from: here) }
            return row
        }
        var fields: [String: Any] = [
            "places": rows,
            "search": targets?.search ?? NSNull(),
            "now": Date.now.timeIntervalSince1970 * 1000,
            "day": day,
            "again": again,
        ]
        if let log = state.log, let parsed = try? JSONSerialization.jsonObject(with: Data(log.utf8)) {
            fields["log"] = parsed
        }
        guard let data = try? await AppModel.shared.raw("nudgeStop", fields, wallet: false),
              epoch == begun, on, delivery == .notification,
              let stop = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let show = stop["show"] as? Bool
        else { return }
        let newLog = stop["log"].flatMap { try? JSONSerialization.data(withJSONObject: $0) }
        let keepLog = {
            guard let newLog else { return }
            self.state.log = String(decoding: newLog, as: UTF8.self)
            self.save()
        }
        guard show, let id = stop["id"] as? String,
              let nudge = stop["nudge"] as? [String: Any],
              let title = nudge["title"] as? String, let body = nudge["body"] as? String
        else {
            keepLog()
            return
        }
        // Past the day's limit on notifications it's dropped (it's about
        // where the phone is now), and the nudge log stays as it was, so
        // the places aren't counted as nudged. Checked again as the limit
        // counts it, which can wait behind other notices, and posted in
        // the same turn: both logs are saved only once it's posted.
        let still: @MainActor () -> Bool = { self.places.contains { $0.id == id && !$0.muted } && self.epoch == begun && self.on && self.delivery == .notification }
        guard still() else { return }
        let identity = NudgeDeliveries.identity(stop)
        _ = await Notices.ask(.nudge, still: still, submit: {
            let use = identity.flatMap { self.issue(for: id, merchantId: $0.merchantId, cardId: $0.cardId, on: day) }
            guard await self.post(title: title, body: body, for: id, after: delay, use: use) else { return false }
            keepLog()
            return true
        })
    }

    // What a watched place's nudge says today, for the setting's list.
    func today(_ id: String) -> Arrival? {
        _ = nudgesWorkedOut
        let day = Day.text(.now)
        return nudge(for: id, on: day)?.on(day)
    }

    // Why a watched place has no nudge today, when the engine says why.
    func quiet(_ id: String) -> String? {
        _ = nudgesWorkedOut
        let day = Day.text(.now)
        guard let period = state.periods.first(where: { $0.from <= day && day <= $0.until }),
              let found = period.nudges[id], found == nil
        else { return nil }
        return period.quiet?[id]
    }

    // The nudge worked out for this place for the period today is in, if
    // it says anything: from the wallet's own answers when those have been
    // worked out since the place was found, else from automatic nudges' look.
    private func nudge(for id: String, on day: String) -> Arrival? {
        if let period = state.periods.first(where: { $0.from <= day && day <= $0.until }),
           let found = period.nudges[id] {
            return found
        }
        guard let periods = targets?.periods, let nudges = state.autoNudges?[id],
              let i = periods.firstIndex(where: { $0.from <= day && day <= $0.until }),
              nudges.indices.contains(i)
        else { return nil }
        return nudges[i]
    }

    // A plain banner: no sound, not Time Sensitive. With `use`, I used it
    // beside Mute here, in the category the Watch's state calls for.
    private func post(title: String, body: String, for place: String, after delay: TimeInterval?,
                      use: NudgeDelivery? = nil) async -> Bool {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = nil
        content.interruptionLevel = .active
        content.categoryIdentifier = use == nil ? Self.category : WatchSender.shared.nudgeUse()
        content.threadIdentifier = Self.category
        var info: [String: Any] = ["nudge": place]
        if let use {
            info[NudgeUse.deliveryKey] = use.id
            info[NudgeUse.cardKey] = use.cardId
            info[NudgeUse.storeKey] = use.merchantId
        }
        content.userInfo = info
        let trigger = delay.map { UNTimeIntervalNotificationTrigger(timeInterval: $0, repeats: false) }
        let request = UNNotificationRequest(identifier: "nudge.\(place)", content: content, trigger: trigger)
        return (try? await UNUserNotificationCenter.current().add(request)) != nil
    }

    // The Watch's Double Tap takes the first action.
    private func registerCategory() {
        guard let mute = state.mute else { return }
        let action = UNNotificationAction(identifier: Self.muteAction, title: mute, options: [])
        var categories = [UNNotificationCategory(identifier: Self.category, actions: [action], intentIdentifiers: [])]
        if Self.offersUse, let used = state.useLabel {
            let open = UNNotificationAction(identifier: NudgeUse.action, title: used, options: [.foreground])
            let queue = UNNotificationAction(identifier: NudgeUse.action, title: used, options: [])
            categories.append(UNNotificationCategory(identifier: NudgeUse.open, actions: [open, action], intentIdentifiers: []))
            categories.append(UNNotificationCategory(identifier: NudgeUse.queue, actions: [queue, action], intentIdentifiers: []))
        }
        UNUserNotificationCenter.current().setNotificationCategories(Set(categories))
    }

    static var offersUse: Bool { PreviewFeatures.on(.nudgeUsed) }

    // MARK: I used it

    // A delivery for a nudge about to be posted: kept before it's posted,
    // or none, and the nudge goes with Mute here alone.
    private func issue(for place: String, merchantId: String, cardId: String, on day: String) -> NudgeDelivery? {
        guard Self.offersUse, state.useLabel != nil, let found = places.first(where: { $0.id == place }) else { return nil }
        let delivery = NudgeDelivery(id: UUID().uuidString, place: place, query: found.query, kind: found.kind,
                                     merchantId: merchantId, cardId: cardId, day: day, at: .now)
        let kept = changeDeliveries { list in
            list.append(delivery)
            return true
        }
        return kept == true ? delivery : nil
    }

    // Read, changed and written in one go: nil when the file can't be read
    // or written, false when `change` changed nothing (nothing is written).
    private func changeDeliveries(_ change: (inout [NudgeDelivery]) -> Bool) -> Bool? {
        let file = NudgeDeliveryFile.shared
        guard var list = file.read() else { return nil }
        guard change(&list) else {
            storedDeliveries = list
            return false
        }
        let current = NudgeDeliveries.tidy(list, now: .now)
        guard file.write(current) else { return nil }
        storedDeliveries = current
        return true
    }

    // Again from the file, as a Watch booking may have changed it.
    func reloadDeliveries() {
        if let list = NudgeDeliveryFile.shared.read() { storedDeliveries = list }
    }

    func delivery(_ id: String) -> NudgeDelivery? {
        reloadDeliveries()
        return deliveries.first { $0.id == id }
    }

    // The store and card a Watch purchase with this delivery may book, as
    // the engine is told (`NudgeDeliveries.checked`).
    func bookable(_ id: String, event: String) -> Any? {
        NudgeDeliveryFile.shared.read().flatMap { NudgeDeliveries.checked($0, id, event: event) }
    }

    // Taken by a Watch purchase once checked: nil when it couldn't be
    // saved, false when it went another way first.
    func watchTook(_ id: String, event: String) -> Bool? {
        changeDeliveries { NudgeDeliveries.watched(&$0, id, event: event, now: .now) }
    }

    // I used it on the phone or from a Watch: `opens` when it was tapped
    // on this phone with the app opening, which opens the record sheet;
    // either way it waits in Watch purchases until a sheet opens for it
    // (`opened`). Taken once; a tap after that, or one this phone can't
    // keep, opens the store's answer as the body does.
    func used(_ id: String, place: String?, opens: Bool) {
        guard Self.offersUse else {
            if opens, let place { AppModel.shared.go(.watched(place)) }
            return
        }
        let change = changeDeliveries { NudgeDeliveries.take(&$0, id, how: NudgeDelivery.queued, now: .now) != nil }
        let taken = change == true
        guard opens else {
            if taken { AppModel.shared.useWaits() }
            // Unsaved (the file unreadable before the first unlock): held,
            // and tried again at the unlock and the next foreground.
            if change == nil, !held.contains(id) { held.append(id) }
            return
        }
        if taken {
            AppModel.shared.go(.used(id))
        } else if let place {
            AppModel.shared.go(.watched(place))
        }
    }

    func retryHeld() {
        let waiting = held
        held = []
        for id in waiting { used(id, place: nil, opens: false) }
    }

    func opened(_ id: String) -> NudgeDelivery? {
        guard let list = NudgeDeliveryFile.shared.read() else { return nil }
        storedDeliveries = list
        return NudgeDeliveries.opened(list, id, opening: &openingDeliveries)
    }

    // Recorded from its sheet, or discarded from Watch purchases.
    func settle(_ id: String) {
        openingDeliveries.remove(id)
        _ = changeDeliveries { NudgeDeliveries.settle(&$0, id) }
    }

    // Undone from its sheet: it waits in Watch purchases again.
    func requeue(_ queued: NudgeDelivery) {
        openingDeliveries.remove(queued.id)
        _ = changeDeliveries { NudgeDeliveries.requeue(&$0, queued, now: .now) }
    }

    #if DEBUG
    // `-EarnrateNudgeNow Costco`: an arrival at the watched place of that
    // name, through the same checks as a real one but the four hours, shown
    // ten seconds later so the phone can be locked first. For seeing a
    // nudge (or the quiet) without walking in.
    func nudgeNow(_ name: String) async {
        guard let place = places.first(where: { $0.name == name }) else { return }
        await arrived(at: [(place, .now)], near: nil, after: 10, again: true)
    }

    // `-EarnrateNudgeEnter "Steep Brew|Whole Foods Market"`: those watched
    // places' circles entered together, as at one building or lot, shown ten
    // seconds later so the phone can be locked first.
    func enterNow(_ names: [String]) async {
        let batch = names.compactMap { name in places.first { $0.name == name } }
        await arrived(at: batch.map { ($0, .now) }, near: Self.lastKnown(), after: 10)
    }
    #endif

    // MARK: Storage

    private static var url: URL {
        URL.applicationSupportDirectory.appending(path: "store-nudges.json")
    }

    private static func read() -> (state: NudgeState?, exists: Bool) {
        guard let data = try? Data(contentsOf: url) else {
            return (nil, FileManager.default.fileExists(atPath: url.path(percentEncoded: false)))
        }
        return (try? JSONDecoder().decode(NudgeState.self, from: data), true)
    }

    // Readable after the phone's first unlock, as the widgets' cheat sheet
    // is, since an arrival or a move can come while it's locked.
    private func save() {
        reread()
        guard stateRead, let data = try? JSONEncoder().encode(state) else { return }
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        try? data.write(to: Self.url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    static func access(_ status: CLAuthorizationStatus) -> Access {
        switch status {
        case .authorizedAlways: .always
        case .authorizedWhenInUse: .whileUsing
        case .denied, .restricted: .denied
        default: .unasked
        }
    }
}

// Background time given back once, by its owner or when iOS takes it
// back: time not given back by then gets the app ended. Work that finds
// it expired stops.
final class BackgroundTime {
    private var task = UIBackgroundTaskIdentifier.invalid
    private(set) var expired = false

    init(_ name: String) {
        task = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            self?.expired = true
            self?.end()
        }
    }

    func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}

// Work run one piece at a time, in the order it was queued.
final class Serial {
    private var last: Task<Void, Never>?

    func run(_ work: @escaping () async -> Void) async {
        let before = last
        let next = Task {
            await before?.value
            await work()
        }
        last = next
        await next.value
    }
}

// What each circle last read. Only leaving an inside reading (an event or
// an assumed state) is an exit: a circle added without an assumed state
// starts unknown, and its first outside reading is where the phone already
// was. A circle watched since an earlier launch counts as inside.
struct CircleReadings {
    private var last: [String: CLMonitor.Event.State] = [:]

    mutating func added(_ id: String, assuming state: CLMonitor.Event.State?) {
        last[id] = state ?? .unknown
    }

    mutating func removed(_ id: String) {
        last[id] = nil
    }

    // True when this reading is the phone leaving the circle.
    mutating func read(_ id: String, _ state: CLMonitor.Event.State) -> Bool {
        guard state != .unknown else { return false }
        let before = last[id]
        last[id] = state
        return state == .unsatisfied && (before == nil || before == .satisfied)
    }
}

// Circle entries gathered for a moment to decide as one stop, each kept
// with the settings and trip (`epoch`) it was received in: a later epoch
// starts a new gather, and the old one's wait finds nothing to take. An
// exit drops the entries for its place that it doesn't come before.
struct ArrivalGather {
    typealias Entry = (place: WatchedPlace, date: Date)

    private(set) var epoch: Int
    private var entries: [Entry] = []
    private var exits: [String: Date] = [:]
    private var waiting = false

    init(epoch: Int = 0) {
        self.epoch = epoch
    }

    private mutating func use(_ epoch: Int) {
        if epoch != self.epoch { self = ArrivalGather(epoch: epoch) }
    }

    // True when this entry starts a gather: the caller waits, then takes.
    mutating func enter(_ place: WatchedPlace, on date: Date, epoch: Int) -> Bool {
        use(epoch)
        if let exit = exits[place.id], date <= exit { return false }
        if !entries.contains(where: { $0.place.id == place.id }) { entries.append((place, date)) }
        defer { waiting = true }
        return !waiting
    }

    mutating func leave(_ id: String, on date: Date, epoch: Int) {
        use(epoch)
        exits[id] = max(exits[id] ?? date, date)
        entries.removeAll { $0.place.id == id && $0.date <= date }
    }

    // Whether this epoch saw the place's circle exited at or after `date`:
    // a stop there that began then has been left.
    func left(_ id: String, since date: Date, epoch: Int) -> Bool {
        epoch == self.epoch && exits[id].map { $0 >= date } ?? false
    }

    // An exit or departure is recorded as it comes but acted on only after
    // the decision ahead of it, so a stop about to be sent checks both.
    func left(_ id: String, since date: Date, epoch: Int, departed: Date?) -> Bool {
        left(id, since: date, epoch: epoch) || departed.map { $0 >= date } ?? false
    }

    // What this epoch gathered, each entry at its own time; nil once the
    // epoch has moved on or nothing is left.
    mutating func take(epoch: Int) -> [Entry]? {
        guard epoch == self.epoch, waiting else { return nil }
        waiting = false
        let taken = entries
        entries = []
        return taken.isEmpty ? nil : taken
    }
}

// Where and when the phone last left somewhere, from visits' ends, so a
// departure applies to the places near it, as `left(_:on:)` retires them,
// and to a place a look finds there meanwhile. In memory only, and only for
// as long as an arrival can be late: the privacy page promises at most 20
// places and 30 minutes, so every location event and every read drops
// what's older, a timer drops the oldest when it's due, and a trip's end
// drops them all.
struct Departures {
    private var seen: [(at: CLLocation, on: Date)] = []
    private static let kept = 20
    private static let held: TimeInterval = 30 * 60 // StoreNudges.late

    var count: Int { seen.count }

    // When the oldest is due to go.
    var expires: Date? { seen.map(\.on).min().map { $0.addingTimeInterval(Self.held) } }

    mutating func record(_ location: CLLocation, on date: Date, now: Date = .now) {
        seen.append((location, date))
        prune(now: now)
    }

    // The latest departure within `reach` of this place.
    mutating func last(near place: CLLocation, within reach: CLLocationDistance, now: Date = .now) -> Date? {
        prune(now: now)
        return seen.filter { $0.at.distance(from: place) <= reach }.map(\.on).max()
    }

    // Going to the background, where a suspended app runs no timer: with
    // no trip and no watched place near any of them, none can matter.
    mutating func background(trip: Bool, near places: [CLLocation], within reach: CLLocationDistance, now: Date = .now) {
        prune(now: now)
        guard !trip, !seen.contains(where: { left in places.contains { $0.distance(from: left.at) <= reach } }) else { return }
        clear()
    }

    mutating func clear() {
        seen = []
    }

    mutating func prune(now: Date = .now) {
        let newest = max(seen.map(\.on).max() ?? now, now)
        seen = Array(seen.filter { newest.timeIntervalSince($0.on) < Self.held }.suffix(Self.kept))
    }
}

// The significant-change and visits services: the phone tells the app each
// time it has moved a good way (several hundred meters, from cell towers and
// Wi-Fi) and when it has stopped somewhere, and launches the app in the
// background for either when it isn't running. Both are the low-power
// services: no GPS kept on. Started again at every launch, which is how a
// relaunch receives its event.
private final class MoveWatcher: NSObject, CLLocationManagerDelegate {
    struct Stop {
        let location: CLLocation
        let arrivalDate: Date
        var departureDate: Date = .distantFuture
    }

    private let manager = CLLocationManager()
    private let moved: (CLLocation) -> Void
    private let stopped: (Stop) -> Void
    private let left: (Stop) -> Void

    init(moved: @escaping (CLLocation) -> Void, stopped: @escaping (Stop) -> Void, left: @escaping (Stop) -> Void) {
        self.moved = moved
        self.stopped = stopped
        self.left = left
        super.init()
        manager.delegate = self
    }

    func start() {
        manager.startMonitoringSignificantLocationChanges()
        manager.startMonitoringVisits()
    }

    func stop() {
        manager.stopMonitoringSignificantLocationChanges()
        manager.stopMonitoringVisits()
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let last = locations.last else { return }
        Task { @MainActor in self.moved(last) }
    }

    // A visit that has a departure is the phone leaving.
    nonisolated func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        guard visit.arrivalDate != .distantPast || visit.departureDate != .distantFuture else { return }
        let stop = Stop(
            location: CLLocation(
                coordinate: visit.coordinate, altitude: 0,
                horizontalAccuracy: visit.horizontalAccuracy, verticalAccuracy: -1,
                timestamp: visit.departureDate == .distantFuture ? visit.arrivalDate : visit.departureDate
            ),
            arrivalDate: visit.arrivalDate,
            departureDate: visit.departureDate
        )
        if stop.departureDate == .distantFuture {
            Task { @MainActor in self.stopped(stop) }
        } else {
            Task { @MainActor in self.left(stop) }
        }
    }
}

// Location permission whenever it changes. iOS reports Always a moment
// after its prompt has gone, and a change in the Settings app on return;
// until then automatic nudges wouldn't start.
private final class AccessWatcher: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private let changed: () -> Void

    init(changed: @escaping () -> Void) {
        self.changed = changed
        super.init()
        manager.delegate = self
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in self.changed() }
    }
}

// Asks for Always the way iOS allows: While Using first if location was
// never asked, then the one-time upgrade to Always.
private final class LocationAsk {
    private let manager = CLLocationManager()

    func always() async -> StoreNudges.Access {
        if manager.authorizationStatus == .notDetermined {
            manager.requestWhenInUseAuthorization()
            // Any answer changes this, so wait for it (up to two minutes)
            // before Always.
            for _ in 0..<1200 where manager.authorizationStatus == .notDetermined {
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
        // Not waited for: Keep Only While Using changes nothing, and the
        // prompt doesn't reliably make the app inactive, so there's no
        // telling when it has gone. AccessWatcher reports Always if given.
        if manager.authorizationStatus == .authorizedWhenInUse {
            manager.requestAlwaysAuthorization()
        }
        return StoreNudges.access(manager.authorizationStatus)
    }
}
