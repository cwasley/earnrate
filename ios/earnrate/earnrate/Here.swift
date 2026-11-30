import CoreLocation
import MapKit
import SwiftUI

// Card for here: where the phone is, once, while the app is open, and the
// places Apple Maps knows around it. The location goes only to Apple Maps
// (the MapKit search); the engine gets the places' names, kinds and
// distances. Never Always, never in the background, nothing kept.
enum HereFinder {
    enum Found {
        case places([[String: Any]])
        case denied
        case failed
    }

    // About a block or two: the store you're in, and its neighbors.
    static let radius: CLLocationDistance = 300
    // A fix this good is enough to stop looking.
    private static let goodEnough: CLLocationAccuracy = 65
    // How long to wait for a better fix once updates are coming.
    private static let patience: Duration = .seconds(8)

    static var denied: Bool {
        let status = CLLocationManager().authorizationStatus
        return status == .denied || status == .restricted
    }

    // Each search is one MapKit request for some kinds of place, so one
    // kind's crowd (a block of restaurants) can't use up another's results.
    static func find(searches: [[String]]) async -> Found {
        if denied { return .denied }
        switch await locate() {
        case .denied: return .denied
        case .failed: return .failed
        case .at(let location):
            var found: [[String: Any]] = []
            var failures = 0
            for kinds in searches {
                do {
                    found += try await places(around: location, categories: kinds)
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

    private static func places(around location: CLLocation, categories: [String]) async throws -> [[String: Any]] {
        let request = MKLocalPointsOfInterestRequest(center: location.coordinate, radius: radius)
        request.pointOfInterestFilter = MKPointOfInterestFilter(including: categories.map { MKPointOfInterestCategory(rawValue: $0) })
        let response = try await MKLocalSearch(request: request).start()
        return response.mapItems.compactMap { item in
            guard let name = item.name else { return nil }
            return [
                "name": name,
                "category": orNull(item.pointOfInterestCategory?.rawValue),
                "meters": item.location.distance(from: location),
            ]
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

    enum Phase: Equatable {
        case finding
        case denied
        case failed
        case rows([NearbyRow])
    }

    var body: some View {
        Group {
            if let here = model.home?.here {
                content(here)
            }
        }
        .background { CardBackdrop(arts: []) }
        .navigationTitle(model.home?.here.title ?? "")
        .task(id: attempt) { await find() }
        .onChange(of: scenePhase) {
            // Back from Settings with location turned on.
            if scenePhase == .active, state == .denied, !HereFinder.denied { attempt += 1 }
        }
    }

    @ViewBuilder
    private func content(_ here: Here) -> some View {
        switch state {
        case .finding:
            ProgressView(here.finding)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .denied:
            Notice(notice: here.denied, symbol: "location.slash") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
        case .failed:
            Notice(notice: here.failed, symbol: "location.magnifyingglass") { attempt += 1 }
        case .rows(let rows) where rows.isEmpty:
            Notice(notice: here.empty, symbol: "mappin.slash", action: nil)
        case .rows(let rows):
            List {
                Section {
                    ForEach(rows) { row in
                        NavigationLink(value: Route.place(row.query, kind: row.kind)) {
                            HereRow(row: row)
                        }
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

    private func find() async {
        guard let here = model.home?.here else { return }
        if case .rows = state {} else { state = .finding }
        switch await HereFinder.find(searches: here.searches) {
        case .denied: state = .denied
        case .failed: state = .failed
        case .places(let places):
            if let rows = try? await model.nearby(places) {
                state = .rows(rows)
            } else {
                state = .failed
            }
        }
    }
}

private struct Notice: View {
    let notice: Here.Notice
    let symbol: String
    let action: (() -> Void)?

    var body: some View {
        ContentUnavailableView {
            Label(notice.title, systemImage: symbol)
        } description: {
            Text(notice.text)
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
            // "Costco · 130 ft": the distance quieter, on the name's line.
            Text("\(Text(row.title).font(.body.weight(.semibold))) \(Text("· \(row.distance)").font(.subheadline).foregroundStyle(Color.inkSecondary))")
            if let subtitle = row.subtitle {
                Text(subtitle)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let card = row.card {
                HStack(spacing: 8) {
                    CardArtView(art: card.art, width: 26)
                    Text("\(card.name) · \(card.rate)")
                        .font(.subheadline.weight(.medium))
                }
                .padding(.top, 3)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}
