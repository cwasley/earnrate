import CryptoKit
import Foundation

// What this phone keeps for one paired Watch, in that Watch's own folder
// (WCSession's `watchDirectoryURL`, which iOS deletes when the Watch is
// unpaired or its app removed), so a second Watch asks for itself. Nothing
// is sent until the Watch asks (Show picks).
nonisolated struct WatchLink: Codable, Equatable {
    static let format = 1
    static let fileName = "watch-link.json"
    // Pairings cleared here, so a late ask from one can't start it again.
    static let retiredKept = 8

    private(set) var format = Self.format
    // The Watch's pairing, from its ask.
    private(set) var pairing: String?
    // Raised when the wallet is replaced: work started for the wallet before
    // is dropped, and the Watch refuses anything older.
    private(set) var generation = 1
    // The last snapshot's. Saved before that snapshot is sent, so a crash
    // never reuses one.
    private(set) var revision: Int64 = 0
    private(set) var retired: [String] = []
    // A digest of the last snapshot the Watch was sent, so unchanged picks
    // aren't sent again.
    private(set) var sent: String?
    // A clear the session refused, sent again at the next chance.
    private(set) var clearing: Data?

    enum Heard: Equatable {
        case granted, again, refused
    }

    enum Load: Equatable {
        case link(WatchLink)
        case locked
    }

    init() {}

    mutating func hear(_ request: WatchRequest) -> Heard {
        if retired.contains(request.pairing) { return .refused }
        sent = nil
        generation = max(generation, request.generation)
        revision = max(revision, request.revision)
        if request.pairing == pairing { return .again }
        // A new pairing from this Watch ends the one before, as Disconnect
        // does: what that one sent waits for review, and it can't ask again.
        if let pairing { retired = Array((retired + [pairing]).suffix(Self.retiredKept)) }
        pairing = request.pairing
        clearing = nil
        return .granted
    }

    mutating func replaced() {
        generation += 1
        sent = nil
    }

    // After session activation: the Watch may have lost what it was sent.
    mutating func resend() {
        sent = nil
    }

    // The snapshot for `tables` (the engine's `watch().compact`) and its
    // digest, for `delivered` once it's handed to WCSession. Nil with no
    // pairing, for work started on an older generation, or when the Watch
    // already has these picks. `recording`: the phone books Watch purchases.
    mutating func snapshot(_ tables: Data, catalog: String, generation started: Int,
                           now: Date, zone: TimeZone, recording: Bool = false) -> (data: Data, digest: String)? {
        guard let pairing, started == generation,
              let decoded = try? JSONDecoder().decode(WatchTables.self, from: tables),
              let content = try? Self.encoder.encode(decoded)
        else { return nil }
        var parts = [content, Data(catalog.utf8), Data(zone.identifier.utf8), Data("\(generation)".utf8)]
        if recording { parts.append(Data("recording".utf8)) }
        let digest = Self.digest(parts)
        guard digest != sent,
              let data = envelope(pairing: pairing, tables: decoded, catalog: catalog, now: now, zone: zone,
                                  recording: recording)
        else { return nil }
        return (data, digest)
    }

    mutating func delivered(_ digest: String) {
        sent = digest
    }

    // An explicit empty snapshot that takes the picks off the Watch, and the
    // end of its pairing here: the Watch has to ask again.
    mutating func clear(now: Date, zone: TimeZone) -> Data? {
        guard let pairing,
              let data = envelope(pairing: pairing, tables: nil, catalog: "", now: now, zone: zone)
        else { return nil }
        retired = Array((retired + [pairing]).suffix(Self.retiredKept))
        self.pairing = nil
        sent = nil
        clearing = data
        return data
    }

    mutating func clearDelivered() {
        clearing = nil
    }

    private mutating func envelope(pairing: String, tables: WatchTables?, catalog: String,
                                   now: Date, zone: TimeZone, recording: Bool = false) -> Data? {
        let made = Int64((now.timeIntervalSince1970 * 1000).rounded(.down))
        let next = max(revision + 1, made)
        let snapshot = WatchSnapshot(
            format: WatchSnapshot.format, pairing: pairing, generation: generation, revision: next,
            catalog: catalog, generated: made, zone: zone.identifier, tables: tables, recording: recording ? true : nil
        )
        guard let data = try? Self.encoder.encode(snapshot), (try? WatchSnapshot.decode(data)) != nil else {
            return nil
        }
        revision = next
        return data
    }

    // A link that can't be read starts over: the Watch asks again.
    static func load(_ url: URL) -> Load {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch CocoaError.fileReadNoPermission {
            return .locked
        } catch {
            return .link(WatchLink())
        }
        guard let link = try? JSONDecoder().decode(WatchLink.self, from: data), link.format == Self.format else {
            return .link(WatchLink())
        }
        return .link(link)
    }

    func save(_ url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        #if os(iOS)
        try Self.encoder.encode(self).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        #else
        try Self.encoder.encode(self).write(to: url, options: .atomic)
        #endif
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        var excluded = url
        try excluded.setResourceValues(values)
    }

    private static var encoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return encoder
    }

    private static func digest(_ parts: [Data]) -> String {
        var hash = SHA256()
        for part in parts {
            hash.update(data: Data("\(part.count):".utf8))
            hash.update(data: part)
        }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }
}
