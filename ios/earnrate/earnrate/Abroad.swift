import Foundation
import Observation
import SwiftUI

// Whether answers, Card for here and store nudges rank for paying outside
// the U.S., remembered on this phone. With location allowed it follows the
// country Apple Maps gives for the places Card for here or store nudges
// find: on in another country, off back in the U.S. "I'm in the U.S."
// turns it off for the rest of that country's trip. Turned on by hand with
// no country found, it lasts 24 hours whatever lookups in the U.S. find, so
// a forgotten switch never keeps ranking for abroad at home. The country
// never leaves the phone:
// answers get only abroad or not, and store nudges the country too, for
// rental counters' coverage.
@Observable final class AbroadMode {
    static let shared = AbroadMode()

    private var stored: Bool
    // The country last found, as its ISO code, while it isn't the U.S.
    private(set) var country: String?
    // A hand-set "on" with no country found ends 24 hours after it was set.
    private(set) var until: Date?
    @ObservationIgnored private var declined: String?

    private static let onKey = "abroadOn"
    private static let countryKey = "abroadCountry"
    private static let declinedKey = "abroadDeclined"
    private static let untilKey = "abroadUntil"

    var on: Bool { stored && (until.map { Date.now < $0 } ?? true) }

    private init() {
        let defaults = UserDefaults.standard
        stored = defaults.bool(forKey: Self.onKey)
        country = defaults.string(forKey: Self.countryKey)
        declined = defaults.string(forKey: Self.declinedKey)
        until = defaults.object(forKey: Self.untilKey) as? Date
        if stored && !on {
            stored = false
            until = nil
            save()
        }
    }

    // "the United Kingdom": English names some countries with "the".
    private static let withThe: Set<String> = ["AE", "AX", "BQ", "BS", "CC", "CF", "CK", "DO", "FK", "FO", "GB", "GM", "HM", "IC", "KM", "KY", "MH", "MP", "MV", "NL", "PH", "PN", "PS", "SB", "TC", "TF", "UM", "VA", "VG", "VI"]

    var countryName: String? {
        guard let country, let name = Locale(identifier: "en_US").localizedString(forRegionCode: country) else { return nil }
        return Self.withThe.contains(country) ? "the \(name)" : name
    }

    // The country's flag, from its two letters.
    var flag: String? {
        guard let country, country.count == 2 else { return nil }
        let scalars = country.uppercased().unicodeScalars.compactMap { UnicodeScalar(127397 + $0.value) }
        return scalars.count == 2 ? String(String.UnicodeScalarView(scalars)) : nil
    }

    // The country most of these places are in, from the Apple Maps results
    // already in hand. True when that changed whether it's on, or the
    // country while on.
    @discardableResult
    func saw(_ places: [FoundPlace]) -> Bool {
        let counts = Dictionary(places.compactMap(\.region).map { ($0, 1) }, uniquingKeysWith: +)
        guard let code = counts.max(by: { $0.value < $1.value || ($0.value == $1.value && $0.key > $1.key) })?.key else {
            return false
        }
        return saw(region: code)
    }

    @discardableResult
    func saw(region code: String) -> Bool {
        let was = on
        let wasIn = country
        if code == "US" {
            // Set by hand, it holds for its 24 hours wherever the phone is.
            if on, until != nil { return false }
            stored = false
            country = nil
            declined = nil
        } else {
            if code != country { declined = nil }
            country = code
            if declined != code { stored = true }
        }
        until = nil
        save()
        // Another country abroad: rental coverage there can differ.
        let changed = on != was || (on && country != wasIn)
        if changed { AppModel.shared.updateNudges() }
        return changed
    }

    // The toggle on an answer, International travel's switch, or "I'm in
    // the U.S.".
    func set(_ next: Bool) {
        guard next != on else { return }
        stored = next
        declined = next ? nil : country
        until = next && country == nil ? Date.now.addingTimeInterval(Self.handSet) : nil
        save()
        AppModel.shared.updateNudges()
    }

    // Back in the foreground: a hand-set "on" past its 24 hours is over.
    func expire() {
        guard stored, !on else { return }
        stored = false
        until = nil
        save()
        AppModel.shared.updateNudges()
    }

    private static let handSet: TimeInterval = 24 * 60 * 60

    #if DEBUG
    // `-EarnrateOpen travel:there`: on in that country for this launch only,
    // never saved, so later launches start as they were. Held as a hand-set
    // "on" is, so the simulator's U.S. location doesn't turn it off.
    func pretend(country code: String) {
        stored = true
        country = code
        until = Date.now.addingTimeInterval(Self.handSet)
    }
    #endif

    // "Until 3:40 pm", or "Until 3:40 pm tomorrow": when a hand-set "on"
    // turns itself off. Nil once a country is found.
    func untilLine(_ text: AbroadText.Until) -> String? {
        guard let until, country == nil else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = Calendar.current.component(.minute, from: until) == 0 ? "h a" : "h:mm a"
        formatter.amSymbol = "am"
        formatter.pmSymbol = "pm"
        let template = Calendar.current.isDateInToday(until) ? text.today : text.tomorrow
        // A no-break space keeps "2:59 am" on one line.
        let time = formatter.string(from: until).replacingOccurrences(of: " ", with: "\u{00A0}")
        return template.replacingOccurrences(of: "{time}", with: time)
    }

    private func save() {
        let defaults = UserDefaults.standard
        defaults.set(stored, forKey: Self.onKey)
        defaults.set(country, forKey: Self.countryKey)
        defaults.set(declined, forKey: Self.declinedKey)
        defaults.set(until, forKey: Self.untilKey)
    }
}

// Above an answer or Card for here while it ranks for paying abroad: the
// flag and what it's assuming, a tap to the trip page, and one tap back.
struct AbroadBanner: View {
    @Environment(AppModel.self) private var model
    private var mode: AbroadMode { .shared }

    var body: some View {
        if mode.on, let text = model.home?.abroad {
            let line = mode.countryName.map { text.named.replacingOccurrences(of: "{country}", with: $0) } ?? text.plain
            // The line gets the banner's whole width and the way back sits
            // under it: squeezed beside the button, large text broke words.
            VStack(alignment: .bannerText, spacing: 8) {
                NavigationLink(value: Route.travel) {
                    HStack(spacing: 8) {
                        Group {
                            if let flag = mode.flag {
                                Text(flag)
                            } else {
                                Image(systemName: "globe")
                                    .foregroundStyle(.tint)
                            }
                        }
                        .font(.title3)
                        .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(line)
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Color.primary)
                            if let until = mode.untilLine(text.until) {
                                Text(until)
                                    .font(.caption)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                        }
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .alignmentGuide(.bannerText) { $0[.leading] }
                        Image(systemName: "chevron.forward")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(Color.inkTertiary)
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint(text.open)
                Button(text.back) { mode.set(false) }
                    .font(.footnote.weight(.semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
                    .fixedSize()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Color.surface.opacity(0.9), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }
}

private extension HorizontalAlignment {
    private enum BannerText: AlignmentID {
        static func defaultValue(in context: ViewDimensions) -> CGFloat { context[.leading] }
    }

    static let bannerText = HorizontalAlignment(BannerText.self)
}
