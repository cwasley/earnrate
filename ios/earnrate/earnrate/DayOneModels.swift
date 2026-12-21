import Foundation

// Day one (the engine's `dayOneScreen`, `dayOneOffer` and their saves in
// ios/engine/day-one.ts): a new card's credits and welcome bonus. Every
// figure and sentence comes from the engine.

nonisolated enum DayOneAnswer: String, Codable, Hashable {
    case used, enrolled, skipped
}

nonisolated enum DayOneState: String, Decodable, Hashable {
    case held, preview, gone, unknown
}

nonisolated struct DayOneCredit: Decodable, Hashable, Identifiable {
    let id: String
    let name: String
    let amount: String
    let term: String
    let yearly: String?
    let action: String
    let answer: DayOneAnswer?
    let state: String?
    let setup: String?
    let told: String
    let lines: [String]
    let yes: String
    let no: String
    let later: String
    let undo: String?
    let spoken: String
}

nonisolated struct DayOneScreen: Decodable, Hashable {
    struct Progress: Decodable, Hashable {
        let done: Int
        let total: Int
        let text: String
    }

    struct Bonus: Decodable, Hashable {
        let title: String
        let line: String
        let done: Bool
    }

    struct How: Decodable, Hashable {
        let title: String
        let lines: [String]
    }

    let state: DayOneState
    let card: CardRow?
    let title: String
    let preview: String?
    let message: String?
    let headline: String?
    let progress: Progress?
    let pendingTitle: String
    let pending: [DayOneCredit]
    let reminderCredit: String?
    let reviewedTitle: String
    let reviewed: [DayOneCredit]
    let footnote: String?
    let bonus: Bonus?
    let how: How?
    let privacy: String?
    let add: String?
    let done: String
}

// Any JSON value, handed back to the engine as it came: the saved bonus the
// offer editor opened on.
nonisolated indirect enum DayOneJSON: Codable, Hashable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([DayOneJSON])
    case object([String: DayOneJSON])

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if value.decodeNil() { self = .null }
        else if let b = try? value.decode(Bool.self) { self = .bool(b) }
        else if let n = try? value.decode(Double.self) { self = .number(n) }
        else if let s = try? value.decode(String.self) { self = .string(s) }
        else if let a = try? value.decode([DayOneJSON].self) { self = .array(a) }
        else { self = .object(try value.decode([String: DayOneJSON].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self {
        case .null: try value.encodeNil()
        case .bool(let b): try value.encode(b)
        case .number(let n): try value.encode(n)
        case .string(let s): try value.encode(s)
        case .array(let a): try value.encode(a)
        case .object(let o): try value.encode(o)
        }
    }

    var any: Any {
        switch self {
        case .null: NSNull()
        case .bool(let b): b
        case .number(let n): n
        case .string(let s): s
        case .array(let a): a.map(\.any)
        case .object(let o): o.mapValues(\.any)
        }
    }
}

nonisolated enum OfferUnit: String, Codable, Hashable {
    case points, credit, cash
}

// The editor's unsaved terms. Dates are YYYY-MM-DD; amounts in dollars or
// points.
nonisolated struct OfferDraft: Codable, Hashable {
    var opened: String?
    var unit: OfferUnit
    var reward: Double?
    var spend: Double?
    var by: String?
    var spent: Double

    var fields: [String: Any] {
        [
            "opened": opened.map { $0 as Any } ?? NSNull(),
            "unit": unit.rawValue,
            "reward": reward.map { $0 as Any } ?? NSNull(),
            "spend": spend.map { $0 as Any } ?? NSNull(),
            "by": by.map { $0 as Any } ?? NSNull(),
            "spent": spent,
        ]
    }
}

nonisolated struct OfferScenario: Decodable, Hashable {
    let title: String
    let monthly: String
    let result: String
    let fraction: Double
    let reaches: Bool
}

nonisolated struct DayOneOffer: Decodable, Hashable {
    struct Published: Decodable, Hashable {
        let reward: String
        let terms: String
        let varies: String?
    }

    struct Saved: Decodable, Hashable {
        let reward: String
        let terms: String
    }

    struct Opened: Decodable, Hashable {
        let label: String
        let value: String?
    }

    struct Plan: Decodable, Hashable {
        let title: String
        let pace: String
        let line: String
    }

    struct Line: Decodable, Hashable {
        let label: String
        let value: String
    }

    struct Bills: Decodable, Hashable {
        let title: String
        let line: String
        let rows: [Line]
    }

    struct Section: Decodable, Hashable {
        let title: String
        let text: String
    }

    struct How: Decodable, Hashable {
        let title: String
        let sections: [Section]
    }

    struct Unit: Decodable, Hashable {
        let unit: OfferUnit
        let label: String
    }

    struct Labels: Decodable, Hashable {
        let opened: String
        let spend: String
        let by: String
        let spent: String
    }

    struct Editor: Decodable, Hashable {
        let title: String
        let lead: String
        let units: [Unit]
        let draft: OfferDraft
        let savedBonus: DayOneJSON?
        let offerBy: String?
        let labels: Labels
        let rewardNeeded: String?
        let privacy: String
        let save: String
        let cancel: String
    }

    let state: DayOneState
    let card: CardRow?
    let title: String
    let message: String?
    let preview: String?
    let published: Published?
    let noPublished: String?
    let saved: Saved?
    let opened: Opened?
    let status: String?
    let question: String?
    let scenarios: [OfferScenario]
    let plan: Plan?
    let bills: Bills?
    let how: How
    let confirm: String?
    let enter: String?
    let editor: Editor?
}

// A refused offer save; `confirm` when it only needs the person to accept a
// new spend-by day first.
nonisolated struct OfferSaveRefusal: Error, Hashable {
    let error: String
    let confirm: Bool
}

// The one offer after an Add cards batch (the engine's `dayOneInvitation`).
nonisolated struct DayOneInvitation: Decodable, Hashable, Identifiable {
    struct Card: Decodable, Hashable {
        let card: CardRow
        let headline: String?
        let line: String
        let spoken: String
    }

    let title: String
    let cards: [Card]
    let setUp: String
    let later: String

    var id: String { cards.map(\.card.id).joined(separator: ",") }
}
