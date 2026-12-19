import SwiftUI

// One side of Who pays?, as its tile shows it: whose cards, their art, and
// either how many cards there are or the card this purchase uses and what
// it earns. An empty side asks for cards instead.
struct WhoPaysTile {
    let name: String
    let arts: [CardArt]
    var count: String?
    var card: String?
    var figure: String?
    var won = false
    // Words for a side with no cards yet, drawn as a dashed tile.
    var empty: String?

    var spoken: [String] {
        if let empty { return [empty] }
        return [name, card, figure, count].compactMap { $0 }
    }
}

// You | Them, side by side at one height, or one above the other at the
// accessibility sizes. A tie or an open verdict puts one badge across both,
// in the room each tile keeps for Pays; at the accessibility sizes it takes
// its own row, where a long verdict can wrap.
struct WhoPaysTiles<You: View, Them: View>: View {
    // The badge across both tiles and what VoiceOver says for it.
    let shared: (text: String, spoken: String)?
    @ViewBuilder let you: () -> You
    @ViewBuilder let them: () -> Them
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if size.isAccessibilitySize {
            VStack(spacing: 12) {
                if let shared { badge(shared) }
                you()
                them()
            }
            .fixedSize(horizontal: false, vertical: true)
        } else {
            HStack(alignment: .top, spacing: 12) {
                you()
                them()
            }
            .fixedSize(horizontal: false, vertical: true)
            .overlay(alignment: .top) {
                if let shared { badge(shared).padding(.top, TileFace.badgeGap) }
            }
        }
    }

    private func badge(_ shared: (text: String, spoken: String)) -> some View {
        WhoPaysBadge(text: shared.text)
            .accessibilityLabel(shared.spoken)
    }
}

// A tile as drawn: the winner's outlined with Pays above it, both outlined
// thinly for a tie, and a dashed one for a side with no cards yet.
struct WhoPaysTileFace: View {
    let tile: WhoPaysTile
    let pays: String
    var tie = false

    var body: some View {
        if let empty = tile.empty {
            EmptyTile(words: empty)
        } else {
            TileFace(tile: tile, pays: pays, outline: tile.won ? 3 : tie ? 1.5 : 0)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spoken.joined(separator: ", "))
        }
    }

    private var spoken: [String] {
        let words = tile.spoken
        guard tile.won, let first = words.first else { return words }
        return [first, pays] + words.dropFirst()
    }
}

// A tile that offers a few choices. Not a Menu: one grown from the whole
// tile hides it and leaves a glass bubble under the menu as it opens.
struct WhoPaysTileChoices<Choices: View>: View {
    let face: WhoPaysTileFace
    @ViewBuilder let choices: () -> Choices
    @State private var asking = false

    var body: some View {
        Button { asking = true } label: { face }
            .buttonStyle(.plain)
            .confirmationDialog("", isPresented: $asking, titleVisibility: .hidden, actions: choices)
    }
}

struct WhoPaysBadge: View {
    let text: String
    // Half a line's height: a pill on one line, a rounded box once it wraps,
    // so a capsule's ends never cut into wrapped words.
    @ScaledMetric(relativeTo: .footnote) private var radius: CGFloat = 12

    var body: some View {
        Text(text)
            .font(.footnote.weight(.bold))
            .multilineTextAlignment(.center)
            .foregroundStyle(Color.onAccent)
            .padding(.horizontal, 10)
            .padding(.vertical, 3)
            .background(Color.accentColor, in: RoundedRectangle(cornerRadius: radius, style: .continuous))
    }
}

private struct TileFace: View {
    let tile: WhoPaysTile
    let pays: String
    let outline: CGFloat
    @ScaledMetric private var artHeight: CGFloat = 47
    @Environment(\.dynamicTypeSize) private var size
    // Above a badge and between it and the art; a badge across both tiles
    // sits at the same gap.
    static let badgeGap: CGFloat = 10

    var body: some View {
        VStack(spacing: 0) {
            // Side by side, a tile without Pays keeps its room, so both
            // tiles stay one height and a badge across both lines up.
            if tile.won || !size.isAccessibilitySize {
                WhoPaysBadge(text: pays)
                    .opacity(tile.won ? 1 : 0)
                    .padding(.bottom, Self.badgeGap)
            }
            TileArt(arts: tile.arts)
                .frame(height: min(artHeight, 94))
            HStack(spacing: 4) {
                Text(tile.name)
                    .font(.headline)
                    .foregroundStyle(Color.primary)
                Image(systemName: "chevron.down")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Color.inkTertiary)
            }
            .padding(.top, 10)
            detail
                .font(.subheadline)
                .multilineTextAlignment(.center)
                .padding(.top, 2)
        }
        .padding(.top, Self.badgeGap)
        .padding(.horizontal, 12)
        .padding(.bottom, 14)
        .frame(maxWidth: .infinity, minHeight: 150, maxHeight: .infinity, alignment: .top)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
        .overlay {
            if outline > 0 {
                RoundedRectangle(cornerRadius: 22, style: .continuous)
                    .strokeBorder(Color.accentColor, lineWidth: outline)
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }

    @ViewBuilder private var detail: some View {
        if let card = tile.card, let figure = tile.figure {
            let amount = Text(figure)
                .fontWeight(.semibold)
                .foregroundStyle(tile.won ? Color.accentColor : Color.primary)
            ViewThatFits(in: .horizontal) {
                Text("\(Text(card).foregroundStyle(Color.inkSecondary))\(Text(" · ").foregroundStyle(Color.inkSecondary))\(amount)")
                    .fixedSize()
                VStack(spacing: 2) {
                    Text(card).foregroundStyle(Color.inkSecondary)
                    amount
                }
            }
        } else if let count = tile.count {
            Text(count).foregroundStyle(Color.inkSecondary)
        }
    }
}

// One card drawn, or up to three fanned out.
private struct TileArt: View {
    let arts: [CardArt]

    var body: some View {
        let shown = Array(arts.prefix(3))
        let step: CGFloat = shown.count > 1 ? 4 : 0
        let first = -CGFloat(shown.count - 1) / 2 * step
        ZStack {
            ForEach(Array(shown.enumerated()), id: \.offset) { i, art in
                CardArtView(art: art, width: 74)
                    .offset(x: first + CGFloat(i) * step, y: first + CGFloat(i) * step)
            }
        }
        .accessibilityHidden(true)
    }
}

private struct EmptyTile: View {
    let words: String
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: "plus")
                .font(.title2.weight(.regular))
                .accessibilityHidden(true)
            Text(words)
                .font(.headline)
                .multilineTextAlignment(.center)
        }
        .foregroundStyle(.tint)
        .padding(12)
        .frame(maxWidth: .infinity, minHeight: 150, maxHeight: .infinity)
        .overlay {
            RoundedRectangle(cornerRadius: 22, style: .continuous)
                .strokeBorder(Color.inkTertiary.opacity(scheme == .dark ? 0.7 : 0.55),
                              style: StrokeStyle(lineWidth: 2, dash: [6, 5]))
        }
        .contentShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
