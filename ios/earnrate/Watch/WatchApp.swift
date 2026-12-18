import SwiftUI

@main
struct WatchApp: App {
    @Environment(\.scenePhase) private var phase

    init() {
        WatchReceiver.shared.start()
    }

    var body: some Scene {
        WindowGroup {
            WatchHome(receiver: .shared)
        }
        .onChange(of: phase) {
            if phase == .active { WatchReceiver.shared.refresh() }
        }
        .backgroundTask(.watchConnectivity) {
            await WatchReceiver.shared.settle()
        }
    }
}

struct WatchHome: View {
    let receiver: WatchReceiver

    var body: some View {
        switch receiver.status {
        case .ask:
            ScrollView {
                VStack(spacing: 8) {
                    Text("earnrate")
                        .font(.headline)
                    Text("Your iPhone sends your card picks and bonus progress to this Watch.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    Button("Show picks") { receiver.ask() }
                }
                .padding()
            }
        case .syncing:
            message("Syncing with iPhone")
        case .face(let face) where face.status == .picks:
            List(face.rows, id: \.id) { row in
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.label)
                        .font(.headline)
                    Group {
                        Text(row.name)
                        Text(row.rate)
                        ForEach(row.conditions, id: \.self) { Text($0).foregroundStyle(.secondary) }
                    }
                    .font(.caption)
                    .privacySensitive()
                }
            }
        case .face(let face):
            message(face.message)
        }
    }

    private func message(_ text: String) -> some View {
        ScrollView {
            VStack(spacing: 8) {
                Text(text)
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                Button("Try again") { receiver.ask() }
            }
            .padding()
        }
    }
}
