import SwiftUI
import WidgetKit

// What the welcome-bonus widget draws, from the bonuses the app wrote:
// card art, spent of required, a bar, days left and the pace. Numbers and
// a bar, no sentences.
struct BonusWidgetView: View {
    let title: String
    let bonuses: [BonusSnapshot.Bonus]
    let empty: WidgetSnapshot.Empty?
    let family: WidgetFamily
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        if let first = bonuses.first {
            // A widget can't grow, and at the accessibility sizes a bonus's
            // figures and name overflow it: those stop at the largest
            // standard size.
            switch family {
            case .systemMedium: medium.dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            case .accessoryRectangular: lock(first).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            case .accessoryInline: inline(first)
            default: small(first).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
        } else {
            emptyView
        }
    }

    // "Sapphire Preferred · 72 days left", giving way a whole word of the
    // name at a time ("Sapphire… · 72 days left") rather than the system's
    // cut inside a word. Fixed children only (see WordFitName).
    private func inline(_ bonus: BonusSnapshot.Bonus) -> some View {
        let tail = " · \(bonus.days ?? bonus.progress)"
        let words = bonus.name.split(separator: " ").map(String.init)
        var lines = [bonus.name + tail]
        for n in stride(from: words.count - 1, through: 1, by: -1) {
            lines.append(words.prefix(n).joined(separator: " ") + "…" + tail)
        }
        lines = Array(lines.prefix(5)) + [bonus.days ?? bonus.progress]
        let slot = { (i: Int) in lines[min(i, lines.count - 1)] }
        return ViewThatFits(in: .horizontal) {
            Text(slot(0)).fixedSize(horizontal: true, vertical: false)
            Text(slot(1)).fixedSize(horizontal: true, vertical: false)
            Text(slot(2)).fixedSize(horizontal: true, vertical: false)
            Text(slot(3)).fixedSize(horizontal: true, vertical: false)
            Text(slot(4)).fixedSize(horizontal: true, vertical: false)
            Text(slot(5)).fixedSize(horizontal: true, vertical: false)
        }
    }

    // The soonest bonus, big: "$1,800" over "of $4,000".
    private func small(_ bonus: BonusSnapshot.Bonus) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 5) {
                CardDrawing(art: bonus.art)
                    .frame(width: 22, height: 14)
                WholeWords(bonus.name)
                    .font(.caption.weight(.semibold))
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel(bonus.fullName)
            }
            Spacer(minLength: 0)
            Text(bonus.figure)
                .font(.figure(bonus.of == nil ? .headline : .title2))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            if let of = bonus.of {
                Text(of)
                    .font(.figure(.caption, weight: .medium))
                    .foregroundStyle(Color.inkSecondary)
                    .lineLimit(1)
            }
            BonusBar(bonus: bonus)
                .padding(.vertical, 2)
            BonusFoot(bonus: bonus, stacked: !size.isAccessibilitySize)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
        .widgetURL(BonusLink.url(card: bonus.cardId))
    }

    // Up to two bonuses, soonest deadline first, each opening its card; a
    // lone bonus fills the space.
    private var medium: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(title)
                    .font(.subheadline.bold())
                Spacer(minLength: 4)
                Text("earnrate")
                    .font(.system(.caption2, design: .rounded, weight: .bold))
                    .foregroundStyle(Color("AccentColor"))
                    .accessibilityHidden(true)
            }
            TearLine()
            // The solo layout's name and figures fill the widget at the
            // largest sizes, so there the compact row is used.
            if bonuses.count == 1, let bonus = bonuses.first, size < .xxxLarge {
                Spacer(minLength: 0)
                BonusSolo(bonus: bonus)
            } else {
                ForEach(bonuses.prefix(size.isAccessibilitySize ? 1 : 2)) { bonus in
                    Link(destination: BonusLink.url(card: bonus.cardId)) {
                        BonusRow(bonus: bonus)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .widgetURL(bonuses.first.map { BonusLink.url(card: $0.cardId) })
    }

    // The soonest bonus beside the clock.
    private func lock(_ bonus: BonusSnapshot.Bonus) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            WordFitName([bonus.name])
                .font(.headline)
                .widgetAccentable()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(bonus.fullName)
            Gauge(value: bonus.fraction ?? 0) {
                EmptyView()
            }
            .gaugeStyle(.linearCapacity)
            .tint(.primary)
            .accessibilityHidden(true)
            if let days = bonus.days {
                ViewThatFits {
                    Text("\(bonus.progress) · \(days)")
                    VStack(alignment: .leading, spacing: 0) {
                        Text(bonus.progress)
                        Text(days)
                            .font(.figure(.footnote, weight: .regular))
                    }
                    Text("\(bonus.figure) · \(days)")
                    Text(bonus.progress)
                    Text(bonus.figure)
                }
                .font(.figure(.body, weight: .regular))
                .lineLimit(1)
            } else {
                ViewThatFits {
                    Text(bonus.progress)
                    Text(bonus.figure)
                }
                .font(.figure(.body, weight: .regular))
                .lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
        .widgetURL(BonusLink.url(card: bonus.cardId))
    }

    private var emptyView: some View {
        Group {
            switch family {
            case .accessoryInline:
                Text(empty?.short ?? "earnrate")
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 0) {
                    Text("earnrate")
                        .font(.headline)
                        .widgetAccentable()
                    if let empty {
                        Text(empty.short)
                            .font(.body)
                            .lineLimit(2)
                            .minimumScaleFactor(0.8)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                .accessibilityElement(children: .combine)
            default:
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        if family == .systemMedium {
                            Text(title)
                                .font(.subheadline.bold())
                            Spacer(minLength: 4)
                        }
                        Text("earnrate")
                            .font(.system(family == .systemMedium ? .caption2 : .headline, design: .rounded, weight: .bold))
                            .foregroundStyle(Color("AccentColor"))
                            .accessibilityHidden(true)
                    }
                    TearLine()
                    Spacer(minLength: 0)
                    Image(systemName: "gift")
                        .font(.title3)
                        .foregroundStyle(Color.inkSecondary)
                        .accessibilityHidden(true)
                    Text(empty?.text ?? "Open earnrate")
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                        .lineLimit(3)
                        .minimumScaleFactor(0.8)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            }
        }
        .widgetURL(AppLink.sheet.url)
    }
}

// One bonus in the medium widget: the card, days left, the bar, then spent
// of required and the pace. Each row is a Link, which tints words left in
// the default color, so every word here names its color.
private struct BonusRow: View {
    let bonus: BonusSnapshot.Bonus
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        HStack(alignment: .center, spacing: 10) {
            CardDrawing(art: bonus.art)
                .frame(width: 34)
            VStack(alignment: .leading, spacing: 3) {
                // The days go under the name at the accessibility sizes, so
                // the name keeps the width it needs.
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 1))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 6))
                layout {
                    WholeWords(bonus.name)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.primary)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityLabel(bonus.fullName)
                    if !size.isAccessibilitySize { Spacer(minLength: 4) }
                    if let days = bonus.days {
                        Text(days)
                            .font(.figure(.caption2, weight: .medium))
                            .foregroundStyle(Color.inkSecondary)
                            .fixedSize()
                    }
                }
                BonusBar(bonus: bonus)
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(bonus.progress)
                        .font(.figure(.caption, weight: .semibold))
                        .foregroundStyle(Color.primary)
                        .lineLimit(1)
                        .layoutPriority(1)
                    Spacer(minLength: 4)
                    if let pace = bonus.pace {
                        ViewThatFits(in: .horizontal) {
                            Text(pace.short)
                            Text(pace.verdict)
                        }
                        .font(.caption2.weight(.medium))
                        .foregroundStyle(pace.behind ? Color.caution : Color("AccentColor"))
                        .lineLimit(1)
                    } else if let posts = bonus.posts {
                        Text(posts)
                            .font(.caption2)
                            .foregroundStyle(Color.inkSecondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.85)
                    }
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// The medium widget's one bonus, big: the card, spent of required, the bar
// and the whole pace line.
private struct BonusSolo: View {
    let bonus: BonusSnapshot.Bonus

    var body: some View {
        HStack(alignment: .center, spacing: 14) {
            CardDrawing(art: bonus.art)
                .frame(width: 62)
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    WholeWords(bonus.name)
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityLabel(bonus.fullName)
                    Spacer(minLength: 4)
                    if let days = bonus.days {
                        Text(days)
                            .font(.figure(.caption, weight: .medium))
                            .foregroundStyle(Color.inkSecondary)
                            .fixedSize()
                    }
                }
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text(bonus.figure)
                        .font(.figure(bonus.of == nil ? .title2 : .title))
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                        .layoutPriority(1)
                    if let of = bonus.of {
                        Text(of)
                            .font(.figure(.subheadline, weight: .medium))
                            .foregroundStyle(Color.inkSecondary)
                            .lineLimit(1)
                    }
                }
                BonusBar(bonus: bonus)
                    .padding(.vertical, 1)
                if let pace = bonus.pace {
                    Text(pace.short)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(pace.behind ? Color.caution : Color("AccentColor"))
                        .lineLimit(1)
                        .minimumScaleFactor(0.8)
                } else if let posts = bonus.posts {
                    Text(posts)
                        .font(.footnote)
                        .foregroundStyle(Color.inkSecondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// Under the small widget's bar: days left and the pace, or when a met
// bonus posts.
private struct BonusFoot: View {
    let bonus: BonusSnapshot.Bonus
    let stacked: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            if let days = bonus.days {
                Text(days)
                    .font(.figure(.caption2, weight: .medium))
                    .foregroundStyle(Color.inkSecondary)
            }
            if stacked, let pace = bonus.pace {
                Text(pace.verdict)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(pace.behind ? Color.caution : Color("AccentColor"))
            }
            if let posts = bonus.posts {
                Text(posts)
                    .font(.caption2)
                    .foregroundStyle(Color.inkSecondary)
                    .lineLimit(2)
            }
        }
        .lineLimit(1)
    }
}

// Spent of required as a bar; the caution color when behind pace.
private struct BonusBar: View {
    let bonus: BonusSnapshot.Bonus

    var body: some View {
        GeometryReader { space in
            ZStack(alignment: .leading) {
                Capsule()
                    .fill(Color.inkSecondary.opacity(0.2))
                if let fraction = bonus.fraction, fraction > 0 {
                    Capsule()
                        .fill(bonus.pace?.behind == true ? Color.caution : Color("AccentColor"))
                        .frame(width: max(space.size.height, space.size.width * fraction))
                        .widgetAccentable()
                }
            }
        }
        .frame(height: 6)
        .accessibilityHidden(true)
    }
}
