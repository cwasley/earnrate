import SwiftUI

// What the person spends a month on each line of the typical month, set with
// taps: an amount menu and a stepper on each row. The amounts go to the
// model a moment after the last tap, and when the screen closes, so a run
// of taps works the slow answers out once.
struct MySpendingView: View {
    @Environment(AppModel.self) private var model
    @State private var draft: [String: Double]?
    @State private var screen: MySpending?
    @State private var failure: String?

    var body: some View {
        Form {
            if let s = screen {
                Section {
                    SpendingTotal(screen: s)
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
                if let reset = s.reset {
                    Section {
                        Button(reset) { draft = [:] }
                    }
                    .surfaceRows()
                }
            } else if let failure {
                Text(failure).foregroundStyle(Color.inkSecondary)
            }
        }
        .canvasList()
        .navigationTitle(screen?.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { if draft == nil { draft = model.spending } }
        .task(id: draft) {
            guard let draft else { return }
            do {
                screen = try await model.mySpending(draft)
                failure = nil
            } catch {
                failure = error.localizedDescription
            }
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled else { return }
            model.setSpending(draft)
        }
        .onDisappear { if let draft { model.setSpending(draft) } }
        .sensoryFeedback(.selection, trigger: draft)
    }

    // Only rows that differ from the typical month are kept, so the rest
    // follow it when it changes.
    private func set(_ row: MySpending.Row, _ value: Double) {
        var next = draft ?? [:]
        next[row.key] = value == row.typical ? nil : value
        draft = next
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
