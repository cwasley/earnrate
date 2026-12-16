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

    @ViewBuilder private func list(_ log: ApplePayLog, _ text: ApplePayText.List) -> some View {
        let cards = log.entries.filter { $0.state == .needsCard }
        let kinds = log.entries.filter { $0.state == .needsKind }
        let rest = log.entries.filter { !$0.needsTap }
        List {
            if !cards.isEmpty {
                Section {
                    ForEach(cards) { entry in
                        PurchaseRow(entry: entry, text: text, cardName: cardName) {
                            cardMenu(entry, text: text, label: entry.ask ?? text.pick, first: entry.candidates, notMine: { log.notMine(entry) }) { id in
                                await run { await log.assign(entry, to: id) }
                            }
                        }
                    }
                } header: {
                    Text(text.needsCard).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
            }
            if !kinds.isEmpty {
                Section {
                    ForEach(kinds) { entry in
                        PurchaseRow(entry: entry, text: text, cardName: cardName) {
                            kindMenu(entry, label: entry.message)
                        }
                    }
                } header: {
                    Text(text.needsKind).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !cards.isEmpty)
            }
            if !rest.isEmpty {
                Section {
                    ForEach(rest) { entry in
                        PurchaseRow(entry: entry, text: text, cardName: cardName) {
                            switch entry.state {
                            case .recorded where entry.kindSaid:
                                HStack(spacing: 16) {
                                    kindMenu(entry, label: text.otherKind)
                                    Button(text.undo) {
                                        Task { await run { refusal = await log.undo(entry) } }
                                    }
                                }
                            case .nothing where entry.kindSaid:
                                HStack(spacing: 16) {
                                    kindMenu(entry, label: text.otherKind)
                                    cardMenu(entry, text: text, label: text.countOn, first: [], notMine: nil) { id in
                                        await run { await log.count(entry, on: id) }
                                    }
                                }
                            case .recorded:
                                Button(text.undo) {
                                    Task { await run { refusal = await log.undo(entry) } }
                                }
                            case .undone, .notMine, .nothing:
                                cardMenu(entry, text: text, label: text.countOn, first: [], notMine: nil) { id in
                                    await run { await log.count(entry, on: id) }
                                }
                            case .failed where entry.amount > 0 && !entry.merchant.isEmpty:
                                cardMenu(entry, text: text, label: text.countOn, first: [], notMine: nil) { id in
                                    await run { await log.count(entry, on: id) }
                                }
                            default:
                                EmptyView()
                            }
                        }
                        .swipeActions {
                            if entry.state == .recorded {
                                Button(text.undo) {
                                    Task { await run { refusal = await log.undo(entry) } }
                                }
                                .tint(Color.caution)
                            }
                        }
                    }
                } header: {
                    Text(text.logged).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !cards.isEmpty || !kinds.isEmpty)
            }
            if !log.names.isEmpty {
                Section {
                    ForEach(log.names.keys.sorted(), id: \.self) { name in
                        let id = log.names[name] ?? ""
                        LabeledContent(name) { Text(id.isEmpty ? text.notCounted : cardName(id)).foregroundStyle(Color.inkSecondary) }
                            .swipeActions {
                                Button(text.forget, role: .destructive) { log.forget(name) }
                            }
                    }
                } header: {
                    Text(text.names).foregroundStyle(Color.inkSecondary)
                } footer: {
                    Text(text.namesFooter).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true, !cards.isEmpty || !kinds.isEmpty || !rest.isEmpty)
            }
        }
        .overlay {
            if log.entries.isEmpty {
                ContentUnavailableView(text.empty, systemImage: "wallet.pass")
            }
        }
        .disabled(busy)
    }

    // The kinds of place, for a store earnrate doesn't know or one whose
    // kind it guessed.
    @ViewBuilder private func kindMenu(_ entry: PurchaseEntry, label: String) -> some View {
        if let choices = entry.kinds {
            Menu(label) {
                ForEach(choices.quick, id: \.key) { kind in
                    Button(kind.label) { Task { await run { await ApplePayLog.shared.pickKind(entry, kind.key) } } }
                }
                Menu(choices.moreLabel) {
                    ForEach(choices.more, id: \.key) { kind in
                        Button(kind.label) { Task { await run { await ApplePayLog.shared.pickKind(entry, kind.key) } } }
                    }
                }
                Divider()
                Button(choices.other.label) { Task { await run { await ApplePayLog.shared.pickKind(entry, choices.other.key) } } }
            }
        }
    }

    // The saved cards to pick from, those that fit the Wallet name first.
    private func cardMenu(_ entry: PurchaseEntry, text: ApplePayText.List, label: String, first: [String], notMine: (() -> Void)?, pick: @escaping (String) async -> Void) -> some View {
        let held = model.walletCards
        let top = held.filter { first.contains($0.id) }
        let others = held.filter { !first.contains($0.id) && $0.id != (entry.state == .nothing ? entry.cardId : nil) }
        return Menu(label) {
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
        }
    }

    // A card no longer saved is named from the catalog; one not in it at all
    // is left unnamed rather than shown by its id.
    private func cardName(_ id: String) -> String {
        model.walletCards.first { $0.id == id }?.shortName ?? named[id] ?? ""
    }

    private func run(_ work: () async -> Void) async {
        busy = true
        await work()
        busy = false
    }
}

private struct PurchaseRow<Actions: View>: View {
    let entry: PurchaseEntry
    let text: ApplePayText.List
    let cardName: (String) -> String
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline) {
                Text(entry.store)
                    .font(.body.weight(.semibold))
                Spacer(minLength: 8)
                Text(ApplePayLog.money(entry.amount))
                    .monospacedDigit()
            }
            Text([entry.cardId.map(cardName) ?? entry.walletCard, entry.date.formatted(.dateTime.month(.abbreviated).day().hour().minute())].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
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

    private var detail: String? {
        switch entry.state {
        case .recorded, .nothing: entry.message
        case .undone: text.undone
        case .notMine: text.notCounted
        case .failed: entry.message.isEmpty ? text.notCounted : "\(text.notCounted). \(entry.message)"
        case .needsKind: entry.counted
        case .needsCard: nil
        }
    }
}
