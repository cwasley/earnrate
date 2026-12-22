import Foundation

// The page as PageReader.js sends it: [tag, attributes or 0, [children or strings]].
nonisolated final class PageNode {
    let tag: String
    let attrs: [String: String]
    private(set) weak var parent: PageNode?
    private(set) var kids: [PageNode] = []
    private(set) var order: [Any] = []
    private(set) var placeInParent = 0
    // Kept, since a long list is asked again for every deal in it. Not `lazy`:
    // older Swift compilers refuse that in a nonisolated class.
    private var keptSaysAd: Bool?
    var first = 0
    var end = 0

    init(_ json: [Any], parent: PageNode?) {
        tag = json.first as? String ?? "?"
        attrs = (json.count > 1 ? json[1] as? [String: String] : nil) ?? [:]
        self.parent = parent
        for k in (json.count > 2 ? json[2] as? [Any] : nil) ?? [] {
            if let s = k as? String { order.append(Scrub.line(s)) } else if let a = k as? [Any] {
                let n = PageNode(a, parent: self)
                n.placeInParent = kids.count
                kids.append(n)
                order.append(n)
            }
        }
    }

    var saysAd: Bool {
        if let keptSaysAd { return keptSaysAd }
        let says = Words.ad.hits(attrs["aria-label"] ?? "") || order.contains { ($0 as? String).map(Words.ad.hits) ?? false }
        keptSaysAd = says
        return says
    }

    // Parts of the page that hold many things, so never one deal's box.
    var isWholePage: Bool {
        ["body", "main", "header", "nav", "footer", "iframe", "frame"].contains(tag)
            || ["main", "banner", "navigation", "contentinfo", "tablist"].contains(attrs["role"] ?? "")
    }
    var isItem: Bool { ["li", "article", "tr"].contains(tag) || ["listitem", "article", "row"].contains(attrs["role"] ?? "") }
    var isTile: Bool { isItem || attrs["tile"] == "box" }
    // The list item or box of Chase's this is in, or is.
    var tile: PageNode? {
        var p: PageNode? = self
        while let q = p, !q.isTile { p = q.parent }
        return p
    }
    var isHeading: Bool { tag.count == 2 && tag.first == "h" && ("1"..."6").contains(String(tag.last!)) || attrs["role"] == "heading" }
    var headingLevel: Int { attrs["role"] == "heading" ? attrs["aria-level"].flatMap { Int($0) } ?? 2 : Int(tag.dropFirst()) ?? 2 }
    var isChooser: Bool {
        ["tab", "radio", "checkbox", "option", "menuitem"].contains(attrs["role"] ?? "") || isSelected
    }
    var isSelected: Bool { attrs["aria-selected"] == "true" || !["", "false"].contains(attrs["aria-current"] ?? "") }
    private var states: [String?] { [attrs["aria-selected"], attrs["aria-checked"], attrs["aria-pressed"]] }
    var isOn: Bool { isSelected || states.contains("true") }
    var isOff: Bool { !isOn && states.contains("false") }
    // Not a tab or an option, whose state is only which one is showing.
    var isOffSwitch: Bool {
        tag != "select" && [attrs["aria-checked"], attrs["aria-pressed"]].contains { ["false", "mixed"].contains($0 ?? "") }
            || ["off", "unchecked"].contains(attrs["state"]?.lowercased() ?? "")
    }
    var isControl: Bool { isChooser || isOff || tag == "button" || attrs["role"] == "button" }

    func isInside(_ n: PageNode) -> Bool {
        var p: PageNode? = self
        while let q = p { if q === n { return true }; p = q.parent }
        return false
    }

    func above(_ levels: Int, where test: (PageNode) -> Bool) -> Bool {
        var p: PageNode? = self
        for _ in 0...levels { if let q = p, test(q) { return true }; p = p?.parent }
        return false
    }
}

nonisolated private struct Leaf {
    enum Kind { case seen, label, mark, tile, pressed, dropped }
    let text: String
    let kind: Kind
    let node: PageNode
    var name: String?
    var amount: String?
    // An amount that can't be told for certain, so its box can't be read.
    var isBroken = false
    // Read as a part of the amount beside it.
    var isPartOfAmount = false

    var isText: Bool { kind == .seen || kind == .label }
    var isPlainWords: Bool { isText && (text.contains { $0.isLetter || $0.isNumber } || !Scrub.isWhole(text)) }
    // A footnote mark points to a limit that's somewhere else.
    var hasWords: Bool { isPlainWords || isText && Words.hasFootnote(text) }
    var isStatusTile: Bool { kind == .tile && ["icon", "button", "both"].contains(text) }
}

nonisolated private struct Box {
    let node: PageNode
    let deal: PageDeal
    // A picture or label names the store too.
    let isConfirmed: Bool
}

nonisolated private enum BoxRead { case deal(Box), unreadable, unmarked, ad }

nonisolated final class TreeParser {
    private static let mostLeaves = 40
    // Far past any real page. Reading stops there, so a huge one can't hang the extension.
    static let mostBoxes = 1500

    private let bank: DealsBank
    private let rules: BankRules
    private let root: PageNode
    private var leaves: [Leaf] = []
    private var on: [PageNode] = []
    private var offSwitches: [PageNode] = []
    private var holdsOffSwitch = Set<ObjectIdentifier>()
    private var amountsBefore = [0]
    private var isCapped = false
    private var tileNames: [ObjectIdentifier: Set<String>] = [:]

    init(_ json: [Any], _ bank: DealsBank, _ rules: BankRules) {
        (self.bank, self.rules) = (bank, rules)
        root = PageNode(json, parent: nil)
        flatten(root, hidden: false)
        findAmounts()
        for n in offSwitches where !isHeart(n) {
            var p: PageNode? = n
            while let q = p, !q.isWholePage, holdsOffSwitch.insert(ObjectIdentifier(q)).inserted { p = q.parent }
        }
    }

    func read(cutShort: Bool) -> DealsRead {
        let said = leaves.filter(\.isText).map(\.text)
        if said.contains(where: { Words.signIn.hits($0) }), !said.contains(where: { Words.signOut.hits($0) }) {
            return .refused(DealsRefusal(reason: .signedOut, bank: bank))
        }

        let (boxes, unreadable, others) = findBoxes()
        var inBox = [Bool](repeating: false, count: leaves.count)
        for b in boxes { for i in b.node.first..<b.node.end { inBox[i] = true } }
        let outside = leaves.indices.filter { !inBox[$0] && leaves[$0].isText }
        var isOther = [Bool](repeating: false, count: leaves.count)
        for r in others { for i in r { isOther[i] = true } }
        // Text the page script left out, or that nothing here understands, may
        // say that the list is only a part of the deals, or of other deals.
        let lostSome = leaves.indices.contains { !inBox[$0] && leaves[$0].kind == .dropped && !isSitesOwn($0, boxes) }
        let isAllUnderstood = !lostSome && outside.allSatisfy { isOther[$0] || isUnderstood($0) }

        let view = view(boxes, outside)
        let limited = underLimits(boxes, inBox, isOther)
        let deals = Self.different(boxes.enumerated().map { k, box in
            var d = box.deal
            if limited.contains(k), d.terms?.hasSuffix(DealTerms.more) != true {
                d.terms = [d.terms, DealTerms.more].compactMap { $0 }.joined(separator: " · ")
            }
            return d
        })
        // Two readings of one deal can differ enough to look like two deals.
        let isDistinct = Set(deals.map(Self.offerKey)).count == deals.count
        let counts = counts(view, boxes, outside)
        let pageSays = total(counts, deals: deals.count, repeats: boxes.count - deals.count)
        func refusal(_ reason: DealsRefusal.Reason) -> DealsRead {
            .refused(DealsRefusal(reason: reason, bank: bank, read: deals.count, unreadable: unreadable, pageSays: pageSays))
        }
        if deals.isEmpty { return refusal(.nothing) }

        let read = rules.countsRepeats ? boxes.count : deals.count
        // Each pair is what was read and what there was to read.
        var shares = [(boxes.count, boxes.count + unreadable)]
        if !view.isNarrowed, !isCapped {
            shares += (counts.all + counts.ofTotals).map { (min(read, $0), $0) } + [counts.sectioned, counts.placed]
        }
        if shares.contains(where: { $0.0 * 2 < $0.1 }) { return refusal(.tooLittle) }

        let isAllHere = view.isOfAll && !view.isNarrowed && !cutShort && !isCapped && unreadable == 0 && isDistinct
            && !outside.contains { Words.more.hits(leaves[$0].text) } && counts.agree(deals: deals.count, boxes: boxes.count, rules)
        let isFull = isAllHere && isAllUnderstood
        let isProved = isAllHere && counts.groupsAgree(deals: deals.count, boxes: boxes.count, rules)
            && leaves.indices.allSatisfy { inBox[$0] || isOther[$0] || saysNothingOfList($0, boxes) }
        return .page(DealsPage(
            bank: bank, page: .offers, status: isFull ? .full : .partial, pageSays: pageSays, deals: deals, reachedEnd: isFull || isProved))
    }

    // MARK: Text in page order

    private func flatten(_ n: PageNode, hidden: Bool) {
        n.first = leaves.count
        if n.isOn || selectedName(n.attrs["aria-label"] ?? "") != nil { on.append(n) }
        if n.isOffSwitch { offSwitches.append(n) }
        let hidden = hidden || n.attrs["sr"] != nil
        func add(_ text: String, _ kind: Leaf.Kind) {
            guard !text.isEmpty else { return }
            leaves.append(Leaf(text: text, kind: kind, node: n, name: kind == .seen ? Words.name(text) : nil))
        }
        for k in ["aria-label", "aria-description", "alt", "title", "text", "label", "accessible-text"] {
            if let v = n.attrs[k] { add(Scrub.line(v), .label) }
        }
        for k in ["type", "state", "marks"] {
            for m in (n.attrs[k] ?? "").split(separator: " ") {
                add(m.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1-$2", options: .regularExpression), .mark)
            }
        }
        if let v = n.attrs["tile"] { add(v, .tile) }
        if let v = n.attrs["dropped"] { add(v, .dropped) }
        if n.attrs["aria-pressed"] == "true" || n.attrs["aria-checked"] == "true" { add("pressed", .pressed) }
        for o in n.order {
            if let s = o as? String { add(s, hidden ? .label : .seen) } else if let k = o as? PageNode { flatten(k, hidden: hidden) }
        }
        n.end = leaves.count
    }

    private func findAmounts() {
        // Bullets and icons between two parts of an amount don't part them.
        let seen = leaves.indices.filter { i in leaves[i].kind == .seen && (leaves[i].isPlainWords || leaves[i].text.contains("$")) }
        for (at, i) in seen.enumerated() {
            let s = leaves[i].text
            func neighbor(_ step: Int) -> Leaf? {
                guard seen.indices.contains(at + step) else { return nil }
                let l = leaves[seen[at + step]]
                return near(leaves[i].node, l.node) ? l : nil
            }
            func isBroken() { (leaves[i].amount, leaves[i].isBroken) = ("?", true) }

            if s.contains(Scrub.join) { isBroken() } else if let g = Words.shortAmount.groups(s) {
                var amount: String?
                if !g[2].isEmpty { amount = g[1] } else if let next = neighbor(1) {
                    // "10%" and "cash back" can sit in elements of their own. A
                    // capital after dollars is a button or a balance's name.
                    if Words.amountTail.hits(next.text), g[1].hasSuffix("%") || next.text.first!.isLowercase, !next.node.above(1, where: \.isControl) {
                        amount = "\(g[1]) \(next.text)"
                        if Words.isOffer(amount!) { leaves[seen[at + 1]].isPartOfAmount = true }
                    } else if Words.digitsFirst.hits(next.text) { isBroken() }
                }
                guard let amount, Words.isOffer(amount) else { continue }
                let before = neighbor(-1)?.text ?? ""
                if Words.digitsOnly.hits(before) { isBroken() } else {
                    let isUpTo = Words.upTo.hits(before)
                    if isUpTo { leaves[seen[at - 1]].isPartOfAmount = true }
                    leaves[i].amount = isUpTo ? "Up to \(amount)" : amount
                }
            } else if s.count < 300, Words.sentence.hits(s), let g = Words.sentenceAmount.groups(s) {
                // Several offers in one text are given whole, never in part.
                leaves[i].amount = Words.paid.all(in: s).count > 1 ? s : g[1]
            }
        }
        for l in leaves { amountsBefore.append(amountsBefore.last! + (l.amount == nil ? 0 : 1)) }
    }

    private func near(_ a: PageNode, _ b: PageNode) -> Bool {
        var p: PageNode? = a
        for _ in 0..<3 { if let q = p, !q.isWholePage, b.isInside(q) { return true }; p = p?.parent }
        return false
    }

    private func amounts(_ n: PageNode) -> Int { amountsBefore[n.end] - amountsBefore[n.first] }

    // MARK: One box, one store, one amount

    // A box whose store or amount isn't certain is counted, never guessed at:
    // a neighbor's amount on the wrong store is worse than no deal.
    // `others`: parts of the page known to be an ad or a balance.
    private func findBoxes() -> (boxes: [Box], unreadable: Int, others: [Range<Int>]) {
        var boxes: [Box] = []
        var others: [Range<Int>] = []
        var unreadable = 0
        var unmarked = 0
        var i = 0
        while i < leaves.count {
            defer { i += 1 }
            if boxes.count + unreadable + unmarked >= Self.mostBoxes { isCapped = true; break }
            let leaf = leaves[i]
            let core: PageNode
            if leaf.amount != nil {
                guard let found = nearestStore(leaf.node) else {
                    if isAd(leaf.node) { continue }
                    if isMarked(leaf.node, climbing: true) { unreadable += 1 } else { unmarked += 1 }
                    continue
                }
                if leaves[found.first..<found.end].contains(where: { $0.isText && Words.account.hits($0.text) }) {
                    others.append(found.first..<found.end)
                    i = found.end - 1
                    continue
                }
                core = wholeTile(found)
            } else if leaf.kind == .label, amounts(leaf.node) == 0, !leaf.node.isWholePage, LabelPair(leaf.text) != nil,
                !leaf.node.above(12, where: { !$0.isWholePage && amounts($0) == 1 }) {
                core = wholeTile(leaf.node)
            } else { continue }

            var end = core.end
            switch readBox(core) {
            case .deal(let box): boxes.append(box); end = max(end, box.node.end)
            case .unreadable: unreadable += max(1, shortAmounts(core))
            case .unmarked: (unmarked, others) = (unmarked + 1, others + [core.first..<core.end])
            case .ad: others.append(core.first..<core.end)
            }
            i = max(i, end - 1)
        }
        // With no mark anywhere the bank has renamed its parts, and these may well be deals.
        if !leaves.contains(where: { $0.kind == .tile }) { unreadable += unmarked }
        if rules.needsTileMark { unreadable += tilesLeftOver(boxes) }

        // One line over different amounts is a category or a slogan, not a store.
        var amountsOf: [String: Set<String>] = [:]
        for b in boxes where !b.isConfirmed { amountsOf[Words.key(b.deal.store), default: []].insert(Words.amountKey(b.deal.amount)) }
        let kept = boxes.filter { $0.isConfirmed || amountsOf[Words.key($0.deal.store)]!.count == 1 }
        return (kept, unreadable + boxes.count - kept.count, others)
    }

    private func isMarked(_ n: PageNode, climbing: Bool = false) -> Bool {
        if !rules.needsTileMark || leaves[n.first..<n.end].contains(where: { $0.kind == .tile }) { return true }
        var p = n.parent
        while let q = p, !q.isWholePage, amounts(q) == amounts(n) {
            if q.attrs["tile"] != nil || climbing && leaves[q.first..<q.end].contains(where: { $0.kind == .tile }) { return true }
            p = q.parent
        }
        return false
    }

    // Labeled as one inside, just before, or on something around it.
    private func isAd(_ n: PageNode) -> Bool {
        if leaves[n.first..<n.end].contains(where: { Words.ad.hits($0.text) }) { return true }
        var at: PageNode? = n
        while let q = at, let p = q.parent, !p.isWholePage {
            if p.saysAd { return true }
            if q.placeInParent > 0 {
                let before = p.kids[q.placeInParent - 1]
                if before.end - before.first == 1, Words.ad.hits(leaves[before.first].text) { return true }
            }
            at = p
        }
        return false
    }

    private func nearestStore(_ start: PageNode) -> PageNode? {
        var n = start
        while !n.isWholePage, n.end - n.first <= Self.mostLeaves {
            if !stores(n).isEmpty { return n }
            guard let p = n.parent else { return nil }
            // The next box up holds other deals, so this one has no store of its own.
            if amounts(p) > amounts(n), !isOneAmount(p) { return nil }
            // Two items of one list: the store next door isn't this amount's.
            if n.isItem, p.kids.contains(where: { $0 !== n && $0.tag == n.tag && !stores($0).isEmpty }) { return nil }
            if hasStatus(n), p.kids.contains(where: { $0 !== n && hasStatus($0) && !stores($0).isEmpty }) { return nil }
            n = p
        }
        return nil
    }

    // Out to every amount of the same tile, since one outside the box can hold
    // its limit. A short amount and a sentence are one tile too, even where a
    // slogan beside the sentence looks like a second store.
    private func wholeTile(_ box: PageNode) -> PageNode {
        func names(_ n: PageNode) -> Set<String> {
            if let known = tileNames[ObjectIdentifier(n)] { return known }
            let part = n.first..<n.end
            let found = Set((seenNames(part) + pictureNames(part) + ownNames(n)).map(Words.key))
            tileNames[ObjectIdentifier(n)] = found
            return found
        }
        lazy var own = names(box)
        func isSameTile(_ p: PageNode) -> Bool {
            if p.end - p.first > Self.mostLeaves, amounts(p) >= 10 { return false }
            let (inner, outer) = (box.tile, p.tile)
            return leaves[p.first..<p.end].allSatisfy { l in l.amount == nil || [inner, outer].contains { $0 === l.node.tile } }
                && (shortAmounts(p) == 1 && (outer != nil || amounts(p) == 2) || names(p) == own)
        }
        var (out, n) = (box, box)
        while let p = n.parent, !p.isWholePage, !n.isTile || p.above(12, where: \.isTile) {
            if amounts(p) > amounts(n) {
                if !isSameTile(p) { break }
                out = p
            }
            n = p
        }
        return out
    }

    private func seenNames(_ part: Range<Int>) -> [String] {
        Self.unique(leaves[part].compactMap(\.name))
    }

    private func pictureNames(_ part: Range<Int>) -> [String] {
        Self.unique(leaves[part].filter { $0.kind == .label }.compactMap { leaf in
            guard leaf.node.attrs["alt"] != nil || leaf.node.attrs["role"] == "img" || Words.logo.hits(leaf.text) else { return nil }
            return LabelPair(leaf.text)?.store ?? Words.name(Words.logo.removed(from: leaf.text))
        })
    }

    // The box's own label. Other labels describe controls, not stores.
    private func ownNames(_ n: PageNode) -> [String] {
        Self.unique(leaves[n.first..<n.end].filter { $0.kind == .label && ($0.node === n || LabelPair($0.text) != nil) }.compactMap { leaf in
            LabelPair(leaf.text)?.store ?? (Words.partOfPage.hits(leaf.text) ? nil : Words.name(Words.logo.removed(from: leaf.text)))
        })
    }

    private func stores(_ n: PageNode) -> [String] {
        let part = n.first..<n.end
        for names in [seenNames(part), pictureNames(part)] where !names.isEmpty { return names }
        return ownNames(n)
    }

    private func hasStatus(_ n: PageNode) -> Bool { hasStatus(n.first..<n.end) }

    private func hasStatus(_ part: Range<Int>) -> Bool {
        leaves[part].contains { $0.isStatusTile || Words.added.hits($0.text) || Words.notAdded.hits($0.text) }
    }

    private func shortAmounts(_ n: PageNode) -> Int {
        leaves[n.first..<n.end].filter { $0.amount != nil && Words.shortAmount.hits($0.text) }.count
    }

    // A short amount and a sentence that repeats it are one amount.
    private func isOneAmount(_ n: PageNode) -> Bool {
        let all = leaves[n.first..<n.end].filter { $0.amount != nil }
        let short = all.filter { Words.shortAmount.hits($0.text) }.count
        return short <= 1 && all.count - short <= 1 && Set(all.compactMap(\.amount).map(Words.amountKey)).count == 1
    }

    private func readBox(_ core: PageNode) -> BoxRead {
        let node = widened(core)
        if isAd(node) { return .ad }
        if !isMarked(node) { return .unmarked }
        let part = node.first..<node.end
        if leaves[part].contains(where: { $0.isBroken || $0.kind == .dropped }) || isCutOff(node) { return .unreadable }

        let pairs = leaves[part].filter { $0.kind == .label }.compactMap { LabelPair($0.text) }
        guard let (name, isConfirmed) = store(core, node, pairs) else { return .unreadable }
        // The mark itself stays with the terms.
        let store = name.trimmingCharacters(in: Words.footnoteMarks.union(.whitespaces))
        if store.isEmpty || !rules.needsTileMark && isPersonsOwn(store, node) { return .unreadable }
        let seen = part.filter { leaves[$0].amount != nil }
        guard seen.isEmpty || isOneAmount(node) else { return .unreadable }
        let amounts = seen.compactMap { leaves[$0].amount } + pairs.map(\.amount)
        let short = seen.first { Words.shortAmount.hits(leaves[$0].text) }
        guard Set(amounts.map(Words.amountKey)).count == 1, let amount = short.flatMap({ leaves[$0].amount }) ?? amounts.first else { return .unreadable }
        // An offer in steps is given whole, so it can't lose a name.
        if Words.paid.all(in: amount).count > 1, Words.isPersonal(amount, store: store) { return .unreadable }

        let lines = part.filter { leaves[$0].kind == .seen && leaves[$0].hasWords && !leaves[$0].isPartOfAmount && $0 != short }.map { leaves[$0].text }
        let labels = part.filter { leaves[$0].kind == .label && leaves[$0].hasWords }.map { leaves[$0].text }
        let known = KnownDeal(store: store, alias: pairs.first?.store, amount: amount, texts: lines + labels)
        // Whatever the deal doesn't hold already may be a limit, so it goes with it.
        let added = lines.filter { !known.explains($0) }
        let knownToo = known.with(added)
        var terms = DealTerms()
        for l in added { terms.add(l, store: store) }
        for l in labels where !knownToo.explains(l) { terms.add(knownToo.added(by: l), store: store) }

        let status = status(node, known, knownToo)
        let online = (lines + labels).contains { Words.onlineOnly.hits($0) }
        let inStore = (lines + labels).contains { Words.inStoreOnly.hits($0) }
        return .deal(Box(
            node: node,
            deal: PageDeal(
                store: store, amount: amount, terms: terms.text, ends: known.ends, added: bank.reader.added(status),
                channel: online == inStore ? nil : online ? .online : .inStore),
            isConfirmed: isConfirmed))
    }

    // Without the bank's own mark, a card or a rewards total can look like a deal.
    private func isPersonsOwn(_ store: String, _ node: PageNode) -> Bool {
        if Words.ownRewards.hits(store) { return true }
        if node.isItem || !pictureNames(node.first..<node.end).isEmpty { return false }
        return Words.cardDigits.hits(store)
            || leaves[node.first..<node.end].contains { $0.hasWords && (Words.ownRewards.hits($0.text) || Words.isCardNumber($0.text)) }
    }

    private func status(_ n: PageNode, _ known: KnownDeal, _ knownToo: KnownDeal) -> BoxStatus {
        var out = BoxStatus()
        out.isOff = hasOffSwitch(n)
        let said = (n.first..<n.end).filter { leaves[$0].isPlainWords }.map { leaves[$0] }
        func isWhole(_ l: Leaf) -> Bool {
            l.isPartOfAmount || known.explains(l.text) || [Words.condition, Words.sentence, Words.end].contains { $0.hits(l.text) }
        }
        for (at, l) in said.enumerated() where !l.node.isChooser && !Words.heart.hits(l.text) {
            let isAlone = [at - 1, at + 1].allSatisfy { !said.indices.contains($0) || isWhole(said[$0]) }
            out.hear((l.kind == .seen ? known : knownToo).rest(of: l.text), isAlone: isAlone)
        }
        for l in leaves[n.first..<n.end] where !l.node.isChooser {
            switch l.kind {
            case .mark: out.marks.append(l.text)
            case .tile: out.tiles.append(l.text)
            case .seen, .label, .dropped: break
            // A pressed heart is a favorite.
            case .pressed: out.pressed = out.pressed || leaves[l.node.first..<l.node.end].contains { Words.notAdded.hits($0.text) }
            }
        }
        return out
    }

    // In the box, or around it on the same tile.
    private func hasOffSwitch(_ n: PageNode) -> Bool {
        var at: PageNode? = n
        while let q = at, !q.isWholePage, q === n || amounts(n) > 0 && amounts(q) == amounts(n) {
            if holdsOffSwitch.contains(ObjectIdentifier(q)) { return true }
            if q.isTile, q.parent?.tile == nil { return false }
            at = q.parent
        }
        return false
    }

    private func isHeart(_ n: PageNode) -> Bool {
        guard n.end - n.first <= Self.mostLeaves, n.tag != "input" || (n.parent?.order.count ?? 0) <= Self.mostLeaves else { return false }
        let says = n.tag == "input" ? wordsBeside(n) : words(n)
        return !says.isEmpty && says.allSatisfy { Words.heart.hits($0) }
    }

    // Text of the deal's own tile, or right beside it, that the box doesn't
    // take in and that isn't plainly the page's.
    private func isCutOff(_ node: PageNode) -> Bool {
        func hasMore(_ q: PageNode) -> Bool {
            (q.first..<q.end).contains { i in
                (i < node.first || i >= node.end) && (leaves[i].kind == .dropped || leaves[i].hasWords && !isUnderstood(i))
            }
        }
        if node.isItem || leaves[node.first..<node.end].contains(where: { $0.kind == .tile && $0.text == "box" }) { return false }
        guard let p = node.parent, !p.isWholePage else { return false }
        if amounts(node) > 0, amounts(p) == amounts(node), hasMore(p) { return true }
        var at: PageNode? = p
        while let q = at, !q.isWholePage, amounts(q) == amounts(node) {
            if q.isItem || q.attrs["tile"] == "box" { return hasMore(q) }
            at = q.parent
        }
        return false
    }

    // The one name beside the amount that nothing in the box disagrees with.
    private func store(_ core: PageNode, _ node: PageNode, _ pairs: [LabelPair]) -> (name: String, isConfirmed: Bool)? {
        let part = node.first..<node.end
        let lines = seenNames(part)
        let pictures = pictureNames(part)
        let paired = Self.unique(pairs.map(\.store))
        guard paired.count <= 1 else { return nil }

        var name: String
        if let label = paired.first {
            // The label ties a store to its amount, so it settles which of two lines is the store.
            let exact = lines.filter { Words.key($0) == Words.key(label) }
            let same = exact.isEmpty ? lines.filter { Self.sameStore($0, label) } : exact
            guard lines.isEmpty || same.count == 1 else { return nil }
            name = same.first ?? label
            if !pictures.isEmpty, !pictures.contains(where: { Self.sameStore($0, name) }) { return nil }
        } else if !pictures.isEmpty {
            let same = lines.filter { l in pictures.contains { Words.key($0) == Words.key(l) } }
            guard same.count == 1 || lines.isEmpty && pictures.count == 1 else { return nil }
            name = same.first ?? pictures[0]
        } else {
            let names = lines.isEmpty ? ownNames(core) : lines
            guard names.count == 1 else { return nil }
            name = names[0]
        }
        if paired.isEmpty, pictures.isEmpty || lines.isEmpty, hasRefusedName(node, before: name) { return nil }
        if pairs.isEmpty, leaves[part].contains(where: { $0.kind == .label && LabelPair.inStoresPlace($0.text).map(isRefusedName) ?? false }) { return nil }
        // Nothing seen says where a label's store ends and a limit begins.
        if lines.isEmpty, pictures.isEmpty, !paired.isEmpty, name.contains(where: { ",;:$%|".contains($0) }) || name.contains(" - ") { return nil }
        // A name that only the wider box has may be the tile next door.
        guard stores(core).contains(where: { Self.sameStore($0, name) }) else { return nil }
        return (name, !pictures.isEmpty || !paired.isEmpty)
    }

    // A line where the store's name goes, that can't be one. The next line is
    // then a slogan or a category, and never the store.
    private func hasRefusedName(_ n: PageNode, before name: String) -> Bool {
        var isBefore = true
        for l in leaves[n.first..<n.end] where l.hasWords {
            if Words.key(l.name ?? "") == Words.key(name) { isBefore = false }
            let isPicture = l.kind == .label && (l.node.attrs["alt"] != nil || l.node.attrs["role"] == "img")
            guard l.kind == .seen && (isBefore || l.node.above(2, where: \.isHeading)) || isPicture else { continue }
            if isRefusedName(isPicture ? Words.logo.removed(from: l.text) : l.text) { return true }
        }
        return false
    }

    private func isRefusedName(_ s: String) -> Bool {
        guard !Scrub.isWhole(s) || s.contains(where: \.isLetter), Words.name(s) == nil else { return false }
        let others = [Words.control, Words.endSoon, Words.over, Words.expiry, Words.end, Words.condition, Words.sentence, Words.shortAmount, Words.amountTail, Words.upTo, Words.added, Words.notAdded, Words.inLabel, Words.ad]
        return !Words.isFiller(s) && !others.contains { $0.hits(s) }
    }

    // Takes in the deal's picture, end date, terms and button, and stops at
    // anything that belongs to the page or to another deal.
    private func widened(_ core: PageNode) -> PageNode {
        var n = core
        while !n.isItem, let p = n.parent, !p.isWholePage, amounts(p) == amounts(core), p.end - p.first <= Self.mostLeaves {
            let around = [p.first..<n.first, n.end..<p.end]
            func any(_ test: (Leaf) -> Bool) -> Bool { around.contains { leaves[$0].contains(where: test) } }
            if any({ l in
                Words.count.hits(l.text) || Words.suggestion.hits(l.text) || l.node.isChooser
                    || l.node.isHeading && l.name == nil && Scrub.isWhole(l.text) && !Words.category.hits(l.text) && !Words.ad.hits(l.text)
            }) { break }
            if hasStatus(n), around.contains(where: { hasStatus($0) }) { break }
            if amounts(core) == 0, any({ $0.kind == .label && LabelPair($0.text) != nil }) { break }
            let own = Set((seenNames(n.first..<n.end) + pictureNames(n.first..<n.end)).map(Words.key))
            // Its picture and its name are both in already, so other names are other things.
            let isNamed = !Set(seenNames(n.first..<n.end).map(Words.key)).isDisjoint(with: pictureNames(n.first..<n.end).map(Words.key))
            if isNamed, around.contains(where: { r in (seenNames(r) + pictureNames(r)).contains { !own.contains(Words.key($0)) } }) { break }
            n = p
        }
        return n
    }

    // Tiles with Chase's button or icon but no amount that could be read.
    private func tilesLeftOver(_ boxes: [Box]) -> Int {
        leaves.filter { l in l.isStatusTile && !boxes.contains { l.node.isInside($0.node) } && !l.node.above(12) { !$0.isWholePage && amounts($0) == 1 } }.count
    }

    // MARK: How much of the page this is

    private struct View {
        // It says it's a list of all the deals, and no other tab is on.
        let isOfAll: Bool
        // A tab, filter or search leaves some deals out.
        let isNarrowed: Bool
        // The tab that's on is the one for all of them.
        let isWholeTab: Bool
    }

    private struct Counts {
        var all: [Int] = []        // "All offers (86)"
        var elsewhere: [Int] = []  // the same on a tab that's off
        var numbered: [Int] = []   // "86 offers"
        var ofTotals: [Int] = []   // "12 of 86"
        var sectioned = (0, 0)
        var placed = (0, 0)
        var sectionSum: Int?
        var isWholeTab = false
        // Every deal is under a group whose own count is what was read there.
        var isEveryGroupWhole = false

        func groupsAgree(deals: Int, boxes: Int, _ rules: BankRules) -> Bool {
            rules.groupsProve && isWholeTab && isEveryGroupWhole && boxes == deals && elsewhere.allSatisfy { $0 == deals }
        }

        func agree(deals: Int, boxes: Int, _ rules: BankRules) -> Bool {
            // A number of offers with no "all" can be a section's, or a filter's.
            // Every place from 1 to the last taken is a count of them all.
            let hasProof = !all.isEmpty || isWholeTab && placed.1 > 0 && placed.0 == placed.1
                || groupsAgree(deals: deals, boxes: boxes, rules)
            if rules.needsCount, !hasProof { return false }
            return sectioned.0 == sectioned.1 && placed.0 == placed.1 && all.allSatisfy { $0 == deals }
                && (numbered + ofTotals).allSatisfy { $0 == deals || rules.countsRepeats && $0 == boxes }
        }
    }

    private func isEverything(_ text: String) -> Bool {
        rules.everything.hits(Words.count.groups(text)?[1] ?? text)
    }

    // The tab in "All deals is selected", from a bank that says it that way.
    private func selectedName(_ label: String) -> String? {
        rules.groupsProve ? Words.selected.groups(label)?[1] : nil
    }

    private func view(_ boxes: [Box], _ outside: [Int]) -> View {
        let inBoxes = Set(boxes.map { ObjectIdentifier($0.node) })
        var isWholeTab = false
        var hasOtherTab = false
        var isNarrowed = outside.contains { Words.narrowed.hits(leaves[$0].text) }
        for n in on where !n.above(200, where: { inBoxes.contains(ObjectIdentifier($0)) }) {
            var says = Self.unique(words(n).map { selectedName($0) ?? $0 })
            if says.isEmpty, n.tag == "input" { says = wordsBeside(n) }
            if says.count != 1 || !isEverything(says[0]) { isNarrowed = true } else if says[0].lowercased().hasPrefix("all") { isWholeTab = true } else { hasOtherTab = true }
        }
        let isOfAll = !hasOtherTab && (isWholeTab || outside.contains { countOfAll($0) != nil })
        return View(isOfAll: isOfAll, isNarrowed: isNarrowed, isWholeTab: isWholeTab)
    }

    private func words(_ n: PageNode) -> [String] {
        Self.unique(leaves[n.first..<n.end].filter { $0.kind == .seen || $0.kind == .label }.map(\.text))
    }

    // The label of a checkbox or radio button, which comes after it if it can.
    private func wordsBeside(_ n: PageNode) -> [String] {
        guard let p = n.parent, let i = p.order.firstIndex(where: { ($0 as? PageNode) === n }) else { return [] }
        for j in [i + 1, i - 1] where p.order.indices.contains(j) {
            if let s = p.order[j] as? String { return [s] }
            if let k = p.order[j] as? PageNode, !words(k).isEmpty { return words(k) }
        }
        return []
    }

    private func isOff(_ i: Int) -> Bool { leaves[i].node.above(3) { $0.isOff } }

    // "All offers (86)", unless it's on a tab that's off.
    private func countOfAll(_ i: Int) -> Int? {
        if isOff(i) { return nil }
        return everyCount(i)
    }

    private func everyCount(_ i: Int) -> Int? {
        let text = leaves[i].text
        if let g = Words.allNumbered.groups(text) { return Words.number(g[1]) }
        guard let g = Words.count.groups(text), g[1].lowercased().hasPrefix("all"), rules.everything.hits(g[1]) else { return nil }
        return Words.number(g[2])
    }

    private func counts(_ view: View, _ boxes: [Box], _ outside: [Int]) -> Counts {
        var out = Counts()
        out.isWholeTab = view.isWholeTab
        var heads: [(at: Int, count: Int, isHeading: Bool)] = []
        // A group with no count, or one that may be closed, can hold deals that aren't here.
        var hasOtherGroup = false
        for i in outside {
            let text = leaves[i].text
            if let n = everyCount(i) {
                if isOff(i) { out.elsewhere.append(n) } else { out.all.append(n) }
            } else if let g = Words.count.groups(text), let n = Words.number(g[2]), n > 0 {
                if leaves[i].kind == .seen, !leaves[i].node.above(2, where: \.isControl) {
                    heads.append((i, n, leaves[i].node.above(2) { $0.isHeading }))
                } else { hasOtherGroup = true }
            } else if let n = Words.numbered.groups(text).flatMap({ Words.number($0[1]) }) {
                out.numbered.append(n)
            } else if let n = Words.ofTotal.groups(text).flatMap({ Words.number($0[1]) }), n > 0 {
                out.ofTotals.append(n)
            } else if Words.count.hits(text) || leaves[i].hasWords && leaves[i].node.above(4, where: \.isHeading)
                && !(heads.isEmpty && (Words.title.hits(text) || rules.everything.hits(text))) {
                hasOtherGroup = true
            }
        }

        let starts = boxes.map(\.node.first)
        let sum = heads.reduce(0) { $0 + $1.count }
        var sections: [(read: Int, count: Int)] = []
        out.isEveryGroupWhole = !hasOtherGroup && heads.first.map { h in starts.allSatisfy { $0 > h.at } } ?? false
        for (k, h) in heads.enumerated() {
            let next = k + 1 < heads.count ? heads[k + 1].at : leaves.count
            let read = starts.filter { (h.at..<next).contains($0) }.count
            if !h.isHeading || read != h.count { out.isEveryGroupWhole = false }
            // A count for the whole page, with the counted sections under it.
            if read == 0, h.isHeading, heads.count > 1, h.count * 2 == sum { sections.append((boxes.count, h.count)) }
            // A row of filters has counts too, with no deals under each.
            else if read > 0 || h.isHeading { sections.append((read, h.count)) }
        }
        out.sectioned = (sections.reduce(0) { $0 + min($1.read, $1.count) }, sections.reduce(0) { $0 + $1.count })
        // Sections can share deals, so several add up only once all are read with no repeat.
        if sections.count == 1 || !sections.isEmpty && sections.allSatisfy({ $0.read == $0.count }) { out.sectionSum = out.sectioned.1 }

        // "3 of 86" on the boxes: which of the 86 are here, so a repeat can't stand in for a missing one.
        var places: [Int: Set<Int>] = [:]
        for b in boxes {
            for l in leaves[b.node.first..<b.node.end] where l.kind == .label {
                if let g = Words.place.groups(l.text), let at = Int(g[1]), let of = Int(g[2]) { places[of, default: []].insert(at) }
            }
        }
        out.placed = (places.values.reduce(0) { $0 + $1.count }, places.keys.reduce(0, +))
        out.ofTotals += places.keys
        return out
    }

    // Only a number that counts different deals, as the deals returned do.
    private func total(_ c: Counts, deals: Int, repeats: Int) -> Int? {
        if rules.countsRepeats || repeats > 0 { return nil }
        return [c.ofTotals.max(), (c.all + c.elsewhere).max(), c.numbered.max(), c.sectionSum].compactMap { $0 }.first { $0 >= deals }
    }

    // The site's own header above the deals, or its footer below them.
    private func isSitesOwn(_ i: Int, _ boxes: [Box]) -> Bool {
        guard leaves[i].text == "site", let first = boxes.first, let last = boxes.last else { return false }
        return i < first.node.first || i >= last.node.end
    }

    // Text outside the deals that says nothing against this being all of them.
    private func isUnderstood(_ i: Int) -> Bool {
        let l = leaves[i]
        if !l.hasWords || isOff(i) { return true }
        if !Scrub.isWhole(l.text) { return false }
        if l.kind == .label, Words.region.hits(l.text) { return true }
        if let name = selectedName(l.text), isEverything(name) { return true }
        if let own = rules.ownLines, own.hits(l.text) { return true }
        if Words.category.hits(l.text), l.node.above(2, where: \.isControl) { return true }
        return [
            Words.title, rules.everything, Words.allNumbered, Words.numbered, Words.numberedOf, Words.count, Words.section, Words.endSoon, Words.control, Words.signOut, Words.ad,
        ].contains { $0.hits(l.text) }
    }

    // Understood, or part of the site around the deals with no word of a list.
    // A frame that wouldn't open can hold deals wherever it is.
    private func saysNothingOfList(_ i: Int, _ boxes: [Box]) -> Bool {
        let l = leaves[i]
        if l.kind != .dropped, !l.isText || isUnderstood(i) { return true }
        guard let first = boxes.first, let last = boxes.last, i < first.node.first || i >= last.node.end else { return false }
        if l.kind == .dropped { return ["header", "nav", "footer"].contains(l.node.tag) }
        return Scrub.isWhole(l.text) && !Words.ofList.hits(l.text)
    }

    // The deals under a heading that may be a limit on them, as in "Online only".
    private func underLimits(_ boxes: [Box], _ inBox: [Bool], _ isOther: [Bool]) -> Set<Int> {
        var startsBefore = [Int](repeating: 0, count: leaves.count + 1)
        for b in boxes { startsBefore[b.node.first + 1] += 1 }
        for i in leaves.indices { startsBefore[i + 1] += startsBefore[i] }
        func hasDeals(_ n: PageNode) -> Bool { startsBefore[n.end] > startsBefore[n.first] }
        // A row of a list of deals with nothing else in it. One in a list of its
        // own is a filter, unless it's a real heading.
        func isOwnRow(_ q: PageNode, _ n: PageNode) -> Bool {
            q.end - q.first <= Self.mostLeaves && (n.isHeading || q.parent.map(hasDeals) ?? false)
                && (q.first..<q.end).allSatisfy { leaves[$0].node.isInside(n) || !leaves[$0].isStatusTile && isUnderstood($0) }
        }
        // The heading of a tile that couldn't be read is over nothing.
        func isInTile(_ n: PageNode) -> Bool {
            n.above(12) { ($0.isItem || $0.attrs["tile"] != nil) && !hasDeals($0) && !isOwnRow($0, n) }
        }
        var out = Set<Int>()
        var next = 0
        // The headings a deal here is under, outermost first.
        var open: [(node: PageNode, level: Int, isLimit: Bool)] = []
        for i in leaves.indices {
            while next < boxes.count, boxes[next].node.first <= i {
                if open.contains(where: \.isLimit) { out.insert(next) }
                next += 1
            }
            if next == boxes.count { break }
            if inBox[i] || isOther[i] { continue }
            guard let (node, level) = heading(i), !isInTile(node) else { continue }
            let text = leaves[i].text
            let isLimit = leaves[i].kind == .dropped || !isPlainHeading(text)
            if let last = open.last, last.node === node {
                open[open.count - 1].isLimit = last.isLimit || isLimit
                continue
            }
            if !isLimit, text.lowercased().hasPrefix("all") { open = [] }
            open.removeAll { $0.level >= level }
            open.append((node, level, isLimit))
        }
        return out
    }

    // A line with a count ranks below any real heading.
    private func heading(_ i: Int) -> (PageNode, Int)? {
        let l = leaves[i]
        if l.kind == .dropped {
            let isSections = l.text == "other" && l.node.tag == "header" && l.node.above(200) { ["section", "article"].contains($0.tag) }
            return isSections ? (l.node, 2) : nil
        }
        guard l.isText, !isOff(i), l.text.contains(where: \.isLetter) || !Scrub.isWhole(l.text) else { return nil }
        var p: PageNode? = l.node
        for _ in 0...4 { if let q = p, q.isHeading { return (q, q.headingLevel) }; p = p?.parent }
        return l.kind == .seen && Words.count.hits(l.text) && !l.node.above(2, where: \.isControl) ? (l.node, 7) : nil
    }

    private func isPlainHeading(_ text: String) -> Bool {
        let name = Words.count.groups(text)?[1] ?? text
        if name.lowercased().contains("online") { return false }
        return [
            Words.title, rules.everything, Words.addedTab, Words.allNumbered, Words.numbered, Words.numberedOf, Words.section, Words.endSoon, Words.category,
        ].contains { $0.hits(name) }
    }

    // MARK: Repeats

    static func different(_ deals: [PageDeal]) -> [PageDeal] {
        var out: [PageDeal] = []
        // Repeats that disagree on whether a deal is added leave it unknown for good.
        var disagreed = Set<Int>()
        var alike: [String: [Int]] = [:]
        for d in deals {
            let key = offerKey(d)
            guard let i = alike[key]?.first(where: { isSame(out[$0], d) }) else {
                alike[key, default: []].append(out.count)
                out.append(d)
                continue
            }
            if let a = out[i].added, let b = d.added, a != b { disagreed.insert(i) }
            out[i].added = disagreed.contains(i) ? nil : out[i].added ?? d.added
            out[i].terms = out[i].terms ?? d.terms
            out[i].ends = out[i].ends ?? d.ends
            out[i].channel = out[i].channel ?? d.channel
        }
        return out
    }

    private static func offerKey(_ d: PageDeal) -> String { "\(Words.key(d.store))|\(Words.amountKey(d.amount))" }

    private static func isSame(_ a: PageDeal, _ b: PageDeal) -> Bool {
        func agree<T: Equatable>(_ x: T?, _ y: T?) -> Bool { x == nil || y == nil || x == y }
        return agree(a.terms, b.terms) && agree(a.ends, b.ends) && agree(a.channel, b.channel)
    }

    private static func unique(_ names: [String]) -> [String] {
        var keys = Set<String>()
        return names.filter { keys.insert(Words.key($0)).inserted }
    }

    private static func sameStore(_ a: String, _ b: String) -> Bool {
        let (a, b) = (Words.key(a), Words.key(b))
        return a.contains(b) || b.contains(a)
    }
}
