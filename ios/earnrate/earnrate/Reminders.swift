import UIKit
import UserNotifications

// Reminders before the to-do's deadlines, as notifications scheduled on
// this phone: the engine picks the items and the mornings (`reminders` in
// ios/engine/entry.ts), and nothing is sent anywhere. Off until the person
// turns them on, and the phone asks to allow notifications only then.
enum ReminderSchedule {
    private static let prefix = "reminder."
    private static let hour = 9
    // Each reminder's id and when its morning was set to arrive, and the
    // ids already past that time. The engine sets a reminder whose morning has passed
    // for today, so without these one opened before 9 each morning arrived
    // again every day until its deadline.
    private static let scheduledKey = "reminderTimes"
    private static let sentKey = "remindersSent"

    private static var center: UNUserNotificationCenter { .current() }

    static func allow() async -> Bool {
        let permission: NotificationOffers.Permission
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: permission = .undecided
        case .denied: permission = .denied
        default: permission = .allowed
        }
        return await permission.resolve {
            (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
        }
    }

    static func storeAlertsAllowed() async -> Bool {
        await center.notificationSettings().authorizationStatus == .authorized
    }

    static func denied() async -> Bool {
        await center.notificationSettings().authorizationStatus == .denied
    }

    // The reminders already arrived, by id, for the engine to leave out;
    // every one scheduled before is taken down, to be set again.
    static func arrived(now: Date = .now) async -> [String] {
        await clear(now: now)
        let today = Day.text(now)
        // An item's id ends with its deadline; past ones are forgotten.
        let sent = (UserDefaults.standard.stringArray(forKey: sentKey) ?? []).filter { String($0.suffix(10)) >= today }
        UserDefaults.standard.set(sent, forKey: sentKey)
        return sent
    }

    // One notification each morning, in place of every one scheduled
    // before: several reminders due that morning arrive as one.
    static func replace(with mornings: [Reminders.Morning], now: Date = .now) async {
        await clear(now: now)
        let calendar = Calendar.current
        var scheduled: [String: Double] = [:]
        var booked: [(id: String, day: String)] = []
        for morning in mornings {
            guard let day = Day.date(morning.on) else { continue }
            var when = calendar.dateComponents([.year, .month, .day], from: day)
            when.hour = hour
            guard let fires = calendar.date(from: when), fires > now else { continue }
            let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: prefix + morning.id, content: content(morning), trigger: trigger))
            for item in morning.items { scheduled[item] = fires.timeIntervalSince1970 }
            booked.append((prefix + morning.id, morning.on))
        }
        UserDefaults.standard.set(scheduled, forKey: scheduledKey)
        await Notices.book(mornings: booked)
        #if DEBUG
        // `-EarnrateRemindSoon YES`: the first morning again, ten seconds
        // out, to see one arrive; `digest` the first with several
        // reminders; `renewal` the first annual-fee one; `trip` the trip's;
        // `setup` the first with a Day one setup review.
        let soon = UserDefaults.standard.string(forKey: "EarnrateRemindSoon")
        let pick = switch soon {
        case "renewal": mornings.first { $0.opens == .keep }
        case "trip": mornings.first { $0.items.contains { $0.hasPrefix("trip-") } }
        case "setup": mornings.first { $0.items.contains { $0.hasPrefix("enroll-") } }
        case "digest": mornings.first { $0.items.count > 1 }
        case "YES": mornings.first
        default: Reminders.Morning?.none
        }
        if let pick {
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 10, repeats: false)
            try? await center.add(UNNotificationRequest(identifier: prefix + "soon", content: content(pick), trigger: trigger))
        }
        #endif
    }

    private static func content(_ morning: Reminders.Morning) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = morning.title
        if let card = morning.card { content.subtitle = card }
        content.body = morning.body
        content.sound = .default
        content.threadIdentifier = morning.cardId ?? "reminders"
        content.userInfo = [
            "cardId": morning.cardId ?? "",
            "focus": morning.focus?.rawValue ?? "",
            "opens": morning.opens.rawValue,
        ]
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
// reminder opens the card's settings (an annual fee's, its page at whether
// the fee is worth it), a tapped nudge the store's answer (its I used it,
// the record sheet there or a place in Watch purchases), a tapped card
// change What changed, a tapped announcement its card or page, and a tapped
// deals reminder the sheet to update them.
// Store nudges start watching here, at every launch, so an arrival that
// launched the app in the background reaches them; so does the Watch link,
// for an ask from the Watch.
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        PreviewFeatures.forgetRetired()
        PreviewFeatures.use(CardData.featureOff())
        #if DEBUG || EARNRATE_PREVIEW
        LocalPerformance.shared.start()
        #endif
        StoreNudges.shared.launch()
        WatchSender.shared.start()
        return true
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
        #if DEBUG
        // Tells `yarn ios:sim news` the announcement is on screen.
        if notification.request.identifier == "newsSoon" {
            try? Data().write(to: URL.cachesDirectory.appending(path: "news-soon-shown"))
        }
        #endif
    }

    // Not the async form: its completion handler runs on a background
    // thread when the method returns, and UIKit's handler for a tap that
    // opens the app must be called on the main thread, or the app crashes.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let info = response.notification.request.content.userInfo
        let place = info["nudge"] as? String
        let mute = response.actionIdentifier == StoreNudges.muteAction
        let category = response.notification.request.content.categoryIdentifier
        let use = NudgeUse.asked(info, category: category, action: response.actionIdentifier)
        let changes = info["changes"] != nil
        let applePay = info["applePay"] != nil
        let watchPurchases = response.notification.request.identifier == Notices.watchPurchasesID
        let deals = response.notification.request.identifier == DealsReminder.id
        let offer = info["offer"] as? String
        let news = info["news"] as? [String: String]
        let cardId = info["cardId"] as? String
        let focus = info["focus"] as? String
        let keep = info["opens"] as? String == Reminders.Opens.keep.rawValue
        let todo = info["opens"] as? String == Reminders.Opens.todo.rawValue
        let trip = info["opens"] as? String == Reminders.Opens.trip.rawValue
        let dayOne = info["opens"] as? String == Reminders.Opens.dayOne.rawValue
        DispatchQueue.main.async {
            if let place {
                if mute {
                    StoreNudges.shared.setMuted(place, true)
                } else if let use {
                    StoreNudges.shared.used(use.delivery, place: place, opens: category == NudgeUse.open)
                } else {
                    AppModel.shared.go(.watched(place))
                }
            } else if changes {
                AppModel.shared.go(.changes)
            } else if watchPurchases {
                AppModel.shared.go(.watchPurchases)
            } else if deals {
                DealsReminder.opened()
            } else if applePay {
                AppModel.shared.go(.purchases)
            } else if let offer {
                AppModel.shared.go(.offer(offer))
            } else if let news {
                Announcements.open(news)
            } else if trip {
                AppModel.shared.go(.trip)
            } else if let cardId, dayOne, !cardId.isEmpty {
                AppModel.shared.go(.dayOne(cardId))
            } else if todo {
                AppModel.shared.go(.todo)
            } else if let cardId, keep {
                AppModel.shared.go(.keep(cardId))
            } else if let cardId {
                AppModel.shared.go(.settings(cardId, focus.flatMap(SettingsFocus.init(rawValue:))))
            }
            completionHandler()
        }
    }
}
