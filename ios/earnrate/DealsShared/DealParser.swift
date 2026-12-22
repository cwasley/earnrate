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
    func removed(from s: String) -> String { cutting(from: s, with: "") { _ in true } }
    func cutting(from s: String, with filler: String, where drops: (String) -> Bool) -> String {
        var out = s
        for m in matches(in: s, range: NSRange(s.startIndex..., in: s)).reversed() {
            guard let r = Range(m.range, in: s), drops(String(s[r])), let here = Range(m.range, in: out) else { continue }
            out.replaceSubrange(here, with: filler)
        }
        return out
    }
}

// Addresses, card endings and long digit runs never leave the reader. Same
// rules as scrub in PageReader.js. Each repeat has a bound: an open one takes
// seconds on a long run.
nonisolated enum Scrub {
    // Left where something was dropped, so a line that lost a part is known.
    static let cut = "\u{2062}"
    // Left by PageReader.js where the digits of two elements touched.
    static let join = "\u{2063}"

    static let mostCharacters = 1000

    static let address = re(#"\b(?:https?://|www\.)\S+|\b(?=[0-9a-f]*\d)[0-9a-f]{12,}\b"#)
    static let ending = re(#"\s*\b(?:ending|ends)\s*(?:in|with|:)\s*[.•*x…]*\s*\d{2,6}\b(?!\s*(?:%|d\b|days?|hours?|hrs?|weeks?|months?|min))"#)
    static let account = re(#"\b(?:cards?|account|acct|checking|savings|visa|mastercard|member(?:ship)?|number)\b[\s.:#(…•*x-]{0,40}(?:(?:ending|number|no|in|with|is)\b[\s.:#…•*x-]{0,40}){0,4}\d{3,6}(?:[ -]\d{2,6})*\b(?!\s*%)"#)
    static let masked = re(#"(?:[.•*x]{2,40}|[…•*]|\bx|\([-–])\s?-?\d{3,6}(?:[ -]\d{2,6})*\b(?!\s?%)"#)
    static let grouped = re(#"\b\d{2,6}(?:[ -]\d{2,6}){2,}\b"#)
    static let number = re(#"(\$\s?)?\d[\d,]*(?:\.\d+)?"#)
    static let sixDigits = re(#"\d{6}"#)

    static func line(_ raw: String) -> String {
        if raw.utf16.count > mostCharacters { return cut }
        var s = raw.split(whereSeparator: \.isWhitespace).map { isAddress($0) ? cut : String($0) }.joined(separator: " ")
        for pattern in [address, ending, account, masked] {
            s = pattern.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: cut)
        }
        s = grouped.cutting(from: s, with: cut) { $0.filter(\.isNumber).count > 8 }
        s = number.cutting(from: s, with: cut) { !$0.hasPrefix("$") && sixDigits.hits($0) }
        return s.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private static func isAddress(_ word: Substring) -> Bool {
        if word.lowercased().contains("_key=") { return true }
        guard let at = word.dropFirst().firstIndex(of: "@"), let dot = word.dropLast().lastIndex(of: ".") else { return false }
        return dot > word.index(after: at)
    }

    static func isWhole(_ s: String) -> Bool { !s.contains(cut) && !s.contains(join) }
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
    static let labelVerb = re(#"^(?:add|activate|added|activated|view|see|open|select)\b.*?\b(?:for|from|at)\s+|^(?:add|activate)\s+|^offer from\s+"#)
    static let offerFrom = re(#"^offer from\s"#)
    static let labelLead = re(#"[,.:]?\s*(?:earn|get|save|for|[-–])\s*$"#)
    static let placeLead = re(#"^\d{1,4} of \d{1,4}\b[.,:]?"#)
    static let anAmount = re("(?:up to\\s+)?\(money)(?:\\s*(?:cash back|back|statement credit)\\b)?")
    static let countdown = re(#"(\d+)\s?([dhwm])(?:ays?|rs?|ours?|eeks?|onths?)?(?: (?:left|remaining))?$"#)
    static let ofTotal = re(#"(?<!page )(?<!slide )(?<!step )\b\d[\d,]* of (\d[\d,]*)\b"#)
    static let place = re(#"^(\d{1,4}) of (\d{1,4})\b"#)
    static let expiry = re(#"^(?:offer |deal )?(?:exp\.|(?:expires|expiring|expiration|exp|ends|valid (?:thru|through|until|to))\b):?\s*(?:on )?.*(?:\d|today|tomorrow).*$"#)
    static let left = re(#"\b\d{1,3}\s?(?:d|days?|h|hrs?|hours?) (?:left|remaining)\b"#)
    // An end and nothing else. Whatever follows it in a line is a term.
    static let end = re("(?<![\\p{L}\\d])(?:(?:offer |deal )?\(endLead)\\s*\(endDay)|\\d{1,3}\\s?(?:d|days?|h|hrs?|hours?) (?:left|remaining)|last day)(?=$|[\\s,;:)·]|\\.(?!\\d))")
    static let endLeadOnly = re("^(?:offer |deal )?\(endLead)\\s*")
    static let endSoon = re(#"^(?:(?:offer|deal) )?(?:expir(?:ing|es)|end(?:ing|s)) soon$|^last chance$"#)
    static let over = re("^(?:(?:this )?(?:offer|deal) )?(?:has |is )?(?:expired|ended)(?::? (?:on )?(?:\(endDay)|yesterday|\\d{1,3} days? ago))?[.!]?$")
    private static let endLead = #"(?:exp\.|(?:expires|expiring|expiration(?: date)?|exp|ends|(?:valid|good) (?:thru|through|until|to))\b):?(?: (?:on|in|by)\b)?"#
    private static let month = #"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?"#
    private static let endDay = "(?:(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,? )?(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}[/.-]\\d{1,2}(?:[/.-]\\d{2})?|\\d{4}-\\d{1,2}-\\d{1,2}|\(month) \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4}\\b)?|\(month),? \\d{4})(?:,? (?:at )?\\d{1,2}(?::\\d{2})? ?[ap]\\.?m\\.?(?: ?(?:et|ct|mt|pt|est|cst|mst|pst))?)?|today|tomorrow|\\d{1,3} ?(?:d|days?|h|hrs?|hours?|weeks?|months?))"
    static let condition = re(#"^(?:in[- ]?store.*|online|online(?: only| or .*| & .*| and .*|[,.].*)|(?:pay at pump|in[- ]?app|app|new (?:customers?|members?)|select locations?|curbside|delivery|pickup) only|min(?:imum)?\b.*\$.*|max(?:imum)?\b.*\$.*|\$[\d,.]+ (?:min|max).*|up to \$.*(?:total|max).*|on (?:a |your |purchases? ).*|valid (?:at|on|for|in|only) .*|once per .*|limit \d.*|one[- ]time .*|exclusions .*)$"#)
    static let onlineOnly = re(#"\bonline (?:purchases? )?only\b|\bonly online\b"#)
    static let inStoreOnly = re(#"\bin[- ]?store (?:purchases? )?only\b|\bonly in[- ]?stores?\b"#)
    static let chrome = re(#"^(?:(?:new|exclusive|limited time)(?: offer| deal)?|(?:just|newly|recently) added|popular|trending|featured|last chance|view (?:details|all|offer|deal|map|activity|more).*|see (?:more|all|details).*|show (?:more|all|deal|details).*|terms(?: and conditions)?(?: apply)?\.?|learn more|explore now|(?:not )?(?:add|activate|enroll)(?:ed|d)?(?: to (?:your )?card| offer| deal| to favorites| now)?|expir(?:ing|es) soon|ending soon|advertisement|recommended|favou?rites?|(?:un)?favou?rite|redeemed|expired|opens? .*(?:window|tab|dialog|modal|overlay).*|(?:.* )?(?:logo|icon|image|banner)|button|link|search(?: .*)?|filter|feedback|select|sort by|more categories|now|shop now|details|close|loading\b.*|back to top|get|earn|save|merchant|store|brand|retailer|company|offer|deal|[^\p{L}\d]*)$"#)
    // Words on a deal's controls and badges, which say nothing of the deal. Only
    // whole phrases: a wildcard here could hide a limit.
    static let control = re(#"^(?:(?:view|see|show|open)(?: (?:all|more|full|offer|deal|this))*(?: (?:details?|offers?|deals?|terms|map|activity))?|learn more|explore now|shop(?: now)?|(?:more )?info(?:rmation)?|details|(?:see )?(?:offer )?terms(?: (?:and|&) conditions)?(?: apply)?|(?:new|exclusive|limited time|featured|popular|trending)(?: offer| deal)?|(?:just|newly|recently) added|(?:(?:add to|remove from|save to) |un)?favou?rites?|(?:(?:non|not|un)[ -]?)?favou?rited(?: (?:offer|deal))?|save|close|back to top|opens? (?:in )?an? (?:new )?(?:window|tab|dialog|modal|overlay)|(?:plus|check(?:mark| mark)?|heart|star|arrow|chevron)(?: (?:left|right|up|down))?)(?: (?:icon|button|link|image))?$"#)
    // What's left of a control's label without the store and amount in it.
    private static let filler = Set("get earn add activate enroll added activated enrolled view see open details offer deal button link logo image icon merchant brand company retailer at from for with to the this a an your my card".split(separator: " ").map(String.init))
    static func isFiller(_ s: String) -> Bool { s.lowercased().split { !$0.isLetter && !$0.isNumber && $0 != "'" && $0 != "’" }.allSatisfy { filler.contains(String($0)) } }
    // Headings and account text that must never pass for a store.
    static let notStore = re(#"^(?:(?:.* )?(?:offers|deals)(?: (?:for|just|near|you|picked|ending|we).*)?|(?:just |picked |recommended |new )?for you|dining|travel|shopping|groceries|grocery|gas|entertainment|health|home|services|(?:hi|hello|hey|dear|welcome|good (?:morning|afternoon|evening))\b.*|sign (?:in|out|on|off)|log ?(?:in|out|on|off)|menu|accounts?|profile)$"#)
    static let category = re("^(?:\(kind))(?:(?:\\s*[,&/]\\s*|\\s+and\\s+|\\s+)(?:\(kind)|more))*$")
    private static let kind = "restaurants?|dining|food|drinks?|coffee|cafes?|bars?|fast food|takeout|delivery|grocer(?:y|ies)|supermarkets?|travel|hotels?|lodging|airlines?|flights?|car rentals?|transportation|shopping|retail|department|stores?|clothing|clothes|apparel|fashion|shoes|footwear|accessories|jewelry|beauty|health|wellness|fitness|pharmacy|personal care|home|garden|furniture|improvement|decor|electronics|technology|tech|entertainment|streaming|music|movies|games|gaming|books|sports|outdoors?|toys|kids|baby|family|pets?|gifts?|flowers|office|supplies|education|services|subscriptions|insurance|finance|utilities|phone|internet|auto|automotive|gas|stations?|fuel|other|online"
    static let ad = re(#"^(?:ad|advertisement|advertising|sponsored|promoted|paid (?:ad|advertisement|promotion))$"#)
    static let suggestion = re(#"^(?:you (?:may|might)\b.*|(?:recommended|suggested|picked|selected|chosen|curated|handpicked)\b.*|(?:more|other|similar|new|popular|trending|top|featured|available|additional|related)\b.*\b(?:offers|deals)\b.*|(?:explore|discover)\b.*\b(?:offers|deals|more)\b.*|more to (?:explore|love|like)\b.*|(?:offers|deals) (?:for|you)\b.*|based on .*|because you .*|(?:just )?for you|not (?:yet )?(?:added|activated)\b.+)$"#)
    static let account = re(#"\bbalance\b|\bavailable (?:cash|credit|now|rewards)\b|\bcredit limit\b|\bminimum payment\b|\bpayment due\b|\(\s*[.•*…\u2062-]+\s*\)"#)
    static let count = re(#"^(.{2,60}?)\s*\((\d{1,3}(?:,\d{3})+|\d{1,5})\)(?:\s+view all)?$"#)
    static let selected = re(#"^(.{2,60}) is selected$"#)
    // Headings over a section of deals, all of which are read.
    static let section = re(#"^(?:(?:just |picked |recommended |suggested |new )?for you|you (?:may|might) also like|more to explore|(?:expiring|ending) soon)$"#)
    static let allNumbered = re(#"^(?:showing |viewing )?all (\d[\d,]*) (?:cash back |merchant )?(?:offers|deals)$"#)
    static let numbered = re(#"^(?:showing |viewing )?(\d[\d,]*) (?:total |available |cash back |merchant )?(?:offers|deals|results)(?: available| found| for you)?$"#)
    static let numberedOf = re(#"^(?:showing |viewing )?\d[\d,]*(?: ?[-–] ?\d[\d,]*)? of \d[\d,]*(?: (?:offers|deals|results))?$"#)
    // The heading over the whole page, which says nothing about its deals.
    static let title = re(#"^(?:(?:my|your|chase|u\.?s\.? bank|merchant|cash[ -]back) )*(?:offers|deals)$"#)
    // The page holds more than it shows, or shows only part of it.
    static let more = re(#"^(?:loading\b.*|(?:see|show|load|view)\s+(?:\d+ )?(?:more|all|additional)\b(?!.*\b(?:terms|details)\b).*|more (?:offers|deals)|page \d.*|next(?: page)?|pagination\b.*|go to page\b.*|.*\(\d[\d,]*\)\s+view all)$"#)
    static let narrowed = re(#"^(?:(?:\d[\d,]* )?(?:search )?(?:results?|matches)\b.*|showing (?:results|matches)\b.*|filter(?:ed|ing) by\b.*|(?:clear|reset|remove)\b.*\b(?:filters?|search|all)\b.*|clear|[1-9]\d* filters?(?: (?:applied|on|selected))?|filters? \([1-9]\d*\))$"#)
    static let ofList = re(#"\b(?:filter|sort|result|match|search|page|show|load|offer|deal|pick|recommend|suggest|select|add|activat|enroll)|\b(?:more|next|previous|only|for you|\d+ of \d+)\b|^\W*\d{1,3}\W*$"#)
    static let region = re(#"^(?:main )?(?:content|region|section|list|carousel)$"#)
    // The person's own rewards or card, which can look like a deal at a store.
    static let ownRewards = re(#"\byou(?:['’]ve| have)? (?:earned|saved|redeemed)\b|\b(?:cash ?back|rewards?|savings?|total) (?:earned|saved|redeemed)\b|\b(?:earned|saved) (?:so far|to date|this (?:month|quarter|year)|last (?:month|quarter|year))\b|\b(?:lifetime|total) (?:cash ?back|earnings|rewards|savings)\b|^(?:my|your|.*['’]s) (?:\S+ ){0,4}card$"#)
    static let cardDigits = re(#"\b\d{4,5}\b|\b\d(?:[ -]\d){3,}\b"#)
    static func isCardNumber(_ s: String) -> Bool { !s.contains(where: \.isLetter) && (cardDigits.hits(s) || s.contains(Scrub.cut)) }
    static let heart = re(#"^[♥♡❤\x{FE0F}\s]+$|^(?:(?:add|save|remove|mark)\b.* (?:to|from|as) |un)?(?:a |my |your )?(?:favou?rites?|wish ?list|heart)(?: (?:icon|button|offer|deal))?$"#)
    static let partOfPage = re(#"\b(?:carousel|slide|list|region|section|content|next|previous|amount|cash ?back|details)\b"#)
    static let logo = re(#"\s+(?:logo|icon|image)$"#)

    static let added = re(#"^(?:(?:offer|deal) )?(?:added|activated|enrolled)(?: (?:offer|deal))?(?: to (?:your |my )?card)?[.!]?$"#)
    static let notAdded = re(#"^(?:add|activate|enroll)(?: (?:this )?(?:offer|deal))?(?: to (?:your |my )?card)?(?: now)?$|^(?:(?:offer|deal) )?not (?:yet )?(?:added|activated|enrolled)(?: yet)?$"#)
    static let newlyAdded = re(#"^(?:just|newly|recently) added$"#)
    static let maybeAdded = re(#"\b(?:add(?:s|ed|ing)?|(?:de)?activat\w*|(?:un)?enroll\w*)\b"#)
    static let addedTab = re(#"^(?:my |your )?(?:added|activated|enrolled)(?: (?:offers|deals))?(?:\s*\(\d+\))?$"#)

    static let signIn = re(#"^(?:sign|log) ?(?:in|on)$|^forgot (?:your )?(?:username|user id|password).*$|^(?:your )?session (?:has )?(?:expired|timed out|ended).*$"#)
    static let signOut = re(#"^(?:sign|log) ?(?:out|off)$"#)

    // Yes only when every word of it is plain about it. No is never a better
    // deal than the truth, so it takes less.
    static func markSays(_ mark: String) -> Bool? {
        let words = Set(mark.lowercased().split { $0 == "-" || $0 == "_" }.map(String.init))
        let said = words.intersection(["added", "activated", "enrolled"])
        if !said.isEmpty {
            if words.subtracting(said).isSubset(of: ["is", "deal", "offer", "tile", "card", "badge", "icon", "label", "tag", "status", "state", "true"]) { return true }
            return words.subtracting(said).isDisjoint(with: ["not", "no", "non", "false", "never"]) ? nil : false
        }
        let isPlain = words.isDisjoint(with: ["not", "no", "non", "un", "false", "never", "off", "just", "newly", "recently", "last", "date", "when", "if", "can", "until", "unless", "show", "hide", "hidden", "count", "list", "tab", "filter", "pending", "toggle"])
        return isPlain && !words.isDisjoint(with: ["add", "activate", "enroll"]) ? false : nil
    }

    // Offers are round and small; a balance is neither.
    static func isOffer(_ amount: String) -> Bool {
        guard let g = dollars.groups(amount) else { return true }
        guard let whole = number(g[1]), whole < 1000 else { return false }
        return g[2].isEmpty || g[2].count == 2 && "05".contains(g[2].last!) && !amount.hasSuffix(" Back")
    }

    // No page has a million of anything here, and a bigger count can't be added up.
    static func number(_ s: String) -> Int? {
        let digits = s.filter(\.isNumber)
        return digits.isEmpty ? nil : min(Int(digits) ?? .max, 1_000_000)
    }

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

    // A bare number that isn't a year or an amount could be a card's.
    private static let bareNumber = re(#"(?<![$\d/.,-])(?!20\d\d\b)\d{4,}\b(?![,.]?\d)(?!\s*(?:%|points|miles|bonus))|\b\d(?:[ -]\d){3,}\b"#)

    static func isPersonal(_ line: String, store: String) -> Bool {
        if !Scrub.isWhole(line) || bareNumber.hits(line) { return true }
        let own = Set(capitalized.all(in: store).map { $0.lowercased() } + [key(store)])
        return capitalized.all(in: line).contains { !offerWords.contains($0.lowercased()) && !own.contains($0.lowercased()) && !category.hits($0) }
    }

    // Without the "12 days left" some lines carry; nil when it isn't a store's name.
    static func name(_ line: String) -> String? {
        let s = left.removed(from: line).trimmingCharacters(in: CharacterSet(charactersIn: " ,·-|"))
        guard s.count <= 120, s.contains(where: { $0.isLetter }), Scrub.isWhole(s) else { return nil }
        let others = [
            chrome, notStore, category, ad, suggestion, more, numbered, upTo, account, shortAmount, amountTail, sentence, expiry, over, condition, count, ofTotal, inLabel, added, notAdded, signIn,
        ]
        return others.contains { $0.hits(s) } ? nil : s
    }

    static let footnoteMarks = CharacterSet(charactersIn: "*†‡§")
    static func hasFootnote(_ s: String) -> Bool { s.rangeOfCharacter(from: footnoteMarks) != nil }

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
        let said = Self.lead(g[1])
        // "Offer from Dining" says outright that a category is who gives the deal.
        guard let store = Words.name(said) ?? (Words.offerFrom.hits(g[1]) && Words.category.hits(said) ? said : nil) else { return nil }
        (self.store, amount, rest) = (store, g[2], g[3])
    }

    // What sits where the store does, whether or not it can be one.
    static func inStoresPlace(_ label: String) -> String? { Words.inLabel.groups(label).map { lead($0[1]) } }

    private static func lead(_ s: String) -> String { Words.labelLead.removed(from: Words.labelVerb.removed(from: s)) }
}

// What a deal holds already, to tell what any other text in its box adds.
nonisolated struct KnownDeal {
    let store: String
    let amount: String
    private(set) var ends: String?
    private var phrases: [String] = []

    init(store: String, alias: String?, amount: String, texts: [String]) {
        (self.store, self.amount) = (store, amount)
        let found = texts.flatMap { Words.end.all(in: $0) }
        ends = found.first ?? texts.first { Words.endSoon.hits($0) }
        // A label's shorter form of the store's name.
        phrases = Self.phrases([store] + (alias.map { Words.key(store).contains(Words.key($0)) ? [$0] : [] } ?? []))
        ends = texts.lazy.map(rest).first { Words.over.hits($0) } ?? ends
    }

    private static func phrases(_ all: [String]) -> [String] { all.filter { !$0.isEmpty }.sorted { $0.count > $1.count } }

    // Whole words only: a store named "Ember" isn't in "December".
    private static func cut(_ phrase: String, from line: String) -> String {
        func isWord(_ c: Character) -> Bool { c.isLetter || c.isNumber }
        var out = ""
        var rest = line[...]
        while let r = rest.range(of: phrase, options: .caseInsensitive) {
            let isWhole = !(line[..<r.lowerBound].last.map(isWord) ?? false) && !(line[r.upperBound...].first.map(isWord) ?? false)
            out += rest[..<r.lowerBound] + (isWhole ? " " : rest[r])
            rest = rest[r.upperBound...]
        }
        return out + rest
    }

    // The same deal, with lines of the box that are kept as terms.
    func with(_ terms: [String]) -> KnownDeal {
        var out = self
        out.phrases = Self.phrases(terms) + phrases
        return out
    }

    func rest(of line: String) -> String {
        var s = line
        for p in phrases { s = Self.cut(p, from: s) }
        s = Words.placeLead.removed(from: s.trimmingCharacters(in: .whitespaces))
        s = Words.end.cutting(from: s, with: " ") { e in ends.map { Self.day($0) == Self.day(e) } ?? false }
        s = Words.anAmount.cutting(from: s, with: " ", where: isSameAmount)
        return s.split(whereSeparator: \.isWhitespace).joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: " ,.:;·|-–—()"))
    }

    // "Up to 10%" beside "10%" is less than it, so it isn't the same.
    private func isSameAmount(_ s: String) -> Bool {
        Words.amountKey(s) == Words.amountKey(amount) && (!s.lowercased().hasPrefix("up to") || amount.lowercased().hasPrefix("up to"))
    }

    private static func day(_ end: String) -> String {
        if let g = Words.countdown.groups(end) { return "\(g[1])\(g[2])".lowercased() }
        return Words.key(Words.endLeadOnly.removed(from: end))
    }

    func explains(_ line: String) -> Bool {
        guard Scrub.isWhole(line) else { return false }
        let rest = rest(of: line)
        if Words.hasFootnote(rest) { return false }
        return !rest.contains { $0.isLetter || $0.isNumber } || Words.isFiller(rest) || Words.notAdded.hits(rest) || Words.endSoon.hits(rest) || Words.over.hits(rest)
            || Words.control.hits(rest) || Words.control.hits(line)
    }

    // A label's own words, without the store and amount it repeats.
    func added(by label: String) -> String {
        guard let pair = LabelPair(label), Words.key(pair.store) == Words.key(store) else { return label }
        let rest = pair.rest.trimmingCharacters(in: CharacterSet(charactersIn: " ,.:;·|-–—"))
        return rest.isEmpty || explains(rest) ? label : rest
    }
}

nonisolated struct DealTerms {
    // The engine doesn't understand this line, so a deal with it is shown as
    // written, gives no dollars and never leads.
    static let more = "More terms on the bank's page."
    private static let mostInLine = 600
    private static let mostInAll = 4000

    private(set) var kept: [String] = []
    private var isShort = false

    mutating func add(_ line: String, store: String) {
        if kept.contains(where: { $0.lowercased() == line.lowercased() }) { return }
        if !line.contains(where: { $0.isLetter || $0.isNumber }) || line.count > Self.mostInLine || Words.isPersonal(line, store: store) || kept.reduce(line.count, { $0 + $1.count }) > Self.mostInAll {
            isShort = true
        } else { kept.append(line) }
    }

    var text: String? {
        let all = kept + (isShort ? [Self.more] : [])
        return all.isEmpty ? nil : all.joined(separator: " · ")
    }
}

// What one box says of whether its deal is added.
nonisolated struct BoxStatus {
    var marks: [String] = []
    var tiles: [String] = []
    var pressed = false
    // A switch, checkbox or button of the deal's that isn't a heart is off.
    var isOff = false
    private(set) var saysAdded = false
    private(set) var saysNotAdded = false
    // It speaks of adding in words that aren't plainly one or the other.
    private(set) var isUnclear = false

    // `rest`: the text without the deal's store, amount and end. `isAlone`: no
    // line beside it could be the rest of its sentence, as in "Not" and "added".
    mutating func hear(_ rest: String, isAlone: Bool) {
        let s = Self.joints.cutting(from: rest, with: " ") { _ in true }
            .split(whereSeparator: \.isWhitespace).joined(separator: " ").trimmingCharacters(in: CharacterSet(charactersIn: " ,.:;·|-–—()"))
        if Words.newlyAdded.hits(s) { return }
        if Words.added.hits(s), isAlone { saysAdded = true } else if Words.notAdded.hits(s) { saysNotAdded = true } else if Words.maybeAdded.hits(s) { isUnclear = true }
    }
    private static let joints = re(#"\b(?:at|from|for)\b"#)

    var isYes: Bool { saysAdded && !saysNotAdded && !isUnclear }
    var hasButton: Bool { tiles.contains { $0 == "button" || $0 == "both" } }
    var hasIcon: Bool { tiles.contains { $0 == "icon" || $0 == "both" } }
}
