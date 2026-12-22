import Foundation

// Stand-ins for the app's own, which come with its screens.
nonisolated func orNull(_ value: Any?) -> Any { value ?? NSNull() }
nonisolated enum Day {
    static func date(_ text: String?) -> Date? {
        text.flatMap { try? Date.ISO8601FormatStyle().year().month().day().parse($0) }
    }
}

let screens = try JSONDecoder().decode([String: DealsScreen].self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
let today = "2026-12-21"

func say(_ name: String, _ screen: String, unread: [DealsUnread] = [], adding: Bool? = nil, picked: DealsBank? = nil,
         since: String = today, now: String = today) {
    let home = screens[screen]!
    let round = DealsRound(banks: home.banks, unread: unread, adding: adding ?? DealsRound.adding(home), picked: picked, since: since, today: now)
    print("\(name): \(round.title)")
    for row in round.rows {
        print("  \(row.mark) | \(row.name) | \(row.detail) | \(row.note ?? "-") | \(row.card.id)\(row.failed ? " | failed" : "")")
    }
}

func missed(_ bank: DealsBank, _ day: String, card: String? = nil) -> DealsUnread {
    DealsUnread(bank: bank, cardId: card, day: day, reason: "too_little", read: 3, pageSays: 112)
}

say("nothing", "none")
say("chase", "chase")
say("chase, skipped to it again", "chase", picked: .chase)
say("both, first time", "both", adding: true)
say("both, opened again", "both")
say("yesterday, usbank to do", "yesterday")
say("yesterday, both", "yesterdayBoth")
say("month", "month")
say("chase a month ago, a U.S. Bank card added since", "monthChase")
say("month, chase missed", "month", unread: [missed(.chase, today)])
say("month, chase missed before", "month", unread: [missed(.chase, "2026-12-01")])
say("missed after it was read", "both", unread: [missed(.chase, today)])
say("two cards", "twoCards")
say("one of two", "oneOfTwo", adding: true)
say("one of two, opened again", "oneOfTwo")
say("one of two, a month ago", "oneOfTwoBefore")
say("both of two", "bothOfTwo")
say("first time, chase missed a day after it was read", "yesterday", unread: [missed(.chase, today)])
say("first time, chase missed the day it was read", "chase", unread: [missed(.chase, today)])
say("past midnight, chase read before it", "chaseNow", since: today, now: "2026-12-22")
say("past midnight, chase missed after it", "both", unread: [missed(.chase, "2026-12-22")], since: today, now: "2026-12-22")
say("one of two, the finished one missed", "oneOfTwo", unread: [missed(.chase, today, card: "chase-freedom-unlimited")])
say("one of two, the other missed", "oneOfTwo", unread: [missed(.chase, today, card: "chase-sapphire-preferred")])
say("both of two yesterday, one missed", "bothOfTwoYesterday", unread: [missed(.chase, today, card: "chase-sapphire-preferred")], adding: true)

for state in [DealsState.unopened, .missing, .kept, .locked, .damaged, .newer, .failed] {
    print("\(state): \(state.trouble ?? "-")\(state.offersDelete(inSettings: false) ? "" : " | delete in Settings only")")
    precondition(state.offersDelete(inSettings: true))
}

for name in ["both", "bothHidden", "none"] {
    let told = DealsCards(screens[name]!, on: [.usbank, .chase])
    print("\(name) told: \(told.banks.map(\.rawValue)) \(told.cards.map { "\($0.id) \($0.read ?? "-") \($0.kept!)" })")
}

var offer = DealsOffer()
func offered(_ step: String, _ screen: String) {
    print("offer \(step): \(offer.shows(for: screens[screen]!.banks) ? "shown" : "hidden") \(offer.refused)")
}
offered("at first", "onlyChase")
offered("with no card of a bank's", "noBank")
offer.refuse(screens["onlyChase"]!.banks)
offered("after Not now", "onlyChase")
offered("with a second Chase card", "twoCards")
offered("with a U.S. Bank card", "none")
offered("with it instead", "onlyUSBank")
offer.refuse(screens["none"]!.banks)
offered("after Not now again", "none")
offered("with the first one gone", "onlyUSBank")
offer = DealsOffer(refused: offer.refused)
offered("read back", "none")
offer = DealsOffer(refused: ["chase"])
offered("for a bank supported since", "none")

let mail = DealsReport.email("Chase", missed(.chase, today), version: "1.9 (90)")!
print(mail.absoluteString.removingPercentEncoding!)

let rows = screens["both"]!.rows
let lines = DealLine.lines(rows, hidden: nil)
print(lines.count == rows.count && !lines.contains { $0.hidden } ? "every row" : "rows lost")
let gone = DealLine.Hidden(row: rows[1], index: 1)
for list in [rows, rows.filter { $0.key != rows[1].key }, []] {
    let kept = DealLine.lines(list, hidden: gone)
    print("\(kept.count) \(kept.firstIndex { $0.hidden }!)")
}
