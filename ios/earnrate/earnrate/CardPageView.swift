import SwiftUI

// A card's page: what it earns, its offer, credits and fees, as the site's
// card page and Claude's search_cards say them.
struct CardPageView: View {
    @Environment(AppModel.self) private var model
    let id: String
    // Opened from a fee reminder: scrolled to Keep or replace, already asked.
    var keepFirst = false
    // Opened from an offer watch: scrolled to the welcome offer.
    var offerFirst = false

    @State private var page: CardPage?
    @State private var worth: FeeWorth?
    // Whether the fee is worth it is extra: when it can't be worked out,
    // the section is left out rather than shown loading.
    @State private var worthFailed = false
    // Keep or replace, worked out on opening for a saved fee card: its bars
    // carry the card's figure, so the fee section keeps its own only when
    // there's no answer.
    @State private var keepAnswer: KeepAnswer?
    @State private var keepDone = false
    @State private var keepFailure: String?
    @State private var keepAttempt = 0
    // Held alone, Keep or replace waits for its button.
    @State private var keepAsked = false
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
    private static let keepAnchor = "keep"
    private static let feeAnchor = "fee"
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
                            let anchor = if keepFirst, page.keep != nil {
                                Self.keepAnchor
                            } else if offerFirst, page.offer != nil || page.offerHistory != nil {
                                Self.offerAnchor
                            } else {
                                String?.none
                            }
                            guard let anchor else { return }
                            scrolled = true
                            Task {
                                // A heading scrolled to the very top sits under the bar.
                                // Again once the fee and Keep or replace have loaded
                                // above it: they grow after the first scroll.
                                let at = anchor == Self.offerAnchor ? UnitPoint(x: 0.5, y: 0.25) : .top
                                for pause in [350, 1500] {
                                    try? await Task.sleep(for: .milliseconds(pause))
                                    withAnimation { proxy.scrollTo(anchor, anchor: at) }
                                }
                            }
                        }
                        #if DEBUG
                        .task {
                            guard model.screenshotDetail == "\(id)#credits" else { return }
                            try? await Task.sleep(for: .milliseconds(350))
                            proxy.scrollTo(Self.creditsAnchor, anchor: .top)
                        }
                        .onChange(of: worth?.verdict) {
                            guard worth != nil, !scrolled, ["\(id)#fee", "\(id)#use"].contains(model.screenshotDetail) else { return }
                            scrolled = true
                            if model.screenshotDetail == "\(id)#use" { creditsOpen = true }
                            Task {
                                try? await Task.sleep(for: .milliseconds(350))
                                proxy.scrollTo(Self.feeAnchor, anchor: .top)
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
            // section away under the tap.
            if let cached = model.cachedFeeWorth(id) {
                worth = cached
            } else {
                do {
                    let found = try await model.feeWorth(id)
                    guard revision == model.revision else { return }
                    worth = found
                    worthFailed = false
                } catch {
                    guard revision == model.revision else { return }
                    worthFailed = true
                }
            }
        }
        .task(id: "\(model.revision)|\(keepAttempt)|\(page?.keep?.onOpen ?? false)|\(keepAsked || keepFirst)") {
            guard let keep = page?.keep, keep.onOpen || keepAsked || keepFirst else { return }
            #if DEBUG
            let clock = ContinuousClock()
            let began = clock.now
            defer { print("keep or replace for \(id) in \(began.duration(to: clock.now))") }
            #endif
            let revision = model.revision
            do {
                let answer = try await model.keepOrReplace(id)
                guard revision == model.revision else { return }
                keepAnswer = answer
                keepFailure = nil
            } catch is CancellationError {
                return
            } catch {
                guard revision == model.revision else { return }
                keepAnswer = nil
                keepFailure = error.localizedDescription
            }
            keepDone = true
        }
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
        if page.feeWorthLater && !worthFailed && (worth == nil || worth?.text != nil) {
            Section {
                if let worth, worth.verdict != nil {
                    FeeWorthRows(worth: worth, below: keepCarriesFigure(page, worth) ? worth.below : nil) {
                        if let marks = page.creditUse {
                            CreditUseDisclosure(id: id, marks: marks, expanded: $creditsOpen)
                        }
                    }
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                }
            } header: {
                SectionTitle("Is the fee worth it?")
            }
            .id(Self.feeAnchor)
        }

        if let keep = page.keep, !keepDone || keepAnswer != nil || keepFailure != nil {
            KeepOrReplaceSection(keep: keep, answer: keepAnswer, failure: keepFailure, working: keep.onOpen || keepAsked || keepFirst, asked: keepFirst) {
                keepAsked = true
            } retry: {
                keepFailure = nil
                keepDone = false
                keepAttempt += 1
            }
            .id(Self.keepAnchor)
        }
    }

    // Whether Keep or replace, just below, shows (or is still working out)
    // the held card's verdict and figure, in place of the fee section's own.
    // Without an answer the fee section keeps both: never none, never two.
    private func keepCarriesFigure(_ page: CardPage, _ worth: FeeWorth) -> Bool {
        worth.below != nil && page.keep != nil && keepFailure == nil && (keepAnswer != nil || !keepDone)
    }

}

// Whether the fee is worth it: a verdict and one yearly figure, a meter to
// where the credits break even, a row each for using none, some or all of
// them, and what's counted one tap away. With `below`, that line alone, no
// verdict: Keep or replace, just below, has the held card's. `credits` (the
// credits used, folded away) goes just above what's counted.
private struct FeeWorthRows<Credits: View>: View {
    let worth: FeeWorth
    let below: String?
    @ViewBuilder let credits: () -> Credits
    @State private var counted = false
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if let below {
            Text(below)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, 4)
        } else {
            own
        }
        credits()
        if !worth.counted.isEmpty {
            DisclosureGroup(worth.countedTitle, isExpanded: $counted) {
                ForEach(worth.counted, id: \.self) {
                    Text($0)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .font(.subheadline)
        }
    }

    @ViewBuilder private var own: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let verdict = worth.verdict {
                Text(verdict)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Self.color(worth.tone))
            }
            if let figure = worth.figure {
                Text(figure)
                    .font(.figure(.title))
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let note = worth.figureNote {
                Text(note)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let meter = worth.meter {
                FeeMeter(meter: meter)
                    .padding(.top, 8)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        ForEach(worth.rows, id: \.self) { row in
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
            layout {
                Text(row.label)
                if !size.isAccessibilitySize { Spacer(minLength: 0) }
                Text(row.value)
                    .font(.body.weight(.semibold))
                    .foregroundStyle(Self.color(row.tone))
                    .multilineTextAlignment(size.isAccessibilitySize ? .leading : .trailing)
            }
            .accessibilityElement(children: .combine)
        }
        if let typical = worth.typical {
            Text(typical)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
        }
    }

    private static func color(_ tone: String) -> AnyShapeStyle {
        switch tone {
        case "good": AnyShapeStyle(Color.accentColor)
        case "weak": AnyShapeStyle(Color.inkSecondary)
        default: AnyShapeStyle(.primary)
        }
    }
}

// Credits a year on a bar from $0 to all of them, filled to those used and
// marked where they make up the fee.
private struct FeeMeter: View {
    let meter: FeeWorth.Meter
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let top = max(meter.max, 1)
        let mark = min(max(meter.mark / top, 0), 1)
        VStack(spacing: 4) {
            GeometryReader { g in
                let w = g.size.width
                ZStack(alignment: .leading) {
                    Capsule().fill(.fill.tertiary)
                        .frame(height: 8)
                    if meter.fill > 0 {
                        Capsule().fill(Color.accentColor)
                            .frame(width: max(w * min(meter.fill / top, 1), 8), height: 8)
                    }
                    Rectangle().fill(.primary)
                        .frame(width: 2, height: 18)
                        .offset(x: min(max(w * mark - 1, 0), w - 2))
                }
                .frame(height: 18)
            }
            .frame(height: 18)
            MeterScale(fraction: mark, stacked: size.isAccessibilitySize) {
                Text(meter.lowLabel)
                Text(meter.maxLabel)
                Text(meter.markLabel)
            }
            .font(.caption)
            .foregroundStyle(Color.inkSecondary)
        }
        .accessibilityHidden(true)
    }
}

// The low and high labels at the ends and the third centered at `fraction`
// of the width, kept clear of both; on a line of its own under them when
// there's no room between, or at the accessibility sizes, where three
// labels on one line read as one ("$0 Break even $1,420").
private struct MeterScale: Layout {
    let fraction: Double
    var stacked = false

    private func between(_ width: CGFloat, _ subviews: Subviews) -> Bool {
        let total = subviews.map { $0.sizeThatFits(.unspecified).width }.reduce(0, +)
        return total + 16 <= width
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? 0
        let heights = subviews.map { $0.sizeThatFits(.unspecified).height }
        let line = heights.max() ?? 0
        let wraps = subviews.count > 2 && (stacked || !between(width, subviews))
        return CGSize(width: width, height: wraps ? line + (heights.last ?? 0) + 2 : line)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard subviews.count >= 2 else { return }
        let low = subviews[0].sizeThatFits(.unspecified)
        let high = subviews[1].sizeThatFits(.unspecified)
        subviews[0].place(at: CGPoint(x: bounds.minX, y: bounds.minY), proposal: .unspecified)
        subviews[1].place(at: CGPoint(x: bounds.maxX - high.width, y: bounds.minY), proposal: .unspecified)
        guard subviews.count > 2 else { return }
        let mid = subviews[2].sizeThatFits(.unspecified)
        let x = bounds.minX + bounds.width * fraction - mid.width / 2
        if !stacked && between(bounds.width, subviews) {
            let lo = bounds.minX + low.width + 8
            let hi = bounds.maxX - high.width - 8 - mid.width
            subviews[2].place(at: CGPoint(x: min(max(x, lo), hi), y: bounds.minY), proposal: .unspecified)
        } else {
            let y = bounds.minY + max(low.height, high.height) + 2
            let clamped = min(max(x, bounds.minX), max(bounds.maxX - mid.width, bounds.minX))
            subviews[2].place(at: CGPoint(x: clamped, y: y), proposal: ProposedViewSize(width: bounds.width, height: nil))
        }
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
