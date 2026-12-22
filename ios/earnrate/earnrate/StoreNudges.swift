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
    var shoppingOnly: Bool? = nil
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
    var lockReady: Bool { picked && !muted && Self.lockable(exact: exact, kind: kind) }

    // Picked before names were checked; adding it again checks its name.
    var unchecked: Bool { picked && !muted && exact == nil }

    // One Add stores can make a Lock Screen pick: a kind of place never can.
    var readdable: Bool { unchecked && kind == nil }

    // A store as Apple Maps names it now can be a Lock Screen pick: its
    // own name, not a part of it or only its kind.
    static func lockable(exact: Bool?, kind: String?) -> Bool {
        exact == true && kind == nil
    }

    // A later look can keep a place's id for a department of the store, so
    // a pick decided for it is sent only while it's still named exactly.
    static func pickable(_ id: String, in places: [WatchedPlace]) -> Bool {
        places.contains { $0.id == id && !$0.muted && lockable(exact: $0.exact, kind: $0.kind) }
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
    let shoppingKinds: [String]?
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
    let shoppingOnly: Bool?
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
        case reduced
        case always
        case whileUsing
        case denied
    }

    enum Mode: String {
        case auto
        case picked
    }

    enum SetupIssue {
        case notifications
        case always
        case precise
        case permissions
    }

    private(set) var setupPending = false
    private(set) var setupIssue: SetupIssue?
    private(set) var on: Bool
    private(set) var mode: Mode
    private(set) var activitiesOff = false
    // How the shortcut's last start went, for the controls it lands on.
    private(set) var shortcutStart: TripStart?
    private(set) var places: [WatchedPlace]
    private(set) var access: Access = .unasked
    private(set) var notificationsDenied = false
    private(set) var notificationsAllowed = false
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

    var monitoring: Bool { on || ShoppingSession.shared.running }

    static func accepts(on: Bool, session: ShoppingSession) -> Bool {
        let shopping = session.reconcile()
        return on || shopping
    }

    private func accepting() -> Bool {
        Self.accepts(on: on, session: ShoppingSession.shared)
    }

    @ObservationIgnored private var state: NudgeState
    @ObservationIgnored private var preference: NudgePreference { NudgePreference(defaults: .standard) }
    // False while the file exists but can't be read yet (before the phone's
    // first unlock): nothing is saved over it until it's read.
    @ObservationIgnored private var stateRead: Bool
    // False when `on` may read as off only because UserDefaults came up
    // empty, as it can before the phone's first unlock and even after it.
    @ObservationIgnored private let defaultsRead: Bool
    @ObservationIgnored private var restoredTrip: String?
    @ObservationIgnored private var session: CLServiceSession?
    @ObservationIgnored private var monitor: CLMonitor?
    @ObservationIgnored private var watching: Task<Void, Never>?
    @ObservationIgnored private var monitorRetry = MonitorRetry()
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
        // Every opened install has this day. Read before `on`, and before
        // AppModel can write it, or a failed read would look fine.
        defaultsRead = UserDefaults.standard.string(forKey: AppModel.firstOpenedKey) != nil
        let preference = NudgePreference(defaults: .standard)
        preference.migrate()
        on = preference.on
        mode = Mode(rawValue: UserDefaults.standard.string(forKey: Self.modeKey) ?? "") ?? .auto
        offerDismissed = UserDefaults.standard.bool(forKey: Self.offerKey)
        access = Self.access(CLLocationManager())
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
        let shopping = ShoppingSession.shared
        shopping.launch(allowed: canRestoreShopping, unlocked: UIApplication.shared.isProtectedDataAvailable)
        restoredTrip = shopping.trip?.id
        NotificationCenter.default.addObserver(forName: .NSSystemTimeZoneDidChange, object: nil, queue: .main) { _ in
            Task { @MainActor in
                ShoppingSession.shared.invalidateTable()
                WatchHereTable.shared.invalidate()
                await StoreNudges.shared.prepareTable()
            }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
            // Synchronous, so before WatchSender's unlock work, which runs in a Task.
            MainActor.assumeIsolated {
                let nudges = StoreNudges.shared
                nudges.reread()
                StoreNudges.shared.resumeShopping()
                StoreNudges.shared.unlockedIfOwed()
                nudges.monitorRetry.unlocked()
                if nudges.monitoring || !nudges.places.isEmpty || !nudges.stateRead { nudges.start() }
            }
            Task { @MainActor in await StoreNudges.shared.prepareTableIfWanted() }
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { StoreNudges.shared.backgrounded() }
        }
        registerCategory()
        accessWatcher = AccessWatcher { [weak self] in
            Task { await self?.refreshAccess() }
        }
        if monitoring || !places.isEmpty || !stateRead { start() }
        if !shopping.running, !shopping.awaitingRestore { dropShoppingPlaces() }
        stopLeftovers()
    }

    // Alerts are off and no trip is running, all of it known for sure.
    private var idle: Bool {
        defaultsRead && stateRead && !monitoring && !ShoppingSession.shared.awaitingRestore
    }

    // After a trip that ended while the app wasn't running: iOS goes on
    // launching the app for each move until these services are stopped.
    private func stopLeftovers() {
        guard idle else { return }
        MoveWatcher.stopLeftOn()
        forgetLook()
    }

    private var shoppingAccess: Bool {
        access == .always || (access == .unasked && !UIApplication.shared.isProtectedDataAvailable)
    }

    private var canRestoreShopping: Bool { PreviewFeatures.on(.lockScreen) && shoppingAccess }

    private func resumeShopping() {
        let session = ShoppingSession.shared
        guard session.awaitingRestore else { return }
        access = Self.access(CLLocationManager())
        session.restore(allowed: canRestoreShopping, unlocked: UIApplication.shared.isProtectedDataAvailable)
        restoredTrip = session.trip?.id
        if session.running { start() } else { stopLeftovers() }
    }

    func featureOffChanged(lockChanged: Bool) {
        registerCategory()
        if lockChanged, !PreviewFeatures.on(.lockScreen) {
            resumeShopping()
            ShoppingSession.shared.end()
            if !ShoppingSession.shared.awaitingRestore { dropShoppingPlaces() }
        }
    }

    func turnOn(mode: Mode? = nil, recovering: Bool = false) async -> Bool {
        guard !setupPending else { return false }
        setupPending = true
        defer { setupPending = false }
        setupIssue = nil

        if !recovering {
            guard await ReminderSchedule.allow() else {
                notificationsDenied = await ReminderSchedule.denied()
                notificationsAllowed = false
                setupIssue = .notifications
                return false
            }
        }
        guard await ReminderSchedule.storeAlertsAllowed() else {
            notificationsDenied = await ReminderSchedule.denied()
            notificationsAllowed = false
            setupIssue = .notifications
            return false
        }

        let locationAnswered = await locationAsk.setup()
        guard await ReminderSchedule.storeAlertsAllowed() else {
            notificationsDenied = await ReminderSchedule.denied()
            notificationsAllowed = false
            setupIssue = .notifications
            return false
        }
        notificationsDenied = false
        notificationsAllowed = true
        access = Self.access(CLLocationManager())
        guard access == .always else {
            if access == .reduced {
                setupIssue = .precise
            } else if locationAnswered || access == .whileUsing {
                setupIssue = .always
            } else {
                setupIssue = .permissions
            }
            return false
        }

        if let mode {
            self.mode = mode
            UserDefaults.standard.set(mode.rawValue, forKey: Self.modeKey)
        }
        epoch += 1
        on = true
        preference.save(on: true)
        dismissOffer()
        start()
        AppModel.shared.updateNudges()
        return true
    }

    func turnOff() async {
        on = false
        preference.save(on: false)
        guard !ShoppingSession.shared.running else { return }
        epoch += 1
        forgetLook()
        dropNearby()
        start()
        await sync()
    }

    enum TripStart: Equatable {
        case started
        case needsAlways
        case needsPrecise
        case needsActivities
        case needsCards
        case needsStores
        case failed
    }

    // What stands in the way of a trip, before asking the system for one.
    static func blocker(access: Access, hasCards: Bool, mode: Mode, watchable: Bool) -> TripStart? {
        if access == .reduced { return .needsPrecise }
        guard access == .always else { return .needsAlways }
        guard hasCards else { return .needsCards }
        if mode == .picked, !watchable { return .needsStores }
        return nil
    }

    // A tap in the app or the Start shopping shortcut, never an arrival,
    // starts a trip.
    func startTrip(length: ShoppingLength, fromShortcut: Bool = false) async -> TripStart {
        shortcutStart = nil
        guard PreviewFeatures.on(.lockScreen) else { return .failed }
        resumeShopping()
        access = Self.access(CLLocationManager())
        let firstAsk = access == .unasked
        if firstAsk || access == .whileUsing { await askLocation() }
        if firstAsk, access == .whileUsing || access == .always {
            await locationAsk.waitForUpgrade()
            await refreshAccess()
        }
        guard PreviewFeatures.on(.lockScreen) else { return .failed }
        let watchable = places.contains(where: \.lockReady)
        if let blocker = Self.blocker(access: access, hasCards: AppModel.shared.hasCards, mode: mode, watchable: watchable) {
            return blocker
        }
        // Siri over the app leaves it inactive, though still in front.
        let state = UIApplication.shared.applicationState
        let foreground = state == .active || (fromShortcut && state == .inactive)
        switch ShoppingSession.shared.start(foreground: foreground, length: length) {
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

    func startFromShortcut(length: ShoppingLength) async -> TripStart {
        for _ in 0..<30 where UIApplication.shared.applicationState != .active {
            try? await Task.sleep(for: .milliseconds(100))
        }
        let result = await startTrip(length: length, fromShortcut: true)
        shortcutStart = result
        return result
    }

    func shortcutFailed() {
        shortcutStart = .failed
    }

    func forgetShortcutStart() {
        shortcutStart = nil
    }

    func endTrip() {
        ShoppingSession.shared.end()
    }

    private func tripChanged() {
        restoredTrip = nil
        epoch += 1
        gather = ArrivalGather(epoch: epoch)
        departures.clear()
        hereChanged(here.clear())
        state.looked = nil
        state.lookedAt = nil
        looked = nil
        save()
        if ShoppingSession.shared.running {
            let begun = epoch
            Task {
                await AppModel.shared.workOutNudgesNow()
                if self.epoch == begun, let location = Self.lastKnown() {
                    await self.look(near: location)
                }
            }
        } else if on {
            dropShoppingPlaces()
        } else {
            dropNearby()
        }
        start()
    }

    func setMode(_ mode: Mode) {
        guard mode != self.mode else { return }
        epoch += 1
        hereChanged(here.clear())
        self.mode = mode
        UserDefaults.standard.set(mode.rawValue, forKey: Self.modeKey)
        if mode == .auto {
            if !ShoppingSession.shared.running {
                state.looked = nil
                state.lookedAt = nil
                looked = nil
                save()
            }
            startMoves()
        } else {
            stopMoves()
            forgetLook()
            dropNearby()
            Task { await sync() }
        }
    }

    // The card on My wallet that offers nudges, closed for good.
    func dismissOffer() {
        offerDismissed = true
        UserDefaults.standard.set(true, forKey: Self.offerKey)
    }

    func refreshNotifications() async {
        notificationsDenied = await ReminderSchedule.denied()
        notificationsAllowed = await ReminderSchedule.storeAlertsAllowed()
    }

    // Whether location or notifications were changed in the Settings app.
    func refreshAccess() async {
        access = Self.access(CLLocationManager())
        resumeShopping()
        await refreshNotifications()
        activitiesOff = !ShoppingSession.shared.activities.enabled
        if !shoppingAccess {
            ShoppingSession.shared.end()
            hereChanged(here.reset(now: .now))
        }
        if monitoring { start() }
    }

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
        guard stateRead, state.targets != json else { return }
        let next = NudgeTargets.read(json)
        state.targets = json
        let shopping = ShoppingSession.shared.running
        if !shopping, next?.kinds != targets?.kinds || next?.search != targets?.search || next?.credits != targets?.credits || next?.picks != targets?.picks {
            state.looked = nil
            state.lookedAt = nil
            looked = nil
        }
        targets = next
        if next?.empty ?? true, !shopping || next?.shoppingKinds?.isEmpty != false { dropNearby() }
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

    private func forgetLook() {
        guard state.looked != nil || state.lookedAt != nil else { return }
        state.looked = nil
        state.lookedAt = nil
        looked = nil
        save()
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

    private func dropShoppingPlaces() {
        if targets?.empty == true {
            dropNearby()
            return
        }
        let removed = Set(places.filter { $0.shoppingOnly == true }.map(\.id))
        guard !removed.isEmpty else { return }
        places.removeAll { removed.contains($0.id) }
        state.autoNudges = state.autoNudges?.filter { !removed.contains($0.key) }
        changed()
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

    func stopped(at location: CLLocation, arrived: Date) async {
        pruneDepartures()
        guard accepting(), mode == .auto, Date.now.timeIntervalSince(arrived) < Self.late else { return }
        let begun = epoch
        let reach = visitReach
        let nearby: () -> [WatchedPlace] = {
            self.places.filter {
                !$0.muted && $0.location.distance(from: location) <= reach
                    && !self.gather.left($0.id, since: arrived, epoch: begun, departed: self.departures.last(near: $0.location, within: reach))
            }
        }
        await BackgroundTime.run("store visit") { time in
            let known = nearby()
            if !known.isEmpty {
                await self.arrived(at: known.map { ($0, arrived) }, near: location, epoch: begun, time: time)
                return
            }
            for _ in 0..<50 where self.looking {
                do { try await Task.sleep(for: .milliseconds(200)) } catch { return }
            }
            guard time.active, self.epoch == begun else { return }
            let foundDuringWait = nearby()
            if foundDuringWait.isEmpty {
                await self.look(near: location, now: true, stop: true, time: time)
            }
            let near = foundDuringWait.isEmpty ? nearby() : foundDuringWait
            await self.arrived(at: near.map { ($0, arrived) }, near: location, epoch: begun, time: time)
        }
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
    func look(near location: CLLocation, now: Bool = false, fresh: Bool = true) async {
        guard accepting(), lookingAllowed || now else { return }
        await BackgroundTime.run("store nudges look") { time in
            await self.look(near: location, now: now, fresh: fresh, time: time)
        }
    }

    private func look(near location: CLLocation, now: Bool, stop: Bool = false, fresh: Bool = true, time: BackgroundTime) async {
        guard accepting(), time.active, lookingAllowed || now, mode == .auto, stateRead, !looking,
              let first = targets, let firstJSON = state.targets
        else { return }
        let shopping = ShoppingSession.shared.running
        let kinds: (NudgeTargets) -> [String] = { target in
            target.kinds + (shopping ? target.shoppingKinds ?? [] : [])
        }
        guard !first.empty || !kinds(first).isEmpty else { return }
        let begun = epoch
        let session = ShoppingSession.shared
        var generation = session.tableGeneration
        var basis = Self.tableBasis()
        var targets = first
        var json = firstJSON
        let current = {
            time.active && self.accepting() && self.epoch == begun && self.mode == .auto
                && session.tableGeneration == generation && Self.tableBasis() == basis
                && self.state.targets == json
        }
        let text = AppModel.shared.home?.nudges
        if !stop, !now || shopping, let last = state.looked {
            let every = text.map { TimeInterval($0.auto.every) } ?? Self.lookEvery
            let moved = text.map { CLLocationDistance($0.auto.moved) } ?? Self.lookMoved
            if Date.now.timeIntervalSince(last) < every { return }
            if let at = state.lookedAt, at.count == 2,
               CLLocation(latitude: at[0], longitude: at[1]).distance(from: location) < moved { return }
        }
        looking = true
        defer { looking = false }
        let finish = PerformanceSignposts.begin("Store look")
        defer { finish() }
        let radius = text.map { CLLocationDistance($0.auto.radius) } ?? Self.lookRadius
        // Offline, the last look's places stay.
        let names = ([targets.search].compactMap { $0 } + (targets.credits ?? []))
        guard var searched = await Self.find(near: location, radius: radius, kinds: kinds(targets), names: names, while: current), current() else { return }
        // In or back from another country: what to look for changes (cards
        // compare after foreign fees), so it's worked out again and looked
        // for once more here before choosing.
        if fresh, AbroadMode.shared.saw(searched) {
            guard UIApplication.shared.isProtectedDataAvailable else { return }
            generation = session.tableGeneration
            basis = Self.tableBasis()
            await AppModel.shared.workOutNudgesNow()
            guard let next = self.targets, let nextJSON = state.targets, !next.empty || !kinds(next).isEmpty else { return }
            targets = next
            json = nextJSON
            guard current() else { return }
            let names = ([targets.search].compactMap { $0 } + (targets.credits ?? []))
            guard let again = await Self.find(near: location, radius: radius, kinds: kinds(targets), names: names, while: current), current() else { return }
            searched = again
        }
        let found = searched + Self.picked(near: location, radius: radius, kinds: targets.picks ?? [], besides: searched)
        guard let parsed = try? JSONSerialization.jsonObject(with: Data(json.utf8)),
              let data = try? await AppModel.shared.raw("nudgeWatch", ["places": found.map(\.engine), "targets": parsed, "shopping": shopping], wallet: false),
              let rows = try? JSONDecoder().decode(NudgeWatchRows.self, from: data).rows,
              current()
        else { return }
        state.looked = .now
        state.lookedAt = [location.coordinate.latitude, location.coordinate.longitude]
        looked = state.looked
        await replaceNearby(rows, found: found, max: text?.max ?? 19, stoppedAt: stop ? location : nil)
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
        var requests: [StoreMapSearch] = []
        if !kinds.isEmpty {
            let request = MKLocalPointsOfInterestRequest(center: location.coordinate, radius: radius)
            request.pointOfInterestFilter = MKPointOfInterestFilter(including: kinds.map { MKPointOfInterestCategory(rawValue: $0) })
            requests.append(StoreMapSearch(MKLocalSearch(request: request)))
        }
        for search in names {
            let request = MKLocalSearch.Request()
            request.naturalLanguageQuery = search
            request.resultTypes = .pointOfInterest
            request.region = MKCoordinateRegion(center: location.coordinate, latitudinalMeters: radius * 2, longitudinalMeters: radius * 2)
            requests.append(StoreMapSearch(MKLocalSearch(request: request)))
        }
        return await search(requests, while: going) { places(try await $0.start(), from: location, within: radius) }
    }

    // Nil when every search failed (offline), or when `going` turns false
    // (the trip ended) before one starts; none found is an empty list.
    static func search<Request>(_ requests: [Request], while going: () -> Bool, _ run: (Request) async throws -> [FoundPlace]) async -> [FoundPlace]? {
        var found: [FoundPlace] = []
        var failures = 0
        for request in requests {
            guard going(), !Task.isCancelled else { return nil }
            do {
                found += try await run(request)
            } catch let error as MKError where error.code == .placemarkNotFound {
                continue
            } catch {
                failures += 1
            }
        }
        guard going(), !Task.isCancelled else { return nil }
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
    private func replaceNearby(_ rows: [NudgeWatchRow], found: [FoundPlace], max: Int, stoppedAt stop: CLLocation? = nil) async {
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
                latitude: spot.latitude, longitude: spot.longitude, muted: false, auto: true, shoppingOnly: row.shoppingOnly, exact: row.exact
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
        if stop != nil && ShoppingSession.shared.running {
            await AppModel.shared.workOutNudgesNow()
        } else {
            AppModel.shared.updateNudges()
        }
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
            if access != .unasked, monitorRetry.canOpen, Self.monitorReady() {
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
        reread()
        resumeShopping()
        if !ShoppingSession.shared.running, !ShoppingSession.shared.awaitingRestore { dropShoppingPlaces() }
        await streamCircles()
        monitor = nil
        monitorRetry.failed()
        // A restore already checking circle records can still own the named monitor.
        await sync()
        await serially {}
        watching = nil
        if monitorRetry.canOpen { start() }
    }

    private func streamCircles() async {
        let monitor = await CLMonitor(Self.monitorName)
        self.monitor = monitor
        for id in await monitor.identifiers {
            if await monitor.record(for: id)?.lastEvent.state == .unknown { readings.added(id, assuming: nil) }
        }
        await sync()
        Task { await recheckRestoredStop() }
        do {
            for try await event in await monitor.events {
                guard !event.persistenceUnavailable else { return }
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
        guard let monitor, stateRead, !ShoppingSession.shared.awaitingRestore else { return }
        let wanted = monitoring ? places.filter { !$0.muted } : []
        let ids = Set(wanted.prefix(19).map(\.id))
        let moved = recentered
        recentered = []
        for id in await monitor.identifiers where !ids.contains(id) || moved.contains(id) {
            await monitor.remove(id)
            readings.removed(id)
        }
        let have = Set(await monitor.identifiers)
        for place in wanted.prefix(19) where !have.contains(place.id) {
            let circle = CLMonitor.CircularGeographicCondition(center: place.coordinate, radius: Self.radius)
            let state = assumed.removeValue(forKey: place.id)
            readings.added(place.id, assuming: state)
            if let state {
                await monitor.add(circle, identifier: place.id, assuming: state)
            } else {
                await monitor.add(circle, identifier: place.id)
            }
        }
        // Only now: a launch opens the monitor only while places are saved.
        if idle { dropNearby() }
    }

    // Places in one building or lot have circles that overlap, so one
    // arrival can satisfy several: they're gathered for a moment and make one
    // notification, and the log's stop rule keeps a later one there quiet.
    private func arrived(_ event: CLMonitor.Event) async {
        pruneDepartures()
        PerformanceSignposts.event("Store circle callback")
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
        guard event.state == .satisfied, accepting(), Date.now.timeIntervalSince(event.date) < Self.late,
              readings.entered(event.identifier, on: event.date) else { return }
        enter(place, on: event.date)
    }

    private func enter(_ place: WatchedPlace, on date: Date) {
        let begun = epoch
        guard gather.enter(place, on: date, epoch: begun) else { return }
        Task {
            await BackgroundTime.run("store nudges entered") { time in
                try? await Task.sleep(for: .seconds(Self.gather))
                guard self.epoch == begun, let batch = self.gather.take(epoch: begun), time.active else { return }
                await self.arrived(at: batch, near: Self.lastKnown(), epoch: begun, time: time)
            }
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
    private func arrived(at batch: [ArrivalGather.Entry], near here: CLLocation?, after delay: TimeInterval? = nil, again: Bool = false, epoch received: Int? = nil, time: BackgroundTime) async {
        let begun = received ?? epoch
        await serially {
            guard time.active, !batch.isEmpty, self.accepting(), self.epoch == begun else { return }
            self.hereArrived(batch, epoch: begun)
            var stores = batch.map(\.place)
            if ShoppingSession.shared.running {
                let fallback = await self.live(batch, near: here, epoch: begun, time: time)
                // `arriving` may have retired the stop shown, with no new one.
                self.hereChanged(false)
                guard let fallback, self.on else { return }
                stores = fallback
            }
            await self.decide(stores, near: here, after: delay, again: again, epoch: begun, time: time)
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
        if let id = merchantId(of: store.place, on: ShoppingTable.localDay(now)) { field["merchantId"] = id }
        return field
    }

    // Here's place as it's watched now, for the picks prepared while the
    // phone was unlocked (`WatchPrepared`).
    func watchHere(at now: Date) -> WatchPrepared.Here? {
        guard WatchArrival.offered, let store = here.store(at: now) else { return nil }
        return WatchPrepared.Here(place: store.place, query: store.query, kind: store.kind,
                                  exact: WatchedPlace.pickable(store.place, in: places),
                                  merchantId: merchantId(of: store.place, on: ShoppingTable.localDay(now)),
                                  seen: store.seen)
    }

    // The places an arrival can make Here, as `watchPrepared` takes them.
    func watchPlaces() -> [WatchPrepared.Watched] {
        let day = ShoppingTable.localDay()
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
        guard WatchArrival.offered,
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
        guard Self.access(CLLocationManager()) == .always else { return }
        let since = ShoppingSession.shared.trip?.started
        let reach = visitReach
        let day = ShoppingTable.localDay()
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

    private func live(_ batch: [ArrivalGather.Entry], near here: CLLocation?, epoch begun: Int, time: BackgroundTime) async -> [WatchedPlace]? {
        let session = ShoppingSession.shared
        guard time.active else { return nil }
        await prepareTableIfWanted(still: { time.active })
        let basis = Self.tableBasis()
        guard epoch == begun, time.active else { return nil }
        let current = batch.filter { entry in places.contains { $0.id == entry.place.id && !$0.muted } }
        guard stateRead, let pending = session.arriving(current.map { ($0.place.id, $0.date) })
        else { return nil }
        let day = ShoppingTable.localDay()
        let reach = visitReach
        let candidates = places.filter { pending.arrivals[$0.id] != nil }
        let currentBasis = {
            self.epoch == begun && time.active && basis == Self.tableBasis()
        }
        let hasLeft = { (place: WatchedPlace) -> Bool in
            guard let arrived = pending.arrivals[place.id] else { return true }
            return self.gather.left(place.id, since: arrived, epoch: begun, departed: self.departures.last(near: place.location, within: reach))
        }
        if session.restoringPicks { return candidates.filter { !hasLeft($0) } }
        var stores: [ShoppingSession.Stop.Store] = []
        var picked: [WatchedPlace] = []
        for place in candidates {
            guard time.active else { return nil }
            guard WatchedPlace.pickable(place.id, in: places),
                  let pick = await tripRow(for: place, on: day)
            else { continue }
            stores.append(.init(place: place.id, row: pick, meters: here.map { place.location.distance(from: $0) }))
            picked.append(place)
        }
        guard currentBasis() else { return nil }
        guard !stores.isEmpty else { return candidates.filter { !hasLeft($0) } }
        let stands = {
            currentBasis() && picked.allSatisfy { place in
                WatchedPlace.pickable(place.id, in: self.places) && !hasLeft(place)
            }
        }
        guard stands(), await session.show(pending, stores: stores, still: stands) else { return nil }
        hereChanged(true)
        return nil
    }

    @ObservationIgnored private var tableKey: ShoppingTable.RequestKey?

    func prepareTable(still: () -> Bool = { !Task.isCancelled }) async {
        let session = ShoppingSession.shared
        session.refresh(basis: Self.tableBasis())
        let model = AppModel.shared
        guard still(), stateRead, session.running,
              UIApplication.shared.isProtectedDataAvailable, model.isReady,
              model.walletLoaded, !model.writesWaiting,
              let sent = try? model.readableWallet(), let request = tableRequest(sent)
        else { return }
        if !session.tableWanted, tableKey == request.key {
            PerformanceSignposts.event("Shopping table reused")
            return
        }
        let finish = PerformanceSignposts.begin("Shopping table")
        defer { finish() }
        guard let data = try? await model.shoppingTable(request.fields, sent: sent),
              still(), UIApplication.shared.isProtectedDataAvailable, !model.writesWaiting,
              let current = try? model.readableWallet(), tableRequest(current)?.key == request.key,
              let table = ShoppingTable(data, generation: request.key.generation, basis: request.key.basis),
              session.use(table)
        else { return }
        tableKey = request.key
        if restoredTrip != nil { Task { await recheckRestoredStop() } }
    }

    private func tableRequest(_ sent: AppModel.Sent) -> (key: ShoppingTable.RequestKey, fields: [String: Any])? {
        let now = Date.now
        let zone = TimeZone.current
        let day = ShoppingTable.localDay(now, zone: zone)
        let fields = tableFields(on: day, zone: zone)
        guard let encoded = try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]) else { return nil }
        let key = ShoppingTable.RequestKey(
            generation: ShoppingSession.shared.tableGeneration, basis: Self.tableBasis(now: now, zone: zone),
            wallet: sent.walletHash, fields: encoded
        )
        return (key, fields)
    }

    private func recheckRestoredStop() async {
        let session = ShoppingSession.shared
        guard let id = restoredTrip, id == session.trip?.id, let monitor, !session.tableWanted else { return }
        restoredTrip = nil
        let begun = epoch
        let candidates = places.filter { !$0.muted }
        await serially {
            var entries: [ArrivalGather.Entry] = []
            for place in candidates {
                guard let event = await monitor.record(for: place.id)?.lastEvent, event.state == .satisfied else { continue }
                entries.append((place, event.date))
            }
            guard self.epoch == begun, session.trip?.id == id, session.stop == nil else { return }
            await BackgroundTime.run("restore store stop") { time in
                _ = await self.live(entries, near: Self.lastKnown(), epoch: begun, time: time)
            }
        }
    }

    func prepareTableIfWanted(still: () -> Bool = { !Task.isCancelled }) async {
        if still(), ShoppingSession.shared.refresh(basis: Self.tableBasis()) { await prepareTable(still: still) }
    }

    func tableFields(on day: String, zone: TimeZone = .current) -> [String: Any] {
        ShoppingTable.fields(
            places: places.map { (id: $0.id, query: $0.query, kind: $0.kind, muted: $0.muted, exact: $0.exact == true) },
            targets: state.targets, day: day, zone: zone.identifier, abroad: AbroadMode.shared.on
        )
    }

    // Readable while the phone is locked: the day, time zone, country and
    // card data a table was made for.
    static func tableBasis(now: Date = .now, zone: TimeZone = .current) -> String {
        let abroad = AbroadMode.shared
        return ShoppingTable.basis(
            day: ShoppingTable.localDay(now, zone: zone), zone: zone.identifier,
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

    private func decide(_ batch: [WatchedPlace], near here: CLLocation?, after delay: TimeInterval?, again: Bool, epoch begun: Int, time: BackgroundTime) async {
        guard time.active, on, stateRead, !batch.isEmpty else { return }
        let finish = PerformanceSignposts.begin("Store decision")
        defer { finish() }
        let day = ShoppingTable.localDay()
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
              time.active, epoch == begun, on,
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
        let still: @MainActor () -> Bool = {
            time.active && self.places.contains { $0.id == id && !$0.muted } && self.epoch == begun && self.on
        }
        guard still() else { return }
        let identity = NudgeDeliveries.identity(stop)
        _ = await Notices.ask(.nudge, still: still, submit: {
            guard still() else { return false }
            let use = identity.flatMap { self.issue(for: id, merchantId: $0.merchantId, cardId: $0.cardId, on: day) }
            guard await self.post(title: title, body: body, for: id, after: delay, use: use) else { return false }
            keepLog()
            return true
        })
    }

    // What a watched place's nudge says today, for the setting's list.
    func today(_ id: String) -> Arrival? {
        _ = nudgesWorkedOut
        let day = ShoppingTable.localDay()
        return nudge(for: id, on: day)?.on(day)
    }

    // Why a watched place has no nudge today, when the engine says why.
    func quiet(_ id: String) -> String? {
        _ = nudgesWorkedOut
        let day = ShoppingTable.localDay()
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
        await BackgroundTime.run("test store nudge") { time in
            await self.arrived(at: [(place, .now)], near: nil, after: 10, again: true, time: time)
        }
    }

    // `-EarnrateNudgeEnter "Steep Brew|Whole Foods Market"`: those watched
    // places' circles entered together, as at one building or lot, shown ten
    // seconds later so the phone can be locked first.
    func enterNow(_ names: [String]) async {
        let batch = names.compactMap { name in places.first { $0.name == name } }
        await BackgroundTime.run("test store entry") { time in
            await self.arrived(at: batch.map { ($0, .now) }, near: Self.lastKnown(), after: 10, time: time)
        }
    }
    #endif

    // MARK: Storage

    private static var url: URL {
        URL.applicationSupportDirectory.appending(path: "store-nudges.json")
    }

    private static func monitorReady() -> Bool {
        let unlocked = UIApplication.shared.isProtectedDataAvailable
        let marker = URL.applicationSupportDirectory.appending(path: "store-monitor-ready")
        if unlocked {
            try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
            try? Data().write(to: marker, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
        return unlocked || (try? Data(contentsOf: marker)) != nil || (try? Data(contentsOf: url)) != nil
    }

    static func read(_ file: URL? = nil) -> (state: NudgeState?, exists: Bool) {
        do {
            let data = try Data(contentsOf: file ?? url)
            return (try? JSONDecoder().decode(NudgeState.self, from: data), true)
        } catch CocoaError.fileReadNoSuchFile {
            return (nil, false)
        } catch {
            return (nil, true)
        }
    }

    // Readable after the phone's first unlock, as the widgets' cheat sheet
    // is, since an arrival or a move can come while it's locked.
    private func save() {
        reread()
        guard stateRead, let data = try? JSONEncoder().encode(state) else { return }
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        try? data.write(to: Self.url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    static func access(_ manager: CLLocationManager) -> Access {
        let status = manager.authorizationStatus
        if status == .authorizedAlways || status == .authorizedWhenInUse,
           manager.accuracyAuthorization == .reducedAccuracy { return .reduced }
        return switch status {
        case .authorizedAlways: .always
        case .authorizedWhenInUse: .whileUsing
        case .denied, .restricted: .denied
        default: .unasked
        }
    }
}

private final class StoreMapSearch {
    private let search: MKLocalSearch

    init(_ search: MKLocalSearch) { self.search = search }

    func start() async throws -> MKLocalSearch.Response {
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            return try await search.start()
        } onCancel: {
            Task { @MainActor in self.search.cancel() }
        }
    }
}

final class BackgroundTime {
    private var task = UIBackgroundTaskIdentifier.invalid
    private var work: Task<Void, Never>?
    private var expired = false
    var active: Bool { !expired && work?.isCancelled != true && !Task.isCancelled }

    private init(_ name: String) {
        task = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
            self?.expire()
        }
    }

    static func run(_ name: String, _ operation: @escaping (BackgroundTime) async -> Void) async {
        guard !Task.isCancelled else { return }
        let time = BackgroundTime(name)
        let work = Task { await operation(time) }
        time.work = work
        defer {
            time.work = nil
            time.end()
        }
        await withTaskCancellationHandler {
            await work.value
        } onCancel: {
            work.cancel()
        }
    }

    func expire() {
        expired = true
        work?.cancel()
        end()
    }

    @discardableResult
    func end() -> Bool {
        guard task != .invalid else { return false }
        let ending = task
        task = .invalid
        UIApplication.shared.endBackgroundTask(ending)
        return true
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

struct MonitorRetry {
    private enum State { case first, waiting, retry, finished }
    private var state = State.first

    var canOpen: Bool { state == .first || state == .retry }

    mutating func failed() { state = state == .first ? .waiting : .finished }

    mutating func unlocked() {
        if state == .waiting { state = .retry }
    }
}

// What each circle last read. Only leaving an inside reading (an event or
// an assumed state) is an exit: a circle added without an assumed state
// starts unknown, and its first outside reading is where the phone already
// was. A circle watched since an earlier launch counts as inside.
struct CircleReadings {
    private var entries: [String: Date] = [:]
    private var last: [String: CLMonitor.Event.State] = [:]

    mutating func added(_ id: String, assuming state: CLMonitor.Event.State?) {
        last[id] = state ?? .unknown
    }

    mutating func removed(_ id: String) {
        last[id] = nil
        entries[id] = nil
    }

    mutating func entered(_ id: String, on date: Date) -> Bool {
        if let last = entries[id], last >= date { return false }
        entries[id] = date
        return true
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

    // Kept, so a stop isn't lost with its manager.
    private static let leftOn = CLLocationManager()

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

    // The services belong to the app, not the manager that started them, so
    // any manager stops the ones an earlier launch started.
    static func stopLeftOn() {
        leftOn.stopMonitoringSignificantLocationChanges()
        leftOn.stopMonitoringVisits()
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
    private var alwaysAsked = false

    func setup() async -> Bool {
        if manager.authorizationStatus == .notDetermined {
            alwaysAsked = false
            let answered = await waitForSetupPrompt(from: .notDetermined) {
                manager.requestWhenInUseAuthorization()
            }
            guard answered else { return false }
        }
        if manager.authorizationStatus == .authorizedWhenInUse,
           manager.accuracyAuthorization == .fullAccuracy, !alwaysAsked {
            return await waitForSetupPrompt(from: .authorizedWhenInUse) {
                alwaysAsked = true
                manager.requestAlwaysAuthorization()
            }
        }
        return true
    }

    private func waitForSetupPrompt(from prior: CLAuthorizationStatus, request: () -> Void) async -> Bool {
        let clock = ContinuousClock()
        let foregroundDeadline = clock.now + .seconds(3)
        while UIApplication.shared.applicationState != .active {
            guard clock.now < foregroundDeadline else { return false }
            try? await Task.sleep(for: .milliseconds(100))
        }
        let deadline = clock.now + .seconds(120)
        let activeUntil = clock.now + .seconds(3)
        var wasInactive = false
        request()
        while clock.now < deadline {
            if UIApplication.shared.applicationState == .active {
                if manager.authorizationStatus != prior { return true }
                if wasInactive {
                    // Keeping While Using can return without an authorization callback.
                    try? await Task.sleep(for: .milliseconds(500))
                    if UIApplication.shared.applicationState == .active { return true }
                } else if clock.now >= activeUntil {
                    return false
                }
            } else {
                wasInactive = true
            }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return false
    }

    func always() async -> StoreNudges.Access {
        if manager.authorizationStatus == .notDetermined {
            alwaysAsked = false
            manager.requestWhenInUseAuthorization()
            // Any answer changes this, so wait for it (up to two minutes)
            // before Always.
            for _ in 0..<1200 {
                if manager.authorizationStatus != .notDetermined, UIApplication.shared.applicationState == .active { break }
                try? await Task.sleep(for: .milliseconds(100))
            }
        }
        if manager.authorizationStatus == .authorizedWhenInUse, !alwaysAsked {
            alwaysAsked = true
            manager.requestAlwaysAuthorization()
        }
        return StoreNudges.access(manager)
    }

    // Keep Only While Using leaves authorization unchanged. Bound the wait
    // even when iOS never makes the app inactive for the prompt.
    func waitForUpgrade() async {
        var inactive = false
        for poll in 0..<1200 {
            if UIApplication.shared.applicationState == .active {
                if manager.authorizationStatus != .authorizedWhenInUse { return }
                if inactive {
                    try? await Task.sleep(for: .milliseconds(500))
                    if UIApplication.shared.applicationState == .active { return }
                } else if poll == 30 {
                    return
                }
            } else {
                inactive = true
            }
            try? await Task.sleep(for: .milliseconds(100))
        }
    }
}
