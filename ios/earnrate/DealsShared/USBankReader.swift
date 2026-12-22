nonisolated enum USBankReader: BankReader {
    static let countsRepeats = true

    static func added(_ box: BoxText) -> Bool? {
        if box.pressed { return box.saysNotAdded && box.saysAdded ? nil : true }
        // Words a person sees outrank the names of the page's parts.
        if box.saysAdded || box.saysNotAdded { return box.saysAdded == box.saysNotAdded ? nil : box.saysAdded }
        let yes = box.marks.contains { Words.addedMark.hits($0) }
        let no = box.marks.contains { Words.notAddedMark.hits($0) }
        return yes == no ? nil : yes
    }
}
