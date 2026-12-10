import Foundation

// The earnrate score as the engine's `walletScore` hands it to the screens,
// every string already worded. The call returns null with no cards.
struct WalletScore: Codable, Hashable, Identifiable {
    enum State: String, Codable, Hashable {
        case credits // a held credit is unanswered: no number shown
        case ready
    }

    struct Rank: Codable, Hashable {
        let id: ScoreRank // `id.place` (1…6) is the badge's level
        let from: Int
        let to: Int
        let spoken: String
        let moveUp: MoveUp
    }

    struct MoveUp: Codable, Hashable {
        let title: String
        let text: String
    }

    struct Credits: Codable, Hashable {
        let title: String
        let lead: String
        let cardIds: [String]
        let unanswered: Int
        let button: String
    }

    struct Next: Codable, Hashable {
        let rank: ScoreRank
        let points: Int
        let text: String
    }

    struct Row: Codable, Hashable {
        let label: String
        let value: String
        let detail: String
        let opens: ScoreOpens? // nil with nothing to do there: no tap
    }

    struct Rows: Codable, Hashable {
        let setUp: Row
        let credits: Row
        let cards: Row
    }

    struct Raise: Codable, Hashable {
        let title: String
        let rows: [RaiseRow]
    }

    struct RaiseRow: Codable, Hashable, Identifiable {
        enum Kind: String, Codable, Hashable {
            case todo, credits, card
        }

        let id: String
        let kind: Kind
        let title: String
        let points: String? // "+3"; nil on the credits row
        let label: String
        let opens: ScoreOpens
    }

    struct How: Codable, Hashable {
        let title: String
        let lines: [String]
    }

    struct CardPoints: Codable, Hashable {
        let cardId: String
        let points: String
        let label: String
    }

    struct Quarter: Codable, Hashable {
        let id: String // "2026-Q4"
        let label: String
        let due: Int
        let open: Int
        let done: Bool
        let title: String
        let text: String
    }

    struct Share: Codable, Hashable {
        let title: String
        let untitled: String
        let cardsSwitch: String
        let scoreSwitch: String
        let footer: String
        let url: String
        let cards: [ShareCard]
    }

    struct ShareCard: Codable, Hashable {
        let cardId: String
        let name: String
        let art: CardArt
    }

    let version: String
    let state: State
    let credits: Credits?
    let score: Int?
    let outOf: String
    let label: String
    let notCredit: String
    let rank: Rank?
    let next: Next?
    let sentence: String
    let rows: Rows
    let raise: Raise
    let how: How
    let ranks: [Rank]
    let cardPoints: [CardPoints]
    let quarter: Quarter?
    let share: Share
    let dataChanged: String

    var id: String { "\(version)|\(state.rawValue)|\(score ?? 0)" }
}

// Where a score row or raise-it row leads.
enum ScoreOpens: Codable, Hashable {
    case settings(cardId: String, focus: SettingsFocus?)
    case credits // the credits step, Route.scoreCredits
    case next // the Next card tab
    case todo // My wallet's to-do list
    case card(cardId: String) // the card's page, Route.card

    private enum Key: String, CodingKey { case kind, cardId, focus }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Key.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "settings":
            let focus = try c.decodeIfPresent(String.self, forKey: .focus)
            self = .settings(cardId: try c.decode(String.self, forKey: .cardId), focus: focus.flatMap(SettingsFocus.init(rawValue:)))
        case "credits": self = .credits
        case "next": self = .next
        case "todo": self = .todo
        case "card": self = .card(cardId: try c.decode(String.self, forKey: .cardId))
        case let kind:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "No score destination \(kind)")
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        switch self {
        case .settings(let cardId, let focus):
            try c.encode("settings", forKey: .kind)
            try c.encode(cardId, forKey: .cardId)
            try c.encode(focus?.rawValue, forKey: .focus)
        case .credits: try c.encode("credits", forKey: .kind)
        case .next: try c.encode("next", forKey: .kind)
        case .todo: try c.encode("todo", forKey: .kind)
        case .card(let cardId):
            try c.encode("card", forKey: .kind)
            try c.encode(cardId, forKey: .cardId)
        }
    }
}

#if DEBUG
extension WalletScore {
    // A 4x wallet at 88, and a wallet before its credits are answered.
    static let sample = decode(sampleJSON)
    static let creditsSample = decode(creditsSampleJSON)

    // What a score debug screen (`-EarnrateOpen debug:score…`) draws.
    static func debugSample(_ detail: String?) -> WalletScore? {
        guard let detail, detail.hasPrefix("score") else { return nil }
        return detail == "score-credits" ? creditsSample : sample
    }

    private static func decode(_ json: String) -> WalletScore {
        do {
            return try JSONDecoder().decode(WalletScore.self, from: Data(json.utf8))
        } catch {
            fatalError("The score sample doesn't decode: \(error)")
        }
    }

    static let sampleJSON = #"""
    {
      "version": "2026.12.08.2",
      "state": "ready",
      "credits": null,
      "score": 88,
      "outOf": "out of 100",
      "label": "earnrate score 88 out of 100",
      "notCredit": "It's not a credit score: it rates what your cards earn.",
      "rank": {
        "id": "4x", "from": 80, "to": 89, "spoken": "earnrate rank 4x",
        "moveUp": { "title": "You're earnrate 4x now", "text": "Your cards earn 80% or more of what they could for your spending." }
      },
      "next": { "rank": "5x", "points": 2, "text": "2 points to 5x" },
      "sentence": "Your cards, as set up today, earn $644 a year after fees. Fully set up, with the best card to add, they'd earn $729.",
      "rows": {
        "setUp": { "label": "Set up", "value": "2 to-dos", "detail": "", "opens": { "kind": "todo" } },
        "credits": { "label": "Credits", "value": "3 of 4 used", "detail": "$320 a year", "opens": { "kind": "credits" } },
        "cards": { "label": "Cards", "value": "One worth adding", "detail": "", "opens": { "kind": "next" } }
      },
      "raise": {
        "title": "Raise your score",
        "rows": [
          {
            "id": "activate:chase-freedom-flex:q4", "kind": "todo",
            "title": "Activate Chase Freedom Flex this quarter", "points": "+3",
            "label": "Activate Chase Freedom Flex this quarter, 3 points",
            "opens": { "kind": "settings", "cardId": "chase-freedom-flex", "focus": "activations" }
          },
          {
            "id": "pick:bank-of-america-customized-cash-rewards", "kind": "todo",
            "title": "Pick your Bank of America Customized Cash Rewards category", "points": "+2",
            "label": "Pick your Bank of America Customized Cash Rewards category, 2 points",
            "opens": { "kind": "settings", "cardId": "bank-of-america-customized-cash-rewards", "focus": "picks" }
          },
          {
            "id": "card:chase-freedom-unlimited", "kind": "card",
            "title": "A card to add · Chase Freedom Unlimited", "points": "+6",
            "label": "A card to add, Chase Freedom Unlimited, 6 points",
            "opens": { "kind": "card", "cardId": "chase-freedom-unlimited" }
          }
        ]
      },
      "how": {
        "title": "How it's worked out",
        "lines": [
          "$644 ÷ $729 = 88 out of 100",
          "100 means your cards fully set up, plus a card to add",
          "A card to add counts once it adds $25 a year or more"
        ]
      },
      "ranks": [
        { "id": "1x", "from": 0, "to": 49, "spoken": "earnrate rank 1x", "moveUp": { "title": "You're earnrate 1x now", "text": "Your cards earn under half of what they could for your spending." } },
        { "id": "2x", "from": 50, "to": 69, "spoken": "earnrate rank 2x", "moveUp": { "title": "You're earnrate 2x now", "text": "Your cards earn half or more of what they could for your spending." } },
        { "id": "3x", "from": 70, "to": 79, "spoken": "earnrate rank 3x", "moveUp": { "title": "You're earnrate 3x now", "text": "Your cards earn 70% or more of what they could for your spending." } },
        { "id": "4x", "from": 80, "to": 89, "spoken": "earnrate rank 4x", "moveUp": { "title": "You're earnrate 4x now", "text": "Your cards earn 80% or more of what they could for your spending." } },
        { "id": "5x", "from": 90, "to": 96, "spoken": "earnrate rank 5x", "moveUp": { "title": "You're earnrate 5x now", "text": "Your cards earn 90% or more of what they could for your spending." } },
        { "id": "10x", "from": 97, "to": 100, "spoken": "earnrate rank 10x", "moveUp": { "title": "You're earnrate 10x now", "text": "Your cards earn about all they could for your spending." } }
      ],
      "cardPoints": [
        { "cardId": "chase-freedom-unlimited", "points": "+6", "label": "Adds 6 to your earnrate score" }
      ],
      "quarter": {
        "id": "2026-Q4", "label": "Q4 2026", "due": 3, "open": 1, "done": false,
        "title": "This quarter", "text": "2 of 3 done"
      },
      "share": {
        "title": "My earnrate score: 88",
        "untitled": "My earnrate rank",
        "cardsSwitch": "Show my cards",
        "scoreSwitch": "Show my score",
        "footer": "earnrate.dev/rate",
        "url": "https://earnrate.dev/rate#88",
        "cards": [
          { "cardId": "amex-gold", "name": "Amex Gold", "art": { "color": "#d4af6a", "chip": "#d9c08a", "light": true } },
          { "cardId": "chase-freedom-flex", "name": "Freedom Flex", "art": { "color": "#22314f", "chip": "#d9c08a", "light": false } },
          { "cardId": "bank-of-america-customized-cash-rewards", "name": "BofA Customized Cash", "art": { "color": "#c8102e", "chip": "#d9c08a", "light": false } }
        ]
      },
      "dataChanged": "Card terms changed since your last score, and it fell."
    }
    """#

    static let creditsSampleJSON = #"""
    {
      "version": "2026.12.08.2",
      "state": "credits",
      "credits": {
        "title": "Answer your credits first",
        "lead": "Tap the credits you use. The rest count as not used.",
        "cardIds": ["amex-platinum", "amex-gold"],
        "unanswered": 5,
        "button": "See your earnrate score"
      },
      "score": null,
      "outOf": "out of 100",
      "label": "earnrate score",
      "notCredit": "It's not a credit score: it rates what your cards earn.",
      "rank": null,
      "next": null,
      "sentence": "",
      "rows": {
        "setUp": { "label": "Set up", "value": "All set", "detail": "", "opens": null },
        "credits": { "label": "Credits", "value": "5 to answer", "detail": "", "opens": { "kind": "credits" } },
        "cards": { "label": "Cards", "value": "None to add", "detail": "", "opens": { "kind": "next" } }
      },
      "raise": {
        "title": "Raise your score",
        "rows": [
          {
            "id": "credits", "kind": "credits",
            "title": "Answer 5 credits", "points": null,
            "label": "Answer 5 credits",
            "opens": { "kind": "credits" }
          }
        ]
      },
      "how": { "title": "How it's worked out", "lines": [] },
      "ranks": [
        { "id": "1x", "from": 0, "to": 49, "spoken": "earnrate rank 1x", "moveUp": { "title": "You're earnrate 1x now", "text": "Your cards earn under half of what they could for your spending." } },
        { "id": "2x", "from": 50, "to": 69, "spoken": "earnrate rank 2x", "moveUp": { "title": "You're earnrate 2x now", "text": "Your cards earn half or more of what they could for your spending." } },
        { "id": "3x", "from": 70, "to": 79, "spoken": "earnrate rank 3x", "moveUp": { "title": "You're earnrate 3x now", "text": "Your cards earn 70% or more of what they could for your spending." } },
        { "id": "4x", "from": 80, "to": 89, "spoken": "earnrate rank 4x", "moveUp": { "title": "You're earnrate 4x now", "text": "Your cards earn 80% or more of what they could for your spending." } },
        { "id": "5x", "from": 90, "to": 96, "spoken": "earnrate rank 5x", "moveUp": { "title": "You're earnrate 5x now", "text": "Your cards earn 90% or more of what they could for your spending." } },
        { "id": "10x", "from": 97, "to": 100, "spoken": "earnrate rank 10x", "moveUp": { "title": "You're earnrate 10x now", "text": "Your cards earn about all they could for your spending." } }
      ],
      "cardPoints": [],
      "quarter": null,
      "share": {
        "title": "My earnrate rank",
        "untitled": "My earnrate rank",
        "cardsSwitch": "Show my cards",
        "scoreSwitch": "Show my score",
        "footer": "earnrate.dev/rate",
        "url": "https://earnrate.dev/rate",
        "cards": [
          { "cardId": "amex-platinum", "name": "Amex Platinum", "art": { "color": "#b9bcc0", "chip": "#d9c08a", "light": true } },
          { "cardId": "amex-gold", "name": "Amex Gold", "art": { "color": "#d4af6a", "chip": "#d9c08a", "light": true } }
        ]
      },
      "dataChanged": ""
    }
    """#
}
#endif
