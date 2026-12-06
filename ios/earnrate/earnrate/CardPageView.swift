import SwiftUI

// A card's page: what it earns, its offer, credits and fees, as the site's
// card page and Claude's search_cards say them.
struct CardPageView: View {
    @Environment(AppModel.self) private var model
    let id: String
    // Opened from a fee reminder: scrolled to Keep or replace, already asked.
    var keepFirst = false

    @State private var page: CardPage?
    @State private var worth: FeeWorth?
    // Whether the fee is worth it is extra: when it can't be worked out,
    // the section is left out rather than shown loading.
    @State private var worthFailed = false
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
    @Environment(\.openURL) private var openURL

    private var held: Bool { model.walletCards.contains { $0.id == id } }

    var body: some View {
        Group {
            if let page {
                ScrollViewReader { proxy in
                    content(page)
                        .onAppear {
                            guard keepFirst, page.keep != nil, !scrolled else { return }
                            scrolled = true
                            Task {
                                try? await Task.sleep(for: .milliseconds(350))
                                withAnimation { proxy.scrollTo(Self.keepAnchor, anchor: .top) }
                            }
                        }
                }
            } else if let failure {
                ContentUnavailableView("Couldn't open this card", systemImage: "exclamationmark.triangle", description: Text(failure).foregroundStyle(Color.inkSecondary))
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(page.map(title) ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barWidth = $0 }
        .task(id: model.revision) {
            watching = OfferWatch.isWatching(id)
            do {
                page = try await model.cardPage(id)
            } catch {
                failure = error.localizedDescription
                return
            }
            guard page?.feeWorthLater == true else { return }
            worth = model.cachedFeeWorth(id)
            if worth == nil {
                do {
                    worth = try await model.feeWorth(id)
                    worthFailed = false
                } catch {
                    worthFailed = true
                }
            }
        }
        .refusalAlert($refusal)
        .sheet(isPresented: $comparing) {
            ComparePickerSheet(first: id)
                .tint(Color("AccentColor"))
        }
    }

    // The bar cuts a long title with an ellipsis, inside a word: where the
    // short name can't fit beside the back button, the narrow one is used.
    private func title(_ page: CardPage) -> String {
        let font = UIFont.preferredFont(forTextStyle: .headline)
        let needed = (page.shortName as NSString).size(withAttributes: [.font: font]).width
        return needed <= barWidth - 96 ? page.shortName : page.narrowName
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
                        Text(page.name)
                            .font(.title2.bold())
                            .foregroundStyle(Color.primary)
                            .accessibilityAddTraits(.isHeader)
                        Text("\(page.issuer) · \(page.fee)")
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    .multilineTextAlignment(.center)
                    HStack(spacing: 10) {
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
                }
                .frame(maxWidth: .infinity)
                .measuredWidth($width)
                .textCase(nil)
                .padding(.bottom, 8)
            }

            Group {
                if held {
                    Section {
                        NavigationLink(value: Route.settings(id, nil)) {
                            Label("Settings", systemImage: "slider.horizontal.3")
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

                Section {
                    Text(page.fee)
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
                    SectionTitle("Issuer's pages")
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
                LabeledContent {
                    EmptyView()
                } label: {
                    Text("Can you get it again?").font(.subheadline.weight(.semibold))
                    Text(offer.again).foregroundStyle(Color.inkSecondary)
                }
                if let note = offer.note {
                    DisclosureGroup("Who can get it") {
                        Text(note).font(.subheadline)
                    }
                }
                if let history = page.offerHistory {
                    LabeledContent {
                        EmptyView()
                    } label: {
                        Text("Offer history").font(.subheadline.weight(.semibold))
                        Text(history).foregroundStyle(Color.inkSecondary)
                    }
                }
                if let watch = page.watch {
                    watchRow(watch)
                }
            } header: {
                SectionTitle("Public welcome offer")
            } footer: {
                Text(offer.mayDiffer).foregroundStyle(Color.inkSecondary)
            }
        } else if let history = page.offerHistory {
            Section {
                Text(history)
            } header: {
                SectionTitle("Offer history")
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
                ForEach(page.credits, id: \.self) { Text($0) }
            } header: {
                SectionTitle("Statement credits")
            }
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
                if let worth, let lead = worth.lead {
                    FeeWorthRows(worth: worth, lead: lead)
                } else {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                }
            } header: {
                SectionTitle("Is the fee worth it?")
            }
        }

        if let keep = page.keep {
            KeepOrReplaceSection(id: id, keep: keep, asked: keepFirst)
                .id(Self.keepAnchor)
        }
    }

}

// Whether the fee is worth it: the monthly spending it comes out ahead
// from as tiles, toned against typical spending, and the engine's sentences
// one tap away.
private struct FeeWorthRows: View {
    let worth: FeeWorth
    let lead: String
    @State private var more = false

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(worth.tilesLead ?? lead)
                .font(.subheadline.weight(.semibold))
            NumberTiles(tiles: worth.tiles.map { tile in
                NumberTile(label: tile.label, value: tile.value, per: tile.per, tone: Self.tone(tile.tone))
            })
            if let typical = worth.typical {
                Label(typical, systemImage: "person.fill")
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .padding(.vertical, 4)
        let lines = [worth.why].compactMap { $0 } + worth.more
        if !lines.isEmpty {
            DisclosureGroup(worth.moreTitle, isExpanded: $more) {
                ForEach(lines, id: \.self) {
                    Text($0)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .font(.subheadline)
        }
    }

    private static func tone(_ tone: String) -> NumberTile.Tone {
        switch tone {
        case "good": .good
        case "weak": .weak
        default: .plain
        }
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
