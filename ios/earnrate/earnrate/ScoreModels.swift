import Foundation

// The earnrate score as the engine's `walletScore` hands it to the screens,
// every string already worded. The call returns null with no cards. An
// unanswered credit counts as not used; `credits` holds the credits step's
// words while any is.
struct WalletScore: Codable, Hashable, Identifiable {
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
        let detail: String // under the title; "" for none
        let tag: String? // this quarter's to-dos: "This quarter · by Dec 14"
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
    let share: Share
    let dataChanged: String
    // The number came first: the card to add's points are still being
    // worked out, so its raise-it row has none yet and `cardPoints` is empty.
    // Cleared when they can't be worked out (`AppModel.cardPart`).
    var cardPending: Bool?

    var id: String { "\(version)|\(credits?.unanswered ?? 0)|\(score ?? 0)" }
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

    // What lands after the sample on `debug:score-recalc` and
    // `score-recalc-quick` (the same rank, 88 to 89) and `score-recalc-roll`
    // and `score-recalc-quick-roll` (4x to 5x, at 91).
    static func debugLanded(_ detail: String?) -> WalletScore? {
        var json = sampleJSON
        func swap(_ old: String, _ new: String) { json = json.replacingOccurrences(of: old, with: new) }
        switch detail {
        case "score-recalc", "score-recalc-quick":
            swap(#""score": 88,"#, #""score": 89,"#)
            swap("earnrate score 88 out of 100", "earnrate score 89 out of 100")
            swap(#""points": 2, "text": "2 points to 5x""#, #""points": 1, "text": "1 point to 5x""#)
            swap("3 of 4 used", "4 of 4 used")
        case "score-recalc-roll", "score-recalc-quick-roll":
            swap(#""score": 88,"#, #""score": 91,"#)
            swap("earnrate score 88 out of 100", "earnrate score 91 out of 100")
            // The rank's own lines: each in the list of ranks ends otherwise.
            swap("\"spoken\": \"earnrate rank 4x\",\n", "\"spoken\": \"earnrate rank 5x\",\n")
            swap("\"id\": \"4x\", \"from\": 80, \"to\": 89, \"spoken\": \"earnrate rank 5x\"", "\"id\": \"5x\", \"from\": 90, \"to\": 96, \"spoken\": \"earnrate rank 5x\"")
            swap("4x now\", \"text\": \"Your cards earn 80% or more of what they could for your spending.\" }\n", "5x now\", \"text\": \"Your cards earn 90% or more of what they could for your spending.\" }\n")
            swap(#""next": { "rank": "5x", "points": 2, "text": "2 points to 5x" }"#, #""next": { "rank": "10x", "points": 6, "text": "6 points to 10x" }"#)
        case "score-card-zero":
            return decode(cardZeroJSON(pending: false))
        default:
            return nil
        }
        return decode(json)
    }

    // The sample whose card to add adds no points: still pending, or landed.
    private static func cardZeroJSON(pending: Bool) -> String {
        var json = sampleJSON.replacingOccurrences(
            of: #""tag": null, "points": "+6","#,
            with: #""tag": null, "points": null,"#
        )
        if pending {
            json = json.replacingOccurrences(of: #""version": "#, with: #""cardPending": true, "version": "#)
        }
        return json
    }

    // What a score debug screen (`-EarnrateOpen debug:score…`) draws.
    static func debugSample(_ detail: String?) -> WalletScore? {
        guard let detail, detail.hasPrefix("score") else { return nil }
        switch detail {
        case "score-credits": return creditsSample
        case "score-card-zero": return decode(cardZeroJSON(pending: true))
        default: return sample
        }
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
      "sentence": "Your cards, as set up today, earn $644 a year after fees. With your 2 to-dos done and the best card added, they'd earn $729.",
      "rows": {
        "setUp": { "label": "Set up", "value": "2 to-dos", "detail": "", "opens": { "kind": "todo" } },
        "credits": { "label": "Credits", "value": "3 of 4 used", "detail": "$320 a year", "opens": { "kind": "credits" } },
        "cards": { "label": "Cards", "value": "One worth adding", "detail": "Chase Freedom Unlimited", "opens": { "kind": "card", "cardId": "chase-freedom-unlimited" } }
      },
      "raise": {
        "title": "Raise your score",
        "rows": [
          {
            "id": "activate:chase-freedom-flex:q4", "kind": "todo",
            "title": "Activate Chase Freedom Flex", "detail": "", "tag": "This quarter · by Dec 14", "points": "+3",
            "label": "Activate Chase Freedom Flex this quarter, by Dec 14, 3 points",
            "opens": { "kind": "settings", "cardId": "chase-freedom-flex", "focus": "activations" }
          },
          {
            "id": "pick:bank-of-america-customized-cash-rewards", "kind": "todo",
            "title": "Pick your Bank of America Customized Cash Rewards category", "detail": "", "tag": null, "points": "+2",
            "label": "Pick your Bank of America Customized Cash Rewards category, 2 points",
            "opens": { "kind": "settings", "cardId": "bank-of-america-customized-cash-rewards", "focus": "picks" }
          },
          {
            "id": "card:chase-freedom-unlimited", "kind": "card",
            "title": "A card to add · Chase Freedom Unlimited", "detail": "", "tag": null, "points": "+6",
            "label": "A card to add, Chase Freedom Unlimited, 6 points",
            "opens": { "kind": "card", "cardId": "chase-freedom-unlimited" }
          }
        ]
      },
      "how": {
        "title": "How this is worked out",
        "lines": [
          "$644 ÷ $729 = 88 out of 100",
          "100 means your cards with your 2 to-dos done and the best card added",
          "A card to add counts once it adds $25 a year or more",
          "Both figures count only the credits you've marked used"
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
      "share": {
        "title": "My earnrate score: 88",
        "untitled": "My earnrate rank",
        "cardsSwitch": "Show my cards",
        "scoreSwitch": "Show my score",
        "footer": "earnrate.dev/rate",
        "url": "https://earnrate.dev/rate",
        "cards": [
          { "cardId": "amex-gold", "name": "Amex Gold", "art": { "color": "#d4af6a", "chip": "#d9c08a", "light": true } },
          { "cardId": "chase-freedom-flex", "name": "Freedom Flex", "art": { "color": "#22314f", "chip": "#d9c08a", "light": false } },
          { "cardId": "bank-of-america-customized-cash-rewards", "name": "BofA Customized Cash", "art": { "color": "#c8102e", "chip": "#d9c08a", "light": false } }
        ]
      },
      "dataChanged": "Card terms changed since your last score."
    }
    """#

    static let creditsSampleJSON = #"""
    {
      "version": "2026.12.08.2",
      "credits": {
        "title": "Answer your credits",
        "lead": "Tap the credits you use. The rest count as not used.",
        "cardIds": ["amex-platinum", "amex-gold"],
        "unanswered": 5,
        "button": "See your earnrate score"
      },
      "score": 84,
      "outOf": "out of 100",
      "label": "earnrate score 84 out of 100",
      "notCredit": "It's not a credit score: it rates what your cards earn.",
      "rank": {
        "id": "4x", "from": 80, "to": 89, "spoken": "earnrate rank 4x",
        "moveUp": { "title": "You're earnrate 4x now", "text": "Your cards earn 80% or more of what they could for your spending." }
      },
      "next": { "rank": "5x", "points": 6, "text": "6 points to 5x" },
      "sentence": "Your cards, as set up today, earn $1,489 a year after fees. With your to-do done and the best card added, they'd earn $1,772.",
      "rows": {
        "setUp": { "label": "Set up", "value": "1 to-do", "detail": "", "opens": { "kind": "todo" } },
        "credits": { "label": "Credits", "value": "5 to answer", "detail": "$1,240 a year so far", "opens": { "kind": "credits" } },
        "cards": { "label": "Cards", "value": "One worth adding", "detail": "Chase Freedom Unlimited", "opens": { "kind": "card", "cardId": "chase-freedom-unlimited" } }
      },
      "raise": {
        "title": "Raise your score",
        "rows": [
          {
            "id": "credits", "kind": "credits",
            "title": "Answer 5 credits", "detail": "They don't count until you do", "tag": null, "points": null,
            "label": "Answer 5 credits. They don't count until you do",
            "opens": { "kind": "credits" }
          },
          {
            "id": "activate:chase-freedom-flex:q4", "kind": "todo",
            "title": "Activate Chase Freedom Flex", "detail": "", "tag": "This quarter · by Dec 14", "points": "+3",
            "label": "Activate Chase Freedom Flex this quarter, by Dec 14, 3 points",
            "opens": { "kind": "settings", "cardId": "chase-freedom-flex", "focus": "activations" }
          },
          {
            "id": "card:chase-freedom-unlimited", "kind": "card",
            "title": "A card to add · Chase Freedom Unlimited", "detail": "", "tag": null, "points": "+2",
            "label": "A card to add, Chase Freedom Unlimited, 2 points",
            "opens": { "kind": "card", "cardId": "chase-freedom-unlimited" }
          }
        ]
      },
      "how": {
        "title": "How this is worked out",
        "lines": [
          "$1,489 ÷ $1,772 = 84 out of 100",
          "100 means your cards with your to-do done and the best card added",
          "A card to add counts once it adds $25 a year or more",
          "Both figures count only the credits you've marked used"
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
      "cardPoints": [],
      "share": {
        "title": "My earnrate score: 84",
        "untitled": "My earnrate rank",
        "cardsSwitch": "Show my cards",
        "scoreSwitch": "Show my score",
        "footer": "earnrate.dev/rate",
        "url": "https://earnrate.dev/rate",
        "cards": [
          { "cardId": "amex-platinum", "name": "Amex Platinum", "art": { "color": "#b9bcc0", "chip": "#d9c08a", "light": true } },
          { "cardId": "amex-gold", "name": "Amex Gold", "art": { "color": "#d4af6a", "chip": "#d9c08a", "light": true } },
          { "cardId": "chase-freedom-flex", "name": "Freedom Flex", "art": { "color": "#22314f", "chip": "#d9c08a", "light": false } }
        ]
      },
      "dataChanged": ""
    }
    """#
}
#endif
