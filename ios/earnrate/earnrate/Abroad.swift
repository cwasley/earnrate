import Foundation
import Observation
import SwiftUI

// Whether answers, Card for here and store nudges rank for paying outside
// the U.S., remembered on this phone. With location allowed it follows the
// country Apple Maps gives for the places Card for here or store nudges
// find: on in another country, off back in the U.S. "I'm in the U.S."
// turns it off for the rest of that country's trip. Without location the
// toggle is the only way, and it stays as set. The country never leaves
// the phone: the engine gets only abroad or not.
@Observable final class AbroadMode {
    static let shared = AbroadMode()

    private(set) var on: Bool
    // The country last found, as its ISO code, while it isn't the U.S.
    private(set) var country: String?
    @ObservationIgnored private var declined: String?

    private static let onKey = "abroadOn"
    private static let countryKey = "abroadCountry"
    private static let declinedKey = "abroadDeclined"

    private init() {
        let defaults = UserDefaults.standard
        on = defaults.bool(forKey: Self.onKey)
        country = defaults.string(forKey: Self.countryKey)
        declined = defaults.string(forKey: Self.declinedKey)
    }

    // "the United Kingdom": English names some countries with "the".
    private static let withThe: Set<String> = ["AE", "BS", "CF", "DO", "FK", "GB", "GM", "KM", "KY", "MH", "MV", "NL", "PH", "SB", "TC", "VA", "VG", "VI"]

    var countryName: String? {
        guard let country, let name = Locale(identifier: "en_US").localizedString(forRegionCode: country) else { return nil }
        return Self.withThe.contains(country) ? "the \(name)" : name
    }

    // The country most of these places are in, from the Apple Maps results
    // already in hand. True when that changed whether it's on.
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
        if code == "US" {
            on = false
            country = nil
            declined = nil
        } else {
            if code != country { declined = nil }
            country = code
            if declined != code { on = true }
        }
        save()
        if on != was { AppModel.shared.updateNudges() }
        return on != was
    }

    // The toggle on an answer, or "I'm in the U.S.".
    func set(_ next: Bool) {
        guard next != on else { return }
        on = next
        declined = next ? nil : country
        save()
        AppModel.shared.updateNudges()
    }

    private func save() {
        let defaults = UserDefaults.standard
        defaults.set(on, forKey: Self.onKey)
        defaults.set(country, forKey: Self.countryKey)
        defaults.set(declined, forKey: Self.declinedKey)
    }
}

// Above an answer or Card for here while it ranks for paying abroad: what
// it's assuming, and one tap back.
struct AbroadBanner: View {
    @Environment(AppModel.self) private var model
    private var mode: AbroadMode { .shared }

    var body: some View {
        if mode.on, let text = model.home?.abroad {
            let line = mode.countryName.map { text.named.replacingOccurrences(of: "{country}", with: $0) } ?? text.plain
            VStack(alignment: .leading, spacing: 10) {
                Label {
                    Text(line)
                } icon: {
                    Image(systemName: "globe")
                }
                .font(.subheadline)
                .foregroundStyle(Color.primary)
                Button(text.back) { mode.set(false) }
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.capsule)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Color.surface.opacity(0.9), in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        }
    }
}
