import SwiftUI

// What an answer offers beside the ranking: how this purchase is paid, and
// "I used it" on a saved card.

// A saved card someone says they used here.
struct RecordTarget: Identifiable {
    let cardId: String
    let name: String
    let art: CardArt
    var beatsEveryday = false
    var id: String { cardId }
}

// How this purchase is paid, in one quiet menu beside the answer's line:
// the site's This purchase. Not sure and in the U.S. until changed.
struct PurchaseMenu: View {
    let options: PurchaseOptions
    @Binding var payment: String?
    @Binding var abroad: Bool

    var body: some View {
        SwiftUI.Menu {
            // Checkmark items, not an inline picker: in a menu the picker
            // takes the section's place and its "Paying with" heading goes.
            Section {
                ForEach(options.paying) { p in
                    Toggle(p.label, isOn: Binding(get: { p.id == payment }, set: { if $0 { payment = p.id } }))
                }
            } header: {
                Text(options.payingTitle).foregroundStyle(Color.inkSecondary)
            }
            Section {
                Toggle(options.abroadLabel, isOn: $abroad)
            }
        } label: {
            ChipLabel(label: options.summary, on: options.active, menu: true)
        }
        .accessibilityLabel(options.title)
        .accessibilityValue(options.active ? options.summary : "")
    }
}

// The purchase's amount as a chip ("$200", or "Amount" with none); a tap
// opens a keypad. What's set stays with this answer only.
struct AmountChip: View {
    let shown: String?
    let ask: Answer.AmountAsk
    @Binding var amount: Double?
    @State private var editing = false

    var body: some View {
        Button {
            editing = true
        } label: {
            HStack(spacing: 4) {
                if shown == nil {
                    Image(systemName: "plus")
                        .font(.caption.weight(.bold))
                }
                Text(shown ?? ask.label)
            }
            .font(.subheadline.weight(.medium))
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .foregroundStyle(Color.primary)
            .pill(AnyShapeStyle(.fill.tertiary), padding: 7)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(shown.map { "\(ask.label): \($0)" } ?? ask.label)
        .closedFromOutside($editing)
        .sheet(isPresented: $editing) {
            AmountSheet(ask: ask, start: shown) { amount = $0 }
        }
    }
}

private struct AmountSheet: View {
    @Environment(\.dismiss) private var dismiss
    let ask: Answer.AmountAsk
    let start: String?
    let save: (Double) -> Void
    @State private var text = ""
    @FocusState private var focused: Bool

    private var value: Double? {
        let cleaned = text.replacingOccurrences(of: "$", with: "").replacingOccurrences(of: ",", with: "")
            .trimmingCharacters(in: .whitespaces)
        guard let value = Double(cleaned), value > 0 else { return nil }
        return value
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("", text: $text, prompt: Text("$0").foregroundStyle(Color.inkSecondary.opacity(0.75)))
                        .keyboardType(.decimalPad)
                        .font(.title2.weight(.semibold))
                        .focused($focused)
                        .accessibilityLabel(ask.label)
                }
                .surfaceRows()
                if start != nil {
                    Section {
                        Button(ask.clear, role: .destructive) {
                            save(0)
                            dismiss()
                        }
                        .destructiveText()
                    }
                    .surfaceRows()
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle(ask.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(role: .cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(ask.done) {
                        if let value { save(value) }
                        dismiss()
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(value == nil)
                }
            }
        }
        .presentationDetents([.medium])
        .presentationBackground(Color.canvas)
        .onAppear {
            text = start.map { $0.replacingOccurrences(of: "$", with: "").replacingOccurrences(of: ",", with: "") } ?? ""
            focused = true
        }
    }
}

// "I used it" under the pick.
struct UsedButton: View {
    let label: String
    let name: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(label, systemImage: "checkmark.circle")
                .font(.subheadline.weight(.semibold))
        }
        .labelStyle(.titleAndIcon)
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
        .accessibilityLabel("\(label): \(name)")
    }
}

// Records one purchase on a saved card: the amount (from the search when it
// had one), then the record rules' own sentence, with Undo.
struct RecordSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    let target: RecordTarget
    let ask: RecordAsk
    let store: String
    let query: String
    let kind: String?
    let kindFrom: String?
    let abroad: Bool
    let payment: String?
    var whole = false
    // When it was paid, for a nudge's I used it; now when nil.
    var paid: Date?
    // Whether a purchase stays recorded (Undo takes it back out).
    var kept: (Bool) -> Void = { _ in }
    // Undo, beside `kept(false)`, which a purchase held for a match also gets.
    var undone: () -> Void = {}

    @State private var text = ""
    @State private var purchaseID = UUID()
    @State private var purchaseDate: Date?
    @State private var receipt: PurchaseEntry?
    @State private var failure: String?
    @State private var working = false
    @State private var undoneHere = false
    @FocusState private var focused: Bool

    private var recorded: PurchaseEntry? {
        guard let receipt else { return nil }
        return Self.displayReceipt(receipt, in: ApplePayLog.shared)
    }

    static func displayReceipt(_ receipt: PurchaseEntry, in log: ApplePayLog) -> PurchaseEntry? {
        guard receipt.state == .needsMatch else { return receipt }
        if let reviewed = log.reviewedReceipt(receipt) { return reviewed }
        guard receipt.spending?.source == .manual, let revision = receipt.revision,
              let current = log.entries.first(where: { $0.id == receipt.id }), log.canEdit(current) else { return nil }
        if current.state == .needsMatch, current.revision == revision { return current }
        guard current.state == .undone,
              current.reviewedRevision == revision || current.pairedRevisions?.contains(revision) == true else { return nil }
        return current
    }

    private var amount: Double? {
        let cleaned = text.replacingOccurrences(of: "$", with: "").replacingOccurrences(of: ",", with: "")
            .trimmingCharacters(in: .whitespaces)
        return Double(cleaned).flatMap(Self.roundedAmount)
    }

    static func initialAmountText(_ amount: Double?) -> String? {
        guard let value = amount.flatMap(roundedAmount) else { return nil }
        return Int(exactly: value).map(String.init) ?? String(format: "%.2f", value)
    }

    private static func roundedAmount(_ value: Double) -> Double? {
        let cents = (value * 100).rounded()
        guard cents >= 1, cents <= 9_007_199_254_740_991 else { return nil }
        return cents / 100
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 12) {
                        CardArtView(art: target.art, width: 44)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(target.name)
                                .font(.body.weight(.semibold))
                            Text(storeLine)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
                .surfaceRows()

                if let recorded {
                    let undone = undoneHere || recorded.state == .undone
                    Section {
                        Label {
                            Text(confirmation(recorded))
                        } icon: {
                            Image(systemName: undone || recorded.state == .needsMatch ? "info.circle" : "checkmark.circle.fill")
                                .foregroundStyle(undone || recorded.state == .needsMatch ? Color.inkSecondary : Color.accentColor)
                        }
                        .font(.subheadline)
                        if !undone && recorded.state != .needsMatch {
                            if let category = recorded.categoryEvidence {
                                Text(category).font(.footnote).foregroundStyle(Color.inkSecondary)
                            }
                            if recorded.short != nil || recorded.routineNoCounter != true {
                                DisclosureGroup(ask.details) {
                                    Text(recorded.message)
                                        .font(.footnote)
                                        .foregroundStyle(Color.inkSecondary)
                                }
                                .font(.subheadline)
                            }
                        }
                        if recorded.state == .needsMatch {
                            NavigationLink("Purchases") { PurchaseLogView() }
                        }
                    }
                    .surfaceRows()
                } else if receipt != nil {
                    Section {
                        Label("Updated in Purchases", systemImage: "info.circle")
                            .font(.subheadline)
                        NavigationLink("Purchases") { PurchaseLogView() }
                    }
                    .surfaceRows()
                } else {
                    Section {
                        LabeledContent(ask.amountLabel) {
                            TextField("", text: $text, prompt: Text("$0").foregroundStyle(Color.inkSecondary.opacity(0.75)))
                                .keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing)
                                .focused($focused)
                                .accessibilityLabel(ask.amountLabel)
                        }
                    } footer: {
                        Text("The store, amount, date and card stay in Purchases on this iPhone. Wallet progress can go to your iCloud.")
                            .foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                }
                if let failure {
                    Section {
                        Label(failure, systemImage: "exclamationmark.triangle")
                            .font(.subheadline)
                            .foregroundStyle(Color.caution)
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: false, receipt == nil)
                }
            }
            .scrollContentBackground(.hidden)
            .navigationTitle(ask.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if receipt != nil {
                    if let recorded, recorded.canUndo && !undoneHere {
                        ToolbarItem(placement: .cancellationAction) {
                            Button(ask.undo) { Task { await undo(recorded) } }
                                .disabled(working)
                        }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(ask.done) { dismiss() }
                    }
                } else {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(role: .cancel) { dismiss() }
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(ask.button) { Task { await record() } }
                            .buttonStyle(.glassProminent)
                            .disabled(amount == nil || working)
                    }
                }
            }
        }
        // At the accessibility sizes the sentence needs the whole height.
        .presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
        .presentationBackground(Color.canvas)
        .sensoryFeedback(.success, trigger: receipt != nil)
        .onAppear {
            if let given = Self.initialAmountText(ask.amount) {
                text = given
            } else {
                focused = true
            }
        }
    }

    // The day it's recorded for, beside the store, when that isn't today:
    // what it counts toward then (`short`) is worked out for that day.
    private var storeLine: String {
        guard let paid, !Calendar.current.isDateInToday(paid) else { return store }
        return "\(store) · \(paid.formatted(.dateTime.month(.abbreviated).day()))"
    }

    private func record() async {
        guard let amount, !working else { return }
        working = true
        defer { working = false }
        let date = purchaseDate ?? paid ?? .now
        purchaseDate = date
        do {
            let result = try await model.record(target.cardId, id: purchaseID, date: date, query: query, store: store,
                                                kind: kind, kindFrom: kindFrom, amount: amount, abroad: abroad, whole: whole, payment: payment)
            receipt = result
            failure = nil
            kept(result.state != .needsMatch)
        } catch ApplePayLog.Refusal.engine(let reason) {
            failure = reason
        } catch ApplePayLog.Refusal.capacity {
            failure = ApplePayLog.capacityMessage
        } catch {
            failure = "Couldn't save this change. Try again."
        }
    }

    private func confirmation(_ recorded: PurchaseEntry) -> String {
        if undoneHere || recorded.state == .undone {
            return recorded.undo != nil || recorded.reversedWallet == true ? ask.undone : "Purchase undone."
        }
        if recorded.state == .needsMatch { return "Did you already record this?" }
        return recorded.short ?? "Saved to Purchases."
    }

    private func undo(_ recorded: PurchaseEntry) async {
        working = true
        defer { working = false }
        do {
            try await ApplePayLog.shared.undo(recorded)
            receipt = recorded
            undoneHere = true
            failure = nil
            kept(false)
            undone()
        } catch SpendFailure.conflict {
            failure = "Your wallet changed. This purchase can't be undone."
        } catch {
            failure = "Couldn't save this change. Try again."
        }
    }
}
