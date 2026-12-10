import SwiftUI

// A card stays once shown, answered or not: the score drops a card from its
// list once it's answered, and the screen mustn't move under a tap.
struct ScoreCreditsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let onDone: () -> Void

    @State private var shown: [Asked] = []
    @State private var credits: WalletScore.Credits?
    @State private var loaded = false
    @State private var taps: [String: CreditMarkTaps] = [:]
    @State private var heights: [String: CreditMarkTile.Heights] = [:]
    @State private var tapped = 0
    @State private var refusal: String?
    @State private var refused = 0
    @State private var saving: Task<Void, Never>?
    @State private var finishing = false
    // Done finished the step, or Back did.
    @State private var finished = false
    // My wallet's screens while the step is on top, and how many times code
    // had set them: Back leaves exactly the screens under the step.
    @State private var entered: [Route] = []
    @State private var setsBefore = 0
    @ScaledMetric(relativeTo: .subheadline) private var labelWidth: CGFloat = 96
    @ScaledMetric(relativeTo: .title3) private var markWidth: CGFloat = 24

    init(onDone: @escaping () -> Void) {
        self.onDone = onDone
    }

    private struct Asked: Identifiable {
        let id: String
        let settings: CardSettings
        let credits: CardSettings.Credits
    }

    // The words and cards from a score worked out for the wallet as it is;
    // nil once every credit is answered.
    private func scoreCredits() async -> WalletScore.Credits? {
        #if DEBUG
        if let sample = WalletScore.debugSample(model.screenshotDetail) { return sample.credits }
        #endif
        if !model.scoreStale, let score = model.cachedScore { return score.credits }
        return try? await model.walletScore()?.credits
    }

    var body: some View {
        List {
            if let lead = credits?.lead {
                Section {
                } header: {
                    Text(lead)
                        .font(.subheadline)
                        .foregroundStyle(Color.primary)
                        .fixedSize(horizontal: false, vertical: true)
                        .textCase(nil)
                }
            }
            ForEach(shown) { card in
                cardSection(card)
            }
            if loaded {
                Section {
                    Button {
                        finish()
                    } label: {
                        Text(credits?.button ?? "Done")
                            .font(.headline)
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.glassProminent)
                    .disabled(finishing)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                    .endsList()
                }
            }
        }
        .listSectionSpacing(.compact)
        .canvasList()
        .overlay {
            if !loaded { ProgressView() }
        }
        .navigationTitle(credits?.title ?? shown.first?.credits.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: model.revision) {
            // The words stay once the last credit is answered and the score
            // has none to give.
            if !loaded { credits = await scoreCredits() }
            await load(credits?.cardIds)
        }
        .refusalAlert($refusal)
        .sensoryFeedback(.selection, trigger: tapped)
        .onAppear {
            entered = model.walletPath
            setsBefore = model.walletPathSets
        }
        .onDisappear {
            // Back does what Done does. Anything else that takes the step
            // away marks nothing: another tab or a screen on top, a tap from
            // outside the app, or a link's cards (that wallet isn't this one).
            guard !finished, Self.wentBack(from: entered, to: model.walletPath),
                  model.walletPathSets == setsBefore else { return }
            finished = true
            let pending = saving
            let ids = shown.map(\.id)
            Task { await Self.markRest(model, ids, after: pending) }
        }
    }

    static func wentBack(from entered: [Route], to now: [Route]) -> Bool {
        entered.last == .scoreCredits && now == Array(entered.dropLast())
    }

    // Every credit still unanswered on these cards counts as not used, once
    // the saves already started have finished. A refusal shows as Done's
    // does, over the screen Back went to.
    private static func markRest(_ model: AppModel, _ ids: [String], after pending: Task<Void, Never>?) async {
        await pending?.value
        for id in ids {
            guard model.walletCards.contains(where: { $0.id == id }),
                  let tiles = try? await model.cardSettings(id).credits?.tiles,
                  tiles.contains(where: { $0.answer == nil }) else { continue }
            if let message = await model.edit(id, ["credits": "rest"]), model.walletRefusal == nil {
                model.walletRefusal = message
            }
        }
    }

    private func cardSection(_ card: Asked) -> some View {
        let credits = card.credits
        let beside = size.isAccessibilitySize ? 0 : markWidth + 8
        return Section {
            CreditGrid(items: credits.tiles, words: credits.tiles.map(\.name), font: .subheadline.weight(.semibold), tileWidth: labelWidth + beside + CreditMarkTile.inset * 2, reserve: beside + CreditMarkTile.inset * 2) { tile in
                CreditMarkTile(tile: tile, heights: heights[card.id] ?? CreditMarkTile.Heights()) {
                    tapped += 1
                    save(card.id, taps[card.id, default: CreditMarkTaps()].tap(tile))
                }
            }
            .onPreferenceChange(CreditMarkTile.TitleHeight.self) { heights[card.id, default: CreditMarkTile.Heights()].title = $0 }
            .onPreferenceChange(CreditMarkTile.FooterHeight.self) { heights[card.id, default: CreditMarkTile.Heights()].footer = $0 }
            if let enroll = credits.enroll {
                Label(enroll, systemImage: "info.circle")
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        } header: {
            cardHeader(card)
        }
        .surfaceRows()
    }

    // At the accessibility sizes All and None go under the card's name, which
    // beside them would break inside its words.
    @ViewBuilder private func cardHeader(_ card: Asked) -> some View {
        let name = HStack(spacing: 10) {
            CardArtView(art: card.settings.card.art, width: 36)
                .accessibilityHidden(true)
            WholeWords(card.settings.card.shortName, narrow: card.settings.card.narrowName)
                .font(.headline)
                .foregroundStyle(Color.primary)
                .accessibilityAddTraits(.isHeader)
        }
        Group {
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 6) {
                    name
                    HStack(spacing: 20) { allOrNone(card) }
                }
            } else {
                ViewThatFits(in: .horizontal) {
                    HStack {
                        name
                        Spacer(minLength: 8)
                        allOrNone(card)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        name
                        HStack(spacing: 20) { allOrNone(card) }
                    }
                }
            }
        }
        .font(.subheadline)
        .buttonStyle(.borderless)
        .textCase(nil)
    }

    @ViewBuilder private func allOrNone(_ card: Asked) -> some View {
        let credits = card.credits
        let name = card.settings.card.shortName
        Button(credits.all) {
            tapped += 1
            taps[card.id, default: CreditMarkTaps()].all(credits.tiles)
            save(card.id, ["credits": "all"])
        }
        .accessibilityLabel("\(name): \(credits.all)")
        Button(credits.none) {
            tapped += 1
            taps[card.id, default: CreditMarkTaps()].none()
            save(card.id, ["credits": "none"])
        }
        .accessibilityLabel("\(name): \(credits.none)")
    }

    // One save at a time: each reads the wallet the last one wrote. A card
    // still on screen may have left the wallet since.
    private func save(_ id: String, _ edit: [String: Any], ifUnanswered: Bool = false) {
        let before = saving
        saving = Task {
            await before?.value
            guard model.walletCards.contains(where: { $0.id == id }) else { return }
            if ifUnanswered {
                guard let tiles = try? await model.cardSettings(id).credits?.tiles,
                      tiles.contains(where: { $0.answer == nil }) else { return }
            }
            if let message = await model.edit(id, edit) {
                refused += 1
                if refusal == nil { refusal = message }
            }
        }
    }

    // Every credit still unanswered on these cards counts as not used.
    private func finish() {
        finishing = true
        let refusedBefore = refused
        for card in shown {
            save(card.id, ["credits": "rest"], ifUnanswered: true)
        }
        let last = saving
        Task {
            await last?.value
            finishing = false
            if refused == refusedBefore {
                finished = true
                onDone()
            }
        }
    }

    // With nothing left to answer (the Credits row of a ready score), every
    // card with credits, to change an answer.
    private func load(_ asked: [String]?) async {
        let held = Set(model.walletCards.map(\.id))
        let before = Set(shown.map(\.id))
        var ids = shown.map(\.id)
        for id in asked ?? model.walletCards.map(\.id) where !ids.contains(id) { ids.append(id) }
        var next: [Asked] = []
        for id in ids where held.contains(id) {
            guard let settings = try? await model.cardSettings(id), let credits = settings.credits, !credits.tiles.isEmpty else { continue }
            if before.contains(id) || asked == nil || credits.tiles.contains(where: { $0.answer == nil }) {
                next.append(Asked(id: id, settings: settings, credits: credits))
            }
        }
        guard !Task.isCancelled else { return }
        shown = next
        loaded = true
    }
}
