import Foundation

struct WhoPaysComparison: Decodable {
    enum Side: String, Decodable {
        case ranked
        case empty
        case invalid
        case invalidBill = "invalid-bill"
    }

    enum Failure: String, Decodable {
        case invalidBill = "invalid-bill"
    }

    struct View: Decodable {
        struct Row: Decodable, Identifiable {
            let owner: String
            let product: String
            let rule: String
            let figure: String
            // What holds for this side's card, drawn under its row.
            let notes: [String]
            let spoken: String
            let art: CardArt?
            // The card's name on its side's tile.
            let tile: String?

            var id: String { owner }
        }

        struct Disclosure: Decodable {
            let title: String
            let expanded: Bool
            let confidence: String
            let lines: [String]
        }

        let headline: String
        let difference: String?
        // The owner whose card the headline picks; nil for a tie or no verdict.
        let winner: String?
        let rows: [Row]
        let conditions: [String]
        let protections: [String]
        let yourCards: String?
        let spoken: String
        let disclosure: Disclosure
    }

    let local: Side
    let other: Side
    // "local", "other", "either" or "undecided".
    let outcome: String
    let repairWallet: Bool
    let needsCategory: Bool
    let view: View?
    let every: Answer?
    let error: Failure?
}
