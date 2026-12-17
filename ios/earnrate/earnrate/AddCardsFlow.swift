import SwiftUI

// Adding cards, as the site's tap-to-pick setup: the common cards as tiles,
// then every card by issuer (business cards in their own sections) or a
// search. A tap adds a card; tapping one added here takes it back out. Cards
// held before the sheet opened stay put: they may carry picks or totals, so
// they're removed from My wallet, not here. Next asks only what changes the
// new cards' answers, and all of it can be skipped.
struct AddCardsFlow: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var added: [String] = []
    @State private var before: Set<String> = []
    @State private var setup: Setup?
    @State private var asking = false
    @State private var finished = 0
    // Done or Close is ending it.
    @State private var closing = false
    // `model.sheetCloses` as it opened: a tap from outside the app closes it
    // by raising that.
    @State private var closesAtOpen = 0
    private typealias Unanswered = (cards: [String], ids: [String])
    // The added cards with a credit to answer, and the cards it was worked out for.
    @State private var unanswered: Unanswered = ([], [])

    var body: some View {
        NavigationStack {
            CardPicker(added: $added, before: before)
                .disabled(closing)
                .navigationTitle(model.walletHome.addCards.isEmpty ? "Add cards" : model.walletHome.addCards)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    // Cards are added as they're tapped, so closing keeps
                    // them, without the details step.
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Close", systemImage: "xmark") {
                            if added.isEmpty { dismiss() } else { done(invite: false) }
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        if !added.isEmpty && (leadsOn || finishLabel == nil) {
                            if closing {
                                ProgressView()
                            } else {
                                Button(leadsOn ? "Next" : "Done") { next() }
                                    .buttonStyle(.glassProminent)
                            }
                        }
                    }
                }
                .finishBar(added.isEmpty || leadsOn ? nil : finishLabel, working: closing || creditsChecking) { next() }
                .navigationDestination(isPresented: $asking) {
                    SetupView(ids: added, finish: finishLabel, working: closing || creditsChecking) { done() }
                }
        }
        .presentationBackground(Color.canvas)
        .onAppear {
            before = Set(model.walletCards.map(\.id))
            closesAtOpen = model.sheetCloses
            model.addCardsOnScreen = true
        }
        .onDisappear {
            swipedDown()
            model.addingCardsInPlace = false
            model.addCardsOnScreen = false
        }
        .task(id: added) {
            setup = added.isEmpty ? nil : try? await model.setup(for: added)
            let ids = await creditsToAnswer(added)
            if !Task.isCancelled { unanswered = (added, ids) }
        }
        .sensoryFeedback(.success, trigger: finished)
    }

    private func next() {
        if setup?.asksAnything == true { asking = true } else { done() }
    }

    // Done offers Day one once for the cards just added, in place of the
    // score's credits step; Close keeps the cards and offers nothing.
    private func done(invite: Bool = true) {
        guard !closing else { return }
        finished += 1
        closing = true
        let (added, before, unanswered) = (added, before, unanswered)
        let wordsFirst = creditsNext && model.creditWords == nil
        Task {
            let closes = model.sheetCloses
            if wordsFirst { await firstScore() }
            guard model.sheetCloses == closes else { return }
            for _ in 0..<100 where model.savingCredits > 0 {
                try? await Task.sleep(for: .milliseconds(50))
            }
            let held = Set(model.walletCards.map(\.id))
            let invitation = invite && !model.addingCardsInPlace
                ? await model.dayOneInvitation(added.filter { held.contains($0) && !before.contains($0) })
                : nil
            guard model.sheetCloses == closes else { return }
            await land(added, before, unanswered, credits: invitation == nil)
            dismiss()
            guard let invitation else { return }
            let routes = model.routes
            try? await Task.sleep(for: .milliseconds(600))
            guard model.routes == routes, model.sheetCloses == closes, model.tab == .wallet else { return }
            model.dayOneInvite = invitation
        }
    }

    // The credits step's words come with the wallet's first score: worked
    // out here, under this step's busy button, so the step opens with them
    // rather than as a blank page waiting for them.
    private func firstScore() async {
        for _ in 0..<100 where model.savingCredits > 0 {
            try? await Task.sleep(for: .milliseconds(50))
        }
        _ = try? await model.walletScore()
    }

    // A swipe down with cards added ends as Close does, on the screen Done
    // leads to: the warm-up waits for the score that screen asks for. A
    // sheet a tap from outside the app closed goes where that tap leads.
    private func swipedDown() {
        guard !closing, !added.isEmpty || model.savingCredits > 0, !model.addingCardsInPlace,
              model.sheetCloses == closesAtOpen else { return }
        let (added, before, unanswered) = (added, before, unanswered)
        guard model.savingCredits > 0 else {
            Task { await land(added, before, unanswered) }
            return
        }
        // A card still being added at the swipe isn't in `added` yet: once
        // its save ends, the wallet says which cards this sheet added.
        let (tab, closes) = (model.tab, model.sheetCloses)
        Task {
            for _ in 0..<100 where model.savingCredits > 0 {
                try? await Task.sleep(for: .milliseconds(50))
            }
            guard model.tab == tab, model.sheetCloses == closes else { return }
            let held = model.walletCards.map(\.id).filter { !before.contains($0) }
            let now = added.filter(held.contains) + held.filter { !added.contains($0) }
            guard !now.isEmpty else { return }
            await land(now, before, unanswered)
        }
    }

    // My wallet, the score or its credits step; opened from an answer, back
    // to it. Taken as the sheet stood, since a swipe down lands after the
    // sheet has gone.
    // `credits` false: Day one takes the credits step's place.
    private func land(_ added: [String], _ before: Set<String>, _ known: Unanswered, credits: Bool = true) async {
        guard !model.addingCardsInPlace else { return }
        let (tab, closes) = (model.tab, model.sheetCloses)
        var unanswered = known
        if unanswered.cards != added {
            unanswered = (added, await creditsToAnswer(added))
            // Someone may have moved on while that ran: leave them where they went.
            guard model.tab == tab, model.sheetCloses == closes else { return }
        }
        model.tab = .wallet
        if let landing = landing(added, before, unanswered, credits: credits) { model.walletPath = landing }
    }

    private func creditsToAnswer(_ ids: [String]) async -> [String] {
        var found: [String] = []
        for id in ids {
            guard let settings = try? await model.cardSettings(id), let credits = settings.credits else { continue }
            if credits.tiles.contains(where: { $0.answer == nil }) { found.append(id) }
        }
        return found
    }

    private var firstCards: Bool { before.isEmpty && !model.addingCardsInPlace }

    // The last button's words when the wallet goes from no cards to some:
    // the score's only on the step just before it.
    private var finishLabel: String? { firstCards ? (creditsNext ? "Next" : scoreOpen()) : nil }

    // The first cards land on the credits step before the score.
    private var creditsNext: Bool {
        guard firstCards, scoreOpen() != nil else { return false }
        let held = Set(model.walletCards.map(\.id))
        return (cardsToAnswer(added, unanswered) ?? []).contains(where: held.contains)
    }

    // The first cards' credits are still being checked, so the last button
    // can't yet tell Next from the score: it waits, busy, until it can.
    private var creditsChecking: Bool {
        firstCards && scoreOpen() != nil && cardsToAnswer(added, unanswered) == nil
    }

    // Another step follows this one.
    private var leadsOn: Bool { setup?.asksAnything == true || creditsNext }

    // The credits step sits on the score, so Back lands where Done does: on
    // the score, which mints a first score there.
    private func landing(_ added: [String], _ before: Set<String>, _ unanswered: Unanswered, credits: Bool) -> [Route]? {
        let held = Set(model.walletCards.map(\.id))
        let toAnswer = credits ? (cardsToAnswer(added, unanswered) ?? []).filter(held.contains) : []
        if before.isEmpty, !held.isEmpty, scoreOpen() != nil {
            return toAnswer.isEmpty ? [.score] : [.score, .scoreCredits]
        }
        if !before.isEmpty, added.contains(where: toAnswer.contains) { return [.score, .scoreCredits] }
        return nil
    }

    private func scoreOpen() -> String? {
        model.walletHome.score?.open
    }

    // A score from before the add doesn't know the added cards, so their
    // own credits answer for them: worked out as each card is tapped, since
    // the score takes seconds.
    private func cardsToAnswer(_ added: [String], _ unanswered: Unanswered) -> [String]? {
        #if DEBUG
        if let sample = WalletScore.debugSample(model.screenshotDetail) { return sample.credits?.cardIds ?? [] }
        #endif
        if !model.scoreStale, let score = model.cachedScore { return score.credits?.cardIds ?? [] }
        return unanswered.cards == added ? unanswered.ids : nil
    }
}

private struct CardPicker: View {
    @Environment(AppModel.self) private var model
    @Binding var added: [String]
    let before: Set<String>
    @State private var query = ""
    @State private var found: CardGroups?
    // The text `found` is for: until it catches up with the field, the old
    // rows take no taps, so a quick tap never adds a card from them.
    @State private var foundFor = ""
    @State private var refusal: String?
    @State private var tapped = 0

    private var held: Set<String> { Set(model.walletCards.map(\.id)) }

    var body: some View {
        List {
            if let found, !found.quick.isEmpty {
                Section {
                    QuickGrid(cards: found.quick, held: held, before: before, toggle: toggle)
                        .listRowInsets(EdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12))
                } header: {
                    Text(found.quickTitle).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }
            ForEach(found?.groups ?? []) { group in
                Section {
                    ForEach(group.cards) { card in
                        CardPickRow(card: card, on: held.contains(card.id), kept: before.contains(card.id)) {
                            toggle(card.id)
                        }
                    }
                } header: {
                    if !group.title.isEmpty { Text(group.title).foregroundStyle(Color.inkSecondary) }
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !group.title.isEmpty && !(found?.quick.isEmpty ?? true && group.id == found?.groups.first?.id))
                .sectionIndexLabel(group.index.isEmpty ? nil : group.index)
                .allowsHitTesting(foundFor == query)
            }
        }
        .canvasList()
        .listSectionIndexVisibility(query.isEmpty ? .visible : .hidden)
        .overlay {
            if let found, found.groups.isEmpty && !query.isEmpty {
                ContentUnavailableView.search(text: query)
            }
        }
        .searchHintColor(found?.searchPrompt ?? "")
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: found?.searchPrompt ?? "")
        .autocorrectionDisabled()
        .task(id: "\(query)|\(model.revision)") {
            if let next = try? await model.cards(matching: query), !Task.isCancelled {
                found = next
                foundFor = query
            }
        }
        .refusalAlert($refusal)
        .sensoryFeedback(.selection, trigger: tapped)
    }

    // Counted in `model.savingCredits` from the tap, so the score Done or
    // Close opens asks once the card is in.
    private func toggle(_ id: String) {
        guard !before.contains(id) else { return }
        tapped += 1
        model.savingCredits += 1
        Task {
            defer { model.savingCredits -= 1 }
            if held.contains(id) {
                refusal = await model.remove(id)
                if refusal == nil { added.removeAll { $0 == id } }
            } else {
                refusal = await model.add(id, fromPicker: true)
                if refusal == nil && !added.contains(id) { added.append(id) }
            }
        }
    }
}

// The common cards as tiles, two or three to a row.
private struct QuickGrid: View {
    let cards: [CardRow]
    let held: Set<String>
    let before: Set<String>
    let toggle: (String) -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let columns = [GridItem(.adaptive(minimum: size.isAccessibilitySize ? 220 : 100), spacing: 10)]
        LazyVGrid(columns: columns, spacing: 10) {
            ForEach(cards) { card in
                QuickTile(card: card, on: held.contains(card.id), kept: before.contains(card.id)) {
                    toggle(card.id)
                }
            }
        }
    }
}

private struct QuickTile: View {
    let card: CardRow
    let on: Bool
    let kept: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 8) {
                ZStack(alignment: .topTrailing) {
                    CardArtView(art: card.art, width: 64)
                    if on {
                        Image(systemName: "checkmark.circle.fill")
                            .symbolRenderingMode(.palette)
                            .foregroundStyle(.white, Color.accentColor)
                            .font(.title3)
                            .offset(x: 8, y: -8)
                            .transition(.scale.combined(with: .opacity))
                    }
                }
                FittedName(card, style: .footnote, weight: on ? .semibold : .regular, lines: 3, alignment: .center)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            .padding(.vertical, 10)
            .padding(.horizontal, 6)
            .background(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .fill(on ? AnyShapeStyle(Color.accentColor.opacity(0.14)) : AnyShapeStyle(.fill.quaternary))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(on ? Color.accentColor : .clear, lineWidth: 2)
            )
            .contentShape(RoundedRectangle(cornerRadius: 14))
            .animation(.snappy, value: on)
        }
        .buttonStyle(KeptTileStyle())
        .disabled(kept)
        .accessibilityLabel(card.shortName)
        .accessibilityValue(on ? (kept ? "In your wallet" : "Added") : "")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// A card already in the wallet stays readable (4.5:1 or better): the plain
// style's disabled look halves it, and the tick already says it's added.
private struct KeptTileStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .opacity(isEnabled ? (configuration.isPressed ? 0.6 : 1) : 0.75)
    }
}

private struct CardPickRow: View {
    let card: CardRow
    let on: Bool
    let kept: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                CardListRow(card: card)
                Spacer()
                Image(systemName: on ? "checkmark.circle.fill" : "plus.circle")
                    .font(.title3)
                    .foregroundStyle(on ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(.primary)
        .disabled(kept)
        .accessibilityValue(on ? (kept ? "In your wallet" : "Added") : "")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

// What the new cards need: picks, activations and memberships. Every
// answer saves as it's tapped; Skip and Done both just close, and `finish`
// names that button when it leads on to the score.
struct SetupView: View {
    @Environment(AppModel.self) private var model
    let ids: [String]
    var finish: String? = nil
    var working = false
    let done: () -> Void
    @State private var setup: Setup?
    @State private var refusal: String?
    @State private var answered = false

    // Counted in `model.savingCredits` from the tap, so the score Done opens
    // asks once it's saved.
    private func save(_ id: String, _ edit: [String: Any]) {
        model.savingCredits += 1
        Task {
            refusal = await model.edit(id, edit)
            model.savingCredits -= 1
        }
    }

    var body: some View {
        Form {
            if let setup {
                if let lead = setup.lead {
                    Section {
                    } footer: {
                        Text(lead).foregroundStyle(Color.inkSecondary)
                            .font(.subheadline)
                    }
                }
                ForEach(setup.cards) { card in
                    Section {
                        ForEach(card.notes, id: \.self) { note in
                            Text(note)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                        ForEach(card.picks) { group in
                            PickChips(group: group) { option in
                                save(card.card.id, ["pick": ["choice": group.choice, "option": option]])
                            }
                        }
                        if !card.activations.isEmpty {
                            ActivationToggles(title: card.activationsTitle, rows: card.activations) { rule, on in
                                save(card.card.id, ["activate": ["rule": rule, "on": on]])
                            }
                        }
                        if let renewal = card.renewal {
                            let label = HStack(spacing: 6) {
                                Text(renewal.label)
                                    .font(.subheadline.weight(.semibold))
                                InfoButton(lines: [renewal.why], label: renewal.label)
                            }
                            .fixedSize()
                            let picker = AnniversaryPicker(anniversary: renewal, months: model.home?.months ?? []) { month, day in
                                save(card.card.id, ["anniversary": ["month": month, "day": day]])
                            }
                            .fixedSize()
                            ViewThatFits(in: .horizontal) {
                                HStack(spacing: 6) {
                                    label
                                    Spacer(minLength: 4)
                                    picker
                                }
                                VStack(alignment: .leading, spacing: 4) {
                                    label
                                    picker
                                }
                            }
                        }
                    } header: {
                        HStack(spacing: 10) {
                            CardArtView(art: card.card.art, width: 36)
                            WholeWords(card.card.shortName, narrow: card.card.narrowName)
                                .font(.headline)
                                .foregroundStyle(Color.primary)
                                .textCase(nil)
                        }
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: true, card.id != setup.cards.first?.id)
                }
                if let memberships = setup.memberships {
                    Section {
                        MembershipControls(toggles: memberships.toggles, menus: memberships.menus, refusal: $refusal)
                    } header: {
                        Text(memberships.title).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: true, !setup.cards.isEmpty)
                }
            }
        }
        .disabled(working)
        .canvasList()
        .navigationTitle(setup?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if finish == nil {
                ToolbarItem(placement: .confirmationAction) {
                    Button((answered ? setup?.done : setup?.skip) ?? "") { done() }
                        .buttonStyle(.glassProminent)
                }
            }
        }
        .finishBar(finish, working: working) { done() }
        .task(id: model.revision) {
            if let next = try? await model.setup(for: ids, asked: setup?.asked) {
                if setup != nil { answered = true }
                setup = next
            }
        }
        .refusalAlert($refusal)
    }
}

// A label as long as "See your earnrate score" would squeeze the title out
// of the bar, so it goes under the list instead.
private struct FinishBar: ViewModifier {
    let label: String?
    let working: Bool
    let action: () -> Void

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .bottom) {
            if let label {
                Button(action: action) {
                    Text(label)
                        .font(.headline)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .opacity(working ? 0 : 1)
                        .overlay {
                            if working { ProgressView().tint(.white) }
                        }
                        .frame(maxWidth: .infinity)
                }
                .allowsHitTesting(!working)
                .buttonStyle(.glassProminent)
                .controlSize(.large)
                .padding(.horizontal, 20)
                .padding(.bottom, 8)
            }
        }
    }
}

private extension View {
    func finishBar(_ label: String?, working: Bool, action: @escaping () -> Void) -> some View {
        modifier(FinishBar(label: label, working: working, action: action))
    }
}

// A card's category picks as chips, with what each pick covers.
struct PickChips: View {
    let group: PickGroup
    let pick: (String) -> Void
    @State private var tapped = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(group.legend)
                    .font(.subheadline.weight(.semibold))
                Spacer()
                Text(group.count)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            FlowLayout(spacing: 8) {
                ForEach(group.options) { option in
                    Chip(label: option.label, on: option.on, enabled: option.enabled) {
                        tapped += 1
                        pick(option.id)
                    }
                }
            }
            ForEach(group.info, id: \.self) { info in
                DisclosureGroup(info.question) {
                    Text(info.answer)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                }
                .font(.footnote)
            }
        }
        .padding(.vertical, 4)
        .sensoryFeedback(.selection, trigger: tapped)
    }
}

struct ActivationToggles: View {
    let title: String
    let rows: [ActivationRow]
    let set: (String, Bool) -> Void

    var body: some View {
        Text(title)
            .font(.subheadline.weight(.semibold))
        ForEach(rows) { row in
            SwiftUI.Toggle(isOn: Binding(get: { row.on }, set: { set(row.rule, $0) })) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.label)
                        .font(.subheadline)
                    if let opens = row.opens {
                        Text(opens)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                }
            }
            .disabled(row.opens != nil)
        }
    }
}

// Memberships as switches, and a menu for each group of tiers.
struct MembershipControls: View {
    @Environment(AppModel.self) private var model
    let toggles: [OnOff]
    let menus: [TierMenu]
    @Binding var refusal: String?

    // Counted in `model.savingCredits` from the tap, so the score under
    // Settings or Add cards asks once it's saved.
    private func save(_ edit: [String: Any]) {
        model.savingCredits += 1
        Task {
            refusal = await model.editSettings(edit)
            model.savingCredits -= 1
        }
    }

    var body: some View {
        ForEach(toggles) { toggle in
            // Non-breaking hyphens, so "REI Co-op" never wraps at its hyphen.
            SwiftUI.Toggle(toggle.label.replacingOccurrences(of: "-", with: "\u{2011}"), isOn: Binding(get: { toggle.on }, set: { on in
                save(["membership": ["id": toggle.id, "on": on]])
            }))
            .accessibilityLabel(toggle.label)
        }
        ForEach(menus) { menu in
            Picker(menu.label, selection: Binding(get: { menu.selected }, set: { id in
                save(["tier": ["group": menu.id, "id": orNull(id)]])
            })) {
                Text(menu.none).tag(String?.none)
                ForEach(menu.options) { option in
                    Text(option.label).tag(String?.some(option.id))
                }
            }
        }
    }
}
