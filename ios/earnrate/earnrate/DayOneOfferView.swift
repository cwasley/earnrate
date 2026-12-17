import SwiftUI

// My offer: the terms the person accepted, from their saved ones or the
// published offer's, worked out again as they change. Save and track writes
// them once; Cancel leaves what's saved as it was.
struct DayOneOfferView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let id: String
    let start: DayOneOffer.Editor
    let done: () -> Void

    @State private var draft: OfferDraft
    @State private var rewardText: String
    @State private var shown: DayOneOffer?
    @State private var failure: String?
    @State private var moving: String?
    @State private var saving = false
    @State private var picking: Field?
    // A new opening day moves a spend-by day that followed the offer's window.
    @State private var fillBy = false
    @AccessibilityFocusState private var failureFocused: Bool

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
                    HStack {
                        Text(unitLabel).accessibilityHidden(true)
                        Spacer(minLength: 8)
                        if draft.unit != .points {
                            Text("$").accessibilityHidden(true)
                        }
                        TextField("", text: $rewardText, prompt: Text("0").foregroundStyle(Color.inkSecondary.opacity(0.75)))
                            .keyboardType(draft.unit == .points ? .numberPad : .decimalPad)
                            .multilineTextAlignment(.trailing)
                            .fixedSize()
                            .accessibilityLabel(unitLabel)
                    }
                    DollarField(label: start.labels.spend, value: draft.spend) { draft.spend = $0 }
                    dayRow(start.labels.by, draft.by, .by)
                    DollarField(label: start.labels.spent, value: draft.spent) { draft.spent = $0 ?? 0 }
                } header: {
                    if let card = shown?.card {
                        Text(card.shortName).foregroundStyle(Color.inkSecondary)
                    }
                } footer: {
                    if rewardText.isEmpty, let needed = start.rewardNeeded {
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
                    VStack(spacing: 10) {
                        Button {
                            Task { await save(moveDeadline: false) }
                        } label: {
                            Text(start.save).frame(maxWidth: .infinity)
                        }
                        .buttonStyle(AccentButtonStyle())
                        .disabled(saving)
                        if let failure {
                            Text(failure)
                                .font(.footnote)
                                .foregroundStyle(Color.destructive)
                                .accessibilityFocused($failureFocused)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                } footer: {
                    Text(start.privacy)
                        .foregroundStyle(Color.inkSecondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: .infinity)
                        .endsList()
                }
            }
            .canvasList()
            .navigationTitle(start.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(start.cancel, systemImage: "xmark") { dismiss() }
                }
            }
            .task(id: draft) { await rework() }
            .onChange(of: rewardText) { draft.reward = Self.number(rewardText) }
            .confirmationDialog(moving ?? "", isPresented: Binding(get: { moving != nil }, set: { if !$0 { moving = nil } }), titleVisibility: .visible) {
                Button(start.save) { Task { await save(moveDeadline: true) } }
            }
            .closedFromOutside($picking)
            .sheet(item: $picking) { field in
                OpenedDaySheet(label: field == .opened ? start.labels.opened : start.labels.by,
                               day: Day.date(field == .opened ? draft.opened : draft.by) ?? .now,
                               latest: Self.latestDay(spendBy: field == .by)) { day in
                    picking = nil
                    if field == .opened {
                        fillBy = draft.by == nil || draft.by == (shown?.editor ?? start).offerBy
                        draft.opened = Day.text(day)
                    } else {
                        draft.by = Day.text(day)
                    }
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
        if let next = try? await model.dayOneOffer(id, preview: false, draft: draft), !Task.isCancelled {
            shown = next
            if fillBy {
                fillBy = false
                if let by = next.editor?.offerBy { draft.by = by }
            }
        }
    }

    private func save(moveDeadline: Bool) async {
        saving = true
        defer { saving = false }
        draft.reward = Self.number(rewardText)
        guard let refused = await model.dayOneOfferSave(id, draft: draft, savedBonus: start.savedBonus, moveDeadline: moveDeadline) else {
            done()
            dismiss()
            return
        }
        if refused.confirm {
            moving = refused.error
        } else {
            failure = refused.error
            failureFocused = true
            UIAccessibility.post(notification: .announcement, argument: refused.error)
        }
    }

    static func latestDay(spendBy: Bool) -> Date? { spendBy ? nil : .now }

    // In the keyboard's locale: the decimal pad types "12,50" where the
    // decimal separator is a comma.
    static func number(_ text: String, locale: Locale = .current) -> Double? {
        let typed = text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        let reader = NumberFormatter()
        reader.locale = locale
        reader.numberStyle = .decimal
        return typed.isEmpty ? nil : reader.number(from: typed)?.doubleValue
    }

    static func plain(_ value: Double, locale: Locale = .current) -> String {
        value.rounded() == value
            ? String(Int(value))
            : value.formatted(.number.locale(locale).grouping(.never).precision(.fractionLength(2)))
    }
}
