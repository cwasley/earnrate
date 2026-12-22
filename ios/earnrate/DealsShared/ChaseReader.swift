// What a Chase page has to show before it's believed. Loosen here if Chase's
// real pages turn out not to show it.
nonisolated enum ChaseReader: BankReader {
    static let rules = BankRules(
        countsRepeats: false,
        needsTileMark: true,
        needsCount: true,
        everything: re(#"^(?:all|(?:all )?(?:chase |merchant )?(?:offers|deals))$"#))

    static func added(_ box: BoxText) -> Bool? {
        if box.saysAdded { return box.saysNotAdded ? nil : true }
        let icon = box.tiles.contains("icon") || box.tiles.contains("both")
        let button = box.tiles.contains("button") || box.tiles.contains("both")
        if icon == button { return nil }
        return icon && box.saysNotAdded ? nil : icon
    }
}
