import SwiftUI

// Text that wraps only between words (or after a hyphen), never inside one:
// where a word is wider than the line, the narrow text takes its place, then
// the text a size or two smaller, at the last the smallest size. Asked for
// its ideal size it answers as plain text does, on one line, so stacks that
// fix their children's size still see the whole line. Takes the font it's
// given.
struct WholeWords: View {
    let text: String
    var narrow: String?

    init(_ text: String, narrow: String? = nil) {
        self.text = text
        self.narrow = narrow
    }

    var body: some View {
        let narrow = narrow ?? text
        WholeWordsLayout {
            column(text)
            Text(text)
            column(narrow)
            Text(narrow)
            column(narrow)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
            Text(narrow)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
            column(narrow)
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            Text(narrow)
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            column(narrow)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            Text(narrow)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            Text(narrow)
                .dynamicTypeSize(.xSmall)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
    }

    // Each word on a line of its own, never shown: its width is the widest
    // word's. Words joined by a no-break space count as one.
    private func column(_ text: String) -> some View {
        Text(text.replacingOccurrences(of: "-", with: "-\n").split(whereSeparator: { $0 == " " || $0 == "\n" }).joined(separator: "\n"))
            .hidden()
    }
}

// Children in pairs, a words column then its text, and one text last that
// always fits: the first text whose column fits the width offered is drawn
// there, sized as plain text is; the rest are put out of sight.
struct WholeWordsLayout: Layout {
    private func chosen(_ subviews: Subviews, width: CGFloat?) -> Int {
        guard let width else { return 1 }
        var i = 0
        while i + 2 < subviews.count {
            if subviews[i].sizeThatFits(.unspecified).width <= width + 0.5 { return i + 1 }
            i += 2
        }
        return subviews.count - 1
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard !subviews.isEmpty else { return .zero }
        let i = chosen(subviews, width: proposal.width)
        return subviews[i].sizeThatFits(proposal)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        guard !subviews.isEmpty else { return }
        let i = chosen(subviews, width: bounds.width)
        for (j, subview) in subviews.enumerated() {
            if j == i {
                subview.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
            } else {
                subview.place(at: CGPoint(x: bounds.minX, y: bounds.minY - 100_000), proposal: .zero)
            }
        }
    }

    func explicitAlignment(of guide: VerticalAlignment, in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGFloat? {
        guard !subviews.isEmpty, guide == .firstTextBaseline || guide == .lastTextBaseline else { return nil }
        let i = chosen(subviews, width: bounds.width)
        return bounds.minY + subviews[i].dimensions(in: ProposedViewSize(bounds.size))[guide]
    }
}

extension String {
    // "U.S. Bank" never breaks after "U.S.".
    var wholeBank: String { replacingOccurrences(of: "U.S. ", with: "U.S.\u{00A0}") }
}
