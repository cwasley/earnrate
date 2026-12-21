import SwiftUI
import UIKit

struct NudgeExplainer: View {
    @Environment(\.dismiss) private var dismiss
    let text: NudgeText
    var mode: StoreNudges.Mode? = nil
    var startInSettings: (() -> Void)? = nil
    let turnedOn: () -> Void
    @State private var began = false

    var body: some View {
        let explainer = text.explainer
        let nudges = StoreNudges.shared
        NavigationStack {
            VStack(spacing: 0) {
                ScrollView {
                    VStack(spacing: 22) {
                        Image(systemName: "bell.badge.fill")
                            .font(.system(size: 44, weight: .semibold))
                            .foregroundStyle(Color.onAccent)
                            .frame(width: 92, height: 92)
                            .background(Color("AccentColor"), in: Circle())
                            .padding(.top, 10)
                            .accessibilityHidden(true)
                        Text(explainer.title)
                            .font(.largeTitle.bold())
                            .multilineTextAlignment(.center)
                            .accessibilityAddTraits(.isHeader)
                        Text("Get a heads-up when another card earns more.")
                            .font(.title3)
                            .multilineTextAlignment(.center)
                        if began {
                            NudgeSetupStatus(text: text) { start(recovering: true) }
                                .plate(cornerRadius: 22)
                        } else {
                            VStack(alignment: .leading, spacing: 14) {
                                point("Uses notifications and Always location.", symbol: "bell.badge.fill")
                                point("Location goes only to Apple Maps.", symbol: "location.fill")
                            }
                            .plate(cornerRadius: 22)
                        }
                    }
                    .padding(.horizontal, 24)
                    .padding(.bottom, 24)
                    .frame(maxWidth: .infinity)
                    .foregroundStyle(Color.primary)
                }
                if !began {
                    Button {
                        if let startInSettings {
                            startInSettings()
                            dismiss()
                        } else {
                            began = true
                            start()
                        }
                    } label: {
                        Text("Continue")
                            .font(.headline)
                            .foregroundStyle(Color.onAccent)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(nudges.setupPending)
                    .padding(.horizontal, 24)
                    .padding(.bottom, 16)
                }
            }
            .background { CardBackdrop(arts: []) }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                        .labelStyle(.iconOnly)
                        .disabled(nudges.setupPending)
                }
            }
        }
        .interactiveDismissDisabled(nudges.setupPending)
        .tint(Color("AccentColor"))
    }

    private func start(recovering: Bool = false) {
        let nudges = StoreNudges.shared
        Task {
            if await nudges.turnOn(mode: mode, recovering: recovering) {
                turnedOn()
                dismiss()
            }
        }
    }

    private func point(_ text: String, symbol: String) -> some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: symbol)
                .foregroundStyle(.tint)
                .frame(width: 26)
        }
        .font(.subheadline)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct NudgeSetupStatus: View {
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @State private var openingSettings = false
    let text: NudgeText
    let retry: () -> Void

    var body: some View {
        let nudges = StoreNudges.shared
        Group {
            if nudges.setupPending {
                ProgressView("Setting up Store alerts…")
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
            } else if let issue = nudges.setupIssue {
                StoreNudgesSection.Problem(text: message(issue), button: text.denied.open) {
                    if let url = URL(string: UIApplication.openSettingsURLString) {
                        openingSettings = true
                        openURL(url) { opened in
                            if !opened { openingSettings = false }
                        }
                    }
                }
            }
        }
        .onChange(of: scenePhase) { _, phase in
            guard phase == .active else { return }
            if openingSettings {
                openingSettings = false
                retry()
            } else if case .permissions? = nudges.setupIssue {
                Task { await nudges.refreshAccess() }
            }
        }
        .onChange(of: nudges.access) { _, access in
            guard access == .always, let issue = nudges.setupIssue, issue != .notifications else { return }
            retry()
        }
    }

    private func message(_ issue: StoreNudges.SetupIssue) -> String {
        switch issue {
        case .notifications: "Store alerts need notifications."
        case .always: "Store alerts need Always location."
        case .precise: "Store alerts need Precise Location."
        case .permissions: "Check Store alerts permissions."
        }
    }
}

// "Alert me here" on a place's answer from Card for here, which
// knows where the place is. Once watched, a tap offers to stop.
struct NudgeButton: View {
    @Environment(AppModel.self) private var model
    let spot: Spot
    let query: String
    let kind: String?
    @State private var explaining = false
    @State private var full = false

    var body: some View {
        if let text = model.home?.nudges {
            let nudges = StoreNudges.shared
            Group {
                if let place = nudges.watched(query: query, kind: kind, near: spot), place.picked || !place.muted {
                    SwiftUI.Menu {
                        Button(text.stop, systemImage: "bell.slash", role: .destructive) {
                            // An automatic place would only be found again.
                            if place.picked {
                                nudges.remove(place.id)
                            } else {
                                nudges.setMuted(place.id, true)
                            }
                        }
                    } label: {
                        Label(place.muted ? "\(text.watching) · \(text.muted)" : text.watching, systemImage: "bell.fill")
                            .font(.subheadline.weight(.semibold))
                    }
                } else {
                    Button {
                        if nudges.on, nudges.access == .always, nudges.notificationsAllowed {
                            add(text)
                        } else {
                            explaining = true
                        }
                    } label: {
                        Label(text.watch, systemImage: "bell.badge")
                            .font(.subheadline.weight(.semibold))
                    }
                    .disabled(nudges.setupPending)
                }
            }
            .labelStyle(.titleAndIcon)
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .sensoryFeedback(.success, trigger: nudges.places.count) { old, new in new > old }
            .closedFromOutside($explaining)
            .sheet(isPresented: $explaining) {
                NudgeExplainer(text: text) { add(text) }
            }
            .alert(text.full, isPresented: $full) {
                Button("OK", role: .cancel) {}
            }
        }
    }

    private func add(_ text: NudgeText) {
        full = !StoreNudges.shared.add(spot, query: query, kind: kind, exact: spot.exact, max: text.max)
    }
}

// The setting: on or off, automatic or only picked stores, what's missing,
// what automatic nudges watch near you, the stores picked, and adding
// stores near you.
struct StoreNudgesSection: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let text: NudgeText
    // Owned by the settings sheet: a sheet attached inside the form is torn
    // down when the form redraws, which turning nudges on makes it do.
    @Binding var explaining: Bool
    @Binding var settingUp: Bool

    static let anchor = "store-alerts"

    // What stops nudges, once location has been asked: one line, one button.
    private var offText: String? {
        let nudges = StoreNudges.shared
        let location = nudges.access != .always
        switch (location, nudges.notificationsDenied) {
        case (true, true): return text.denied.bothOff
        case (true, false): return nudges.access == .whileUsing ? text.denied.whileUsing : text.denied.location
        case (false, true): return text.denied.notificationsOff
        case (false, false): return nil
        }
    }

    var body: some View {
        let nudges = StoreNudges.shared
        let auto = nudges.mode == .auto
        let blocked = nudges.access != .always || nudges.notificationsDenied
        Section {
            SwiftUI.Toggle(isOn: Binding(get: { nudges.on }, set: { on in
                if on {
                    explaining = true
                } else {
                    settingUp = false
                    Task { await nudges.turnOff() }
                }
            })) {
                HStack(spacing: 10) {
                    FeatureBadge(feature: .storeAlerts)
                    Text(text.toggle)
                }
            }
            .disabled(nudges.setupPending || (!nudges.on && !model.hasCards))
            .id(Self.anchor)
            if !model.hasCards {
                Text(text.needsCards)
                    .foregroundStyle(Color.inkSecondary)
            }
            if settingUp {
                NudgeSetupStatus(text: text) {
                    Task { await nudges.turnOn(recovering: true) }
                }
            }
            Picker(text.modes.title, selection: Binding(get: { nudges.mode }, set: { nudges.setMode($0) })) {
                Text(text.modes.auto).tag(StoreNudges.Mode.auto)
                Text(text.modes.picked).tag(StoreNudges.Mode.picked)
            }
            if nudges.on, !settingUp || (!nudges.setupPending && nudges.setupIssue == nil) {
                if auto, !blocked, let targets = nudges.targets {
                    Text(targets.watching ?? text.nothing)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                if nudges.access == .unasked {
                    Problem(text: text.denied.unasked, button: text.denied.ask) {
                        settingUp = true
                        Task { await nudges.turnOn() }
                    }
                } else if nudges.access == .reduced {
                    if !PreviewFeatures.on(.lockScreen) {
                        PreciseLocationProblem(text: text, showNotifications: nudges.notificationsDenied)
                    }
                } else if let off = offText {
                    // The app's own page in Settings holds both switches.
                    Problem(text: off, button: text.denied.open) {
                        let page = nudges.access == .always ? UIApplication.openNotificationSettingsURLString : UIApplication.openSettingsURLString
                        if let url = URL(string: page) { openURL(url) }
                    }
                }
            }
        }
        if PreviewFeatures.on(.lockScreen) {
            ShoppingSection(text: text, inSettings: true)
        }
        if nudges.on {
            if auto, !blocked, let targets = nudges.targets, !targets.empty {
                Section {
                    if nudges.nearby.isEmpty {
                        Text(nudges.looked == nil ? text.notYet : text.near.empty.title)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    ForEach(nudges.nearby.filter { $0.shoppingOnly != true }) { place in
                        PlaceRow(place: place, text: text, removable: false)
                    }
                } header: {
                    Text(text.nearNow).foregroundStyle(Color.inkSecondary)
                }
            }
            Section {
                if nudges.picked.isEmpty && !auto {
                    Text(text.none)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                ForEach(nudges.picked) { place in
                    PlaceRow(place: place, text: text, removable: true)
                }
                if nudges.picked.count >= text.max {
                    Text(text.full)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                // At the limit too while a store picked before names were
                // checked waits to be added again for the Lock Screen.
                if nudges.picked.count < text.max || nudges.picked.contains(where: \.readdable) {
                    NavigationLink {
                        AddStoresView(text: text)
                    } label: {
                        HStack(spacing: 8) {
                            Text(text.add)
                            Spacer(minLength: 0)
                            RowChevron()
                        }
                    }
                    .navigationLinkIndicatorVisibility(.hidden)
                }
            } header: {
                Text(text.picked).foregroundStyle(Color.inkSecondary)
            } footer: {
                SettingFooter(
                    privacy: text.privacy,
                    more: auto ? text.autoFooter : text.footer
                )
            }
        }
    }

    // A watched place: a picked one can be removed; an automatic one is
    // muted instead, since the next look would only find it again.
    private struct PlaceRow: View {
        let place: WatchedPlace
        let text: NudgeText
        let removable: Bool

        var body: some View {
            let nudges = StoreNudges.shared
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(place.name)
                    if !place.muted, let line = nudges.today(place.id)?.body ?? nudges.quiet(place.id) {
                        Text(line)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                Spacer()
                if place.muted {
                    Label(text.muted, systemImage: "bell.slash")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .accessibilityElement(children: .combine)
            .swipeActions {
                if removable {
                    Button(text.remove, role: .destructive) { nudges.remove(place.id) }
                        .tint(.red)
                }
                if place.muted {
                    Button(text.unmute) { nudges.setMuted(place.id, false) }
                        .tint(Color.accentColor)
                } else if !removable {
                    Button(text.mute) { nudges.setMuted(place.id, true) }
                        .tint(.orange)
                }
            }
            .contextMenu {
                if place.muted {
                    Button(text.unmute, systemImage: "bell") { nudges.setMuted(place.id, false) }
                } else if !removable {
                    Button(text.mute, systemImage: "bell.slash") { nudges.setMuted(place.id, true) }
                }
                if removable {
                    Button(text.remove, systemImage: "trash", role: .destructive) { nudges.remove(place.id) }
                }
            }
        }
    }

    fileprivate struct Problem: View {
        let text: String
        let button: String
        let action: () -> Void

        var body: some View {
            VStack(alignment: .leading, spacing: 6) {
                Text(text)
                    .foregroundStyle(Color.caution)
                Button(button, action: action)
                    .buttonStyle(.borderless)
            }
        }
    }
}

private struct PreciseLocationProblem: View {
    @Environment(\.openURL) private var openURL
    let text: NudgeText
    let showNotifications: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(ShoppingCopy.precise)
                .foregroundStyle(Color.caution)
            if showNotifications {
                Text(text.denied.notificationsOff)
                    .foregroundStyle(Color.caution)
            }
            Button {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            } label: {
                Text(text.denied.open)
                    .multilineTextAlignment(.leading)
                    .foregroundStyle(Color("AccentColor"))
            }
            .buttonStyle(.plain)
        }
    }
}

// The stores near the phone to watch, everyday kinds first; one tap adds
// one.
struct AddStoresView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    let text: NudgeText
    @State private var phase: Phase = .finding
    @State private var attempt = 0
    @State private var full = false

    enum Phase {
        case finding
        case denied
        case failed
        case rows(NudgeStores, [FoundPlace])
    }

    var body: some View {
        content
            .canvasList()
            .navigationTitle(text.near.title)
            .task(id: attempt) { await find() }
            .onChange(of: scenePhase) {
                if scenePhase == .active, case .denied = phase, !HereFinder.denied { attempt += 1 }
            }
            .alert(text.full, isPresented: $full) {
                Button("OK", role: .cancel) {}
            }
    }

    @ViewBuilder
    private var content: some View {
        let near = text.near
        switch phase {
        case .finding:
            ProgressView { Text(near.finding).foregroundStyle(Color.inkSecondary) }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .denied:
            Notice(notice: near.denied, symbol: "location.slash") {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
        case .failed:
            Notice(notice: near.failed, symbol: "location.magnifyingglass") { attempt += 1 }
        case .rows(let stores, _) where stores.everyday.isEmpty && stores.other.isEmpty:
            Notice(notice: Here.Notice(title: near.empty.title, text: near.empty.text, button: nil), symbol: "mappin.slash", action: nil)
        case .rows(let stores, let found):
            let footer = near.footer
            List {
                if !stores.everyday.isEmpty {
                    Section {
                        ForEach(stores.everyday) { row in StoreRow(row: row, found: found, text: text, full: $full) }
                    } header: {
                        Text(near.everyday).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                }
                if !stores.other.isEmpty {
                    Section {
                        ForEach(stores.other) { row in StoreRow(row: row, found: found, text: text, full: $full) }
                    } header: {
                        Text(near.other).foregroundStyle(Color.inkSecondary)
                    } footer: {
                        Text(footer).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: true, !stores.everyday.isEmpty)
                }
                if stores.other.isEmpty {
                    Section {} footer: { Text(footer).foregroundStyle(Color.inkSecondary) }
                }
            }
            .refreshable { await find() }
        }
    }

    private func find() async {
        if case .rows = phase {} else { phase = .finding }
        switch await HereFinder.find(searches: text.searches, radius: text.radius) {
        case .denied: phase = .denied
        case .failed: phase = .failed
        case .places(let places):
            if let stores = try? await model.nudgeStores(places.map(\.engine)) {
                phase = .rows(NudgeStores(everyday: distinct(stores.everyday, places), other: distinct(stores.other, places)), places)
            } else {
                phase = .failed
            }
        }
    }

    // Apple Maps can list one store twice (an entrance, a department); of
    // two with the same answer a short walk apart, the nearer is kept.
    private func distinct(_ rows: [NudgeStoreRow], _ found: [FoundPlace]) -> [NudgeStoreRow] {
        var kept: [(row: NudgeStoreRow, spot: Spot)] = []
        for row in rows {
            guard let spot = Spot(row.title, place: row.place, in: found) else { continue }
            let again = kept.contains {
                $0.row.query == row.query && $0.row.kind == row.kind
                    && $0.spot.location.distance(from: spot.location) < StoreNudges.samePlace
            }
            if !again { kept.append((row, spot)) }
        }
        return kept.map(\.row)
    }

    private struct StoreRow: View {
        let row: NudgeStoreRow
        let found: [FoundPlace]
        let text: NudgeText
        @Binding var full: Bool

        var body: some View {
            let nudges = StoreNudges.shared
            let spot = Spot(row.title, place: row.place, in: found)
            let place = spot.flatMap { nudges.watched(query: row.query, kind: row.kind, near: $0) }
            let recheck = place?.readdable == true && row.exact == true
            let watched = place != nil && !recheck
            Button {
                guard let spot, !watched else { return }
                full = !nudges.add(spot, query: row.query, kind: row.kind, exact: row.exact, max: text.max)
            } label: {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(row.title)
                            .font(.body.weight(.semibold))
                            .foregroundStyle(Color.primary)
                        Text([row.subtitle, row.distance].compactMap { $0 }.joined(separator: " · "))
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    Spacer()
                    if watched {
                        Label(text.near.added, systemImage: "checkmark.circle.fill")
                            .labelStyle(.iconOnly)
                            .font(.title2)
                            .foregroundStyle(.tint)
                    } else {
                        Image(systemName: "plus.circle")
                            .font(.title2)
                            .foregroundStyle(.tint)
                            .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(watched ? text.near.added : "")
            .sensoryFeedback(.success, trigger: watched) { _, now in now }
        }
    }
}

enum ShoppingPanel: Equatable {
    case running(until: Date, waiting: Bool)
    case needsCards
    case needsStores(again: Bool)
    case needsActivities
    case needsPrecise
    case ready

    static func of(
        deadline: Date?, waiting: Bool, hasCards: Bool, picked: Bool, watchable: Bool,
        unchecked: Bool, activitiesOff: Bool, reduced: Bool
    ) -> ShoppingPanel {
        if let deadline { return .running(until: deadline, waiting: waiting) }
        if reduced { return .needsPrecise }
        if !hasCards { return .needsCards }
        if activitiesOff { return .needsActivities }
        if picked, !watchable { return .needsStores(again: unchecked) }
        return .ready
    }

    @MainActor
    static func current(_ model: AppModel) -> ShoppingPanel {
        let nudges = StoreNudges.shared
        let session = ShoppingSession.shared
        #if DEBUG
        if model.screenshotDetail == "store-alerts-precise" { return .needsPrecise }
        if model.screenshotDetail == "store-alerts-active" {
            return .running(until: .now.addingTimeInterval(60 * 60), waiting: true)
        }
        #endif
        return of(
            deadline: session.trip?.deadline, waiting: session.stop == nil && !session.restoringPicks, hasCards: model.hasCards,
            picked: nudges.mode == .picked, watchable: nudges.places.contains(where: \.lockReady),
            unchecked: nudges.places.contains(where: \.readdable), activitiesOff: nudges.activitiesOff,
            reduced: nudges.access == .reduced
        )
    }
}

struct ShoppingSection: View {
    static let anchor = "shopping"

    @Environment(AppModel.self) private var model
    let text: NudgeText
    var inSettings = false

    var body: some View {
        let panel = ShoppingPanel.current(model)
        let picked = StoreNudges.shared.mode == .picked
        Section {
            ShoppingControls(text: text, panel: panel, inSettings: inSettings)
        } header: {
            if inSettings {
                Text(ShoppingCopy.title).foregroundStyle(Color.inkSecondary)
            }
        } footer: {
            switch panel {
            case .ready:
                Text(ShoppingCopy.detail).foregroundStyle(Color.inkSecondary)
            case .running:
                Text(ShoppingCopy.lockVisible).foregroundStyle(Color.inkSecondary)
            default:
                EmptyView()
            }
            Text(picked ? text.explainer.pickedPrivacy : text.explainer.privacy)
                .foregroundStyle(Color.inkSecondary)
        }
        .surfaceRows()
    }
}

struct ShoppingControls: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var size
    @AppStorage(ShoppingLength.key) private var length: ShoppingLength = .hour
    let text: NudgeText
    let panel: ShoppingPanel
    let inSettings: Bool
    @State private var asking = false
    @State private var needsAlways = false
    @State private var failed = false

    var body: some View {
        let nudges = StoreNudges.shared
        switch panel {
        case .running(let until, let waiting):
            VStack(alignment: .leading, spacing: 2) {
                Label(ShoppingCopy.until(until), systemImage: "lock")
                    .font(.headline)
                if waiting {
                    Text(ShoppingCopy.waiting)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .accessibilityElement(children: .combine)
            .id(ShoppingSection.anchor)
            .task(id: until) {
                try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow)))
                if !Task.isCancelled { ShoppingSession.shared.reconcile() }
            }
            Button(ShoppingCopy.end) { nudges.endTrip() }
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "EarnrateWalkTimes") {
                let session = ShoppingSession.shared
                Button("Mark checkout") { session.checkout() }
                ForEach(session.times.indices, id: \.self) { index in
                    Text(session.times[index]).font(.footnote.monospacedDigit())
                }
            }
            #endif
        case .needsCards:
            Text(ShoppingCopy.emptyBenefit)
                .foregroundStyle(Color.inkSecondary)
            Button {
                if inSettings { model.showingSettings = false }
                model.addingCards = true
            } label: {
                HStack(spacing: 8) {
                    FeatureBadge(feature: .startShopping)
                    Text(ShoppingCopy.addCards)
                }
            }
        case .needsStores(let again):
            Text(again ? ShoppingCopy.readdStores : ShoppingCopy.needsStores)
                .foregroundStyle(Color.inkSecondary)
            NavigationLink(ShoppingCopy.addStores) { AddStoresView(text: text) }
        case .needsPrecise:
            PreciseLocationProblem(
                text: text, showNotifications: inSettings && nudges.on && nudges.notificationsDenied
            )
            .id(ShoppingSection.anchor)
        case .needsActivities:
            StoreNudgesSection.Problem(text: ShoppingCopy.activitiesOff, button: text.denied.open) {
                openSettings()
            }
        case .ready:
            if needsAlways, nudges.access != .always {
                let why = nudges.access == .whileUsing ? text.denied.whileUsing : text.denied.location
                StoreNudgesSection.Problem(text: why, button: text.denied.open) { openSettings() }
            }
            if failed {
                Text(ShoppingCopy.notStarted)
                    .foregroundStyle(Color.caution)
            }
            let layout = size >= .xLarge
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                : AnyLayout(HStackLayout(spacing: 10))
            layout {
                Button {
                    let selected = length
                    asking = true
                    Task {
                        let result = await nudges.startTrip(length: selected)
                        needsAlways = result == .needsAlways
                        failed = result == .failed
                        asking = false
                    }
                } label: {
                    Text(failed ? ShoppingCopy.tryAgain : ShoppingCopy.start)
                        .frame(maxWidth: .infinity, minHeight: 26)
                }
                .buttonStyle(FeatureActionStyle(feature: .startShopping))
                Menu {
                    Picker("Shopping length", selection: $length) {
                        ForEach(ShoppingLength.allCases, id: \.self) { option in
                            Text(option.title).tag(option)
                        }
                    }
                    .pickerStyle(.inline)
                } label: {
                    HStack(spacing: 5) {
                        Text(length.title)
                        Image(systemName: "chevron.down")
                            .font(.caption.weight(.semibold))
                    }
                    .frame(minHeight: 26)
                    .fixedSize(horizontal: !size.isAccessibilitySize, vertical: true)
                }
                .menuIndicator(.hidden)
                .buttonStyle(PlateButtonStyle())
                .overlay(Capsule().strokeBorder(Color.accentColor.opacity(0.25)).allowsHitTesting(false))
                .accessibilityLabel("Shopping length")
                .accessibilityValue(length.title)
            }
            .id(ShoppingSection.anchor)
            .disabled(asking)
        }
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
}
