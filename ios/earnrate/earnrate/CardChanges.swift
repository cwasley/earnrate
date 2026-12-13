import Foundation
import UserNotifications

// "Your cards changed": after the app takes a new card data release, the
// engine finds what issuers changed on the saved cards in the releases this
// phone hadn't had (`cardNews` in ios/engine/entry.ts), and one notification
// tells of it. Which cards, and since when, is kept here in app storage,
// readable after the first unlock like the store nudges' file, because a
// background refresh usually runs while the phone is locked and the wallet
// file isn't readable then. Nothing about the cards is sent anywhere.
enum CardChanges {
    static let onKey = "cardChangesOn"
    private static let cardsKey = "cardChangesCards"
    private static let category = "changes"

    nonisolated struct Watched: Codable, Equatable {
        let id: String
        let since: String // YYYY-MM-DD
    }

    // On unless turned off in Settings or kept off by the first ask to
    // allow notifications; it never asks by itself.
    static var on: Bool {
        UserDefaults.standard.object(forKey: onKey) as? Bool ?? true
    }

    // Whether the switch has been set, by the person or by that first ask.
    static var chosen: Bool {
        UserDefaults.standard.object(forKey: onKey) != nil
    }

    // Before the first ask to allow notifications: allowing them for
    // another switch mustn't turn this one on with them.
    static func keepOffUnlessChosen() {
        if !chosen { setOn(false) }
    }

    static func setOn(_ on: Bool) {
        UserDefaults.standard.set(on, forKey: onKey)
        OfferWatch.scheduleRefresh()
    }

    static var cards: [Watched] {
        guard let data = UserDefaults.standard.data(forKey: cardsKey) else { return [] }
        return (try? JSONDecoder().decode([Watched].self, from: data)) ?? []
    }

    // While there's anything to tell about, iOS may wake the app for card data.
    static var wantsRefresh: Bool { on && !cards.isEmpty }

    private struct SavedWallet: Decodable {
        struct Card: Decodable {
            let id: String
            let added: String?
        }

        let cards: [Card]
    }

    // The saved cards from the wallet file, each from the day it was saved;
    // one saved before the wallet kept that day counts from the first time
    // it was seen here, so an update never brings a backlog.
    static func remember(wallet: Data?) {
        let saved = wallet.flatMap { try? JSONDecoder().decode(SavedWallet.self, from: $0) }?.cards ?? []
        let known = Dictionary(cards.map { ($0.id, $0.since) }, uniquingKeysWith: { a, _ in a })
        let today = Day.text(.now)
        let next = saved.map { Watched(id: $0.id, since: $0.added ?? known[$0.id] ?? today) }
        guard next != cards else { return }
        UserDefaults.standard.set(try? JSONEncoder().encode(next), forKey: cardsKey)
        OfferWatch.scheduleRefresh()
    }

    // Run once a new release is in use, with the version the phone had.
    static func check(_ engine: Engine, after: String, version: String) async {
        let list = cards
        guard on, !list.isEmpty, await allowed() else { return }
        let fields: [String: Any] = [
            "after": after,
            "cards": list.map { ["id": $0.id, "since": $0.since] },
        ]
        guard let body = try? JSONSerialization.data(withJSONObject: fields),
              let data = try? await engine.call("cardNews", String(decoding: body, as: UTF8.self)),
              let news = try? JSONDecoder().decode(CardNewsResult.self, from: data).news
        else { return }
        let content = UNMutableNotificationContent()
        content.title = news.title
        content.body = news.body
        content.sound = nil
        content.interruptionLevel = .active
        content.threadIdentifier = category
        content.userInfo = ["changes": version]
        await Notices.post(.change, id: "\(category).\(version)", content: content, engine: engine)
    }

    // Only when the phone already lets earnrate notify: allowing is asked
    // where the person turns on reminders, watches an offer or store nudges.
    static func allowed() async -> Bool {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: true
        default: false
        }
    }
}
