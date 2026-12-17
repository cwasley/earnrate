import SwiftUI

// Picks cards for one side of a Who pays? sheet by hand: theirs when there's
// no link, or yours for this purchase only. A tap marks a card; Done hands
// the list back and Cancel leaves it as it was. Nothing is added to My
// wallet or saved.
struct WhoPaysPicker: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let title: String
    let words: WhoPaysScreenText.Picker
    let start: [String]
    let done: ([String]) -> Void
    @State private var picked: [String] = []
    @State private var query = ""
    @State private var groups: CardGroups?
    @State private var failure: String?

    var body: some View {
        NavigationStack {
            List {
                if let groups {
                    let rows = groups.quick + groups.groups.flatMap(\.cards)
                    let shown = rows.reduce(into: [CardRow]()) { list, card in
                        if !list.contains(where: { $0.id == card.id }) { list.append(card) }
                    }
                    ForEach(shown) { card in
                        Button {
                            toggle(card.id)
                        } label: {
                            HStack(spacing: 12) {
                                CardListRow(card: card)
                                Spacer(minLength: 8)
                                if picked.contains(card.id) {
                                    Image(systemName: "checkmark")
                                        .font(.body.weight(.semibold))
                                        .foregroundStyle(.tint)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(picked.contains(card.id) ? .isSelected : [])
                    }
                    .surfaceRows()
                } else if let failure {
                    Text(failure).foregroundStyle(Color.inkSecondary)
                }
            }
            .scrollContentBackground(.hidden)
            .background(Color.canvas)
            .searchHintColor(words.search)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: words.search)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(words.cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(words.done) {
                        done(picked)
                        dismiss()
                    }
                }
                if !picked.isEmpty {
                    ToolbarItem(placement: .bottomBar) {
                        Button(words.clear, role: .destructive) { picked = [] }
                    }
                }
            }
        }
        .onAppear { picked = start }
        .task(id: query) {
            do {
                let next = try await model.cards(matching: query)
                guard !Task.isCancelled else { return }
                groups = next
                failure = nil
            } catch is CancellationError {
            } catch {
                failure = model.home?.failed.cards
            }
        }
    }

    private func toggle(_ id: String) {
        if let i = picked.firstIndex(of: id) { picked.remove(at: i) } else { picked.append(id) }
    }
}
