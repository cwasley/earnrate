#if os(watchOS)
import SwiftUI
import WidgetKit

enum WatchStyle {
    // The phone's dark-mode accent; the Watch is always dark.
    static let accent = Color(red: 0xE8 / 255, green: 0xA8 / 255, blue: 0x77 / 255)
    // The chip on earnrate's drawing of a card (src/format/card-art.ts).
    static let chip = Color(watchHex: "#d9c08a")
}

extension Color {
    // "#1d3f7a" from the card data; the iPhone's Color(hex:) isn't in the
    // Watch's targets.
    init(watchHex hex: String) {
        let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
        let value = UInt64(digits, radix: 16) ?? 0x5c5650
        self.init(
            .sRGB,
            red: Double((value >> 16) & 0xff) / 255,
            green: Double((value >> 8) & 0xff) / 255,
            blue: Double(value & 0xff) / 255
        )
    }
}

// The card's plain swatch beside its name: earnrate's drawing of a card in
// the card's color with its chip, never the issuer's art. Nothing when the
// phone sent no color; a plain gray card while private, since the color
// tells which card it is.
struct CardSwatch: View {
    let color: String?
    var height: CGFloat = 11
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        if let color {
            let width = height * 86 / 54
            let hidden = redaction.contains(.privacy)
            RoundedRectangle(cornerRadius: height * 0.16)
                .fill(hidden ? Color.gray.opacity(0.4) : Color(watchHex: color))
                .overlay {
                    RoundedRectangle(cornerRadius: height * 0.16)
                        .strokeBorder(.white.opacity(0.22), lineWidth: 0.5)
                }
                .overlay(alignment: .leading) {
                    RoundedRectangle(cornerRadius: height * 0.06)
                        .fill(hidden ? Color.clear : WatchStyle.chip)
                        .frame(width: width * 0.16, height: height * 0.2)
                        .padding(.leading, width * 0.12)
                }
                .frame(width: width, height: height)
                .widgetAccentable(false)
                .accessibilityHidden(true)
        }
    }
}

// The rectangular complication: the chosen everyday purchase, its card
// beside its swatch, and the rate with how many conditions come with it
// (a tap opens them all). On a narrow face the rate is cut first, so a
// pick with conditions never reads as one without.
struct EverydayRectangle: View {
    let face: WatchFace
    let row: String?
    let label: String?
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            if let pick = face.row(row) {
                Text(pick.label)
                    .font(.headline)
                    .foregroundStyle(WatchStyle.accent)
                    .widgetAccentable()
                Group {
                    HStack(spacing: 4) {
                        CardSwatch(color: pick.color)
                        Text(pick.name)
                    }
                    HStack(spacing: 0) {
                        Text(pick.rate)
                        if let marker = Self.marker(pick) {
                            Text(marker)
                                .fixedSize()
                                .layoutPriority(1)
                        }
                    }
                    .foregroundStyle(.secondary)
                }
                .font(.footnote)
                .privacySensitive()
            } else {
                Text(label ?? "earnrate")
                    .font(.headline)
                    .foregroundStyle(WatchStyle.accent)
                    .widgetAccentable()
                Text(Self.message(face, chosen: row != nil))
                    .font(.footnote)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.75)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spoken(face, row: row, label: label, privately: redaction.contains(.privacy)))
    }

    static func marker(_ pick: WatchFace.Row) -> String? {
        WatchWords.conditions(pick.conditions.count).map { " · \($0)" }
    }

    // While private, a pick says only its purchase, as the list's rows do.
    static func spoken(_ face: WatchFace, row: String?, label: String?, privately: Bool) -> String {
        guard let pick = face.row(row) else { return "\(label ?? "earnrate"), \(message(face, chosen: row != nil))" }
        if privately { return pick.label }
        let conditions = WatchWords.conditions(pick.conditions.count).map { ", \($0)" } ?? ""
        return "\(pick.label), \(pick.name), \(pick.rate)\(conditions)"
    }

    // A chosen purchase with no pick today says so; the face's own message
    // otherwise.
    static func message(_ face: WatchFace, chosen: Bool) -> String {
        chosen && face.status == .picks ? "Check on iPhone" : face.message
    }
}

// The Smart Stack card: a kind of place near one, or Here's store, with its
// card beside its swatch and the rate with how many conditions come with it
// (a tap opens them all). While private it says only "Here" or the kind,
// never the store, card or rate. With no pick any more, the face's message.
struct StackCard: View {
    let face: WatchFace
    let place: WatchFace.Place?
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        let privately = redaction.contains(.privacy)
        VStack(alignment: .leading, spacing: 1) {
            if let place {
                Text(privately && place.here ? "Here" : place.label)
                    .font(.headline)
                    .foregroundStyle(WatchStyle.accent)
                    .widgetAccentable()
                Group {
                    HStack(spacing: 4) {
                        CardSwatch(color: place.color)
                        Text(place.name)
                    }
                    HStack(spacing: 0) {
                        Text(place.rate)
                        if let marker = Self.marker(place) {
                            Text(marker)
                                .fixedSize()
                                .layoutPriority(1)
                        }
                    }
                    .foregroundStyle(.secondary)
                }
                .font(.footnote)
                .privacySensitive()
            } else {
                Text("earnrate")
                    .font(.headline)
                    .foregroundStyle(WatchStyle.accent)
                    .widgetAccentable()
                Text(EverydayRectangle.message(face, chosen: true))
                    .font(.footnote)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.75)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Self.spoken(face, place: place, privately: privately))
    }

    static func marker(_ place: WatchFace.Place) -> String? {
        WatchWords.conditions(place.conditions.count).map { " · \($0)" }
    }

    static func spoken(_ face: WatchFace, place: WatchFace.Place?, privately: Bool) -> String {
        guard let place else { return "earnrate, \(EverydayRectangle.message(face, chosen: true))" }
        if privately { return place.here ? "Here" : place.label }
        let conditions = WatchWords.conditions(place.conditions.count).map { ", \($0)" } ?? ""
        return "\(place.label), \(place.name), \(place.rate)\(conditions)"
    }
}

// The circular complication: the chosen purchase's symbol, which opens its
// row. No card or rate, so it never needs hiding.
struct EverydaySymbol: View {
    let row: String?
    let label: String?

    var body: some View {
        ZStack {
            AccessoryWidgetBackground()
            Image(systemName: Self.symbol(row))
                .font(.title3.weight(.semibold))
                .widgetAccentable()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label ?? "earnrate")
    }

    static func symbol(_ row: String?) -> String {
        switch row {
        case "category:grocery.supermarket": "cart"
        case "category:dining": "fork.knife"
        case "category:gas": "fuelpump"
        case "merchant:amazon": "shippingbox"
        case "merchant:costco": "storefront"
        case "category:travel.flights": "airplane"
        case "category:travel.hotels": "bed.double"
        case "merchant:netflix": "play.tv"
        case "category:drugstore": "cross.case"
        case "abroad": "globe"
        default: "creditcard"
        }
    }
}

// The bonus complication: confirmed progress on the first tracked bonus as a
// ring, the amount alone when the spend it needs isn't known, and no
// progress at all when none is tracked.
struct BonusRing: View {
    let bonus: WatchFace.Bonus?
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        // While private, a tracked bonus draws as none does: its progress
        // and amount tell which one it is.
        if redaction.contains(.privacy) {
            gift
        } else if let bonus, let fraction = bonus.fraction {
            Gauge(value: min(max(fraction, 0), 1)) {
                Text("Bonus")
            } currentValueLabel: {
                if fraction >= 1 {
                    Image(systemName: "checkmark")
                } else {
                    Text(Self.percent(fraction))
                }
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .tint(WatchStyle.accent)
            .widgetAccentable()
            .privacySensitive()
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Self.spoken(bonus))
        } else if let bonus {
            ZStack {
                AccessoryWidgetBackground()
                VStack(spacing: 0) {
                    Text(bonus.figure)
                        .font(.headline)
                    if let of = bonus.of {
                        Text(of)
                            .font(.caption2)
                    }
                }
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .padding(4)
                .privacySensitive()
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Self.spoken(bonus))
        } else {
            gift
        }
    }

    private var gift: some View {
        ZStack {
            AccessoryWidgetBackground()
            Image(systemName: "gift")
                .font(.title3)
                .widgetAccentable()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Bonus")
    }

    static func percent(_ fraction: Double) -> String {
        WatchWords.percent(fraction)
    }

    static func spoken(_ bonus: WatchFace.Bonus) -> String {
        ([bonus.name, [bonus.figure, bonus.of].compactMap { $0 }.joined(separator: " ")] + [bonus.days].compactMap { $0 })
            .joined(separator: ", ")
    }
}
#endif
