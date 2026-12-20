import SwiftUI

// Bills: the site's /bills on the phone. Tap the bills you pay; each goes
// on a card, with its amount a tap away (typical where earnrate has one).
// From the saved cards, a bill also names the card to get where one earns
// more; from every card, one card for all of them leads. The picks are
// kept on this phone and in its iCloud copy (AppModel.billPicks).
struct BillsView: View {
    @Environment(AppModel.self) private var model
    // A bill an answer's "Pay this every month?" adds on the way in.
    let add: String?
    @State private var screen: BillsScreen?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var scope: Scope?
    @State private var working = false
    @State private var added = false
    @State private var openGroups: Set<String> = []
    @State private var open: Set<String> = []

    private var request: BillRequest {
        BillRequest(picks: model.billPicks, scope: scope, revision: model.revision, attempt: attempt)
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
        .navigationTitle(screen?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            guard !added else { return }
            added = true
            if let add, !model.billPicks.contains(where: { $0.key == add }) {
                model.setBillPicks(model.billPicks + [BillPick(key: add, monthly: nil)])
            }
        }
        .task(id: request) { [request] in
            guard !Task.isCancelled, request == self.request else { return }
            if let ready = model.cachedBills(request) {
                working = false
                screen = ready
                failure = nil
                return
            }
            working = true
            await request.load(current: { self.request }, calculate: { try await model.bills(request) }) { result in
                working = false
                switch result {
                case .success(let next):
                    screen = next
                    failure = nil
                    // Bills the picker no longer offers drop out of what's kept.
                    if next.picked != model.billPicks { model.setBillPicks(next.picked) }
                case .failure(let error):
                    failure = error.localizedDescription
                }
            }
        }
        .sensoryFeedback(.selection, trigger: model.billPicks)
        .sensoryFeedback(.selection, trigger: open)
    }

    private var scopeBinding: Binding<Scope> {
        Binding(get: { screen?.scope ?? .yours }, set: { scope = $0 })
    }

    private func list(_ s: BillsScreen) -> some View {
        List {
            if s.canChooseScope && !s.rows.isEmpty {
                Section {
                    Picker("Which cards", selection: scopeBinding) {
                        Text(s.labels.yours).tag(Scope.yours)
                        Text(s.labels.every).tag(Scope.every)
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 20, bottom: 4, trailing: 20))
                }
            }

            if let single = s.single {
                Section {
                    SingleCard(single: single, perYear: s.labels.perYear)
                } header: {
                    SectionTitle(single.title)
                }
                .surfaceRows()
            }

            if !s.rows.isEmpty {
                Section {
                    // With one bill, its row already says it all.
                    if let total = s.total, s.rows.count > 1 {
                        TotalTile(total: total)
                    }
                    ForEach(s.rows) { row in
                        BillRowView(
                            row: row,
                            screen: s,
                            expanded: open.contains(row.key),
                            toggle: { toggle(row.key) },
                            amount: { setAmount(row.key, $0) }
                        )
                        .swipeActions {
                            Button(s.labels.remove, role: .destructive) { remove(row.key) }
                        }
                    }
                } header: {
                    if let title = s.listTitle { SectionTitle(title) }
                } footer: {
                    if let uncounted = s.uncounted {
                        Text(uncounted)
                            .font(.caption)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
                .surfaceRows()
                .opacity(working ? 0.5 : 1)
                .animation(.default, value: working)
            }

            Section {
                ForEach(s.groups) { group in
                    DisclosureGroup(isExpanded: groupBinding(group.name)) {
                        FlowLayout(spacing: 8) {
                            ForEach(group.items) { item in
                                Chip(label: item.label, on: item.on) { tap(item, in: group) }
                            }
                        }
                        .padding(.vertical, 4)
                    } label: {
                        HStack {
                            Text(group.name)
                            Spacer(minLength: 8)
                            if let count = group.count {
                                Text(count)
                                    .font(.subheadline)
                                    .foregroundStyle(.tint)
                            }
                        }
                    }
                }
            } header: {
                SectionTitle(s.pickTitle)
            } footer: {
                VStack(alignment: .leading, spacing: 4) {
                    if s.rows.isEmpty { Text(s.lead) }
                    Label(s.privacy, systemImage: "lock")
                }
                .font(.caption)
                .foregroundStyle(Color.inkSecondary)
            }
            .surfaceRows()

            if !s.assumes.isEmpty {
                Section {
                    DisclosureGroup(s.assumesTitle) {
                        ForEach(s.assumes, id: \.self) {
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
        .cardBackdrop(arts(s))
    }

    private func arts(_ s: BillsScreen) -> [CardArt] {
        if let single = s.single { return [single.card.art] }
        return s.rows.compactMap(\.card?.art).prefix(1).map { $0 }
    }

    private func groupBinding(_ name: String) -> Binding<Bool> {
        Binding(
            get: { openGroups.contains(name) },
            set: { shown in
                withAnimation(.snappy) {
                    if shown { openGroups.insert(name) } else { openGroups.remove(name) }
                }
            }
        )
    }

    // A bill picked closes its group, as on the site; one unpicked leaves
    // it open.
    private func tap(_ item: BillsScreen.Chip, in group: BillsScreen.Group) {
        if model.billPicks.contains(where: { $0.key == item.key }) {
            remove(item.key)
        } else {
            model.setBillPicks(model.billPicks + [BillPick(key: item.key, monthly: nil)])
            withAnimation(.snappy) { _ = openGroups.remove(group.name) }
        }
    }

    private func remove(_ key: String) {
        model.setBillPicks(model.billPicks.filter { $0.key != key })
    }

    private func setAmount(_ key: String, _ monthly: Double?) {
        model.setBillPicks(model.billPicks.map { $0.key == key ? BillPick(key: key, monthly: monthly) : $0 })
    }

    private func toggle(_ id: String) {
        withAnimation(.snappy) {
            if open.contains(id) { open.remove(id) } else { open.insert(id) }
        }
    }
}

// Every card: the one card that earns the most on all the bills, after
// its fee.
private struct SingleCard: View {
    let single: BillsScreen.Single
    let perYear: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        RowLink(value: Route.card(single.card.id)) {
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                : AnyLayout(HStackLayout(alignment: .center, spacing: 14))
            layout {
                CardArtView(art: single.card.art, width: 76)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        WholeWords(single.card.shortName, narrow: single.card.narrowName)
                            .font(.body.weight(.semibold))
                        if single.card.held { HeldTag() }
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Text(single.yearly)
                            .font(.figure(.title))
                            .foregroundStyle(.tint)
                        Text(perYear)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    Text(single.afterFee ?? single.card.fee)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .accessibilityElement(children: .combine)
        }
        .padding(.vertical, 4)
    }
}

// What the bills earn in a year, and against the everyday card.
private struct TotalTile: View {
    let total: BillsScreen.Total

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(total.yearly)
                    .font(.figure(.largeTitle))
                Text(total.per)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let versus = total.versus {
                Text(versus)
                    .font(.subheadline)
                    .foregroundStyle(versus.hasPrefix("+") ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
            }
            if let fees = total.fees {
                Text(fees)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .accessibilityElement(children: .combine)
        .padding(.vertical, 4)
    }
}

// One bill: its amount a tap away, its card with the rate and the year,
// protections where they matter, the card to get, and why behind a tap.
private struct BillRowView: View {
    let row: BillsScreen.Row
    let screen: BillsScreen
    let expanded: Bool
    let toggle: () -> Void
    let amount: (Double?) -> Void
    @Environment(\.dynamicTypeSize) private var size

    private var head: AnyLayout {
        size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            head {
                Text(row.name)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                if !size.isAccessibilitySize { Spacer(minLength: 4) }
                if let a = row.amount {
                    AmountMenu(name: row.name, amount: a, choices: screen.amounts, set: amount)
                }
            }
            if let card = row.card {
                Button(action: toggle) {
                    cardLine(card)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            } else if !row.payers.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(screen.labels.payers)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.inkSecondary)
                    FlowLayout(spacing: 8) {
                        ForEach(row.payers) { payer in
                            NavigationLink(value: Route.card(payer.id)) {
                                HStack(spacing: 6) {
                                    CardArtView(art: payer.art, width: 28)
                                    WholeWords(payer.shortName, narrow: payer.narrowName)
                                        .font(.subheadline.weight(.medium))
                                }
                                .padding(.horizontal, 8)
                                .padding(.vertical, 5)
                                .background(.fill.tertiary, in: Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            if let none = row.none {
                Label(none, systemImage: "creditcard.trianglebadge.exclamationmark")
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
            }
            ForEach(row.protections) { ProtectionDisclosure(row: $0) }
            if let toGet = row.toGet {
                ToGetLine(toGet: toGet, label: screen.labels.toGet)
            }
            if row.card == nil && !row.why.isEmpty && !expanded {
                Button(row.whyTitle, systemImage: "info.circle", action: toggle)
                    .labelStyle(.titleAndIcon)
                    .font(.footnote.weight(.semibold))
                    .buttonStyle(.borderless)
            }
            if expanded {
                details
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func cardLine(_ card: CardRow) -> some View {
        if size.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 6) {
                cardName(card)
                yearly(beside: false)
            }
        } else {
            BesideName {
                HStack(spacing: 12) {
                    CardArtView(art: card.art, width: 44)
                    cardTitle(card)
                }
            } lead: {
                HStack(spacing: 12) {
                    CardArtView(art: card.art, width: 44)
                    cardName(card)
                        .alignmentGuide(.nameColumn) { $0[.leading] }
                }
            } trail: { beside in
                yearly(beside: beside)
            }
        }
    }

    private func cardTitle(_ card: CardRow) -> some View {
        HStack(spacing: 6) {
            WholeWords(card.shortName, narrow: card.narrowName)
                .font(.body.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
            if screen.scope == .every && card.held { HeldTag() }
        }
    }

    private func cardName(_ card: CardRow) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            cardTitle(card)
            HStack(spacing: 6) {
                if let rate = row.rate {
                    Text(rate)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.tint)
                }
                if let credit = row.credit {
                    Text(credit)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
        }
    }

    private func yearly(beside: Bool) -> some View {
        VStack(alignment: beside ? .trailing : .leading, spacing: 2) {
            if let yearly = row.yearly {
                Text("\(Text(yearly).font(.body.weight(.semibold)))\(Text(" \(screen.labels.perYear)").font(.caption).foregroundStyle(Color.inkSecondary))")
                if let versus = row.versus {
                    Text(versus)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(versus.hasPrefix("+") ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
                }
            } else {
                Text(screen.labels.pickAmount)
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .fixedSize(horizontal: beside, vertical: true)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(row.whyTitle)
                .font(.footnote.weight(.semibold))
            ForEach(row.why, id: \.self) {
                Text($0)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let card = row.card {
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

// The amount as a menu: the typical one (or "Amount?" where the bill
// needs one), then what most bills come to.
private struct AmountMenu: View {
    let name: String
    let amount: BillsScreen.Amount
    let choices: [BillsScreen.Choice]
    let set: (Double?) -> Void

    var body: some View {
        SwiftUI.Menu {
            Button(amount.reset) { set(nil) }
            Divider()
            ForEach(choices) { c in
                Toggle(c.label, isOn: Binding(get: { amount.given == c.value }, set: { if $0 { set(c.value) } }))
            }
        } label: {
            ChipLabel(label: amount.label, on: amount.ask, menu: true)
        }
        .buttonStyle(.plain)
        .fixedSize()
        // A menu keeps its label's old width for a while after the text
        // changes; a new menu for each amount sizes to it at once.
        .id(amount.label)
        .accessibilityLabel(name)
        .accessibilityValue(amount.label)
        // Voice Control shows and listens for the first: the chip's own text.
        .accessibilityInputLabels([amount.label, name])
    }
}

// From the saved cards, every card's pick where it earns more: small, with
// what it adds a year and its fee; a tap opens its page.
private struct ToGetLine: View {
    let toGet: BillsScreen.ToGet
    let label: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        RowLink(value: Route.card(toGet.card.id)) {
            Group {
                if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 4) {
                        name
                        figures(beside: false)
                    }
                } else {
                    BesideName(spacing: 10) {
                        HStack(spacing: 10) {
                            CardArtView(art: toGet.card.art, width: 32)
                            nameLine
                        }
                    } lead: {
                        HStack(spacing: 10) {
                            CardArtView(art: toGet.card.art, width: 32)
                            name
                                .alignmentGuide(.nameColumn) { $0[.leading] }
                        }
                    } trail: { beside in
                        figures(beside: beside)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(8)
            .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: 10))
            .contentShape(RoundedRectangle(cornerRadius: 10))
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(.plain)
    }

    private var nameLine: Text {
        Text("\(Text(toGet.card.shortName).font(.subheadline.weight(.medium)))\(Text("  \(toGet.rate)").font(.subheadline.weight(.semibold)).foregroundStyle(.tint))")
    }

    private var name: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(label)
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.inkSecondary)
            nameLine
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func figures(beside: Bool) -> some View {
        VStack(alignment: beside ? .trailing : .leading, spacing: 2) {
            if let gain = toGet.gain {
                Text(gain)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tint)
            }
            if let fee = toGet.fee {
                FeeBadge(text: fee)
            }
        }
        .fixedSize()
    }
}
