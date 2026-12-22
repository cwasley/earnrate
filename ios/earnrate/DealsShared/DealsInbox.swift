import Foundation

// Where the share extension leaves what it read, and the app the list of
// cards it may be for: files in the App Group that only an unlocked phone can
// read and no backup holds. The app takes each share and removes it.
nonisolated struct DealsInbox: Sendable {
    static let group = "group.dev.earnrate.app"

    enum Failure: Error, Equatable {
        case locked // on the phone, but unreadable until it's unlocked
        case damaged
        case failed
    }

    struct Share: Encodable, Equatable, Sendable {
        var cardId: String? // nil only for a refusal where no card was picked
        var readOn: String // the phone's own civil day, YYYY-MM-DD
        var share: DealsRead

        private enum Key: CodingKey { case format, cardId, readOn, share }

        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Key.self)
            try c.encode(1, forKey: .format)
            try c.encode(cardId, forKey: .cardId)
            try c.encode(readOn, forKey: .readOn)
            try c.encode(share, forKey: .share)
        }
    }

    struct Waiting: Equatable, Sendable {
        enum Contents: Equatable, Sendable {
            // `share` is the JSON the engine's saveDeals takes as its `share`.
            case share(cardId: String?, readOn: String, share: Data)
            case damaged
        }

        let url: URL
        let contents: Contents
    }

    let directory: URL?

    init(directory: URL? = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.group)?
        .appending(path: "deals-inbox", directoryHint: .isDirectory)) {
        self.directory = directory
    }

    // MARK: The extension

    @discardableResult
    func leave(_ share: Share) throws -> URL {
        switch share.share {
        case .page: guard share.cardId != nil else { throw Failure.failed }
        case .refused(let refusal): guard refusal.reason != .unsupported else { throw Failure.failed }
        }
        // Left behind only if an earlier share was stopped mid-write.
        for left in try files() where left.lastPathComponent.hasPrefix(Self.writing) {
            try? FileManager.default.removeItem(at: left)
        }
        return try write(share, to: "\(Self.timeOrdered().uuidString.lowercased()).json")
    }

    // Nil until the app has written its cards once.
    func cards() throws -> DealsCards? {
        guard let data = try read(folder().appending(path: Self.cardsName)) else { return nil }
        guard let cards = try? JSONDecoder().decode(DealsCards.self, from: data), cards.format == DealsCards.currentFormat
        else { throw Failure.damaged }
        return cards
    }

    // MARK: The app

    // Oldest first: a share's name starts with the time it was left.
    func waiting() throws -> [Waiting] {
        try files()
            .filter { $0.pathExtension == "json" && UUID(uuidString: $0.deletingPathExtension().lastPathComponent) != nil }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .compactMap { url in try read(url).map { Waiting(url: url, contents: Self.contents($0)) } }
    }

    func remove(_ url: URL) throws {
        do {
            try FileManager.default.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            // Already gone.
        } catch {
            throw Failure.failed
        }
    }

    func writeCards(_ cards: DealsCards) throws {
        try write(cards, to: Self.cardsName)
    }

    // Every waiting share and the list of cards. Until the app writes its cards
    // again, a share asks the person to open earnrate first.
    func clear() throws {
        try remove(folder())
    }

    // MARK: Files

    private static let cardsName = "cards.json"
    private static let writing = ".writing-"

    private func folder() throws -> URL {
        guard let directory else { throw Failure.failed }
        return directory
    }

    private func files() throws -> [URL] {
        do {
            return try FileManager.default.contentsOfDirectory(at: folder(), includingPropertiesForKeys: nil)
        } catch CocoaError.fileReadNoSuchFile {
            return []
        } catch {
            throw Failure.failed
        }
    }

    private func read(_ url: URL) throws -> Data? {
        do {
            return try Data(contentsOf: url)
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch CocoaError.fileReadNoPermission {
            throw Failure.locked
        } catch {
            throw Failure.failed
        }
    }

    @discardableResult
    private func write(_ value: some Encodable, to name: String) throws -> URL {
        let folder = try folder()
        let url = folder.appending(path: name)
        let manager = FileManager.default
        let temporary = folder.appending(path: "\(name == Self.cardsName ? ".cards-" : Self.writing)\(UUID().uuidString)")
        do {
            let bytes = try JSONEncoder().encode(value)
            try manager.createDirectory(at: folder, withIntermediateDirectories: true,
                                        attributes: [.protectionKey: FileProtectionType.complete])
            try excludeFromBackup(folder)
            // Each file's own class is what counts.
            try? protect(folder)
            defer { try? manager.removeItem(at: temporary) }
            guard manager.createFile(atPath: temporary.path, contents: nil,
                                     attributes: [.protectionKey: FileProtectionType.complete])
            else { throw Failure.failed }
            // Secured before it holds anything, so no backup can catch it.
            try excludeFromBackup(temporary)
            try protect(temporary)
            let handle = try FileHandle(forWritingTo: temporary)
            defer { try? handle.close() }
            try handle.write(contentsOf: bytes)
            try handle.synchronize()
            guard rename(temporary.path, url.path) == 0 else { throw Failure.failed }
            return url
        } catch {
            throw Failure.failed
        }
    }

    private func excludeFromBackup(_ path: URL) throws {
        var target = path
        var changes = URLResourceValues()
        changes.isExcludedFromBackup = true
        try target.setResourceValues(changes)
        target.removeAllCachedResourceValues()
        guard try target.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup == true
        else { throw Failure.failed }
    }

    private func protect(_ path: URL) throws {
        #if os(iOS) && !targetEnvironment(simulator)
        var target = path
        target.removeAllCachedResourceValues()
        if try target.resourceValues(forKeys: [.fileProtectionKey]).fileProtection == URLFileProtection.complete { return }
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: path.path)
        target.removeAllCachedResourceValues()
        guard try target.resourceValues(forKeys: [.fileProtectionKey]).fileProtection == URLFileProtection.complete
        else { throw Failure.failed }
        #endif
    }

    private static func contents(_ data: Data) -> Waiting.Contents {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["format"] as? Int == 1,
              let readOn = object["readOn"] as? String, readOn.count == 10, Day.date(readOn) != nil,
              let share = object["share"] as? [String: Any],
              let bytes = try? JSONSerialization.data(withJSONObject: share)
        else { return .damaged }
        if let cardId = object["cardId"] as? String { return .share(cardId: cardId, readOn: readOn, share: bytes) }
        guard object["cardId"] is NSNull, share["refused"] is String else { return .damaged }
        return .share(cardId: nil, readOn: readOn, share: bytes)
    }

    // A version 7 UUID. A file's own dates would do, but reading them is one of
    // the APIs a privacy manifest has to explain.
    static func timeOrdered(_ now: Date = .now) -> UUID {
        var b = UUID().uuid
        let ms = UInt64(max(0, now.timeIntervalSince1970 * 1000))
        b.0 = UInt8(truncatingIfNeeded: ms >> 40)
        b.1 = UInt8(truncatingIfNeeded: ms >> 32)
        b.2 = UInt8(truncatingIfNeeded: ms >> 24)
        b.3 = UInt8(truncatingIfNeeded: ms >> 16)
        b.4 = UInt8(truncatingIfNeeded: ms >> 8)
        b.5 = UInt8(truncatingIfNeeded: ms)
        b.6 = (b.6 & 0x0f) | 0x70
        return UUID(uuid: b)
    }
}

// The person's cards at the banks that are switched on, for "Which card is
// this?".
nonisolated struct DealsCards: Codable, Equatable, Sendable {
    static let currentFormat = 1

    struct Card: Codable, Equatable, Identifiable, Sendable {
        let id: String
        let bank: DealsBank
        let name: String
        let colors: CardArt
        let read: String? // the day its page last saved, YYYY-MM-DD
        var kept: Bool? // false once none of that page's deals still show; nil from an older app

        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(bank, forKey: .bank)
            try c.encode(name, forKey: .name)
            try c.encode(colors, forKey: .colors)
            try c.encode(read, forKey: .read)
            try c.encodeIfPresent(kept, forKey: .kept)
        }
    }

    var format = Self.currentFormat
    let banks: [DealsBank]
    let cards: [Card]
}

nonisolated extension DealsBank: Decodable {}
