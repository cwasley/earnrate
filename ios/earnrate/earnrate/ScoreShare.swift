import SwiftUI

// The score's Share button, and the sheet it opens with the two switches and
// a preview of the picture.
struct ScoreShareButton: View {
    @Environment(AppModel.self) private var model
    let score: WalletScore

    init(score: WalletScore) {
        self.score = score
    }

    @State private var sharing = false

    var body: some View {
        Button("Share", systemImage: "square.and.arrow.up") { sharing = true }
            .closedFromOutside($sharing)
            .sheet(isPresented: $sharing) {
                NavigationStack {
                    ScrollView {
                        ScorePicture(score: score, showCards: true, showScore: true)
                            .padding()
                    }
                    .navigationTitle("ScoreShareButton")
                    .navigationBarTitleDisplayMode(.inline)
                }
            }
        #if DEBUG
            .task {
                if model.screenshotDetail == "score-picture" { sharing = true }
            }
        #endif
    }
}

// The picture that's shared: the badge, the title and, by its switches, the
// cards and the score.
struct ScorePicture: View {
    let score: WalletScore
    let showCards: Bool
    let showScore: Bool

    init(score: WalletScore, showCards: Bool, showScore: Bool) {
        self.score = score
        self.showCards = showCards
        self.showScore = showScore
    }

    var body: some View {
        VStack(spacing: 12) {
            Text("ScorePicture")
                .font(.caption)
            if let rank = score.rank {
                ScoreBadge(rank: rank.id, still: true)
            }
            Text(showScore ? score.share.title : score.share.untitled)
                .font(.title2.bold())
            if showCards {
                ForEach(score.share.cards, id: \.cardId) { card in
                    HStack {
                        CardArtView(art: card.art)
                        Text(card.name)
                    }
                }
            }
            Text(score.share.footer)
                .font(.footnote)
        }
        .environment(\.colorScheme, .light)
        .background(.white)
    }
}
