import Foundation
import UserNotifications

// The monthly nudge to share the banks' pages again: one notification at a
// time, off until Remind me. The engine picks its morning and words
// (`dealsReminder` in ios/engine/deals-reminder.ts). Only days and a count
// are kept here, never a deal, and nothing is sent anywhere.
enum DealsReminder {
    nonisolated static let id = "deals-reminder"
    private static let hour = 9
    private static let stateKey = "dealsReminder"
    private static let tappedKey = "dealsReminderTapped"

    private struct Planned: Decodable {
        struct Morning: Decodable {
            let id: String
            let on: String // YYYY-MM-DD, at 9:00
            let title: String
            let body: String
        }

        let morning: Morning?
        let stands: Bool
    }

    // After every change to the deals, the switches or Remind me, and each
    // time the app opens. `deals` is nil when there's nothing to remind of:
    // Deals is off, or its file can't be used.
    static func plan(on: Bool, deals: DealsScreen?) async {
        #if DEBUG
        // Made-up deals never move this phone's own reminder.
        if DealsFixture.launched != nil {
            await soon(deals)
            return
        }
        #endif
        let defaults = UserDefaults.standard
        let center = UNUserNotificationCenter.current()
        var tapped = false
        await Notices.logged("dealsReminder", fields: {
            // Taken down first, so an engine that can't answer never leaves one it should have.
            if !on || deals == nil { center.removePendingNotificationRequests(withIdentifiers: [id]) }
            tapped = defaults.bool(forKey: tappedKey)
            let allowed = await CardChanges.allowed()
            var fields = asked(deals)
            fields["on"] = on && allowed
            fields["tapped"] = tapped
            if let saved = defaults.string(forKey: stateKey),
               let state = try? JSONSerialization.jsonObject(with: Data(saved.utf8)) {
                fields["state"] = state
            }
            return fields
        }) { data in
            guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let planned = try? JSONDecoder().decode(Planned.self, from: data)
            else { return false }
            center.removePendingNotificationRequests(withIdentifiers: [id])
            if !planned.stands { center.removeDeliveredNotifications(withIdentifiers: [id]) }
            if let morning = planned.morning {
                guard let day = Day.date(morning.on) else { return false }
                var when = Calendar.current.dateComponents([.year, .month, .day], from: day)
                when.hour = hour
                let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
                do {
                    try await center.add(UNNotificationRequest(identifier: id, content: content(morning), trigger: trigger))
                } catch {
                    return false
                }
            }
            if let state = object["state"] as? [String: Any], let kept = try? JSONSerialization.data(withJSONObject: state) {
                defaults.set(String(decoding: kept, as: UTF8.self), forKey: stateKey)
            } else {
                defaults.removeObject(forKey: stateKey)
            }
            if tapped { defaults.removeObject(forKey: tappedKey) }
            return true
        }
    }

    // A tap answers it, so it isn't one of the ignored.
    static func opened() {
        UserDefaults.standard.set(true, forKey: tappedKey)
        AppModel.shared.go(.deals)
        Task { await AppModel.shared.settleDeals() }
    }

    private static func asked(_ deals: DealsScreen?) -> [String: Any] {
        var fields: [String: Any] = [
            "today": Day.text(.now),
            "hour": Calendar.current.component(.hour, from: .now),
        ]
        if let deals {
            fields["shared"] = deals.updated?.day ?? NSNull()
            fields["banks"] = deals.banks.filter { $0.cards.contains { $0.read != nil } }.map(\.name)
        }
        return fields
    }

    private static func content(_ morning: Planned.Morning) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = morning.title
        content.body = morning.body
        content.sound = .default
        content.threadIdentifier = id
        return content
    }

    #if DEBUG
    private static var soonSet = false

    // `-EarnrateOpen deals:full -EarnrateRemindSoon deals`: the made-up
    // deals' reminder ten seconds out, once a launch.
    private static func soon(_ deals: DealsScreen?) async {
        guard UserDefaults.standard.string(forKey: "EarnrateRemindSoon") == "deals", !soonSet, let deals else { return }
        soonSet = true
        var fields = asked(deals)
        fields["on"] = true
        guard await ReminderSchedule.allow(),
              let data = try? await AppModel.shared.raw("dealsReminder", fields, wallet: false),
              let morning = try? JSONDecoder().decode(Planned.self, from: data).morning
        else { return }
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: 10, repeats: false)
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content(morning), trigger: trigger))
    }
    #endif
}
