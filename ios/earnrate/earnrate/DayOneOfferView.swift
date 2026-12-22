import SwiftUI

// My offer: the terms the person accepted, from their saved ones or the
// published offer's, worked out again as they change. Save and track writes
// them once; the ✕ leaves what's saved as it was.
struct DayOneOfferView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    let id: String
    let start: DayOneOffer.Editor
    let done: () -> Void

    @State private var draft: OfferDraft
    @State private var rewardText: String
    // What was typed under the units not shown: points are never dollars.
    @State private var otherRewards: [OfferUnit: String] = [:]
    @State private var shown: DayOneOffer?
    @State private var failure: Failure?
    @State private var moving: String?
    @State private var saving = false
    @State private var picking: Field?
    // A new opening day moves a spend-by day that followed the offer's window.
    @State private var fillBy = false
    @State private var spendUnreadable = false
    @State private var spentUnreadable = false
    @AccessibilityFocusState private var failureFocused: Bool
    @FocusState private var rewardFocused: Bool
    @State private var typing = false

    private struct Failure {
        let error: String
        let entered: Entered
    }

    // The unreadable flags too: fixing such a figure can leave the draft as
    // it was.
    private struct Entered: Equatable {
        let draft: OfferDraft
        let spendUnreadable: Bool
        let spentUnreadable: Bool
    }

    private var entered: Entered {
        Entered(draft: draft, spendUnreadable: spendUnreadable, spentUnreadable: spentUnreadable)
    }

    private enum Field: String, Identifiable {
        case opened, by
        var id: String { rawValue }
    }

    init(id: String, start: DayOneOffer.Editor, done: @escaping () -> Void) {
        self.id = id
        self.start = start
        self.done = done
        _draft = State(initialValue: start.draft)
        _rewardText = State(initialValue: start.draft.reward.map { Self.plain($0) } ?? "")
    }

    private var units: [DayOneOffer.Unit] { start.units }
    private var unitLabel: String { units.first { $0.unit == draft.unit }?.label ?? "" }
    private var rewardLayout: AnyLayout {
        size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(spacing: 8))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(start.lead)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                    dayRow(start.labels.opened, draft.opened, .opened)
                    if units.count > 1 {
                        Picker(unitLabel, selection: $draft.unit) {
                            ForEach(units, id: \.unit) { Text($0.label).tag($0.unit) }
                        }
                        .pickerStyle(.segmented)
                    }
                    rewardLayout {
                        Text(unitLabel).accessibilityHidden(true)
                        if !size.isAccessibilitySize { Spacer(minLength: 0) }
                        // As in DollarField: the width is the pair's, or a long
                        // figure runs over the "$".
                        HStack(spacing: 1) {
                            if draft.unit != .points {
                                Text("$")
                                    .foregroundStyle(rewardText.isEmpty ? Color.inkSecondary.opacity(0.75) : Color.primary)
                                    .accessibilityHidden(true)
                            }
                            TextField("", text: $rewardText, prompt: Text("0").foregroundStyle(Color.inkSecondary.opacity(0.75)))
                                .keyboardType(draft.unit == .points ? .numberPad : .decimalPad)
                                .multilineTextAlignment(.trailing)
                                .fixedSize()
                                .frame(minHeight: 44)
                                .focused($rewardFocused)
                                .accessibilityLabel(unitLabel)
                        }
                        .frame(minWidth: 120, alignment: .trailing)
                        .frame(maxWidth: size.isAccessibilitySize ? .infinity : nil, alignment: .trailing)
                    }
                    .contentShape(Rectangle())
                    .onTapGesture { rewardFocused = true }
                    .toolbar {
                        if rewardFocused {
                            ToolbarItemGroup(placement: .keyboard) {
                                Spacer()
                                Button("Done") { rewardFocused = false }
                                    .fontWeight(.semibold)
                            }
                        }
                    }
                    .id(RevealsFields.reward)
                    DollarField(label: start.labels.spend, value: draft.spend, live: true, unreadable: $spendUnreadable, stackAtAccessibilitySize: true) { draft.spend = $0 }
                    dayRow(start.labels.by, draft.by, .by)
                    DollarField(label: start.labels.spent, value: draft.spent, live: true, unreadable: $spentUnreadable, stackAtAccessibilitySize: true) { draft.spent = $0 ?? 0 }
                } header: {
                    if let card = shown?.card {
                        Text(card.shortName).foregroundStyle(Color.inkSecondary)
                    }
                } footer: {
                    if rewardText.isEmpty, let needed = (shown?.editor ?? start).rewardNeeded {
                        Text(needed).foregroundStyle(Color.inkSecondary)
                    }
                }
                .surfaceRows()

                if let plan = shown?.plan {
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(plan.pace).font(.title2.bold())
                            Text(plan.line)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityElement(children: .combine)
                        ForEach(shown?.scenarios ?? [], id: \.title) { ScenarioRow(scenario: $0) }
                    } header: {
                        SectionTitle(plan.title)
                    }
                    .surfaceRows()
                }

                Section {
                } footer: {
                    Text(start.privacy).foregroundStyle(Color.inkSecondary)
                }
            }
            .modifier(RevealsFields(rewardFocused: rewardFocused))
            .scrollDismissesKeyboard(.interactively)
            .canvasList()
            .navigationTitle(start.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose { dismiss() }
            }
            // Save would sit under the keyboard's Done, so it steps aside.
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { _ in typing = true }
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in typing = false }
            .sheetBar(!typing) {
                if let failure {
                    Text(failure.error)
                        .font(.footnote)
                        .foregroundStyle(Color.destructive)
                        .accessibilityFocused($failureFocused)
                }
                Button(start.save) { Task { await save(moveDeadline: false) } }
                    .buttonStyle(SheetButtonStyle())
                    .disabled(saving)
            }
            .task(id: draft) { await rework() }
            .onChange(of: draft.unit) { old, new in
                (rewardText, otherRewards) = Self.switched(rewardText, from: old, to: new, others: otherRewards)
            }
            .onChange(of: rewardText) { draft.reward = Self.number(rewardText) }
            // Save can fill the spend-by day and then fail at once: that
            // failure is about the filled draft, so it stays.
            .onChange(of: entered) { if failure?.entered != entered { failure = nil } }
            .confirmationDialog(moving ?? "", isPresented: Binding(get: { moving != nil }, set: { if !$0 { moving = nil } }), titleVisibility: .visible) {
                Button(start.save) { Task { await save(moveDeadline: true) } }
            }
            .closedFromOutside($picking)
            .sheet(item: $picking) { field in
                OpenedDaySheet(label: field == .opened ? start.labels.opened : start.labels.by,
                               day: Day.date(field == .opened ? draft.opened : draft.by) ?? .now,
                               latest: Self.latestDay(spendBy: field == .by)) { day in
                    picking = nil
                    (draft, fillBy) = Self.pick(Day.text(day), opened: field == .opened, draft: draft,
                                                offerBy: (shown?.editor ?? start).offerBy, fillBy: fillBy)
                }
                .presentationDetents([.large])
                .presentationBackground(Color.canvas)
            }
        }
    }

    private func dayRow(_ label: String, _ value: String?, _ field: Field) -> some View {
        Button { picking = field } label: {
            LabeledContent(label) {
                Text(value.flatMap(Day.date)?.formatted(.dateTime.month(.abbreviated).day().year()) ?? "Add")
                    .foregroundStyle(.tint)
            }
        }
        .foregroundStyle(Color.primary)
    }

    // The editor's terms worked out again, writing nothing.
    private func rework() async {
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        let asked = draft
        if let next = try? await model.dayOneOffer(id, preview: false, draft: asked), !Task.isCancelled {
            _ = take(next, for: asked)
        }
    }

    // False when the opening day changed while the engine worked: its
    // spend-by day is for the old one.
    private func take(_ next: DayOneOffer, for asked: OfferDraft) -> Bool {
        guard draft.opened == asked.opened else { return false }
        shown = next
        if fillBy {
            fillBy = false
            draft = Self.filled(draft, offerBy: next.editor?.offerBy)
        }
        return true
    }

    private func save(moveDeadline: Bool) async {
        saving = true
        defer { saving = false }
        draft.reward = Self.number(rewardText)
        if fillBy {
            let asked = draft
            do {
                guard take(try await model.dayOneOffer(id, preview: false, draft: asked), for: asked) else { return }
            } catch {
                return fail(error.localizedDescription)
            }
        }
        // Same words as the engine's `DAY_ONE_OFFER.badSpent`.
        if spentUnreadable { return fail("Spent so far must be $0 or more.") }
        var submit = draft
        // Refused by the engine as no spending entered, like the reward.
        if spendUnreadable { submit.spend = nil }
        guard let refused = await model.dayOneOfferSave(id, draft: submit, savedBonus: start.savedBonus, moveDeadline: moveDeadline) else {
            done()
            dismiss()
            return
        }
        if refused.confirm {
            moving = refused.error
        } else {
            fail(refused.error)
        }
    }

    private func fail(_ error: String) {
        failure = Failure(error: error, entered: entered)
        failureFocused = true
        UIAccessibility.post(notification: .announcement, argument: error)
    }

    static func latestDay(spendBy: Bool) -> Date? { spendBy ? nil : .now }

    // The reward to show for a newly picked unit, empty until one is typed.
    static func switched(_ text: String, from old: OfferUnit, to new: OfferUnit, others: [OfferUnit: String]) -> (text: String, others: [OfferUnit: String]) {
        var kept = others
        kept[old] = text
        return (kept[new] ?? "", kept)
    }

    // A day picked into the draft, and whether the next rework moves the
    // spend-by day to the offer's: only a new opening day does, and only
    // while the spend-by day still follows the offer; one picked by hand stays.
    static func pick(_ day: String, opened: Bool, draft: OfferDraft, offerBy: String?, fillBy: Bool) -> (draft: OfferDraft, fillBy: Bool) {
        var next = draft
        guard opened else {
            next.by = day
            return (next, false)
        }
        guard day != draft.opened else { return (draft, fillBy) }
        next.opened = day
        return (next, draft.by == nil || draft.by == offerBy)
    }

    // The spend-by day the engine worked out for a new opening day.
    static func filled(_ draft: OfferDraft, offerBy: String?) -> OfferDraft {
        var next = draft
        if let offerBy { next.by = offerBy }
        return next
    }

    // In the keyboard's locale: the decimal pad types "12,50" where the
    // decimal separator is a comma.
    static func number(_ text: String, locale: Locale = .current) -> Double? {
        DollarField.number(text, locale: locale)
    }

    static func plain(_ value: Double, locale: Locale = .current) -> String {
        DollarField.editable(value, locale: locale)
    }
}

// The keyboard clears the field being typed in, but its Done doesn't.
private struct RevealsFields: ViewModifier {
    static let reward = "reward"
    let rewardFocused: Bool

    func body(content: Content) -> some View {
        ScrollViewReader { proxy in
            let reveal = RevealField { id in
                withAnimation { proxy.scrollTo(id, anchor: UnitPoint(x: 0.5, y: 0.25)) }
            }
            content
                .environment(\.revealField, reveal)
                .onChange(of: rewardFocused) {
                    guard rewardFocused else { return }
                    Task {
                        try? await Task.sleep(for: .milliseconds(350))
                        reveal(Self.reward)
                    }
                }
        }
    }
}
