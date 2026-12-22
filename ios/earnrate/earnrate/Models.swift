import Foundation

// What ios/engine/entry.ts returns. Swift only lays these out: every rate,
// rule and sentence in them comes from the engine.

struct CardRow: Decodable, Hashable, Identifiable {
    let id: String
    let name: String
    let shortName: String
    let narrowName: String // where shortName can't fit without cutting a word
    let issuer: String
    let fee: String
    let art: CardArt
    let held: Bool
}

struct Home: Decodable {
    struct Welcome: Decodable {
        let title: String
        let lead: String
        let privacy: String
        let add: String
        let skip: String
        let art: [CardArt]
    }

    struct Nudge: Decodable {
        let text: String
        let button: String
    }

    struct StartNote: Decodable {
        let yours: String
        let every: String
    }

    struct Working: Decodable {
        let setups: String
    }

    // Each screen's title while its content is worked out: one that comes
    // with the content misses the push and pops in after it.
    struct Titles: Decodable {
        let travel: String
        let phone: String
        let rental: String
        let whoPays: String
        let bills: String
        let bigPurchase: String
        let changes: String
        let spending: String
        let dayOne: String
        let dayOnePreview: String
    }

    // A screen's title when the engine couldn't answer it, and the retry.
    struct Failed: Decodable {
        let retry: String
        let answer: String
        let change: String
        let notHeld: String
        let link: String
        let pastCards: String
        let cards: String
        let bonusRules: String
        let compare: String
        let settings: String
        let about: String
        let changes: String
        let spending: String
        let suggestion: String
        let clear: String
        let readOnly: String
    }

    // A store Siri learns by name, with the shorter names people say for it.
    struct SiriStore: Decodable {
        let name: String
        let also: [String]
    }

    struct Everyday: Decodable, Hashable {
        let label: String // "Flights & travel"
        let query: String // "Flights"
    }

    let quick: [String]
    let everyday: [Everyday]
    let siriStores: [SiriStore]
    let months: [String]
    let welcome: Welcome
    let nudge: Nudge
    let startNote: StartNote
    let working: Working
    let titles: Titles
    let held: String
    let noCards: String
    let searchPrompt: String
    let failed: Failed
    let here: Here
    let nudges: NudgeText
    let applePay: ApplePayText
    let abroad: AbroadText
    let outside: OutsideText
}

// Settings → Widgets, Control Center and Siri (OutsideAppView).
struct OutsideText: Decodable {
    struct Widgets: Decodable {
        let title: String
        let sheet: String
        let bonus: String
        let purchase: String
        let lock: String
        let how: String
    }

    struct Control: Decodable {
        let title: String
        let name: String
        let how: String
    }

    struct Siri: Decodable {
        let title: String
        let phrases: [String]
        let how: String
    }

    let row: String
    let title: String
    let widgets: Widgets
    let control: Control
    let siri: Siri
}

// The banner while answers rank for paying abroad (AbroadBanner).
struct AbroadText: Decodable {
    let named: String // {country} is the country's name
    let plain: String
    struct Until: Decodable {
        let today: String // "Until {time}"
        let tomorrow: String // "Until {time} tomorrow"
    }

    let until: Until // under `plain`, while it was turned on by hand
    let back: String
    let open: String
}

struct ApplePayText: Decodable {
    struct Status: Decodable {
        let waiting: String
        let working: String
    }

    struct Better: Decodable {
        let toggle: String
        let footer: String
    }

    struct List: Decodable {
        let title: String
        let empty: String
        let needsCard: String
        let needsKind: String
        let logged: String
        let pick: String
        let notMine: String
        let countOn: String
        let undo: String
        let undone: String
        let notCounted: String
        let other: String
        let otherKind: String
        let names: String
        let namesFooter: String
        let forget: String
        let attention: String
        let attentionOne: String
    }

    let title: String
    let lead: String
    let privacy: String
    struct Shortcut: Decodable {
        let link: String
        let add: String
        let steps: [String]
        let twice: String
        let byHand: String
    }

    let stepsTitle: String
    let steps: [String]
    let open: String
    let shortcut: Shortcut?
    let limitsTitle: String
    let limits: [String]
    let status: Status
    let better: Better
    let list: List
}

// Card for here's wording, and the Apple Maps searches to run (kinds of place each).
struct Here: Decodable {
    struct Notice: Decodable {
        let title: String
        let text: String
        let button: String?
    }

    let button: String
    let title: String
    let finding: String
    let empty: Notice
    let denied: Notice
    let failed: Notice
    let footer: String
    let searches: [[String]]
}

// A place near the phone, as the engine matched it.
struct NearbyRow: Decodable, Identifiable, Hashable {
    struct Pick: Decodable, Hashable {
        let name: String
        let rate: String
        let art: CardArt
    }

    let id: String
    let title: String
    let subtitle: String? // only for a place known by its kind, or not at all
    let distance: String
    let query: String
    let kind: String?
    let kindFrom: String? // "apple", "picked" or "guess", with the kind
    let place: Int // which of the places found it came from
    // That place's Apple Maps name is its store's own: missing before 1.8.
    let exact: Bool?
    let card: Pick?
    let note: String? // why there's no card, when none of the saved cards work here
}

struct NearbyRows: Decodable {
    let rows: [NearbyRow]
}

// Store nudges' wording, the most stores, and the Apple Maps searches for
// adding stores near you.
struct NudgeText: Decodable {
    struct Denied: Decodable {
        let location: String
        let whileUsing: String
        let unasked: String
        let ask: String
        let notifications: String
        let notificationsOff: String
        let bothOff: String
        let open: String
    }

    struct Explainer: Decodable {
        let title: String
        let lead: String
        let quiet: String
        let quietMore: String
        let privacy: String
        let pickedPrivacy: String
        let always: String
        let on: String
        let later: String
    }

    struct Near: Decodable {
        let title: String
        let finding: String
        let everyday: String
        let other: String
        let empty: Here.Notice
        let denied: Here.Notice
        let failed: Here.Notice
        let footer: String
        let added: String
    }

    struct Modes: Decodable {
        let title: String
        let auto: String
        let picked: String
    }

    struct Auto: Decodable {
        let radius: Double
        let every: Double
        let moved: Double
        let visit: Double
    }


    let title: String
    let toggle: String
    let footer: String
    let autoFooter: String
    let privacy: String
    let modes: Modes
    let picked: String
    let nearNow: String
    let notYet: String
    let nothing: String
    let auto: Auto
    let needsCards: String
    let none: String
    let add: String
    let watch: String
    let watching: String
    let stop: String
    let remove: String
    let muted: String
    let unmute: String
    let mute: String
    let used: String? // the notification's I used it
    let full: String
    let max: Int
    let denied: Denied
    let explainer: Explainer
    let near: Near
    let searches: [[String]]
    let radius: Double
}

// A store to offer when adding stores near you.
struct NudgeStoreRow: Decodable, Identifiable, Hashable {
    let id: String
    let title: String
    let subtitle: String?
    let distance: String
    let query: String
    let kind: String?
    let exact: Bool?
    let place: Int
}

struct NudgeStores: Decodable {
    let everyday: [NudgeStoreRow]
    let other: [NudgeStoreRow]
}

// What a watched place's arrival says, worked out ahead for a quarter.
nonisolated struct Arrival: Codable, Hashable {
    // A saved card's credit it leads with: said once a period (the engine's
    // log keeps which), and what's said once it has been.
    struct Credit: Codable, Hashable {
        struct Without: Codable, Hashable {
            let body: String
            let card: String?
            var cardId: String? = nil
        }

        let key: String
        let until: String
        let also: String
        let without: Without?
    }

    let title: String
    let body: String
    // The card it says to use; missing before build 41.
    let card: String?
    // Missing before 1.4.
    var credit: Credit? = nil
    // The store it's about and the card it says to pay with, by earnrate's
    // ids (the engine's); missing before 1.8.
    var merchantId: String? = nil
    var cardId: String? = nil

    var engine: [String: Any] {
        var fields: [String: Any] = ["title": title, "body": body]
        if let card { fields["card"] = card }
        if let merchantId { fields["merchantId"] = merchantId }
        if let cardId { fields["cardId"] = cardId }
        if let credit {
            var c: [String: Any] = ["key": credit.key, "until": credit.until, "also": credit.also, "without": NSNull()]
            if let without = credit.without {
                var w: [String: Any] = ["body": without.body]
                if let card = without.card { w["card"] = card }
                if let cardId = without.cardId { w["cardId"] = cardId }
                c["without"] = w
            }
            fields["credit"] = c
        }
        return fields
    }

    // What it says on `day`: past its credit's period, what it says without,
    // about the same store.
    func on(_ day: String) -> Arrival? {
        guard let credit, day > credit.until else { return self }
        return credit.without.map {
            Arrival(title: title, body: $0.body, card: $0.card, merchantId: merchantId, cardId: $0.cardId)
        }
    }
}

nonisolated struct ArrivalPeriod: Codable {
    let from: String
    let until: String
    let nudges: [String: Arrival?]
    // Why a place with no nudge stays quiet; missing in files from before build 40.
    let quiet: [String: String]?
}

nonisolated struct ArrivalPeriods: Decodable {
    let periods: [ArrivalPeriod]
}

nonisolated struct Suggestion: Decodable, Hashable {
    enum Kind: String, Decodable {
        case store
        case place
        case search // matches nothing: asks it as typed
    }

    let text: String
    let kind: Kind
    let query: String // with a typed amount: "Hertz $200"
    let label: String // "Hertz · $200"
    var deal: Bool? = nil // a store known only from a saved deal
}

struct Suggestions: Decodable {
    let suggestions: [Suggestion]
}

struct RatingMoment: Decodable {
    let ask: Bool
}

enum Scope: String, Codable, Hashable {
    case yours
    case every
}

struct PlaceKind: Decodable, Hashable, Identifiable {
    let key: String
    let label: String
    var id: String { key }
}

// Cell phone protection or rental car coverage: the kind and its cards in
// one line, the engine's sentence and each card's terms one tap away.
struct ProtectionRow: Decodable, Identifiable, Hashable {
    let kind: String // "cell_phone" or "car_rental"
    let label: String
    let line: String
    let trade: String? // what paying with a card other than the pick gives up
    let text: String
    let cards: [String]
    var id: String { label + line }
}

struct Answer: Decodable {
    struct Explanation: Decodable {
        struct Evidence: Decodable {
            let quote: String
            let url: URL
        }
        let title: String
        let rule: [String]
        let evidence: Evidence?
        let confidence: String?
        let bonus: String?
    }
    struct Pick: Decodable {
        let cardId: String
        let label: String
        let name: String
        let narrowName: String
        let detail: String
        let reason: String
        let ends: String?
        let notWith: String? // "Not with Apple Pay or PayPal"
        // "Only for hotels booked through Capital One Travel.": the rate
        // holds only there.
        let site: String?
        // The card booked direct, or a named hotel's travel-site option.
        let siteLines: [String]
        let siteCredit: SiteCredit?
        let because: String?
        let warnings: [String]
        let art: CardArt
        struct Compact: Decodable {
            let explanation: Explanation
            let conditions: [String]
            let bonusLead: String?
        }
        let compact: Compact?
        let beatsEveryday: Bool
    }

    // "$300 Capital One Travel credit": a tap says what it pays and how
    // the rate counts it.
    struct SiteCredit: Decodable {
        let label: String
        let lines: [String]
    }

    struct Row: Decodable, Identifiable {
        let rank: Int
        let card: CardRow
        let rate: String
        let earned: String? // "$8.00", with an amount
        let tag: String? // "$75 credit left": why it ranks above a higher rate
        let reason: String
        let site: String? // the travel site its rate needs
        let lines: [String]
        let warnings: [String]
        let why: [String]
        var id: String { card.id }
    }

    struct Credit: Decodable, Identifiable {
        let card: CardRow
        let credit: String
        let amount: String
        let text: String
        let enroll: String? // "I've enrolled", on a held card not set up
        var id: String { card.id + text }
    }

    // "Or Amex Platinum, if you've enrolled its Lululemon credit", and the
    // tap that marks it enrolled.
    struct Enroll: Decodable, Identifiable {
        let cardId: String
        let credit: String
        let text: String
        let button: String
        var id: String { cardId + credit }
    }

    struct Kinds: Decodable {
        let lead: String?
        let confirm: String? // only for a guess from the name
        let prompt: String
        let quick: [PlaceKind]
        let moreLabel: String
        let more: [PlaceKind]
        let clear: String
    }

    struct Labels: Decodable {
        let yours: String
        let every: String
        let why: String
        let cardPage: String
        let held: String
    }

    struct ScopeChip: Decodable {
        let category: String
        let label: String
        let info: String?
    }

    struct MemberRow: Decodable, Identifiable {
        let membership: String
        let card: CardRow
        let rate: String
        var id: String { card.id }
    }

    struct AmountAsk: Decodable {
        let label: String
        let title: String
        let done: String
        let clear: String
    }

    let title: String
    let subtitle: String?
    let amount: String?
    let amountAsk: AmountAsk
    let scopeChip: ScopeChip?
    let scope: Scope
    let canChooseScope: Bool
    let scopeNote: String?
    let scopeAdd: String? // the part of the note a tap opens adding cards from
    let pick: Pick?
    let verdict: String?
    let protections: [ProtectionRow]
    // "Pay this every month?" on a bill, opening Bills with it picked.
    let bill: BillLink?
    let enroll: [Enroll]
    let callouts: [String]
    let creditsTitle: String
    let credits: [Credit]
    let rankingTitle: String?
    let rows: [Row]
    let more: Int
    let moreLabel: String?
    let footer: [String]
    let memberRows: [MemberRow]
    let membersTitle: String
    let perkLines: [String]
    let assumes: [String]
    let assumesTitle: String
    let kinds: Kinds?
    let kind: String?
    let purchase: PurchaseOptions
    let record: RecordAsk?
    // Only with a saved deal at this store, on the person's own cards.
    // Nothing else in the answer changes with it.
    let deals: AnswerDeals?
    let labels: Labels
}

// Deals, as ios/engine/deals.ts words them: every figure, date and rule is
// the engine's.
nonisolated struct DealCard: Decodable, Hashable, Identifiable {
    let id: String
    let name: String
    let narrowName: String
    let art: CardArt
}

nonisolated struct AnswerDeals: Decodable, Hashable {
    // A sure deal, in the pick's place. The answer's `pick` is still the pick.
    struct Lead: Decodable, Hashable {
        struct Without: Decodable, Hashable {
            let label: String // "Without the deal"
            let card: DealCard
            let rate: String
            let earned: String?
        }

        let key: String
        let label: String // "With your deal"
        let card: DealCard
        let figure: String // "$10 back"
        let status: String // "Added", the start of `line`
        let line: String
        let hides: [String] // callouts not to show under it
        let without: Without
    }

    struct Row: Decodable, Hashable, Identifiable {
        let key: String // for `editDeal`; never shown
        let bank: DealsBank
        let card: DealCard
        let title: String
        let status: String? // "Added", the start of `sub`
        let sub: String
        let pays: String?
        let open: String? // "Open Chase"
        let addedButton: String?
        let notAddedButton: String? // takes back "I added it"
        let hideButton: String?
        let amount: String // "$5 back on $25", for a second deal's short row
        let brief: String? // "Not added · Ends Jan 30 · Terms apply", under it
        let had: Bool // the dashed box
        let terms: String? // the bank's own words, quoted, when they can't all be read
        var id: String { key }
    }

    let lead: Lead?
    let rows: [Row]
    let worked: [String] // lines for How this is worked out
}

nonisolated enum DealsFilter: String, Decodable, Hashable {
    case all, added, soon, chase, usbank
}

nonisolated enum DealEdit: String {
    case added, notAdded = "not-added", hide, show

    var undo: DealEdit {
        switch self {
        case .added: .notAdded
        case .notAdded: .added
        case .hide: .show
        case .show: .hide
        }
    }
}

nonisolated struct DealsScreen: Decodable, Hashable {
    struct Soon: Decodable, Hashable, Identifiable {
        let key: String
        let store: String
        let card: DealCard
        let amount: String // "$10 back"
        let ends: String // "ends Fri"
        var id: String { key }
    }

    struct Updated: Decodable, Hashable {
        let day: String // YYYY-MM-DD
        let text: String // "Updated Dec 21"
        let from: String // "From Dec 21"
        let due: Bool // a month ago
    }

    struct Filter: Decodable, Hashable, Identifiable {
        let id: DealsFilter
        let label: String
        let on: Bool
    }

    struct Row: Decodable, Hashable, Identifiable {
        let key: String
        let store: String // also what a tap asks
        let card: DealCard
        let amount: String
        let added: Bool
        let marked: Bool // added only by the person's word
        let detail: String?
        let had: Bool
        var id: String { key }
    }

    struct Bank: Decodable, Hashable, Identifiable {
        struct Read: Decodable, Hashable {
            let day: String // YYYY-MM-DD
            let text: String // "Dec 21"
            let full: Bool
        }

        struct Held: Decodable, Hashable, Identifiable {
            let card: DealCard
            let count: Int
            let read: Read? // nil until its page has been saved
            var id: String { card.id }
        }

        let bank: DealsBank
        let name: String
        let cards: [Held]
        var id: DealsBank { bank }
    }

    let count: Int
    let soon: [Soon]
    let updated: Updated? // nil until any page has been saved
    let filters: [Filter]
    let rows: [Row]
    let empty: String?
    var banks: [Bank] // the ones this app can read, held in My wallet

    private enum Key: String, CodingKey { case count, soon, updated, filters, rows, empty, banks }
    // The engine lists Amex cards too.
    private struct Listed: Decodable {
        private enum Key: String, CodingKey { case bank }
        let bank: Bank?

        init(from decoder: Decoder) throws {
            let named = try decoder.container(keyedBy: Key.self).decode(String.self, forKey: .bank)
            bank = DealsBank(rawValue: named) == nil ? nil : try Bank(from: decoder)
        }
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        count = try c.decode(Int.self, forKey: .count)
        soon = try c.decode([Soon].self, forKey: .soon)
        updated = try c.decodeIfPresent(Updated.self, forKey: .updated)
        filters = try c.decode([Filter].self, forKey: .filters)
        rows = try c.decode([Row].self, forKey: .rows)
        empty = try c.decodeIfPresent(String.self, forKey: .empty)
        banks = try c.decode([Listed].self, forKey: .banks).compactMap(\.bank)
    }
}

nonisolated struct SpokenDeals: Decodable, Hashable {
    struct Row: Decodable, Hashable {
        let card: DealCard
        let figure: String // "10%"
        let detail: String // "Not added · Ends Jan 30"
    }

    struct Empty: Decodable, Hashable {
        let title: String
        let detail: String?
    }

    let title: String
    let say: String
    let rows: [Row]
    let empty: Empty?
}

// How one purchase is paid: the site's This purchase, as one menu.
struct PurchaseOptions: Decodable {
    struct Paying: Decodable, Identifiable, Hashable {
        let id: String?
        let label: String
    }

    struct Hint: Decodable, Identifiable, Hashable {
        let payment: String
        let text: String
        var id: String { payment }
    }

    let title: String
    let summary: String
    let active: Bool
    let payingTitle: String
    let paying: [Paying]
    let payment: String?
    let abroadLabel: String
    let abroad: Bool
    let hints: [Hint]
}

// "I used it", on the saved cards an answer ranks.
struct RecordAsk: Decodable {
    let label: String
    let cards: [String]
    let title: String
    let lead: String
    let amountLabel: String
    let amount: Double?
    let button: String
    let undo: String
    let undone: String
    let details: String
}

struct CardGroups: Decodable {
    struct Group: Decodable, Identifiable {
        let id: String
        let title: String
        let index: String
        let cards: [CardRow]
    }

    let quickTitle: String
    let quick: [CardRow]
    let groups: [Group]
    let searchPrompt: String
}

struct WalletCards: Decodable {
    let cards: [CardRow]
    let problems: [String]
    let kind: String // Next card's reward chip until one is tapped
}

struct Removal: Decodable {
    let title: String
    let remove: String
    let keep: String?
}

// Where an earnrate.dev link goes in the app (src/engine/site-paths.ts).
struct WebRoute: Decodable {
    let kind: String // answer, card, protection, cards, compare, sheet, move, who-pays or none
    let query: String?
    let id: String? // a card's, or a protection screen's ("phone" or "rental")
    let a: String? // compare's two cards
    let b: String?
    let fragment: String?
}

// A link the app opened: a sent cheat sheet or cards moved from the site.
struct WebPage: Identifiable, Equatable {
    let url: URL
    var id: URL { url }
}

enum IncomingLink: Identifiable, Equatable {
    case sheet(String)
    case move(String)
    // The wallet's copy in iCloud, offered back after a reinstall. `phone`
    // stands in for the phone's wallet on debug screens only.
    case restore(String, phone: String? = nil)
    // Who pays?: this phone's cards against another person's, for this sheet only.
    case whoPays(WhoPaysGuest)

    var id: String {
        switch self {
        case .sheet(let fragment): "sheet#\(fragment)"
        case .move(let fragment): "move#\(fragment)"
        case .restore: "restore"
        case .whoPays(let guest): "who-pays#\(guest.id)"
        }
    }
}

// The other side of a Who pays? sheet: product ids only, kept in memory for
// the sheet. `id` is opaque, so two sheets for the same cards stay apart.
// `query` and `amount` start a Debug fixture; a real sheet starts empty.
struct WhoPaysGuest: Equatable {
    enum Role: String { case guest, saved }

    let id = UUID()
    var cards: [String]
    var role: Role = .guest
    // Starts Keep's name field; kept only with Keep, never sent.
    var name: String? = nil
    var localCards: [String]? = nil
    var query: String? = nil
    var amount: Double? = nil
    // A link's fragment, checked and shown before its cards are used.
    var fragment: String? = nil
    // Debug fixtures: starts on sharing this phone's cards, with the code
    // already shown, Keep's replace ask open, or Partner's cards open.
    var share = false
    var showCode = false
    var review = false
    var details = false

    func resolved(partner: [String]?) -> Self {
        guard role == .saved else { return self }
        var current = self
        current.cards = partner ?? []
        if partner == nil { current.role = .guest }
        return current
    }

    // Plans' Who pays?: the comparison with the kept partner, or with no one
    // yet when no one is kept or the list can't be used.
    static func opening(partner: [String]?) -> Self {
        guard let partner, !partner.isEmpty else { return WhoPaysGuest(cards: []) }
        return WhoPaysGuest(cards: partner, role: .saved)
    }

    // The same sheet, now comparing with the kept partner.
    func withPartner(_ partner: [String]) -> Self {
        var current = self
        current.role = .saved
        current.cards = partner
        current.name = nil
        current.fragment = nil
        current.share = false
        return current
    }

    // A new person's cards in place of whoever was compared, with no name yet.
    func withSomeone(_ cards: [String]) -> Self {
        var current = self
        current.role = .guest
        current.cards = cards
        current.name = nil
        return current
    }
}

// A partner's or friend's name as typed: optional, trimmed and short. The
// engine words it ("Sam pays", "Sam’s cards").
enum PersonName {
    static let limit = 20

    static func clean(_ typed: String?) -> String? {
        let name = String((typed ?? "").trimmingCharacters(in: .whitespacesAndNewlines).prefix(limit))
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty ? nil : name
    }
}

struct WhoPaysLinkPreview: Decodable {
    let ok: Bool
    let title: String
    let message: String?
    let pick: String?
    let close: String?
    let ids: [String]?
    let cards: [CardRow]?
    let use: String?
    let cancel: String?
}

// What the wallet's copy in iCloud brings back (the engine's restoreOffer).
struct RestoreOffer: Decodable {
    let kind: String // "none", "settle" or "offer"
    let title: String?
    let message: String?
    let cards: [CardRow]?
    let unknown: String?
    let also: String?
    let restore: String?
    let add: String?
    let replace: String?
    let confirmReplace: ReplaceAsk?
    let fresh: String?
    let confirmFresh: FreshAsk?
    let cancel: String?
    let held: String?

    struct FreshAsk: Decodable {
        let title: String
        let message: String
        let fresh: String
    }
}

// Cards moved from earnrate.dev, offered before anything is added.
struct MoveOffer: Decodable {
    let ok: Bool
    let title: String
    let cards: [CardRow]?
    let unknown: String?
    let add: String?
    let replace: String?
    let confirmReplace: ReplaceAsk?
    let cancel: String?
    let held: String?
    let message: String?
    let close: String?
}

struct ReplaceAsk: Decodable {
    let title: String
    let message: String
    let replace: String
}

// A cheat sheet someone sent, worked out from its link.
struct SentSheet: Decodable {
    let ok: Bool
    let title: String
    let subtitle: String?
    let old: String?
    let rows: [WalletHome.Sheet.Row]?
    let cards: [CardRow]?
    let add: String?
    let ask: String?
    let confirm: String?
    let cancel: String?
    let message: String?
    let close: String?
}

// Setup after adding cards, and a card's settings, share these.

struct OnOff: Decodable, Identifiable, Hashable {
    let id: String
    let label: String
    let on: Bool
}

struct TierMenu: Decodable, Identifiable {
    struct Option: Decodable, Identifiable, Hashable {
        let id: String
        let label: String
    }

    let id: String
    let label: String
    let none: String
    let options: [Option]
    let selected: String?
}

struct PickGroup: Decodable, Identifiable {
    struct Option: Decodable, Identifiable, Hashable {
        let id: String
        let label: String
        let on: Bool
        let enabled: Bool
    }

    struct Info: Decodable, Hashable {
        let question: String
        let answer: String
    }

    let choice: String
    let legend: String
    let count: String
    let single: Bool
    let options: [Option]
    let info: [Info]
    var id: String { choice }
}

struct ActivationRow: Decodable, Identifiable {
    let rule: String
    let label: String
    let on: Bool
    let opens: String?
    var id: String { rule }
}

struct Setup: Decodable {
    struct Card: Decodable, Identifiable {
        let card: CardRow
        let picks: [PickGroup]
        let activations: [ActivationRow]
        let activationsTitle: String
        let notes: [String]
        let renewal: CardSettings.Anniversary?
        var id: String { card.id }
    }

    struct Memberships: Decodable {
        let title: String
        let toggles: [OnOff]
        let menus: [TierMenu]
    }

    let title: String
    let lead: String?
    let cards: [Card]
    let memberships: Memberships?
    struct Asked: Codable {
        let picks: [String]
        let activations: [String]
        let memberships: [String]
        let renewals: [String]?

        var json: [String: Any] {
            ["picks": picks, "activations": activations, "memberships": memberships, "renewals": renewals ?? []]
        }
    }

    let skip: String
    let done: String
    let asked: Asked

    var asksAnything: Bool { !cards.isEmpty || memberships != nil }
}

nonisolated enum SettingsFocus: String, Decodable, Hashable {
    case picks
    case activations
    case credits
    case bonus
    case anniversary
}

// What the cards net a year at typical spending, and what that assumes.
struct WalletWorth: Decodable, Equatable {
    let value: String
    let label: String
    let title: String
    let assumes: [String]
}

struct WalletHome: Decodable {
    struct Todo: Decodable, Identifiable {
        let id: String
        let reminderEligible: Bool
        let cardId: String
        let art: CardArt
        let title: String
        let detail: String
        let when: String?
        let button: String?
        let url: String?
        let focus: SettingsFocus?
        let pace: Pace?
        let opens: Reminders.Opens
        // The same thing on several cards, to pick one on a tap.
        let cards: [Card]

        struct Card: Decodable, Hashable {
            let cardId: String
            let name: String
            let art: CardArt
        }
    }

    struct Note: Decodable, Hashable {
        let text: String
        let button: String?
        let url: String?
    }

    struct Sheet: Decodable {
        struct Row: Decodable, Identifiable {
            let label: String
            let query: String?
            let cardId: String?
            let name: String
            let narrowName: String?
            let rate: String
            let note: String?
            let condition: String?
            let art: CardArt?
            let fee: String?
            let travel: Bool
            var id: String { label }
        }

        // The sheet as a picture to share, in the site's words.
        struct Share: Decodable {
            let label: String
            let accessibility: String
            let title: String
            let subtitle: String
            let footer: [String]
            let site: String
            let filename: String
        }

        struct Pass: Decodable {
            let label: String
            let note: String
            let failed: String
            let values: String?
        }

        let title: String
        let subtitle: String
        let rows: [Row]
        // "TJX Rewards points are spent only at TJX stores.": once under the
        // rows, never in the shared picture (the site's leaves them out too).
        let brandOnly: [String]?
        let previewBrandOnly: [String]?
        let share: Share
        let pass: Pass
        // The first `shown` rows, with "Show all" for the rest.
        let shown: Int
        let more: String
        let fewer: String
    }

    struct Held: Decodable, Identifiable {
        let card: CardRow
        let note: String?
        let ask: Bool
        let renewal: String?
        let action: String
        var id: String { card.id }
    }

    struct Past: Decodable {
        let title: String
        let count: String
        let shown: Bool
    }

    let todoTitle: String
    let todoShown: Int
    let todoMore: String?
    let todoFewer: String
    let todo: [Todo]
    let notes: [Note]
    let sheet: Sheet?
    let cardsTitle: String
    let cards: [Held]
    let cardPage: String
    let addCards: String
    let deckShown: Int
    let deckMore: String?
    let deckFewer: String
    let past: Past
    let settings: String
    let problems: [String]
    let changes: ChangesRow?
    // A tile for each plan's page, right under the cards.
    let plans: Plans
    // The earnrate score's link, before the slow score arrives; nil with no cards.
    let score: ScoreLink?

    struct ScoreLink: Decodable, Hashable {
        let open: String
    }

    struct ChangesRow: Decodable {
        let title: String
        let count: String
    }

    struct Plans: Decodable {
        let title: String
        let tiles: [Tile]

        struct Tile: Decodable, Identifiable, Hashable {
            let id: String // "who-pays", "trip", "phone", "rental", "bills"
            let title: String
            // A saved trip ("Japan · in 10 days"), else the person's own card for it.
            let value: String?
            // A saved trip's flag, in the icon's place.
            let flag: String?
        }
    }

    static let empty = WalletHome(
        todoTitle: "", todoShown: 3, todoMore: nil, todoFewer: "", todo: [], notes: [], sheet: nil, cardsTitle: "",
        cards: [], cardPage: "", addCards: "", deckShown: 6, deckMore: nil, deckFewer: "", past: Past(title: "", count: "", shown: false), settings: "", problems: [], changes: nil, plans: Plans(title: "", tiles: []), score: nil
    )
}

// A held card's credits as tiles to mark used, in card settings and the
// card page's fee section.
struct CreditMarks: Decodable, Equatable {
    struct Tile: Decodable, Identifiable, Equatable {
        let id: String
        let name: String
        let worth: String?
        let answer: String?
        let state: String
        // Under the amount: what a card not held's credit needs.
        var note: String? = nil
    }

    let title: String
    let summary: String
    let tiles: [Tile]
    let enroll: String?
}

struct CardSettings: Decodable {
    struct Credits: Decodable {
        typealias Tile = CreditMarks.Tile

        struct Detail: Decodable, Identifiable {
            struct Used: Decodable {
                let label: String
                let value: Double
                let max: Double
            }

            struct Night: Decodable {
                let label: String
                let value: Double?
                let placeholder: String
            }

            let id: String
            let name: String
            let text: String
            let used: Used?
            let night: Night?
        }

        let title: String
        let summary: String
        let all: String
        let none: String
        let tiles: [Tile]
        let enroll: String?
        let detailsTitle: String
        let details: [Detail]
    }

    struct Anniversary: Decodable {
        let label: String
        let why: String
        let month: Int
        let day: Int
        let clearable: Bool
    }

    struct Intro: Decodable {
        let title: String
        let lines: [String]
        let label: String
        let opened: String?
    }

    struct Bonus: Decodable {
        let title: String
        let offer: String
        let label: String
        let tracking: Bool
        let openedLabel: String
        let opened: String?
        let needsDate: String
        let spentLabel: String
        let spent: Double
        let pace: Pace?
        // Day one's offer editor.
        let edit: String?
    }

    struct Milestone: Decodable {
        let title: String
        let lines: [String]
        let label: String
        let spent: Double?
    }

    let card: CardRow
    let note: String?
    let picks: [PickGroup]
    let activationsTitle: String
    let activations: [ActivationRow]
    let credits: Credits?
    let anniversary: Anniversary?
    let intro: Intro?
    let bonus: Bonus?
    let milestone: Milestone?
    let remove: String
    let cardPage: String
}

struct WalletSettings: Decodable {
    struct Points: Decodable {
        struct Value: Decodable, Identifiable {
            let id: String
            let name: String
            let cents: Double
            let text: String
            let own: Bool
            let reset: String
        }

        let title: String
        let transfer: OnOff?
        let values: [Value]
        let range: String
        let min: Double
        let max: Double
        let step: Double
    }

    let membershipsTitle: String
    let membershipsLead: String
    let toggles: [OnOff]
    let menus: [TierMenu]
    let othersTitle: String
    let otherToggles: [OnOff]
    let otherMenus: [TierMenu]
    let notify: NotifySettings
    let reminders: ReminderSetting
    let cardChanges: CardChangesSetting
    let announcements: AnnouncementsSetting
    let icloud: ICloudSetting
    let points: Points?
    let spending: SpendingRow

    struct ICloudSetting: Decodable {
        let label: String
        let short: String
        let footer: String
    }

    struct SpendingRow: Decodable {
        let title: String
        let value: String
    }

    struct NotifySettings: Decodable {
        let title: String
        let privacy: String
    }

    struct CardChangesSetting: Decodable {
        let label: String
        let short: String
        let footer: String
    }

    struct AnnouncementsSetting: Decodable {
        let label: String
        let short: String
        let footer: String
    }

    struct ReminderSetting: Decodable {
        let label: String
        let short: String
        let footer: String
        let denied: String
        let openSettings: String
    }
}

struct SpendingPreview: Decodable {
    struct Suggestion: Decodable, Identifiable {
        let key: String
        let label: String
        let current: Double
        let amount: Double
        let conflict: Bool
        let action: String
        var id: String { key }
    }

    struct Copy: Decodable {
        let useAll: String
        let manage: String
        let clear: String
        let clearDetail: String
        let reset: String
        let resetDetail: String
    }

    let privacy: String
    let before: Double
    let after: Double
    let heading: String
    let withAll: String?
    let showAll: String?
    let all: [Suggestion]
    let first: [Suggestion]
    let bulk: Bool
    let revision: String
    let problem: String?
    let copy: Copy
}

struct SpendingSource: Codable, Equatable {
    struct Month: Codable, Equatable {
        let month: String
        let count: Int
        let spentCents: Int
    }

    let amount: Double
    let months: [Month]
    let asOf: String
    let revision: String
}

struct SpendingApplication: Decodable {
    enum Status: String, Decodable { case review, conflict, canceled, applied, unchanged }
    enum Policy: String, Codable { case keep, replace, cancel }

    struct Choice: Decodable, Identifiable {
        let policy: Policy
        let label: String
        let total: Double
        let text: String
        var id: Policy { policy }
    }

    let status: Status
    let preview: SpendingPreview
    let overrides: [String: Double]
    let evidence: [String: SpendingSource]
    let conflicts: [SpendingPreview.Suggestion]
    let changes: [String]
    let choices: [Choice]
}

struct SpendingBasis: Decodable {
    let title: String
    let expanded: Bool
    let lines: [String]
    let history: String?
}

struct MySpending: Decodable {
    let preview: SpendingPreview?

    struct Row: Decodable, Identifiable {
        struct Choice: Decodable, Identifiable {
            let value: Double
            let label: String
            let on: Bool
            var id: Double { value }
        }

        let key: String
        let label: String
        let value: String
        let monthly: Double
        let typical: Double
        let changed: Bool
        let up: Double?
        let down: Double?
        let choices: [Choice]
        var id: String { key }
    }

    let title: String
    let total: String
    let per: String
    let tag: String
    let rows: [Row]
    let reset: String?
    let privacy: String
    let infoTitle: String
    let info: [String]
}

// Which month a repeat-bonus note asks for, sent back as it came.
struct MonthAsk: Codable, Hashable {
    let cardId: String
    let held: Bool
    let pastIndex: Int?
    let field: String

    var json: [String: Any] {
        ["cardId": cardId, "held": held, "pastIndex": orNull(pastIndex), "field": field]
    }
}

struct PastCards: Decodable {
    struct Row: Decodable, Identifiable {
        struct Month: Decodable, Identifiable {
            let field: String
            let label: String
            let month: String?
            let never: Bool
            let neverLabel: String?
            var id: String { field }
        }

        struct Ask: Decodable {
            let label: String
            let ask: MonthAsk
        }

        let index: Int
        let card: CardRow
        let months: [Month]
        let text: String?
        let ask: Ask?
        var id: String { "\(index)-\(card.id)" }
    }

    struct Group: Decodable, Identifiable {
        let issuer: String
        let cards: [CardRow]
        var id: String { issuer }
    }

    let title: String
    let lead: String
    let rows: [Row]
    let addTitle: String
    let add: [Group]
    let remove: String
}

struct CardPage: Decodable {
    struct Offer: Decodable {
        let terms: String
        let asOf: String
        let again: String
        let note: String?
        let mayDiffer: String
    }

    let id: String
    let name: String
    let shortName: String
    let narrowName: String // where shortName can't fit on one line
    let issuer: String
    let network: String
    let fee: String
    let foreignFee: String
    let art: CardArt
    let held: Bool
    let earning: [String]
    let earningCurrency: String?
    let earningShort: [String]
    let ratesNote: String?
    let offer: Offer?
    let offerHistory: String?
    let credits: [Credit]
    let perks: [String]
    let protections: [ProtectionRow]
    let feeWorth: String?
    let feeWorthLater: Bool
    let creditUse: CreditMarks?
    let changes: [String]
    let checked: String
    let sources: [String]
    let compare: String
    // Day one's row: a held card's setup, or a preview that saves nothing.
    let dayOne: String?
    let watch: Watch?

    // "$300/yr" over "Lululemon"; what it pays and how, a tap away.
    struct Credit: Decodable, Identifiable {
        let id: String
        let name: String
        let worth: String?
        let text: String
    }

    struct Watch: Decodable {
        let label: String
        let note: String
        let denied: String
        let openSettings: String
    }
}

// The cards to compare a card with, or to start a comparison from.
struct ComparePicker: Decodable {
    struct Group: Decodable, Identifiable {
        let id: String
        let title: String
        let cards: [CardRow]
    }

    let title: String
    let narrowTitle: String
    let lead: String?
    let prompt: String
    let none: String
    let groups: [Group]
}

// Two cards side by side, every word from the engine (compareCards).
struct CompareScreen: Decodable {
    enum Side: String, Decodable {
        case a, b
    }

    struct Cell: Decodable, Hashable {
        let rate: String
        let note: String?
        let usable: Bool
    }

    struct RateRow: Decodable, Identifiable, Hashable {
        let id: String
        let label: String
        let a: Cell
        let b: Cell
        let winner: Side?
        let spoken: String
    }

    struct Line: Decodable, Identifiable, Hashable {
        let id: String
        let label: String
        let a: String
        let b: String
        let winner: Side?
        let total: Bool
    }

    struct Wins: Decodable {
        struct More: Decodable {
            let label: String
            let rows: [RateRow]
        }

        let title: String
        let rows: [RateRow]
        let more: More?
        let notes: [String]
    }

    struct Year: Decodable {
        let title: String
        let rows: [Line]
        let notes: [String]
    }

    struct Together: Decodable {
        let title: String
        let card: CardRow
        let lines: [String]
    }

    struct Offer: Decodable, Identifiable {
        let card: CardRow
        let terms: String
        let asOf: String?
        let firstYear: String?
        let again: String?
        let yours: String?
        let warn: Bool
        let ask: AskRow?
        var id: String { card.id }
    }

    struct Offers: Decodable {
        let title: String
        let cards: [Offer]
        let mayDiffer: String
    }

    struct Small: Decodable {
        let title: String
        let rows: [Line]
    }

    let title: String
    let titleSwapped: String
    let narrowTitle: String
    let narrowTitleSwapped: String
    let a: CardRow
    let b: CardRow
    let swap: String
    let verdict: String
    let transfer: String?
    let basis: String
    let earnsMore: String
    let wins: Wins
    let year: Year
    let together: Together?
    let offers: Offers
    let small: Small
    let cardPage: String
}

// Add to Apple Wallet: the form the site's button posts, made when tapped.
struct WalletPassRequest: Decodable {
    struct Field: Decodable {
        let name: String
        let value: String
    }

    let url: String
    let fields: [Field]
    let failed: String
    let offline: String
}

// Next card, Best setups, the card list and bonus rules.

struct NextFilters: Codable, Hashable {
    var kind = "any"
    var noAnnualFee = false
    var business = false

    var json: [String: Any] {
        ["kind": kind, "noAnnualFee": noAnnualFee, "business": business]
    }

    // What a tap on Next card's chips can ask for from here.
    var chips: [NextFilters] {
        ["any", "cash", "points"].flatMap { kind in
            [false, true].map { NextFilters(kind: kind, noAnnualFee: $0, business: business) }
        }
    }
}

struct FilterMenu: Decodable {
    struct Kind: Decodable, Identifiable, Hashable {
        let id: String
        let label: String
    }

    let title: String
    let kindLabel: String
    let kinds: [Kind]
    let kind: String
    let noFee: OnOff
    let business: OnOff
    let issuers: Issuers?
    let active: Int

    // Saved with the wallet (Next card only), not in NextFilters.
    struct Issuers: Decodable {
        let title: String
        let rows: [OnOff]
    }
}

// The month a repeat-bonus note asks for, beside the note.
struct AskRow: Decodable, Hashable {
    let label: String
    let ask: MonthAsk
}

struct NextCard: Decodable {
    struct Row: Decodable, Identifiable {
        struct Minimum: Decodable {
            let text: String
            let reachable: Bool
        }

        let rank: Int
        let card: CardRow
        let total: String
        let per: String
        let totalLabel: String
        let years: [String]
        let offer: String
        let offerShort: String
        let fee: String
        let asOf: String
        let flag: String?
        let history: String?
        let minimum: Minimum?
        let ineligible: String?
        let eligibility: String?
        let ask: AskRow?
        var id: String { card.id }
    }

    struct Link: Decodable {
        let title: String
        let text: String
    }

    let lead: String
    let basis: String
    let rows: [Row] // every one; the tab shows the first `shown`
    let shown: Int
    let moreLabel: String? // the rest, on their own page
    let allTitle: String
    let empty: String?
    let members: [String]
    let allMembers: [String]
    let howTitle: String
    let how: [String]
    let mayDiffer: String
    let filters: FilterMenu
    let noMatch: NoMatch?
    let rules: Link
    let tools: [Tool]
    let chips: Chips
    let about: String

    struct NoMatch: Decodable {
        let title: String
        let clear: String
    }

    struct Chips: Decodable {
        let kinds: [FilterMenu.Kind]
        let noFee: String
    }

    struct Tool: Decodable, Identifiable {
        let id: String // "setups", "compare", "big", "abroad", "phone", "rental"
        let title: String
        let text: String?
        let hint: String?
    }
}

struct Travel: Decodable {
    struct Row: Decodable, Identifiable {
        let card: CardRow
        let rate: String
        let fee: String
        let charges: Bool
        let kinds: [String]
        let why: String
        let conditions: [String]
        var id: String { card.id }
    }

    let title: String
    let modeLabel: String
    let modeLine: String
    let modeLineOn: String
    let bestTitle: String
    let best: Row?
    let allCharge: String?
    let noneAbroad: String?
    let yoursTitle: String
    let yours: [Row]
    let picksTitle: String
    let picks: [Row]
    let more: [Row]
    let moreLabel: String?
    let howTitle: String
    let how: [String]
    let trip: Trip
}

// The trip page Abroad grows into: a trip abroad and one in the U.S., each
// with its sections in the order the engine gives.
struct Trip: Decodable {
    struct There: Decodable {
        let named: String // "You're in {country}"
        let plain: String
        let bestTitle: String
        let packTitle: String
        // Said already: "You're in Japan", and "through Mar 22".
        let line: String?
        let through: String?
    }

    // The trip saved on this phone, as its line on the page.
    struct Saved: Decodable, Equatable {
        let way: String // "abroad" or "us"
        let country: String
        let flag: String
        let line: String // "Japan · Mar 12 to 22"
        let from: String
        let to: String
        let remind: Bool
        let now: Bool
    }

    struct Country: Decodable, Hashable, Identifiable {
        let code: String
        let name: String
        let flag: String
        var id: String { code }
    }

    struct Sheet: Decodable {
        let title: String
        let done: String
        let `where`: String
        let more: String
        let moreTitle: String
        let find: String
        let when: String
        let leave: String
        let back: String
        let remind: String
        let remindLine: String
        let remindOff: String
        let openSettings: String
        let kept: String
        let remove: String
        let removeAsk: String
        let common: [Country]
        let all: [Country]
        let cruise: CruiseSheet
    }

    struct CruiseSheet: Decodable {
        struct Line: Decodable, Hashable, Identifiable {
            let id: String
            let name: String
        }

        let label: String
        let line: String
        let lineTitle: String
        let findLine: String
        let another: String
        let from: String
        let ports: String
        let portsNote: String
        let leave: String
        let nightsFirst: String
        let nightsAfter: String
        let nightsNone: String
        let nightsMore: String
        let lines: [Line]
        let fromCommon: [Country]
        let portCommon: [Country]
        let portAll: [Country]
    }

    struct Cruise: Decodable {
        struct Chip: Decodable, Hashable {
            let text: String
            let tone: String // "plain", "accent" or "positive"
        }

        struct CardPick: Decodable, Identifiable {
            let card: CardRow
            let rate: String
            let chips: [Chip]
            var id: String { card.id }
        }

        struct Book: Decodable {
            let title: String
            let tiles: [TripState.Book]
            let note: String?
        }

        struct Fact: Decodable {
            let title: String
            let text: String
        }

        struct Assumes: Decodable {
            let title: String
            let lines: [String]
        }

        // A fact the line's own pages state: Billed in, Charged or Hold.
        struct AccountFact: Decodable, Identifiable {
            let id: String // "billed", "charged" or "hold"
            let label: String
            let value: String
            let currency: String? // the bill's code, for its symbol
        }

        struct Onboard: Decodable {
            let title: String
            let note: String?
            let label: String
            let pick: CardPick?
            let facts: [AccountFact]
            let howTitle: String
            let rule: Fact?
            let assumes: Assumes
            let sources: [Assumes]
            let confidence: Fact?
        }

        struct Local: Decodable {
            let line: String
            let dollars: String
            let local: String
        }

        struct Group: Decodable, Identifiable {
            let id: String
            let title: String?
            let flags: String
            let note: String?
            let rows: [CardPick]
            let noBackup: String?
            let allCharge: String?
            let local: Local?
        }

        struct Port: Decodable {
            let title: String
            let flags: String
            let stay: String? // "And in Italy before you sail."
            let groups: [Group]
        }

        struct Excursion: Decodable, Identifiable {
            let id: String // "line" or "port"
            let title: String
            let line: String
            let card: CardRow?
            let rate: String?
        }

        struct Excursions: Decodable {
            let title: String
            let rows: [Excursion]
        }

        let line: String
        let flags: String
        let places: String
        let when: String?
        let modeAuto: String?
        let modeOn: String?
        let order: [String]
        let book: Book
        let onboard: Onboard
        let port: Port
        let excursions: Excursions
        let state: TripState
        let how: [String]
    }

    let title: String
    let abroadLabel: String
    let usLabel: String
    let there: There
    let saved: Saved?
    let addDates: String
    let edit: String
    let modeAuto: String?
    let sheet: Sheet
    let abroad: TripState
    let us: TripState
    // A saved cruise: the page in cruise mode.
    let cruise: Cruise?
}

struct TripState: Decodable {
    struct Pair: Decodable {
        struct Card: Decodable, Identifiable {
            let card: CardRow
            let rate: String
            let network: String
            var id: String { card.id }
        }

        let title: String
        let note: String
        let cards: [Card]
        let line: String?
    }

    struct Pack: Decodable, Identifiable {
        let card: CardRow
        let rate: String
        let kind: String?
        let backup: String?
        let network: String?
        var id: String { card.id }
    }

    struct Book: Decodable, Identifiable {
        let key: String
        let label: String
        let card: CardRow?
        let rate: String?
        let via: String?
        let credit: String?
        let creditTerms: String?
        var id: String { key }
    }

    struct Note: Decodable, Identifiable {
        let key: String
        let text: String
        let why: String?
        var id: String { key }
    }

    struct Fee: Decodable {
        let title: String
        let text: String
        let picks: [Book]
    }

    struct Cover: Decodable, Identifiable {
        let id: String // "rental" or "phone", the protection screen it opens
        let title: String
        let tag: String?
        let line: String
    }

    struct Credit: Decodable, Identifiable {
        let cardId: String
        let creditId: String
        let figure: String
        let name: String
        let detail: String
        var id: String { "\(cardId)|\(creditId)" }
    }

    struct There: Decodable, Identifiable {
        let label: String
        let card: CardRow
        let rate: String
        let query: String
        var id: String { label }
    }

    let pair: Pair?
    let localCurrency: String?
    let packTitle: String
    let pack: [Pack]
    let noBackup: String?
    let bookTitle: String
    let bookNote: String?
    let tiles: [Book]
    let rental: Book?
    let notes: [Note]
    let whyLabel: String
    let fee: Fee?
    let coverageTitle: String
    let coverage: [Cover]
    let creditsTitle: String
    let credits: [Credit]
    let whileThereTitle: String
    let whileThere: [There]
    let addCards: String?
    let order: [String]
    let thereOrder: [String]
    let how: [String]
}

struct BillLink: Decodable, Hashable {
    let key: String
    let label: String
}

// The Bills screen: the bills to tap, in groups, and the card for each.
struct BillsScreen: Decodable {
    struct Group: Decodable, Identifiable {
        let name: String
        let count: String?
        let items: [Chip]
        var id: String { name }
    }

    struct Chip: Decodable, Identifiable {
        let key: String
        let label: String
        let on: Bool
        var id: String { key }
    }

    struct Labels: Decodable {
        let yours: String
        let every: String
        let perYear: String
        let toGet: String
        let remove: String
        let payers: String
        let pickAmount: String
    }

    struct Single: Decodable {
        let title: String
        let card: CardRow
        let yearly: String
        let afterFee: String?
    }

    struct Total: Decodable {
        let yearly: String
        let per: String
        let versus: String?
        let fees: String?
    }

    struct Amount: Decodable {
        let label: String
        let given: Double?
        let ask: Bool
        let reset: String
    }

    struct ToGet: Decodable {
        let card: CardRow
        let rate: String
        let gain: String?
        let fee: String?
    }

    struct Row: Decodable, Identifiable {
        let key: String
        let name: String
        let amount: Amount?
        let card: CardRow?
        let rate: String?
        let credit: String?
        let yearly: String?
        let versus: String?
        let none: String?
        let payers: [CardRow]
        let protections: [ProtectionRow]
        let whyTitle: String
        let why: [String]
        let toGet: ToGet?
        var id: String { key }
    }

    struct Choice: Decodable, Identifiable {
        let value: Double
        let label: String
        var id: Double { value }
    }

    let title: String
    let lead: String
    let privacy: String
    let pickTitle: String
    let groups: [Group]
    let picked: [BillPick]
    let scope: Scope
    let canChooseScope: Bool
    let labels: Labels
    let single: Single?
    let listTitle: String?
    let total: Total?
    let rows: [Row]
    let uncounted: String?
    let assumesTitle: String
    let assumes: [String]
    let amounts: [Choice]
}

// A bill tapped on Bills and its amount, kept on this phone and in its iCloud copy.
struct BillPick: Codable, Hashable {
    let key: String
    var monthly: Double?
}

struct ProtectionScreen: Decodable {
    struct Card: Decodable, Identifiable {
        let card: CardRow
        let coverage: String?
        let terms: String
        let rate: String?
        let business: Bool
        let note: String?
        var id: String { card.id }
    }

    struct Answer: Decodable {
        let title: String
        let query: String
    }

    let title: String
    let yoursTitle: String
    let yours: [Card]
    let none: String?
    let everyTitle: String
    let every: [Card]
    let everyOpen: Bool
    let conditionsTitle: String
    let conditions: [String]
    let answer: Answer
    let rateLabel: String
    let businessLabel: String
}

struct BestSetups: Decodable {
    struct Row: Decodable, Identifiable {
        let rank: Int
        let key: String
        let cards: [CardRow]
        let name: String
        let fee: String
        let net: String
        let per: String
        let first: String?
        let split: String?
        let sites: String? // "Flights and hotels → Capital One Travel"
        let lines: [String]
        let warnings: [String]
        let eligibility: String?
        let ask: AskRow?
        var id: String { key }
    }

    let title: String
    let basis: String
    let singlesTitle: String
    let singles: [Row]
    let pairsTitle: String
    let pairsNote: String?
    let pairs: [Row]
    let members: [String]
    struct MemberRow: Decodable, Identifiable {
        let membership: String
        let card: CardRow
        let net: String
        let per: String
        var id: String { card.id }
    }
    let memberRows: [MemberRow]
    let membersTitle: String
    let about: String
    let howTitle: String
    let how: [String]
    let filters: FilterMenu
    let callout: String?
    let held: String
}

struct CardIndex: Decodable {
    let title: String
    let searchPrompt: String
    let lead: String
    let art: String
    let none: String
    let rules: NextCard.Link
    let groups: [CardGroups.Group]
}

struct BonusRules: Decodable {
    struct Row: Decodable, Identifiable {
        let card: CardRow
        let label: String
        let detail: String
        let quote: String?
        let yours: String?
        let ask: AskRow?
        var id: String { card.id }
    }

    struct Group: Decodable, Identifiable {
        let id: String
        let title: String
        let rows: [Row]
    }

    struct Had: Decodable {
        let link: String
        let rest: String
    }

    let title: String
    let lead: [String]
    let had: Had
    let column: String
    let searchPrompt: String
    let none: String
    let groups: [Group]
}

// Whether the fee is worth it: the section as it opens, and the engine's
// working (`basis`, kept as the engine wrote it) that each tap hands back
// to `feeCheckView`.
struct FeeCheck {
    let section: FeeCheckSection
    let basis: Data?
    // Whether the basis was worked out for a card in the wallet.
    let held: Bool?

    init(_ data: Data) throws {
        section = try JSONDecoder().decode(FeeCheckSection.self, from: data)
        let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let basis = object?["basis"] as? [String: Any]
        self.basis = try basis.map { try JSONSerialization.data(withJSONObject: $0) }
        held = basis?["held"] as? Bool
    }
}

struct FeeCheckSection: Decodable {
    let title: String
    let view: FeeCheckScreen?
    let countedTitle: String
    let notCountedTitle: String
}

// "Is the fee worth it?": what covers the fee, as `src/engine/fee-check.ts`
// says it, with the legend's dollars written out.
struct FeeCheckScreen: Decodable, Equatable {
    struct Option: Decodable, Equatable, Identifiable {
        let id: String
        let name: String
    }

    // "Compared with": the person's cards or a no-fee 2% card.
    struct Against: Decodable, Equatable {
        let label: String
        let options: [Option]
        let selected: String
    }

    // Less / Typical / More, or how much the person uses the card's brand.
    struct Tap: Decodable, Equatable {
        let kind: String
        let ask: String
        let options: [Option]
        let selected: String
        let hint: String
        let short: String // what the choice means, beside the question
    }

    // What covers the fee, in whole dollars, in the bar's order.
    struct Part: Decodable, Equatable, Hashable {
        let kind: String // "credits", "points", "earning", "perks"
        let label: String
        let value: Double
    }

    struct Potential: Decodable, Equatable {
        let label: String
        let value: Double
    }

    struct Legend: Decodable, Equatable, Hashable {
        let kind: String // a part's kind, or "potential"
        let label: String
        let value: String
    }

    struct FeeLegend: Decodable, Equatable {
        let label: String
        let value: String
    }

    struct Zero: Decodable, Equatable {
        let line: String
        let note: String
    }

    struct Rows: Decodable, Equatable {
        struct Item: Decodable, Equatable, Hashable {
            let label: String
            let detail: String
            let value: String
            let zero: Bool
        }

        let title: String
        let items: [Item]
    }

    struct NotCounted: Decodable, Equatable {
        let shown: [String]
        let more: [String]
    }

    // The engine's words over the credit picker.
    struct Credits: Decodable, Equatable {
        let title: String
        let summary: String
    }

    struct Display: Decodable, Equatable {
        let scenario: String?
        let basis: String?
        let warnings: [String]
    }

    let display: Display
    let headline: String
    let result: String
    let resultNote: String
    let kind: String // "worth", "even", "not"
    let zero: Zero?
    let parts: [Part]
    let covered: Double
    let fee: Double
    let potential: Potential?
    let against: Against?
    let tap: Tap?
    let rows: Rows
    let notCounted: NotCounted?
    let breakEven: String?
    // A held card's credits not yet marked, counted: "Counting its $424 in
    // credits, it would be $308 ahead."
    let ifMarkedLine: String?
    let credits: Credits?
    let counted: [String]
    let legend: [Legend]
    // Over the two bars: "Earns" and its total, then "Fee" and the fee.
    let earns: FeeLegend
    let feeLegend: FeeLegend
    let spoken: String
    // "and 4 more": the perks not shown, a tap away; "Show fewer" folds them.
    let more: String?
    let fewer: String
    // A card not held: its credits to try here, none of it saved.
    let marks: CreditMarks?
}

struct About: Decodable {
    struct Data: Decodable {
        let label: String
        let detail: String
        let refused: String?
    }

    struct Link: Decodable, Identifiable {
        let id: String
        let title: String
        let detail: String?
        let url: String
    }

    let title: String
    let lead: String
    let data: Data
    let app: String
    let privacy: String
    let links: [Link]
    let notes: [String]
}

// Outside the app: Siri's answer, the stores Spotlight knows, and reminders.
// Decoded off the main actor, in App Intents and the scheduler.

nonisolated struct Brief: Decodable {
    let query: String
    let title: String
    let subtitle: String?
    let label: String?
    let name: String?
    let detail: String?
    let reason: String?
    let site: String? // "Only for hotels booked through Capital One Travel."
    let art: CardArt?
    let accepts: String?
    let note: String?
    let spoken: String
}

nonisolated struct Places: Decodable {
    struct Place: Decodable {
        let text: String
        let kind: Suggestion.Kind
        let detail: String?
        let keywords: [String]
    }

    let places: [Place]
}

nonisolated struct Reminders: Decodable {
    struct Item: Decodable {
        let id: String
        let cardId: String
        let focus: SettingsFocus?
        let title: String
        let card: String
        let body: String
        let due: String
        let remindOn: String
        let opens: Opens
    }

    // One morning's notification: a lone reminder, or several as one.
    struct Morning: Decodable {
        let id: String
        let on: String
        let items: [String]
        let title: String
        let card: String?
        let body: String
        let cardId: String?
        let focus: SettingsFocus?
        let opens: Opens
    }

    // What a tapped reminder opens: the card's settings, its fee section,
    // or for several at once the to-do.
    nonisolated enum Opens: String, Decodable {
        case settings
        case keep
        case todo
        case trip
        case dayOne = "day-one"
    }

    let reminders: [Item]
    let mornings: [Morning]
}

// A welcome bonus's spending still to do, and whether it's on pace.
struct Pace: Decodable, Hashable {
    let text: String
    let behind: Bool
}

// A big purchase coming up: the events and amounts to tap, where the
// event's purchases code, and the welcome offers the amount unlocks.
struct BigPurchase: Decodable {
    struct Choice: Decodable, Identifiable, Hashable {
        let id: String
        let label: String
        let on: Bool
    }

    struct Amount: Decodable, Identifiable, Hashable {
        let value: Int
        let label: String
        let on: Bool
        var id: Int { value }
    }

    struct Event: Decodable {
        struct Row: Decodable, Identifiable {
            let id: String
            let label: String
            let codes: String
            let card: String?
            let rate: String?
        }

        let name: String
        let answer: String
        let codesTitle: String
        let rows: [Row]
        let notes: [String]
    }

    struct Row: Decodable, Identifiable {
        let rank: Int
        let card: CardRow
        let value: String
        let terms: String
        let worth: String
        let membership: String?
        let note: String?
        let ask: AskRow?
        var id: String { card.id }
    }

    let title: String
    let lead: String
    let eventsLabel: String
    let events: [Choice]
    let amountLabel: String
    let amounts: [Amount]
    let monthsLabel: String
    let months: [Amount]
    let kinds: [Choice]
    let event: Event?
    let prompt: String?
    let count: String?
    let empty: String?
    let rows: [Row]
    let moreLabel: String?
    let leftOutTitle: String? // "4 offers left out", opening leftOut
    let leftOut: String?
    let assumes: String
    let assumesTitle: String
    let mayDiffer: String
}

// What the phone keeps for a watched offer (the engine's WatchedOffer), and
// the news new card data brings.
struct WatchedOffer: Codable, Hashable {
    let id: String
    let value: Double?
    let terms: String?
    let notified: String?
}

struct OfferNews: Decodable {
    struct News: Decodable {
        let cardId: String
        let title: String
        let body: String
    }

    let news: [News]
    let watched: [WatchedOffer]
}

// What issuers changed on the saved cards lately (`whatChanged` in
// ios/engine/entry.ts).
struct WhatChanged: Decodable {
    struct Change: Decodable, Identifiable {
        struct Source: Decodable {
            let url: String
            let label: String
        }

        let id: String
        let cardId: String
        let card: String
        let what: String
        let date: String
        let source: Source?
        let art: CardArt
    }

    let title: String
    let lead: String
    let empty: String
    let changes: [Change]
}

// The one notification after new card data, if any (`cardNews`).
nonisolated struct CardNewsResult: Decodable {
    struct News: Decodable {
        let title: String
        let body: String
        let cardIds: [String]
    }

    let news: News?
}
