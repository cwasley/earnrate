import SwiftUI

// A Who pays? answer: who pays and by how much, each side's card with its
// rule and figure, the conditions that could change it, then the routine
// reasoning folded under How this is worked out. When a side has no usable
// cards, Every card's pick follows as its own answer. Read-only: no row
// records, adds or saves anything. On the Who pays? sheet (`sheet`) the
// tiles above give the verdict, so the rows start with the winner's.
struct WhoPaysResult: View {
    let comparison: WhoPaysComparison
    let every: String
    var sheet = false

    private func rows(_ view: WhoPaysComparison.View) -> [WhoPaysComparison.View.Row] {
        guard sheet, let winner = view.winner else { return view.rows }
        return view.rows.filter { $0.owner == winner } + view.rows.filter { $0.owner != winner }
    }

    var body: some View {
        if let view = comparison.view, sheet {
            Section {
                ForEach(rows(view)) { row in
                    OwnerRow(row: row, won: row.owner == view.winner)
                }
                ForEach(view.conditions + view.protections, id: \.self) { line in
                    Text(line)
                        .font(.footnote)
                        .foregroundStyle(Color.primary)
                }
                AssumesDisclosure(title: view.disclosure.title,
                                  lines: [view.disclosure.confidence] + view.disclosure.lines)
            }
            .surfaceRows()
        } else if let view = comparison.view {
            Section {
                VStack(alignment: .leading, spacing: 2) {
                    Text(view.headline)
                        .font(.title2.bold())
                        .foregroundStyle(Color.primary)
                    if let difference = view.difference {
                        Text(difference)
                            .font(.headline)
                            .foregroundStyle(.tint)
                    }
                }
                .padding(.vertical, 4)
                .accessibilityElement(children: .combine)
                .accessibilityAddTraits(.isHeader)
                if view.rows.contains(where: { $0.art != nil }) {
                    CardPair(rows: view.rows, winner: view.winner)
                }
                ForEach(view.rows) { row in
                    OwnerRow(row: row)
                }
                ForEach(view.conditions + view.protections, id: \.self) { line in
                    Text(line)
                        .font(.footnote)
                        .foregroundStyle(Color.primary)
                }
                AssumesDisclosure(title: view.disclosure.title,
                                  lines: [view.disclosure.confidence] + view.disclosure.lines)
            }
            .surfaceRows()
        }
        if let answer = comparison.every, let pick = answer.pick {
            Section {
                HStack(spacing: 12) {
                    CardArtView(art: pick.art, width: 40)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        WholeWords(pick.name, narrow: pick.narrowName)
                            .font(.headline)
                        Text(pick.reason)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    Spacer(minLength: 8)
                    Text(pick.detail)
                        .font(.headline)
                        .foregroundStyle(pick.detail.isCost ? Color.caution : Color.primary)
                }
                .accessibilityElement(children: .combine)
                if let site = pick.site {
                    Text(site).font(.subheadline.weight(.semibold))
                }
                let conditions = [pick.notWith].compactMap { $0 } + (pick.compact?.conditions ?? []) + pick.siteLines
                ForEach(conditions, id: \.self) { line in
                    Text(line).font(.footnote)
                }
                ForEach(pick.warnings, id: \.self) { warning in
                    Label(warning, systemImage: "exclamationmark.triangle.fill")
                        .font(.footnote)
                        .foregroundStyle(Color.caution)
                }
            } header: {
                Text(every)
            }
            .surfaceRows()
        }
    }
}

// Each side's card, large, under the verdict: the winner's lit and lifted,
// the other's set back. Side by side, or one above the other at the
// accessibility sizes. The rows below say the same, so VoiceOver skips it.
private struct CardPair: View {
    let rows: [WhoPaysComparison.View.Row]
    let winner: String?
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(spacing: 16))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 16))
        layout {
            ForEach(rows) { row in
                if let art = row.art { card(row, art) }
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .accessibilityHidden(true)
    }

    private func card(_ row: WhoPaysComparison.View.Row, _ art: CardArt) -> some View {
        let won = row.owner == winner
        let lost = winner != nil && !won
        return VStack(spacing: 8) {
            CardArtView(art: art, width: 128, shine: won, sparkle: won, scales: false)
                .overlay {
                    if won {
                        RoundedRectangle(cornerRadius: 10)
                            .strokeBorder(Color.accentColor, lineWidth: 2.5)
                            .padding(-5)
                    }
                }
                .shadow(color: .black.opacity(won ? 0.22 : 0.08), radius: won ? 10 : 4, y: won ? 6 : 2)
                .scaleEffect(lost ? 0.92 : 1)
            Text(row.owner)
                .font(.subheadline.weight(won ? .semibold : .regular))
                .foregroundStyle(won ? Color.primary : Color.inkSecondary)
        }
        .opacity(lost ? 0.6 : 1)
    }
}

// One side: the card, whose it is and the rule it earns by, the figure and
// what holds for that card. VoiceOver reads the engine's sentences for the
// row, owner first.
private struct OwnerRow: View {
    let row: WhoPaysComparison.View.Row
    var won = false
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    art
                    names
                    figure
                }
            } else {
                HStack(alignment: .center, spacing: 12) {
                    art
                    names
                    Spacer(minLength: 8)
                    figure
                }
            }
            ForEach(row.notes, id: \.self) { note in
                Text(note)
                    .font(.footnote)
                    .foregroundStyle(Color.primary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.spoken)
    }

    @ViewBuilder private var art: some View {
        if let art = row.art { CardArtView(art: art, width: 40) }
    }

    private var names: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.product)
                .font(.headline)
                .foregroundStyle(Color.primary)
            Text("\(row.owner) · \(row.rule)")
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
        }
    }

    private var figure: some View {
        Text(row.figure)
            .font(won ? .headline.bold() : .headline)
            .foregroundStyle(row.figure.isCost ? Color.caution : won ? Color.accentColor : Color.primary)
    }
}
