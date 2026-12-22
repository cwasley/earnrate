import Foundation

// Whose cards an answer shows, as its picker offers them.
nonisolated enum AnswerChoice: Hashable, Sendable { case both, yours, every }

// The choice last tapped on an answer in the tab that's showing: the next
// answers opened there start on it, until another tab. Never saved.
nonisolated struct AnswerChoiceMemory: Sendable {
    private var tapped: AnswerChoice?

    mutating func tap(_ choice: AnswerChoice) { tapped = choice }

    mutating func forget() { tapped = nil }

    // Nil leaves an answer on its own default: one opened from outside the
    // app, or one that can't offer the choice, which stays kept for the next.
    func start(outside: Bool, partner: Bool, cards: Bool) -> AnswerChoice? {
        if outside { return nil }
        switch tapped {
        case .both: return partner ? .both : nil
        case .yours: return cards ? .yours : nil
        case .every, nil: return tapped
        }
    }
}
