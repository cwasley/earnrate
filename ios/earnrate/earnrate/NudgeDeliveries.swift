import Foundation

// What a store nudge with I used it was posted for, kept in its own file
// (`NudgeDeliveryFile`): the place, the store and card the stop named by
// earnrate's ids, and how its I used it was taken. A Watch purchase sent with its id books only at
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
    // nil until I used it is taken: `queued` (waiting in Watch purchases,
    // also while a tap on the phone opens its sheet), `phone` (the sheet
    // opened), `settled` (recorded or
    // discarded from there) or `watch` (a Watch purchase carrying it was
    // checked, by `event`). Read as a string so a later value never makes
    // the file unreadable.
    var use: String?
    var usedAt: Date?
    var event: String?

    static let phone = "phone"
    static let queued = "queued"
    static let settled = "settled"
    static let watch = "watch"

    var waiting: Bool { use == Self.queued }

    // Untaken, or taken by this Watch purchase (checked again after a write
    // that failed).
    func open(to event: String) -> Bool {
        use == nil || (use == Self.watch && self.event == event)
    }
}

// Where an answer opened from a nudge's I used it records: the card it
// named, paid when I used it was tapped.
nonisolated struct NudgeRecord: Hashable {
    let delivery: String
    let cardId: String
    let paid: Date
    // Opened from Watch purchases' Enter amount, not the nudge itself.
    var fromReview = false
}

nonisolated enum NudgeDeliveries {
    // A Watch's purchase retries for 7 days; one waiting for an amount
    // stays 30, as the Watch inbox's details do.
    static let kept: TimeInterval = 7 * 24 * 60 * 60
    static let waitKept: TimeInterval = 30 * 24 * 60 * 60
    static let most = 100

    static func tidy(_ list: [NudgeDelivery], now: Date) -> [NudgeDelivery] {
        let current = list.filter { isCurrent($0, now: now) }
        return Array(current.suffix(most))
    }

    private static func isCurrent(_ delivery: NudgeDelivery, now: Date) -> Bool {
        now.timeIntervalSince(delivery.at) < (delivery.waiting ? waitKept : kept)
    }

    // The identity the engine books `event` against: only for one whose I
    // used it hasn't gone another way (opened on the phone, waiting there,
    // or another Watch purchase).
    static func bookable(_ list: [NudgeDelivery], _ id: String, event: String) -> [String: String]? {
        guard let found = list.first(where: { $0.id == id }), found.open(to: event) else { return nil }
        return ["merchantId": found.merchantId, "cardId": found.cardId, "day": found.day]
    }

    // What the engine's `watchPurchase` is told of it: the identity, "used"
    // when its I used it went another way (so confirming never counts the
    // purchase too), or nil when this phone no longer has it.
    static func checked(_ list: [NudgeDelivery], _ id: String, event: String) -> Any? {
        if let identity = bookable(list, id, event: event) { return identity }
        return list.contains(where: { $0.id == id }) ? used : nil
    }

    static let used = "used"

    // A Watch purchase carrying it was checked: taken by that event, so the
    // phone never opens a second sheet for the same visit. False when it
    // went another way first.
    static func watched(_ list: inout [NudgeDelivery], _ id: String, event: String, now: Date) -> Bool {
        guard let i = list.firstIndex(where: { $0.id == id }), list[i].open(to: event) else { return false }
        if list[i].use == nil {
            list[i].use = NudgeDelivery.watch
            list[i].event = event
            list[i].usedAt = now
        }
        return true
    }

    // I used it taken once: `how` is phone or queued. A second tap, or one
    // for a delivery this phone no longer has, changes nothing.
    static func take(_ list: inout [NudgeDelivery], _ id: String, how: String, now: Date) -> NudgeDelivery? {
        guard let i = list.firstIndex(where: { $0.id == id }), list[i].use == nil else { return nil }
        list[i].use = how
        list[i].usedAt = now
        return list[i]
    }

    // The record sheet opened for one taken on the phone or waiting there:
    // it's the phone's from then on. False for any other.
    static func opened(_ list: inout [NudgeDelivery], _ id: String) -> NudgeDelivery? {
        guard let i = list.firstIndex(where: { $0.id == id }), list[i].waiting else { return nil }
        let queued = list[i]
        list[i].use = NudgeDelivery.phone
        return queued
    }

    // Recorded from its sheet, or discarded from Watch purchases.
    static func settle(_ list: inout [NudgeDelivery], _ id: String) -> Bool {
        guard let i = list.firstIndex(where: { $0.id == id }),
              list[i].waiting || list[i].use == NudgeDelivery.phone
        else { return false }
        list[i].use = NudgeDelivery.settled
        return true
    }

    // The open sheet can put back its own queued copy after the file forgets it at seven days.
    static func requeue(_ list: inout [NudgeDelivery], _ queued: NudgeDelivery, now: Date) -> Bool {
        guard queued.waiting, isCurrent(queued, now: now) else { return false }
        if let i = list.firstIndex(where: { $0.id == queued.id }) {
            guard list[i].use == NudgeDelivery.phone || list[i].use == NudgeDelivery.settled else { return false }
            list[i].use = NudgeDelivery.queued
        } else {
            guard now.timeIntervalSince(queued.at) >= kept else { return false }
            list.insert(queued, at: list.firstIndex { $0.at > queued.at } ?? list.endIndex)
        }
        return true
    }

    // When its purchase was paid: when I used it was taken, unless that fell
    // on another day than the visit (a Watch's hand-off that reached the
    // phone late), and then when the nudge was posted.
    static func paid(_ delivery: NudgeDelivery, zone: TimeZone = .current) -> Date {
        guard let used = delivery.usedAt else { return delivery.at }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let c = calendar.dateComponents([.year, .month, .day], from: used)
        let day = String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
        return day == delivery.day ? used : delivery.at
    }

    // Newest first.
    static func waiting(_ list: [NudgeDelivery], now: Date = .now) -> [NudgeDelivery] {
        list.filter { $0.waiting && isCurrent($0, now: now) }
            .sorted { ($0.usedAt ?? $0.at) > ($1.usedAt ?? $1.at) }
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

// Where and when the person was at a store, so out of backups and never in
// the nudges' file. Readable after the first unlock, not only while
// unlocked: a nudge is posted on arrival, usually with the phone locked,
// and its delivery must be saved before it posts.
nonisolated struct NudgeDeliveryFile {
    static let format = 1
    let url: URL

    static var shared: NudgeDeliveryFile {
        NudgeDeliveryFile(url: URL.applicationSupportDirectory.appending(path: "nudge-deliveries.json"))
    }

    private struct Saved: Codable {
        var format: Int
        var deliveries: [NudgeDelivery]
    }

    // None yet, or a damaged file, reads as empty; nil while it can't be
    // read (before the first unlock) or a later app wrote it, and then
    // nothing is written over it.
    func read(now: Date = .now) -> [NudgeDelivery]? {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch CocoaError.fileReadNoSuchFile {
            return []
        } catch {
            return nil
        }
        struct Format: Decodable { let format: Int }
        if let format = try? JSONDecoder().decode(Format.self, from: data), format.format > Self.format { return nil }
        let list = (try? JSONDecoder().decode(Saved.self, from: data))?.deliveries ?? []
        let current = NudgeDeliveries.tidy(list, now: now)
        if current != list { _ = write(current) }
        return current
    }

    func write(_ list: [NudgeDelivery]) -> Bool {
        guard let data = try? JSONEncoder().encode(Saved(format: Self.format, deliveries: list)) else { return false }
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            #if os(iOS)
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            #else
            try data.write(to: url, options: .atomic)
            #endif
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            var excluded = url
            try excluded.setResourceValues(values)
            return true
        } catch {
            return false
        }
    }
}
