import Foundation
import Observation

// The earnrate score over time, kept only on this phone in UserDefaults:
// up to 24 months of score, rank and card data version (never an amount),
// the highest rank reached and the last one shown, and the quarters whose
// activations and picks were all done.
@Observable final class ScoreHistory {
    static let shared = ScoreHistory()

    struct Month: Codable, Hashable {
        let month: String // "2026-12"
        let score: Int
        let rank: ScoreRank
        let version: String
    }

    private struct Saved: Codable {
        var months: [Month] = []
        var highestRank: ScoreRank?
        var lastRankShown: ScoreRank?
        var stamps: [String] = []
        // The last score worked out on older card data, once the data changed.
        var beforeData: Month?
    }

    static let monthsKept = 24
    private static let key = "scoreHistory"

    private var saved: Saved

    var months: [Month] { saved.months }
    var highestRank: ScoreRank? { saved.highestRank }
    var lastRankShown: ScoreRank? { saved.lastRankShown }
    var stamps: [String] { saved.stamps }

    private init() {
        saved = UserDefaults.standard.data(forKey: Self.key)
            .flatMap { try? JSONDecoder().decode(Saved.self, from: $0) } ?? Saved()
    }

    // Each score as it arrives: the month's entry is replaced by the latest,
    // and a quarter with every activation and pick done earns its stamp. The
    // first score ever sets the highest rank without a Moving up screen.
    func record(_ score: WalletScore) {
        var next = saved
        if let quarter = score.quarter, quarter.done, !next.stamps.contains(quarter.id) {
            next.stamps.append(quarter.id)
        }
        if let value = score.score, let rank = score.rank?.id {
            let entry = Month(month: String(Day.text(.now).prefix(7)), score: value, rank: rank, version: score.version)
            if let last = next.months.last, last.version != entry.version {
                next.beforeData = last
            }
            next.months.removeAll { $0.month == entry.month }
            next.months.append(entry)
            next.months = Array(next.months.suffix(Self.monthsKept))
            if next.highestRank == nil { next.highestRank = rank }
        }
        save(next)
    }

    // Moving up: a rank above the highest reached, once its screen showed.
    func reached(_ rank: ScoreRank) {
        guard rank.place > (saved.highestRank?.place ?? 0) else { return }
        var next = saved
        next.highestRank = rank
        save(next)
    }

    func showed(_ rank: ScoreRank) {
        guard saved.lastRankShown != rank else { return }
        var next = saved
        next.lastRankShown = rank
        save(next)
    }

    // Whether the score screen says `dataChanged`: the card data changed
    // since the last score on older data, and this score is lower.
    func fellWithNewData(_ score: WalletScore) -> Bool {
        guard let value = score.score, let before = saved.beforeData else { return false }
        return before.version != score.version && value < before.score
    }

    private func save(_ next: Saved) {
        guard next.months != saved.months || next.highestRank != saved.highestRank
            || next.lastRankShown != saved.lastRankShown || next.stamps != saved.stamps
            || next.beforeData != saved.beforeData else { return }
        saved = next
        UserDefaults.standard.set(try? JSONEncoder().encode(next), forKey: Self.key)
    }
}
