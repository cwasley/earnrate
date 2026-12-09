import SwiftUI

// Route.score: the earnrate score screen, pushed on My wallet.
struct ScoreView: View {
    @Environment(AppModel.self) private var model

    init() {}

    static let stampsId = "score-stamps"

    private var score: WalletScore? {
        #if DEBUG
        WalletScore.debugSample(model.screenshotDetail) ?? .sample
        #else
        nil
        #endif
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let score {
                    Section("ScoreView") {
                        if let rank = score.rank {
                            ScoreBadge(rank: rank.id)
                                .accessibilityLabel(rank.spoken)
                        }
                        Text(score.label)
                        Text(score.sentence)
                        if let next = score.next { Text(next.text) }
                    }
                    Section {
                        ForEach([score.rows.setUp, score.rows.credits, score.rows.cards], id: \.label) { row in
                            LabeledContent(row.label, value: row.value)
                        }
                    }
                    Section(score.raise.title) {
                        ForEach(score.raise.rows) { row in
                            LabeledContent(row.title, value: row.points ?? "")
                        }
                    }
                    Section {
                        ScoreStampsView(score: score)
                    }
                    .id(Self.stampsId)
                    Section {
                        Text(score.notCredit)
                    }
                } else {
                    Text("ScoreView")
                }
            }
            #if DEBUG
            .task {
                guard model.screenshotDetail == "score-stamps" else { return }
                try? await Task.sleep(for: .milliseconds(400))
                proxy.scrollTo(Self.stampsId, anchor: .top)
            }
            #endif
        }
        .navigationTitle("earnrate score")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let score {
                ToolbarItem(placement: .primaryAction) {
                    ScoreShareButton(score: score)
                }
            }
        }
    }
}
