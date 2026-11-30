import CoreLocation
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

    init?(_ name: String, place: Int, in found: [FoundPlace]) {
        guard found.indices.contains(place) else { return nil }
        let found = found[place]
        self.name = name
        latitude = found.coordinate.latitude
        longitude = found.coordinate.longitude
        meters = found.meters
    }

    init(_ place: WatchedPlace) {
        name = place.name
        latitude = place.latitude
        longitude = place.longitude
        meters = .infinity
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

    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

// Everything store nudges keep, in one file on this phone: the watched
// places, what each one's arrival says (worked out ahead by the engine,
// since an arrival can come while the phone is locked and the wallet can't
// be read), when each last nudged, and the notification's Mute here label.
nonisolated struct NudgeState: Codable {
    var places: [WatchedPlace] = []
    var periods: [ArrivalPeriod] = []
    var nudged: [String: Date] = [:]
    var mute: String?
}

// Store nudges: off until the person turns them on. Then the phone watches
// the stores they picked (CLMonitor, one circle each), and on arriving at
// one shows the nudge the engine worked out for it, or nothing. Where the
// stores are and when the phone is at one stay on this phone: nothing is
// sent anywhere.
@Observable final class StoreNudges {
    static let shared = StoreNudges()

    enum Access: Equatable {
        case unasked
        case always
        case whileUsing
        case denied
    }

    private(set) var on: Bool
    private(set) var places: [WatchedPlace]
    private(set) var access: Access = .unasked
    private(set) var notificationsDenied = false

    @ObservationIgnored private var state: NudgeState
    @ObservationIgnored private var session: CLServiceSession?
    @ObservationIgnored private var monitor: CLMonitor?
    @ObservationIgnored private var watching: Task<Void, Never>?
    // A place added while the phone is at it starts as arrived, so adding
    // it doesn't nudge then and there.
    @ObservationIgnored private var assumed: [String: CLMonitor.Event.State] = [:]

    // A store's circle. Around 100 m is what region monitoring resolves
    // reliably; the store's own door is usually well inside it.
    static let radius: CLLocationDistance = 100
    // At most one nudge a place every four hours, so a flicker at the door
    // or a walk to the car and back doesn't nudge twice.
    static let again: TimeInterval = 4 * 60 * 60
    // An arrival delivered this late (the phone was off, or locked before
    // its first unlock) is let go.
    static let late: TimeInterval = 30 * 60
    static let category = "storeNudge"
    nonisolated static let muteAction = "mute"
    private static let onKey = "storeNudgesOn"
    private static let monitorName = "earnrateStores"
    // Two places this close with the same answer are the same place.
    static let samePlace: CLLocationDistance = 150

    private init() {
        state = Self.read() ?? NudgeState()
        places = state.places
        on = UserDefaults.standard.bool(forKey: Self.onKey)
        access = Self.access(CLLocationManager().authorizationStatus)
    }

    // At every launch, before anything else: the session that lets Always
    // be used, and the monitor under the same name, so an arrival that
    // launched the app in the background is received.
    func launch() {
        registerCategory()
        if on { start() }
    }

    // MARK: Turning on and off

    // The explainer's button: Always location, then notifications. Nudges
    // are on either way; the setting says what's missing until it's given.
    func turnOn() async {
        access = await LocationAsk().always()
        notificationsDenied = !(await ReminderSchedule.allow())
        on = true
        UserDefaults.standard.set(true, forKey: Self.onKey)
        start()
        AppModel.shared.updateNudges()
    }

    func turnOff() async {
        on = false
        UserDefaults.standard.set(false, forKey: Self.onKey)
        session?.invalidate()
        session = nil
        await sync()
    }

    // Whether location or notifications were changed in the Settings app.
    func refreshAccess() async {
        access = Self.access(CLLocationManager().authorizationStatus)
        notificationsDenied = await ReminderSchedule.denied()
    }

    // MARK: The places

    func watched(query: String, kind: String?, near spot: Spot) -> WatchedPlace? {
        places.first { place in
            place.query == query && place.kind == kind
                && CLLocation(latitude: place.latitude, longitude: place.longitude).distance(from: spot.location) < Self.samePlace
        }
    }

    // False when as many places as the setting allows are watched already.
    @discardableResult
    func add(_ spot: Spot, query: String, kind: String?, max: Int) -> Bool {
        if watched(query: query, kind: kind, near: spot) != nil { return true }
        guard places.count < max else { return false }
        let place = WatchedPlace(
            id: UUID().uuidString, name: spot.name, query: query, kind: kind,
            latitude: spot.latitude, longitude: spot.longitude, muted: false
        )
        if spot.meters <= Self.radius { assumed[place.id] = .satisfied }
        places.append(place)
        changed()
        return true
    }

    func remove(_ id: String) {
        places.removeAll { $0.id == id }
        state.nudged[id] = nil
        changed()
    }

    func setMuted(_ id: String, _ muted: Bool) {
        guard let i = places.firstIndex(where: { $0.id == id }) else { return }
        places[i].muted = muted
        changed()
    }

    private func changed() {
        state.places = places
        save()
        Task { await sync() }
        AppModel.shared.updateNudges()
    }

    // What each place's arrival says, from the engine (AppModel).
    func useNudges(_ periods: [ArrivalPeriod]) {
        state.periods = periods
        save()
    }

    // The notification's action, in the engine's words.
    func useText(_ text: NudgeText) {
        guard state.mute != text.mute else { return }
        state.mute = text.mute
        save()
        registerCategory()
    }

    // MARK: Watching

    private func start() {
        if session == nil { session = CLServiceSession(authorization: .always) }
        if watching == nil {
            watching = Task { [weak self] in await self?.watch() }
        } else {
            Task { await sync() }
        }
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
        let monitor = await CLMonitor(Self.monitorName)
        self.monitor = monitor
        await sync()
        do {
            for try await event in await monitor.events {
                await arrived(event)
            }
        } catch {
            #if DEBUG
            print("store nudges: \(error.localizedDescription)")
            #endif
        }
    }

    // The monitor's circles: one for each place that isn't muted, while on.
    private func sync() async {
        guard let monitor else { return }
        let wanted = on ? places.filter { !$0.muted } : []
        let ids = Set(wanted.map(\.id))
        for id in await monitor.identifiers where !ids.contains(id) {
            await monitor.remove(id)
        }
        let have = Set(await monitor.identifiers)
        for place in wanted where !have.contains(place.id) {
            let circle = CLMonitor.CircularGeographicCondition(center: place.coordinate, radius: Self.radius)
            if let state = assumed.removeValue(forKey: place.id) {
                await monitor.add(circle, identifier: place.id, assuming: state)
            } else {
                await monitor.add(circle, identifier: place.id)
            }
        }
    }

    private func arrived(_ event: CLMonitor.Event) async {
        #if DEBUG
        print("store nudges: \(event.identifier) \(event.state.rawValue) at \(event.date)")
        #endif
        guard event.state == .satisfied, Date.now.timeIntervalSince(event.date) < Self.late,
              let place = places.first(where: { $0.id == event.identifier })
        else { return }
        await arrived(at: place)
    }

    // Quiet unless nudges are on, the place isn't muted, it hasn't nudged in
    // the last four hours, and its nudge for today says something.
    private func arrived(at place: WatchedPlace, after delay: TimeInterval? = nil) async {
        guard on, !place.muted else { return }
        if let last = state.nudged[place.id], Date.now.timeIntervalSince(last) < Self.again { return }
        guard let nudge = nudge(for: place.id, on: Day.text(.now)) else { return }
        let task = UIApplication.shared.beginBackgroundTask(withName: "store nudge")
        defer { UIApplication.shared.endBackgroundTask(task) }
        state.nudged[place.id] = .now
        save()
        await post(nudge, for: place, after: delay)
    }

    // The nudge worked out for this place for the period today is in, if
    // it says anything.
    private func nudge(for id: String, on day: String) -> Arrival? {
        guard let period = state.periods.first(where: { $0.from <= day && day <= $0.until }) else { return nil }
        return period.nudges[id] ?? nil
    }

    // A plain banner: no sound, not Time Sensitive.
    private func post(_ nudge: Arrival, for place: WatchedPlace, after delay: TimeInterval?) async {
        let content = UNMutableNotificationContent()
        content.title = nudge.title
        content.body = nudge.body
        content.sound = nil
        content.interruptionLevel = .active
        content.categoryIdentifier = Self.category
        content.threadIdentifier = Self.category
        content.userInfo = ["nudge": place.id]
        let trigger = delay.map { UNTimeIntervalNotificationTrigger(timeInterval: $0, repeats: false) }
        let request = UNNotificationRequest(identifier: "nudge.\(place.id)", content: content, trigger: trigger)
        try? await UNUserNotificationCenter.current().add(request)
    }

    private func registerCategory() {
        guard let mute = state.mute else { return }
        let action = UNNotificationAction(identifier: Self.muteAction, title: mute, options: [])
        let category = UNNotificationCategory(identifier: Self.category, actions: [action], intentIdentifiers: [])
        UNUserNotificationCenter.current().setNotificationCategories([category])
    }

    #if DEBUG
    // `-EarnrateNudgeNow Costco`: an arrival at the watched place of that
    // name, through the same checks as a real one but the four hours, shown
    // ten seconds later so the phone can be locked first. For seeing a
    // nudge (or the quiet) without walking in.
    func nudgeNow(_ name: String) async {
        guard let place = places.first(where: { $0.name == name }) else { return }
        state.nudged[place.id] = nil
        await arrived(at: place, after: 10)
    }
    #endif

    // MARK: Storage

    private static var url: URL {
        URL.applicationSupportDirectory.appending(path: "store-nudges.json")
    }

    private static func read() -> NudgeState? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(NudgeState.self, from: data)
    }

    // Readable after the phone's first unlock, as the widgets' cheat sheet
    // is, since an arrival can come while it's locked.
    private func save() {
        guard let data = try? JSONEncoder().encode(state) else { return }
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

// Asks for Always the way iOS allows: While Using first if location was
// never asked, then the one-time upgrade to Always.
private final class LocationAsk {
    private let manager = CLLocationManager()

    func always() async -> StoreNudges.Access {
        if manager.authorizationStatus == .notDetermined {
            await ask { manager.requestWhenInUseAuthorization() }
        }
        if manager.authorizationStatus == .authorizedWhenInUse {
            await ask { manager.requestAlwaysAuthorization() }
        }
        return StoreNudges.access(manager.authorizationStatus)
    }

    // A prompt makes the app inactive while it shows, often a second after
    // the request; one iOS won't show again (Always asked before) never
    // does, and nothing changes.
    private func ask(_ request: () -> Void) async {
        let before = manager.authorizationStatus
        request()
        for _ in 0..<30 {
            if manager.authorizationStatus != before { return }
            if UIApplication.shared.applicationState != .active { break }
            try? await Task.sleep(for: .milliseconds(100))
        }
        if UIApplication.shared.applicationState == .active { return }
        for await _ in NotificationCenter.default.notifications(named: UIApplication.didBecomeActiveNotification) {
            break
        }
        for _ in 0..<10 where manager.authorizationStatus == before {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }
}
