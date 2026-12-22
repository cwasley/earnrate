import Foundation

// The words for each way a share can end; nil while there's nothing to say.
nonisolated struct ShareResult: Equatable {
    struct Tip: Equatable {
        let title: String
        let line: String
    }

    let symbol: String
    let title: String
    var line: String?
    var tip: Tip?
    var done = false

    init?(_ step: ShareStep) {
        switch step {
        case .reading, .pick:
            return nil
        case .saved(let count, let card, let next):
            symbol = "checkmark"
            title = Self.saved(count)
            line = card
            tip = next.map { Tip(title: "\($0.name) is next", line: "Go back to earnrate to open it.") }
            done = true
        case .partlySaved(let count, let card, let pageSays):
            symbol = "list.bullet"
            title = Self.saved(count)
            line = pageSays.map { "This page has \($0.formatted())." } ?? card
            tip = Tip(title: pageSays == nil ? "There may be more" : "Get the rest",
                      line: "Tap Done, scroll to the end of the page, then share it again.")
        case .notSaved:
            symbol = "exclamationmark.triangle"
            title = "Couldn't save these deals"
            line = "Nothing was saved. Try sharing the page again."
        case .unreadable(let day):
            symbol = "eye.slash"
            title = "Couldn't read this page"
            line = Day.date(day).map { "Nothing changed. Your \($0.formatted(.dateTime.month(.abbreviated).day())) deals are still saved." }
                ?? "Nothing changed."
            tip = Tip(title: "Try once more", line: "Let the page finish loading, then share it again.")
        case .signedOut:
            symbol = "lock"
            title = "You're signed out"
            line = "Sign in, then share your offers page."
        case .otherPage(let banks):
            symbol = "tag"
            title = "No deals on this page"
            line = "Open your offers at \(banks.map(\.name).formatted(.list(type: .or))), then share that page."
        case .noCard(let bank):
            symbol = "creditcard"
            title = "No \(bank.name) card in My wallet"
            line = "Add it in earnrate, then share again."
        case .off(let bank):
            symbol = "tag"
            title = "\(bank.map { "\($0.name) deals" } ?? "Deals") are off for now"
            line = "Nothing was saved."
        case .openFirst:
            symbol = "tag"
            title = "Nothing saved yet"
            line = "Open earnrate once, then share again."
        }
    }

    private static func saved(_ count: Int) -> String {
        count == 1 ? "1 deal saved" : "\(count.formatted()) deals saved"
    }
}

nonisolated extension DealsBank {
    var name: String {
        switch self {
        case .chase: "Chase"
        case .usbank: "U.S.\u{a0}Bank"
        }
    }
}
