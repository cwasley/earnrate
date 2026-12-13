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

// The alert's text is read here and dropped: only the store and amount
// BankAlert finds go on to the purchase log, and nothing is answered or
// logged when it finds none.
struct LogAlertIntent: AppIntent {
    static let title: LocalizedStringResource = "Log a Bank Alert"
    static let description = IntentDescription("Reads a bank app's purchase alert on this iPhone and logs its store and amount in earnrate. Card numbers in the alert are dropped, and the alert is never saved or sent. Add it to a Notification automation in Shortcuts and set Title and Body from the notification.")
    static let supportedModes: IntentModes = .background
    static let authenticationPolicy: IntentAuthenticationPolicy = .alwaysAllowed

    @Parameter(title: "Title")
    var alertTitle: String?

    @Parameter(title: "Body")
    var alertBody: String?

    @Parameter(title: "Card")
    var card: String?

    static var parameterSummary: some ParameterSummary {
        Summary("Log the alert \(\.$alertTitle) \(\.$alertBody)") {
            \.$card
        }
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> {
        guard let alert = BankAlert.read(title: alertTitle ?? "", body: alertBody ?? "") else { return .result(value: "") }
        let named = (card ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let said = await ApplePayLog.shared.receive(
            merchant: alert.store,
            amount: alert.amount,
            card: named.isEmpty ? "\(alert.bank ?? "Bank") alert" : named
        )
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
            shortTitle: "Card for Here",
            systemImageName: "location.fill"
        )
    }

    static let shortcutTileColor: ShortcutTileColor = .orange
}

// Siri's answer under what it says: the place, the pick and its rate, and
// the rule behind it, every word of it the engine's.
struct BriefSnippet: View {
    let brief: Brief
    @Environment(\.dynamicTypeSize) private var asked

    // Siri gives a snippet a set height: past this size the whole answer
    // doesn't fit on an iPhone 17e and Siri cuts it.
    private static let largest = DynamicTypeSize.accessibility1
    private var size: DynamicTypeSize { min(asked, Self.largest) }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                WholeWords(brief.title)
                    .font(.headline)
                Spacer(minLength: 8)
                Text("earnrate")
                    .font(.system(.footnote, design: .rounded, weight: .bold))
                    .foregroundStyle(Color("AccentColor"))
                    .fixedSize()
                    .accessibilityHidden(true)
            }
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
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .dynamicTypeSize(...Self.largest)
        .accessibilityElement(children: .combine)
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
