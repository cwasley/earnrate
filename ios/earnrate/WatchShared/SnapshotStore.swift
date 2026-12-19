import Foundation
#if os(watchOS)
import WidgetKit
#endif

// The Watch's copy of the phone's picks. The whole snapshot stays in the
// app's own container; the face file in the group holds only `WatchFace`.
// Both are display caches: one that can't be read is deleted, and the phone
// sends a fresh one.
nonisolated struct SnapshotStore {
    let file: URL
    let face: URL
    // Called after a face write changes the purchases the face editor
    // offers, whether or not the app is on screen.
    var choicesChanged: @Sendable () -> Void = {}
    // Called after every face write: what the Smart Stack is asked to
    // suggest turns on the time as well as the face (Here's five minutes,
    // the Lock Screen's store), so it's asked again each time.
    var faceWritten: @Sendable () -> Void = {}
    // Called after every face write with when it next changes on its own,
    // so the app can be woken then even while it's suspended.
    var wake: @Sendable (Date) -> Void = { _ in }

    enum Read: Equatable {
        case missing
        case discarded
        case snapshot(WatchSnapshot)
    }

    enum Accept: Equatable {
        case saved
        case late
        case unreadable
        case newer
    }

    #if os(watchOS)
    static func shared(wake: @escaping @Sendable (Date) -> Void = { _ in }) -> SnapshotStore? {
        guard let support = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ) else { return nil }
        return faceFile().map {
            SnapshotStore(
                file: support.appending(path: "watch-snapshot.json"), face: $0,
                choicesChanged: { WidgetCenter.shared.invalidateConfigurationRecommendations() },
                faceWritten: { WidgetCenter.shared.invalidateRelevance(ofKind: WatchStack.kind) },
                wake: wake
            )
        }
    }

    static func faceFile() -> URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: WatchGroup.id)?
            .appending(path: "watch-face.json")
    }
    #endif

    // Only the Watch's delivery queue deletes a damaged cache: a read from
    // anywhere else (`keep`) could delete a snapshot saved since it looked.
    func read(keep: Bool = false) -> Read {
        guard let data = try? Data(contentsOf: file) else {
            guard FileManager.default.fileExists(atPath: file.path) else { return .missing }
            return keep ? .discarded : discard()
        }
        guard let snapshot = try? WatchSnapshot.decode(data) else { return keep ? .discarded : discard() }
        return .snapshot(snapshot)
    }

    func accept(_ data: Data, now: Date = Date(), zone: TimeZone = .current) throws -> Accept {
        var snapshot: WatchSnapshot
        do {
            snapshot = try WatchSnapshot.decode(data)
        } catch WatchSnapshot.Problem.newer {
            return .newer
        } catch {
            return .unreadable
        }
        snapshot = snapshot.withoutExpiredHere(at: now) ?? snapshot
        if case .snapshot(let cached) = read(), !snapshot.supersedes(cached) {
            // The phone resends a revision whose face write may have failed.
            if !cached.supersedes(snapshot) { try saveFace(WatchFace(cached, now: now, zone: zone), next: cached.change(after: now)) }
            return .late
        }
        try save(JSONEncoder().encode(snapshot), to: file)
        try saveFace(WatchFace(snapshot, now: now, zone: zone), next: snapshot.change(after: now))
        return .saved
    }

    // Here's store comes out of the cached snapshot once its time is up.
    func dropExpiredHere(now: Date = Date()) throws {
        guard case .snapshot(let snapshot) = read(), let kept = snapshot.withoutExpiredHere(at: now) else { return }
        try save(JSONEncoder().encode(kept), to: file)
    }

    // The face as of `now`: the day's picks expire without a new snapshot,
    // and a face left behind by a snapshot that's gone, or that isn't for
    // `pairing`, goes neutral. An expired Here leaves the snapshot first, so
    // its store goes from both files together.
    // A snapshot that can't be written doesn't stop the face's rewrite: the
    // face drops an expired Here's store on its own.
    func refreshFace(for pairing: String?, now: Date = Date(), zone: TimeZone = .current) throws {
        try? dropExpiredHere(now: now)
        guard case .snapshot(let snapshot) = read(), snapshot.pairing == pairing else {
            try saveFace(.none, next: nil)
            return
        }
        try saveFace(WatchFace(snapshot, now: now, zone: zone), next: snapshot.change(after: now))
    }

    static func readFace(_ url: URL, now: Date = Date(), zone: TimeZone = .current) -> WatchFace {
        guard let data = try? Data(contentsOf: url),
              let face = try? JSONDecoder().decode(WatchFace.self, from: data)
        else { return .none }
        return face.shown(at: now, zone: zone)
    }

    private func discard() -> Read {
        try? FileManager.default.removeItem(at: file)
        try? FileManager.default.removeItem(at: face)
        return .discarded
    }

    private func saveFace(_ value: WatchFace, next: Date?) throws {
        let before = (try? Data(contentsOf: face)).flatMap { try? JSONDecoder().decode(WatchFace.self, from: $0) }
        try save(JSONEncoder().encode(value), to: face)
        if (before?.choices ?? []) != value.choices { choicesChanged() }
        faceWritten()
        if let next { wake(next) }
    }

    private func save(_ data: Data, to url: URL) throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true
        )
        #if os(watchOS) || os(iOS)
        try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: url, options: .atomic)
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = url
        try excluded.setResourceValues(values)
    }
}
