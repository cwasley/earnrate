import SwiftUI

// All cards: every card earnrate knows by issuer, as the site's /cards/ lists
// them, narrowed the way its box narrows them; and each card's bonus rule.
struct CardsTab: View {
    static let title = "All cards"

    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $model.cardsPath) {
            EngineGate {
                CardsList()
            }
            .navigationTitle(Self.title)
            .earnrateDestinations()
        }
    }
}

private struct CardsList: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var index: CardIndex?
    // The text `index` was found for: until it catches up with the field,
    // the old rows take no taps.
    @State private var indexFor = ""
    @State private var failure: String?
    @State private var attempt = 0

    private struct Key: Equatable {
        let query: String
        let revision: Int
        let attempt: Int
    }

    var body: some View {
        List {
            if let index {
                if query.isEmpty {
                    Section {
                        RowLink(value: Route.bonusRules) {
                            LinkRow(title: index.rules.title, text: index.rules.text)
                        }
                        .offerAnchor(.news, current: model.tab == .cards && model.cardsPath.isEmpty)
                    }
                    .surfaceRows()
                    if model.showsNotificationOffer(.news) {
                        Section {
                            NotificationOfferRow(placement: .news)
                        }
                        .surfaceRows()
                    }
                }
                ForEach(index.groups) { group in
                    Section {
                        ForEach(group.cards) { card in
                            RowLink(value: Route.card(card.id)) {
                                IndexRow(card: card, held: model.home?.held ?? "")
                            }
                        }
                    } header: {
                        if !group.title.isEmpty {
                            Text(group.title).foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .surfaceRows()
                    .sectionIndexLabel(query.isEmpty && !group.index.isEmpty ? group.index : nil)
                    .allowsHitTesting(indexFor == query)
                }
                if query.isEmpty {
                    Section {
                    } footer: {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(index.lead)
                            Text(index.art)
                        }
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                        .endsList()
                    }
                }
            }
        }
        .cardBackdrop([])
        .listSectionIndexVisibility(query.isEmpty ? .visible : .hidden)
        .overlay {
            if let failure {
                LoadFailed(title: model.home?.failed.cards ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else if let index, index.groups.isEmpty {
                ContentUnavailableView(index.none, systemImage: "magnifyingglass")
            }
        }
        .searchHintColor(index?.searchPrompt ?? "")
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: index?.searchPrompt ?? "")
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .task(id: Key(query: query, revision: model.revision, attempt: attempt)) {
            do {
                index = try await model.cardIndex(matching: query)
                indexFor = query
                failure = nil
            } catch {
                guard !Task.isCancelled else { return }
                index = nil
                failure = error.localizedDescription
            }
        }
    }
}

private struct IndexRow: View {
    let card: CardRow
    let held: String

    var body: some View {
        HStack(spacing: 12) {
            CardListRow(card: card)
            if card.held {
                Spacer(minLength: 4)
                Text(held)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.tint)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// /bonus-rules: whether each card's sign-up bonus can be earned again, quoted
// from its issuer, and for cards the person holds or had, what that means.
struct BonusRulesView: View {
    @Environment(AppModel.self) private var model
    @State private var query = ""
    @State private var rules: BonusRules?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var refusal: String?

    private struct Key: Equatable {
        let query: String
        let revision: Int
        let attempt: Int
    }

    var body: some View {
        List {
            if let rules {
                if query.isEmpty {
                    Section {
                        RowLink(value: Route.pastCards) {
                            Text(rules.had.link + rules.had.rest)
                                .font(.subheadline)
                        }
                    } footer: {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(rules.lead, id: \.self) { Text($0) }
                        }
                        .foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                }
                ForEach(rules.groups) { group in
                    Section {
                        ForEach(group.rows) { row in
                            RowLink(value: Route.card(row.card.id)) {
                                RuleRow(row: row)
                            }
                            if let ask = row.ask {
                                AskField(ask: ask, refusal: $refusal)
                            }
                        }
                    } header: {
                        Text(group.title).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                }
            }
        }
        .cardBackdrop([])
        .overlay {
            if let failure {
                LoadFailed(title: model.home?.failed.bonusRules ?? "", message: failure) {
                    self.failure = nil
                    attempt += 1
                }
            } else if let rules, rules.groups.isEmpty {
                ContentUnavailableView(rules.none, systemImage: "magnifyingglass")
            }
        }
        .navigationTitle(rules?.title ?? "")
        .navigationBarTitleDisplayMode(.large)
        .searchHintColor(rules?.searchPrompt ?? "")
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .automatic), prompt: rules?.searchPrompt ?? "")
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .task(id: Key(query: query, revision: model.revision, attempt: attempt)) {
            do {
                rules = try await model.bonusRules(matching: query)
                failure = nil
            } catch {
                guard !Task.isCancelled else { return }
                rules = nil
                failure = error.localizedDescription
            }
        }
        .refusalAlert($refusal)
    }
}

private struct RuleRow: View {
    let row: BonusRules.Row

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 10) {
                CardArtView(art: row.card.art, width: 36)
                WholeWords(row.card.shortName, narrow: row.card.narrowName)
                    .font(.body.weight(.semibold))
            }
            Text("\(Text(row.label).fontWeight(.semibold)). \(row.detail)")
                .font(.subheadline)
            if let quote = row.quote {
                Text("“\(quote)”")
                    .font(.footnote)
                    .italic()
                    .foregroundStyle(Color.inkSecondary)
            }
            if let yours = row.yours {
                Text(yours)
                    .font(.footnote)
                    .foregroundStyle(Color.caution)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}
