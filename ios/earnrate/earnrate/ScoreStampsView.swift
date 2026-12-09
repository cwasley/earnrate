import SwiftUI

// The year's four quarterly stamps on the score screen, with this quarter's
// progress.
struct ScoreStampsView: View {
    let score: WalletScore

    init(score: WalletScore) {
        self.score = score
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("ScoreStampsView")
                .font(.caption)
            if let quarter = score.quarter {
                Text(quarter.title)
                    .font(.headline)
                Text(quarter.text)
            }
        }
    }
}
