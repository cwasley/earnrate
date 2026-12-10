import SwiftUI

// Route.score: the earnrate score screen, pushed on My wallet.
struct ScoreView: View {
    @Environment(AppModel.self) private var model

    init() {}

    static let raiseId = "raise"

    private var score: WalletScore? { currentScore() }

    private func currentScore() -> WalletScore? {
        #if DEBUG
        if debugMint && debugHeld { return nil }
        if let sample = WalletScore.debugSample(model.screenshotDetail) { return sample }
        #endif
        return model.cachedScore
    }

    // A new score is on its way: every change that makes the score stale
    // starts a try at one, so it's worked out now or in a moment, until it
    // lands or the try fails.
    private var working: Bool {
        #if DEBUG
        if debugMint { return debugHeld }
        #endif
        return model.scoreStale && !model.scoreFailed
    }

    #if DEBUG
    // `-EarnrateOpen debug:score-mint`: the blank badge for a few seconds,
    // then the sample score lands on it as a first score.
    // `debug:score-minting` keeps the blank badge, for a screenshot of it.
    private var debugMint: Bool { model.screenshotDetail?.hasPrefix("score-mint") == true }
    @State private var debugHeld = true
    #endif

    // Start my score over, asked after a hidden hold on the badge.
    @State private var startingOver = false

    // No score to show yet. A stale number shows as it is, but only once a
    // score has been seen: before that it's one the credits step worked out
    // between taps, and the first score mints instead.
    private var noScore: Bool {
        guard model.hasCards else { return false }
        guard let score else { return true }
        return working && score == model.cachedScore && ScoreHistory.shared.months.isEmpty
    }

    private var waiting: Bool { noScore && working }

    private var updating: Bool {
        working && model.hasCards && score != nil && score == model.cachedScore
    }

    // Only a first score ever rolls the badge up, landing on the blank badge
    // or already there when the screen opens: one replacing a stand-in just
    // shows, or it reads as the rank falling to 1x. Never while Moving up
    // rolls the same rank. Kept by the history, not this view: the view can
    // be made after the score is recorded.
    private var firstScore: Bool {
        get { ScoreHistory.shared.firstScorePending }
        nonmutating set { ScoreHistory.shared.firstScorePending = newValue }
    }
    // The blank badge showed while this score was worked out: the score's
    // badge prints over it.
    @State private var minted = false

    // A sheet over the screen, or Add cards still closing: the reveal waits
    // until the score screen is in sight.
    private var covered: Bool {
        model.addingCards || model.addCardsOnScreen || model.showingSettings
            || model.showingWelcome || model.incoming != nil || model.webPage != nil
    }

    private func reveals(_ rank: ScoreRank) -> Bool {
        #if DEBUG
        if debugMint { return firstScore }
        #endif
        return firstScore && !ScoreHistory.shared.movesUp(to: rank)
    }

    private var standIn: ScoreHistory.Month? {
        #if DEBUG
        if debugMint { return nil }
        #endif
        return waiting ? ScoreHistory.shared.standIn : nil
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let score, !noScore {
                    if let rank = score.rank, let value = score.score {
                        Section {
                        } header: {
                            ScoreHero(
                                score: score, rank: rank, value: value,
                                reveal: reveals(rank.id), minted: minted, covered: covered,
                                held: { if !working { startingOver = true } }
                            )
                            .onAppear {
                                minted = false
                                if !covered { firstScore = false }
                            }
                            .onChange(of: covered) {
                                if !covered { firstScore = false }
                            }
                        }
                        Section {
                            VStack(alignment: .leading, spacing: 10) {
                                if ScoreHistory.shared.fellWithNewData(score) {
                                    Text(score.dataChanged)
                                        .font(.subheadline.weight(.semibold))
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                if updating {
                                    UpdatingLine()
                                } else {
                                    Text(score.sentence)
                                        .font(.subheadline)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                if !score.how.lines.isEmpty {
                                    HowItsWorkedOut(how: score.how)
                                }
                            }
                            .padding(.vertical, 4)
                        }
                        .surfaceRows()
                        Section {
                            ForEach([score.rows.setUp, score.rows.credits, score.rows.cards], id: \.label) { row in
                                if let opens = row.opens {
                                    Button { open(opens) } label: { ScoreRowLabel(row: row) }
                                        .buttonStyle(.plain)
                                } else {
                                    ScoreRowLabel(row: row)
                                }
                            }
                        }
                        .surfaceRows()
                        if !score.raise.rows.isEmpty {
                            Section {
                                ForEach(score.raise.rows) { row in
                                    Button { open(row.opens) } label: { RaiseRowLabel(row: row) }
                                        .buttonStyle(.plain)
                                }
                            } header: {
                                SectionTitle(score.raise.title)
                            }
                            .surfaceRows()
                            .id(Self.raiseId)
                        }
                    }
                    Section {
                        Text(score.notCredit)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .listRowBackground(Color.clear)
                            .endsList()
                    }
                } else if noScore {
                    let stored = standIn
                    Section {
                    } header: {
                        StandInHero(stored: stored, working: waiting, outOf: model.cachedScore?.outOf ?? "out of 100")
                    }
                    if stored != nil {
                        Section {
                            UpdatingLine()
                                .padding(.vertical, 4)
                        }
                        .surfaceRows()
                    }
                }
            }
            .listSectionSpacing(.compact)
            .canvasList()
            .onChange(of: waiting && ScoreHistory.shared.months.isEmpty, initial: true) { _, now in
                if now { firstScore = true }
            }
            .onChange(of: waiting && standIn == nil, initial: true) { _, now in
                if now { minted = true }
            }
            .task(id: model.revision) {
                if model.scoreStale { try? await model.walletScore() }
            }
            .alert("Start your score over?", isPresented: $startingOver) {
                Button("Cancel", role: .cancel) {}
                Button("Start over", role: .destructive) { model.startScoreOver() }
            } message: {
                Text("Clears this phone's score history: past scores and your highest rank. Your cards and credit answers stay. Then it works out a first score again.")
            }
            #if DEBUG
            .task {
                guard debugMint else { return }
                firstScore = true
                guard model.screenshotDetail == "score-mint" else { return }
                try? await Task.sleep(for: .seconds(4.5))
                debugHeld = false
            }
            // `-EarnrateOpen debug:score-start-over`: the score, then the ask
            // that the hold on its badge brings up.
            .task {
                guard model.screenshotDetail == "score-start-over" else { return }
                try? await Task.sleep(for: .seconds(2))
                startingOver = true
            }
            // `-EarnrateOpen score:raise`: the real score, scrolled to Raise
            // your score once it's there.
            .task(id: score?.id) {
                guard model.screenshotDetail == "raise", score != nil else { return }
                try? await Task.sleep(for: .milliseconds(600))
                proxy.scrollTo(Self.raiseId, anchor: .top)
            }
            #endif
        }
        .navigationTitle("earnrate score")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let score, !noScore {
                ToolbarItem(placement: .primaryAction) {
                    ScoreShareButton(score: score)
                }
            }
        }
    }

    private func open(_ opens: ScoreOpens) {
        switch opens {
        case .settings(let cardId, let focus): model.walletPath.append(.settings(cardId, focus))
        case .credits: model.walletPath.append(.scoreCredits)
        case .next: model.tab = .next
        case .todo: model.go(.todo)
        case .card(let cardId): model.walletPath.append(.card(cardId))
        }
    }
}

// The badge, the score out of 100 and the points to the next rank, on the
// wash above the rows.
private struct ScoreHero: View {
    let score: WalletScore
    let rank: WalletScore.Rank
    let value: Int
    let reveal: Bool
    let minted: Bool
    let covered: Bool
    let held: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            ScoreBadge(rank: rank.id, size: .large, reveal: reveal, minted: minted, held: covered)
                .accessibilityLabel(rank.spoken)
                // Start my score over: hidden, with no label or hint. Held
                // beside the List's own gestures, so a scroll that starts on
                // the badge still scrolls; a shorter press does nothing.
                .simultaneousGesture(LongPressGesture(minimumDuration: 10).onEnded { _ in held() })
            ScoreFigure(value: value, outOf: score.outOf)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(score.label)
            if let next = score.next {
                Text(next.text)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.primary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 7)
                    .pill(Color.surface, padding: 7)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .textCase(nil)
    }
}

// "88 out of 100", on one line where it fits.
private struct ScoreFigure: View {
    let value: Int
    let outOf: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 6) { figure }
            VStack(spacing: 0) { figure }
        }
    }

    @ViewBuilder private var figure: some View {
        Text(String(value))
            .font(.figure(.largeTitle))
            .foregroundStyle(Color.primary)
        Text(outOf)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color.inkSecondary)
    }
}

// While a score is worked out with none to show: the last one worked out,
// or before a first score (or another wallet's) the blank badge minting.
// Each takes the hero's room, so nothing moves when the score lands. With
// no score coming, the badge's empty outline says there's none.
private struct StandInHero: View {
    let stored: ScoreHistory.Month?
    let working: Bool
    let outOf: String

    var body: some View {
        VStack(spacing: 14) {
            if let stored {
                ScoreBadge(rank: stored.rank, size: .large)
                ScoreFigure(value: stored.score, outOf: outOf)
                    .accessibilityElement(children: .combine)
            } else {
                if working {
                    ScoreBadgeMinting(size: .large)
                } else {
                    ScoreBadgeOutline(size: .large)
                }
                ZStack {
                    ScoreFigure(value: 100, outOf: outOf)
                        .hidden()
                    Text(working ? "Working out your score…" : "Couldn't work out your score.")
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .textCase(nil)
    }
}

// In place of the score's sentence while a new score is worked out.
private struct UpdatingLine: View {
    var body: some View {
        Text("Updating…")
            .font(.subheadline)
            .foregroundStyle(Color.inkSecondary)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// Set up, Credits or Cards: its value at the trailing end of its name's
// line, and under both what it's worth or the card's name, across the row:
// beside a long value ("One worth adding") a name has no room to fit.
private struct ScoreRowLabel: View {
    let row: WalletScore.Row
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(row.label)
                        .font(.body.weight(.semibold))
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if !size.isAccessibilitySize { value.fixedSize() }
                }
                if size.isAccessibilitySize { value }
                if !row.detail.isEmpty {
                    Text(row.detail)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            // Kept, invisible, on a row that opens nothing, so the values
            // stay in one column.
            RowChevron()
                .opacity(row.opens != nil ? 1 : 0)
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var value: some View {
        Text(row.value)
            .font(.figure(.body, weight: .semibold))
            .foregroundStyle(Color.primary)
            .fixedSize(horizontal: false, vertical: true)
    }
}

// A to-do that raises the score, with its points in a chip.
private struct RaiseRowLabel: View {
    let row: WalletScore.RaiseRow
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(spacing: 8) {
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                : AnyLayout(HStackLayout(spacing: 10))
            layout {
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.title)
                        .font(.subheadline)
                        .fixedSize(horizontal: false, vertical: true)
                    if !row.detail.isEmpty {
                        Text(row.detail)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let tag = row.tag {
                        QuarterTag(text: tag)
                            .padding(.top, 4)
                    }
                }
                if !size.isAccessibilitySize {
                    Spacer(minLength: 0)
                }
                if let points = row.points {
                    PointsChip(points: points)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            RowChevron()
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.label)
        .accessibilityAddTraits(.isButton)
    }
}

// "This quarter · by Dec 14", on a to-do with a deadline this quarter.
private struct QuarterTag: View {
    let text: String

    var body: some View {
        Label {
            Text(text)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: "clock")
        }
        .labelStyle(TagLabelStyle())
        .font(.caption.weight(.semibold))
        .foregroundStyle(Color.inkSecondary)
        .padding(.horizontal, 9)
        .padding(.vertical, 3)
        .background(Color.primary.opacity(0.08), in: Capsule())
    }
}

// The dollars behind the score, a tap away. On the row's surface, so not
// InfoChip, whose capsule is drawn in the surface's own color.
private struct HowItsWorkedOut: View {
    let how: WalletScore.How
    @State private var open = false

    var body: some View {
        Button {
            open = true
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(how.title)
                    .multilineTextAlignment(.leading)
                Image(systemName: "info.circle")
                    .accessibilityHidden(true)
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.tint)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityHint("Shows more")
        .infoPopover(isPresented: $open, title: nil, lines: how.lines)
        .sensoryFeedback(.selection, trigger: open)
    }
}

private struct PointsChip: View {
    let points: String

    var body: some View {
        Text(points)
            .font(.figure(.subheadline, weight: .semibold))
            .foregroundStyle(Color.accentColor)
            .fixedSize()
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(Color.accentColor.opacity(0.14), in: Capsule())
    }
}
