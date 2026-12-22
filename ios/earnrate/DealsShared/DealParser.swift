import Foundation

nonisolated func re(_ pattern: String, _ options: NSRegularExpression.Options = [.caseInsensitive]) -> NSRegularExpression {
    try! NSRegularExpression(pattern: pattern, options: options)
}

nonisolated extension NSRegularExpression {
    func groups(_ s: String) -> [String]? {
        guard let m = firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) else { return nil }
        return (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: s).map { String(s[$0]) } ?? "" }
    }
    func hits(_ s: String) -> Bool { firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }
    func all(in s: String) -> [String] {
        matches(in: s, range: NSRange(s.startIndex..., in: s)).compactMap { Range($0.range, in: s).map { String(s[$0]) } }
    }
    func removed(from s: String) -> String {
        stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "")
    }
}

// Addresses, card endings and long digit runs never leave the reader. Same
// rules as scrub in PageReader.js.
nonisolated enum Scrub {
    // Left where something was dropped, so a line that lost a part is known.
    static let cut = "\u{2062}"
    // Left by PageReader.js where the digits of two elements touched.
    static let join = "\u{2063}"

    static let address = re(#"\b(?:https?://|www\.)\S+|\S*_key=\S*|\S+@\S+\.\S+|\b(?=[0-9a-f]*\d)[0-9a-f]{12,}\b"#)
    static let ending = re(#"\s*\b(?:ending|ends)\s*(?:in|with|:)\s*[.•*x…]*\s*\d{2,6}\b(?!\s*(?:%|d\b|days?|hours?|hrs?|weeks?|months?|min))"#)
    static let account = re(#"\b(?:cards?|account|acct|checking|savings|visa|mastercard|member(?:ship)?|number)\b[\s.:#(…•*x-]*(?:(?:ending|number|no|in|with|is)\b[\s.:#…•*x-]*)*\d{3,6}(?:[ -]\d{2,6})*\b(?!\s*%)"#)
    static let masked = re(#"(?:[.•*x]{2,}|[…•*]|\bx|\([-–])\s?-?\d{3,6}(?:[ -]\d{2,6})*\b(?!\s?%)"#)
    static let grouped = re(#"\b\d{2,6}(?:[ -]\d{2,6}){2,}\b"#)
    static let number = re(#"(\$\s?)?\d[\d,]*(?:\.\d+)?"#)
    static let sixDigits = re(#"\d{6}"#)

    static func line(_ raw: String) -> String {
        var s = raw
        for pattern in [address, ending, account, masked] {
            s = pattern.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: cut)
        }
        s = cutting(grouped, from: s) { $0.filter(\.isNumber).count > 8 }
        s = cutting(number, from: s) { !$0.hasPrefix("$") && sixDigits.hits($0) }
        return s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    static func isWhole(_ s: String) -> Bool { !s.contains(cut) && !s.contains(join) }

    private static func cutting(_ pattern: NSRegularExpression, from s: String, where drops: (String) -> Bool) -> String {
        var out = s
        for m in pattern.matches(in: s, range: NSRange(s.startIndex..., in: s)).reversed() {
            guard let r = Range(m.range, in: s), drops(String(s[r])), let here = Range(m.range, in: out) else { continue }
            out.replaceSubrange(here, with: cut)
        }
        return out
    }
}

nonisolated enum Words {
    static let money = #"(?:\$\s?[\d,]+(?:\.\d+)?|\d+(?:\.\d+)?\s?%)"#
    static let value = re(money)
    static let shortAmount = re("^(?:(?:earn|get)\\s+)?((?:up to\\s+)?\(money)\\s*(cash back|back|statement credit)?)$")
    static let amountTail = re(#"^(?:cash back|back|statement credit)$"#)
    static let upTo = re(#"^up to$"#)
    static let digitsOnly = re(#"^\$?\s?[\d.,]+$|^[$.,]$"#)
    static let digitsFirst = re(#"^[.,]?\d[\d.,]*(?:\s*%?\s*(?:cash )?back)?$"#)
    static let dollars = re(#"\$\s?([\d,]+)(?:\.(\d+))?"#)
    // What a sentence pays, to tell one offer from a list of them.
    static let paid = re("(?:\(money)|\\b\\d[\\d,]*)\\s*(?:additional |bonus )?(?:points|miles|cash back|back|statement credit)\\b")
    static let sentence = re("^(?:spend|earn|get|receive|use)\\b.*(?:\(money)|\\d[\\d,]* (?:bonus|points|miles|additional))")
    static let sentenceAmount = re("(?:earn|get|receive)\\s+(?:a |an )?((?:up to )?(?:\(money)|\\d[\\d,]*)\\s*(?:additional |bonus )?(?:points|miles|cash back|back|statement credit))\\b")
    // A label naming a store and its amount together, such as "3 of 86 Fern Bakery 10% cash back".
    static let inLabel = re("^(?:\\d+ of \\d+[.,:]?\\s*)?(.*?)[,.:]?\\s*((?:up to\\s+)?\(money)\\s*(?:cash )?back)\\b(.*)$")
    static let labelVerb = re(#"^(?:add|activate|added|activated|view|see|open|select)\b.*?\b(?:for|from|at)\s+"#)
    static let labelLead = re(#"[,.:]?\s*(?:earn|get|save|for|[-–])\s*$"#)
    static let ofTotal = re(#"(?<!page )(?<!slide )(?<!step )\b\d[\d,]* of (\d[\d,]*)\b"#)
    static let place = re(#"^(\d{1,4}) of (\d{1,4})\b"#)
    static let expiry = re(#"^(?:offer |deal )?(?:exp\.|(?:expires|expiration|exp|ends|valid (?:thru|through|until|to))\b):?\s*(?:on )?.*(?:\d|today|tomorrow).*$"#)
    static let left = re(#"\b\d+\s?(?:d|days?) (?:left|remaining)\b"#)
    static let condition = re(#"^(?:in[- ]?store.*|online|online(?: only| or .*| & .*| and .*|[,.].*)|(?:pay at pump|in[- ]?app|app|new (?:customers?|members?)|select locations?|curbside|delivery|pickup) only|min(?:imum)?\b.*\$.*|max(?:imum)?\b.*\$.*|\$[\d,.]+ (?:min|max).*|up to \$.*(?:total|max).*|on (?:a |your |purchases? ).*|valid (?:at|on|for|in|only) .*|once per .*|limit \d.*|one[- ]time .*|exclusions .*)$"#)
    // A line that may hold a limit, so losing it could make a deal look better than it is.
    static let limit = re(#"[$%]|\d\s?x\b|\b(?:min|max|minimum|maximum|limit(?:ed)?|cap(?:ped)?|valid|only|exclud\w+|exclusions?|except|not|expir\w+|exp|ends?|through|until|required|must|once|per)\b"#)
    static let labelLimit = re(#"[$%]|\b(?:min|max|minimum|maximum|limit|cap)\b"#)
    static let onlineOnly = re(#"\bonline (?:purchases? )?only\b|\bonly online\b"#)
    static let inStoreOnly = re(#"\bin[- ]?store (?:purchases? )?only\b|\bonly in[- ]?stores?\b"#)
    static let chrome = re(#"^(?:(?:new|exclusive|limited time)(?: offer| deal)?|(?:just|newly|recently) added|popular|trending|featured|last chance|view (?:details|all|offer|deal|map|activity|more).*|see (?:more|all|details).*|show (?:more|all|deal|details).*|terms(?: and conditions)?(?: apply)?\.?|learn more|explore now|(?:not )?(?:add|activate|enroll)(?:ed|d)?(?: to (?:your )?card| offer| deal| to favorites| now)?|expir(?:ing|es) soon|ending soon|advertisement|recommended|favou?rites?|(?:un)?favou?rite|redeemed|expired|opens? .*(?:window|tab|dialog|modal|overlay).*|(?:.* )?(?:logo|icon|image|banner)|button|link|search(?: .*)?|filter|feedback|select|sort by|more categories|now|shop now|details|close|loading\b.*|back to top|get|earn|save|merchant|store|brand|retailer|company|offer|deal|[^\p{L}\d]*)$"#)
    // Headings and account text that must never pass for a store.
    static let notStore = re(#"^(?:(?:.* )?(?:offers|deals)(?: (?:for|just|near|you|picked|ending|we).*)?|(?:just |picked |recommended |new )?for you|dining|travel|shopping|groceries|grocery|gas|entertainment|health|home|services|(?:hi|hello|welcome),.*|(?:welcome back|good (?:morning|afternoon|evening))\b.*|sign (?:in|out|on|off)|log ?(?:in|out|on|off)|menu|accounts?|profile)$"#)
    static let category = re("^(?:\(kind))(?:(?:\\s*[,&/]\\s*|\\s+and\\s+|\\s+)(?:\(kind)|more))*$")
    private static let kind = "restaurants?|dining|food|drinks?|coffee|cafes?|bars?|fast food|takeout|delivery|grocer(?:y|ies)|supermarkets?|travel|hotels?|lodging|airlines?|flights?|car rentals?|transportation|shopping|retail|department|stores?|clothing|clothes|apparel|fashion|shoes|footwear|accessories|jewelry|beauty|health|wellness|fitness|pharmacy|personal care|home|garden|furniture|improvement|decor|electronics|technology|tech|entertainment|streaming|music|movies|games|gaming|books|sports|outdoors?|toys|kids|baby|family|pets?|gifts?|flowers|office|supplies|education|services|subscriptions|insurance|finance|utilities|phone|internet|auto|automotive|gas|stations?|fuel|other|online"
    static let ad = re(#"^(?:ad|advertisement|advertising|sponsored|promoted|paid (?:ad|advertisement|promotion))$"#)
    static let suggestion = re(#"^(?:you (?:may|might)\b.*|(?:recommended|suggested|picked|selected|chosen|curated|handpicked)\b.*|(?:more|other|similar|new|popular|trending|top|featured|available|additional|related)\b.*\b(?:offers|deals)\b.*|(?:explore|discover)\b.*\b(?:offers|deals|more)\b.*|more to (?:explore|love|like)\b.*|(?:offers|deals) (?:for|you)\b.*|based on .*|because you .*|(?:just )?for you|not (?:yet )?(?:added|activated)\b.+)$"#)
    static let account = re(#"\bbalance\b|\bavailable (?:cash|credit|now|rewards)\b|\bcredit limit\b|\bminimum payment\b|\bpayment due\b|\(\s*[.•*…\u2062-]+\s*\)"#)
    static let count = re(#"^(.{2,60}?)\s*\((\d{1,3}(?:,\d{3})+|\d{1,5})\)(?:\s+view all)?$"#)
    static let allNumbered = re(#"^(?:showing |viewing )?all (\d[\d,]*) (?:cash back |merchant )?(?:offers|deals)$"#)
    static let numbered = re(#"^(?:showing |viewing )?(\d[\d,]*) (?:total |available |cash back |merchant )?(?:offers|deals|results)(?: available| found| for you)?$"#)
    // The heading over the whole page, which says nothing about its deals.
    static let title = re(#"^(?:(?:my|your|chase|u\.?s\.? bank|merchant|cash back) )*(?:offers|deals)$"#)
    // The page holds more than it shows, or shows only part of it.
    static let more = re(#"^(?:loading\b.*|(?:see|show|load|view)\s+(?:\d+ )?(?:more|all|additional)\b(?!.*\b(?:terms|details)\b).*|more (?:offers|deals)|page \d.*|next(?: page)?|pagination\b.*|go to page\b.*|.*\(\d[\d,]*\)\s+view all)$"#)
    static let narrowed = re(#"^(?:(?:\d[\d,]* )?(?:search )?(?:results?|matches)\b.*|showing (?:results|matches)\b.*|filter(?:ed|ing) by\b.*|(?:clear|reset|remove)\b.*\b(?:filters?|search|all)\b.*|clear|[1-9]\d* filters?(?: (?:applied|on|selected))?|filters? \([1-9]\d*\))$"#)
    static let control = re(#"\b(?:carousel|slide|list|region|section|content|next|previous|amount|cash ?back|details)\b"#)
    static let logo = re(#"\s+(?:logo|icon|image)$"#)

    static let added = re(#"^(?:(?:offer|deal) )?(?:added|activated|enrolled)(?: (?:offer|deal))?(?: to (?:your |my )?card)?[.!]?$"#)
    static let notAdded = re(#"^(?:add|activate|enroll)(?: (?:this )?(?:offer|deal))?(?: to (?:your |my )?card)?(?: now)?$|^(?:(?:offer|deal) )?not (?:added|activated|enrolled)$"#)
    static let addedAfter = re(#"(?<!not )(?<!just )(?<!newly )(?<!recently )\b(?:added|activated|enrolled)\b"#)
    static let notAddedAfter = re(#"\b(?:add|activate|enroll)\b|\bnot (?:added|activated|enrolled)\b"#)
    static let addedTab = re(#"^(?:my |your )?(?:added|activated|enrolled)(?: (?:offers|deals))?(?:\s*\(\d+\))?$"#)

    static let signIn = re(#"^(?:sign|log) ?(?:in|on)$|^forgot (?:your )?(?:username|user id|password).*$|^(?:your )?session (?:has )?(?:expired|timed out|ended).*$"#)
    static let signOut = re(#"^(?:sign|log) ?(?:out|off)$"#)

    // Whole words only: "not-activated" and "is-added-false" say no, and a word
    // about when or whether a deal was added says nothing.
    static func markSays(_ mark: String) -> Bool? {
        let words = Set(mark.lowercased().split { $0 == "-" || $0 == "_" }.map(String.init))
        func has(_ any: Set<String>) -> Bool { !any.isDisjoint(with: words) }
        if has(["just", "newly", "recently", "last", "date", "when", "if", "can", "until", "unless", "show", "hide", "hidden", "count", "list", "tab", "filter", "pending", "toggle"]) { return nil }
        let no = has(["not", "no", "non", "un", "false", "never", "off"])
        if has(["added", "activated", "enrolled"]) { return !no }
        if has(["checkmark"]) || has(["check"]) && has(["mark", "circle", "icon", "ico"]) { return no ? nil : true }
        return has(["add", "activate", "enroll"]) && !no ? false : nil
    }

    // Offers are round and small; a balance is neither.
    static func isOffer(_ amount: String) -> Bool {
        guard let g = dollars.groups(amount) else { return true }
        guard let whole = number(g[1]), whole < 1000 else { return false }
        return g[2].isEmpty || g[2].count == 2 && "05".contains(g[2].last!) && !amount.hasSuffix(" Back")
    }

    static func number(_ s: String) -> Int? { Int(s.replacingOccurrences(of: ",", with: "")) }

    // Capitalized words that belong in an offer's terms. Any other, outside the
    // store's own name, could be the person's.
    private static let offerWords = Set("""
        a additional all an and any app apple at apply applies back be bank before bonus by cannot card cardmember cardmembers cards cash chase \
        checkout combined credit curbside customer customers day days deal deals debit delivery discount does each earn eligible enter est et ends \
        excluded excludes excluding exclusions exp expiration expires first for friday from get gift google hours i if in instore is item items \
        jan january feb february mar march apr april may jun june jul july aug august sep sept september oct october nov november dec december \
        limit limited location locations made mastercard max maximum member members membership merchandise midnight min minimum minutes mobile monday \
        more must new no not of off offer offers on once one online only or order orders other over participating pay paypal pt pst pump \
        purchase purchases receive required s saturday select service services shipping single site some spend statement store stores subscription \
        subscriptions sunday tax taxes terms the then this through thru thursday time to today tomorrow total transaction transactions tuesday two u up us usa \
        use valid visa wednesday website when with within you your
        """.split(separator: " ").map(String.init))
    private static let capitalized = re(#"\b\p{Lu}[\p{L}'’]*"#, [])

    static func isPersonal(_ line: String, store: String) -> Bool {
        if !Scrub.isWhole(line) { return true }
        let own = Set(capitalized.all(in: store).map { $0.lowercased() })
        return capitalized.all(in: line).map { $0.lowercased() }.contains { !offerWords.contains($0) && !own.contains($0) }
    }

    // Without the "12 days left" some lines carry; nil when it isn't a store's name.
    static func name(_ line: String) -> String? {
        let s = left.removed(from: line).trimmingCharacters(in: CharacterSet(charactersIn: " ,·-|"))
        guard s.count <= 120, s.contains(where: { $0.isLetter }), Scrub.isWhole(s) else { return nil }
        let others = [
            chrome, notStore, category, ad, suggestion, more, numbered, upTo, account, shortAmount, amountTail, sentence, expiry, condition, count, ofTotal, inLabel, added, notAdded, signIn,
        ]
        return others.contains { $0.hits(s) } ? nil : s
    }

    static func key(_ s: String) -> String { s.lowercased().filter { $0.isLetter || $0.isNumber } }

    static func amountKey(_ s: String) -> String {
        if paid.all(in: s).count > 1 { return key(s) }
        return (value.groups(s)?.first ?? s).lowercased().filter { !$0.isWhitespace && $0 != "," }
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

    static func isTerm(_ l: String) -> Bool {
        (Words.sentence.hits(l) || Words.condition.hits(l)) && !Words.shortAmount.hits(l)
    }

    var terms: String? {
        var kept: [String] = []
        for l in lines where Self.isTerm(l) && !kept.contains(l) { kept.append(l) }
        return kept.isEmpty ? nil : kept.joined(separator: " · ")
    }

    // Drops the lines that may name the person. Nil when one may have held a
    // limit too: without it the deal would look better than it is.
    func withoutPersonal(store: String) -> BoxText? {
        var out = self
        out.lines = []
        for l in lines {
            guard Self.isTerm(l) || Words.expiry.hits(l), Words.isPersonal(l, store: store) else { out.lines.append(l); continue }
            if Words.limit.hits(l) { return nil }
        }
        return out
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
