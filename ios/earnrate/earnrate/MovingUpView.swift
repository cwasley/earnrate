import SwiftUI

// On My wallet (`WalletTab`): the sheet that says the wallet moved up a rank,
// shown only above the highest rank ever reached. The first score ever sets
// that rank without a sheet. Never a notification.
//
// A score goes into the history, and can raise the highest rank or bring
// this up, only once it's in sight: the score screen or My wallet itself on
// top. The credits step scores the wallet after every tap, and those scores
// are never seen; recorded, they'd take the first score's mint and roll.
struct MovingUpModifier: ViewModifier {
    @Environment(AppModel.self) private var model

    init() {}

    @State private var shown: WalletScore?

    // What decides whether the score is seen and the sheet may show: a fresh
    // score, on the score screen or My wallet's badge, with no other sheet up
    // or still closing (SwiftUI drops a second sheet without a word).
    private struct Moment: Equatable {
        let score: WalletScore?
        let fresh: Bool
        let inSight: Bool
    }

    private var moment: Moment {
        Moment(
            score: model.cachedScore,
            fresh: !model.scoreStale,
            inSight: model.tab == .wallet && Self.showsScore(model.walletPath)
                && !model.addingCards && !model.addCardsOnScreen && !model.showingSettings
                && !model.showingWelcome && model.incoming == nil && model.webPage == nil
        )
    }

    // My wallet (its badge) or the score screen on top: never the credits
    // step, or any screen pushed over them.
    static func showsScore(_ path: [Route]) -> Bool {
        path.isEmpty || path.last == .score
    }

    func body(content: Content) -> some View {
        content
            .closedFromOutside($shown)
            .sheet(item: $shown) { score in
                MovingUpSheet(score: score)
            }
            .onChange(of: moment, initial: true) { _, now in check(now) }
        #if DEBUG
            .task {
                if model.screenshotDetail == "score-moved" { shown = .sample }
            }
        #endif
    }

    private func check(_ now: Moment) {
        #if DEBUG
        if model.screenshotDetail == "score-moved" { return }
        #endif
        guard shown == nil, now.fresh, now.inSight, let score = now.score, let rank = score.rank else { return }
        let history = ScoreHistory.shared
        // Asked before it's recorded: the first score ever sets the highest
        // rank quietly.
        let movesUp = history.movesUp(to: rank.id)
        history.record(score)
        guard movesUp else { return }
        shown = score
    }
}

private struct MovingUpSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var size
    let score: WalletScore
    @State private var appeared = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    if let rank = score.rank {
                        ScoreBadge(rank: rank.id, size: size.isAccessibilitySize ? .regular : .large, reveal: true)
                            .accessibilityLabel(rank.spoken)
                            .padding(.top, 8)
                            .padding(.bottom, 6)
                        Text(rank.moveUp.title)
                            .font(.title2.bold())
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .accessibilityAddTraits(.isHeader)
                        Text(rank.moveUp.text)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    ScoreShareButton(score: score)
                        .buttonStyle(AccentButtonStyle())
                        .padding(.top, 6)
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 24)
                .frame(maxWidth: 520)
                .frame(maxWidth: .infinity)
            }
            .background(Color.canvas)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .presentationDetents(size.isAccessibilitySize ? [.large] : [.medium, .large])
        .presentationBackground(Color.canvas)
        .sensoryFeedback(.success, trigger: appeared)
        .onAppear {
            appeared = true
            guard let rank = score.rank?.id else { return }
            ScoreHistory.shared.reached(rank)
            ScoreHistory.shared.showed(rank)
        }
    }
}

extension View {
    func movingUp() -> some View {
        modifier(MovingUpModifier())
    }
}
