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

    // The You and Them tiles' words.
    struct Tiles: Decodable {
        let you: String
        let them: String
        let partner: String
        let add: String
        let addYours: String
        let card: String
        let cards: String
        let pays: String
        let either: String
    }

    // Keep for next time, below the comparison.
    struct Keep: Decodable {
        let label: String
        let placeholder: String
        let button: String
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
    let tiles: Tiles
    let keep: Keep
    let pickTheirs: String
    let changeTheirs: String
    let someoneElse: String
    let yourWallet: String
    let privacy: String
    // The privacy line while the kept partner is compared.
    let privacyKept: String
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
// The tiles say who pays and what each side earns; a tap on You picks your
// cards for this sheet, and Them picks theirs, switches to the kept partner
// or someone else. Tap a quick purchase or search one, add an amount if you
// like; the result follows what's shown now and an older answer is never
// put over a newer ask. Nothing is recorded. A link's cards are shown first
// and used only after Compare; a friend's cards are kept only with Keep,
// and Done forgets the rest.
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
    @State private var replacing = false
    // The `review` fixture's replace ask, shown once.
    @State private var asked = false
    @State private var saving = false
    @State private var keepFailed = false
    @State private var showingPartner: Bool
    @State private var keepName: String
    @State private var theirArts: (ids: [String], arts: [CardArt]) = ([], [])
    @State private var yourArts: (ids: [String], arts: [CardArt]) = ([], [])
    @FocusState private var searching: Bool
    @FocusState private var naming: Bool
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
        _showingPartner = State(initialValue: guest.details)
        _keepName = State(initialValue: guest.name ?? "")
    }

    // A link not yet accepted: its preview stands in for the comparison.
    private var previewing: Bool { guest.fragment != nil }

    var body: some View {
        NavigationStack {
            List {
                if let text, previewing {
                    linkPreview(text)
                } else if let text, sharing, model.hasCards {
                    WhoPaysShareSections(text: text, showCode: guest.showCode)
                } else if let text {
                    tiles(text)
                    Section {
                        searchField(text)
                        chips(text)
                    }
                    .surfaceRows()
                    if let result {
                        WhoPaysResult(comparison: result, every: text.every, sheet: true)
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
                    if canKeep { keep(text) }
                    if !keepsFirst {
                        Text(guest.role == .saved ? text.privacyKept : text.privacy)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .listRowBackground(Color.clear)
                            .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 12, trailing: 20))
                    }
                }
            }
            .listSectionSpacing(16)
            .contentMargins(.top, 21, for: .scrollContent)
            .scrollContentBackground(.hidden)
            .background(Color.canvas)
            .scrollDismissesKeyboard(.interactively)
            .featureTitle(text?.title ?? model.home?.titles.whoPays ?? "", reservedWidth: size >= .xxxLarge ? .infinity : 208)
            .toolbar {
                if let text, !sharing, !previewing, model.hasCards {
                    ToolbarItem(placement: .topBarLeading) {
                        Button {
                            sharing = true
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: "square.and.arrow.up")
                                Text(text.share.button)
                            }
                        }
                        .accessibilityLabel(text.share.title)
                    }
                }
                if let text, sharing, model.hasCards, !previewing {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { sharing = false } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "chevron.left")
                                Text(text.back)
                            }
                        }
                        .accessibilityLabel(text.back)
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
        .task(id: model.partner.name) {
            if let next = try? await model.whoPaysScreen() {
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
        .onChange(of: start.review && text != nil && model.partner.cards != nil, initial: true) { _, ask in
            if ask, !asked {
                asked = true
                replacing = true
            }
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
        .confirmationDialog(text?.partner.replaceTitle ?? "", isPresented: replacePresentation(accessible: false), titleVisibility: .visible) {
            if let text {
                Button(text.partner.replace) { save() }
                Button(text.partner.cancel, role: .cancel) {}
            }
        } message: {
            if let text { Text(text.partner.keepNote) }
        }
        .closedFromOutside($replacing)
        .sheet(isPresented: replacePresentation(accessible: true)) {
            if let partner = text?.partner {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        WholeWords(partner.replaceTitle)
                            .font(.title2.bold())
                            .accessibilityAddTraits(.isHeader)
                        WholeWords(partner.keepNote)
                        Button {
                            replacing = false
                            save()
                        } label: {
                            Text(partner.replace).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(AccentButtonStyle())
                        Button(partner.cancel, role: .cancel) { replacing = false }
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .padding(24)
                }
            }
        }
        .alert(text?.partner.failed ?? "", isPresented: $keepFailed) {}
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
                        keepName = ""
                        draft = draft.withSomeone(ids)
                    }
                }
            }
        }
    }

    private func replacePresentation(accessible: Bool) -> Binding<Bool> {
        Binding(
            get: { replacing && size.isAccessibilitySize == accessible },
            set: { replacing = $0 }
        )
    }

    private func pickerTitle(_ side: Side, _ text: WhoPaysScreenText) -> String {
        switch side {
        case .theirs: guest.role == .saved ? text.sides.saved : text.sides.guest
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

    // The kept partner's comparison in place of a friend's; their details
    // when the list can't be compared.
    private func openPartner() {
        guard let cards = model.partner.cards else {
            showingPartner = true
            return
        }
        draft = draft.withPartner(cards)
    }

    // A friend's cards compared here, not yet the kept partner's.
    private var canKeep: Bool {
        guest.role == .guest && !guest.cards.isEmpty && model.partner.cards != guest.cards
    }

    // The first Keep saves at once, so its note stands in for the privacy
    // line, which says nothing is saved.
    private var keepsFirst: Bool { canKeep && model.partner.state == .missing }

    // Keep for next time: a name (Partner when left empty) and Keep, which
    // replaces a partner already kept only after asking.
    private func keep(_ text: WhoPaysScreenText) -> some View {
        Section {
            let layout = size >= .xxLarge
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
                : AnyLayout(HStackLayout(spacing: 10))
            layout {
                Text(text.keep.label)
                    .foregroundStyle(Color.primary)
                    .fixedSize(horizontal: size < .xxLarge, vertical: true)
                HStack(spacing: 10) {
                    TextField(text.keep.label, text: $keepName,
                              prompt: Text(text.keep.placeholder).foregroundStyle(Color.inkSecondary.opacity(0.75)))
                        .focused($naming)
                        .textInputAutocapitalization(.words)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 8)
                        .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .frame(minWidth: 60)
                    Button(text.keep.button) {
                        naming = false
                        if model.partner.state != .missing { replacing = true } else { save() }
                    }
                    .buttonStyle(AccentButtonStyle())
                    .fixedSize()
                    .disabled(saving)
                }
            }
            .padding(.vertical, 2)
            .onChange(of: keepName) {
                if keepName.count > PersonName.limit { keepName = String(keepName.prefix(PersonName.limit)) }
            }
        } footer: {
            if keepsFirst { Text(text.partner.keepNote).foregroundStyle(Color.inkSecondary) }
        }
        .surfaceRows()
    }

    // A person picked or changed while the save runs stays on the sheet.
    private func save() {
        let cards = guest.cards
        saving = true
        Task {
            let ok = await model.keepPartner(cards, name: keepName)
            saving = false
            if ok {
                guard draft.role == .guest, draft.cards == cards else { return }
                keepName = ""
                draft.role = .saved
            } else {
                keepFailed = true
            }
        }
    }

    // You | Them: each side's cards, and once there's an answer, its card
    // and figure. You picks your cards for this sheet; Them picks theirs,
    // or switches between the kept partner and someone else.
    private func tiles(_ text: WhoPaysScreenText) -> some View {
        let view = result?.view
        let mine = view?.rows.first { $0.owner == text.tiles.you }
        let theirs = view?.rows.first { $0.owner != text.tiles.you }
        let tie = result?.outcome == "either"
        let open = result.map { $0.outcome == "undecided" && $0.local == .ranked && $0.other == .ranked } ?? false
        let shared: (text: String, spoken: String)? = tie
            ? (text.tiles.either, view?.headline ?? text.tiles.either)
            : open ? view.map { ($0.headline, $0.headline) } : nil
        return Section {
            WhoPaysTiles(shared: shared) {
                Button { picking = .yours } label: {
                    WhoPaysTileFace(tile: yourTile(text, row: mine), pays: text.tiles.pays, tie: tie)
                }
                .buttonStyle(.plain)
            } them: {
                theirControl(text, tile: theirTile(text, row: theirs), tie: tie)
            }
        }
        .listRowBackground(Color.clear)
        // The list clips this row to its section's rounder corners, which
        // thinned an outline's outer corners: the tiles keep clear of them,
        // and the gap below stays the list's 16.
        .listRowInsets(EdgeInsets(top: 11, leading: 0, bottom: 11, trailing: 0))
        .listSectionSpacing(5)
    }

    @ViewBuilder
    private func theirControl(_ text: WhoPaysScreenText, tile: WhoPaysTile, tie: Bool) -> some View {
        let face = WhoPaysTileFace(tile: tile, pays: text.tiles.pays, tie: tie)
        let kept = model.partner.state != .missing
        if guest.role == .saved {
            WhoPaysTileChoices(face: face) {
                Button(text.sides.saved) { showingPartner = true }
                Button(text.someoneElse) { picking = .someone }
            }
        } else if guest.cards.isEmpty && !kept {
            Button { picking = .theirs } label: { face }
                .buttonStyle(.plain)
        } else {
            WhoPaysTileChoices(face: face) {
                Button(text.changeTheirs) { picking = .theirs }
                if kept { Button(text.sides.saved, action: openPartner) }
            }
        }
    }

    private func yourTile(_ text: WhoPaysScreenText, row: WhoPaysComparison.View.Row?) -> WhoPaysTile {
        if let row, let art = row.art {
            return WhoPaysTile(name: text.tiles.you, arts: [art], card: row.tile ?? row.product, figure: row.figure,
                               won: result?.outcome == "local")
        }
        guard let ids = guest.localCards else {
            let cards = model.walletCards
            guard !cards.isEmpty else { return WhoPaysTile(name: text.tiles.you, arts: [], empty: text.tiles.addYours) }
            return WhoPaysTile(name: text.tiles.you, arts: cards.map(\.art),
                               count: "\(text.yourWallet) · \(cards.count)")
        }
        guard !ids.isEmpty else { return WhoPaysTile(name: text.tiles.you, arts: [], empty: text.tiles.addYours) }
        return WhoPaysTile(name: text.tiles.you, arts: yourArts.ids == ids ? yourArts.arts : [],
                           count: count(ids.count, text))
    }

    private func theirTile(_ text: WhoPaysScreenText, row: WhoPaysComparison.View.Row?) -> WhoPaysTile {
        let name = guest.role == .saved ? text.tiles.partner : text.tiles.them
        guard !guest.cards.isEmpty else { return WhoPaysTile(name: name, arts: [], empty: text.tiles.add) }
        if let row, let art = row.art {
            return WhoPaysTile(name: name, arts: [art], card: row.tile ?? row.product, figure: row.figure,
                               won: result?.outcome == "other")
        }
        let arts = guest.role == .saved
            ? model.partner.check?.cards?.map(\.art) ?? []
            : theirArts.ids == guest.cards ? theirArts.arts : []
        return WhoPaysTile(name: name, arts: arts, count: count(guest.cards.count, text))
    }

    private func count(_ n: Int, _ text: WhoPaysScreenText) -> String {
        "\(n.formatted()) \(n == 1 ? text.tiles.card : text.tiles.cards)"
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
