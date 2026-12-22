import SwiftUI

// Next card's Situations, each its own screen: the trip page (also where
// the abroad banner and the cheat sheet's Abroad row go) and the two
// protections. Rows and figures; the rule, assumptions and conditions are
// a tap away.

// The trip page: build 68's Abroad page (the person's best card abroad
// after foreign fees and the switch that ranks answers for paying abroad)
// grown into a plan, abroad or in the U.S. With the switch on it's the
// "you're there" page, booking last. Build 68's lists of the person's other
// cards and every no-fee card follow the plan abroad.
struct TravelView: View {
    @Environment(AppModel.self) private var model
    @State private var screen: Travel?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var open: Set<String> = []
    @State private var all = false
    @State private var way: TripWay = .abroad
    @State private var yoursOpen = false
    @State private var picksOpen = false
    @State private var editing = false
    @State private var wayFromTrip = false

    private struct Key: Equatable {
        let revision: Int
        let attempt: Int
        // Where location found the phone changes rental coverage there.
        let found: String?
    }

    var body: some View {
        Group {
            if let screen {
                list(screen)
            } else if let failure {
                LoadFailed(title: model.home?.failed.answer ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .featureTitle(screen?.title ?? model.home?.titles.travel ?? "")
        .task(id: Key(revision: model.revision, attempt: attempt, found: AbroadMode.shared.found)) {
            if let ready = model.cachedTravel() {
                show(ready)
                return
            }
            do {
                show(try await model.travel())
                failure = nil
            } catch {
                failure = error.localizedDescription
            }
        }
        .onAppear {
            #if DEBUG
            if model.screenshotDetail?.hasPrefix("us") == true { way = .us }
            if model.screenshotDetail?.hasPrefix("dates") == true { editing = true }
            #endif
        }
        .closedFromOutside($editing)
        .sheet(isPresented: $editing) {
            if let sheet = screen?.trip.sheet {
                TripDatesSheet(sheet: sheet, saved: TripStore.shared.trip, start: way == .us ? "US" : nil)
            }
        }
        .sensoryFeedback(.selection, trigger: open)
        .sensoryFeedback(.selection, trigger: way)
        .sensoryFeedback(.selection, trigger: AbroadMode.shared.on)
    }

    // A saved trip opens the page on its own way, once per trip saved.
    private func show(_ t: Travel) {
        screen = t
        if let saved = t.trip.saved, !wayFromTrip {
            wayFromTrip = true
            way = saved.way == "us" ? .us : .abroad
        } else if t.trip.saved == nil {
            wayFromTrip = false
        }
    }

    private var abroad: Binding<Bool> {
        Binding(get: { AbroadMode.shared.on }, set: { AbroadMode.shared.set($0) })
    }

    private var there: Bool { AbroadMode.shared.on }

    private func list(_ t: Travel) -> some View {
        let trip = t.trip
        let away = there || way == .abroad
        let state = away ? trip.abroad : trip.us
        return ScrollViewReader { reader in
            page(t, trip: trip, away: away, state: state)
                .onAppear {
                    #if DEBUG
                    // `travel:us#credits`: scrolled to that section.
                    if let detail = model.screenshotDetail, let at = detail.split(separator: "#").dropFirst().first {
                        Task {
                            try? await Task.sleep(for: .seconds(1))
                            reader.scrollTo("trip-\(at)", anchor: .top)
                        }
                    }
                    #endif
                }
        }
    }

    @ViewBuilder private func page(_ t: Travel, trip: Trip, away: Bool, state: TripState) -> some View {
        if let cruise = trip.cruise {
            cruisePage(t, cruise: cruise)
        } else {
            tripPage(t, trip: trip, away: away, state: state)
        }
    }

    // Cruise mode: no Abroad or In the U.S.; the switch comes on by itself
    // for the cruise, and In port takes the best card abroad's place.
    private func cruisePage(_ t: Travel, cruise: Trip.Cruise) -> some View {
        List {
            Section {
                CruiseHeader(cruise: cruise, edit: t.trip.edit) { editing = true }
            }
            .surfaceRows()

            Section {
                Toggle(isOn: abroad) {
                    Label {
                        Text(t.modeLabel)
                    } icon: {
                        if let flag = AbroadMode.shared.on ? AbroadMode.shared.flag : nil {
                            Text(flag)
                        } else {
                            Image(systemName: "globe")
                                .foregroundStyle(.tint)
                        }
                    }
                }
            } footer: {
                Text(AbroadMode.shared.on ? cruise.modeOn ?? t.modeLineOn : cruise.modeAuto ?? t.modeLine)
                    .foregroundStyle(Color.inkSecondary)
            }
            .surfaceRows()

            CruiseSections(cruise: cruise, open: push)

            Section {
                DisclosureGroup(t.howTitle) {
                    ForEach(cruise.how, id: \.self) {
                        Text($0)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
            }
            .surfaceRows()
        }
        .listSectionSpacing(.compact)
        .cardBackdrop(cruise.onboard.pick.map { [$0.card.art] } ?? [])
    }

    private func tripPage(_ t: Travel, trip: Trip, away: Bool, state: TripState) -> some View {
        List {
            if there {
                Section {
                    // A saved trip's dates open from here: the dates row
                    // isn't shown while the switch is on.
                    if trip.saved != nil {
                        Button { editing = true } label: {
                            ThereRow(trip: trip)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint(trip.sheet.title)
                    } else {
                        ThereRow(trip: trip)
                    }
                }
                .listRowBackground(Color("AccentColor").opacity(0.14))
            } else {
                Section {
                    Picker(trip.title, selection: $way.animation(.snappy)) {
                        Text(trip.abroadLabel).tag(TripWay.abroad)
                        Text(trip.usLabel).tag(TripWay.us)
                    }
                    .pickerStyle(.segmented)
                    .labelsHidden()
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 4, trailing: 20))

                // The trip's dates: in the way of its place, or "Add dates".
                let shown = trip.saved.flatMap { ($0.way == "us") == (way == .us) ? $0 : nil }
                if shown != nil || trip.saved == nil {
                    Section {
                        TripDatesRow(trip: trip, saved: shown) { editing = true }
                    }
                    .surfaceRows()
                }
            }

            if away {
                if t.best != nil || t.noneAbroad != nil {
                    Section {
                        if let best = t.best {
                            BestAbroad(row: best, expanded: open.contains(best.id)) { toggle(best.id) }
                            if let allCharge = t.allCharge {
                                Warning(text: allCharge)
                            }
                        } else if let none = t.noneAbroad {
                            Text(none)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    } header: {
                        SectionTitle(there ? trip.there.bestTitle : t.bestTitle)
                    } footer: {
                        if let tip = state.localCurrency {
                            Text(tip).foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .surfaceRows()
                } else if let pair = state.pair {
                    TripPairSection(pair: pair, localCurrency: state.localCurrency, open: push)
                }
                mode(t)
            }

            TripSections(state: state, order: away && there ? state.thereOrder : state.order, packTitle: there ? trip.there.packTitle : state.packTitle, open: push)

            if away {
                if !t.yours.isEmpty {
                    Section {
                        DisclosureGroup(isExpanded: $yoursOpen) {
                            ForEach(t.yours) { row in
                                TravelRowView(row: row, expanded: open.contains(row.id)) { toggle(row.id) }
                            }
                        } label: {
                            Text(t.yoursTitle)
                                .font(.body.weight(.semibold))
                        }
                        .disclosureGroupStyle(RowDisclosureStyle())
                    }
                    .surfaceRows()
                }

                Section {
                    DisclosureGroup(isExpanded: $picksOpen) {
                        ForEach(all ? t.picks + t.more : t.picks) { row in
                            TravelRowView(row: row, marksHeld: true, expanded: open.contains("every|\(row.id)")) { toggle("every|\(row.id)") }
                        }
                        if let more = t.moreLabel, !all {
                            Button(more) { withAnimation { all = true } }
                                .font(.subheadline)
                        }
                    } label: {
                        Text(t.picksTitle)
                            .font(.body.weight(.semibold))
                    }
                    .disclosureGroupStyle(RowDisclosureStyle())
                }
                .surfaceRows()
            }

            Section {
                DisclosureGroup(t.howTitle) {
                    ForEach(away ? t.how + state.how : state.how, id: \.self) {
                        Text($0)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
            }
            .surfaceRows()
        }
        .listSectionSpacing(.compact)
        .cardBackdrop((t.best ?? t.picks.first).map { [$0.card.art] } ?? [])
    }

    private func push(_ route: Route) { model.push(route) }

    // Under the best card abroad.
    private func mode(_ t: Travel) -> some View {
        Section {
            Toggle(isOn: abroad) {
                Label {
                    Text(t.modeLabel)
                } icon: {
                    if let flag = AbroadMode.shared.on ? AbroadMode.shared.flag : nil {
                        Text(flag)
                    } else {
                        Image(systemName: "globe")
                            .foregroundStyle(.tint)
                    }
                }
            }
        } footer: {
            // While it's on, the band over the page says until when.
            Text(AbroadMode.shared.on ? t.modeLineOn : t.trip.modeAuto ?? t.modeLine)
                .foregroundStyle(Color.inkSecondary)
        }
        .surfaceRows()
    }

    private func toggle(_ id: String) {
        withAnimation(.snappy) {
            if open.contains(id) { open.remove(id) } else { open.insert(id) }
        }
    }
}

enum TripWay: Hashable {
    case abroad
    case us
}

// Over the page while the switch is on: the flag and the country, or that
// it's abroad, and when a hand-set "on" ends.
private struct ThereRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let trip: Trip
    private var mode: AbroadMode { .shared }

    var body: some View {
        let line = trip.there.line ?? mode.countryName.map { trip.there.named.replacingOccurrences(of: "{country}", with: $0) } ?? trip.there.plain
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        layout {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if let flag = mode.flag {
                    Text(flag).accessibilityHidden(true)
                } else {
                    Image(systemName: "globe").accessibilityHidden(true)
                }
                Text(line)
                    .font(.subheadline.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !size.isAccessibilitySize { Spacer(minLength: 8) }
            if let until = trip.there.through ?? model.home.flatMap({ mode.untilLine($0.abroad.until) }) {
                Text(until)
                    .font(.subheadline)
                    .multilineTextAlignment(.trailing)
            }
        }
        .foregroundStyle(.tint)
        .accessibilityElement(children: .combine)
    }
}

// The person's best card abroad, big: the card, what it nets, its fee and
// the kinds of purchase it earns more on.
private struct BestAbroad: View {
    let row: Travel.Row
    let expanded: Bool
    let toggle: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button(action: toggle) {
                // The figure stays whole ("1% · TJX only"): beside the card
                // while it fits on one line there, else under the card as at
                // the accessibility sizes, wrapping only where it can't fit
                // even then. The hidden copy only measures it.
                ViewThatFits(in: .horizontal) {
                    if !size.isAccessibilitySize {
                        HStack(alignment: .center, spacing: 14) {
                            art
                            VStack(alignment: .leading, spacing: 4) {
                                name.frame(idealWidth: 0, maxWidth: .infinity, alignment: .leading)
                                ZStack(alignment: .leading) {
                                    rate.fixedSize().hidden()
                                    figures(wraps: false)
                                        .frame(idealWidth: 0, maxWidth: .infinity, alignment: .leading)
                                }
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        art
                        VStack(alignment: .leading, spacing: 4) {
                            name.fixedSize(horizontal: false, vertical: true)
                            figures(wraps: true)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            TripKindChips(kinds: row.kinds)
            if expanded { TravelDetails(row: row) }
        }
        .padding(.vertical, 4)
    }

    private var art: some View {
        CardArtView(art: row.card.art, width: 76)
    }

    private var name: some View {
        WholeWords(row.card.shortName, narrow: row.card.narrowName)
            .font(.body.weight(.semibold))
    }

    // The fee beside the figure while both fit on one line, else under it.
    private func figures(wraps: Bool) -> some View {
        ViewThatFits(in: .horizontal) {
            if !size.isAccessibilitySize {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    rate.fixedSize()
                    TravelFee(row: row)
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                rate.fixedSize(horizontal: !wraps, vertical: true)
                TravelFee(row: row)
            }
        }
    }

    private var rate: some View {
        Text(row.rate)
            .font(.figure(.title))
            .foregroundStyle(row.charges ? AnyShapeStyle(Color.caution) : AnyShapeStyle(.tint))
    }
}

// One card abroad: what it nets, its fee, and where it earns more.
private struct TravelRowView: View {
    let row: Travel.Row
    var marksHeld = false
    let expanded: Bool
    let toggle: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    private var name: some View {
        WholeWords(row.card.shortName, narrow: row.card.narrowName)
            .font(.body.weight(.semibold))
            .fixedSize(horizontal: false, vertical: true)
    }

    private var rate: some View {
        Text(row.rate)
            .font(.body.weight(.semibold))
            .foregroundStyle(row.charges ? AnyShapeStyle(Color.caution) : AnyShapeStyle(.tint))
            .fixedSize()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: toggle) {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                    : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
                layout {
                    CardArtView(art: row.card.art, width: 44)
                        .padding(.top, 2)
                    VStack(alignment: .leading, spacing: 4) {
                        if size.isAccessibilitySize {
                            VStack(alignment: .leading, spacing: 2) {
                                name
                                rate
                            }
                        } else {
                            BesideName(alignment: .firstTextBaseline, spacing: 8, below: 2, words: NameFit.longestWord(row.card.shortName, size)) {
                                name
                            } lead: {
                                name
                            } trail: { _ in
                                rate
                            }
                        }
                        HStack(spacing: 6) {
                            TravelFee(row: row)
                            if marksHeld && row.card.held {
                                HeldTag()
                            }
                        }
                        TripKindChips(kinds: row.kinds)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            if expanded {
                TravelDetails(row: row)
                    .padding(.leading, size.isAccessibilitySize ? 0 : 56)
            }
        }
        .padding(.vertical, 2)
    }
}

private struct TravelFee: View {
    let row: Travel.Row

    var body: some View {
        if row.charges {
            FeeBadge(text: row.fee)
        } else {
            Text(row.fee)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(.tint)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Color("AccentColor").opacity(0.14), in: Capsule())
                .fixedSize()
        }
    }
}

// "Dining 4%", "Hotels 2%": small, in a wrapping row.
private struct TripKindChips: View {
    let kinds: [String]

    var body: some View {
        if !kinds.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(kinds, id: \.self) { kind in
                    Text(kind)
                        .font(.caption.weight(.medium))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(.fill.tertiary, in: Capsule())
                }
            }
        }
    }
}

private struct TravelDetails: View {
    let row: Travel.Row

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(row.why)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            ForEach(row.conditions, id: \.self) {
                Text($0)
                    .font(.footnote)
                    .foregroundStyle(Color.caution)
            }
            NavigationLink(value: Route.card(row.card.id)) {
                HStack(spacing: 8) {
                    Text(row.card.shortName)
                        .font(.footnote.weight(.semibold))
                    Spacer(minLength: 0)
                    RowChevron()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .navigationLinkIndicatorVisibility(.hidden)
        }
        .transition(.opacity)
    }
}

struct HeldTag: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let held = model.home?.held {
            Text(held)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.inkSecondary)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(.fill.tertiary, in: Capsule())
                .fixedSize()
        }
    }
}

// Phone protection or rental car coverage: which of the person's cards
// carry it and how, a tap to the answer for the bill or the rental, and
// every card that has it, open when none of theirs does.
struct ProtectionView: View {
    @Environment(AppModel.self) private var model
    let id: String
    @State private var screen: ProtectionScreen?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var open: Set<String> = []
    @State private var everyOpen: Bool?

    private struct Key: Equatable {
        let revision: Int
        let attempt: Int
    }

    var body: some View {
        Group {
            if let screen {
                list(screen)
            } else if let failure {
                LoadFailed(title: model.home?.failed.answer ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .featureTitle(screen?.title ?? (id == "phone" ? model.home?.titles.phone : model.home?.titles.rental) ?? "")
        .task(id: Key(revision: model.revision, attempt: attempt)) {
            do {
                screen = try await model.protection(id)
                failure = nil
            } catch {
                failure = error.localizedDescription
            }
        }
        .sensoryFeedback(.selection, trigger: open)
    }

    private func list(_ p: ProtectionScreen) -> some View {
        List {
            if !p.yours.isEmpty {
                Section {
                    ForEach(p.yours) { row in
                        ProtectionRowView(row: row, rateLabel: p.rateLabel, businessLabel: p.businessLabel, expanded: open.contains(row.id)) { toggle(row.id) }
                    }
                } header: {
                    SectionTitle(p.yoursTitle)
                }
                .surfaceRows()
            } else if let none = p.none {
                Section {
                    Label(none, systemImage: "shield.slash")
                        .foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }

            Section {
                RowLink(value: Route.answer(p.answer.query)) {
                    Text(p.answer.title)
                }
            }
            .surfaceRows()

            Section {
                DisclosureGroup(isExpanded: Binding(get: { everyOpen ?? p.everyOpen }, set: { everyOpen = $0 })) {
                    ForEach(p.every) { row in
                        ProtectionRowView(row: row, marksHeld: true, rateLabel: p.rateLabel, businessLabel: p.businessLabel, expanded: open.contains("every|\(row.id)")) { toggle("every|\(row.id)") }
                    }
                } label: {
                    LabeledContent(p.everyTitle) { Text(String(p.every.count)).foregroundStyle(Color.inkSecondary) }
                        .font(.body.weight(.semibold))
                }
            }
            .surfaceRows()

            if !p.conditions.isEmpty {
                Section {
                    DisclosureGroup(p.conditionsTitle) {
                        ForEach(p.conditions, id: \.self) {
                            Text($0)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                }
                .surfaceRows()
            }
        }
        .listSectionSpacing(.compact)
        .cardBackdrop((p.yours.first ?? p.every.first).map { [$0.card.art] } ?? [])
    }

    private func toggle(_ id: String) {
        withAnimation(.snappy) {
            if open.contains(id) { open.remove(id) } else { open.insert(id) }
        }
    }
}

// One card's coverage: primary or secondary, its limits, and what it earns
// on the bill or the rental; the issuer's own condition one tap away.
private struct ProtectionRowView: View {
    let row: ProtectionScreen.Card
    var marksHeld = false
    let rateLabel: String
    let businessLabel: String
    let expanded: Bool
    let toggle: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    private var name: some View {
        WholeWords(row.card.shortName, narrow: row.card.narrowName)
            .font(.body.weight(.semibold))
            .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var rate: some View {
        if let rate = row.rate {
            Text("\(Text(rate).font(.body.weight(.semibold)).foregroundStyle(.tint))\(Text(" \(rateLabel)").font(.caption).foregroundStyle(Color.inkSecondary))")
                .fixedSize()
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: toggle) {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                    : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
                layout {
                    CardArtView(art: row.card.art, width: 44)
                        .padding(.top, 2)
                    VStack(alignment: .leading, spacing: 4) {
                        if size.isAccessibilitySize {
                            VStack(alignment: .leading, spacing: 2) {
                                name
                                rate
                            }
                        } else {
                            BesideName(alignment: .firstTextBaseline, spacing: 8, below: 2, words: NameFit.longestWord(row.card.shortName, size)) {
                                name
                            } lead: {
                                name
                            } trail: { _ in
                                rate
                            }
                        }
                        FlowLayout(spacing: 6) {
                            if let coverage = row.coverage {
                                CoverageTag(text: coverage, strong: row.coverage == "Primary")
                            }
                            if row.business {
                                CoverageTag(text: businessLabel, strong: false)
                            }
                            if marksHeld && row.card.held {
                                HeldTag()
                            }
                        }
                        if !row.terms.isEmpty {
                            Text(row.terms)
                                .font(.caption)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            if expanded {
                VStack(alignment: .leading, spacing: 6) {
                    if let note = row.note {
                        Text(note)
                            .font(.footnote)
                            .foregroundStyle(Color.caution)
                    }
                    NavigationLink(value: Route.card(row.card.id)) {
                        HStack(spacing: 8) {
                            Text(row.card.shortName)
                                .font(.footnote.weight(.semibold))
                            Spacer(minLength: 0)
                            RowChevron()
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .navigationLinkIndicatorVisibility(.hidden)
                }
                .padding(.leading, size.isAccessibilitySize ? 0 : 56)
                .transition(.opacity)
            }
        }
        .padding(.vertical, 2)
    }
}

struct CoverageTag: View {
    let text: String
    let strong: Bool

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(strong ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(strong ? AnyShapeStyle(Color("AccentColor").opacity(0.14)) : AnyShapeStyle(.fill.tertiary), in: Capsule())
            .fixedSize()
    }
}
