import SwiftUI

// One store or category's answer: the pick, then the rest of the ranking.
struct AnswerScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let query: String
    // A place found nearby: its name as Apple Maps gives it, and the kind
    // of place it is when earnrate knows it only by that.
    private let whole: Bool
    // Where that place is, so it can be watched for store nudges.
    private let at: Spot?

    @State private var displayed: (answer: Answer, key: Key)?
    private var answer: Answer? { displayed?.answer }
    @State private var failure: String?
    @State private var attempt = 0
    @State private var countedOfferAnswer = false
    @State private var scope: Scope?
    @State private var kind: String?
    // Where the kind came from: "apple", "picked" (the person said so) or
    // "guess" (from the name).
    @State private var kindFrom: String?
    @State private var all = false
    @State private var placed = false
    @State private var width: CGFloat = 390
    // With Partner's cards kept, Both (theirs beside yours) leads unless the
    // route asked for the person's own answer; nil until a scope is tapped
    // or remembered, and kept through amount and purchase changes.
    private let personal: Bool
    // The card the trip's Lock Screen showed for this place.
    private let shown: String?
    // A nudge's I used it: the record sheet opens once for its card.
    private let use: NudgeRecord?
    @State private var usedOpened = false
    // The nudge whose sheet is open with nothing recorded yet: closed so,
    // it waits in Watch purchases again.
    @State private var unrecorded: NudgeDelivery?
    @State private var both: Bool?
    @State private var pair: AnswerPair?

    init(query: String, kind: String? = nil, kindFrom: String? = nil, whole: Bool = false, at: Spot? = nil,
         personal: Bool = false, shown: String? = nil, use: NudgeRecord? = nil, outside: Bool = false) {
        self.query = query
        self.whole = whole
        self.at = at
        self.personal = personal
        self.shown = shown
        self.use = use
        _kind = State(initialValue: kind)
        _kindFrom = State(initialValue: kind == nil ? nil : kindFrom)
        let model = AppModel.shared
        let start = model.answerChoices.start(outside: outside, partner: model.partner.cards != nil, cards: model.hasCards)
        _scope = State(initialValue: start == .yours ? .yours : start == .every ? .every : nil)
        _both = State(initialValue: start.map { $0 == .both })
        #if DEBUG
        if let entered = DealsFixture.launched?.amount { _amount = State(initialValue: entered) }
        #endif
    }

    private var pairing: Bool { model.partner.cards != nil && (both ?? !personal) }

    private var bothBinding: Binding<Bool>? {
        guard model.partner.cards != nil else { return nil }
        return Binding(get: { pairing }, set: {
            both = $0
            if $0 { model.answerChoices.tap(.both) }
        })
    }

    private struct PairKey: Equatable {
        let answer: Key
        let partner: [String]?
        let revision: Int
        let on: Bool
    }
    // How this purchase is paid, for this answer only: never saved.
    @State private var payment: String?
    // Paying abroad is remembered, and follows the phone's country
    // (AbroadMode).
    private var abroad: Bool { AbroadMode.shared.on }
    private var abroadBinding: Binding<Bool> {
        Binding(get: { AbroadMode.shared.on }, set: { AbroadMode.shared.set($0) })
    }
    // The amount chip's, for this answer only; nil until it's used.
    @State private var amount: Double?
    private struct Recording: Identifiable {
        let target: RecordTarget
        let ask: RecordAsk
        let store: String
        let kind: String?
        let kindFrom: String?
        let abroad: Bool
        let payment: String?
        var paid: Date?
        var delivery: NudgeDelivery?
        var id: String { target.id }
    }

    @State private var recording: Recording?
    // "I used it" on a pick that beats the everyday card, still recorded.
    @State private var recordedOverEveryday = false

    private struct Key: Equatable {
        let scope: Scope?
        let kind: String?
        let kindFrom: String?
        let all: Bool
        let payment: String?
        let abroad: Bool
        let amount: Double?
        let revision: Int
        let deals: Int
        let attempt: Int
    }

    private var largeTitleFits: Bool {
        let title = answer?.title ?? query
        return NameFit.fits(title, font: NameFit.font(.largeTitle, .bold, size), width: width - 32, lines: 1)
    }

    var body: some View {
        let key = Key(scope: scope, kind: kind, kindFrom: kindFrom, all: all, payment: payment, abroad: abroad, amount: amount, revision: model.revision, deals: model.dealsRevision, attempt: attempt)
        Group {
            if let displayed {
                let answer = displayed.answer
                AnswerList(
                    answer: answer,
                    scope: scopeBinding(answer),
                    both: bothBinding,
                    pair: pair,
                    kind: kindBinding,
                    all: $all,
                    payment: $payment,
                    abroad: abroadBinding,
                    amount: $amount,
                    used: { target in
                        guard let ask = answer.record else { return }
                        recording = Recording(target: target, ask: ask, store: answer.title,
                                              kind: displayed.key.kind, kindFrom: displayed.key.kindFrom, abroad: displayed.key.abroad,
                                              payment: displayed.key.payment)
                    },
                    confirm: { pick(kind) },
                    // A guess from the name never makes a nudge.
                    watch: at.flatMap { spot in model.hasCards && kindFrom != "guess" ? (spot, query) : nil },
                    shown: shown
                )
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
        // Blank until the answer names it: the typed text ("whole foods",
        // "groceries") isn't always the title, and a title that changes flashes.
        // An answer that lands before iOS has put the screen up (a search just
        // closed) loses its title, so it's shown only once the screen is placed.
        .navigationTitle(placed ? answer?.title ?? (failure == nil ? "" : query) : "")
        .background(WhenPlaced { placed = true })
        // A large title is cut at the end of its one line ("Whole Foo…"),
        // so a title too long for it is shown inline.
        .navigationBarTitleDisplayMode(size.isAccessibilitySize || !largeTitleFits ? .inline : .large)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .task(id: key) {
            do {
                let result = try await model.answer(query, scope: key.scope, kind: key.kind, kindFrom: key.kindFrom, appleKind: at?.appleKind, all: key.all, payment: key.payment, abroad: key.abroad, whole: whole, amount: key.amount)
                guard !Task.isCancelled else { return }
                displayed = (result, key)
                if !countedOfferAnswer {
                    countedOfferAnswer = true
                    if !fromDeal(result) { model.noteNotificationAnswer(result.title) }
                }
                failure = nil
                openUsed(result, key: key)
            } catch {
                guard !Task.isCancelled else { return }
                failure = error.localizedDescription
            }
        }
        .task(id: PairKey(answer: key, partner: model.partner.cards, revision: model.partner.revision, on: pairing)) {
            await comparePartner(key)
        }
        .sensoryFeedback(.selection, trigger: kind)
        .sensoryFeedback(.selection, trigger: scope)
        .sensoryFeedback(.selection, trigger: both)
        .sensoryFeedback(.selection, trigger: payment)
        .sensoryFeedback(.selection, trigger: abroad)
        .closedFromOutside($recording)
        .sheet(item: $recording, onDismiss: {
            releaseUsed()
            guard recordedOverEveryday else { return }
            recordedOverEveryday = false
            Task { await model.answerPaidOff() }
        }) { booking in
            RecordSheet(target: booking.target, ask: booking.ask, store: booking.store, query: query,
                        kind: booking.kind, kindFrom: booking.kindFrom, abroad: booking.abroad,
                        payment: booking.payment, whole: whole, paid: booking.paid) { kept in
                recordedOverEveryday = kept && booking.target.beatsEveryday
                if kept, let delivery = booking.delivery {
                    unrecorded = nil
                    StoreNudges.shared.settle(delivery.id)
                }
            } undone: {
                unrecorded = nil
                if let delivery = booking.delivery { StoreNudges.shared.requeue(delivery) }
            }
            // Also when the screen goes with it (Watch purchases opening).
            .onDisappear { releaseUsed() }
        }
        // Leaving an answer whose pick beat the everyday card.
        .onDisappear {
            guard failure == nil, answer?.pick?.beatsEveryday == true else { return }
            Task { await model.answerPaidOff(leaving: query) }
        }
    }

    // Counting an answer keeps its store's name in UserDefaults, which is
    // backed up; a store known from a saved deal is never kept there.
    private func fromDeal(_ answer: Answer) -> Bool {
        if model.recents.contains(where: { $0.caseInsensitiveCompare(query) == .orderedSame }) { return false }
        return answer.deals != nil || model.dealsHome?.rows.contains { $0.store == query } == true
    }

    private func scopeBinding(_ answer: Answer) -> Binding<Scope> {
        Binding(get: { answer.scope }, set: {
            scope = $0
            all = false
            both = false
            model.answerChoices.tap($0 == .yours ? .yours : .every)
        })
    }

    // Both: this purchase, as asked here, for the person's cards and the
    // kept partner's. Read-only; a newer ask or a change to the partner
    // drops an older one.
    private func comparePartner(_ key: Key) async {
        guard let partner = model.partner.cards else {
            pair = nil
            return
        }
        do {
            let text = try await model.whoPaysScreen()
            pair = AnswerPair(text: text, comparison: nil, failure: nil, retry: { attempt += 1 })
            guard pairing else { return }
            let comparison = try await model.whoPaysAnswer(query, partner: partner, kind: key.kind, kindFrom: key.kindFrom,
                                                         payment: key.payment, abroad: key.abroad, whole: whole, amount: key.amount)
            guard !Task.isCancelled else { return }
            pair = AnswerPair(text: text, comparison: comparison, failure: nil, retry: { attempt += 1 })
            if let view = comparison.view {
                AccessibilityNotification.Announcement([view.headline, view.difference].compactMap { $0 }.joined(separator: ", ")).post()
            }
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled, let text = pair?.text else { return }
            pair = AnswerPair(text: text, comparison: nil, failure: error.localizedDescription, retry: { attempt += 1 })
        }
    }

    // A kind tapped is the person's pick for this place, kept on the phone
    // for a place Card for here found; "Not sure" forgets it.
    private var kindBinding: Binding<String?> {
        Binding(get: { kind }, set: { pick($0) })
    }

    private func pick(_ next: String?) {
        kind = next
        kindFrom = next == nil ? nil : "picked"
        if let at { PlaceKinds.shared.set(next, for: at) }
    }

    // Once, on the first answer: only for the nudge's own card, when this
    // answer can record it and the nudge still waits. Otherwise the answer
    // shows as a tap opens it, and the nudge waits in Watch purchases.
    private func openUsed(_ answer: Answer, key: Key) {
        guard let use, !usedOpened else { return }
        usedOpened = true
        guard let ask = answer.record, !pairing, ask.cards.contains(use.cardId) else {
            leaveWaiting(use)
            return
        }
        let target: RecordTarget
        if let pick = answer.pick, pick.cardId == use.cardId {
            target = RecordTarget(cardId: pick.cardId, name: pick.name, art: pick.art, beatsEveryday: pick.beatsEveryday)
        } else if let row = answer.rows.first(where: { $0.card.id == use.cardId }) {
            target = RecordTarget(cardId: row.card.id, name: row.card.shortName, art: row.card.art)
        } else {
            leaveWaiting(use)
            return
        }
        guard let queued = StoreNudges.shared.opened(use.delivery) else { return }
        unrecorded = queued
        recording = Recording(target: target, ask: ask, store: answer.title, kind: key.kind, kindFrom: key.kindFrom,
                              abroad: key.abroad, payment: key.payment, paid: use.paid, delivery: queued)
    }

    // Watch purchases opens at the next foreground (not now: its Enter
    // amount leads here), and never for an answer opened from there, which
    // would reopen it at every foreground.
    private func leaveWaiting(_ use: NudgeRecord) {
        if !use.fromReview { model.useWaits(now: false) }
    }

    private func releaseUsed() {
        guard let delivery = unrecorded else { return }
        unrecorded = nil
        StoreNudges.shared.requeue(delivery)
    }
}

// Calls back once the screen is in the window, so its navigation bar is up.
private struct WhenPlaced: UIViewRepresentable {
    let action: () -> Void

    func makeUIView(context: Context) -> Probe { Probe(action: action) }

    func updateUIView(_ probe: Probe, context: Context) {}

    final class Probe: UIView {
        let action: () -> Void

        init(action: @escaping () -> Void) {
            self.action = action
            super.init(frame: .zero)
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            guard window != nil else { return }
            let action = action
            DispatchQueue.main.async { action() }
        }
    }
}

// Both's comparison for an answer, with the sheet's words.
struct AnswerPair {
    let text: WhoPaysScreenText
    let comparison: WhoPaysComparison?
    let failure: String?
    let retry: () -> Void
}

private struct AnswerList: View {
    let answer: Answer
    @Binding var scope: Scope
    // Set with Partner's cards kept: Both is offered beside the scopes.
    let both: Binding<Bool>?
    let pair: AnswerPair?
    @Binding var kind: String?
    @Binding var all: Bool
    @Binding var payment: String?
    @Binding var abroad: Bool
    @Binding var amount: Double?
    let used: (RecordTarget) -> Void
    let confirm: () -> Void
    // A place from Card for here, and its query: offers store nudges.
    let watch: (Spot, String)?
    let shown: String?
    @Environment(AppModel.self) private var model
    @State private var open: Set<String> = []
    @State private var refusal: String?
    @State private var dealEdited: DealEdited?

    private var arts: [CardArt] {
        [lead?.card.art ?? answer.pick?.art, answer.rows.first?.card.art].compactMap { $0 }
    }

    private var pairing: Bool { both?.wrappedValue == true }

    private var kinds: Answer.Kinds? {
        #if DEBUG
        if DealsFixture.launched?.known == true { return nil }
        #endif
        return answer.kinds
    }

    private var lead: AnswerDeals.Lead? { pairing ? nil : answer.deals?.lead }

    // Nil without a deal, so the answer is drawn as if there were no deals.
    private var dealBox: DealBox? {
        let rows = answer.deals?.rows ?? []
        guard !pairing, answer.scope == .yours, !rows.isEmpty || dealEdited != nil else { return nil }
        return DealBox(rows: rows, pickId: answer.pick?.cardId, led: lead != nil, edited: dealEdited, edit: editDeal)
    }

    private func editDeal(_ key: String, _ edit: DealEdit) {
        Task {
            guard await model.editDeal(key, edit) else {
                refusal = "Couldn't save this change. Try again."
                return
            }
            dealEdited = edit == .added || edit == .hide ? DealEdited(key: key, edit: edit) : nil
        }
    }

    private var choice: Binding<AnswerChoice> {
        Binding(get: {
            if pairing { return .both }
            return answer.scope == .yours ? .yours : .every
        }, set: { next in
            switch next {
            case .both: both?.wrappedValue = true
            case .yours: scope = .yours
            case .every: scope = .every
            }
        })
    }

    private func canRecord(_ id: String) -> Bool {
        !pairing && answer.record?.cards.contains(id) == true
    }

    private func linked(_ note: String, _ part: String) -> AttributedString {
        var text = AttributedString(note)
        if let range = text.range(of: part) {
            text[range].foregroundColor = Color.accentColor
            text[range].font = .footnote.weight(.semibold)
        }
        return text
    }

    var body: some View {
        List {
            Section {
                if !pairing, let pick = answer.pick {
                    AnswerExplanation(title: answer.assumesTitle, pick: pick,
                                      deals: answer.deals?.worked ?? [], assumptions: answer.assumes)
                        .surfaceRows()
                }
            } header: {
                VStack(alignment: .leading, spacing: 12) {
                    if abroad {
                        AbroadBanner()
                    }
                    scopePicker
                    if pairing { purchaseControls }
                    if let kinds {
                        KindsAsk(kinds: kinds, kind: $kind, confirm: confirm)
                    }
                    if !pairing {
                        purchaseHints
                        ForEach(answer.enroll) { line in
                            EnrollLine(text: line.text, button: line.button) {
                                markEnrolled(line.cardId, line.credit)
                            }
                        }
                        ForEach(answer.callouts.filter { lead?.hides.contains($0) != true }, id: \.self) { line in
                            Label {
                                Text(line)
                            } icon: {
                                Image(systemName: "info.circle").foregroundStyle(Color.caution)
                            }
                            .font(.subheadline)
                        }
                    }
                    if let lead, let pick = answer.pick {
                        DealHero(lead: lead, pick: pick, deal: dealBox,
                                 usedLabel: canRecord(lead.card.id) ? answer.record?.label : nil,
                                 used: used)
                    } else if !pairing, let pick = answer.pick {
                        AnswerHero(pick: pick, deal: dealBox,
                                   usedLabel: canRecord(pick.cardId) ? answer.record?.label : nil,
                                   used: used)
                        if let shown, shown != pick.cardId, answer.scope == .yours {
                            Label(ShoppingCopy.changed, systemImage: "arrow.triangle.2.circlepath")
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    } else if !pairing, let verdict = answer.verdict {
                        VerdictText(verdict: verdict)
                        if let dealBox {
                            dealBox
                                .padding(14)
                                .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
                        }
                    }
                    if !pairing { purchaseControls }
                    if let (spot, query) = watch {
                        NudgeButton(spot: spot, query: query, kind: kind)
                    }
                }
                .textCase(nil)
                .padding(.bottom, 8)
            } footer: {
                if !pairing, let note = answer.scopeNote {
                    if let add = answer.scopeAdd {
                        // The whole sentence is the link, as on the site.
                        Button {
                            model.addingCardsInPlace = true
                            model.addingCards = true
                        } label: {
                            Text(linked(note, add)).foregroundStyle(Color.inkSecondary)
                        }
                        .buttonStyle(.plain)
                    } else {
                        Text(note).foregroundStyle(Color.inkSecondary)
                    }
                }
            }
            // Resized while a sheet covers it (an iPhone Duo folding), the list
            // keeps measuring this header at the old width and cuts a headline
            // that grows after it to one line. A section with a new id is
            // measured afresh.
            .id(answer.pick?.detail)

            if pairing {
                pairSections
            } else {
                personalSections
            }
        }
        .listSectionSpacing(.compact)
        .cardBackdrop(arts)
        .washedBar(arts)
        .sensoryFeedback(.selection, trigger: open)
        .sensoryFeedback(.selection, trigger: dealEdited)
        .refusalAlert($refusal)
        #if DEBUG
        .task {
            guard let edit = DealsFixture.launched?.edit, let key = answer.deals?.rows.first?.key else { return }
            editDeal(key, edit)
        }
        #endif
    }

    private var purchaseControls: some View {
        FlowLayout(spacing: 8) {
            AmountChip(shown: answer.amount, ask: answer.amountAsk, amount: $amount)
            if let chip = answer.scopeChip {
                InfoChip(label: chip.label, symbol: CategorySymbol.of(chip.category), lines: chip.info.map { [$0] } ?? [], large: true)
            }
            PurchaseMenu(options: answer.purchase, payment: $payment, abroad: $abroad)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var purchaseHints: some View {
        ForEach(answer.purchase.hints) { hint in
            Button {
                payment = hint.payment
            } label: {
                Label(hint.text, systemImage: "wave.3.right")
                    .font(.subheadline)
            }
            .buttonStyle(.bordered)
            .buttonBorderShape(.roundedRectangle)
        }
    }

    @ViewBuilder private var scopePicker: some View {
        if let pair, both != nil {
            Picker("Which cards", selection: choice) {
                Text(pair.text.both).tag(AnswerChoice.both)
                if answer.canChooseScope { Text(answer.labels.yours).tag(AnswerChoice.yours) }
                Text(answer.labels.every).tag(AnswerChoice.every)
            }
            .pickerStyle(.segmented)
        } else if answer.canChooseScope {
            Picker("Which cards", selection: $scope) {
                Text(answer.labels.yours).tag(Scope.yours)
                Text(answer.labels.every).tag(Scope.every)
            }
            .pickerStyle(.segmented)
        }
    }

    // Both: who pays between the person and Partner, Partner's cards one
    // tap away. No row here records, adds or saves anything.
    @ViewBuilder private var pairSections: some View {
        if let pair {
            if let comparison = pair.comparison {
                WhoPaysResult(comparison: comparison, every: answer.labels.every)
            } else if let failure = pair.failure {
                Section {
                    Label(model.home?.failed.compare ?? "", systemImage: "exclamationmark.triangle")
                    Text(failure).font(.footnote).foregroundStyle(Color.inkSecondary)
                    Button(model.home?.failed.retry ?? "", action: pair.retry)
                }
                .surfaceRows()
            } else {
                ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear)
            }
            Section {
                NavigationLink {
                    PartnerView(text: pair.text, name: model.partner.name)
                } label: {
                    LabeledContent(pair.text.sides.saved) {
                        Text(model.partner.cards?.count ?? 0, format: .number)
                    }
                }
            } footer: {
                Text(pair.text.partner.saved).foregroundStyle(Color.inkSecondary)
            }
            .surfaceRows()
        }
    }

    @ViewBuilder private var personalSections: some View {
        if let credit = answer.pick?.siteCredit {
            Section {
                SiteCreditDisclosure(credit: credit)
            }
            .surfaceRows()
        }

        if !answer.protections.isEmpty {
            Section {
                ForEach(answer.protections) { ProtectionDisclosure(row: $0) }
            }
            .surfaceRows()
        }

        if let bill = answer.bill {
            Section {
                RowLink(value: Route.bills(bill.key)) {
                    HStack(spacing: 10) {
                        FeatureBadge(feature: .bills)
                        Text(bill.label)
                    }
                }
            }
            .surfaceRows()
        }

        if !answer.credits.isEmpty {
            Section {
                ForEach(answer.credits) { credit in
                    RowLink(value: Route.card(credit.card.id)) {
                        CreditRowView(credit: credit, held: answer.labels.held)
                    }
                    if let enroll = credit.enroll {
                        Button {
                            markEnrolled(credit.card.id, credit.credit)
                        } label: {
                            Label(enroll, systemImage: "checkmark.circle")
                                .font(.subheadline.weight(.semibold))
                        }
                        .accessibilityLabel("\(enroll): \(credit.card.shortName)")
                    }
                }
            } header: {
                SectionTitle(answer.creditsTitle)
            }
            .surfaceRows()
        }

        let others = answer.rows.filter { $0.card.id != lead?.card.id }
        if !others.isEmpty {
            Section {
                ForEach(others) { row in
                    RankRow(
                        row: row,
                        markHeld: answer.scope == .every,
                        labels: answer.labels,
                        usedLabel: canRecord(row.card.id) ? answer.record?.label : nil,
                        expanded: open.contains(row.id),
                        toggle: { toggle(row.id) },
                        used: { used(RecordTarget(cardId: row.card.id, name: row.card.shortName, art: row.card.art)) }
                    )
                }
                if let more = answer.moreLabel {
                    Button(more) { all = true }
                }
            } header: {
                if let title = answer.rankingTitle {
                    SectionTitle(title)
                }
            }
            .surfaceRows()
        }

        if !answer.memberRows.isEmpty {
            Section {
                ForEach(answer.memberRows) { MemberRowView(row: $0, cardPage: answer.labels.cardPage) }
            } header: {
                SectionTitle(answer.membersTitle)
            }
            .surfaceRows()
        }

        if !answer.perkLines.isEmpty {
            Section {
                ForEach(answer.perkLines, id: \.self) { line in
                    Label(line, systemImage: "gift")
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .surfaceRows()
        }

        let assumes = answer.assumes + (answer.deals?.worked ?? [])
        if answer.pick == nil && !assumes.isEmpty {
            Section {
                AssumesDisclosure(title: answer.assumesTitle, lines: assumes)
            }
            .surfaceRows()
        }
    }

    private func markEnrolled(_ cardId: String, _ credit: String) {
        Task {
            refusal = await model.edit(cardId, ["credit": ["tap": credit, "before": NSNull()]])
        }
    }

    private func toggle(_ id: String) {
        withAnimation(.snappy) {
            if open.contains(id) { open.remove(id) } else { open.insert(id) }
        }
    }
}

// A store earnrate doesn't know: why only base rates apply, then the kinds
// of places to tap.
private struct KindsAsk: View {
    let kinds: Answer.Kinds
    @Binding var kind: String?
    let confirm: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let lead = kinds.lead {
                Text(lead)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(kinds.prompt)
                .font(.headline)
                .foregroundStyle(Color.primary)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            KindChips(kinds: kinds, kind: $kind)
            if let right = kinds.confirm {
                Button(right, systemImage: "checkmark", action: confirm)
                    .labelStyle(.titleAndIcon)
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
            }
        }
        .multilineTextAlignment(.leading)
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

// The kinds of places to tap for a store earnrate doesn't know: the common
// ones as chips, the rest in a menu.
private struct KindChips: View {
    let kinds: Answer.Kinds
    @Binding var kind: String?

    var body: some View {
        let inMore = kinds.more.first { $0.key == kind }
        FlowLayout(spacing: 8) {
            ForEach(kinds.quick) { k in
                Chip(label: k.label, on: kind == k.key) {
                    kind = kind == k.key ? nil : k.key
                }
            }
            SwiftUI.Menu {
                Picker(kinds.moreLabel, selection: $kind) {
                    Text(kinds.clear).tag(String?.none)
                    ForEach(kinds.more) { k in
                        Text(k.label).tag(String?.some(k.key))
                    }
                }
            } label: {
                ChipLabel(label: inMore?.label ?? kinds.moreLabel, on: inMore != nil, menu: true)
            }
            .accessibilityLabel(kinds.moreLabel)
            .accessibilityValue(inMore?.label ?? "")
        }
        .padding(.vertical, 4)
    }
}

// "Primary rental car coverage · Chase Sapphire Preferred, up to $60,000",
// and what paying with it gives up when it isn't the pick: a tap opens what
// the card needs and each card's terms.
struct ProtectionDisclosure: View {
    let row: ProtectionRow
    @State private var open = false

    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            VStack(alignment: .leading, spacing: 6) {
                Text(row.text)
                ForEach(row.cards, id: \.self) { Text($0) }
            }
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
            .padding(.top, 2)
        } label: {
            VStack(alignment: .leading, spacing: 2) {
                Text(row.label)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.primary)
                Text(row.line)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
                // The opened sentence says the trade again.
                if !open, let trade = row.trade {
                    Text(trade)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                }
            }
            .accessibilityElement(children: .combine)
        }
        .sensoryFeedback(.selection, trigger: open)
    }
}

// "$300 Capital One Travel credit": a tap says what the credit pays and
// that the rate is counted on the whole booking.
private struct SiteCreditDisclosure: View {
    let credit: Answer.SiteCredit
    @State private var open = false

    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(credit.lines, id: \.self) { Text($0) }
            }
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
            .padding(.top, 2)
        } label: {
            Text(credit.label)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.primary)
        }
        .sensoryFeedback(.selection, trigger: open)
    }
}

// A card that needs a membership: the card and its rate, tagged with the
// membership, opening its page.
private struct MemberRowView: View {
    let row: Answer.MemberRow
    let cardPage: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        RowLink(value: Route.card(row.card.id)) {
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                : AnyLayout(HStackLayout(alignment: .center, spacing: 10))
            layout {
                CardArtView(art: row.card.art, width: 28, scales: false)
                LedgerLine(wholeName: NameFit.longestWord(row.card.shortName, size)) {
                    VStack(alignment: .leading, spacing: 3) {
                        WholeWords(row.card.shortName, narrow: row.card.narrowName)
                            .font(.subheadline.weight(.semibold))
                        MembershipTag(text: row.membership)
                    }
                } figure: {
                    Text(row.rate)
                        .font(.figure(.body, weight: .semibold))
                        .foregroundStyle(row.rate.isCost ? Color.caution : Color.primary)
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

private struct AnswerExplanation: View {
    let title: String
    let pick: Answer.Pick
    let deals: [String]
    let assumptions: [String]
    @State private var open = false

    var body: some View {
        let explanation = pick.compact?.explanation
        DisclosureGroup(isExpanded: $open) {
            let lines = (explanation?.rule ?? [pick.reason])
                + deals + assumptions + [explanation?.bonus, explanation?.confidence].compactMap { $0 }
            VStack(alignment: .leading, spacing: 6) {
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    Text(line)
                }
                if let evidence = explanation?.evidence {
                    Link(evidence.quote, destination: evidence.url)
                }
            }
            .font(.footnote)
            .padding(.top, 2)
        } label: {
            Text(explanation?.title ?? title)
                .font(.headline)
                .foregroundStyle(Color.primary)
        }
        .sensoryFeedback(.selection, trigger: open)
        #if DEBUG
        .onAppear { if DealsFixture.launched?.opens("worked") == true { open = true } }
        #endif
    }
}

// "None of your cards work here.", where the pick would be; the reason is
// the first line under it.
private struct VerdictText: View {
    let verdict: String

    var body: some View {
        Label {
            Text(verdict)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Color.primary)
        } icon: {
            Image(systemName: "creditcard.trianglebadge.exclamationmark")
                .foregroundStyle(Color.caution)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 18)
        .frame(maxWidth: .infinity)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

// A ranked card in a line: name, rule and rate. A tap shows what earning it
// takes and the engine's reasoning; the card's page is a link from there and
// in the context menu.
private struct RankRow: View {
    let row: Answer.Row
    let markHeld: Bool
    let labels: Answer.Labels
    let usedLabel: String?
    let expanded: Bool
    let toggle: () -> Void
    let used: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    // The details sit beside the toggle, not inside it: inside, the toggle
    // took the Card page tap and only folded the row.
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button(action: toggle) {
                line
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(expanded ? "Hides the details" : "Shows the details")
            if expanded { details }
        }
        .contextMenu {
            NavigationLink(value: Route.card(row.card.id)) {
                Label(labels.cardPage, systemImage: "creditcard")
            }
        } preview: {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(row.why, id: \.self) { Text($0) }
            }
            .font(.subheadline)
            .padding()
            .frame(width: 320, alignment: .leading)
        }
    }

    private var line: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 10))
        return layout {
            CardArtView(art: row.card.art, width: 28, scales: false)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3 }
            VStack(alignment: .leading, spacing: 3) {
                LedgerLine(wholeName: NameFit.longestWord(row.card.shortName, size)) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        WholeWords(row.card.shortName, narrow: row.card.narrowName)
                            .font(.body.weight(.semibold))
                        if markHeld && row.card.held {
                            Text(labels.held)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.tint)
                        }

                    }
                } figure: {
                    HStack(alignment: .lastTextBaseline, spacing: 5) {
                        if !row.warnings.isEmpty && !expanded {
                            Image(systemName: "exclamationmark.circle.fill")
                                .font(.subheadline)
                                .foregroundStyle(Color.caution)
                                .accessibilityLabel("Has a note")
                        }
                        Text(row.rate)
                            .font(.figure(.title3, weight: .semibold))
                            .foregroundStyle(row.rate.isCost ? Color.caution : Color.primary)
                        if let earned = row.earned {
                            Text("· \(earned)")
                                .font(.figure(.subheadline, weight: .medium))
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                }
                if let tag = row.tag {
                    Label(tag, systemImage: "gift")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.tint)
                }
                Text(row.reason)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                if let site = row.site {
                    Text(site)
                        .font(.footnote.weight(.semibold))
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(row.warnings, id: \.self) { warning in
                Label(warning, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(Color.caution)
            }
            ForEach(row.lines, id: \.self) { line in
                Text(line)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            Text(labels.why)
                .font(.footnote.weight(.semibold))
                .padding(.top, 2)
            ForEach(row.why, id: \.self) { line in
                Text(line)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let usedLabel {
                Button(action: used) {
                    Label(usedLabel, systemImage: "checkmark.circle")
                        .labelStyle(.titleAndIcon)
                        .font(.footnote.weight(.semibold))
                }
                .buttonStyle(.borderless)
                .accessibilityLabel("\(usedLabel): \(row.card.shortName)")
                .padding(.top, 2)
            }
            NavigationLink(value: Route.card(row.card.id)) {
                HStack(spacing: 8) {
                    Text(labels.cardPage)
                        .font(.footnote.weight(.semibold))
                    Spacer(minLength: 0)
                    RowChevron()
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .navigationLinkIndicatorVisibility(.hidden)
            .padding(.top, 2)
        }
        .padding(.leading, size.isAccessibilitySize ? 0 : 38)
        .transition(.opacity)
    }
}

// "Or Amex Platinum, if you've enrolled its Lululemon credit: $75 left
// this quarter." and one tap to say so.
private struct EnrollLine: View {
    let text: String
    let button: String
    let mark: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label {
                Text(text)
            } icon: {
                Image(systemName: "gift").foregroundStyle(.tint)
            }
            .font(.subheadline)
            Button(action: mark) {
                Label(button, systemImage: "checkmark.circle")
                    .labelStyle(.titleAndIcon)
                    .font(.subheadline.weight(.semibold))
            }
            .buttonStyle(.bordered)
            .buttonBorderShape(.capsule)
            .padding(.leading, 32)
        }
        .padding(.vertical, 2)
    }
}

private struct CreditRowView: View {
    let credit: Answer.Credit
    let held: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        layout {
            CardArtView(art: credit.card.art, width: 44)
                .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 8 }
            VStack(alignment: .leading, spacing: 3) {
                WholeWords(credit.card.shortName, narrow: credit.card.narrowName)
                    .font(.body.weight(.semibold))
                if credit.card.held {
                    Text(held)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.tint)
                }
                Text(credit.amount)
                    .font(.headline)
                Text(credit.text)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
