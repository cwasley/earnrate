import SwiftUI

// How this is worked out: what the pick rests on and when iPhone worked it
// out. The matched rule, source and confidence stay on iPhone.
struct ExplanationView: View {
    let row: WatchScreen.Row
    let updated: Date

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text("How this is worked out")
                    .font(.headline)
                    .accessibilityAddTraits(.isHeader)
                if let pick = row.pick {
                    Group {
                        Text(pick.rate)
                            .foregroundStyle(.tint)
                        Text(pick.name)
                    }
                    .font(.footnote)
                    .privacySensitive()
                }
                Text(row.label)
                    .font(.footnote)
                    .privacySensitive(row.here)
                Text(row.here ? "Based on your saved cards and the store match." : "Based on your saved cards.")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                Text("The full answer is on iPhone.")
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
