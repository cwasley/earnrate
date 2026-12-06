import CoreLocation
import Foundation
import Observation

// A kind of place the person picked for a place Card for here found: its
// name, Apple Maps' identifier for it when there is one, and where it is,
// rounded to about 10 meters.
nonisolated struct PickedKind: Codable, Hashable {
    let mapID: String?
    let name: String
    let latitude: Double
    let longitude: Double
    let kind: String // the engine's key for the kind of place

    var location: CLLocation { CLLocation(latitude: latitude, longitude: longitude) }
    var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

// What kind of place the person said each place is, so Card for here
// answers as that next time and store nudges can watch it. Kept only on
// this phone, in one file in the app's own storage, readable after the
// first unlock since automatic nudges look while the phone is locked.
// Never sent anywhere: the engine gets a place's kind, never where it is.
@Observable final class PlaceKinds {
    static let shared = PlaceKinds()

    // Bumped on every change, for screens that list places.
    private(set) var revision = 0
    @ObservationIgnored private var picks: [PickedKind] = []
    // False while the file exists but can't be read yet (before the phone's
    // first unlock): nothing is saved over it until it's read.
    @ObservationIgnored private var read = false

    // The most kept; the oldest pick goes first.
    private static let kept = 500

    private init() {
        load()
    }

    // The kinds picked, for the engine to work out which of them nudge.
    var kinds: [String] {
        load()
        return Array(Set(picks.map(\.kind))).sorted()
    }

    func kind(name: String, mapID: String?, at location: CLLocation) -> String? {
        load()
        return picks.last { Self.same($0, name: name, mapID: mapID, at: location) }?.kind
    }

    // The latest pick for a place by this name, wherever it is: an Apple
    // Pay purchase comes with the store's name and no location.
    func kind(named name: String) -> String? {
        load()
        let wanted = Self.folded(name)
        guard !wanted.isEmpty else { return nil }
        return picks.last { Self.folded($0.name) == wanted }?.kind
    }

    private static func folded(_ name: String) -> String {
        name.lowercased().split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    func kind(for place: FoundPlace) -> String? {
        kind(name: place.name, mapID: place.mapID, at: place.location)
    }

    // Nil forgets the place's pick.
    func set(_ kind: String?, for spot: Spot) {
        load()
        guard read else { return }
        let location = spot.location
        let before = picks
        picks.removeAll { Self.same($0, name: spot.name, mapID: spot.mapID, at: location) }
        if let kind {
            picks.append(PickedKind(
                mapID: spot.mapID,
                name: spot.name,
                latitude: Self.rounded(spot.latitude),
                longitude: Self.rounded(spot.longitude),
                kind: kind
            ))
            picks = Array(picks.suffix(Self.kept))
        }
        guard picks != before else { return }
        save()
        revision += 1
        AppModel.shared.updateNudges()
    }

    // Picked places within `radius` of the phone, for automatic nudges.
    func near(_ location: CLLocation, within radius: CLLocationDistance) -> [PickedKind] {
        load()
        return picks.filter { $0.location.distance(from: location) <= radius }
    }

    // Apple Maps' identifier when both have one; else the same name a short
    // walk apart, so a pick still finds its place if the identifier changes.
    static func same(_ pick: PickedKind, name: String, mapID: String?, at location: CLLocation) -> Bool {
        if let mapID, let id = pick.mapID, mapID == id { return true }
        return pick.name.lowercased() == name.trimmingCharacters(in: .whitespaces).lowercased()
            && pick.location.distance(from: location) < StoreNudges.samePlace
    }

    private static func rounded(_ degrees: Double) -> Double {
        (degrees * 10_000).rounded() / 10_000
    }

    // MARK: Storage

    private static var url: URL {
        URL.applicationSupportDirectory.appending(path: "place-kinds.json")
    }

    private func load() {
        guard !read else { return }
        if let data = try? Data(contentsOf: Self.url) {
            picks = (try? JSONDecoder().decode([PickedKind].self, from: data)) ?? []
            read = true
        } else {
            read = !FileManager.default.fileExists(atPath: Self.url.path(percentEncoded: false))
        }
    }

    private func save() {
        guard read, let data = try? JSONEncoder().encode(picks) else { return }
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        try? data.write(to: Self.url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
