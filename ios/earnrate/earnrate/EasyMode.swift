import Foundation

// Easy mode's rules: the card for everything else and, optionally, one card
// for up to two purchases. Product ids and purchase keys only.
nonisolated struct EasyMapping: Codable, Hashable {
    struct Exception: Codable, Hashable {
        let cardId: String
        let keys: [String]
    }

    let defaultId: String
    var exception: Exception?

    var fields: [String: Any] {
        var fields: [String: Any] = ["defaultId": defaultId]
        if let exception { fields["exception"] = ["cardId": exception.cardId, "keys": exception.keys] }
        return fields
    }
}

nonisolated struct EasyRule: Decodable, Hashable {
    let purchase: String
    let card: String
    let art: CardArt
    // The Abroad rule's only: set when its card still costs more than it
    // earns there ("Costs 1%", "3% fee").
    var cost: String? = nil
    var fee: String? = nil
}

nonisolated struct EasyLine: Decodable, Hashable {
    let label: String
    let value: String
}

nonisolated struct EasyDetails: Decodable, Hashable {
    struct Gap: Decodable, Hashable {
        struct Row: Decodable, Hashable {
            let label: String
            let value: String
            let note: String
        }

        let title: String
        let rows: [Row]
    }

    struct Rule: Decodable, Hashable {
        let purchase: String
        let card: String
        let how: String
        let earned: String
        let lines: [String]
    }

    let title: String
    let totals: [EasyLine]
    let gap: Gap?
    let rules: [Rule]
    let assumptions: [EasyLine]
    let notes: [String]
}

// My wallet's Easy mode row and, with rules on, the sheet that shows them
// (the engine's `easyWallet`).
nonisolated struct EasyWallet: Decodable, Hashable {
    struct Row: Decodable, Hashable {
        let title: String
        let subtitle: String
        let on: Bool
        let turnOff: String?
        let spoken: String
    }

    struct Sheet: Decodable, Hashable {
        let title: String
        let tag: String
        let scope: String
        let rules: [EasyRule]
        let abroad: EasyRule?
        let full: String
        let spoken: String
    }

    let row: Row
    let sheet: Sheet?
}

// What the engine's `easyModeScreen` returns once the search is done: the
// rules for the saved cards, a preview across every card when none are
// saved, or why there's no estimate.
nonisolated struct EasyPlan: Decodable, Hashable {
    struct Headline: Decodable, Hashable {
        let value: String
        let label: String
    }

    struct Alternative: Decodable, Hashable {
        let mapping: EasyMapping
        let text: String
        let action: String
    }

    let title: String
    let mapping: EasyMapping
    let rules: [EasyRule]
    let headline: Headline
    let amounts: [String]
    let scope: String
    let spoken: String
    let details: EasyDetails
    let detailsTitle: String
    let spendingTitle: String
    // Nil for one saved card: its preview has no Turn on.
    let action: String?
    let privacy: String
    var alternative: Alternative?
}

nonisolated struct EasyUnavailable: Decodable, Hashable {
    let code: String
    let message: String
    let savedChoice: Bool
}

nonisolated enum EasyModeText: Decodable, Hashable {
    case held(EasyPlan)
    case catalog(EasyPlan)
    case unavailable(EasyUnavailable)

    private enum Key: CodingKey { case kind }

    init(from decoder: Decoder) throws {
        let kind = try decoder.container(keyedBy: Key.self).decode(String.self, forKey: .kind)
        switch kind {
        case "held": self = .held(try EasyPlan(from: decoder))
        case "catalog": self = .catalog(try EasyPlan(from: decoder))
        case "unavailable": self = .unavailable(try EasyUnavailable(from: decoder))
        default:
            throw DecodingError.dataCorrupted(.init(codingPath: [Key.kind], debugDescription: "Unknown Easy mode answer \(kind)"))
        }
    }

    var plan: EasyPlan? {
        switch self {
        case .held(let plan), .catalog(let plan): plan
        case .unavailable: nil
        }
    }
}

// What an answer was worked out from. A result whose stamp no longer
// matches is thrown away, and a Turn on from it is refused. The wallet's
// bytes count, not only its revision: a save lands before the revision
// moves.
nonisolated struct EasyStamp: Equatable {
    let wallet: Int
    let walletFile: Data?
    let spending: Int
    let data: String
    let day: String
    let choice: Int
}

nonisolated struct EasyResult: Equatable {
    let text: EasyModeText
    let stamp: EasyStamp
}

nonisolated enum EasyFailure: LocalizedError, Equatable {
    case locked, failed, changed

    var errorDescription: String? {
        switch self {
        case .locked: "Unlock your iPhone to change Easy mode."
        case .failed: "Easy mode couldn't be saved. Try again."
        case .changed: "Your cards or spending changed. Check the new estimate."
        }
    }
}
