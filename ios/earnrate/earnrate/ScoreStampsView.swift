import SwiftUI

// The year's four quarterly stamps on the score screen, with this quarter's
// progress. A stamp is a quarter whose activations and picks were all done
// (`ScoreHistory.stamps`). Hidden while credits are unanswered, and when
// there's nothing to stamp this quarter and no stamp this year.
struct ScoreStampsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    let score: WalletScore

    init(score: WalletScore) {
        self.score = score
    }

    // "2026-Q4"
    private var current: (year: String, quarter: Int) {
        if let id = score.quarter?.id, let parsed = Self.parse(id) { return parsed }
        let today = Day.text(.now)
        let month = Int(today.dropFirst(5).prefix(2)) ?? 1
        return (String(today.prefix(4)), (month - 1) / 3 + 1)
    }

    private var stamped: Set<Int> {
        let year = current.year
        return Set(stamps.compactMap { Self.parse($0) }.filter { $0.year == year }.map(\.quarter))
    }

    private var stamps: [String] {
        #if DEBUG
        if model.screenshotDetail == "score-stamps" { return ["\(current.year)-Q1", "\(current.year)-Q3"] }
        #endif
        return ScoreHistory.shared.stamps
    }

    var body: some View {
        if score.state == .ready, score.quarter != nil || !stamped.isEmpty {
            VStack(alignment: .leading, spacing: 14) {
                if let quarter = score.quarter {
                    heading(quarter)
                }
                HStack(alignment: .top, spacing: 8) {
                    ForEach(1...4, id: \.self) { number in
                        Stamp(number: number, state: state(number), progress: progress)
                            .frame(maxWidth: .infinity)
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(label(number))
                    }
                }
            }
            .padding(.vertical, 6)
        }
    }

    private func heading(_ quarter: WalletScore.Quarter) -> some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
            : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        return layout {
            Text(quarter.title)
                .font(.body.weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
            if !size.isAccessibilitySize { Spacer(minLength: 0) }
            Text(quarter.text)
                .font(.figure(.subheadline, weight: .semibold))
                .foregroundStyle(quarter.done ? AnyShapeStyle(.tint) : AnyShapeStyle(Color.inkSecondary))
                .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }

    // How much of this quarter's to-dos are done, 0…1.
    private var progress: Double {
        guard let quarter = score.quarter, quarter.due > 0 else { return 0 }
        return Double(quarter.due - quarter.open) / Double(quarter.due)
    }

    private func state(_ number: Int) -> Stamp.State {
        if stamped.contains(number) || (number == current.quarter && score.quarter?.done == true) { return .earned }
        if number == current.quarter { return score.quarter == nil ? .later : .now }
        return number < current.quarter ? .past : .later
    }

    private func label(_ number: Int) -> String {
        let name = "Quarter \(number)"
        switch state(number) {
        case .earned: return number == current.quarter ? "\(name), this quarter, stamp earned" : "\(name), stamp earned"
        case .now: return [name, "this quarter", score.quarter?.text].compactMap { $0 }.joined(separator: ", ")
        case .past: return "\(name), no stamp"
        case .later: return number == current.quarter ? "\(name), this quarter" : "\(name), still to come"
        }
    }

    private static func parse(_ id: String) -> (year: String, quarter: Int)? {
        let parts = id.split(separator: "-Q")
        guard parts.count == 2, let quarter = Int(parts[1]), (1...4).contains(quarter) else { return nil }
        return (String(parts[0]), quarter)
    }
}

// One quarter: a filled seal once earned, this quarter's ring filling as its
// to-dos are done, an outline otherwise.
private struct Stamp: View {
    enum State { case earned, now, past, later }

    let number: Int
    let state: State
    let progress: Double

    @ScaledMetric(relativeTo: .body) private var side: CGFloat = 44

    var body: some View {
        let diameter = min(side, 64)
        VStack(spacing: 6) {
            ZStack {
                switch state {
                case .earned:
                    Circle().fill(.tint)
                    Image(systemName: "checkmark")
                        .font(.system(size: diameter * 0.42, weight: .bold))
                        .foregroundStyle(Color.onAccent)
                case .now:
                    Circle().inset(by: 2.5).stroke(Color.accentColor.opacity(0.18), lineWidth: 5)
                    Circle().inset(by: 2.5)
                        .trim(from: 0, to: progress)
                        .stroke(.tint, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                        .rotationEffect(.degrees(-90))
                case .past:
                    Circle().strokeBorder(Color.inkSecondary.opacity(0.45), style: StrokeStyle(lineWidth: 1.5, dash: [3, 4]))
                case .later:
                    Circle().strokeBorder(Color.inkSecondary.opacity(0.3), lineWidth: 1.5)
                }
            }
            .frame(width: diameter, height: diameter)
            Text("Q\(number)")
                .font(.caption.weight(state == .now || state == .earned ? .semibold : .regular))
                .foregroundStyle(state == .later || state == .past ? AnyShapeStyle(Color.inkSecondary) : AnyShapeStyle(Color.primary))
                .fixedSize()
        }
    }
}
