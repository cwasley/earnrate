import Foundation

// A bank app's purchase alert, as Shortcuts' Notification automation hands
// it over. Only the store and the amount come out; the alert's text is never
// kept. Foundation only: tests/ios-bank-alert.test.ts compiles this file alone.
struct BankAlert: Equatable {
    let store: String
    let amount: Double
    let bank: String?

    // Nil for anything that isn't a completed purchase in dollars (a decline,
    // refund, payment, fraud question or another currency) and for text no
    // pattern knows.
    static func read(title: String, body: String) -> BankAlert? {
        // Card endings go first, before the text is looked at at all.
        let text = dropCardDigits(clean("\(title)\n\(body)"))
        if matches(notAPurchase, text) || matches(otherCurrency, text) { return nil }
        for pattern in patterns {
            guard let found = first(pattern, in: text),
                  let amount = dollars(found["amount"]),
                  let store = storeName(found["store"]) else { continue }
            return BankAlert(store: store, amount: amount, bank: bank(in: text))
        }
        return nil
    }

    // MARK: Patterns

    private static let money = #"(?<![A-Za-z])(?:\$|USD\s?)\s?(?<amount>\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)"#
    private static let storeText = #"(?<store>[^\n,;!?]{2,60}?)"#
    private static let storeEnd = #"(?=\s+(?:on|using|with|was|has|for|from|via)\s|\s*[,;!?\n]|\.(?:\s|$)|\s*\(|\s*$)"#

    // Most specific first. Only Capital One's and Citi's wording was seen in
    // public; the last two are the generic shapes the others are guessed to
    // follow (FINDINGS-SO-FAR.md).
    private static let patterns: [NSRegularExpression] = [
        // Capital One (email): "on {date}, at {store}, a pending authorization
        // or purchase in the amount of ${amount} was placed or charged"
        #"\bat\s+(?<store>[^\n,]{2,60}?),\s+a\s+pending\s+authorization\s+or\s+purchase\s+in\s+the\s+amount\s+of\s+"# + money,
        // Citi: "A $160.00 transaction was made at {store} on card ending in"
        money + #"\s+transaction\s+was\s+made\s+at\s+"# + storeText + storeEnd,
        // "$12.34 transaction|purchase|charge [was made|was approved] at|with {store}"
        money + #"\s+(?:transaction|purchase|charge|payment)(?:\s+(?:was\s+)?(?:made|approved|authorized|posted))?\s+(?:at|with|to)\s+"# + storeText + storeEnd,
        // "{store}: $12.34" style is too loose to trust; "at|with {store} for $12.34"
        #"\b(?:at|with)\s+"# + storeText + #"\s+for\s+"# + money,
    ].map { try! NSRegularExpression(pattern: $0, options: [.caseInsensitive]) }

    private static let notAPurchase = try! NSRegularExpression(pattern: [
        #"\bdeclin"#, #"\bdenied\b"#, #"\bnot\s+(?:been\s+)?(?:approved|authorized)\b"#,
        #"\bcould(?:n't|\s+not)\s+be\s+(?:approved|processed|completed)\b"#,
        #"\brefund"#, #"\breturn(?:ed)?\b"#, #"\brevers(?:al|ed)\b"#, #"\bcredit(?:ed)?\s+(?:of|to\s+your|was|has|posted)"#,
        #"\bpayment\s+(?:received|posted|scheduled|due)\b"#, #"\bdeposit"#, #"\bwithdrawal\b"#, #"\btransfer\b"#,
        #"\bdid\s+you\b"#, #"\bsuspicious\b"#, #"\bfraud\b"#,
    ].joined(separator: "|"), options: [.caseInsensitive])

    private static let otherCurrency = try! NSRegularExpression(
        pattern: #"[€£¥₹₩]|\b(?:(?!US)[A-Z]{1,2}\$|EUR|GBP|CAD|JPY|MXN|AUD|INR|CHF|CNY|KRW)\s?\d|\d\s?(?:EUR|GBP|CAD|JPY|MXN|AUD|INR|CHF|CNY|KRW)\b"#
    )

    private static let banks: [(String, String)] = [
        ("Chase", #"\bchase\b"#), ("Amex", #"\bamerican\s+express\b|\bamex\b"#),
        ("Capital One", #"\bcapital\s+one\b"#), ("Citi", #"\bciti(?:bank)?\b"#),
        ("Discover", #"\bdiscover\b"#), ("Bank of America", #"\bbank\s+of\s+america\b|\bbofa\b"#),
        ("Wells Fargo", #"\bwells\s+fargo\b"#),
    ]

    // MARK: Card digits

    // Any number that could be part of a card: masked endings ("ending in
    // 1234", "...1234", "x1234", "(1234)") and then any run of four or more
    // digits that isn't a dollar amount.
    private static let cardDigits: [NSRegularExpression] = [
        #"\b(?:ending|ends)(?:\s+(?:in|with))?\s*[:#]?\s*[•·*xX.…\s-]*\d{2,6}"#,
        #"\blast\s+(?:4|four)(?:\s+digits)?(?:\s+of\s+your\s+card)?\s*[:#]?\s*[•·*xX.…\s-]*\d{2,6}"#,
        #"\b(?:acct|account|card)\s*(?:no\.?|number|#)?\s*[:#]?\s*[•·*xX.…-]+\s*\d{2,6}"#,
        #"[•·*xX…]{1,}\d{2,6}\b|\.{2,}\s?\d{2,6}\b|[•·*…]{2,}\s?\d{2,6}\b"#,
        #"\(\s*[•·*xX.…-]*\d{4}\s*\)"#,
        #"(?<![\d$.,]|USD\s|USD)\d(?:[\s-]?\d){3,}(?![\d,]|\.\d)"#,
    ].map { try! NSRegularExpression(pattern: $0, options: [.caseInsensitive]) }

    static func dropCardDigits(_ text: String) -> String {
        var text = text
        for pattern in cardDigits {
            text = pattern.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: " ")
        }
        return text.replacingOccurrences(of: #"[ \t]+"#, with: " ", options: .regularExpression)
    }

    // MARK: Helpers

    private static func clean(_ text: String) -> String {
        text.replacingOccurrences(of: "\u{00A0}", with: " ")
            .replacingOccurrences(of: "®", with: "")
            .replacingOccurrences(of: "™", with: "")
    }

    private static func matches(_ pattern: NSRegularExpression, _ text: String) -> Bool {
        pattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) != nil
    }

    private static func first(_ pattern: NSRegularExpression, in text: String) -> [String: String]? {
        guard let m = pattern.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)) else { return nil }
        var found: [String: String] = [:]
        for name in ["store", "amount"] {
            let r = m.range(withName: name)
            if r.location != NSNotFound, let range = Range(r, in: text) { found[name] = String(text[range]) }
        }
        return found
    }

    private static func dollars(_ text: String?) -> Double? {
        guard let text, let value = Double(text.replacingOccurrences(of: ",", with: "")), value > 0, value.isFinite else { return nil }
        return value
    }

    private static func storeName(_ text: String?) -> String? {
        guard let text else { return nil }
        let name = dropCardDigits(text)
            .trimmingCharacters(in: .whitespacesAndNewlines.union(.punctuationCharacters).subtracting(CharacterSet(charactersIn: "&'")))
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
        guard name.count >= 2, name.rangeOfCharacter(from: .letters) != nil else { return nil }
        return name
    }

    private static func bank(in text: String) -> String? {
        banks.first { matches(try! NSRegularExpression(pattern: $0.1, options: [.caseInsensitive]), text) }?.0
    }
}
