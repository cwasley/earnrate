#if DEBUG
import ActivityKit
import Foundation
import MapKit

// `-EarnrateShoppingChecks YES`: the shopping trip's lifetime on a fake
// clock and a fake Live Activity: start, stops, exits, stale, dismissal,
// relaunch and end. Nothing here touches the real activity, location or
// the saved settings.
enum ShoppingChecks {
    final class Clock {
        var now: Date
        init(_ now: Date) { self.now = now }
        func advance(_ seconds: TimeInterval) { now = now.addingTimeInterval(seconds) }
    }

    final class FakeActivities: ShoppingActivities {
        struct Sent: Equatable {
            let id: String
            let state: ShoppingAttributes.ContentState
            let stale: Date?
        }

        var enabled = true
        var refuse = false
        var states: [String: ActivityState] = [:]
        var requests: [(ShoppingAttributes, Date)] = []
        var requested: [String: ShoppingAttributes] = [:]
        var sent: [Sent] = []
        var ended: [String] = []
        // Runs as an update reaches the system: the system can dismiss the
        // activity after the session last looked.
        var updating: (() -> Void)?
        private var count = 0

        var ids: [String] { states.filter { $0.value == .active || $0.value == .stale }.keys.sorted() }

        func state(_ id: String) -> ActivityState? { states[id] }
        func attributes(_ id: String) -> ShoppingAttributes? { requested[id] }

        func request(_ attributes: ShoppingAttributes, stale: Date) throws -> String {
            if refuse { throw CocoaError(.featureUnsupported) }
            count += 1
            let id = "trip-\(count)"
            states[id] = .active
            requested[id] = attributes
            requests.append((attributes, stale))
            return id
        }

        func update(_ id: String, _ state: ShoppingAttributes.ContentState, stale: Date?) async -> Bool {
            updating?()
            sent.append(Sent(id: id, state: state, stale: stale))
            return states[id] == .active || states[id] == .stale
        }

        func end(_ id: String) async {
            ended.append(id)
            if states[id] != nil { states[id] = .ended }
        }

        func watch(_ changed: @escaping () -> Void) {}
        func observe(_ id: String, _ changed: @escaping () -> Void) {}
    }

    private static func check(_ condition: Bool, _ message: String) {
        precondition(condition, "ShoppingChecks: \(message)")
    }

    // A pick for a stop at `store`, told apart from another stop's by name.
    private static func pick(_ store: String = "Costco") -> ShoppingRow {
        ShoppingRow(fixture: ShoppingAttributes.Pick(
            store: store, name: "Card", art: CardArt(color: "#000000", chip: "#ffffff", light: false),
            line: "2% cash back", limit: nil
        ))
    }

    @discardableResult
    private static func show(_ session: ShoppingSession, _ pending: ShoppingSession.Pending, row: ShoppingRow, still: @escaping () -> Bool = { true }) async -> Bool {
        await session.show(pending, stores: [.init(place: pending.places.first!, row: row, meters: nil)], still: still)
    }

    static func run() async {
        await lifetime()
        await lengths()
        await stops()
        await tables()
        await invalidation()
        await queued()
        await tableCost()
        await clock()
        await dismissal()
        await relaunch()
        await restore()
        await refuseRestore()
        preferences()
        blockers()
        await callbacks()
        gathering()
        readings()
        monitorRecovery()
        departures()
        await serial()
        await searches()
        await expiration()
        await notices()
    }

    // 10:00 on a fixed day, in the phone's own time zone.
    private static func morning(_ calendar: Calendar = .current) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 10))!
    }

    private static func lifetime() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        var changes = 0
        session.changed = { changes += 1 }

        check(session.start(foreground: false) == .background, "started from the background")
        check(fake.requests.isEmpty && !session.running, "requested from the background")

        fake.enabled = false
        check(session.start(foreground: true) == .activitiesOff, "started with Live Activities off")
        check(session.failed && fake.requests.isEmpty, "Live Activities off didn't fail")

        fake.enabled = true
        fake.refuse = true
        check(session.start(foreground: true) == .failed && session.failed, "a refused request didn't fail")

        fake.refuse = false
        check(session.start(foreground: true) == .started, "didn't start")
        check(!session.failed && changes == 1, "start wasn't reported")
        check(fake.requests.count == 1, "requested more than once")
        check(fake.requests[0].1 == clock.now.addingTimeInterval(3600), "waiting isn't stale at the hour")
        check(session.trip?.deadline == clock.now.addingTimeInterval(3600), "trip isn't an hour")

        check(session.start(foreground: true) == .running, "a second tap started again")
        check(fake.requests.count == 1, "a second tap requested again")

        session.end()
        await session.settled()
        check(!session.running && fake.ended == ["trip-1"] && changes == 2, "end didn't end")
        session.end()
        await session.settled()
        check(fake.ended == ["trip-1"], "ended twice")
    }

    private static func stops() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })

        check(session.arriving(at: ["a"], on: clock.now) == nil, "arrived without a trip")
        _ = session.start(foreground: true)
        let started = clock.now
        clock.advance(120)

        check(session.arriving(at: ["a"], on: started.addingTimeInterval(-5)) == nil, "an arrival before the trip counted")
        check(session.arriving(at: ["a"], on: clock.now.addingTimeInterval(300)) == nil, "an arrival from the future counted")
        clock.advance(700)
        check(session.arriving(at: ["a"], on: clock.now.addingTimeInterval(-601)) == nil, "a ten-minute-old arrival counted")

        let arrival = clock.now.addingTimeInterval(-30)
        guard let first = session.arriving(at: ["a"], on: arrival) else { return check(false, "a fresh arrival didn't count") }
        check(await show(session, first, row: pick("a")), "a fresh arrival didn't show")
        check(session.stop?.places == ["a"], "the stop isn't a")
        check(fake.sent.last == .init(id: "trip-1", state: .arrived(pick("a").shown, link: session.stop?.link ?? ""), stale: arrival.addingTimeInterval(600)), "the stop isn't stale ten minutes after arriving")

        let count = fake.sent.count
        check(session.arriving(at: ["a"], on: clock.now) == nil, "a repeat arrival counted")
        check(session.arriving(at: ["b"], on: arrival.addingTimeInterval(-10)) == nil, "an older arrival counted")
        await session.settled()
        check(fake.sent.count == count, "a repeat or older arrival updated")

        // A neighbor replaces the store shown, the old one cleared first.
        guard let second = session.arriving(at: ["b"], on: clock.now) else { return check(false, "a neighbor didn't count") }
        check(session.stop == nil, "the old stop stayed while deciding")
        check(await show(session, second, row: pick("b")), "the neighbor didn't show")
        check(fake.sent.suffix(2).map(\.state) == [.waiting, .arrived(pick("b").shown, link: session.stop?.link ?? "")], "the neighbor didn't replace the stop")

        // An arrival overtaken before it shows is dropped.
        clock.advance(10)
        guard let stale = session.arriving(at: ["c"], on: clock.now) else { return check(false, "c didn't count") }
        session.keep(["a", "b", "c"])
        clock.advance(1)
        guard let fresh = session.arriving(at: ["d"], on: clock.now) else { return check(false, "d didn't count") }
        check(!(await show(session, stale, row: pick())), "an overtaken arrival showed")
        check(await show(session, fresh, row: pick()) && session.stop?.places == ["d"], "the later arrival didn't show")

        // Exits: another place's, or one from before this visit, change nothing.
        let shown = fake.sent.count
        session.left("a", on: clock.now)
        session.left("d", on: clock.now.addingTimeInterval(-60))
        await session.settled()
        check(session.stop?.places == ["d"] && fake.sent.count == shown, "an unrelated exit cleared the stop")
        session.left("d", on: clock.now)
        await session.settled()
        check(session.stop == nil && fake.sent.last?.state == .waiting, "leaving didn't clear the stop")
        check(fake.sent.last?.stale == session.trip?.deadline, "waiting isn't stale at the hour")

        // An entry too old to show is let go before the others are timed.
        clock.advance(5)
        guard let fresher = session.arriving([("old", clock.now.addingTimeInterval(-601)), ("new", clock.now.addingTimeInterval(-2))]) else {
            return check(false, "an old entry made a fresh one look old")
        }
        check(fresher.places == ["new"] && fresher.arrivals["new"] == clock.now.addingTimeInterval(-2), "a fresh entry didn't keep its own time")
        check(session.arriving([("old", clock.now.addingTimeInterval(-601))]) == nil, "an old entry counted")

        clock.advance(5)
        guard let again = session.arriving(at: ["e"], on: clock.now) else { return check(false, "e didn't count") }
        await show(session, again, row: pick())
        clock.advance(5)
        check(session.arriving(at: ["f", "g"], on: clock.now)?.places == ["f", "g"], "lost an overlapping place")
        await session.settled()
        check(session.stop == nil && fake.sent.last?.state == .waiting, "two places at once kept the old stop")

        // A store removed, muted or replaced stops showing.
        clock.advance(5)
        guard let kept = session.arriving(at: ["h"], on: clock.now) else { return check(false, "h didn't count") }
        await show(session, kept, row: pick())
        session.keep(["h", "i"])
        check(session.stop?.places == ["h"], "keeping the place cleared it")
        session.keep(["i"])
        check(session.stop == nil, "a place no longer watched kept showing")
    }

    // A trip's table is its own: refused for another trip or before one,
    // gone at the end, and a stop keeps the pick it showed.
    private static func tables() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        let day = Day.text(clock.now)
        let json = { (day: String) in
            Data("""
            {"day":"\(day)","places":[{"id":"a","merchantId":"costco"}],"stores":{"costco":{"store":"Costco","name":"Card","art":{"color":"#000000","chip":"#ffffff","light":false},"line":"2% cash back","limit":null,"keys":{"day":"\(day)","merchantId":"costco","cardId":"card","ruleId":null,"creditId":null,"capId":null,"period":null,"until":null}}}}
            """.utf8)
        }
        guard let early = ShoppingTable(json(day), generation: session.tableGeneration) else { return check(false, "a table didn't read") }
        check(!session.use(early), "a table was taken before a trip")

        _ = session.start(foreground: true)
        guard let old = ShoppingTable(json(day), generation: session.tableGeneration - 1),
              let table = ShoppingTable(json(day), generation: session.tableGeneration)
        else { return check(false, "a table didn't read") }
        check(!session.use(old), "another trip's table was taken")
        check(session.use(table), "the trip's table wasn't taken")
        let row = session.row(place: "a", on: day)
        check(row?.store == "Costco" && session.row(store: "costco", on: day) == row, "the trip's row wasn't found")
        check(session.row(place: "a", on: "2026-12-17") == nil, "a row was found on another day")

        clock.advance(60)
        guard let pending = session.arriving(at: ["a"], on: clock.now) else { return check(false, "a didn't count") }
        check(session.row(place: "a", on: day) == row, "an arrival lost the trip's table")
        guard let row else { return check(false, "the trip's row wasn't found") }
        check(await show(session, pending, row: row) && session.stop?.stores.first?.row == row, "the stop didn't keep its pick")
        check(session.arriving(at: ["a"], on: clock.now) == nil, "a repeat arrival at the stop counted twice")

        session.end()
        await session.settled()
        check(session.row(place: "a", on: day) == nil, "a table outlived its trip")
        _ = session.start(foreground: true)
        check(session.row(place: "a", on: day) == nil && !session.use(table), "a new trip took the last trip's table")
    }

    private static func table(_ day: String, generation: Int, basis: String = "") -> ShoppingTable? {
        ShoppingTable(Data("""
        {"day":"\(day)","places":[{"id":"a","merchantId":"costco"}],"stores":{"costco":{"store":"Costco","name":"Card","art":{"color":"#000000","chip":"#ffffff","light":false},"line":"2% cash back","limit":null,"keys":{"day":"\(day)","merchantId":"costco","cardId":"card","ruleId":null,"creditId":null,"capId":null,"period":null,"until":null}}}}
        """.utf8), generation: generation, basis: basis)
    }

    // A change to what picks are made from drops the table at once: no
    // store shows until one made after it is in, and an arrival taken
    // before isn't shown.
    private static func invalidation() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        let day = Day.text(clock.now)
        _ = session.start(foreground: true)
        check(session.tableWanted, "a new trip didn't want a table")
        let making = session.tableGeneration
        session.invalidateTable()
        guard let late = table(day, generation: making), let fresh = table(day, generation: session.tableGeneration, basis: "b") else {
            return check(false, "a table didn't read")
        }
        check(!session.use(late) && session.tableWanted, "a table begun before a change was taken")
        check(session.use(fresh) && session.row(place: "a", on: day) != nil, "a table made after the change wasn't taken")

        check(!session.refresh(basis: "b") && session.row(place: "a", on: day) != nil, "the same basis dropped the table")
        check(session.refresh(basis: "c") && session.row(place: "a", on: day) == nil, "a table for another day, zone, country or data stayed")

        guard let again = table(day, generation: session.tableGeneration) else { return check(false, "a table didn't read") }
        session.use(again)
        clock.advance(30)
        guard let pending = session.arriving(at: ["a"], on: clock.now) else { return check(false, "a didn't count") }
        session.invalidateTable()
        let sent = fake.sent.count
        check(!(await show(session, pending, row: session.row(place: "a", on: day) ?? pick())), "an arrival from before a change showed")
        check(fake.sent.count == sent && session.stop == nil, "an arrival from before a change was sent")

        guard let named = table(day, generation: session.tableGeneration) else { return check(false, "a table didn't read") }
        session.use(named)
        session.forget(places: ["a"])
        check(session.row(place: "a", on: day) == nil && session.row(store: "costco", on: day) != nil, "a place renamed kept its row")

        session.end()
        check(!session.tableWanted && session.row(store: "costco", on: day) == nil, "a table outlived its trip")
    }

    // An update waits behind those sent before it: the trip, the stop and
    // the place are checked again as it goes. Once the system has taken
    // it, it counts, even if the store is left right after.
    private static func queued() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        _ = session.start(foreground: true)
        clock.advance(30)
        guard let first = session.arriving(at: ["a"], on: clock.now) else { return check(false, "a didn't count") }
        await show(session, first, row: pick())

        clock.advance(5)
        guard let ended = session.arriving(at: ["b"], on: clock.now) else { return check(false, "b didn't count") }
        fake.updating = { session.end() }
        check(!(await show(session, ended, row: pick("b"))), "a stop counted on a trip ended before its update")
        fake.updating = nil
        check(!fake.sent.contains { $0.state.pick == pick("b").shown }, "a stop reached a trip ended before its update")

        _ = session.start(foreground: true)
        clock.advance(30)
        guard let shown = session.arriving(at: ["c"], on: clock.now) else { return check(false, "c didn't count") }
        await show(session, shown, row: pick())
        clock.advance(5)
        var watched = true
        guard let muted = session.arriving(at: ["d"], on: clock.now) else { return check(false, "d didn't count") }
        fake.updating = { watched = false }
        check(!(await show(session, muted, row: pick(), still: { watched })), "a stop muted before its update counted")
        fake.updating = nil
        check(fake.sent.last?.state == .waiting, "a stop muted before its update was sent")

        clock.advance(5)
        guard let left = session.arriving(at: ["e"], on: clock.now) else { return check(false, "e didn't count") }
        fake.updating = { session.left("e", on: clock.now) }
        check(await show(session, left, row: pick()), "a stop the system took didn't count when left right after")
        fake.updating = nil
    }

    // What making the table costs on this phone, with its own wallet and
    // watched places: timed here, measured on a real phone in the version
    // round. Only counts and times are printed.
    private static func tableCost() async {
        let fields = StoreNudges.shared.tableFields(on: ShoppingTable.localDay())
        var times: [Int] = []
        var size = 0
        for _ in 0..<3 {
            let started = ContinuousClock.now
            guard let data = try? await AppModel.shared.raw("shoppingTable", fields, wallet: true, worker: true) else {
                return print("ShoppingChecks: shoppingTable didn't run")
            }
            times.append(Int(((ContinuousClock.now - started) / .milliseconds(1)).rounded()))
            size = data.count
        }
        let places = (fields["places"] as? [Any])?.count ?? 0
        print("ShoppingChecks: shoppingTable for \(places) places, \(size) bytes, \(times.map(String.init).joined(separator: ", ")) ms")
    }

    private static func clock() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        _ = session.start(foreground: true)
        let deadline = clock.now.addingTimeInterval(3600)

        clock.advance(60)
        guard let first = session.arriving(at: ["a"], on: clock.now) else { return check(false, "a didn't count") }
        await show(session, first, row: pick())
        clock.advance(601)
        check(session.reconcile(), "the trip ended with a stop past its time")
        await session.settled()
        check(session.stop == nil && fake.sent.last?.state == .waiting, "a stop past ten minutes kept showing")

        // Near the hour the stop is stale when the trip ends.
        clock.now = deadline.addingTimeInterval(-120)
        guard let late = session.arriving(at: ["b"], on: clock.now) else { return check(false, "b didn't count") }
        await show(session, late, row: pick())
        check(fake.sent.last?.stale == deadline, "a stop outlived the trip")
        check(session.trip?.deadline == deadline && fake.requests.count == 1, "showing a stop renewed the trip")

        clock.now = deadline
        check(!session.reconcile() && !session.running, "the trip outlived its hour")
        await session.settled()
        check(fake.ended == ["trip-1"], "the trip wasn't ended at the hour")
        check(session.arriving(at: ["c"], on: clock.now) == nil, "an arrival after the hour counted")

        // Near midnight a stop is stale at the day's end.
        let calendar = Calendar.current
        let night = calendar.date(from: DateComponents(year: 2026, month: 12, day: 16, hour: 23, minute: 55))!
        let midnight = calendar.date(from: DateComponents(year: 2026, month: 12, day: 17))!
        check(ShoppingAttributes(started: night).expiration(for: night) == midnight, "a stop outlived the day")

        // An entry from before midnight, reported with one after it, is let
        // go before the stores are counted.
        let lateClock = Clock(night.addingTimeInterval(-25 * 60))
        let lateTrip = ShoppingSession(activities: FakeActivities(), now: { lateClock.now })
        _ = lateTrip.start(foreground: true)
        lateClock.now = midnight.addingTimeInterval(180)
        let crossed = lateTrip.arriving([("before", midnight.addingTimeInterval(-120)), ("after", midnight.addingTimeInterval(120))])
        check(crossed?.places == ["after"] && crossed?.expires == midnight.addingTimeInterval(720), "an entry expired at midnight hid one after it")
    }

    private static func lengths() async {
        let started = morning()
        let clock = Clock(started)
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        for (length, minutes) in zip(ShoppingLength.allCases, [30, 60, 120, 240]) {
            clock.now = started
            let deadline = started.addingTimeInterval(TimeInterval(minutes * 60))
            check(session.start(foreground: true, length: length) == .started, "selected length didn't start")
            check(session.trip?.deadline == deadline && fake.requests.last?.1 == deadline, "selected deadline changed")
            clock.advance(TimeInterval(minutes * 60 - 60))
            let arrival = session.arriving(at: ["store"], on: clock.now)
            check(arrival?.expires == deadline, "a late stop didn't respect the selected deadline")
            clock.now = deadline
            check(!session.reconcile(), "the selected deadline didn't end shopping")
            await session.settled()
        }
        let old = try! JSONEncoder().encode(["started": started])
        let decoded = try! JSONDecoder().decode(ShoppingAttributes.self, from: old)
        check(decoded.deadline == started.addingTimeInterval(3600), "a legacy activity lost its one-hour deadline")
    }

    private static func dismissal() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        _ = session.start(foreground: true)
        clock.advance(30)
        fake.states["trip-1"] = .dismissed
        check(session.arriving(at: ["a"], on: clock.now) == nil, "a dismissed trip took an arrival")
        check(!session.running, "a dismissed trip kept running")
        await session.settled()
        check(fake.sent.isEmpty, "a dismissed trip was updated")
        check(session.start(foreground: true) == .started && session.trip?.id == "trip-2", "a new start revived the old trip")

        fake.enabled = false
        check(!session.reconcile() && !session.running, "turning off Live Activities kept the trip")

        fake.enabled = true
        _ = session.start(foreground: true)
        guard let id = session.trip?.id else { return check(false, "a trip didn't start") }
        clock.advance(30)
        guard let pending = session.arriving(at: ["a"], on: clock.now) else { return check(false, "a didn't count") }
        fake.updating = { fake.states[id] = .dismissed }
        check(!(await show(session, pending, row: pick())), "a stop counted as shown on a trip dismissed before its update")
        fake.updating = nil
    }

    private static func preferences() {
        let name = "earnrate.shopping-checks.\(UUID().uuidString)"
        guard let defaults = UserDefaults(suiteName: name) else { return check(false, "no defaults") }
        defer { defaults.removePersistentDomain(forName: name) }
        let current = NudgePreference(defaults: defaults)
        current.migrate()
        check(!current.on, "a fresh install has alerts on")
        defaults.set(true, forKey: NudgePreference.onKey)
        defaults.set("notification", forKey: "storeNudgesDelivery")
        current.migrate()
        check(current.on, "Notification lost its banner switch")

        defaults.set("lock", forKey: "storeNudgesDelivery")
        defaults.set(true, forKey: "storeNudgesLockOn")
        current.migrate()
        check(!current.on, "Lock Screen migrated to banners")
        current.save(on: true)
        current.migrate()
        check(current.on, "migration ran again after enabling banners")
    }

    private static func blockers() {
        let ok = { (access: StoreNudges.Access, cards: Bool, mode: StoreNudges.Mode, watchable: Bool) in
            StoreNudges.blocker(access: access, hasCards: cards, mode: mode, watchable: watchable)
        }
        check(ok(.whileUsing, true, .auto, true) == .needsAlways, "shopping started without Always")
        check(ok(.always, false, .auto, true) == .needsCards, "shopping started without cards")
        check(ok(.always, true, .picked, false) == .needsStores, "shopping started without picked stores")
        check(ok(.always, true, .auto, false) == nil, "automatic shopping needed picked stores")
        check(ok(.always, true, .picked, true) == nil, "a ready shopping hour was blocked")
    }

    // A location callback that comes before ActivityKit says the trip is
    // over finds it over, ends it and isn't taken.
    private static func callbacks() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let session = ShoppingSession(activities: fake, now: { clock.now })
        var changes = 0
        session.changed = { changes += 1 }
        let accepts = { StoreNudges.accepts(on: false, session: session) }

        check(!accepts(), "a callback between trips was taken")
        check(StoreNudges.accepts(on: true, session: session), "Notification needed a trip")
        _ = session.start(foreground: true)
        check(accepts(), "a callback during the trip wasn't taken")

        clock.advance(3600)
        check(session.running, "the trip ended without a callback")
        check(!accepts(), "a callback after the hour was taken")
        await session.settled()
        check(!session.running && fake.ended == ["trip-1"] && changes == 2, "a callback after the hour didn't end the trip")

        _ = session.start(foreground: true)
        fake.states["trip-2"] = .dismissed
        check(!accepts() && !session.running, "a callback after a dismissal was taken")

        // An exit is the first callback after the hour.
        _ = session.start(foreground: true)
        clock.advance(3600)
        session.left("a", on: clock.now)
        await session.settled()
        check(!session.running && fake.ended.last == "trip-3", "an exit after the hour didn't end the trip")
    }

    private static func place(_ id: String) -> WatchedPlace {
        WatchedPlace(id: id, name: id, query: id, kind: nil, latitude: 0, longitude: 0, muted: false)
    }

    // Circle entries gathered as one stop belong to the epoch they came in.
    private static func gathering() {
        let t = morning()
        var gather = ArrivalGather(epoch: 1)
        check(gather.enter(place("a"), on: t.addingTimeInterval(5), epoch: 1), "the first entry didn't start a gather")
        check(!gather.enter(place("b"), on: t, epoch: 1), "a second entry started another gather")
        let both = gather.take(epoch: 1)
        check(both?.map(\.place.id) == ["a", "b"] && both?.map(\.date) == [t.addingTimeInterval(5), t], "a gather didn't keep each entry's time")
        check(gather.take(epoch: 1) == nil, "a gather was taken twice")

        check(gather.enter(place("c"), on: t, epoch: 1), "an entry after a take didn't start a gather")
        check(gather.enter(place("d"), on: t, epoch: 2), "an entry after a change didn't start its own gather")
        check(gather.take(epoch: 1) == nil, "an entry from before a change was taken")
        check(gather.take(epoch: 2)?.map(\.place.id) == ["d"], "an entry after a change was lost")

        // An exit in the gather's moment takes back its place's entry.
        check(gather.enter(place("e"), on: t, epoch: 2), "e didn't start a gather")
        _ = gather.enter(place("f"), on: t, epoch: 2)
        gather.leave("e", on: t.addingTimeInterval(1), epoch: 2)
        gather.leave("f", on: t.addingTimeInterval(-60), epoch: 2)
        check(gather.take(epoch: 2)?.map(\.place.id) == ["f"], "an entry its exit followed was kept, or one from before it dropped")
        gather.leave("g", on: t.addingTimeInterval(10), epoch: 2)
        check(!gather.enter(place("g"), on: t.addingTimeInterval(5), epoch: 2), "an entry older than its exit started a gather")
        check(gather.take(epoch: 2) == nil, "an entry older than its exit was kept")
        check(gather.enter(place("g"), on: t.addingTimeInterval(20), epoch: 2), "an entry after the exit was dropped")
        check(gather.take(epoch: 2)?.map(\.place.id) == ["g"], "a new visit after an exit was lost")

        // The last entry taken back leaves nothing to show.
        _ = gather.enter(place("h"), on: t, epoch: 2)
        gather.leave("h", on: t, epoch: 2)
        check(gather.take(epoch: 2) == nil, "an arrival already left was shown")

        // A visit found after its store's circle was exited is let go.
        gather.leave("v", on: t.addingTimeInterval(120), epoch: 2)
        check(gather.left("v", since: t, epoch: 2), "a visit left by its circle during its search was shown")
        check(gather.left("v", since: t.addingTimeInterval(120), epoch: 2), "a visit its circle left as it arrived was shown")
        check(!gather.left("v", since: t.addingTimeInterval(180), epoch: 2), "an earlier circle exit dropped a new visit")
        check(!gather.left("w", since: t, epoch: 2), "a visit with no circle exit was dropped")
        check(!gather.left("v", since: t, epoch: 3), "an exit from before a change dropped a visit")
    }

    // Only a circle read inside and then outside was left.
    private static func readings() {
        var readings = CircleReadings()
        readings.added("new", assuming: nil)
        check(!readings.read("new", .unsatisfied), "a new circle's first outside reading counted as an exit")
        check(!readings.read("new", .unknown), "an unknown reading counted as an exit")
        check(!readings.read("new", .satisfied), "an entry counted as an exit")
        check(readings.read("new", .unsatisfied), "leaving a circle read inside wasn't an exit")

        readings.added("here", assuming: .satisfied)
        check(readings.read("here", .unsatisfied), "leaving a circle assumed inside wasn't an exit")
        check(readings.read("earlier", .unsatisfied), "leaving a circle from an earlier launch wasn't an exit")

        readings.added("gone", assuming: nil)
        readings.removed("gone")
        readings.added("gone", assuming: .satisfied)
        check(readings.read("gone", .unsatisfied), "a circle added again kept its old reading")
    }

    // A visit left while its Maps search ran isn't shown.
    private static func monitorRecovery() {
        let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let file = dir.appending(path: "nudges.json")
        defer { try? FileManager.default.removeItem(at: dir) }
        check(!StoreNudges.read(file).exists, "missing nudge state looked unreadable")
        try! FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try! Data("broken".utf8).write(to: file)
        check(StoreNudges.read(file).exists && StoreNudges.read(file).state == nil, "corrupt nudge state looked empty")
        check(StoreNudges.read(dir).exists && StoreNudges.read(dir).state == nil, "unreadable nudge state looked empty")

        var retry = MonitorRetry()
        check(retry.canOpen, "initial monitor did not open")
        retry.failed()
        check(!retry.canOpen, "failed monitor reopened while locked")
        retry.unlocked()
        check(retry.canOpen, "failed monitor did not retry on unlock")
        retry.failed()
        retry.unlocked()
        check(!retry.canOpen, "failed monitor retried twice")

        var readings = CircleReadings()
        let date = morning()
        check(readings.entered("a", on: date), "new circle entry was lost")
        check(!readings.entered("a", on: date), "replayed circle entry was accepted")
        check(readings.entered("a", on: date.addingTimeInterval(1)), "next circle entry was lost")
    }

    private static func departures() {
        let t = morning()
        check(!StoreNudges.left(nil, since: t), "a visit with no departure was dropped")
        check(StoreNudges.left(t.addingTimeInterval(300), since: t), "a visit left during its search was shown")
        check(StoreNudges.left(t, since: t), "a visit left as it arrived was shown")
        check(!StoreNudges.left(t.addingTimeInterval(-60), since: t), "an earlier visit's departure dropped a new one")
    }

    // Circle changes: one begun while watching that's still waiting when
    // watching stops is applied before the stop, never after it.
    private static func serial() async {
        final class Circles {
            var watching = true
            var applied: [Bool] = []
        }
        let serial = Serial()
        let circles = Circles()
        let (read, reading) = AsyncStream<Void>.makeStream()
        let (queued, queuing) = AsyncStream<Void>.makeStream()
        let first = Task {
            await serial.run {
                let wanted = circles.watching
                reading.yield()
                for await _ in queued { break }
                circles.applied.append(wanted)
            }
        }
        for await _ in read { break }
        circles.watching = false
        // Both on the main actor: the first resumes only once this has
        // queued the second.
        let second = Task {
            queuing.yield()
            await serial.run { circles.applied.append(circles.watching) }
        }
        await first.value
        await second.value
        check(circles.applied == [true, false], "an older circle change was applied after a newer one")
    }

    // A trip that ends during one Maps search starts no more.
    private static func searches() async {
        var going = true
        var started: [Int] = []
        let stopped = await StoreNudges.search([1, 2, 3], while: { going }) { request in
            started.append(request)
            going = false
            return []
        }
        check(stopped == nil && started == [1], "searches went on after the trip ended")

        started = []
        let all = await StoreNudges.search([1, 2], while: { true }) { request in
            started.append(request)
            if request == 1 { throw MKError(.placemarkNotFound) }
            return []
        }
        check(all?.isEmpty == true && started == [1, 2], "searches during a trip didn't all run")
    }

    private static func expiration() async {
        await BackgroundTime.run("shopping checks") { time in
            check(time.active, "background work began expired")
            let rows = await StoreNudges.search([1, 2], while: { time.active }) { request in
                check(request == 1, "a search started after expiration")
                time.expire()
                try await Task.sleep(for: .seconds(5))
                preconditionFailure("the expired wait was not canceled")
            }
            check(rows == nil && !time.active, "an expired search produced results")
            check(!time.end(), "background work finished a second time")
            let delivery = await Notices.settle(.now, still: { time.active }, submit: {
                preconditionFailure("an expired arrival tried to post")
            })
            check(delivery == .drop, "expiration counted a notice")
        }
        let failed = await StoreNudges.search([1, 2], while: { true }) { _ in
            throw URLError(.notConnectedToInternet)
        }
        check(failed == nil, "a failed search would clear the last watch list")
        let partial = await StoreNudges.search([1, 2], while: { true }) { request in
            if request == 1 { throw URLError(.notConnectedToInternet) }
            return []
        }
        check(partial?.isEmpty == true, "a partial Maps failure dropped the successful search")
    }

    // A notice the limit lets through goes only once it's posted, and a
    // last look that finds it no longer wanted posts nothing. Not through
    // the saved log: the app's own launch notices can write it meanwhile.
    private static func notices() async {
        var posts = 0
        let refused = await Notices.settle(.now, still: { true }, submit: {
            posts += 1
            return false
        })
        check(refused == .drop && posts == 1, "a notice that didn't post was counted")

        let gone = await Notices.settle(.now, still: { false }, submit: {
            posts += 1
            return true
        })
        check(gone == .drop && posts == 1, "a notice no longer wanted at its last look was posted")

        let full = await Notices.settle(.drop, still: { true }, submit: {
            posts += 1
            return true
        })
        check(full == .drop && posts == 1, "a notice past the limit was posted")

        let sent = await Notices.settle(.now, still: { true }, submit: {
            posts += 1
            return true
        })
        check(sent == .now && posts == 2, "a notice with room didn't post")
    }

    private static func relaunch() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let before = ShoppingSession(activities: fake, now: { clock.now })
        _ = before.start(foreground: true)

        let after = ShoppingSession(activities: fake, now: { clock.now })
        after.launch()
        await after.settled()
        check(fake.ended == ["trip-1"] && !after.running, "an activity without a saved trip survived")
        check(fake.requests.count == 1, "launch started a replacement")
        check(after.arriving(at: ["a"], on: clock.now) == nil, "a relaunch took an arrival without a new start")
    }

    private static func restore() async {
        let clock = Clock(morning())
        let fake = FakeActivities()
        let file = ShoppingSessionFile(url: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
        defer { file.clear() }
        let before = ShoppingSession(activities: fake, file: file, now: { clock.now })
        before.launch()
        check(before.start(foreground: true, length: .fourHours) == .started, "the original trip didn't start")
        let trip = before.trip!
        let record = try! JSONSerialization.jsonObject(with: Data(contentsOf: file.url)) as! [String: Any]
        check(Set(record.keys) == ["format", "id", "started", "deadline"], "the session file kept extra data")
        clock.advance(90 * 60)
        let arrival = clock.now
        let shown = before.arriving(at: ["a"], on: arrival)!
        await show(before, shown, row: pick())
        let oldLink = before.stop!.link
        fake.states[trip.id] = .stale
        fake.requested[trip.id] = ShoppingAttributes(
            started: trip.started.addingTimeInterval(-0.4), deadline: trip.deadline.addingTimeInterval(0.4)
        )

        let after = ShoppingSession(activities: fake, file: file, now: { clock.now })
        after.launch(unlocked: false)
        await after.settled()
        check(after.trip == trip && fake.requests.count == 1, "the restored trip changed identity or deadline")
        check(after.stop == nil && after.reopen(oldLink) == nil && after.tableWanted, "a restored trip kept a pick")
        check(fake.sent.last == .init(id: trip.id, state: .timeOnly, stale: trip.deadline), "restore didn't replace the old card with the deadline")
        check(after.arriving(at: ["too-old"], on: arrival.addingTimeInterval(-601)) == nil, "restore revived an expired stop")
        let stillThere = after.arriving(at: ["a"], on: arrival)!
        check(stillThere.expires == arrival.addingTimeInterval(600), "restore extended the stop")
        clock.now = trip.deadline
        check(!after.reconcile(), "a restored trip ran past its original deadline")
        await after.settled()
        guard case .missing = file.load() else { return check(false, "expiry kept the file") }
        check(fake.ended == [trip.id], "expiry didn't end the restored activity")
    }

    private static func refuseRestore() async {
        for reason in ["switch off", "dismissed", "missing", "corrupt", "permission lost"] {
            let fake = FakeActivities()
            let clock = Clock(morning())
            let file = ShoppingSessionFile(url: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString))
            defer { file.clear() }
            let before = ShoppingSession(activities: fake, file: file, now: { clock.now })
            before.launch()
            check(before.start(foreground: true) == .started, "couldn't prepare the restore check")
            switch reason {
            case "dismissed": fake.states["trip-1"] = .dismissed
            case "missing": fake.states["trip-1"] = nil
            case "corrupt": try! Data("broken".utf8).write(to: file.url)
            default: break
            }
            let after = ShoppingSession(activities: fake, file: file, now: { clock.now })
            after.launch(allowed: reason != "switch off" && reason != "permission lost")
            await after.settled()
            check(!after.running && fake.sent.isEmpty && fake.requests.count == 1, "\(reason) restored a trip")
            guard case .missing = file.load() else { return check(false, "\(reason) kept the file") }
        }

        let fake = FakeActivities()
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let file = ShoppingSessionFile(url: directory.appending(path: "session"))
        defer { try? FileManager.default.removeItem(at: directory) }
        let session = ShoppingSession(activities: fake, file: file, now: { morning() })
        session.launch(unlocked: false)
        check(session.awaitingRestore, "a locked missing file was treated as settled")
        session.restore(allowed: true, unlocked: true)
        try! Data().write(to: directory)
        check(session.start(foreground: true) == .failed && !session.running, "an unsaved activity started shopping")
        await session.settled()
        check(fake.ended == ["trip-1"], "a failed save left an activity")
    }
}
#endif
