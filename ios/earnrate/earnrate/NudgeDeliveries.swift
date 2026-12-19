import Foundation

// What a store nudge with I used it was posted for, kept in the nudges'
// file (readable after first unlock, as an arrival can come while locked):
// the place, the store and card the stop named by earnrate's ids, and how
// its I used it was taken. A Watch purchase sent with its id books only at
// that store with that card (the engine's `WatchDelivery`); one that
// reached the phone without an amount waits in Watch purchases.
nonisolated struct NudgeDelivery: Codable, Equatable, Identifiable {
    let id: String
    let place: String
    let query: String
    let kind: String?
    let merchantId: String
    let cardId: String
    let day: String
    let at: Date
    // nil until I used it is taken: `phone` (its amount opened there),
    // `queued` (waiting in Watch purchases) or `settled` (recorded or
    // discarded from there). Read as a string so a later value never makes
    // the file unreadable.
    var use: String?
    var usedAt: Date?

    static let phone = "phone"
    static let queued = "queued"
    static let settled = "settled"

    var waiting: Bool { use == Self.queued }
}

// Where an answer opened from a nudge's I used it records: the card it
// named, paid when I used it was tapped.
nonisolated struct NudgeRecord: Hashable {
    let delivery: String
    let cardId: String
    let paid: Date
}

nonisolated enum NudgeDeliveries {
    // A Watch's purchase retries for 7 days; one waiting for an amount
    // stays 30, as the Watch inbox's details do.
    static let kept: TimeInterval = 7 * 24 * 60 * 60
    static let waitKept: TimeInterval = 30 * 24 * 60 * 60
    static let most = 100

    static func tidy(_ list: [NudgeDelivery], now: Date) -> [NudgeDelivery] {
        let current = list.filter { now.timeIntervalSince($0.at) < ($0.waiting ? waitKept : kept) }
        return Array(current.suffix(most))
    }

    // The identity the engine books against: only for one whose I used it
    // hasn't gone another way (opened on the phone, or waiting there).
    static func bookable(_ list: [NudgeDelivery], _ id: String) -> [String: String]? {
        guard let found = list.first(where: { $0.id == id }), found.use == nil else { return nil }
        return ["merchantId": found.merchantId, "cardId": found.cardId, "day": found.day]
    }

    // I used it taken once: `how` is phone or queued. A second tap, or one
    // for a delivery this phone no longer has, changes nothing.
    static func take(_ list: inout [NudgeDelivery], _ id: String, how: String, now: Date) -> NudgeDelivery? {
        guard let i = list.firstIndex(where: { $0.id == id }), list[i].use == nil else { return nil }
        list[i].use = how
        list[i].usedAt = now
        return list[i]
    }

    // Recorded or discarded from Watch purchases.
    static func settle(_ list: inout [NudgeDelivery], _ id: String) -> Bool {
        guard let i = list.firstIndex(where: { $0.id == id }), list[i].waiting else { return false }
        list[i].use = NudgeDelivery.settled
        return true
    }

    // Newest first.
    static func waiting(_ list: [NudgeDelivery]) -> [NudgeDelivery] {
        list.filter(\.waiting).sorted { ($0.usedAt ?? $0.at) > ($1.usedAt ?? $1.at) }
    }

    // The stop's identity (`nudgeStop`'s), as the engine gave it.
    static func identity(_ stop: [String: Any]) -> (merchantId: String, cardId: String)? {
        guard let identity = stop["identity"] as? [String: Any],
              let merchant = identity["merchantId"] as? String, !merchant.isEmpty,
              let card = identity["cardId"] as? String, !card.isEmpty
        else { return nil }
        return (merchant, card)
    }
}
