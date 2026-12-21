import SwiftUI

// My wallet, the home for someone with cards: the cards, the cheat sheet,
// the to-do, and the cards they've had. Looking up a store is At a store's.
struct WalletTab: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.walletPath) {
            EngineGate {
                if model.walletCards.isEmpty && model.walletProblems.isEmpty {
                    EmptyWallet()
                } else {
                    WalletList()
                }
            }
            .navigationTitle("My wallet")
            .toolbar {
                if model.isReady {
                    ToolbarItem(placement: .topBarLeading) {
                        Button("Settings", systemImage: "gearshape") { model.showingSettings = true }
                            .accessibilityLabel(model.walletHome.settings)
                    }
                    if model.hasCards {
                        ToolbarItem(placement: .primaryAction) {
                            Button(model.walletHome.addCards, systemImage: "plus") { model.addingCards = true }
                        }
                    }
                }
            }
            .earnrateDestinations()
            .sheet(isPresented: $model.showingSettings) {
                WalletSettingsSheet()
            }
        }
        .refusalAlert($model.walletRefusal)
        .movingUp()
    }
}

private struct EmptyWallet: View {
    @Environment(AppModel.self) private var model
    @State private var easy: EasyWallet?

    var body: some View {
        List {
            Section {
                VStack(spacing: 18) {
                    if let art = model.home?.welcome.art {
                        CardFan(arts: art, width: 150)
                            .padding(.top, 28)
                            .padding(.bottom, 12)
                    }
                    Text(model.home?.noCards ?? "")
                        .font(.title2.bold())
                    Text(model.home?.startNote.every ?? "")
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                        .multilineTextAlignment(.center)
                        .plate()
                    Button(model.home?.nudge.button ?? "") { model.addingCards = true }
                        .buttonStyle(AccentButtonStyle())
                }
                .frame(maxWidth: .infinity)
            }
            .listRowBackground(Color.clear)
            if let easy {
                Section { EasyWalletRow(text: easy.row) }
                    .surfaceRows()
            }
            if WatchPurchaseTodo.count(in: model) > 0 {
                Section(model.walletHome.todoTitle) { WatchPurchaseTodo() }
                    .surfaceRows()
            }
            if !model.walletHome.plans.tiles.isEmpty {
                PlanSection(plans: model.walletHome.plans)
            }
            if model.walletHome.past.shown {
                Section {
                    RowLink(value: Route.pastCards) {
                        LabeledContent(model.walletHome.past.title) { Text(model.walletHome.past.count).foregroundStyle(Color.inkSecondary) }
                    }
                }
                .surfaceRows()
            }
        }
        .cardBackdrop(model.home?.welcome.art ?? [])
        .task(id: "\(model.revision)|\(model.dataVersion)") { easy = try? await model.easyWallet() }
    }
}

private struct WatchPurchaseTodo: View {
    @Environment(AppModel.self) private var model

    static func count(in model: AppModel) -> Int {
        #if DEBUG
        if WatchBooking.shown, UserDefaults.standard.bool(forKey: "EarnrateWatchToDo") {
            return WatchReviewFixtures.queue(now: .now).count
        }
        #endif
        return model.watchPurchaseReviewCount
    }

    var body: some View {
        Button {
            model.go(.watchPurchases)
        } label: {
            WatchPurchasesRow(count: Self.count(in: model))
        }
        .foregroundStyle(Color.primary)
    }
}

private struct WalletList: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var removing: CardRow?
    @State private var removal: Removal?
    @State private var refusal: String?
    @State private var removed = 0
    @State private var allTodo = false
    @State private var allSheet = false
    @State private var front: String?
    @State private var explainingNudges = false
    @State private var picking: WalletHome.Todo?
    @State private var allCards = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var worth: WalletWorth?
    @State private var worthRevision = 0
    @State private var easy: EasyWallet?
    @AccessibilityFocusState private var easyFocused: Bool

    private var frontCard: WalletHome.Held? {
        home.cards.first { $0.id == front } ?? home.cards.first
    }

    private var home: WalletHome { model.walletHome }

    private var onTop: Bool {
        model.tab == .wallet && model.walletPath.isEmpty && !model.addingCards
    }

    // Not while answers made over it are still saving: it asks once they're
    // saved, as the score screen does.
    private var asks: Bool { onTop && model.savingCredits == 0 }

    var body: some View {
        ScrollViewReader { proxy in
            list
            #if DEBUG
                .task { await screenshotDemo(proxy) }
            #endif
                .task(id: [model.revision, asks ? 1 : 0]) {
                    // The dollars first: the score takes the engine for
                    // seconds. Only a stale score, and only with My wallet
                    // itself on top: see ScoreView.
                    let at = model.spendingRevision
                    let result = try? await model.walletWorth()
                    guard !Task.isCancelled, at == model.spendingRevision else { return }
                    worth = result
                    worthRevision = at
                    if asks && model.scoreStale { _ = try? await model.walletScore() }
                }
                .task(id: "\(model.revision)|\(model.easy.revision)|\(model.dataVersion)") {
                    let before = easy?.row.on
                    guard let next = try? await model.easyWallet(), !Task.isCancelled else { return }
                    easy = next
                    // Back from turning it on: VoiceOver lands on the review button.
                    if next.row.on, before == false { easyFocused = true }
                }
                .task(id: model.routes) { [route = model.routes] in
                    guard !Task.isCancelled, let scroll = model.takeWalletScroll(for: route) else { return }
                    let target = scroll == .sheet ? Self.sheetId : Self.todoId
                    let anchor = scroll == .sheet ? UnitPoint.top : UnitPoint(x: 0.5, y: 0.25)
                    switch scroll {
                    case .sheet:
                        guard home.sheet != nil else { return }
                        allSheet = true
                    case .todo:
                        guard !home.todo.isEmpty || WatchPurchaseTodo.count(in: model) > 0 else { return }
                    }
                    // On a cold launch the rows above grow after the first scroll.
                    for pause in [400, 800] {
                        try? await Task.sleep(for: .milliseconds(pause))
                        guard !Task.isCancelled, route == model.routes else { return }
                        if scroll == .todo, pause == 400 { allTodo = true }
                        withAnimation { proxy.scrollTo(target, anchor: anchor) }
                    }
                }
        }
        .confirmationDialog(removal?.title ?? "", isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }), titleVisibility: .visible) {
            if let removal, let card = removing {
                Button(removal.remove, role: .destructive) {
                    Task { await remove(card, keep: false) }
                }
                if let keep = removal.keep {
                    Button(keep) {
                        Task { await remove(card, keep: true) }
                    }
                }
            }
        }
        .confirmationDialog(picking?.title ?? "", isPresented: Binding(get: { picking != nil }, set: { if !$0 { picking = nil } }), titleVisibility: .visible) {
            if let item = picking {
                ForEach(item.cards, id: \.cardId) { card in
                    Button(card.name) {
                        model.walletPath.append(item.opens == .dayOne ? .dayOne(card.cardId, preview: false) : settings(item, card.cardId))
                    }
                }
            }
        }
        .refusalAlert($refusal)
        .sensoryFeedback(.success, trigger: removed)
        .closedFromOutside($explainingNudges)
        .sheet(isPresented: $explainingNudges) {
            if let text = model.home?.nudges {
                NudgeExplainer(text: text, mode: .auto) {}
            }
        }
    }

    private var list: some View {
        List {
            if !model.walletProblems.isEmpty {
                Section {
                    ForEach(model.walletProblems, id: \.self) { Text($0) }
                }
                .surfaceRows()
            }

            if !home.cards.isEmpty {
                // The front card's buttons stay out of a list row: a tap
                // beside a row's buttons fires its first one, so a near miss
                // on Card page would open the card's settings.
                Section {
                } header: {
                    VStack(spacing: 6) {
                        WalletDeck(
                            cards: home.cards,
                            limit: allCards ? nil : home.deckShown,
                            open: { model.walletPath.append(.settings($0.card.id, nil)) },
                            page: { model.walletPath.append(.card($0.id)) },
                            remove: { card in Task { await askRemove(card) } },
                            front: $front
                        )
                        if let more = home.deckMore {
                            Button {
                                withAnimation(reduceMotion ? nil : .spring(response: 0.5, dampingFraction: 0.8)) { allCards.toggle() }
                            } label: {
                                Label(allCards ? home.deckFewer : more, systemImage: allCards ? "chevron.up" : "chevron.down")
                                    .labelStyle(.titleAndIcon)
                                    .font(.footnote.weight(.semibold))
                            }
                            .buttonStyle(.borderless)
                            .tint(Color.primary)
                        }
                        if let held = frontCard {
                            FrontControls(
                                held: held,
                                open: { model.walletPath.append(.settings(held.card.id, nil)) },
                                renewal: { model.walletPath.append(.settings(held.card.id, .anniversary)) },
                                page: { model.walletPath.append(.card(held.card.id)) }
                            )
                                .padding(.vertical, 2)
                        }
                    }
                    .padding(.top, 4)
                    .padding(.bottom, 6)
                    .textCase(nil)
                }
            }

            if !home.plans.tiles.isEmpty {
                PlanSection(plans: home.plans)
            }

            if let text = model.home?.applePay, ApplePayLog.shared.attention > 0 {
                let count = ApplePayLog.shared.attention
                Section {
                    RowLink(value: Route.purchases) {
                        Text(count == 1 ? text.list.attentionOne : "\(count) \(text.list.attention)")
                    }
                }
                .surfaceRows()
            }

            if let text = model.home?.nudges, !home.cards.isEmpty, !StoreNudges.shared.on, !StoreNudges.shared.offerDismissed {
                Section {
                    NudgeOffer(text: text) { explainingNudges = true }
                }
                .surfaceRows()
            }

            if let easy {
                Section {
                    EasyWalletRow(text: easy.row, focus: $easyFocused)
                        .id(Self.easyId)
                }
                .surfaceRows()
            }

            if let worth, !home.cards.isEmpty {
                Section {
                    WorthTile(worth: worth, worthRevision: worthRevision, score: currentScore()) { model.walletPath.append($0) }
                        .id(Self.worthId)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                        .listRowSeparator(.hidden)
                }
            }

            if let sheet = easy?.sheet {
                Section {
                    EasySheetCard(sheet: sheet)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
                        .listRowSeparator(.hidden)
                        .id(Self.sheetId)
                }
            } else if let sheet = home.sheet {
                Section {
                    PocketCard(sheet: sheet, all: allSheet, open: { model.walletPath.append(.answer($0, personal: true)) }, travel: { model.walletPath.append(.travel) }) {
                        withAnimation(reduceMotion ? nil : .default) { allSheet.toggle() }
                    }
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
                        .listRowSeparator(.hidden)
                        .id(Self.sheetId)
                    SheetActions(sheet: sheet)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 8, trailing: 0))
                        .listRowSeparator(.hidden)
                }
            }

            if !home.todo.isEmpty || !home.notes.isEmpty || WatchPurchaseTodo.count(in: model) > 0 {
                Section {
                    if WatchPurchaseTodo.count(in: model) > 0 { WatchPurchaseTodo() }
                    ForEach(allTodo ? home.todo : Array(home.todo.prefix(home.todoShown))) { item in
                        TodoRow(item: item, open: open)
                            .id(item.id)
                    }
                    if let more = home.todoMore {
                        Button(allTodo ? home.todoFewer : more) {
                            withAnimation { allTodo.toggle() }
                        }
                        .font(.subheadline)
                    }
                    ForEach(home.notes, id: \.self) { note in
                        Text(note.text)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    if model.showsReminderOffer, let offer = home.reminderOffer {
                        ReminderOfferRow(offer: offer)
                    } else if model.showsNewsOffer, let offer = home.reminderOffer {
                        NewsOfferRow(offer: offer)
                            .id(Self.newsOfferId)
                    }
                } header: {
                    Text(home.todoTitle)
                        .font(.title2.bold())
                        .foregroundStyle(Color.primary)
                        .textCase(nil)
                        .id(Self.todoId)
                }
                .surfaceRows()
            }

            Section {
                Button(home.addCards, systemImage: "plus.circle") { model.addingCards = true }
                if let text = model.home?.applePay, !ApplePayLog.shared.entries.isEmpty {
                    RowLink(value: Route.purchases) { Text(text.list.title) }
                }
                if let changes = home.changes {
                    RowLink(value: Route.changes) {
                        HStack(spacing: 10) {
                            FeatureBadge(feature: .whatChanged)
                            ViewThatFits(in: .horizontal) {
                                HStack {
                                    Text(changes.title).foregroundStyle(Color.primary).fixedSize()
                                    Spacer(minLength: 8)
                                    Text(changes.count).fixedSize()
                                }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(changes.title).foregroundStyle(Color.primary)
                                    Text(changes.count)
                                }
                            }
                            .foregroundStyle(Color.inkSecondary)
                            .accessibilityElement(children: .combine)
                        }
                    }
                }
                if home.past.shown {
                    RowLink(value: Route.pastCards) {
                        LabeledContent(home.past.title) { Text(home.past.count).foregroundStyle(Color.inkSecondary) }
                    }
                }
            }
            .surfaceRows()
        }
        .listSectionSpacing(.compact)
        .cardBackdrop(frontCard.map { [$0.card.art] } ?? [])
    }

    private static let sheetId = "sheet"
    private static let todoId = "todo"
    private static let worthId = "worth"
    private static let easyId = "easy"
    private static let newsOfferId = "news-offer"

    private func currentScore() -> WalletScore? {
        #if DEBUG
        if let sample = WalletScore.debugSample(model.screenshotDetail) { return sample }
        #endif
        return model.cachedScore
    }

    #if DEBUG
    private func screenshotDemo(_ proxy: ScrollViewProxy) async {
        switch model.screenshotDetail {
        case "sheet":
            try? await Task.sleep(for: .milliseconds(400))
            proxy.scrollTo(Self.sheetId, anchor: .top)
        case "nudge-intro":
            explainingNudges = true
        case "wallet":
            // `easy:wallet`: once the rules are on, the row and the sheet.
            try? await Task.sleep(for: .seconds(3))
            proxy.scrollTo(Self.easyId, anchor: .top)
        case "sheet-all":
            try? await Task.sleep(for: .milliseconds(400))
            allSheet = true
            try? await Task.sleep(for: .milliseconds(400))
            proxy.scrollTo(Self.sheetId, anchor: .top)
        case "plans":
            try? await Task.sleep(for: .milliseconds(600))
            proxy.scrollTo(PlanSection.id, anchor: .top)
        case "todo":
            for pause in [1200, 800] {
                try? await Task.sleep(for: .milliseconds(pause))
                proxy.scrollTo(Self.todoId, anchor: UnitPoint(x: 0.5, y: 0.25))
            }
        case "worth":
            try? await Task.sleep(for: .milliseconds(1500))
            proxy.scrollTo(Self.worthId, anchor: .bottom)
        case "news-offer":
            for _ in 0..<40 where !model.showsNewsOffer || home.reminderOffer == nil {
                try? await Task.sleep(for: .milliseconds(250))
            }
            for pause in [800, 800] {
                try? await Task.sleep(for: .milliseconds(pause))
                proxy.scrollTo(Self.newsOfferId, anchor: .center)
            }
        case "deck":
            for step in 1...8 {
                try? await Task.sleep(for: .milliseconds(1100))
                let cards = home.cards
                guard !cards.isEmpty else { continue }
                withAnimation(.spring(response: 0.5, dampingFraction: 0.78)) {
                    front = cards[step % cards.count].id
                }
            }
            model.walletPath.append(.answer("Whole Foods"))
        default:
            break
        }
    }
    #endif

    private func open(_ item: WalletHome.Todo) {
        if item.cards.count > 1 {
            picking = item
        } else if item.opens == .dayOne {
            model.walletPath.append(.dayOne(item.cardId, preview: false))
        } else if let url = item.url.flatMap(URL.init(string:)) {
            openURL(url)
        } else if item.opens == .keep {
            model.walletPath.append(.keep(item.cardId))
        } else {
            model.walletPath.append(settings(item, item.cardId))
        }
    }

    // The engine names a credit's to-do "credit-<card>-<credit>".
    private func settings(_ item: WalletHome.Todo, _ cardId: String) -> Route {
        let prefix = "credit-\(item.cardId)-"
        guard item.id.hasPrefix(prefix) else { return .settings(cardId, item.focus) }
        return .credit(cardId, String(item.id.dropFirst(prefix.count)))
    }

    private func askRemove(_ card: CardRow) async {
        removing = card
        do {
            removal = try await model.removal(card.id)
        } catch {
            removing = nil
            refusal = error.localizedDescription
        }
    }

    private func remove(_ card: CardRow, keep: Bool) async {
        refusal = await model.remove(card.id, keep: keep)
        if refusal == nil { removed += 1 }
        removal = nil
        removing = nil
    }
}

private struct PlanSection: View {
    @Environment(AppModel.self) private var model
    let plans: WalletHome.Plans

    var body: some View {
        Section {
            ForEach(plans.tiles) { tile in
                Group {
                    if tile.id == "who-pays" {
                        // A sheet, as a Who pays? link opens, not a page.
                        Button { model.openWhoPays() } label: {
                            HStack(spacing: 8) {
                                PlanRow(tile: tile)
                                Spacer(minLength: 0)
                                RowChevron()
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    } else {
                        RowLink(value: Self.route(tile)) {
                            PlanRow(tile: tile)
                        }
                    }
                }
                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
            }
        } header: {
            SectionTitle(plans.title)
        }
        .surfaceRows()
        .id(Self.id)
    }

    static let id = "plans"

    static func route(_ tile: WalletHome.Plans.Tile) -> Route {
        switch tile.id {
        case "phone": .protection("phone")
        case "rental": .protection("rental")
        case "bills": .bills(nil)
        default: .travel
        }
    }
}

private struct PlanRow: View {
    let tile: WalletHome.Plans.Tile
    @Environment(\.dynamicTypeSize) private var size

    private var feature: FeatureIdentity {
        switch tile.id {
        case "who-pays": .whoPays
        case "phone": .phoneProtection
        case "rental": .rentalCarCoverage
        case "bills": .bills
        default: .tripPlanner
        }
    }

    var body: some View {
        HStack(spacing: 10) {
            if !size.isAccessibilitySize {
                FeatureBadge(feature: feature)
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 0) {
                    title.fixedSize()
                    Spacer(minLength: 8)
                    detail.fixedSize()
                }
                VStack(alignment: .leading, spacing: 3) {
                    title
                    detail
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private var title: some View {
        Text(tile.title).font(.subheadline.weight(.semibold))
    }

    @ViewBuilder private var detail: some View {
        if let value = tile.value {
            HStack(spacing: 4) {
                if let flag = tile.flag { Text(flag).accessibilityHidden(true) }
                Text(value)
            }
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
        } else if let flag = tile.flag {
            Text(flag).accessibilityHidden(true)
        }
    }
}

// The year's dollars, with the earnrate rank badge beside them (the rank,
// never the score); a tap opens the score.
private struct WorthTile: View {
    let worth: WalletWorth
    let worthRevision: Int
    let score: WalletScore?
    let open: (Route) -> Void
    @State private var assumes = false
    @State private var basisRevision: Int?
    @State private var basisLines: [String] = []
    private var spending: [String] {
        worthRevision == model.spendingRevision && basisRevision == worthRevision ? basisLines : []
    }
    @Environment(\.dynamicTypeSize) private var size
    @Environment(AppModel.self) private var model

    private var route: Route? {
        score?.rank == nil ? nil : .score
    }

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
        layout {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(worth.value)
                        .font(.figure(.title3))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    Button {
                        assumes = true
                    } label: {
                        Image(systemName: "info.circle")
                            .foregroundStyle(.tint)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(worth.title)
                    .infoPopover(isPresented: $assumes, title: worth.title, lines: worth.assumes + spending)
                }
                Text(worth.label)
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if route != nil {
                HStack(spacing: 8) {
                    lead
                    if !size.isAccessibilitySize {
                        RowChevron()
                    }
                }
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .onTapGesture { if let route { open(route) } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(worth.value), \(worth.label)")
        .accessibilityValue(spoken)
        .accessibilityAddTraits(route == nil ? [] : .isButton)
        .accessibilityAction { if let route { open(route) } }
        .accessibilityAction(named: worth.title) { assumes = true }
        .task(id: "\(model.spendingRevision)|\(model.spendingEvidenceRevision)") {
            let at = model.spendingRevision
            let lines = await model.savedSpendingBasis()?.lines ?? []
            guard !Task.isCancelled, at == model.spendingRevision else { return }
            basisLines = lines
            basisRevision = at
        }
        #if DEBUG
        .task {
            guard model.screenshotDetail == "worth" else { return }
            try? await Task.sleep(for: .seconds(2.5))
            assumes = true
        }
        #endif
    }

    @ViewBuilder private var lead: some View {
        if let rank = score?.rank {
            ScoreBadge(rank: rank.id, size: .small)
        }
    }

    private var spoken: String {
        score?.rank?.spoken ?? ""
    }
}

// Under the deck: what the front card is waiting for, the ask for its
// renewal date, and its page. (A tap on the card itself opens its settings.)
// Bonus progress is a long line, so with the renewal ask it takes its own
// row and the two short buttons share the next.
private struct FrontControls: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let held: WalletHome.Held
    let open: () -> Void
    let renewal: () -> Void
    let page: () -> Void

    private var split: Bool { held.note != nil && held.renewal != nil }

    var body: some View {
        VStack(spacing: 8) {
            if split { main }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { rest }
                VStack(spacing: 8) { rest }
            }
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var main: some View {
        if let note = held.note {
            // The bonus line is wider than the deck: one line, shrunk to
            // fit, up to XL; from XXL it wraps instead.
            Button(action: open) {
                Text(note)
                    .lineLimit(size >= .xxLarge ? nil : 1)
                    .minimumScaleFactor(size >= .xxLarge ? 1 : 0.5)
            }
            .buttonStyle(AccentButtonStyle())
        } else if held.ask {
            Button(held.action, action: open)
                .buttonStyle(AccentButtonStyle())
        }
    }

    @ViewBuilder private var rest: some View {
        if !split { main }
        if let ask = held.renewal {
            Button(ask, action: renewal)
                .buttonStyle(PlateButtonStyle())
        }
        Button(model.walletHome.cardPage, action: page)
            .buttonStyle(PlateButtonStyle())
    }
}

private struct TodoRow: View {
    let item: WalletHome.Todo
    let open: (WalletHome.Todo) -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Button {
            open(item)
        } label: {
            Group {
                if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 6) {
                        art
                        column
                        button
                    }
                } else {
                    BesideName(spacing: 8) {
                        HStack(spacing: 12) {
                            art
                            Text(cardName)
                                .font(.footnote)
                        }
                    } lead: {
                        HStack(spacing: 12) {
                            art
                            column
                                .alignmentGuide(.nameColumn) { $0[.leading] }
                        }
                    } trail: { _ in
                        button
                    }
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}

// Store nudges, offered once near the top of My wallet while they're off:
// the button explains them first (and turns on automatic nudges), the X
// puts the card away for good. The setting stays in Settings.
private struct NudgeOffer: View {
    let text: NudgeText
    let open: () -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "bell.badge.fill")
                .font(.title3)
                .foregroundStyle(Color.onAccent)
                .frame(width: 40, height: 40)
                .background(Color("AccentColor"), in: RoundedRectangle(cornerRadius: 10))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(text.offer.title)
                    .font(.subheadline.weight(.semibold))
                Text(text.offer.text)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                Button(text.offer.button, action: open)
                    .buttonStyle(AccentButtonStyle())
                    .padding(.top, 6)
            }
            Spacer(minLength: 0)
            Button {
                withAnimation { StoreNudges.shared.dismissOffer() }
            } label: {
                Image(systemName: "xmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.inkSecondary)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(text.offer.close)
        }
        .padding(.vertical, 4)
    }
}

// Asked once, the first time the to-do has a deadline: either answer puts
// it away for good, and the switch stays in Settings.
private struct ReminderOfferRow: View {
    @Environment(AppModel.self) private var model
    let offer: WalletHome.ReminderOffer

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label {
                Text(offer.text)
                    .font(.subheadline)
            } icon: {
                Image(systemName: "bell")
                    .foregroundStyle(.tint)
            }
            OfferButtons(yes: offer.yes, no: offer.no) {
                Task { await model.acceptReminderOffer() }
            } onNo: {
                withAnimation { model.answerReminderOffer() }
            }
        }
        .padding(.vertical, 4)
    }
}

// Right after Remind me was allowed, in its place: reminders are on, and
// big card news is offered once. Either answer puts it away for good.
private struct NewsOfferRow: View {
    @Environment(AppModel.self) private var model
    let offer: WalletHome.ReminderOffer

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("\(Image(systemName: "checkmark")) \(offer.on)")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.positive)
            VStack(alignment: .leading, spacing: 2) {
                Text(offer.news.ask)
                    .font(.subheadline)
                Text(offer.news.line)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            .fixedSize(horizontal: false, vertical: true)
            OfferButtons(yes: offer.news.yes, no: offer.news.no) {
                withAnimation { model.answerNewsOffer(true) }
            } onNo: {
                withAnimation { model.answerNewsOffer(false) }
            }
        }
        .padding(.vertical, 4)
    }
}

// Side by side, stacked at the accessibility sizes.
private struct OfferButtons: View {
    let yes: String
    let no: String
    let onYes: () -> Void
    let onNo: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 8))
        layout {
            Button(yes, action: onYes)
                .buttonStyle(AccentButtonStyle())
            Button(no, action: onNo)
                .font(.subheadline.weight(.semibold))
                .buttonStyle(.borderless)
        }
    }
}

extension TodoRow {
    // The card's name, which starts the detail line ("Amex Gold · $10 left").
    fileprivate var cardName: String {
        item.detail.components(separatedBy: " · ").first ?? item.detail
    }

    fileprivate var column: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(item.title)
                .font(.subheadline.weight(.semibold))
            meta
                .font(.footnote)
            if let pace = item.pace {
                Text(pace.text)
                    .font(.footnote)
                    .foregroundStyle(pace.behind ? AnyShapeStyle(Color.caution) : AnyShapeStyle(Color.inkSecondary))
            }
        }
    }

    @ViewBuilder fileprivate var button: some View {
        if let button = item.button {
            HStack(spacing: 2) {
                Text(button)
                Image(systemName: item.url == nil ? "chevron.right" : "arrow.up.right")
                    .font(.caption2.weight(.bold))
                    .accessibilityHidden(true)
            }
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.tint)
            .fixedSize()
        }
    }

    // Several cards' row: their art fanned, the first in front.
    @ViewBuilder fileprivate var art: some View {
        if item.cards.count > 1 {
            ZStack(alignment: .topLeading) {
                ForEach(Array(item.cards.prefix(3).enumerated().reversed()), id: \.offset) { i, card in
                    CardArtView(art: card.art, width: 28)
                        .offset(x: CGFloat(i) * 2, y: CGFloat(i) * 2)
                }
            }
            .frame(width: 32, alignment: .leading)
        } else {
            CardArtView(art: item.art, width: 32)
        }
    }

    // "Amex Gold · $10 left · by Nov 30", the date in amber. A dot only joins
    // parts on one line: where they don't fit, the date and then every part
    // take a line of their own, wrapping between words (the engine's
    // no-break spaces were cut off there at large sizes).
    fileprivate var meta: some View {
        let detail = Text(item.detail).foregroundStyle(Color.inkSecondary)
        let date = item.when.map { Text($0.replacingOccurrences(of: " ", with: "\u{00A0}")).foregroundStyle(Color.caution) }
        let parts = item.detail.components(separatedBy: "·")
            .map { $0.replacingOccurrences(of: "\u{00A0}", with: " ").trimmingCharacters(in: .whitespaces) }
        return ViewThatFits(in: .horizontal) {
            if let date { Text("\(detail) · \(date)") } else { detail }
            VStack(alignment: .leading, spacing: 0) {
                detail
                if let date { date }
            }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                    Text(part).foregroundStyle(Color.inkSecondary)
                }
                if let when = item.when { Text(when).foregroundStyle(Color.caution) }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct CardListRow: View {
    let card: CardRow
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(spacing: 12))
        layout {
            CardArtView(art: card.art, width: 48)
            VStack(alignment: .leading, spacing: 2) {
                WholeWords(card.shortName, narrow: card.narrowName)
                Text(card.fee)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
