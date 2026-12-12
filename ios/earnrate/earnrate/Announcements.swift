import UIKit
import UserNotifications

// "News from earnrate": the `news` list in the card data's version file,
// posted as local notifications at 9 am. The engine picks which and on what
// morning (`newsMornings` in ios/engine/news.ts) from that list, the saved
// card ids CardChanges keeps and the notice log, so an announcement counts
// toward the daily limit and gives its morning up to a reminder. Its records
// are kept here, readable after the first unlock, since a background refresh
// usually runs while the phone is locked. Off until the person turns it on
// in Settings; nothing about it is sent anywhere.
enum Announcements {
    static let onKey = "announcementsOn"
    static let prefix = "news."
    private static let hour = 9
    private static var stateFile: URL { URL.applicationSupportDirectory.appending(path: "news-state.json") }

    // Off unless the person turned it on.
    static var on: Bool {
        UserDefaults.standard.object(forKey: onKey) as? Bool ?? false
    }

    // Off takes back every announcement still to arrive.
    static func setOn(_ on: Bool) async {
        UserDefaults.standard.set(on, forKey: onKey)
        OfferWatch.scheduleRefresh()
        if !on { await removePending() }
    }

    nonisolated struct Morning: Decodable {
        let id: String
        let on: String // YYYY-MM-DD, at 9:00
        let title: String
        let body: String
        let card: String?
        let url: String?
    }

    private struct Planned: Decodable {
        let mornings: [Morning]
    }

    // Sets the announcement mornings again. Run after each look for card
    // data (a 304 or no new release included), after the reminders are set,
    // and when the switch changes. Before the phone's first unlock since it
    // started, the records can't be read, and planning then would book
    // everything already sent again: it waits for a later run. The records
    // are read inside the notice line, so each plan starts from the last.
    static func plan(engine: Engine? = nil, now: Date = .now) async {
        await Notices.logged("newsMornings", engine: engine, fields: {
            let news: Any
            let state: Any?
            switch CardData.stored(CardData.storedNews) {
            case .locked: return nil
            case .none: news = [Any]()
            case .data(let data): news = (try? JSONSerialization.jsonObject(with: data)) ?? [Any]()
            }
            switch CardData.stored(stateFile) {
            case .locked: return nil
            case .none:
                // No record yet: one can't be told from an unreadable one while locked.
                guard UIApplication.shared.isProtectedDataAvailable else { return nil }
                state = nil
            case .data(let data): state = try? JSONSerialization.jsonObject(with: data)
            }
            let allowed = await CardChanges.allowed()
            var fields: [String: Any] = [
                "news": news,
                "today": Day.text(now),
                "hour": Calendar.current.component(.hour, from: now),
                "cards": CardChanges.cards.map(\.id),
                "on": on && allowed,
            ]
            if let state { fields["state"] = state }
            return fields
        }) { data in
            guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let state = object["state"],
                  let stateData = try? JSONSerialization.data(withJSONObject: state),
                  let planned = try? JSONDecoder().decode(Planned.self, from: data)
            else { return false }
            await replace(with: planned.mornings, now: now)
            CardData.keep(stateData, at: stateFile)
            return true
        }
    }

    // The mornings set, in place of every announcement set before.
    private static func replace(with mornings: [Morning], now: Date) async {
        await removePending()
        let center = UNUserNotificationCenter.current()
        let calendar = Calendar.current
        for morning in mornings {
            guard let day = Day.date(morning.on) else { continue }
            var when = calendar.dateComponents([.year, .month, .day], from: day)
            when.hour = hour
            guard let fires = calendar.date(from: when), fires > now else { continue }
            let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: morning.id, content: content(morning), trigger: trigger))
        }
        #if DEBUG
        // `-EarnrateNewsSoon YES`: the first morning again, ten seconds out,
        // once a launch, to see one arrive (`yarn ios:sim news`). Its id is
        // outside `prefix`, so planning again doesn't take it back.
        if UserDefaults.standard.bool(forKey: "EarnrateNewsSoon"), !soonSet, let first = mornings.first {
            soonSet = true
            center.removeDeliveredNotifications(withIdentifiers: [soon])
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 10, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: soon, content: content(first), trigger: trigger))
        }
        #endif
    }

    #if DEBUG
    static let soon = "newsSoon"
    private static var soonSet = false
    #endif

    private static func content(_ morning: Morning) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = morning.title
        content.body = morning.body
        content.sound = .default
        content.threadIdentifier = "news"
        content.userInfo = ["news": ["card": morning.card ?? "", "url": morning.url ?? ""]]
        return content
    }

    private static func removePending() async {
        let center = UNUserNotificationCenter.current()
        let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }

    // A tapped announcement: its card's page, or that card's page on
    // earnrate.dev while this phone's card data doesn't have it; or its page.
    static func open(_ news: [String: String]) {
        guard let url = news["url"].flatMap(URL.init(string:)) else { return }
        if let card = news["card"], !card.isEmpty {
            AppModel.shared.go(.newsCard(card, url))
        } else {
            AppModel.shared.go(.web(url))
        }
    }
}
