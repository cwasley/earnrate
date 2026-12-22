// What a U.S. Bank page has to show before it's believed. Loosen here if its
// real pages turn out not to show it.
nonisolated enum USBankReader: BankReader {
    static let rules = BankRules(
        countsRepeats: true,
        needsTileMark: false,
        needsCount: true,
        everything: re(#"^(?:all|(?:all )?(?:cash[ -]back )?(?:offers|deals))$"#))

    static func added(_ box: BoxStatus) -> Bool? {
        if box.isOff { return nil }
        if box.isYes { return true }
        // Words a person sees outrank the names of the page's parts. A pressed
        // "Activate" could mean either.
        if box.saysNotAdded { return box.saysAdded || box.pressed ? nil : false }
        if box.isUnclear { return nil }
        let said = Set(box.marks.compactMap(Words.markSays))
        return said.count == 1 ? said.first : nil
    }
}
