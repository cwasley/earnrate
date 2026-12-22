import Foundation

// The page as PageReader.js sends it: [tag, attributes or 0, [children or strings]].
nonisolated final class PageNode {
    let tag: String
    let attrs: [String: String]
    private(set) weak var parent: PageNode?
    private(set) var kids: [PageNode] = []
    private(set) var order: [Any] = []
    var first = 0
    var end = 0

    init(_ json: [Any], parent: PageNode?) {
        tag = json.first as? String ?? "?"
        attrs = (json.count > 1 ? json[1] as? [String: String] : nil) ?? [:]
        self.parent = parent
        for k in (json.count > 2 ? json[2] as? [Any] : nil) ?? [] {
            if let s = k as? String { order.append(Scrub.line(s)) } else if let a = k as? [Any] {
                let n = PageNode(a, parent: self)
                kids.append(n)
                order.append(n)
            }
        }
    }

    // Parts of the page that hold many things, so never one deal's box.
    var isWholePage: Bool {
        ["body", "main", "header", "nav", "footer", "iframe", "frame"].contains(tag)
            || ["main", "banner", "navigation", "contentinfo", "tablist"].contains(attrs["role"] ?? "")
    }
    var isItem: Bool { ["li", "article", "tr"].contains(tag) || ["listitem", "article", "row"].contains(attrs["role"] ?? "") }
    var isHeading: Bool { tag.count == 2 && tag.first == "h" && ("1"..."6").contains(String(tag.last!)) || attrs["role"] == "heading" }
    var isChooser: Bool {
        ["tab", "radio", "checkbox", "option", "menuitem"].contains(attrs["role"] ?? "") || isSelected
    }
    var isSelected: Bool { attrs["aria-selected"] == "true" || !["", "false"].contains(attrs["aria-current"] ?? "") }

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
    enum Kind { case seen, label, mark, tile, pressed }
    let text: String
    let kind: Kind
    let node: PageNode
    var name: String?
    var amount: String?
}

nonisolated private struct Box {
    let node: PageNode
    let deal: PageDeal
}

nonisolated final class TreeParser {
    private static let mostLeaves = 40

    private let root: PageNode
    private var leaves: [Leaf] = []
    private var amountsBefore = [0]

    init(_ json: [Any]) {
        root = PageNode(json, parent: nil)
        flatten(root, hidden: false)
        findAmounts()
    }

    func read(_ bank: DealsBank, addedPage: Bool, cutShort: Bool) -> DealsRead {
        let (boxes, unreadable) = findBoxes(bank)
        let covered = boxes.map { $0.node.first..<$0.node.end }
        func outside(_ i: Int) -> Bool { !covered.contains { $0.contains(i) } }

        let said = leaves.filter { $0.kind == .seen || $0.kind == .label }.map(\.text)
        if said.contains(where: { Words.signIn.hits($0) }), !said.contains(where: { Words.signOut.hits($0) }) {
            return .refused(DealsRefusal(reason: .signedOut, bank: bank))
        }

        let onAdded = addedPage || leaves.indices.contains { i in
            leaves[i].kind == .seen && Words.addedTab.hits(leaves[i].text) && leaves[i].node.above(3) { $0.isSelected } && outside(i)
        }
        let deals = Self.different(boxes.map(\.deal)).map { deal in
            var d = deal
            if onAdded, d.added == nil { d.added = true }
            return d
        }

        let sections = countedSections(boxes, outside: outside)
        let pageSays = total(bank, sections, deals: deals.count, repeats: boxes.count - deals.count)
        func refusal(_ reason: DealsRefusal.Reason) -> DealsRead {
            .refused(DealsRefusal(reason: reason, bank: bank, read: deals.count, unreadable: unreadable, pageSays: pageSays))
        }
        if deals.isEmpty { return refusal(.nothing) }

        // Each pair is what was read and what there was to read.
        let shares = shares(boxes, sections, outside: outside) + [(boxes.count, boxes.count + unreadable)]
        if shares.contains(where: { $0.read * 2 < $0.of }) { return refusal(.tooLittle) }
        let isPartial = cutShort || shares.contains { $0.read * 10 < $0.of * 9 }
        return .page(DealsPage(
            bank: bank, page: onAdded ? .added : .offers, status: isPartial ? .partial : .full, pageSays: pageSays, deals: deals))
    }

    // MARK: Text in page order

    private func flatten(_ n: PageNode, hidden: Bool) {
        n.first = leaves.count
        let hidden = hidden || n.attrs["sr"] != nil
        func add(_ text: String, _ kind: Leaf.Kind) {
            guard !text.isEmpty else { return }
            leaves.append(Leaf(text: text, kind: kind, node: n, name: kind == .seen ? Words.name(text) : nil))
        }
        for k in ["aria-label", "alt", "title", "text", "label", "accessible-text"] {
            if let v = n.attrs[k] { add(Scrub.line(v), .label) }
        }
        for k in ["type", "state", "marks"] {
            for m in (n.attrs[k] ?? "").split(separator: " ") {
                add(m.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1-$2", options: .regularExpression), .mark)
            }
        }
        if let v = n.attrs["tile"] { add(v, .tile) }
        if n.attrs["aria-pressed"] == "true" || n.attrs["aria-checked"] == "true" { add("pressed", .pressed) }
        for o in n.order {
            if let s = o as? String { add(s, hidden ? .label : .seen) } else if let k = o as? PageNode { flatten(k, hidden: hidden) }
        }
        n.end = leaves.count
    }

    private func findAmounts() {
        let seen = leaves.indices.filter { leaves[$0].kind == .seen }
        for (at, i) in seen.enumerated() {
            let s = leaves[i].text
            if let g = Words.shortAmount.groups(s) {
                if !g[2].isEmpty { leaves[i].amount = g[1]; continue }
                // "10%" and "cash back" can sit in elements of their own.
                for j in seen[(at + 1)...].prefix(4) {
                    if Words.amountTail.hits(leaves[j].text) {
                        if near(leaves[i].node, leaves[j].node) { leaves[i].amount = "\(g[1]) \(leaves[j].text)" }
                        break
                    }
                    if leaves[j].name != nil || Words.shortAmount.hits(leaves[j].text) { break }
                }
            } else if s.count < 300, Words.sentence.hits(s), let g = Words.sentenceAmount.groups(s) {
                leaves[i].amount = g[1]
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
    private func findBoxes(_ bank: DealsBank) -> (boxes: [Box], unreadable: Int) {
        var boxes: [Box] = []
        var unreadable = 0
        var i = 0
        while i < leaves.count {
            defer { i += 1 }
            let leaf = leaves[i]
            if leaf.amount != nil {
                guard let core = nearestStore(leaf.node) else { unreadable += 1; continue }
                if text(core).said.contains(where: { Words.account.hits($0) }) { i = core.end - 1; continue }
                if let box = readBox(core, bank) { boxes.append(box) } else { unreadable += max(1, shortAmounts(core)) }
                i = max(i, (boxes.last.map { $0.node.isInsideOrHolds(core) ? $0.node.end : core.end } ?? core.end) - 1)
            } else if leaf.kind == .label, amounts(leaf.node) == 0, !leaf.node.isWholePage, LabelPair(leaf.text) != nil,
                !leaf.node.above(12, where: { !$0.isWholePage && amounts($0) == 1 }) {
                if let box = readBox(leaf.node, bank) { boxes.append(box) } else { unreadable += 1 }
                i = max(i, leaf.node.end - 1)
            }
        }
        if bank == .chase { unreadable += tilesLeftOver(boxes) }
        return (boxes, unreadable)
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

    private func seenNames(_ part: Range<Int>) -> [String] {
        Self.unique(leaves[part].compactMap(\.name))
    }

    // A picture's name, or the name of the box itself. Other labels describe
    // controls, not stores.
    private func labelNames(_ part: Range<Int>, of box: PageNode? = nil) -> [String] {
        Self.unique(leaves[part].filter { $0.kind == .label }.compactMap { leaf in
            if let pair = LabelPair(leaf.text) { return pair.store }
            let isPicture = leaf.node.attrs["alt"] != nil || leaf.node.attrs["role"] == "img" || Words.logo.hits(leaf.text)
            guard isPicture || leaf.node === box && !Words.control.hits(leaf.text) else { return nil }
            return Words.name(Words.logo.removed(from: leaf.text))
        })
    }

    private func stores(_ n: PageNode) -> [String] {
        let seen = seenNames(n.first..<n.end)
        return seen.isEmpty ? labelNames(n.first..<n.end, of: n) : seen
    }

    private func hasStatus(_ n: PageNode) -> Bool { hasStatus(n.first..<n.end) }

    private func hasStatus(_ part: Range<Int>) -> Bool {
        leaves[part].contains { $0.kind == .tile || Words.added.hits($0.text) || Words.notAdded.hits($0.text) }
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

    private func readBox(_ core: PageNode, _ bank: DealsBank) -> Box? {
        let pairs = leaves[core.first..<core.end].filter { $0.kind == .label }.compactMap { LabelPair($0.text) }
        let pairStores = Self.unique(pairs.map(\.store))
        guard pairStores.count <= 1 else { return nil }

        let found = stores(core)
        var store = found.first
        if let paired = pairStores.first {
            // The label ties a store to its amount, so it settles which of two lines is the store.
            let same = found.filter { Self.sameStore($0, paired) }
            guard found.isEmpty || same.count == 1 else { return nil }
            store = same.first ?? paired
        } else if found.count != 1 { return nil }
        guard let store else { return nil }

        let seen = leaves[core.first..<core.end].filter { $0.amount != nil }
        guard seen.isEmpty || isOneAmount(core) else { return nil }
        let short = seen.first { Words.shortAmount.hits($0.text) }
        let said = seen.compactMap(\.amount) + pairs.map(\.amount)
        guard Set(said.map(Words.amountKey)).count == 1, let amount = short?.amount ?? said.first else { return nil }

        guard let node = widened(core, store: store) else { return nil }
        let box = text(node)
        return Box(node: node, deal: PageDeal(
            store: store, amount: amount, terms: box.terms, ends: box.ends, added: bank.reader.added(box), channel: box.channel))
    }

    // Takes in the deal's end date, terms and button, and stops at anything
    // that belongs to the page or to another deal. Nil when the wider box names
    // a different store than a picture's label did.
    private func widened(_ core: PageNode, store: String) -> PageNode? {
        var n = core
        while !n.isItem, let p = n.parent, !p.isWholePage, amounts(p) == amounts(core), p.end - p.first <= Self.mostLeaves {
            let around = [p.first..<n.first, n.end..<p.end]
            if around.contains(where: { r in leaves[r].contains { Words.count.hits($0.text) || $0.node.isChooser || $0.node.isHeading && $0.name == nil } }) { break }
            if hasStatus(n), around.contains(where: { hasStatus($0) }) { break }
            let names = around.flatMap { seenNames($0) + labelNames($0) }
            if names.contains(where: { Words.key($0) != Words.key(store) }) {
                let fromPicture = seenNames(core.first..<core.end).isEmpty && LabelPair.none(in: leaves[core.first..<core.end].map(\.text))
                if fromPicture, around.contains(where: { !seenNames($0).isEmpty }) { return nil }
                break
            }
            n = p
        }
        return n
    }

    private func text(_ n: PageNode) -> BoxText {
        var t = BoxText()
        for l in leaves[n.first..<n.end] where !l.node.isChooser {
            switch l.kind {
            case .seen: t.lines.append(l.text)
            case .label: t.labels.append(l.text)
            case .mark: t.marks.append(l.text)
            case .tile: t.tiles.append(l.text)
            // A pressed heart is a favorite; only a pressed Add means added.
            case .pressed: t.pressed = t.pressed || leaves[l.node.first..<l.node.end].contains { Words.added.hits($0.text) || Words.notAdded.hits($0.text) }
            }
        }
        return t
    }

    // Tiles with Chase's button or icon but no amount that could be read.
    private func tilesLeftOver(_ boxes: [Box]) -> Int {
        leaves.filter { l in l.kind == .tile && !boxes.contains { l.node.isInside($0.node) } && !l.node.above(12) { !$0.isWholePage && amounts($0) == 1 } }.count
    }

    // MARK: How much of the page this is

    private struct Section {
        let name: String
        let count: Int
        let read: Int
    }

    private func countedSections(_ boxes: [Box], outside: (Int) -> Bool) -> [Section] {
        let heads = leaves.indices.compactMap { i -> (at: Int, name: String, count: Int, isHeading: Bool)? in
            guard leaves[i].kind == .seen, let g = Words.count.groups(leaves[i].text), let count = Int(g[2]), count > 0, outside(i) else { return nil }
            return (i, g[1], count, leaves[i].node.above(2) { $0.isHeading })
        }
        let everyCount = heads.reduce(0) { $0 + $1.count }
        return heads.enumerated().compactMap { k, h in
            let next = k + 1 < heads.count ? heads[k + 1].at : leaves.count
            let read = boxes.filter { (h.at..<next).contains($0.node.first) }.count
            // A count for the whole page, with the counted sections under it.
            if read == 0, h.isHeading, heads.count > 1, Words.everything.hits(h.name) || h.count * 2 == everyCount {
                return Section(name: h.name, count: h.count, read: boxes.count)
            }
            // A row of filters has counts too, with no deals under each.
            return read == 0 && !h.isHeading ? nil : Section(name: h.name, count: h.count, read: read)
        }
    }

    // Only a number that counts different deals, as the deals returned do.
    private func total(_ bank: DealsBank, _ sections: [Section], deals: Int, repeats: Int) -> Int? {
        if bank.reader.countsRepeats || repeats > 0 { return nil }
        let numbered = leaves.filter { $0.kind != .mark }.compactMap { Words.ofTotal.groups($0.text).flatMap { Int($0[1]) } }.max()
        let all = sections.filter { Words.everything.hits($0.name) }.map(\.count).max()
        // Sections can share deals, so several add up only once all are read with no repeat.
        let adds = sections.count == 1 || !sections.isEmpty && sections.allSatisfy { $0.read == $0.count }
        let sum = adds ? sections.reduce(0) { $0 + $1.count } : nil
        return [numbered, all, sum].compactMap { $0 }.first { $0 >= deals }
    }

    // What was read of what the page counts, in boxes, repeats included.
    private func shares(_ boxes: [Box], _ sections: [Section], outside: (Int) -> Bool) -> [(read: Int, of: Int)] {
        var out: [(read: Int, of: Int)] = []
        let counted = sections.reduce(0) { $0 + $1.count }
        if counted > 0 { out.append((sections.reduce(0) { $0 + min($1.read, $1.count) }, counted)) }
        // "3 of 86" on the boxes: which of the 86 are here, so a repeat can't stand in for a missing one.
        var places: [Int: Set<Int>] = [:]
        for i in leaves.indices where leaves[i].kind != .mark {
            if leaves[i].kind == .label, let g = Words.place.groups(leaves[i].text), let at = Int(g[1]), let of = Int(g[2]) {
                places[of, default: []].insert(at)
            } else if outside(i), let of = Words.ofTotal.groups(leaves[i].text).flatMap({ Int($0[1]) }), of > 0 {
                out.append((min(boxes.count, of), of))
            }
        }
        if !places.isEmpty { out.append((places.values.reduce(0) { $0 + $1.count }, places.keys.reduce(0, +))) }
        return out
    }

    // MARK: Repeats

    static func different(_ deals: [PageDeal]) -> [PageDeal] {
        var out: [PageDeal] = []
        // Repeats that disagree on whether a deal is added leave it unknown for good.
        var disagreed = Set<Int>()
        for d in deals {
            guard let i = out.firstIndex(where: { isSame($0, d) }) else { out.append(d); continue }
            if let a = out[i].added, let b = d.added, a != b { disagreed.insert(i) }
            out[i].added = disagreed.contains(i) ? nil : out[i].added ?? d.added
            out[i].terms = out[i].terms ?? d.terms
            out[i].ends = out[i].ends ?? d.ends
            out[i].channel = out[i].channel ?? d.channel
        }
        return out
    }

    private static func isSame(_ a: PageDeal, _ b: PageDeal) -> Bool {
        func agree<T: Equatable>(_ x: T?, _ y: T?) -> Bool { x == nil || y == nil || x == y }
        return Words.key(a.store) == Words.key(b.store) && Words.amountKey(a.amount) == Words.amountKey(b.amount)
            && agree(a.terms, b.terms) && agree(a.ends, b.ends) && agree(a.channel, b.channel)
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

nonisolated private extension PageNode {
    func isInsideOrHolds(_ n: PageNode) -> Bool { isInside(n) || n.isInside(self) }
}

nonisolated private extension LabelPair {
    static func none(in labels: [String]) -> Bool { !labels.contains { LabelPair($0) != nil } }
}
