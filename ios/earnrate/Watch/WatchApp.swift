import SwiftUI

@main
struct WatchApp: App {
    var body: some Scene {
        WindowGroup {
            WatchHome()
        }
    }
}

struct WatchHome: View {
    var body: some View {
        VStack(spacing: 6) {
            Text("earnrate")
                .font(.headline)
            Text("Your card picks show here soon.")
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
        }
        .padding()
    }
}
