// What a U.S. Bank page has to show before it's believed. Loosen here if its
// real pages turn out not to show it.
nonisolated enum USBankReader: BankReader {
    static let rules = BankRules(
        countsRepeats: true,
        needsTileMark: false,
        needsCount: true,
        everything: re(#"^(?:all|(?:all )?(?:cash[ -]back )?(?:offers|deals))$"#),
        groupsProve: true,
        ownLines: re(#"^(?:keyword|total amount saved to date: \$[\d,]+\.\d\d|activate deals and earn cash back when you use your eligible u\.s\. bank credit or debit cards at top retailers, restaurants and more\.)$"#))

    static func added(_ box: BoxStatus) -> Bool? {
        if box.isOff { return nil }
        // A tile's wrappers are named "activate--button" and "activate--text"
        // whether or not its deal is added, so only the deal's own mark counts.
        let own = Set(box.marks.compactMap { ownMark.groups($0).map { !$0[1].isEmpty } })
        if own.count > 1 || own.contains(true) && box.saysNotAdded || own.contains(false) && box.saysAdded { return nil }
        if box.isYes { return true }
        // Words a person sees outrank the names of the page's parts. A pressed
        // "Activate" could mean either.
        if box.saysNotAdded { return box.saysAdded || box.pressed ? nil : false }
        if box.isUnclear { return nil }
        let said = own.isEmpty ? Set(box.marks.filter { !wrapper.hits($0) }.compactMap(Words.markSays)) : own
        return said.count == 1 ? said.first : nil
    }

    private static let ownMark = re(#"^(?:vicinity-?card__)?activate(d)?-offer$"#)
    private static let wrapper = re(#"__activate--(?:button|text)"#)
}
