import SwiftUI

// Next card: every card ranked by what it adds over its first two years with
// its welcome offer (to the saved cards, or on its own with none), as the
// site's "A new card" and compare_welcome_offers rank them, with the reward
// kinds as chips over them: the best offer, two more, and the rest on their
// own page, so the tools under them never move.
struct NextCardTab: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.nextPath) {
            EngineGate {
                NextCardList()
            }
            .navigationTitle("Next card")
            .navigationBarTitleDisplayMode(size.isAccessibilitySize ? .inline : .automatic)
            .earnrateDestinations()
        }
    }
}

private struct NextCardList: View {
    @Environment(AppModel.self) private var model
    @State private var comparing = false

    var body: some View {
        NextCardAnswer { next, waiting, clear in
            ScrollViewReader { reader in
                List {
                    Section {
                        Group {
                            if next.rows.isEmpty {
                                NoOffers(next: next, clear: clear)
                            } else {
                                TopOffers(next: next)
                            }
                        }
                        .dimmedWhile(waiting)
                        // Tighter than the system's, so the tools' first row
                        // clears the tab bar on a 6.1-inch phone.
                        .listRowInsets(EdgeInsets(top: 11, leading: 20, bottom: 11, trailing: 20))
                    } header: {
                        NextChips(chips: next.chips)
                    }
                    .surfaceRows()

                    NextTools(tools: next.tools, footer: next.mayDiffer) { open($0) }

                    Section {
                        DisclosureGroup(next.howTitle) {
                            ForEach([next.lead, next.basis] + next.how, id: \.self) {
                                Text($0)
                                    .font(.footnote)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                        }
                        RowLink(value: Route.bonusRules) {
                            LinkRow(title: next.rules.title, text: next.rules.text)
                        }
                    }
                    .surfaceRows()
                }
                .listSectionSpacing(.compact)
                .environment(\.defaultMinListRowHeight, 0)
                .cardBackdrop(next.rows.first.map { [$0.card.art] } ?? [])
                #if DEBUG
                .onAppear {
                    // `-EarnrateOpen next:plans`: scrolled to the tools.
                    guard model.screenshotDetail == "plans" else { return }
                    Task {
                        try? await Task.sleep(for: .seconds(1))
                        reader.scrollTo(NextTools.id, anchor: .top)
                    }
                }
                #endif
            }
        }
        .closedFromOutside($comparing)
        .sheet(isPresented: $comparing) {
            ComparePickerSheet(first: nil)
                .tint(Color("AccentColor"))
        }
    }

    private func open(_ tool: NextTools.Tool) {
        switch tool {
        case .setups: model.nextPath.append(.bestSetups)
        case .compare: comparing = true
        case .big: model.nextPath.append(.bigPurchase)
        case .abroad: model.nextPath.append(.travel)
        case .phone, .rental: model.nextPath.append(.protection(tool.rawValue))
        }
    }
}

// Every offer, in the tab's order and under its filters, each opening in
// place to its years, minimum spend, history and who can get the bonus.
struct NextOffersView: View {
    @State private var open: Set<String> = []
    @State private var refusal: String?

    var body: some View {
        NextCardAnswer { next, waiting, clear in
            List {
                Section {
                    Group {
                        if next.rows.isEmpty {
                            NoOffers(next: next, clear: clear)
                        }
                        ForEach(next.rows) { row in
                            OfferRowView(row: row, expanded: open.contains(row.id), toggle: { toggle(row.id) }, refusal: $refusal)
                        }
                    }
                    .dimmedWhile(waiting)
                } header: {
                    NextChips(chips: next.chips)
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        ForEach(next.allMembers, id: \.self) { Text($0.amountsWhole) }
                        Text(next.mayDiffer)
                    }
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
                    .padding(.top, 4)
                    .endsList()
                }
                .surfaceRows()
            }
            .cardBackdrop(next.rows.first.map { [$0.card.art] } ?? [])
            .featureTitle(next.allTitle)
        }
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.selection, trigger: open)
        .refusalAlert($refusal)
    }

    private func toggle(_ id: String) {
        withAnimation(.snappy) {
            if open.contains(id) { open.remove(id) } else { open.insert(id) }
        }
    }
}

// Next card's answer for the filters on, for the tab and the page of every
// offer: the same one, so a filter tapped on either is worked out once.
private struct NextCardAnswer<Content: View>: View {
    @Environment(AppModel.self) private var model
    @ViewBuilder let content: (_ next: NextCard, _ waiting: Bool, _ clear: @escaping () -> Void) -> Content
    @State private var next: NextCard?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var waiting = false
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
            } else if let next {
                content(next, waiting) {
                    Task { refusal = await model.clearFilters(next.filters) }
                }
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .toolbar {
            if let menu = next?.filters {
                ToolbarItem(placement: .primaryAction) {
                    FiltersMenu(menu: menu, refusal: $refusal, chipsShown: true)
                }
            }
        }
        // Before the first frame: a page pushed, or gone back to after its
        // filter changed on the other, never shows a spinner or the old one.
        .onAppear { _ = showKept() }
        .task(id: Key(filters: model.filters, revision: model.revision, attempt: attempt)) {
            if !showKept() {
                await slowAnswer($waiting) {
                    try await model.nextCard()
                } landed: {
                    switch $0 {
                    case .success(let ready):
                        next = ready
                        failure = nil
                    case .failure(let error): failure = error.localizedDescription
                    }
                }
            }
            await model.warmNextCardChips()
        }
        .speaksWait(waiting, done: failure == nil ? next.map(Self.spoken) : nil)
        .refusalAlert($refusal)
    }

    private func showKept() -> Bool {
        guard let ready = model.cachedNextCard() else { return false }
        next = ready
        failure = nil
        waiting = false
        return true
    }

    private static func spoken(_ next: NextCard) -> String {
        if let nothing = next.noMatch?.title ?? next.empty { return nothing }
        return next.rows.first.map { "\($0.card.shortName), \($0.totalLabel)" } ?? ""
    }
}

// The tab's offers: the best one big, the next in rows, the rest a page away.
private struct TopOffers: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    @ScaledMetric private var scale: CGFloat = 1
    let next: NextCard

    var body: some View {
        let shown = next.rows.prefix(next.shown)
        if let best = shown.first {
            BestOffer(row: best, about: next.about, title: next.lead, lines: [next.basis]) {
                model.nextPath.append(.card(best.card.id))
            }
            .alignmentGuide(.listRowSeparatorLeading) { _ in nameColumn }
        }
        ForEach(shown.dropFirst()) { row in
            Button {
                model.nextPath.append(.card(row.card.id))
            } label: {
                OfferLine(row: row, name: row.card.narrowName)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .alignmentGuide(.listRowSeparatorLeading) { _ in row.id == shown.last?.id ? 0 : nameColumn }
        }
        ForEach(next.members, id: \.self) {
            Text($0.amountsWhole)
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let more = next.moreLabel {
            RowLink(value: Route.nextOffers) {
                Text(more)
                    .foregroundStyle(.tint)
                    .frame(minHeight: 24)
            }
        }
    }

    private var nameColumn: CGFloat {
        size.isAccessibilitySize ? 0 : OfferLine.artWidth * min(scale, 2) + OfferLine.gap
    }
}

private extension String {
    // "+$533" never breaks after its plus.
    var amountsWhole: String { replacingOccurrences(of: "+$", with: "+\u{2060}$") }
}

// In the offers' place when none is ahead: why, and the filters' way out.
private struct NoOffers: View {
    let next: NextCard
    let clear: () -> Void

    var body: some View {
        if let noMatch = next.noMatch {
            VStack(spacing: 12) {
                Text(noMatch.title)
                    .multilineTextAlignment(.center)
                Button(noMatch.clear, action: clear)
                    .buttonStyle(AccentButtonStyle())
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 16)
        } else if let empty = next.empty {
            Text(empty)
        }
    }
}

// The best next card: the card, what it adds, its offer. A tap opens the
// card's page; the (i) beside the amount says what the figures are.
private struct BestOffer: View {
    let row: NextCard.Row
    let about: String
    let title: String
    let lines: [String]
    let open: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 8) {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
                    : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
                layout {
                    CardArtView(art: row.card.art, width: size.isAccessibilitySize ? 200 : 124, shine: true, scales: false)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.card.narrowName)
                            .font(.body.weight(.semibold))
                            .fixedSize(horizontal: false, vertical: true)
                        amount
                    }
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text(row.offerShort)
                        .font(.subheadline)
                        .fixedSize(horizontal: false, vertical: true)
                    OfferTerms(row: row)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.card.shortName)
        .accessibilityValue(row.spokenTerms)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(.default, open)
        // Its own button over the row's: one inside the other's label never
        // gets the tap.
        .overlayPreferenceValue(InfoSpot.self) { spot in
            GeometryReader { proxy in
                if let spot {
                    let place = proxy[spot]
                    FigureInfo(label: about, title: title, lines: lines)
                        .position(x: place.midX, y: place.midY)
                }
            }
        }
        .padding(.top, 4)
    }

    // "+$710 /2 yrs" on a line where it fits, else the period under the
    // figure; the figure never breaks.
    private var amount: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 2) {
                total.fixedSize()
                per.fixedSize()
            }
            VStack(alignment: .leading, spacing: 0) {
                total.fixedSize()
                per.fixedSize()
            }
            VStack(alignment: .leading, spacing: 0) {
                total
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                per
            }
        }
    }

    private var total: some View {
        Text(row.total)
            .font(.figure(.title))
            .foregroundStyle(row.ineligible == nil ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
    }

    private var per: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text(row.per)
            Image(systemName: "info.circle")
                .hidden()
                .anchorPreference(key: InfoSpot.self, value: .bounds) { $0 }
        }
        .font(.subheadline)
        .foregroundStyle(Color.inkSecondary)
    }
}

private struct InfoSpot: PreferenceKey {
    static let defaultValue: Anchor<CGRect>? = nil

    static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) {
        value = value ?? nextValue()
    }
}

private struct FigureInfo: View {
    let label: String
    let title: String
    let lines: [String]
    @State private var open = false

    var body: some View {
        Button {
            open = true
        } label: {
            Image(systemName: "info.circle")
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityHint("Shows more")
        .infoPopover(isPresented: $open, title: title, lines: lines)
        .sensoryFeedback(.selection, trigger: open)
    }
}

// What else there is to do about a next card, as tiles; as rows at the
// accessibility sizes, where a tile can't hold a word.
private struct NextTools: View {
    enum Tool: String {
        case setups, compare, big, abroad, phone, rental

        var feature: FeatureIdentity {
            switch self {
            case .setups: .bestSetups
            case .compare: .compare
            case .big: .bigPurchase
            case .abroad: .tripPlanner
            case .phone: .phoneProtection
            case .rental: .rentalCarCoverage
            }
        }
    }

    static let id = "tools"
    private static let gap: CGFloat = 8

    let tools: [NextCard.Tool]
    let footer: String
    let open: (Tool) -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Section {
            if size.isAccessibilitySize {
                ForEach(tools) { tool in
                    if let kind = Tool(rawValue: tool.id) {
                        ToolRow(tool: tool) { open(kind) }
                            .id(tool.id == tools.first?.id ? Self.id : tool.id)
                    }
                }
                .surfaceRows()
            } else {
                VStack(spacing: Self.gap) {
                    ForEach(rows, id: \.first?.id) { row in
                        HStack(spacing: Self.gap) {
                            ForEach(row) { tool in
                                if let kind = Tool(rawValue: tool.id) {
                                    ToolTile(tool: tool, feature: kind.feature) { open(kind) }
                                }
                            }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                .id(Self.id)
            }
        } footer: {
            Text(footer)
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
                .padding(.top, 4)
        }
    }

    // Three across until "protection" would break inside a third of a row.
    private var rows: [[NextCard.Tool]] {
        let across = size >= .xxLarge ? 2 : 3
        return stride(from: 0, to: tools.count, by: across).map {
            Array(tools[$0..<min($0 + across, tools.count)])
        }
    }
}

private struct ToolTile: View {
    let tool: NextCard.Tool
    let feature: FeatureIdentity
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 1) {
                FeatureBadge(feature: feature)
                    .padding(.bottom, 6)
                Text(tool.title)
                    .font(.footnote.weight(.semibold))
                if let text = tool.text {
                    Text(text)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .padding(12)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: 20, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint(tool.hint ?? "")
    }
}

private struct ToolRow: View {
    let tool: NextCard.Tool
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(tool.title)
                        .font(.body.weight(.semibold))
                    if let text = tool.text {
                        Text(text)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                Spacer(minLength: 0)
                RowChevron()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint(tool.hint ?? "")
    }
}

// "Offer as of Dec 5, 2026" moves to the next line as a whole, never split
// inside the date.
private extension NextCard.Row {
    var asOfWhole: String { asOf.replacingOccurrences(of: " ", with: "\u{00A0}") }

    var spokenTerms: String {
        [totalLabel, flag, offerShort, fee, asOf].compactMap { $0 }.joined(separator: ". ")
    }
}

// A row that opens another screen: a title and a line under it.
struct LinkRow: View {
    let title: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.body.weight(.semibold))
            Text(text)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
        }
    }
}

// The fee and the offer's day, and why the bonus may not count.
private struct OfferTerms: View {
    let row: NextCard.Row

    var body: some View {
        if let flag = row.flag {
            Text("\(Text("\(row.fee) · \(row.asOfWhole)").foregroundStyle(Color.inkSecondary)) · \(Text("\(Image(systemName: "exclamationmark.triangle.fill"))\u{00A0}\(flag)").foregroundStyle(Color.caution))")
                .font(.caption)
        } else {
            Text("\(row.fee) · \(row.asOfWhole)")
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
        }
    }
}

// One next card in a line or two: its name, what it adds and its offer.
private struct OfferLine: View {
    static let artWidth: CGFloat = 44
    static let gap: CGFloat = 12

    let row: NextCard.Row
    let name: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .top, spacing: Self.gap))
        return layout {
            CardArtView(art: row.card.art, width: Self.artWidth)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 3) {
                if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 2) {
                        title
                        total
                    }
                } else {
                    BesideName(alignment: .firstTextBaseline, spacing: 12, below: 2, words: NameFit.longestWord(name, size)) {
                        title
                    } lead: {
                        title
                    } trail: { _ in
                        total
                    }
                }
                Text(row.offerShort)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
                OfferTerms(row: row)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.card.shortName)
        .accessibilityValue(row.spokenTerms)
    }

    private var title: some View {
        WholeWords(name, narrow: row.card.narrowName)
            .font(.body.weight(.semibold))
            .fixedSize(horizontal: false, vertical: true)
    }

    private var total: some View {
        HStack(alignment: .firstTextBaseline, spacing: 1) {
            Text(row.total)
                .font(.body.weight(.semibold))
                .foregroundStyle(row.ineligible == nil ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
            Text(row.per)
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
        }
        .fixedSize()
    }
}

// One next card: what it adds over two years and its offer, in a line or
// two; a tap shows the years, the minimum spend, the offer's history and
// whether the person can get the bonus, with the card's page a tap further.
private struct OfferRowView: View {
    let row: NextCard.Row
    let expanded: Bool
    let toggle: () -> Void
    @Binding var refusal: String?
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: toggle) {
                OfferLine(row: row, name: row.card.shortName)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            if expanded { details }
        }
        .padding(.vertical, 2)
        .contextMenu {
            NavigationLink(value: Route.card(row.card.id)) {
                Label(row.card.shortName, systemImage: "creditcard")
            }
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let ineligible = row.ineligible {
                Warning(text: ineligible)
            }
            if let minimum = row.minimum, !minimum.reachable {
                Warning(text: minimum.text)
            }
            if let note = row.eligibility {
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(Color.caution)
            }
            if let ask = row.ask {
                AskField(ask: ask, refusal: $refusal)
            }
            if !row.years.isEmpty {
                Text(row.years.joined(separator: " · "))
                    .font(.footnote)
            }
            Text(row.offer)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            if let minimum = row.minimum, minimum.reachable {
                Text(minimum.text)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let history = row.history {
                Text(history)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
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

struct Warning: View {
    let text: String

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: "exclamationmark.triangle.fill")
        }
        .font(.footnote)
        .foregroundStyle(Color.caution)
    }
}

// The month a repeat-bonus note asks for, saved under Cards you've had (or
// on the card held), the same as on the site.
struct AskField: View {
    @Environment(AppModel.self) private var model
    let ask: AskRow
    @Binding var refusal: String?

    var body: some View {
        LabeledContent {
            MonthYearPicker(label: ask.label, months: model.home?.months ?? [], value: nil) { picked in
                guard let picked else { return }
                Task { refusal = await model.editPastCards(["ask": ["ask": ask.ask.json, "month": picked]]) }
            }
        } label: {
            Text(ask.label)
                .font(.subheadline)
        }
    }
}

// Which cards Next card and Best setups compare, as a native menu.
struct FiltersMenu: View {
    @Environment(AppModel.self) private var model
    let menu: FilterMenu
    @Binding var refusal: String?
    // Next card shows the reward kinds and No annual fee as chips.
    var chipsShown = false

    var body: some View {
        @Bindable var model = model
        Menu {
            if !chipsShown {
                Picker(menu.kindLabel, selection: $model.filters.kind) {
                    ForEach(menu.kinds) { kind in
                        Text(kind.label).tag(kind.id)
                    }
                }
                .pickerStyle(.inline)
            }
            Section {
                if !chipsShown {
                    Toggle(menu.noFee.label, isOn: $model.filters.noAnnualFee)
                }
                Toggle(menu.business.label, isOn: $model.filters.business)
            }
            if let issuers = menu.issuers {
                Menu(issuers.title) {
                    ForEach(issuers.rows) { row in
                        Toggle(row.label, isOn: Binding(get: { row.on }, set: { on in
                            let skipped = issuers.rows.filter { $0.id == row.id ? on : $0.on }.map(\.id)
                            Task { refusal = await model.editSettings(["skippedIssuers": skipped]) }
                        }))
                    }
                }
            }
        } label: {
            Label(menu.title, systemImage: menuActive > 0
                ? "line.3.horizontal.decrease.circle.fill"
                : "line.3.horizontal.decrease.circle")
        }
        .accessibilityValue(menuActive > 0 ? String(menuActive) : "")
        .sensoryFeedback(.selection, trigger: model.filters)
    }

    // What the menu itself has turned on, not counting the chips.
    private var menuActive: Int {
        guard chipsShown else { return menu.active }
        return menu.active - (model.filters.kind == "any" ? 0 : 1) - (model.filters.noAnnualFee ? 1 : 0)
    }
}

// Over the offers: the reward kinds and No fee as chips.
private struct NextChips: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let chips: NextCard.Chips

    // At the accessibility sizes one chip can fill the row, so they wrap
    // instead of scrolling off the edge.
    var body: some View {
        Group {
            if size.isAccessibilitySize {
                FlowLayout(spacing: 8) { row }
            } else {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) { row }
                }
                .scrollIndicators(.hidden)
                .scrollClipDisabled()
            }
        }
        .textCase(nil)
        .padding(.horizontal, -20)
        .padding(.bottom, 4)
    }

    @ViewBuilder private var row: some View {
        ForEach(chips.kinds) { kind in
            Chip(label: kind.label, on: model.filters.kind == kind.id) {
                model.filters.kind = kind.id
            }
        }
        Chip(label: chips.noFee, on: model.filters.noAnnualFee) {
            model.filters.noAnnualFee.toggle()
        }
    }
}
