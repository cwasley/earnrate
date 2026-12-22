import SwiftUI

// The card-forward look: screens washed with the colors of the cards on
// them, drawn cards with their names on the face, and cards in stacks.

extension CardArt {
    var tone: Color { Color(hex: color) }

    // Black or white, whichever reads better on the card's color. One of
    // the two is always at least 4.5:1, so names on a card stay legible.
    var ink: Color { luminance > 0.179 ? .black : .white }

    var luminance: Double {
        let digits = color.hasPrefix("#") ? String(color.dropFirst()) : color
        let value = UInt64(digits, radix: 16) ?? 0x5c5650
        func linear(_ c: UInt64) -> Double {
            let v = Double(c & 0xff) / 255
            return v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(value >> 16) + 0.7152 * linear(value >> 8) + 0.0722 * linear(value)
    }
}

// A screen's background: earnrate's warm canvas, washed at the top with the
// colors of the cards it's about. A light card over the dark canvas (or a
// dark one over the light) brings the wash too close to the text colors, so
// text that isn't black or white sits on a plate or the surface, never on
// the wash itself.
struct CardBackdrop: View {
    let arts: [CardArt]
    @Environment(\.colorScheme) private var scheme

    static func strength(_ scheme: ColorScheme) -> Double { scheme == .dark ? 0.36 : 0.28 }
    static func first(_ arts: [CardArt]) -> Color { arts.first?.tone ?? Color.ember }

    var body: some View {
        let strength = Self.strength(scheme)
        let first = Self.first(arts)
        let second = arts.dropFirst().first?.tone ?? (arts.isEmpty ? Color.accentColor : first)
        ZStack {
            Color.canvas
            LinearGradient(
                stops: [
                    .init(color: first.opacity(strength), location: 0),
                    .init(color: first.opacity(strength * 0.45), location: 0.3),
                    .init(color: first.opacity(0), location: 0.62),
                ],
                startPoint: .top,
                endPoint: .bottom
            )
            RadialGradient(
                colors: [second.opacity(strength * 0.6), second.opacity(0)],
                center: UnitPoint(x: 1, y: 0),
                startRadius: 0,
                endRadius: 380
            )
        }
        .ignoresSafeArea()
        .animation(.easeInOut(duration: 0.45), value: arts)
    }
}

// The navigation bar in the wash's top color, for a screen whose big
// header scrolls under it, so what's under the bar is hidden rather than
// blurred and cut in half.
private struct WashedBar: ViewModifier {
    let arts: [CardArt]
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content.toolbarBackground(
            Color.canvas.mix(with: CardBackdrop.first(arts), by: CardBackdrop.strength(scheme)),
            for: .navigationBar
        )
    }
}

extension View {
    func cardBackdrop(_ arts: [CardArt]) -> some View {
        scrollContentBackground(.hidden)
            .background { CardBackdrop(arts: arts) }
    }

    func washedBar(_ arts: [CardArt]) -> some View {
        modifier(WashedBar(arts: arts))
    }

    // For a footer that ends a screen: a list leaves room under its last
    // section but none under a footer's last line, which then sat against
    // the floating tab bar.
    func endsList(_ last: Bool = true) -> some View {
        padding(.bottom, last ? 20 : 0)
    }

    // Rows on the backdrop sit on earnrate's warm surface, a row's icon
    // above its words at the accessibility sizes. A button's label in a row
    // keeps its icon beside its words (.titleAndIcon), or a capsule cuts it.
    func surfaceRows() -> some View {
        listRowBackground(Color.surface)
            .labelStyle(RowLabelStyle())
    }

    // A destructive button's words: the system red is too light on the
    // warm surface.
    func destructiveText() -> some View {
        foregroundStyle(Color.destructive)
            .tint(Color.destructive)
    }

    // iOS leaves 17.5pt above a header after a section with no footer, and
    // after a footer before a section with no header. On a 3x screen that
    // sets the rows below on a half pixel, and UIKit rounds each row's frame
    // on its own, so two can end a pixel apart and the canvas shows through.
    func gapOnPixel(headed: Bool, _ applies: Bool = true) -> some View {
        modifier(GapOnPixel(headed: headed, applies: applies))
    }

    // A list with no cards to wash it: the plain canvas. Its sections each
    // take surfaceRows(); on the list itself it never reaches the rows.
    func canvasList() -> some View {
        scrollContentBackground(.hidden)
            .background(Color.canvas)
    }

    // Text laid over the wash: a near-opaque piece of the surface behind it.
    func plate(cornerRadius: CGFloat = 18) -> some View {
        padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Color.surface.opacity(0.9), in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
    }
}

private struct GapOnPixel: ViewModifier {
    let headed: Bool
    let applies: Bool
    @Environment(\.displayScale) private var scale

    func body(content: Content) -> some View {
        let gap = 17.5 * scale
        let top = (headed ? 0 : 17.5) + (gap.rounded(.up) - gap) / scale
        content.listSectionMargins(.top, applies ? top : nil)
    }
}

// A section's title over the wash, in the primary ink, which stays legible
// on any card's wash where the secondary grays don't.
struct SectionTitle: View {
    let title: String

    init(_ title: String) {
        self.title = title
    }

    var body: some View {
        Text(title)
            .font(.headline)
            .foregroundStyle(Color.primary)
            .textCase(nil)
            .accessibilityAddTraits(.isHeader)
    }
}

// A quiet button on the wash: the accent on a capsule of the surface.
struct PlateButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(.subheadline.weight(.semibold))
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(.tint)
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .pill(Color.surface, padding: 9)
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}

// The filled button on the wash: the accent with its own ink.
struct AccentButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .labelStyle(.titleAndIcon)
            .font(.subheadline.weight(.semibold))
            .fixedSize(horizontal: false, vertical: true)
            .foregroundStyle(Color.onAccent)
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .pill(Color.accentColor, padding: 9)
            .opacity(configuration.isPressed ? 0.8 : 1)
    }
}

// A drawn card with its name on the face, and a rate or fee at the right.
// The text on a card stops growing at the larger text sizes, since the card
// itself can't; every screen also says it in text off the card.
struct CardFace: View {
    let art: CardArt
    let name: String
    // Said instead of name where name can't fit, so no word is cut.
    var narrow: String?
    var trailing: String?
    var footer: String?
    let width: CGFloat
    var shine = false
    var sparkle = false
    var lifted = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        CardArtView(art: art, width: width, shine: shine, sparkle: sparkle, scales: false)
            .shadow(
                color: lifted ? art.tone.opacity(scheme == .dark ? 0.45 : 0.4) : .black.opacity(scheme == .dark ? 0.5 : 0.14),
                radius: lifted ? 18 : 4,
                y: lifted ? 10 : 2
            )
            .overlay(alignment: .topLeading) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if let narrow, narrow != name {
                        ViewThatFits(in: .horizontal) {
                            Text(name).lineLimit(1)
                            Text(narrow).lineLimit(1).minimumScaleFactor(0.75)
                        }
                        .font(.subheadline.weight(.semibold))
                    } else {
                        Text(name)
                            .font(.subheadline.weight(.semibold))
                            .lineLimit(1)
                            .minimumScaleFactor(0.75)
                    }
                    Spacer(minLength: 4)
                    if let trailing {
                        Text(trailing)
                            .font(.system(.headline, design: .rounded))
                    }
                }
                .padding(.horizontal, width * 0.055)
                .padding(.top, width * 0.04)
                .padding(.trailing, sparkle ? 10 : 0)
            }
            .overlay(alignment: .bottomTrailing) {
                if let footer {
                    Text(footer)
                        .font(.caption.weight(.medium))
                        .padding(.horizontal, width * 0.055)
                        .padding(.bottom, width * 0.045)
                }
            }
            .foregroundStyle(art.ink)
            .dynamicTypeSize(...DynamicTypeSize.xLarge)
    }
}

// The pick tips with the phone, a few degrees, as the light moves across it.
struct CardTilt: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private var light: CardLight { CardLight.shared }

    func body(content: Content) -> some View {
        let on = light.live && !reduceMotion
        content
            .rotation3DEffect(.degrees(on ? Double(light.tilt.x) * 7 : 0), axis: (x: 0, y: 1, z: 0), perspective: 0.5)
            .rotation3DEffect(.degrees(on ? Double(-light.tilt.y) * 5 : 0), axis: (x: 1, y: 0, z: 0), perspective: 0.5)
    }
}

// Measures the width a row has, for cards sized to the screen.
private struct Measured: ViewModifier {
    @Binding var width: CGFloat

    func body(content: Content) -> some View {
        content.onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }
}

extension View {
    func measuredWidth(_ width: Binding<CGFloat>) -> some View {
        modifier(Measured(width: width))
    }
}

// A few drawn cards fanned like a hand, the front one catching the light
// with the pick's sparkle, for the welcome and an empty wallet.
struct CardFan: View {
    let arts: [CardArt]
    var width: CGFloat = 190
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var open = false

    var body: some View {
        let shown = Array(arts.prefix(3))
        let count = shown.count
        ZStack {
            ForEach(Array(shown.enumerated()), id: \.offset) { i, art in
                let spread = Double(i) - Double(count - 1) / 2
                let front = i == count - 1
                CardArtView(art: art, width: width, shine: front, sparkle: front, scales: false)
                    .shadow(color: art.tone.opacity(0.45), radius: 16, y: 10)
                    .rotationEffect(.degrees(open ? spread * 14 : 0), anchor: .bottom)
                    .offset(x: open ? spread * width * 0.3 : 0, y: open ? abs(spread) * 10 : 0)
            }
        }
        .frame(height: width)
        .accessibilityHidden(true)
        .onAppear {
            if reduceMotion {
                open = true
            } else {
                withAnimation(.spring(response: 0.7, dampingFraction: 0.7).delay(0.15)) { open = true }
            }
        }
    }
}

// The top of My wallet: the stack, then its buttons. With the Deals block
// under it (`short`), four cards or more take less room, and "2 more cards"
// shares a row with the card page; three or fewer never change.
struct WalletStack: View {
    let home: WalletHome
    let short: Bool
    let open: (String, SettingsFocus?) -> Void
    let page: (String) -> Void
    let remove: (CardRow) -> Void
    @Binding var all: Bool
    @Binding var front: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var frontCard: WalletHome.Held? {
        home.cards.first { $0.id == front } ?? home.cards.first
    }

    var body: some View {
        let short = short && home.cards.count >= 4
        VStack(spacing: 6) {
            WalletDeck(
                cards: home.cards,
                limit: all ? nil : home.deckShown,
                short: short,
                open: { open($0.card.id, nil) },
                page: { page($0.id) },
                remove: remove,
                front: $front
            )
            if !short { more }
            if let held = frontCard {
                let shared = short && home.deckMore != nil
                if !shared || held.hasControls {
                    FrontControls(
                        held: held,
                        cardPage: shared ? nil : home.cardPage,
                        open: { open(held.card.id, nil) },
                        renewal: { open(held.card.id, .anniversary) },
                        page: { page(held.card.id) }
                    )
                    .padding(.vertical, 2)
                }
                if shared {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 14) { sharedRow(held) }
                        VStack(spacing: 8) { sharedRow(held) }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
    }

    @ViewBuilder private func sharedRow(_ held: WalletHome.Held) -> some View {
        more
        Button(home.cardPage) { page(held.card.id) }
            .buttonStyle(PlateButtonStyle())
    }

    @ViewBuilder private var more: some View {
        if let more = home.deckMore {
            Button {
                withAnimation(reduceMotion ? nil : .spring(response: 0.5, dampingFraction: 0.8)) { all.toggle() }
            } label: {
                Label(all ? home.deckFewer : more, systemImage: all ? "chevron.up" : "chevron.down")
                    .labelStyle(.titleAndIcon)
                    .font(.footnote.weight(.semibold))
            }
            .buttonStyle(.borderless)
            .tint(Color.primary)
        }
    }
}

private extension WalletHome.Held {
    var hasControls: Bool { note != nil || ask || renewal != nil }
}

// Under the deck: what the front card is waiting for, the ask for its
// renewal date, and its page. (A tap on the card itself opens its settings.)
// Bonus progress is a long line, so with the renewal ask it takes its own
// row and the two short buttons share the next.
private struct FrontControls: View {
    @Environment(\.dynamicTypeSize) private var size
    let held: WalletHome.Held
    let cardPage: String? // nil where the card page's button is elsewhere
    let open: () -> Void
    let renewal: () -> Void
    let page: () -> Void

    private var split: Bool { held.note != nil && held.renewal != nil }

    var body: some View {
        VStack(spacing: 8) {
            if split { main }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { rest }
                VStack(spacing: 8) { rest }
            }
        }
        .frame(maxWidth: .infinity)
    }

    @ViewBuilder private var main: some View {
        if let note = held.note {
            // The bonus line is wider than the deck: one line, shrunk to
            // fit, up to XL; from XXL it wraps instead.
            Button(action: open) {
                Text(note)
                    .lineLimit(size >= .xxLarge ? nil : 1)
                    .minimumScaleFactor(size >= .xxLarge ? 1 : 0.5)
            }
            .buttonStyle(AccentButtonStyle())
        } else if held.ask {
            Button(held.action, action: open)
                .buttonStyle(AccentButtonStyle())
        }
    }

    @ViewBuilder private var rest: some View {
        if !split { main }
        if let ask = held.renewal {
            Button(ask, action: renewal)
                .buttonStyle(PlateButtonStyle())
        }
        if let cardPage {
            Button(cardPage, action: page)
                .buttonStyle(PlateButtonStyle())
        }
    }
}

// My wallet's cards as a stack, like Apple Wallet: the front card whole,
// the others' top edges above it with their names. A tap brings one to the
// front; a tap on the front card opens its settings. VoiceOver gets each
// card's settings, page and removal as actions, so nothing needs the card
// brought forward first.
struct WalletDeck: View {
    let cards: [WalletHome.Held]
    // At most this many stacked: the front card and the next ones.
    var limit: Int?
    // Smaller cards, closer together, to leave room for what's under them.
    var short = false
    let open: (WalletHome.Held) -> Void
    let page: (CardRow) -> Void
    let remove: (CardRow) -> Void
    @Binding var front: String?

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @ScaledMetric(relativeTo: .subheadline) private var scaledBand: CGFloat = 38
    @State private var width: CGFloat = 340

    private var frontId: String? {
        if let front, cards.contains(where: { $0.id == front }) { return front }
        return cards.first?.id
    }

    // Back to front: the others in the wallet's order, then the front card.
    private var order: [WalletHome.Held] {
        let others = cards.filter { $0.id != frontId }
        let shown = limit.map { Array(others.prefix(max($0 - 1, 0))) } ?? others
        return shown + cards.filter { $0.id == frontId }
    }

    var body: some View {
        let cardWidth = min(width - 40, 320) * (short ? 0.875 : 1)
        let cardHeight = (cardWidth * 54 / 86).rounded()
        let stack = order
        let band = min(scaledBand, cardHeight * 0.22, short || stack.count > 6 ? 30 : .infinity)
        Color.clear
            .frame(height: band * CGFloat(max(stack.count - 1, 0)) + cardHeight)
            .measuredWidth($width)
            .overlay(alignment: .top) {
                ZStack(alignment: .top) {
                    ForEach(Array(stack.enumerated()), id: \.element.id) { position, held in
                        let isFront = held.id == frontId
                        let depth = stack.count - 1 - position
                        // A Menu, not .contextMenu: here a context menu
                        // never opened, and letting go fired the tap, so a
                        // long press opened the card's settings.
                        Menu {
                            Button("Card page", systemImage: "creditcard") { page(held.card) }
                            Button("Remove", systemImage: "minus.circle", role: .destructive) { remove(held.card) }
                        } label: {
                            CardFace(
                                art: held.card.art,
                                name: held.card.shortName,
                                narrow: held.card.narrowName,
                                footer: isFront ? held.card.fee : nil,
                                width: cardWidth,
                                shine: isFront,
                                lifted: isFront
                            )
                        } primaryAction: {
                            if isFront {
                                open(held)
                            } else {
                                withAnimation(reduceMotion ? nil : .spring(response: 0.5, dampingFraction: 0.78)) {
                                    front = held.id
                                }
                            }
                        }
                        .menuStyle(.button)
                        .buttonStyle(DeckPress())
                        .scaleEffect(1 - CGFloat(depth) * 0.025, anchor: .top)
                        .offset(y: CGFloat(position) * band)
                        .zIndex(Double(position))
                        .accessibilityLabel(held.card.shortName)
                        .accessibilityValue([held.card.fee, held.note, held.renewal].compactMap { $0 }.joined(separator: ". "))
                        .accessibilityHint(isFront ? "Opens its settings" : "Brings it to the front")
                        .accessibilityAction(named: "Settings") { open(held) }
                        .accessibilityAction(named: "Card page") { page(held.card) }
                        .accessibilityAction(named: "Remove") { remove(held.card) }
                        .accessibilitySortPriority(Double(cards.count - (cards.firstIndex { $0.id == held.id } ?? 0)))
                    }
                }
                .frame(width: cardWidth)
            }
            .sensoryFeedback(.selection, trigger: front)
    }
}

// A card pressed in the deck sinks a little.
private struct DeckPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.985 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}

struct AnswerHero: View {
    let pick: Answer.Pick
    var deal: DealBox?
    let usedLabel: String?
    let used: (RecordTarget) -> Void
    @Environment(\.dynamicTypeSize) private var size

    private var warnings: [String] {
        guard pick.detail.isCost else { return pick.warnings }
        return pick.warnings.map {
            $0.replacingOccurrences(of: #", so it nets [^,]+%\.$"#, with: ".", options: .regularExpression)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            NavigationLink(value: Route.card(pick.cardId)) {
                let layout = size.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                    : AnyLayout(HStackLayout(alignment: .center, spacing: 12))
                layout {
                    CardArtView(art: pick.art, width: size.isAccessibilitySize ? 56 : 114, shine: true, scales: false)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(pick.compact?.bonusLead == nil ? pick.label : "For the welcome bonus")
                            .font(.caption2.weight(.bold))
                            .textCase(.uppercase)
                            .tracking(0.8)
                            .foregroundStyle(.tint)
                            .fixedSize(horizontal: false, vertical: true)
                        WholeWords(pick.name, narrow: pick.narrowName)
                            .font(.headline)
                            .foregroundStyle(Color.primary)
                            .fixedSize(horizontal: false, vertical: true)
                        let parts = pick.detail.split(separator: ", ", maxSplits: 1)
                        let hasAmount = parts.count == 2 && parts[1].hasPrefix("about $")
                        WholeWords(hasAmount ? String(parts[0]) : pick.detail)
                            .font(.figure(.title))
                            .foregroundStyle(pick.detail.isCost ? Color.caution : Color.primary)
                            .fixedSize(horizontal: false, vertical: true)
                        if hasAmount {
                            WholeWords(String(parts[1]))
                                .font(.figure(.subheadline, weight: .semibold))
                                .foregroundStyle(pick.detail.isCost ? Color.caution : Color.inkSecondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            .navigationLinkIndicatorVisibility(.hidden)

            let conditions = [pick.notWith, pick.site].compactMap { $0 }
                + (pick.compact?.conditions ?? [])
                + pick.siteLines
                + [pick.ends, pick.compact?.bonusLead ?? pick.because].compactMap { $0 }
            if !conditions.isEmpty || !warnings.isEmpty {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(conditions, id: \.self) { Text($0) }
                    ForEach(warnings, id: \.self) { warning in
                        Label(warning, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(Color.caution)
                    }
                }
                .font(.subheadline)
                .foregroundStyle(Color.primary)
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.accentColor.opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
            if let deal { deal }
            if let usedLabel {
                UsedButton(label: usedLabel, name: pick.name) {
                    used(RecordTarget(cardId: pick.cardId, name: pick.name, art: pick.art, beatsEveryday: pick.beatsEveryday))
                }
            }
        }
        .multilineTextAlignment(.leading)
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}
