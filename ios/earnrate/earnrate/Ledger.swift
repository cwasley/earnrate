import SwiftUI

// The cheat sheet as a pocket card: one screenshot's worth of paper, each
// purchase a line with its rate and, under it, the card to use.
struct PocketCard: View {
    let title: String
    let subtitle: String
    let rows: [WalletHome.Sheet.Row]
    var notes: [String] = []
    let open: (String) -> Void
    var travel: (() -> Void)? = nil
    // In a list, a row clips its shadow to a square band under the corners.
    var lifted = true
    // "Show all" under the first rows, and "Show fewer" once they're all out.
    var more: (label: String, all: Bool, toggle: () -> Void)? = nil
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                WholeWords(title)
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                Text("earnrate")
                    .font(.system(.footnote, design: .rounded, weight: .bold))
                    .foregroundStyle(.tint)
                    .fixedSize()
                    .accessibilityHidden(true)
            }
            Text(subtitle)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
                .padding(.top, 2)
            TearLine()
                .padding(.top, 12)
                .padding(.bottom, 4)
            ForEach(rows) { row in
                if let action = action(row) {
                    Button(action: action) {
                        PocketRow(row: row, opens: true)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(.isButton)
                } else {
                    PocketRow(row: row, opens: false)
                }
            }
            if let more {
                Button(action: more.toggle) {
                    Label(more.label, systemImage: more.all ? "chevron.up" : "chevron.down")
                        .labelStyle(.titleAndIcon)
                        .font(.footnote.weight(.semibold))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.vertical, 8)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
            }
            if !notes.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(notes, id: \.self) { note in
                        Text(note)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(.top, 8)
                .padding(.bottom, 6)
            }
        }
        .padding(.horizontal, 18)
        .padding(.top, 18)
        .padding(.bottom, 10)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
        .shadow(color: .black.opacity(lifted ? (scheme == .dark ? 0.4 : 0.08) : 0), radius: 14, y: 6)
    }
}

extension PocketCard {
    // My wallet's sheet: its first rows, with "Show all" for the rest. A
    // note about a store's own points waits with the rows it's about.
    init(sheet: WalletHome.Sheet, all: Bool, open: @escaping (String) -> Void, travel: @escaping () -> Void, toggle: @escaping () -> Void) {
        let hides = sheet.rows.count > sheet.shown
        self.init(
            title: sheet.title,
            subtitle: sheet.subtitle,
            rows: hides && !all ? Array(sheet.rows.prefix(sheet.shown)) : sheet.rows,
            notes: (hides && !all ? sheet.previewBrandOnly : sheet.brandOnly) ?? [],
            open: open,
            travel: travel,
            lifted: false,
            more: hides ? (all ? sheet.fewer : sheet.more, all, toggle) : nil
        )
    }

    // A purchase opens its answer; Abroad opens International travel.
    fileprivate func action(_ row: WalletHome.Sheet.Row) -> (() -> Void)? {
        if row.travel { return travel }
        guard let query = row.query else { return nil }
        return { open(query) }
    }
}

private struct PocketRow: View {
    let row: WalletHome.Sheet.Row
    let opens: Bool

    var body: some View {
        HStack(spacing: 8) {
            lines
            // Kept, invisible, on a row that opens nothing, so the rates
            // stay in one column.
            RowChevron()
                .opacity(opens ? 1 : 0)
        }
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var lines: some View {
        VStack(alignment: .leading, spacing: 3) {
            // A purchase none of the cards earn on has no figure, so no dots.
            if row.rate.isEmpty {
                label
            } else {
                LedgerLine {
                    label
                } figure: {
                    Text(row.rate)
                        .font(.figure(.title3, weight: .semibold))
                        .foregroundStyle(row.rate.isCost ? AnyShapeStyle(Color.caution) : AnyShapeStyle(.tint))
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 7) {
                if let art = row.art {
                    CardArtView(art: art, width: 22)
                        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 2 }
                }
                VStack(alignment: .leading, spacing: 1) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        FittedName(short: row.name, narrow: row.narrowName ?? row.name, style: .footnote)
                            .foregroundStyle(Color.inkSecondary)
                        if let fee = row.fee {
                            FeeBadge(text: fee)
                        }
                    }
                    if let note = row.note {
                        WholeWords(note)
                            .font(.caption)
                            .foregroundStyle(Color.caution)
                    }
                }
            }
        }
        // A list row's button can offer less height than its lines need,
        // which cuts them short; every line of a row wraps whole instead.
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var label: some View {
        Text(row.label)
            .font(.body.weight(.medium))
    }
}

// "3% fee": a foreign transaction fee, small and in amber.
struct FeeBadge: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(Color.caution)
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(Color.caution.opacity(0.14), in: Capsule())
            .fixedSize()
    }
}
