import SwiftUI

// Lays its children out in rows, wrapping to the next row when one is full:
// chips for picks and kinds of places.
struct FlowLayout: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews: subviews)
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(rows.count - 1, 0))
        let width = rows.map(\.width).max() ?? 0
        return CGSize(width: proposal.width ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in arrange(width: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for index in row.items {
                let size = subviews[index].sizeThatFits(ProposedViewSize(width: bounds.width, height: nil))
                subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: min(size.width, bounds.width), height: size.height))
                x += min(size.width, bounds.width) + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var items: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func arrange(width: CGFloat, subviews: Subviews) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for (index, subview) in subviews.enumerated() {
            let size = subview.sizeThatFits(ProposedViewSize(width: width, height: nil))
            let w = min(size.width, width)
            if !row.items.isEmpty && row.width + spacing + w > width {
                rows.append(row)
                row = Row()
            }
            row.width += (row.items.isEmpty ? 0 : spacing) + w
            row.height = max(row.height, size.height)
            row.items.append(index)
        }
        if !row.items.isEmpty { rows.append(row) }
        return rows
    }
}

// A card's row with something trailing it (a figure, a button): side by
// side while the card's name fits on one line beside it; otherwise the
// trailing part goes under the name, which then takes the row's width and
// wraps between words, never inside one. The probe is the row's lead with
// the name on one line, only measured; the lead marks its name's column.
// With `words`, the width of the name's longest word, the trailing part
// stays beside a name that wraps while that word fits there.
struct BesideName<Probe: View, Lead: View, Trail: View>: View {
    var alignment: VerticalAlignment = .center
    var spacing: CGFloat = 12
    var below: CGFloat = 6
    var words: CGFloat? = nil
    @ViewBuilder let probe: Probe
    @ViewBuilder let lead: Lead
    @ViewBuilder let trail: (_ beside: Bool) -> Trail

    var body: some View {
        if let words {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: alignment, spacing: spacing) {
                    lead.frame(idealWidth: words, maxWidth: .infinity, alignment: .leading)
                    trail(true).fixedSize()
                }
                stacked
            }
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: alignment, spacing: spacing) {
                    ZStack(alignment: .leading) {
                        probe.fixedSize().hidden()
                        lead.frame(idealWidth: 0, maxWidth: .infinity, alignment: .leading)
                    }
                    trail(true).fixedSize()
                }
                stacked
            }
        }
    }

    private var stacked: some View {
        VStack(alignment: .nameColumn, spacing: below) {
            lead
            trail(false)
        }
    }
}

extension HorizontalAlignment {
    private enum NameColumn: AlignmentID {
        static func defaultValue(in d: ViewDimensions) -> CGFloat { d[.leading] }
    }

    static let nameColumn = HorizontalAlignment(NameColumn.self)
}

// A tappable choice, on or off.
struct Chip: View {
    let label: String
    let on: Bool
    var enabled = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            ChipLabel(label: label, on: on)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.45)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

struct ChipLabel: View {
    let label: String
    let on: Bool
    var menu = false

    var body: some View {
        HStack(spacing: 4) {
            if on && !menu {
                Image(systemName: "checkmark")
                    .font(.caption.weight(.bold))
            }
            Text(label)
                .multilineTextAlignment(.leading)
            if menu {
                Image(systemName: "chevron.up.chevron.down")
                    .font(.caption2.weight(.semibold))
            }
        }
        .font(.subheadline.weight(.medium))
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .foregroundStyle(on ? Color.onAccent : Color.primary)
        .pill(on ? AnyShapeStyle(.tint) : AnyShapeStyle(.fill.tertiary), padding: 7)
    }
}

// A capsule while its text fits on one line. Text that wraps (at the largest
// text sizes) keeps the one-line ends on the taller box, since a capsule's
// round ends would cut through the wrapped lines.
struct Pill: Shape {
    let line: CGFloat // one line's height with its padding, or a bit more

    func path(in rect: CGRect) -> Path {
        RoundedRectangle(cornerRadius: min(line, rect.height) / 2).path(in: rect)
    }
}

private struct PillBackground<S: ShapeStyle>: ViewModifier {
    let style: S
    let padding: CGFloat // above and below the text
    // A subheadline line, generously: under it, one line must read as a
    // capsule; two lines must be well over it.
    @ScaledMetric(relativeTo: .subheadline) private var line: CGFloat = 24

    func body(content: Content) -> some View {
        let shape = Pill(line: line + padding * 2)
        content
            .background(style, in: shape)
            .contentShape(shape)
    }
}

extension View {
    // A pill of `style` behind subheadline text padded by `padding` above
    // and below.
    func pill<S: ShapeStyle>(_ style: S, padding: CGFloat) -> some View {
        modifier(PillBackground(style: style, padding: padding))
    }
}

// A month as two menus, the month by name and the year, like the site's
// card history. It reports YYYY-MM once both are picked, and nil when one is
// set back to blank. Months after this one can't be picked.
struct MonthYearPicker: View {
    let label: String
    let months: [String]
    let value: String?
    var disabled = false
    let onChange: (String?) -> Void

    @State private var month = 0
    @State private var year = 0

    private var now: (year: Int, month: Int) {
        let parts = Calendar.current.dateComponents([.year, .month], from: .now)
        return (parts.year ?? 2026, parts.month ?? 1)
    }

    private var years: [Int] {
        let back = Array((now.year - 30)...now.year).reversed()
        if year > 0 && !back.contains(year) { return back + [year] }
        return Array(back)
    }

    var body: some View {
        HStack(spacing: 8) {
            Picker("Month", selection: $month) {
                Text("Month").tag(0)
                ForEach(Array(months.enumerated()), id: \.offset) { i, name in
                    if !(year == now.year && i + 1 > now.month) {
                        Text(name).tag(i + 1)
                    }
                }
            }
            Picker("Year", selection: $year) {
                Text("Year").tag(0)
                ForEach(years, id: \.self) { y in
                    if !(y == now.year && month > now.month) {
                        Text(String(y)).tag(y)
                    }
                }
            }
        }
        .pickerStyle(.menu)
        .labelsHidden()
        .disabled(disabled)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
        .onAppear(perform: load)
        .onChange(of: value) { load() }
        .onChange(of: month) { send() }
        .onChange(of: year) { send() }
    }

    private func load() {
        guard let value, value.count == 7 else {
            if value == nil && (month > 0 && year > 0) { month = 0; year = 0 }
            return
        }
        year = Int(value.prefix(4)) ?? 0
        month = Int(value.suffix(2)) ?? 0
    }

    private func send() {
        let picked = month > 0 && year > 0 ? String(format: "%04d-%02d", year, month) : nil
        if picked != value && (picked != nil || value != nil) { onChange(picked) }
    }
}

// Scrolls a field into the top part of the screen, clear of the keyboard
// and the Done button over it. A screen with a ScrollViewReader sets it.
struct RevealField {
    var scroll: (String) -> Void = { _ in }

    func callAsFunction(_ id: String) { scroll(id) }
}

extension EnvironmentValues {
    @Entry var revealField = RevealField()
    // Counts the changes a screen's alert refused, so its dollar fields
    // show the saved amount again in place of the refused one.
    @Entry var refusedChanges = 0
}

// A dollar amount typed into a settings row. The decimal pad has no Return
// key, so it saves from the keyboard bar's Done, when the field loses focus,
// and when the screen goes away (Back), whichever comes first.
struct DollarField: View {
    let label: String
    let value: Double?
    var placeholder = "0"
    // The ForEach row it sits in, if any: a List scrolls to such a row only
    // by the ForEach's id, never to an .id() inside it.
    var row: String? = nil
    // Saves on each keystroke, for a form whose own button submits it.
    var live = false
    // Set while the typed text isn't a figure, which saves nothing, so a form
    // can refuse it instead of submitting the last figure that was.
    var unreadable: Binding<Bool>? = nil
    var stackAtAccessibilitySize = false
    let onSave: (Double?) -> Void

    @State private var text = ""
    @State private var edited = false
    @FocusState private var focused: Bool
    @Environment(\.revealField) private var reveal
    @Environment(\.refusedChanges) private var refused
    @Environment(\.dynamicTypeSize) private var size

    private var fieldId: String { "dollars-\(label)" }

    var body: some View {
        // Not LabeledContent: in a Form it holds its label to one line.
        let stacked = stackAtAccessibilitySize && size.isAccessibilitySize
        let layout = stacked
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 6))
            : AnyLayout(HStackLayout())
        layout {
            Text(label)
                .accessibilityHidden(true)
            if !stacked { Spacer(minLength: 8) }
            // "$" beside the figure, typed or not; a tap anywhere here
            // types in it.
            HStack(spacing: 1) {
                Text("$")
                    .foregroundStyle(text.isEmpty ? Color.inkSecondary.opacity(0.75) : Color.primary)
                    .accessibilityHidden(true)
                // Faded so it reads as empty; no lighter, or it falls under 4.5:1 on white.
                TextField("", text: $text, prompt: Text(placeholder).foregroundStyle(Color.inkSecondary.opacity(0.75)))
                    .keyboardType(.decimalPad)
                    .multilineTextAlignment(.trailing)
                    .focused($focused)
                    .fixedSize()
                    .onSubmit(save)
                    // Named for VoiceOver and Voice Control, which would
                    // otherwise call it by its placeholder ("0").
                    .accessibilityLabel(label)
            }
            .frame(minWidth: 120, alignment: .trailing)
            .frame(maxWidth: stacked ? .infinity : nil, alignment: .trailing)
            .contentShape(Rectangle())
            .onTapGesture { focused = true }
        }
        .toolbar {
            // Every field on a screen adds to the one keyboard bar, so only
            // the focused one shows its button.
            if focused {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") {
                        save()
                        focused = false
                    }
                    .fontWeight(.semibold)
                }
            }
        }
        // Without the on-screen keyboard (a hardware keyboard), the bar's
        // Done floats over the tab bar, so the tab bar steps aside.
        .toolbar(focused ? .hidden : .automatic, for: .tabBar)
        .onAppear { text = Self.format(value) }
        .onDisappear(perform: save)
        .onChange(of: text) {
            let typed = text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
            unreadable?.wrappedValue = focused && !typed.isEmpty && Self.number(typed) == nil
            guard focused else { return }
            edited = true
            if live { save() }
        }
        .onChange(of: value) { if !focused { text = Self.format(value) } }
        .onChange(of: refused) { if !focused { text = Self.format(value) } }
        .id(fieldId)
        .onChange(of: focused) {
            if focused {
                text = Self.editable(value)
                Task {
                    try? await Task.sleep(for: .milliseconds(350))
                    reveal(row ?? fieldId)
                }
            } else {
                save()
                if let typed = Self.number(text) { text = Self.format(typed) }
            }
        }
    }

    private func save() {
        guard edited else { return }
        edited = false
        if let next = Self.typed(text, over: value) { onSave(next) }
    }

    // What the typed text saves over the value: nothing for text that isn't
    // a figure, or for the same figure to the cent (focusing the field drops
    // its grouping, which counts as an edit).
    static func typed(_ text: String, over value: Double?, locale: Locale = .current) -> Double?? {
        let cleaned = text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        let next = number(cleaned, locale: locale)
        if !cleaned.isEmpty && next == nil { return nil }
        let same = next.map { n in value.map { abs($0 - n) < 0.005 } ?? false } ?? (value == nil)
        return same ? nil : .some(next)
    }

    // "2,634.20" while it's only shown; typing sees "2634.20", or "2634,20"
    // where the decimal pad types a comma.
    private static func format(_ value: Double?) -> String {
        guard let value, value > 0 else { return "" }
        let cents = value.rounded() == value ? 0 : 2
        return value.formatted(.number.locale(Locale(identifier: "en_US")).precision(.fractionLength(cents)))
    }

    static func editable(_ value: Double?, locale: Locale = .current) -> String {
        guard let value, value > 0 else { return "" }
        let cents = value.rounded() == value ? 0 : 2
        return value.formatted(.number.locale(locale).grouping(.never).precision(.fractionLength(cents)))
    }

    static func number(_ text: String, locale: Locale = .current) -> Double? {
        let typed = text.replacingOccurrences(of: "$", with: "").trimmingCharacters(in: .whitespaces)
        let reader = NumberFormatter()
        reader.locale = locale
        reader.numberStyle = .decimal
        return typed.isEmpty ? nil : reader.number(from: typed)?.doubleValue
    }
}

// The alert for a change the engine refused, with its reason.
extension View {
    func refusalAlert(_ refusal: Binding<String?>) -> some View {
        modifier(RefusalAlert(refusal: refusal))
    }
}

private struct RefusalAlert: ViewModifier {
    @Environment(AppModel.self) private var model
    @Binding var refusal: String?

    func body(content: Content) -> some View {
        content.alert(model.home?.failed.change ?? "", isPresented: Binding(get: { refusal != nil }, set: { if !$0 { refusal = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(refusal ?? "")
        }
    }
}

// In place of a screen or section the engine couldn't answer: what failed,
// the engine's reason, and a button that asks again.
struct LoadFailed: View {
    @Environment(AppModel.self) private var model
    let title: String
    let message: String
    let retry: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: "exclamationmark.triangle")
        } description: {
            Text(message).foregroundStyle(Color.inkSecondary)
        } actions: {
            Button(model.home?.failed.retry ?? "", action: retry)
                .buttonStyle(AccentButtonStyle())
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

// An optional value as JSON wants it: null when it's missing.
func orNull(_ value: Any?) -> Any { value ?? NSNull() }

// A short label in a capsule with an (i); a tap shows the rest in a
// popover. The app's one way to keep a sentence a tap away.
struct InfoChip: View {
    let label: String
    var symbol: String? = nil
    var title: String? = nil
    let lines: [String]
    // Sized like ChipLabel, to sit in a row of chips.
    var large = false
    @State private var open = false
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        Button {
            open = true
        } label: {
            HStack(spacing: 5) {
                if let symbol, !size.isAccessibilitySize {
                    Image(systemName: symbol)
                        .foregroundStyle(.tint)
                }
                Text(label)
                    .multilineTextAlignment(.leading)
                if !lines.isEmpty {
                    Image(systemName: "info.circle")
                        .accessibilityHidden(true)
                }
            }
            .font(large ? .subheadline.weight(.medium) : .footnote.weight(.medium))
            .foregroundStyle(Color.inkSecondary)
            .padding(.horizontal, large ? 12 : 10)
            .padding(.vertical, large ? 7 : 5)
            .pill(Color.surface.opacity(0.9), padding: large ? 7 : 5)
        }
        .buttonStyle(.plain)
        .allowsHitTesting(!lines.isEmpty)
        .accessibilityHint(lines.isEmpty ? "" : "Shows more")
        .infoPopover(isPresented: $open, title: title, lines: lines)
        .sensoryFeedback(.selection, trigger: open)
    }
}

// An (i) alone, beside a row's label or a footer line.
struct InfoButton: View {
    var title: String? = nil
    let lines: [String]
    var label = "More"
    @State private var open = false

    var body: some View {
        Button {
            open = true
        } label: {
            Image(systemName: "info.circle")
                .foregroundStyle(.tint)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(label)
        .infoPopover(isPresented: $open, title: title, lines: lines)
    }
}

extension View {
    func infoPopover(isPresented: Binding<Bool>, title: String?, lines: [String]) -> some View {
        popover(isPresented: isPresented) {
            ScrollView {
                VStack(alignment: .leading, spacing: 6) {
                    if let title {
                        Text(title)
                            .font(.subheadline.weight(.semibold))
                    }
                    ForEach(lines, id: \.self) {
                        Text($0)
                            .font(.footnote)
                            .foregroundStyle(title == nil ? AnyShapeStyle(.primary) : AnyShapeStyle(Color.inkSecondary))
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding()
            }
            // At the largest sizes a sentence runs past the popover's foot:
            // the scroll bar shows on opening that there's more.
            .scrollIndicatorsFlash(onAppear: true)
            .frame(idealWidth: 320, maxHeight: 420)
            .presentationCompactAdaptation(.popover)
        }
    }
}

// Figures side by side, each over a two- or three-word label: what a
// sentence of amounts says, at a glance. Stacked at the largest text sizes.
struct NumberTile: Identifiable {
    enum Tone { case good, weak, plain }
    let label: String
    let value: String
    var per: String? = nil
    var tone: Tone = .plain
    var id: String { label }
}

struct NumberTiles: View {
    let tiles: [NumberTile]
    // On the wash rather than in a row: the warm surface and corners of the
    // cards around it.
    var onWash = false
    @Environment(\.dynamicTypeSize) private var size

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 8))
        layout {
            ForEach(tiles) { tile in
                VStack(alignment: .leading, spacing: 2) {
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .lastTextBaseline, spacing: 4) {
                            figure(tile, lines: 1)
                        }
                        VStack(alignment: .leading, spacing: 0) {
                            figure(tile, lines: 1)
                        }
                        VStack(alignment: .leading, spacing: 0) {
                            figure(tile, lines: 2)
                        }
                    }
                    Text(tile.label)
                        .font(.caption)
                        .foregroundStyle(Color.inkSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(onWash ? 16 : 10)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(onWash ? AnyShapeStyle(Color.surface) : AnyShapeStyle(.fill.quaternary), in: RoundedRectangle(cornerRadius: onWash ? 24 : 12, style: .continuous))
                .accessibilityElement(children: .combine)
            }
        }
        // The row as tall as its tallest tile, and every tile that tall.
        .fixedSize(horizontal: false, vertical: true)
        .padding(.vertical, 2)
    }

    // The value and what it's per ("a month"): side by side when they fit,
    // else the value over it, wrapped between words ("Up to" over "$2,850")
    // only when it doesn't fit on one line.
    @ViewBuilder private func figure(_ tile: NumberTile, lines: Int) -> some View {
        Text(tile.value)
            .font(.figure(.title3))
            .foregroundStyle(color(tile.tone))
            .lineLimit(lines)
            .minimumScaleFactor(0.7)
        if let per = tile.per {
            Text(per)
                .font(.caption2)
                .foregroundStyle(Color.inkSecondary)
                .lineLimit(1)
        }
    }

    private func color(_ tone: NumberTile.Tone) -> AnyShapeStyle {
        switch tone {
        case .good: AnyShapeStyle(Color.accentColor)
        case .weak: AnyShapeStyle(Color.inkSecondary)
        case .plain: AnyShapeStyle(.primary)
        }
    }
}

// A kind of purchase's icon, by its category id or the nearest parent's.
enum CategorySymbol {
    private static let symbols: [String: String] = [
        "dining": "fork.knife", "dining.bars": "wineglass", "caterers": "fork.knife",
        "grocery": "cart", "superstore": "cart", "warehouse_club": "shippingbox",
        "convenience_store": "basket", "meal_kit": "takeoutbag.and.cup.and.straw",
        "bakery": "birthday.cake", "liquor_store": "wineglass",
        "gas": "fuelpump", "ev_charging": "bolt.car",
        "transit": "tram", "transit.rideshare": "car", "transit.parking": "parkingsign",
        "transit.tolls": "road.lanes",
        "travel": "airplane", "travel.hotels": "bed.double", "travel.car_rental": "car.side",
        "travel.cruise": "ferry", "travel.campgrounds": "tent",
        "streaming": "play.tv", "tv_internet": "wifi", "phone": "iphone",
        "utilities": "lightbulb", "housing": "house", "insurance": "shield",
        "education": "graduationcap", "government": "building.columns", "medical": "cross.case",
        "membership_orgs": "person.2", "drugstore": "pills", "movie_theaters": "film",
        "entertainment": "ticket", "fitness": "figure.run", "golf": "figure.golf",
        "salons": "scissors", "department_store": "bag", "clothing": "tshirt",
        "electronics": "desktopcomputer", "software": "app.badge", "sporting_goods": "sportscourt",
        "toy_store": "teddybear", "pet_store": "pawprint", "cosmetics": "sparkles",
        "home_improvement": "hammer", "furniture": "sofa", "online_retail": "shippingbox",
        "office_supply": "paperclip", "shipping": "shippingbox", "online_advertising": "megaphone",
    ]

    static func of(_ id: String) -> String {
        var key = id
        while true {
            if let symbol = symbols[key] { return symbol }
            guard let dot = key.lastIndex(of: ".") else { return "tag" }
            key = String(key[..<dot])
        }
    }
}

// "Costco membership": who a card is for, small, with a person icon.
struct MembershipTag: View {
    let text: String

    var body: some View {
        Label(text, systemImage: "person.crop.circle.badge.checkmark")
            .font(.caption.weight(.medium))
            .foregroundStyle(Color.inkSecondary)
            .labelStyle(TagLabelStyle())
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(.fill.tertiary, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
    }
}

// At the accessibility sizes a label's icon goes above its words, so they
// get the whole width: beside the icon a word like "Settings" broke in two,
// and a long title wrapped under the icon at an odd indent.
struct RowLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        RowLabel(configuration: configuration)
    }

    private struct RowLabel: View {
        let configuration: LabelStyleConfiguration
        @Environment(\.dynamicTypeSize) private var size

        var body: some View {
            if size.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 6) {
                    configuration.icon
                    configuration.title
                }
            } else {
                Label(configuration)
            }
        }
    }
}

struct TagLabelStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 4) {
            configuration.icon
            configuration.title
        }
    }
}

// What an answer assumes, folded: the matched rule and rate stay on each
// row, and these are a tap away.
struct AssumesDisclosure: View {
    let title: String
    let lines: [String]
    @State private var open = false

    var body: some View {
        DisclosureGroup(isExpanded: $open) {
            VStack(alignment: .leading, spacing: 6) {
                ForEach(lines, id: \.self) { Text($0) }
            }
            .font(.footnote)
            .foregroundStyle(Color.inkSecondary)
            .padding(.top, 2)
        } label: {
            Text(title)
                .font(.subheadline)
                .foregroundStyle(Color.primary)
        }
        .sensoryFeedback(.selection, trigger: open)
    }
}

// A card's name is never cut inside a word or truncated. SwiftUI does both
// without saying so, so where a name has a set width or a line limit the
// fit is measured with UIKit's text layout at the current text size, and
// the narrow name the widgets use stands in for a short name that can't fit.
enum NameFit {
    static func font(_ style: Font.TextStyle, _ weight: UIFont.Weight, _ size: DynamicTypeSize) -> UIFont {
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        let base = UIFont.preferredFont(forTextStyle: style.uiKit, compatibleWith: traits)
        return UIFont.systemFont(ofSize: base.pointSize, weight: weight)
    }

    // UIKit measures a word a little narrower than SwiftUI draws it at the
    // largest sizes, so a word measured to just fit broke onto two lines
    // ("QuicksilverOn / e"): the room measured against is a few percent less.
    static func room(_ width: CGFloat) -> CGFloat { width * 0.96 - 1 }

    // The width a name needs to wrap only between words: its longest word's.
    static func longestWord(_ text: String, _ size: DynamicTypeSize, _ style: Font.TextStyle = .body, _ weight: UIFont.Weight = .semibold) -> CGFloat {
        let font = font(style, weight, size)
        let widest = text.split(separator: " ")
            .map { (String($0) as NSString).size(withAttributes: [.font: font]).width }
            .max() ?? 0
        return (widest + 1) / 0.96
    }

    // Fits in `lines` lines of `width`, wrapping only between words.
    static func fits(_ text: String, font: UIFont, width: CGFloat, lines: Int) -> Bool {
        let attributes: [NSAttributedString.Key: Any] = [.font: font]
        let room = room(width)
        for word in text.split(separator: " ") where (String(word) as NSString).size(withAttributes: attributes).width > room {
            return false
        }
        let height = (text as NSString).boundingRect(
            with: CGSize(width: room, height: .greatestFiniteMagnitude),
            options: [.usesLineFragmentOrigin, .usesFontLeading],
            attributes: attributes,
            context: nil
        ).height
        return height <= font.lineHeight * CGFloat(lines) + 1
    }

    // The first of `titles` that fits a navigation bar on one line beside
    // a button on each side, else nil.
    static func barTitle(_ titles: [String], barWidth: CGFloat) -> String? {
        let font = UIFont.preferredFont(forTextStyle: .headline)
        return titles.first { ($0 as NSString).size(withAttributes: [.font: font]).width <= barWidth - 96 }
    }
}

// A navigation bar title naming cards: the first of `titles` that fits on
// one line, else the last on two smaller lines, else shrunk onto one.
struct BarTitle: View {
    let titles: [String]
    let barWidth: CGFloat
    var marked = false
    @Environment(\.dynamicTypeSize) private var size
    @ScaledMetric(relativeTo: .title2) private var scaledSize = 24.0

    var body: some View {
        let fontSize = min(scaledSize, 30)
        Group {
            if marked, let one = titles.first(where: {
                FeatureTitle.fits($0, at: fontSize, width: barWidth - FeatureTitle.defaultReservedWidth)
            }) {
                Text(one)
                    .font(.system(size: fontSize, weight: .semibold))
                    .lineLimit(1)
                    .modifier(MarkedTitle())
            } else if marked && !size.isAccessibilitySize {
                adaptiveTitle.modifier(MarkedTitle())
            } else {
                adaptiveTitle
            }
        }
        .accessibilityLabel(titles.first ?? "")
        .accessibilityAddTraits(.isHeader)
    }

    private var adaptiveTitle: some View {
        Group {
            if let one = NameFit.barTitle(titles, barWidth: barWidth) {
                Text(one)
                    .font(.headline)
                    .lineLimit(1)
            } else if let last = titles.last, NameFit.fits(last, font: NameFit.font(.footnote, .semibold, size), width: barWidth - 96, lines: 2) {
                Text(last)
                    .font(.footnote.weight(.semibold))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text(titles.last ?? "")
                    .font(.headline)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
            }
        }
    }
}

// A card's name in `lines` lines at most: the short name where it fits,
// else the narrow name; one that fits neither wraps onto more lines, a
// little smaller if its longest word is wider than the room. Takes the
// width it's offered unless given one.
struct FittedName: View {
    let short: String
    let narrow: String
    var style: Font.TextStyle = .body
    var weight: UIFont.Weight = .regular
    var lines = 1
    var width: CGFloat?
    var alignment: TextAlignment = .leading
    @Environment(\.dynamicTypeSize) private var size
    @State private var measured: CGFloat?

    init(_ card: CardRow, style: Font.TextStyle = .body, weight: UIFont.Weight = .regular, lines: Int = 1, width: CGFloat? = nil, alignment: TextAlignment = .leading) {
        self.init(short: card.shortName, narrow: card.narrowName, style: style, weight: weight, lines: lines, width: width, alignment: alignment)
    }

    init(short: String, narrow: String, style: Font.TextStyle = .body, weight: UIFont.Weight = .regular, lines: Int = 1, width: CGFloat? = nil, alignment: TextAlignment = .leading) {
        self.short = short
        self.narrow = narrow
        self.style = style
        self.weight = weight
        self.lines = lines
        self.width = width
        self.alignment = alignment
    }

    private var choice: (text: String, font: Font) {
        let standard = Font.system(style, weight: Font.Weight(weight))
        guard let room = width ?? measured else { return (short, standard) }
        let font = NameFit.font(style, weight, size)
        for name in [short, narrow] where NameFit.fits(name, font: font, width: room, lines: lines) {
            return (name, standard)
        }
        let widest = narrow.split(separator: " ")
            .map { (String($0) as NSString).size(withAttributes: [.font: font]).width }
            .max() ?? room
        guard widest > NameFit.room(room) else { return (narrow, standard) }
        return (narrow, .system(size: font.pointSize * NameFit.room(room) / widest, weight: Font.Weight(weight)))
    }

    var body: some View {
        let choice = choice
        let text = Text(choice.text)
            .font(choice.font)
            .multilineTextAlignment(alignment)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityLabel(short)
        if width == nil {
            text
                .frame(maxWidth: .infinity, alignment: alignment.frame)
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { measured = $0 }
        } else {
            text
        }
    }
}

private extension Font.TextStyle {
    var uiKit: UIFont.TextStyle {
        switch self {
        case .largeTitle: .largeTitle
        case .title: .title1
        case .title2: .title2
        case .title3: .title3
        case .headline: .headline
        case .subheadline: .subheadline
        case .callout: .callout
        case .footnote: .footnote
        case .caption: .caption1
        case .caption2: .caption2
        default: .body
        }
    }
}

private extension Font.Weight {
    init(_ weight: UIFont.Weight) {
        switch weight {
        case .medium: self = .medium
        case .semibold: self = .semibold
        case .bold: self = .bold
        default: self = .regular
        }
    }
}

private extension TextAlignment {
    var frame: Alignment {
        switch self {
        case .center: .center
        case .trailing: .trailing
        default: .leading
        }
    }
}

enum FeatureIdentity: String {
    case tripPlanner = "airplane"
    case easyMode = "rectangle.on.rectangle"
    case whoPays = "person.2"
    case dayOne = "sun.horizon"
    case nextCard = "sparkles"
    case bestSetups = "square.grid.2x2"
    case cardForHere = "location"
    case startShopping = "bag"
    case storeAlerts = "bell.badge"
    case bills = "calendar"
    case phoneProtection = "iphone"
    case rentalCarCoverage = "car"
    case cruise = "ferry"
    case bigPurchase = "cart.badge.plus"
    case compare = "arrow.left.arrow.right"
    case mySpending = "chart.bar"
    case whatChanged = "clock"
}

struct FeatureBadge: View {
    let feature: FeatureIdentity

    var body: some View {
        Image(systemName: feature.rawValue)
            .font(.system(size: 16, weight: .semibold))
            .foregroundStyle(Color.accentColor)
            .frame(width: 28, height: 28)
            .background(Color.accentColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 7))
            .accessibilityHidden(true)
    }
}

struct FeatureActionStyle: ButtonStyle {
    let feature: FeatureIdentity

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) {
            FeatureBadge(feature: feature)
            AccentButtonStyle().makeBody(configuration: configuration)
        }
        .contentShape(Rectangle())
    }
}

struct BrandDots: View {
    let diameter: CGFloat
    let spacing: CGFloat

    var body: some View {
        HStack(spacing: spacing) {
            ForEach(0..<6) { _ in
                Circle().frame(width: diameter, height: diameter)
            }
        }
        .foregroundStyle(Color("AccentColor"))
        .accessibilityHidden(true)
    }
}

struct EarnrateWordmark: View {
    var title = "earnrate"
    var font: Font = .title

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) {
                wordmark
                BrandDots(diameter: 5, spacing: 3)
            }
            VStack(spacing: 6) {
                wordmark
                BrandDots(diameter: 5, spacing: 3)
            }
        }
    }

    private var wordmark: some View {
        Text(title)
            .font(font.bold())
            .accessibilityAddTraits(.isHeader)
    }
}

private struct MarkedTitle: ViewModifier {
    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                BrandDots(diameter: 3, spacing: 4)
                    .alignmentGuide(.top) { $0[.bottom] + 1 }
                    .allowsHitTesting(false)
            }
    }
}

extension View {
    func featureTitle(_ title: String, reservedWidth: CGFloat = FeatureTitle.defaultReservedWidth) -> some View {
        modifier(FeatureTitle(title: title, reservedWidth: reservedWidth))
    }
}

private struct FeatureTitle: ViewModifier {
    static let defaultReservedWidth: CGFloat = 104

    let title: String
    let reservedWidth: CGFloat
    @ScaledMetric(relativeTo: .title2) private var scaledSize = 24.0
    @State private var width: CGFloat = 390

    static func fits(_ title: String, at size: CGFloat, width: CGFloat) -> Bool {
        let font = UIFont.systemFont(ofSize: size, weight: .semibold)
        return !title.isEmpty && (title as NSString).size(withAttributes: [.font: font]).width <= width
    }

    func body(content: Content) -> some View {
        let fontSize = min(scaledSize, 30)
        return content
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .toolbar {
                if Self.fits(title, at: fontSize, width: width - reservedWidth) {
                    ToolbarItem(placement: .principal) {
                        Text(title)
                            .font(.system(size: fontSize, weight: .semibold))
                            .lineLimit(1)
                            .modifier(MarkedTitle())
                            .accessibilityAddTraits(.isHeader)
                    }
                }
            }
    }
}

// A row's chevron, darker than the system's: on rows that open a screen
// (RowLink) and rows that open something else.
struct RowChevron: View {
    var body: some View {
        Image(systemName: "chevron.forward")
            .font(.footnote.weight(.semibold))
            .foregroundStyle(Color.inkTertiary)
            .padding(.trailing, 2)
            .accessibilityHidden(true)
    }
}

// A fold-out row with the chevron of the rows beside it, turned down while
// open. The content follows the label rather than sitting inside it, so a
// list still gives each of its views a row of its own.
struct RowDisclosureStyle: DisclosureGroupStyle {
    func makeBody(configuration: Configuration) -> some View {
        Button {
            withAnimation(.snappy) { configuration.isExpanded.toggle() }
        } label: {
            HStack {
                configuration.label
                Spacer(minLength: 4)
                RowChevron()
                    .rotationEffect(.degrees(configuration.isExpanded ? 90 : 0))
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityValue(configuration.isExpanded ? "Expanded" : "Collapsed")
        if configuration.isExpanded {
            configuration.content
        }
    }
}

// A sheet a tap from outside the app closes (a widget, a link, Siri), so
// what the tap opens never lands behind it.
extension View {
    func closedFromOutside(_ shown: Binding<Bool>) -> some View {
        modifier(ClosedFromOutside { shown.wrappedValue = false })
    }

    func closedFromOutside<Item>(_ item: Binding<Item?>) -> some View {
        modifier(ClosedFromOutside { item.wrappedValue = nil })
    }
}

private struct ClosedFromOutside: ViewModifier {
    @Environment(AppModel.self) private var model
    let close: () -> Void

    func body(content: Content) -> some View {
        content.onChange(of: model.sheetCloses) { close() }
    }
}

// A row that opens a screen, with RowChevron in place of the system's
// chevron, which draws at 1.7:1 in light mode.
struct RowLink<Label: View>: View {
    let value: Route
    @ViewBuilder let label: Label

    var body: some View {
        NavigationLink(value: value) {
            HStack(spacing: 8) {
                label
                Spacer(minLength: 0)
                RowChevron()
            }
        }
        .navigationLinkIndicatorVisibility(.hidden)
    }
}

// The same for a row whose screen is built in place.
struct RowLinkTo<Destination: View>: View {
    let title: String
    @ViewBuilder let destination: Destination

    var body: some View {
        NavigationLink {
            destination
        } label: {
            HStack(spacing: 8) {
                Text(title)
                Spacer(minLength: 0)
                RowChevron()
            }
        }
        .navigationLinkIndicatorVisibility(.hidden)
    }
}

// The search field's hint in the darker gray: iOS draws it at 2.9:1 in
// light mode and ignores a color given to `.searchable`'s prompt.
struct SearchHintColor: UIViewRepresentable {
    let prompt: String

    func makeUIView(context: Context) -> Probe { Probe() }

    func updateUIView(_ probe: Probe, context: Context) {
        probe.prompt = prompt
        probe.apply()
    }

    final class Probe: UIView {
        var prompt = ""

        override init(frame: CGRect) {
            super.init(frame: frame)
            isUserInteractionEnabled = false
        }

        required init?(coder: NSCoder) { nil }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            apply()
        }

        // On the next turn, after SwiftUI has set the prompt.
        func apply() {
            DispatchQueue.main.async { [weak self] in
                guard let self, self.window != nil, !self.prompt.isEmpty,
                      let field = self.searchField() else { return }
                field.attributedPlaceholder = NSAttributedString(
                    string: self.prompt,
                    attributes: [.foregroundColor: UIColor(named: "SearchHint") ?? .secondaryLabel]
                )
            }
        }

        private func searchField() -> UISearchTextField? {
            var responder: UIResponder? = self
            while let next = responder?.next {
                var controller = next as? UIViewController
                while let c = controller {
                    if let field = c.navigationItem.searchController?.searchBar.searchTextField { return field }
                    controller = c.parent
                }
                responder = next
            }
            return nil
        }
    }
}

extension View {
    func searchHintColor(_ prompt: String) -> some View {
        background(SearchHintColor(prompt: prompt).frame(width: 0, height: 0))
    }
}
