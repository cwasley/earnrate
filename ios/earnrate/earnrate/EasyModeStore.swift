import Foundation
import Observation

// Easy mode's saved rules: product ids, purchase keys and the day they were
// turned on; no amounts, history or names. One file in Application Support,
// fully protected and excluded from backups, never in the wallet file, its
// iCloud copy or any request.
nonisolated struct EasyChoice: Codable, Equatable {
    static let currentFormat = 1

    let format: Int
    let defaultId: String
    var exception: EasyMapping.Exception?
    let saved: String // the civil day it was turned on, YYYY-MM-DD

    init(_ mapping: EasyMapping, saved: String) {
        format = Self.currentFormat
        defaultId = mapping.defaultId
        exception = mapping.exception
        self.saved = saved
    }

    var mapping: EasyMapping { EasyMapping(defaultId: defaultId, exception: exception) }
}

// Off covers no file, and one that's damaged or from a newer app: none of
// them is ever read as rules. Locked is a file the phone hasn't unlocked yet.
nonisolated enum EasyState: Equatable {
    case off
    case on(EasyChoice)
    case locked
    case unreadable
    case failed

    var choice: EasyChoice? {
        if case .on(let choice) = self { choice } else { nil }
    }
}

nonisolated struct EasyModeFile {
    static let protection: FileProtectionType = .complete
    // The same class as resource values name it: its raw value differs.
    static let held: URLFileProtection = .complete

    var directory: URL = .applicationSupportDirectory
    // Day one's add records use the same protected file under their own name.
    var name = "easy-mode.json"
    #if DEBUG
    var beforeReplace: (() throws -> Void)?
    var beforeRemove: (() throws -> Void)?
    #endif

    var url: URL { directory.appending(path: name) }
    var temporary: URL { directory.appending(path: ".\(name).writing") }

    func read() throws -> Data? {
        do {
            let data = try Data(contentsOf: url)
            try secure(url)
            return data
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch CocoaError.fileReadNoPermission {
            throw EasyFailure.locked
        } catch {
            throw EasyFailure.failed
        }
    }

    // A save cut short leaves only its temporary file, which is never read.
    func dropInterrupted() {
        try? FileManager.default.removeItem(at: temporary)
    }

    func replace(_ bytes: Data) throws {
        let manager = FileManager.default
        do {
            try manager.createDirectory(at: directory, withIntermediateDirectories: true)
            if manager.fileExists(atPath: temporary.path) { try manager.removeItem(at: temporary) }
            guard manager.createFile(atPath: temporary.path, contents: nil, attributes: [.protectionKey: Self.protection])
            else { throw EasyFailure.failed }
            defer { try? manager.removeItem(at: temporary) }
            // Excluded before it holds the rules, so no backup can catch it.
            try secure(temporary)
            let handle = try FileHandle(forWritingTo: temporary)
            try handle.write(contentsOf: bytes)
            try handle.synchronize()
            try handle.close()
            try secure(temporary)
            #if DEBUG
            try beforeReplace?()
            #endif
            guard rename(temporary.path, url.path) == 0 else { throw EasyFailure.failed }
        } catch {
            throw EasyFailure.failed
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
            throw EasyFailure.failed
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
        guard verified.isExcludedFromBackup == true else { throw EasyFailure.failed }
        #if !targetEnvironment(simulator)
        guard verified.fileProtection == Self.held else { throw EasyFailure.failed }
        #endif
    }
}

// Every change goes to the file first and shows here only once it's there;
// a failed save or delete leaves the rules as they were. `revision` moves
// with every change, so an answer worked out before it is thrown away.
@MainActor @Observable final class EasyModeStore {
    private(set) var state: EasyState = .off
    private(set) var revision = 0
    // Why saved rules were turned off without a tap, shown once.
    var notice: String?
    @ObservationIgnored private let file: EasyModeFile
    @ObservationIgnored private let unlocked: () -> Bool

    init(file: EasyModeFile = EasyModeFile(), unlocked: @escaping () -> Bool) {
        self.file = file
        self.unlocked = unlocked
    }

    var choice: EasyChoice? { state.choice }

    // At launch and after an unlock. Rules never outlast the wallet's last
    // card, even when the app quit before checking them.
    func load(hasCards: Bool = true) {
        file.dropInterrupted()
        let next: EasyState
        if !unlocked(), FileManager.default.fileExists(atPath: file.url.path) {
            next = .locked
        } else {
            do {
                next = Self.decode(try file.read())
            } catch EasyFailure.locked {
                next = .locked
            } catch {
                next = .failed
            }
        }
        set(next)
        if !hasCards, choice != nil { try? reset(notice: nil) }
    }

    func turnOn(_ mapping: EasyMapping, today: String) throws {
        let choice = EasyChoice(mapping, saved: today)
        try file.replace(JSONEncoder().encode(choice))
        notice = nil
        set(.on(choice), wrote: true)
    }

    func turnOff() throws {
        try file.remove()
        set(.off, wrote: true)
    }

    // Turned off by a change elsewhere: a wallet replaced or emptied, or
    // rules that no longer fit it. The file goes even when this store hasn't
    // read it yet, so a replaced wallet never loads the old rules.
    func reset(notice: String?) throws {
        let wasOff = state == .off
        try file.remove()
        guard !wasOff else { return }
        set(.off, wrote: true)
        self.notice = notice
    }

    private func set(_ next: EasyState, wrote: Bool = false) {
        guard wrote || next != state else { return }
        state = next
        revision += 1
    }

    static func decode(_ data: Data?) -> EasyState {
        guard let data else { return .off }
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["format"] as? Int == EasyChoice.currentFormat,
              let choice = try? JSONDecoder().decode(EasyChoice.self, from: data),
              !choice.defaultId.isEmpty, Day.date(choice.saved) != nil
        else { return .unreadable }
        if let exception = choice.exception {
            guard !exception.cardId.isEmpty, exception.cardId != choice.defaultId,
                  (1...2).contains(exception.keys.count), Set(exception.keys).count == exception.keys.count
            else { return .unreadable }
        }
        return .on(choice)
    }
}
