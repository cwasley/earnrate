import SwiftUI

// Settings → Watch purchases: what the paired Watch sent that waits on the
// person (estimates, purchases held for review, possible matches with an
// Apple Pay tap), those recorded this week with their Undo, and Disconnect.
// Shown only with Watch booking on (`WatchBooking.shown`).
struct WatchPurchasesView: View {
    @Environment(AppModel.self) private var model
    @State private var queue: [WatchBooking.Review] = []
    @State private var loaded = false
    // The last load couldn't read what waits: never shown as nothing.
    @State private var unread = false
    @State private var named: [String: String] = [:]
    @State private var busy = false
    @State private var refusal: String?
    @State private var refusalTitle = Self.countFailed
    @State private var editing: WatchBooking.Review?
    @State private var typed = ""
    @State private var disconnecting = false
    @State private var discarding: WatchBooking.Review?
    @State private var paired = false
    @State private var attempt = 0
    static let disconnectAnchor = "disconnect"
    static let countFailed = "Couldn't count this purchase"
    static let cardRemoved = "This card isn't in My wallet anymore"

    private var fixture: Bool {
        #if DEBUG
        model.screenshotDetail?.hasPrefix("watch-purchases") == true || UserDefaults.standard.bool(forKey: "EarnrateWatchToDo")
        #else
        false
        #endif
    }

    var body: some View {
        let log = ApplePayLog.shared
        let recent = recorded(log)
        let used = NudgeDeliveries.waiting(StoreNudges.shared.deliveries)
        ScrollViewReader { proxy in
            List {
                Section {
                    if loaded && unread {
                        Label("Couldn't load Watch purchases", systemImage: "exclamationmark.circle")
                            .foregroundStyle(Color.inkSecondary)
                    } else if loaded && queue.isEmpty && used.isEmpty {
                        Label("Nothing to review", systemImage: "checkmark.circle")
                            .foregroundStyle(Color.inkSecondary)
                    }
                    ForEach(used) { delivery in
                        usedRow(delivery)
                    }
                    ForEach(queue) { item in
                        row(item)
                    }
                } footer: {
                    Text("Totals sync to iCloud. The list stays on this iPhone.")
                        .foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                if !recent.isEmpty {
                    Section {
                        ForEach(recent) { entry in
                            recordedRow(entry)
                        }
                    } header: {
                        Text("Recorded").foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                }
                if paired {
                    Section {
                        Button("Disconnect Apple Watch", role: .destructive) { disconnecting = true }
                            .destructiveText()
                    } footer: {
                        Text("Purchases it already sent stay here.").foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .id(Self.disconnectAnchor)
                }
            }
            .canvasList()
            .disabled(busy)
            #if DEBUG
            // `-EarnrateOpen settings:watch-purchases-end`: scrolled to Disconnect.
            .task {
                guard model.screenshotDetail == "watch-purchases-end" else { return }
                try? await Task.sleep(for: .milliseconds(800))
                proxy.scrollTo(Self.disconnectAnchor, anchor: .bottom)
            }
            #endif
        }
        .navigationTitle("Watch purchases")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: attempt) { await load() }
        .onChange(of: log.entries) { attempt += 1 }
        .task(id: (queue.compactMap(\.cardId) + recent.compactMap(\.cardId) + used.map(\.cardId)).sorted()) {
            let ids = Set(queue.compactMap(\.cardId) + recent.compactMap(\.cardId) + used.map(\.cardId))
            guard !ids.isEmpty else { return }
            named = (try? await model.cardNames(Array(ids))) ?? named
        }
        .alert("Edit amount", isPresented: Binding(get: { editing != nil }, set: { if !$0 { editing = nil } })) {
            TextField("Amount", text: $typed)
                .keyboardType(.decimalPad)
            Button("Confirm") {
                guard let item = editing else { return }
                refusalTitle = Self.countFailed
                guard let cents = Self.cents(typed) else {
                    Task { refusal = "Enter the amount you paid." }
                    return
                }
                Task { await confirm(item, cents: cents) }
            }
            Button("Cancel", role: .cancel) {}
        }
        .confirmationDialog("Discard this purchase?", isPresented: Binding(get: { discarding != nil },
                                                                         set: { if !$0 { discarding = nil } }),
                            titleVisibility: .visible, presenting: discarding) { item in
            Button("Discard", role: .destructive) { Task { await discard(item) } }
        } message: { _ in
            Text("It won't count.")
        }
        .confirmationDialog("Disconnect Apple Watch?", isPresented: $disconnecting, titleVisibility: .visible) {
            Button("Disconnect", role: .destructive) {
                if !fixture { WatchSender.shared.disconnect() }
                paired = fixture
                attempt += 1
            }
        } message: {
            Text("Its picks are cleared. Purchases it sent stay here.")
        }
        .refusalAlert($refusal, title: refusalTitle)
    }

    // MARK: Rows

    @ViewBuilder private func row(_ item: WatchBooking.Review) -> some View {
        if item.kind == .match {
            NavigationLink {
                PurchaseLogView()
            } label: {
                HStack(spacing: 8) {
                    details(item)
                    RowChevron()
                }
            }
            .navigationLinkIndicatorVisibility(.hidden)
        } else {
            VStack(alignment: .leading, spacing: 10) {
                details(item)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 16) { actions(item) }
                        .fixedSize(horizontal: true, vertical: false)
                    VStack(alignment: .leading, spacing: 8) { actions(item) }
                }
                .font(.subheadline)
                .buttonStyle(.borderless)
            }
            .padding(.vertical, 4)
        }
    }

    private func details(_ item: WatchBooking.Review) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    Text(item.store ?? "Watch purchase").font(.body.weight(.semibold))
                    Spacer(minLength: 8)
                    amount(item)
                }
                VStack(alignment: .leading) {
                    Text(item.store ?? "Watch purchase").font(.body.weight(.semibold))
                    amount(item)
                }
            }
            let line = Text(
                [item.cardId.map(cardName) ?? "", item.date.formatted(.dateTime.month(.abbreviated).day().hour().minute())]
                    .filter { !$0.isEmpty }.joined(separator: " · ")
            )
            .foregroundStyle(Color.inkSecondary)
            if item.estimate {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline) {
                        line
                        Spacer(minLength: 8)
                        Text("Estimate").foregroundStyle(.tint)
                    }
                    VStack(alignment: .leading, spacing: 4) {
                        line
                        Text("Estimate").foregroundStyle(.tint)
                    }
                }
                .font(.subheadline)
            } else {
                line.font(.subheadline)
            }
            if let reason = removed(item) ? Self.cardRemoved : Self.reason(item.kind) {
                Text(reason)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
    }

    @ViewBuilder private func amount(_ item: WatchBooking.Review) -> some View {
        if let cents = item.cents {
            Text(ApplePayLog.money(Double(cents) / 100)).monospacedDigit()
        }
    }

    @ViewBuilder private func actions(_ item: WatchBooking.Review) -> some View {
        if item.countable, !removed(item), let cents = item.cents {
            if item.kind == .held("capacity") {
                Button("Try again") { Task { await confirm(item, cents: cents) } }
                    .buttonStyle(AccentButtonStyle())
                    .disabled(!hasRoom)
            } else {
                Button("Confirm \(ApplePayLog.money(Double(cents) / 100))") { Task { await confirm(item, cents: cents) } }
                    .buttonStyle(AccentButtonStyle())
                Button("Edit amount") {
                    typed = DollarField.editable(Double(cents) / 100)
                    editing = item
                }
                .frame(minHeight: 44)
            }
        }
        Button("Discard") {
            if item.kind == .estimate {
                Task { await discard(item) }
            } else {
                discarding = item
            }
        }
        .frame(minHeight: 44)
    }

    // A nudge's I used it that reached the phone without an amount: Enter
    // amount opens the store's record sheet for the card the nudge named.
    private func usedRow(_ delivery: NudgeDelivery) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 4) {
                Text(delivery.query).font(.body.weight(.semibold))
                Text([cardName(delivery.cardId),
                      NudgeDeliveries.paid(delivery).formatted(.dateTime.month(.abbreviated).day().hour().minute())]
                    .filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { usedActions(delivery) }
                    .fixedSize(horizontal: true, vertical: false)
                VStack(alignment: .leading, spacing: 8) { usedActions(delivery) }
            }
            .font(.subheadline)
            .buttonStyle(.borderless)
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private func usedActions(_ delivery: NudgeDelivery) -> some View {
        Button("Enter amount") { model.go(.used(delivery.id, fromReview: true)) }
            .buttonStyle(AccentButtonStyle())
            .frame(minHeight: 44)
        Button("Discard") { StoreNudges.shared.settle(delivery.id) }
            .frame(minHeight: 44)
    }

    private func recordedRow(_ entry: PurchaseEntry) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            let store = Text(entry.store).font(.body.weight(.semibold))
            let amount = Text(ApplePayLog.money(entry.amount)).monospacedDigit()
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
            Text([entry.cardId.map(cardName) ?? "", entry.date.formatted(.dateTime.month(.abbreviated).day().hour().minute())]
                .filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
            Button {
                Task { await undo(entry) }
            } label: {
                Text("Undo").frame(minHeight: 44)
            }
            .font(.subheadline)
            .buttonStyle(.borderless)
        }
        .padding(.vertical, 2)
    }

    // A typed amount in cents, within what Spending's log takes
    // (`ApplePayLog.checkAmount`); nil for anything else.
    static func cents(_ text: String) -> Int? {
        guard let value = DollarField.number(text) else { return nil }
        let cents = (value * 100).rounded()
        guard cents >= 1, cents <= 9_007_199_254_740_991 else { return nil }
        return Int(cents)
    }

    // The reason in a few plain words, under the card and date.
    static func reason(_ kind: WatchBooking.Review.Kind) -> String? {
        switch kind {
        case .estimate: nil
        case .match: "May match an Apple Pay purchase"
        case .expired: "Too old to count"
        case .held(let code):
            switch code {
            case "late": "Reached iPhone after a week"
            case "stale": "Your cards changed"
            case "used": "Already handled on iPhone"
            case "wallet": "Couldn't read your cards then"
            case "no-ticket": "No typical amount"
            case "ticket": "Typical amount changed"
            case "day": "Wrong date"
            case "period": "Paid in an earlier period"
            case "conditions": "Has a condition to check"
            case "route": "Store changed"
            case "refused": "Couldn't be counted"
            case "capacity": "Purchase list is full"
            case "cleared": "From before you cleared spending"
            case "retired": "From a disconnected Watch"
            default: "Needs a look"
            }
        }
    }

    // MARK: Work

    // Booked Watch purchases from the last week that can still be undone.
    private func recorded(_ log: ApplePayLog) -> [PurchaseEntry] {
        #if DEBUG
        if fixture { return WatchReviewFixtures.recorded() }
        #endif
        let since = Date.now.addingTimeInterval(-WatchBooking.retry)
        return log.entries.filter { $0.watch != nil && $0.date > since && log.canUndo($0) }
    }

    // A full log makes room by letting an older row go; it's full only when
    // every row waits on the person.
    private var hasRoom: Bool {
        let log = ApplePayLog.shared
        return log.entries.count < ApplePayLog.kept || log.entries.contains { !$0.needsTap }
    }

    private func removed(_ item: WatchBooking.Review) -> Bool {
        item.cardRemoved(held: held)
    }

    // Nil until the wallet has loaded, and while it has a problem:
    // `walletCards` leaves out a held card the card data doesn't know.
    private var held: Set<String>? {
        #if DEBUG
        if fixture { return WatchReviewFixtures.held }
        #endif
        guard model.walletLoaded, model.walletProblems.isEmpty else { return nil }
        return Set(model.walletCards.map(\.id))
    }

    private func cardName(_ id: String) -> String {
        model.walletCards.first { $0.id == id }?.shortName ?? named[id] ?? ""
    }

    private func load() async {
        #if DEBUG
        if fixture {
            if !loaded { queue = WatchReviewFixtures.queue(now: .now) }
            paired = true
            loaded = true
            return
        }
        #endif
        paired = WatchSender.shared.pairing() != nil
        StoreNudges.shared.reloadDeliveries()
        // Expires what's waited too long and marks a disconnected Watch's first.
        WatchSender.shared.sendOwed()
        do {
            queue = try await model.watchReview()
            unread = false
        } catch {
            queue = []
            unread = true
        }
        loaded = true
    }

    private func confirm(_ item: WatchBooking.Review, cents: Int) async {
        if fixture {
            queue.removeAll { $0.id == item.id }
            return
        }
        await run(Self.countFailed) { try await model.confirmWatch(item, cents: cents) }
    }

    private func discard(_ item: WatchBooking.Review) async {
        if fixture {
            queue.removeAll { $0.id == item.id }
            return
        }
        await run("Couldn't discard this purchase") { try await model.discardWatch(item) }
    }

    private func undo(_ entry: PurchaseEntry) async {
        guard !fixture else { return }
        await run("Couldn't undo this purchase", undo: true) { try await ApplePayLog.shared.undo(entry) }
    }

    private func run(_ failed: String, undo: Bool = false, _ work: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        refusalTitle = failed
        defer {
            busy = false
            attempt += 1
        }
        do {
            try await work()
        } catch ApplePayLog.Refusal.engine(let reason) {
            refusal = reason
        } catch ApplePayLog.Refusal.capacity {
            refusal = ApplePayLog.capacityMessage
        } catch ApplePayLog.Refusal.cleared {
            refusal = "This is from before you cleared your spending."
        } catch SpendFailure.conflict where undo {
            refusal = "Your wallet changed. This purchase can't be undone."
        } catch WatchBooking.NotBooked.review("stale") {
            // The engine's `countWatchHeld` allows any other wallet change, so
            // from a count this is always a card no longer held.
            refusal = "\(Self.cardRemoved)."
        } catch WatchBooking.NotBooked.review(let reason) {
            refusal = Self.reason(.held(reason)).map { "\($0)." } ?? "Couldn't be counted."
        } catch {
            refusal = "Couldn't save this change. Try again."
        }
    }
}

// Settings' row: Watch purchases, and how many wait on the person.
struct WatchPurchasesRow: View {
    let count: Int

    var body: some View {
        HStack(spacing: 8) {
            Text("Watch purchases")
            Spacer(minLength: 8)
            if count > 0 {
                Text("\(count)").monospacedDigit().foregroundStyle(Color.inkSecondary)
            }
            RowChevron()
        }
        .accessibilityElement(children: .combine)
    }
}

extension AppModel {
    // What Watch purchases waits on the person for.
    func watchReview() async throws -> [WatchBooking.Review] {
        guard WatchBooking.shown, let inbox = WatchInbox.shared() else { return [] }
        return try await WatchBooking.shared.review(inbox: inbox, retired: WatchSender.shared.retired(),
                                                    log: ApplePayLog.shared.entries)
    }

    // Confirmed on the phone: an estimate is settled as the engine checks it,
    // and a purchase held for review is counted as a purchase entered here,
    // past the same checks. One they still hold stays listed with why. Its
    // Watch hears. An estimate held for a reason counting settles (its card's
    // wallet changed) is counted in the same tap.
    func confirmWatch(_ item: WatchBooking.Review, cents: Int) async throws {
        guard WatchBooking.shown, let inbox = WatchInbox.shared() else { throw SpendFailure.failed }
        let engine = try await purchaseEngine()
        let booking = WatchBooking.shared
        defer { WatchSender.shared.sendOwed() }
        if item.kind == .estimate {
            do {
                _ = try await booking.confirm(item.event, cents: cents, inbox: inbox, engine: engine)
                return
            } catch WatchBooking.NotBooked.review(let reason) where WatchBooking.countable.contains(reason) {}
        }
        _ = try await booking.count(item.event, cents: cents, inbox: inbox, engine: engine)
    }

    func discardWatch(_ item: WatchBooking.Review) async throws {
        guard WatchBooking.shown, let inbox = WatchInbox.shared() else { throw SpendFailure.failed }
        _ = try await WatchBooking.shared.dismiss(item.event, inbox: inbox)
        WatchSender.shared.sendOwed()
    }
}

#if DEBUG
// `-EarnrateOpen settings:watch-purchases`: the review's rows from fixtures,
// never read from or written to the inbox or the purchase log.
enum WatchReviewFixtures {
    static let held: Set<String> = ["amex-blue-cash-preferred", "chase-sapphire-preferred", "wells-fargo-active-cash"]

    static func queue(now: Date) -> [WatchBooking.Review] {
        [
            WatchBooking.Review(event: "fixture-estimate", kind: .estimate, date: now.addingTimeInterval(-40 * 60),
                                store: "Whole Foods Market", cardId: "amex-blue-cash-preferred", cents: 6000,
                                estimate: true, countable: true),
            WatchBooking.Review(event: "fixture-retired", kind: .held("retired"), date: now.addingTimeInterval(-26 * 3600),
                                store: "Shell", cardId: "chase-sapphire-preferred", cents: 4127, countable: true),
            WatchBooking.Review(event: "fixture-match", kind: .match, date: now.addingTimeInterval(-30 * 3600),
                                store: "Target", cardId: "wells-fargo-active-cash", cents: 2318),
            WatchBooking.Review(event: "fixture-removed", kind: .held("stale"), date: now.addingTimeInterval(-50 * 3600),
                                store: "CVS", cardId: "citi-double-cash", cents: 1862, countable: true),
        ]
    }

    static func recorded() -> [PurchaseEntry] {
        [PurchaseEntry(id: UUID(uuidString: "00000000-0000-4000-8000-000000000013")!, date: .now.addingTimeInterval(-3 * 3600),
                       merchant: "Starbucks", store: "Starbucks", amount: 6.45, walletCard: "", cardId: "amex-gold",
                       state: .recorded, message: "", watch: "fixture-recorded")]
    }
}
#endif
