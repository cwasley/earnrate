import SwiftUI
import WidgetKit

// The words the trip's Live Activity and its settings share.
enum ShoppingWords {
    static let waiting = "Watching for stores"
    static let watching = "Watching"
    static let over = "Shopping ended"
    static let tap = "Tap for the card here"
    static let hidden = "Unlock to see the card"
    static let cardForHere = "Card for here"
    static let onPhone = "On your iPhone"
    static let brand = "earnrate"
    static let opens = "Opens earnrate"

    static func until(_ deadline: Date) -> String {
        "Shopping until \(deadline.formatted(date: .omitted, time: .shortened))"
    }
}

// A stop past its ten minutes, the trip's end and a view the system hides
// show nothing of the pick, to VoiceOver either.
enum ShoppingFace: Equatable {
    case waiting(until: Date)
    case timeOnly(until: Date)
    case pick(ShoppingAttributes.Pick)
    case stores(ShoppingAttributes.Pick, ShoppingAttributes.Pick, more: Int?)
    case over
    case expired
    case hidden

    init(_ state: ShoppingAttributes.ContentState, deadline: Date, stale: Bool, redacted: Bool, now: Date = .now) {
        guard now < deadline else {
            self = .over
            return
        }
        switch state {
        case .ended: self = .over
        case .waiting: self = stale ? .over : .waiting(until: deadline)
        case .timeOnly: self = stale ? .over : .timeOnly(until: deadline)
        case .arrived(let pick, _, let second, let more):
            if stale {
                self = .expired
            } else if redacted {
                self = .hidden
            } else if let second {
                self = .stores(pick, second, more: more)
            } else {
                self = .pick(pick)
            }
        }
    }

    var picked: Bool {
        if case .pick = self { return true }
        return false
    }

    // Where a tap opens: a pick, or one the system hides, its store (the
    // app checks the stop is still the one showing); waiting or a stop past
    // its time, Card for here; the trip's end, the app as it was.
    func link(_ state: ShoppingAttributes.ContentState) -> URL? {
        switch (self, state) {
        case (.pick, .arrived(_, let link, nil, _)), (.hidden, .arrived(_, let link, nil, _)): AppLink.pick(link).url
        case (.over, _): nil
        default: AppLink.here.url
        }
    }
}

// The Lock Screen and StandBy, and the expanded Island (`island`, on black).
struct ShoppingLockView: View {
    let face: ShoppingFace
    var island = false
    var height: CGFloat?

    // The system gives a Lock Screen Live Activity at most 160 points.
    static let lockPadding: CGFloat = 16
    static let lockHeight: CGFloat = 160 - 2 * lockPadding
    // The expanded Island is at most 160 points tall too (Apple's HIG:
    // 84 to 160), and its bottom region sits under the camera's 37-point
    // row and above a margin.
    static let islandHeight: CGFloat = 160 - 37 - lockPadding

    var body: some View {
        Group {
            switch face {
            case .waiting(let deadline):
                status(glyph: "bag.fill", title: ShoppingWords.until(deadline), detail: ShoppingWords.waiting)
            case .timeOnly(let deadline):
                status(glyph: "bag.fill", title: ShoppingWords.until(deadline), detail: nil)
            case .pick(let pick):
                HeightBudget(height: height) {
                    ViewThatFits(in: .vertical) {
                        whole(pick)
                        if island {
                            status(glyph: "creditcard.fill", title: pick.name, detail: pick.store, sensitive: true)
                        }
                        if island {
                            status(glyph: "creditcard.fill", title: pick.name, detail: nil, sensitive: true)
                        }
                        status(glyph: "creditcard.fill", title: pick.store, detail: ShoppingWords.tap, sensitive: true)
                    }
                }
            case .stores(let first, let second, let more):
                storeRows(first, second, more: more)
            case .over:
                status(glyph: "bag", title: ShoppingWords.over, detail: nil)
            // Shown until the app next runs, which can be after the trip's
            // hour: it mustn't ask for a tap.
            case .expired:
                status(glyph: "creditcard", title: ShoppingWords.cardForHere, detail: nil)
            case .hidden:
                status(glyph: "creditcard", title: ShoppingWords.hidden, detail: nil)
            }
        }
        // The system gives a Live Activity a fixed height.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private func storeRows(_ first: ShoppingAttributes.Pick, _ second: ShoppingAttributes.Pick, more: Int?) -> some View {
        let text = ShoppingStoreRows(first: first, second: second, more: more, font: .subheadline)
        return HeightBudget(height: height) {
            ViewThatFits(in: .vertical) {
                if !island {
                    ViewThatFits(in: .horizontal) {
                        ShoppingStoreRows(first: first, second: second, more: more, font: .subheadline, withArt: true)
                        text
                    }
                }
                text
                text.dynamicTypeSize(...DynamicTypeSize.large)
            }
        }
    }

    private func whole(_ pick: ShoppingAttributes.Pick) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if !island {
                HStack(alignment: .firstTextBaseline) {
                    Text(pick.store)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer(minLength: 8)
                    brand
                }
            }
            HStack(alignment: .center, spacing: 12) {
                CardDrawing(art: pick.art)
                    .frame(width: island ? 52 : 64)
                VStack(alignment: .leading, spacing: 2) {
                    if island {
                        Text(pick.store)
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(.secondary)
                    }
                    Text(pick.name)
                        .font(.headline)
                        .fixedSize(horizontal: false, vertical: true)
                    Text(pick.line)
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Color("AccentColor"))
                        .fixedSize(horizontal: false, vertical: true)
                    if let limit = pick.limit {
                        Text(limit)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .privacySensitive()
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(pick.spoken)
        .accessibilityHint(ShoppingWords.opens)
    }

    private func status(glyph: String, title: String, detail: String?, sensitive: Bool = false) -> some View {
        HStack(spacing: 12) {
            Image(systemName: glyph)
                .font(.title3)
                .foregroundStyle(Color("AccentColor"))
                .frame(width: 44, height: 44)
                .background(Color("AccentColor").opacity(0.16), in: Circle())
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                if let detail {
                    Text(detail)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !island { brand }
        }
        .privacySensitive(sensitive)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([title, detail].compactMap { $0 }.map(ShoppingAttributes.sentence).joined(separator: " "))
        .accessibilityHint(ShoppingWords.opens)
    }

    private var brand: some View {
        Text(ShoppingWords.brand)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(.secondary)
            .accessibilityHidden(true)
    }
}

struct ShoppingStoreRows: View {
    let first: ShoppingAttributes.Pick
    let second: ShoppingAttributes.Pick
    let more: Int?
    let font: Font
    var withArt = false

    var body: some View {
        VStack(alignment: .leading, spacing: withArt ? 8 : 4) {
            row(first)
            row(second)
            if let more {
                Text("+\(more) more")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .privacySensitive()
        .accessibilityHint(ShoppingWords.opens)
    }

    private func row(_ pick: ShoppingAttributes.Pick) -> some View {
        let store = Text(pick.store).foregroundStyle(.secondary)
        let card = Text(pick.name).fontWeight(.semibold)
        let rate = Text(pick.line).foregroundStyle(Color("AccentColor"))
        return Group {
            if withArt {
                HStack(spacing: 8) {
                    CardDrawing(art: pick.art)
                        .frame(width: 30)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(alignment: .firstTextBaseline, spacing: 0) {
                            store
                            Spacer(minLength: 8)
                            rate
                        }
                        card
                    }
                }
            } else {
                Text("\(store) · \(card) \(rate)")
            }
        }
        .font(font)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(pick.spoken)
    }
}

struct ShoppingIslandMark: View {
    enum Position { case leading, trailing, minimal }

    let face: ShoppingFace
    let position: Position

    var body: some View {
        if case .stores(let first, _, let more) = face {
            let count = 2 + (more ?? 0)
            switch position {
            case .leading: swatch(first.art)
            case .trailing: Text("\(count) stores").font(.system(size: 11, weight: .semibold))
            case .minimal:
                VStack(spacing: 1) {
                    swatch(first.art)
                    Text("\(count) stores").font(.system(size: 8, weight: .semibold))
                }
            }
        } else if position == .leading {
            Image(systemName: "bag.fill")
                .font(ShoppingGlyph.islandFont)
                .foregroundStyle(Color("AccentColor"))
                .accessibilityHidden(true)
        } else {
            ShoppingGlyph(face: face).font(ShoppingGlyph.islandFont)
        }
    }

    private func swatch(_ art: CardArt) -> some View {
        RoundedRectangle(cornerRadius: 2)
            .fill(Color(hex: art.color))
            .frame(width: 14, height: 9)
            .accessibilityHidden(true)
    }
}

// Proposes at most `height` to its view, also when offered no height,
// which ViewThatFits would take as room for its first choice; the view
// keeps its own size.
struct HeightBudget: Layout {
    let height: CGFloat?

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        subviews.first?.sizeThatFits(budgeted(proposal)) ?? .zero
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: budgeted(proposal))
    }

    private func budgeted(_ proposal: ProposedViewSize) -> ProposedViewSize {
        guard let height else { return proposal }
        return ProposedViewSize(width: proposal.width, height: min(proposal.height ?? height, height))
    }
}

// The Island's compact and minimal views and the Watch's Smart Stack and
// CarPlay (`.small`): a glyph and at most a word or two, never the store
// or card.
struct ShoppingGlyph: View {
    static let islandFont = Font.system(size: 14, weight: .semibold)

    let face: ShoppingFace

    var body: some View {
        Image(systemName: face.picked ? "creditcard.fill" : "bag.fill")
            .foregroundStyle(Color("AccentColor"))
            .accessibilityLabel(label)
    }

    var label: String {
        switch face {
        case .waiting: ShoppingWords.waiting
        case .timeOnly(let deadline): ShoppingWords.until(deadline)
        case .over: ShoppingWords.over
        case .pick, .stores, .expired, .hidden: ShoppingWords.cardForHere
        }
    }
}

struct ShoppingSmallView: View {
    let face: ShoppingFace

    var body: some View {
        if case .stores(let first, let second, let more) = face {
            ShoppingStoreRows(first: first, second: second, more: more, font: .caption2)
                .dynamicTypeSize(...DynamicTypeSize.large)
        } else {
            status
        }
    }

    private var status: some View {
        HStack(spacing: 8) {
            ShoppingGlyph(face: face)
                .font(.title3)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 0) {
                Text(title)
                    .font(.headline)
                if let detail {
                    Text(detail)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .lineLimit(2)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .accessibilityElement(children: .combine)
    }

    private var title: String {
        switch face {
        case .waiting: ShoppingWords.watching
        case .timeOnly(let deadline): ShoppingWords.until(deadline)
        case .over: ShoppingWords.over
        case .pick, .stores, .expired, .hidden: ShoppingWords.cardForHere
        }
    }

    private var detail: String? {
        switch face {
        case .waiting(let deadline): "Until \(deadline.formatted(date: .omitted, time: .shortened))"
        case .over, .timeOnly: nil
        case .pick, .stores, .expired, .hidden: ShoppingWords.onPhone
        }
    }
}

#if DEBUG
// Picks as the engine words them (tests/ios-lock-layouts.test.ts checks
// each against `lockPick`), for the layouts' previews and the Debug states.
extension ShoppingAttributes.Pick {
    // A credit with recorded use, on a long card name.
    static let credit = ShoppingAttributes.Pick(
        store: "Lyft",
        name: "Delta SkyMiles Reserve American Express",
        art: CardArt(color: "#2b2d33", chip: "#d9c08a", light: false),
        line: "Uber, Lyft, Curb and Alto credit: $6 left this month",
        limit: "U.S. rides with Uber, Lyft, Curb or Alto."
    )
    // A rate close to its tracked cap.
    static let cap = ShoppingAttributes.Pick(
        store: "Whole Foods Market",
        name: "Amex Blue Cash Preferred",
        art: CardArt(color: "#1d3f7a", chip: "#d9c08a", light: false),
        line: "6% cash back",
        limit: "$80 more spending earns this rate this year."
    )
    // A plain rate with nothing to add.
    static let rate = ShoppingAttributes.Pick(
        store: "Target",
        name: "Citi Double Cash",
        art: CardArt(color: "#6aa7a8", chip: "#d9c08a", light: false),
        line: "2% cash back",
        limit: nil
    )
}

// The states the Debug launches and previews draw, by name.
enum ShoppingFixture: String, CaseIterable {
    case waiting, credit, cap, rate, expired, hidden, over
    case twoStores = "two-stores"

    var state: ShoppingAttributes.ContentState {
        switch self {
        case .waiting, .over: .waiting
        case .credit: .arrived(.credit, link: Self.link)
        case .cap, .hidden, .expired: .arrived(.cap, link: Self.link)
        case .rate: .arrived(.rate, link: Self.link)
        case .twoStores: .arrived(ShoppingAttributes.Pick.cap.withoutLimit, link: Self.link, second: .rate)
        }
    }

    var stale: Bool { self == .expired || self == .over }

    // No trip's stop: a tap opens Card for here.
    static let link = "00000000-0000-0000-0000-000000000000"

    func face(deadline: Date) -> ShoppingFace {
        ShoppingFace(state, deadline: deadline, stale: stale, redacted: self == .hidden, now: deadline.addingTimeInterval(-60))
    }
}
#endif
