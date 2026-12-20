import Foundation

// A purchase entered on the Watch, as it goes to the phone in a queued
// user info transfer (WCSession's `transferUserInfo`): the engine's
// `WatchPurchaseEvent` in ios/engine/watch-purchase.ts, as JSON. The Watch
// sends it again under the same event id until the phone answers, so the
// phone takes each event once.
nonisolated struct WatchPurchase: Codable, Equatable {
    // Raise with WATCH_PURCHASE_FORMAT when an older phone would misread one.
    static let format = 1
    static let key = "purchase"

    enum Amount: String, Codable {
        case exact, estimate
    }

    let format: Int
    let pairing: String
    let generation: Int
    let event: String
    let delivery: String?
    let token: String
    let cardId: String
    let instant: Int64 // ms
    let day: String
    let zone: String
    let cents: Int
    let amount: Amount

    enum Problem: Error, Equatable {
        case unreadable
        case newer
    }

    var valid: Bool {
        (1...64).contains(pairing.count) && generation >= 0 && (1...100).contains(event.count)
            && (delivery.map { (1...100).contains($0.count) } ?? true)
            && (1...200).contains(token.count) && (1...200).contains(cardId.count)
            && instant >= 0 && WatchSnapshot.civilDay(day) != nil && TimeZone(identifier: zone) != nil
            && cents > 0 && Int64(cents) <= 9_007_199_254_740_991
    }

    var userInfo: [String: Any]? {
        guard let data = try? WatchMessages.encoder.encode(self) else { return nil }
        return [Self.key: data]
    }

    static func decode(_ data: Data) throws -> WatchPurchase {
        try WatchMessages.decode(data, format: format, valid: \WatchPurchase.valid)
    }

    // A purchase the person entered now, for the row's token and the card
    // the row showed: paid today in this zone. An estimate's cents are the
    // row's ticket. Nil when it couldn't be sent as is.
    static func entered(
        pairing: String, token: String, generation: Int, cardId: String, event: String, delivery: String? = nil,
        cents: Int, amount: Amount, now: Date, zone: TimeZone
    ) -> WatchPurchase? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = calendar.dateComponents([.year, .month, .day], from: now)
        guard let year = parts.year, let month = parts.month, let day = parts.day else { return nil }
        let purchase = WatchPurchase(
            format: format, pairing: pairing, generation: generation, event: event, delivery: delivery, token: token,
            cardId: cardId, instant: Int64((now.timeIntervalSince1970 * 1000).rounded(.down)),
            day: String(format: "%04d-%02d-%02d", year, month, day), zone: zone.identifier, cents: cents, amount: amount
        )
        return purchase.valid ? purchase : nil
    }
}

// The Watch's ask to drop a purchase it sent. The phone answers with the
// purchase's state: canceled, or recorded when it was already booked (its
// Undo is on the phone).
nonisolated struct WatchPurchaseCancel: Codable, Equatable {
    static let format = 1
    static let key = "cancel"

    let format: Int
    let pairing: String
    let event: String

    init(pairing: String, event: String) {
        format = Self.format
        self.pairing = pairing
        self.event = event
    }

    var valid: Bool { (1...64).contains(pairing.count) && (1...100).contains(event.count) }

    var userInfo: [String: Any]? {
        guard let data = try? WatchMessages.encoder.encode(self) else { return nil }
        return [Self.key: data]
    }

    static func decode(_ data: Data) throws -> WatchPurchaseCancel {
        try WatchMessages.decode(data, format: format, valid: \WatchPurchaseCancel.valid)
    }
}

// The phone's answer about one purchase: `pending` once it's written
// where the phone keeps it (the receipt), then each outcome. `step` grows
// with every answer about the event, so one that arrives late is ignored,
// and nothing follows rejected or canceled.
nonisolated struct WatchReceipt: Codable, Equatable {
    static let format = 1
    static let key = "receipt"

    enum State: String, Codable {
        case pending // kept on the phone; nothing counted yet
        case review // waiting on the phone for the person
        case recorded
        case rejected
        case canceled
        case expired // never booked without the person; on the phone to enter or discard

        var final: Bool { self == .rejected || self == .canceled }
    }

    let format: Int
    let pairing: String
    let event: String
    let step: Int
    let state: State

    init(pairing: String, event: String, step: Int, state: State) {
        format = Self.format
        self.pairing = pairing
        self.event = event
        self.step = step
        self.state = state
    }

    var valid: Bool { (1...64).contains(pairing.count) && (1...100).contains(event.count) && step > 0 }

    var userInfo: [String: Any]? {
        guard let data = try? WatchMessages.encoder.encode(self) else { return nil }
        return [Self.key: data]
    }

    static func decode(_ data: Data) throws -> WatchReceipt {
        try WatchMessages.decode(data, format: format, valid: \WatchReceipt.valid)
    }
}

nonisolated enum WatchMessages {
    static var encoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return encoder
    }

    private struct Format: Decodable { let format: Int }

    static func decode<T: Decodable>(_ data: Data, format current: Int, valid: KeyPath<T, Bool>) throws -> T {
        guard let format = try? JSONDecoder().decode(Format.self, from: data) else {
            throw WatchPurchase.Problem.unreadable
        }
        if format.format > current { throw WatchPurchase.Problem.newer }
        guard format.format == current, let value = try? JSONDecoder().decode(T.self, from: data), value[keyPath: valid] else {
            throw WatchPurchase.Problem.unreadable
        }
        return value
    }

    // The event a transfer carries, read leniently, so a purchase or a
    // cancel still in WCSession's queue isn't handed over again.
    static func event(_ userInfo: [String: Any]) -> String? {
        struct Event: Decodable { let event: String }
        for key in [WatchPurchase.key, WatchPurchaseCancel.key] {
            if let data = userInfo[key] as? Data, let event = try? JSONDecoder().decode(Event.self, from: data) {
                return key + ":" + event.event
            }
        }
        return nil
    }
}
