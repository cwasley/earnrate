import Foundation

// A nudge's I used it this Watch handed to the phone (`WatchNudgeUsed`),
// kept until a transfer of it finishes, so a relaunch or a session that
// wasn't up yet never loses one. It says when the person was at a store:
// protected until first unlock and out of backups, and forgotten after a
// week, as the phone forgets an untaken nudge (`NudgeDeliveries.kept`).
nonisolated struct NudgeHandoffs {
    static let format = 1
    static let kept: TimeInterval = 7 * 24 * 60 * 60
    static let most = 50
    private static let lock = NSLock()

    let file: URL

    struct Entry: Codable, Equatable {
        let delivery: String
        let at: Date
    }

    private struct Saved: Codable {
        var format: Int
        var entries: [Entry]
    }

    enum Problem: Error {
        case unreadable
        case newer
    }

    #if os(watchOS)
    static func shared() -> NudgeHandoffs? {
        guard let support = try? FileManager.default.url(
            for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true
        ) else { return nil }
        return NudgeHandoffs(file: support.appending(path: "watch-nudge-handoffs.json"))
    }
    #endif

    // Still owed to the phone, oldest first.
    func owed(now: Date) throws -> [String] {
        try Self.lock.withLock { try read(now: now).map(\.delivery) }
    }

    func add(_ delivery: String, now: Date) throws {
        try Self.lock.withLock {
            var entries = try read(now: now)
            guard !entries.contains(where: { $0.delivery == delivery }) else { return }
            entries.append(Entry(delivery: delivery, at: now))
            try write(Array(entries.suffix(Self.most)))
        }
    }

    // A transfer of it finished.
    func remove(_ delivery: String, now: Date = .now) throws {
        try Self.lock.withLock {
            let entries = try read(now: now)
            guard entries.contains(where: { $0.delivery == delivery }) else { return }
            try write(entries.filter { $0.delivery != delivery })
        }
    }

    // None yet, or a damaged file, reads as empty; one a later app wrote is
    // left as it is.
    private func read(now: Date) throws -> [Entry] {
        let data: Data
        do {
            data = try Data(contentsOf: file)
        } catch CocoaError.fileReadNoSuchFile {
            return []
        } catch {
            throw Problem.unreadable
        }
        struct Format: Decodable { let format: Int }
        if let format = try? JSONDecoder().decode(Format.self, from: data), format.format > Self.format {
            throw Problem.newer
        }
        let entries = (try? JSONDecoder().decode(Saved.self, from: data))?.entries ?? []
        let current = entries.filter { now.timeIntervalSince($0.at) < Self.kept }
        if current != entries { try? write(current) }
        return current
    }

    private func write(_ entries: [Entry]) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let data = try JSONEncoder().encode(Saved(format: Self.format, entries: entries))
        #if os(watchOS)
        try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try data.write(to: file, options: .atomic)
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = file
        try excluded.setResourceValues(values)
    }
}
