import Foundation
import Observation

// The earnrate score over time, kept only on this phone in UserDefaults:
// up to 24 months of score, rank and card data version (never an amount),
// the highest rank reached and the last one shown.
@Observable final class ScoreHistory {
    static let shared = ScoreHistory()

    struct Month: Codable, Hashable {
        let month: String // "2026-12"
        let score: Int
        let rank: ScoreRank
        let version: String
    }

    private struct Saved: Codable, Equatable {
        var months: [Month] = []
        var highestRank: ScoreRank?
        var lastRankShown: ScoreRank?
        // Quarters stamped as done, from builds that showed stamps. Nothing
        // reads or adds to it now; it's still written because those builds'
        // decoder needs the key, so going back to one keeps the history.
        var stamps: [String] = []
        // The last score worked out on older card data, once the data changed.
        var beforeData: Month?
        // Set when the wallet was emptied or replaced, until its first score:
        // the last month's score is then another wallet's. Older builds'
        // history has none, and its last score may stand in.
        var otherWallet: Bool?
    }

    static let monthsKept = 24
    private static let key = "scoreHistory"

    private var saved: Saved

    var months: [Month] { saved.months }
    var highestRank: ScoreRank? { saved.highestRank }
    var lastRankShown: ScoreRank? { saved.lastRankShown }

    // A first score rolls its badge up once the score screen shows it, even
    // if My wallet put it in the history first: set while the history is
    // empty and at Start over, cleared by the score screen (`ScoreView`) or
    // by Moving up, which rolls the rank itself. Kept across launches, so a
    // first score My wallet recorded still rolls on the score screen later.
    var firstScorePending = false {
        didSet { UserDefaults.standard.set(firstScorePending, forKey: Self.pendingKey) }
    }
    private static let pendingKey = "scoreFirstPending"

    // The score that stands in while a new one is worked out: the last one,
    // unless it was another wallet's.
    var standIn: Month? { saved.otherWallet == true ? nil : saved.months.last }

    private init() {
        saved = UserDefaults.standard.data(forKey: Self.key)
            .flatMap { try? JSONDecoder().decode(Saved.self, from: $0) } ?? Saved()
        firstScorePending = saved.months.isEmpty || UserDefaults.standard.bool(forKey: Self.pendingKey)
    }

    // Each score once it's seen (`MovingUpModifier`): the month's entry is
    // replaced by the latest. The first score ever sets the highest rank
    // without a Moving up screen.
    func record(_ score: WalletScore) {
        var next = saved
        if let value = score.score, let rank = score.rank?.id {
            let entry = Month(month: String(Day.text(.now).prefix(7)), score: value, rank: rank, version: score.version)
            if let last = next.months.last, last.version != entry.version {
                next.beforeData = last
            }
            next.months.removeAll { $0.month == entry.month }
            next.months.append(entry)
            next.months = Array(next.months.suffix(Self.monthsKept))
            next.otherWallet = nil
            if next.highestRank == nil { next.highestRank = rank }
        }
        save(next)
    }

    // Moving up: a rank above the highest reached, once its screen showed.
    func reached(_ rank: ScoreRank) {
        firstScorePending = false
        guard rank.place > (saved.highestRank?.place ?? 0) else { return }
        var next = saved
        next.highestRank = rank
        save(next)
    }

    // The wallet was emptied or replaced: its last score isn't this one's.
    func walletReplaced() {
        guard saved.otherWallet != true, !saved.months.isEmpty else { return }
        var next = saved
        next.otherWallet = true
        save(next)
    }

    // Start my score over (`AppModel.startScoreOver`): forgets every score and rank, so
    // the next score is a first score.
    func reset() {
        save(Saved())
        firstScorePending = true
    }

    // Whether a score at `rank` brings up Moving up.
    func movesUp(to rank: ScoreRank) -> Bool {
        guard let highest = saved.highestRank else { return false }
        return rank.place > highest.place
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
        guard next != saved else { return }
        saved = next
        UserDefaults.standard.set(try? JSONEncoder().encode(next), forKey: Self.key)
    }
}
