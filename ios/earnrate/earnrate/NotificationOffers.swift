import Foundation

struct NotificationOffers {
    enum Kind: String, Codable, CaseIterable {
        case store, deadlines, changes, news
    }

    enum Placement: Equatable {
        case store, changes, news
        case todo(String)
        case dayOne(String, String)

        var kind: Kind {
            switch self {
            case .store: .store
            case .changes: .changes
            case .news: .news
            case .todo, .dayOne: .deadlines
            }
        }
    }

    struct History: Codable, Equatable {
        var activeDays: Set<String> = []
        var walletDays: Set<String> = []
        var answers: Set<String> = []
        var gotValue = false
        var shown: [Kind: Date] = [:]
        var offerDays: Set<String> = []
        var retired: Set<Kind> = []
        var pendingSettings: Kind?
    }

    enum Permission {
        case allowed, denied, undecided

        func resolve(request: () async -> Bool) async -> Bool {
            switch self {
            case .allowed: true
            case .denied: false
            case .undecided: await request()
            }
        }
    }

    private(set) var history: History
    private(set) var foregrounded = false
    private var placement: Placement?
    private var placementDay: String?

    init(history: History = History()) {
        self.history = history
    }

    static func migrateCardChanges(_ defaults: UserDefaults, opened: Bool, allowed: Bool) {
        let key = "cardChangesMigrated"
        guard !defaults.bool(forKey: key) else { return }
        if opened, allowed, defaults.object(forKey: "cardChangesOn") == nil {
            defaults.set(true, forKey: "cardChangesOn")
        }
        defaults.set(true, forKey: key)
    }

    static func priorChoices(_ defaults: UserDefaults) -> Set<Kind> {
        let switches: [Kind: String] = [
            .store: "storeNudgesOn",
            .deadlines: "remindersOn",
            .changes: "cardChangesOn",
            .news: "announcementsOn",
        ]
        var blocked = Set(switches.compactMap { kind, key in
            defaults.object(forKey: key) == nil ? nil : kind
        })
        if defaults.bool(forKey: "storeNudgesOfferDismissed") { blocked.insert(.store) }
        if defaults.bool(forKey: "reminderOfferAnswered") { blocked.insert(.deadlines) }
        if defaults.bool(forKey: "newsOfferAnswered") { blocked.insert(.news) }
        return blocked
    }

    mutating func foreground(hasCards: Bool, now: Date, calendar: Calendar) {
        foregrounded = true
        let day = Self.day(now, calendar)
        if history.activeDays.count < 5 { history.activeDays.insert(day) }
        if hasCards, history.walletDays.count < 3 { history.walletDays.insert(day) }
    }

    mutating func background() {
        foregrounded = false
        placement = nil
    }

    mutating func openAnswer(_ title: String) {
        guard foregrounded, !history.gotValue else { return }
        let words = title.split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return }
        history.answers.insert(words.joined(separator: " ").lowercased())
        if history.answers.count >= 3 { completeValue() }
    }

    mutating func completeValue() {
        history.gotValue = true
        history.answers.removeAll()
    }

    func isShowing(_ candidate: Placement, blocked: Set<Kind>, now: Date, calendar: Calendar) -> Bool {
        return foregrounded && placement == candidate && placementDay == Self.day(now, calendar)
            && !blocked.contains(candidate.kind) && !history.retired.contains(candidate.kind)
    }

    func canShow(_ candidate: Placement, blocked: Set<Kind>, now: Date, calendar: Calendar) -> Bool {
        if isShowing(candidate, blocked: blocked, now: now, calendar: calendar) { return true }
        let kind = candidate.kind
        guard foregrounded, placement == nil, !history.offerDays.contains(Self.day(now, calendar)),
              !history.retired.contains(kind), !blocked.contains(kind)
        else { return false }
        switch kind {
        case .store, .deadlines:
            return true
        case .changes, .news:
            let enoughDays = kind == .changes ? history.walletDays.count >= 3 : history.activeDays.count >= 5
            guard enoughDays, history.gotValue else { return false }
            guard let latest = history.shown.filter({ $0.key != kind }).values.max() else { return true }
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: latest), to: calendar.startOfDay(for: now)).day ?? 0
            return days >= 7
        }
    }

    @discardableResult
    mutating func show(_ candidate: Placement, blocked: Set<Kind> = [], now: Date, calendar: Calendar) -> Bool {
        guard placement == nil, canShow(candidate, blocked: blocked, now: now, calendar: calendar) else { return false }
        placement = candidate
        let day = Self.day(now, calendar)
        placementDay = day
        if history.shown[candidate.kind] == nil { history.shown[candidate.kind] = now }
        history.offerDays.insert(day)
        return true
    }

    mutating func awaitSettings(_ kind: Kind) {
        history.pendingSettings = kind
    }

    mutating func takePendingSettings(allowed: Bool) -> Kind? {
        defer { history.pendingSettings = nil }
        return allowed ? history.pendingSettings : nil
    }

    mutating func retire(_ kind: Kind) {
        if history.pendingSettings == kind { history.pendingSettings = nil }
        history.retired.insert(kind)
    }

    private static func day(_ date: Date, _ calendar: Calendar) -> String {
        let day = calendar.dateComponents([.era, .year, .month, .day], from: date)
        return "\(day.era ?? 0)-\(day.year ?? 0)-\(day.month ?? 0)-\(day.day ?? 0)"
    }
}

#if canImport(UIKit)
import SwiftUI
import UIKit

struct NotificationOfferRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var pending = false
    @State private var denied = false
    let placement: NotificationOffers.Placement
    var openStoreSetup: (() -> Void)?

    private var title: LocalizedStringKey {
        switch placement.kind {
        case .store: "Store alerts"
        case .deadlines: "Deadlines and credit setup"
        case .changes: "When my cards change"
        case .news: "Big card news"
        }
    }

    private var line: LocalizedStringKey {
        switch placement {
        case .store: "See which card to use as you walk in."
        case .todo: "Get a reminder before this is due."
        case .dayOne: "Get a reminder to set up your credits."
        case .changes: "A heads-up when a rate, fee or credit changes."
        case .news: "New cards and rare limited-time offers."
        }
    }

    private var yes: LocalizedStringKey {
        switch placement.kind {
        case .store: "See how it works"
        case .deadlines: "Remind me"
        case .changes: "Turn on"
        case .news: "Tell me"
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if placement.kind != .deadlines {
                Image(systemName: placement.kind == .changes ? "creditcard" : "bell.badge.fill")
                    .font(.title3)
                    .foregroundStyle(Color.onAccent)
                    .frame(width: 40, height: 40)
                    .background(Color("AccentColor"), in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text(line)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 12) { buttons }
                        .fixedSize(horizontal: true, vertical: false)
                    VStack(alignment: .leading, spacing: 8) { buttons }
                }
                .padding(.top, 6)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 6)
    }

    @ViewBuilder private var buttons: some View {
        Button(action: accept) {
            Text(denied && model.notificationsDenied ? "Open Settings" : yes)
                .frame(minHeight: 26)
        }
        .buttonStyle(AccentButtonStyle())
        .disabled(pending)
        Button("Not now") { model.retireNotificationOffer(placement.kind) }
            .font(.subheadline.weight(.semibold))
            .frame(minHeight: 44)
            .buttonStyle(.borderless)
            .disabled(pending)
    }

    private func accept() {
        if let openStoreSetup {
            openStoreSetup()
        } else if denied && model.notificationsDenied {
            if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
                model.awaitNotificationSettings(placement.kind)
                openURL(url)
            }
        } else if !pending {
            pending = true
            Task {
                await model.acceptNotificationOffer(placement.kind)
                denied = model.notificationsDenied
                pending = false
            }
        }
    }
}

private struct NotificationOfferAnchor: ViewModifier {
    @Environment(AppModel.self) private var model
    @State private var visible = false
    let placement: NotificationOffers.Placement?
    let current: Bool

    func body(content: Content) -> some View {
        let candidate = visible && current ? placement : nil
        let ready = candidate.map { model.canShowNotificationOffer($0) } ?? false
        content
            .onScrollVisibilityChange(threshold: 0.25) { visible = $0 }
            .task(id: ready ? candidate : nil) {
                guard let candidate, ready, !Task.isCancelled else { return }
                model.showNotificationOffer(candidate)
            }
    }
}

extension View {
    func offerAnchor(_ placement: NotificationOffers.Placement?, current: Bool) -> some View {
        modifier(NotificationOfferAnchor(placement: placement, current: current))
    }
}
#endif
