import SwiftUI

// A card's page: what it earns, its offer, credits and fees, as the site's
// card page and Claude's search_cards say them.
struct CardPageView: View {
    @Environment(AppModel.self) private var model
    let id: String
    // Opened from a fee reminder: scrolled to whether the fee is worth it.
    var feeFirst = false
    // Opened from an offer watch: scrolled to the welcome offer.
    var offerFirst = false

    @State private var page: CardPage?
    @State private var worth: FeeWorth?
    // Whether the fee is worth it is extra: when it can't be worked out,
    // the section is left out rather than shown loading.
    @State private var worthFailed = false
    // The fee section after a tap, from what `worth` worked out; until
    // then, `worth`'s own.
    @State private var feeView: FeeView?
    @State private var feeAsks = 0
    @State private var level = "typical"
    // "no-fee" or "others": a held card's comparison, never saved.
    @State private var against = "no-fee"
    @State private var whyOpen = false
    // The credits tried on a card not held; nil is every one. Never saved.
    @State private var whatIf: [String]?
    @State private var creditsOpen = false
    @State private var failure: String?
    @State private var refusal: String?
    @State private var removal: Removal?
    @State private var comparing = false
    @State private var width: CGFloat = 400
    @State private var barWidth: CGFloat = 390
    @State private var watching = false
    @State private var watchRefused = false
    @State private var scrolled = false
    private static let feeAnchor = "fee"
    // A heading scrolled to the very top sits under the bar; a quarter of
    // the way down it shows at every text size, as a digest tap's does.
    private static let headingAt = UnitPoint(x: 0.5, y: 0.25)
    private static let creditsAnchor = "credits"
    private static let offerAnchor = "offer"
    @Environment(\.openURL) private var openURL

    private var held: Bool { model.walletCards.contains { $0.id == id } }

    var body: some View {
        Group {
            if let page {
                ScrollViewReader { proxy in
                    content(page)
                        .onAppear {
                            guard !scrolled else { return }
                            let anchor = if feeFirst, page.feeWorthLater {
                                Self.feeAnchor
                            } else if offerFirst, page.offer != nil || page.offerHistory != nil {
                                Self.offerAnchor
                            } else {
                                String?.none
                            }
                            guard let anchor else { return }
                            scrolled = true
                            Task {
                                // Again once whether the fee is worth it has loaded:
                                // the page grows after the first scroll.
                                for pause in [350, 1500] {
                                    try? await Task.sleep(for: .milliseconds(pause))
                                    withAnimation { proxy.scrollTo(anchor, anchor: Self.headingAt) }
                                }
                            }
                        }
                        #if DEBUG
                        .task {
                            guard model.screenshotDetail == "\(id)#credits" else { return }
                            try? await Task.sleep(for: .milliseconds(350))
                            proxy.scrollTo(Self.creditsAnchor, anchor: .top)
                        }
                        // `#fee` scrolls to the fee section, `#use` opens its credits
                        // too, `#pick=a,b` tries only those credits of a card not held,
                        // `#others` compares it with the other cards, `#why` with
                        // where it adds open.
                        .onChange(of: worth?.section.view?.verdict) {
                            guard worth != nil, !scrolled, let detail = model.screenshotDetail, detail.hasPrefix("\(id)#") else { return }
                            let part = String(detail.dropFirst(id.count + 1))
                            guard ["fee", "use", "others", "why"].contains(part) || part.hasPrefix("pick=") else { return }
                            scrolled = true
                            if part == "use" { creditsOpen = true }
                            if part == "others" || part == "why" { against = "others" }
                            if part == "why" { whyOpen = true }
                            if part.hasPrefix("pick=") { whatIf = part.dropFirst(5).split(separator: ",").map(String.init) }
                            Task {
                                for pause in [350, 1200] {
                                    try? await Task.sleep(for: .milliseconds(pause))
                                    proxy.scrollTo(Self.feeAnchor, anchor: Self.headingAt)
                                }
                            }
                        }
                        #endif
                }
            } else if let failure {
                ContentUnavailableView("Couldn't open this card", systemImage: "exclamationmark.triangle", description: Text(failure).foregroundStyle(Color.inkSecondary))
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.canvas.ignoresSafeArea())
            }
        }
        .navigationTitle(page.map(title) ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barWidth = $0 }
        .task(id: model.revision) {
            // A result for an older wallet is dropped: a cancelled task
            // still runs to its end, and could land after the newer one.
            let revision = model.revision
            watching = OfferWatch.isWatching(id)
            do {
                let loaded = try await model.cardPage(id)
                guard revision == model.revision else { return }
                page = loaded
            } catch {
                guard revision == model.revision else { return }
                failure = error.localizedDescription
                return
            }
            guard page?.feeWorthLater == true else { return }
            // After a wallet change the last answer stays up until the new
            // one is in, so marking a credit used here doesn't fold the
            // section away under the tap: a held card's marks count at once
            // on what was worked out, which they don't change. One worked out
            // before the card was added or removed is for the other kind of
            // card, so the section shows loading until the new one is in.
            if let mode = worth?.mode, (mode == "not-held") == held {
                worth = nil
                feeView = nil
            } else {
                await showFee()
            }
            if let cached = model.cachedFeeWorth(id) {
                worth = cached
            } else {
                do {
                    #if DEBUG
                    let clock = ContinuousClock()
                    let began = clock.now
                    defer { print("fee worth for \(id) in \(began.duration(to: clock.now))") }
                    #endif
                    let found = try await model.feeWorth(id)
                    guard revision == model.revision else { return }
                    worth = found
                    worthFailed = false
                } catch {
                    guard revision == model.revision else { return }
                    worthFailed = true
                    return
                }
            }
            await showFee()
        }
        .onChange(of: level) { Task { await showFee() } }
        .onChange(of: whatIf) { Task { await showFee() } }
        .onChange(of: against) { Task { await showFee() } }
        .refusalAlert($refusal)
        .closedFromOutside($comparing)
        .sheet(isPresented: $comparing) {
            ComparePickerSheet(first: id)
                .tint(Color("AccentColor"))
        }
    }

    private func title(_ page: CardPage) -> String {
        NameFit.barTitle([page.shortName], barWidth: barWidth) ?? page.narrowName
    }

    @ViewBuilder
    private func actions(_ page: CardPage) -> some View {
        if !held {
            Button {
                Task { refusal = await model.add(id) }
            } label: {
                Label("Add to My wallet", systemImage: "plus.circle")
            }
            .buttonStyle(AccentButtonStyle())
        }
        Button {
            comparing = true
        } label: {
            Label(page.compare, systemImage: "rectangle.on.rectangle")
        }
        .buttonStyle(PlateButtonStyle())
    }

    private func content(_ page: CardPage) -> some View {
        List {
            Section {
            } header: {
                VStack(spacing: 14) {
                    CardFace(art: page.art, name: page.shortName, narrow: page.narrowName, width: heroWidth, shine: true, lifted: true)
                        .modifier(CardTilt())
                        .padding(.top, 8)
                        .accessibilityHidden(true)
                    VStack(spacing: 4) {
                        WholeWords(page.name, narrow: page.narrowName)
                            .font(.title2.bold())
                            .foregroundStyle(Color.primary)
                            .accessibilityAddTraits(.isHeader)
                        Text("\(page.issuer) · \(page.fee)")
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    .multilineTextAlignment(.center)
                    // Side by side while both fit on one line, else one over
                    // the other: a button's word never breaks.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 10) { actions(page) }
                        VStack(spacing: 10) { actions(page) }
                    }
                }
                .frame(maxWidth: .infinity)
                .measuredWidth($width)
                .textCase(nil)
                .padding(.bottom, 8)
            }

            Group {
                if held {
                    Section {
                        RowLink(value: Route.settings(id, nil)) {
                            Text("Settings")
                        }
                    }
                }

                if !page.earning.isEmpty {
                    Section {
                        ForEach(Array(zip(page.earningShort, page.earning)), id: \.1) { short, line in
                            EarnLine(line: short, spoken: line)
                        }
                    } header: {
                        SectionTitle(page.earningCurrency.map { "Earns \($0)" } ?? "Earns")
                    } footer: {
                        if let note = page.ratesNote { Text(note).foregroundStyle(Color.inkSecondary) }
                    }
                }

                // Someone who has the card wants its credits and whether
                // it's worth keeping before an offer for new cardholders.
                if held {
                    whatItGives(page)
                    welcomeOffer(page)
                } else {
                    welcomeOffer(page)
                    whatItGives(page)
                }

                // The yearly fee is under the card's name already.
                Section {
                    Text(page.foreignFee)
                    LabeledContent("Network") { Text(page.network).foregroundStyle(Color.inkSecondary) }
                } header: {
                    SectionTitle("Fees")
                }

                if !page.changes.isEmpty {
                    Section {
                        DisclosureGroup("Recent changes") {
                            ForEach(page.changes, id: \.self) {
                                Text($0)
                                    .font(.subheadline)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                        }
                    }
                }

                Section {
                    ForEach(page.sources, id: \.self) { source in
                        if let url = URL(string: source) {
                            Link(destination: url) {
                                SourceLabel(url: url)
                            }
                        }
                    }
                } header: {
                    SectionTitle("Bank's pages")
                } footer: {
                    Text(page.checked)
                        .foregroundStyle(Color.inkSecondary)
                        .endsList(!held)
                }

                if held {
                    Section {
                        Button("Remove from My wallet", systemImage: "minus.circle", role: .destructive) {
                            Task {
                                do {
                                    removal = try await model.removal(id)
                                } catch {
                                    refusal = error.localizedDescription
                                }
                            }
                        }
                        .destructiveText()
                        // On the button, so the question points at it.
                        .confirmationDialog(removal?.title ?? "", isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }), titleVisibility: .visible) {
                            if let removal {
                                Button(removal.remove, role: .destructive) { remove(keep: false) }
                                if let keep = removal.keep {
                                    Button(keep) { remove(keep: true) }
                                }
                            }
                        }
                    }
                }
            }
            .surfaceRows()
        }
        .listSectionSpacing(.compact)
        .cardBackdrop([page.art])
        .washedBar([page.art])
    }

    private var heroWidth: CGFloat { min(width - 72, 320) }

    private func remove(keep: Bool) {
        Task {
            refusal = await model.remove(id, keep: keep)
            removal = nil
            if refusal == nil { model.showWalletAfterRemoving() }
        }
    }

    @ViewBuilder private func welcomeOffer(_ page: CardPage) -> some View {
        if let offer = page.offer {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(offer.terms)
                    Text(offer.asOf)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                }
                DisclosureGroup("Who can get it") {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(offer.again)
                        if let note = offer.note { Text(note) }
                    }
                    .font(.subheadline)
                }
                if let history = page.offerHistory {
                    DisclosureGroup("Offer history") {
                        Text(history).font(.subheadline)
                    }
                }
                if let watch = page.watch {
                    watchRow(watch)
                }
            } header: {
                SectionTitle("Public welcome offer")
                    .id(Self.offerAnchor)
            } footer: {
                Text(offer.mayDiffer).foregroundStyle(Color.inkSecondary)
            }
        } else if let history = page.offerHistory {
            Section {
                Text(history)
            } header: {
                SectionTitle("Offer history")
                    .id(Self.offerAnchor)
            }
        }
    }

    // "Tell me when this offer goes up", kept on this phone.
    @ViewBuilder private func watchRow(_ watch: CardPage.Watch) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Toggle(watch.label, isOn: Binding(get: { watching }, set: { on in
                watching = on
                Task {
                    let done = await model.watchOffer(id, on)
                    watching = OfferWatch.isWatching(id)
                    watchRefused = !done
                }
            }))
            Text(watch.note)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            if watchRefused && model.notificationsDenied {
                Text(watch.denied)
                    .font(.footnote)
                    .foregroundStyle(Color.caution)
                Button(watch.openSettings) {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
                .font(.footnote.weight(.semibold))
                .buttonStyle(.borderless)
            }
        }
        .sensoryFeedback(.selection, trigger: watching)
    }

    @ViewBuilder private func whatItGives(_ page: CardPage) -> some View {
        if !page.credits.isEmpty {
            Section {
                CreditTiles(credits: page.credits)
            } header: {
                SectionTitle("Statement credits")
            }
            .id(Self.creditsAnchor)
        }

        if !page.perks.isEmpty {
            Section {
                ForEach(page.perks, id: \.self) { Text($0) }
            } header: {
                SectionTitle("Also")
            }
        }

        if !page.protections.isEmpty {
            Section {
                ForEach(page.protections) { ProtectionDisclosure(row: $0) }
            } header: {
                SectionTitle("Protections")
            }
        }

        // Worked out after the page shows; gone if the card has none.
        if page.feeWorthLater && !worthFailed && (worth == nil || worth?.section.view != nil) {
            Section {
                if let worth, let view = feeView ?? worth.section.view {
                    // Two rows that read as one: the first is short at every
                    // text size, so a scroll to it can leave the heading in
                    // view above (a tall row lands with its heading under
                    // the bar).
                    FeeHeadline(view: view)
                        .listRowInsets(EdgeInsets(top: 15, leading: 20, bottom: 0, trailing: 20))
                        .listRowSeparator(.hidden, edges: .bottom)
                        .id(Self.feeAnchor)
                    FeeSummary(view: view)
                        .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 15, trailing: 20))
                        .listRowSeparator(.hidden, edges: .top)
                    if let breakdown = view.breakdown {
                        FeeBreakdown(breakdown: breakdown, expanded: $whyOpen)
                    }
                    if held {
                        if let marks = page.creditUse {
                            CreditUseDisclosure(id: id, marks: marks, expanded: $creditsOpen)
                        }
                    } else if let marks = view.credits {
                        CreditUseDisclosure(id: id, marks: marks, expanded: $creditsOpen) { tile in
                            var picked = whatIf ?? marks.tiles.map(\.id)
                            if let at = picked.firstIndex(of: tile.id) { picked.remove(at: at) } else { picked.append(tile.id) }
                            whatIf = picked
                        }
                    }
                    if let spending = view.spending {
                        FeeSpending(spending: spending, level: $level)
                    }
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                }
            } header: {
                VStack(alignment: .leading, spacing: 10) {
                    SectionTitle(worth?.section.title ?? "Is the fee worth it?")
                    if let choice = (feeView ?? worth?.section.view)?.against {
                        FeeAgainst(against: choice, selected: $against)
                    }
                }
            }

            if let section = worth?.section, let view = feeView ?? section.view, !view.counted.isEmpty {
                Section {
                    DisclosureGroup(section.countedTitle) {
                        ForEach(view.counted, id: \.self) {
                            Text($0)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .font(.subheadline)
                }
            }
        }
    }

    // The fee section for the spending level and credits picked, from what
    // was worked out: a held card's credits as marked in the wallet, a card
    // not held's as tried here. Should that fail, the section as `worth`
    // opened, never one left from before.
    private func showFee() async {
        guard let worth, let basis = worth.basis else {
            feeView = nil
            return
        }
        let picked = held ? (page?.creditUse?.tiles.filter { $0.answer == "used" }.map(\.id) ?? []) : whatIf
        feeAsks += 1
        let ask = feeAsks
        let next = try? await model.feeWorthView(basis, level: level, picked: picked, against: against)
        guard ask == feeAsks else { return }
        withAnimation(.snappy) { feeView = next }
    }
}

// Whether the fee is worth it at a glance: the verdict, one yearly figure
// and what it's against, then a bar of extra earning (blue) and the credits
// counted (green) against a tick at the fee, the unfilled part credits not
// counted, and what each is under it.
private struct FeeHeadline: View {
    let view: FeeView

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(view.verdict)
                .font(.footnote.weight(.semibold))
                .textCase(.uppercase)
                .foregroundStyle(FeeSummary.color(view.tone))
            Text(view.figure)
                .font(.figure(.largeTitle))
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(view.verdict). \(view.figure)")
    }
}

private struct FeeSummary: View {
    let view: FeeView

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(view.note)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
            FeeBar(bar: view.bar)
                .padding(.top, 10)
            FeeLegend(legend: view.legend)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(view.note)
        .accessibilityValue(view.spoken)
    }

    static func color(_ tone: String) -> Color {
        switch tone {
        case "good": .positive
        case "weak": .caution
        case "plain": .inkSecondary
        default: .maybe
        }
    }
}

private struct FeeBar: View {
    let bar: FeeView.Bar

    var body: some View {
        GeometryReader { g in
            let width = g.size.width
            let top = max(bar.extra + bar.all, bar.mark, 1)
            let x = { (dollars: Double) in width * min(max(dollars / top, 0), 1) }
            let track = RoundedRectangle(cornerRadius: 6, style: .continuous)
            ZStack(alignment: .leading) {
                track.fill(.fill.tertiary)
                HStack(spacing: 0) {
                    Rectangle().fill(Color.blue).frame(width: x(bar.extra))
                    Rectangle().fill(Color.positive).frame(width: x(bar.credits))
                }
                .frame(width: width, alignment: .leading)
                .clipShape(track)
                Capsule().fill(.primary)
                    .frame(width: 2, height: 30)
                    .offset(x: min(max(x(bar.mark) - 1, 0), width - 2))
            }
            .frame(height: 22)
            .frame(maxHeight: .infinity)
        }
        .frame(height: 30)
        .animation(.snappy, value: bar)
        .accessibilityHidden(true)
    }
}

// "■ Extra points $28   ■ Credits $240   Fee $325" on one line while it
// fits, else one under another.
private struct FeeLegend: View {
    let legend: [FeeView.Legend]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                ForEach(Array(legend.enumerated()), id: \.element) { at, item in
                    if at > 0 { Spacer(minLength: 0) }
                    entry(item).fixedSize()
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                ForEach(legend, id: \.self) {
                    entry($0).fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .font(.caption)
        .foregroundStyle(Color.inkSecondary)
        .accessibilityHidden(true)
    }

    private func entry(_ item: FeeView.Legend) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            if let dot = Self.dot(item.kind) {
                RoundedRectangle(cornerRadius: 2).fill(dot)
                    .frame(width: 8, height: 8)
            }
            Text(item.label) + Text(" ") + Text(item.value).bold().foregroundStyle(.primary)
        }
    }

    private static func dot(_ kind: String) -> Color? {
        switch kind {
        case "extra": .blue
        case "credits": .positive
        default: nil
        }
    }
}

// "Compared with": a no-fee card or the person's other cards, tried here,
// never saved.
private struct FeeAgainst: View {
    let against: FeeView.Against
    @Binding var selected: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(against.label)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
                .textCase(nil)
            Picker(against.label, selection: $selected) {
                ForEach(against.options) { Text($0.name).tag($0.id) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
        }
        .sensoryFeedback(.selection, trigger: selected)
    }
}

// Where a card held with others adds to them: a row a spending line, the
// line and both rates, and the dollars it adds on the right.
private struct FeeBreakdown: View {
    @Environment(\.dynamicTypeSize) private var size
    let breakdown: FeeView.Breakdown
    @Binding var expanded: Bool

    var body: some View {
        // At the accessibility sizes the dollars go under the line, so no
        // word is cut to make room beside it.
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        DisclosureGroup(isExpanded: $expanded) {
            ForEach(breakdown.rows, id: \.self) { row in
                layout {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.label)
                            .font(.subheadline.weight(.semibold))
                        if !row.detail.isEmpty {
                            Text(row.detail)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    Text(row.value)
                        .font(.subheadline.weight(row.zero ? .regular : .semibold))
                        .foregroundStyle(row.zero ? Color.inkSecondary : Color.primary)
                        .fixedSize()
                }
                .accessibilityElement(children: .combine)
            }
        } label: {
            Text(breakdown.title)
                .font(.subheadline)
        }
    }
}

// Less, Typical or More of the card's bonus spending: tried here, never
// saved.
private struct FeeSpending: View {
    let spending: FeeView.Spending
    @Binding var level: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(spending.label)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            Picker(spending.label, selection: $level) {
                ForEach(spending.levels) { Text($0.name).tag($0.id) }
            }
            .pickerStyle(.segmented)
            .labelsHidden()
            Text(spending.hint)
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 4)
        .sensoryFeedback(.selection, trigger: level)
    }
}

// Credits as tiles, as many to a row as fit (one at the largest text
// sizes), each one's sentence a tap away. A tile is as tall as the tallest
// in its row.
private struct CreditTiles: View {
    let credits: [CardPage.Credit]
    @ScaledMetric(relativeTo: .footnote) private var tileWidth: CGFloat = 96

    var body: some View {
        CreditGrid(items: credits, words: credits.map { CreditTile.label($0.name) }, font: .footnote, tileWidth: tileWidth, reserve: CreditTile.inset * 2) {
            CreditTile(credit: $0)
        }
    }
}

// The card page's rule for credit tiles, wherever they show: as many to a
// row as `tileWidth` allows, up to three and no more than there are, fewer
// when a label's longest word (in `font`) wouldn't fit a tile's line once
// `reserve` (the tile's padding and anything beside the label) is taken.
struct CreditGrid<Item: Identifiable, Tile: View>: View {
    let items: [Item]
    let words: [String]
    let font: Font
    let tileWidth: CGFloat
    let reserve: CGFloat
    @ViewBuilder let tile: (Item) -> Tile
    @State private var width: CGFloat = 0
    @State private var longestWord: CGFloat = 0
    private let spacing: CGFloat = 8

    private var perRow: Int {
        var n = max(1, min(3, items.count, Int((width + spacing) / (tileWidth + spacing))))
        while n > 1 && columnWidth(n) - reserve < longestWord {
            n -= 1
        }
        return n
    }

    private func columnWidth(_ n: Int) -> CGFloat {
        (width - spacing * CGFloat(n - 1)) / CGFloat(n)
    }

    var body: some View {
        let perRow = perRow
        // Each cell gets its column's width: measured at any other width, a
        // label that wraps further makes its row taller than the list row
        // was sized for, and the tiles run over the section's edges.
        let cell: CGFloat? = width > 0 ? max(columnWidth(perRow), 0) : nil
        Grid(horizontalSpacing: spacing, verticalSpacing: spacing) {
            ForEach(Array(stride(from: 0, to: items.count, by: perRow)), id: \.self) { start in
                GridRow {
                    ForEach(items[start..<min(start + perRow, items.count)]) {
                        tile($0).frame(width: cell)
                    }
                    ForEach(0..<max(0, start + perRow - items.count), id: \.self) { _ in
                        Color.clear.frame(width: cell).gridCellUnsizedAxes(.vertical)
                    }
                }
            }
        }
        // Its whole height, so the list row never clips the last tile.
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(alignment: .topLeading) {
            Text(words.flatMap { $0.split(separator: " ") }.joined(separator: "\n"))
                .font(font)
                .fixedSize()
                .hidden()
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { longestWord = $0 }
        }
        .padding(.vertical, 6)
    }
}

private struct CreditTile: View {
    let credit: CardPage.Credit
    @State private var open = false
    static let inset: CGFloat = 10

    // "DoorDash non-restaurant" breaks between words only.
    static func label(_ name: String) -> String {
        name.replacingOccurrences(of: "-", with: "\u{2011}")
    }

    var body: some View {
        Button { open = true } label: {
            VStack(alignment: .leading, spacing: 2) {
                if let worth = credit.worth {
                    Text(worth)
                        .font(.figure(.headline))
                        .foregroundStyle(.tint)
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                        .fixedSize(horizontal: false, vertical: true)
                }
                WholeWords(Self.label(credit.name))
                    .font(.footnote)
                    .foregroundStyle(Color.primary)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(Self.inset)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(credit.name)
        .accessibilityValue(credit.worth ?? "")
        .accessibilityAddTraits(.isButton)
        .infoPopover(isPresented: $open, title: nil, lines: [credit.text])
        .sensoryFeedback(.selection, trigger: open)
    }
}

// An earning line with its rate pulled out front, when it starts with one
// ("4x at restaurants"); VoiceOver says the whole line, points and all.
private struct EarnLine: View {
    let line: String
    let spoken: String
    @Environment(\.dynamicTypeSize) private var size
    @ScaledMetric(relativeTo: .title3) private var rateWidth: CGFloat = 44

    var body: some View {
        if let split = Self.split(line) {
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
            layout {
                Text(split.rate)
                    .font(.figure(.title3))
                    .foregroundStyle(.tint)
                    .frame(minWidth: size.isAccessibilitySize ? nil : rateWidth, alignment: .leading)
                Text(split.rest)
                    .font(.subheadline)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
        } else {
            Text(line)
                .accessibilityLabel(spoken)
        }
    }

    private static func split(_ line: String) -> (rate: String, rest: String)? {
        guard let space = line.firstIndex(of: " ") else { return nil }
        let rate = String(line[..<space])
        guard rate.range(of: #"^\d+(\.\d+)?(x|%)$"#, options: .regularExpression) != nil else { return nil }
        return (rate, String(line[line.index(after: space)...]))
    }
}

// An issuer's page: its site, and under it the page's path, since one
// issuer's pages share a host ("americanexpress.com" three times).
private struct SourceLabel: View {
    let url: URL

    var body: some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(host)
                Text(url.path())
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
                    .lineLimit(1)
                    .truncationMode(.middle)
            }
        } icon: {
            Image(systemName: "safari")
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(host)
        .accessibilityHint(url.path())
    }

    private var host: String {
        let host = url.host() ?? url.absoluteString
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }
}
