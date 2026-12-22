import AppIntents
import CoreLocation
import CryptoKit
import Foundation
import Observation
import UIKit
import UserNotifications
import WidgetKit

enum AppTab: Hashable {
    case store
    case wallet
    case next
    case cards
}

@Observable final class SpendingDraft {
    private(set) var amounts: [String: Double]
    private(set) var editedKeys: Set<String> = []
    private(set) var revision = 0
    private(set) var base: Int
    private(set) var pending = false
    private(set) var pendingKeys: Set<String> = []
    // The amounts as last saved: a row set back to its saved value is no
    // longer pending, so a retry can't write it over a newer restore.
    private var saved: [String: Double]
    var saveFailed = false
    @ObservationIgnored var debounce: Task<Void, Never>?

    init(_ amounts: [String: Double], base: Int) {
        self.amounts = amounts
        self.base = base
        saved = amounts
    }

    func edit(_ next: [String: Double], reset: Bool = false) {
        let keys = Set(amounts.keys).union(next.keys)
        let changed = keys.filter { amounts[$0] != next[$0] }
        pendingKeys.formUnion(changed)
        pendingKeys = pendingKeys.filter { next[$0] != saved[$0] }
        editedKeys.formUnion(changed)
        if reset { editedKeys.removeAll() }
        amounts = next
        pending = true
        revision += 1
        debounce?.cancel()
    }

    func check(_ at: Int, current: Int) throws {
        try Task.checkCancellation()
        guard revision == at, base == current else { throw SpendFailure.conflict }
    }

    func save(_ values: [String: Double], sources: [String: SpendingSource], store: SpendStore,
              snapshot: SpendStore.Snapshot, persist: () throws -> Int) throws {
        do {
            try store.saveSources(sources, over: snapshot) { retained in
                let current = try persist()
                debounce?.cancel()
                amounts = values
                saved = values
                base = current
                pendingKeys.removeAll()
                editedKeys.subtract(retained)
                pending = false
                revision += 1
            }
            editedKeys.subtract(sources.keys)
            saveFailed = false
        } catch {
            saveFailed = true
            throw error
        }
    }
}

struct BillRequest: Equatable {
    let picks: [BillPick]
    let scope: Scope?
    let revision: Int
    let attempt: Int

    var key: String {
        "bills|\(scope?.rawValue ?? "")|" + picks.map { "\($0.key)=\($0.monthly.map { String($0) } ?? "")" }.joined(separator: ",")
    }

    // An old answer can write filtered picks back to the binding before
    // SwiftUI gets a chance to cancel its task.
    func load<Value>(current: () -> Self, calculate: () async throws -> Value,
                     apply: (Result<Value, Error>) -> Void) async {
        guard !Task.isCancelled, self == current() else { return }
        let result: Result<Value, Error>
        do {
            result = .success(try await calculate())
        } catch {
            result = .failure(error)
        }
        guard !Task.isCancelled, self == current() else { return }
        apply(result)
    }
}

@Observable final class BillSelections {
    var committed: [BillPick]
    private var pending: [BillPick]?
    var picks: [BillPick] { pending ?? committed }

    init(_ picks: [BillPick]) {
        committed = picks
    }

    func set(_ next: [BillPick], writer: PurchaseCommit, save: @escaping ([BillPick]) -> Void) {
        guard next != picks else { return }
        let queued = pending != nil
        pending = next
        if queued {
            writer.retrySettings()
            return
        }
        let before = committed
        writer.editSettings { [weak self] in
            guard let self, let pending else { return }
            self.pending = nil
            // A restore can replace unrelated picks while the binding is waiting.
            var merged = pending
            if committed != before {
                let removed = Set(before.map(\.key)).subtracting(pending.map(\.key))
                merged = committed.filter { !removed.contains($0.key) }
                for pick in pending where !before.contains(pick) {
                    if let index = merged.firstIndex(where: { $0.key == pick.key }) {
                        merged[index] = pick
                    } else {
                        merged.append(pick)
                    }
                }
            }
            guard committed != merged else { return }
            committed = merged
            save(merged)
        }
    }
}

// The app's engine and the wallet saved on this phone. The wallet never
// reaches earnrate (its only copy elsewhere is in the person's own iCloud,
// WalletCopy.swift), and there are no analytics: the app asks earnrate.dev
// for newer card data (CardData.swift), and only when Add to Apple Wallet
// is tapped sends the pass server what the pass needs (PassRequest.swift). One
// model a process, so Siri, Spotlight and notifications reach the same one
// the screens use.
@Observable final class AppModel {
    static let shared = AppModel()

    enum Phase {
        case loading
        case ready(Engine)
        case failed(String)
    }

    // Where a widget, Spotlight, Siri or a notification asked to go.
    enum Destination: Equatable {
        case link(AppLink)
        case card(String)
        case keep(String) // a fee reminder: the saved card's fee section
        case offer(String) // an offer watch: the card's page at its welcome offer
        case here // Card for here, from Siri, the Action button or the control
        case settings(String, SettingsFocus?)
        case web(URL) // an earnrate.dev link (Universal Links)
        case newsCard(String, URL) // an announcement's card, or its page on the site when the phone's data hasn't the card
        case watched(String) // a store nudge, by its place's id
        case used(String, fromReview: Bool = false) // a store nudge's I used it, by its delivery: the record sheet
        case watchPurchases // Settings, at Watch purchases
        case purchases // the Apple Pay purchases logged
        case changes // What changed on the saved cards
        case todo // several reminders at once: My wallet's to-do
        case trip // the trip reminder: the trip page
        case dayOne(String) // a card's setup review: its Day one, or My wallet once it's gone
        case deals // the deals reminder: My wallet, under the update sheet
    }

    private(set) var phase: Phase = .loading
    private(set) var home: Home?
    // The saved cards, as the engine lists them.
    private(set) var walletCards: [CardRow] = []
    private(set) var walletLoaded = false
    private(set) var walletProblems: [String] = []
    private(set) var walletHome = WalletHome.empty
    // Goes up with every saved change, so open screens reload.
    private(set) var revision = 0
    // Goes up each time Card for here is asked for from outside the app,
    // so a Card for here already open looks again.
    private(set) var hereRequests = 0
    enum WalletScroll { case sheet, todo }
    @ObservationIgnored private var walletScroll: WalletScroll?

    func takeWalletScroll(for route: Int) -> WalletScroll? {
        guard route == routes else { return nil }
        defer { walletScroll = nil }
        return walletScroll
    }

    private(set) var recents: [String] = []
    // The card data the engine runs on, and whether it was downloaded.
    private(set) var dataVersion = ""
    private(set) var dataDownloaded = false

    var tab: AppTab = .store {
        // Off to another tab, Next card and Best setups stop waiting for a
        // score no screen there will ask for.
        didSet {
            if tab != oldValue { answerChoices.forget() }
            if tab != oldValue && warmingAfterScore { warmUp(after: .zero) }
        }
    }
    @ObservationIgnored var answerChoices = AnswerChoiceMemory()
    var storePath: [Route] = []
    var walletPath: [Route] = []
    // Goes up each time code, not Back, sets My wallet's screens: a tap from
    // outside the app, a link's cards, a removed card. The credits step
    // tells Back apart by it (`ScoreCreditsView`).
    @ObservationIgnored private(set) var walletPathSets = 0
    // A change that Back on the credits step made and the wallet refused,
    // shown over the screen under it.
    var walletRefusal: String?
    // Answers the credits step, card settings, Add cards' setup and Settings
    // are still saving, Back's included: the score screen asks once they're
    // saved, not for each one.
    var savingCredits = 0
    // The score screen or My wallet itself on top, with no sheet over it
    // and no credit answer still saving. A score started under the credits
    // step holds up the one Back asks for: the engine can't stop a run.
    var scoreInSight: Bool {
        tab == .wallet && MovingUpModifier.showsScore(walletPath) && savingCredits == 0
            && !addingCards && !addCardsOnScreen && !showingSettings
            && !showingWelcome && !showingDealsUpdate && incoming == nil && webPage == nil
    }
    // A score will be asked for soon: My wallet or the score on top, under
    // a sheet or still saving, or one Back away (card settings, the credits
    // step), or Add cards about to close onto My wallet.
    private var scoreSoon: Bool {
        if addingCards && !addingCardsInPlace { return true }
        return tab == .wallet && (MovingUpModifier.showsScore(walletPath)
            || MovingUpModifier.showsScore(Array(walletPath.dropLast())))
    }
    var nextPath: [Route] = []
    var cardsPath: [Route] = []
    // Next card's and Best setups' filters, kept on this phone. Until the
    // reward kind is tapped, it follows the saved cards (WalletCards.kind).
    var filters: NextFilters {
        didSet {
            if filters.kind != oldValue.kind && !defaultingKind && !kindChosen {
                kindChosen = true
                UserDefaults.standard.set(true, forKey: Self.kindChosenKey)
            }
            Self.save(filters, Self.filtersKey)
            warmUp()
        }
    }
    @ObservationIgnored private var kindChosen = UserDefaults.standard.bool(forKey: AppModel.kindChosenKey)
    @ObservationIgnored private var defaultingKind = false
    var showingWelcome = false
    // The welcome's "Check a store": At a store's search takes the cursor.
    var searchingStore = false
    var addingCards = false
    // Opened from an answer: Done goes back to it, not to My wallet.
    var addingCardsInPlace = false
    // Add cards until it has finished closing: `addingCards` turns false as
    // it starts to.
    var addCardsOnScreen = false
    var showingSettings = false
    // Settings opens at Watch purchases (`go(.watchPurchases)`).
    var openWatchPurchases = false
    // Add your deals, or Update your deals, over whichever tab is up.
    var showingDealsUpdate = false
    // A sent cheat sheet or moved cards, shown before anything is added.
    var incoming: IncomingLink?
    // An earnrate.dev link the app has no screen for, shown as the page.
    var webPage: WebPage?
    private(set) var nudgeDismissed: Bool
    private(set) var remindersOn: Bool
    private var notificationOffers = NotificationOffers()
    @ObservationIgnored private let notificationOfferDefaults = UserDefaults.standard
    @ObservationIgnored private var notificationSwitchPending = false
    // The phone has notifications off for earnrate, so reminders can't be.
    private(set) var notificationsDenied = false
    // The phone lets earnrate notify, so card changes can be told.
    private(set) var notificationsAllowed = false
    private(set) var cardChangesOn = CardChanges.on
    private(set) var announcementsOn = Announcements.on
    // Goes up each time RootView may ask iOS for its rating prompt.
    private(set) var ratingRequests = 0
    // Goes up when a tap from outside the app closes every sheet, so what
    // it opens never lands behind one; screens close their own on it.
    private(set) var sheetCloses = 0
    @ObservationIgnored private var sheetsClosedAt: ContinuousClock.Instant?

    @ObservationIgnored private var wallet = WalletFile()
    // A kept Who pays? partner: this iPhone only, never in the wallet.
    let partner = PartnerStore(unlocked: { UIApplication.shared.isProtectedDataAvailable })
    // Easy mode's saved rules: this iPhone only, never in the wallet.
    let easy = EasyModeStore(unlocked: { UIApplication.shared.isProtectedDataAvailable })
    // Day one's record of picker adds: this iPhone only, never in the wallet.
    let dayOne = DayOneStore(unlocked: { UIApplication.shared.isProtectedDataAvailable })
    // The deals shared from banks' own pages: this iPhone only, never in the wallet.
    #if DEBUG
    let deals = DealsFixture.launched?.store() ?? DealsStore(unlocked: { UIApplication.shared.isProtectedDataAvailable })
    #else
    let deals = DealsStore(unlocked: { UIApplication.shared.isProtectedDataAvailable })
    #endif
    @ObservationIgnored lazy var purchases = PurchaseCommit(
        files: SpendFiles(directory: .applicationSupportDirectory),
        unlocked: { UIApplication.shared.isProtectedDataAvailable },
        settings: { [unowned self] in copySettings },
        apply: { [unowned self] settings in try restoreCopy(settings) },
        publish: { [unowned self] saved, changed in
            if walletLoaded, !notificationOffers.history.gotValue,
               saved.entries.contains(where: { row in
                   (row.state == .recorded || ([.nothing, .needsKind].contains(row.state) && row.spending != nil))
                       && !ApplePayLog.shared.entries.contains { $0.id == row.id }
               }) {
                noteNotificationValue()
            }
            ApplePayLog.shared.publish(saved)
            // A Watch purchase settled here (booked, matched, undone): its Watch hears.
            if let inbox = WatchInbox.shared(), WatchBooking.follow(saved, inbox: inbox) {
                WatchSender.shared.sendOwed()
            }
            spendingEvidenceRevision += 1
            if changed {
                ShoppingSession.shared.invalidateTable()
                WatchHereTable.shared.invalidate()
                walletCopyChanged()
                if isReady { try? await refreshWallet() }
            }
        },
        replaced: { [unowned self] in
            try easy.reset(notice: nil)
            try dayOne.reset()
            try deals.reset()
            // A booking file this app can't read books nothing, so it never holds up the journal.
            try? WatchBooking.shared.replaced()
            WatchSender.shared.walletReplaced()
            StoreNudges.shared.forgetHere()
        },
        landed: {
            ShoppingSession.shared.invalidateTable()
            WatchHereTable.shared.invalidate()
        },
        // Every wallet save, and a committed replacement: the Watch's wallet
        // generation. Missed (a crash), the next check or token catches up.
        saved: { [unowned self] wallet, changed in
            guard changed || WatchBooking.shared.replacing,
                  let engine = try? await purchaseEngine() else { return }
            _ = try? await WatchBooking.shared.saved(wallet, engine: engine)
        }
    )

    func purchaseEngine() async throws -> Engine {
        if case .ready(let engine) = phase { return engine }
        return try await EngineLoader.open().0
    }

    // The card data the engines were loaded from, for the second engine.
    @ObservationIgnored private var source: CardData.Source?
    // A second engine for the slow answers (Next card, Best setups, whether
    // a fee is worth it), so they never hold up a store answer.
    @ObservationIgnored private var worker: Task<Engine, Error>?
    // Answers worked out for this revision, and those being worked out.
    @ObservationIgnored private var done: [String: Data] = [:]
    @ObservationIgnored private var working: [String: Task<Data, Error>] = [:]
    @ObservationIgnored private var warming: Task<Void, Never>?
    @ObservationIgnored private var warmingAfterScore = false
    // One score at a time, the newest wallet's: an ask for another wallet
    // supersedes the one waiting, and nothing starts for a wallet changed
    // since. JavaScriptCore can't stop a run once started, so the next one
    // waits for it rather than queue behind it on the second engine.
    @ObservationIgnored private var scoreJob: (key: String, task: Task<WalletScore?, Error>)?
    // The last earnrate score and the from-scratch best it was measured
    // against, each under the key it was worked out for (score.json).
    @ObservationIgnored private var scoreSaved = ScoreFile.load()
    @ObservationIgnored private var checkingData = false
    @ObservationIgnored private var checksInUse = CardData.checks() ?? "{}"
    @ObservationIgnored private var pending: Destination?
    // Taps wait in `pending` until the wallet is read and the first screen
    // picked; routed sooner, start() would overwrite them.
    @ObservationIgnored private var routable = false
    // Counts taps from outside the app, so a link still being looked up
    // never lands after a newer tap.
    private(set) var routes = 0
    @ObservationIgnored private var elsewhere: Task<Void, Never>?
    @ObservationIgnored private var elsewhereDay = ""
    @ObservationIgnored private var nudging: Task<Void, Never>?
    @ObservationIgnored private var watching: Task<Void, Never>?
    @ObservationIgnored private var booking: Task<Void, Never>?
    private static let recentsKey = "recentSearches"
    private static let welcomedKey = "welcomed"
    private static let nudgeKey = "addCardsNudgeDismissed"
    private static let filtersKey = "nextCardFilters"
    private static let kindChosenKey = "nextCardKindChosen"
    private static let billPicksKey = "bills"
    nonisolated private static let dataCheckedKey = "cardDataChecked"
    private static let remindersKey = "remindersOn"
    private static let notificationOffersKey = "notificationOffers"
    private static let indexedKey = "spotlightIndexedPlaces"
    static let firstOpenedKey = "firstOpenedDay"
    private static let lastOpenedKey = "lastOpenedDay"
    private static let daysOpenedKey = "daysOpened"
    private static let ratingAskedKey = "ratingAskedDay"
    private static let recentsKept = 8

    var isReady: Bool {
        if case .ready = phase { true } else { false }
    }

    var hasCards: Bool { !walletCards.isEmpty }

    // A purchase queued to be recorded, a queue that can't be read, or a
    // wallet write not yet committed: the wallet isn't settled yet.
    var writesWaiting: Bool { (try? purchases.waiting().isEmpty) != true || purchases.committing }

    // Not until the saved wallet has loaded, or it flashes for people with cards.
    var showsNudge: Bool { walletLoaded && !hasCards && !nudgeDismissed }

    private var blockedOffers: Set<NotificationOffers.Kind> {
        var blocked = NotificationOffers.priorChoices(notificationOfferDefaults)
        if StoreNudges.shared.on || StoreNudges.shared.offerDismissed { blocked.insert(.store) }
        if remindersOn { blocked.insert(.deadlines) }
        if cardChangesOn { blocked.insert(.changes) }
        if announcementsOn { blocked.insert(.news) }
        return blocked
    }

    private var canOfferNotifications: Bool {
        walletLoaded && !showingWelcome && !addingCards && !addCardsOnScreen
            && !showingSettings && !showingDealsUpdate && dayOneInvite == nil && incoming == nil && webPage == nil
    }

    var walletNotificationOffer: NotificationOffers.Placement? {
        if canShowNotificationOffer(.store) { return .store }
        if canShowNotificationOffer(.changes) { return .changes }
        return nil
    }

    func canShowNotificationOffer(_ placement: NotificationOffers.Placement) -> Bool {
        guard canOfferNotifications,
              (placement.kind != .store && placement.kind != .changes || hasCards)
        else { return false }
        if case .todo = placement, canShowNotificationOffer(.store) { return false }
        return notificationOffers.canShow(placement, blocked: blockedOffers, now: .now, calendar: .current)
    }

    func showsNotificationOffer(_ placement: NotificationOffers.Placement) -> Bool {
        notificationOffers.isShowing(placement, blocked: blockedOffers, now: .now, calendar: .current)
    }

    func showNotificationOffer(_ placement: NotificationOffers.Placement) {
        guard canShowNotificationOffer(placement) else { return }
        updateNotificationOffers { _ = $0.show(placement, blocked: blockedOffers, now: .now, calendar: .current) }
    }

    func noteNotificationForeground() {
        updateNotificationOffers { $0.foreground(hasCards: hasCards, now: .now, calendar: .current) }
    }

    func endNotificationForeground() {
        notificationOffers.background()
    }

    func noteNotificationAnswer(_ title: String) {
        updateNotificationOffers { $0.openAnswer(title) }
    }

    private func noteNotificationValue() {
        updateNotificationOffers { $0.completeValue() }
    }

    func retireNotificationOffer(_ kind: NotificationOffers.Kind) {
        updateNotificationOffers { $0.retire(kind) }
    }

    private func updateNotificationOffers(_ update: (inout NotificationOffers) -> Void) {
        var next = notificationOffers
        update(&next)
        if next.history != notificationOffers.history {
            #if DEBUG
            if notificationOfferDefaults.object(forKey: "EarnrateOfferDays") == nil {
                notificationOfferDefaults.set(try? JSONEncoder().encode(next.history), forKey: Self.notificationOffersKey)
            }
            #else
            notificationOfferDefaults.set(try? JSONEncoder().encode(next.history), forKey: Self.notificationOffersKey)
            #endif
        }
        notificationOffers = next
    }

    var showsDayOneNotificationOffer: Bool {
        let path: [Route]
        switch tab {
        case .store: path = storePath
        case .wallet: path = walletPath
        case .next: path = nextPath
        case .cards: path = cardsPath
        }
        if case .dayOne = path.last { return true }
        return false
    }

    @ObservationIgnored private var retryAfterUnlock = false
    @ObservationIgnored private var walletRefreshOwed = false
    @ObservationIgnored private var walletRefreshGeneration = 0

    private init() {
        recents = UserDefaults.standard.stringArray(forKey: Self.recentsKey) ?? []
        nudgeDismissed = UserDefaults.standard.bool(forKey: Self.nudgeKey)
        remindersOn = UserDefaults.standard.bool(forKey: Self.remindersKey)
        filters = UserDefaults.standard.data(forKey: Self.filtersKey)
            .flatMap { try? JSONDecoder().decode(NextFilters.self, from: $0) } ?? NextFilters()
        if let data = UserDefaults.standard.data(forKey: Self.notificationOffersKey),
           let history = try? JSONDecoder().decode(NotificationOffers.History.self, from: data) {
            notificationOffers = NotificationOffers(history: history)
        }
        #if DEBUG
        if UserDefaults.standard.object(forKey: "EarnrateOfferDays") != nil {
            let days = min(5, max(0, UserDefaults.standard.integer(forKey: "EarnrateOfferDays")))
            notificationOffers = NotificationOffers()
            for offset in 0..<days {
                if let day = Calendar.current.date(byAdding: .day, value: -offset, to: .now) {
                    notificationOffers.foreground(hasCards: true, now: day, calendar: .current)
                }
            }
            if days > 0 { notificationOffers.completeValue() }
            notificationOffers.background()
        }
        #endif
        // Versions before 1.4 kept no word on whether the reward kind was
        // picked. One saved that isn't the default was, so an update keeps
        // it instead of following the saved cards.
        if UserDefaults.standard.object(forKey: Self.kindChosenKey) == nil {
            kindChosen = filters.kind != NextFilters().kind
            UserDefaults.standard.set(kindChosen, forKey: Self.kindChosenKey)
        }
        watchPower()
        for event in [UIApplication.protectedDataDidBecomeAvailableNotification, UIApplication.didBecomeActiveNotification] {
            NotificationCenter.default.addObserver(forName: event, object: nil, queue: .main) { _ in
                Task { @MainActor in
                    let model = AppModel.shared
                    if model.partner.state == .locked, model.isReady { await model.loadPartner() }
                    if model.easy.state == .locked, model.isReady { model.loadEasy() }
                    if model.dayOne.locked, model.isReady { model.dayOne.load() }
                    guard UIApplication.shared.isProtectedDataAvailable else { return }
                    if model.walletLoaded { Task { await model.settleDeals() } }
                    if model.retryAfterUnlock {
                        model.retryAfterUnlock = false
                        model.phase = .loading
                        await model.start()
                    } else if model.isReady {
                        await model.retryWalletRefresh()
                    }
                }
            }
        }
    }

    private static func save(_ value: some Encodable, _ key: String) {
        UserDefaults.standard.set(try? JSONEncoder().encode(value), forKey: key)
    }

    // Loading the engine takes a moment, so it happens off the main thread
    // while the tabs show a spinner. Someone with cards starts on My wallet;
    // the welcome shows once, on the first launch. Then the slow answers are
    // worked out in the background, and earnrate.dev is asked for newer
    // card data.
    func start() async {
        guard case .loading = phase else { return }
        guard UIApplication.shared.isProtectedDataAvailable else {
            retryAfterUnlock = true
            return
        }
        do {
            let opened = UserDefaults.standard.string(forKey: Self.firstOpenedKey) != nil
            try await purchases.classifyInstall(opened: opened, note: WalletCopy.noteInstall)
            await checkNotifications()
            NotificationOffers.migrateCardChanges(notificationOfferDefaults, opened: opened, allowed: notificationsAllowed)
            cardChangesOn = CardChanges.on
        } catch {
            retryAfterUnlock = true
            if UIApplication.shared.isProtectedDataAvailable { phase = .failed("Couldn't read My wallet.") }
            return
        }
        noteOpened()
        WalletCopy.start()
        if WalletCopy.allowed {
            NotificationCenter.default.addObserver(forName: NSUbiquitousKeyValueStore.didChangeExternallyNotification, object: nil, queue: .main) { _ in
                Task { @MainActor in await AppModel.shared.lookForCopy() }
            }
        }
        do {
            let clock = ContinuousClock()
            let began = clock.now
            let (engine, source) = try await EngineLoader.open()
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "EarnrateBenchmark") {
                print("bench load \(began.duration(to: clock.now))")
                await Self.benchmark(engine)
            }
            #endif
            self.source = source
            dataVersion = try await engine.info().version
            dataDownloaded = source.downloaded
            // The refresh below is the day's: the app turning active once the
            // engine is ready mustn't start a second (`refreshElsewhereIfNewDay`).
            elsewhereDay = Day.text(.now)
            phase = .ready(engine)
            #if DEBUG
            if UserDefaults.standard.bool(forKey: "EarnrateWalletReadChecks") {
                do {
                    try await checkWalletReads()
                    print("WalletReadChecks passed")
                } catch {
                    preconditionFailure("WalletReadChecks failed: \(error)")
                }
                return
            }
            if UserDefaults.standard.bool(forKey: "EarnratePartnerChecks") {
                do {
                    try await PartnerStoreChecks.run(engine)
                    print("PartnerStoreChecks passed")
                } catch {
                    preconditionFailure("PartnerStoreChecks failed: \(error)")
                }
                return
            }
            if UserDefaults.standard.bool(forKey: "EarnrateWatchBookingChecks") {
                do {
                    try await WatchBookingChecks.run(engine)
                    print("WatchBookingChecks passed")
                } catch {
                    preconditionFailure("WatchBookingChecks failed: \(error)")
                }
                return
            }
            if UserDefaults.standard.bool(forKey: "EarnrateWatchReviewChecks") {
                do {
                    try await WatchReviewChecks.run(engine)
                    print("WatchReviewChecks passed")
                } catch {
                    preconditionFailure("WatchReviewChecks failed: \(error)")
                }
                return
            }
            if UserDefaults.standard.bool(forKey: "EarnrateWatchReceiptChecks") {
                do {
                    try await WatchReceiptChecks.run(engine)
                    print("WatchReceiptChecks passed")
                } catch {
                    preconditionFailure("WatchReceiptChecks failed: \(error)")
                }
                return
            }
            if UserDefaults.standard.bool(forKey: "EarnrateDayOneChecks") {
                do {
                    try await DayOneStoreChecks.run(engine)
                    print("DayOneStoreChecks passed")
                } catch {
                    preconditionFailure("DayOneStoreChecks failed: \(error)")
                }
                return
            }
            if UserDefaults.standard.bool(forKey: "EarnrateEasyChecks") {
                do {
                    try await EasyModeStoreChecks.run(engine)
                    print("EasyModeStoreChecks passed")
                } catch {
                    preconditionFailure("EasyModeStoreChecks failed: \(error)")
                }
                return
            }
            if UserDefaults.standard.bool(forKey: "EarnrateSpendChecks") {
                do {
                    try await SpendStoreChecks.run()
                    try await checkSpendingEditor()
                    print("SpendStoreChecks passed")
                } catch {
                    preconditionFailure("SpendStoreChecks failed: \(error)")
                }
                return
            }
            if let spec = UserDefaults.standard.string(forKey: "EarnrateTrip") { TripStore.shared.pretend(spec) }
            #endif
            TripStore.shared.dropIfOver()
            AbroadMode.shared.followTrip()
            home = try await request("home", Self.homeFields)
            if let home { StoreNudges.shared.useText(home.nudges) }
            dayOne.load()
            #if DEBUG
            if let id = UserDefaults.standard.string(forKey: "EarnrateOfferDayOne"),
               let added = Self.addedDays(wallet.load())[id] {
                dayOne.record(id, added: added)
            }
            #endif
            do {
                try await refreshWallet()
            } catch {
                if walletRefreshOwed { retryAfterUnlock = true }
                throw error
            }
            // Before My wallet shows, or the stack changes height under it.
            #if DEBUG
            if let fixture = DealsFixture.launched { await fixture.fill(deals, wallet: wallet.load(), ask: askDeals) }
            #endif
            await settleDeals()
            walletLoaded = true
            #if DEBUG
            // `-EarnratePartner capital-one-savor,capital-one-quicksilver`:
            // that list kept as Partner's cards, for screenshots.
            // `-EarnratePartnerName Sam` names it.
            if let spec = UserDefaults.standard.string(forKey: "EarnratePartner") {
                _ = await keepPartner(spec.split(separator: ",").map(String.init),
                                      name: UserDefaults.standard.string(forKey: "EarnratePartnerName"))
            }
            #endif
            await loadPartner()
            loadEasy()
            reconcileDayOne()
            // An update, or a write that failed, still gets its copy.
            walletCopyChanged(atLaunch: true)
            routable = true
            // Someone who opened the app from a link sees what it opened,
            // not the welcome.
            let arriving = pending != nil
            if let pending {
                self.pending = nil
                go(pending)
            } else if hasCards {
                tab = .wallet
            }
            var welcome = !arriving && !UserDefaults.standard.bool(forKey: Self.welcomedKey) && !hasCards
            #if DEBUG
            if let screen = UserDefaults.standard.string(forKey: "EarnrateOpen") {
                openForScreenshot(screen)
                // The trip page, Easy mode and the Plans with no cards are
                // shot without the welcome over them.
                if screen.hasPrefix("travel") || screen.hasPrefix("answer:") || screen.hasPrefix("easy") || screen == "next:plans" || screen == "wallet:plans" {
                    welcome = false
                }
            }
            if let id = UserDefaults.standard.string(forKey: "EarnrateOfferWatchTest") {
                Task { await debugOfferWatch(id, engine) }
            }
            if let taps = UserDefaults.standard.string(forKey: "EarnrateLogPurchase") {
                Task { await debugLogPurchases(taps) }
            }
            if let demo = UserDefaults.standard.string(forKey: "EarnrateShoppingDemo") {
                SystemShoppingActivities.demo(demo)
            }
            // `-EarnrateNewsOn YES`: announcements on, as the switch turns them on.
            if UserDefaults.standard.bool(forKey: "EarnrateNewsOn") {
                Task { await setAnnouncements(true) }
            }
            #endif
            // After a reinstall, Welcome back shows in place of the welcome.
            let offered = arriving ? false : await lookForCopy()
            if welcome && !offered { showingWelcome = true }
            if notificationOffers.foregrounded { noteNotificationForeground() }
        } catch {
            phase = .failed(error.localizedDescription)
            return
        }
        EarnrateShortcuts.updateAppShortcutParameters()
        await ApplePayLog.shared.process()
        await checkForData()
    }

    // Shortcuts' screens differ by iOS version, and so do the steps for them.
    private static var homeFields: [String: Any] {
        ["ios": ProcessInfo.processInfo.operatingSystemVersion.majorVersion]
    }

    #if DEBUG
    // `-EarnrateOpen next`, `big` (Big purchase), `travel` (the trip page; `travel:us`, `travel:there`), `protection:phone` or `protection:rental`, `store`, `here` (Card for here), `purchases` (Apple Pay purchases), `answer:Whole Foods`, `card:amex-gold`,
    // `compare:amex-gold,chase-sapphire-preferred` (from the first card's page),
    // `wallet:sheet` (scrolled to the cheat sheet), `wallet:deck` (each
    // card brought forward in turn), `wallet:worth` (the year's figure's
    // (i) open),
    // `credits-back` (Back from the score's credits step),
    // `score-race` (a credit marked and put back before its score's card
    // part lands),
    // `settings` (the wallet's settings),
    // `my-spending` (My spending, from the settings),
    // `deals:full` (My wallet with made-up deals, `DealsFixtures.swift`),
    // `card-settings:amex-gold#credits` (a saved card's settings, at a part),
    // `day-one:amex-gold` (Day one; `#preview`, `#credit=<id>`, `#offer`
    // its welcome bonus, `#editor` with My offer open),
    // `day-one-invite:amex-gold,amex-platinum` (the offer after Add cards),
    // `keep:amex-platinum` (a fee reminder's card page), `outside:Costco` (a widget tap
    // over the open Settings sheet, 3 seconds in) or
    // `brief:Whole Foods` (Siri's snippet for it), for screenshots and
    // recordings from the command line.
    var screenshotDetail: String?
    var screenshotBrief: Brief?
    var screenshotSpokenDeals: SpokenDeals?
    // `widgets:easy`: the Lock Screen widgets with Easy mode's field.
    // `widgets:shopping` (waiting, a credit and a cap), `widgets:shopping-more`
    // (a rate, past its time, hidden and ended) and `widgets:shopping-island`
    // (the Island and the Watch's sizes): the trip's Live Activity layouts
    // with fixtures, drawn in the app, without a trip or location.
    var screenshotEasyWidgets: WidgetSnapshot?
    var screenshotSpending = false

    // `who-pays:<plans|share|code|details|keep|friend|same|empty|invalid|partner|link|bad-link>[:<purchase>[:<amount>[:<friend's name>]]]`.
    // `plans` is the sheet as Plans opens it; `share` starts on sharing
    // (`code` with the code shown, `details` with Partner's cards open);
    // `keep` asks to replace a kept partner, the name filling Keep's field;
    // `empty` is the sheet with nobody's cards yet; `link` previews a link's
    // two cards and `bad-link` one that can't be read.
    private func openWhoPays(_ detail: String?) {
        let parts = (detail ?? "friend").split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        let held = walletCards.map(\.id)
        var guest: WhoPaysGuest
        switch parts.first ?? "" {
        case "plans": guest = .opening(partner: partner.cards)
        case "share": guest = WhoPaysGuest(cards: [], share: true)
        case "code": guest = WhoPaysGuest(cards: [], share: true, showCode: true)
        case "details": guest = WhoPaysGuest(cards: [], share: true, details: true)
        case "keep": guest = WhoPaysGuest(cards: ["capital-one-savor", "capital-one-quicksilver"], review: true)
        case "same": guest = WhoPaysGuest(cards: held)
        case "empty": guest = WhoPaysGuest(cards: [])
        case "invalid": guest = WhoPaysGuest(cards: ["not-a-card"])
        case "link": guest = WhoPaysGuest(cards: [], fragment: "p=1/ocsm.zh6r")
        case "bad-link": guest = WhoPaysGuest(cards: [], fragment: "p=1/zzzz")
        case "partner": guest = WhoPaysGuest(cards: ["capital-one-savor", "capital-one-quicksilver"], role: .saved)
        default: guest = WhoPaysGuest(cards: ["capital-one-savor", "capital-one-quicksilver"])
        }
        if parts.count > 1, !parts[1].isEmpty { guest.query = parts[1] }
        if parts.count > 2 { guest.amount = Double(parts[2]) }
        if parts.count > 3 { guest.name = PersonName.clean(parts[3]) }
        incoming = .whoPays(guest)
    }

    // `easy` (the preview: across every card with `--wallet empty`),
    // `easy:details` (How this is worked out), `easy:spending` (My spending
    // over it, then Back after 4 seconds), `easy:add` (Add my cards from
    // the preview), `easy:on` (the rules turned on first), `easy:wallet`
    // (turned on, then My wallet's row and sheet) or `easy:full` (turned
    // on, then Full cheat sheet).
    private func openEasy(_ detail: String?) {
        walletPath = [.easyMode]
        switch detail {
        case "spending":
            walletPath = [.easyMode, .mySpending]
            Task {
                try? await Task.sleep(for: .seconds(4))
                walletPath = [.easyMode]
            }
        case "details", "add", "on", "wallet", "full":
            Task {
                guard let result = try? await easyModeScreen(), let plan = result.text.plan else { return }
                switch detail {
                case "details": walletPath = [.easyMode, .easyDetails(plan.details)]
                case "add": addingCards = true
                case "wallet", "full":
                    try? turnOnEasy(plan.mapping, from: result.stamp)
                    walletPath = detail == "full" ? [.fullSheet] : []
                default: try? turnOnEasy(plan.mapping, from: result.stamp)
                }
            }
        default: break
        }
    }

    // `widgets:easy`: the estimate's rules turned on, and the Lock Screen
    // widgets drawn with Easy mode's field beside each sheet as a fixture
    // from the engine. The widgets' own file is left as it is.
    private func showEasyWidgets() {
        Task {
            guard let result = try? await easyModeScreen(), let plan = result.text.plan else { return }
            try? turnOnEasy(plan.mapping, from: result.stamp)
            guard let data = try? await raw("widgets", [:], wallet: true, worker: true),
                  var object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  var sheets = object["sheets"] as? [[String: Any]]
            else { return }
            for i in sheets.indices {
                let labels = (sheets[i]["rows"] as? [[String: Any]])?.compactMap { $0["label"] } ?? []
                let fields: [String: Any] = ["accepted": plan.mapping.fields, "labels": labels, "until": sheets[i]["until"] ?? ""]
                guard let easy = try? await raw("easyWidget", fields, wallet: false) else { return }
                sheets[i]["easy"] = try? JSONSerialization.jsonObject(with: easy, options: .fragmentsAllowed)
            }
            object["sheets"] = sheets
            guard let merged = try? JSONSerialization.data(withJSONObject: object) else { return }
            screenshotEasyWidgets = try? JSONDecoder().decode(WidgetSnapshot.self, from: merged)
        }
    }

    private func openForScreenshot(_ screen: String) {
        let parts = screen.split(separator: ":", maxSplits: 1).map(String.init)
        screenshotDetail = parts.count == 2 ? parts[1] : nil
        switch parts.first {
        case "widgets" where screenshotDetail == "easy": showEasyWidgets()
        case "next":
            // `next:plans` is scrolled to the tools; `next:offers` is every offer.
            tab = .next
            if screenshotDetail == "offers" { nextPath = [.nextOffers] }
        case "setups":
            // `setups:members` and `setups:pairs` are scrolled to those groups.
            tab = .next
            nextPath = [.bestSetups]
        case "big":
            tab = .next
            nextPath = [.bigPurchase]
        case "travel":
            // `travel:us` opens on a U.S. trip; `travel:there` as if the
            // phone were in Japan, for this launch only; `#book` and the
            // like scroll to a section.
            if parts.count == 2, parts[1].hasPrefix("there") { AbroadMode.shared.pretend(country: "JP") }
            tab = .wallet
            walletPath = [.travel]
        // A trip, phone, rental car and bills open from My wallet's Plans.
        case "protection" where parts.count == 2:
            tab = .wallet
            walletPath = [.protection(parts[1])]
        case "bills":
            tab = .wallet
            walletPath = [.bills(parts.count == 2 ? parts[1] : nil)]
        case "cards": tab = .cards
        case "store": tab = .store
        case "here":
            tab = .store
            storePath = [.here]
        case "settings":
            tab = .wallet
            showingSettings = true
        case "who-pays":
            tab = .wallet
            openWhoPays(screenshotDetail)
        case "my-spending":
            tab = .wallet
            showingSettings = true
            screenshotSpending = true
        case "purchases":
            tab = .wallet
            walletPath = [.purchases]
            if let taps = ["logged": "Target|12.34|Double Cash", "kind": "Zyxwv Qrst|20|Double Cash",
                           "failed": "Whole Foods||Gold Card"][screenshotDetail ?? ""] {
                Task { await debugLogPurchases(taps) }
            }
        case "deals":
            screenshotDetail = nil
            tab = .wallet
            DealsFixture.launched?.show(in: self)
        case "easy":
            tab = .wallet
            openEasy(screenshotDetail)
        case "score":
            tab = .wallet
            walletPath = [.score]
        case "score-later":
            // My wallet, then the score screen 20 seconds in: with
            // `-EarnrateLowPower`, the card part held until it opens.
            tab = .wallet
            Task {
                try? await Task.sleep(for: .seconds(20))
                walletPath = [.score]
            }
        case "keep" where parts.count == 2:
            tab = .wallet
            walletPath = [.keep(parts[1])]
        case "outside" where parts.count == 2:
            tab = .wallet
            showingSettings = true
            Task {
                try? await Task.sleep(for: .seconds(3))
                go(.link(.answer(parts[1])))
            }
        case "brief" where parts.count == 2:
            tab = .wallet
            Task { screenshotBrief = try? await brief(parts[1]) }
        case "answer" where parts.count == 2:
            tab = .wallet
            walletPath = [.answer(parts[1])]
        case "card" where parts.count == 2:
            // `card:amex-gold#fee` is scrolled to whether the fee is worth it,
            // `#credits` to its statement credits, `#offer` to its welcome
            // offer as an offer watch's tap opens it.
            let id = String(parts[1].split(separator: "#")[0])
            tab = .wallet
            walletPath = [parts[1].hasSuffix("#offer") ? .offer(id) : .card(id)]
        case "day-one" where parts.count == 2:
            // `day-one:amex-gold` from its card page; `#preview` a preview
            // that saves nothing; `#credit=resy` with that credit open;
            // `#offer` the welcome bonus; `#editor` with My offer open.
            let parts = parts[1].split(separator: "#").map(String.init)
            let id = parts[0]
            tab = .wallet
            let preview = parts.contains("preview")
            walletPath = [.card(id), .dayOne(id, preview: preview)]
            if parts.contains("offer") || parts.contains("editor") { walletPath.append(.dayOneOffer(id, preview: preview)) }
        case "day-one-invite" where parts.count == 2:
            // `day-one-invite:amex-gold[,amex-platinum]`: the offer after Add
            // cards, over My wallet, for cards held.
            tab = .wallet
            let ids = parts[1].split(separator: ",").map(String.init)
            Task {
                try? await Task.sleep(for: .seconds(1))
                dayOneInvite = await dayOneInvitation(ids)
            }
        case "card-settings" where parts.count == 2:
            let id = parts[1].split(separator: "#", maxSplits: 1).map(String.init)
            tab = .wallet
            walletPath = [.settings(id[0], id.count == 2 ? SettingsFocus(rawValue: id[1]) : nil)]
        case "compare" where parts.count == 2:
            let ids = parts[1].split(separator: ",").map(String.init)
            if ids.count == 2 {
                tab = .wallet
                walletPath = [.card(ids[0]), .compare(ids[0], ids[1])]
            }
        case "web" where parts.count == 2:
            if let url = URL(string: parts[1]) { go(.web(url)) }
        case "news-tap":
            // Taps the announcement `-EarnrateNewsSoon` sets, a few seconds
            // after it arrives (`yarn ios:sim news`).
            Task {
                let center = UNUserNotificationCenter.current()
                center.removeDeliveredNotifications(withIdentifiers: [Announcements.soon])
                for _ in 0..<120 {
                    if let shown = await center.deliveredNotifications().first(where: { $0.request.identifier == Announcements.soon }),
                       let news = shown.request.content.userInfo["news"] as? [String: String] {
                        try? await Task.sleep(for: .seconds(6))
                        Announcements.open(news)
                        return
                    }
                    try? await Task.sleep(for: .milliseconds(500))
                }
            }
        case "news-clear":
            // Off, so no plan books the previewed announcement again, before
            // `yarn ios:sim news` puts the phone's records back; then tells it.
            Task {
                await setAnnouncements(false)
                let center = UNUserNotificationCenter.current()
                center.removePendingNotificationRequests(withIdentifiers: [Announcements.soon])
                center.removeDeliveredNotifications(withIdentifiers: [Announcements.soon])
                try? Data().write(to: URL.cachesDirectory.appending(path: "news-cleared"))
            }
        case "credits-back":
            // The credits step over the score, then Back, 4 seconds in.
            tab = .wallet
            walletPath = [.score, .scoreCredits]
            Task {
                try? await Task.sleep(for: .seconds(4))
                walletPath = [.score]
            }
        case "score-race":
            tab = .wallet
            walletPath = [.score]
            Task { await debugScoreRace() }
        case "welcome-back":
            // Welcome back, offering the wallet on the phone as iCloud's copy:
            // to an empty phone, with `welcome-back:add` to one holding its
            // first two cards, or with `welcome-back:same` to one holding all
            // of them but not the copy's My spending (`:keep` with Keep's
            // question up), or `:spending` a copy with only My spending.
            // Nothing is read from or written to iCloud.
            tab = .wallet
            Task { await debugWelcomeBack(screenshotDetail) }
        default: tab = .wallet
        }
    }

    private func debugWelcomeBack(_ detail: String?) async {
        var fields = copyFields()
        if detail == "same" || detail == "keep" || detail == "spending" { fields["spending"] = ["Groceries": 650] }
        if detail == "spending" { fields["wallet"] = NSNull() }
        guard let data = try? await raw("walletCopy", fields, wallet: detail != "spending"),
              let text = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["write"] as? String
        else { return }
        var phone = "null"
        if detail == "add", let saved = wallet.load(),
           var object = try? JSONSerialization.jsonObject(with: saved) as? [String: Any],
           let cards = object["cards"] as? [Any] {
            object["cards"] = Array(cards.prefix(2))
            object.removeValue(forKey: "past_cards")
            if let json = try? JSONSerialization.data(withJSONObject: object) { phone = String(decoding: json, as: UTF8.self) }
        } else if detail == "same" || detail == "keep", let saved = wallet.load() {
            phone = String(decoding: saved, as: UTF8.self)
        }
        incoming = .restore(text, phone: phone)
    }

    // Once the wallet's score is saved, a credit answer changes and its
    // score's first part shows; before the card part lands, the wallet is put
    // back byte for byte. What's shown then must be the saved score, current.
    private func debugScoreRace() async {
        for _ in 0..<300 where scoreSaved.key != scoreKey() || scoreStale {
            try? await Task.sleep(for: .milliseconds(100))
        }
        guard let before = wallet.load() else { return }
        for card in walletCards {
            guard let tiles = try? await cardSettings(card.id).credits?.tiles, !tiles.isEmpty else { continue }
            for mark in ["all", "none"] where wallet.load() == before {
                _ = await edit(card.id, ["credits": mark])
            }
            if wallet.load() != before { break }
        }
        guard wallet.load() != before else { return print("score-race: no credit to change") }
        for _ in 0..<2000 where cachedScore?.cardPending != true && scoreSaved.key != scoreKey() {
            try? await Task.sleep(for: .milliseconds(10))
        }
        print("score-race: first part shown \(cachedScore?.cardPending == true)")
        try? await purchases.access { current in
            try purchases.saveWallet(before, over: current)
            walletCopyChanged()
            try await refreshWallet()
        }
        print("score-race: put back, stale \(scoreStale)")
        for _ in 0..<300 where scoreStale {
            try? await Task.sleep(for: .milliseconds(10))
        }
        print("score-race: shown is saved \(cachedScore == scoreSaved.score), stale \(scoreStale), pending \(cachedScore?.cardPending == true)")
    }
    #endif

    // The newest card data on the phone; a download the engine can't load
    // is deleted, and the app's own data used.
    nonisolated static func open() async throws -> (Engine, CardData.Source) {
        if let downloaded = CardData.downloaded() {
            if let engine = try? downloaded.engine() { return (engine, downloaded) }
            CardData.discard()
        }
        let bundled = try CardData.bundled()
        return (try bundled.engine(), bundled)
    }

    // MARK: Card data updates

    // At most once a day (on launch, back in the foreground, or when iOS
    // runs the background refresh): asks earnrate.dev for its card data's
    // version and, only when that's newer than the data here, downloads
    // it, checks it with a fresh engine and stores it. Offline, or with
    // data the engine can't read, nothing changes. New data is then checked
    // against the offers being watched. Announcements are set again after
    // every look, a 304 included.
    func checkForData() async {
        guard !Task.isCancelled, case .ready(let engine) = phase, !checkingData else { return }
        checkingData = true
        defer { checkingData = false }
        let before = dataVersion
        guard let (fresh, stored, version) = await Self.downloadNewer(engine) else {
            guard !Task.isCancelled else { return }
            await useChecks()
            if !Task.isCancelled { await Announcements.plan(engine: engine) }
            return
        }
        guard case .ready = phase else { return }
        ShoppingSession.shared.invalidateTable()
        WatchHereTable.shared.invalidate()
        source = CardData.Source(catalog: stored, downloaded: true)
        worker = nil
        lastTargets = nil
        phase = .ready(fresh)
        dataVersion = version.version
        dataDownloaded = true
        // A committed catalog must refresh its in-memory views even on expiry.
        await useChecks(fresh: true)
        home = try? await request("home", Self.homeFields)
        try? await refreshWallet()
        await loadPartner()
        await finishDataRefresh(fresh, after: before, version: version.version)
    }

    // The check days stored with the last version file, on the engines
    // already running (`fresh` ones started without them); a screen worked
    // out before them shows them next time.
    private func useChecks(fresh: Bool = false) async {
        let checks = CardData.checks() ?? "{}"
        guard fresh || checks != checksInUse else { return }
        checksInUse = checks
        if case .ready(let engine) = phase { try? await engine.useChecks(checks) }
        if let worker, let engine = try? await worker.value { try? await engine.useChecks(checks) }
        done = done.filter { !$0.key.hasPrefix("compare|") }
    }

    // The background refresh. In a process iOS launched just for it, the
    // screens haven't opened an engine: the check runs on the process's
    // first engine, and the screens open whatever data is stored by then.
    func refreshInBackground() async {
        guard !Task.isCancelled else { return }
        let opened = notificationOfferDefaults.string(forKey: Self.firstOpenedKey) != nil
        NotificationOffers.migrateCardChanges(notificationOfferDefaults, opened: opened, allowed: await CardChanges.allowed())
        OfferWatch.scheduleRefresh()
        if isReady {
            await checkForData()
            return
        }
        guard let engine = try? await EngineLoader.open().0,
              let before = try? await engine.info().version
        else { return }
        guard let (fresh, _, version) = await Self.downloadNewer(engine) else {
            if !Task.isCancelled { await Announcements.plan(engine: engine) }
            return
        }
        if !isReady {
            nudging?.cancel()
            lastTargets = nil
            EngineLoader.reset()
        }
        await finishDataRefresh(fresh, after: before, version: version.version)
    }

    private func finishDataRefresh(_ engine: Engine, after before: String, version: String) async {
        await CardChanges.check(engine, after: before, version: version)
        guard !Task.isCancelled else { return }
        await OfferWatch.check(engine)
        guard !Task.isCancelled else { return }
        await Announcements.plan(engine: engine)
    }

    // A newer release from earnrate.dev, checked and stored, with an engine
    // on it; nil when there's none, it's been checked today, or it fails.
    nonisolated private static func downloadNewer(_ engine: Engine) async -> (Engine, String, CatalogVersion)? {
        guard !Task.isCancelled else { return nil }
        let finish = PerformanceSignposts.begin("Catalog refresh")
        defer { finish() }
        let base = dataBase
        let defaults = UserDefaults.standard
        // The first off list can arrive between the version request and a failed catalog download.
        var attemptKey: String {
            defaults.stringArray(forKey: CardData.featureOffKey) == nil ? "cardDataFirstAttempt" : dataCheckedKey
        }
        if base == CardDataFetcher.site,
           let last = defaults.object(forKey: attemptKey) as? Date,
           Date.now.timeIntervalSince(last) < 24 * 60 * 60 {
            return nil
        }
        do {
            let current = try await engine.info()
            let fetcher = CardDataFetcher(base: base)
            let hasMetadata = defaults.bool(forKey: CardData.newsSavedKey) && defaults.stringArray(forKey: CardData.featureOffKey) != nil
            let sent = hasMetadata ? defaults.string(forKey: CardData.etagKey) : nil
            let latest = try await fetcher.latest(etag: sent)
            try Task.checkCancellation()
            guard case .version(let release, let etag, let checks, let news, let off) = latest else {
                defaults.set(Date.now, forKey: dataCheckedKey)
                return nil
            }
            CardData.saveChecks(checks)
            CardData.saveNews(news)
            await useFeatureOff(off)
            try Task.checkCancellation()
            // The ETag is kept once this release is dealt with, so a check
            // that fails partway is tried again. A release this engine
            // refused once isn't downloaded again.
            guard release.format == current.format,
                  release.isNewer(than: current.version),
                  defaults.string(forKey: CardData.refusedKey) != release.version
            else {
                defaults.set(Date.now, forKey: dataCheckedKey)
                defaults.set(etag, forKey: CardData.etagKey)
                return nil
            }
            let file = try await fetcher.catalog(release.version)
            try Task.checkCancellation()
            #if DEBUG
            let clock = ContinuousClock()
            let began = clock.now
            #endif
            let validation = Task.detached(priority: .utility) { () async throws -> (Engine, String, CatalogVersion) in
                try Task.checkCancellation()
                let fresh = try Engine()
                let stored = try await fresh.adopt(file, bundle: CardData.bundled().catalog)
                try Task.checkCancellation()
                let version = try await fresh.info()
                guard version.isNewer(than: current.version) else {
                    throw Engine.Failure.script("Card data \(version.version) isn't newer.")
                }
                return (fresh, stored, version)
            }
            let checked = await withTaskCancellationHandler {
                await validation.result
            } onCancel: {
                validation.cancel()
            }
            try Task.checkCancellation()
            #if DEBUG
            print("card data: \(release.version) checked in \(began.duration(to: clock.now)): \(checked.map { _ in "used" })")
            #endif
            switch checked {
            case .success(let result):
                try CardData.save(result.1, result.2)
                defaults.set(Date.now, forKey: dataCheckedKey)
                defaults.set(etag, forKey: CardData.etagKey)
                return result
            case .failure(let error as Engine.Failure):
                defaults.set(Date.now, forKey: dataCheckedKey)
                defaults.set(etag, forKey: CardData.etagKey)
                defaults.set(release.version, forKey: CardData.refusedKey)
                throw error
            case .failure(let error):
                throw error
            }
        } catch {
            guard !Task.isCancelled, !(error is CancellationError), (error as? URLError)?.code != .cancelled else { return nil }
            defaults.set(Date.now, forKey: attemptKey)
            #if DEBUG
            print("card data: \(error.localizedDescription)")
            #endif
            return nil
        }
    }

    private static func useFeatureOff(_ off: [String]) {
        guard !Task.isCancelled else { return }
        CardData.saveFeatureOff(off)
        let hadLockScreen = PreviewFeatures.on(.lockScreen)
        let hadWatchPurchases = WatchBooking.enabled
        guard PreviewFeatures.use(off) else { return }
        if !hadWatchPurchases && WatchBooking.enabled { WatchHereTable.shared.invalidate() }
        StoreNudges.shared.featureOffChanged(lockChanged: hadLockScreen != PreviewFeatures.on(.lockScreen))
        shared.updateWatch()
        if shared.walletLoaded { Task { await shared.settleDeals() } }
    }

    // Debug builds can point at another copy of the site, such as
    // site-dist served on this Mac: launch with -EarnrateCardData <url>.
    // That also checks on every launch.
    nonisolated private static var dataBase: URL {
        #if DEBUG
        if let given = UserDefaults.standard.string(forKey: "EarnrateCardData"),
           let url = URL(string: given) {
            return url
        }
        #endif
        return CardDataFetcher.site
    }

    func about() async throws -> About {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? ""
        let build = info?["CFBundleVersion"] as? String ?? ""
        var fields: [String: Any] = ["appVersion": "\(version) (\(build))", "downloaded": dataDownloaded]
        if let refused = UserDefaults.standard.string(forKey: CardData.refusedKey) { fields["refused"] = refused }
        return try await request("about", fields)
    }

    #if DEBUG
    // Times the engine's calls on a three-card wallet, for checking speed
    // with JavaScriptCore's JIT off (launch with -EarnrateBenchmark YES).
    private static func benchmark(_ engine: Engine) async {
        let wallet: [String: Any] = [
            "version": 1, "valuations": [:], "memberships": [],
            "cards": [["id": "amex-gold"], ["id": "chase-sapphire-preferred"], ["id": "citi-double-cash"]],
        ]
        let filters: [String: Any] = ["kind": "any", "noAnnualFee": false, "business": false]
        let calls: [(String, String, [String: Any])] = [
            ("store (yours)", "answer", ["query": "Whole Foods", "all": false, "wallet": wallet]),
            ("store (every)", "answer", ["query": "Costco", "all": false]),
            ("cheat sheet", "walletHome", ["wallet": wallet]),
            ("next card", "nextCard", ["filters": filters, "wallet": wallet]),
            ("best setups", "bestSetups", ["filters": filters, "wallet": wallet]),
            ("card page", "cardPage", ["id": "amex-gold", "feeWorth": false, "wallet": wallet]),
            ("fee check", "cardFeeCheck", ["id": "amex-gold", "wallet": wallet]),
        ]
        let clock = ContinuousClock()
        // The score on the saved wallet (`yarn ios:sim open … --wallet nine`
        // first): the from-scratch best, then a score with it passed in.
        if let saved = WalletFile().load(), let object = try? JSONSerialization.jsonObject(with: saved) {
            for round in 1...2 {
                var began = clock.now
                guard let ask = try? JSONSerialization.data(withJSONObject: ["wallet": object]),
                      let scratch = try? await engine.call("scoreScratch", String(decoding: ask, as: UTF8.self)),
                      let best = try? JSONSerialization.jsonObject(with: scratch) else { break }
                print("bench \(round) score scratch \(began.duration(to: clock.now))")
                began = clock.now
                guard let fields = try? JSONSerialization.data(withJSONObject: ["wallet": object, "scratch": best]) else { break }
                _ = try? await engine.call("walletScore", String(decoding: fields, as: UTF8.self))
                print("bench \(round) score \(began.duration(to: clock.now))")
            }
        }
        for round in 1...2 {
            for (label, name, fields) in calls {
                guard let data = try? JSONSerialization.data(withJSONObject: fields) else { continue }
                let began = clock.now
                _ = try? await engine.call(name, String(decoding: data, as: UTF8.self))
                print("bench \(round) \(label) \(began.duration(to: clock.now))")
            }
        }
    }
    #endif

    func finishWelcome(addCards: Bool) {
        UserDefaults.standard.set(true, forKey: Self.welcomedKey)
        showingWelcome = false
        if addCards { addingCards = true } else { searchingStore = true }
    }

    // The days the app is opened on, kept only on this phone, for when it
    // may ask for a rating.
    func noteOpened() {
        guard purchases.installClassified else { return }
        let defaults = UserDefaults.standard
        let today = Day.text(.now)
        if defaults.string(forKey: Self.firstOpenedKey) == nil { defaults.set(today, forKey: Self.firstOpenedKey) }
        guard defaults.string(forKey: Self.lastOpenedKey) != today else { return }
        defaults.set(today, forKey: Self.lastOpenedKey)
        defaults.set(defaults.integer(forKey: Self.daysOpenedKey) + 1, forKey: Self.daysOpenedKey)
    }

    // After an answer whose pick beat the everyday card: asks the engine's
    // gate, and never over the welcome or another sheet. `leaving` is the
    // answer just left; if it's still in a tab's path, it was only covered.
    func answerPaidOff(leaving query: String? = nil) async {
        let defaults = UserDefaults.standard
        var fields: [String: Any] = ["daysOpened": defaults.integer(forKey: Self.daysOpenedKey)]
        for (field, key) in [("firstOpened", Self.firstOpenedKey), ("lastAsked", Self.ratingAskedKey), ("refused", CardData.refusedKey)] {
            if let value = defaults.string(forKey: key) { fields[field] = value }
        }
        guard isReady,
              let moment: RatingMoment = try? await request("ratingMoment", fields), moment.ask,
              !showingWelcome, !addingCards, !showingSettings, !showingDealsUpdate, incoming == nil, webPage == nil
        else { return }
        if let query, [storePath, walletPath, nextPath, cardsPath].contains(where: {
            $0.contains { if case .answer(query, _, _) = $0 { true } else { false } }
        }) { return }
        defaults.set(Day.text(.now), forKey: Self.ratingAskedKey)
        ratingRequests += 1
    }

    func dismissNudge() {
        nudgeDismissed = true
        UserDefaults.standard.set(true, forKey: Self.nudgeKey)
    }


    // MARK: Engine calls

    // `deals` adds the stores of saved deals, for the search box only: Siri and
    // Shortcuts must never be given one.
    func suggest(_ query: String, deals: Bool = false) async -> [Suggestion] {
        var fields: [String: Any] = ["query": query]
        if deals { addDeals(to: &fields) }
        let found: Suggestions? = try? await request("suggest", fields)
        return found?.suggestions ?? []
    }

    // The places Apple Maps found near the phone, matched to stores and
    // kinds of place, with the saved cards' pick for each.
    func nearby(_ places: [[String: Any]]) async throws -> [NearbyRow] {
        let found: NearbyRows = try await request("nearby", ["places": places, "abroad": AbroadMode.shared.on], wallet: true)
        return found.rows
    }

    // The stores near the phone to offer for store nudges.
    func nudgeStores(_ places: [[String: Any]]) async throws -> NudgeStores {
        try await request("nudgeStores", ["places": places])
    }

    // `payment` and `abroad` are how this one purchase is paid, as the
    // site's This purchase asks; neither is saved. `whole` reads the query
    // as a place's name, never for an amount.
    // `kindFrom` says where `kind` came from, for a place Card for here found.
    // `amount`: the amount chip's, in place of one typed with the store (0 for none).
    func answer(_ query: String, scope: Scope?, kind: String?, kindFrom: String? = nil, appleKind: String? = nil, all: Bool, payment: String? = nil, abroad: Bool = false, whole: Bool = false, amount: Double? = nil) async throws -> Answer {
        var fields: [String: Any] = ["query": query, "all": all, "abroad": abroad, "whole": whole]
        if let amount { fields["amount"] = amount }
        if let scope { fields["scope"] = scope.rawValue }
        if let kind { fields["kind"] = kind }
        if let kindFrom { fields["kindFrom"] = kindFrom }
        if let appleKind { fields["appleKind"] = appleKind }
        if let payment { fields["payment"] = payment }
        if scope != .every { addDeals(to: &fields) }
        return try await request("answer", fields, wallet: true)
    }

    func record(_ cardId: String, id: UUID, date: Date, query: String, store: String, kind: String?,
                kindFrom: String?, amount: Double, abroad: Bool, whole: Bool, payment: String?) async throws -> PurchaseEntry {
        try await ApplePayLog.shared.manual(id: id, date: date, merchant: store, amount: amount,
                                            card: cardId, kind: kind, kindFrom: kindFrom, abroad: abroad,
                                            query: query, whole: whole, payment: payment)
    }

    func logPurchase(_ cardId: String, merchant: String, merchantId: String?, channel: String?, amount: Double, abroad: Bool, kind: String?, picked: String?, capturedDay: String, draft: PurchaseCommit.Draft) async throws -> LoggedPurchase {
        var fields: [String: Any] = ["cardId": cardId, "merchant": merchant, "amount": amount, "abroad": abroad, "capturedDay": capturedDay, "today": draft.today]
        if let kind { fields["kind"] = kind }
        fields["merchantId"] = merchantId
        fields["channel"] = channel
        if let picked { fields["picked"] = picked }
        let sent = Sent(wallet: draft.wallet, spending: spending)
        let data = try await raw("logPurchase", fields, wallet: true, worker: false, sent: sent)
        let logged = try JSONDecoder().decode(LoggedPurchase.self, from: data)
        if ["recorded", "store"].contains(logged.status),
           let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
           let next = result["wallet"], !(next is NSNull) {
            draft.wallet = try JSONSerialization.data(withJSONObject: next, options: [.sortedKeys])
        }
        return logged
    }

    func undoLogged(_ undo: String, draft: PurchaseCommit.Draft) async throws {
        let object = try JSONSerialization.jsonObject(with: Data(undo.utf8))
        let sent = Sent(wallet: draft.wallet, spending: spending)
        let data = try await raw("undoLogged", ["undo": object], wallet: true, worker: false, sent: sent)
        guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let next = result["wallet"], !(next is NSNull)
        else { throw SpendFailure.conflict }
        if let delta = object as? [String: Any], delta["bonus"] is [String: Any] {
            guard let card = delta["cardId"] as? String, let wallet = next as? [String: Any],
                  let cards = wallet["cards"] as? [[String: Any]],
                  let bonus = cards.first(where: { $0["id"] as? String == card })?["bonus"] as? [String: Any]
            else { throw SpendFailure.conflict }
            if bonus["met"] != nil, let target = bonus["spend"] as? Double,
               let spent = bonus["spent"] as? Double, spent < target { throw SpendFailure.conflict }
        }
        draft.wallet = try JSONSerialization.data(withJSONObject: next, options: [.sortedKeys])
    }

    // The short names of cards the catalog has, saved or not.
    func cardNames(_ ids: [String]) async throws -> [String: String] {
        try await request("shortNames", ["ids": ids])
    }

    // Which saved card a card's name in Apple Wallet is, if only one fits.
    func matchCard(_ name: String, draft: PurchaseCommit.Draft) async throws -> CardNameMatch {
        let sent = Sent(wallet: draft.wallet, spending: spending)
        let data = try await raw("matchCard", ["name": name], wallet: true, worker: false, sent: sent)
        return try JSONDecoder().decode(CardNameMatch.self, from: data)
    }

    // Two cards side by side: on the second engine, like whether a fee is
    // worth it.
    func compareCards(_ a: String, _ b: String) async throws -> CompareScreen {
        let data = try await slow("compare|\(a)|\(b)", "compareCards", ["a": a, "b": b])
        return try JSONDecoder().decode(CompareScreen.self, from: data)
    }

    func cachedCompare(_ a: String, _ b: String) -> CompareScreen? {
        done["compare|\(a)|\(b)"].flatMap { try? JSONDecoder().decode(CompareScreen.self, from: $0) }
    }

    // The cards to compare `first` with, or to start from with none.
    func comparePicker(first: String?, matching query: String) async throws -> ComparePicker {
        try await request("comparePicker", ["id": orNull(first), "query": query], wallet: true)
    }

    // After a card is removed from its page or its settings: My wallet's
    // first screen, not the page of a card no longer held.
    func showWalletAfterRemoving() {
        showWallet()
    }

    // My wallet's first screen, set by code (see `walletPathSets`).
    func showWallet() {
        walletPathSets += 1
        tab = .wallet
        walletPath = []
    }

    // My wallet's screens, set by code (see `walletPathSets`).
    private func setWalletPath(_ path: [Route]) {
        walletPathSets += 1
        walletPath = path
    }

    // Opens a screen on top of the tab that's showing.
    func push(_ route: Route) {
        switch tab {
        case .store: storePath.append(route)
        case .wallet: walletPath.append(route)
        case .next: nextPath.append(route)
        case .cards: cardsPath.append(route)
        }
    }

    // The form the site's Add to Apple Wallet button posts, for the saved
    // cards; nil with none.
    func walletPass() async throws -> WalletPassRequest? {
        let data = try await raw("walletPass", [:], wallet: true)
        return try? JSONDecoder().decode(WalletPassRequest.self, from: data)
    }

    func cards(matching query: String) async throws -> CardGroups {
        try await request("cards", ["query": query], wallet: true)
    }

    // Without whether the fee is worth it, which feeCheck works out.
    func cardPage(_ id: String) async throws -> CardPage {
        try await request("cardPage", ["id": id, "feeWorth": false], wallet: true)
    }

    func cachedFeeCheck(_ id: String) -> FeeCheck? {
        done["fee|\(id)"].flatMap { try? FeeCheck($0) }
    }

    // Every level worked out: slow, so on the second engine.
    func feeCheck(_ id: String) async throws -> FeeCheck {
        try FeeCheck(try await slow("fee|\(id)", "cardFeeCheck", ["id": id]))
    }

    // The fee section after a tap, from what feeCheck worked out: quick.
    // Each of `level`, `picked` and `against` left nil is as the section opens.
    func feeCheckView(_ basis: Data, level: String?, picked: [String]?, against: String?) async throws -> FeeCheckScreen {
        var fields: [String: Any] = ["basis": try JSONSerialization.jsonObject(with: basis)]
        if let level { fields["level"] = level }
        if let picked { fields["picked"] = picked }
        if let against { fields["against"] = against }
        return try await request("feeCheckView", fields)
    }

    // `asked` keeps the questions first asked on screen once answered.
    func setup(for ids: [String], asked: Setup.Asked? = nil) async throws -> Setup {
        var fields: [String: Any] = ["ids": ids]
        if let asked { fields["asked"] = asked.json }
        return try await request("setup", fields, wallet: true)
    }

    func cardSettings(_ id: String) async throws -> CardSettings {
        try await request("cardSettings", ["id": id], wallet: true)
    }

    func walletSettings() async throws -> WalletSettings {
        try await request("walletSettings", [:], wallet: true)
    }

    func pastCards() async throws -> PastCards {
        try await request("pastCards", [:], wallet: true)
    }

    func removal(_ id: String) async throws -> Removal {
        try await request("removal", ["id": id])
    }

    func cachedNextCard() -> NextCard? {
        done[nextKey(sending(), filters)].flatMap { try? JSONDecoder().decode(NextCard.self, from: $0) }
    }

    func nextCard() async throws -> NextCard {
        try JSONDecoder().decode(NextCard.self, from: try await nextCardData(filters))
    }

    private func nextCardData(_ filters: NextFilters) async throws -> Data {
        let sent = sending()
        return try await slow(nextKey(sent, filters), "nextCard", ["filters": filters.json], sent: sent)
    }

    // Next card's answer for every chip, so a tap finds it kept: quick once
    // one is worked out, since the engine tries each card once.
    func warmNextCardChips() async {
        for filters in filters.chips {
            guard !Task.isCancelled, !holdsForPower else { return }
            _ = try? await nextCardData(filters)
        }
    }

    // The slowest answer the app asks for (every card alone and in pairs).
    func cachedSetups() -> BestSetups? {
        done[setupsKey(sending())].flatMap { try? JSONDecoder().decode(BestSetups.self, from: $0) }
    }

    func bestSetups() async throws -> BestSetups {
        let sent = sending()
        return try JSONDecoder().decode(BestSetups.self, from: try await slow(setupsKey(sent), "bestSetups", ["filters": filters.json], sent: sent))
    }

    // My wallet's number tile; nil with no cards.
    func walletWorth() async throws -> WalletWorth? {
        try JSONDecoder().decode(WalletWorth?.self, from: try await slow("worth|\(spendingRevision)", "walletWorth", [:]))
    }

    // MARK: The earnrate score

    // The last score worked out, shown at once (from score.json at launch)
    // while `walletScore()` works out a new one; nil with no cards.
    // `scoreStale` says it was worked out for another wallet, spending,
    // card data or day.
    private(set) var cachedScore: WalletScore? = ScoreFile.load().score
    // The key `cachedScore` was worked out for. A first part moves it but not
    // `scoreSaved.key`, so only this says whose score is on screen.
    @ObservationIgnored private var shownKey: String? = ScoreFile.load().key
    private(set) var scoreStale = true
    // The last try at a new score failed: until the next change, the
    // screens show the stale score as it is, or say there's none, rather
    // than wait for one.
    private(set) var scoreFailed = false
    // The key whose first part is shown while its card to add's points are
    // still on their way.
    @ObservationIgnored private var pendingKey: String?
    // The key whose first part is shown with its card part held back by Low
    // Power Mode until the score screen opens (`scoreScreenOpened`).
    @ObservationIgnored private var heldKey: String?

    // The score shown is this wallet's, whole or still waiting on its
    // card to add's points: a first part whose card part was dropped is
    // asked for again.
    private func scoreShown(_ key: String) -> Bool {
        shownKey == key && (cachedScore?.cardPending != true || pendingKey == key || heldKey == key)
    }

    private func show(_ score: WalletScore?, for key: String?) {
        cachedScore = score
        shownKey = key
    }

    // The credits step's words from the last score that had them: the
    // engine's, the same for every wallet, so the step can open before its
    // own score lands. Nil until a score has had them.
    var creditWords: WalletScore.Credits? { cachedScore?.credits ?? scoreSaved.words }

    // The score for the wallet as it is now: kept for the day, so only the
    // first call after a change waits for the engine (a few seconds).
    @discardableResult
    func walletScore() async throws -> WalletScore? {
        guard hasCards else {
            forgetScore()
            return nil
        }
        let key = scoreKey()
        if scoreSaved.key == key {
            show(scoreSaved.score, for: key)
            scoreStale = false
            return scoreSaved.score
        }
        if let job = scoreJob, job.key == key { return try await job.task.value }
        let before = scoreJob?.task
        before?.cancel()
        let task = Task { [weak self] () async throws -> WalletScore? in
            _ = try? await before?.value
            try Task.checkCancellation()
            guard let self, key == self.scoreKey() else { throw CancellationError() }
            return try await self.workOutScore(key)
        }
        scoreJob = (key, task)
        // Only its own job: a newer one for the same wallet may follow.
        defer { if scoreJob?.task == task { scoreJob = nil } }
        return try await task.value
    }

    private func workOutScore(_ key: String) async throws -> WalletScore? {
        defer {
            if pendingKey == key { pendingKey = nil }
            // A job that ends without landing leaves no score marked current
            // that isn't: a first part whose card part was dropped is stale.
            if hasCards { scoreStale = !scoreShown(scoreKey()) }
        }
        scoreFailed = false
        do {
            var fields: [String: Any] = ["today": Day.text(.now)]
            // One snapshot of the wallet and spending for the scratch best
            // and both parts, so no part counts amounts another didn't.
            let sent = sending()
            guard key == scoreKey(sent) else { throw CancellationError() }
            if let scratch = try await scoreScratch(sent) {
                fields["scratch"] = ["cardIds": scratch.cardIds, "net": scratch.net]
            }
            // Superseded while the from-scratch best was worked out.
            try Task.checkCancellation()
            guard key == scoreKey() else { throw CancellationError() }
            // Cached under the score's own key: between a wallet save and its
            // revision, `done` still holds the old wallet's answers. The
            // number comes first; the card to add's points take a second
            // search, unless the engine kept it (after a credit answer).
            fields["part"] = "first"
            var score = try JSONDecoder().decode(WalletScore?.self, from: try await slow("score-first|\(key)", "walletScore", fields, sent: sent))
            if score?.cardPending == true {
                guard key == scoreKey() else { return score }
                show(score, for: key)
                if holdsForPower {
                    #if DEBUG
                    print("low-power: card part held")
                    #endif
                    heldKey = key
                    scoreStale = false
                    scoreLanded()
                    return score
                }
                heldKey = nil
                pendingKey = key
                scoreStale = false
                fields["part"] = "card"
                score = try await cardPart(key, fields, sent: sent, first: score)
            }
            // The wallet changed while it was worked out: the next call has it.
            guard key == scoreKey() else { return score }
            scoreSaved.key = key
            scoreSaved.score = score
            if let words = score?.credits { scoreSaved.words = words }
            ScoreFile.save(scoreSaved)
            show(score, for: key)
            scoreStale = false
            scoreLanded()
            // Into the history only once it's seen: `MovingUpModifier`.
            return score
        } catch {
            // A try for a wallet since changed, or one a newer ask took over,
            // leaves the newer try's state be.
            if key == scoreKey() && !(error is CancellationError) {
                scoreFailed = true
                scoreLanded()
            }
            throw error
        }
    }

    // The whole score, after its first part: tried once more after a moment,
    // then the first part with nothing left pending, so the card to add's
    // row shows without its points rather than wait on them.
    private func cardPart(_ key: String, _ fields: [String: Any], sent: Sent, first: WalletScore?) async throws -> WalletScore? {
        for again in [false, true] {
            if again {
                try await Task.sleep(for: .seconds(1))
                guard key == scoreKey() else { throw CancellationError() }
            }
            do {
                return try JSONDecoder().decode(WalletScore?.self, from: try await slow("score|\(key)", "walletScore", fields, sent: sent))
            } catch is CancellationError {
                throw CancellationError()
            } catch {}
        }
        var settled = first
        settled?.cardPending = nil
        return settled
    }

    // The warm-up that waited for this wallet's score goes on.
    private func scoreLanded() {
        if warmingAfterScore { warmUp(after: .zero) }
    }

    // The best one or two cards from every card for this spending: the
    // slow half of a score, the same all day for the same spending,
    // memberships, point values and card data.
    private func scoreScratch(_ given: Sent? = nil) async throws -> ScoreFile.Scratch? {
        let sent = given ?? sending()
        let key = scratchKey(sent)
        if scoreSaved.scratchKey == key, let scratch = scoreSaved.scratch { return scratch }
        let data = try await slow("score-scratch|\(key)", "scoreScratch", ["today": Day.text(.now)], sent: sent)
        let scratch = try JSONDecoder().decode(ScoreFile.Scratch?.self, from: data)
        guard key == scratchKey() else { return scratch }
        scoreSaved.scratchKey = key
        scoreSaved.scratch = scratch
        ScoreFile.save(scoreSaved)
        return scratch
    }

    private func forgetScore() {
        show(nil, for: nil)
        pendingKey = nil
        heldKey = nil
        scoreStale = false
        ScoreHistory.shared.walletReplaced()
        guard scoreSaved.score != nil || scoreSaved.key != nil else { return }
        scoreSaved.key = nil
        scoreSaved.score = nil
        ScoreFile.save(scoreSaved)
    }

    // Start my score over (a hidden 10-second hold on the score's badge): no
    // history and no stored score, so the score screen works out a first
    // score; cards and answers stay.
    func startScoreOver() {
        ScoreHistory.shared.reset()
        // Worked out again, as a first score is: only the from-scratch best
        // stays kept.
        done = done.filter { !$0.key.hasPrefix("score|") && !$0.key.hasPrefix("score-first|") }
        show(nil, for: nil)
        pendingKey = nil
        heldKey = nil
        scoreStale = true
        scoreFailed = false
        scoreSaved.key = nil
        scoreSaved.score = nil
        ScoreFile.save(scoreSaved)
        showingSettings = false
        walletPathSets += 1
        tab = .wallet
        walletPath = [.score]
        // The wallet didn't change, so nothing keyed on `revision` asks.
        Task { try? await walletScore() }
    }

    private static func spendingText(_ spending: [String: Double]) -> String {
        spending.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: ",")
    }

    private func scoreKey(_ sent: Sent? = nil) -> String {
        let sent = sent ?? sending()
        let hash = SHA256.hash(data: sent.wallet ?? Data()).map { String(format: "%02x", $0) }.joined()
        return [Self.appBuild, dataVersion, hash, Self.spendingText(sent.spending), Day.text(.now)].joined(separator: "|")
    }

    private func scratchKey(_ sent: Sent? = nil) -> String {
        let sent = sent ?? sending()
        var parts: [String: Any] = [:]
        if let saved = sent.wallet, let object = try? JSONSerialization.jsonObject(with: saved) as? [String: Any] {
            parts["memberships"] = object["memberships"]
            parts["valuations"] = object["valuations"]
        }
        let given = (try? JSONSerialization.data(withJSONObject: parts, options: [.sortedKeys]))
            .map { String(decoding: $0, as: UTF8.self) } ?? ""
        return [Self.appBuild, dataVersion, given, Self.spendingText(sent.spending), Day.text(.now)].joined(separator: "|")
    }

    // A score.json from another build may carry that build's rows and wording.
    nonisolated private static let appBuild = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""

    // A big purchase's offers: every offer is ranked once, on the second
    // engine, so each tap after the first is quick.
    func cachedBigPurchase(_ pick: BigPurchasePick) -> BigPurchase? {
        done[pick.key].flatMap { try? JSONDecoder().decode(BigPurchase.self, from: $0) }
    }

    func bigPurchase(_ pick: BigPurchasePick) async throws -> BigPurchase {
        try JSONDecoder().decode(BigPurchase.self, from: try await slow(pick.key, "bigPurchase", pick.fields))
    }

    // The trip page and the protection screens: every card is ranked, so
    // they're worked out on the second engine.
    func cachedTravel() -> Travel? {
        done[travelKey].flatMap { try? JSONDecoder().decode(Travel.self, from: $0) }
    }

    func travel() async throws -> Travel {
        let fields: [String: Any] = ["trip": TripStore.shared.field, "here": orNull(AbroadMode.shared.found)]
        return try JSONDecoder().decode(Travel.self, from: try await slow(travelKey, "travel", fields))
    }

    // The saved trip and where location found the phone change the page.
    private var travelKey: String {
        let trip = TripStore.shared.trip
        return ["travel", trip?.cacheKey ?? "", AbroadMode.shared.found ?? "", Day.text(.now)].joined(separator: "|")
    }

    // The trip sheet's Done or Remove: saved on this phone, then My wallet's
    // To do, the trip page and the reminders are worked out again.
    func setTrip(_ trip: SavedTrip?) {
        TripStore.shared.save(trip)
        Task { try? await refreshWallet() }
    }

    func protection(_ id: String) async throws -> ProtectionScreen {
        try JSONDecoder().decode(ProtectionScreen.self, from: try await slow("protection|\(id)", "protection", ["id": id]))
    }

    // Bills: the bills tapped and their amounts are kept in this app's own
    // storage and only ever go to the engine on this phone. Every card is
    // ranked for each bill, so it's worked out on the second engine.
    private let billSelections = BillSelections(AppModel.loadBillPicks())
    var billPicks: [BillPick] { billSelections.picks }

    func setBillPicks(_ picks: [BillPick]) {
        billSelections.set(picks, writer: purchases) { [weak self] committed in
            Self.save(committed, Self.billPicksKey)
            self?.walletCopyChanged()
        }
    }

    func cachedBills(_ request: BillRequest) -> BillsScreen? {
        done[request.key].flatMap { try? JSONDecoder().decode(BillsScreen.self, from: $0) }
    }

    func bills(_ request: BillRequest) async throws -> BillsScreen {
        var fields: [String: Any] = [:]
        if let scope = request.scope { fields["scope"] = scope.rawValue }
        fields["picked"] = request.picks.map { ["key": $0.key, "monthly": $0.monthly.map { $0 as Any } ?? NSNull()] }
        let data = try await slow(request.key, "bills", fields)
        try Task.checkCancellation()
        return try JSONDecoder().decode(BillsScreen.self, from: data)
    }

    private static func loadBillPicks() -> [BillPick] {
        UserDefaults.standard.data(forKey: billPicksKey)
            .flatMap { try? JSONDecoder().decode([BillPick].self, from: $0) } ?? []
    }

    // My spending: the rows changed from the typical month and their amounts
    // a month, kept in this app's own storage (never in the wallet) and only
    // ever sent to the engine on this phone, with every wallet request.
    private(set) var spending: [String: Double] = AppModel.loadSpending()
    private static let spendingKey = "mySpending"

    private(set) var spendingRevision = 0
    private(set) var spendingEvidenceRevision = 0
    @ObservationIgnored private var editorDraft: SpendingDraft?
    #if DEBUG
    @ObservationIgnored private var failSpendingCheck = false
    #else
    private let failSpendingCheck = false
    #endif
    @ObservationIgnored private var submittedSpending: [String: Double]?

    func spendingDraft() -> SpendingDraft {
        SpendingDraft(spending, base: spendingRevision)
    }

    func editSpending(_ draft: SpendingDraft, amounts: [String: Double], reset: Bool = false) {
        draft.edit(amounts, reset: reset)
        let at = draft.revision
        draft.debounce = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            guard !Task.isCancelled, draft.revision == at else { return }
            self?.flushSpending(draft)
        }
    }

    func flushSpending(_ draft: SpendingDraft) {
        guard draft.pending else { return }
        let at = draft.revision
        purchases.editSettings { [weak self] in
            guard let self, draft.revision == at else { return }
            guard draft.base == spendingRevision, case .ready(let engine) = phase else {
                draft.saveFailed = true
                return
            }
            do {
                let store = spendStore(engine)
                let snapshot = try store.read()
                let kept = (snapshot.saved.spending?.sources ?? [:]).filter {
                    !draft.editedKeys.contains($0.key) && draft.amounts[$0.key] == $0.value.amount
                }
                try saveSpending(draft, amounts: draft.amounts, sources: kept, store: store, snapshot: snapshot)
            } catch {
                draft.saveFailed = true
            }
        }
    }

    private func saveSpending(_ draft: SpendingDraft, amounts: [String: Double],
                              sources: [String: SpendingSource], store: SpendStore,
                              snapshot: SpendStore.Snapshot) throws {
        let changed = amounts != spending
        let evidenceChanged = (snapshot.saved.spending?.sources ?? [:]) != sources
        defer {
            if evidenceChanged { spendingEvidenceRevision += 1 }
        }
        try draft.save(amounts, sources: sources, store: store, snapshot: snapshot) {
            guard changed else { return spendingRevision }
            let defaults = UserDefaults.standard
            let previous = defaults.data(forKey: Self.spendingKey)
            Self.save(amounts, Self.spendingKey)
            guard Self.loadSpending() == amounts, defaults.synchronize(), !failSpendingCheck else {
                defaults.set(previous, forKey: Self.spendingKey)
                throw SpendFailure.failed
            }
            spending = amounts
            spendingRevision += 1
            walletCopyChanged()
            revision += 1
            forgetAnswers()
            scoreStale = !scoreShown(scoreKey())
            scoreFailed = false
            updateElsewhere()
            warmUp()
            Task {
                await refreshSpendingHome(currentWalletHome)
            }
            return spendingRevision
        }
    }

    private func spendStore(_ engine: Engine) -> SpendStore {
        SpendStore(files: purchases.files, engine: engine, unlocked: purchases.unlocked)
    }

    private func withSpendingReview<T>(_ draft: SpendingDraft,
        _ body: (SpendingReview, Data?, SpendStore, SpendStore.Snapshot, Int) async throws -> T
    ) async throws -> T {
        let at = draft.revision
        let engine = try await purchaseEngine()
        return try await purchases.access { wallet in
            try draft.check(at, current: spendingRevision)
            let store = spendStore(engine)
            let today = Day.text(.now)
            let snapshot = try store.read()
            let section = snapshot.saved.spending
            let sources = (section?.sources ?? [:]).filter { spending[$0.key] == $0.value.amount }
            var totals = section?.totals
            #if DEBUG
            if screenshotDetail == "logged" { totals = Self.loggedFixture() }
            #endif
            let review = SpendingReview(today: today, spending: draft.amounts, totals: totals,
                                        evidence: sources, editedKeys: draft.editedKeys, copyOn: walletCopyOn)
            return try await body(review, wallet, store, snapshot, at)
        }
    }

    func reviewSpending(_ draft: SpendingDraft) async throws -> MySpending {
        try await withSpendingReview(draft) { review, wallet, store, _, at in
            let screen: MySpending = try await review.call("mySpending", engine: store.engine, wallet: wallet)
            try draft.check(at, current: spendingRevision)
            return screen
        }
    }

    // MARK: Who pays?

    @ObservationIgnored private var whoPaysText: (name: String?, text: WhoPaysScreenText)?

    // The sheet's words, with the kept partner's name where it was given.
    func whoPaysScreen() async throws -> WhoPaysScreenText {
        let name = partner.name
        if let whoPaysText, whoPaysText.name == name { return whoPaysText.text }
        var fields: [String: Any] = [:]
        if let name { fields["partner"] = name }
        let text: WhoPaysScreenText = try await request("whoPaysScreen", fields)
        whoPaysText = (name, text)
        return text
    }

    // A Who pays? link's products, to show before they're used.
    func whoPaysLink(_ fragment: String) async throws -> WhoPaysLinkPreview {
        try await request("whoPaysLink", ["fragment": fragment])
    }

    // The kept partner, read again and checked against the card data in use.
    func loadPartner() async {
        await partner.load(validate: checkPartner)
    }

    func checkPartner(_ snapshot: PartnerSnapshot) async throws -> PartnerCheck {
        try await request("whoPaysPartner", ["ids": snapshot.ids, "saved": snapshot.saved, "today": Day.text(.now)])
    }

    // MARK: Easy mode

    var easyStamp: EasyStamp {
        EasyStamp(wallet: revision, walletFile: wallet.load(), spending: spendingRevision, data: dataVersion,
                  day: Day.text(.now), choice: easy.revision)
    }

    func loadEasy() {
        easy.load(hasCards: hasCards)
        if easy.choice != nil { Task { await checkEasy() } }
        reconcileDayOne()
    }

    // The preview, or the saved rules checked against today's wallet, on the
    // second engine. With no saved cards it searches a batch of cards at a
    // time, checking for cancellation between batches; an answer worked out
    // from a wallet, spending, card data, day or choice that has since
    // changed is thrown away.
    func easyModeScreen(accepted: EasyMapping? = nil, progress: ((Int, Int) -> Void)? = nil) async throws -> EasyResult {
        let stamp = easyStamp
        let sent = Sent(wallet: stamp.walletFile, spending: spending)
        var fields: [String: Any] = ["today": stamp.day, "walletRevision": stamp.wallet, "selectionGeneration": stamp.choice]
        if let accepted { fields["accepted"] = accepted.fields }
        while true {
            try Task.checkCancellation()
            let data = try await raw("easyModeScreen", fields, wallet: true, worker: true, sent: sent)
            guard easyStamp == stamp else { throw EasyFailure.changed }
            let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            if object?["kind"] as? String == "partial", let prior = object?["prior"] {
                fields["prior"] = prior
                progress?(object?["done"] as? Int ?? 0, object?["total"] as? Int ?? 0)
                continue
            }
            return EasyResult(text: try JSONDecoder().decode(EasyModeText.self, from: data), stamp: stamp)
        }
    }

    // The wallet row's words and, with rules on, their sheet: names only,
    // so it's quick on the main engine.
    func easyWallet() async throws -> EasyWallet {
        var fields: [String: Any] = [:]
        if let mapping = easy.choice?.mapping { fields["accepted"] = mapping.fields }
        return try await request("easyWallet", fields, wallet: true)
    }

    // Saves rules only from an answer for the wallet file as it is now.
    func turnOnEasy(_ mapping: EasyMapping, from stamp: EasyStamp) throws {
        guard stamp == easyStamp else { throw EasyFailure.changed }
        if easy.state == .locked { throw EasyFailure.locked }
        try easy.turnOn(mapping, today: stamp.day)
    }

    func turnOffEasy() throws {
        try easy.turnOff()
    }

    // After every wallet change: saved rules that no longer fit the wallet
    // are turned off with a word on why. An answer that fails keeps them.
    func checkEasy() async {
        guard let choice = easy.choice else { return }
        guard hasCards else {
            try? easy.reset(notice: nil)
            return
        }
        guard let result = try? await easyModeScreen(accepted: choice.mapping),
              case .unavailable(let why) = result.text, why.savedChoice, easy.choice == choice
        else { return }
        try? easy.reset(notice: why.message)
    }

    // MARK: Deals

    // Everything saved from the banks that are switched on. Nil while Deals
    // is off, or its file can't be used (`deals.state` says why).
    private(set) var dealsHome: DealsScreen?
    // A card of a bank that's switched on, known also while the file can't be used.
    private(set) var holdsDealsCard = false
    // Goes up when the deals an answer would show can have changed.
    private(set) var dealsRevision = 0
    @ObservationIgnored private var dealsShown: (revision: Int, banks: Set<DealsBank>) = (0, [])
    @ObservationIgnored private var settlingDeals: Task<Void, Never>?
    @ObservationIgnored private var settleDealsAgain = false
    private(set) var dealsOffer = DealsOffer(refused: AppModel.dealsDefaults?.stringArray(forKey: AppModel.dealsNotNowKey) ?? [])
    private(set) var dealsRemind = AppModel.dealsDefaults?.bool(forKey: AppModel.dealsRemindKey) ?? false
    private static let dealsNotNowKey = "dealsNotNow"
    private static let dealsRemindKey = "dealsRemind"

    // A fixture's launch keeps its choices to itself.
    private static var dealsDefaults: UserDefaults? {
        #if DEBUG
        if DealsFixture.launched != nil { return nil }
        #endif
        return .standard
    }

    // The day deals count from: today, or a fixture's own.
    var dealsToday: String {
        #if DEBUG
        if DealsFixture.launched != nil { return DealsFixture.today }
        #endif
        return Day.text(.now)
    }

    enum DealsBlock: Equatable {
        case add // nothing saved yet: Add my deals, Not now
        case saved(DealsScreen)
    }

    // What My wallet shows under the stack, if anything.
    var dealsBlock: DealsBlock? {
        guard hasCards, let dealsHome, !dealsHome.banks.isEmpty else { return nil }
        if dealsHome.updated != nil { return .saved(dealsHome) }
        return dealsOffer.shows(for: dealsHome.banks) ? .add : nil
    }

    // The bank's last page, when it couldn't be read and none has been saved
    // for that card since.
    func dealsUnread(_ bank: DealsBank) -> DealsUnread? {
        deals.unread.last { $0.bank == bank }
    }

    private func askDeals(_ name: String, _ fields: [String: Any]) async throws -> Data {
        try await raw(name, fields, wallet: false)
    }

    private func addDeals(to fields: inout [String: Any]) {
        guard let saved = deals.sent(DealsBank.allOn) else { return }
        fields["deals"] = saved
        #if DEBUG
        if DealsFixture.launched != nil { fields["today"] = dealsToday }
        #endif
    }

    // Brings the saved deals up to date with the wallet, the inbox and the
    // switches, one run at a time. A call during a run waits for one more.
    func settleDeals() async {
        settleDealsAgain = true
        if settlingDeals == nil {
            settlingDeals = Task {
                while settleDealsAgain {
                    settleDealsAgain = false
                    await settleDealsOnce()
                }
                settlingDeals = nil
            }
        }
        await settlingDeals?.value
    }

    private func settleDealsOnce() async {
        // A wallet that can't be read isn't an empty one, and one whose
        // write isn't committed isn't the wallet yet.
        let held: () throws -> Any? = { [unowned self] in
            guard !purchases.committing else { throw SpendFailure.conflict }
            return try wallet.read().map { try JSONSerialization.jsonObject(with: $0) }
        }
        guard UIApplication.shared.isProtectedDataAvailable else { return }
        do { _ = try held() } catch { return }
        await deals.open(askDeals)
        do {
            try await deals.keep(for: held, ask: askDeals)
            if PreviewFeatures.on(.deals) {
                try await deals.take(wallet: held, banks: DealsBank.allOn, today: dealsToday, ask: askDeals)
            }
        } catch {
            // What's waiting stays for the next time the app is opened.
        }
        await showDeals()
    }

    private func showDeals() async {
        let banks = DealsBank.allOn
        let at = deals.revision
        // The extension still needs the cards when the deals can't be used.
        let screen = try? await dealsScreen(filter: .all, query: "")
        // Whatever changed them since shows them itself.
        guard at == deals.revision, banks == DealsBank.allOn else { return }
        if let screen {
            if holdsDealsCard == screen.banks.isEmpty { holdsDealsCard.toggle() }
            let listed = DealsCards(screen, on: banks)
            if (try? deals.inbox.cards()) != listed { try? deals.inbox.writeCards(listed) }
        }
        let next = PreviewFeatures.on(.deals) && deals.state.usable ? screen : nil
        if next != dealsHome { dealsHome = next }
        if dealsShown != (deals.revision, banks) {
            dealsShown = (deals.revision, banks)
            dealsRevision += 1
        }
        await DealsReminder.plan(on: dealsRemind, deals: dealsHome)
    }

    private func dealsScreen(filter: DealsFilter, query: String) async throws -> DealsScreen {
        let banks = DealsBank.allOn
        var fields: [String: Any] = ["today": dealsToday, "filter": filter.rawValue, "query": query]
        fields["deals"] = deals.sent(banks)
        let sent = try readableWallet()
        let data = try await raw("dealsScreen", fields, wallet: true, worker: false, sent: sent)
        guard var screen = try JSONDecoder().decode(DealsScreen?.self, from: data) else { throw DealsFailure.unreadable }
        screen.banks.removeAll { !banks.contains($0.bank) }
        return screen
    }

    // The Deals list, filtered and searched by the engine.
    func dealsList(_ filter: DealsFilter = .all, query: String = "") async throws -> DealsScreen {
        guard PreviewFeatures.on(.deals) else { throw DealsFailure.off }
        if let failure = deals.state.failure { throw failure }
        return try await dealsScreen(filter: filter, query: query)
    }

    // Siri's "Any deals at …", also before any screen has opened. Throws
    // rather than say there are none when they can't be read.
    func dealsAtStore(_ query: String) async throws -> SpokenDeals {
        guard PreviewFeatures.on(.deals), !DealsBank.allOn.isEmpty else { throw DealsFailure.off }
        guard UIApplication.shared.isProtectedDataAvailable else { throw DealsFailure.locked }
        await settleDeals()
        if let failure = deals.state.failure { throw failure }
        var fields: [String: Any] = ["query": query, "today": dealsToday]
        fields["deals"] = deals.sent(DealsBank.allOn)
        let sent: Sent
        do { sent = try readableWallet() } catch { throw DealsFailure.locked }
        let data = try await raw("dealsAtStore", fields, wallet: true, worker: false, sent: sent)
        guard let said = try JSONDecoder().decode(SpokenDeals?.self, from: data) else { throw DealsFailure.unreadable }
        return said
    }

    // Counting an answer keeps its store's name in UserDefaults, which is
    // backed up; a store known from a saved deal is never kept there.
    func dealNamed(_ query: String, whole: Bool) async -> Bool {
        if recents.contains(where: { $0.caseInsensitiveCompare(query) == .orderedSame }) { return false }
        var fields: [String: Any] = ["query": query, "whole": whole]
        addDeals(to: &fields)
        guard fields["deals"] != nil else { return false }
        return (try? await request("dealNamedAt", fields)) ?? true
    }

    // I added it, Not added and Hide deal; `edit.undo` takes either back. False when it
    // couldn't be saved, with the deal as it was.
    @discardableResult
    func editDeal(_ key: String, _ edit: DealEdit) async -> Bool {
        do { try await deals.edit(key, edit, ask: askDeals) } catch { return false }
        await showDeals()
        return true
    }

    // Settings' Delete all deals: the file, damaged or not, and any share
    // still waiting. False when it couldn't be deleted.
    func deleteDeals() async -> Bool {
        do { try deals.reset() } catch { return false }
        await showDeals()
        return true
    }

    // Not now: My wallet's block stays away until a page is saved, or the
    // wallet gets a card from another bank.
    func dismissDeals() {
        dealsOffer.refuse(dealsHome?.banks ?? [])
        Self.dealsDefaults?.set(dealsOffer.refused, forKey: Self.dealsNotNowKey)
    }

    // Remind me. False when the phone won't let earnrate notify.
    @discardableResult
    func setDealsReminder(_ on: Bool) async -> Bool {
        if on {
            let allowed = await ReminderSchedule.allow()
            noteNotifications(allowed)
            guard allowed else { return false }
        }
        dealsRemind = on
        Self.dealsDefaults?.set(on, forKey: Self.dealsRemindKey)
        await DealsReminder.plan(on: on, deals: dealsHome)
        return true
    }

    // Both on an ordinary answer: the same purchase, as asked there, for
    // this phone's cards and the kept partner's. Nothing is recorded.
    func whoPaysAnswer(_ query: String, partner: [String], kind: String?, kindFrom: String?, payment: String?,
                       abroad: Bool, whole: Bool, amount: Double?) async throws -> WhoPaysComparison {
        var fields: [String: Any] = [
            "query": query, "otherCards": partner, "role": "saved", "today": Day.text(.now),
            "abroad": abroad, "whole": whole,
        ]
        if let amount { fields["amount"] = amount }
        if let kind { fields["kind"] = kind }
        if let kindFrom { fields["kindFrom"] = kindFrom }
        if let payment { fields["payment"] = payment }
        if let name = self.partner.name { fields["name"] = name }
        return try await request("whoPays", fields, wallet: true)
    }

    // The cards a Keep or Replace would keep, as rows to review.
    func partnerRows(_ ids: [String]) async throws -> [CardRow] {
        let check: PartnerCheck = try await request("whoPaysPartner", ["ids": ids, "saved": Day.text(.now)])
        return check.cards ?? []
    }

    // Keeps a friend's list as Partner's cards, after the person confirmed
    // it; false when it couldn't be saved, with the last list still kept.
    func keepPartner(_ ids: [String], name: String? = nil) async -> Bool {
        do {
            try await partner.keep(ids, name: name, today: Day.text(.now), validate: checkPartner)
        } catch {
            return false
        }
        forgetAnswers()
        return true
    }

    // Names the kept partner, or goes back to Partner; false when it
    // couldn't be saved.
    func renamePartner(_ name: String?) -> Bool {
        do {
            try partner.rename(name)
        } catch {
            return false
        }
        return true
    }

    // Deletes the kept list and its name; answers go back to the person's
    // own cards.
    func forgetPartner() -> Bool {
        do {
            try partner.forget()
        } catch {
            return false
        }
        forgetAnswers()
        return true
    }

    // Plans' Who pays?: the kept partner's comparison, or an empty one.
    func openWhoPays() {
        incoming = .whoPays(.opening(partner: partner.cards))
    }

    // The one URL the code and Send link both carry, for the cards ticked.
    func whoPaysShare(_ ids: [String]) async throws -> WhoPaysShareLink {
        try await request("whoPaysShare", ["ids": ids])
    }

    // One comparison from what the sheet shows now: the purchase, an amount
    // or none, this phone's cards (or the sheet's own picks) and the other
    // side's. Nothing here is saved or recorded.
    func whoPays(query: String, amount: Double?, guest: WhoPaysGuest) async throws -> WhoPaysComparison {
        var fields: [String: Any] = [
            "query": query,
            "otherCards": guest.cards,
            "role": guest.role.rawValue,
            "today": Day.text(.now),
        ]
        if let amount { fields["amount"] = amount }
        if let local = guest.localCards { fields["localCards"] = local }
        if guest.role == .saved, let name = partner.name { fields["name"] = name }
        return try await request("whoPays", fields, wallet: guest.localCards == nil)
    }

    // The editor without the log's suggestions, when the log can't be read
    // (locked, damaged or from a newer app): the amounts stay visible.
    func spendingScreen(_ draft: SpendingDraft) async throws -> MySpending {
        do {
            return try await reviewSpending(draft)
        } catch let failure as SpendFailure where failure != .conflict {
            return try await request("mySpending", ["spending": draft.amounts])
        }
    }

    // The saved amounts' own lines for a figure's explanation: none while
    // every row is typical, which the figure already says.
    func savedSpendingBasis() async -> SpendingBasis? {
        guard !spending.isEmpty else { return nil }
        return try? await currentSpendingBasis()
    }

    // How the saved amounts are worked out, for screens outside the editor.
    func currentSpendingBasis(keys: [String]? = nil) async throws -> SpendingBasis {
        try await spendingBasis(spendingDraft(), keys: keys)
    }

    #if DEBUG
    // `my-spending:logged`: last month's 38 purchases, as the tests' fixture.
    private static func loggedFixture() -> SpendFields? {
        let calendar = Calendar.current
        let now = Date.now
        guard let last = calendar.date(byAdding: .month, value: -1, to: now),
              let before = calendar.date(byAdding: .month, value: -2, to: now) else { return nil }
        let month = String(Day.text(last).prefix(7))
        let rows = [("grocery.supermarket", 20, 65000), ("dining", 13, 32500), ("gas", 5, 12500)].map { row in
            let (kind, count, cents) = row
            return "{\"month\":\"\(month)\",\"cardId\":\"amex-gold\",\"kind\":\"\(kind)\",\"count\":\(count),"
                + "\"spentCents\":\(cents),\"earnedCents\":0,\"bestCents\":0,\"unavailable\":\(count),"
                + "\"skipped\":{\"unknown\":\(count)},\"credits\":{},\"subscriptions\":[]}"
        }
        let json = "{\"version\":2,\"generation\":0,\"coverageStart\":\"\(Day.text(before).prefix(7))-12\","
            + "\"migrationComplete\":true,\"clearedAtMs\":null,\"retentionMonth\":\"\(Day.text(now).prefix(7))\","
            + "\"daily\":[{\"day\":\"\(month)-15\",\"cardId\":\"amex-gold\",\"count\":38,\"earnedCents\":0,\"unavailable\":38}],"
            + "\"monthly\":[\(rows.joined(separator: ","))]}"
        return try? JSONDecoder().decode(SpendFields.self, from: Data(json.utf8))
    }
    #endif

    func applyLogged(_ draft: SpendingDraft, preview: SpendingPreview, selected: [String],
                     expanded: Bool, policy: SpendingApplication.Policy? = nil) async throws -> SpendingApplication {
        try await withSpendingReview(draft) { review, wallet, store, snapshot, at in
            var request = review
            request.selected = selected
            request.revision = preview.revision
            request.expanded = expanded
            request.policy = policy
            var result: SpendingApplication = try await request.call("applyLogged", engine: store.engine, wallet: wallet)
            if request.today != Day.text(.now) {
                request = SpendingReview(today: Day.text(.now), spending: request.spending, totals: request.totals,
                                         evidence: request.evidence, editedKeys: request.editedKeys, copyOn: walletCopyOn,
                                         selected: selected, revision: "")
                result = try await request.call("applyLogged", engine: store.engine, wallet: wallet)
            }
            try draft.check(at, current: spendingRevision)
            if result.status == .applied {
                try purchases.validate(wallet)
                try saveSpending(draft, amounts: result.overrides, sources: result.evidence, store: store, snapshot: snapshot)
            }
            return result
        }
    }

    func spendingBasis(_ draft: SpendingDraft, keys: [String]? = nil) async throws -> SpendingBasis {
        try await withSpendingReview(draft) { review, wallet, store, _, at in
            var request = review
            request.keys = keys
            let basis: SpendingBasis = try await request.call("spendingBasis", engine: store.engine, wallet: wallet)
            try draft.check(at, current: spendingRevision)
            return basis
        }
    }

    func clearLoggedTotals() async throws {
        let engine = try await purchaseEngine()
        try await purchases.access { _ in
            let store = spendStore(engine)
            let now = Date.now
            let today = Day.text(now)
            let snapshot = try await store.prepare(today: today)
            _ = try purchases.pending(generation: snapshot.saved.generation)
            let cleared = try await store.clear(over: snapshot, today: today, at: Int(now.timeIntervalSince1970 * 1000))
            ApplePayLog.shared.publish(cleared.saved)
            spendingEvidenceRevision += 1
        }
    }

    #if DEBUG
    private func checkSpendingEditor() async throws {
        _ = try await mySpending(spending)
        try restoreCopy(.init(spending: ["Dining": 100], bills: [], against: nil))
        setSpending(["Dining": 125])
        precondition(Self.loadSpending() == ["Dining": 125] && editorDraft == nil)
        _ = try await mySpending(["Dining": 150])
        let pending = editorDraft!
        try restoreCopy(.init(spending: ["Dining": 175], bills: [], against: nil))
        setSpending(pending.amounts)
        setSpending(pending.amounts)
        precondition(pending.saveFailed && pending.pending && spending == ["Dining": 175])
        _ = try await mySpending(spending)
        try restoreCopy(.init(spending: spending, bills: [], against: nil))
        _ = try await mySpending(["Dining": 200])
        setSpending(["Dining": 200])
        precondition(spending == ["Dining": 200])
        var transient: SpendingDraft? = spendingDraft()
        editSpending(transient!, amounts: ["Dining": 225])
        let debounce = transient!.debounce
        transient = nil
        await debounce?.value
        precondition(Self.loadSpending() == ["Dining": 225])
        let leaving = spendingDraft()
        editSpending(leaving, amounts: ["Dining": 250])
        flushSpending(leaving)
        precondition(!leaving.pending && Self.loadSpending() == ["Dining": 250])
        let invalid = spendingDraft()
        invalid.edit(["Dining": .nan])
        flushSpending(invalid)
        precondition(invalid.saveFailed && Self.loadSpending() == spending && spending == ["Dining": 250])
        // Written, then refused by the read-back: the old amounts come back.
        failSpendingCheck = true
        let unverified = spendingDraft()
        unverified.edit(["Dining": 275])
        flushSpending(unverified)
        failSpendingCheck = false
        precondition(unverified.saveFailed && unverified.pending)
        precondition(Self.loadSpending() == ["Dining": 250] && spending == ["Dining": 250])
        let retried = spendingDraft()
        retried.edit(unverified.amounts)
        flushSpending(retried)
        precondition(!retried.saveFailed && spending == ["Dining": 275])
        let leaving2 = spendingEditorDraft(holding: nil)
        editSpending(leaving2, amounts: ["Dining": 300])
        leaveSpending(leaving2)
        precondition(Self.loadSpending() == ["Dining": 300] && editorDraft == nil)
        let stale = spendingDraft()
        stale.edit([:])
        try restoreCopy(.init(spending: ["Dining": 325, "Groceries": 400], bills: [], against: nil))
        flushSpending(stale)
        precondition(stale.saveFailed)
        let retry = retrySpending(stale)
        precondition(!retry.saveFailed && spending == ["Groceries": 400])
        var attempts = 0
        await refreshSpendingHome {
            attempts += 1
            if attempts == 1 { throw SpendFailure.failed }
            return try await currentWalletHome()
        }
        precondition(attempts == 2 && !walletHomeStale)
        await refreshSpendingHome { throw SpendFailure.failed }
        precondition(walletHomeStale)
        await refreshSpendingHome(currentWalletHome)
        precondition(!walletHomeStale)
    }
    #endif

    private func currentEditorDraft() -> SpendingDraft {
        if let draft = editorDraft, draft.pending || draft.base == spendingRevision { return draft }
        let draft = spendingDraft()
        editorDraft = draft
        return draft
    }

    func setSpending(_ next: [String: Double]) {
        // Disappearing repeats the debounced submission, even after a restore conflict.
        guard next != submittedSpending else { return }
        submittedSpending = next
        defer { editorDraft = nil }
        if let draft = editorDraft, !draft.pending, draft.base != spendingRevision, next == draft.amounts { return }
        let draft = currentEditorDraft()
        if next != draft.amounts { draft.edit(next, reset: next.isEmpty) }
        flushSpending(draft)
    }

    // The screen's draft: the one it holds while that is current or has
    // edits waiting, otherwise a fresh one from the saved amounts (after a
    // restore or another save, an untouched draft would only conflict).
    func spendingEditorDraft(holding held: SpendingDraft?) -> SpendingDraft {
        if let held, held.pending || held.base == spendingRevision {
            editorDraft = held
            return held
        }
        let draft = spendingDraft()
        editorDraft = draft
        return draft
    }

    // Edits waiting when the screen closes are saved now, not after the pause.
    func leaveSpending(_ draft: SpendingDraft) {
        draft.debounce?.cancel()
        flushSpending(draft)
        if editorDraft === draft { editorDraft = nil }
    }

    func retrySpending(_ draft: SpendingDraft) -> SpendingDraft {
        let next = spendingDraft()
        var amounts = next.amounts
        for key in draft.pendingKeys { amounts[key] = draft.amounts[key] }
        if amounts != next.amounts { next.edit(amounts, reset: amounts.isEmpty) }
        editorDraft = next
        flushSpending(next)
        return next
    }

    // Undo every row to the typical month; sources go with them.
    func resetSpending(_ draft: SpendingDraft) {
        editSpending(draft, amounts: [:], reset: true)
        flushSpending(draft)
    }

    func mySpending(_ amounts: [String: Double]) async throws -> MySpending {
        submittedSpending = nil
        let draft = currentEditorDraft()
        if amounts != draft.amounts { draft.edit(amounts, reset: amounts.isEmpty) }
        return try await reviewSpending(draft)
    }

    // "Compared with" on every card's fee section: `cards` or `baseline`,
    // kept in this app's own storage once tapped. Until then (nil) each
    // card opens as the engine decides, which differs for held cards.
    private(set) var feeAgainst: String? = AppModel.loadFeeAgainst()
    private static let feeAgainstKey = "feeComparedWith"
    private static let feeAgainstChoices: Set<String> = ["cards", "baseline"]

    func setFeeAgainst(_ next: String) {
        purchases.editSettings { [weak self] in
            guard let self else { return }
            guard Self.feeAgainstChoices.contains(next), next != feeAgainst else { return }
            feeAgainst = next
            UserDefaults.standard.set(next, forKey: Self.feeAgainstKey)
            walletCopyChanged()
        }
    }

    private static func loadFeeAgainst() -> String? {
        UserDefaults.standard.string(forKey: feeAgainstKey).flatMap { feeAgainstChoices.contains($0) ? $0 : nil }
    }

    private static func loadSpending() -> [String: Double] {
        UserDefaults.standard.data(forKey: spendingKey)
            .flatMap { try? JSONDecoder().decode([String: Double].self, from: $0) } ?? [:]
    }

    // Next card's empty state: the filters back to none, and any issuers
    // left out (saved with the wallet) back in.
    func clearFilters(_ menu: FilterMenu) async -> String? {
        filters = NextFilters()
        guard menu.issuers?.rows.contains(where: \.on) == true else { return nil }
        return await editSettings(["skippedIssuers": [String]()])
    }

    private static func text(_ filters: NextFilters) -> String {
        "\(filters.kind)|\(filters.noAnnualFee)|\(filters.business)"
    }

    private func setupsKey(_ sent: Sent) -> String { "setups|\(unmarkedKey(sent))|\(Self.text(filters))" }

    private func nextKey(_ sent: Sent, _ filters: NextFilters) -> String { "next|\(unmarkedKey(sent))|\(Self.text(filters))" }

    // The wallet as Next card and Best setups see it, for their keys: without
    // its credit answers, which change neither. Best setups reads only which
    // cards are held, and Next card ranks each card by what it adds, which
    // the held cards' credits leave the same. So a credit tap keeps both.
    @ObservationIgnored private var unmarked = ""

    private func unmarkedKey(_ sent: Sent? = nil) -> String {
        let sent = sent ?? sending()
        var object = sent.wallet.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any] ?? [:]
        if let cards = object["cards"] as? [[String: Any]] {
            object["cards"] = cards.map { card in
                var card = card
                card["enrolled"] = nil
                card["skipped_credits"] = nil
                return card
            }
        }
        let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data()
        let hash = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        return [dataVersion, hash, Self.spendingText(sent.spending), Day.text(.now)].joined(separator: "|")
    }

    // The wallet and spending one ask sends the engine, read once before
    // any wait: a save landing during the wait would otherwise be worked
    // out and kept under the key of the wallet before it.
    struct Sent {
        let wallet: Data?
        let spending: [String: Double]

        var walletHash: SHA256.Digest? { wallet.map { SHA256.hash(data: $0) } }
    }

    private func sending() -> Sent { Sent(wallet: wallet.load(), spending: spending) }

    func readableWallet() throws -> Sent {
        do {
            return Sent(wallet: try wallet.read(), spending: spending)
        } catch {
            walletRefreshOwed = true
            throw error
        }
    }

    // A slow answer, from the second engine, kept until the wallet or the
    // card data changes; asked twice at once, it's worked out once. A key
    // built from the wallet comes with the `sent` it was built from.
    private func slow(_ key: String, _ name: String, _ fields: [String: Any], sent: Sent? = nil) async throws -> Data {
        if let ready = done[key] {
            keep(key, ready)
            return ready
        }
        if let pending = working[key] { return try await pending.value }
        let at = revision
        let sent = sent ?? sending()
        let task = Task { try await raw(name, fields, wallet: true, worker: true, sent: sent) }
        working[key] = task
        let own = Self.ownKey(key)
        defer { if revision == at || own { working[key] = nil } }
        let data = try await task.value
        if revision == at || own { keep(key, data) }
        return data
    }

    // Scores and from-scratch bests stay across changes, a new one each
    // credit tap: only the last few used are kept.
    @ObservationIgnored private var scoresUsed: [String] = []
    private static let scoresKept = 8

    private func keep(_ key: String, _ data: Data) {
        done[key] = data
        guard key.hasPrefix("score") else { return }
        scoresUsed.removeAll { $0 == key }
        scoresUsed.append(key)
        while scoresUsed.count > Self.scoresKept { done[scoresUsed.removeFirst()] = nil }
    }

    // A score, its from-scratch best, Next card and Best setups are keyed by
    // everything they're worked out from, so they stay across a change:
    // dropped while still running, the same run would be asked for again
    // behind it.
    private static func ownKey(_ key: String) -> Bool {
        ["score|", "score-first|", "score-scratch|", "next|", "setups|"].contains { key.hasPrefix($0) }
    }

    // After a change to the wallet or the spending. Next card and Best
    // setups stay for a wallet that differs only in its credit answers.
    private func forgetAnswers(_ sent: Sent? = nil) {
        unmarked = unmarkedKey(sent)
        let kept = { (key: String) in
            Self.ownKey(key) && (key.hasPrefix("score") || key.contains("|\(self.unmarked)|"))
        }
        done = done.filter { kept($0.key) }
        working = working.filter { kept($0.key) }
    }

    // Works out the score, Next card and Best setups ahead of time, a
    // moment after the wallet, the filters or the card data change. The
    // score only while it's in sight, as the screens that show it ask.
    // With a score wanted soon and not yet worked out, Next card and Best
    // setups wait until it lands (`scoreLanded`): started first, they'd
    // hold it up for seconds, and the engine can't stop a run.
    private func warmUp(after wait: Duration = .seconds(1)) {
        warming?.cancel()
        warmingAfterScore = false
        warming = Task { [weak self] in
            try? await Task.sleep(for: wait)
            guard let self, !Task.isCancelled else { return }
            #if DEBUG
            let clock = ContinuousClock()
            let began = clock.now
            defer { print("warm-up done in \(began.duration(to: clock.now))") }
            #endif
            if self.scoreInSight && !self.scoreFailed {
                _ = try? await self.walletScore()
            } else if self.hasCards && self.scoreSoon && !self.scoreFailed && self.scoreSaved.key != self.scoreKey() {
                self.warmingAfterScore = true
                return
            }
            guard !Task.isCancelled else { return }
            self.powerSkipped = self.holdsForPower
            guard !self.powerSkipped else { return }
            _ = try? await self.nextCard()
            // Before Best setups, which would hold a chip's tap up for
            // seconds: the engine can't stop a run.
            await self.warmNextCardChips()
            guard !Task.isCancelled else { return }
            _ = try? await self.bestSetups()
        }
    }

    // MARK: Low Power Mode

    // Low Power Mode holds back the slow work no screen is showing: the
    // warm-up's Next card and Best setups, and the score's card part (its
    // "+N" search). The score screen open, or Low Power Mode off, runs it.
    // Only when the work happens changes, never what it works out; Next
    // card's and Best setups' own screens still ask for theirs.
    private var holdsForPower: Bool {
        Self.lowPower && !(tab == .wallet && walletPath.last == .score)
    }

    // The warm-up stopped before Next card and Best setups for Low Power Mode.
    @ObservationIgnored private var powerSkipped = false

    private static var lowPower: Bool {
        #if DEBUG
        if let until = debugLowPowerUntil { return ContinuousClock.now < until }
        #endif
        return ProcessInfo.processInfo.isLowPowerModeEnabled
    }

    #if DEBUG
    // `-EarnrateLowPower <seconds>`: Low Power Mode as the app sees it, for
    // that long after launch (0 for good), then off as if switched off.
    private static let debugLowPowerUntil: ContinuousClock.Instant? = {
        guard UserDefaults.standard.object(forKey: "EarnrateLowPower") != nil else { return nil }
        let seconds = UserDefaults.standard.double(forKey: "EarnrateLowPower")
        return .now + .seconds(seconds > 0 ? seconds : 1e9)
    }()
    #endif

    private func watchPower() {
        Task { [weak self] in
            #if DEBUG
            if let until = Self.debugLowPowerUntil {
                try? await Task.sleep(until: until, clock: .continuous)
                self?.powerChanged()
            }
            #endif
            for await _ in NotificationCenter.default.notifications(named: .NSProcessInfoPowerStateDidChange) {
                self?.powerChanged()
            }
        }
    }

    // The score screen is on top: what Low Power Mode held back runs now.
    func scoreScreenOpened() {
        resumeHeld()
    }

    // Also called as the app comes back: the notification can be missed
    // while it's in the background.
    func powerChanged() {
        if !Self.lowPower { resumeHeld() }
    }

    // The held card part first: a warm-up that finds its score still on
    // the way waits for it (`scoreLanded`).
    private func resumeHeld() {
        let held = heldKey != nil && heldKey == scoreKey()
        #if DEBUG
        if held || powerSkipped { print("low-power: resuming, held \(held), skipped \(powerSkipped)") }
        #endif
        if held { Task { _ = try? await walletScore() } }
        if powerSkipped { warmUp(after: .zero) }
    }

    private func workerEngine() async throws -> Engine {
        if let worker { return try await worker.value }
        guard let source else { throw Engine.Failure.script("The engine isn't loaded yet.") }
        let task = Task.detached(priority: .utility) { try source.engine() }
        worker = task
        return try await task.value
    }

    func cardIndex(matching query: String) async throws -> CardIndex {
        try await request("cardIndex", ["query": query], wallet: true)
    }

    func bonusRules(matching query: String) async throws -> BonusRules {
        try await request("bonusRules", ["query": query], wallet: true)
    }

    // MARK: Wallet changes

    // Each goes through the engine's wallet rules, and returns the engine's
    // reason when it refuses.
    // Only the regular Add cards picker passes `fromPicker`: its adds are
    // the ones Day one's setup review is for.
    @discardableResult
    func add(_ id: String, fromPicker: Bool = false) async -> String? {
        await change("addCard", ["id": id]) { [unowned self] after in
            guard fromPicker, let added = Self.addedDays(after)[id] else { return }
            dayOne.record(id, added: added)
        }
    }

    @discardableResult
    func remove(_ id: String, keep: Bool = false) async -> String? {
        let error = await change("removeCard", ["id": id, "keep": keep])
        if error == nil { dayOne.forget(id) }
        return error
    }

    // Each held card's `added` day, from the wallet file as saved.
    private func heldAdded() -> [String: String] { Self.addedDays(wallet.load()) }

    private static func addedDays(_ data: Data?) -> [String: String] {
        guard let data,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let cards = object["cards"] as? [[String: Any]]
        else { return [:] }
        var held: [String: String] = [:]
        for card in cards {
            if let id = card["id"] as? String { held[id] = card["added"] as? String ?? "" }
        }
        return held
    }

    // Records for cards no longer held as they were added are dropped; an
    // emptied wallet keeps none.
    private func reconcileDayOne() {
        guard !dayOne.locked, !dayOne.adds.isEmpty else { return }
        if hasCards { dayOne.reconcile(held: heldAdded()) } else { try? dayOne.reset() }
    }

    @discardableResult
    func edit(_ id: String, _ edit: [String: Any]) async -> String? {
        let todo = notificationOffers.history.gotValue ? [] : walletHome.todo.filter { item in
            (item.cardId == id || item.cards.contains { $0.cardId == id }) && item.focus != nil
        }
        let error = await change("editCard", ["id": id, "edit": edit])
        if error == nil, todo.contains(where: { before in
            !walletHome.todo.contains { after in
                after.title == before.title && after.focus == before.focus
                    && (after.cardId == id || after.cards.contains { $0.cardId == id })
            }
        }) {
            noteNotificationValue()
        }
        return error
    }

    @discardableResult
    func editSettings(_ edit: [String: Any]) async -> String? {
        await change("editSettings", ["edit": edit])
    }

    @discardableResult
    func editPastCards(_ edit: [String: Any]) async -> String? {
        await change("editPastCards", ["edit": edit])
    }

    // `saved` sees the wallet as written, before anything is worked out again.
    private func change(_ name: String, _ fields: [String: Any], replaces: Bool = false,
                        saved: ((Data?) -> Void)? = nil) async -> String? {
        await refusal(name, fields, replaces: replaces, saved: saved)?.error
    }

    private func refusal(_ name: String, _ fields: [String: Any], replaces: Bool = false,
                         saved: ((Data?) -> Void)? = nil) async -> OfferSaveRefusal? {
        let failed = { (error: String) in OfferSaveRefusal(error: error, confirm: false) }
        do {
            return try await purchases.access { before in
                let sent = Sent(wallet: before, spending: spending)
                let data = try await raw(name, fields, wallet: true, worker: false, sent: sent)
                guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    return failed("The engine's answer didn't make sense.")
                }
                if result["ok"] as? Bool != true {
                    return OfferSaveRefusal(error: result["error"] as? String ?? "That didn't work.",
                                            confirm: result["confirm"] as? Bool == true)
                }
                let after = try Self.resultWallet(result)
                let published = try await purchases.saveEdit(after, over: before, engine: purchaseEngine(), replaces: replaces)
                saved?(after)
                if published { return nil }
                walletCopyChanged()
                try await refreshWallet()
                return nil
            }
        } catch {
            return failed(error.localizedDescription)
        }
    }

    // MARK: Day one

    // Offered once after an Add cards batch; nil once closed.
    var dayOneInvite: DayOneInvitation?

    func dayOneInvitation(_ ids: [String]) async -> DayOneInvitation? {
        guard let data = try? await raw("dayOneInvitation", ["ids": ids, "today": Day.text(.now)], wallet: true) else { return nil }
        return try? JSONDecoder().decode(DayOneInvitation.self, from: data)
    }

    func dayOneScreen(_ id: String, preview: Bool) async throws -> DayOneScreen {
        try await request("dayOneScreen", ["id": id, "preview": preview, "icloud": walletCopyOn, "today": Day.text(.now), "adds": dayOne.fields], wallet: true)
    }

    // One credit's answer: `was` is the answer the screen showed, so one
    // another screen changed first is refused rather than written over.
    func dayOneCredit(_ id: String, credit: String, answer: String, was: DayOneAnswer?) async -> String? {
        let edit: [String: Any] = ["id": id, "credit": credit, "answer": answer, "was": was?.rawValue ?? NSNull()]
        return await change("dayOneCredit", ["edit": edit, "today": Day.text(.now)]) { _ in
            if was == nil, ["use", "skip"].contains(answer) {
                self.noteNotificationValue()
            }
        }
    }

    func dayOneOffer(_ id: String, preview: Bool, opened: String? = nil, draft: OfferDraft? = nil) async throws -> DayOneOffer {
        var fields: [String: Any] = ["id": id, "preview": preview, "icloud": walletCopyOn, "today": Day.text(.now)]
        if let opened { fields["opened"] = opened }
        if let draft { fields["draft"] = draft.fields }
        return try await request("dayOneOffer", fields, wallet: true)
    }

    func dayOneOfferSave(_ id: String, draft: OfferDraft, savedBonus: DayOneJSON?, moveDeadline: Bool) async -> OfferSaveRefusal? {
        await refusal("dayOneOfferSave", [
            "id": id,
            "draft": draft.fields,
            "savedBonus": savedBonus?.any ?? NSNull(),
            "moveDeadline": moveDeadline,
            "today": Day.text(.now),
        ])
    }

    private static func resultWallet(_ result: [String: Any]) throws -> Data? {
        guard let next = result["wallet"], !(next is NSNull) else { return nil }
        return try JSONSerialization.data(withJSONObject: next, options: [.sortedKeys])
    }

    // Set when a spending save couldn't refresh My wallet twice running;
    // the next time the app turns active tries again.
    private(set) var walletHomeStale = false

    private func refreshSpendingHome(_ load: () async throws -> WalletHome?) async {
        do {
            if let home = try await load() { walletHome = home }
            walletHomeStale = false
        } catch {
            guard !Task.isCancelled else { return }
            do {
                if let home = try await load() { walletHome = home }
                walletHomeStale = false
            } catch {
                walletHomeStale = true
            }
        }
    }

    private func currentWalletHome() async throws -> WalletHome? {
        let at = spendingRevision
        let sent = try readableWallet()
        let home = try await walletHome(for: sent)
        guard at == spendingRevision, sent.wallet == (try readableWallet().wallet) else { return nil }
        return home
    }

    private func walletHome(for sent: Sent) async throws -> WalletHome {
        let data = try await raw("walletHome", ["trip": TripStore.shared.field, "adds": dayOne.fields], wallet: true, worker: false, sent: sent)
        return try JSONDecoder().decode(WalletHome.self, from: data)
    }

    private func retryWalletRefresh() async {
        guard walletRefreshOwed else { return }
        try? await refreshWallet()
    }

    private func refreshWallet() async throws {
        walletRefreshGeneration += 1
        let generation = walletRefreshGeneration
        let sent = try readableWallet()
        walletRefreshOwed = false
        let spendingAtRead = spendingRevision
        ShoppingSession.shared.invalidateTable()
        WatchHereTable.shared.invalidate()
        let data = try await raw("walletCards", [:], wallet: true, worker: false, sent: sent)
        let listed = try JSONDecoder().decode(WalletCards.self, from: data)
        let home = try await walletHome(for: sent)
        guard generation == walletRefreshGeneration else { return }
        if !kindChosen && filters.kind != listed.kind {
            defaultingKind = true
            filters.kind = listed.kind
            defaultingKind = false
        }
        walletCards = listed.cards
        walletProblems = listed.problems
        if spendingAtRead == spendingRevision {
            walletHome = home
            walletHomeStale = false
        }
        CardChanges.remember(wallet: sent.wallet)
        revision += 1
        let current = Sent(wallet: sent.wallet, spending: spending)
        forgetAnswers(current)
        if hasCards {
            scoreStale = !scoreShown(scoreKey(current))
            scoreFailed = false
        } else {
            ShoppingSession.shared.end()
            forgetScore()
        }
        updateElsewhere()
        warmUp()
        if easy.choice != nil { Task { await checkEasy() } }
        // Not at launch, which waits for it before My wallet shows.
        if walletLoaded { Task { await settleDeals() } }
    }

    #if DEBUG
    private func checkWalletReads() async throws {
        let files = FileManager.default
        let directory = files.temporaryDirectory.appending(path: UUID().uuidString)
        let original = wallet
        wallet = WalletFile(directory: directory)
        defer {
            elsewhere?.cancel()
            warming?.cancel()
            wallet = original
            try? files.removeItem(at: directory)
        }

        let saved = Data(#"{"cards":[{"id":"apple-card"}]}"#.utf8)
        try wallet.save(saved)
        try await refreshWallet()
        precondition(walletCards.map(\.id) == ["apple-card"] && walletHome.cards.map(\.id) == ["apple-card"])
        let published = revision
        let file = directory.appending(path: "wallet.json").path
        try files.setAttributes([.posixPermissions: 0o000], ofItemAtPath: file)
        do {
            try await refreshWallet()
            preconditionFailure("The unreadable wallet refreshed")
        } catch SpendFailure.locked {}
        do {
            _ = try await currentWalletHome()
            preconditionFailure("The unreadable wallet produced a home")
        } catch SpendFailure.locked {}
        do {
            _ = try await rawReadableWallet("shoppingTable", [:], worker: true)
            preconditionFailure("The unreadable wallet produced a shopping table")
        } catch SpendFailure.locked {}
        precondition(walletRefreshOwed && revision == published)
        precondition(walletCards.map(\.id) == ["apple-card"] && walletHome.cards.map(\.id) == ["apple-card"])

        try files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file)
        let recovered = try wallet.read()
        precondition(recovered == saved)
        await retryWalletRefresh()
        precondition(!walletRefreshOwed && revision == published + 1)
        precondition(walletCards.map(\.id) == ["apple-card"] && walletHome.cards.map(\.id) == ["apple-card"])

        try wallet.clear()
        try await refreshWallet()
        precondition(walletCards.isEmpty && walletHome.cards.isEmpty && !walletRefreshOwed)
    }
    #endif

    // MARK: The wallet's copy in iCloud

    private(set) var walletCopyOn = WalletCopy.on
    @ObservationIgnored private var copying: Task<Void, Never>?
    @ObservationIgnored private var copyAgain = false
    @ObservationIgnored private var copySaved = false

    // After a save: the copy is written once the engine says what it is,
    // the newest state each time, one write at a time. At launch the engine
    // writes only what changed here since this phone last wrote.
    func walletCopyChanged(atLaunch: Bool = false) {
        guard WalletCopy.active, WalletCopy.settled else { return }
        copyAgain = true
        if !atLaunch { copySaved = true }
        guard copying == nil else { return }
        copying = Task {
            while copyAgain {
                copyAgain = false
                let launch = !copySaved
                copySaved = false
                try? await purchases.access { before in
                    guard WalletCopy.active, WalletCopy.settled else { return }
                    await writeCopy(launch: launch, before: before)
                }
            }
            copying = nil
        }
    }

    private func copyFields() -> [String: Any] {
        var fields: [String: Any] = [
            "bills": billSelections.committed.map { ["key": $0.key, "monthly": $0.monthly.map { $0 as Any } ?? NSNull()] },
        ]
        if let feeAgainst { fields["against"] = feeAgainst }
        return fields
    }

    private func writeCopy(launch: Bool, before: Data?) async {
        let settings = copySettings
        var fields = copyFields()
        fields["launch"] = launch
        if let current = WalletCopy.read() { fields["current"] = current }
        if let last = WalletCopy.wrote { fields["last"] = last }
        guard let data = try? await raw("walletCopy", fields, wallet: true, worker: false, sent: Sent(wallet: before, spending: settings.spending)),
              WalletCopy.active, WalletCopy.settled, settings == copySettings, (try? purchases.validate(before)) != nil,
              let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let key = result["key"] as? String
        else { return }
        if let text = result["write"] as? String {
            WalletCopy.write(text)
            WalletCopy.wrote = key
        } else if result["same"] as? Bool == true {
            WalletCopy.wrote = key
        }
    }

    // After a reinstall: Welcome back, once the copy is here and no other
    // sheet is up (it takes the welcome's place). At launch, when iCloud
    // delivers it, and back in the app.
    @discardableResult
    func lookForCopy() async -> Bool {
        guard WalletCopy.active, !WalletCopy.settled, isReady, walletLoaded else { return false }
        if case .restore = incoming { return false }
        guard let copy = WalletCopy.read() else {
            settleWithoutCopy()
            return false
        }
        guard let offer: RestoreOffer = try? await restoreOffer(copy, phone: nil) else { return false }
        switch offer.kind {
        case "settle":
            WalletCopy.settled = true
            walletCopyChanged()
            return false
        case "offer":
            guard !addingCards, !showingSettings, !showingDealsUpdate, incoming == nil, webPage == nil,
                  showingWelcome || !Self.presenting
            else { return false }
            if showingWelcome {
                showingWelcome = false
                try? await Task.sleep(for: .milliseconds(600))
                guard !addingCards, incoming == nil, webPage == nil else { return false }
            }
            incoming = .restore(copy)
            return true
        default:
            return false
        }
    }

    // Any sheet, alert or share sheet up, whichever screen put it there.
    private static var presenting: Bool {
        UIApplication.shared.connectedScenes.contains { scene in
            (scene as? UIWindowScene)?.windows.contains { $0.rootViewController?.presentedViewController != nil } == true
        }
    }

    // A copy that hasn't come a day after the app was first opened isn't
    // coming: from then on this phone's saves are the copy.
    private func settleWithoutCopy() {
        guard let first = UserDefaults.standard.string(forKey: Self.firstOpenedKey),
              first < Day.text(.now.addingTimeInterval(-86_400))
        else { return }
        WalletCopy.settled = true
        walletCopyChanged()
    }

    // What Welcome back offers; `phone` stands in for the wallet on debug
    // screens.
    func restoreOffer(_ copy: String, phone: String?) async throws -> RestoreOffer {
        guard let phone else {
            var fields = copyFields()
            fields["copy"] = copy
            return try await request("restoreOffer", fields, wallet: true)
        }
        let wallet = try JSONSerialization.jsonObject(with: Data(phone.utf8), options: .fragmentsAllowed)
        return try await request("restoreOffer", ["copy": copy, "wallet": wallet])
    }

    private var copySettings: PurchaseCommit.Settings {
        .init(spending: spending, bills: billSelections.committed, against: feeAgainst)
    }

    private func restoreCopy(_ settings: PurchaseCommit.Settings) throws {
        let amounts = try JSONEncoder().encode(settings.spending)
        let bills = try JSONEncoder().encode(settings.bills)
        let defaults = UserDefaults.standard
        defaults.set(amounts, forKey: Self.spendingKey)
        defaults.set(bills, forKey: Self.billPicksKey)
        defaults.set(settings.against, forKey: Self.feeAgainstKey)
        guard Self.loadSpending() == settings.spending, Self.loadBillPicks() == settings.bills,
              Self.loadFeeAgainst() == settings.against else { throw SpendFailure.failed }
        WalletCopy.settled = true
        defaults.set(true, forKey: Self.welcomedKey)
        guard defaults.synchronize() else { throw SpendFailure.failed }
        spending = settings.spending
        spendingRevision += 1
        billSelections.committed = settings.bills
        feeAgainst = settings.against
        walletCopyChanged()
    }

    func restoreCopy(_ copy: String, mode: String) async -> String? {
        do {
            let engine = try await purchaseEngine()
            _ = try await purchases.change(engine: engine, today: Day.text(.now)) { draft in
                let before = copySettings
                var fields = copyFields()
                fields["copy"] = copy
                fields["mode"] = mode
                let sent = Sent(wallet: draft.wallet, spending: before.spending)
                let data = try await raw("applyRestore", fields, wallet: true, worker: false, sent: sent)
                guard let result = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                    throw Engine.Failure.script("The engine's answer didn't make sense.")
                }
                guard result["ok"] as? Bool == true, let amounts = result["spending"] as? [String: Double],
                      let bills = result["bills"] else {
                    throw Engine.Failure.script(result["error"] as? String ?? "That didn't work.")
                }
                let picks = try JSONDecoder().decode([BillPick].self, from: JSONSerialization.data(withJSONObject: bills))
                let after = PurchaseCommit.Settings(spending: amounts, bills: picks, against: result["against"] as? String ?? before.against)
                draft.restore = .init(before: before, after: after)
                draft.wallet = try Self.resultWallet(result)
                draft.replaces = mode != "add"
            }
            if mode == "replace" && scoreStale {
                ScoreHistory.shared.walletReplaced()
                show(nil, for: nil)
            }
            return nil
        } catch {
            return error.localizedDescription
        }
    }

    // Start fresh, or keep this phone's cards: the copy is left as it is
    // until something here changes, since this phone's contents count as
    // written. Settled only once that's stored, so a launch can't write
    // over the copy first. An empty phone that hasn't been welcomed gets
    // the welcome next.
    func keepWithoutCopy() async {
        do {
            try await purchases.access { before in
                let settings = copySettings
                let sent = Sent(wallet: before, spending: settings.spending)
                let data = try await raw("walletCopy", copyFields(), wallet: true, worker: false, sent: sent)
                guard let key = (try JSONSerialization.jsonObject(with: data) as? [String: Any])?["key"] as? String,
                      settings == copySettings else { throw SpendFailure.conflict }
                try purchases.validate(before)
                WalletCopy.wrote = key
                WalletCopy.settled = true
            }
        } catch { return }
        guard !hasCards, !UserDefaults.standard.bool(forKey: Self.welcomedKey) else { return }
        try? await Task.sleep(for: .milliseconds(600))
        if incoming == nil && !addingCards { showingWelcome = true }
    }

    // The switch in Wallet settings. Off deletes the copy from iCloud.
    func setWalletCopy(_ on: Bool) async {
        do {
            try await purchases.access { _ in
                WalletCopy.setOn(on)
                walletCopyOn = on
            }
        } catch { return }
        guard on else { return }
        WalletCopy.start()
        if WalletCopy.settled { walletCopyChanged() } else { await lookForCopy() }
    }

    // MARK: Recent searches

    func remember(_ query: String) {
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let before = recents
        recents.removeAll { $0.caseInsensitiveCompare(trimmed) == .orderedSame }
        recents.insert(trimmed, at: 0)
        recents = Array(recents.prefix(Self.recentsKept))
        UserDefaults.standard.set(recents, forKey: Self.recentsKey)
        recentsChanged(from: before)
    }

    func forget(_ query: String) {
        let before = recents
        recents.removeAll { $0 == query }
        UserDefaults.standard.set(recents, forKey: Self.recentsKey)
        recentsChanged(from: before)
    }

    func forgetRecents() {
        let before = recents
        recents = []
        UserDefaults.standard.removeObject(forKey: Self.recentsKey)
        recentsChanged(from: before)
    }

    // Siri learns store names only when told the list changed; a search
    // already in the list just moves up, which changes nothing for it.
    private func recentsChanged(from before: [String]) {
        guard Set(before.map { $0.lowercased() }) != Set(recents.map { $0.lowercased() }) else { return }
        EarnrateShortcuts.updateAppShortcutParameters()
    }

    // MARK: Plumbing

    private func request<T: Decodable>(_ name: String, _ fields: [String: Any], wallet withWallet: Bool = false) async throws -> T {
        let data = try await raw(name, fields, wallet: withWallet)
        return try JSONDecoder().decode(T.self, from: data)
    }

    // Siri and Shortcuts can ask before the screens have loaded the engine,
    // or with no screen at all; they wait for the same one.
    func raw(_ name: String, _ fields: [String: Any], wallet withWallet: Bool, worker onWorker: Bool = false) async throws -> Data {
        try await raw(name, fields, wallet: withWallet, worker: onWorker, sent: nil)
    }

    // The wallet read before any wait, and a throw when it can't be read:
    // a file locked meanwhile would otherwise go to the engine as empty.
    func rawReadableWallet(_ name: String, _ fields: [String: Any], worker onWorker: Bool) async throws -> Data {
        let sent = try readableWallet()
        return try await raw(name, fields, wallet: true, worker: onWorker, sent: sent)
    }

    func shoppingTable(_ fields: [String: Any], sent: Sent) async throws -> Data {
        try await raw("shoppingTable", fields, wallet: true, worker: true, sent: sent)
    }

    private func raw(_ name: String, _ fields: [String: Any], wallet withWallet: Bool, worker onWorker: Bool, sent: Sent?) async throws -> Data {
        let main: Engine
        if case .ready(let ready) = phase {
            main = ready
        } else {
            main = try await EngineLoader.open().0
        }
        let engine = onWorker ? try await workerEngine() : main
        var fields = fields
        let given = withWallet ? sent ?? sending() : nil
        if let saved = given?.wallet, let object = try? JSONSerialization.jsonObject(with: saved) {
            fields["wallet"] = object
        }
        if let spending = given?.spending, !spending.isEmpty, fields["spending"] == nil {
            fields["spending"] = spending
        }
        let request = String(decoding: try JSONSerialization.data(withJSONObject: fields), as: UTF8.self)
        return try await engine.call(name, request)
    }

    // MARK: Outside the app

    // A tap on a widget, a Spotlight result, Siri's answer or a reminder. One
    // that comes while the app is still starting waits for it, and then
    // takes the place of the usual first tab; the latest tap wins.
    func go(_ destination: Destination) {
        routes += 1
        walletScroll = nil
        guard routable else {
            pending = destination
            return
        }
        closeSheets()
        switch destination {
        case .link(.answer(let query)):
            if hasCards {
                tab = .wallet
                setWalletPath([.answer(query, outside: true)])
            } else {
                tab = .store
                storePath = [.answer(query, outside: true)]
            }
        case .link(.easy) where hasCards && easy.choice != nil:
            // The rules as they are now; with Easy mode off since the
            // widget last drew, the tap lands on the sheet below.
            tab = .wallet
            setWalletPath([.easyMode])
        case .link(.sheet) where hasCards && easy.choice != nil && walletHome.sheet != nil:
            // The widget's rows are the ordinary sheet's, which Easy mode
            // keeps behind Full cheat sheet.
            tab = .wallet
            setWalletPath([.fullSheet])
        case .link(.sheet), .link(.easy):
            if hasCards {
                tab = .wallet
                setWalletPath([])
                walletScroll = .sheet
            } else {
                tab = .store
                storePath = []
            }
        case .card(let id):
            if hasCards {
                tab = .wallet
                setWalletPath([.card(id)])
            } else {
                tab = .cards
                cardsPath = [.card(id)]
            }
        case .offer(let id):
            if hasCards {
                tab = .wallet
                setWalletPath([.offer(id)])
            } else {
                tab = .cards
                cardsPath = [.offer(id)]
            }
        case .here, .link(.here):
            openHere()
        case .link(.pick(let link)):
            // Worked out again from the wallet as it is now; a stop that's
            // no longer the one showing opens Card for here, never its card.
            if let stop = ShoppingSession.shared.reopen(link),
               let place = StoreNudges.shared.places.first(where: { $0.id == stop.place && !$0.muted }) {
                openPlace(place, shown: stop.card, tap: UUID().uuidString)
            } else {
                openHere()
            }
        case .keep(let id):
            tab = .wallet
            setWalletPath(walletCards.contains { $0.id == id } ? [.keep(id)] : [])
        case .settings(let id, let focus):
            tab = .wallet
            setWalletPath(walletCards.contains { $0.id == id } ? [.settings(id, focus)] : [])
        case .web(let url):
            let route = routes
            Task { await openWeb(url, route: route) }
        case .newsCard(let id, let url):
            let route = routes
            Task { await openWeb(url, route: route, card: id) }
        case .purchases:
            tab = .wallet
            setWalletPath([.purchases])
        case .changes:
            tab = .wallet
            setWalletPath([.changes])
        case .todo:
            tab = .wallet
            setWalletPath([])
            walletScroll = .todo
        case .trip:
            tab = .wallet
            setWalletPath([.travel])
        case .dayOne(let id):
            tab = .wallet
            setWalletPath(walletCards.contains { $0.id == id } ? [.dayOne(id, preview: false)] : [])
        case .deals:
            tab = .wallet
            setWalletPath([])
            let tap = routes
            Task {
                await afterSheetsClose()
                guard routes == tap, dealsHome?.banks.isEmpty == false else { return }
                showingDealsUpdate = true
            }
        case .watched(let id):
            guard let place = StoreNudges.shared.places.first(where: { $0.id == id }) else { return }
            openPlace(place)
        case .used(let id, let fromReview):
            openUsed(id, fromReview: fromReview)
        case .watchPurchases:
            tab = .wallet
            setWalletPath([])
            let tap = routes
            Task {
                await afterSheetsClose()
                guard routes == tap else { return }
                openWatchPurchases = true
                showingSettings = true
            }
        }
    }

    private static let useWaitsKey = "nudgeUseWaits"

    // A nudge's I used it that waits on the phone with no amount (a tap
    // that ran in the background, a Watch's hand-off, or an answer that
    // can't record its card): Watch purchases opens once, now with the app
    // in front unless `now` is false, else at its next foreground.
    func useWaits(now: Bool = true) {
        UserDefaults.standard.set(true, forKey: Self.useWaitsKey)
        if now, UIApplication.shared.applicationState == .active { showWaitingUse() }
    }

    func showWaitingUse() {
        StoreNudges.shared.retryHeld()
        StoreNudges.shared.reloadDeliveries()
        guard UserDefaults.standard.bool(forKey: Self.useWaitsKey) else { return }
        UserDefaults.standard.removeObject(forKey: Self.useWaitsKey)
        let waiting = NudgeDeliveries.waiting(StoreNudges.shared.deliveries)
        guard let first = waiting.first else { return }
        if WatchBooking.shown {
            go(.watchPurchases)
        } else if PreviewFeatures.on(.nudgeUsed) {
            go(.used(first.id, fromReview: true))
        }
    }

    // Waits for a launch to finish: true once the wallet is read and `go`
    // lands, false if that failed.
    func opened() async -> Bool {
        for _ in 0..<200 where !routable {
            if case .failed = phase { return false }
            try? await Task.sleep(for: .milliseconds(100))
        }
        return routable
    }

    private func openHere() {
        tab = .store
        storePath = [.here]
        hereRequests += 1
    }

    // A watched place's answer; `shown` is the card the trip's Lock Screen
    // showed there, for the answer to say when its pick has changed.
    private func openPlace(_ place: WatchedPlace, shown: String? = nil, tap: String? = nil) {
        let picked = place.kind != nil && PlaceKinds.shared.kind(name: place.name, mapID: nil, at: place.location) == place.kind
        let route = Route.place(place.query, kind: place.kind, from: picked ? "picked" : nil, at: Spot(place), shown: shown, tap: tap, outside: true)
        if hasCards {
            tab = .wallet
            setWalletPath([route])
        } else {
            tab = .store
            storePath = [route]
        }
    }

    // The answer for a nudge's store, from the place's own name, with the
    // record sheet open for the card the nudge named, dated when I used it
    // was tapped. A place since removed is found by its name alone.
    private func openUsed(_ id: String, fromReview: Bool) {
        guard let delivery = StoreNudges.shared.delivery(id) else { return }
        let place = StoreNudges.shared.places.first { $0.id == delivery.place }
        let picked = place.map { p in p.kind != nil && PlaceKinds.shared.kind(name: p.name, mapID: nil, at: p.location) == p.kind } ?? false
        let use = NudgeRecord(delivery: delivery.id, cardId: delivery.cardId, paid: NudgeDeliveries.paid(delivery),
                              fromReview: fromReview)
        let route = Route.place(delivery.query, kind: delivery.kind, from: picked ? "picked" : nil, at: place.map { Spot($0) },
                                shown: delivery.cardId, tap: UUID().uuidString, use: use, outside: true)
        if hasCards {
            tab = .wallet
            setWalletPath([route])
        } else {
            tab = .store
            storePath = [route]
        }
    }

    // The sheets close on the next turn: closed in the same update as the
    // tab change, the change is dropped or the screen is blank.
    private func closeSheets() {
        sheetsClosedAt = .now
        Task {
            showingWelcome = false
            showingSettings = false
            showingDealsUpdate = false
            addingCards = false
            dayOneInvite = nil
            incoming = nil
            webPage = nil
            sheetCloses += 1
        }
    }

    // A sheet a link opens waits for the ones it closed to finish going.
    private func afterSheetsClose() async {
        guard let closed = sheetsClosedAt else { return }
        let left = closed + .milliseconds(600) - .now
        if left > .zero { try? await Task.sleep(for: left) }
    }

    // MARK: earnrate.dev links

    // A store's, card's or protection guide's page opens its screen; a sent
    // sheet or moved cards open a sheet that adds nothing until it's
    // tapped. Any other
    // page opens in the app's web view, never UIApplication.open: iOS
    // sends an app's own universal links to Safari.
    private func openWeb(_ url: URL, route tap: Int, card: String? = nil) async {
        let found: WebRoute? = try? await request("openLink", ["url": url.absoluteString])
        guard routes == tap else { return }
        guard let route = found, card == nil || (route.kind == "card" && route.id == card) else {
            await afterSheetsClose()
            guard routes == tap else { return }
            showWeb(url)
            return
        }
        switch route.kind {
        case "answer":
            // On At a store, as answers searched in the app are; a widget's
            // answer goes to My wallet, beside the sheet it comes from.
            guard let query = route.query else { return }
            tab = .store
            storePath = [.answer(query, outside: true)]
        case "card":
            if let id = route.id { go(.card(id)) }
        case "protection":
            guard let id = route.id else { return }
            tab = .wallet
            setWalletPath([.protection(id)])
        case "cards":
            tab = .cards
            cardsPath = []
        case "compare":
            guard let a = route.a, let b = route.b else { return }
            if hasCards {
                tab = .wallet
                setWalletPath([.compare(a, b)])
            } else {
                tab = .cards
                cardsPath = [.compare(a, b)]
            }
        case "sheet", "move":
            await afterSheetsClose()
            guard routes == tap else { return }
            incoming = route.kind == "sheet" ? .sheet(route.fragment ?? "") : .move(route.fragment ?? "")
        case "who-pays":
            await afterSheetsClose()
            guard routes == tap else { return }
            incoming = .whoPays(WhoPaysGuest(cards: [], fragment: route.fragment ?? ""))
        default:
            await afterSheetsClose()
            guard routes == tap else { return }
            showWeb(url)
        }
    }

    private func showWeb(_ url: URL) {
        guard url.scheme == "https" else { return }
        webPage = WebPage(url: url)
    }

    func moveOffer(_ fragment: String) async throws -> MoveOffer {
        try await request("moveOffer", ["fragment": fragment], wallet: true)
    }

    // Adds the moved cards, or replaces the wallet with them. Only after the
    // change succeeds, and only while the new wallet's score is still on its
    // way, the old wallet's score is let go: one that has landed is the new one.
    func applyMove(_ fragment: String, replace: Bool) async -> String? {
        let refused = await change("applyMove", ["fragment": fragment, "mode": replace ? "replace" : "add"], replaces: replace)
        if replace && refused == nil && scoreStale {
            ScoreHistory.shared.walletReplaced()
            show(nil, for: nil)
        }
        return refused
    }

    func sentSheet(_ fragment: String) async throws -> SentSheet {
        try await request("sentSheet", ["fragment": fragment], wallet: true)
    }

    func addCards(_ ids: [String]) async -> String? {
        await change("addCards", ["ids": ids])
    }

    // One store's answer in a few words, for Siri and Shortcuts.
    func brief(_ query: String) async throws -> Brief {
        try await request("brief", ["query": query], wallet: true)
    }

    // The everyday purchases, recent searches and well-known stores, for
    // Siri to offer and to match by name.
    // `only` leaves out what can be a kind of purchase.
    func suggestedStores(only: Bool = false) async -> [StoreEntity] {
        var loaded = home
        if loaded == nil { loaded = try? await request("home", Self.homeFields) }
        let named = only ? [] : (loaded?.quick ?? []) + recents
        let stores = named.map { StoreEntity(id: $0) }
            + (loaded?.siriStores ?? []).map { StoreEntity(id: $0.name, synonyms: $0.also) }
        var seen = Set<String>()
        return stores.filter { seen.insert($0.id.lowercased()).inserted }
    }

    func setReminders(_ on: Bool) async {
        guard !notificationSwitchPending else { return }
        notificationSwitchPending = true
        defer { notificationSwitchPending = false }
        guard on else {
            remindersOn = false
            UserDefaults.standard.set(false, forKey: Self.remindersKey)
            retireNotificationOffer(.deadlines)
            await ReminderSchedule.clear()
            return
        }
        let allowed = await ReminderSchedule.allow()
        noteNotifications(allowed)
        if allowed {
            remindersOn = true
            UserDefaults.standard.set(true, forKey: Self.remindersKey)
            retireNotificationOffer(.deadlines)
        }
        if allowed { await scheduleReminders() }
    }

    // Watching an offer needs notifications; refused, it stays off.
    func watchOffer(_ id: String, _ on: Bool) async -> Bool {
        guard on else {
            OfferWatch.remove(id)
            return true
        }
        let allowed = await ReminderSchedule.allow()
        noteNotifications(allowed)
        guard allowed else { return false }
        guard let offer: WatchedOffer = try? await request("watchOffer", ["id": id]) else { return false }
        OfferWatch.add(offer)
        return true
    }

    #if DEBUG
    // `-EarnrateOfferWatchTest amex-gold`: watches that card as if its offer
    // had been worth nothing at the last look, then checks the card data
    // here, as new data would be, so the notification shows.
    private func debugOfferWatch(_ id: String, _ engine: Engine) async {
        guard await ReminderSchedule.allow() else { return }
        OfferWatch.add(WatchedOffer(id: id, value: 0, terms: nil, notified: nil))
        try? await Task.sleep(for: .seconds(2))
        await OfferWatch.check(engine)
    }
    #endif

    #if DEBUG
    // `-EarnrateLogPurchase "Whole Foods Market|42.10|Gold Card;Blue Bottle|5.25|Sapphire"`:
    // runs Log a Purchase once for each, as the Transaction automation
    // would, since the Simulator has no Apple Pay to set one off.
    private func debugLogPurchases(_ taps: String) async {
        for tap in taps.split(separator: ";") {
            let parts = tap.split(separator: "|", omittingEmptySubsequences: false).map(String.init)
            guard parts.count == 3 else { continue }
            let intent = LogPurchaseIntent()
            intent.merchant = parts[0]
            intent.amount = Double(parts[1])
            intent.card = parts[2]
            let said = try? await intent.perform().value
            print("log purchase: \(tap) → \(said ?? "nil")")
        }
    }
    #endif

    func awaitNotificationSettings(_ kind: NotificationOffers.Kind) {
        updateNotificationOffers { $0.awaitSettings(kind) }
    }

    func acceptNotificationOffer(_ kind: NotificationOffers.Kind) async {
        let wasDenied = notificationsDenied
        switch kind {
        case .store: break
        case .deadlines: await setReminders(true)
        case .changes: await setCardChanges(true)
        case .news: await setAnnouncements(true)
        }
        if !wasDenied && notificationsDenied { retireNotificationOffer(kind) }
    }

    // Whether notifications were turned off in the Settings app since.
    func checkNotifications() async {
        #if DEBUG
        // `-EarnrateOpen settings:notify-off`: as with notifications off in the Settings app.
        if screenshotDetail == "notify-off" {
            notificationsDenied = true
            notificationsAllowed = false
            return
        }
        // `-EarnrateOpen settings:news`: as once notifications are allowed.
        if screenshotDetail == "news" {
            notificationsDenied = false
            notificationsAllowed = true
            cardChangesOn = CardChanges.on
            return
        }
        #endif
        notificationsDenied = await ReminderSchedule.denied()
        notificationsAllowed = await CardChanges.allowed()
        cardChangesOn = CardChanges.on
        if notificationOffers.history.pendingSettings != nil {
            var kind: NotificationOffers.Kind?
            updateNotificationOffers { kind = $0.takePendingSettings(allowed: notificationsAllowed) }
            if let kind { await acceptNotificationOffer(kind) }
        }
    }

    // After an ask to allow notifications.
    private func noteNotifications(_ allowed: Bool) {
        notificationsDenied = !allowed
        notificationsAllowed = allowed
        cardChangesOn = CardChanges.on
    }

    func setCardChanges(_ on: Bool) async {
        guard !notificationSwitchPending else { return }
        notificationSwitchPending = true
        defer { notificationSwitchPending = false }
        guard on else {
            CardChanges.setOn(false)
            cardChangesOn = false
            retireNotificationOffer(.changes)
            return
        }
        let allowed = await ReminderSchedule.allow()
        if allowed {
            CardChanges.setOn(allowed)
            retireNotificationOffer(.changes)
        }
        noteNotifications(allowed)
    }

    func setAnnouncements(_ on: Bool) async {
        guard !notificationSwitchPending else { return }
        notificationSwitchPending = true
        defer { notificationSwitchPending = false }
        guard on else {
            announcementsOn = false
            await Announcements.setOn(false)
            await Announcements.plan()
            retireNotificationOffer(.news)
            return
        }
        let allowed = await ReminderSchedule.allow()
        noteNotifications(allowed)
        if allowed {
            announcementsOn = allowed
            await Announcements.setOn(allowed)
            retireNotificationOffer(.news)
            await Announcements.plan()
        }
    }

    func whatChanged() async throws -> WhatChanged {
        try await request("whatChanged", [:], wallet: true)
    }

    // Once a day, My wallet, the widgets' sheet and the reminders move
    // forward even when nothing in the wallet changed. The day is marked
    // before the await so a second wake starts nothing; refreshWallet ends
    // in updateElsewhere, so don't call it again after a refresh that worked.
    func refreshElsewhereIfNewDay() {
        if isReady, walletHomeStale {
            Task { await refreshSpendingHome(currentWalletHome) }
        }
        guard isReady, elsewhereDay != Day.text(.now) else { return }
        elsewhereDay = Day.text(.now)
        spendingEvidenceRevision += 1
        Task { await ApplePayLog.shared.process() }
        TripStore.shared.dropIfOver()
        AbroadMode.shared.followTrip()
        Task {
            do {
                try await refreshWallet()
            } catch {
                if !walletRefreshOwed { updateElsewhere() }
            }
        }
    }

    // The widgets' cheat sheet, reminders and Spotlight, worked out on the
    // second engine after every change to the wallet or the card data.
    private func updateElsewhere() {
        elsewhereDay = Day.text(.now)
        updateWatch()
        elsewhere?.cancel()
        elsewhere = Task { [weak self] in
            guard let self else { return }
            await self.writeWidgets()
            guard !Task.isCancelled else { return }
            await self.scheduleReminders()
            guard !Task.isCancelled else { return }
            await self.workOutNudges()
            guard !Task.isCancelled else { return }
            await self.indexSpotlight()
        }
    }

    // Each watched store's nudge, worked out again when the places change.
    // Abroad mode calls it too: a trip's pick made for the other country
    // goes at once, not after the rebuild.
    func updateNudges() {
        ShoppingSession.shared.refresh(basis: StoreNudges.tableBasis())
        nudging?.cancel()
        nudging = Task { [weak self] in await self?.workOutNudges() }
        updateWatch()
    }

    // What each watched store's arrival says this quarter and the next, kept
    // with the places so an arrival needs neither the wallet nor the engine,
    // and what automatic nudges look for, kept so a look near the phone
    // needs no wallet either.
    // Right away, for a look that just found the phone in or back from
    // another country.
    func workOutNudgesNow() async {
        ShoppingSession.shared.refresh(basis: StoreNudges.tableBasis())
        updateWatch()
        nudging?.cancel()
        let task = Task<Void, Never> { [weak self] in await self?.workOutNudges() }
        nudging = task
        await withTaskCancellationHandler {
            await task.value
        } onCancel: {
            task.cancel()
        }
    }

    private struct NudgeBasis: Equatable {
        let wallet: SHA256.Digest?
        let catalog: String
        let day: String
        let zone: String
        let picked: [String]
        let abroad: Bool
        let country: String?
    }

    @ObservationIgnored private var lastTargets: (basis: NudgeBasis, json: String)?

    private func nudgeBasis(_ sent: Sent, catalog: String) -> NudgeBasis {
        let zone = TimeZone.current
        let abroad = AbroadMode.shared.on
        return NudgeBasis(
            wallet: sent.walletHash, catalog: catalog, day: ShoppingTable.localDay(zone: zone),
            zone: zone.identifier, picked: PlaceKinds.shared.kinds,
            abroad: abroad, country: abroad ? AbroadMode.shared.country : nil
        )
    }

    private func workOutNudges() async {
        let nudges = StoreNudges.shared
        guard !Task.isCancelled, nudges.monitoring, UIApplication.shared.isProtectedDataAvailable,
              let sent = try? readableWallet(),
              let catalog = try? await purchaseEngine().info().version, !catalog.isEmpty else { return }
        let basis = nudgeBasis(sent, catalog: catalog)
        let isCurrent = {
            guard !Task.isCancelled, nudges.monitoring, UIApplication.shared.isProtectedDataAvailable,
                  !self.isReady || self.dataVersion == catalog,
                  let now = try? self.readableWallet() else { return false }
            return self.nudgeBasis(now, catalog: catalog) == basis
        }
        guard isCurrent() else { return }
        let dateAndCountry: [String: Any] = ["today": basis.day, "abroad": basis.abroad, "country": orNull(basis.country)]
        if let cached = lastTargets, cached.basis == basis {
            PerformanceSignposts.event("Store targets reused")
            nudges.useTargets(cached.json)
        } else {
            let finish = PerformanceSignposts.begin("Store targets")
            defer { finish() }
            var fields = dateAndCountry
            fields["picked"] = basis.picked
            if let data = try? await raw("nudgeTargets", fields, wallet: true, worker: isReady, sent: sent), isCurrent() {
                let json = String(decoding: data, as: UTF8.self)
                lastTargets = (basis, json)
                nudges.useTargets(json)
            }
        }
        guard isCurrent() else { return }
        let watched = nudges.places
        var fields = dateAndCountry
        fields["places"] = watched.map { ["id": $0.id, "query": $0.query, "kind": orNull($0.kind)] }
        guard let data = try? await raw("arrivals", fields, wallet: true, worker: isReady, sent: sent),
              let found = try? JSONDecoder().decode(ArrivalPeriods.self, from: data),
              isCurrent(), watched == nudges.places
        else { return }
        nudges.useNudges(found.periods)
        await nudges.prepareTable()
        #if DEBUG
        if !Task.isCancelled { await debugNudges(nudges) }
        #endif
    }

    #if DEBUG
    @ObservationIgnored private var debugLooked = false
    @ObservationIgnored private var debugNudged = false

    // `-EarnrateNudgeRefresh 37.7749,-122.4194`: automatic nudges' look as
    // if the phone had just moved there, once a launch, since the Simulator
    // keeps no CLMonitor conditions to show them by. `-EarnrateNudgeNow
    // Costco` then shows that place's arrival (StoreNudges.nudgeNow).
    // `-EarnrateNudgeVisit 37.7749,-122.4194`: a stop there, as iOS's
    // visits report one: a look, then the nearest store's arrival.
    private func debugNudges(_ nudges: StoreNudges) async {
        if !debugLooked, let at = UserDefaults.standard.string(forKey: "EarnrateNudgeRefresh") {
            let parts = at.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
            if parts.count == 2 {
                debugLooked = true
                await nudges.look(near: CLLocation(latitude: parts[0], longitude: parts[1]), now: true)
                return
            }
        }
        if !debugLooked, let at = UserDefaults.standard.string(forKey: "EarnrateNudgeVisit") {
            let parts = at.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
            if parts.count == 2 {
                debugLooked = true
                await nudges.stopped(at: CLLocation(latitude: parts[0], longitude: parts[1]), arrived: .now)
                return
            }
        }
        if !debugNudged, let names = UserDefaults.standard.string(forKey: "EarnrateNudgeEnter") {
            debugNudged = true
            await nudges.enterNow(names.split(separator: "|").map(String.init))
            return
        }
        if !debugNudged, let name = UserDefaults.standard.string(forKey: "EarnrateNudgeNow"),
           nudges.places.contains(where: { $0.name == name }) {
            debugNudged = true
            await nudges.nudgeNow(name)
        }
    }
    #endif

    // The paired Watch's picks, the newest only, for a Watch that asked.
    // Never worked out from a wallet the phone can't read yet: an
    // unreadable file isn't an empty wallet. Here is the one fresh stop
    // store nudges took (StoreNudges' `watchStore`), and `live` says until
    // when the trip's Lock Screen pick shows a store.
    func updateWatch() {
        watching?.cancel()
        watching = Task { [weak self] in await self?.sendWatch() }
    }

    private func sendWatch() async {
        let sender = WatchSender.shared
        guard let generation = sender.asked() else { return }
        let saved: Data?
        do {
            saved = try wallet.read()
        } catch SpendFailure.locked {
            // Locked: the picks prepared while it could be read, if any.
            if !sendPrepared(sender, generation: generation) { sender.owe() }
            return
        } catch {
            sender.owe()
            return
        }
        StoreNudges.shared.unlockedIfOwed()
        let now = Date.now
        let nudges = StoreNudges.shared
        let fields: [String: Any] = [
            "today": Day.text(now),
            "now": Int64(now.timeIntervalSince1970 * 1000),
            "abroad": AbroadMode.shared.on,
            "store": nudges.watchStore(at: now) ?? NSNull(),
        ]
        guard let data = try? await raw("watch", fields, wallet: true, worker: isReady, sent: Sent(wallet: saved, spending: [:])),
              !Task.isCancelled, sender.unchanged(since: saved, read: { try wallet.read() }),
              let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              var compact = result["compact"] as? [String: Any]
        else { return }
        if WatchBooking.enabled, let pairing = sender.pairing(), let routes = result["routes"] as? [[String: Any]],
           let engine = try? await purchaseEngine() {
            let here = ((compact["here"] as? [String: Any])?["expires"] as? NSNumber)?.int64Value
            let dayEnd = min(Calendar.current.dateInterval(of: .day, for: now)?.end ?? now, now.addingTimeInterval(24 * 60 * 60))
            let expires = { (row: String) -> Int64 in
                row == "here" ? here ?? 0 : Int64(dayEnd.timeIntervalSince1970 * 1000)
            }
            // Without tokens the rows still show; a purchase from one goes to review.
            let tokens = (try? await WatchBooking.shared.issue(routes, wallet: saved, pairing: pairing,
                                                                 expires: expires, engine: engine, now: now)) ?? [:]
            guard !Task.isCancelled else { return }
            compact = WatchBooking.stamped(compact, tokens)
        }
        if let live = nudges.watchLive(at: now) {
            compact["live"] = Int64(live.timeIntervalSince1970 * 1000)
        }
        if !StoreNudges.offersUse { compact["nudgeUsedOff"] = true }
        guard let tables = try? JSONSerialization.data(withJSONObject: compact) else { return }
        let catalog = isReady ? dataVersion : ((try? await purchaseEngine().info().version) ?? "")
        guard !Task.isCancelled else { return }
        sender.send(tables, catalog: catalog, generation: generation, recording: WatchBooking.enabled)
        await prepareWatch(saved, link: generation, catalog: catalog)
    }

    // Here for every watched place, and the rest of the picks, worked out
    // in one engine run from the wallet just read, so an arrival or exit
    // while the phone is locked still reaches the Watch. Kept in memory
    // only (WatchHereTable), and made again after any change to the
    // wallet, its spending, the card data or the places. Not while a
    // purchase waits to be recorded, as the trip's table isn't.
    private func prepareWatch(_ saved: Data?, link: Int, catalog: String) async {
        let table = WatchHereTable.shared
        let nudges = StoreNudges.shared
        let basis = StoreNudges.tableBasis()
        let places = nudges.watchPlaces()
        let sender = WatchSender.shared
        guard WatchArrival.offered, nudges.monitoring, !places.isEmpty, !writesWaiting,
              table.current(basis: basis, link: link, pairing: sender.pairing()) == nil
        else { return }
        let started = table.generation
        let now = Date.now
        let fields: [String: Any] = [
            "today": Day.text(now),
            "now": WatchPrepared.ms(now),
            "abroad": AbroadMode.shared.on,
            "places": places.map {
                ["id": $0.id, "query": $0.query, "kind": orNull($0.kind), "exact": $0.exact, "merchantId": orNull($0.merchantId)] as [String: Any]
            },
        ]
        guard let data = try? await raw("watchPrepared", fields, wallet: true, worker: isReady, sent: Sent(wallet: saved, spending: [:])),
              !Task.isCancelled, table.generation == started, basis == StoreNudges.tableBasis(),
              sender.unchanged(since: saved, read: { try wallet.read() }),
              let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return }
        let pairing = sender.pairing()
        var tokens: [String: WatchPrepared.Token] = [:]
        var booking: Int?
        if WatchBooking.enabled, let pairing, let routes = result["routes"] as? [[String: Any]],
           let engine = try? await purchaseEngine() {
            let dayEnd = min(Calendar.current.dateInterval(of: .day, for: now)?.end ?? now, now.addingTimeInterval(24 * 60 * 60))
            let cards = Dictionary(routes.compactMap { route in
                (route["rowId"] as? String).flatMap { row in (route["cardId"] as? String).map { (row, $0) } }
            }, uniquingKeysWith: { first, _ in first })
            if let issued = try? await WatchBooking.shared.issue(routes, wallet: saved, pairing: pairing,
                                                                 expires: { _ in WatchPrepared.ms(dayEnd) }, engine: engine, now: now) {
                for (row, token) in issued {
                    if let card = cards[row] {
                        tokens[row] = .init(token: token.token, generation: token.generation, cardId: card, ticket: token.ticket)
                    }
                }
                booking = issued.values.first?.generation
            }
            if booking == nil { booking = try? await WatchBooking.shared.generation(wallet: saved, engine: engine) }
        }
        guard !Task.isCancelled, table.generation == started,
              let prepared = WatchPrepared(result, asked: places, generation: started, basis: basis, link: link,
                                           pairing: pairing, catalog: catalog, booking: booking, tokens: tokens)
        else { return }
        table.use(prepared)
    }

    // At unlock: picks dropped or out of date while the phone was locked
    // are worked out again, with the Watch's.
    func prepareWatchIfWanted() {
        let sender = WatchSender.shared
        guard WatchArrival.offered, StoreNudges.shared.monitoring, !StoreNudges.shared.watchPlaces().isEmpty,
              let link = sender.asked(),
              WatchHereTable.shared.current(basis: StoreNudges.tableBasis(), link: link, pairing: sender.pairing()) == nil
        else { return }
        updateWatch()
    }

    // While the phone is locked: the prepared picks, with Here for the
    // place store nudges have now as it was prepared, or with no Here.
    // Here's token waits in memory until the booking file can be written.
    private func sendPrepared(_ sender: WatchSender, generation: Int) -> Bool {
        let table = WatchHereTable.shared
        guard let prepared = table.current(basis: StoreNudges.tableBasis(), link: generation, pairing: sender.pairing())
        else { return false }
        let now = Date.now
        let nudges = StoreNudges.shared
        let shown = prepared.shown(nudges.watchHere(at: now))
        var compact = shown.compact
        var tokens = WatchBooking.enabled
            ? shown.tokens.mapValues { WatchBooking.Issued(token: $0.token, generation: $0.generation, ticket: $0.ticket) }
            : [:]
        if WatchBooking.enabled, let route = shown.route, let booking = prepared.booking, let pairing = prepared.pairing,
           let expires = ((compact["here"] as? [String: Any])?["expires"] as? NSNumber)?.int64Value {
            let token = table.held.issue(route, pairing: pairing, generation: booking, expires: expires, now: now)
            tokens["here"] = WatchBooking.Issued(token: token, generation: booking, ticket: WatchBooking.ticket(route))
        }
        compact = WatchBooking.stamped(compact, tokens)
        if let live = nudges.watchLive(at: now) {
            compact["live"] = Int64(live.timeIntervalSince1970 * 1000)
        }
        if !StoreNudges.offersUse { compact["nudgeUsedOff"] = true }
        guard let tables = try? JSONSerialization.data(withJSONObject: compact) else { return false }
        sender.send(tables, catalog: prepared.catalog, generation: generation, recording: WatchBooking.enabled)
        if shown.stale { sender.owe() }
        return true
    }

    private(set) var watchPurchaseReviewCount = 0

    func refreshWatchPurchaseReview() {
        guard WatchBooking.shown, let inbox = WatchInbox.shared(), let review = try? inbox.reviewEvents() else { return }
        if watchPurchaseReviewCount > 0, review.isEmpty {
            Notices.clearWatchPurchases()
        }
        watchPurchaseReviewCount = review.count
    }

    // Watch purchases waiting on this phone, booked one at a time once the
    // wallet can be read, for the active Watch; each outcome goes back to it.
    func bookWatch() {
        let previous = booking
        booking = Task { [weak self] in
            await previous?.value
            guard let self, UIApplication.shared.isProtectedDataAvailable else { return }
            self.refreshWatchPurchaseReview()
            // A retire made while locked, also after Disconnect left no pairing.
            let retired = WatchSender.shared.retired()
            if !retired.isEmpty {
                try? await self.purchases.access { _ in try WatchBooking.shared.retireLeft(retired, inbox: WatchInbox.shared()) }
            }
            guard let pairing = WatchSender.shared.pairing(), let inbox = WatchInbox.shared(),
                  let engine = try? await self.purchaseEngine()
            else { return }
            // Before booking: a purchase from a Here sent while locked names one.
            await self.keepHeldTokens(pairing: pairing, engine: engine)
            let before = try? inbox.reviewEvents()
            if await WatchBooking.shared.book(pairing: pairing, inbox: inbox, engine: engine) {
                WatchSender.shared.sendOwed()
            }
            self.refreshWatchPurchaseReview()
            if let before, let after = try? inbox.reviewEvents(), !after.isSubset(of: before) {
                await Notices.watchPurchases(count: {
                    (try? inbox.reviewEvents().count) ?? 0
                }, engine: engine)
            }
        }
    }

    // Here tokens issued while the phone was locked, saved once it's
    // unlocked; ones it can't save yet wait for the next unlock. The Watch
    // then gets its picks again, with a saved token in place of any dropped.
    private func keepHeldTokens(pairing: String, engine: Engine) async {
        guard !WatchHereTable.shared.held.tokens.isEmpty else { return }
        var held: [[String: Any]] = []
        do {
            try await WatchBooking.shared.adopt({
                held = WatchHereTable.shared.held.take()
                return held
            }, pairing: pairing, engine: engine)
        } catch SpendFailure.locked {
            WatchHereTable.shared.held.putBack(held)
            return
        } catch {}
        updateWatch()
    }

    // Watch purchases with a row in Spending's log; nil when it can't be read.
    func watchLogged() -> Set<String>? {
        WatchBooking.logged(purchases.files)
    }

    // The pairing Disconnect ended: its tokens go, and what it sent waits for review.
    func retireWatch(_ pairing: String) {
        Task { try? await purchases.access { _ in try WatchBooking.shared.retire(pairing, inbox: WatchInbox.shared()) } }
    }

    private func writeWidgets() async {
        guard let data = try? await raw("widgets", [:], wallet: true, worker: true) else { return }
        guard !Task.isCancelled, (try? SharedSheet.write(data)) != nil else { return }
        if let bonuses = try? await raw("bonusWidget", [:], wallet: true, worker: true), !Task.isCancelled {
            try? SharedBonuses.write(bonuses)
        }
        WidgetCenter.shared.reloadAllTimelines()
    }

    private func scheduleReminders() async {
        // The trip's own reminder is asked for in its sheet, apart from
        // the deadlines' switch.
        let trip = TripStore.shared.trip?.remind == true
        guard remindersOn || trip else {
            // A trip reminder set before its switch or the trip went.
            await ReminderSchedule.clear()
            return
        }
        let sent = await ReminderSchedule.arrived()
        var fields: [String: Any] = ["sent": sent, "trip": TripStore.shared.field, "deadlines": remindersOn, "adds": dayOne.fields]
        if let log = await Notices.savedLog() { fields["log"] = log }
        guard let data = try? await raw("reminders", fields, wallet: true, worker: true),
              let list = try? JSONDecoder().decode(Reminders.self, from: data),
              !Task.isCancelled
        else { return }
        await ReminderSchedule.replace(with: list.mornings)
        await Announcements.plan()
    }

    // Every store once per card data release; the saved cards each time,
    // after the stores, since indexing those clears the index.
    private func indexSpotlight() async {
        if UserDefaults.standard.string(forKey: Self.indexedKey) != dataVersion,
           let data = try? await raw("places", [:], wallet: false, worker: true),
           let list = try? JSONDecoder().decode(Places.self, from: data),
           await Spotlight.index(places: list.places) {
            UserDefaults.standard.set(dataVersion, forKey: Self.indexedKey)
        }
        await Spotlight.index(cards: walletCards)
    }
}

// The process's first engine, opened once whether the screens or Siri asked
// for it first.
enum EngineLoader {
    private static var opening: Task<(Engine, CardData.Source), Error>?

    static func open() async throws -> (Engine, CardData.Source) {
        if let opening { return try await opening.value }
        let task = Task.detached(priority: .userInitiated) { try await AppModel.open() }
        opening = task
        do {
            return try await task.value
        } catch {
            opening = nil
            throw error
        }
    }

    // After a background refresh stored newer data, so the screens open
    // that and not the engine the refresh started from.
    static func reset() {
        opening = nil
    }
}

// The last earnrate score and the from-scratch best behind it, each with
// the key it was worked out for, in Application Support, written whole and
// atomically like the wallet. Read only when the phone is unlocked.
struct ScoreFile: Codable {
    struct Scratch: Codable, Hashable {
        let cardIds: [String]
        let net: Double
    }

    var key: String?
    var score: WalletScore?
    var scratchKey: String?
    var scratch: Scratch?
    // The credits step's words, from the last score that had them.
    var words: WalletScore.Credits?

    private static var url: URL {
        URL.applicationSupportDirectory.appending(path: "score.json")
    }

    static func load() -> ScoreFile {
        (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(ScoreFile.self, from: $0) } ?? ScoreFile()
    }

    static func save(_ file: ScoreFile) {
        guard let data = try? JSONEncoder().encode(file) else { return }
        try? FileManager.default.createDirectory(at: URL.applicationSupportDirectory, withIntermediateDirectories: true)
        try? data.write(to: url, options: [.atomic, .completeFileProtection])
    }
}

// The wallet as one JSON file in Application Support, in the engine's own
// wallet format, written whole and atomically.
struct WalletFile {
    var directory: URL = .applicationSupportDirectory
    private var url: URL { directory.appending(path: "wallet.json") }

    func load() -> Data? { try? Data(contentsOf: url) }

    func read() throws -> Data? {
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        } catch CocoaError.fileReadNoPermission {
            throw SpendFailure.locked
        } catch {
            throw SpendFailure.failed
        }
        guard (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else { throw SpendFailure.corrupt }
        return data
    }

    func save(_ data: Data) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
    }

    func clear() throws {
        do {
            try FileManager.default.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            // Already gone.
        }
    }
}
