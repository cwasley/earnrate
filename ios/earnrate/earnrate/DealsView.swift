import SwiftUI

// Every saved deal, filtered and searched by the engine
// (`AppModel.dealsList`).
struct DealsView: View {
    @Environment(AppModel.self) private var model
    @State private var filter: DealsFilter
    @State private var query: String
    @State private var screen: DealsScreen?
    @State private var loaded: String // the search `screen` is of
    @State private var failed = false
    @State private var attempt = 0
    @State private var hidden: DealLine.Hidden?
    @State private var refusal: String?

    private static let prompt = "Store"

    private struct Key: Equatable {
        let filter: DealsFilter
        let query: String
        let deals: Int
        let wallet: Int
        let attempt: Int
    }

    init(filter: DealsFilter, query: String) {
        _filter = State(initialValue: filter)
        _query = State(initialValue: query)
        _loaded = State(initialValue: query)
    }

    private var searching: Bool { !query.isEmpty }
    private var key: Key {
        Key(filter: filter, query: query, deals: model.dealsRevision, wallet: model.revision, attempt: attempt)
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let trouble = model.dealsTrouble {
                    Section { DealsTroubleRow(line: trouble) }
                        .surfaceRows()
                } else if let screen {
                    Section {
                        ForEach(DealLine.lines(screen.rows, hidden: hidden)) { line in
                            if line.hidden {
                                HiddenDealRow(store: line.row.store) { show(line.row) }
                            } else {
                                NavigationLink(value: Route.answer(line.row.store, personal: true)) {
                                    DealRow(row: line.row)
                                }
                                .navigationLinkIndicatorVisibility(.hidden)
                                .swipeActions { actions(line.row) }
                            }
                        }
                        if !searching, let empty = screen.empty, hidden == nil {
                            Text(empty).foregroundStyle(Color.inkSecondary)
                        }
                    } header: {
                        if !searching { DealsChips(filters: screen.filters, filter: $filter) }
                    }
                    .surfaceRows()
                }
            }
            .task(id: key) { await load(proxy) }
        }
        .cardBackdrop([])
        .overlay {
            if model.dealsTrouble == nil {
                if failed {
                    LoadFailed(title: "Couldn't load your deals", message: "Try again in a moment.") {
                        failed = false
                        attempt += 1
                    }
                } else if searching, let empty = screen?.empty, hidden == nil {
                    ContentUnavailableView(empty, systemImage: "magnifyingglass")
                }
            }
        }
        .navigationTitle("Deals")
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Update") { model.showingDealsUpdate = true }
                    .disabled(model.dealsHome?.banks.isEmpty != false)
            }
        }
        .searchHintColor(Self.prompt)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: Self.prompt)
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .onChange(of: filter) { hidden = nil }
        .onChange(of: query) { hidden = nil }
        .refusalAlert($refusal)
        #if DEBUG
        // `deals:full#list=hide`: just after Hide deal on the first row.
        .task {
            guard DealsFixture.launched?.screen == "list=hide" else { return }
            try? await Task.sleep(for: .seconds(2))
            if let row = screen?.rows.first { hide(row) }
        }
        #endif
    }

    // A search is of every deal, whichever chip was on. Rows asked for before
    // the chip or the search changed are dropped.
    private func load(_ proxy: ScrollViewProxy? = nil) async {
        let asked = key
        do {
            let next = try await model.dealsList(searching ? .all : filter, query: query)
            guard !Task.isCancelled, asked == key else { return }
            screen = next
            failed = false
            guard loaded != asked.query else { return }
            loaded = asked.query
            // At the bottom, the first row pulls the list to its very top.
            if let first = next.rows.first { proxy?.scrollTo(first.key, anchor: .bottom) }
        } catch {
            guard !Task.isCancelled, asked == key else { return }
            screen = nil
            failed = true
        }
    }

    @ViewBuilder private func actions(_ row: DealsScreen.Row) -> some View {
        Button("Hide deal") { hide(row) }
            .tint(Color.caution)
        if row.marked {
            Button("Not added") { edit(row, .notAdded) }
        } else if !row.added, !row.had {
            Button("I added it") { edit(row, .added) }
                .tint(Color.ember)
        }
    }

    private func hide(_ row: DealsScreen.Row) {
        let index = screen?.rows.firstIndex { $0.key == row.key } ?? 0
        edit(row, .hide) { hidden = DealLine.Hidden(row: row, index: index) }
    }

    private func show(_ row: DealsScreen.Row) {
        edit(row, .hide.undo) {
            Task {
                await load()
                if hidden?.row.key == row.key { hidden = nil }
            }
        }
    }

    private func edit(_ row: DealsScreen.Row, _ edit: DealEdit, then: @escaping () -> Void = {}) {
        Task {
            if await model.editDeal(row.key, edit) {
                then()
            } else {
                refusal = "That deal wasn't changed. Try again."
            }
        }
    }
}

// At the accessibility sizes one chip can fill the row, so they wrap instead
// of scrolling off the edge.
private struct DealsChips: View {
    let filters: [DealsScreen.Filter]
    @Binding var filter: DealsFilter
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size.isAccessibilitySize {
                FlowLayout(spacing: 8) { chips }
            } else {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) { chips }
                }
                .scrollIndicators(.hidden)
                .scrollClipDisabled()
            }
        }
        .textCase(nil)
        .padding(.horizontal, -20)
        .padding(.bottom, 4)
    }

    private var chips: some View {
        ForEach(filters) { chip in
            Chip(label: chip.label, on: filter == chip.id) { filter = chip.id }
        }
    }
}

private struct DealRow: View {
    let row: DealsScreen.Row
    @Environment(\.dynamicTypeSize) private var size
    // As CardArtView scales.
    @ScaledMetric private var scale: CGFloat = 1
    @ScaledMetric(relativeTo: .subheadline) private var enough: CGFloat = 120

    private var indent: CGFloat { 32 * min(scale, 2) + 10 }

    // The names stay beside the amount on a line each, or where a long one
    // has a column wide enough to wrap well.
    private var words: CGFloat {
        func line(_ name: String, _ style: Font.TextStyle, _ weight: UIFont.Weight) -> CGFloat {
            min((name as NSString).size(withAttributes: [.font: NameFit.font(style, weight, size)]).width, enough)
        }
        return max(NameFit.longestWord(row.store, size, .subheadline), NameFit.longestWord(row.card.narrowName, size, .footnote, .regular),
                   line(row.store, .subheadline, .semibold), line(row.card.name, .footnote, .regular)) + indent
    }

    var body: some View {
        Group {
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 6) {
                    CardArtView(art: row.card.art, width: 32)
                    names
                    figures(.leading)
                }
            } else {
                BesideName(spacing: 8, words: words) {
                    EmptyView()
                } lead: {
                    HStack(spacing: 10) {
                        CardArtView(art: row.card.art, width: 32)
                        names
                            .alignmentGuide(.nameColumn) { $0[.leading] }
                    }
                } trail: { beside in
                    figures(beside ? .trailing : .leading)
                        .padding(.leading, beside ? 0 : indent)
                        .alignmentGuide(.nameColumn) { _ in indent }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var names: some View {
        VStack(alignment: .leading, spacing: 2) {
            WholeWords(row.store)
                .font(.subheadline.weight(.semibold))
            WholeWords(row.card.name, narrow: row.card.narrowName)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
        }
    }

    private func figures(_ side: HorizontalAlignment) -> some View {
        VStack(alignment: side, spacing: 2) {
            Text(row.amount)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(row.had ? Color.inkSecondary : Color.primary)
            if let status {
                status
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .multilineTextAlignment(side == .trailing ? .trailing : .leading)
    }

    private var status: Text? {
        let added = Text("Added").fontWeight(.medium).foregroundStyle(Color.positive)
        guard let detail = row.detail else { return row.added ? added : nil }
        return row.added ? Text("\(added) · \(detail)") : Text(detail)
    }
}

private struct HiddenDealRow: View {
    let store: String
    let undo: () -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                label.fixedSize()
                Spacer(minLength: 8)
                button
            }
            VStack(alignment: .leading, spacing: 4) {
                label
                button
            }
        }
    }

    private var label: some View {
        Text("\(store) hidden")
            .font(.subheadline)
            .foregroundStyle(Color.inkSecondary)
    }

    private var button: some View {
        Button("Undo", action: undo)
            .font(.subheadline.weight(.semibold))
            .buttonStyle(.borderless)
    }
}

// My wallet's rows under the stack.
struct DealsBlockView: View {
    @Environment(AppModel.self) private var model
    let block: AppModel.DealsBlock

    var body: some View {
        Section {
            switch block {
            case .add:
                DealsAsk(symbol: "tag.fill", title: "Deals", line: "See your banks' deals at the store.") {
                    Button {
                        model.showingDealsUpdate = true
                    } label: {
                        Text("Add my deals").frame(minHeight: 26)
                    }
                    .buttonStyle(AccentButtonStyle())
                    DealsNotNow { withAnimation { model.dismissDeals() } }
                }
            case .saved(let home):
                if let updated = home.updated, updated.due {
                    DealsDueRow(from: updated.from)
                        .listRowInsets(Self.insets)
                } else {
                    RowLink(value: Route.deals()) { DealsCountRow(count: home.count) }
                        .listRowInsets(Self.insets)
                    ForEach(home.soon) { deal in
                        DealSoonRow(deal: deal)
                            .listRowInsets(Self.insets)
                    }
                }
            }
        }
        .surfaceRows()
    }

    private static let insets = EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16)
}

// "Deals" and how many, on My wallet and in Settings.
struct DealsCountRow: View {
    let count: Int
    var font: Font = .subheadline.weight(.semibold)
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(spacing: 10) {
            if !size.isAccessibilitySize { FeatureBadge(feature: .deals) }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 0) {
                    title.fixedSize()
                    Spacer(minLength: 8)
                    number.fixedSize()
                }
                VStack(alignment: .leading, spacing: 3) {
                    title
                    number
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var title: some View {
        Text("Deals").font(font)
    }

    @ViewBuilder private var number: some View {
        if count > 0 {
            Text(count, format: .number)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
        }
    }
}

private struct DealsDueRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let from: String

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            Button { model.walletPath.append(.deals()) } label: {
                HStack(spacing: 10) {
                    if !size.isAccessibilitySize { FeatureBadge(feature: .deals) }
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Deals").font(.subheadline.weight(.semibold))
                        Text(from)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    Spacer(minLength: 0)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            Button("Update") { model.showingDealsUpdate = true }
                .font(.subheadline.weight(.semibold))
                .buttonStyle(.bordered)
                .buttonBorderShape(.capsule)
                .fixedSize()
                .accessibilityLabel("Update deals")
        }
    }
}

private struct DealSoonRow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let deal: DealsScreen.Soon

    var body: some View {
        Button { model.walletPath.append(.answer(deal.store, personal: true)) } label: {
            HStack(spacing: 10) {
                if !size.isAccessibilitySize { CardArtView(art: deal.card.art, width: 28) }
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 0) {
                        store.fixedSize()
                        Spacer(minLength: 8)
                        reward.fixedSize()
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        store
                        reward
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }

    private var store: some View {
        WholeWords(deal.store).font(.subheadline)
    }

    private var reward: some View {
        Text("\(Text(deal.amount).font(.subheadline.weight(.semibold)).foregroundStyle(Color.primary)) · \(deal.ends)")
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
    }
}

// An offer with its buttons, as NotificationOfferRow draws one.
struct DealsAsk<Buttons: View>: View {
    let symbol: String
    let title: String
    let line: String
    @ViewBuilder let buttons: Buttons
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            if !size.isAccessibilitySize {
                Image(systemName: symbol)
                    .font(.title3)
                    .foregroundStyle(Color.onAccent)
                    .frame(width: 40, height: 40)
                    .background(Color("AccentColor"), in: RoundedRectangle(cornerRadius: 10))
                    .accessibilityHidden(true)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text(line)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                if Buttons.self != EmptyView.self {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) { buttons }
                            .fixedSize(horizontal: true, vertical: false)
                        VStack(alignment: .leading, spacing: 8) { buttons }
                    }
                    .padding(.top, 6)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 6)
    }
}

struct DealsNotNow: View {
    let action: () -> Void

    var body: some View {
        Button("Not now", action: action)
            .font(.subheadline.weight(.semibold))
            .frame(minHeight: 44)
            .buttonStyle(.borderless)
    }
}

extension AppModel {
    var dealsTrouble: String? {
        guard hasCards, PreviewFeatures.on(.deals) else { return nil }
        return deals.state.trouble
    }
}

struct DealsTroubleRow: View {
    @Environment(AppModel.self) private var model
    let line: String
    var inSettings = false

    var body: some View {
        if !model.deals.state.offersDelete(inSettings: inSettings) {
            DealsAsk(symbol: "tag.fill", title: "Deals", line: line) { EmptyView() }
        } else {
            DealsAsk(symbol: "tag.fill", title: "Deals", line: line) {
                DeleteDealsButton()
                    .buttonStyle(.borderless)
                    .font(.subheadline.weight(.semibold))
                    .frame(minHeight: 44)
            }
        }
    }
}

// Asks first; the way out of a file that can't be used, too.
struct DeleteDealsButton: View {
    @Environment(AppModel.self) private var model
    @State private var asking = false
    @State private var refusal: String?

    var body: some View {
        Button(role: .destructive) {
            asking = true
        } label: {
            Text("Delete all deals").multilineTextAlignment(.leading)
        }
        .destructiveText()
        .confirmationDialog("Delete all deals?", isPresented: $asking, titleVisibility: .visible) {
            Button("Delete all deals", role: .destructive) {
                Task {
                    if await !model.deleteDeals() { refusal = "Your deals weren't deleted. Try again." }
                }
            }
        } message: {
            Text("Deals you added at your bank stay added there.")
        }
        .refusalAlert($refusal)
    }
}
