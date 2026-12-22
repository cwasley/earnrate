import Combine
import CoreSpotlight
import StoreKit
import SwiftUI
import WidgetKit

@main struct EarnrateApp: App {
    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    @State private var model = AppModel.shared

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .disclosureGroupStyle(RowDisclosureStyle())
                .task { await model.start() }
                .onOpenURL { url in
                    if let link = AppLink(url) {
                        model.go(.link(link))
                    } else if let id = BonusLink.card(url) {
                        model.go(.settings(id, .bonus))
                    } else if url.scheme == "https" {
                        model.go(.web(url))
                    }
                }
                .onContinueUserActivity(CSSearchableItemActionType) { activity in
                    if let link = Spotlight.link(activity) { model.go(.link(link)) }
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    if let url = activity.webpageURL { model.go(.web(url)) }
                }
        }
        .backgroundTask(.appRefresh(OfferWatch.refreshTask)) {
            await AppModel.shared.refreshInBackground()
        }
    }
}

enum Route: Hashable {
    // `outside`: opened by a tap outside the app, so it starts on its own
    // default, not the choice last tapped here (AnswerChoiceMemory).
    case answer(String, personal: Bool = false, outside: Bool = false)
    case here
    // A place Card for here found, or a watched one; `shown`, the card the
    // trip's Lock Screen showed there; `tap`, one per accepted Lock Screen tap
    // so each opens its own answer; `use`, a nudge's I used it, which opens
    // the record sheet for the card it named.
    case place(String, kind: String?, from: String? = nil, at: Spot? = nil, shown: String? = nil, tap: String? = nil,
               use: NudgeRecord? = nil, outside: Bool = false)
    case card(String)
    case keep(String) // a saved card's page at its fee section, from a fee reminder
    case offer(String) // a card's page at its welcome offer, from an offer watch
    case compare(String, String)
    case settings(String, SettingsFocus?)
    case credit(String, String) // a credit's "Mark used": the card's settings, open at that credit
    case pastCards
    case nextOffers // Next card's every offer, behind its Show N more
    case bestSetups
    case bonusRules
    case bigPurchase
    case travel
    case protection(String) // "phone" or "rental"
    case bills(String?) // a bill to add, from an answer's "Pay this every month?"
    case purchases
    case changes
    case score
    case scoreCredits
    case easyMode
    case easyDetails(EasyDetails)
    case fullSheet // every row of the cheat sheet while Easy mode is on
    case mySpending
    case dayOne(String, preview: Bool) // a card's credits to set up, or a preview that saves nothing
    case dayOneOffer(String, preview: Bool) // Day one's welcome bonus
    case deals(DealsFilter = .all, query: String = "") // every saved deal
}

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.requestReview) private var requestReview

    var body: some View {
        @Bindable var model = model
        TabView(selection: $model.tab) {
            Tab("At a store", systemImage: "cart", value: AppTab.store) {
                StoreTab()
            }
            Tab("My wallet", systemImage: "wallet.pass", value: AppTab.wallet) {
                WalletTab()
            }
            Tab("Next card", systemImage: FeatureIdentity.nextCard.rawValue, value: AppTab.next) {
                NextCardTab()
            }
            Tab(CardsTab.title, systemImage: "rectangle.stack", value: AppTab.cards) {
                CardsTab()
            }
        }
        .tint(Color("AccentColor"))
        .onChange(of: scenePhase, initial: true) {
            if scenePhase == .active {
                model.noteNotificationForeground()
            } else if scenePhase == .background {
                model.endNotificationForeground()
            }
        }
        .onChange(of: scenePhase) {
            CardLight.shared.setActive(scenePhase == .active)
            if scenePhase == .active {
                AbroadMode.shared.expire()
                TripStore.shared.dropIfOver()
                AbroadMode.shared.followTrip()
                model.noteOpened()
                model.showWaitingUse()
                model.refreshElsewhereIfNewDay()
                model.powerChanged()
                Task {
                    await StoreNudges.shared.refreshNotifications()
                    await model.checkNotifications()
                }
                Task {
                    await ApplePayLog.shared.process()
                    await model.checkForData()
                    await model.lookForCopy()
                }
            } else if scenePhase == .background {
                OfferWatch.scheduleRefresh()
            }
        }
        // Midnight with the app open: a trip starting or ending moves abroad
        // mode, My wallet and the reminders on as a new day in the
        // foreground does. The calendar's day change follows the app's own
        // time zone; the significant time change also comes when the zone
        // changes. A day already refreshed is never refreshed twice.
        .onReceive(
            NotificationCenter.default.publisher(for: .NSCalendarDayChanged)
                .merge(with: NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification))
                .receive(on: DispatchQueue.main)
        ) { _ in
            if scenePhase == .active { model.noteNotificationForeground() }
            model.refreshElsewhereIfNewDay()
        }
        .onChange(of: model.hasCards) { _, _ in
            if scenePhase == .active { model.noteNotificationForeground() }
        }
        // Apple's own prompt, which iOS shows or not, at most 3 times a year.
        .onChange(of: model.ratingRequests) { requestReview() }
        .sheet(isPresented: $model.showingWelcome) {
            if let welcome = model.home?.welcome {
                WelcomeView(welcome: welcome)
                    .interactiveDismissDisabled()
                    .tint(Color("AccentColor"))
            }
        }
        .sheet(isPresented: $model.addingCards) {
            AddCardsFlow()
                .tint(Color("AccentColor"))
        }
        .sheet(item: $model.dayOneInvite) { invitation in
            DayOneInvitationSheet(invitation: invitation)
                .tint(Color("AccentColor"))
        }
        .sheet(isPresented: $model.showingDealsUpdate) {
            DealsUpdateSheet()
                .tint(Color("AccentColor"))
        }
        .sheet(item: $model.incoming) { link in
            IncomingLinkView(link: link)
                .tint(Color("AccentColor"))
        }
        .sheet(item: $model.webPage) { page in
            WebPageView(url: page.url)
                .tint(Color("AccentColor"))
        }
        #if DEBUG
        .overlay {
            if model.screenshotDetail == "lock" || model.screenshotDetail == "home", let snapshot = SharedSheet.read() {
                WidgetsMock(snapshot: snapshot, lock: model.screenshotDetail == "lock")
            }
            if model.screenshotDetail == "easy", let snapshot = model.screenshotEasyWidgets {
                EasyWidgetsMock(snapshot: snapshot)
            }
            if model.screenshotDetail == "bonus", let bonuses = SharedBonuses.read() {
                BonusLockMock(snapshot: bonuses)
            }
            if model.screenshotDetail == "bonus-home", let bonuses = SharedBonuses.read() {
                BonusHomeMock(snapshot: bonuses)
            }
            if let detail = model.screenshotDetail, detail.hasPrefix("shopping") {
                ShoppingMock(page: detail)
            }
            if let detail = model.screenshotDetail, detail.hasPrefix("badges") {
                ScoreBadgeGallery(startAtLarge: detail == "badges-large")
            }
        }
        .overlay(alignment: .top) {
            if let brief = model.screenshotBrief {
                ZStack(alignment: .top) {
                    Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
                    BriefSnippet(brief: brief)
                        .padding(.horizontal, 12)
                        .padding(.top, 60)
                }
            }
            if let deals = model.screenshotSpokenDeals {
                ZStack(alignment: .top) {
                    Rectangle().fill(.ultraThinMaterial).ignoresSafeArea()
                    DealsSnippet(deals: deals)
                        .padding(.horizontal, 12)
                        .padding(.top, 60)
                }
            }
        }
        .onChange(of: model.screenshotDetail, initial: true) {
            switch model.screenshotDetail {
            case "score", "score-picture", "score-mint", "score-minting", "score-start-over", "score-recalc", "score-recalc-roll", "score-recalc-quick", "score-recalc-quick-roll", "score-card-zero": model.walletPath = [.score]
            case "score-credits": model.walletPath = [.scoreCredits]
            default: break
            }
        }
        #endif
    }
}

// Every screen's destinations, in whichever tab it's pushed.
extension View {
    func earnrateDestinations() -> some View {
        // A link can swap the top screen for another of the same kind (Costco
        // for Groceries); the id makes it a new screen that loads its own.
        navigationDestination(for: Route.self) { route in
            switch route {
            case .answer(let asked, let personal, let outside): AnswerScreen(query: asked, personal: personal, outside: outside).id(route)
            case .here: HereScreen()
            case .place(let name, let kind, let from, let at, let shown, let tap, let use, let outside):
                AnswerScreen(query: name, kind: kind, kindFrom: from, whole: true, at: at, personal: shown != nil, shown: shown, use: use, outside: outside).id("\(name)|\(kind ?? "")|\(shown ?? "")|\(tap ?? "")|\(use?.delivery ?? "")|\(outside)")
            case .card(let id): CardPageView(id: id).id(id)
            case .keep(let id): CardPageView(id: id, feeFirst: true).id("keep|\(id)")
            case .offer(let id): CardPageView(id: id, offerFirst: true).id("offer|\(id)")
            case .compare(let a, let b): CompareView(a: a, b: b).id("\(a)|\(b)")
            case .settings(let id, let focus): CardSettingsView(id: id, focus: focus).id(id)
            case .credit(let id, let credit): CardSettingsView(id: id, focus: .credits, credit: credit).id(id)
            case .pastCards: PastCardsView()
            case .nextOffers: NextOffersView()
            case .bestSetups: BestSetupsView()
            case .bonusRules: BonusRulesView()
            case .bigPurchase: BigPurchaseView()
            case .travel: TravelView()
            case .protection(let id): ProtectionView(id: id).id(id)
            case .bills(let add): BillsView(add: add)
            case .purchases: PurchaseLogView()
            case .changes: WhatChangedView()
            case .score: ScoreView()
            case .scoreCredits: ScoreCreditsRoute()
            case .easyMode: EasyModeView()
            case .easyDetails(let details): EasyDetailsView(details: details)
            case .fullSheet: FullSheetView()
            case .mySpending: MySpendingView()
            case .dayOne(let id, let preview): DayOneView(id: id, preview: preview).id("dayone|\(id)|\(preview)")
            case .deals(let filter, let query): DealsView(filter: filter, query: query)
            case .dayOneOffer(let id, let preview): DayOneBonusView(id: id, preview: preview).id("dayoneoffer|\(id)|\(preview)")
            }
        }
    }
}

// Answering the credits ends on the score: back to it, or on to it.
private struct ScoreCreditsRoute: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ScoreCreditsView {
            // The saves can finish after the person has left the step.
            guard model.walletPath.last == .scoreCredits else { return }
            var path = model.walletPath
            path.removeLast()
            if path.last != .score { path.append(.score) }
            model.walletPath = path
        }
    }
}

// Shown in place of a tab's content until the engine is ready and the
// wallet read, or if it couldn't start.
struct EngineGate<Content: View>: View {
    @Environment(AppModel.self) private var model
    @ViewBuilder let content: () -> Content

    var body: some View {
        switch model.phase {
        case .failed(let message):
            ContentUnavailableView("Couldn't load cards", systemImage: "exclamationmark.triangle", description: Text(message).foregroundStyle(Color.inkSecondary))
        case .ready where model.walletLoaded:
            // The welcome takes a moment to slide up over it.
            content()
                .allowsHitTesting(!model.showingWelcome)
        // Until the wallet's read, the first launch hasn't decided on the
        // welcome yet: a tab shown sooner takes a tap the welcome then covers.
        default:
            ProgressView()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

// The first launch: what earnrate does, that it stays on the phone, and
// the two ways in.
struct WelcomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var size
    @ScaledMetric(relativeTo: .title2) private var wordmarkSize = 24.0
    let welcome: Home.Welcome

    // At the accessibility sizes the buttons scroll with the words: pinned
    // under them, they leave the words too little room and cut the lead.
    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 20) {
                    CardFan(arts: welcome.art)
                        .padding(.top, 40)
                        .padding(.bottom, 20)
                        .accessibilityHidden(true)
                    EarnrateWordmark(title: welcome.title, font: .system(size: wordmarkSize))
                    Text(welcome.lead)
                        .font(.title3)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(Color.primary)
                    Label {
                        Text(welcome.privacy)
                    } icon: {
                        Image(systemName: "lock.iphone")
                    }
                    .font(.subheadline)
                    .foregroundStyle(Color.inkSecondary)
                    .multilineTextAlignment(.leading)
                }
                .padding(.horizontal, 32)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity)
                if size.isAccessibilitySize { choices }
            }
            .defaultScrollAnchor(.center, for: .alignment)
            if !size.isAccessibilitySize { choices }
        }
        .background { CardBackdrop(arts: welcome.art) }
        .sensoryFeedback(.selection, trigger: model.showingWelcome)
    }

    private var choices: some View {
        VStack(spacing: 12) {
            Button {
                model.finishWelcome(addCards: true)
            } label: {
                Text(welcome.add)
                    .font(.headline)
                    .foregroundStyle(Color.onAccent)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.glassProminent)
            Button {
                model.finishWelcome(addCards: false)
            } label: {
                Text(welcome.skip)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.glass)
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 16)
    }
}

#if DEBUG
// `-EarnrateOpen widgets:lock`: the Lock Screen widgets drawn by their own
// views at their sizes, in white as the Lock Screen tints them, since the
// Simulator can't edit its Lock Screen. `widgets:home` draws the Home Screen
// ones the same way.
private struct WidgetsMock: View {
    let snapshot: WidgetSnapshot
    let lock: Bool

    private var sheet: WidgetSnapshot.Sheet? { snapshot.sheet(on: Day.text(.now)) }
    private var rows: [WidgetSnapshot.Row?] {
        guard let sheet else { return [nil, nil] }
        return sheet.rows.prefix(2).map { Optional($0) }
    }

    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(hex: "#1c1a33"), Color(hex: "#3a3f6b")], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
            if lock {
                VStack(spacing: 10) {
                    PurchaseView(row: rows.first ?? nil, empty: snapshot.empty, family: .accessoryInline)
                        .font(.subheadline.weight(.semibold))
                    Text(Date.now, format: .dateTime.hour().minute())
                        .font(.system(size: 92, weight: .semibold, design: .rounded))
                    HStack(spacing: 12) {
                        ForEach(rows.indices, id: \.self) { i in
                            PurchaseView(row: rows[i], empty: snapshot.empty, family: .accessoryRectangular)
                                .frame(width: 160, height: 72)
                        }
                    }
                    Spacer()
                }
                .foregroundStyle(.white.opacity(0.92))
                .padding(.top, 70)
            } else {
                VStack(spacing: 20) {
                    CheatSheetView(sheet: sheet, empty: snapshot.empty, family: .systemSmall)
                        .padding(16)
                        .frame(width: 170, height: 170)
                        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22))
                    CheatSheetView(sheet: sheet, empty: snapshot.empty, family: .systemMedium)
                        .padding(16)
                        .frame(width: 364, height: 170)
                        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22))
                    Spacer()
                }
                .padding(.top, 90)
            }
        }
    }
}

// `-EarnrateOpen widgets:easy`: the purchase widget with Easy mode on, in
// both sizes, for a purchase on each rule and two that show the prompt,
// inline too.
private struct EasyWidgetsMock: View {
    let snapshot: WidgetSnapshot

    private var sheet: WidgetSnapshot.Sheet? { snapshot.sheet(on: Day.text(.now)) }
    private var labels: [String] {
        guard case .shown(let easy)? = sheet?.easy else { return ["Dining", "Everything else", "Abroad", "Flights & travel"] }
        let everything = "Everything else"
        let first = easy.rows.first { row in easy.rows.contains { $0.label == everything && $0.name != row.name } }?.label
        return [first ?? "Dining", everything, "Abroad", "Flights & travel"]
    }

    var body: some View {
        let day = Day.text(.now)
        ZStack {
            LinearGradient(colors: [Color(hex: "#1c1a33"), Color(hex: "#3a3f6b")], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
            VStack(spacing: 10) {
                PurchaseView(row: sheet?.row(for: labels[0]), easy: sheet?.easyPick(for: labels[0], on: day), family: .accessoryInline)
                    .font(.subheadline.weight(.semibold))
                Text(Date.now, format: .dateTime.hour().minute())
                    .font(.system(size: 92, weight: .semibold, design: .rounded))
                ForEach([0, 2], id: \.self) { start in
                    HStack(spacing: 12) {
                        ForEach(labels[start..<start + 2], id: \.self) { label in
                            PurchaseView(row: sheet?.row(for: label), easy: sheet?.easyPick(for: label, on: day),
                                         family: .accessoryRectangular)
                                .frame(width: 160, height: 72)
                        }
                    }
                }
                PurchaseView(row: sheet?.row(for: labels[2]), easy: sheet?.easyPick(for: labels[2], on: day), family: .accessoryInline)
                    .font(.subheadline.weight(.semibold))
                Spacer()
            }
            .foregroundStyle(.white.opacity(0.92))
            .padding(.top, 70)
        }
    }
}

// `-EarnrateOpen widgets:bonus`: the welcome-bonus widget's Lock Screen
// sizes the same way, with today's bonuses over the no-bonus state.
private struct BonusLockMock: View {
    let snapshot: BonusSnapshot

    var body: some View {
        let bonuses = snapshot.bonuses(on: Day.text(.now))
        ZStack {
            LinearGradient(colors: [Color(hex: "#1c1a33"), Color(hex: "#3a3f6b")], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
            VStack(spacing: 10) {
                BonusWidgetView(title: snapshot.title, bonuses: bonuses, empty: snapshot.empty, family: .accessoryInline)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Text(Date.now, format: .dateTime.hour().minute())
                    .font(.system(size: 92, weight: .semibold, design: .rounded))
                HStack(spacing: 12) {
                    BonusWidgetView(title: snapshot.title, bonuses: bonuses, empty: snapshot.empty, family: .accessoryRectangular)
                        .frame(width: 160, height: 72)
                    BonusWidgetView(title: snapshot.title, bonuses: [], empty: snapshot.empty, family: .accessoryRectangular)
                        .frame(width: 160, height: 72)
                }
                BonusWidgetView(title: snapshot.title, bonuses: [], empty: snapshot.empty, family: .accessoryInline)
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(1)
                Spacer()
            }
            .foregroundStyle(.white.opacity(0.92))
            .padding(.top, 70)
        }
    }
}

// `-EarnrateOpen widgets:shopping`, `widgets:shopping-more` and
// `widgets:shopping-island`: the trip's Live Activity with each fixture, as
// the Lock Screen, the Island and a paired Watch draw it, at the heights
// the system allows.
private struct ShoppingMock: View {
    let page: String
    private let deadline = Calendar.current.date(bySettingHour: 10, minute: 12, second: 0, of: .now) ?? .now

    var body: some View {
        ZStack(alignment: .top) {
            LinearGradient(colors: [Color(hex: "#1c1a33"), Color(hex: "#3a3f6b")], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
            VStack(spacing: 12) {
                if page == "shopping-island-two-stores" {
                    let face = ShoppingFixture.twoStores.face(deadline: deadline)
                    HStack(spacing: 12) {
                        HStack {
                            ShoppingIslandMark(face: face, position: .leading)
                            Spacer()
                            ShoppingIslandMark(face: face, position: .trailing)
                        }
                        .padding(.horizontal, 14)
                        .frame(width: 155, height: 37)
                        .background(.black, in: Capsule())
                        ShoppingIslandMark(face: face, position: .minimal)
                            .frame(width: 37, height: 37)
                            .background(.black, in: Circle())
                    }
                    ShoppingLockView(face: face, island: true, height: ShoppingLockView.islandHeight)
                        .padding(.horizontal, 20)
                        .padding(.vertical, 16)
                        .frame(maxHeight: 160)
                        .background(.black, in: RoundedRectangle(cornerRadius: 44))
                } else if page == "shopping-island" {
                    island
                } else {
                    ForEach(lockFixtures, id: \.self) { fixture in
                        ShoppingLockView(face: fixture.face(deadline: deadline), height: ShoppingLockView.lockHeight)
                            .padding(ShoppingLockView.lockPadding)
                            .frame(maxHeight: 160)
                            .background(Color.surface.opacity(0.94), in: RoundedRectangle(cornerRadius: 24))
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .padding(.top, 70)
        }
    }

    private var lockFixtures: [ShoppingFixture] {
        switch page {
        case "shopping-more": [.rate, .expired, .hidden, .over]
        case "shopping-two-stores": [.twoStores]
        default: [.waiting, .credit, .cap]
        }
    }

    private var island: some View {
        VStack(spacing: 12) {
            ForEach([ShoppingFixture.waiting, .rate], id: \.self) { fixture in
                HStack {
                    Image(systemName: "bag.fill")
                        .font(ShoppingGlyph.islandFont)
                        .foregroundStyle(Color("AccentColor"))
                    Spacer()
                    ShoppingGlyph(face: fixture.face(deadline: deadline))
                        .font(ShoppingGlyph.islandFont)
                }
                .padding(.horizontal, 14)
                .frame(width: 250, height: 37)
                .background(.black, in: Capsule())
            }
            HStack(spacing: 12) {
                ForEach([ShoppingFixture.waiting, .rate], id: \.self) { fixture in
                    ShoppingGlyph(face: fixture.face(deadline: deadline))
                        .font(ShoppingGlyph.islandFont)
                        .frame(width: 37, height: 37)
                        .background(.black, in: Circle())
                }
            }
            ForEach([ShoppingFixture.waiting, .credit], id: \.self) { fixture in
                ShoppingLockView(face: fixture.face(deadline: deadline), island: true, height: ShoppingLockView.islandHeight)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 16)
                    .frame(maxHeight: 160)
                    .background(.black, in: RoundedRectangle(cornerRadius: 44))
            }
            HStack(spacing: 12) {
                ForEach([ShoppingFixture.waiting, .credit], id: \.self) { fixture in
                    ShoppingSmallView(face: fixture.face(deadline: deadline))
                        .padding(10)
                        .frame(width: 170, height: 76)
                        .background(Color(white: 0.12), in: RoundedRectangle(cornerRadius: 18))
                }
            }
        }
        .environment(\.colorScheme, .dark)
    }
}

// `-EarnrateOpen widgets:bonus-home`: the Home Screen sizes, the medium
// one with only the first bonus and then with all of them.
private struct BonusHomeMock: View {
    let snapshot: BonusSnapshot

    var body: some View {
        let bonuses = snapshot.bonuses(on: Day.text(.now))
        ZStack {
            LinearGradient(colors: [Color(hex: "#1c1a33"), Color(hex: "#3a3f6b")], startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea()
            VStack(spacing: 20) {
                BonusWidgetView(title: snapshot.title, bonuses: Array(bonuses.prefix(1)), empty: snapshot.empty, family: .systemSmall)
                    .padding(16)
                    .frame(width: 170, height: 170)
                    .background(Color.surface, in: RoundedRectangle(cornerRadius: 22))
                ForEach(Array([1, bonuses.count].enumerated()), id: \.offset) { _, n in
                    BonusWidgetView(title: snapshot.title, bonuses: Array(bonuses.prefix(n)), empty: snapshot.empty, family: .systemMedium)
                        .padding(16)
                        .frame(width: 364, height: 170)
                        .background(Color.surface, in: RoundedRectangle(cornerRadius: 22))
                }
                Spacer()
            }
            .padding(.top, 70)
        }
    }
}
#endif
