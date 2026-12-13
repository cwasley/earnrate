import SwiftUI

// A card stays once shown, answered or not: the score drops a card from its
// list once it's answered, and the screen mustn't move under a tap.
struct ScoreCreditsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let onDone: () -> Void

    @State private var shown: [Asked] = []
    @State private var credits: WalletScore.Credits?
    // The cards the step asks about, fixed when it opens: the score's, or
    // the ones with a credit unanswered; nil for every card with credits.
    @State private var asked: [String]?
    @State private var loaded = false
    @State private var taps: [String: CreditMarkTaps] = [:]
    @State private var heights: [String: CreditMarkTile.Heights] = [:]
    @State private var tapped = 0
    @State private var refusal: String?
    // Refused saves per card: a refusal drops only its own card's queued taps.
    @State private var refused: [String: Int] = [:]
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
    // nil once every credit is answered. Without one, the step doesn't wait
    // for it: it asks about the cards with a credit unanswered, in the
    // wallet's order, in the words of the last score that had them (the
    // engine's, the same for every wallet). Only before any score has had
    // them does it wait for this one.
    private func scoreCredits() async -> (words: WalletScore.Credits?, asked: [String]?) {
        #if DEBUG
        if let sample = WalletScore.debugSample(model.screenshotDetail) { return (sample.credits, sample.credits?.cardIds) }
        #endif
        if !model.scoreStale, let score = model.cachedScore { return (score.credits, score.credits?.cardIds) }
        guard let unanswered = await unansweredCards() else { return (nil, nil) }
        guard let words = model.creditWords else {
            let credits = try? await model.walletScore()?.credits
            return (credits, credits?.cardIds ?? unanswered)
        }
        return (words, unanswered)
    }

    private func unansweredCards() async -> [String]? {
        var found: [String] = []
        for card in model.walletCards {
            guard let tiles = try? await model.cardSettings(card.id).credits?.tiles else { continue }
            if tiles.contains(where: { $0.answer == nil }) { found.append(card.id) }
        }
        return found.isEmpty ? nil : found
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
            if loaded && size.isAccessibilitySize {
                Section {
                    finishButton
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                        .endsList()
                }
            }
        }
        .listSectionSpacing(.compact)
        .canvasList()
        // Pinned above the tab bar, except at the accessibility sizes, where
        // its wrapped words would cover half the screen: there it ends the list.
        .safeAreaInset(edge: .bottom) {
            if loaded && !size.isAccessibilitySize {
                finishButton
                    .controlSize(.large)
                    .padding(.horizontal, 20)
                    .padding(.bottom, 8)
            }
        }
        .overlay {
            if !loaded { ProgressView() }
        }
        .navigationTitle(credits?.title ?? shown.first?.credits.title ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: model.revision) {
            // The words stay once the last credit is answered and the score
            // has none to give.
            if !loaded {
                let found = await scoreCredits()
                credits = found.words
                asked = found.asked
            }
            await load(asked)
        }
        .refusalAlert($refusal)
        .sensoryFeedback(.selection, trigger: tapped)
        .onAppear {
            entered = model.walletPath
            setsBefore = model.walletPathSets
        }
        .onDisappear {
            leave()
        }
        // Back starts as the step leaves, before the score under it is in
        // sight, so the score waits for the rest and asks once.
        .onChange(of: model.walletPath) { leave() }
    }

    private var finishButton: some View {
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
    }

    // Back does what Done does. Anything else that takes the step away marks
    // nothing: another tab or a screen on top, a tap from outside the app,
    // or a link's cards (that wallet isn't this one).
    private func leave() {
        guard !finished, Self.wentBack(from: entered, to: model.walletPath),
              model.walletPathSets == setsBefore else { return }
        finished = true
        let pending = saving
        let ids = shown.map(\.id)
        model.savingCredits += 1
        Task {
            await Self.markRest(model, ids, after: pending)
            model.savingCredits -= 1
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
            let tiles = shownTiles(card)
            CreditGrid(items: tiles, words: tiles.map(\.name), font: .subheadline.weight(.semibold), tileWidth: labelWidth + beside + CreditMarkTile.inset * 2, reserve: beside + CreditMarkTile.inset * 2, columns: 2) { tile in
                CreditMarkTile(tile: tile, heights: heights[card.id] ?? CreditMarkTile.Heights()) {
                    tapped += 1
                    save(card.id, taps[card.id, default: CreditMarkTaps()].tap(tile), tapped: true)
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

    // The card's tiles with the taps not yet saved.
    private func shownTiles(_ card: Asked) -> [CreditMarks.Tile] {
        taps[card.id]?.shown(card.credits.tiles) ?? card.credits.tiles
    }

    @ViewBuilder private func allOrNone(_ card: Asked) -> some View {
        let credits = card.credits
        let name = card.settings.card.shortName
        Button(credits.all) {
            tapped += 1
            taps[card.id, default: CreditMarkTaps()].all(shownTiles(card))
            save(card.id, ["credits": "all"], tapped: true)
        }
        .accessibilityLabel("\(name): \(credits.all)")
        Button(credits.none) {
            tapped += 1
            taps[card.id, default: CreditMarkTaps()].none(shownTiles(card))
            save(card.id, ["credits": "none"], tapped: true)
        }
        .accessibilityLabel("\(name): \(credits.none)")
    }

    // One save at a time: each reads the wallet the last one wrote. A card
    // still on screen may have left the wallet since. A tap's tiles already
    // show it; a refused save puts them back, and drops the taps on its card
    // queued behind it, made on the tiles it put back.
    private func save(_ id: String, _ edit: [String: Any], ifUnanswered: Bool = false, tapped: Bool = false) {
        let before = saving
        let seen = refused[id, default: 0]
        model.savingCredits += 1
        saving = Task {
            await before?.value
            var message: String?
            let dropped = tapped && refused[id, default: 0] != seen
            defer {
                if tapped { taps[id]?.saved(refused: message != nil || dropped) }
                model.savingCredits -= 1
            }
            guard !dropped, model.walletCards.contains(where: { $0.id == id }) else { return }
            if ifUnanswered {
                guard let tiles = try? await model.cardSettings(id).credits?.tiles,
                      tiles.contains(where: { $0.answer == nil }) else { return }
            }
            message = await model.edit(id, edit)
            if let message {
                refused[id, default: 0] += 1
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
        for id in taps.keys { taps[id]?.arrived() }
    }
}
