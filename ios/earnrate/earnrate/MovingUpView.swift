import SwiftUI

// On My wallet (`WalletTab`): the sheet that says the wallet moved up a rank.
struct MovingUpModifier: ViewModifier {
    @Environment(AppModel.self) private var model

    init() {}

    @State private var shown: WalletScore?

    func body(content: Content) -> some View {
        content
            .closedFromOutside($shown)
            .sheet(item: $shown) { score in
                VStack(spacing: 16) {
                    Text("MovingUpModifier")
                        .font(.caption)
                    if let rank = score.rank {
                        ScoreBadge(rank: rank.id, size: .large, reveal: true)
                        Text(rank.moveUp.title)
                            .font(.title2.bold())
                        Text(rank.moveUp.text)
                    }
                    ScoreShareButton(score: score)
                }
                .padding()
            }
        #if DEBUG
            .task {
                if model.screenshotDetail == "score-moved" { shown = .sample }
            }
        #endif
    }
}

extension View {
    func movingUp() -> some View {
        modifier(MovingUpModifier())
    }
}
