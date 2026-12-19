import SwiftUI

@main
struct WatchApp: App {
    @Environment(\.scenePhase) private var phase
    // A complication's tap, until the picks are on screen to open it.
    @State private var opened: WatchRoute?

    init() {
        WatchReceiver.shared.start()
    }

    var body: some Scene {
        WindowGroup {
            Group {
                #if DEBUG
                if let face = WatchFixtures.launchFace() {
                    FaceGallery(face: face)
                        .redacted(reason: WatchFixtures.launchPrivate() ? .privacy : [])
                } else if let face = WatchFixtures.launchStack() {
                    StackGallery(face: face)
                        .redacted(reason: WatchFixtures.launchPrivate() ? .privacy : [])
                } else if let screen = WatchFixtures.launchScreen() {
                    WatchScreenView(screen: screen, recheck: { screen }, retry: {}, opened: $opened)
                        .redacted(reason: WatchFixtures.launchPrivate() ? .privacy : [])
                        .onAppear { opened = WatchFixtures.launchLink().flatMap(WatchRoute.init) }
                } else {
                    WatchHome(receiver: .shared, opened: $opened)
                }
                #else
                WatchHome(receiver: .shared, opened: $opened)
                #endif
            }
            .tint(WatchStyle.accent)
            .onOpenURL { opened = WatchRoute($0) }
        }
        .onChange(of: phase) {
            if phase == .active { WatchReceiver.shared.refresh() }
        }
        .backgroundTask(.watchConnectivity) {
            await WatchReceiver.shared.settle()
        }
        .backgroundTask(.appRefresh(WatchReceiver.refreshTask)) {
            await WatchReceiver.shared.refreshed()
        }
    }
}

struct WatchHome: View {
    let receiver: WatchReceiver
    @Binding var opened: WatchRoute?

    var body: some View {
        Group {
            switch receiver.status {
            case .ask:
                FirstOpenView { receiver.ask() }
            case .syncing:
                WatchMessage(text: "Syncing with iPhone", symbol: "arrow.triangle.2.circlepath") { receiver.ask() }
            case .screen(let screen):
                WatchScreenView(screen: screen, recheck: receiver.recheck, retry: receiver.ask, nearby: receiver.nearby, opened: $opened)
            }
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
    @Binding var opened: WatchRoute?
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
            .onChange(of: opened, initial: true) { opened = nil }
        } else {
            NavigationStack(path: $path) {
                EverydayView(screen: screen, open: open, nearby: nearby)
                    .navigationDestination(for: Route.self) { route in
                        switch route {
                        case .bonuses:
                            BonusView(bonuses: screen.bonuses)
                        case .answer, .explain:
                            if screen.shows(route), let row = screen.row(route.key) {
                                if case .answer = route {
                                    AnswerView(row: row, nearby: nearby, updated: screen.updated) { open(.explain(row.key)) }
                                } else {
                                    ExplanationView(row: row, updated: screen.updated)
                                }
                            } else {
                                WatchMessage(text: WatchScreen.Message.openPhone.text, symbol: "iphone")
                            }
                        }
                    }
            }
            .onAppear {
                follow()
                go()
            }
            .onChange(of: screen) { follow() }
            .onChange(of: opened) { go() }
        }
    }

    // A complication's or Smart Stack card's tap: its row while it's still
    // there (Here while it's fresh), the bonuses, or the list when the row
    // has gone since the card was drawn.
    private func go() {
        guard let route = opened else { return }
        opened = nil
        let current = recheck() ?? screen
        switch route {
        case .bonuses:
            path = current.shows(.bonuses) ? [.bonuses] : []
        case .row(let id):
            path = current.everydayRow(id).map { [.answer($0.key)] } ?? []
        case .place(let id):
            path = current.places.first { $0.id == id }.map { [.answer($0.key)] } ?? []
        case .here:
            openedHere = current.here?.expires ?? openedHere
            path = current.here.map { [.answer($0.key)] } ?? []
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
