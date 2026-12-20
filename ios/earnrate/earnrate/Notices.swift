import Foundation
import UserNotifications

// The daily limit on earnrate's notifications, across reminders, card
// changes, offer watches, store nudges, Apple Pay notes and announcements. The engine
// decides (`notice` in ios/engine/entry.ts); its log is kept here in app
// storage, readable after the first unlock, since a background refresh or
// an arrival usually comes while the phone is locked. Nothing is sent
// anywhere.
enum Notices {
    enum Kind: String {
        case nudge // a store nudge: dropped past the limit
        case change // "Your cards changed": waits past the limit
        case offer // an offer watch: waits past the limit
        case question // an Apple Pay question about a purchase: always goes
        case note // an Apple Pay better-card note: dropped past the limit
    }

    enum Send: Equatable {
        case now
        case wait(DateComponents)
        case drop
    }

    private static let key = "noticeLog"
    // A waiting notification arrives at this hour of its day, after the
    // reminders' 9 o'clock.
    private static let waitHour = 10
    // One decision at a time: each reads the log and writes it back across
    // an engine call, and two at once would each see room for one more.
    private static var last: Task<Void, Never>?

    // Whether to post now, at a later day's morning, or not at all. `id` is
    // the notification's identifier, so a waiting one posted again replaces
    // it. With no engine to ask, it goes now. `still` is checked in line,
    // as the log is about to be saved: false drops it, uncounted. `submit`
    // posts one that goes now right after that check, in line too: the log
    // is saved only when it returns true.
    static func ask(_ kind: Kind, id: String? = nil, engine: Engine? = nil, still: (@MainActor () -> Bool)? = nil, submit: (@MainActor () async -> Bool)? = nil) async -> Send {
        await serially {
            if let still, !still() { return .drop }
            var fields: [String: Any] = ["today": Day.text(.now), "kind": kind.rawValue]
            if let id { fields["id"] = id }
            var settled: Send?
            var use: (@MainActor (Data) async -> Bool)?
            if still != nil || submit != nil {
                use = { data in
                    let send = await settle(decision(data), still: still, submit: submit)
                    settled = send
                    return send != .drop
                }
            }
            let data = await call("notice", fields, engine: engine, use: use)
            if let settled { return settled }
            return await settle(decision(data), still: still, submit: submit)
        }
    }

    private static func decision(_ data: Data?) -> Send {
        guard let data, let result = try? JSONDecoder().decode(Decision.self, from: data)
        else { return .now }
        switch result.send {
        case "drop":
            return .drop
        case "wait":
            guard let on = result.on, let day = Day.date(on) else { return .drop }
            var when = Calendar.current.dateComponents([.year, .month, .day], from: day)
            when.hour = waitHour
            return .wait(when)
        default:
            return .now
        }
    }

    // The last look and the post, with no wait between them.
    static func settle(_ send: Send, still: (@MainActor () -> Bool)?, submit: (@MainActor () async -> Bool)?) async -> Send {
        if let still, !still() { return .drop }
        guard send == .now, let submit else { return send }
        return await submit() ? .now : .drop
    }

    // The log as saved, read in line with every decision: reminders leave
    // a setup morning out of a day it would push past the limit.
    static func savedLog() async -> Any? {
        let saved = await serially { UserDefaults.standard.string(forKey: key) }
        return saved.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) }
    }

    // The reminder mornings now set, each holding its place on its day.
    static func book(mornings: [(id: String, day: String)]) async {
        await serially {
            let fields: [String: Any] = [
                "today": Day.text(.now),
                "mornings": mornings.map { ["id": $0.id, "day": $0.day] },
            ]
            _ = await call("noticeMornings", fields, engine: nil)
        }
    }

    // An engine call that takes the log and returns it changed (announcement
    // mornings), in line with every other decision. `fields` is read in
    // line too (nil: no call); `use` gets the answer first; the log is saved
    // only after it, and only when it returns true.
    static func logged(_ name: String, engine: Engine? = nil, fields: @escaping @MainActor () async -> [String: Any]?, use: @escaping @MainActor (Data) async -> Bool) async {
        await serially {
            guard let fields = await fields() else { return }
            _ = await call(name, fields, engine: engine, use: use)
        }
    }

    // Posts `content` as the limit allows.
    static func post(_ kind: Kind, id: String, content: UNMutableNotificationContent, engine: Engine? = nil) async {
        let trigger: UNNotificationTrigger?
        switch await ask(kind, id: id, engine: engine) {
        case .drop:
            return
        case .now:
            trigger = nil
        case .wait(let when):
            trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
        }
        try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
    }

    nonisolated static let watchPurchasesID = "watch-purchases"

    static func watchPurchasesBody(_ count: Int) -> String {
        count == 1 ? "A purchase from your Watch needs a look." : "\(count) purchases from your Watch need a look."
    }

    static func watchPurchases(count: @escaping @MainActor () -> Int, engine: Engine) async {
        let center = UNUserNotificationCenter.current()
        let status = await center.notificationSettings().authorizationStatus
        guard status == .authorized || status == .provisional else { return }
        _ = await ask(.question, id: watchPurchasesID, engine: engine, submit: {
            let waiting = count()
            guard waiting > 0 else { return false }
            let content = UNMutableNotificationContent()
            content.title = "earnrate"
            content.body = watchPurchasesBody(waiting)
            center.removeDeliveredNotifications(withIdentifiers: [watchPurchasesID])
            let request = UNNotificationRequest(identifier: watchPurchasesID, content: content, trigger: nil)
            do {
                try await center.add(request)
                return true
            } catch {
                return false
            }
        })
    }

    static func clearWatchPurchases() {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [watchPurchasesID])
    }

    private struct Decision: Decodable {
        let send: String
        let on: String?
    }

    private static func serially<T: Sendable>(_ work: @escaping @MainActor () async -> T) async -> T {
        let before = last
        let task = Task {
            await before?.value
            return await work()
        }
        last = Task { _ = await task.value }
        return await task.value
    }

    // The log goes in and comes back changed; it's saved only once the
    // engine answers.
    private static func call(_ name: String, _ fields: [String: Any], engine: Engine?, use: (@MainActor (Data) async -> Bool)? = nil) async -> Data? {
        var fields = fields
        let defaults = UserDefaults.standard
        if let saved = defaults.string(forKey: key),
           let log = try? JSONSerialization.jsonObject(with: Data(saved.utf8)) {
            fields["log"] = log
        }
        let data: Data?
        if let engine {
            guard let body = try? JSONSerialization.data(withJSONObject: fields) else { return nil }
            data = try? await engine.call(name, String(decoding: body, as: UTF8.self))
        } else {
            data = try? await AppModel.shared.raw(name, fields, wallet: false)
        }
        guard let data else { return nil }
        if let use, !(await use(data)) { return data }
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let log = object["log"],
              let logData = try? JSONSerialization.data(withJSONObject: log)
        else { return data }
        defaults.set(String(decoding: logData, as: UTF8.self), forKey: key)
        return data
    }
}
