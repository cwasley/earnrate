import SwiftUI

@main
struct WatchApp: App {
    @Environment(\.scenePhase) private var phase
    // A complication's tap, until the picks are on screen to open it.
    @State private var opened: WatchRoute?

    init() {
        StoreNotification.shared.start()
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
                    FixtureScreenView(screen: screen, opened: $opened)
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
    // A nudge's I used it, on its way to Amount.
    @State private var amount: NudgeUseRoute?
    // …or handed to the phone.
    @State private var handed = false

    var body: some View {
        Group {
            switch receiver.status {
            case .ask:
                FirstOpenView { receiver.ask() }
            case .syncing:
                WatchMessage(text: "Syncing with iPhone", symbol: "arrow.triangle.2.circlepath") { receiver.ask() }
            case .screen(let screen):
                WatchScreenView(screen: screen, recheck: receiver.recheck, retry: receiver.ask, nearby: receiver.nearby, opened: $opened,
                                desk: receiver.desk, nudge: $amount, handOff: handOff)
            }
        }
        .onChange(of: receiver.used, initial: true) { take() }
        .sheet(isPresented: $handed) {
            WatchMessage(text: NudgeUseRoute.onPhone, symbol: "iphone")
        }
    }

    private func take() {
        guard let asked = receiver.used else { return }
        receiver.used = nil
        let screen = receiver.recheck()
        let route = NudgeUseRoute.of(asked, screen: screen, recording: WatchRecording.enabled(screen),
                                     paired: receiver.paired != nil)
        switch route {
        case .amount:
            amount = route
        case .phone(let delivery):
            handOff(delivery)
        }
    }

    private func handOff(_ delivery: String) {
        receiver.handOff(delivery)
        handed = true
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
    var desk = PurchaseDesk()
    // A nudge's I used it that found its Here row: Amount over it.
    var nudge: Binding<NudgeUseRoute?> = .constant(nil)
    var handOff: (String) -> Void = { _ in }
    // Screens to open over the list at first, for fixtures.
    var start: [Route] = []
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
                EverydayView(screen: screen, open: open, nearby: nearby, purchases: desk.entries.count)
                    .navigationDestination(for: Route.self) { route in
                        switch route {
                        case .bonuses:
                            BonusView(bonuses: screen.bonuses)
                        case .record(let key, _, let delivery):
                            if screen.shows(route), let record = screen.row(key)?.record {
                                AmountView(record: record, desk: desk, delivery: delivery, sent: sent) { pop(route) }
                            } else {
                                WatchMessage(text: WatchScreen.Message.openPhone.text, symbol: "iphone")
                            }
                        case .purchases:
                            PurchasesView(desk: desk, names: screen.names, open: open)
                        case .purchase(let shown):
                            PurchaseStatusView(shown: shown, desk: desk)
                        case .answer, .explain:
                            if screen.shows(route), let row = screen.row(route.key) {
                                if case .answer = route {
                                    AnswerView(row: row, nearby: nearby, updated: screen.updated, recording: WatchRecording.enabled(screen)) {
                                        open(.explain(row.key))
                                    } use: {
                                        open(.record(row.key, token: $0.token))
                                    }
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
                if !start.isEmpty, path.isEmpty { path = start.filter(screen.shows) }
                follow()
                go()
            }
            .onChange(of: screen) { follow() }
            .onChange(of: opened) { go() }
            .onChange(of: nudge.wrappedValue, initial: true) { use() }
        }
    }

    // Amount for the Here row a nudge's I used it found, over Here's answer.
    // Nothing is sent until Send to iPhone or the estimate is tapped.
    private func use() {
        guard case .amount(let key, let token, let delivery) = nudge.wrappedValue else { return }
        nudge.wrappedValue = nil
        let record = Route.record(key, token: token, delivery: delivery)
        let current = recheck() ?? screen
        guard current.shows(record) else {
            handOff(delivery)
            return
        }
        openedHere = current.here?.expires ?? openedHere
        path = [.answer(key), record]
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

    // A second tap before the first screen is in opens nothing more.
    private func open(_ route: Route) {
        guard path.last != route, !path.contains(where: \.isRecord), (recheck() ?? screen).shows(route) else { return }
        path.append(route)
    }

    // A purchase just written: its screen takes the amount's place.
    private func sent(_ shown: WatchScreen.Shown) {
        if case .record = path.last { path.removeLast() }
        path.append(.purchase(shown))
    }

    private func pop(_ route: Route) {
        if path.last == route { path.removeLast() }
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
