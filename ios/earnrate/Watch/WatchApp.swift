import SwiftUI

@main
struct WatchApp: App {
    @Environment(\.scenePhase) private var phase

    init() {
        WatchReceiver.shared.start()
    }

    var body: some Scene {
        WindowGroup {
            Group {
                #if DEBUG
                if let screen = WatchFixtures.launchScreen() {
                    WatchScreenView(screen: screen, recheck: { screen }, retry: {})
                } else {
                    WatchHome(receiver: .shared)
                }
                #else
                WatchHome(receiver: .shared)
                #endif
            }
            .tint(WatchStyle.accent)
        }
        .onChange(of: phase) {
            if phase == .active { WatchReceiver.shared.refresh() }
        }
        .backgroundTask(.watchConnectivity) {
            await WatchReceiver.shared.settle()
        }
    }
}

enum WatchStyle {
    // The phone's dark-mode accent; the Watch is always dark.
    static let accent = Color(red: 0xE8 / 255, green: 0xA8 / 255, blue: 0x77 / 255)
}

struct WatchHome: View {
    let receiver: WatchReceiver

    var body: some View {
        switch receiver.status {
        case .ask:
            FirstOpenView { receiver.ask() }
        case .syncing:
            WatchMessage(text: "Syncing with iPhone", symbol: "arrow.triangle.2.circlepath") { receiver.ask() }
        case .screen(let screen):
            WatchScreenView(screen: screen, recheck: receiver.recheck, retry: receiver.ask, nearby: receiver.nearby)
        }
    }
}

struct FirstOpenView: View {
    let show: () -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text("On your Watch")
                        .font(.headline)
                        .accessibilityAddTraits(.isHeader)
                    Text("iPhone sends picks, bonus progress and the current store. Nothing goes to earnrate.")
                        .font(.footnote)
                    Button(action: show) {
                        Text("Show picks")
                            .foregroundStyle(.black)
                    }
                    .buttonStyle(.borderedProminent)
                    .padding(.top, 4)
                }
            }
            .navigationTitle("earnrate")
        }
    }
}

struct WatchMessage: View {
    let text: String
    let symbol: String
    var retry: (() -> Void)?

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Image(systemName: symbol)
                    .font(.title3)
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                Text(text)
                    .font(.headline)
                    .multilineTextAlignment(.center)
                if let retry {
                    Button("Try again", action: retry)
                }
            }
            .frame(maxWidth: .infinity)
        }
    }
}

// The picks, or the message in their place. A row's screen is pushed only
// while the row is still there: a tap rechecks first, and a row that's gone
// after a new snapshot or expiry (Here) takes its screens with it.
struct WatchScreenView: View {
    typealias Route = WatchScreen.Route

    let screen: WatchScreen
    let recheck: () -> WatchScreen?
    let retry: () -> Void
    var nearby = true
    @State private var path: [Route] = []
    // The Here that opened by itself, so going back to the list keeps it closed.
    @State private var openedHere: Date?

    var body: some View {
        if let message = screen.message {
            WatchMessage(
                text: message.text,
                symbol: message == .addCards ? "creditcard" : "iphone",
                retry: message == .openPhone ? retry : nil
            )
        } else {
            NavigationStack(path: $path) {
                EverydayView(screen: screen, open: open, nearby: nearby)
                    .navigationDestination(for: Route.self) { route in
                        if screen.shows(route), let row = screen.row(route.key) {
                            switch route {
                            case .answer:
                                AnswerView(row: row, nearby: nearby, updated: screen.updated) { open(.explain(row.key)) }
                            case .explain:
                                ExplanationView(row: row, updated: screen.updated)
                            }
                        } else {
                            WatchMessage(text: WatchScreen.Message.openPhone.text, symbol: "iphone")
                        }
                    }
            }
            .onAppear(perform: follow)
            .onChange(of: screen) { follow() }
        }
    }

    private func open(_ route: Route) {
        guard (recheck() ?? screen).shows(route) else { return }
        path.append(route)
    }

    // A fresh Here with a pick opens over the list, never in place of a
    // screen that just closed; rows that left the screen, lost their pick or
    // (Here) were for another arrival close what no longer applies.
    private func follow() {
        let onList = path.isEmpty
        if let gone = path.firstIndex(where: { !screen.shows($0) }) {
            path.removeSubrange(gone...)
        }
        guard let here = screen.here, here.pick != nil, here.expires != openedHere else { return }
        openedHere = here.expires
        if onList { path = [.answer(here.key)] }
    }
}
