import SwiftUI

// A rank on the earnrate score's ladder, as the engine writes it.
enum ScoreRank: String, CaseIterable, Identifiable, Codable, Sendable {
    case one = "1x"
    case two = "2x"
    case three = "3x"
    case four = "4x"
    case five = "5x"
    case ten = "10x"

    var id: String { rawValue }

    // 1 for 1x up to 6 for 10x: how many of the badge's dots are lit.
    var place: Int { (Self.allCases.firstIndex(of: self) ?? 0) + 1 }

    fileprivate var number: String { String(rawValue.dropLast()) }

    fileprivate var colors: (top: Color, bottom: Color, ink: Color) {
        switch self {
        case .one: (Color(hex: "#fbf3ed"), Color(hex: "#f1e2d4"), Color(hex: "#7f4119"))
        case .two: (Color(hex: "#f1bd94"), Color(hex: "#e6a574"), Color(hex: "#4a2410"))
        case .three: (Color(hex: "#a86127"), Color(hex: "#9f561b"), Color(hex: "#fff8f1"))
        case .four: (Color(hex: "#7f4119"), Color(hex: "#63300f"), Color(hex: "#fde9d9"))
        case .five: (Color(hex: "#2e1b11"), Color(hex: "#1c0f08"), Color(hex: "#f1bd94"))
        case .ten: (Color(hex: "#0b0b0c"), Color(hex: "#000000"), Color(hex: "#ffffff"))
        }
    }

    // Seconds between shines; none at 1x.
    fileprivate var shinePeriod: Double? {
        switch self {
        case .one: nil
        case .two: 7
        case .three: 5.5
        case .four: 4.5
        case .five: 3.5
        case .ten: 3
        }
    }

    // Dark enough to need an edge on a dark background.
    fileprivate var dark: Bool { self == .five || self == .ten }
}

// The earnrate rank badge: a small card with "earnrate", six dots and the
// rank's multiplier. It shows the rank, never the score.
//
// `reveal`: the number rolls up to the rank once when the badge appears,
// from 1x or from `from`, and again from 1x if its rank changes while it
// shows. Pass it only the first time someone sees this rank. `minted`: it
// takes the place of `ScoreBadgeMinting`'s blank card, so it prints its
// color over the blank first (a plain fade under Reduce Motion), then rolls
// if it reveals. `held`: the print and roll wait until it turns false, and
// while the app isn't active, so they never play under a sheet or unseen.
// `still`: no motion at all, for drawing into a picture with ImageRenderer.
struct ScoreBadge: View {
    enum Size: CaseIterable, Hashable {
        case small, regular, large

        var scale: CGFloat {
            switch self {
            case .small: 92 / 140
            case .regular: 1
            case .large: 2
            }
        }

        var width: CGFloat { 140 * scale }
        var height: CGFloat { 89 * scale }
    }

    let rank: ScoreRank
    let size: Size
    let reveal: Bool
    let from: ScoreRank?
    let held: Bool
    let still: Bool
    fileprivate var shadow = true

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.scenePhase) private var scenePhase
    @State private var rolled: Double
    @State private var sweep: CGFloat = -1
    @State private var visible = true
    // The blank card is drawn over the badge until its print or fade ends;
    // `printed` runs 0 to 1 across it. A flag apart from the animated value,
    // which reads 1 as soon as the animation starts.
    @State private var blank: Bool
    @State private var printed: Double = 0
    @State private var printSweep: CGFloat = -0.33
    // Printed by a shine with the roll after it; otherwise the blank fades.
    @State private var prints: Bool

    init(rank: ScoreRank, size: Size = .regular, reveal: Bool = false, from: ScoreRank? = nil, minted: Bool = false, held: Bool = false, still: Bool = false) {
        self.rank = rank
        self.size = size
        self.reveal = reveal
        self.from = from
        self.held = held
        self.still = still
        _rolled = State(initialValue: reveal && !still ? 0 : 1)
        _blank = State(initialValue: minted && !still)
        _prints = State(initialValue: minted && !still)
    }

    // The large badge as a picture, at `scale` pixels a point, with no
    // shadow; `dark` only outlines the darkest ranks, as on screen.
    @MainActor
    static func image(rank: ScoreRank, scale: CGFloat = 3, dark: Bool = false) -> UIImage? {
        var badge = ScoreBadge(rank: rank, size: .large, still: true)
        badge.shadow = false
        let renderer = ImageRenderer(content: badge.environment(\.colorScheme, dark ? .dark : .light))
        renderer.scale = scale
        renderer.isOpaque = false
        return renderer.uiImage
    }

    private var motion: Bool { !still && !reduceMotion }
    private var moving: Bool { motion && visible && scenePhase == .active }
    private var paused: Bool { held || scenePhase != .active }

    var body: some View {
        Group {
            if rank == .ten && motion {
                TimelineView(.animation(minimumInterval: 1.0 / 30, paused: !moving)) { context in
                    let t = context.date.timeIntervalSinceReferenceDate
                    card(foil: t.truncatingRemainder(dividingBy: 5) / 5, glow: t.truncatingRemainder(dividingBy: 7) / 7)
                }
            } else {
                card(foil: 0, glow: 0)
            }
        }
        .frame(width: size.width, height: size.height)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("earnrate rank \(rank.rawValue)")
        .onScrollVisibilityChange(threshold: 0.01) { visible = $0 }
        .onAppear {
            visible = true
            if !paused { begin() }
        }
        // Once the sheet has gone, or the app is back, at once.
        .onChange(of: paused) {
            if !paused && visible { begin(delay: 0) }
        }
        .onDisappear { visible = false }
        .onChange(of: rank) {
            guard reveal else { return }
            rolled = 0
            // On the next update, so the roll starts from 1x on screen; held,
            // once it's let go.
            if !paused && visible { Task { roll() } }
        }
        .task(id: moving && rank.shinePeriod != nil) { await shine() }
    }

    private func card(foil: Double, glow: Double) -> some View {
        let s = size.scale
        let corner = 13 * s
        let shape = RoundedRectangle(cornerRadius: corner, style: .continuous)
        let colors = rank.colors
        let printing = blank && prints && motion
        return BadgeFace(
            rank: rank,
            from: from ?? .one,
            scale: s,
            rolled: motion ? rolled : 1,
            foil: foil,
            numberShown: !printing
        )
        .frame(width: size.width, height: size.height)
        .background {
            ZStack {
                LinearGradient(
                    colors: [colors.top, colors.bottom],
                    startPoint: UnitPoint(x: 0.136, y: -0.181),
                    endPoint: UnitPoint(x: 0.864, y: 1.181)
                )
                if rank == .ten {
                    Rectangle()
                        .fill(Foil.gradient(phase: glow))
                        .blendMode(.screen)
                        .opacity(0.09)
                }
            }
        }
        .overlay {
            if blank {
                if prints && motion {
                    MintBlank(scale: s, lit: nil)
                        .mask(alignment: .trailing) {
                            Rectangle().frame(width: size.width * (1 - printed))
                        }
                } else {
                    MintBlank(scale: s, lit: nil)
                        .opacity(1 - printed)
                }
            }
        }
        .overlay {
            if printing {
                Shine(sweep: printSweep)
            } else if rank.shinePeriod != nil && motion {
                Shine(sweep: sweep)
            }
        }
        .clipShape(shape)
        .overlay {
            shape.strokeBorder(
                LinearGradient(
                    stops: [
                        .init(color: .white.opacity(0.25), location: 0),
                        .init(color: .white.opacity(0), location: 1.6 / size.height),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                ),
                lineWidth: 1
            )
        }
        .overlay {
            if rank.dark && colorScheme == .dark {
                shape.strokeBorder(.white.opacity(0.2), lineWidth: 0.75)
            }
        }
        .shadow(color: .black.opacity(shadow ? 0.25 : 0), radius: 5 * s, x: 0, y: 5 * s)
    }

    private func begin(delay: Double = 0.35) {
        if blank {
            printColor()
        } else if rolled < 1 {
            roll(delay: delay)
        }
    }

    // Longer the more ranks it climbs: from 1x, as many as the rank's place.
    private func roll(delay: Double = 0.35) {
        guard motion else {
            rolled = 1
            return
        }
        let ranks = abs(rank.place - (from?.place ?? 0))
        withAnimation(.timingCurve(0.2, 0.9, 0.2, 1, duration: 0.45 + 0.25 * Double(ranks)).delay(delay)) {
            rolled = 1
        }
    }

    // The last shine prints the rank's color across the blank card, left to
    // right, and the roll starts as it ends.
    private func printColor() {
        guard prints && motion else {
            withAnimation(.easeOut(duration: 0.4)) { printed = 1 } completion: { blank = false }
            if rolled < 1 { roll() }
            return
        }
        withAnimation(.easeInOut(duration: 0.6)) {
            printed = 1
            printSweep = 0.33
        } completion: {
            blank = false
            if rolled < 1 { roll(delay: 0) }
        }
    }

    // One shine across the card each period, after a pause; nothing runs
    // between shines or while the badge is off screen.
    private func shine() async {
        defer { resetSweep() }
        guard moving, let period = rank.shinePeriod else { return }
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(period * 0.55))
            if Task.isCancelled { return }
            withAnimation(.easeInOut(duration: period * 0.45)) { sweep = 1 }
            try? await Task.sleep(for: .seconds(period * 0.45))
            if Task.isCancelled { return }
            resetSweep()
        }
    }

    private func resetSweep() {
        var instant = Transaction()
        instant.disablesAnimations = true
        withTransaction(instant) { sweep = -1 }
    }
}

// Where the badge goes before there's a rank: its shape, outlined, at its
// size.
struct ScoreBadgeOutline: View {
    let size: ScoreBadge.Size

    var body: some View {
        RoundedRectangle(cornerRadius: 13 * size.scale, style: .continuous)
            .strokeBorder(Color.inkSecondary.opacity(0.35), lineWidth: 1.5)
            .frame(width: size.width, height: size.height)
            .accessibilityHidden(true)
    }
}

// While a first score is worked out: a blank badge with "earnrate" on it.
// The badge's shine crosses it every 1.7 seconds and one dot runs along the
// six, a loader rather than a count. Under Reduce Motion there's no shine
// and the dot steps from one to the next. The badge that lands takes its
// place with `minted`.
struct ScoreBadgeMinting: View {
    let size: ScoreBadge.Size

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var start = Date.now
    @State private var visible = true

    private static let shineEvery = 1.7
    private static let shineFor = 1.2
    private static let dotEvery = 0.26

    var body: some View {
        let s = size.scale
        let shape = RoundedRectangle(cornerRadius: 13 * s, style: .continuous)
        TimelineView(.animation(minimumInterval: reduceMotion ? Self.dotEvery / 2 : 1.0 / 30, paused: !visible || scenePhase != .active)) { context in
            let t = max(0, context.date.timeIntervalSince(start))
            let shine = t.truncatingRemainder(dividingBy: Self.shineEvery) / Self.shineFor
            MintBlank(scale: s, lit: Int(t / Self.dotEvery) % 8)
                .overlay {
                    if !reduceMotion && shine <= 1 {
                        Shine(sweep: -1 + 2 * Self.easeInOut(shine))
                    }
                }
                .clipShape(shape)
        }
        .overlay {
            shape.strokeBorder(
                LinearGradient(
                    stops: [
                        .init(color: .white.opacity(0.25), location: 0),
                        .init(color: .white.opacity(0), location: 1.6 / size.height),
                    ],
                    startPoint: .top,
                    endPoint: .bottom
                ),
                lineWidth: 1
            )
        }
        .shadow(color: .black.opacity(0.25), radius: 5 * s, x: 0, y: 5 * s)
        .frame(width: size.width, height: size.height)
        .accessibilityHidden(true)
        .onScrollVisibilityChange(threshold: 0.01) { visible = $0 }
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }

    private static func easeInOut(_ x: Double) -> Double {
        x < 0.5 ? 2 * x * x : 1 - pow(-2 * x + 2, 2) / 2
    }
}

// The badge before it's printed: blank card stock, "earnrate", the six dots
// (`lit`: the one a loader has reached, 6 and 7 being a pause; nil for
// none) and a bar where the number goes.
private struct MintBlank: View {
    let scale: CGFloat
    let lit: Int?

    @Environment(\.colorScheme) private var colorScheme

    private var colors: (top: Color, bottom: Color, ink: Color) {
        colorScheme == .dark
            ? (Color(hex: "#2d241e"), Color(hex: "#1f1813"), Color(hex: "#d8ccc2").opacity(0.6))
            : (Color(hex: "#efe5db"), Color(hex: "#e3d6c9"), Color(hex: "#45382f").opacity(0.45))
    }

    private var brandSize: CGFloat { max(12 * scale, 9) }

    private func dot(_ i: Int) -> Double {
        guard let lit else { return 0.22 }
        return i == lit ? 1 : i == lit - 1 ? 0.55 : 0.22
    }

    var body: some View {
        let s = scale
        let colors = colors
        LinearGradient(
            colors: [colors.top, colors.bottom],
            startPoint: UnitPoint(x: 0.136, y: -0.181),
            endPoint: UnitPoint(x: 0.864, y: 1.181)
        )
        .overlay(alignment: .topLeading) {
            Text("earnrate")
                .font(.system(size: brandSize, weight: .semibold))
                .kerning(0.01 * brandSize)
                .foregroundStyle(colors.ink)
                .fixedSize()
                .alignmentGuide(.top) { $0[.firstTextBaseline] - (11 * s + 0.95 * brandSize) }
                .alignmentGuide(.leading) { $0[.leading] - 13 * s }
        }
        .overlay(alignment: .topTrailing) {
            HStack(spacing: 3 * s) {
                ForEach(0..<6, id: \.self) { i in
                    Circle()
                        .fill(colors.ink.opacity(dot(i)))
                        .frame(width: max(5 * s, 3.5), height: max(5 * s, 3.5))
                }
            }
            .padding(.top, 14 * s)
            .padding(.trailing, 12 * s)
        }
        .overlay(alignment: .bottomLeading) {
            Capsule()
                .fill(colors.ink.opacity(0.35))
                .frame(width: 44 * s, height: 7 * s)
                .padding(.leading, 13 * s)
                .padding(.bottom, 19 * s)
        }
        .accessibilityHidden(true)
    }
}

// The badge's marks, laid out in the 140 × 89 design's points times
// `scale`. Animatable so the roll moves the number and the dots together.
private struct BadgeFace: View, Animatable {
    let rank: ScoreRank
    // Where the roll starts.
    var from: ScoreRank = .one
    let scale: CGFloat
    var rolled: Double
    let foil: Double
    // Off while the color prints: the number appears once it has.
    var numberShown = true

    var animatableData: Double {
        get { rolled }
        set { rolled = newValue }
    }

    private var numberSize: CGFloat { 40 * scale }
    // The brand stays readable on the small badge.
    private var brandSize: CGFloat { max(12 * scale, 9) }
    private var ladder: [ScoreRank] { Array(ScoreRank.allCases.prefix(max(rank.place, from.place))) }
    private var step: Double { Double(from.place - 1) + rolled * Double(rank.place - from.place) }

    var body: some View {
        let s = scale
        let ink = rank.colors.ink
        let lit = rolled >= 1 ? rank.place : Int(step.rounded()) + 1
        Color.clear
            .overlay(alignment: .topLeading) {
                Text("earnrate")
                    .font(.system(size: brandSize, weight: .semibold))
                    .kerning(0.01 * brandSize)
                    .foregroundStyle(rank == .ten ? AnyShapeStyle(Foil.gradient(phase: foil)) : AnyShapeStyle(ink))
                    .fixedSize()
                    .alignmentGuide(.top) { $0[.firstTextBaseline] - (11 * s + 0.95 * brandSize) }
                    .alignmentGuide(.leading) { $0[.leading] - 13 * s }
            }
            .overlay(alignment: .topTrailing) {
                HStack(spacing: 3 * s) {
                    ForEach(0..<6, id: \.self) { i in
                        Circle()
                            .fill(ink.opacity(i < lit ? 1 : 0.22))
                            .frame(width: max(5 * s, 3.5), height: max(5 * s, 3.5))
                    }
                }
                .padding(.top, 14 * s)
                .padding(.trailing, 12 * s)
            }
            .overlay(alignment: .bottomLeading) {
                number
                    .opacity(numberShown ? 1 : 0)
                    .alignmentGuide(.bottom) { $0[.bottom] + 14.8 * s - 0.1 * numberSize }
                    .alignmentGuide(.leading) { $0[.leading] - 13 * s }
            }
    }

    // A window one row tall; during the roll a column of the ladder's
    // numbers slides up through it.
    private var number: some View {
        let rows = rolled >= 1 ? [rank] : ladder
        let offset = rolled >= 1 ? 0 : -step * numberSize
        return VStack(spacing: 0) {
            ForEach(rows) { r in
                Color.clear
                    .frame(width: 114 * scale, height: numberSize)
                    .overlay(alignment: .bottomLeading) {
                        multiplier(r)
                            .fixedSize()
                            .alignmentGuide(.bottom) { $0[.lastTextBaseline] + 0.1 * numberSize }
                    }
            }
        }
        .offset(y: offset)
        .frame(width: 114 * scale, height: numberSize, alignment: .top)
        .clipped()
    }

    private func multiplier(_ r: ScoreRank) -> some View {
        var digits = AttributedString(r.number)
        digits.font = .system(size: numberSize, weight: .heavy)
        if r.number.count > 1 {
            let last = digits.characters.index(before: digits.endIndex)
            digits[digits.startIndex..<last].kern = -0.04 * numberSize
        }
        var x = AttributedString("x")
        x.font = .system(size: numberSize * 0.62, weight: .heavy)
        let style = rank == .ten
            ? AnyShapeStyle(Foil.gradient(phase: foil))
            : AnyShapeStyle(rank.colors.ink)
        return Text(digits + x).foregroundStyle(style)
    }
}

// The copper foil the 10x badge's text is printed in. It drifts one period
// (three times the width it fills) every cycle of `phase`, as the mockup's
// background-size 300% does.
private enum Foil {
    static let colors = ["#f1bd94", "#fff3e6", "#e08a45", "#ffd9b8", "#c9742f"].map { Color(hex: $0) }

    static func gradient(phase: Double, periods: Int = 2) -> LinearGradient {
        var stops: [Gradient.Stop] = []
        let count = colors.count * periods
        for i in 0...count {
            stops.append(.init(color: colors[i % colors.count], location: Double(i) / Double(count)))
        }
        let start = -3 * Double(periods - 1) + 3 * phase
        return LinearGradient(
            stops: stops,
            startPoint: UnitPoint(x: start, y: 0.5),
            endPoint: UnitPoint(x: start + 3 * Double(periods), y: 0.5)
        )
    }
}

// The light that crosses the card: a soft band at the mockup's 105°, in a
// box 2.2 times the card's width, moved from -70% to 70% of that width.
private struct Shine: View {
    let sweep: CGFloat

    var body: some View {
        GeometryReader { box in
            let w = box.size.width * 2.2
            LinearGradient(
                stops: [
                    .init(color: .white.opacity(0), location: 0.42),
                    .init(color: .white.opacity(0.4), location: 0.5),
                    .init(color: .white.opacity(0), location: 0.58),
                ],
                startPoint: UnitPoint(x: -0.017, y: 0.157),
                endPoint: UnitPoint(x: 1.017, y: 0.843)
            )
            .frame(width: w, height: box.size.height * 1.4)
            .position(x: box.size.width / 2, y: box.size.height / 2)
            .offset(x: sweep * 0.7 * w)
        }
        .allowsHitTesting(false)
    }
}

#if DEBUG
// `-EarnrateOpen debug:badges`: every rank at every size, a button that
// plays the reveal, one badge that moves up a rank on a tap, and the large
// badge as the picture `image` draws.
// `debug:badges-large` opens it scrolled to the large ones.
struct ScoreBadgeGallery: View {
    var startAtLarge = false
    @State private var round = 0
    @State private var climb = ScoreRank.one

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    Text("Rank badges")
                        .font(.title2.bold())
                    Button("Play reveal") { round += 1 }
                        .buttonStyle(.borderedProminent)
                    Button("Move up a rank") {
                        let ranks = ScoreRank.allCases
                        climb = ranks[(ranks.firstIndex(of: climb)! + 1) % ranks.count]
                    }
                    .buttonStyle(.bordered)
                    ScoreBadge(rank: climb, reveal: true)
                    ForEach(ScoreBadge.Size.allCases, id: \.self) { size in
                        Text(label(size))
                            .font(.headline)
                            .id(size)
                        LazyVGrid(
                            columns: [GridItem(.adaptive(minimum: size.width), spacing: 12, alignment: .leading)],
                            alignment: .leading,
                            spacing: 16
                        ) {
                            ForEach(ScoreRank.allCases) { rank in
                                ScoreBadge(rank: rank, size: size, reveal: round > 0)
                                    .id("\(rank.rawValue)-\(round)")
                            }
                        }
                    }
                    Text("As a picture")
                        .font(.headline)
                    ForEach([ScoreRank.four, .ten]) { rank in
                        if let image = ScoreBadge.image(rank: rank) {
                            Image(uiImage: image)
                                .resizable()
                                .frame(width: ScoreBadge.Size.large.width, height: ScoreBadge.Size.large.height)
                        }
                    }
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Color(uiColor: .systemBackground))
            .onAppear {
                if startAtLarge { proxy.scrollTo(ScoreBadge.Size.large, anchor: .top) }
            }
        }
    }

    private func label(_ size: ScoreBadge.Size) -> String {
        switch size {
        case .small: "Small"
        case .regular: "Regular"
        case .large: "Large"
        }
    }
}
#endif
