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
    @State private var fee: FeeCheck?
    // Whether the fee is worth it is extra: when it can't be worked out,
    // the section is left out rather than shown loading.
    @State private var feeFailed = false
    // The fee section after a tap, from what `fee` worked out; until then,
    // `fee`'s own.
    @State private var feeView: FeeCheckScreen?
    @State private var feeAsks = 0
    // The level tried here, never saved; nil is as the section opens.
    @State private var level: String?
    // The credits tried on a card not held; nil is as the section opens.
    // Never saved.
    @State private var whatIf: [String]?
    // Every fold in the section starts closed.
    @State private var creditsOpen = false
    @State private var detailsOpen = false
    @State private var spendingLines: [String] = []
    @State private var rowsOpen = false
    @State private var moreOpen = false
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
    private static let feeEnd = "fee-end"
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
                        // `#fee` scrolls to the fee section. Joined by `&`: `use` opens
                        // its credits, `why` what covers it, `more` the perks behind
                        // "and N more"; `cards` or `baseline` picks what it's compared
                        // with, `level=rarely` a level, `pick=a,b` only those credits
                        // of a card not held.
                        .onChange(of: fee?.section.view?.headline) {
                            guard fee != nil, !scrolled, let detail = model.screenshotDetail, detail.hasPrefix("\(id)#") else { return }
                            let parts = detail.dropFirst(id.count + 1).split(separator: "&").map(String.init)
                            guard parts.contains("fee") else { return }
                            scrolled = true
                            for part in parts {
                                switch part {
                                case "use": creditsOpen = true
                                case "why":
                                    detailsOpen = true
                                    rowsOpen = true
                                case "more":
                                    detailsOpen = true
                                    moreOpen = true
                                case "cards", "baseline": model.setFeeAgainst(part)
                                default:
                                    if part.hasPrefix("level=") { level = String(part.dropFirst(6)) }
                                    if part.hasPrefix("pick=") { whatIf = part.dropFirst(5).split(separator: ",").map(String.init) }
                                }
                            }
                            // As a fee reminder opens it; with `at=header` the tile's
                            // first row low, so the heading above it shows; `at=bars`
                            // the two bars at the top; `at=tap` (`credits`, `rows`,
                            // `perks`) that part under the bar; `low`
                            // the section's end at the bottom.
                            let at = parts.first { $0.hasPrefix("at=") }.map { String($0.dropFirst(3)) }
                            let (target, place): (String, UnitPoint) = if parts.contains("low") {
                                (Self.feeEnd, .bottom)
                            } else if at == "header" {
                                (Self.feeAnchor, UnitPoint(x: 0.5, y: 0.85))
                            } else if let at {
                                ("fee-\(at)", UnitPoint(x: 0.5, y: 0.12))
                            } else {
                                (Self.feeAnchor, Self.headingAt)
                            }
                            Task {
                                for pause in [350, 1200] {
                                    try? await Task.sleep(for: .milliseconds(pause))
                                    proxy.scrollTo(target, anchor: place)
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
            if let was = fee?.held, was != held {
                fee = nil
                feeView = nil
                whatIf = nil
            } else {
                await showFee()
            }
            if let cached = model.cachedFeeCheck(id) {
                fee = cached
            } else {
                do {
                    #if DEBUG
                    let clock = ContinuousClock()
                    let began = clock.now
                    defer { print("fee check for \(id) in \(began.duration(to: clock.now))") }
                    #endif
                    let found = try await model.feeCheck(id)
                    guard revision == model.revision else { return }
                    fee = found
                    feeFailed = false
                } catch {
                    guard revision == model.revision else { return }
                    feeFailed = true
                    return
                }
            }
            await showFee()
        }
        .onChange(of: level) { Task { await showFee() } }
        .onChange(of: whatIf) { Task { await showFee() } }
        .onChange(of: model.feeAgainst) { Task { await showFee() } }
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
            HStack(spacing: 8) {
                FeatureBadge(feature: .compare)
                Text(page.compare)
            }
        }
        .buttonStyle(PlateButtonStyle())
    }

    private func dayOneLabel(_ title: String) -> some View {
        HStack(spacing: 10) {
            FeatureBadge(feature: .dayOne)
            Text(title)
        }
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
                        if let dayOne = page.dayOne {
                            RowLink(value: Route.dayOne(id, preview: false)) {
                                dayOneLabel(dayOne)
                            }
                        }
                    }
                } else if let dayOne = page.dayOne {
                    Section {
                        RowLink(value: Route.dayOne(id, preview: true)) {
                            dayOneLabel(dayOne)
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
        if page.feeWorthLater && !feeFailed && (fee == nil || fee?.section.view != nil) {
            let view = feeView ?? opening
            Section {
                if let fee, let view {
                    feeRows(page, fee.section, view)
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                }
            } header: {
                SectionTitle(fee?.section.title ?? "Is the fee worth it?")
            }
        }
    }

    // The section's rows, short until someone digs: what it's compared
    // with, the headline, the bar and the result, then the tap, and the
    // folds, every one closed.
    @ViewBuilder private func feeRows(_ page: CardPage, _ section: FeeCheckSection, _ view: FeeCheckScreen) -> some View {
        // Rows that read as one: the first is short at every text size, so a
        // scroll to it can leave the heading in view above (a tall row lands
        // with its heading under the bar).
        // The comparison shown, which is the remembered one unless its view
        // failed and the section fell back to the engine's own.
        if let choice = view.against {
            FeeCheckAgainst(against: choice, selected: Binding(get: { choice.selected }, set: { model.setFeeAgainst($0) }))
                .listRowInsets(EdgeInsets(top: 16, leading: 20, bottom: 0, trailing: 20))
                .listRowSeparator(.hidden, edges: .bottom)
                .id(Self.feeAnchor)
            FeeCheckHeadline(view: view)
                .listRowInsets(EdgeInsets(top: 20, leading: 20, bottom: 0, trailing: 20))
                .listRowSeparator(.hidden)
        } else {
            FeeCheckHeadline(view: view)
                .listRowInsets(EdgeInsets(top: 16, leading: 20, bottom: 0, trailing: 20))
                .listRowSeparator(.hidden, edges: .bottom)
                .id(Self.feeAnchor)
        }
        FeeCheckSummary(view: view)
            .listRowInsets(EdgeInsets(top: 12, leading: 20, bottom: 16, trailing: 20))
            .listRowSeparator(.hidden, edges: .top)
            .id("fee-bars")
        if let tap = view.tap {
            FeeCheckTap(tap: tap, selected: Binding(get: { level ?? tap.selected }, set: { level = $0 }))
                .id("fee-tap")
        }
        if held {
            if let marks = page.creditUse, let words = view.credits {
                CreditUseDisclosure(id: id, marks: CreditMarks(title: words.title, summary: words.summary, tiles: marks.tiles, enroll: marks.enroll), expanded: $creditsOpen)
                    .id("fee-credits")
            }
        } else if let marks = view.marks {
            CreditUseDisclosure(id: id, marks: marks, expanded: $creditsOpen) { tile in
                var picked = whatIf ?? marks.tiles.filter { $0.answer == "used" }.map(\.id)
                if let at = picked.firstIndex(of: tile.id) { picked.remove(at: at) } else { picked.append(tile.id) }
                whatIf = picked
            }
            .id("fee-credits")
        }
        DisclosureGroup(isExpanded: $detailsOpen) {
            if let line = view.breakEven {
                Text(line)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !view.rows.items.isEmpty {
                FeeCheckRows(rows: view.rows, expanded: $rowsOpen)
                    .id("fee-rows")
            }
            if let notCounted = view.notCounted {
                FeeCheckNotCounted(title: section.notCountedTitle, shown: notCounted.shown, more: view.more, fewer: view.fewer, rest: notCounted.more, expanded: $moreOpen)
                    .id("fee-perks")
            }
            if !view.counted.isEmpty {
                DisclosureGroup(section.countedTitle) {
                    ForEach(view.counted + ownSpending(view), id: \.self) {
                        Text($0)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
            }
        } label: {
            Text("Details").font(.subheadline)
        }
        .id(Self.feeEnd)
        .task(id: "\(model.spendingRevision)|\(model.spendingEvidenceRevision)") {
            spendingLines = await model.savedSpendingBasis()?.lines ?? []
        }
    }

    // Where the saved amounts come from, only while the section counts them:
    // the spending level at Yours, not a level or brand spending tried here.
    private func ownSpending(_ view: FeeCheckScreen) -> [String] {
        guard let tap = view.tap, tap.kind == "spending", (level ?? tap.selected) == "typical" else { return [] }
        return spendingLines
    }

    // The section as `fee` opened it, with the engine's own comparison: held
    // back while the one the phone remembers is worked out, so it doesn't
    // flash first.
    private var opening: FeeCheckScreen? {
        guard let view = fee?.section.view else { return nil }
        if let pick = model.feeAgainst, let choice = view.against, choice.selected != pick { return nil }
        return view
    }

    // The fee section for the level, comparison and credits picked, from
    // what was worked out: a held card's credits as marked in the wallet, a
    // card not held's as tried here. Should that fail, the section as `fee`
    // opened, whatever comparison is remembered: never one left from before,
    // and never a spinner that doesn't end.
    private func showFee() async {
        guard let fee, let basis = fee.basis else {
            feeView = fee?.section.view
            return
        }
        let picked = held ? (page?.creditUse?.tiles.filter { $0.answer == "used" }.map(\.id) ?? []) : whatIf
        feeAsks += 1
        let ask = feeAsks
        let next = try? await model.feeCheckView(basis, level: level, picked: picked, against: model.feeAgainst)
        guard ask == feeAsks else { return }
        withAnimation(.snappy) { feeView = next ?? fee.section.view }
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
// `columns` keeps that many to a row where they fit, however few the tiles.
struct CreditGrid<Item: Identifiable, Tile: View>: View {
    let items: [Item]
    let words: [String]
    let font: Font
    let tileWidth: CGFloat
    let reserve: CGFloat
    var columns = 1
    @ViewBuilder let tile: (Item) -> Tile
    @State private var width: CGFloat = 0
    @State private var longestWord: CGFloat = 0
    private let spacing: CGFloat = 8

    private var perRow: Int {
        let fit = Int((width + spacing) / (tileWidth + spacing))
        var n = max(1, min(3, items.count, fit), min(columns, fit))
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

    // A hyphenated credit name breaks between words only, never at its hyphen.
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
