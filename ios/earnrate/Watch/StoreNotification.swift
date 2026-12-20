import UserNotifications

// A store nudge the phone posted and iOS forwarded here. Its I used it
// (foreground) opens this app with the nudge's delivery and card; Mute
// here and the queued I used it run on the phone. A tap on the body, or
// any other action, only opens the app: nothing is ever recorded from one.
// The system draws the notification as it is: no custom long look.
final class StoreNotification: NSObject, UNUserNotificationCenterDelegate {
    static let shared = StoreNotification()

    func start() {
        UNUserNotificationCenter.current().delegate = self
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let asked = NudgeUse.asked(response.notification.request.content.userInfo,
                                   category: response.notification.request.content.categoryIdentifier,
                                   action: response.actionIdentifier)
        Task { @MainActor in
            if let asked, WatchReceiver.shared.recheck()?.nudgeUsedOff != true {
                WatchReceiver.shared.used = asked
            }
            completionHandler()
        }
    }
}
