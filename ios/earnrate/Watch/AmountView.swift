import SwiftUI

// The purchases entered on this Watch and how to send or cancel one: the
// receiver's outbox, or a fixture's.
struct PurchaseDesk {
    var entries: [PurchaseOutbox.Entry] = []
    var pairing: String?
    var queue: (WatchPurchase) -> Bool = { _ in false }
    var cancel: (String) -> Void = { _ in }

    func entry(_ event: String) -> PurchaseOutbox.Entry? {
        entries.first { $0.event == event }
    }

    // Written before it returns true. The same event again changes nothing,
    // so a second tap never sends a second purchase.
    func record(_ record: WatchScreen.Record, cents: Int, event: String,
                delivery: String? = nil, now: Date = .now) -> Bool {
        guard let pairing,
              let purchase = WatchPurchase.entered(
                  pairing: pairing, token: record.token, generation: record.generation, cardId: record.cardId,
                  event: event, delivery: delivery, cents: cents, amount: .exact, now: now, zone: .current
              )
        else { return false }
        return queue(purchase)
    }
}

extension WatchReceiver {
    var desk: PurchaseDesk {
        PurchaseDesk(entries: purchases, pairing: paired, queue: { self.queue($0) }, cancel: { self.cancel($0) })
    }
}

// Amount for the card the row showed: the Crown turns dollars, a tap on the
// cents turns those.
struct AmountView: View {
    enum Part { case dollars, cents }

    let record: WatchScreen.Record
    let desk: PurchaseDesk
    // A nudge's I used it, which the phone books only at the store it named.
    var delivery: String?
    let sent: (WatchScreen.Sent) -> Void
    let close: () -> Void
    @State private var dollars: Double
    @State private var cents: Double
    @State private var event = UUID().uuidString
    @State private var done = false
    @State private var failed = false
    @FocusState private var part: Part?
    @Environment(\.redactionReasons) private var redaction

    static let most = 99_999.0

    init(record: WatchScreen.Record, desk: PurchaseDesk, delivery: String? = nil,
         sent: @escaping (WatchScreen.Sent) -> Void, close: @escaping () -> Void) {
        self.record = record
        self.desk = desk
        self.delivery = delivery
        self.sent = sent
        self.close = close
        #if DEBUG
        let start = max(0, WatchRecording.argument("-EarnrateWatchAmount").flatMap(Int.init) ?? 0)
        #else
        let start = 0
        #endif
        _dollars = State(initialValue: min(Double(start / 100), Self.most))
        _cents = State(initialValue: Double(start % 100))
    }

    private var total: Int { Int(dollars.rounded()) * 100 + wholeCents }
    // The continuous Crown can rest just past 99, which rounds to 100.
    private var wholeCents: Int { min(99, Int(cents.rounded())) }

    var body: some View {
        ScrollView {
            VStack(spacing: 6) {
                Text(record.name)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .privacySensitive()
                    .accessibilityLabel(redaction.contains(.privacy) ? "Card" : record.name)
                amount
                Text("Turn the Crown · Tap cents")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                Button {
                    send(total)
                } label: {
                    Text("Send to iPhone")
                        .foregroundStyle(.black)
                }
                .buttonStyle(.borderedProminent)
                .disabled(total == 0 || done)
                if let ticket = record.ticket {
                    Button("Estimate · \(WatchWords.money(ticket))") { fill(ticket) }
                        .disabled(done)
                        .privacySensitive()
                        .accessibilityLabel(redaction.contains(.privacy)
                            ? "Typical estimate" : "Typical estimate, \(WatchWords.money(ticket))")
                }
                if failed {
                    Text(desk.pairing == nil ? WatchScreen.Message.openPhone.text : "Not saved. Try again.")
                        .font(.footnote)
                        .foregroundStyle(.red)
                }
            }
            .frame(maxWidth: .infinity)
        }
        .navigationBarBackButtonHidden()
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button(action: close) {
                    Image(systemName: "xmark")
                        .foregroundStyle(.white)
                }
                .tint(.gray)
                .accessibilityLabel("Cancel")
            }
        }
        .onAppear { part = .dollars }
    }

    private var amount: some View {
        HStack(alignment: .firstTextBaseline, spacing: 0) {
            Text("$" + Int(dollars.rounded()).formatted(.number.locale(Locale(identifier: "en_US"))))
                .font(.title2.weight(.semibold).monospacedDigit())
                .foregroundStyle(part == .cents ? AnyShapeStyle(.primary) : AnyShapeStyle(.tint))
                .focusable()
                .focused($part, equals: .dollars)
                .digitalCrownRotation($dollars, from: 0, through: Self.most, by: 1, sensitivity: .medium,
                                      isContinuous: false, isHapticFeedbackEnabled: true)
                .onTapGesture { part = .dollars }
                .accessibilityLabel("Dollars")
                .accessibilityValue(redaction.contains(.privacy) ? "" : "\(Int(dollars.rounded()))")
                .accessibilityAdjustableAction { step(&dollars, $0, most: Self.most) }
            Text(String(format: ".%02d", wholeCents))
                .font(.title3.weight(.semibold).monospacedDigit())
                .foregroundStyle(part == .cents ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
                .focusable()
                .focused($part, equals: .cents)
                .digitalCrownRotation($cents, from: 0, through: 99, by: 1, sensitivity: .low,
                                      isContinuous: true, isHapticFeedbackEnabled: true)
                .onTapGesture { part = .cents }
                .accessibilityLabel("Cents")
                .accessibilityValue(redaction.contains(.privacy) ? "" : "\(wholeCents)")
                .accessibilityAdjustableAction { step(&cents, $0, most: 99) }
        }
        .focusEffectDisabled()
        .minimumScaleFactor(0.5)
        .privacySensitive()
        .padding(.vertical, 2)
    }

    private func step(_ value: inout Double, _ direction: AccessibilityAdjustmentDirection, most: Double) {
        switch direction {
        case .increment: value = min(value.rounded() + 1, most)
        case .decrement: value = max(value.rounded() - 1, 0)
        @unknown default: break
        }
    }

    private func fill(_ ticket: Int) {
        dollars = min(Double(ticket / 100), Self.most)
        cents = Double(ticket % 100)
        part = .dollars
    }

    private func send(_ cents: Int) {
        guard !done else { return }
        if desk.record(record, cents: cents, event: event, delivery: delivery) {
            done = true
            failed = false
            sent(WatchScreen.Sent(cents: cents, name: record.name))
        } else {
            failed = true
        }
    }
}

struct SentView: View {
    let sent: WatchScreen.Sent
    let done: () -> Void
    @Environment(\.dynamicTypeSize) private var textSize

    private var headingLayout: AnyLayout {
        textSize >= .xxLarge
            ? AnyLayout(HStackLayout(spacing: 6))
            : AnyLayout(VStackLayout(spacing: 4))
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 4) {
                headingLayout {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.title2)
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                    Text("Sent")
                        .font(.title3.weight(.semibold))
                        .accessibilityAddTraits(.isHeader)
                }
                Text(WatchWords.money(sent.cents))
                    .font(.headline)
                    .privacySensitive()
                Text(sent.name)
                    .privacySensitive()
                    .foregroundStyle(.secondary)
                Text("It may take a moment to show on your iPhone.")
                    .foregroundStyle(.secondary)
                    .padding(.top, 4)
            }
            .font(.footnote)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
        }
        .navigationBarBackButtonHidden()
        .toolbar {
            // Keep Amount's toolbar position so the clock stays on the trailing edge.
            ToolbarItem(placement: .topBarLeading) {
                Button(action: done) {
                    Text("Done")
                        .font(.footnote)
                }
            }
        }
        .task {
            do {
                try await Task.sleep(for: .seconds(3))
                done()
            } catch {}
        }
    }
}

// One purchase entered here: the amount and card while the Watch has them,
// and where it is now. Cancel while it isn't final.
struct PurchaseStatusView: View {
    let shown: WatchScreen.Shown
    let desk: PurchaseDesk
    @State private var confirming = false
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        let entry = desk.entry(shown.event)
        let status = Self.status(entry, estimate: shown.estimate)
        ScrollView {
            VStack(spacing: 6) {
                Image(systemName: Self.symbol(entry, estimate: shown.estimate))
                    .font(.title2)
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                VStack(spacing: 2) {
                    if let cents = shown.cents {
                        Text(shown.estimate ? "\(WatchWords.money(cents)) estimate" : WatchWords.money(cents))
                            .font(.headline)
                    }
                    if let name = shown.name {
                        Text(name)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                .multilineTextAlignment(.center)
                .privacySensitive()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(redaction.contains(.privacy) ? "Purchase" : Self.spoken(shown))
                Text(status)
                    .font(.footnote)
                    .foregroundStyle(.tint)
                    .multilineTextAlignment(.center)
                if entry?.cancelable == true {
                    Button("Cancel purchase", role: .destructive) { confirming = true }
                        .padding(.top, 4)
                }
            }
            .frame(maxWidth: .infinity)
        }
        .navigationTitle("Purchase")
        .confirmationDialog("Cancel this purchase?", isPresented: $confirming, titleVisibility: .visible) {
            Button("Cancel purchase", role: .destructive) { desk.cancel(shown.event) }
            Button("Keep", role: .cancel) {}
        }
    }

    // An estimate waits for the person on iPhone once it's there.
    static func status(_ entry: PurchaseOutbox.Entry?, estimate: Bool) -> String {
        guard let entry else { return WatchScreen.checkPhone }
        if estimate || entry.isEstimate, entry.state == .pending, entry.canceling == nil { return WatchScreen.checkPhone }
        return entry.status
    }

    static func symbol(_ entry: PurchaseOutbox.Entry?, estimate: Bool) -> String {
        guard let entry else { return "iphone" }
        if entry.status == PurchaseOutbox.Entry.cancelingText { return "clock" }
        if entry.notSent { return "xmark.circle" }
        if status(entry, estimate: estimate) == WatchScreen.checkPhone { return "iphone" }
        return switch entry.state {
        case .queued, .pending: "clock"
        case .recorded: "checkmark.circle"
        case .rejected, .canceled: "xmark.circle"
        case .review, .expired, .unconfirmed: "iphone"
        }
    }

    static func spoken(_ shown: WatchScreen.Shown) -> String {
        let amount = shown.cents.map { shown.estimate ? "\(WatchWords.money($0)) estimate" : WatchWords.money($0) }
        return [amount, shown.name].compactMap { $0 }.joined(separator: ", ")
    }
}

// The purchases entered here, newest first, each with a few words on where
// it is. A purchase the phone has keeps only its state here.
struct PurchasesView: View {
    let desk: PurchaseDesk
    let names: [String: String]
    let open: (WatchScreen.Route) -> Void

    var body: some View {
        List {
            if desk.entries.isEmpty {
                Text("No purchases")
                    .foregroundStyle(.secondary)
            }
            ForEach(desk.entries.sorted { $0.instant > $1.instant }, id: \.event) { entry in
                Button {
                    open(.purchase(Self.shown(entry, names: names)))
                } label: {
                    PurchaseLine(entry: entry, shown: Self.shown(entry, names: names))
                }
            }
        }
        .navigationTitle("Purchases")
    }

    static func shown(_ entry: PurchaseOutbox.Entry, names: [String: String]) -> WatchScreen.Shown {
        WatchScreen.Shown(
            event: entry.event, cents: entry.purchase?.cents, estimate: entry.isEstimate,
            name: entry.purchase.flatMap { names[$0.cardId] }
        )
    }
}

struct PurchaseLine: View {
    let entry: PurchaseOutbox.Entry
    let shown: WatchScreen.Shown
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        let status = PurchaseStatusView.status(entry, estimate: shown.estimate)
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline) {
                Text(shown.cents.map { shown.estimate ? "\(WatchWords.money($0)) estimate" : WatchWords.money($0) }
                    ?? "Purchase")
                    .font(.headline)
                    .privacySensitive()
                Spacer(minLength: 4)
                Text(when)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            if let name = shown.name {
                Text(name)
                    .font(.footnote)
                    .privacySensitive()
            }
            Text(status)
                .font(.footnote)
                .foregroundStyle(.tint)
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            ([redaction.contains(.privacy) ? "Purchase" : PurchaseStatusView.spoken(shown), when, status])
                .filter { !$0.isEmpty }
                .joined(separator: ". ")
        )
        .accessibilityAddTraits(.isButton)
    }

    private var when: String {
        let date = Date(timeIntervalSince1970: Double(entry.instant) / 1000)
        return Calendar.current.isDateInToday(date)
            ? date.formatted(date: .omitted, time: .shortened)
            : date.formatted(.dateTime.month(.abbreviated).day())
    }
}

#if DEBUG
// The record screens from fixtures (`-EarnrateWatchRecord amount`,
// `purchase`, `estimate` or `purchases`, with `-EarnrateWatch` and
// `-EarnrateWatchBooking YES`), with an outbox in the temporary folder:
// never the Watch's own, and nothing is sent.
@Observable final class FixturePurchases {
    enum Start: String {
        case amount, purchase, estimate, purchases
    }

    private(set) var entries: [PurchaseOutbox.Entry] = []
    @ObservationIgnored private let outbox = PurchaseOutbox(
        file: FileManager.default.temporaryDirectory.appending(path: "fixture-watch-outbox.json")
    )

    init(now: Date = .now) {
        try? outbox.clear()
        let seeded: [(String, Int, WatchPurchase.Amount, String, TimeInterval, WatchReceipt.State?)] = [
            ("fixture-queued", 8400, .exact, "amex-blue-cash-preferred", 60, nil),
            ("fixture-estimate", 6000, .estimate, "amex-blue-cash-preferred", 25 * 60, .review),
            ("fixture-recorded", 2340, .exact, "chase-sapphire-preferred", 3 * 60 * 60, .recorded),
            ("fixture-canceled", 1200, .exact, "chase-freedom-flex", 26 * 60 * 60, .canceled),
        ]
        for (event, cents, amount, card, ago, state) in seeded {
            guard let purchase = WatchPurchase.entered(
                pairing: WatchFixtures.pairing, token: "fixture-token", generation: 1, cardId: card, event: event,
                cents: cents, amount: amount, now: now.addingTimeInterval(-ago), zone: .current
            ) else { continue }
            _ = try? outbox.queue(purchase, now: now.addingTimeInterval(-ago))
            if let state {
                _ = try? outbox.apply(WatchReceipt(pairing: WatchFixtures.pairing, event: event, step: 1, state: state))
            }
        }
        reload()
    }

    var desk: PurchaseDesk {
        PurchaseDesk(entries: entries, pairing: WatchFixtures.pairing, queue: { purchase in
            let queued = (try? self.outbox.queue(purchase)) != nil
            self.reload()
            return queued
        }, cancel: { event in
            _ = try? self.outbox.cancel(event)
            self.reload()
        })
    }

    private func reload() {
        entries = (try? outbox.entries()) ?? []
    }

    static func launchStart() -> Start? {
        WatchRecording.argument("-EarnrateWatchRecord").flatMap(Start.init(rawValue:))
    }

    // The screen a start opens over the list: a row's amount, or one of the
    // seeded purchases. One only: watchOS drops a longer path set at launch.
    func path(_ start: Start?, screen: WatchScreen) -> [WatchScreen.Route] {
        guard let start else { return [] }
        switch start {
        case .amount:
            let row = ([screen.here].compactMap { $0 } + screen.everyday).first { $0.record != nil }
            guard let row, let record = row.record else { return [] }
            return [.record(row.key, token: record.token)]
        case .purchase, .estimate:
            let event = start == .purchase ? "fixture-queued" : "fixture-estimate"
            guard let entry = entries.first(where: { $0.event == event }) else { return [] }
            var shown = PurchasesView.shown(entry, names: screen.names)
            if start == .estimate {
                shown = WatchScreen.Shown(event: event, cents: 6000, estimate: true, name: screen.names["amex-blue-cash-preferred"])
            }
            return [.purchase(shown)]
        case .purchases:
            return [.purchases]
        }
    }
}

struct FixtureScreenView: View {
    let screen: WatchScreen
    @Binding var opened: WatchRoute?
    @State private var purchases = FixturePurchases()

    var body: some View {
        WatchScreenView(screen: screen, recheck: { screen }, retry: {}, opened: $opened, desk: purchases.desk,
                        start: purchases.path(FixturePurchases.launchStart(), screen: screen))
    }
}
#endif
