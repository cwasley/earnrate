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
        if let landed = debugLanded, debugPhase == 2 { return landed }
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
        if debugLanded != nil { return debugPhase == 1 }
        #endif
        return model.scoreStale && !model.scoreFailed
    }

    #if DEBUG
    // `-EarnrateOpen debug:score-mint`: the blank badge for a few seconds,
    // then the sample score lands on it as a first score.
    // `debug:score-minting` keeps the blank badge, for a screenshot of it.
    private var debugMint: Bool { model.screenshotDetail?.hasPrefix("score-mint") == true }
    @State private var debugHeld = true
    // `debug:score-recalc`, `score-recalc-roll`, `score-recalc-quick` and
    // `score-recalc-quick-roll`: the sample, then 2 seconds in a
    // recalculation that lands what `debugLanded` says, 3.5 seconds later
    // (0.3 for the quick ones). `debug:score-card-zero`: the sample with its
    // card to add's points pending, then after 2 seconds with none.
    private var debugLanded: WalletScore? { WalletScore.debugLanded(model.screenshotDetail) }
    @State private var debugPhase = 0
    #endif

    // The card to add's chip has had its room kept on this screen: it keeps
    // it, so a row that lands with no points doesn't lose a line at the
    // accessibility sizes. A List row's height change won't animate.
    @State private var cardRoom = false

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
        #if DEBUG
        if debugLanded != nil { return working }
        #endif
        return working && model.hasCards && score != nil && score == model.cachedScore
    }

    // A new score for one already shown. For its first half second nothing
    // changes, so one that lands by then just changes the number. Then the
    // badge mints as for a first score, for at least one full shine, with
    // the words in place of the number and the chip, and the rows dimmed.
    private var recalculating: Bool { updating && !noScore }
    @State private var mintingSince: ContinuousClock.Instant?
    // The score shown when the recalculation began.
    @State private var before: WalletScore?
    // How the badge that ends a recalculation lands, from the old rank: a
    // new hero, so the badge starts as it says.
    @State private var landing: Landing?
    @State private var landings = 0

    private struct Landing: Equatable {
        let id: Int
        let from: ScoreRank
        // It minted, so its color prints over the blank card.
        let printed: Bool
        // Moving up rolls this rank, so the badge lands still.
        let still: Bool
    }

    private static let quiet: Duration = .milliseconds(500)
    private static let shine: Duration = .milliseconds(1200)

    // Only a first score ever rolls the badge up from 1x, landing on the
    // blank badge or already there when the screen opens. Never while
    // Moving up rolls the same rank. Kept by the history, not this view:
    // the view can be made after the score is recorded.
    private var firstScore: Bool {
        get { ScoreHistory.shared.firstScorePending }
        nonmutating set { ScoreHistory.shared.firstScorePending = newValue }
    }
    // The blank badge showed while this score was worked out: the score's
    // badge prints over it.
    @State private var minted = false

    // A sheet over the screen, or Add cards still closing: the reveal waits
    // until the score screen is in sight.
    private var covered: Bool { sheetOver || model.addCardsOnScreen }

    // A sheet over the screen, Add cards only until it starts to close.
    private var sheetOver: Bool {
        model.addingCards || model.showingSettings
            || model.showingWelcome || model.showingDealsUpdate || model.incoming != nil || model.webPage != nil
    }

    // On top of My wallet, in the tab shown, with no sheet over it: only
    // then does the screen ask for a score. Kept under the credits step, it
    // would ask after every tap there. Add cards closing counts as gone, so
    // the score is worked out while it slides away.
    private var inSight: Bool {
        model.tab == .wallet && model.walletPath.last == .score && !sheetOver
    }

    // Not while the credits step under Back is still saving answers.
    private var asks: Bool { inSight && model.savingCredits == 0 }

    private func reveals(_ rank: ScoreRank) -> Bool {
        #if DEBUG
        if debugMint { return firstScore }
        #endif
        return firstScore && !ScoreHistory.shared.movesUp(to: rank)
    }

    // A rank above the highest reached: Moving up rolls it.
    private func landsStill(_ rank: ScoreRank) -> Bool {
        #if DEBUG
        if debugLanded != nil { return false }
        #endif
        return ScoreHistory.shared.movesUp(to: rank)
    }

    private var dimmed: Bool { mintingSince != nil }

    // While the badge mints, the rows keep the score it began from: one that
    // lands before the shine ends shows with the badge, all at once.
    private var drawn: WalletScore? { mintingSince != nil ? before ?? score : score }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let score = drawn, !noScore {
                    if let rank = score.rank, let value = score.score {
                        Section {
                        } header: {
                            if mintingSince != nil {
                                MintingHero(score: before ?? score)
                            } else {
                                // A quick update keeps the old rank on its badge
                                // until `recalculate()` lands it, then rolls once.
                                ScoreHero(
                                    score: score, rank: rank, shown: before?.rank?.id ?? rank.id, value: value,
                                    reveal: landing.map { !$0.still && $0.from != rank.id } ?? reveals(rank.id),
                                    from: landing?.from,
                                    minted: landing?.printed ?? minted, covered: covered,
                                    held: { if !working { startingOver = true } }
                                )
                                .id(landing?.id ?? 0)
                                .onAppear {
                                    minted = false
                                    if !covered { firstScore = false }
                                }
                                .onChange(of: covered) {
                                    if !covered { firstScore = false }
                                }
                            }
                        }
                        if ScoreHistory.shared.fellWithNewData(score) {
                            Section {
                                Text(score.dataChanged)
                                    .font(.subheadline.weight(.semibold))
                                    .fixedSize(horizontal: false, vertical: true)
                                    .padding(.vertical, 4)
                            }
                            .surfaceRows()
                        }
                        Section {
                            ForEach([score.rows.setUp, score.rows.credits, score.rows.cards], id: \.label) { row in
                                if let opens = row.opens {
                                    Button { open(opens) } label: { ScoreRowLabel(row: row).dimmed(dimmed) }
                                        .buttonStyle(.plain)
                                } else {
                                    ScoreRowLabel(row: row).dimmed(dimmed)
                                }
                            }
                        }
                        .surfaceRows()
                        if !score.raise.rows.isEmpty {
                            Section {
                                ForEach(score.raise.rows) { row in
                                    Button { open(row.opens) } label: {
                                        RaiseRowLabel(row: row, pending: row.kind == .card && (score.cardPending == true || cardRoom))
                                            .dimmed(dimmed)
                                    }
                                    .buttonStyle(.plain)
                                }
                            } header: {
                                SectionTitle(score.raise.title)
                                    .dimmed(dimmed)
                            }
                            .surfaceRows()
                            .id(Self.raiseId)
                        }
                        if !model.spending.isEmpty && !model.scoreStale {
                            Section {
                                FigureDetails(title: score.how.title, lines: score.how.lines,
                                              stale: model.scoreStale, onlyYours: true)
                                    .dimmed(dimmed)
                            }
                            .surfaceRows()
                        }
                    }
                    Section {
                        Text(score.notCredit)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .dimmed(dimmed)
                            .listRowBackground(Color.clear)
                            .endsList()
                    }
                } else if noScore {
                    Section {
                    } header: {
                        StandInHero(working: waiting, outOf: model.cachedScore?.outOf ?? "out of 100")
                    }
                }
            }
            .listSectionSpacing(.compact)
            .canvasList()
            .onChange(of: waiting && ScoreHistory.shared.months.isEmpty, initial: true) { _, now in
                if now { firstScore = true }
            }
            // A first score (Start over keeps this view) or another wallet's:
            // it prints and rolls as its own, never as the last landing did.
            .onChange(of: waiting, initial: true) { _, now in
                guard now else { return }
                minted = true
                landing = nil
                before = nil
                mintingSince = nil
            }
            .task(id: asks ? model.revision : nil) {
                // A beat for Back on the credits step to start its saves.
                try? await Task.sleep(for: .milliseconds(50))
                if asks && model.scoreStale { _ = try? await model.walletScore() }
                if asks { model.scoreScreenOpened() }
            }
            .onChange(of: score?.cardPending == true, initial: true) { _, now in
                if now { cardRoom = true }
            }
            .task(id: recalculating) { await recalculate() }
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
            .task {
                guard debugLanded != nil else { return }
                try? await Task.sleep(for: .seconds(2))
                if model.screenshotDetail != "score-card-zero" {
                    debugPhase = 1
                    try? await Task.sleep(for: model.screenshotDetail?.hasPrefix("score-recalc-quick") == true ? .milliseconds(300) : .seconds(3.5))
                }
                debugPhase = 2
            }
            // `-EarnrateOpen debug:score-start-over`: the score, then the ask
            // that the hold on its badge brings up.
            .task {
                guard model.screenshotDetail == "score-start-over" else { return }
                try? await Task.sleep(for: .seconds(2))
                startingOver = true
            }
            // `-EarnrateOpen score:raise`: the real score, scrolled to Raise
            // your score once it's there; `debug:score-card-zero` to its end.
            .task(id: score?.id) {
                let zero = model.screenshotDetail == "score-card-zero"
                guard model.screenshotDetail == "raise" || zero, score != nil else { return }
                try? await Task.sleep(for: .milliseconds(600))
                if zero, let card = score?.raise.rows.first(where: { $0.kind == .card }) {
                    proxy.scrollTo(card.id, anchor: .center)
                } else {
                    proxy.scrollTo(Self.raiseId, anchor: .top)
                }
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

    // Starts the mint half a second into a recalculation, and lands it once
    // the score has, after at least one full shine. One that lands sooner
    // changes the number in place, and rolls the badge only for a new rank.
    private func recalculate() async {
        if recalculating {
            guard mintingSince == nil else { return }
            before = score
            try? await Task.sleep(for: Self.quiet)
            guard !Task.isCancelled else { return }
            withAnimation(.easeInOut(duration: 0.3)) { mintingSince = .now }
            return
        }
        let since = mintingSince
        guard let old = before?.rank?.id, let new = score?.rank?.id else {
            before = nil
            withAnimation(.easeInOut(duration: 0.3)) { mintingSince = nil }
            return
        }
        // Decided as the score lands, when Moving up decides.
        let still = landsStill(new)
        if let since {
            let left = Self.shine - since.duration(to: .now)
            if left > .zero { try? await Task.sleep(for: left) }
            // A newer recalculation keeps minting, from the same old rank.
            guard !Task.isCancelled else { return }
        } else if old == new {
            before = nil
            return
        }
        before = nil
        // A quick one keeps its badge, which rolls from the old rank as its
        // rank changes in this same update: a new badge would roll again.
        guard since != nil else {
            landing = Landing(id: landings, from: old, printed: false, still: still)
            return
        }
        landings += 1
        withAnimation(.easeInOut(duration: 0.3)) {
            landing = Landing(id: landings, from: old, printed: true, still: still)
            mintingSince = nil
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

private extension View {
    // The rows while a recalculation mints: still there and tappable. The
    // badge swaps in one frame, so an ease-in fade reads as a beat late.
    func dimmed(_ on: Bool) -> some View {
        opacity(on ? 0.6 : 1)
            .animation(.easeOut(duration: 0.3), value: on)
    }
}

// The badge, the score out of 100 and the points to the next rank, on the
// wash above the rows.
private struct ScoreHero: View {
    let score: WalletScore
    let rank: WalletScore.Rank
    // The rank the badge shows: the old one for the moment a quick update
    // has landed and not yet rolled.
    let shown: ScoreRank
    let value: Int
    let reveal: Bool
    let from: ScoreRank?
    let minted: Bool
    let covered: Bool
    let held: () -> Void

    var body: some View {
        VStack(spacing: 14) {
            ScoreBadge(rank: shown, size: .large, reveal: reveal, from: from, minted: minted, held: covered)
                .accessibilityLabel(rank.spoken)
                // Start my score over: hidden, with no label or hint. Held
                // beside the List's own gestures, so a scroll that starts on
                // the badge still scrolls; a shorter press does nothing.
                .simultaneousGesture(LongPressGesture(minimumDuration: 10).onEnded { _ in held() })
            ScoreFigure(value: value, outOf: score.outOf)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(score.label)
            if let next = score.next {
                NextChip(text: next.text)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .textCase(nil)
    }
}

// "2 points to 5x", under the score.
private struct NextChip: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(Color.primary)
            .multilineTextAlignment(.center)
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .pill(Color.surface, padding: 7)
            .contentTransition(.numericText())
            .animation(.snappy, value: text)
    }
}

// "88 out of 100", on one line where it fits. A new number rolls its digits.
private struct ScoreFigure: View {
    let value: Int
    let outOf: String
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        // At the largest size the chip under it wraps, so the figure stacks
        // too rather than run wider than it.
        if size >= .accessibility5 {
            VStack(spacing: 0) { figure }
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 6) { figure }
                VStack(spacing: 0) { figure }
            }
        }
    }

    @ViewBuilder private var figure: some View {
        Text(String(value))
            .font(.figure(.largeTitle))
            .foregroundStyle(Color.primary)
            .contentTransition(.numericText(value: Double(value)))
            .animation(.snappy, value: value)
        Text(outOf)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color.inkSecondary)
    }
}

// "Working out your score…" in the room the number and the chip take, so
// nothing below moves when the score lands.
private struct WorkingWords: View {
    let value: Int
    let outOf: String
    let next: String?

    var body: some View {
        ZStack {
            VStack(spacing: 14) {
                ScoreFigure(value: value, outOf: outOf)
                if let next { NextChip(text: next) }
            }
            .hidden()
            Text("Working out your score…")
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

// While a recalculated score is worked out: the badge mints as for a first
// score, and the words take the old score's number and chip.
private struct MintingHero: View {
    let score: WalletScore

    var body: some View {
        VStack(spacing: 14) {
            ScoreBadgeMinting(size: .large)
            WorkingWords(value: score.score ?? 100, outOf: score.outOf, next: score.next?.text)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .textCase(nil)
    }
}

// Before a first score (or another wallet's): the blank badge minting while
// it's worked out, in the hero's room, so nothing moves when the score
// lands. With no score coming, the badge's empty outline says there's none.
private struct StandInHero: View {
    let working: Bool
    let outOf: String

    var body: some View {
        VStack(spacing: 14) {
            if working {
                ScoreBadgeMinting(size: .large)
                WorkingWords(value: 100, outOf: outOf, next: nil)
            } else {
                ScoreBadgeOutline(size: .large)
                ZStack {
                    ScoreFigure(value: 100, outOf: outOf)
                        .hidden()
                    Text("Couldn't work out your score.")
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
    // The card to add's points are still being worked out, or were on this
    // screen: its chip's room stays.
    let pending: Bool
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
                if pending || (row.kind == .card && row.points != nil) {
                    // The card's chip keeps its room while its points are worked
                    // out, so only the chip fades in when they land. It sits
                    // where the other rows' chips do: leading where they stack.
                    ZStack(alignment: size.isAccessibilitySize ? .leading : .trailing) {
                        PointsChip(points: "+00").hidden()
                        if let points = row.points {
                            PointsChip(points: points).transition(.opacity)
                        }
                    }
                    .animation(.easeInOut(duration: 0.4), value: row.points)
                } else if let points = row.points {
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
