import SwiftUI

// The list: Here while it's fresh, the everyday rows, then kinds of place
// behind More picks. Each row opens its answer.
struct EverydayView: View {
    let screen: WatchScreen
    let open: (WatchScreenView.Route) -> Void
    var nearby = true
    // Purchases entered here, while recording is on.
    var purchases = 0
    @State private var more = false
    @Environment(\.redactionReasons) private var redaction

    var body: some View {
        List {
            if !nearby {
                Section { NotNearby(updated: screen.updated) }
            }
            if let here = screen.here {
                Section("Here") { line(here) }
            }
            Section {
                ForEach(screen.everyday) { line($0) }
            }
            if WatchRecording.enabled(screen), purchases > 0 {
                Button {
                    open(.purchases)
                } label: {
                    Label("Purchases", systemImage: "tray")
                }
            }
            if !screen.bonuses.isEmpty {
                Button {
                    open(.bonuses)
                } label: {
                    Label("Bonus progress", systemImage: "gift")
                }
            }
            if !screen.places.isEmpty {
                if more {
                    Section("In store") {
                        ForEach(screen.places) { line($0) }
                    }
                } else {
                    Button {
                        more = true
                    } label: {
                        Label("More picks", systemImage: "chevron.down")
                            .foregroundStyle(.tint)
                    }
                }
            }
        }
        .navigationTitle("Everyday")
    }

    private func line(_ row: WatchScreen.Row) -> some View {
        Button {
            open(.answer(row.key))
        } label: {
            RowLine(row: row)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(redaction.contains(.privacy) ? row.spokenPrivately : row.spoken)
        .accessibilityAddTraits(.isButton)
    }
}

// Out of iPhone's reach: the picks shown are from when iPhone last sent them.
struct NotNearby: View {
    let updated: Date

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Label("iPhone not nearby", systemImage: "iphone.slash")
            Text("Updated at \(updated.formatted(date: .omitted, time: .shortened))")
                .foregroundStyle(.secondary)
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }
}

// A quick reference: what it's for, the card and its rate, and at most a
// few words more. Conditions and reasons in full are one tap away.
struct RowLine: View {
    let row: WatchScreen.Row
    @ScaledMetric(relativeTo: .footnote) private var swatch: CGFloat = 10

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(row.label)
                .font(.headline)
                .privacySensitive(row.here)
            if let pick = row.pick {
                Group {
                    HStack(spacing: 4) {
                        CardSwatch(color: pick.color, height: swatch)
                        Text(pick.name)
                    }
                    Text(pick.rate)
                        .foregroundStyle(.tint)
                }
                .font(.footnote)
                .privacySensitive()
            }
            if let marker = row.marker {
                Text(marker)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .privacySensitive()
            } else if row.onPhone {
                Label(WatchScreen.checkPhone, systemImage: "iphone")
                    .font(.footnote)
                    .foregroundStyle(.tint)
            }
        }
        .padding(.vertical, 2)
    }
}
