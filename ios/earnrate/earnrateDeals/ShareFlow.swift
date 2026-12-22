import Foundation

// What the sheet shows for a shared page, and what it leaves for the app.
nonisolated enum ShareStep: Equatable {
    case reading
    case pick([DealsCards.Card], DealsPage)
    case saved(count: Int, card: String, next: DealsBank?)
    case partlySaved(count: Int, card: String, pageSays: Int?, next: DealsBank?)
    case notSaved
    case unreadable(lastSaved: String?)
    case signedOut
    case otherPage([DealsBank])
    case noCard(DealsBank)
    case off(DealsBank?) // nil when no bank is on
    case openFirst
}

nonisolated struct ShareFlow {
    let inbox: DealsInbox
    let today: String

    func start(_ read: DealsRead) -> ShareStep {
        let cards = try? inbox.cards()
        if let cards, cards.banks.isEmpty { return .off(nil) }
        let bank: DealsBank
        switch read {
        case .page(let page): bank = page.bank
        case .refused(let refusal):
            if refusal.reason == .unsupported { return .otherPage(cards?.banks ?? [.chase, .usbank]) }
            guard let named = refusal.bank else { return .unreadable(lastSaved: nil) }
            bank = named
        }
        guard let cards else { return .openFirst }
        guard cards.banks.contains(bank) else { return .off(bank) }
        let mine = cards.cards.filter { $0.bank == bank }
        guard let first = mine.first else { return .noCard(bank) }

        switch read {
        case .page(let page):
            return mine.count == 1 ? save(page, for: first) : .pick(mine, page)
        case .refused(let refusal):
            // Only for the bank's row in the app: the sheet says nothing was
            // saved either way.
            _ = try? inbox.leave(.init(cardId: mine.count == 1 ? first.id : nil, readOn: today, share: read))
            return refusal.reason == .signedOut ? .signedOut : .unreadable(lastSaved: mine.filter { $0.kept != false }.compactMap(\.read).max())
        }
    }

    func save(_ page: DealsPage, for card: DealsCards.Card) -> ShareStep {
        let next = next(after: card)
        do {
            try inbox.leave(.init(cardId: card.id, readOn: today, share: .page(page)))
        } catch {
            return .notSaved
        }
        let count = page.deals.count
        return switch page.status {
        case .full: .saved(count: count, card: card.name, next: next)
        case .partial: .partlySaved(count: count, card: card.name, pageSays: page.pageSays.flatMap { $0 > count ? $0 : nil }, next: next)
        }
    }

    // Another bank with a card last read no later than this one was: still to
    // do in this round, going by what the app wrote and what's waiting for it.
    private func next(after card: DealsCards.Card) -> DealsBank? {
        guard let cards = try? inbox.cards(), let waiting = try? inbox.waiting() else { return nil }
        let shared = Set(waiting.compactMap { file in
            if case .share(let cardId?, _, let share) = file.contents, !isRefusal(share) { cardId } else { nil }
        })
        return cards.banks.first { bank in
            bank != card.bank && cards.cards.contains {
                $0.bank == bank && !shared.contains($0.id) && $0.read != today && ($0.read ?? "") <= (card.read ?? "")
            }
        }
    }

    private func isRefusal(_ share: Data) -> Bool {
        (try? JSONSerialization.jsonObject(with: share) as? [String: Any])?["refused"] != nil
    }
}

// One share from start to end: only the first card picked is saved to, and
// nothing is once the sheet is closed. Each step says whether it was taken.
nonisolated struct ShareRun {
    let flow: ShareFlow
    private(set) var step = ShareStep.reading
    private var closed = false

    init(flow: ShareFlow) { self.flow = flow }

    mutating func start(_ read: DealsRead) -> Bool {
        guard !closed, step == .reading else { return false }
        step = flow.start(read)
        return true
    }

    mutating func pick(_ card: DealsCards.Card) -> Bool {
        guard !closed, case .pick(_, let page) = step else { return false }
        step = flow.save(page, for: card)
        return true
    }

    mutating func close() { closed = true }
}
