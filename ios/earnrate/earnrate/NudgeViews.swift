import SwiftUI
import UIKit

// What store nudges do, before iOS asks for anything: shown the first time
// they're turned on, from the setting or a store's answer.
struct NudgeExplainer: View {
    @Environment(\.dismiss) private var dismiss
    let text: NudgeText
    // My wallet's offer turns automatic nudges on; elsewhere the last choice stays.
    var mode: StoreNudges.Mode? = nil
    // After turning on: add the store the button was tapped on.
    let turnedOn: () -> Void
    @State private var asking = false
    // Chosen here, before iOS asks for anything; saved only by turning on.
    @State private var delivery = StoreNudges.shared.delivery ?? .notification

    var body: some View {
        let explainer = text.explainer
        let picked = (mode ?? StoreNudges.shared.mode) == .picked
        let lock = NudgePreference.offered && delivery == .lockScreen
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: lock ? 16 : 22) {
                    Image(systemName: "bell.badge.fill")
                        .font(.system(size: 44, weight: .semibold))
                        .foregroundStyle(Color.onAccent)
                        .frame(width: 92, height: 92)
                        .background(Color("AccentColor"), in: Circle())
                        .padding(.top, lock ? 18 : 44)
                        .accessibilityHidden(true)
                    Text(NudgePreference.offered ? ShoppingCopy.title : explainer.title)
                        .font(.largeTitle.bold())
                        .accessibilityAddTraits(.isHeader)
                    Text(explainer.lead)
                        .font(.title3)
                        .multilineTextAlignment(.center)
                    if NudgePreference.offered {
                        DeliveryChoice(delivery: $delivery)
                            .disabled(asking)
                    }
                    VStack(alignment: .leading, spacing: 18) {
                        Point(symbol: "creditcard", text: explainer.quiet, more: explainer.quietMore)
                        if lock {
                            Point(symbol: "bag", text: ShoppingCopy.lockHow)
                            Point(symbol: "lock.iphone", text: ShoppingCopy.lockVisible)
                            Point(symbol: "map", text: picked ? explainer.pickedPrivacy : explainer.privacy)
                            Point(symbol: "location.fill", text: ShoppingCopy.lockNeeds)
                        } else {
                            Point(symbol: "lock.iphone", text: picked ? explainer.pickedPrivacy : explainer.privacy)
                            Point(symbol: "location.fill", text: explainer.always)
                        }
                    }
                    .plate(cornerRadius: 22)
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity)
                // Shown from an answer's header, whose quieter ink it would take.
                .foregroundStyle(Color.primary)
            }
            .scrollIndicatorsFlash(trigger: delivery)
            #if DEBUG
            .onAppear {
                if UserDefaults.standard.string(forKey: "EarnrateOpen") == "wallet:nudge-intro" {
                    delivery = .lockScreen
                }
            }
            #endif
            VStack(spacing: 12) {
                Button {
                    asking = true
                    Task {
                        await StoreNudges.shared.turnOn(mode: mode, delivery: NudgePreference.offered ? delivery : nil)
                        turnedOn()
                        dismiss()
                    }
                } label: {
                    Text(explainer.on)
                        .font(.headline)
                        .foregroundStyle(Color.onAccent)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glassProminent)
                .disabled(asking)
                Button {
                    dismiss()
                } label: {
                    Text(explainer.later)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.glass)
                .disabled(asking)
            }
            .padding(.horizontal, 24)
            .padding(.bottom, 16)
        }
        .background { CardBackdrop(arts: []) }
        .interactiveDismissDisabled(asking)
        .tint(Color("AccentColor"))
    }

    private struct Point: View {
        let symbol: String
        let text: String
        var more: String? = nil

        var body: some View {
            Label {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(text)
                        .foregroundStyle(Color.primary)
                    if let more {
                        InfoButton(lines: [more])
                    }
                }
            } icon: {
                Image(systemName: symbol)
                    .foregroundStyle(.tint)
                    .frame(width: 26)
            }
            .font(.subheadline)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

// "Nudge me when I'm here" on a place's answer from Card for here, which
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
                        if nudges.on {
                            add(text)
                        } else {
                            explaining = true
                        }
                    } label: {
                        Label(text.watch, systemImage: "bell.badge")
                            .font(.subheadline.weight(.semibold))
                    }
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

    static let anchor = "store-alerts"

    // Lock Screen needs no notifications; its own controls say what's missing.
    private var lock: Bool {
        NudgePreference.offered && StoreNudges.shared.delivery == .lockScreen
    }

    private var blocked: Bool {
        let nudges = StoreNudges.shared
        return nudges.access != .always || (lock ? nudges.activitiesOff : nudges.notificationsDenied)
    }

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
        let offered = NudgePreference.offered
        let lock = lock
        // Lock Screen searches only during a trip.
        let trip = TripPanel.current(model).onTrip
        let watching = !lock || trip
        Section {
            SwiftUI.Toggle(offered ? ShoppingCopy.watchStores : text.toggle, isOn: Binding(get: { nudges.on }, set: { on in
                if on {
                    explaining = true
                } else {
                    Task { await nudges.turnOff() }
                }
            }))
            .disabled(!nudges.on && !model.hasCards)
            // With Lock Screen on, the trip's controls say it.
            if !model.hasCards, !(lock && nudges.on) {
                Text(text.needsCards)
                    .foregroundStyle(Color.inkSecondary)
            }
            if nudges.on {
                Picker(text.modes.title, selection: Binding(get: { nudges.mode }, set: { nudges.setMode($0) })) {
                    Text(text.modes.auto).tag(StoreNudges.Mode.auto)
                    Text(text.modes.picked).tag(StoreNudges.Mode.picked)
                }
                if offered {
                    DeliveryChoice(delivery: Binding(get: { nudges.delivery ?? .notification }, set: { next in
                        Task { await nudges.setDelivery(next) }
                    }))
                }
                if auto, !blocked, watching, let targets = nudges.targets {
                    Text(targets.watching ?? text.nothing)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                if lock {
                    TripControls(text: text, place: .settings)
                } else if nudges.access == .unasked {
                    Problem(text: text.denied.unasked, button: text.denied.ask) {
                        Task { await nudges.askLocation() }
                    }
                } else if let off = offText {
                    // The app's own page in Settings holds both switches.
                    Problem(text: off, button: text.denied.open) {
                        let page = nudges.access == .always ? UIApplication.openNotificationSettingsURLString : UIApplication.openSettingsURLString
                        if let url = URL(string: page) { openURL(url) }
                    }
                }
            }
        } header: {
            Text(offered ? ShoppingCopy.title : text.title).foregroundStyle(Color.inkSecondary)
        } footer: {
            if offered, nudges.on {
                if lock {
                    TripFooter(place: .settings, running: trip, auto: auto)
                } else {
                    Text(ShoppingCopy.notificationDetail).foregroundStyle(Color.inkSecondary)
                }
            }
        }
        .id(Self.anchor)
        if nudges.on {
            if auto, !blocked, watching, let targets = nudges.targets, !targets.empty {
                Section {
                    if nudges.nearby.isEmpty {
                        Text(nudges.looked == nil ? text.notYet : text.near.empty.title)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    ForEach(nudges.nearby) { place in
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
                if nudges.picked.count < text.max || (lock && nudges.picked.contains(where: \.readdable)) {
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
                // With Lock Screen, the trip's footer above says what a trip sends.
                SettingFooter(
                    privacy: text.privacy,
                    more: lock ? ShoppingCopy.addMaps : (auto ? text.autoFooter : text.footer)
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
            let footer = grayed(stores, found) ? ShoppingCopy.grayed : near.footer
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

    // With Lock Screen, whether any row can't be added.
    private func grayed(_ stores: NudgeStores, _ found: [FoundPlace]) -> Bool {
        let nudges = StoreNudges.shared
        guard nudges.delivery == .lockScreen else { return false }
        return (stores.everyday + stores.other).contains { row in
            let place = Spot(row.title, place: row.place, in: found).flatMap { nudges.watched(query: row.query, kind: row.kind, near: $0) }
            let mark = WatchedPlace.mark(place, exact: row.exact, kind: row.kind, lock: true)
            return mark == .unavailable || mark == .none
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
            // With Lock Screen, a store it can't show is neither added nor
            // offered; one picked before names were checked is offered again,
            // and adding it checks its name and place.
            let lock = nudges.delivery == .lockScreen
            let place = spot.flatMap { nudges.watched(query: row.query, kind: row.kind, near: $0) }
            let mark = WatchedPlace.mark(place, exact: row.exact, kind: row.kind, lock: lock)
            let watched = mark == .added
            let offered = watched || mark == .add
            Button {
                guard let spot, !watched, offered else { return }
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
                    } else if mark != .none {
                        Image(systemName: "plus.circle")
                            .font(.title2)
                            .foregroundStyle(offered ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
                            .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!offered)
            .accessibilityValue(watched ? text.near.added : "")
            .sensoryFeedback(.success, trigger: watched) { _, now in now }
        }
    }
}

// What the trip's controls show for Lock Screen with store alerts on: the
// trip, or the one thing that stands before starting one. A trip that's
// running can always be ended, whatever else changed since.
enum TripPanel: Equatable {
    case hidden
    case running(until: Date, waiting: Bool)
    case needsCards
    case needsStores(again: Bool)
    case askLocation
    case needsAlways
    case needsActivities
    case ready(failed: Bool)

    static func of(
        offered: Bool, on: Bool, delivery: StoreDelivery?, deadline: Date?, waiting: Bool, hasCards: Bool,
        picked: Bool, watchable: Bool, unchecked: Bool, access: StoreNudges.Access, activitiesOff: Bool, failed: Bool
    ) -> TripPanel {
        guard offered, on, delivery == .lockScreen else { return .hidden }
        if let deadline { return .running(until: deadline, waiting: waiting) }
        if !hasCards { return .needsCards }
        if picked, !watchable { return .needsStores(again: unchecked) }
        switch access {
        case .unasked: return .askLocation
        case .whileUsing, .denied: return .needsAlways
        case .always: break
        }
        if activitiesOff { return .needsActivities }
        return .ready(failed: failed)
    }

    var onTrip: Bool {
        if case .running = self { return true }
        return false
    }

    #if DEBUG
    // `-EarnrateOpen settings:lock`, `settings:lock-trip` and
    // `here:lock-trip`, with Lock Screen chosen by launch arguments: the
    // simulator has no Always or trip to show.
    static func screenshot(_ detail: String?, now: Date = .now) -> TripPanel? {
        switch detail {
        case "lock": .ready(failed: false)
        case "lock-trip": .running(until: now.addingTimeInterval(60 * 60), waiting: true)
        default: nil
        }
    }
    #endif
}

extension TripPanel {
    @MainActor
    static func current(hasCards: Bool, failed: Bool = false, detail: String? = nil) -> TripPanel {
        let nudges = StoreNudges.shared
        let session = ShoppingSession.shared
        let panel = of(
            offered: NudgePreference.offered, on: nudges.on, delivery: nudges.delivery,
            deadline: session.trip?.deadline, waiting: session.stop == nil, hasCards: hasCards,
            picked: nudges.mode == .picked, watchable: nudges.places.contains(where: \.lockReady),
            unchecked: nudges.places.contains(where: \.readdable),
            access: nudges.access, activitiesOff: nudges.activitiesOff, failed: failed
        )
        #if DEBUG
        if panel != .hidden, let fixture = screenshot(detail) { return fixture }
        #endif
        return panel
    }

    // The controls, their footer and Settings' lists all read this, so a
    // screenshot's trip shows in each.
    @MainActor
    static func current(_ model: AppModel, failed: Bool = false) -> TripPanel {
        #if DEBUG
        current(hasCards: model.hasCards, failed: failed, detail: model.screenshotDetail)
        #else
        current(hasCards: model.hasCards, failed: failed)
        #endif
    }
}

// Notification or Lock Screen: two segments, or two rows with a check at
// the accessibility sizes, where segments cut their words.
struct DeliveryChoice: View {
    @Binding var delivery: StoreDelivery
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if size.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 0) {
                option(.notification, ShoppingCopy.notification)
                option(.lockScreen, ShoppingCopy.lockScreen)
            }
        } else {
            Picker(ShoppingCopy.title, selection: $delivery) {
                Text(ShoppingCopy.notification).tag(StoreDelivery.notification)
                Text(ShoppingCopy.lockScreen).tag(StoreDelivery.lockScreen)
            }
            .pickerStyle(.segmented)
        }
    }

    private func option(_ value: StoreDelivery, _ title: String) -> some View {
        Button {
            delivery = value
        } label: {
            HStack {
                Text(title).foregroundStyle(Color.primary)
                Spacer(minLength: 8)
                if delivery == value {
                    Image(systemName: "checkmark")
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(delivery == value ? .isSelected : [])
    }
}

// Starting and ending a Lock Screen trip, as rows of a section, in Settings
// and above the stores in Card for here.
struct TripControls: View {
    enum Place {
        case settings
        case here
    }

    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    let text: NudgeText
    let place: Place
    @State private var failed = false

    var body: some View {
        let nudges = StoreNudges.shared
        switch panel {
        case .hidden:
            EmptyView()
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
            // Nothing wakes the app at the hour: the screen checks itself.
            .task(id: until) {
                try? await Task.sleep(for: .seconds(max(0, until.timeIntervalSinceNow)))
                if !Task.isCancelled { ShoppingSession.shared.reconcile() }
            }
            Button(ShoppingCopy.end) { nudges.endTrip() }
            #if DEBUG
            // `-EarnrateWalkTimes YES`: the locked-phone walk's times since the start.
            if UserDefaults.standard.bool(forKey: "EarnrateWalkTimes") {
                let session = ShoppingSession.shared
                Button("Mark checkout") { session.checkout() }
                ForEach(session.times.indices, id: \.self) { index in
                    Text(session.times[index]).font(.footnote.monospacedDigit())
                }
            }
            #endif
        case .needsCards:
            Text(ShoppingCopy.needsCards)
                .foregroundStyle(Color.inkSecondary)
            if place == .here {
                Button(ShoppingCopy.addCards) { model.addingCards = true }
            }
        case .needsStores(let again):
            Text(again ? ShoppingCopy.readdStores : ShoppingCopy.needsStores)
                .foregroundStyle(Color.inkSecondary)
            // Settings has the same link right under, with the stores picked.
            if place == .here {
                NavigationLink(ShoppingCopy.addStores) { AddStoresView(text: text) }
            }
        case .askLocation:
            StoreNudgesSection.Problem(text: text.denied.unasked, button: text.denied.ask) {
                Task { await nudges.askLocation() }
            }
        case .needsAlways:
            StoreNudgesSection.Problem(text: nudges.access == .whileUsing ? text.denied.whileUsing : text.denied.location, button: text.denied.open) {
                openSettings()
            }
        case .needsActivities:
            // Live Activities' switch is on the app's own page in Settings.
            StoreNudgesSection.Problem(text: ShoppingCopy.activitiesOff, button: text.denied.open) {
                openSettings()
            }
        case .ready(let didFail):
            if didFail {
                Text(ShoppingCopy.notStarted)
                    .foregroundStyle(Color.caution)
            }
            Button {
                start()
            } label: {
                Text(didFail ? ShoppingCopy.tryAgain : ShoppingCopy.start)
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(AccentButtonStyle())
        }
    }

    private var panel: TripPanel {
        TripPanel.current(model, failed: failed)
    }

    // A tap in the app, never an arrival, starts a trip; a second tap finds
    // the one running. What's missing shows in place of the button.
    private func start() {
        failed = StoreNudges.shared.startTrip() == .failed
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
    }
}

// Under the trip's controls: when alerts come, who can see them and what
// goes to Apple Maps, before a trip starts and during one.
struct TripFooter: View {
    let place: TripControls.Place
    let running: Bool
    let auto: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if !running {
                Text(place == .settings ? ShoppingCopy.lockDetail : ShoppingCopy.between)
            }
            Text(ShoppingCopy.lockVisible)
            Text(auto ? ShoppingCopy.autoMaps : ShoppingCopy.pickedMaps)
        }
        .foregroundStyle(Color.inkSecondary)
    }
}
