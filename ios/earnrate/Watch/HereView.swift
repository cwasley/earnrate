import SwiftUI

struct AnswerView: View {
    let row: WatchScreen.Row
    var nearby = true
    let updated: Date
    var recording = false
    var use: (WatchScreen.Record) -> Void = { _ in }
    @Environment(\.redactionReasons) private var redaction
    @ScaledMetric(relativeTo: .title3) private var swatch: CGFloat = 13

    var body: some View {
        ScrollView {
            if !nearby {
                NotNearby(updated: updated)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 6)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(row.label)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .privacySensitive(row.here)
                if let pick = row.pick {
                    Group {
                        HStack(spacing: 6) {
                            CardSwatch(color: pick.color, height: swatch)
                            Text(pick.name)
                        }
                        .font(.title3.weight(.semibold))
                        Text(pick.rate)
                            .font(.headline)
                            .foregroundStyle(.tint)
                        ForEach(pick.conditions, id: \.self) {
                            Text($0)
                                .font(.footnote)
                        }
                    }
                    .privacySensitive()
                } else {
                    NoPick(row: row)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(redaction.contains(.privacy) ? row.spokenPrivately : row.spokenDetail)
            if recording, let record = row.record {
                Button("I used it") { use(record) }
                    .padding(.top, 8)
            }
        }
        .safeAreaPadding(.horizontal, 4)
        .navigationTitle("Everyday")
    }
}

struct NoPick: View {
    let row: WatchScreen.Row

    var body: some View {
        if let reason = row.reason {
            Text(reason)
                .font(.headline)
                .privacySensitive()
        }
        if row.onPhone {
            Label(WatchScreen.checkPhone, systemImage: "iphone")
                .font(.headline)
                .foregroundStyle(.tint)
        }
    }
}
