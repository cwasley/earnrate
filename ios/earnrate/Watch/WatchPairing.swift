import Foundation

// The Watch's half of the handshake: the pairing it made when the person
// tapped Show picks. Snapshots for any other pairing are ignored, and a
// cleared one ends it, so Show picks has to be tapped again.
nonisolated struct WatchPairing {
    let file: URL

    enum Received: Equatable {
        case saved, cleared, late, ignored, unreadable, newer
    }

    #if os(watchOS)
    static func shared() -> WatchPairing? {
        guard let support = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ) else { return nil }
        return WatchPairing(file: support.appending(path: "watch-pairing.json"))
    }
    #endif

    var current: String? {
        guard let data = try? Data(contentsOf: file),
              let saved = try? JSONDecoder().decode(Saved.self, from: data),
              (1...64).contains(saved.pairing.count)
        else { return nil }
        return saved.pairing
    }

    // The ask for this pairing, made now if there's none, with where
    // `store` has got to.
    func ask(_ store: SnapshotStore) throws -> WatchRequest {
        guard let pairing = current else {
            let pairing = UUID().uuidString
            try save(Saved(pairing: pairing))
            return WatchRequest(pairing: pairing)
        }
        guard case .snapshot(let snapshot) = store.read(keep: true), snapshot.pairing == pairing else {
            return WatchRequest(pairing: pairing)
        }
        return WatchRequest(pairing: pairing, generation: snapshot.generation, revision: snapshot.revision)
    }

    func forget() {
        try? FileManager.default.removeItem(at: file)
    }

    func receive(_ data: Data, into store: SnapshotStore, now: Date = Date(), zone: TimeZone = .current) throws -> Received {
        guard let pairing = current else { return .ignored }
        let snapshot: WatchSnapshot
        do {
            snapshot = try WatchSnapshot.decode(data)
        } catch WatchSnapshot.Problem.newer {
            return .newer
        } catch {
            return .unreadable
        }
        guard snapshot.pairing == pairing else { return .ignored }
        switch try store.accept(data, now: now, zone: zone) {
        case .saved where snapshot.tables == nil:
            forget()
            return .cleared
        case .saved: return .saved
        case .late where snapshot.tables == nil && store.read() == .snapshot(snapshot):
            // This clear again, after its face write failed: the face is
            // repaired now, so the pairing ends.
            forget()
            return .cleared
        case .late: return .late
        case .unreadable: return .unreadable
        case .newer: return .newer
        }
    }

    private struct Saved: Codable {
        let pairing: String
    }

    private func save(_ saved: Saved) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        #if os(watchOS)
        try JSONEncoder().encode(saved).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try JSONEncoder().encode(saved).write(to: file, options: .atomic)
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = file
        try excluded.setResourceValues(values)
    }
}
