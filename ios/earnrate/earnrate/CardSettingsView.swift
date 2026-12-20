import SwiftUI

// A saved card's settings: only what that card needs (picks, activations,
// credits, its anniversary, a welcome or spend bonus). Every control saves as
// it changes, through the engine's update rules. A to-do row opens it at the
// part it's about.
struct CardSettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let id: String
    let focus: SettingsFocus?
    var credit: String? = nil

    @State private var settings: CardSettings?
    @State private var failure: String?
    @State private var refusal: String?
    @State private var refused = 0
    @State private var removal: Removal?
    @State private var scrolled = false
    @State private var barWidth: CGFloat = 390
    @State private var savingCredits: Task<Void, Never>?
    @State private var tileRefusals = 0

    var body: some View {
        Group {
            if let settings {
                ScrollViewReader { proxy in
                    form(settings)
                        .environment(\.revealField, RevealField { id in
                            withAnimation { proxy.scrollTo(id, anchor: UnitPoint(x: 0.5, y: 0.25)) }
                        })
                        .onAppear {
                            guard let focus, !scrolled else { return }
                            scrolled = true
                            Task {
                                try? await Task.sleep(for: .milliseconds(350))
                                withAnimation {
                                    if let credit {
                                        // Its Credit details row, by the ForEach's id: a List
                                        // ignores an .id() set on a ForEach row.
                                        proxy.scrollTo(credit, anchor: .bottom)
                                    } else {
                                        proxy.scrollTo(focus, anchor: .center)
                                    }
                                }
                            }
                        }
                }
            } else if let failure {
                ContentUnavailableView(model.home?.failed.notHeld ?? "", systemImage: "wallet.pass", description: Text(failure).foregroundStyle(Color.inkSecondary))
            } else {
                ProgressView()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .canvasList()
        .navigationTitle(settings.map { NameFit.barTitle([$0.card.shortName], barWidth: barWidth) ?? $0.card.narrowName } ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { barWidth = $0 }
        .task(id: model.revision) {
            do {
                settings = try await model.cardSettings(id)
                failure = nil
            } catch {
                failure = error.localizedDescription
            }
        }
        .refusalAlert($refusal)
        .environment(\.refusedChanges, refused)
        .onChange(of: refusal) { old, new in if old != nil && new == nil { refused += 1 } }
    }

    private func anniversaryLabel(_ anniversary: CardSettings.Anniversary) -> some View {
        HStack(spacing: 6) {
            Text(anniversary.label)
            InfoButton(lines: [anniversary.why], label: anniversary.label)
        }
        .fixedSize()
    }

    private func anniversaryPicker(_ anniversary: CardSettings.Anniversary) -> some View {
        AnniversaryPicker(anniversary: anniversary, months: model.home?.months ?? []) { month, day in
            save(["anniversary": ["month": month, "day": day]])
        }
        // A long month's name would wrap inside its menu button.
        .fixedSize()
    }

    // Counted in `model.savingCredits` from the tap, so Back to the score
    // asks once it's saved.
    private func save(_ edit: [String: Any]) {
        model.savingCredits += 1
        Task {
            refusal = await model.edit(id, edit)
            model.savingCredits -= 1
        }
    }

    // A credit tile's save, one at a time: each reads the wallet the last one
    // wrote, and the tiles show taps before their saves land. `saved` hears
    // true when refused, or dropped: a tap queued behind a refused save was
    // made on tiles that save puts back, so it's dropped and the tiles show
    // what's saved. It hears in the same step as the refusal count, so no
    // tap lands on tiles still showing the refused answers.
    private func saveCredits(_ edit: [String: Any], saved: @escaping (Bool) -> Void) {
        let before = savingCredits
        let seen = tileRefusals
        model.savingCredits += 1
        savingCredits = Task {
            await before?.value
            var refused = tileRefusals != seen
            defer {
                saved(refused)
                model.savingCredits -= 1
            }
            guard !refused else { return }
            let message = await model.edit(id, edit)
            if message != nil {
                refusal = message
                tileRefusals += 1
                refused = true
            }
        }
    }

    private func remove(keep: Bool) {
        Task {
            refusal = await model.remove(id, keep: keep)
            if refusal == nil { model.showWalletAfterRemoving() }
        }
    }

    private func form(_ s: CardSettings) -> some View {
        Form {
            Section {
                RowLink(value: Route.card(s.card.id)) {
                    let layout = size.isAccessibilitySize
                        ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                        : AnyLayout(HStackLayout(spacing: 14))
                    layout {
                        CardArtView(art: s.card.art, width: 64)
                        VStack(alignment: .leading, spacing: 2) {
                            WholeWords(s.card.name, narrow: s.card.narrowName)
                                .font(.headline)
                            Text(s.card.fee)
                                .font(.subheadline)
                                .foregroundStyle(Color.inkSecondary)
                            if let note = s.note {
                                Text(note)
                                    .font(.footnote)
                                    .foregroundStyle(.tint)
                            }
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityHint(s.cardPage)
                }
            }
            .surfaceRows()

            if !s.picks.isEmpty {
                Section {
                    ForEach(s.picks) { group in
                        PickChips(group: group) { option in
                            save(["pick": ["choice": group.choice, "option": option]])
                        }
                    }
                }
                .surfaceRows()
                .id(SettingsFocus.picks)
            }

            if !s.activations.isEmpty {
                Section {
                    ActivationToggles(title: s.activationsTitle, rows: s.activations) { rule, on in
                        save(["activate": ["rule": rule, "on": on]])
                    }
                }
                .surfaceRows()
                .id(SettingsFocus.activations)
            }

            if let credits = s.credits {
                CreditsSection(credits: credits, opened: credit != nil, save: save, saveTiles: saveCredits)
                    .id(SettingsFocus.credits)
                    .surfaceRows()
                    .gapOnPixel(headed: true)
            }

            if let anniversary = s.anniversary {
                Section {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 6) {
                            anniversaryLabel(anniversary)
                            Spacer(minLength: 4)
                            anniversaryPicker(anniversary)
                        }
                        VStack(alignment: .leading, spacing: 4) {
                            anniversaryLabel(anniversary)
                            anniversaryPicker(anniversary)
                        }
                    }
                }
                .surfaceRows()
                .id(SettingsFocus.anniversary)
            }

            if let intro = s.intro {
                Section {
                    ForEach(intro.lines, id: \.self) {
                        Text($0)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    OpenedPicker(label: intro.label, opened: intro.opened) { date in
                        save(["opened": ["date": date, "tracking": s.bonus?.tracking ?? false]])
                    }
                } header: {
                    Text(intro.title).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true)
            }

            if let bonus = s.bonus {
                BonusSection(id: id, bonus: bonus, hasIntro: s.intro != nil, save: save)
                    .id(SettingsFocus.bonus)
                    .surfaceRows()
                    .gapOnPixel(headed: true)
            }

            if let milestone = s.milestone {
                Section {
                    ForEach(milestone.lines, id: \.self) {
                        Text($0)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    DollarField(label: milestone.label, value: milestone.spent) { dollars in
                        if let dollars { save(["milestoneSpent": dollars]) }
                    }
                } header: {
                    Text(milestone.title).foregroundStyle(Color.inkSecondary)
                }
                .surfaceRows()
                .gapOnPixel(headed: true)
            }

            Section {
                Button(s.remove, role: .destructive) {
                    Task {
                        do {
                            removal = try await model.removal(id)
                        } catch {
                            refusal = error.localizedDescription
                        }
                    }
                }
                .destructiveText()
                // On the button, so the question points at it.
                .confirmationDialog(removal?.title ?? "", isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }), titleVisibility: .visible) {
                    if let removal {
                        Button(removal.remove, role: .destructive) { remove(keep: false) }
                        if let keep = removal.keep {
                            Button(keep) { remove(keep: true) }
                        }
                    }
                }
            }
            .surfaceRows()
        }
    }
}

// The card's credits as tiles: a tap marks one used, another puts it back as
// it was; None marks the unanswered ones not used. Credit details hold what
// each pays and how much of it is used this period.
private struct CreditsSection: View {
    let credits: CardSettings.Credits
    var opened = false
    let save: ([String: Any]) -> Void
    let saveTiles: ([String: Any], @escaping (Bool) -> Void) -> Void
    @State private var taps = CreditMarkTaps()
    @State private var expanded: Bool?
    @State private var tapped = 0
    @State private var heights = CreditMarkTile.Heights()
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Section {
            let oneColumn = size >= .xxxLarge
            let columns = oneColumn
                ? [GridItem(.flexible())]
                : [GridItem(.adaptive(minimum: 140), spacing: 10)]
            // A new grid when the columns change: the same grid, changed while
            // open, left tiles where the old columns put them.
            LazyVGrid(columns: columns, spacing: 10) {
                ForEach(taps.shown(credits.tiles)) { tile in
                    CreditMarkTile(tile: tile, heights: heights) { tap(tile) }
                }
            }
            .id(oneColumn)
            .onChange(of: credits.tiles) { taps.arrived() }
            .onPreferenceChange(CreditMarkTile.TitleHeight.self) { heights.title = $0 }
            .onPreferenceChange(CreditMarkTile.FooterHeight.self) { heights.footer = $0 }
            .padding(.vertical, 6)
            if let enroll = credits.enroll {
                Label(enroll, systemImage: "info.circle")
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            DisclosureGroup(credits.detailsTitle, isExpanded: Binding(get: { expanded ?? opened }, set: { expanded = $0 })) {
                ForEach(credits.details) { detail in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(detail.name)
                            .font(.subheadline.weight(.semibold))
                        Text(detail.text)
                            .font(.footnote)
                            .foregroundStyle(Color.inkSecondary)
                        if let used = detail.used {
                            DollarField(label: used.label, value: used.value, row: detail.id) { dollars in
                                save(["creditUsed": ["id": detail.id, "dollars": dollars ?? 0]])
                            }
                        }
                        if let night = detail.night {
                            DollarField(label: night.label, value: night.value, placeholder: night.placeholder, row: detail.id) { dollars in
                                save(["nightValue": ["id": detail.id, "dollars": orNull(dollars)]])
                            }
                        }
                    }
                    .padding(.vertical, 4)
                }
            }
        } header: {
            // At the accessibility sizes All and None go under the title, which
            // beside them would break inside its words.
            Group {
                if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(credits.title).foregroundStyle(Color.inkSecondary)
                        HStack { allOrNone }
                    }
                } else {
                    HStack {
                        Text(credits.title).foregroundStyle(Color.inkSecondary)
                        Spacer()
                        allOrNone
                    }
                }
            }
            .font(.subheadline)
            .buttonStyle(.borderless)
        }
        .sensoryFeedback(.selection, trigger: tapped)
    }

    @ViewBuilder private var allOrNone: some View {
        Button(credits.all) {
            tapped += 1
            taps.all(taps.shown(credits.tiles))
            saving(["credits": "all"])
        }
        .accessibilityLabel("\(credits.title): \(credits.all)")
        Button(credits.none) {
            tapped += 1
            taps.none(taps.shown(credits.tiles))
            saving(["credits": "none"])
        }
        .accessibilityLabel("\(credits.title): \(credits.none)")
    }

    private func tap(_ tile: CardSettings.Credits.Tile) {
        tapped += 1
        saving(taps.tap(tile))
    }

    private func saving(_ edit: [String: Any]) {
        saveTiles(edit) { refused in taps.saved(refused: refused) }
    }
}

// A tap marks a credit used; another puts it back as it was before this
// screen marked it (not used, or unanswered), by the engine's tap rule.
// Taps show on the tiles at once, as the engine's rules will save them, and
// the saves follow: the answers shown ahead stay until every save has ended
// and the saved tiles arrive, and a refused save puts the tiles back.
// Tap, All and None take the tiles as shown. What each credit was before
// the screen marked it changes only once the save that changes it lands, so
// a refused or dropped tap never leaves a later tap the wrong answer to put
// back.
struct CreditMarkTaps {
    private var before: [String: String?] = [:]
    // `before` as each save still running will leave it, in tap order.
    private var queued: [[String: String?]] = []
    // Saves behind a refused one, dropped: their `queued` already went with it.
    private var dropping = 0
    private var ahead: [String: String?] = [:]
    private var saving = 0

    private var latest: [String: String?] { queued.last ?? before }

    func shown(_ tiles: [CreditMarks.Tile]) -> [CreditMarks.Tile] {
        guard !ahead.isEmpty else { return tiles }
        return tiles.map { tile in
            guard let answer = ahead[tile.id], answer != tile.answer else { return tile }
            // The engine's words for the answer, from a tile that has it.
            let state = tiles.first { $0.answer == answer }?.state ?? Self.stateWords[answer ?? ""] ?? ""
            return CreditMarks.Tile(id: tile.id, name: tile.name, worth: tile.worth, answer: answer, state: state, note: tile.note)
        }
    }

    // VoiceOver's words for an answer no tile has yet: the engine's
    // (`STATE_WORDS` and "Not answered" in ios/engine/entry.ts).
    static let stateWords = ["used": "Used", "skipped": "Not used", "": "Not answered"]

    mutating func tap(_ tile: CreditMarks.Tile) -> [String: Any] {
        var next = latest
        let was = next[tile.id] ?? nil
        if tile.answer == "used" { next[tile.id] = nil } else { next[tile.id] = tile.answer }
        queued.append(next)
        ahead[tile.id] = tile.answer == "used" ? was : "used"
        saving += 1
        return ["credit": ["tap": tile.id, "before": orNull(was)]]
    }

    mutating func all(_ tiles: [CreditMarks.Tile]) {
        var next = latest
        for tile in tiles where tile.answer != "used" { next[tile.id] = tile.answer }
        queued.append(next)
        for tile in tiles { ahead[tile.id] = "used" }
        saving += 1
    }

    // The unanswered ones not used; with none unanswered, all of them.
    mutating func none(_ tiles: [CreditMarks.Tile]) {
        queued.append([:])
        let open = tiles.filter { $0.answer == nil }
        for tile in open.isEmpty ? tiles : open { ahead[tile.id] = "skipped" }
        saving += 1
    }

    // Each save's end, in tap order. A refused one drops the taps queued
    // behind it, so their `before` goes with its own.
    mutating func saved(refused: Bool) {
        saving = max(0, saving - 1)
        if dropping > 0 {
            dropping -= 1
        } else if !queued.isEmpty {
            let next = queued.removeFirst()
            if refused {
                dropping = queued.count
                queued = []
            } else {
                before = next
            }
        }
        if refused { ahead = [:] }
    }

    // Tiles read from the wallet: once every save has ended, the saved ones.
    mutating func arrived() {
        if saving == 0 { ahead = [:] }
    }
}

// "Credits you use" in a held card's fee section, folded away: the same
// tiles as card settings, saved the same way, laid out by the card page's
// credit grid. Its summary says what's marked ("2 of 4 · $240/yr"). With
// `tap`, a card not held's "Credits you'd use": the tap goes there and
// nothing is saved.
struct CreditUseDisclosure: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let id: String
    let marks: CreditMarks
    @Binding var expanded: Bool
    var tap: ((CreditMarks.Tile) -> Void)?
    @State private var taps = CreditMarkTaps()
    @State private var heights = CreditMarkTile.Heights()
    @State private var tapped = 0
    @State private var refusal: String?
    @State private var saving: Task<Void, Never>?
    @State private var refusals = 0
    @ScaledMetric(relativeTo: .subheadline) private var labelWidth: CGFloat = 96
    @ScaledMetric(relativeTo: .title3) private var markWidth: CGFloat = 24

    var body: some View {
        let beside = size.isAccessibilitySize ? 0 : markWidth + 8
        let tiles = taps.shown(marks.tiles)
        DisclosureGroup(isExpanded: $expanded) {
            CreditGrid(items: tiles, words: tiles.map(\.name), font: .subheadline.weight(.semibold), tileWidth: labelWidth + beside + CreditMarkTile.inset * 2, reserve: beside + CreditMarkTile.inset * 2) { tile in
                CreditMarkTile(tile: tile, heights: heights) {
                    tapped += 1
                    if let tap {
                        tap(tile)
                        return
                    }
                    save(taps.tap(tile))
                }
            }
            .onChange(of: marks.tiles) { taps.arrived() }
            .onPreferenceChange(CreditMarkTile.TitleHeight.self) { heights.title = $0 }
            .onPreferenceChange(CreditMarkTile.FooterHeight.self) { heights.footer = $0 }
            if let enroll = marks.enroll {
                Label(enroll, systemImage: "info.circle")
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
        } label: {
            let layout = size.isAccessibilitySize
                ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 12))
            layout {
                Text(marks.title)
                if !size.isAccessibilitySize { Spacer(minLength: 0) }
                Text(marks.summary)
                    .foregroundStyle(Color.inkSecondary)
                    .multilineTextAlignment(size.isAccessibilitySize ? .leading : .trailing)
            }
            .accessibilityElement(children: .combine)
        }
        .font(.subheadline)
        .refusalAlert($refusal)
        .sensoryFeedback(.selection, trigger: tapped)
    }

    // One at a time: each reads the wallet the last one wrote. A tap queued
    // behind a refused save is dropped, as in card settings. Counted in
    // `model.savingCredits` from the tap, so Back to the score asks once
    // it's saved.
    private func save(_ edit: [String: Any]) {
        let before = saving
        let seen = refusals
        model.savingCredits += 1
        saving = Task {
            defer { model.savingCredits -= 1 }
            await before?.value
            guard refusals == seen else {
                taps.saved(refused: true)
                return
            }
            let message = await model.edit(id, edit)
            if message != nil {
                refusal = message
                refusals += 1
            }
            taps.saved(refused: message != nil)
        }
    }
}

// Every tile takes the tallest title and the tallest amount line in the grid,
// measured at their natural height, so titles, amounts and circles line up
// across tiles whatever wraps (two-line titles, larger Dynamic Type).
struct CreditMarkTile: View {
    static let inset: CGFloat = 12
    struct Heights: Equatable {
        var title: CGFloat = 0
        var footer: CGFloat = 0
    }

    struct TitleHeight: PreferenceKey {
        static let defaultValue: CGFloat = 0
        static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
            value = max(value, nextValue())
        }
    }

    struct FooterHeight: PreferenceKey {
        static let defaultValue: CGFloat = 0
        static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
            value = max(value, nextValue())
        }
    }

    let tile: CardSettings.Credits.Tile
    let heights: Heights
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var size

    private var used: Bool { tile.answer == "used" }
    private var skipped: Bool { tile.answer == "skipped" }

    // At the accessibility sizes the circle sits beside the amount, so the
    // title takes the tile's width and wraps between words.
    var body: some View {
        Button(action: action) {
            Group {
                if size.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 4) {
                        title
                        HStack(alignment: .top, spacing: 8) {
                            footer
                            Spacer(minLength: 0)
                            mark
                        }
                    }
                } else {
                    // No Spacer: its own spacing would take 8 points more
                    // from the title than the credit grid's `reserve` allows.
                    HStack(alignment: .top, spacing: 8) {
                        VStack(alignment: .leading, spacing: 4) {
                            title
                            footer
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        mark
                    }
                }
            }
            .padding(Self.inset)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(used ? AnyShapeStyle(Color.accentColor.opacity(0.14)) : AnyShapeStyle(.fill.quaternary))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .strokeBorder(used ? Color.accentColor : .clear, lineWidth: 1.5)
            )
            .opacity(skipped ? 0.6 : 1)
            .contentShape(RoundedRectangle(cornerRadius: 12))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tile.name)
        .accessibilityValue([tile.worth, tile.note, tile.state].compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(used ? [.isButton, .isSelected] : .isButton)
    }

    private var title: some View {
        WholeWords(tile.name)
            .font(.subheadline.weight(.semibold))
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
            .measured(TitleHeight.self)
            .frame(minHeight: heights.title, alignment: .topLeading)
    }

    private var footer: some View {
        VStack(alignment: .leading, spacing: 2) {
            if let worth = tile.worth {
                Text(worth)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            if let note = tile.note {
                Text(note)
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
            }
            if skipped {
                Text(tile.state)
                    .font(.caption)
                    .foregroundStyle(Color.inkSecondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .measured(FooterHeight.self)
        .frame(minHeight: heights.footer, alignment: .topLeading)
    }

    private var mark: some View {
        Image(systemName: used ? "checkmark.circle.fill" : "circle")
            .foregroundStyle(used ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
            .font(.title3)
    }
}

private extension View {
    func measured<K: PreferenceKey>(_ key: K.Type) -> some View where K.Value == CGFloat {
        background(GeometryReader { proxy in
            Color.clear.preference(key: key, value: proxy.size.height)
        })
    }
}

// The fee date or anniversary as a month and a day, always showing what's
// saved. Picking a month saves it at once, on the 1st until a day is picked;
// taking the month away takes the date away. There's no day without a month.
struct AnniversaryPicker: View {
    let anniversary: CardSettings.Anniversary
    let months: [String]
    let save: (Int, Int) -> Void

    private static let days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

    var body: some View {
        let month = anniversary.month
        let day = anniversary.day
        HStack {
            Picker("Month", selection: Binding(get: { month }, set: pick)) {
                if month == 0 || anniversary.clearable { Text("Month").tag(0) }
                ForEach(Array(months.enumerated()), id: \.offset) { i, name in
                    Text(name).tag(i + 1)
                }
            }
            Picker("Day", selection: Binding(get: { day }, set: { if $0 != day { save(month, $0) } })) {
                if day == 0 { Text("Day").tag(0) }
                if month > 0 {
                    ForEach(1...Self.days[month - 1], id: \.self) { d in
                        Text(String(d)).tag(d)
                    }
                }
            }
            .disabled(month == 0)
        }
        .pickerStyle(.menu)
        .labelsHidden()
        .accessibilityElement(children: .contain)
        .accessibilityLabel(anniversary.label)
    }

    private func pick(_ month: Int) {
        guard month != anniversary.month else { return }
        save(month, month == 0 ? 0 : min(max(anniversary.day, 1), Self.days[month - 1]))
    }
}

// An opening date, or none. With none, Add asks for the day; nothing is
// saved until one is picked.
private struct OpenedPicker: View {
    let label: String
    let opened: String?
    let save: (String) -> Void
    @State private var asking = false

    var body: some View {
        if let date = Day.date(opened) {
            DatePicker(label, selection: Binding(get: { date }, set: { save(Day.text($0)) }), in: ...Date.now, displayedComponents: .date)
        } else {
            LabeledContent(label) {
                Button("Add") { asking = true }
            }
            .closedFromOutside($asking)
            .sheet(isPresented: $asking) {
                DaySheet(label: label) { date in
                    asking = false
                    save(Day.text(date))
                }
                .presentationDetents([.medium, .large])
                .presentationBackground(Color.canvas)
            }
        }
    }
}

// A calendar for one day, saved only with Save.
private struct DaySheet: View {
    @Environment(\.dismiss) private var dismiss
    let label: String
    var note: String? = nil
    let save: (Date) -> Void
    @State private var date = Date.now

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if let note {
                        Text(note)
                            .font(.subheadline)
                            .foregroundStyle(Color.inkSecondary)
                    }
                    DatePicker(label, selection: $date, in: ...Date.now, displayedComponents: .date)
                        .datePickerStyle(.graphical)
                }
                .surfaceRows()
            }
            .canvasList()
            .navigationTitle(label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel", systemImage: "xmark") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save", systemImage: "checkmark") { save(date) }
                }
            }
        }
    }
}

// Tracking is on only once it's saved, which takes the account's date: the
// one saved already, or the one the calendar asks for when it's turned on.
// Canceled, the switch stays off.
private struct BonusSection: View {
    let id: String
    let bonus: CardSettings.Bonus
    let hasIntro: Bool
    let save: ([String: Any]) -> Void
    @Environment(AppModel.self) private var model
    @State private var asking = false
    @State private var editing: DayOneOffer.Editor?

    var body: some View {
        Section {
            if !bonus.offer.isEmpty {
                Text(bonus.offer)
                    .font(.footnote)
                    .foregroundStyle(Color.inkSecondary)
            }
            SwiftUI.Toggle(bonus.label, isOn: Binding(get: { bonus.tracking }, set: turn))
                .closedFromOutside($asking)
                .sheet(isPresented: $asking) {
                    DaySheet(label: bonus.openedLabel, note: bonus.needsDate) { date in
                        asking = false
                        save(["opened": ["date": Day.text(date), "tracking": true]])
                    }
                    .presentationDetents([.large])
                    .presentationBackground(Color.canvas)
                }
            if bonus.tracking {
                if !hasIntro {
                    OpenedPicker(label: bonus.openedLabel, opened: bonus.opened) { date in
                        save(["opened": ["date": date, "tracking": true]])
                    }
                }
                DollarField(label: bonus.spentLabel, value: bonus.spent) { dollars in
                    save(["spent": ["dollars": dollars ?? 0, "opened": orNull(bonus.opened)]])
                }
                if let pace = bonus.pace {
                    Text(pace.text)
                        .font(.subheadline)
                        .foregroundStyle(pace.behind ? AnyShapeStyle(Color.caution) : AnyShapeStyle(Color.inkSecondary))
                }
            }
            if let edit = bonus.edit {
                Button {
                    Task { editing = try? await model.dayOneOffer(id, preview: false).editor }
                } label: {
                    HStack(spacing: 8) {
                        Text(edit)
                        Spacer(minLength: 0)
                        RowChevron()
                    }
                }
                .foregroundStyle(Color.primary)
                .closedFromOutside($editing)
                .sheet(item: Binding(get: { editing.map(EditorItem.init) }, set: { if $0 == nil { editing = nil } })) { item in
                    DayOneOfferView(id: id, start: item.editor) { editing = nil }
                        .tint(Color("AccentColor"))
                }
            }
        } header: {
            Text(bonus.title).foregroundStyle(Color.inkSecondary)
        }
    }

    private func turn(_ on: Bool) {
        if !on {
            if bonus.tracking { save(["tracking": ["on": false, "opened": NSNull()]]) }
        } else if let opened = bonus.opened {
            save(["tracking": ["on": true, "opened": opened]])
        } else {
            asking = true
        }
    }
}
