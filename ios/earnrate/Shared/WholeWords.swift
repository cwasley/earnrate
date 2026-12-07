import SwiftUI

// Text that wraps only between words, never inside one: where a word is
// wider than the line, the narrow text takes its place, then the text a
// size or two smaller. Takes the font it's given.
struct WholeWords: View {
    let text: String
    var narrow: String?

    init(_ text: String, narrow: String? = nil) {
        self.text = text
        self.narrow = narrow
    }

    // Fixed alternatives only: a ForEach or an `if` among a ViewThatFits'
    // children crashes the app once a stack asks it for an alignment.
    var body: some View {
        let narrow = narrow ?? text
        ViewThatFits(in: .horizontal) {
            Words(text: text)
            Words(text: narrow)
            Words(text: narrow)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
            Words(text: narrow)
                .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            Words(text: narrow)
                .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            Text(narrow)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(text)
    }
}

// Text whose ideal width is its widest word's, so a ViewThatFits takes it
// only where every word fits on a line, and wraps it to the width given.
struct Words: View {
    let text: String

    var body: some View {
        ZStack(alignment: .topLeading) {
            Text(text.split(separator: " ").joined(separator: "\n"))
                .fixedSize()
                .frame(height: 0, alignment: .top)
                .hidden()
            Text(text)
                .fixedSize(horizontal: false, vertical: true)
                .frame(idealWidth: 0, alignment: .leading)
        }
    }
}
