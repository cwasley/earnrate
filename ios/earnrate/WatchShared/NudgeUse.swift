import Foundation

// A store nudge's I used it. The phone registers the categories and posts
// the nudge; iOS may forward it to the Watch. A foreground action runs on
// the device it's tapped on and a background one on the phone, so the
// phone picks the category as it posts: `open` where the tap can open an
// amount (this phone, or a Watch with the app), `queue` where it can't (a
// Watch without the app), which keeps it on the phone with no amount. The
// action comes first, so a Watch's Double Tap takes it and never Mute here;
// it never records by itself either way.
nonisolated enum NudgeUse {
    static let open = "storeNudge.use"
    static let queue = "storeNudge.queue"
    static let action = "use"
    // userInfo keys beside the place's (`nudge`): the delivery the phone
    // kept for this nudge, the card it named and the store's id, never the
    // place's name.
    static let deliveryKey = "delivery"
    static let cardKey = "card"
    static let storeKey = "store"

    static func category(paired: Bool, watchApp: Bool) -> String {
        paired && !watchApp ? queue : open
    }

    struct Asked: Equatable {
        let delivery: String
        let cardId: String
        var store: String? = nil
    }

    // The I used it a tap on `action` asked for, from a nudge posted with
    // one; nil for any other tap, the body's included.
    static func asked(_ userInfo: [AnyHashable: Any], category: String, action: String) -> Asked? {
        guard action == Self.action, category == open || category == queue,
              let delivery = userInfo[deliveryKey] as? String, (1...100).contains(delivery.count),
              let card = userInfo[cardKey] as? String, (1...200).contains(card.count)
        else { return nil }
        let store = (userInfo[storeKey] as? String).flatMap { (1...200).contains($0.count) ? $0 : nil }
        return Asked(delivery: delivery, cardId: card, store: store)
    }
}

// The Watch's word that it took a nudge's I used it but couldn't open an
// amount for it: the phone keeps it in Watch purchases to enter one.
nonisolated struct WatchNudgeUsed: Codable, Equatable {
    static let format = 1
    static let key = "nudgeUsed"

    let format: Int
    let delivery: String

    init(delivery: String) {
        format = Self.format
        self.delivery = delivery
    }

    var valid: Bool { (1...100).contains(delivery.count) }

    var userInfo: [String: Any]? {
        guard valid, let data = try? WatchMessages.encoder.encode(self) else { return nil }
        return [Self.key: data]
    }

    static func decode(_ userInfo: [String: Any]) -> WatchNudgeUsed? {
        guard let data = userInfo[key] as? Data else { return nil }
        return try? WatchMessages.decode(data, format: format, valid: \WatchNudgeUsed.valid)
    }
}
