import Foundation
import Observation
import SwiftUI
import UIKit

// The one trip saved on this phone: where, the days it leaves and is back,
// and whether to remind the morning before. A setting of this phone like
// abroad mode's, in UserDefaults: never in the wallet file or its iCloud
// copy, so a reinstall starts with none.
struct SavedTrip: Codable, Equatable {
    var country: String // ISO code; "US" for a trip in the U.S.
    var from: String // YYYY-MM-DD
    var to: String
    var remind: Bool

    var abroad: Bool { country != "US" }
    // The trip as abroad mode remembers it: new dates are a new trip.
    var key: String { "\(country)-\(from)" }

    var fields: [String: Any] { ["country": country, "from": from, "to": to, "remind": remind] }

    func now(_ today: String = Day.text(.now)) -> Bool { from <= today && today <= to }
}

@Observable final class TripStore {
    static let shared = TripStore()

    private(set) var trip: SavedTrip?
    private static let key = "savedTrip"

    // Never through `save` here: abroad mode's `followTrip` reads `shared`,
    // which is still being made, and that traps. `AppModel.start` runs
    // `followTrip` right after.
    private init() {
        let stored = UserDefaults.standard.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(SavedTrip.self, from: $0) }
        if let stored, stored.to < Day.text(.now) {
            UserDefaults.standard.removeObject(forKey: Self.key)
        } else {
            trip = stored
        }
    }

    // What the engine is given: the trip, or nothing.
    var field: Any { trip?.fields ?? NSNull() }

    func save(_ next: SavedTrip?) {
        let was = trip
        trip = next
        if let next {
            UserDefaults.standard.set(try? JSONEncoder().encode(next), forKey: Self.key)
        } else {
            UserDefaults.standard.removeObject(forKey: Self.key)
        }
        AbroadMode.shared.followTrip(was: was)
    }

    // The day after its back day a trip is over, and forgotten.
    func dropIfOver(_ today: String = Day.text(.now)) {
        guard let trip, trip.to < today else { return }
        save(nil)
    }

    #if DEBUG
    // `-EarnrateTrip JP:2027-03-12:2027-03-22` (`:remind` to add the
    // reminder): that trip for this launch only, for screenshots.
    func pretend(_ spec: String) {
        let parts = spec.split(separator: ":").map(String.init)
        guard parts.count >= 3 else { return }
        trip = SavedTrip(country: parts[0], from: parts[1], to: parts[2], remind: parts.contains("remind"))
    }
    #endif
}

// The trip line under the page's two ways: "Add dates" with none saved,
// else the flag, the place and its days, and Edit; either opens the sheet.
struct TripDatesRow: View {
    @Environment(\.dynamicTypeSize) private var size
    let trip: Trip
    let saved: Trip.Saved?
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            if let saved {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
                layout {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(saved.flag).accessibilityHidden(true)
                        Text(saved.line)
                            .foregroundStyle(Color.primary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if !size.isAccessibilitySize { Spacer(minLength: 8) }
                    Text(trip.edit)
                        .fontWeight(.semibold)
                        .foregroundStyle(.tint)
                        .fixedSize()
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            } else {
                HStack(spacing: 8) {
                    Text(trip.addDates)
                        .fontWeight(.semibold)
                        .foregroundStyle(.tint)
                    Spacer(minLength: 0)
                    RowChevron()
                }
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }
}

// "Trip dates", taps only: a place from the chips or the full list behind
// More, the system's date pickers for Leave and Back (Back can't come
// before Leave), the one reminder, and Remove trip once one is saved.
struct TripDatesSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    let sheet: Trip.Sheet
    let saved: SavedTrip?
    // With none saved: the U.S. for a trip from the page's U.S. way.
    let start: String?

    @State private var country: String?
    @State private var leave = Calendar.current.startOfDay(for: .now)
    @State private var back = Calendar.current.startOfDay(for: .now)
    @State private var remind = false
    @State private var denied = false
    @State private var removing = false
    @State private var all = false

    private var today: Date { Calendar.current.startOfDay(for: .now) }
    // A trip under way keeps the day it left.
    private var earliest: Date { min(today, saved.flatMap { Day.date($0.from) } ?? today) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    FlowLayout(spacing: 8) {
                        ForEach(chips) { c in
                            chip(c.flag, c.name, picked: country == c.code) { country = c.code }
                        }
                        chip(nil, sheet.more, picked: false) { all = true }
                    }
                    .padding(.vertical, 4)
                } header: {
                    Text(sheet.where)
                }

                Section {
                    DatePicker(sheet.leave, selection: $leave, in: earliest..., displayedComponents: .date)
                    DatePicker(sheet.back, selection: $back, in: leave..., displayedComponents: .date)
                } header: {
                    Text(sheet.when)
                }

                Section {
                    Toggle(isOn: Binding(get: { remind }, set: { setRemind($0) })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(sheet.remind)
                            Text(sheet.remindLine)
                                .font(.footnote)
                                .foregroundStyle(Color.inkSecondary)
                        }
                    }
                    if denied {
                        VStack(alignment: .leading, spacing: 6) {
                            Text(sheet.remindOff)
                                .font(.footnote)
                                .foregroundStyle(Color.caution)
                            Button(sheet.openSettings) {
                                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                            }
                            .font(.footnote.weight(.semibold))
                        }
                    }
                } footer: {
                    Text(sheet.kept)
                        .foregroundStyle(Color.inkSecondary)
                }

                if saved != nil {
                    Section {
                        Button(sheet.remove, role: .destructive) { removing = true }
                    }
                }
            }
            .navigationTitle(sheet.title)
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(isPresented: $all) {
                TripCountryList(sheet: sheet, picked: $country) { all = false }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(sheet.cancel) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(sheet.done) { done() }
                        .fontWeight(.semibold)
                        .disabled(country == nil)
                }
            }
            .confirmationDialog(sheet.removeAsk, isPresented: $removing, titleVisibility: .visible) {
                Button(sheet.remove, role: .destructive) {
                    model.setTrip(nil)
                    dismiss()
                }
            }
        }
        .onAppear(perform: fill)
        .onChange(of: leave) {
            // Back follows a Leave moved past it, so the dates are never the
            // wrong way round.
            if back < leave { back = leave }
        }
        .sensoryFeedback(.selection, trigger: country)
    }

    // The chips: the sheet's first places, and one picked from More.
    private var chips: [Trip.Country] {
        var list = sheet.common
        if let country, !list.contains(where: { $0.code == country }), let picked = sheet.all.first(where: { $0.code == country }) {
            list.append(picked)
        }
        return list
    }

    private func chip(_ flag: String?, _ name: String, picked: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 4) {
                if let flag { Text(flag).accessibilityHidden(true) }
                Text(name)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .font(.subheadline.weight(picked ? .semibold : .regular))
            .foregroundStyle(picked ? AnyShapeStyle(Color.onAccent) : AnyShapeStyle(Color.primary))
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .background(picked ? AnyShapeStyle(Color("AccentColor")) : AnyShapeStyle(.fill.tertiary), in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.borderless)
        .accessibilityAddTraits(picked ? [.isSelected] : [])
    }

    private func fill() {
        guard country == nil else { return }
        if let saved {
            country = saved.country
            leave = Day.date(saved.from) ?? today
            back = Day.date(saved.to) ?? leave
            remind = saved.remind
        } else {
            country = start
            leave = Calendar.current.date(byAdding: .day, value: 1, to: today) ?? today
            back = Calendar.current.date(byAdding: .day, value: 7, to: leave) ?? leave
        }
    }

    // On asks to allow notifications, as the app's other reminders do;
    // refused, it stays off and says where to turn them on.
    private func setRemind(_ on: Bool) {
        guard on else {
            remind = false
            return
        }
        Task {
            let allowed = await ReminderSchedule.allow()
            remind = allowed
            denied = !allowed
        }
    }

    private func done() {
        guard let country else { return }
        let trip = SavedTrip(country: country, from: Day.text(leave), to: Day.text(max(back, leave)), remind: remind)
        model.setTrip(trip)
        dismiss()
    }
}

// Every place behind More, by name, with a search field over them; a tap
// picks one and goes back.
private struct TripCountryList: View {
    let sheet: Trip.Sheet
    @Binding var picked: String?
    let close: () -> Void
    @State private var query = ""

    private var shown: [Trip.Country] {
        let q = Self.plain(query)
        return q.isEmpty ? sheet.all : sheet.all.filter { c in
            Self.names(c).contains { Self.plain($0).localizedStandardContains(q) }
        }
    }

    // Found by its listed name ("U.K."), its full English name ("United
    // Kingdom") or one of these, dots or none.
    private static let alsoCalled = ["GB": ["England", "Scotland", "Wales", "Britain", "Northern Ireland"]]
    private static let english = Locale(identifier: "en_US")

    private static func names(_ c: Trip.Country) -> [String] {
        [c.name] + [english.localizedString(forRegionCode: c.code)].compactMap { $0 } + (alsoCalled[c.code] ?? [])
    }

    private static func plain(_ text: String) -> String {
        text.replacingOccurrences(of: ".", with: "").trimmingCharacters(in: .whitespaces)
    }

    var body: some View {
        List(shown) { c in
            Button {
                picked = c.code
                close()
            } label: {
                HStack(spacing: 10) {
                    Text(c.flag).accessibilityHidden(true)
                    Text(c.name)
                        .foregroundStyle(Color.primary)
                    Spacer(minLength: 0)
                    if picked == c.code {
                        Image(systemName: "checkmark")
                            .foregroundStyle(.tint)
                            .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(picked == c.code ? [.isSelected] : [])
        }
        .overlay {
            if shown.isEmpty { ContentUnavailableView.search(text: query) }
        }
        .navigationTitle(sheet.moreTitle)
        .navigationBarTitleDisplayMode(.inline)
        .searchHintColor(sheet.find)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: sheet.find)
        .autocorrectionDisabled()
    }
}

// My wallet's To do row for a trip: a tap opens the trip page.
struct TripTodoRow: View {
    @Environment(\.dynamicTypeSize) private var size
    let trip: WalletHome.TripTodo

    var body: some View {
        RowLink(value: Route.travel) {
            // At accessibility sizes the flag outgrows a fixed column, so it
            // goes above the words, as other To do rows' art does.
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
                : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
            layout {
                Text(trip.flag)
                    .font(.title3)
                    .frame(width: size.isAccessibilitySize ? nil : 32)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(trip.title)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color.primary)
                    Group {
                        if let detail = trip.detail {
                            Text("\(Text(detail).foregroundStyle(Color.inkSecondary)) · \(Text(trip.when).foregroundStyle(Color.caution))")
                        } else {
                            Text(trip.when).foregroundStyle(Color.caution)
                        }
                    }
                    .font(.footnote)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
        }
    }
}
