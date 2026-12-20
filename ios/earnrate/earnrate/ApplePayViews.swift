import SwiftUI
import UIKit

// Settings → Log Apple Pay purchases: what it does, the Shortcuts steps
// (iOS lets only the person make the automation), whether it's working
// yet, and the better-card note.
struct ApplePaySetupView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    let text: ApplePayText

    private static let statusId = "status"

    var body: some View {
        let log = ApplePayLog.shared
        ScrollViewReader { proxy in
            Form {
                Section {
                    Text(text.lead)
                    Label {
                        Text(text.privacy)
                    } icon: {
                        Image(systemName: "lock.iphone")
                    }
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                Section {
                    if let shortcut = text.shortcut, let link = URL(string: shortcut.link) {
                        Button(shortcut.add, systemImage: "plus.square.on.square") { openURL(link) }
                            .fontWeight(.semibold)
                        numbered(shortcut.steps, picture: { ShortcutsPicture.added($0) })
                        Text(shortcut.twice)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                        DisclosureGroup(shortcut.byHand) {
                            numbered(text.steps, picture: { ShortcutsPicture.byHand($0) })
                            openShortcuts
                        }
                    } else {
                        numbered(text.steps)
                        openShortcuts
                    }
                } header: {
                    Text(text.stepsTitle).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true)
                Section {
                    if let last = log.lastLogged {
                        Label {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(text.status.working)
                                Text("\(last.store) · \(ApplePayLog.money(last.amount)) · \(last.date, format: .relative(presentation: .named))")
                                    .font(.subheadline)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                        } icon: {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(Color.accentColor)
                        }
                    } else {
                        Label(text.status.waiting, systemImage: "hourglass")
                            .foregroundStyle(Color.inkSecondary)
                    }
                    RowLinkTo(title: text.list.title) { PurchaseLogView() }
                }
                .surfaceRows()
                .id(Self.statusId)
                Section {
                    SwiftUI.Toggle(text.better.toggle, isOn: Binding(get: { log.betterNotes }, set: { on in
                        log.betterNotes = on
                        guard on else { return }
                        Task {
                            _ = await ReminderSchedule.allow()
                            await model.checkNotifications()
                        }
                    }))
                    if log.betterNotes && model.notificationsDenied, let nudges = model.home?.nudges {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(nudges.denied.notifications)
                                .foregroundStyle(Color.caution)
                            Button(nudges.denied.open) {
                                if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) }
                            }
                            .buttonStyle(.borderless)
                        }
                    }
                } footer: {
                    Text(text.better.footer).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                Section {
                    DisclosureGroup(text.limitsTitle) {
                        ForEach(text.limits, id: \.self) { line in
                            Text(line)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                }
                .surfaceRows()
                .gapOnPixel(headed: false)
            }
            .canvasList()
            .navigationTitle(text.title)
            .navigationBarTitleDisplayMode(.inline)
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                await log.process()
                await model.checkNotifications()
            }
            #if DEBUG
            // `-EarnrateOpen settings:apple-pay-status`: scrolled to the status.
            .task {
                guard model.screenshotDetail == "apple-pay-status" else { return }
                try? await Task.sleep(for: .milliseconds(800))
                proxy.scrollTo(Self.statusId, anchor: .center)
            }
            #endif
        }
    }

    // Pictures only where the shortcut is offered: the steps are then iOS 27's.
    private func numbered(_ steps: [String], picture: @escaping (Int) -> ShortcutsPicture? = { _ in nil }) -> some View {
        ForEach(Array(steps.enumerated()), id: \.offset) { i, step in
            ShortcutsStep(picture: picture(i)) {
                Label {
                    Text(step)
                        .alignmentGuide(.listRowSeparatorLeading) { $0[.leading] }
                        .alignmentGuide(.stepText) { $0[.leading] }
                } icon: {
                    Text("\(i + 1)")
                        .font(.footnote.weight(.bold))
                        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                        .foregroundStyle(Color.onAccent)
                        .frame(width: 24, height: 24)
                        .background(Color.accentColor, in: Circle())
                }
            }
        }
    }

    private var openShortcuts: some View {
        Button(text.open, systemImage: "arrow.up.forward.app") {
            if let url = URL(string: "shortcuts://") { openURL(url) }
        }
    }
}

// The Apple Pay purchases logged: those that need a tap first (which card
// a Wallet name is, or what kind of place a store is), then the rest, each
// with Undo; and the Wallet names earnrate remembers.
struct PurchaseLogView: View {
    @Environment(AppModel.self) private var model
    @State private var refusal: String?
    @State private var busy = false
    @State private var selected: [UUID: UUID] = [:]
    @State private var named: [String: String] = [:]

    var body: some View {
        let log = ApplePayLog.shared
        Group {
            if let text = model.home?.applePay {
                list(log, text.list)
                    .navigationTitle(text.list.title)
            }
        }
        .canvasList()
        .navigationBarTitleDisplayMode(.inline)
        .task { await log.process() }
        .task(id: log.entries.compactMap(\.cardId) + log.names.values) {
            let ids = Set(log.entries.compactMap(\.cardId) + log.names.values.filter { !$0.isEmpty })
            named = (try? await model.cardNames(Array(ids))) ?? named
        }
        .refusalAlert($refusal)
        .sensoryFeedback(.success, trigger: log.entries.filter { $0.state == .recorded }.count)
    }

    private func checkoutDetails(_ entry: PurchaseEntry) -> String {
        let payment = switch entry.payment {
        case "paypal": "PayPal"
        case "google-pay": "Google Pay"
        case "apple-pay": "Apple Pay"
        case "card": "Card"
        default: "Payment unspecified"
        }
        let source = entry.tap ? "Apple Pay tap" : "Manual · \(payment)"
        let channel = switch entry.channel {
        case "online": "Online"
        case "in_store": "In store"
        default: "Channel unspecified"
        }
        let country = entry.abroad.map { $0 ? "Abroad" : "U.S." }
        return [source, channel, country].compactMap { $0 }.joined(separator: " · ")
    }

    @ViewBuilder private func list(_ log: ApplePayLog, _ text: ApplePayText.List) -> some View {
        let cards = log.entries.filter { $0.state == .needsCard && log.canEdit($0) }
        let kinds = log.entries.filter { $0.state == .needsKind && log.canEdit($0) }
        let matches = log.entries.filter { $0.state == .needsMatch && log.canEdit($0) }
        let failed = log.entries.filter { $0.state == .failed && log.canEdit($0) }
        let inReview = Set((cards + kinds + matches + failed).map(\.id))
        let rest = log.entries.filter { !inReview.contains($0.id) }
        List {
            ForEach(matches) { pending in
                let choices = log.entries.filter { row in
                    pending.matchIDs?.contains(row.id) == true && row.active && row.invalidated != true &&
                    row.spending?.pairedID == nil && row.spending?.generation == pending.spending?.generation &&
                    row.cardId == pending.cardId
                }
                let selection = choices.first { $0.id == selected[pending.id] }
                Section {
                    PurchaseRow(entry: pending, text: text, cardName: cardName) {
                        Text(checkoutDetails(pending)).foregroundStyle(Color.inkSecondary)
                    }
                    Text("Did you already record this?")
                        .font(.subheadline.weight(.semibold))
                        .accessibilityAddTraits(.isHeader)
                    ForEach(choices) { row in
                        Button {
                            selected[pending.id] = row.id
                        } label: {
                            HStack {
                                Image(systemName: row.id == selection?.id ? "checkmark.circle.fill" : "circle")
                                VStack(alignment: .leading) {
                                    Text(row.store).fontWeight(.semibold)
                                    Text(checkoutDetails(row)).font(.subheadline).foregroundStyle(Color.inkSecondary)
                                    Text("\(ApplePayLog.money(row.amount)) · \(row.date, format: .dateTime.hour().minute())")
                                        .font(.subheadline)
                                }
                            }
                        }
                        .accessibilityAddTraits(row.id == selection?.id ? .isSelected : [])
                    }
                    if let selection, PurchaseMatch.needsCheckoutChoice(pending, selection) {
                        Text("Same purchase? Choose the checkout to count.")
                            .font(.subheadline.weight(.semibold))
                            .accessibilityAddTraits(.isHeader)
                        Button("Use the Apple Pay tap") {
                            Task { await run { try await log.resolve(pending, sameAs: selection, checkout: .tap) } }
                        }
                        Button("Use my manual entry") {
                            Task { await run { try await log.resolve(pending, sameAs: selection, checkout: .manual) } }
                        }
                    } else {
                        Button("Same purchase") {
                            guard let selection else { return }
                            Task { await run { try await log.resolve(pending, sameAs: selection) } }
                        }
                        .disabled(selection == nil)
                    }
                    Button("No, count it separately") {
                        Task { await run { try await log.resolve(pending, sameAs: nil) } }
                    }
                }
                .surfaceRows()
            }
            if !cards.isEmpty {
                Section {
                    ForEach(cards) { entry in
                        PurchaseRow(entry: entry, text: text, cardName: cardName) {
                            cardMenu(entry, text: text, label: entry.ask ?? text.pick, first: entry.candidates, notMine: { Task { await run { try await log.notMine(entry) } } }) { id in
                                await run { try await log.assign(entry, to: id) }
                            }
                        }
                    }
                } header: {
                    Text(text.needsCard).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }
            if log.atCapacity || !failed.isEmpty {
                Section {
                    if log.atCapacity { Text(ApplePayLog.capacityMessage) }
                    ForEach(failed) { entry in
                        PurchaseRow(entry: entry, text: text, cardName: cardName) {
                            if entry.complete { countMenu(entry, text: text) }
                        }
                    }
                } header: {
                    Text("Needs attention").foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !cards.isEmpty)
            }
            if !kinds.isEmpty {
                Section {
                    ForEach(kinds) { entry in
                        purchase(entry, text: text)
                    }
                } header: {
                    Text(text.needsKind).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !cards.isEmpty || !failed.isEmpty)
            }
            if !rest.isEmpty {
                Section {
                    ForEach(rest) { entry in
                        purchase(entry, text: text)
                    }
                } header: {
                    Text(text.logged).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !cards.isEmpty || !failed.isEmpty || !kinds.isEmpty)
            }
            if !log.names.isEmpty {
                Section {
                    ForEach(log.names.keys.sorted(), id: \.self) { name in
                        let id = log.names[name] ?? ""
                        LabeledContent(name) { Text(id.isEmpty ? text.notCounted : cardName(id)).foregroundStyle(Color.inkSecondary) }
                            .swipeActions {
                                Button(text.forget, role: .destructive) { Task { await run { try await log.forget(name) } } }
                            }
                    }
                } header: {
                    Text(text.names).foregroundStyle(Color.inkSecondary)
                } footer: {
                    Text(text.namesFooter).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !cards.isEmpty || !failed.isEmpty || !kinds.isEmpty || !rest.isEmpty)
            }
        }
        .overlay {
            if log.entries.isEmpty && !log.atCapacity {
                ContentUnavailableView(text.empty, systemImage: "wallet.pass")
            }
        }
        .disabled(busy)
    }

    private func purchase(_ entry: PurchaseEntry, text: ApplePayText.List) -> some View {
        PurchaseRow(entry: entry, text: text, cardName: cardName) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { actions(entry, text: text) }
                    .fixedSize(horizontal: true, vertical: false)
                VStack(alignment: .leading, spacing: 0) { actions(entry, text: text) }
            }
        }
        .swipeActions {
            if ApplePayLog.shared.canUndo(entry) { undoButton(entry, text: text).tint(Color.caution) }
        }
    }

    @ViewBuilder private func actions(_ entry: PurchaseEntry, text: ApplePayText.List) -> some View {
        let log = ApplePayLog.shared
        if log.canEdit(entry) && (entry.state == .needsKind || (entry.active && entry.kindSaid)) {
            kindMenu(entry, label: entry.state == .needsKind ? entry.message : text.otherKind)
        }
        if [.undone, .notMine, .nothing].contains(entry.state) {
            countMenu(entry, text: text)
        }
        if log.canUndo(entry) { undoButton(entry, text: text) }
    }

    private func undoButton(_ entry: PurchaseEntry, text: ApplePayText.List) -> some View {
        Button {
            Task { await run(undo: true) { try await ApplePayLog.shared.undo(entry) } }
        } label: {
            Text(text.undo).frame(minHeight: 44)
        }
    }

    @ViewBuilder private func countMenu(_ entry: PurchaseEntry, text: ApplePayText.List) -> some View {
        if ApplePayLog.countable(entry), ApplePayLog.shared.canEdit(entry),
           model.walletCards.contains(where: { entry.state != .nothing || $0.id != entry.cardId }) {
            cardMenu(entry, text: text, label: text.countOn, first: [], notMine: nil) { id in
                await run { try await ApplePayLog.shared.count(entry, on: id) }
            }
        }
    }

    // The kinds of place, for a store earnrate doesn't know or one whose
    // kind it guessed.
    @ViewBuilder private func kindMenu(_ entry: PurchaseEntry, label: String) -> some View {
        if let choices = entry.kinds {
            Menu {
                ForEach(choices.quick, id: \.key) { kind in
                    Button(kind.label) { Task { await run { try await ApplePayLog.shared.pickKind(entry, kind.key) } } }
                }
                Menu(choices.moreLabel) {
                    ForEach(choices.more, id: \.key) { kind in
                        Button(kind.label) { Task { await run { try await ApplePayLog.shared.pickKind(entry, kind.key) } } }
                    }
                }
                Divider()
                Button(choices.other.label) { Task { await run { try await ApplePayLog.shared.pickKind(entry, choices.other.key) } } }
            } label: {
                Text(label).fixedSize(horizontal: false, vertical: true).frame(minHeight: 44)
            }
        }
    }

    // The saved cards to pick from, those that fit the Wallet name first.
    private func cardMenu(_ entry: PurchaseEntry, text: ApplePayText.List, label: String, first: [String], notMine: (() -> Void)?, pick: @escaping (String) async -> Void) -> some View {
        let held = model.walletCards
        let top = held.filter { first.contains($0.id) }
        let others = held.filter { !first.contains($0.id) && $0.id != (entry.state == .nothing ? entry.cardId : nil) }
        return Menu {
            ForEach(top) { card in
                Button(card.shortName) { Task { await pick(card.id) } }
            }
            if !top.isEmpty && !others.isEmpty { Divider() }
            ForEach(others) { card in
                Button(card.shortName) { Task { await pick(card.id) } }
            }
            if let notMine {
                Divider()
                Button(text.notMine, action: notMine)
            }
        } label: {
            Text(label).fixedSize(horizontal: false, vertical: true).frame(minHeight: 44)
        }
    }

    // A card no longer saved is named from the catalog; one not in it at all
    // is left unnamed rather than shown by its id.
    private func cardName(_ id: String) -> String {
        model.walletCards.first { $0.id == id }?.shortName ?? named[id] ?? ""
    }

    private func run(undo: Bool = false, _ work: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            try await work()
            if ApplePayLog.shared.atCapacity { await ApplePayLog.shared.process() }
        } catch ApplePayLog.Refusal.engine(let reason) {
            refusal = reason
        } catch SpendFailure.conflict where undo {
            refusal = "Your wallet changed. This purchase can't be undone."
        } catch {
            refusal = "Couldn't save this change. Try again."
        }
    }
}

private struct PurchaseRow<Actions: View>: View {
    let entry: PurchaseEntry
    let text: ApplePayText.List
    let cardName: (String) -> String
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    store
                    Spacer(minLength: 8)
                    amount
                }
                VStack(alignment: .leading) {
                    store
                    amount
                }
            }
            Text([entry.cardId.map(cardName) ?? entry.walletCard, purchaseDate].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
            if entry.active, entry.spending?.pairedID != nil {
                Text("Recorded by you and matched to Apple Pay.")
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if entry.active, let category = entry.categoryEvidence {
                Text(category)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let line = detail {
                Text(line)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let better = entry.better, entry.state == .recorded || entry.state == .nothing {
                Label(better, systemImage: "lightbulb")
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            actions()
                .font(.subheadline)
                .buttonStyle(.borderless)
        }
        .padding(.vertical, 2)
    }

    private var purchaseDate: String {
        if let day = entry.spending?.capturedDay, day != Day.text(entry.date), let date = Day.date(day) {
            return date.formatted(.dateTime.month(.abbreviated).day())
        }
        return entry.date.formatted(.dateTime.month(.abbreviated).day().hour().minute())
    }

    private var store: some View {
        Text(entry.store).font(.body.weight(.semibold))
    }

    @ViewBuilder private var amount: some View {
        if entry.amount > 0 {
            Text(ApplePayLog.money(entry.amount)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.5)
        }
    }

    private var detail: String? {
        switch entry.state {
        case .recorded: entry.message
        case .nothing: entry.routineNoCounter == true && entry.spending?.contribution != nil ? nil : entry.message
        case .needsMatch: nil
        case .undone: entry.reversedWallet == false ? text.notCounted : text.undone
        case .notMine: text.notCounted
        case .failed: entry.message.isEmpty ? text.notCounted : "\(text.notCounted). \(entry.message)"
        case .needsKind: entry.counted
        case .needsCard: nil
        }
    }
}
