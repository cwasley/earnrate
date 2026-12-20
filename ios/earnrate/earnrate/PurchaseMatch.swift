import CryptoKit
import Foundation

enum PurchaseMatch {
    struct Manual: Encodable {
        let id: UUID
        let date: Date
        let merchant: String
        let amount: Double
        let card: String
        let kind: String?
        let kindFrom: String?
        let abroad: Bool
        let payment: String?
    }

    static func receipt(_ input: some Encodable) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        return Data(SHA256.hash(data: try encoder.encode(input)))
    }

    static func candidates(for input: PurchaseEntry, in saved: ApplePayLog.Saved) -> [PurchaseEntry] {
        guard let source = input.spending?.source, let card = input.cardId, input.complete,
              saved.eligible(input), input.spending?.pairedID == nil else { return [] }
        return saved.entries.filter {
            $0.id != input.id && $0.active && $0.complete && saved.eligible($0) &&
            $0.spending?.pairedID == nil && $0.spending?.source != source &&
            $0.cardId == card && ($0.amount * 100).rounded() == (input.amount * 100).rounded() &&
            abs($0.date.timeIntervalSince(input.date)) <= 2 * 60 * 60
        }
    }

    static func knownStore(_ entry: PurchaseEntry) -> String? {
        guard entry.kind == nil, entry.kinds == nil, entry.state != .needsKind else { return nil }
        return entry.merchantId
    }

    static func canAutoPair(_ first: PurchaseEntry, _ second: PurchaseEntry) -> Bool {
        sameStore(first, second) && !needsCheckoutChoice(first, second)
    }

    static func needsCheckoutChoice(_ first: PurchaseEntry, _ second: PurchaseEntry) -> Bool {
        if first.channel != second.channel { return true }
        if let a = first.abroad, let b = second.abroad, a != b { return true }
        let manual = first.spending?.source == .manual ? first : second
        return manual.payment != nil && manual.payment != "apple-pay"
    }

    static func sameStore(_ first: PurchaseEntry, _ second: PurchaseEntry) -> Bool {
        guard let a = knownStore(first), let b = knownStore(second) else { return false }
        // Different hotel brands can share one travel portal merchant ID.
        return a == b && first.store == second.store
    }
}
