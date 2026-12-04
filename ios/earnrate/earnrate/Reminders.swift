import UIKit
import UserNotifications

// Reminders before the to-do's deadlines, as notifications scheduled on
// this phone: the engine picks the items and the mornings (`reminders` in
// ios/engine/entry.ts), and nothing is sent anywhere. Off until the person
// turns them on, and the phone asks to allow notifications only then.
enum ReminderSchedule {
    private static let prefix = "reminder."
    private static let hour = 9
    // Each reminder's id and when it was set to arrive, and the ids already
    // past that time. The engine sets a reminder whose morning has passed
    // for today, so without these one opened before 9 each morning arrived
    // again every day until its deadline.
    private static let scheduledKey = "reminderTimes"
    private static let sentKey = "remindersSent"

    private static var center: UNUserNotificationCenter { .current() }

    static func allow() async -> Bool {
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined:
            return (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        case .denied:
            return false
        default:
            return true
        }
    }

    static func denied() async -> Bool {
        await center.notificationSettings().authorizationStatus == .denied
    }

    // In place of every reminder scheduled before: an item that's done or
    // gone from the to-do loses its reminder.
    static func replace(with items: [Reminders.Item], now: Date = .now) async {
        await clear(now: now)
        let defaults = UserDefaults.standard
        let current = Set(items.map(\.id))
        let sent = Set(defaults.stringArray(forKey: sentKey) ?? []).intersection(current)
        defaults.set(Array(sent), forKey: sentKey)
        let calendar = Calendar.current
        var scheduled: [String: Double] = [:]
        for item in items where !sent.contains(item.id) {
            guard let day = Day.date(item.remindOn) else { continue }
            var when = calendar.dateComponents([.year, .month, .day], from: day)
            when.hour = hour
            guard let fires = calendar.date(from: when), fires > now else { continue }
            let content = content(item)
            content.threadIdentifier = item.cardId
            let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: prefix + item.id, content: content, trigger: trigger))
            scheduled[item.id] = fires.timeIntervalSince1970
        }
        defaults.set(scheduled, forKey: scheduledKey)
        #if DEBUG
        // `-EarnrateRemindSoon YES`: the first reminder again, ten seconds
        // out, to see one arrive; `-EarnrateRemindSoon renewal` the first
        // annual-fee one.
        let soon = defaults.string(forKey: "EarnrateRemindSoon")
        let pick = soon == "renewal" ? items.first { $0.opens == .keep } : soon == "YES" ? items.first : nil
        if let item = pick {
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 10, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: prefix + "soon", content: content(item), trigger: trigger))
        }
        #endif
    }

    private static func content(_ item: Reminders.Item) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = item.title
        content.subtitle = item.card
        content.body = item.body
        content.sound = .default
        content.userInfo = ["cardId": item.cardId, "focus": item.focus?.rawValue ?? "", "opens": item.opens.rawValue]
        return content
    }

    static func clear(now: Date = .now) async {
        let defaults = UserDefaults.standard
        let times = defaults.dictionary(forKey: scheduledKey) as? [String: Double] ?? [:]
        let arrived = times.filter { $0.value <= now.timeIntervalSince1970 }.keys
        if !arrived.isEmpty {
            defaults.set(Array(Set(defaults.stringArray(forKey: sentKey) ?? []).union(arrived)), forKey: sentKey)
        }
        defaults.removeObject(forKey: scheduledKey)
        let ids = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
        center.removePendingNotificationRequests(withIdentifiers: ids)
    }
}

// Shows a reminder or store nudge that arrives with the app open; a tapped
// reminder opens the card's settings (an annual fee's, its Keep or
// replace), a tapped nudge the store's answer, and a tapped card change
// What changed.
// Store nudges start watching here, at every launch, so an arrival that
// launched the app in the background reaches them.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        StoreNudges.shared.launch()
        return true
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    // Not the async form: its completion handler runs on a background
    // thread when the method returns, and UIKit's handler for a tap that
    // opens the app must be called on the main thread, or the app crashes.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let place = info["nudge"] as? String
        let mute = response.actionIdentifier == StoreNudges.muteAction
        let changes = info["changes"] != nil
        let applePay = info["applePay"] != nil
        let offer = info["offer"] as? String
        let cardId = info["cardId"] as? String
        let focus = info["focus"] as? String
        let keep = info["opens"] as? String == Reminders.Opens.keep.rawValue
        DispatchQueue.main.async {
            if let place {
                if mute {
                    StoreNudges.shared.setMuted(place, true)
                } else {
                    AppModel.shared.go(.watched(place))
                }
            } else if changes {
                AppModel.shared.go(.changes)
            } else if applePay {
                AppModel.shared.go(.purchases)
            } else if let offer {
                AppModel.shared.go(.card(offer))
            } else if let cardId, keep {
                AppModel.shared.go(.keep(cardId))
            } else if let cardId {
                AppModel.shared.go(.settings(cardId, focus.flatMap(SettingsFocus.init(rawValue:))))
            }
            completionHandler()
        }
    }
}
