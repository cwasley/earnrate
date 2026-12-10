import SwiftUI

// Route.score: the earnrate score screen, pushed on My wallet.
struct ScoreView: View {
    @Environment(AppModel.self) private var model

    init() {}

    static let stampsId = "score-stamps"

    private var score: WalletScore? { currentScore() }

    private func currentScore() -> WalletScore? {
        #if DEBUG
        if let sample = WalletScore.debugSample(model.screenshotDetail) { return sample }
        #endif
        return model.cachedScore
    }

    // A score worked out before the credits were answered would ask for them
    // again, so it waits for the new one; a stale number shows as it is.
    private var waiting: Bool {
        guard model.hasCards else { return false }
        guard let score else { return true }
        return score.state == .credits && model.scoreStale && score == model.cachedScore
    }

    var body: some View {
        ScrollViewReader { proxy in
            List {
                if let score, !waiting {
                    if score.state == .credits, let credits = score.credits {
                        CreditsFirst(credits: credits, arts: arts(score, credits)) { open(.credits) }
                    } else if let rank = score.rank, let value = score.score {
                        Section {
                        } header: {
                            ScoreHero(score: score, rank: rank, value: value)
                        }
                        Section {
                            VStack(alignment: .leading, spacing: 10) {
                                if ScoreHistory.shared.fellWithNewData(score) {
                                    Text(score.dataChanged)
                                        .font(.subheadline.weight(.semibold))
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                                Text(score.sentence)
                                    .font(.subheadline)
                                    .fixedSize(horizontal: false, vertical: true)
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
                        }
                    }
                    Section {
                        ScoreStampsView(score: score)
                    }
                    .surfaceRows()
                    .id(Self.stampsId)
                    Section {
                        Text(score.notCredit)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                            .multilineTextAlignment(.center)
                            .frame(maxWidth: .infinity)
                            .listRowBackground(Color.clear)
                            .endsList()
                    }
                }
            }
            .listSectionSpacing(.compact)
            .canvasList()
            .overlay {
                if waiting { ProgressView() }
            }
            .task(id: model.revision) {
                if model.scoreStale { try? await model.walletScore() }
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
            if let score, !waiting {
                ToolbarItem(placement: .primaryAction) {
                    ScoreShareButton(score: score)
                }
            }
        }
    }

    private func arts(_ score: WalletScore, _ credits: WalletScore.Credits) -> [CardArt] {
        credits.cardIds.compactMap { id in score.share.cards.first { $0.cardId == id }?.art }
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

    var body: some View {
        VStack(spacing: 14) {
            ScoreBadge(rank: rank.id, size: .large)
                .accessibilityLabel(rank.spoken)
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 6) { figure }
                VStack(spacing: 0) { figure }
            }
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

    @ViewBuilder private var figure: some View {
        Text(String(value))
            .font(.figure(.largeTitle))
            .foregroundStyle(Color.primary)
        Text(score.outOf)
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Color.inkSecondary)
    }
}

// Set up, Credits or Cards: its value at the trailing end, what it's worth
// under its name.
private struct ScoreRowLabel: View {
    let row: WalletScore.Row
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.label)
                        .font(.body.weight(.semibold))
                    if size.isAccessibilitySize { value }
                    if !row.detail.isEmpty {
                        Text(row.detail)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if !size.isAccessibilitySize { value.fixedSize() }
            }
            if row.opens != nil { RowChevron() }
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
                Text(row.title)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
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

// Before the credits are answered: no number, the cards with credits to
// answer, and the way to the credits step.
private struct CreditsFirst: View {
    let credits: WalletScore.Credits
    let arts: [CardArt]
    let answer: () -> Void

    var body: some View {
        Section {
        } header: {
            VStack(spacing: 16) {
                if !arts.isEmpty {
                    CardFan(arts: arts, width: 150)
                        .padding(.top, 24)
                        .padding(.bottom, 10)
                        .accessibilityHidden(true)
                }
                Text(credits.lead)
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .plate()
                // `credits.button` ("See your earnrate score") ends the
                // credits step; on the score screen itself it would be odd.
                Button(credits.title, action: answer)
                    .buttonStyle(AccentButtonStyle())
            }
            .frame(maxWidth: .infinity)
            .padding(.bottom, 8)
            .textCase(nil)
        }
    }
}
