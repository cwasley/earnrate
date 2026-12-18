import SwiftUI

// How this is worked out: the rule the pick matched, how sure it is and
// when iPhone worked it out. The assumptions and source stay on iPhone.
struct ExplanationView: View {
    let row: WatchScreen.Row
    let updated: Date

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text("How this is worked out")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                Text(row.label)
                    .font(.footnote)
                    .privacySensitive(row.here)
                if let rule = row.pick?.rule {
                    Group {
                        Text(rule.rule)
                        Text(rule.confidence)
                            .foregroundStyle(.secondary)
                    }
                    .font(.footnote)
                    .privacySensitive()
                }
                Text("See the assumptions on iPhone")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Text("Updated at \(updated.formatted(date: .omitted, time: .shortened))")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .navigationTitle(row.here ? "Here" : row.label)
    }
}
