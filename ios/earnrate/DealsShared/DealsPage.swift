import Foundation

// What the engine reads (src/engine/deals.ts). Every key is always present, so
// a missing value is written as null.
nonisolated struct DealsPage: Encodable, Equatable, Sendable {
    enum Kind: String, Encodable, Sendable { case offers, added }
    enum Status: String, Encodable, Sendable { case full, partial }

    let bank: DealsBank
    let page: Kind
    let status: Status
    let pageSays: Int?
    let deals: [PageDeal]
    // Every deal was on the page, also where `status` is partial because of
    // other text on it. Only for the sheet's words: the engine refuses a share
    // with a key it doesn't know.
    var reachedEnd = false

    private enum Key: CodingKey { case format, bank, page, status, pageSays, deals }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(1, forKey: .format)
        try c.encode(bank, forKey: .bank)
        try c.encode(page, forKey: .page)
        try c.encode(status, forKey: .status)
        try c.encode(pageSays, forKey: .pageSays)
        try c.encode(deals, forKey: .deals)
    }
}

nonisolated struct PageDeal: Encodable, Equatable, Sendable {
    enum Channel: String, Encodable, Sendable { case online, inStore = "in_store" }

    var store: String
    var amount: String
    var terms: String?
    var ends: String?
    var added: Bool?
    var channel: Channel?

    private enum Key: CodingKey { case store, amount, terms, ends, added, channel }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(store, forKey: .store)
        try c.encode(amount, forKey: .amount)
        try c.encode(terms, forKey: .terms)
        try c.encode(ends, forKey: .ends)
        try c.encode(added, forKey: .added)
        try c.encode(channel, forKey: .channel)
    }
}

// Counts only, for the bank's row and Report a problem: never a store or page text.
nonisolated struct DealsRefusal: Encodable, Equatable, Sendable {
    enum Reason: String, Encodable, Sendable {
        case unsupported
        case signedOut = "signed_out"
        case nothing
        case tooLittle = "too_little"
    }

    let reason: Reason
    var bank: DealsBank?
    var read = 0
    var unreadable = 0
    var pageSays: Int?

    private enum Key: CodingKey { case format, refused, bank, read, unreadable, pageSays }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(1, forKey: .format)
        try c.encode(reason, forKey: .refused)
        try c.encode(bank, forKey: .bank)
        try c.encode(read, forKey: .read)
        try c.encode(unreadable, forKey: .unreadable)
        try c.encode(pageSays, forKey: .pageSays)
    }
}

nonisolated enum DealsRead: Encodable, Equatable, Sendable {
    case page(DealsPage)
    case refused(DealsRefusal)

    func encode(to encoder: Encoder) throws {
        switch self {
        case .page(let page): try page.encode(to: encoder)
        case .refused(let refusal): try refusal.encode(to: encoder)
        }
    }
}

// A new bank needs a case here, its reader file, and its domain in PageReader.js.
nonisolated enum DealsBank: String, Encodable, Sendable {
    case chase, usbank

    var reader: any BankReader.Type {
        switch self {
        case .chase: ChaseReader.self
        case .usbank: USBankReader.self
        }
    }
}

nonisolated struct BankRules: Sendable {
    // The page's own numbers count a deal once for each section it's in.
    var countsRepeats: Bool
    // Only a box with one of the bank's own tile marks is a deal, not an ad.
    var needsTileMark: Bool
    // Full only when the page's count of all its deals matches what was read.
    var needsCount: Bool
    // The name of a tab or heading that holds every deal, without its count.
    var everything: NSRegularExpression
    // With the tab for every deal on, groups that each hold what their own
    // heading counts are proof of a full page too.
    var groupsProve = false
    // Lines of the bank's own page that say nothing of which deals it lists.
    var ownLines: NSRegularExpression?
}

nonisolated protocol BankReader {
    static var rules: BankRules { get }
    // Nil unless the box itself says so.
    static func added(_ box: BoxStatus) -> Bool?
}

nonisolated enum DealsReader {
    // `json` is the string PageReader.js hands back under "json".
    static func read(_ json: String, rules: BankRules? = nil) -> DealsRead {
        guard let sent = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any], sent["failed"] == nil
        else { return .refused(DealsRefusal(reason: .nothing)) }
        guard let bank = (sent["bank"] as? String).flatMap(DealsBank.init) else {
            return .refused(DealsRefusal(reason: .unsupported))
        }
        guard let tree = sent["tree"] as? [Any] else { return .refused(DealsRefusal(reason: .nothing, bank: bank)) }
        if sent["signIn"] as? Bool == true { return .refused(DealsRefusal(reason: .signedOut, bank: bank)) }
        return TreeParser(tree, bank, rules ?? bank.reader.rules).read(cutShort: sent["cutShort"] as? Bool == true)
    }
}
