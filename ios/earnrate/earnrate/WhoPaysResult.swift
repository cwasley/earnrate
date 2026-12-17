import SwiftUI

// A Who pays? answer: who pays and by how much, each side's card with its
// rule and figure, the conditions that could change it, then the routine
// reasoning folded under How this is worked out. When a side has no usable
// cards, Every card's pick follows as its own answer. Read-only: no row
// records, adds or saves anything.
struct WhoPaysResult: View {
    let comparison: WhoPaysComparison
    let every: String

    var body: some View {
        if let view = comparison.view {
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
                ForEach((pick.compact?.conditions ?? []) + pick.siteLines, id: \.self) { line in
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

// One side: the card, whose it is and the rule it earns by, and the
// figure. VoiceOver reads the engine's sentence for the row, owner first.
private struct OwnerRow: View {
    let row: WhoPaysComparison.View.Row
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Group {
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    names
                    figure
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    names
                    Spacer(minLength: 8)
                    figure
                }
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(row.spoken)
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
            .font(.headline)
            .foregroundStyle(row.figure.isCost ? Color.caution : Color.primary)
    }
}
