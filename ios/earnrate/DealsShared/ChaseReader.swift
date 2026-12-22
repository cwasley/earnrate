// What a Chase page has to show before it's believed. Loosen here if Chase's
// real pages turn out not to show it.
nonisolated enum ChaseReader: BankReader {
    static let rules = BankRules(
        countsRepeats: false,
        needsTileMark: true,
        needsCount: true,
        everything: re(#"^(?:all|(?:all )?(?:chase |merchant )?(?:offers|deals))$"#))

    static func added(_ box: BoxStatus) -> Bool? {
        if box.hasButton { return box.hasIcon || box.saysAdded ? nil : false }
        if box.saysNotAdded || box.isUnclear || box.isOff { return nil }
        return box.hasIcon || box.saysAdded ? true : nil
    }
}
