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
    // A cruise; a trip saved before cruises decodes with none.
    var cruise: Cruise?

    // `country` is the first place abroad it sails from or stops in, or
    // "US"; `line` nil is a line earnrate doesn't list.
    struct Cruise: Codable, Equatable {
        var line: String?
        var from: String
        var ports: [String]
        // Nights on land where it sails from, before and after; a cruise
        // saved before 1.8 decodes with none.
        var nightsBefore: Int?
        var nightsAfter: Int?

        var places: [String] {
            var seen: [String] = []
            for code in (from == "US" ? [] : [from]) + ports where !seen.contains(code) {
                seen.append(code)
            }
            return seen
        }

        // Stops in the U.S. and abroad: abroad mode goes by where the
        // phone is, not the cruise's days.
        var mixed: Bool { places.contains("US") && places.contains { $0 != "US" } }

        var fields: [String: Any] {
            var fields: [String: Any] = ["line": line ?? NSNull(), "from": from, "ports": ports]
            if let nightsBefore, nightsBefore > 0 { fields["nightsBefore"] = nightsBefore }
            if let nightsAfter, nightsAfter > 0 { fields["nightsAfter"] = nightsAfter }
            return fields
        }
    }

    var abroad: Bool { country != "US" && cruise?.mixed != true }
    // The trip as abroad mode remembers it: new dates are a new trip.
    var key: String { "\(country)-\(from)" }

    var fields: [String: Any] {
        var fields: [String: Any] = ["country": country, "from": from, "to": to, "remind": remind]
        if let cruise { fields["cruise"] = cruise.fields }
        return fields
    }

    // What the trip page is worked out from.
    var cacheKey: String {
        let cruise = cruise.map { "\($0.line ?? "") \($0.from) \($0.ports.joined(separator: ",")) \($0.nightsBefore ?? 0) \($0.nightsAfter ?? 0)" } ?? ""
        return "\(country) \(from) \(to) \(remind) \(cruise)"
    }

    func now(_ today: String = Day.text(.now)) -> Bool {
        from <= today && today <= to
            && Day.date(from).map(Day.text) == from
            && Day.date(to).map(Day.text) == to
    }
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
    // reminder, `:cruise=royal-caribbean/US/BS+MX` for a cruise, `-` as the
    // line for another, `/3/2` after the ports for nights on land before and
    // after): that trip for this launch only, for screenshots.
    func pretend(_ spec: String) {
        let parts = spec.split(separator: ":").map(String.init)
        guard parts.count >= 3 else { return }
        let cruise = parts.first { $0.hasPrefix("cruise=") }.flatMap { part -> SavedTrip.Cruise? in
            let bits = part.dropFirst("cruise=".count).split(separator: "/").map(String.init)
            guard bits.count >= 3 else { return nil }
            return SavedTrip.Cruise(
                line: bits[0] == "-" ? nil : bits[0], from: bits[1], ports: bits[2].split(separator: "+").map(String.init),
                nightsBefore: bits.count > 3 ? Int(bits[3]) : nil, nightsAfter: bits.count > 4 ? Int(bits[4]) : nil
            )
        }
        trip = SavedTrip(country: parts[0], from: parts[1], to: parts[2], remind: parts.contains("remind"), cruise: cruise)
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
    @Environment(\.dynamicTypeSize) private var size
    let sheet: Trip.Sheet
    let saved: SavedTrip?
    // With none saved: the U.S. for a trip from the page's U.S. way.
    let start: String?

    // Filled here, never after the sheet shows: a compact date picker
    // whose date or range changes before it first draws can show it as
    // "12/22/26" beside the other's "Dec 15, 2026".
    @State private var country: String?
    @State private var leave: Date
    @State private var back: Date
    @State private var remind: Bool
    @State private var denied = false
    @State private var removing = false
    @State private var all = false
    @State private var cruise: Bool
    // The line's merchant id; `lineSet` with none is Another line.
    @State private var line: String?
    @State private var lineSet: Bool
    @State private var sails: String
    @State private var ports: [String]
    // Nights on land where it sails from, only when that's abroad.
    @State private var before: Int
    @State private var after: Int
    @State private var allFrom = false
    @State private var allPorts = false
    @State private var pickingLine = false
    // Each picked day closes its calendar: SwiftUI can't close a compact
    // picker's calendar, so a new identity draws the picker afresh.
    @State private var picked = [0, 0]

    init(sheet: Trip.Sheet, saved: SavedTrip?, start: String?) {
        self.sheet = sheet
        self.saved = saved
        self.start = start
        let today = Calendar.current.startOfDay(for: .now)
        if let saved {
            let leave = Day.date(saved.from) ?? today
            _country = State(initialValue: saved.country)
            _leave = State(initialValue: leave)
            _back = State(initialValue: Day.date(saved.to) ?? leave)
            _remind = State(initialValue: saved.remind)
            _cruise = State(initialValue: saved.cruise != nil)
            _line = State(initialValue: saved.cruise?.line)
            _lineSet = State(initialValue: saved.cruise != nil)
            _sails = State(initialValue: saved.cruise?.from ?? "US")
            _ports = State(initialValue: saved.cruise?.ports ?? [])
            _before = State(initialValue: saved.cruise?.nightsBefore ?? 0)
            _after = State(initialValue: saved.cruise?.nightsAfter ?? 0)
        } else {
            let leave = Calendar.current.date(byAdding: .day, value: 1, to: today) ?? today
            _country = State(initialValue: start)
            _leave = State(initialValue: leave)
            _back = State(initialValue: Calendar.current.date(byAdding: .day, value: 7, to: leave) ?? leave)
            _remind = State(initialValue: false)
            _cruise = State(initialValue: false)
            _line = State(initialValue: nil)
            _lineSet = State(initialValue: false)
            _sails = State(initialValue: "US")
            _ports = State(initialValue: [])
            _before = State(initialValue: 0)
            _after = State(initialValue: 0)
        }
    }

    private var today: Date { Calendar.current.startOfDay(for: .now) }
    // A trip under way keeps the day it left.
    private var earliest: Date { min(today, saved.flatMap { Day.date($0.from) } ?? today) }
    // The reminder comes the morning before the trip leaves, so a trip
    // leaving today or already under way has none to offer.
    private var canRemind: Bool { leave > today }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle(isOn: Binding(get: { cruise }, set: { setCruise($0) }).animation(.snappy)) {
                        HStack(spacing: 10) {
                            if !size.isAccessibilitySize {
                                FeatureBadge(feature: .cruise)
                            }
                            VStack(alignment: .leading, spacing: 2) {
                                Text(sheet.cruise.label)
                                Text(sheet.cruise.line)
                                    .font(.footnote)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                            .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    if cruise {
                        Button { pickingLine = true } label: {
                            LabeledContent(sheet.cruise.lineTitle) {
                                HStack(spacing: 6) {
                                    if let name = lineName {
                                        Text(name)
                                            .multilineTextAlignment(.trailing)
                                    }
                                    RowChevron()
                                }
                            }
                            .foregroundStyle(Color.primary)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .surfaceRows()

                if cruise {
                    Section {
                        FlowLayout(spacing: 8) {
                            ForEach(fromChips) { c in
                                chip(c.flag, c.name, picked: sails == c.code) { sails = c.code }
                            }
                            chip(nil, sheet.more, picked: false) { allFrom = true }
                        }
                        .padding(.vertical, 4)
                    } header: {
                        Text(sheet.cruise.from).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: true)

                    if sails != "US" {
                        nightsSection(sheet.cruise.nightsFirst, $before, other: after)
                        nightsSection(sheet.cruise.nightsAfter, $after, other: before)
                    }

                    Section {
                        FlowLayout(spacing: 8) {
                            ForEach(portChips) { c in
                                chip(c.flag, c.name, picked: ports.contains(c.code)) { togglePort(c.code) }
                            }
                            chip(nil, sheet.more, picked: false) { allPorts = true }
                        }
                        .padding(.vertical, 4)
                    } header: {
                        HStack(alignment: .firstTextBaseline) {
                            Text(sheet.cruise.ports)
                            Spacer(minLength: 8)
                            Text(sheet.cruise.portsNote)
                                .textCase(nil)
                        }
                        .foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: true)
                } else {
                    Section {
                        FlowLayout(spacing: 8) {
                            ForEach(chips) { c in
                                chip(c.flag, c.name, picked: country == c.code) { country = c.code }
                            }
                            chip(nil, sheet.more, picked: false) { all = true }
                        }
                        .padding(.vertical, 4)
                    } header: {
                        Text(sheet.where).foregroundStyle(Color.inkSecondary)
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: true)
                }

                Section {
                    // Flying out first, the trip starts when you fly.
                    dateRow(cruise && !(sails != "US" && before > 0) ? sheet.cruise.leave : sheet.leave, $leave, from: earliest, row: 0)
                    dateRow(sheet.back, $back, from: leave, row: 1)
                } header: {
                    Text(sheet.when).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true)

                Section {
                    if canRemind {
                        Toggle(isOn: Binding(get: { remind }, set: { setRemind($0) })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(sheet.remind)
                                Text(sheet.remindLine)
                                    .font(.footnote)
                                    .foregroundStyle(Color.inkSecondary)
                            }
                        }
                    }
                    if denied && canRemind {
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
                .surfaceRows()

                if saved != nil {
                    Section {
                        // Asked from the button itself, so the question sits
                        // by it and leaves the dates above in view.
                        Button(sheet.remove, role: .destructive) { removing = true }
                            .confirmationDialog(sheet.removeAsk, isPresented: $removing, titleVisibility: .visible) {
                                Button(sheet.remove, role: .destructive) {
                                    model.setTrip(nil)
                                    dismiss()
                                }
                            }
                    }
                    .surfaceRows()
                    .gapOnPixel(headed: false)
                }
            }
            .canvasList()
            .navigationTitle(sheet.title)
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(isPresented: $all) {
                TripCountryList(places: sheet.all, title: sheet.moreTitle, find: sheet.find, isPicked: { $0 == country }, pick: { country = $0 }) { all = false }
            }
            .navigationDestination(isPresented: $allFrom) {
                TripCountryList(places: sheet.cruise.portAll, title: sheet.cruise.from, find: sheet.find, isPicked: { $0 == sails }, pick: { sails = $0 }) { allFrom = false }
            }
            .navigationDestination(isPresented: $allPorts) {
                TripCountryList(places: sheet.cruise.portAll, title: sheet.cruise.ports, find: sheet.find, isPicked: { ports.contains($0) }, pick: { code in
                    if !ports.contains(code) { ports.append(code) }
                }) { allPorts = false }
            }
            .navigationDestination(isPresented: $pickingLine) {
                CruiseLineList(sheet: sheet.cruise, picked: lineSet ? .some(line) : nil) { picked in
                    line = picked
                    lineSet = true
                    pickingLine = false
                }
            }
            .toolbar {
                SheetClose { dismiss() }
            }
            .sheetBar {
                Button(sheet.done) { done() }
                    .buttonStyle(SheetButtonStyle())
                    .disabled(cruise ? ports.isEmpty : country == nil)
            }
        }
        .onChange(of: leave) {
            // Back follows a Leave moved past it, so the dates are never the
            // wrong way round.
            if back < leave { back = leave }
            fitNights()
        }
        .onChange(of: back) { fitNights() }
        .sensoryFeedback(.selection, trigger: country)
        .sensoryFeedback(.selection, trigger: ports)
        .sensoryFeedback(.selection, trigger: sails)
        .onAppear {
            #if DEBUG
            if model.screenshotDetail == "dates-line" { pickingLine = true }
            #endif
        }
    }

    // Nights the trip's dates have, less one night on the ship.
    private var room: Int {
        max(0, (Calendar.current.dateComponents([.day], from: leave, to: max(back, leave)).day ?? 0) - 1)
    }

    // Dates moved closer together take the nights on land down with them,
    // after first.
    private func fitNights() {
        if before + after > room { after = max(0, room - before) }
        if before > room { before = room }
    }

    // None, 1, 2, 3 and 4+, the tap rows the trip's other choices use; 4+
    // adds a stepper for the exact number. A number the dates can't hold is
    // off.
    private func nightsSection(_ title: String, _ nights: Binding<Int>, other: Int) -> some View {
        let most = max(0, room - other)
        return Section {
            FlowLayout(spacing: 8) {
                ForEach(0..<4) { n in
                    chip(nil, n == 0 ? sheet.cruise.nightsNone : "\(n)", picked: nights.wrappedValue == n) { nights.wrappedValue = n }
                        .disabled(n > most)
                        .opacity(n > most ? 0.4 : 1)
                }
                chip(nil, sheet.cruise.nightsMore, picked: nights.wrappedValue >= 4) { nights.wrappedValue = max(nights.wrappedValue, 4) }
                    .disabled(most < 4)
                    .opacity(most < 4 ? 0.4 : 1)
            }
            .padding(.vertical, 4)
            if nights.wrappedValue >= 4 {
                Stepper(value: nights, in: 4...max(4, most)) {
                    Text("\(nights.wrappedValue)")
                        .monospacedDigit()
                }
                .accessibilityLabel(title)
                .accessibilityValue("\(nights.wrappedValue)")
            }
        } header: {
            Text(title).foregroundStyle(Color.inkSecondary)
        }
        .surfaceRows()
        .gapOnPixel(headed: true)
        .sensoryFeedback(.selection, trigger: nights.wrappedValue)
    }

    private var lineName: String? {
        guard lineSet else { return nil }
        guard let line else { return sheet.cruise.another }
        return sheet.cruise.lines.first { $0.id == line }?.name ?? sheet.cruise.another
    }

    // The common places to sail from, and one picked from More.
    private var fromChips: [Trip.Country] {
        var list = sheet.cruise.fromCommon
        if !list.contains(where: { $0.code == sails }), let picked = sheet.cruise.portAll.first(where: { $0.code == sails }) {
            list.append(picked)
        }
        return list
    }

    // The common port countries, and each one picked from More.
    private var portChips: [Trip.Country] {
        var list = sheet.cruise.portCommon
        for code in ports where !list.contains(where: { $0.code == code }) {
            if let picked = sheet.cruise.portAll.first(where: { $0.code == code }) { list.append(picked) }
        }
        return list
    }

    private func togglePort(_ code: String) {
        if let at = ports.firstIndex(of: code) { ports.remove(at: at) } else { ports.append(code) }
    }

    // On, a trip already headed abroad starts as a cruise stopping there.
    // Off, a cruise's U.S. territory isn't a trip's place: it's unpicked.
    private func setCruise(_ on: Bool) {
        cruise = on
        if on, ports.isEmpty, let country, country != "US", sheet.cruise.portAll.contains(where: { $0.code == country }) {
            ports = [country]
        }
        if !on, let country, !(sheet.common + sheet.all).contains(where: { $0.code == country }) {
            self.country = nil
        }
    }

    // A date as the system's compact picker shows it, drawn here: the
    // picker itself, now and then, settles on "12/22/26" as the sheet first
    // lays out, beside the other date's "Dec 15, 2026". The real picker sits
    // under the drawn one, which lets its taps through, and opens the
    // calendar.
    private func dateRow(_ label: String, _ date: Binding<Date>, from: Date, row: Int) -> some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout(spacing: 8))
        return layout {
            // VoiceOver reads the picker, which carries the label.
            Text(label).accessibilityHidden(true)
            if !size.isAccessibilitySize { Spacer(minLength: 8) }
            ZStack {
                DatePicker(label, selection: Binding(get: { date.wrappedValue }, set: { day in
                    let changed = !Calendar.current.isDate(day, inSameDayAs: date.wrappedValue)
                    date.wrappedValue = day
                    if changed { picked[row] += 1 }
                }), in: from..., displayedComponents: .date)
                    .labelsHidden()
                    .fixedSize()
                    .id(picked[row])
                    // Faint enough not to show past the drawn capsule's
                    // edges; UIKit ignores taps at 0.01 and below.
                    .opacity(0.02)
                Text(date.wrappedValue.formatted(date: .abbreviated, time: .omitted))
                    // One line beside its label; wrapped between words only
                    // at the accessibility sizes, where it has a line of its own.
                    .fixedSize(horizontal: !size.isAccessibilitySize, vertical: true)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(.fill.tertiary, in: Capsule())
                    .background(Color.surface, in: Capsule())
                    .allowsHitTesting(false)
                    .accessibilityHidden(true)
            }
        }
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
        fitNights()
        let from = Day.text(leave)
        let to = Day.text(max(back, leave))
        let remind = remind && canRemind
        if cruise {
            guard !ports.isEmpty else { return }
            let abroad = sails != "US"
            let saved = SavedTrip.Cruise(
                line: line, from: sails, ports: ports,
                nightsBefore: abroad && before > 0 ? before : nil, nightsAfter: abroad && after > 0 ? after : nil
            )
            let place = saved.places.first { $0 != "US" } ?? "US"
            model.setTrip(SavedTrip(country: place, from: from, to: to, remind: remind, cruise: saved))
        } else {
            guard let country else { return }
            model.setTrip(SavedTrip(country: country, from: from, to: to, remind: remind))
        }
        dismiss()
    }
}

// Every place behind More, by name, with a search field over them; a tap
// picks one and goes back.
private struct TripCountryList: View {
    let places: [Trip.Country]
    let title: String
    let find: String
    let isPicked: (String) -> Bool
    let pick: (String) -> Void
    let close: () -> Void
    @State private var query = ""

    private var shown: [Trip.Country] {
        let q = Self.plain(query)
        return q.isEmpty ? places : places.filter { c in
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

    // Typed fast, the list can still draw a row for older text where the
    // new text's row goes ("ja" drew Azerbaijan where "japan" puts Japan), so
    // a tap counts for the place the current text shows: the tapped one if
    // it's still listed, or the one place left. Any other tap waits for the
    // list to catch up.
    private func pick(_ tapped: Trip.Country) {
        let now = shown
        guard let place = now.contains(tapped) ? tapped : now.count == 1 ? now.first : nil else { return }
        pick(place.code)
        close()
    }

    var body: some View {
        List(shown) { c in
            Button {
                pick(c)
            } label: {
                HStack(spacing: 10) {
                    Text(c.flag).accessibilityHidden(true)
                    Text(c.name)
                        .foregroundStyle(Color.primary)
                    Spacer(minLength: 0)
                    if isPicked(c.code) {
                        Image(systemName: "checkmark")
                            .foregroundStyle(.tint)
                            .accessibilityHidden(true)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(isPicked(c.code) ? [.isSelected] : [])
            .surfaceRows()
        }
        .canvasList()
        .overlay {
            if shown.isEmpty { ContentUnavailableView.search(text: query) }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .searchHintColor(find)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: find)
        .autocorrectionDisabled()
    }
}

// Every cruise line earnrate lists, by name, with a search field, and
// Another line last for one it doesn't; a tap picks one and goes back.
private struct CruiseLineList: View {
    let sheet: Trip.CruiseSheet
    // `.some(nil)` is Another line; nil is none picked yet.
    let picked: String??
    let pick: (String?) -> Void
    @State private var query = ""

    private var shown: [Trip.CruiseSheet.Line] {
        let q = query.trimmingCharacters(in: .whitespaces)
        return q.isEmpty ? sheet.lines : sheet.lines.filter { $0.name.localizedStandardContains(q) }
    }

    var body: some View {
        List {
            ForEach(shown) { l in
                row(l.name, on: picked == .some(l.id)) { pick(l.id) }
            }
            row(sheet.another, on: picked == .some(nil)) { pick(nil) }
        }
        .canvasList()
        .navigationTitle(sheet.lineTitle)
        .navigationBarTitleDisplayMode(.inline)
        .searchHintColor(sheet.findLine)
        .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: sheet.findLine)
        .autocorrectionDisabled()
    }

    private func row(_ name: String, on: Bool, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 10) {
                Text(name)
                    .foregroundStyle(Color.primary)
                Spacer(minLength: 0)
                if on {
                    Image(systemName: "checkmark")
                        .foregroundStyle(.tint)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? [.isSelected] : [])
        .surfaceRows()
    }
}
