import SwiftUI

// One credit's terms and setup, and its answer: what the person did, a
// skip, or Decide later, which writes nothing. A preview shows the terms
// only.
struct DayOneCreditSheet: View {
    @Environment(\.dismiss) private var dismiss
    let credit: DayOneCredit
    let card: String
    let preview: Bool
    // Saves "use", "skip" or "clear"; nil once saved, else why not.
    let answer: (String) async -> String?

    @State private var failure: String?
    @State private var saving = false
    @AccessibilityFocusState private var failureFocused: Bool

    var body: some View {
        NavigationStack {
            List {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(credit.amount).font(.largeTitle.bold())
                        Text(credit.name).font(.title3.bold())
                        Text(credit.term).foregroundStyle(Color.inkSecondary)
                        if let yearly = credit.yearly {
                            Text(yearly).foregroundStyle(Color.inkSecondary)
                        }
                        if let state = credit.state {
                            Text(state)
                                .font(.subheadline.weight(.semibold))
                                .foregroundStyle(.tint)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, 4)
                    .accessibilityElement(children: .combine)
                }
                .surfaceRows()

                if let setup = credit.setup {
                    Section {
                        Text(setup).font(.headline)
                    }
                    .surfaceRows()
                }

                if !credit.lines.isEmpty {
                    Section {
                        ForEach(credit.lines, id: \.self) { line in
                            Text(line)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .surfaceRows()
                }

                if !preview {
                    Section {
                        VStack(spacing: 12) {
                            Button {
                                Task { await save("use") }
                            } label: {
                                Text(credit.yes).frame(maxWidth: .infinity)
                            }
                            .buttonStyle(AccentButtonStyle())
                            if credit.answer != .skipped {
                                Button {
                                    Task { await save("skip") }
                                } label: {
                                    Text(credit.no).frame(maxWidth: .infinity)
                                }
                                .buttonStyle(PlateButtonStyle())
                            }
                            if let undo = credit.undo {
                                Button(undo) { Task { await save("clear") } }
                                    .font(.subheadline.weight(.semibold))
                                    .frame(minHeight: 44)
                            } else {
                                Button(credit.later) { dismiss() }
                                    .font(.subheadline.weight(.semibold))
                                    .frame(minHeight: 44)
                            }
                            if let failure {
                                Text(failure)
                                    .font(.footnote)
                                    .foregroundStyle(Color.destructive)
                                    .accessibilityFocused($failureFocused)
                            }
                        }
                        .disabled(saving)
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                    } footer: {
                        Text(credit.told)
                            .foregroundStyle(Color.inkSecondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                    }
                }
            }
            .canvasList()
            .navigationTitle(card)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .presentationDetents([.large])
    }

    private func save(_ choice: String) async {
        saving = true
        defer { saving = false }
        if let error = await answer(choice) {
            failure = error
            failureFocused = true
            UIAccessibility.post(notification: .announcement, argument: error)
        } else {
            dismiss()
        }
    }
}
