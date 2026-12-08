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

    var body: some View {
        let explainer = text.explainer
        let picked = (mode ?? StoreNudges.shared.mode) == .picked
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 22) {
                    Image(systemName: "bell.badge.fill")
                        .font(.system(size: 44, weight: .semibold))
                        .foregroundStyle(Color.onAccent)
                        .frame(width: 92, height: 92)
                        .background(Color("AccentColor"), in: Circle())
                        .padding(.top, 44)
                        .accessibilityHidden(true)
                    Text(explainer.title)
                        .font(.largeTitle.bold())
                        .accessibilityAddTraits(.isHeader)
                    Text(explainer.lead)
                        .font(.title3)
                        .multilineTextAlignment(.center)
                    VStack(alignment: .leading, spacing: 18) {
                        Point(symbol: "creditcard", text: explainer.quiet, more: explainer.quietMore)
                        Point(symbol: "lock.iphone", text: picked ? explainer.pickedPrivacy : explainer.privacy)
                        Point(symbol: "location.fill", text: explainer.always)
                    }
                    .plate(cornerRadius: 22)
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity)
                // Shown from an answer's header, whose quieter ink it would take.
                .foregroundStyle(Color.primary)
            }
            VStack(spacing: 12) {
                Button {
                    asking = true
                    Task {
                        await StoreNudges.shared.turnOn(mode: mode)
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
        full = !StoreNudges.shared.add(spot, query: query, kind: kind, max: text.max)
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

    private var blocked: Bool {
        StoreNudges.shared.access != .always || StoreNudges.shared.notificationsDenied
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
        Section {
            SwiftUI.Toggle(text.toggle, isOn: Binding(get: { nudges.on }, set: { on in
                if on {
                    explaining = true
                } else {
                    Task { await nudges.turnOff() }
                }
            }))
            .disabled(!nudges.on && !model.hasCards)
            if !model.hasCards {
                Text(text.needsCards)
                    .foregroundStyle(Color.inkSecondary)
            }
            if nudges.on {
                Picker(text.modes.title, selection: Binding(get: { nudges.mode }, set: { nudges.setMode($0) })) {
                    Text(text.modes.auto).tag(StoreNudges.Mode.auto)
                    Text(text.modes.picked).tag(StoreNudges.Mode.picked)
                }
                if auto, !blocked, let targets = nudges.targets {
                    Text(targets.watching ?? text.nothing)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                if nudges.access == .unasked {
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
            Text(text.title).foregroundStyle(Color.inkSecondary)
        }
        if nudges.on {
            if auto, !blocked, let targets = nudges.targets, !targets.empty {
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
                } else {
                    NavigationLink {
                        AddStoresView(text: text)
                    } label: {
                        HStack(spacing: 8) {
                            Label(text.add, systemImage: "location.magnifyingglass")
                            Spacer(minLength: 0)
                            RowChevron()
                        }
                    }
                    .navigationLinkIndicatorVisibility(.hidden)
                }
            } header: {
                Text(text.picked).foregroundStyle(Color.inkSecondary)
            } footer: {
                SettingFooter(privacy: text.privacy, more: auto ? text.autoFooter : text.footer)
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

    private struct Problem: View {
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
                        Text(near.footer).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: true, !stores.everyday.isEmpty)
                }
                if stores.other.isEmpty {
                    Section {} footer: { Text(near.footer).foregroundStyle(Color.inkSecondary) }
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
            let watched = spot.flatMap { nudges.watched(query: row.query, kind: row.kind, near: $0) } != nil
            Button {
                guard let spot, !watched else { return }
                full = !nudges.add(spot, query: row.query, kind: row.kind, max: text.max)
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
