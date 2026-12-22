import SwiftUI

// Best setups: every card alone and the best pairs on typical spending, as
// the site's Best setups works them out from scratch. It's the slowest answer
// in the app, so it runs on the engine off the main thread while a progress
// view shows, and is kept until the wallet or the filters change.
struct BestSetupsView: View {
    @Environment(AppModel.self) private var model
    @State private var setups: BestSetups?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var waiting = false
    @State private var open: Set<String> = []
    @State private var refusal: String?

    private struct Key: Equatable {
        let filters: NextFilters
        let revision: Int
        let attempt: Int
    }

    var body: some View {
        Group {
            if let failure {
                LoadFailed(title: model.home?.failed.answer ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else if let setups {
                #if DEBUG
                ScrollViewReader { proxy in
                    list(setups)
                        .task {
                            guard let group = model.screenshotDetail, ["members", "pairs"].contains(group) else { return }
                            try? await Task.sleep(for: .milliseconds(350))
                            proxy.scrollTo(group, anchor: .top)
                        }
                }
                #else
                list(setups)
                #endif
            } else {
                progress
            }
        }
        .featureTitle(setups?.title ?? model.home?.working.setups ?? "")
        .toolbar {
            if let menu = setups?.filters {
                ToolbarItem(placement: .primaryAction) {
                    FiltersMenu(menu: menu, refusal: $refusal)
                }
            }
        }
        .task(id: Key(filters: model.filters, revision: model.revision, attempt: attempt)) {
            if let ready = model.cachedSetups() {
                setups = ready
                failure = nil
                waiting = false
                return
            }
            await slowAnswer($waiting) {
                try await model.bestSetups()
            } landed: {
                switch $0 {
                case .success(let ready):
                    setups = ready
                    failure = nil
                case .failure(let error): failure = error.localizedDescription
                }
            }
        }
        .speaksWait(waiting, done: failure == nil ? setups.map { $0.callout ?? $0.singles.first?.name ?? "" } : nil)
        .sensoryFeedback(.selection, trigger: open)
        .refusalAlert($refusal)
    }

    private var progress: some View {
        ProgressView {
            Text(model.home?.working.setups ?? "")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func list(_ s: BestSetups) -> some View {
        List {
            if let callout = s.callout {
                Section {
                    Label(callout, systemImage: "info.circle")
                }
                .surfaceRows()
            }
            Section {
                ForEach(s.singles) { row in
                    SetupRowView(row: row, held: s.held, expanded: open.contains(row.key), toggle: { toggle(row.key) }, refusal: $refusal)
                }
            } header: {
                VStack(alignment: .leading, spacing: 12) {
                    InfoChip(label: s.about, lines: [s.basis])
                        .textCase(nil)
                        .padding(.horizontal, -6)
                    SectionTitle(s.singlesTitle)
                }
            }
            .surfaceRows()

            if !s.memberRows.isEmpty {
                Section {
                    ForEach(s.memberRows) { row in
                        RowLink(value: Route.card(row.card.id)) {
                            MemberSetupRow(row: row)
                        }
                    }
                } header: {
                    SectionTitle(s.membersTitle)
                        .id("members")
                }
                .surfaceRows()
            }

            if s.pairsNote != nil || !s.pairs.isEmpty {
                Section {
                    if let note = s.pairsNote {
                        Text(note)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    ForEach(s.pairs) { row in
                        SetupRowView(row: row, held: s.held, expanded: open.contains(row.key), toggle: { toggle(row.key) }, refusal: $refusal)
                    }
                } header: {
                    SectionTitle(s.pairsTitle)
                        .id("pairs")
                }
                .surfaceRows()
            }

            Section {
                FigureDetails(title: s.howTitle, lines: s.how)
            }
            .surfaceRows()
        }
        .listSectionSpacing(.compact)
        .cardBackdrop([])
        .dimmedWhile(waiting)
        .overlay {
            if waiting {
                ProgressView()
                    .controlSize(.large)
            }
        }
        .animation(.default, value: waiting)
    }

    private func toggle(_ key: String) {
        withAnimation(.snappy) {
            if open.contains(key) { open.remove(key) } else { open.insert(key) }
        }
    }
}

// A card or a pair: what it nets a year after fees; a tap shows how, with a
// link to each card's page.
private struct SetupRowView: View {
    let row: BestSetups.Row
    let held: String
    let expanded: Bool
    let toggle: () -> Void
    @Binding var refusal: String?
    @Environment(\.dynamicTypeSize) private var size
    @ScaledMetric(relativeTo: .caption) private var firstWidth: CGFloat = 84

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: toggle) {
                line
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            if let split = row.split {
                Text(split)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let sites = row.sites {
                Label(sites, systemImage: "airplane")
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if expanded { details }
        }
        .contextMenu {
            ForEach(row.cards) { card in
                NavigationLink(value: Route.card(card.id)) {
                    Label(card.shortName, systemImage: "creditcard")
                }
            }
        }
    }

    // From XL up, one under another: beside the figure a pair's names have
    // too little room and break inside a word.
    private var line: some View {
        let stacked = size >= .xLarge
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        return layout {
            HStack(spacing: -14) {
                ForEach(row.cards) { card in
                    CardArtView(art: card.art, width: 44)
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.name)
                    .font(.body.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)
                if row.cards.contains(where: \.held) {
                    Text(held)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.tint)
                }
                Text(row.fee)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if !stacked { Spacer(minLength: 8) }
            VStack(alignment: stacked ? .leading : .trailing, spacing: 0) {
                HStack(alignment: .firstTextBaseline, spacing: 1) {
                    Text(row.net)
                        .font(.title3.weight(.semibold))
                    Text(row.per)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                }
                // Wraps within about 7em, as the site's does: one line as
                // wide as it is long widened the column and squeezed the
                // card's name.
                if let first = row.first {
                    Text(first)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                        .multilineTextAlignment(stacked ? .leading : .trailing)
                        .frame(width: firstWidth, alignment: stacked ? .leading : .trailing)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .fixedSize()
        }
        .accessibilityElement(children: .combine)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(row.warnings, id: \.self) { Warning(text: $0) }
            ForEach(row.lines, id: \.self) {
                Text($0)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let note = row.eligibility {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(Color.caution)
            }
            if let ask = row.ask {
                AskField(ask: ask, refusal: $refusal)
            }
            ForEach(row.cards) { card in
                NavigationLink(value: Route.card(card.id)) {
                    HStack(spacing: 8) {
                        Text(card.shortName)
                            .font(.footnote.weight(.semibold))
                        Spacer(minLength: 0)
                        RowChevron()
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .navigationLinkIndicatorVisibility(.hidden)
            }
        }
        .transition(.opacity)
    }
}

// A card that needs a membership, where it would place: its art and name,
// the membership as a tag, and what it nets a year. From XXXL up, one under
// another, as a single card's row does at the accessibility sizes: beside
// the figure the tag had too little room and broke inside its words. At the
// accessibility sizes the tag drops its icon for the same reason.
private struct MemberSetupRow: View {
    let row: BestSetups.MemberRow
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size >= .xxxLarge {
                VStack(alignment: .leading, spacing: 6) {
                    if !size.isAccessibilitySize {
                        CardArtView(art: row.card.art, width: 44)
                    }
                    name
                    if size.isAccessibilitySize {
                        Text(row.membership)
                            .font(.caption.weight(.medium))
                            .foregroundStyle(Color.inkSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                    } else {
                        MembershipTag(text: row.membership)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    figure
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
                HStack(alignment: .center, spacing: 12) {
                    CardArtView(art: row.card.art, width: 44)
                    VStack(alignment: .leading, spacing: 4) {
                        name
                        MembershipTag(text: row.membership)
                    }
                    Spacer(minLength: 6)
                    figure
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var name: some View {
        WholeWords(row.card.shortName, narrow: row.card.narrowName)
            .font(.body.weight(.semibold))
    }

    private var figure: some View {
        HStack(alignment: .lastTextBaseline, spacing: 1) {
            Text(row.net)
                .font(.figure(.title3))
            Text(row.per)
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
        }
        .fixedSize()
    }
}
