import AppIntents
import CoreSpotlight
import SwiftUI

// Siri, Shortcuts and Spotlight. "Which card at Costco in earnrate" runs in
// the app's own process without opening it: the engine answers on the
// phone, and Siri says the engine's sentence over a snippet of the pick.

// A store or a kind of purchase, as the store search knows it: its id is
// the words searched for ("Whole Foods Market", "Groceries").
struct StoreEntity: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Store")
    static let defaultQuery = StoreQuery()

    let id: String
    var synonyms: [String] = []

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(id)", synonyms: synonyms.map { "\($0)" })
    }
}

struct StoreQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [StoreEntity] {
        identifiers.map { StoreEntity(id: $0) }
    }

    // The store search's matches, and what was said when it matches none,
    // so a store earnrate doesn't know still gets its base-rate answer.
    func entities(matching string: String) async throws -> [StoreEntity] {
        let asked = string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !asked.isEmpty else { return [] }
        let found = await AppModel.shared.suggest(asked).map { StoreEntity(id: $0.text) }
        let named = found.contains { $0.id.caseInsensitiveCompare(asked) == .orderedSame }
        return named ? found : found + [StoreEntity(id: asked)]
    }

    func suggestedEntities() async throws -> [StoreEntity] {
        await AppModel.shared.suggestedStores()
    }
}

// Stores only: a kind of purchase never has a deal.
struct DealStoreQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [StoreEntity] {
        try await StoreQuery().entities(for: identifiers)
    }

    func entities(matching string: String) async throws -> [StoreEntity] {
        let asked = string.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !asked.isEmpty else { return [] }
        let found = await AppModel.shared.suggest(asked)
        let stores = found.filter { $0.kind != .place }.map { StoreEntity(id: $0.text) }
        // "Groceries" matches only kinds of purchase, so it isn't a store.
        let known = stores.isEmpty ? !found.isEmpty : stores.contains { $0.id.caseInsensitiveCompare(asked) == .orderedSame }
        return known ? stores : stores + [StoreEntity(id: asked)]
    }

    func suggestedEntities() async throws -> [StoreEntity] {
        await AppModel.shared.suggestedStores(only: true)
    }
}

// A card in My wallet, for Spotlight.
struct CardEntity: AppEntity, IndexedEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Card")
    static let defaultQuery = CardQuery()

    let id: String
    var name: String
    var issuer: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(issuer)")
    }
}

struct CardQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [CardEntity] {
        let held = await AppModel.shared.walletCards
        return identifiers.map { id in
            let row = held.first { $0.id == id }
            return CardEntity(id: id, name: row?.shortName ?? id, issuer: row?.issuer ?? "")
        }
    }

    func suggestedEntities() async throws -> [CardEntity] {
        await AppModel.shared.walletCards.map { CardEntity(id: $0.id, name: $0.shortName, issuer: $0.issuer) }
    }
}

struct WhichCardIntent: AppIntent {
    static let title: LocalizedStringResource = "Which Card at a Store"
    static let description = IntentDescription("Finds the card that earns the most at a store or on a kind of purchase. It picks from your cards, or from every card until you add yours.")
    static let supportedModes: IntentModes = .background
    // The wallet is saved with complete file protection, readable only
    // while the phone is unlocked.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Store", requestValueDialog: "Which store?")
    var store: StoreEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Which card at \(\.$store)")
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView {
        let brief = try await AppModel.shared.brief(store.id)
        await AppModel.shared.remember(store.id)
        return .result(value: brief.spoken, dialog: IntentDialog(stringLiteral: brief.spoken), view: BriefSnippet(brief: brief).modifier(SystemAppearance()))
    }
}

// The store picker offers no store from a saved deal: one picked there is
// kept in the person's shortcut, outside the deals file. A store said or
// typed is matched as given, so any store with a deal still works.
struct DealsAtStoreIntent: AppIntent {
    static let title: LocalizedStringResource = "Deals at a Store"
    static let description = IntentDescription("Finds the deals you saved from your banks for a store, which card each is on and whether it's added.")
    static let supportedModes: IntentModes = .background
    // The deals file is readable only while the phone is unlocked.
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

    @Parameter(title: "Store", requestValueDialog: "Which store?", query: DealStoreQuery())
    var store: StoreEntity

    static var parameterSummary: some ParameterSummary {
        Summary("Deals at \(\.$store)")
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog & ShowsSnippetView {
        let deals: SpokenDeals
        do {
            deals = try await AppModel.shared.dealsAtStore(store.id)
        } catch {
            throw error as? DealsFailure ?? .failed
        }
        return .result(value: deals.say, dialog: IntentDialog(stringLiteral: deals.say), view: DealsSnippet(deals: deals).modifier(SystemAppearance()))
    }
}

// Thrown, not returned: a shortcut stops with these words, and none of them
// can pass for a store with no deals.
extension DealsFailure: CustomLocalizedStringResourceConvertible {
    nonisolated var localizedStringResource: LocalizedStringResource {
        switch self {
        case .off: "Deals isn't on."
        case .locked: "Unlock your iPhone to check your deals."
        case .unreadable: "earnrate can't read your saved deals."
        case .failed: "earnrate couldn't check your deals. Try again."
        }
    }
}

// Shortcuts and Siri hand the snippet light in dark mode until the phone's
// appearance changes after they start; their dark is always right. The app's
// own trait covers the rest, though it can lag while the app is suspended.
nonisolated private struct SystemAppearance: ViewModifier {
    @Environment(\.colorScheme) private var given

    func body(content: Content) -> some View {
        let own: ColorScheme = UITraitCollection.current.userInterfaceStyle == .dark ? .dark : .light
        content.environment(\.colorScheme, given == .dark ? .dark : own)
    }
}

// For Shortcuts' Transaction automation ("When I tap a card in Wallet"),
// which hands over the store, the amount and the card's name in Apple
// Wallet. iOS doesn't let an app make that automation, so the person adds
// this action to it (Settings → Log Apple Pay purchases walks through it).
// Every parameter is optional: a required one Wallet left empty would stop
// an automation set to run immediately and ask. App Store processing refuses
// a build whose intent metadata says "Apple" (tests/ios-intents.test.ts).
struct LogPurchaseIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a Purchase"
    static let description = IntentDescription("Logs a purchase toward the card's bonus limits, welcome bonus and credits in earnrate. Add it to a Wallet automation in Shortcuts (Transaction before iOS 27) and set each field from the transaction.")
    static let supportedModes: IntentModes = .background
    // Runs while the phone is locked; the purchase waits there until it's
    // unlocked, when the wallet can be read (ApplePayLog).
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Store")
    var merchant: String?

    @Parameter(title: "Amount")
    var amount: Double?

    @Parameter(title: "Card")
    var card: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Log \(\.$amount) at \(\.$merchant) on \(\.$card)")
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> {
        let said = await ApplePayLog.shared.receive(merchant: merchant, amount: amount, card: card)
        return .result(value: said)
    }
}

struct OpenStoreIntent: OpenIntent {
    static let title: LocalizedStringResource = "Open a Store's Answer"

    @Parameter(title: "Store")
    var target: StoreEntity

    func perform() async throws -> some IntentResult {
        await AppModel.shared.go(.link(.answer(target.id)))
        return .result()
    }
}

struct OpenCardIntent: OpenIntent {
    static let title: LocalizedStringResource = "Open a Card"

    @Parameter(title: "Card")
    var target: CardEntity

    func perform() async throws -> some IntentResult {
        await AppModel.shared.go(.card(target.id))
        return .result()
    }
}

struct StartShoppingIntent: AppIntent {
    static let title: LocalizedStringResource = "Start Shopping"
    static let description = IntentDescription("Opens earnrate and starts shopping for the length you used last. Your Lock Screen shows your card at each store.")
    static let supportedModes: IntentModes = .foreground

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let said = await ShoppingShortcut.start()
        return .result(dialog: IntentDialog(stringLiteral: said))
    }
}

struct EndShoppingIntent: AppIntent {
    static let title: LocalizedStringResource = "End Shopping"
    static let description = IntentDescription("Opens earnrate and ends shopping.")
    static let supportedModes: IntentModes = .foreground

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let said = await ShoppingShortcut.end()
        return .result(dialog: IntentDialog(stringLiteral: said))
    }
}

// Card for here, for CardForHereIntent (Shared/), however it was run.
enum HereOpener {
    static func open() {
        AppModel.shared.go(.here)
    }
}

struct EarnrateShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: WhichCardIntent(),
            phrases: [
                "Which card at \(\.$store) in \(.applicationName)",
                "Which card for \(\.$store) in \(.applicationName)",
                "Best card at \(\.$store) in \(.applicationName)",
                "Best credit card at \(\.$store) in \(.applicationName)",
                "Which credit card at \(\.$store) in \(.applicationName)",
                "What's the best card at \(\.$store) in \(.applicationName)",
                "What's the best credit card at \(\.$store) in \(.applicationName)",
                "What card should I use at \(\.$store) in \(.applicationName)",
                "What's the best credit card at \(\.$store) using \(.applicationName)",
                "Which card at \(\.$store) using \(.applicationName)",
                "Ask \(.applicationName) which card to use at \(\.$store)",
                "Which card should I use in \(.applicationName)",
                "Ask \(.applicationName) which card to use",
            ],
            shortTitle: "Which Card",
            systemImageName: "creditcard"
        )
        AppShortcut(
            intent: CardForHereIntent(),
            phrases: [
                "Which card here in \(.applicationName)",
                "Card for here in \(.applicationName)",
            ],
            shortTitle: "Card for here",
            systemImageName: "location.fill"
        )
        AppShortcut(
            intent: StartShoppingIntent(),
            phrases: [
                "Start shopping in \(.applicationName)",
                "Start shopping with \(.applicationName)",
            ],
            shortTitle: "Start shopping",
            systemImageName: "bag"
        )
        AppShortcut(
            intent: EndShoppingIntent(),
            phrases: [
                "End shopping in \(.applicationName)",
                "Stop shopping in \(.applicationName)",
            ],
            shortTitle: "End shopping",
            systemImageName: "bag.badge.minus"
        )
        AppShortcut(
            intent: DealsAtStoreIntent(),
            phrases: [
                "Any deals at \(\.$store) in \(.applicationName)",
                "Deals at \(\.$store) in \(.applicationName)",
                "Any deals in \(.applicationName)",
            ],
            shortTitle: "Deals",
            systemImageName: "tag"
        )
    }

    static let shortcutTileColor: ShortcutTileColor = .orange
}

// Siri gives a snippet a set height: past this size the whole answer
// doesn't fit on an iPhone 17e and Siri cuts it.
private let largestSnippetSize = DynamicTypeSize.accessibility1

private struct SnippetHeader: View {
    let title: String

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            WholeWords(title)
                .font(.headline)
            Spacer(minLength: 8)
            Text("earnrate")
                .font(.system(.footnote, design: .rounded, weight: .bold))
                .foregroundStyle(Color("AccentColor"))
                .fixedSize()
                .accessibilityHidden(true)
        }
    }
}

private extension View {
    func snippetCard() -> some View {
        padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
            .dynamicTypeSize(...largestSnippetSize)
            .accessibilityElement(children: .combine)
    }
}

// Siri's answer under what it says: the place, the pick and its rate, and
// the rule behind it, every word of it the engine's.
struct BriefSnippet: View {
    let brief: Brief
    @Environment(\.dynamicTypeSize) private var asked

    private var size: DynamicTypeSize { min(asked, largestSnippetSize) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SnippetHeader(title: brief.title)
            if let subtitle = brief.subtitle {
                Text(subtitle)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let name = brief.name {
                TearLine()
                if let label = brief.label {
                    Text(label)
                        .font(.caption.weight(.bold))
                        .textCase(.uppercase)
                        .tracking(1)
                        .foregroundStyle(Color("AccentColor"))
                }
                pick(name)
                if let reason = brief.reason {
                    Text(reason)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                if let site = brief.site {
                    Text(site)
                        .font(.subheadline.weight(.semibold))
                }
            }
            if let accepts = brief.accepts {
                Text(accepts)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let note = brief.note {
                Text(note)
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .snippetCard()
    }

    // The card and its rate on one line where both fit whole; else the
    // rate under the name, beside the card; at the accessibility sizes, the
    // name and rate alone. Fixed alternatives only: a ForEach or an `if`
    // among a ViewThatFits' children crashes the app.
    @ViewBuilder private func pick(_ name: String) -> some View {
        if size.isAccessibilitySize {
            named(name)
        } else {
            beside(name)
        }
    }

    private func beside(_ name: String) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .center, spacing: 12) {
                art
                Text(name)
                    .font(.title3.weight(.semibold))
                    .fixedSize()
                Spacer(minLength: 8)
                detail
                    .fixedSize()
            }
            HStack(alignment: .center, spacing: 12) {
                art
                named(name)
            }
        }
    }

    private func named(_ name: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            WholeWords(name)
                .font(.title3.weight(.semibold))
            if let detail = brief.detail {
                WholeWords(detail)
                    .font(.figure(.title2))
                    .foregroundStyle(Color.primary)
            }
        }
        // Else the stack can hand the rate one line's height and cut it.
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private var art: some View {
        if let art = brief.art {
            CardDrawing(art: art)
                .frame(width: 56, height: 35)
        }
    }

    @ViewBuilder private var detail: some View {
        if let detail = brief.detail {
            Text(detail)
                .font(.figure(.title2))
                .foregroundStyle(Color.primary)
        }
    }
}

// A store's saved deals under what Siri says, every word the engine's.
struct DealsSnippet: View {
    let deals: SpokenDeals
    @Environment(\.dynamicTypeSize) private var asked

    // As many as Siri says; the rest are "more in earnrate".
    private static let shown = 3
    private var size: DynamicTypeSize { min(asked, largestSnippetSize) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SnippetHeader(title: deals.title)
            TearLine()
            ForEach(Array(deals.rows.prefix(Self.shown).enumerated()), id: \.offset) { _, row in
                line(row)
            }
            if let empty = deals.empty { none(empty) }
        }
        .snippetCard()
    }

    @ViewBuilder private func line(_ row: SpokenDeals.Row) -> some View {
        if size.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 2) {
                words(row.card.name, row.detail)
                figure(row)
            }
        } else {
            HStack(spacing: 12) {
                CardDrawing(art: row.card.art)
                    .frame(width: 56, height: 35)
                words(row.card.name, row.detail)
                Spacer(minLength: 8)
                figure(row)
            }
        }
    }

    private func none(_ empty: SpokenDeals.Empty) -> some View {
        HStack(spacing: 12) {
            Image(systemName: "tag")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Color("AccentColor"))
                .frame(width: 28, height: 28)
                .background(Color("AccentColor").opacity(0.12), in: RoundedRectangle(cornerRadius: 7))
                .accessibilityHidden(true)
            words(empty.title, empty.detail)
        }
    }

    private func words(_ title: String, _ detail: String?) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            WholeWords(title)
                .font(.headline)
            if let detail {
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        // Else the stack can hand a line one line's height and cut it.
        .fixedSize(horizontal: false, vertical: true)
    }

    private func figure(_ row: SpokenDeals.Row) -> some View {
        Text(row.figure)
            .font(.figure(.title3))
            .foregroundStyle(Color.primary)
            .fixedSize()
    }
}

// What the app hands Spotlight: every store and kind of purchase, so
// searching one opens its answer, and the cards in My wallet. Indexed on
// the phone.
enum Spotlight {
    // Stores go in as plain items whose id is the answer's link, opened by
    // the app's Spotlight handler. As StoreEntity, the Siri shortcut's
    // parameter, a tapped store didn't open its answer.
    @discardableResult
    static func index(places: [Places.Place]) async -> Bool {
        let index = CSSearchableIndex.default()
        // Clears stores dropped from the data, and the cards (indexed next).
        try? await index.deleteAllSearchableItems()
        let items = places.map { place in
            let set = CSSearchableItemAttributeSet(contentType: .content)
            set.title = place.text
            set.contentDescription = place.detail
            set.keywords = place.keywords
            return CSSearchableItem(uniqueIdentifier: AppLink.answer(place.text).url.absoluteString, domainIdentifier: "places", attributeSet: set)
        }
        return (try? await index.indexSearchableItems(items)) != nil
    }

    static func link(_ activity: NSUserActivity) -> AppLink? {
        guard let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
              let url = URL(string: id)
        else { return nil }
        return AppLink(url)
    }

    static func index(cards: [CardRow]) async {
        let index = CSSearchableIndex.default()
        try? await index.deleteAppEntities(ofType: CardEntity.self)
        let entities = cards.map { CardEntity(id: $0.id, name: $0.shortName, issuer: $0.issuer) }
        if !entities.isEmpty { try? await index.indexAppEntities(entities) }
    }
}

#Preview("Siri answer") {
    BriefSnippet(brief: Brief(
        query: "Whole Foods",
        title: "Whole Foods Market",
        subtitle: nil,
        label: "Use",
        name: "Amex Gold",
        detail: "4% back",
        reason: "4x Amex Membership Rewards at supermarkets",
        site: nil,
        art: CardArt(color: "#d4af6a", chip: "#d9c08a", light: true),
        accepts: nil,
        note: nil,
        spoken: "Use Amex Gold at Whole Foods Market. It earns 4% back, 4x Amex Membership Rewards at supermarkets."
    ))
    .padding()
}
