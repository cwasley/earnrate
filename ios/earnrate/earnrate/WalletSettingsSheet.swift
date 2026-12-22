import SwiftUI
import UIKit

// Notifications, store nudges, memberships and point values: most people never
// change them, so they live behind the gear.
struct WalletSettingsSheet: View {
    // Opens the deals sheet once this one has closed.
    let updateDeals: () -> Void
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var size
    @State private var settings: WalletSettings?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var refusal: String?
    @State private var explainingNudges = false
    @State private var settingUpNudges = false
    @State private var path: [Page] = []
    @State private var detent = PresentationDetent.medium
    @State private var watchWaiting = 0
    private static let icloudAnchor = "icloud"

    // Counted in `model.savingCredits` from the tap, so the score under the
    // sheet asks once it's saved.
    private func save(_ edit: [String: Any]) {
        model.savingCredits += 1
        Task {
            refusal = await model.editSettings(edit)
            model.savingCredits -= 1
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            ScrollViewReader { proxy in
            Form {
                if let settings {
                    Section {
                        NavigationLink(value: Page.spending) {
                            SpendingSettingRow(row: settings.spending)
                        }
                        .navigationLinkIndicatorVisibility(.hidden)
                    }
                    .surfaceRows()
                    // With notifications off in the Settings app, all three
                    // show off, can't be tapped and keep the person's choices
                    // for when they're back; the one line under them says
                    // why. A tap there would ask, be refused and save off.
                    Section {
                        SwiftUI.Toggle(isOn: Binding(get: { model.remindersOn && model.notificationsAllowed }, set: { on in
                            Task { await model.setReminders(on) }
                        })) {
                            NotifyLabel(title: settings.reminders.label, line: settings.reminders.short)
                        }
                        .disabled(model.notificationsDenied)
                        SwiftUI.Toggle(isOn: Binding(get: { model.cardChangesOn && model.notificationsAllowed }, set: { on in
                            Task { await model.setCardChanges(on) }
                        })) {
                            NotifyLabel(title: settings.cardChanges.label, line: settings.cardChanges.short)
                        }
                        .disabled(model.notificationsDenied)
                        SwiftUI.Toggle(isOn: Binding(get: { model.announcementsOn }, set: { on in
                            Task { await model.setAnnouncements(on) }
                        })) {
                            NotifyLabel(title: settings.announcements.label, line: settings.announcements.short)
                        }
                        .disabled(model.notificationsDenied && !model.announcementsOn)
                        if let deals = model.dealsHome, !deals.banks.isEmpty, deals.updated != nil || model.dealsRemind {
                            SwiftUI.Toggle(isOn: Binding(get: { model.dealsRemind && model.notificationsAllowed }, set: { on in
                                Task { await model.setDealsReminder(on) }
                            })) {
                                NotifyLabel(title: "Deals", line: "Once a month, when it's time to update.")
                            }
                            .disabled(model.notificationsDenied)
                        }
                        if model.notificationsDenied {
                            Text(settings.reminders.denied)
                                .foregroundStyle(Color.caution)
                            Button(settings.reminders.openSettings) {
                                if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                            }
                        }
                    } header: {
                        Text(settings.notify.title).foregroundStyle(Color.inkSecondary)
                    } footer: {
                        SettingFooter(privacy: settings.notify.privacy, more: [settings.reminders.footer, settings.cardChanges.footer, settings.announcements.footer])
                    }
                    .surfaceRows()
                    if let nudges = model.home?.nudges {
                        StoreNudgesSection(text: nudges, explaining: $explainingNudges, settingUp: $settingUpNudges)
                            .surfaceRows()
                    }
                    DealsSettings(update: updateDeals)
                    if let applePay = model.home?.applePay {
                        Section {
                            RowLinkTo(title: applePay.title) { ApplePaySetupView(text: applePay) }
                        }
                        .surfaceRows()
                    }
                    if WatchBooking.shown {
                        Section {
                            NavigationLink(value: Page.watchPurchases) {
                                WatchPurchasesRow(count: watchWaiting)
                            }
                            .navigationLinkIndicatorVisibility(.hidden)
                        }
                        .surfaceRows()
                    }
                    Section {
                        MembershipControls(toggles: settings.toggles, menus: settings.menus, refusal: $refusal)
                        if !settings.otherToggles.isEmpty || !settings.otherMenus.isEmpty {
                            DisclosureGroup(settings.othersTitle) {
                                MembershipControls(toggles: settings.otherToggles, menus: settings.otherMenus, refusal: $refusal)
                            }
                        }
                    } header: {
                        Text(settings.membershipsTitle).foregroundStyle(Color.inkSecondary)
                    } footer: {
                        Text(settings.membershipsLead).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    if let points = settings.points {
                        Section {
                            if let transfer = points.transfer {
                                SwiftUI.Toggle(transfer.label, isOn: Binding(get: { transfer.on }, set: { on in
                                    save(["transfer": on])
                                }))
                            }
                            ForEach(points.values) { value in
                                PointValueRow(value: value, points: points) { cents in
                                    save(["pointValue": ["id": value.id, "cents": orNull(cents)]])
                                }
                            }
                        } header: {
                            Text(points.title).foregroundStyle(Color.inkSecondary)
                        } footer: {
                            Text(points.range).foregroundStyle(Color.inkSecondary)
                        }
                        .surfaceRows()
                    }
                    Section {
                        SwiftUI.Toggle(isOn: Binding(get: { model.walletCopyOn }, set: { next in
                            Task { await model.setWalletCopy(next) }
                        })) {
                            NotifyLabel(title: settings.icloud.label, line: settings.icloud.short)
                        }
                    } footer: {
                        Text(settings.icloud.footer).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .id(Self.icloudAnchor)
                } else if let failure {
                    Section {
                        Button(model.home?.failed.retry ?? "") {
                            self.failure = nil
                            attempt += 1
                        }
                    } header: {
                        Label(model.home?.failed.settings ?? "", systemImage: "exclamationmark.triangle").foregroundStyle(Color.inkSecondary)
                    } footer: {
                        Text(failure).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                }
                #if DEBUG || EARNRATE_PREVIEW
                Section {
                    NavigationLink("Performance report", value: Page.performance)
                }
                .surfaceRows()
                #endif
                Section {
                    if let outside = model.home?.outside {
                        RowLinkTo(title: outside.row) { OutsideAppView(text: outside) }
                    }
                    RowLinkTo(title: "About earnrate") { AboutView() }
                } footer: {
                    #if EARNRATE_PREVIEW
                    Text(verbatim: PreviewFeatures.label).foregroundStyle(Color.inkSecondary)
                    #endif
                }
                .surfaceRows()
            }
            #if DEBUG
            .task {
                guard DealsFixture.launched?.screen == "settings" else { return }
                detent = .large
                try? await Task.sleep(for: .seconds(4))
                proxy.scrollTo(DealsSettings.anchor, anchor: .center)
            }
            .task {
                guard let detail = model.screenshotDetail, detail == "icloud" || detail.hasPrefix("store-alerts") else { return }
                detent = .large
                while settings == nil || (detail != "icloud" && model.home?.nudges == nil) {
                    try? await Task.sleep(for: .milliseconds(300))
                    if Task.isCancelled { return }
                }
                try? await Task.sleep(for: .seconds(1))
                if detail == "icloud" {
                    proxy.scrollTo(Self.icloudAnchor, anchor: .center)
                } else if size.isAccessibilitySize, ["store-alerts-on", "store-alerts-active", "store-alerts-precise"].contains(detail) {
                    proxy.scrollTo(ShoppingSection.anchor, anchor: .top)
                } else {
                    proxy.scrollTo(StoreNudgesSection.anchor, anchor: .top)
                }
            }
            #endif
            }
            #if DEBUG
            // `-EarnrateOpen settings:apple-pay` opens Log Apple Pay
            // purchases (`settings:apple-pay-status` at its end).
            .task {
                guard let detail = model.screenshotDetail else { return }
                if detail == "performance" {
                    detent = .large
                    path = [.performance]
                }
                if detail.hasPrefix("apple-pay") {
                    detent = .large
                    while settings == nil {
                        try? await Task.sleep(for: .milliseconds(300))
                        if Task.isCancelled { return }
                    }
                    path = [.applePay]
                }
                // `settings:watch-purchases` (`-end`) opens Watch purchases
                // from fixtures, with `-EarnrateWatchBooking YES`.
                if detail.hasPrefix("watch-purchases"), WatchBooking.shown {
                    detent = .large
                    while settings == nil {
                        try? await Task.sleep(for: .milliseconds(300))
                        if Task.isCancelled { return }
                    }
                    path = [.watchPurchases]
                }
                // `settings:news` and `settings:notify-off` open at full
                // height, `settings:news-on` and `settings:news-off` then turn
                // announcements on or off as the switch does.
                if detail.hasPrefix("news") || detail == "notify-off" {
                    detent = .large
                    while settings == nil {
                        try? await Task.sleep(for: .milliseconds(300))
                        if Task.isCancelled { return }
                    }
                    try? await Task.sleep(for: .seconds(1))
                    if detail == "news-on" { await model.setAnnouncements(true) }
                    if detail == "news-off" { await model.setAnnouncements(false) }
                }
            }
            #endif
            .listSectionSpacing(24)
            .canvasList()
            .navigationTitle(model.walletHome.settings)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose { dismiss() }
            }
            .task(id: "\(model.revision)|\(attempt)") {
                await model.checkNotifications()
                do {
                    settings = try await model.walletSettings()
                    failure = nil
                } catch {
                    settings = nil
                    failure = error.localizedDescription
                }
                await StoreNudges.shared.refreshAccess()
            }
            .onChange(of: WatchBooking.shown) { _, shown in
                if !shown { path.removeAll { $0 == .watchPurchases } }
            }
            // Again on the way back from Watch purchases: its review and the
            // nudges' I used it waiting there.
            .task(id: path) {
                guard WatchBooking.shown, path.isEmpty, let waiting = try? await model.watchReview() else { return }
                StoreNudges.shared.reloadDeliveries()
                watchWaiting = waiting.count + NudgeDeliveries.waiting(StoreNudges.shared.deliveries).count
            }
            // Watch purchases, when a nudge's I used it waits there.
            .task {
                guard model.openWatchPurchases else { return }
                model.openWatchPurchases = false
                guard WatchBooking.shown else { return }
                detent = .large
                while settings == nil && failure == nil {
                    try? await Task.sleep(for: .milliseconds(300))
                    if Task.isCancelled { return }
                }
                if WatchBooking.shown { path = [.watchPurchases] }
            }
            // Back from the Settings app with the sheet still open.
            .onChange(of: scenePhase) { _, phase in
                guard phase == .active else { return }
                Task {
                    await model.checkNotifications()
                    await StoreNudges.shared.refreshAccess()
                }
            }
            .navigationDestination(for: Page.self) { page in
                switch page {
                case .spending: MySpendingView()
                case .applePay:
                    if let applePay = model.home?.applePay { ApplePaySetupView(text: applePay) }
                case .watchPurchases: WatchPurchasesView()
                #if DEBUG || EARNRATE_PREVIEW
                case .performance:
                    #if DEBUG
                    PerformanceReportView(fixture: model.screenshotDetail == "performance")
                    #else
                    PerformanceReportView(fixture: false)
                    #endif
                #endif
                }
            }
            #if DEBUG
            // `-EarnrateOpen my-spending`: pushed a moment after the rows are
            // on screen.
            .task {
                guard model.screenshotSpending else { return }
                model.screenshotSpending = false
                detent = .large
                while settings == nil {
                    try? await Task.sleep(for: .milliseconds(300))
                    if Task.isCancelled { return }
                }
                try? await Task.sleep(for: .seconds(1))
                path = [.spending]
            }
            #endif
            .refusalAlert($refusal)
            .closedFromOutside($explainingNudges)
            .sheet(isPresented: $explainingNudges) {
                if let nudges = model.home?.nudges {
                    NudgeExplainer(text: nudges, startInSettings: {
                        settingUpNudges = true
                        Task { await StoreNudges.shared.turnOn() }
                    }) {}
                }
            }
        }
        .presentationDetents([.medium, .large], selection: $detent)
        // Solid at every height: over the deck, glass let card colors show through the footnotes.
        .presentationBackground(Color.canvas)
    }
}

// The saved deals, or the first time's sheet, and deleting them all.
private struct DealsSettings: View {
    static let anchor = "deals"

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let update: () -> Void

    var body: some View {
        if let trouble = model.dealsTrouble {
            Section { DealsTroubleRow(line: trouble, inSettings: true) }
                .surfaceRows()
                .id(Self.anchor)
        } else if let home = model.dealsHome, !home.banks.isEmpty {
            Section {
                Button { open(home) } label: {
                    HStack(spacing: 8) {
                        DealsCountRow(count: home.count, font: .body)
                        RowChevron()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                if model.deals.state == .kept { DeleteDealsButton() }
            }
            .surfaceRows()
            .id(Self.anchor)
        }
    }

    private func open(_ home: DealsScreen) {
        if home.updated == nil { update() } else { model.walletPath.append(.deals()) }
        dismiss()
    }
}

// A notification switch's name, and what it's for under it.
private struct NotifyLabel: View {
    let title: String
    let line: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
            Text(line)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
        }
    }
}

private enum Page: Hashable {
    case spending
    case applePay // only from `-EarnrateOpen settings:apple-pay`; the row is a link
    case watchPurchases
    #if DEBUG || EARNRATE_PREVIEW
    case performance
    #endif
}

// "My spending" with "Typical" or "$2,340/mo" beside it, under it at the
// accessibility sizes.
private struct SpendingSettingRow: View {
    let row: WalletSettings.SpendingRow
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(spacing: 8) {
            FeatureBadge(feature: .mySpending)
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title)
                    Text(row.value).foregroundStyle(Color.inkSecondary)
                }
            } else {
                Text(row.title)
                Spacer(minLength: 8)
                Text(row.value).foregroundStyle(Color.inkSecondary)
            }
            if size.isAccessibilitySize { Spacer(minLength: 0) }
            RowChevron()
        }
        .accessibilityElement(children: .combine)
    }
}

private struct PointValueRow: View {
    let value: WalletSettings.Points.Value
    let points: WalletSettings.Points
    let save: (Double?) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Stepper(value: Binding(get: { value.cents }, set: { save(($0 * 10).rounded() / 10) }), in: points.min...points.max, step: points.step) {
                HStack {
                    Text(value.name)
                    Spacer()
                    Text(value.text)
                        .monospacedDigit()
                        .foregroundStyle(Color.inkSecondary)
                        .accessibilityHidden(true)
                }
            }
            .accessibilityValue(value.text)
            if value.own {
                Button(value.reset) { save(nil) }
                    .font(.footnote)
                    .buttonStyle(.borderless)
            }
        }
    }
}

// A setting's footer: what it does in a line, then where it's worked out,
// led by an (i) when there's more to say.
struct SettingFooter: View {
    var line: String? = nil
    let privacy: String
    var more: [String] = []

    init(line: String? = nil, privacy: String, more: String?) {
        self.init(line: line, privacy: privacy, more: more.map { [$0] } ?? [])
    }

    init(line: String? = nil, privacy: String, more: [String] = []) {
        self.line = line
        self.privacy = privacy
        self.more = more
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let line {
                Text(line).foregroundStyle(Color.inkSecondary)
            }
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                if !more.isEmpty {
                    InfoButton(lines: more, label: privacy)
                        .font(.footnote)
                }
                Text(privacy)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
    }
}
