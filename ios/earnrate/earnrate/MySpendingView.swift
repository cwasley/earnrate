import SwiftUI

// What the person spends a month on each line of the typical month, set with
// taps: an amount menu and a stepper on each row. Above the rows, what their
// logged purchases suggest, applied only with a tap. The screen holds one
// draft; the model saves it a moment after the last tap, and at once when
// the screen closes.
struct MySpendingView: View {
    @Environment(AppModel.self) private var model
    @State private var draft: SpendingDraft?
    @State private var screen: MySpending?
    @State private var basis: SpendingBasis?
    @State private var failure: String?
    @State private var actionFailure: String?
    @State private var expanded = false
    @State private var conflict: Conflict?
    @State private var confirmingClear = false

    private struct Conflict: Identifiable {
        let keys: [String]
        let result: SpendingApplication
        var id: [String] { keys }
    }

    private struct LoadKey: Equatable {
        let draft: Int?
        let saved: Int
        let evidence: Int
        let failed: Bool?
    }

    private var preview: SpendingPreview? {
        guard let p = screen?.preview, p.problem == nil, !p.all.isEmpty else { return nil }
        return p
    }

    var body: some View {
        Form {
            if let s = screen {
                Section {
                    SpendingTotal(screen: s)
                }
                .surfaceRows()
                if s.preview == nil, let readOnly = model.home?.failed.readOnly {
                    Label(readOnly, systemImage: "lock")
                }
                if let p = preview {
                    suggestions(p)
                }
                if let basis {
                    Section {
                        SpendingDetails(basis: basis)
                    }
                    .surfaceRows()
                }
                if s.preview != nil, let draft, draft.pending, draft.saveFailed {
                    Section {
                        Button(model.home?.failed.retry ?? "") { self.draft = model.retrySpending(draft) }
                    } header: {
                        Label(model.home?.failed.spending ?? "", systemImage: "exclamationmark.triangle")
                            .textCase(nil)
                    }
                    .surfaceRows()
                }
                Section {
                    ForEach(s.rows) { row in
                        SpendingRowView(row: row) { set(row, $0) }
                            .listRowBackground(Color.surface.overlay(Color.accentColor.opacity(row.changed ? 0.12 : 0)))
                    }
                } footer: {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        Label(s.privacy, systemImage: "lock")
                        InfoButton(title: s.infoTitle, lines: s.info)
                    }
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .disabled(s.preview == nil)
                if s.preview != nil { manage(s) }
            } else if let failure {
                Text(failure).foregroundStyle(Color.inkSecondary)
            }
        }
        .canvasList()
        .navigationTitle(screen?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { draft = model.spendingEditorDraft(holding: draft) }
        .task(id: LoadKey(draft: draft?.revision, saved: model.spendingRevision,
                          evidence: model.spendingEvidenceRevision, failed: draft?.saveFailed)) {
            await load()
        }
        .onDisappear { if let draft { model.leaveSpending(draft) } }
        .sensoryFeedback(.selection, trigger: draft?.revision)
        .alert(actionFailure ?? "", isPresented: Binding(
            get: { actionFailure != nil }, set: { if !$0 { actionFailure = nil } }
        )) {}
        .confirmationDialog(conflict?.result.changes.joined(separator: "\n") ?? "",
                            isPresented: Binding(get: { conflict != nil }, set: { if !$0 { conflict = nil } }),
                            titleVisibility: .visible, presenting: conflict) { c in
            ForEach(c.result.choices) { choice in
                Button(choice.text, role: choice.policy == .cancel ? .cancel : nil) {
                    Task { await apply(c.keys, preview: c.result.preview, policy: choice.policy) }
                }
            }
        }
    }

    private func load() async {
        let current = model.spendingEditorDraft(holding: draft)
        if current !== draft { draft = current }
        do {
            screen = try await model.spendingScreen(current)
            basis = try? await model.spendingBasis(current)
            failure = nil
        } catch is CancellationError {
        } catch SpendFailure.conflict {
            // A restore or another save landed under edits still waiting:
            // the flush marks the draft failed, and Try again saves them.
            if !current.pending { draft = model.spendingEditorDraft(holding: nil) }
        } catch {
            failure = model.home?.failed.spending
        }
    }

    // Logged suggestions: how many, the month with all of them, the privacy
    // line, then up to three bars with their action, largest change first.
    private func suggestions(_ p: SpendingPreview) -> some View {
        Section {
            Text(p.privacy)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            let most = max(p.all.map(\.amount).max() ?? 1, 1)
            ForEach(expanded ? p.all : p.first) { s in
                SuggestionRow(suggestion: s, share: s.amount / most) {
                    Task { await apply([s.key], preview: p) }
                }
            }
            if !expanded, let more = p.showAll {
                Button(more) { expanded = true }
            }
            if p.bulk {
                Button(p.copy.useAll) { Task { await apply(p.all.map(\.key), preview: p) } }
                    .buttonStyle(AccentButtonStyle())
                    .frame(maxWidth: .infinity)
                    .listRowSeparator(.hidden)
            }
        } header: {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline) {
                    Text(p.heading).font(.headline)
                    Spacer(minLength: 8)
                    if let all = p.withAll { Text(all).font(.subheadline) }
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(p.heading).font(.headline)
                    if let all = p.withAll { Text(all).font(.subheadline) }
                }
            }
            .foregroundStyle(Color.primary)
            .textCase(nil)
            .accessibilityElement(children: .combine)
        }
        .surfaceRows()
    }

    // Back to typical and clearing the log stay apart; only clearing asks first.
    private func manage(_ s: MySpending) -> some View {
        Section {
            if let reset = s.reset, let draft {
                Button(reset) { model.resetSpending(draft) }
            }
            if let copy = s.preview?.copy {
                Button(copy.clear, role: .destructive) { confirmingClear = true }
                    .confirmationDialog(copy.clear, isPresented: $confirmingClear, titleVisibility: .visible) {
                        Button(copy.clear, role: .destructive) {
                            Task {
                                do {
                                    try await model.clearLoggedTotals()
                                } catch {
                                    actionFailure = model.home?.failed.clear
                                }
                            }
                        }
                    } message: {
                        Text(copy.clearDetail)
                    }
            }
        } header: {
            if let copy = s.preview?.copy { Text(copy.manage) }
        }
        .surfaceRows()
    }

    // Only rows that differ from the typical month are kept, so the rest
    // follow it when it changes.
    private func set(_ row: MySpending.Row, _ value: Double) {
        guard screen?.preview != nil, let draft else { return }
        var next = draft.amounts
        next[row.key] = value == row.typical ? nil : value
        model.editSpending(draft, amounts: next)
    }

    private func apply(_ keys: [String], preview p: SpendingPreview, policy: SpendingApplication.Policy? = nil) async {
        guard let draft else { return }
        do {
            let result = try await model.applyLogged(draft, preview: p, selected: keys, expanded: expanded, policy: policy)
            switch result.status {
            case .review:
                expanded = true
                await load()
            case .conflict: conflict = Conflict(keys: keys, result: result)
            case .applied:
                await load()
                if let s = screen { AccessibilityNotification.Announcement("\(s.total)\(s.per)").post() }
            case .canceled, .unchanged: break
            }
        } catch is CancellationError {
        } catch {
            actionFailure = model.home?.failed.suggestion
            await load()
        }
    }
}

// A suggestion: the line, a bar for its size and the one tap that uses it.
// The label keeps its width so a word is never split; from XXXL up the bar
// goes and the label sits above the button, as the amount rows do.
private struct SuggestionRow: View {
    let suggestion: SpendingPreview.Suggestion
    let share: Double
    let use: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size >= .xxxLarge {
                VStack(alignment: .leading, spacing: 8) {
                    Text(suggestion.label)
                    button
                }
            } else {
                HStack(spacing: 12) {
                    Text(suggestion.label)
                        .fixedSize()
                        .layoutPriority(1)
                    bar
                    button
                }
            }
        }
        .padding(.vertical, 2)
    }

    private var bar: some View {
        GeometryReader { g in
            Capsule()
                .fill(Color.accentColor)
                .frame(width: max(8, g.size.width * min(share, 1)), height: 8)
                .frame(maxHeight: .infinity, alignment: .center)
        }
        .frame(height: 8)
        .accessibilityHidden(true)
    }

    private var button: some View {
        Button(suggestion.action, action: use)
            .font(.subheadline.weight(.semibold))
            .fixedSize()
            .buttonStyle(.borderless)
            .padding(.horizontal, 12)
            .frame(minHeight: 44)
            .background(.fill.tertiary, in: Capsule())
            .accessibilityLabel("\(suggestion.action), \(suggestion.label)")
    }
}

// The month's total, and whose amounts they are.
private struct SpendingTotal: View {
    let screen: MySpending

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                figure
                Spacer(minLength: 8)
                tag
            }
            VStack(alignment: .leading, spacing: 6) {
                figure
                tag
            }
        }
        .accessibilityElement(children: .combine)
        .padding(.vertical, 4)
    }

    private var figure: some View {
        HStack(alignment: .firstTextBaseline, spacing: 4) {
            Text(screen.total)
                .font(.figure(.largeTitle))
            Text(screen.per)
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
        }
    }

    private var tag: some View {
        Text(screen.tag)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(screen.reset == nil ? AnyShapeStyle(Color.inkSecondary) : AnyShapeStyle(.tint))
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .pill(AnyShapeStyle(.fill.tertiary), padding: 4)
    }
}

// A row: its label, its amount as a chip that opens a menu of amounts, and
// a stepper. From XXXL up the label sits above the controls, so a long one
// isn't cut inside a word.
private struct SpendingRowView: View {
    let row: MySpending.Row
    let set: (Double) -> Void
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size >= .xxxLarge {
                VStack(alignment: .leading, spacing: 8) {
                    Text(row.label)
                    HStack(spacing: 12) {
                        amount
                        Spacer(minLength: 0)
                        stepper
                    }
                }
            } else {
                HStack(spacing: 10) {
                    Text(row.label)
                    Spacer(minLength: 8)
                    amount
                    stepper
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .contain)
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: if let up = row.up { set(up) }
            case .decrement: if let down = row.down { set(down) }
            @unknown default: break
            }
        }
    }

    private var amount: some View {
        SwiftUI.Menu {
            ForEach(row.choices) { c in
                Toggle(c.label, isOn: Binding(get: { c.on }, set: { if $0 { set(c.value) } }))
            }
        } label: {
            ChipLabel(label: row.value, on: row.changed, menu: true)
        }
        .buttonStyle(.plain)
        .fixedSize()
        // A menu keeps its label's old width for a while after the text
        // changes; a new menu for each amount sizes to it at once.
        .id(row.value)
        .accessibilityLabel(row.label)
        .accessibilityValue(row.value)
        .accessibilityInputLabels([row.value, row.label])
    }

    private var stepper: some View {
        HStack(spacing: 0) {
            step("minus", "Less", row.down)
            Divider().frame(height: 20)
            step("plus", "More", row.up)
        }
        .background(.fill.tertiary, in: Capsule())
        .fixedSize()
    }

    private func step(_ symbol: String, _ label: String, _ to: Double?) -> some View {
        Button {
            if let to { set(to) }
        } label: {
            Image(systemName: symbol)
                .font(.subheadline.weight(.semibold))
                .padding(.horizontal, 6)
                .frame(minWidth: 44, minHeight: 34)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .disabled(to == nil)
        .accessibilityLabel("\(label), \(row.label)")
    }
}
