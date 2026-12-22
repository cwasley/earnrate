#if DEBUG
import Foundation

// `-EarnrateOpen deals:<saved>[#<screen>]`: made-up deals on the first Chase
// and the first U.S. Bank card in My wallet, as of a day that never moves,
// kept in a temporary folder so the phone's own are untouched.
//
// saved: `none`, `chase` (U.S. Bank still to do), `full`, `month` (both read
// a month ago), `old` (a day more, so undated ones read "Had"), `unread`
// (Chase's page couldn't be read today), `unclear` (whether they're added, or
// their terms, can't be read) or `damaged`.
// screen: My wallet without one, `list` (`list=added`, `list=?harb`),
// `sheet`, `settings`, `siri=Harbor Drug` (Siri's snippet for it), or
// `answer=Harbor Drug`; `worked=` opens How this is worked out, `lines=` every
// deal, and `added=` and `hide=` tap I added it and Hide deal on the first.
// The stores are made up, so each asks what kind of place it is; `Harbor
// Drug@drugstore`, or `@` alone, answers as at a store earnrate knows, and
// `Little Fox Books@gas@62` has the amount entered.
struct DealsFixture {
    enum Saved: String { case none, chase, full, month, old, unread, unclear, damaged }

    static let today = "2026-12-21" // a Monday
    static let launched: DealsFixture? = {
        guard let open = UserDefaults.standard.string(forKey: "EarnrateOpen"), open.hasPrefix("deals:") else { return nil }
        let parts = open.dropFirst("deals:".count).split(separator: "#", maxSplits: 1).map(String.init)
        return DealsFixture(saved: parts.first.flatMap(Saved.init) ?? .full, screen: parts.count == 2 ? parts[1] : nil)
    }()

    let saved: Saved
    let screen: String?
    private let folder = FileManager.default.temporaryDirectory
        .appending(path: "deals-fixture-\(UUID().uuidString)", directoryHint: .isDirectory)

    init(saved: Saved, screen: String?) {
        self.saved = saved
        self.screen = screen
    }

    func store() -> DealsStore {
        DealsStore(file: DealsFile(directory: folder),
                   inbox: DealsInbox(directory: folder.appending(path: "inbox", directoryHint: .isDirectory)), unlocked: { true })
    }

    private static let chase: [PageDeal] = [
        PageDeal(store: "Oak & Ember", amount: "7% back", ends: "9d left", added: true),
        PageDeal(store: "Harbor Drug", amount: "10% back", added: false),
        PageDeal(store: "Maple Market", amount: "Spend $40, earn $5 back", ends: "5d left", added: true),
        PageDeal(store: "Cedar & Pine Home", amount: "4% back", added: false),
        PageDeal(store: "Juniper Kitchen", amount: "10% back", added: false, channel: .online),
        PageDeal(store: "Willow & Thistle Garden Supply Company", amount: "3% back", added: false),
    ]

    private static let usbank: [PageDeal] = [
        PageDeal(store: "Little Fox Books", amount: "Spend $50, earn $10 back", ends: "Expires 12/25/26", added: true),
        PageDeal(store: "Northside Pets", amount: "10% back", added: true, channel: .inStore),
        PageDeal(store: "Pine Street Shoes", amount: "Spend $100, earn $20 back", ends: "Expires 1/20/27", added: false),
        PageDeal(store: "Bluebird Coffee", amount: "5% back", added: false),
        PageDeal(store: "Harbor Drug", amount: "Spend $25, earn $5 back", ends: "Expires 1/30/27", added: false),
        PageDeal(store: "Corner Fork", amount: "Spend $30, earn $6 back", ends: "Expires 2/2/27", added: true),
    ]

    private static let unclearChase: [PageDeal] = [
        PageDeal(store: "Oak & Ember", amount: "7% back"),
        PageDeal(store: "Harbor Drug", amount: "10% back", terms: "Valid once per household on a first order.", added: false),
        PageDeal(store: "Maple Market", amount: "Up to 15% cash back at participating locations", terms: "More terms on the bank's page.", added: true),
        PageDeal(store: "Bluebird Coffee", amount: "5% back", terms: "Not valid on gift cards, delivery orders, catering or subscriptions. Payment must be made directly with the store on or before the offer ends. Returned items are not eligible, and the offer may be withdrawn at any time without notice.", added: false),
    ]

    private static let unclearUSBank: [PageDeal] = [
        PageDeal(store: "Harbor Drug", amount: "Spend $25, earn $5 back", terms: "More terms on the bank's page."),
        PageDeal(store: "Northside Pets", amount: "Get double rewards on select purchases", ends: "While supplies last"),
    ]

    private static func page(_ bank: DealsBank, unclear: Bool = false) -> DealsRead {
        let deals = unclear ? (bank == .chase ? unclearChase : unclearUSBank) : bank == .chase ? chase : usbank
        return .page(DealsPage(bank: bank, page: .offers, status: .full, pageSays: deals.count, deals: deals))
    }

    private var shares: [(day: String, bank: DealsBank, read: DealsRead)] {
        func both(_ day: String) -> [(String, DealsBank, DealsRead)] {
            [(day, .chase, Self.page(.chase)), (day, .usbank, Self.page(.usbank))]
        }
        switch saved {
        case .none, .damaged: return []
        case .chase: return [(Self.today, .chase, Self.page(.chase))]
        case .full: return both(Self.today)
        case .unclear: return [DealsBank.chase, .usbank].map { (Self.today, $0, Self.page($0, unclear: true)) }
        case .month: return both("2026-11-21")
        case .old: return both("2026-11-20")
        case .unread:
            return both("2026-11-21") + [
                (Self.today, .usbank, Self.page(.usbank)),
                (Self.today, .chase, .refused(DealsRefusal(reason: .tooLittle, bank: .chase, read: 3, pageSays: 112))),
            ]
        }
    }

    var known: Bool { screen?.contains("@") == true }

    var amount: Double? {
        let parts = (screen ?? "").split(separator: "@")
        return parts.count == 3 ? Double(parts[2]) : nil
    }

    func opens(_ part: String) -> Bool { screen?.hasPrefix("\(part)=") == true }

    var edit: DealEdit? {
        opens("added") ? .added : opens("hide") ? .hide : nil
    }

    // Through the inbox and the engine, as a real share goes.
    func fill(_ store: DealsStore, wallet: Data?, ask: DealsStore.Ask) async {
        if saved == .damaged { try? DealsFile(directory: folder).replace(Data("{}".utf8)) }
        guard let wallet, let held = try? JSONSerialization.jsonObject(with: wallet),
              let data = try? await ask("dealsScreen", ["wallet": held]),
              let screen = try? JSONDecoder().decode(DealsScreen.self, from: data)
        else { return }
        await store.open(ask)
        for share in shares {
            guard let card = screen.banks.first(where: { $0.bank == share.bank })?.cards.first?.card.id else { continue }
            do {
                try store.inbox.leave(DealsInbox.Share(cardId: card, readOn: share.day, share: share.read))
                try await store.take(wallet: { held }, banks: [.chase, .usbank], today: share.day, ask: ask)
            } catch {
                preconditionFailure("The deals fixture failed: \(error)")
            }
        }
    }

    func show(in model: AppModel) {
        let parts = (screen ?? "").split(separator: "=", maxSplits: 1).map(String.init)
        let detail = parts.count == 2 ? parts[1] : nil
        switch parts.first {
        case "list":
            let search = detail?.hasPrefix("?") == true
            model.walletPath = [.deals(search ? .all : detail.flatMap(DealsFilter.init) ?? .all,
                                       query: search ? String(detail?.dropFirst() ?? "") : "")]
        case "answer", "worked", "lines", "added", "hide":
            let asked = (detail ?? "Harbor Drug").split(separator: "@").map(String.init)
            model.walletPath = [asked.count > 1 ? .place(asked[0], kind: asked[1]) : .answer(asked[0])]
        case "settings": model.showingSettings = true
        case "siri": Task { model.screenshotSpokenDeals = try? await model.dealsAtStore(detail ?? "Harbor Drug") }
        case "sheet":
            Task {
                try? await Task.sleep(for: .seconds(1))
                model.showingDealsUpdate = true
            }
        default: break
        }
    }
}
#endif
