import SwiftUI

struct ShareSheet: View {
    let read: () async -> DealsRead
    let close: () -> Void
    @State private var step = ShareStep.reading
    @State private var saves = 0
    private let flow = ShareFlow(inbox: DealsInbox(), today: Day.text(.now))

    var body: some View {
        NavigationStack {
            ScrollView {
                switch step {
                case .reading:
                    ProgressView("Reading this page")
                        .foregroundStyle(Color.inkSecondary)
                        .padding(.top, 120)
                case .pick(let cards, let page):
                    WhichCard(cards: cards) { card in show(flow.save(page, for: card)) }
                default:
                    if let result = ShareResult(step) { ShareResultView(result: result) }
                }
            }
            .scrollBounceBehavior(.basedOnSize)
            .frame(maxWidth: .infinity)
            .background { ShareBackdrop() }
            .toolbar {
                if !step.isSaved { SheetClose(close: close) }
            }
            .sheetBar(ShareResult(step) != nil) {
                Button("Done", action: close)
                    .buttonStyle(SheetButtonStyle())
            }
        }
        .sensoryFeedback(.success, trigger: saves)
        .task { show(flow.start(await read())) }
    }

    private func show(_ next: ShareStep) {
        step = next
        switch next {
        case .saved, .partlySaved: saves += 1
        default: break
        }
        AccessibilityNotification.ScreenChanged().post()
    }
}

private extension ShareStep {
    var isSaved: Bool {
        if case .saved = self { true } else { false }
    }
}

struct WhichCard: View {
    let cards: [DealsCards.Card]
    let pick: (DealsCards.Card) -> Void

    var body: some View {
        VStack(spacing: 24) {
            Text("Which card is this?")
                .font(.title.bold())
                .multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            VStack(spacing: 0) {
                ForEach(cards) { card in
                    Button { pick(card) } label: {
                        CardChoice(name: card.name, art: card.colors)
                    }
                    .buttonStyle(.plain)
                    if card.id != cards.last?.id {
                        Divider().padding(.leading, 72).padding(.trailing, 20)
                    }
                }
            }
            .shareBlock()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 24)
    }
}

private struct CardChoice: View {
    let name: String
    let art: CardArt
    @ScaledMetric private var scale: CGFloat = 1
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        HStack(spacing: 12) {
            layout {
                CardDrawing(art: art)
                    .frame(width: 52 * min(scale, 2))
                Text(name)
                    .font(.headline)
                    .multilineTextAlignment(.leading)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.inkTertiary)
                .accessibilityHidden(true)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .frame(minHeight: 72)
        .contentShape(Rectangle())
    }
}

struct ShareResultView: View {
    let result: ShareResult
    @ScaledMetric(relativeTo: .largeTitle) private var disc: CGFloat = 84

    var body: some View {
        VStack(spacing: 28) {
            VStack(spacing: 8) {
                Image(systemName: result.symbol)
                    .font(.largeTitle.weight(.semibold))
                    .foregroundStyle(result.done ? Color.onAccent : Color.accentColor)
                    .frame(width: disc, height: disc)
                    .background(result.done ? Color.accentColor : Color.accentColor.opacity(0.14), in: Circle())
                    .padding(.bottom, 12)
                    .accessibilityHidden(true)
                Text(result.title)
                    .font(.largeTitle.bold())
                    .accessibilityAddTraits(.isHeader)
                if let line = result.line {
                    Text(line)
                        .font(.title3)
                        .foregroundStyle(Color.inkSecondary)
                        .padding(.horizontal, 16)
                }
            }
            .multilineTextAlignment(.center)
            if let tip = result.tip {
                VStack(alignment: .leading, spacing: 4) {
                    Text(tip.title)
                        .font(.headline)
                    Text(tip.line)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(18)
                .shareBlock()
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.horizontal, 16)
        // With no Close button there's no bar above to leave room.
        .padding(.top, result.done ? 110 : 40)
        .padding(.bottom, 24)
    }
}

// CardBackdrop's wash (Deck.swift) for a screen with no cards of its own.
private struct ShareBackdrop: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let strength = scheme == .dark ? 0.36 : 0.28
        ZStack {
            Color.canvas
            LinearGradient(
                stops: [
                    .init(color: .ember.opacity(strength), location: 0),
                    .init(color: .ember.opacity(strength * 0.45), location: 0.3),
                    .init(color: .ember.opacity(0), location: 0.62),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
            RadialGradient(
                colors: [.accentColor.opacity(strength * 0.6), .accentColor.opacity(0)],
                center: UnitPoint(x: 1, y: 0),
                startRadius: 0,
                endRadius: 380
            )
        }
        .ignoresSafeArea()
    }
}

private extension View {
    func shareBlock() -> some View {
        background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}
