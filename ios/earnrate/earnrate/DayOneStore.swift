import Foundation
import Observation

// Day one's record of cards saved from the regular Add cards picker on this
// phone, with the wallet's `added` day at that save: product ids and days
// only. It's what dates a card's setup review (the engine's `setupReviews`)
// and its to-do rows. One protected file, excluded from backups, never in
// the wallet file, its iCloud copy or any request. A damaged or newer file
// reads as no records; a locked one is left alone until the phone unlocks.
nonisolated struct LocalAdd: Codable, Hashable {
    let cardId: String
    let added: String

    var fields: [String: Any] { ["cardId": cardId, "added": added] }
}

@MainActor @Observable final class DayOneStore {
    static let currentFormat = 1

    private struct Saved: Codable {
        let format: Int
        let adds: [LocalAdd]
    }

    private(set) var adds: [LocalAdd] = []
    private(set) var locked = false
    @ObservationIgnored private let file: EasyModeFile
    @ObservationIgnored private let unlocked: () -> Bool

    init(file: EasyModeFile = EasyModeFile(name: "day-one-adds.json"), unlocked: @escaping () -> Bool) {
        self.file = file
        self.unlocked = unlocked
    }

    var fields: [[String: Any]] { adds.map(\.fields) }

    func load() {
        file.dropInterrupted()
        if !unlocked(), FileManager.default.fileExists(atPath: file.url.path) {
            locked = true
            return
        }
        do {
            adds = Self.decode(try file.read())
            locked = false
        } catch EasyFailure.locked {
            locked = true
        } catch {
            adds = []
            locked = false
        }
    }

    // A card just saved from the picker. One record a card: a re-add
    // replaces the old one.
    func record(_ cardId: String, added: String) {
        guard !locked, Day.date(added) != nil else { return }
        save(adds.filter { $0.cardId != cardId } + [LocalAdd(cardId: cardId, added: added)])
    }

    func forget(_ cardId: String) {
        guard !locked, adds.contains(where: { $0.cardId == cardId }) else { return }
        save(adds.filter { $0.cardId != cardId })
    }

    // A replaced or emptied wallet: no record survives it.
    func reset() throws {
        try file.remove()
        adds = []
    }

    // Records for cards held with the same `added` day; any other is stale.
    func reconcile(held: [String: String]) {
        guard !locked else { return }
        let kept = adds.filter { held[$0.cardId] == $0.added }
        if kept != adds { save(kept) }
    }

    private func save(_ next: [LocalAdd]) {
        do {
            if next.isEmpty {
                try file.remove()
            } else {
                try file.replace(JSONEncoder().encode(Saved(format: Self.currentFormat, adds: next)))
            }
            adds = next
        } catch {
            // A failed save leaves the records as they were; reviews only
            // go quiet, never wrong.
        }
    }

    static func decode(_ data: Data?) -> [LocalAdd] {
        guard let data,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["format"] as? Int == currentFormat,
              let saved = try? JSONDecoder().decode(Saved.self, from: data)
        else { return [] }
        return saved.adds.filter { !$0.cardId.isEmpty && Day.date($0.added) != nil }
    }
}
