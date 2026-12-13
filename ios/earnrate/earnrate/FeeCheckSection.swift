import SwiftUI

// "Is the fee worth it?" on a card page, as `src/engine/fee-check.ts` says
// it: what covers the fee, what it earns over its fee as two bars on
// one scale, how far ahead or short, then the taps and what's folded away.
// Every word is the engine's.

// "Covers $95 of its $229 fee", or "Your cards already cover it".
struct FeeCheckHeadline: View {
    let view: FeeCheckScreen

    var body: some View {
        Text(view.headline)
            .font(.figure(.title2))
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityAddTraits(.isHeader)
    }
}

// The two bars and their legend, then "$136 ahead next to a no-fee 2%
// card" (or, when the person's cards already cover it, why its fee adds
// nothing) and what a held card's credits not yet marked would make it,
// then the point value that would cover the fee.
struct FeeCheckSummary: View {
    let view: FeeCheckScreen

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 12) {
                FeeCheckBars(view: view)
                if !view.legend.isEmpty {
                    FeeCheckLegend(legend: view.legend)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(view.spoken)
            VStack(alignment: .leading, spacing: 4) {
                if let zero = view.zero {
                    Text(zero.note)
                        .font(.body)
                        .foregroundStyle(Color.inkSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    (Text(view.result).font(.figure(.title3)).foregroundStyle(Self.color(view.kind))
                        + Text(" ") + Text(view.resultNote).foregroundStyle(Color.inkSecondary))
                        .font(.body)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let line = view.ifMarkedLine {
                    Text(line)
                        .font(.subheadline)
                        .foregroundStyle(Color.inkSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if let line = view.breakEven {
                // Not a Label: in a list row a Label moves the row's
                // separator in to its text.
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Image(systemName: "centsign.circle")
                        .accessibilityHidden(true)
                    Text(line)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .font(.subheadline)
                .foregroundStyle(Color.inkSecondary)
            }
        }
    }

    static func color(_ kind: String) -> Color {
        switch kind {
        case "worth": .positive
        case "not": .caution
        default: .primary
        }
    }
}

// "Earns" over what covers the fee in four colors from the left, then
// a held card's credits not marked used as a dashed stretch; under it
// "Fee" over one plain bar. Both bars share one scale, the longer filling
// the width. Each amount follows its label, wrapping under it when the
// line is full.
struct FeeCheckBars: View {
    let view: FeeCheckScreen

    var body: some View {
        let potential = view.potential?.value ?? 0
        let top = max(view.covered + potential, view.fee, 1)
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 6) {
                head(view.earns)
                FeeCheckBar(top: top) { x in
                    HStack(spacing: 0) {
                        ForEach(view.parts, id: \.self) { part in
                            Rectangle().fill(FeeCheckLegend.color(part.kind)).frame(width: x(part.value))
                        }
                        if potential > 0 {
                            // Square where it meets the parts; its outer corners
                            // follow the bar's clip so the dashes aren't cut.
                            let start: CGFloat = view.covered > 0 ? 0 : feeBarRadius
                            UnevenRoundedRectangle(
                                topLeadingRadius: start, bottomLeadingRadius: start,
                                bottomTrailingRadius: feeBarRadius,
                                topTrailingRadius: feeBarRadius,
                                style: .continuous
                            )
                            .strokeBorder(FeeCheckLegend.potential, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
                            .frame(width: x(potential))
                        }
                    }
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                head(view.feeLegend)
                FeeCheckBar(top: top) { x in
                    Rectangle().fill(Color.inkTertiary).frame(width: x(view.fee))
                }
            }
        }
        .animation(.snappy, value: view.parts)
    }

    private func head(_ row: FeeCheckScreen.FeeLegend) -> some View {
        (Text(row.label).foregroundStyle(Color.inkSecondary)
            + Text(" ") + Text(row.value).bold().foregroundStyle(.primary))
            .font(.subheadline)
            .frame(maxWidth: .infinity, alignment: .leading)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private let feeBarRadius: CGFloat = 6

// One bar: what `fill` draws from the left, `x` turning dollars into its
// length on the shared scale, with rounded ends and nothing past them.
struct FeeCheckBar<Fill: View>: View {
    let top: Double
    @ViewBuilder let fill: (_ x: @escaping (Double) -> CGFloat) -> Fill

    var body: some View {
        GeometryReader { g in
            let width = g.size.width
            fill { dollars in width * min(max(dollars / top, 0), 1) }
                .clipShape(RoundedRectangle(cornerRadius: feeBarRadius, style: .continuous))
                .frame(width: width, alignment: .leading)
        }
        .frame(height: 16)
        .accessibilityHidden(true)
    }
}

// What covers the fee, side by side while they fit on one line, else one
// to a line, each wrapping in full.
struct FeeCheckLegend: View {
    // As tall as the text's capitals, sitting on its baseline.
    @ScaledMetric(relativeTo: .subheadline) private var swatchSize: CGFloat = 10
    let legend: [FeeCheckScreen.Legend]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline, spacing: 20) {
                ForEach(legend, id: \.self) { item in
                    entry(item).fixedSize()
                }
            }
            VStack(alignment: .leading, spacing: 6) {
                ForEach(legend, id: \.self) { item in
                    entry(item)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .font(.subheadline)
        .foregroundStyle(Color.inkSecondary)
    }

    private func entry(_ item: FeeCheckScreen.Legend) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            swatch(item.kind)
            Text(item.label) + Text(" ") + Text(item.value).bold().foregroundStyle(.primary)
        }
    }
    @ViewBuilder private func swatch(_ kind: String) -> some View {
        if kind == "potential" {
            RoundedRectangle(cornerRadius: 2)
                .strokeBorder(Self.potential, style: StrokeStyle(lineWidth: 1.2, dash: [2, 1.5]))
                .frame(width: swatchSize, height: swatchSize)
        } else {
            RoundedRectangle(cornerRadius: 2).fill(Self.color(kind))
                .frame(width: swatchSize, height: swatchSize)
        }
    }

    // Perks and extra earning in the card pages' colors (`--fee-perks`,
    // `--fee-earning` in site/public/pages.css); credits and points in the
    // app's own green and accent, which are close to the pages' ones.
    // Credits not yet marked: fainter than the parts, as "if you use them".
    static let potential = Color.positive.opacity(0.5)

    static func color(_ kind: String) -> Color {
        switch kind {
        case "credits": .positive
        case "points": .accentColor
        case "perks": themed(light: "#9a4fd6", dark: "#b977f0")
        default: themed(light: "#2f7fd8", dark: "#4f9cf0")
        }
    }

    private static func themed(light: String, dark: String) -> Color {
        let light = UIColor(Color(hex: light)), dark = UIColor(Color(hex: dark))
        return Color(UIColor { $0.userInterfaceStyle == .dark ? dark : light })
    }
}

// A choice of two or three, tried here and never saved: a segmented
// control while every choice fits its segment whole, else a list with a
// check beside the one picked, so no choice is cut short.
struct FeeChoice: View {
    let label: String
    let options: [FeeCheckScreen.Option]
    @Binding var selected: String

    var body: some View {
        ViewThatFits(in: .horizontal) {
            // Segments are equal: each as wide as the widest choice.
            HStack(spacing: 0) {
                ForEach(options) { _ in
                    ZStack {
                        ForEach(options) { Text($0.name).fixedSize() }
                    }
                    .padding(.horizontal, 6)
                }
            }
            .font(.subheadline.weight(.semibold))
            .hidden()
            .frame(maxWidth: .infinity)
            // The segmented control stands taller than the text that sizes
            // it; without this it covers the gaps around it, and a list row
            // cuts off its bottom edge.
            .padding(.vertical, 6)
            .overlay {
                Picker(label, selection: $selected) {
                    ForEach(options) { Text($0.name).tag($0.id) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(options.enumerated()), id: \.element.id) { at, option in
                    if at > 0 { Divider() }
                    Button {
                        selected = option.id
                    } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            // Its own font: in a section header the list would
                            // take the header's.
                            Text(option.name)
                                .font(.body.weight(option.id == selected ? .semibold : .regular))
                                .foregroundStyle(Color.primary)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .fixedSize(horizontal: false, vertical: true)
                            if option.id == selected {
                                Image(systemName: "checkmark")
                                    .foregroundStyle(.tint)
                            }
                        }
                        .padding(.vertical, 10)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(option.id == selected ? .isSelected : [])
                }
            }
        }
        .sensoryFeedback(.selection, trigger: selected)
    }
}

// "Fly Southwest?" (Rarely, A few trips, Often) or "How much do you
// spend?" (Less, Typical, More): the question with what the one picked
// means at its right ("$1,990 a month"), under it when they don't fit on
// one line, then the picker.
struct FeeCheckTap: View {
    let tap: FeeCheckScreen.Tap
    @Binding var selected: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    ask.fixedSize()
                    Spacer(minLength: 0)
                    meaning.fixedSize()
                }
                VStack(alignment: .leading, spacing: 2) {
                    ask.fixedSize(horizontal: false, vertical: true)
                    meaning.fixedSize(horizontal: false, vertical: true)
                }
            }
            .font(.subheadline)
            .accessibilityElement(children: .combine)
            FeeChoice(label: "\(tap.ask) \(tap.short)", options: tap.options, selected: $selected)
        }
        .padding(.vertical, 4)
    }

    private var ask: some View {
        Text(tap.ask).foregroundStyle(Color.inkSecondary)
    }

    private var meaning: some View {
        Text(tap.short).fontWeight(.semibold).foregroundStyle(.primary)
    }
}

// "Compared with": the person's cards or a no-fee 2% card, the first row
// of the section's tile.
struct FeeCheckAgainst: View {
    let against: FeeCheckScreen.Against
    @Binding var selected: String

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(against.label)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
            FeeChoice(label: against.label, options: against.options, selected: $selected)
        }
    }
}

// What covers it, a row a line: the line and both rates, and the dollars
// on the right (under it at the accessibility sizes, so no word is cut).
struct FeeCheckRows: View {
    @Environment(\.dynamicTypeSize) private var size
    let rows: FeeCheckScreen.Rows
    @Binding var expanded: Bool

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
        DisclosureGroup(isExpanded: $expanded) {
            ForEach(rows.items, id: \.self) { row in
                layout {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.label)
                            .font(.subheadline.weight(.semibold))
                        if !row.detail.isEmpty {
                            Text(row.detail)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .fixedSize(horizontal: false, vertical: true)
                    Text(row.value)
                        .font(.subheadline.weight(row.zero ? .regular : .semibold))
                        .foregroundStyle(row.zero ? Color.inkSecondary : Color.primary)
                        .fixedSize()
                }
                .accessibilityElement(children: .combine)
            }
        } label: {
            Text(rows.title)
                .font(.subheadline)
        }
    }
}

// Perks the card has that aren't counted, named: three at most, then "and
// 4 more". A tap puts the rest of them in its place, with "Show fewer" at
// the end of the list, spaced as the lines above it.
struct FeeCheckNotCounted: View {
    let title: String
    let shown: [String]
    let more: String?
    let fewer: String
    let rest: [String]
    @Binding var expanded: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.footnote)
                .foregroundStyle(Color.inkSecondary)
                .accessibilityAddTraits(.isHeader)
            lines(shown)
            if let more {
                if expanded {
                    lines(rest)
                    toggle(fewer, chevron: "chevron.up")
                } else {
                    toggle(more, chevron: "chevron.down")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 2)
    }

    private func toggle(_ label: String, chevron: String) -> some View {
        Button {
            withAnimation(.snappy) { expanded.toggle() }
        } label: {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(label)
                    .font(.subheadline.weight(.semibold))
                    .fixedSize(horizontal: false, vertical: true)
                Image(systemName: chevron)
                    .font(.footnote.weight(.semibold))
                    .accessibilityHidden(true)
            }
            .foregroundStyle(.tint)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func lines(_ lines: [String]) -> some View {
        ForEach(lines, id: \.self) {
            Text($0)
                .font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
