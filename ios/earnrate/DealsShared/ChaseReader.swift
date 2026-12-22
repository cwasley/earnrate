nonisolated enum ChaseReader: BankReader {
    static let countsRepeats = false

    static func added(_ box: BoxText) -> Bool? {
        if box.saysAdded { return true }
        let icon = box.tiles.contains("icon") || box.tiles.contains("both")
        let button = box.tiles.contains("button") || box.tiles.contains("both")
        return icon == button ? nil : icon
    }
}
