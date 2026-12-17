import SwiftUI

struct WhoPaysScreenText: Decodable {
    struct Sides: Decodable {
        let guest: String
        let saved: String
        let yours: String
    }

    // The name field's label, and what it shows empty.
    struct Names: Decodable {
        let label: String
        let guest: String
        let saved: String
    }

    struct Picker: Decodable {
        let search: String
        let done: String
        let cancel: String
        let clear: String
    }

    let title: String
    let done: String
    let back: String
    let search: String
    let quick: [String]
    let amountAsk: Answer.AmountAsk
    let every: String
    let sides: Sides
    let names: Names
    let pickTheirs: String
    let someoneElse: String
    let yourWallet: String
    let privacy: String
    let picker: Picker
    let share: WhoPaysShareText
    let partner: WhoPaysPartnerText
    let both: String
}

struct WhoPaysPartnerText: Decodable {
    let keep: String
    let keepNote: String
    let replaceTitle: String
    let now: String
    let next: String
    let replace: String
    let cancel: String
    let saved: String
    let forget: String
    let forgetAsk: String
    let forgetNote: String
    let failed: String
    let locked: String
    let unread: String
    let outdated: String
}

// Who pays?: one purchase, this phone's cards against another person's.
// Tap a quick purchase or search one, add an amount if you like; the result
// follows what's shown now and an older answer is never put over a newer
// ask. Both sides are read-only here: nothing is recorded or saved. A link's
// cards are shown first and used only after Compare; either side can be
// picked by hand for this sheet, and Done forgets both.
struct WhoPaysView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let start: WhoPaysGuest
    @State private var draft: WhoPaysGuest
    private var guest: WhoPaysGuest { draft.resolved(partner: model.partner.cards) }
    @State private var link: WhoPaysLinkPreview?
    @State private var linkFailure: String?
    @State private var picking: Side?
    @State private var text: WhoPaysScreenText?
    @State private var typed = ""
    @State private var query = ""
    @State private var amount: Double?
    @State private var result: WhoPaysComparison?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var sharing: Bool
    @State private var sharedFromComparison = false
    @State private var keeping: Bool
    @State private var showingPartner: Bool
    @State private var friendName: String
    @State private var theirArts: (ids: [String], arts: [CardArt]) = ([], [])
    @State private var yourArts: (ids: [String], arts: [CardArt]) = ([], [])
    @FocusState private var searching: Bool
    @Environment(\.dynamicTypeSize) private var size

    private struct Ask: Equatable {
        let query: String
        let amount: Double?
        let attempt: Int
        let guest: WhoPaysGuest
        let partner: String?
    }

    // `someone` picks a new person's cards in place of the kept partner's.
    private enum Side: String, Identifiable {
        case theirs, someone, yours
        var id: String { rawValue }
    }

    init(guest: WhoPaysGuest) {
        start = guest
        _draft = State(initialValue: guest)
        _sharing = State(initialValue: guest.share)
        _keeping = State(initialValue: guest.review)
        _showingPartner = State(initialValue: guest.details)
        _friendName = State(initialValue: guest.name ?? "")
    }

    // A link not yet accepted: its preview stands in for the comparison.
    private var previewing: Bool { guest.fragment != nil }

    var body: some View {
        NavigationStack {
            List {
                if let text, previewing {
                    linkPreview(text)
                } else if let text, sharing, model.hasCards {
                    WhoPaysShareSections(text: text, cards: model.walletCards.count, showCode: guest.showCode,
                                         openPartner: openPartner) {
                        sharing = false
                        picking = guest.role == .saved ? .someone : .theirs
                    }
                } else if let text {
                    Section {
                        searchField(text)
                        chips(text)
                    }
                    .surfaceRows()
                    sides(text)
                    if let result {
                        WhoPaysResult(comparison: result, every: text.every)
                        if canKeep { keep(text) }
                    } else if let failure {
                        Section {
                            Label(model.home?.failed.compare ?? "", systemImage: "exclamationmark.triangle")
                            Text(failure).font(.footnote).foregroundStyle(Color.inkSecondary)
                            Button(model.home?.failed.retry ?? "") { attempt += 1 }
                        }
                        .surfaceRows()
                    } else if !query.isEmpty {
                        ProgressView().frame(maxWidth: .infinity)
                            .listRowBackground(Color.clear)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.canvas)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(text?.title ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let text, !sharing, !previewing, model.hasCards {
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            sharing = true
                            sharedFromComparison = true
                        } label: {
                            Label(text.share.title, systemImage: "square.and.arrow.up")
                        }
                    }
                }
                if let text, sharing, sharedFromComparison {
                    ToolbarItem(placement: .topBarLeading) {
                        Button(text.back) { sharing = false }
                    }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(text?.done ?? "") { dismiss() }
                }
            }
            .navigationDestination(isPresented: $showingPartner) {
                if let text { PartnerView(text: text, name: model.partner.name) }
            }
        }
        .task(id: [model.partner.name, guest.role == .guest ? guest.name : nil]) {
            if let next = try? await model.whoPaysScreen(friend: guest.role == .guest ? guest.name : nil) {
                text = next
            }
        }
        .task {
            if let start = guest.query, query.isEmpty {
                typed = start
                query = start
            }
            if amount == nil { amount = guest.amount }
        }
        .task(id: Ask(query: query, amount: amount, attempt: attempt, guest: guest, partner: model.partner.name)) {
            await compare()
        }
        .task(id: guest.role == .guest ? guest.cards : []) {
            let ids = guest.role == .guest ? guest.cards : []
            let arts = ids.isEmpty ? [] : ((try? await model.partnerRows(ids))?.map(\.art) ?? [])
            guard !Task.isCancelled else { return }
            theirArts = (ids, arts)
        }
        .task(id: guest.localCards ?? []) {
            let ids = guest.localCards ?? []
            let arts = ids.isEmpty ? [] : ((try? await model.partnerRows(ids))?.map(\.art) ?? [])
            guard !Task.isCancelled else { return }
            yourArts = (ids, arts)
        }
        .task(id: guest.fragment) {
            guard let fragment = guest.fragment, link == nil else { return }
            do {
                link = try await model.whoPaysLink(fragment)
            } catch is CancellationError {
            } catch {
                linkFailure = error.localizedDescription
            }
        }
        .closedFromOutside($keeping)
        .sheet(isPresented: $keeping) {
            if let text {
                PartnerKeepView(text: text, cards: guest.cards, name: PersonName.clean(friendName)) { draft.role = .saved }
            }
        }
        .closedFromOutside($picking)
        .sheet(item: $picking) { side in
            if let text {
                WhoPaysPicker(title: pickerTitle(side, text),
                              words: text.picker,
                              start: pickerStart(side)) { ids in
                    switch side {
                    case .yours:
                        draft.localCards = ids
                    case .theirs:
                        draft.role = .guest
                        draft.cards = ids
                    case .someone:
                        friendName = ""
                        draft = draft.withSomeone(ids)
                    }
                }
            }
        }
    }

    private func otherName(_ text: WhoPaysScreenText) -> String {
        guest.role == .saved ? text.sides.saved : text.sides.guest
    }

    private func pickerTitle(_ side: Side, _ text: WhoPaysScreenText) -> String {
        switch side {
        case .theirs: otherName(text)
        case .someone: text.sides.guest
        case .yours: text.sides.yours
        }
    }

    private func pickerStart(_ side: Side) -> [String] {
        switch side {
        case .theirs: guest.cards
        case .someone: []
        case .yours: guest.localCards ?? model.walletCards.map(\.id)
        }
    }

    // The kept partner's comparison, from sharing or from a friend's sheet;
    // their details when the list can't be compared.
    private func openPartner() {
        guard let cards = model.partner.cards else {
            showingPartner = true
            return
        }
        sharing = false
        draft = draft.withPartner(cards)
    }

    // A friend's cards compared here, not yet the kept partner's.
    private var canKeep: Bool {
        guest.role == .guest && !guest.cards.isEmpty && model.partner.cards != guest.cards
    }

    private func keep(_ text: WhoPaysScreenText) -> some View {
        Section {
            Button(text.partner.keep) { keeping = true }
                .buttonStyle(AccentButtonStyle())
                .frame(maxWidth: .infinity)
        } footer: {
            Text(text.partner.keepNote).foregroundStyle(Color.inkSecondary)
        }
        .listRowBackground(Color.clear)
    }

    // Each side and how many cards it compares; a tap picks that side's
    // cards for this sheet. The kept partner's row shows their details
    // while they're compared, and Someone else picks a new list. With
    // nobody's cards yet, the row asks for them, and a kept partner stays
    // one tap away.
    private func sides(_ text: WhoPaysScreenText) -> some View {
        Section {
            if guest.role == .saved {
                partnerLink(text) { showingPartner = true }
                Button { picking = .someone } label: {
                    sideRow(text.someoneElse, value: nil)
                }
            } else {
                Button { picking = .theirs } label: {
                    sideRow(guest.cards.isEmpty ? text.pickTheirs : otherName(text),
                            value: guest.cards.isEmpty ? nil : String(guest.cards.count),
                            arts: theirArts.ids == guest.cards ? theirArts.arts : [])
                }
                if !guest.cards.isEmpty {
                    PersonNameField(label: text.names.label, placeholder: text.names.guest, name: $friendName) {
                        draft.name = PersonName.clean(friendName)
                    }
                }
                if guest.cards.isEmpty, model.partner.state != .missing { partnerLink(text, open: openPartner) }
            }
            Button { picking = .yours } label: {
                sideRow(text.sides.yours,
                        value: guest.localCards.map { String($0.count) } ?? (model.hasCards ? text.yourWallet : nil),
                        arts: yourCardArts)
            }
        } footer: {
            Text(text.privacy).foregroundStyle(Color.inkSecondary)
        }
        .surfaceRows()
    }

    private var yourCardArts: [CardArt] {
        guard let ids = guest.localCards else { return model.walletCards.map(\.art) }
        return yourArts.ids == ids ? yourArts.arts : []
    }

    private func partnerLink(_ text: WhoPaysScreenText, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            sideRow(text.sides.saved, value: model.partner.cards.map { String($0.count) },
                    arts: model.partner.check?.cards?.map(\.art) ?? [])
        }
    }

    private func sideRow(_ label: String, value: String?, arts: [CardArt] = []) -> some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(spacing: 12))
        return HStack {
            layout {
                if !arts.isEmpty { SideArt(arts: arts) }
                ViewThatFits(in: .horizontal) {
                    HStack {
                        Text(label).foregroundStyle(Color.primary).fixedSize()
                        Spacer(minLength: 8)
                        if let value { Text(value).foregroundStyle(Color.inkSecondary).fixedSize() }
                    }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(label).foregroundStyle(Color.primary)
                        if let value { Text(value).foregroundStyle(Color.inkSecondary) }
                    }
                }
            }
            Spacer(minLength: 0)
            RowChevron()
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    // What a link names, before it's used: its cards and Compare, or why it
    // can't be read and picking their cards by hand instead.
    @ViewBuilder
    private func linkPreview(_ text: WhoPaysScreenText) -> some View {
        if let link, link.ok, let cards = link.cards {
            Section {
                ForEach(cards) { CardListRow(card: $0) }
            } header: {
                Text(link.title)
                    .font(.title2.bold())
                    .foregroundStyle(Color.primary)
                    .textCase(nil)
                    .padding(.top, 20)
            } footer: {
                Text(text.privacy).foregroundStyle(Color.inkSecondary)
            }
            .surfaceRows()
            Section {
                Button(link.use ?? "") {
                    draft.cards = link.ids ?? []
                    draft.fragment = nil
                }
                .buttonStyle(AccentButtonStyle())
                .frame(maxWidth: .infinity)
                .listRowBackground(Color.clear)
                Button(link.cancel ?? "", role: .cancel) { dismiss() }
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
            }
        } else if let link {
            Section {
                Label(link.title, systemImage: "exclamationmark.triangle")
                if let message = link.message {
                    Text(message).font(.footnote).foregroundStyle(Color.inkSecondary)
                }
                if let pick = link.pick {
                    Button(pick) {
                        draft.fragment = nil
                        draft.cards = []
                        picking = .theirs
                    }
                }
            }
            .surfaceRows()
        } else if let linkFailure {
            Section {
                Label(model.home?.failed.link ?? "", systemImage: "exclamationmark.triangle")
                Text(linkFailure).font(.footnote).foregroundStyle(Color.inkSecondary)
                Button(text.pickTheirs) {
                    draft.fragment = nil
                    picking = .theirs
                }
            }
            .surfaceRows()
        } else {
            ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
        }
    }

    private func compare() async {
        let asked = query.trimmingCharacters(in: .whitespaces)
        guard !asked.isEmpty, !previewing else {
            result = nil
            failure = nil
            return
        }
        result = nil
        failure = nil
        do {
            let answer = try await model.whoPays(query: asked, amount: amount, guest: guest)
            guard !Task.isCancelled else { return }
            result = answer
            if let view = answer.view {
                AccessibilityNotification.Announcement([view.headline, view.difference].compactMap { $0 }.joined(separator: ", ")).post()
            }
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled else { return }
            failure = error.localizedDescription
        }
    }

    private func searchField(_ text: WhoPaysScreenText) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Color.inkSecondary)
                .accessibilityHidden(true)
            TextField("", text: $typed, prompt: Text(text.search).foregroundStyle(Color.inkSecondary.opacity(0.75)))
                .focused($searching)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .onSubmit {
                    if amount == 0 && typed != query { amount = nil }
                    query = typed
                }
        }
    }

    // A row is picked only when its chips fit at their ideal widths, so they
    // keep those widths: a row a fraction of a point short wrapped "Amount"
    // inside the word.
    private func chips(_ text: WhoPaysScreenText) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                quick(text).fixedSize(horizontal: true, vertical: false)
                Spacer(minLength: 0)
                amountChip(text).fixedSize(horizontal: true, vertical: false)
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) { quick(text).fixedSize(horizontal: true, vertical: false) }
                amountChip(text).fixedSize(horizontal: true, vertical: false)
            }
            VStack(alignment: .leading, spacing: 8) {
                quick(text)
                amountChip(text)
            }
        }
    }

    @ViewBuilder
    private func quick(_ text: WhoPaysScreenText) -> some View {
        ForEach(text.quick, id: \.self) { label in
            Button {
                searching = false
                typed = label
                query = label
            } label: {
                ChipLabel(label: label, on: query == label, menu: false)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(query == label ? .isSelected : [])
        }
    }

    private func amountChip(_ text: WhoPaysScreenText) -> some View {
        AmountChip(shown: amount.flatMap { $0 > 0 ? $0 : nil }.map { $0.formatted(.currency(code: "USD").precision(.fractionLength(0...2))) },
                   ask: text.amountAsk,
                   amount: $amount)
    }
}

private struct SideArt: View {
    let arts: [CardArt]
    @ScaledMetric private var scale: CGFloat = 1

    var body: some View {
        let shown = Array(arts.prefix(3))
        let step = 6 * min(scale, 2)
        ZStack(alignment: .leading) {
            ForEach(Array(shown.enumerated()).reversed(), id: \.offset) { i, art in
                CardArtView(art: art, width: 36)
                    .offset(x: CGFloat(i) * step)
            }
        }
        .padding(.trailing, CGFloat(shown.count - 1) * step)
        .accessibilityHidden(true)
    }
}
