import SwiftUI

// At a store: type a store or a kind of place, get the card to use.
struct StoreTab: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.storePath) {
            EngineGate {
                StoreSearch()
            }
            .navigationTitle("At a store")
            .earnrateDestinations()
        }
    }
}

private struct StoreSearch: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var searching = false
    @State private var suggestions: [Suggestion] = []
    // The text `suggestions` are for. Until they catch up with the field,
    // the old rows stay drawn but take no taps.
    @State private var suggestedFor = ""
    @State private var pending: String?

    var body: some View {
        // The matches are the list's own rows, not searchSuggestions, whose
        // list iOS draws on its plain white background.
        StartList(suggestions: query.isEmpty ? nil : suggestions, current: suggestedFor == query) { open($0) }
            .searchHintColor(model.home?.searchPrompt ?? "")
            .searchable(text: $query, isPresented: $searching, placement: .navigationBarDrawer(displayMode: .always), prompt: model.home?.searchPrompt ?? "")
            .autocorrectionDisabled()
            #if DEBUG
            .onAppear {
                if let screen = UserDefaults.standard.string(forKey: "EarnrateOpen"),
                   screen.hasPrefix("store:"),
                   let terms = model.screenshotDetail {
                    query = terms
                }
            }
            #endif
            .onSubmit(of: .search) { submit() }
            .task(id: query) {
                let found = await model.suggest(query, deals: true)
                guard !Task.isCancelled else { return }
                suggestions = found
                suggestedFor = query
            }
            .onChange(of: searching) {
                guard !searching, let asked = pending else { return }
                pending = nil
                query = ""
                Task {
                    try? await Task.sleep(for: .milliseconds(600))
                    model.storePath.append(.answer(asked))
                }
            }
            .onChange(of: model.searchingStore) {
                guard model.searchingStore else { return }
                model.searchingStore = false
                searching = true
            }
    }

    // Closing the search after a suggestion's tap also submits the typed
    // text, so a submit counts only while the search is still open.
    private func submit() {
        guard searching, pending == nil else { return }
        open(query, typed: true)
    }

    // The search closes before the answer is pushed: pushed from an open
    // search, the answer's title stayed blank.
    private func open(_ asked: String, typed: Bool = false) {
        let trimmed = asked.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        // Recent searches are backed up, and deals never are.
        if typed || !suggestions.contains(where: { $0.deal == true && $0.query == trimmed }) { model.remember(trimmed) }
        if searching {
            pending = trimmed
            searching = false
        } else {
            model.storePath.append(.answer(trimmed))
        }
    }
}

struct SuggestionRows: View {
    let suggestions: [Suggestion]
    let open: (String) -> Void

    private static let symbols: [Suggestion.Kind: String] = [.store: "storefront", .place: "tag", .search: "magnifyingglass"]
    private static let hints: [Suggestion.Kind: String] = [.store: "Store", .place: "Kind of place"]

    var body: some View {
        ForEach(suggestions, id: \.self) { suggestion in
            Button {
                open(suggestion.query)
            } label: {
                SearchRow(text: suggestion.label, symbol: Self.symbols[suggestion.kind] ?? "tag")
            }
            .foregroundStyle(.primary)
            .accessibilityHint(Self.hints[suggestion.kind] ?? "")
        }
    }
}

// Before anything's typed: the add-cards card for someone with none,
// recent searches and the everyday purchases.
private struct StartList: View {
    @Environment(AppModel.self) private var model
    // While something is typed: its matches, in place of the start list.
    let suggestions: [Suggestion]?
    let current: Bool
    let open: (String) -> Void

    var body: some View {
        List {
            if let suggestions {
                Section {
                    SuggestionRows(suggestions: suggestions, open: open)
                        .allowsHitTesting(current)
                }
                .surfaceRows()
            } else {
                start
            }
        }
        .cardBackdrop([])
        .animation(.default, value: model.showsNudge)
    }

    private var recentTitle: some View {
        Text("Recent")
            .foregroundStyle(Color.inkSecondary)
            .fixedSize()
    }

    private var clearRecents: some View {
        Button("Clear") { model.forgetRecents() }
            .font(.subheadline)
            .textCase(nil)
            .buttonStyle(PlateButtonStyle())
            .fixedSize()
    }

    @ViewBuilder
    private var start: some View {
        if let here = model.home?.here {
            Section {
                RowLink(value: Route.here) {
                    HStack(spacing: 10) {
                        FeatureBadge(feature: .cardForHere)
                        Text(here.button).fontWeight(.semibold)
                    }
                }
            }
            .surfaceRows()
        }
        if model.showsNudge, let nudge = model.home?.nudge {
            Section {
                NudgeCard(nudge: nudge)
            }
            .surfaceRows()
        }
        if !model.recents.isEmpty {
            Section {
                ForEach(model.recents, id: \.self) { recent in
                    Button {
                        open(recent)
                    } label: {
                        SearchRow(text: recent, symbol: "clock.arrow.circlepath")
                    }
                    .foregroundStyle(.primary)
                    .swipeActions {
                        Button("Remove", systemImage: "trash", role: .destructive) {
                            model.forget(recent)
                        }
                    }
                }
            } header: {
                // Side by side while both fit whole, else Clear under it.
                ViewThatFits(in: .horizontal) {
                    HStack {
                        recentTitle
                        Spacer()
                        clearRecents
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        recentTitle
                        clearRecents
                    }
                }
            }
            .surfaceRows()
        }
        Section {
            ForEach(model.home?.everyday ?? [], id: \.self) { item in
                Button {
                    open(item.query)
                } label: {
                    SearchRow(text: item.label, symbol: "magnifyingglass")
                }
                .foregroundStyle(.primary)
            }
        } header: {
            Text("Everyday")
                .foregroundStyle(Color.inkSecondary)
        } footer: {
            if let note = model.home?.startNote, model.walletLoaded, !model.hasCards, !model.showsNudge {
                Text(note.every)
                    .foregroundStyle(Color.inkSecondary)
                    .endsList()
            }
        }
        .surfaceRows()
    }
}

// "Add your cards for answers from your own wallet", until there's a card
// or it's closed.
private struct NudgeCard: View {
    @Environment(AppModel.self) private var model
    let nudge: Home.Nudge

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: "wallet.pass.fill")
                .font(.title2)
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 10) {
                Text(nudge.text)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
                Button(nudge.button) { model.addingCards = true }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
            }
            Spacer(minLength: 0)
            Button {
                model.dismissNudge()
            } label: {
                Image(systemName: "xmark")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.inkSecondary)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close")
        }
        .padding(.vertical, 4)
    }
}

struct SearchRow: View {
    let text: String
    let symbol: String

    var body: some View {
        Label {
            Text(text)
        } icon: {
            Image(systemName: symbol).foregroundStyle(Color.inkSecondary)
        }
    }
}
