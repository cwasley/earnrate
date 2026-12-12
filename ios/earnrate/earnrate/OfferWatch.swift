import BackgroundTasks
import Foundation
import UserNotifications

// "Tell me when this offer goes up": the watched cards are kept in this
// phone's app storage, never in the wallet file the site and the CLI share,
// and never sent anywhere. When the app takes a new card data release, the
// engine compares each watched offer with the last look (`offerNews` in
// ios/engine/entry.ts) and the news is posted as a local notification.
// While anything is watched, iOS may also wake the app to check for card
// data (the same request as in the foreground, carrying nothing about the
// person). Saved cards' changes ride on the same refresh (CardChanges).
enum OfferWatch {
    static let refreshTask = "dev.earnrate.app.card-data"
    private static let key = "watchedOffers"
    private static let prefix = "offer."

    static var watched: [WatchedOffer] {
        guard let data = UserDefaults.standard.data(forKey: key) else { return [] }
        return (try? JSONDecoder().decode([WatchedOffer].self, from: data)) ?? []
    }

    static func isWatching(_ id: String) -> Bool {
        watched.contains { $0.id == id }
    }

    static func save(_ list: [WatchedOffer]) {
        UserDefaults.standard.set(try? JSONEncoder().encode(list), forKey: key)
        scheduleRefresh()
    }

    static func add(_ offer: WatchedOffer) {
        save(watched.filter { $0.id != offer.id } + [offer])
    }

    static func remove(_ id: String) {
        save(watched.filter { $0.id != id })
    }

    // Each watched offer against the card data `engine` now runs on: the
    // news posted, and the watches kept as the engine returns them, so the
    // same offer is never told twice.
    static func check(_ engine: Engine) async {
        let list = watched
        guard !list.isEmpty,
              let body = try? JSONEncoder().encode(["watched": list]),
              let data = try? await engine.call("offerNews", String(decoding: body, as: UTF8.self)),
              let result = try? JSONDecoder().decode(OfferNews.self, from: data)
        else { return }
        // A watch removed while this ran stays removed.
        let still = Set(watched.map(\.id))
        save(result.watched.filter { still.contains($0.id) })
        await post(result.news, engine: engine)
    }

    static func post(_ news: [OfferNews.News], engine: Engine? = nil) async {
        for item in news {
            let content = UNMutableNotificationContent()
            content.title = item.title
            content.body = item.body
            content.sound = .default
            content.threadIdentifier = item.cardId
            content.userInfo = ["offer": item.cardId]
            await Notices.post(.offer, id: prefix + item.cardId, content: content, engine: engine)
        }
    }

    // A refresh some hours out while any offer is watched, saved cards
    // may change (CardChanges) or announcements are on; none otherwise. iOS
    // decides when, or whether, it runs.
    static func scheduleRefresh() {
        let scheduler = BGTaskScheduler.shared
        guard !watched.isEmpty || CardChanges.wantsRefresh || Announcements.on else {
            scheduler.cancel(taskRequestWithIdentifier: refreshTask)
            return
        }
        let request = BGAppRefreshTaskRequest(identifier: refreshTask)
        request.earliestBeginDate = Date.now.addingTimeInterval(12 * 60 * 60)
        try? scheduler.submit(request)
    }
}
