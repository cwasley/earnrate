import Foundation
import Observation

// A kept partner's cards: product ids, the day they were kept and the name
// the person gave them, if any; nothing else. One file in Application
// Support, fully protected and excluded from backups, never in the wallet
// file, its iCloud copy, the App Group, widgets, searches or any request.
// A file from before names has none, and an app from before names reads
// past one, so the format stays 1.
struct PartnerSnapshot: Codable, Equatable {
    static let currentFormat = 1

    let format: Int
    let ids: [String]
    let saved: String // the civil day it was kept, YYYY-MM-DD
    var name: String? = nil
}

enum PartnerFailure: Error, Equatable {
    case locked, failed
}

// What's on this iPhone: nothing kept, a kept list, a file that can't be
// read until the phone is unlocked, one set aside whole (damaged, made by a
// newer app or naming a card this card data doesn't have, its bytes kept
// until it's updated, replaced or forgotten), or one that failed to read.
enum PartnerState: Equatable {
    case missing
    case kept(PartnerSnapshot)
    case locked
    case invalid(Data)
    case unsupported(Data)
    case failed

    var snapshot: PartnerSnapshot? {
        if case .kept(let snapshot) = self { snapshot } else { nil }
    }
}

// The engine's word on a kept list against today's card data.
struct PartnerCheck: Decodable, Equatable {
    let ok: Bool
    let cards: [CardRow]?
    let saved: String?
}

struct PartnerFile {
    static let protection: FileProtectionType = .complete
    // The same class as resource values name it: its raw value differs.
    static let held: URLFileProtection = .complete

    var directory: URL = .applicationSupportDirectory
    #if DEBUG
    var beforeReplace: (() throws -> Void)?
    var beforeRemove: (() throws -> Void)?
    #endif

    var url: URL { directory.appending(path: "partner.json") }

    func read() throws -> Data? {
        do {
            let data = try Data(contentsOf: url)
            try secure(url)
            return data
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch CocoaError.fileReadNoPermission {
            throw PartnerFailure.locked
        } catch {
            throw PartnerFailure.failed
        }
    }

    func replace(_ bytes: Data) throws {
        let manager = FileManager.default
        let temporary = directory.appending(path: ".partner.json.writing")
        do {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            if manager.fileExists(atPath: temporary.path) { try manager.removeItem(at: temporary) }
            guard manager.createFile(atPath: temporary.path, contents: nil, attributes: [.protectionKey: Self.protection])
            else { throw PartnerFailure.failed }
            defer { try? manager.removeItem(at: temporary) }
            // Excluded before it holds the list, so no backup can catch it.
            try secure(temporary)
            let handle = try FileHandle(forWritingTo: temporary)
            try handle.write(contentsOf: bytes)
            try handle.synchronize()
            try handle.close()
            try secure(temporary)
            #if DEBUG
            try beforeReplace?()
            #endif
            guard rename(temporary.path, url.path) == 0 else { throw PartnerFailure.failed }
        } catch {
            throw PartnerFailure.failed
        }
    }

    func remove() throws {
        do {
            #if DEBUG
            try beforeRemove?()
            #endif
            try FileManager.default.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            // Already gone.
        } catch {
            throw PartnerFailure.failed
        }
    }

    private func secure(_ path: URL) throws {
        var target = path
        var keys: Set<URLResourceKey> = [.isExcludedFromBackupKey]
        #if !targetEnvironment(simulator)
        keys.insert(.fileProtectionKey)
        #endif
        let current = try target.resourceValues(forKeys: keys)
        #if !targetEnvironment(simulator)
        if current.fileProtection != Self.held {
            try FileManager.default.setAttributes([.protectionKey: Self.protection], ofItemAtPath: path.path)
        }
        #endif
        if current.isExcludedFromBackup != true {
            var changes = URLResourceValues()
            changes.isExcludedFromBackup = true
            try target.setResourceValues(changes)
        }
        target.removeAllCachedResourceValues()
        let verified = try target.resourceValues(forKeys: keys)
        guard verified.isExcludedFromBackup == true else { throw PartnerFailure.failed }
        #if !targetEnvironment(simulator)
        guard verified.fileProtection == Self.held else { throw PartnerFailure.failed }
        #endif
    }
}

// The one kept partner. Every change goes to the file first and shows here
// only once it's there; a failed save or delete leaves the list as it was.
// `revision` moves with every change, for answers to work out again.
@MainActor @Observable final class PartnerStore {
    private(set) var state: PartnerState = .missing
    private(set) var check: PartnerCheck?
    private(set) var revision = 0
    @ObservationIgnored private let file: PartnerFile
    @ObservationIgnored private let unlocked: () -> Bool

    init(file: PartnerFile = PartnerFile(), unlocked: @escaping () -> Bool) {
        self.file = file
        self.unlocked = unlocked
    }

    // The kept list, checked against today's card data, ready to compare.
    var cards: [String]? {
        guard let snapshot = state.snapshot, check?.ok == true else { return nil }
        return snapshot.ids
    }

    // The name the partner was kept under; nil for Partner.
    var name: String? { state.snapshot?.name }

    // Reads the file and checks it against the card data in use; at launch,
    // after an unlock and after new card data. An error from the check
    // itself keeps what was shown.
    func load(validate: (PartnerSnapshot) async throws -> PartnerCheck) async {
        let next: PartnerState
        if !unlocked(), FileManager.default.fileExists(atPath: file.url.path) {
            next = .locked
        } else {
            do {
                next = try Self.decode(file.read())
            } catch PartnerFailure.locked {
                next = .locked
            } catch {
                next = .failed
            }
        }
        guard case .kept(let snapshot) = next else {
            set(next, check: nil)
            return
        }
        do {
            let at = revision
            let checked = try await validate(snapshot)
            guard revision == at else { return }
            if checked.ok {
                set(next, check: checked)
            } else {
                set(.invalid((try? file.read()) ?? Data()), check: checked)
            }
        } catch {
            // Keeps the last valid state.
        }
    }

    func keep(_ ids: [String], name: String? = nil, today: String,
              validate: (PartnerSnapshot) async throws -> PartnerCheck) async throws {
        let snapshot = PartnerSnapshot(format: PartnerSnapshot.currentFormat, ids: ids, saved: today,
                                       name: PersonName.clean(name))
        let checked = try await validate(snapshot)
        guard checked.ok else { throw PartnerFailure.failed }
        let bytes = try JSONEncoder().encode(snapshot)
        try file.replace(bytes)
        set(.kept(snapshot), check: checked, wrote: true)
    }

    // A new name, or none, for the kept list; written before it shows.
    func rename(_ name: String?) throws {
        guard case .kept(let snapshot) = state else { throw PartnerFailure.failed }
        var next = snapshot
        next.name = PersonName.clean(name)
        guard next != snapshot else { return }
        try file.replace(JSONEncoder().encode(next))
        set(.kept(next), check: check, wrote: true)
    }

    func forget() throws {
        try file.remove()
        set(.missing, check: nil, wrote: true)
    }

    private func set(_ next: PartnerState, check: PartnerCheck?, wrote: Bool = false) {
        guard wrote || next != state || check != self.check else { return }
        state = next
        self.check = check
        revision += 1
    }

    static func decode(_ data: Data?) -> PartnerState {
        guard let data else { return .missing }
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let format = object["format"] as? Int else { return .invalid(data) }
        guard format <= PartnerSnapshot.currentFormat else { return .unsupported(data) }
        guard format == PartnerSnapshot.currentFormat,
              let snapshot = try? JSONDecoder().decode(PartnerSnapshot.self, from: data),
              !snapshot.ids.isEmpty, Set(snapshot.ids).count == snapshot.ids.count,
              Day.date(snapshot.saved) != nil
        else { return .invalid(data) }
        return .kept(snapshot)
    }
}
