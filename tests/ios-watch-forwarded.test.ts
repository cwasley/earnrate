import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const NOW = Date.parse('2026-12-06T18:00:00Z')
const SWIFT = path.join(ROOT, 'ios/earnrate')
const run = promisify(execFile)
const source = (file: string) => readFileSync(path.join(SWIFT, file), 'utf8')

// A declaration's body, from its head to its closing brace.
const body = (text: string, head: string) => {
  const start = text.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  let depth = 0
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  throw new Error(`${head} has no end`)
}

const HARNESS = `import Foundation

let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[1])! / 1000)
let zone = TimeZone(identifier: "America/Los_Angeles")!
let day: Double = 24 * 60 * 60
func line(_ parts: [String]) { print(parts.joined(separator: "|")) }

// Which way I used it goes, from the Watch's state as the phone posts.
line([
    NudgeUse.category(paired: false, watchApp: false),
    NudgeUse.category(paired: true, watchApp: true),
    NudgeUse.category(paired: true, watchApp: false),
])

// Only the action, on a nudge posted with one, asks; a body tap never does.
let info: [AnyHashable: Any] = ["nudge": "p1", "delivery": "d-1", "card": "amex-gold"]
func asked(_ info: [AnyHashable: Any], _ category: String, _ action: String) -> String {
    NudgeUse.asked(info, category: category, action: action).map { "\\($0.delivery)/\\($0.cardId)" } ?? "none"
}
line([
    asked(info, NudgeUse.open, NudgeUse.action),
    asked(info, NudgeUse.queue, NudgeUse.action),
    asked(info, NudgeUse.open, "com.apple.UNNotificationDefaultActionIdentifier"),
    asked(info, NudgeUse.open, "mute"),
    asked(info, "storeNudge", NudgeUse.action),
    asked(["nudge": "p1", "delivery": "d-1"], NudgeUse.open, NudgeUse.action),
    asked(["nudge": "p1", "delivery": "", "card": "amex-gold"], NudgeUse.open, NudgeUse.action),
])

// The Watch's hand-off reads back as sent, and nothing else does.
let handed = WatchNudgeUsed(delivery: "d-1").userInfo!
let newer = try! JSONSerialization.data(withJSONObject: ["format": 2, "delivery": "d-1"])
line([
    WatchNudgeUsed.decode(handed)?.delivery ?? "none",
    WatchNudgeUsed.decode([WatchNudgeUsed.key: newer])?.delivery ?? "none",
    WatchNudgeUsed(delivery: "").userInfo == nil ? "empty-refused" : "empty-kept",
    WatchNudgeUsed.decode(["purchase": Data()])?.delivery ?? "none",
])

// I used it is taken once, and only an untaken delivery books from a Watch.
func delivery(_ id: String, at: Date, card: String = "amex-gold") -> NudgeDelivery {
    NudgeDelivery(id: id, place: "p-\\(id)", query: "Kroger", kind: nil, merchantId: "kroger", cardId: card,
                  day: "2026-12-06", at: at)
}
var list = [delivery("d-1", at: now), delivery("d-2", at: now), delivery("d-3", at: now.addingTimeInterval(-60))]
func book(_ id: String) -> String {
    NudgeDeliveries.bookable(list, id, event: "e-1").map { "\\($0["merchantId"]!)/\\($0["cardId"]!)/\\($0["day"]!)" } ?? "none"
}
var said = [book("d-1"), book("d-9")]
said.append(NudgeDeliveries.take(&list, "d-1", how: NudgeDelivery.queued, now: now)?.use ?? "none")
said.append(NudgeDeliveries.take(&list, "d-1", how: NudgeDelivery.phone, now: now)?.use ?? "none")
said.append(NudgeDeliveries.take(&list, "d-9", how: NudgeDelivery.queued, now: now)?.use ?? "none")
said.append(NudgeDeliveries.take(&list, "d-3", how: NudgeDelivery.queued, now: now.addingTimeInterval(60))?.use ?? "none")
said.append(NudgeDeliveries.take(&list, "d-2", how: NudgeDelivery.phone, now: now)?.use ?? "none")
said += [book("d-1"), book("d-2")]
said.append(NudgeDeliveries.waiting(list, now: now).map(\\.id).joined(separator: ","))
said.append("\\(NudgeDeliveries.settle(&list, "d-2")):\\(NudgeDeliveries.settle(&list, "d-1")):\\(NudgeDeliveries.settle(&list, "d-1"))")
said.append(NudgeDeliveries.waiting(list, now: now).map(\\.id).joined(separator: ","))
line(said)

// A tap on the phone waits until its sheet opens, once.
var opening = [delivery("o-1", at: now), delivery("o-2", at: now)]
_ = NudgeDeliveries.take(&opening, "o-1", how: NudgeDelivery.queued, now: now)
var openIDs: Set<String> = []
let opened = NudgeDeliveries.opened(opening, "o-1", opening: &openIDs)
line([
    "\\(opened != nil)",
    "\\(NudgeDeliveries.opened(opening, "o-1", opening: &openIDs) != nil)",
    "\\(NudgeDeliveries.opened(opening, "o-2", opening: &openIDs) != nil)",
    opening[0].use ?? "nil",
    NudgeDeliveries.waiting(opening, now: now).map(\\.id).joined(separator: ","),
])

// Recorded from the sheet, it's settled; Undo puts it back to wait.
line([
    "\\(NudgeDeliveries.settle(&opening, "o-1"))",
    "\\(NudgeDeliveries.requeue(&opening, opened!, now: now))",
    "\\(NudgeDeliveries.requeue(&opening, opened!, now: now))",
    "\\(NudgeDeliveries.requeue(&opening, delivery("o-2", at: now), now: now))",
    NudgeDeliveries.waiting(opening, now: now).map(\\.id).joined(separator: ","),
])

// A Watch purchase that was checked takes it: only that event books it
// again, and the phone can't take it.
var watched = [delivery("w-1", at: now), delivery("w-2", at: now)]
_ = NudgeDeliveries.take(&watched, "w-2", how: NudgeDelivery.queued, now: now)
line([
    "\\(NudgeDeliveries.watched(&watched, "w-1", event: "e-1", now: now))",
    "\\(NudgeDeliveries.watched(&watched, "w-1", event: "e-1", now: now))",
    "\\(NudgeDeliveries.watched(&watched, "w-1", event: "e-2", now: now))",
    "\\(NudgeDeliveries.watched(&watched, "w-2", event: "e-1", now: now))",
    NudgeDeliveries.bookable(watched, "w-1", event: "e-1") == nil ? "none" : "e-1",
    NudgeDeliveries.bookable(watched, "w-1", event: "e-2") == nil ? "none" : "e-2",
    NudgeDeliveries.take(&watched, "w-1", how: NudgeDelivery.phone, now: now)?.use ?? "none",
    NudgeDeliveries.waiting(watched, now: now).map(\\.id).joined(separator: ","),
])

// What the engine is told: the identity, used once it went another way,
// nothing for one this phone doesn't have.
func told(_ id: String, _ event: String) -> String {
    switch NudgeDeliveries.checked(watched, id, event: event) {
    case let identity as [String: String]: identity["merchantId"]!
    case let word as String: word
    default: "nil"
    }
}
line([told("w-1", "e-1"), told("w-1", "e-2"), told("w-2", "e-1"), told("w-9", "e-1")])

// Paid when I used it was taken, unless a late hand-off took it on another
// day than the visit: then when the nudge was posted.
let la = TimeZone(identifier: "America/Los_Angeles")!
let visit = Date(timeIntervalSince1970: 1_796_580_000) // 2026-12-06 10:00 in LA
var dated = [delivery("p-1", at: visit), delivery("p-2", at: visit), delivery("p-3", at: visit)]
_ = NudgeDeliveries.take(&dated, "p-1", how: NudgeDelivery.queued, now: visit.addingTimeInterval(3600))
_ = NudgeDeliveries.take(&dated, "p-2", how: NudgeDelivery.queued, now: visit.addingTimeInterval(day))
line(dated.map { "\\(Int(NudgeDeliveries.paid($0, zone: la).timeIntervalSince(visit)))" })

// Kept a week, or 30 days while one waits for an amount.
var old = [delivery("week", at: now.addingTimeInterval(-7 * day)), delivery("wait", at: now.addingTimeInterval(-20 * day)),
           delivery("gone", at: now.addingTimeInterval(-30 * day)), delivery("new", at: now)]
_ = NudgeDeliveries.take(&old, "wait", how: NudgeDelivery.queued, now: now)
_ = NudgeDeliveries.take(&old, "gone", how: NudgeDelivery.queued, now: now)
line(NudgeDeliveries.tidy(old, now: now).map(\\.id))
line(NudgeDeliveries.waiting(old, now: now).map(\\.id))

// A file from a later app with a use this one doesn't know still reads.
let later = #"{"id":"d","place":"p","query":"Kroger","merchantId":"kroger","cardId":"amex-gold","day":"2026-12-06","at":0,"use":"split"}"#
let read = try! JSONDecoder().decode(NudgeDelivery.self, from: Data(later.utf8))
line([read.use ?? "nil", "\\(read.waiting)", "\\(NudgeDeliveries.bookable([read], "d", event: "e") == nil)"])

// The stop's identity only when the engine gave both ids.
line([
    NudgeDeliveries.identity(["identity": ["merchantId": "kroger", "cardId": "amex-gold"]]).map { "\\($0.merchantId)/\\($0.cardId)" } ?? "none",
    NudgeDeliveries.identity(["identity": NSNull()]).map { "\\($0.merchantId)" } ?? "none",
    NudgeDeliveries.identity(["identity": ["merchantId": "", "cardId": "amex-gold"]]).map { "\\($0.merchantId)" } ?? "none",
])

// On the Watch: Amount only for the Here row with the nudge's card, while
// this Watch can record; anything else is the phone's.
func row(_ id: String, card: String?, token: String? = nil, expires: Int64? = nil, store: String? = nil) -> WatchRow {
    var row = WatchRow(id: id, label: id, cardId: card, name: card.map { "Name of \\($0)" }, rate: card == nil ? nil : "2%",
                       conditions: [], open: card == nil ? .phone : nil, reason: nil, expires: expires)
    row.token = token
    row.tokenGeneration = token == nil ? nil : 7
    row.store = store
    return row
}
let soon = Int64(now.addingTimeInterval(240).timeIntervalSince1970 * 1000)
func screen(here: WatchRow?) -> WatchScreen {
    let tables = WatchTables(day: "2026-12-06", state: .ready, abroad: false,
                             everyday: [row("category:other", card: "citi-double-cash", token: "t-other")],
                             kinds: [], here: here, bonuses: [])
    let snapshot = WatchSnapshot(format: 1, pairing: "pair-1", generation: 3, revision: 1, catalog: "fixture",
                                 generated: Int64(now.addingTimeInterval(-60).timeIntervalSince1970 * 1000),
                                 zone: zone.identifier, tables: tables)
    return WatchScreen(snapshot, now: now, zone: zone)
}
let here = screen(here: row("here", card: "amex-gold", token: "t-here", expires: soon, store: "kroger"))
let gold = NudgeUse.Asked(delivery: "d-1", cardId: "amex-gold", store: "kroger")
func route(_ r: NudgeUseRoute) -> String {
    switch r {
    case .amount(let key, let token, let delivery): "amount:\\(key.hasPrefix("here|")):\\(token):\\(delivery)"
    case .phone(let delivery): "phone:\\(delivery)"
    }
}
line([
    route(.of(gold, screen: here, recording: true, paired: true)),
    route(.of(NudgeUse.Asked(delivery: "d-2", cardId: "citi-double-cash"), screen: here, recording: true, paired: true)),
    route(.of(gold, screen: here, recording: false, paired: true)),
    route(.of(gold, screen: here, recording: true, paired: false)),
    route(.of(gold, screen: nil, recording: true, paired: true)),
    route(.of(gold, screen: screen(here: nil), recording: true, paired: true)),
    route(.of(gold, screen: screen(here: row("here", card: "amex-gold", expires: soon)), recording: true, paired: true)),
    // Here moved to another store with the same card, or its store can't be told.
    route(.of(NudgeUse.Asked(delivery: "d-1", cardId: "amex-gold", store: "costco"), screen: here, recording: true, paired: true)),
    route(.of(NudgeUse.Asked(delivery: "d-1", cardId: "amex-gold"), screen: here, recording: true, paired: true)),
    route(.of(gold, screen: screen(here: row("here", card: "amex-gold", token: "t-here", expires: soon)), recording: true, paired: true)),
])
line([
    NudgeUse.asked(["nudge": "p1", "delivery": "d-1", "card": "amex-gold", "store": "kroger"], category: NudgeUse.open,
                   action: NudgeUse.action)?.store ?? "nil",
    NudgeUse.asked(info, category: NudgeUse.open, action: NudgeUse.action)?.store ?? "nil",
])

// Amount opened from a nudge stays open for its token as any row's does,
// and the purchase carries the delivery.
let key = here.here!.key
line([
    "\\(here.shows(.record(key, token: "t-here", delivery: "d-1")))",
    "\\(here.shows(.record(key, token: "t-old", delivery: "d-1")))",
    "\\(WatchScreen.Route.record(key, token: "t-here", delivery: "d-1").isRecord)",
])
let record = here.here!.record!
let purchase = WatchPurchase.entered(pairing: "pair-1", token: record.token, generation: record.generation, cardId: record.cardId,
                                     event: "e-1", delivery: "d-1", cents: 1234, amount: .exact, now: now, zone: zone)!
let plain = WatchPurchase.entered(pairing: "pair-1", token: record.token, generation: record.generation, cardId: record.cardId,
                                  event: "e-2", cents: 1234, amount: .exact, now: now, zone: zone)!
line([purchase.delivery ?? "nil", "\\(purchase.valid)", plain.delivery ?? "nil"])

// Deliveries keep to their own file, out of backups; a later app's file is
// left as it is, and a damaged one starts over.
let file = NudgeDeliveryFile(url: URL(fileURLWithPath: CommandLine.arguments[2]).appending(path: "nudge-deliveries.json"))
func count(_ list: [NudgeDelivery]?) -> String { list.map { "\\($0.count)" } ?? "nil" }
var filed = [count(file.read(now: now)), "\\(file.write([delivery("f-1", at: now)]))", file.read(now: now)?.map(\\.id).joined() ?? "nil"]
filed.append("\\((try? file.url.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup ?? false)")
try! Data(#"{"format":2,"deliveries":[]}"#.utf8).write(to: file.url)
filed.append(count(file.read(now: now)))
try! Data("{".utf8).write(to: file.url)
filed.append(count(file.read(now: now)))
line(filed)
_ = file.write(old)
line(file.read(now: now)?.map(\\.id) ?? [])
line(file.read(now: now.addingTimeInterval(-day))?.map(\\.id) ?? [])

var review = [delivery("late", at: now.addingTimeInterval(-8 * day))]
_ = NudgeDeliveries.take(&review, "late", how: NudgeDelivery.queued, now: now)
var beforeRestart: Set<String> = []
_ = NudgeDeliveries.opened(review, "late", opening: &beforeRestart)!
_ = file.write(NudgeDeliveries.tidy(review, now: now))
review = file.read(now: now)!
let storedUse = review.first?.use ?? "missing"
var afterRestart: Set<String> = []
let recorded = NudgeDeliveries.opened(review, "late", opening: &afterRestart)!
let settled = NudgeDeliveries.settle(&review, "late")
review = NudgeDeliveries.tidy(review, now: now)
let undoneBack = NudgeDeliveries.requeue(&review, recorded, now: now)
let deadline = now.addingTimeInterval(22 * day)
var expiredReview = NudgeDeliveries.tidy(review, now: deadline)
let expired = NudgeDeliveries.requeue(&expiredReview, recorded, now: deadline)
line(["\\(storedUse)", "\\(settled)", "\\(undoneBack)", "\\(expired)", NudgeDeliveries.waiting(review, now: now).map(\\.id).joined()])

// The Watch keeps a hand-off until it's delivered, a week at most, out of
// backups, each once; a later app's file is left as it is.
let hand = NudgeHandoffs(file: URL(fileURLWithPath: CommandLine.arguments[2]).appending(path: "handoffs.json"))
let weekAgo = now.addingTimeInterval(-7 * day)
try! hand.add("h-1", now: weekAgo)
try! hand.add("h-2", now: weekAgo.addingTimeInterval(1))
try! hand.add("h-2", now: weekAgo.addingTimeInterval(1))
var handoff = [try! hand.owed(now: now).joined(separator: ",")]
handoff.append("\\((try? hand.file.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup ?? false)")
handoff.append(try! hand.owed(now: weekAgo).joined(separator: ","))
try! hand.remove("h-2", now: now)
handoff.append(try! hand.owed(now: now).joined(separator: ","))
try! Data(#"{"format":2,"entries":[]}"#.utf8).write(to: hand.file)
handoff.append((try? hand.owed(now: now)) == nil ? "newer-left" : "read")
line(handoff)
`

describe.skipIf(!swiftc)('a store nudge’s I used it', () => {
  test('goes where it can open an amount, is taken once, and books only at the store it named', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-forwarded-'))
    try {
      await writeFile(path.join(dir, 'main.swift'), HARNESS)
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'forwarded'),
          path.join(SWIFT, 'WatchShared/Snapshot.swift'),
          path.join(SWIFT, 'WatchShared/PurchaseMessage.swift'),
          path.join(SWIFT, 'WatchShared/NudgeUse.swift'),
          path.join(SWIFT, 'Watch/WatchScreen.swift'),
          path.join(SWIFT, 'Watch/NudgeUseRoute.swift'),
          path.join(SWIFT, 'Watch/NudgeHandoffs.swift'),
          path.join(SWIFT, 'earnrate/NudgeDeliveries.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      const lines = (
        await run(path.join(dir, 'forwarded'), [String(NOW), dir])
      ).stdout
        .trim()
        .split('\n')
      expect(lines).toEqual([
        // No Watch, or one with the app: the tap opens an amount where it's
        // made. A Watch without the app: it waits on the phone.
        'storeNudge.use|storeNudge.use|storeNudge.queue',
        'd-1/amex-gold|d-1/amex-gold|none|none|none|none|none',
        'd-1|none|empty-refused|none',
        [
          'kroger/amex-gold/2026-12-06',
          'none',
          'queued',
          'none',
          'none',
          'queued',
          'phone',
          'none',
          'none',
          'd-3,d-1',
          'true:true:false',
          'd-3',
        ].join('|'),
        'true|false|false|queued|o-1',
        'true|true|false|false|o-1',
        'true|true|false|false|e-1|none|none|w-2',
        'kroger|used|used|nil',
        '3600|0|0',
        'wait|new',
        'wait',
        'split|false|true',
        'kroger/amex-gold|none|none',
        [
          'amount:true:t-here:d-1',
          'phone:d-2',
          'phone:d-1',
          'phone:d-1',
          'phone:d-1',
          'phone:d-1',
          'phone:d-1',
          'phone:d-1',
          'phone:d-1',
          'phone:d-1',
        ].join('|'),
        'kroger|nil',
        'true|false|true',
        'd-1|true|nil',
        '0|true|f-1|true|nil|0',
        'wait|new',
        'wait|new',
        'queued|true|true|false|late',
        'h-2|true|h-2||newer-left',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 240_000)
})

describe('the notification’s actions', () => {
  const nudges = source('earnrate/StoreNudges.swift')

  test('I used it comes before Mute here, foreground only where it opens an amount, and only with Watch booking', () => {
    const register = body(nudges, 'private func registerCategory()')
    expect(register).toContain(
      'var categories = [UNNotificationCategory(identifier: Self.category, actions: [action], intentIdentifiers: [])]',
    )
    expect(register).toMatch(
      /if Self\.offersUse, let used = state\.useLabel \{[\s\S]+identifier: NudgeUse\.action, title: used, options: \[\.foreground\]\)[\s\S]+identifier: NudgeUse\.action, title: used, options: \[\]\)[\s\S]+NudgeUse\.open, actions: \[open, action\][\s\S]+NudgeUse\.queue, actions: \[queue, action\]/,
    )
    expect(nudges).toContain(
      'static var offersUse: Bool { PreviewFeatures.on(.nudgeUsed) }',
    )
  })

  test('a nudge gets I used it only for one store and card, kept before it is posted, within the one notice', () => {
    const decide = body(nudges, 'private func decide(')
    expect(decide).toMatch(
      /let identity = NudgeDeliveries\.identity\(stop\)\s*_ = await Notices\.ask\(\.nudge, still: still, submit: \{\s*guard still\(\) else \{ return false \}\s*let use = identity\.flatMap \{ self\.issue\(for: id,[^\n]+\}\s*guard await self\.post\(title: title, body: body, for: id, after: delay, use: use\) else \{ return false \}/,
    )
    expect(decide.match(/Notices\.ask/g)).toHaveLength(1)
    const issue = body(nudges, 'private func issue(for place: String')
    expect(issue).toMatch(
      /let kept = changeDeliveries \{[\s\S]+return kept == true \? delivery : nil/,
    )
    const change = body(nudges, 'private func changeDeliveries(')
    expect(change).toMatch(
      /guard var list = file\.read\(\) else \{ return nil \}[\s\S]+guard file\.write\(current\) else \{ return nil \}/,
    )
    const post = body(nudges, 'private func post(title: String')
    expect(post).toContain(
      'content.categoryIdentifier = use == nil ? Self.category : WatchSender.shared.nudgeUse()',
    )
    expect(post).toContain('info[NudgeUse.cardKey] = use.cardId')
    expect(post).toContain('info[NudgeUse.storeKey] = use.merchantId')
    expect(post, 'never the place’s name').not.toMatch(/query/)
  })

  test('only the action takes I used it: a body tap opens the store, never records', () => {
    const app = source('earnrate/Reminders.swift')
    expect(app).toContain(
      'let use = NudgeUse.asked(info, category: category, action: response.actionIdentifier)',
    )
    expect(app).toMatch(
      /\} else if let use \{\s*StoreNudges\.shared\.used\(use\.delivery, place: place, opens: category == NudgeUse\.open\)\s*\} else \{\s*AppModel\.shared\.go\(\.watched\(place\)\)/,
    )
    const used = body(
      nudges,
      'func used(_ id: String, place: String?, opens: Bool)',
    )
    expect(used).toMatch(/guard opens else \{/)
    // Waiting in Watch purchases until the sheet really opens.
    expect(used).toContain('how: NudgeDelivery.queued')
    expect(used).not.toContain('NudgeDelivery.phone')
    expect(used).not.toMatch(/record|ApplePayLog|book/)
    const watch = source('Watch/StoreNotification.swift')
    expect(watch).toContain(
      'if let asked, WatchReceiver.shared.recheck()?.nudgeUsedOff != true',
    )
    expect(watch).not.toMatch(/queue\(|record\(|transferUserInfo/)
  })

  test('Double Tap on the Watch never sends: Amount has no primary-action shortcut', () => {
    for (const file of ['Watch/AmountView.swift', 'Watch/WatchApp.swift'])
      expect(source(file)).not.toMatch(/handGestureShortcut|primaryAction/)
  })

  test('the phone keeps a Watch’s hand-off by its delivery, before any pairing check', () => {
    const sender = source('earnrate/WatchSender.swift')
    const received = body(
      sender,
      'nonisolated func session(_ session: WCSession, didReceiveUserInfo',
    )
    expect(received).toMatch(
      /^[^]*?if let used = WatchNudgeUsed\.decode\(userInfo\) \{\s*Self\.waitOnMain \{ StoreNudges\.shared\.used\(used\.delivery, place: nil, opens: false\) \}\s*return\s*\}\s*if let receipt = receivePurchase\(userInfo, from: session\)/,
    )
    expect(body(sender, 'func nudgeUse() -> String')).toMatch(
      /guard let session, session\.activationState == \.activated else \{ return NudgeUse\.open \}/,
    )
  })

  test('opens the first waiting amount once when Watch purchases are off', () => {
    const show = body(
      source('earnrate/AppModel.swift'),
      'func showWaitingUse()',
    )
    expect(show).toMatch(
      /else if PreviewFeatures\.on\(\.nudgeUsed\) \{\s*go\(\.used\(first\.id, fromReview: true\)\)\s*\}/,
    )
  })

  test('I used it that waits on the phone is counted and opens Watch purchases once', () => {
    const used = body(
      nudges,
      'func used(_ id: String, place: String?, opens: Bool)',
    )
    expect(used).toMatch(
      /guard opens else \{\s*if taken \{ AppModel\.shared\.useWaits\(\) \}[\s\S]*?if change == nil, !held\.contains\(id\) \{ held\.append\(id\) \}\s*return\s*\}/,
    )
    // Held hand-offs go again at the first unlock and each foreground.
    expect(
      body(source('earnrate/AppModel.swift'), 'func showWaitingUse()'),
    ).toMatch(
      /^func showWaitingUse\(\) \{\s*StoreNudges\.shared\.retryHeld\(\)/,
    )
    expect(source('earnrate/WatchSender.swift')).toMatch(
      /protectedDataDidBecomeAvailableNotification[\s\S]{0,200}StoreNudges\.shared\.retryHeld\(\)/,
    )
    const model = source('earnrate/AppModel.swift')
    expect(body(model, 'func showWaitingUse()')).toMatch(
      /guard UserDefaults\.standard\.bool\(forKey: Self\.useWaitsKey\) else \{ return \}\s*UserDefaults\.standard\.removeObject\(forKey: Self\.useWaitsKey\)[\s\S]+let waiting = NudgeDeliveries\.waiting\(StoreNudges\.shared\.deliveries\)\s*guard let first = waiting\.first else \{ return \}\s*if WatchBooking\.shown \{\s*go\(\.watchPurchases\)\s*\} else if PreviewFeatures\.on\(\.nudgeUsed\)/,
    )
    expect(source('earnrate/EarnrateApp.swift')).toMatch(
      /if scenePhase == \.active \{[\s\S]{0,300}model\.showWaitingUse\(\)/,
    )
    const settings = source('earnrate/WalletSettingsSheet.swift')
    expect(settings).toContain(
      'watchWaiting = waiting.count + NudgeDeliveries.waiting(StoreNudges.shared.deliveries).count',
    )
    expect(settings).toMatch(
      /guard model\.openWatchPurchases else \{ return \}\s*model\.openWatchPurchases = false\s*guard WatchBooking\.shown else \{ return \}[\s\S]+?path = \[\.watchPurchases\]/,
    )
  })

  test('a Watch purchase from I used it is checked against the nudge the phone kept', () => {
    const booking = source('earnrate/WatchBooking.swift')
    expect(booking).toContain(
      'let delivery = used.flatMap { StoreNudges.shared.bookable($0, event: entry.event) }',
    )
    expect(booking).toContain('"delivery": delivery ?? NSNull(),')
    // Taken under the writer once checked; unsaved, tried again.
    expect(body(booking, 'private func check(')).toMatch(
      /"seen": seen,\s*\]\)[\s\S]*?if let used, delivery is \[String: String\] \{\s*switch StoreNudges\.shared\.watchTook\(used, event: entry\.event\) \{\s*case true\?: break\s*case false\?: throw NotBooked\.review\(NudgeDeliveries\.used\)\s*case nil: throw CocoaError\(\.fileWriteUnknown\)\s*\}\s*\}\s*switch result\["outcome"\]/,
    )
  })

  test('an answer opened by I used it records only the card the nudge named, once, dated when it was tapped', () => {
    const screen = source('earnrate/AnswerScreen.swift')
    const open = body(
      screen,
      'private func openUsed(_ answer: Answer, key: Key)',
    )
    expect(open).toMatch(
      /guard let use, !usedOpened else \{ return \}\s*usedOpened = true\s*guard let ask = answer\.record, !pairing, ask\.cards\.contains\(use\.cardId\) else \{\s*leaveWaiting\(use\)\s*return\s*\}/,
    )
    // An answer that can't record the card leaves it waiting, and Watch
    // purchases opens at the next foreground rather than over this answer.
    expect(open).toMatch(
      /target = RecordTarget\(cardId: row\.card\.id[^\n]+\n\s*\} else \{\s*leaveWaiting\(use\)\s*return\s*\}/,
    )
    expect(
      body(screen, 'private func leaveWaiting(_ use: NudgeRecord)'),
    ).toMatch(
      /NudgeRecord\) \{\s*if !use\.fromReview \{ model\.useWaits\(now: false\) \}\s*\}$/,
    )
    expect(source('earnrate/WatchPurchasesView.swift')).toContain(
      'Button("Enter amount") { model.go(.used(delivery.id, fromReview: true)) }',
    )
    expect(source('earnrate/StoreNudges.swift')).toContain(
      'AppModel.shared.go(.used(id))',
    )
    expect(body(source('earnrate/AppModel.swift'), 'func useWaits(')).toMatch(
      /UserDefaults\.standard\.set\(true, forKey: Self\.useWaitsKey\)\s*if now, UIApplication\.shared\.applicationState == \.active \{ showWaitingUse\(\) \}/,
    )
    expect(open).toMatch(
      /guard let queued = StoreNudges\.shared\.opened\(use\.delivery\) else \{ return \}\s*unrecorded = queued\s*recording = Recording\(/,
    )
    expect(screen).toMatch(
      /\{ kept in[^}]*if kept, let delivery = booking\.delivery \{\s*unrecorded = nil\s*StoreNudges\.shared\.settle\(delivery\.id\)\s*\}\s*\} undone: \{\s*unrecorded = nil\s*if let delivery = booking\.delivery \{ StoreNudges\.shared\.requeue\(delivery\) \}/,
    )
  })

  test('a record sheet closed with nothing recorded puts its nudge back in Watch purchases', () => {
    const screen = source('earnrate/AnswerScreen.swift')
    // Swiped down, Cancel, or closed with its screen (Watch purchases opening).
    expect(screen).toMatch(
      /\.sheet\(item: \$recording, onDismiss: \{\s*releaseUsed\(\)/,
    )
    expect(screen).toMatch(
      /StoreNudges\.shared\.requeue\(delivery\) \}\s*\}\s*\/\/[^\n]*\n\s*\.onDisappear \{ releaseUsed\(\) \}/,
    )
    expect(body(screen, 'private func releaseUsed()')).toMatch(
      /guard let delivery = unrecorded else \{ return \}\s*unrecorded = nil\s*StoreNudges\.shared\.requeue\(delivery\)/,
    )
    expect(source('earnrate/AppModel.swift')).toContain(
      'let use = NudgeRecord(delivery: delivery.id, cardId: delivery.cardId, paid: NudgeDeliveries.paid(delivery),\n                              fromReview: fromReview)',
    )
    const sheet = source('earnrate/AnswerOptions.swift')
    expect(sheet).toContain('let date = purchaseDate ?? paid ?? .now')
    // A day that isn't today shows beside the store.
    expect(body(sheet, 'private var storeLine: String')).toMatch(
      /guard let paid, !Calendar\.current\.isDateInToday\(paid\) else \{ return store \}\s*return "\\\(store\) · \\\(paid\.formatted\(\.dateTime\.month\(\.abbreviated\)\.day\(\)\)\)"/,
    )
    expect(sheet).toContain('Text(storeLine)')
  })
})
