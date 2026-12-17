import SwiftUI

struct WhoPaysScreenText: Decodable {
    let title: String
    let done: String
    let search: String
    let quick: [String]
    let amountAsk: Answer.AmountAsk
    let every: String
}

// Who pays?: one purchase, this phone's cards against another person's.
// Tap a quick purchase or search one, add an amount if you like; the result
// follows what's shown now and an older answer is never put over a newer
// ask. Both sides are read-only here: nothing is recorded or saved.
struct WhoPaysView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let guest: WhoPaysGuest
    @State private var text: WhoPaysScreenText?
    @State private var typed = ""
    @State private var query = ""
    @State private var amount: Double?
    @State private var result: WhoPaysComparison?
    @State private var failure: String?
    @State private var attempt = 0
    @FocusState private var searching: Bool

    private struct Ask: Equatable {
        let query: String
        let amount: Double?
        let attempt: Int
    }

    var body: some View {
        NavigationStack {
            List {
                if let text {
                    Section {
                        searchField(text)
                        chips(text)
                    }
                    .surfaceRows()
                    if let result {
                        WhoPaysResult(comparison: result, every: text.every)
                    } else if let failure {
                        Section {
                            Label(model.home?.failed.compare ?? "", systemImage: "exclamationmark.triangle")
                            Text(failure).font(.footnote).foregroundStyle(Color.inkSecondary)
                            Button(model.home?.failed.retry ?? "") { attempt += 1 }
                        }
                        .surfaceRows()
                    } else if !query.isEmpty {
                        ProgressView().frame(maxWidth: .infinity)
                            .listRowBackground(Color.clear)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.canvas)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(text?.title ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(text?.done ?? "") { dismiss() }
                }
            }
        }
        .task {
            text = try? await model.whoPaysScreen()
            if let start = guest.query, query.isEmpty {
                typed = start
                query = start
            }
            if amount == nil { amount = guest.amount }
        }
        .task(id: Ask(query: query, amount: amount, attempt: attempt)) {
            await compare()
        }
    }

    private func compare() async {
        let asked = query.trimmingCharacters(in: .whitespaces)
        guard !asked.isEmpty else {
            result = nil
            failure = nil
            return
        }
        result = nil
        failure = nil
        do {
            let answer = try await model.whoPays(query: asked, amount: amount, guest: guest)
            guard !Task.isCancelled else { return }
            result = answer
            if let view = answer.view {
                AccessibilityNotification.Announcement([view.headline, view.difference].compactMap { $0 }.joined(separator: ", ")).post()
            }
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled else { return }
            failure = error.localizedDescription
        }
    }

    private func searchField(_ text: WhoPaysScreenText) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Color.inkSecondary)
                .accessibilityHidden(true)
            TextField(text.search, text: $typed)
                .focused($searching)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .onSubmit { query = typed }
        }
    }

    private func chips(_ text: WhoPaysScreenText) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                quick(text)
                Spacer(minLength: 0)
                amountChip(text)
            }
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) { quick(text) }
                amountChip(text)
            }
            VStack(alignment: .leading, spacing: 8) {
                quick(text)
                amountChip(text)
            }
        }
    }

    @ViewBuilder
    private func quick(_ text: WhoPaysScreenText) -> some View {
        ForEach(text.quick, id: \.self) { label in
            Button {
                searching = false
                typed = label
                query = label
            } label: {
                ChipLabel(label: label, on: query == label, menu: false)
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(query == label ? .isSelected : [])
        }
    }

    private func amountChip(_ text: WhoPaysScreenText) -> some View {
        AmountChip(shown: amount.map { $0.formatted(.currency(code: "USD").precision(.fractionLength(0...2))) },
                   ask: text.amountAsk,
                   amount: Binding(get: { amount }, set: { amount = ($0 ?? 0) > 0 ? $0 : nil }))
    }
}
