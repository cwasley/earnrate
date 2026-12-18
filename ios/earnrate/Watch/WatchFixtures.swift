#if DEBUG
import Foundation

// Snapshots and damaged caches for checks and screenshots, built around the
// engine's compact tables (tests/fixtures/watch).
nonisolated enum WatchFixtures {
    enum State: String, CaseIterable {
        case missing, corrupt, old, future, stale, cleared
    }

    static let pairing = "fixture-pairing"
    static let zone = "America/Los_Angeles"

    static func snapshot(
        _ tables: Data?,
        revision: Int64,
        generation: Int = 1,
        pairing: String = pairing,
        generated: Date,
        format: Int = WatchSnapshot.format
    ) throws -> Data {
        var object: [String: Any] = [
            "format": format,
            "pairing": pairing,
            "generation": generation,
            "revision": revision,
            "catalog": "fixture",
            "generated": Int64(generated.timeIntervalSince1970 * 1000),
            "zone": zone,
        ]
        if let tables { object["tables"] = try JSONSerialization.jsonObject(with: tables) }
        return try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
    }

    // Puts `state` where the Watch app reads its snapshot, over what's there.
    static func inject(_ state: State, into store: SnapshotStore, tables: Data, now: Date) throws {
        let fresh = { (format: Int, generated: Date, tables: Data?) in
            try snapshot(tables, revision: 1, generated: generated, format: format)
        }
        let bytes: Data?
        switch state {
        case .missing: bytes = nil
        case .corrupt: bytes = try fresh(WatchSnapshot.format, now, tables).prefix(40)
        case .old: bytes = try fresh(WatchSnapshot.format - 1, now, tables)
        case .future: bytes = try fresh(WatchSnapshot.format + 1, now, tables)
        case .stale: bytes = try fresh(WatchSnapshot.format, now.addingTimeInterval(-25 * 60 * 60), tables)
        case .cleared: bytes = try fresh(WatchSnapshot.format, now, nil)
        }
        try? FileManager.default.removeItem(at: store.file)
        try? FileManager.default.removeItem(at: store.face)
        guard let bytes else { return }
        try FileManager.default.createDirectory(
            at: store.file.deletingLastPathComponent(), withIntermediateDirectories: true
        )
        try bytes.write(to: store.file, options: .atomic)
    }
}
#endif
