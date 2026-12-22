import Foundation

nonisolated func re(_ pattern: String) -> NSRegularExpression {
    try! NSRegularExpression(pattern: pattern, options: [.caseInsensitive])
}

nonisolated extension NSRegularExpression {
    func groups(_ s: String) -> [String]? {
        guard let m = firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: s).map { String(s[$0]) } ?? "" }
    }
    func hits(_ s: String) -> Bool { firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }
    func removed(from s: String) -> String {
        stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "")
    }
}

// Addresses, card endings and long digit runs never leave the reader.
nonisolated enum Scrub {
    static let address = re(#"\b(?:https?://|www\.)\S+|\S*_key=\S*|\S+@\S+\.\S+|\b(?=[0-9a-f]*\d)[0-9a-f]{12,}\b"#)
    static let ending = re(#"\s*\b(?:ending|ends)\s+(?:in|with)\s+[.•*x…]*\s*\d{4,5}\b|[.•*x…]{2,}\s?-?\d{3,6}\b(?!%)"#)
    static let grouped = re(#"\b\d{2,6}(?:[ -]\d{2,6}){2,}\b"#)
    static let number = re(#"(\$\s?)?\d[\d,]*(?:\.\d+)?"#)
    static let fourDigits = re(#"\d{4}"#)
    static let year = re(#"^20[2-4]\d,?$"#)
    static let yearBefore = re(#"(\d[/-]|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2},?\s+)?)$"#)
    static let yearAfter = re(#"^-\d\d-\d\d"#)

    static func line(_ raw: String) -> String {
        var s = ending.removed(from: address.removed(from: raw))
        s = dropping(grouped, from: s) { run, _, _ in run.filter(\.isNumber).count > 8 }
        s = dropping(number, from: s) { run, before, after in
            if run.hasPrefix("$") || !fourDigits.hits(run) { return false }
            return !(year.hits(run) && (yearBefore.hits(before) || yearAfter.hits(after)))
        }
        return s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private static func dropping(
        _ pattern: NSRegularExpression, from s: String, where drops: (String, String, String) -> Bool
    ) -> String {
        var out = s
        for m in pattern.matches(in: s, range: NSRange(s.startIndex..., in: s)).reversed() {
            guard let r = Range(m.range, in: s), let cut = Range(m.range, in: out) else { continue }
            if drops(String(s[r]), String(s[..<r.lowerBound]), String(s[r.upperBound...])) { out.removeSubrange(cut) }
        }
        return out
    }
}

nonisolated enum Words {
    static let money = #"(?:\$\s?[\d,]+(?:\.\d+)?|\d+(?:\.\d+)?\s?%)"#
    static let value = re(money)
    static let shortAmount = re("^(?:(?:earn|get)\\s+)?((?:up to\\s+)?\(money)\\s*(cash back|cash|back|statement credit)?)$")
    static let amountTail = re(#"^(?:cash back|cash|back|statement credit)$"#)
    static let sentence = re("^(?:spend|earn|get|receive|use)\\b.*(?:\(money)|\\d[\\d,]* (?:bonus|points|miles|additional))")
    static let sentenceAmount = re("(?:earn|get|receive)\\s+(?:a |an )?((?:up to )?(?:\(money)|\\d[\\d,]*)\\s*(?:additional |bonus )?(?:points|miles|cash back|back|statement credit))\\b")
    // A label naming a store and its amount together, such as "3 of 86 Fern Bakery 10% cash back".
    static let inLabel = re("^(?:\\d+ of \\d+[.,:]?\\s*)?(.*?)[,.:]?\\s*((?:up to\\s+)?\(money)\\s*(?:cash )?back)\\b(.*)$")
    static let labelVerb = re(#"^(?:add|activate|added|activated|view|see|open|select)\b.*?\b(?:for|from|at)\s+"#)
    static let labelLead = re(#"[,.:]?\s*(?:earn|get|save|for|[-–])\s*$"#)
    static let ofTotal = re(#"(?<!page )(?<!slide )(?<!step )\b\d+ of (\d{1,4})\b"#)
    static let place = re(#"^(\d{1,4}) of (\d{1,4})\b"#)
    static let expiry = re(#"^(?:offer |deal )?(?:exp\.|(?:expires|expiration|exp|ends|valid (?:thru|through|until|to))\b):?\s*(?:on )?.*(?:\d|today|tomorrow).*$"#)
    static let left = re(#"\b\d+\s?(?:d|days?) (?:left|remaining)\b"#)
    static let condition = re(#"^(?:in[- ]?store.*|online|online(?: only| or .*| & .*| and .*|[,.].*)|(?:pay at pump|in[- ]?app|app|new (?:customers?|members?)|select locations?|curbside|delivery|pickup) only|min(?:imum)?\b.*\$.*|max(?:imum)?\b.*\$.*|\$[\d,.]+ (?:min|max).*|up to \$.*(?:total|max).*|on (?:a |your |purchases? ).*|valid (?:at|on|for|in|only) .*|once per .*|limit \d.*|one[- ]time .*|exclusions .*)$"#)
    static let onlineOnly = re(#"\bonline (?:purchases? )?only\b|\bonly online\b"#)
    static let inStoreOnly = re(#"\bin[- ]?store (?:purchases? )?only\b|\bonly in[- ]?stores?\b"#)
    static let chrome = re(#"^(?:(?:new|exclusive|limited time)(?: offer| deal)?|(?:just|newly|recently) added|popular|trending|featured|last chance|view (?:details|all|offer|deal|map|activity|more).*|see (?:more|all|details).*|show (?:more|all|deal|details).*|terms(?: and conditions)?(?: apply)?\.?|learn more|explore now|(?:not )?(?:add|activate|enroll)(?:ed|d)?(?: to (?:your )?card| offer| deal| to favorites| now)?|expir(?:ing|es) soon|ending soon|advertisement|recommended|favou?rites?|(?:un)?favou?rite|redeemed|expired|opens? .*(?:window|tab|dialog|modal|overlay).*|(?:.* )?(?:logo|icon|image|banner)|button|link|search(?: .*)?|filter|feedback|select|sort by|more categories|now|shop now|details|close|loading\b.*|back to top|get|earn|save|merchant|store|brand|retailer|company|offer|deal|[^\p{L}\d]*)$"#)
    // Headings and account text that must never pass for a store.
    static let notStore = re(#"^(?:(?:.* )?(?:offers|deals)(?: (?:for|just|near|you|picked|ending|we).*)?|(?:just |picked |recommended |new )?for you|dining|travel|shopping|groceries|grocery|gas|entertainment|health|home|services|(?:hi|hello|welcome),.*|(?:welcome back|good (?:morning|afternoon|evening))\b.*|sign (?:in|out|on|off)|log ?(?:in|out|on|off)|menu|accounts?|profile)$"#)
    static let account = re(#"\bbalance\b|\bavailable (?:cash|credit|now|rewards)\b|\bcredit limit\b|\bminimum payment\b|\bpayment due\b|\(\s*[.•*…]+\s*\)"#)
    static let count = re(#"^(.{2,60}?)\s*\((\d{1,4})\)(?:\s+view all)?$"#)
    static let everything = re(#"^all\b"#)
    static let control = re(#"\b(?:carousel|slide|list|region|section|content|next|previous|amount|cash ?back|details)\b"#)
    static let logo = re(#"\s+(?:logo|icon|image)$"#)

    static let added = re(#"^(?:(?:offer|deal) )?(?:added|activated|enrolled)(?: (?:offer|deal))?(?: to (?:your |my )?card)?[.!]?$"#)
    static let notAdded = re(#"^(?:add|activate|enroll)(?: (?:this )?(?:offer|deal))?(?: to (?:your |my )?card)?(?: now)?$|^(?:(?:offer|deal) )?not (?:added|activated|enrolled)$"#)
    static let addedAfter = re(#"(?<!not )(?<!just )(?<!newly )(?<!recently )\b(?:added|activated|enrolled)\b"#)
    static let notAddedAfter = re(#"\b(?:add|activate|enroll)\b|\bnot (?:added|activated|enrolled)\b"#)
    static let addedMark = re(#"(?:^|[-_])(?:added|activated|enrolled)(?:$|[-_])|check[-_]?(?:mark|circle)|(?:^|[-_])ico[-_]check$"#)
    static let notAddedMark = re(#"(?:^|[-_])(?:add|activate|enroll)(?:$|[-_])"#)
    static let addedTab = re(#"^(?:my |your )?(?:added|activated|enrolled)(?: (?:offers|deals))?(?:\s*\(\d+\))?$"#)

    static let signIn = re(#"^(?:sign|log) ?(?:in|on)$|^forgot (?:your )?(?:username|user id|password).*$|^(?:your )?session (?:has )?(?:expired|timed out|ended).*$"#)
    static let signOut = re(#"^(?:sign|log) ?(?:out|off)$"#)

    // Without the "12 days left" some lines carry; nil when it isn't a store's name.
    static func name(_ line: String) -> String? {
        let s = left.removed(from: line).trimmingCharacters(in: CharacterSet(charactersIn: " ,·-|"))
        guard s.count <= 120, s.contains(where: { $0.isLetter }) else { return nil }
        let others = [
            chrome, notStore, account, shortAmount, amountTail, sentence, expiry, condition, count, ofTotal, inLabel, added, notAdded, signIn,
        ]
        return others.contains { $0.hits(s) } ? nil : s
    }

    static func key(_ s: String) -> String { s.lowercased().filter { $0.isLetter || $0.isNumber } }

    static func amountKey(_ s: String) -> String {
        (value.groups(s)?.first ?? s).lowercased().filter { !$0.isWhitespace && $0 != "," }
    }
}

nonisolated struct LabelPair {
    let store: String
    let amount: String
    let rest: String

    init?(_ label: String) {
        guard let g = Words.inLabel.groups(label), !Words.inLabel.hits(g[3]) else { return nil }
        guard let store = Words.name(Words.labelLead.removed(from: Words.labelVerb.removed(from: g[1]))) else { return nil }
        (self.store, amount, rest) = (store, g[2], g[3])
    }
}

// One box's text, by where it came from.
nonisolated struct BoxText {
    var lines: [String] = []
    var labels: [String] = []
    var marks: [String] = []
    var tiles: [String] = []
    var pressed = false

    var said: [String] { lines + labels }
    var saysAdded: Bool {
        said.contains { Words.added.hits($0) } || labels.contains { LabelPair($0).map { Words.addedAfter.hits($0.rest) } ?? false }
    }
    var saysNotAdded: Bool {
        said.contains { Words.notAdded.hits($0) } || labels.contains { LabelPair($0).map { Words.notAddedAfter.hits($0.rest) } ?? false }
    }

    var terms: String? {
        var kept: [String] = []
        for l in lines where (Words.sentence.hits(l) || Words.condition.hits(l)) && !Words.shortAmount.hits(l) && !kept.contains(l) {
            kept.append(l)
        }
        return kept.isEmpty ? nil : kept.joined(separator: " · ")
    }

    var ends: String? {
        for l in lines {
            if l.count <= 200, Words.expiry.hits(l) { return l }
            if let g = Words.left.groups(l) { return g[0] }
        }
        for l in labels { if let g = LabelPair(l).flatMap({ Words.left.groups($0.rest) }) { return g[0] } }
        return nil
    }

    var channel: PageDeal.Channel? {
        let online = said.contains { Words.onlineOnly.hits($0) }
        let inStore = said.contains { Words.inStoreOnly.hits($0) }
        return online == inStore ? nil : online ? .online : .inStore
    }
}
