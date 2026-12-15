import CoreLocation
import MapKit
import SwiftUI

// A place Apple Maps found. Where it is stays in Swift: the engine gets
// its name, kind, distance and the kind the person picked for it, if any
// (`engine`). Only a place the person picks for store nudges or says the
// kind of is kept, on this phone (StoreNudges.swift, PlaceKinds.swift).
struct FoundPlace {
    let name: String
    let category: String?
    let meters: Double
    let coordinate: CLLocationCoordinate2D
    var mapID: String? = nil // Apple Maps' identifier for the place
    // The place's country, as Apple Maps gives it (ISO code), for abroad
    // mode; never sent to the engine.
    var region: String? = nil

    var location: CLLocation { CLLocation(latitude: coordinate.latitude, longitude: coordinate.longitude) }

    var engine: [String: Any] {
        [
            "name": name, "category": orNull(category), "meters": meters,
            "picked": orNull(PlaceKinds.shared.kind(for: self)),
        ]
    }
}

// Card for here: where the phone is, once, while the app is open, and the
// places Apple Maps knows around it. The location goes only to Apple Maps
// (the MapKit search); the engine gets the places' names, kinds and
// distances. Nothing is kept unless the person picks a place for store
// nudges.
enum HereFinder {
    enum Found {
        case places([FoundPlace])
        case denied
        case failed
    }

    // About a block or two: the store you're in, and its neighbors.
    nonisolated static let radius: CLLocationDistance = 300
    // A fix this good is enough to stop looking.
    private static let goodEnough: CLLocationAccuracy = 65
    // How long to wait for a better fix once updates are coming.
    private static let patience: Duration = .seconds(8)
    // A fix older than this (seconds) may be from before a flight.
    private static let oldest: TimeInterval = 2 * 60

    static var denied: Bool {
        let status = CLLocationManager().authorizationStatus
        return status == .denied || status == .restricted
    }

    // Each search is one MapKit request for some kinds of place, so one
    // kind's crowd (a block of restaurants) can't use up another's results.
    static func find(searches: [[String]], radius: CLLocationDistance = radius) async -> Found {
        if denied { return .denied }
        switch await locate() {
        case .denied: return .denied
        case .failed: return .failed
        case .at(let location):
            var found: [FoundPlace] = []
            var failures = 0
            for kinds in searches {
                do {
                    found += try await places(around: location, radius: radius, categories: kinds)
                } catch let error as MKError where error.code == .placemarkNotFound {
                    continue
                } catch {
                    failures += 1
                }
            }
            return failures == searches.count && !searches.isEmpty ? .failed : .places(found)
        }
    }

    private enum Located {
        case at(CLLocation)
        case denied
        case failed
    }

    // The session asks for While Using the first time, and only that.
    private static func locate() async -> Located {
        let session = CLServiceSession(authorization: .whenInUse)
        defer { session.invalidate() }
        var best: CLLocation?
        var since: ContinuousClock.Instant?
        do {
            for try await update in CLLocationUpdate.liveUpdates() {
                if Task.isCancelled { return .failed }
                if update.authorizationDenied || update.authorizationDeniedGlobally || update.authorizationRestricted {
                    return .denied
                }
                // The time to wait starts once the person has answered.
                if update.authorizationRequestInProgress { continue }
                let now = ContinuousClock.now
                if since == nil { since = now }
                if let location = update.location, location.horizontalAccuracy >= 0,
                   Date.now.timeIntervalSince(location.timestamp) <= oldest,
                   location.horizontalAccuracy < best?.horizontalAccuracy ?? .infinity {
                    best = location
                }
                if let best, best.horizontalAccuracy <= goodEnough { return .at(best) }
                if let since, now - since > patience { return best.map { .at($0) } ?? .failed }
            }
        } catch {
            return best.map { .at($0) } ?? .failed
        }
        return best.map { .at($0) } ?? .failed
    }

    private static func places(around location: CLLocation, radius: CLLocationDistance, categories: [String]) async throws -> [FoundPlace] {
        let request = MKLocalPointsOfInterestRequest(center: location.coordinate, radius: radius)
        request.pointOfInterestFilter = MKPointOfInterestFilter(including: categories.map { MKPointOfInterestCategory(rawValue: $0) })
        let response = try await MKLocalSearch(request: request).start()
        return response.mapItems.compactMap { item in
            guard let name = item.name else { return nil }
            return FoundPlace(
                name: name,
                category: item.pointOfInterestCategory?.rawValue,
                meters: item.location.distance(from: location),
                coordinate: item.location.coordinate,
                mapID: item.identifier?.rawValue,
                region: item.addressRepresentations?.region?.identifier
            )
        }
    }
}

// The places near you, nearest first; one tap opens its answer.
struct HereScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @State private var state: Phase = .finding
    @State private var attempt = 0
    #if DEBUG
    @State private var showProbe = false
    #endif

    enum Phase: Equatable {
        case finding
        case denied
        case failed
        case rows([NearbyRow], [FoundPlace])

        static func == (a: Phase, b: Phase) -> Bool {
            switch (a, b) {
            case (.finding, .finding), (.denied, .denied), (.failed, .failed): true
            case (.rows(let x, _), .rows(let y, _)): x == y
            default: false
            }
        }
    }

    var body: some View {
        Group {
            if let here = model.home?.here {
                content(here)
            }
        }
        .background { CardBackdrop(arts: []) }
        .navigationTitle(model.home?.here.title ?? "")
        #if DEBUG
        .toolbar {
            Button("Test", systemImage: "stopwatch") { showProbe = true }
        }
        .closedFromOutside($showProbe)
        .sheet(isPresented: $showProbe) { ProbeControls() }
        #endif
        .task(id: attempt) { await find() }
        // A kind picked on a place's answer shows when coming back.
        .onChange(of: PlaceKinds.shared.revision) {
            Task { await relist() }
        }
        .onChange(of: model.hereRequests) { attempt += 1 }
        .onChange(of: AbroadMode.shared.on) {
            Task { await relist() }
        }
        .onChange(of: scenePhase) {
            // Back from Settings with location turned on.
            if scenePhase == .active, state == .denied, !HereFinder.denied { attempt += 1 }
        }
    }

    @ViewBuilder
    private func content(_ here: Here) -> some View {
        switch state {
        case .finding:
            ProgressView { Text(here.finding).foregroundStyle(Color.inkSecondary) }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .denied:
            Notice(notice: here.denied, symbol: "location.slash") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
        case .failed:
            Notice(notice: here.failed, symbol: "location.magnifyingglass") { attempt += 1 }
        case .rows(let rows, _) where rows.isEmpty:
            Notice(notice: here.empty, symbol: "mappin.slash", action: nil)
        case .rows(let rows, let found):
            List {
                Section {
                    ForEach(rows) { row in
                        RowLink(value: Route.place(row.query, kind: row.kind, from: row.kindFrom, at: Spot(row.title, place: row.place, in: found))) {
                            HereRow(row: row)
                        }
                    }
                } header: {
                    // A header, not a row: a row's link gets List's own
                    // chevron next to the banner's.
                    if AbroadMode.shared.on {
                        AbroadBanner()
                            .textCase(nil)
                            .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 8, trailing: 0))
                    }
                } footer: {
                    Text(here.footer)
                        .foregroundStyle(Color.inkSecondary)
                        .endsList()
                }
                .surfaceRows()
            }
            .cardBackdrop([])
            .refreshable { await find() }
        }
    }

    private func relist() async {
        guard case .rows(_, let found) = state,
              let rows = try? await model.nearby(found.map(\.engine))
        else { return }
        state = .rows(rows, found)
    }

    private func find() async {
        guard let here = model.home?.here else { return }
        if case .rows = state {} else { state = .finding }
        switch await HereFinder.find(searches: here.searches) {
        case .denied: state = .denied
        case .failed: state = .failed
        case .places(let places):
            AbroadMode.shared.saw(places)
            if let rows = try? await model.nearby(places.map(\.engine)) {
                state = .rows(rows, places)
            } else {
                state = .failed
            }
        }
    }
}

struct Notice: View {
    let notice: Here.Notice
    let symbol: String
    let action: (() -> Void)?

    var body: some View {
        ContentUnavailableView {
            Label(notice.title, systemImage: symbol)
        } description: {
            Text(notice.text).foregroundStyle(Color.inkSecondary)
        } actions: {
            if let button = notice.button, let action {
                Button(button, action: action)
                    .buttonStyle(AccentButtonStyle())
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct HereRow: View {
    let row: NearbyRow

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            // "Costco · 130 ft": the distance quieter, on the name's line. The
            // dot stays with the name, so a wrapped line starts with the distance.
            Text("\(Text(row.title).font(.body.weight(.semibold)))\u{00A0}\(Text("· \(row.distance)").font(.subheadline).foregroundStyle(Color.inkSecondary))")
            if let subtitle = row.subtitle {
                Text(subtitle)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let card = row.card {
                HStack(spacing: 8) {
                    CardArtView(art: card.art, width: 26)
                    // The rate keeps to the name's last word on a new line.
                    WholeWords("\(card.name)\u{00A0}·\u{00A0}\(card.rate)")
                        .font(.subheadline.weight(.medium))
                }
                .padding(.top, 3)
            } else if let note = row.note {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

#if DEBUG
import ActivityKit

@Observable final class ShoppingProbe {
  static let shared = ShoppingProbe()
  typealias Trip = Activity<ShoppingAttributes>

  private var trip: Trip?
  private(set) var status = ""
  private(set) var times: [String] = []
  private var sequence = 0
  private var latestArrival: Date?

  func launch() {
    for orphan in Trip.activities where orphan.id != trip?.id {
      finish(orphan)
    }
    Task {
      for await _ in NotificationCenter.default.notifications(named: UIApplication.didBecomeActiveNotification) {
        reconcile()
      }
    }
    Task {
      for await _ in ActivityAuthorizationInfo().activityEnablementUpdates {
        reconcile()
      }
    }
  }

  var current: Trip? {
    reconcile()
    return trip
  }

  var running: Bool { trip != nil }

  func reconcile() {
    guard let trip else { return }
    guard ActivityAuthorizationInfo().areActivitiesEnabled,
          trip.attributes.deadline > .now,
          trip.activityState == .active || trip.activityState == .stale,
          Trip.activities.contains(where: { $0.id == trip.id })
    else {
      end()
      return
    }
    if trip.activityState == .stale { status = "Stale" }
  }

  func start() {
    guard current == nil, UIApplication.shared.applicationState == .active else { return }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      status = "Live Activities are off."
      return
    }
    let attributes = ShoppingAttributes(started: .now)
    do {
      let activity = try Trip.request(
        attributes: attributes,
        content: ActivityContent(state: .waiting, staleDate: attributes.deadline),
        pushType: nil
      )
      trip = activity
      times = []
      sequence = 0
      latestArrival = nil
      status = "Waiting"
      Task {
        for await state in activity.activityStateUpdates {
          guard trip?.id == activity.id else { break }
          reconcile()
          if state == .dismissed || state == .ended { break }
        }
      }
    } catch {
      status = "Couldn’t start the test."
    }
  }

  func update(_ activity: Trip, arrival: Date, callback: Date, simulateStale: Bool = false) async {
    guard current?.id == activity.id else { return }
    let attributes = activity.attributes
    record("Callback", at: callback, since: attributes.started)
    let expires = attributes.expiration(for: arrival)
    guard arrival >= attributes.started, arrival <= callback, expires > .now else { return }
    if let latestArrival, arrival <= latestArrival { return }
    latestArrival = arrival
    sequence += 1
    let marker = sequence
    await activity.update(ActivityContent(
      state: .arrived(marker),
      staleDate: simulateStale ? .now : expires
    ))
    guard current?.id == activity.id else { return }
    record("Update", at: .now, since: attributes.started)
    if marker == sequence { status = simulateStale || activity.activityState == .stale ? "Stale" : "Update \(marker)" }
  }

  func checkout() {
    if let trip = current { record("Checkout", at: .now, since: trip.attributes.started) }
  }

  private func record(_ label: String, at date: Date, since start: Date) {
    times.append("\(label) +\(Int(date.timeIntervalSince(start))) s")
  }

  func end() {
    guard let trip else { return }
    self.trip = nil
    status = "Ended"
    finish(trip)
  }

  private func finish(_ activity: Trip) {
    Task {
      await activity.end(ActivityContent(state: .ended, staleDate: nil), dismissalPolicy: .immediate)
    }
  }
}

private struct ProbeControls: View {
  @Environment(\.dismiss) private var dismiss
  private let probe = ShoppingProbe.shared

  var body: some View {
    NavigationStack {
      List {
        if !probe.status.isEmpty { Text(probe.status) }
        if probe.running {
          Button("End test") { probe.end() }
          Button("Mark checkout") { probe.checkout() }
          Button("Simulate arrival") { simulate(stale: false) }
          Button("Simulate stale") { simulate(stale: true) }
        } else {
          Button("Start 1 hour test") { probe.start() }
        }
        ForEach(probe.times.indices, id: \.self) { index in
          Text(probe.times[index])
        }
      }
      .navigationTitle("Live Activity")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
      .onAppear { probe.reconcile() }
    }
  }

  private func simulate(stale: Bool) {
    guard let trip = probe.current else { return }
    let now = Date.now
    Task { await probe.update(trip, arrival: now, callback: now, simulateStale: stale) }
  }
}
#endif
