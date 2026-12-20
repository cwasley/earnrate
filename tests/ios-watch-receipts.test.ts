import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { useCatalog, watchPurchase } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'
import { buildWatchApps, swiftc } from './ios-watch-swift.ts'

const NOW = Date.parse('2026-12-06T18:00:00Z')

// The Watch's outbox and the phone's inbox, passing purchases, cancels and
// receipts through a fake transport that can drop, repeat or hold each one.
const PARTS = `import Foundation
import UIKit
import WatchConnectivity

func line(_ name: String, _ steps: [String]) { print(([name] + steps).joined(separator: "|")) }
func at(_ seconds: Double) -> Date { Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000 + seconds) }
let day: TimeInterval = 24 * 60 * 60

func purchase(_ event: String, at instant: Date = at(0), pairing: String = "pair-1", delivery: String? = nil,
              cents: Int = 1234, format: Int = WatchPurchase.format) -> WatchPurchase {
    WatchPurchase(format: format, pairing: pairing, generation: 3, event: event, delivery: delivery, token: "tok-kind:gas",
                  cardId: "chase-sapphire-preferred", instant: Int64(instant.timeIntervalSince1970 * 1000),
                  day: "2026-12-06", zone: "America/Los_Angeles", cents: cents, amount: .exact)
}

let outbox = PurchaseOutbox(file: root.appending(path: "parts/watch/outbox.json"))
let inboxDir = root.appending(path: "parts/phone")
let inbox = WatchInbox(file: inboxDir.appending(path: WatchInbox.fileName))
func state(_ event: String) -> String {
    guard let entry = (try? outbox.entries())?.first(where: { $0.event == event }) else { return "missing" }
    return entry.state.rawValue + (entry.purchase == nil ? "" : "+amount") + (entry.canceling == nil ? "" : "+canceling")
}
func send(_ now: Date, outstanding: Set<String> = []) -> [[String: Any]] {
    ((try? outbox.due(outstanding: outstanding, now: now)) ?? []).map { $0.message }
}
func take(_ message: [String: Any], retired: [String] = [], now: Date = at(1)) -> String {
    do {
        guard let receipt = try inbox.take(message, retired: retired, now: now) else { return "none" }
        return "\\(receipt.state.rawValue)@\\(receipt.step)"
    } catch {
        return "\\(error)"
    }
}
func answer(_ message: [String: Any], now: Date = at(1)) -> WatchReceipt? { try? inbox.take(message, retired: [], now: now) }
func apply(_ receipt: WatchReceipt?) -> String {
    guard let receipt else { return "no-receipt" }
    return (try? outbox.apply(receipt)) == true ? "applied" : "ignored"
}

// Persisted before Queued, once per event.
var steps = ["\\(try outbox.queue(purchase("e1"), now: at(0)))", "\\(FileManager.default.fileExists(atPath: outbox.file.path))"]
steps += ["\\(try outbox.queue(purchase("e1"), now: at(0)))", "\\(try outbox.entries().count)", state("e1")]
steps += [(try? outbox.queue(purchase("bad", cents: 0))) == nil ? "invalid" : "queued"]
line("queue", steps)

// Sent once; not again while in the session's queue or within a minute of
// being handed over, when the next try is due; then again under the same id.
let first = send(at(1))
steps = ["\\(first.count)", "\\(try outbox.next(outstanding: []) == at(61))", "\\(try outbox.next(outstanding: ["purchase:e1"]) == nil)"]
steps += ["\\(send(at(2), outstanding: ["purchase:e1"]).count)", "\\(send(at(30)).count)"]
let again = send(at(62))
steps += ["\\(again.count)", WatchMessages.event(again[0]) ?? "none", "\\((again[0]["purchase"] as? Data) == (first[0]["purchase"] as? Data))"]
line("retry", steps)

// The phone can't write or read its inbox: no receipt, and the Watch keeps
// sending.
try FileManager.default.createDirectory(at: inboxDir.deletingLastPathComponent(), withIntermediateDirectories: true)
try Data("x".utf8).write(to: inboxDir)
steps = [take(first[0])]
try FileManager.default.removeItem(at: inboxDir)
steps += [take(first[0])]
try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: inbox.file.path)
steps += [take(first[0])]
try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inbox.file.path)
steps += [state("e1"), "\\(send(at(124)).count)"]
line("failing", steps)

// A receipt lost after the phone wrote it: the repeat gets the same one, and
// nothing is taken twice.
let lost = answer(again[0])
let repeated = answer(send(at(186))[0])
steps = [lost.map { "\\($0.state.rawValue)@\\($0.step)" } ?? "none", "\\(repeated == lost)", "\\(try inbox.entries().count)"]
steps += [apply(repeated), state("e1"), apply(repeated), "\\(send(at(400)).count)"]
line("receipt", steps)

// Outcomes are applied in order; a late one is ignored.
let review = try inbox.resolve("e1", to: .review, now: at(500))
steps = [review.map { "\\($0.state.rawValue)@\\($0.step)" } ?? "none", apply(review), state("e1"), apply(lost)]
// Held again for another reason: the reason changes, and its Watch has nothing new.
let again2 = try inbox.resolve("e1", to: .review, reason: "period", now: at(550))
let held = try inbox.entries().first { $0.event == "e1" }
steps += ["\\(again2 == nil)", "\\(held?.review ?? "none")@\\(held?.step ?? 0)"]
line("outcome", steps)

// A cancel the phone answers: canceled stays canceled on both sides.
steps = [try outbox.cancel("e1", now: at(600))?.rawValue ?? "none", state("e1")]
let cancels = send(at(601))
steps += ["\\(cancels.count)", WatchMessages.event(cancels[0]) ?? "none"]
let canceled = answer(cancels[0])
steps += [canceled.map { "\\($0.state.rawValue)@\\($0.step)" } ?? "none", apply(canceled), state("e1"), "\\(send(at(700)).count)"]
steps += ["\\(try inbox.resolve("e1", to: .recorded) == nil)", apply(WatchReceipt(pairing: "pair-1", event: "e1", step: 9, state: .recorded)), state("e1")]
steps += [take(again[0])]
line("cancel", steps)

// Canceled before it was ever handed over: nothing goes to the phone.
try outbox.queue(purchase("e2"), now: at(800))
steps = [try outbox.cancel("e2", now: at(801))?.rawValue ?? "none", state("e2"), "\\(send(at(802)).count)"]
line("unsent", steps)

// A cancel that reaches the phone before its purchase.
steps = [take(WatchPurchaseCancel(pairing: "pair-1", event: "e3").userInfo!), take(purchase("e3").userInfo!)]
line("tombstone", steps)

// A delivery id is used once; retired pairings, late and future purchases,
// and ones the phone can't read are refused; a newer one waits.
steps = [take(purchase("e4", delivery: "d1").userInfo!), take(purchase("e5", delivery: "d1").userInfo!)]
steps += [take(purchase("e6", pairing: "old").userInfo!, retired: ["old"])]
steps += [take(purchase("e7", at: at(-31 * day)).userInfo!), take(purchase("e8", at: at(600)).userInfo!)]
steps += [take(["purchase": Data(#"{"format":1,"pairing":"pair-1","event":"e9","cents":-5}"#.utf8)])]
steps += [take(["purchase": Data(#"{"cents":5}"#.utf8)]), take(purchase("e10", format: 2).userInfo!)]
steps += [take(["purchase": Data(#"{"format":2,"pairing":"pair-1","event":"e11"}"#.utf8)])]
steps += ["\\(try inbox.seen().contains("d1"))"]
line("refused", steps)

// Unanswered for seven days on the Watch: expired, never sent again.
try outbox.queue(purchase("e12", at: at(-8 * day)), now: at(-8 * day))
steps = ["\\(send(at(900)).count)", state("e12"), "\\(send(at(1000)).count)"]
line("expired", steps)

// A cancel the phone never answers: sent again for seven days, then
// unconfirmed without its amount, and forgotten 30 days after that.
try outbox.queue(purchase("e14", at: at(3000)), now: at(3000))
steps = ["\\(send(at(3001)).count)", try outbox.cancel("e14", now: at(3002))?.rawValue ?? "none", "\\(send(at(3003)).count)"]
steps += ["\\(send(at(3000 + 6 * day)).count)", "\\(send(at(3001 + 7 * day)).count)", state("e14")]
steps += ["\\(send(at(3003 + 7 * day)).count)", state("e14"), "\\(send(at(3000 + 8 * day)).count)"]
_ = send(at(3004 + 37 * day))
steps += [state("e14")]
line("unconfirmed", steps)

// Pending on the phone past 30 days: expired with its details dropped, and
// forgotten 30 days after that.
let pending = take(purchase("e13").userInfo!, now: at(2))
let pruned = try inbox.prune(for: "pair-1", now: at(31 * day))
steps = [pending, pruned.filter { $0.event == "e13" }.map { "\\($0.event):\\($0.state.rawValue)@\\($0.step)" }.joined(separator: ","),
         "\\(try inbox.entries().first { $0.event == "e13" }?.purchase == nil)"]
_ = try inbox.prune(for: "pair-1", now: at(62 * day))
steps += ["\\(try inbox.entries().contains { $0.event == "e13" })"]
try inbox.delivered(pruned.first { $0.event == "e13" }!)
_ = try inbox.prune(for: "pair-1", now: at(62 * day))
steps += ["\\(try inbox.entries().contains { $0.event == "e13" })"]
line("prune", steps)

// Two Watches: expired while Watch B is active, Watch A's receipt waits for
// Watch A, once; one for a pairing B retired goes to no one.
func expiries(_ pairing: String, retired: [String] = [], _ seconds: Double) throws -> String {
    try inbox.prune(for: pairing, retired: retired, now: at(seconds)).map { "\\($0.event):\\($0.state.rawValue)" }.joined(separator: ",")
}
for (event, pairing) in [("e15", "pair-a"), ("e16", "pair-b"), ("e17", "old-b")] {
    _ = take(purchase(event, at: at(63 * day), pairing: pairing).userInfo!, now: at(63 * day))
}
func deliver(_ event: String) throws {
    try inbox.delivered(try inbox.entries().first { $0.event == event }!.receipt)
}
steps = [try expiries("pair-b", retired: ["old-b"], 94 * day), try expiries("pair-b", retired: ["old-b"], 94 * day + 1)]
try deliver("e16")
steps += [try expiries("pair-b", retired: ["old-b"], 94 * day + 2)]
steps += [try expiries("pair-a", 94 * day + 3), try expiries("pair-a", 94 * day + 4)]
try deliver("e15")
steps += [try expiries("pair-a", 94 * day + 5), try expiries("old-b", 94 * day + 6)]
line("two-watches", steps)

func entry(_ event: String) throws -> String {
    guard let found = try inbox.entries().first(where: { $0.event == event }) else { return "missing" }
    return [found.state.rawValue, found.review ?? "-", "\\(found.purchase != nil)"].joined(separator: ":")
}

// A claim left by another launch (killed mid-booking) holds nothing back;
// this launch's own holds a cancel and expiry until it's released.
for event in ["e21", "e22"] { _ = take(purchase(event, at: at(201 * day)).userInfo!, now: at(201 * day)) }
let crashed = WatchInbox(file: inbox.file, launch: "crashed")
steps = ["\\(try crashed.claim("e21"))", take(WatchPurchaseCancel(pairing: "pair-1", event: "e21").userInfo!, now: at(201 * day))]
steps += ["\\(try inbox.claim("e22"))", take(WatchPurchaseCancel(pairing: "pair-1", event: "e22").userInfo!, now: at(201 * day))]
_ = try inbox.prune(for: "pair-1", now: at(232 * day))
steps += [try entry("e22")]
try inbox.release("e22")
_ = try inbox.prune(for: "pair-1", now: at(232 * day))
steps += [try entry("e22")]
line("claims", steps)

// Past 30 days, one with a row in Spending's log stays; with the log
// unreadable, nothing expires.
for event in ["e23", "e24"] { _ = take(purchase(event, at: at(233 * day)).userInfo!, now: at(233 * day)) }
_ = try inbox.resolve("e23", to: .review, now: at(233 * day))
_ = try inbox.prune(for: "pair-1", logged: nil, now: at(264 * day))
steps = [try entry("e23"), try entry("e24")]
_ = try inbox.prune(for: "pair-1", logged: ["e23"], now: at(264 * day))
steps += [try entry("e23"), try entry("e24")]
line("logged", steps)

// A purchase the phone had from a pairing its Watch retired waits for
// review: not booked, and not expired for 90 days, even once that pairing
// leaves the list; then it expires.
func retired(_ event: String) throws -> String {
    try entry(event) + ":\\(try inbox.entries().first { $0.event == event }?.retired == true)"
}
_ = take(purchase("e25", at: at(300 * day), pairing: "old-c").userInfo!, now: at(300 * day))
_ = try inbox.prune(for: "pair-b", retired: ["old-c"], now: at(300 * day))
steps = [try retired("e25")]
_ = try inbox.prune(for: "pair-b", now: at(389 * day))
steps += [try retired("e25")]
_ = try inbox.prune(for: "pair-b", now: at(391 * day))
steps += [try retired("e25")]
line("retired", steps)

// Files this app can't read are never written over.
for (name, file) in [("inbox", inbox.file), ("outbox", outbox.file)] {
    let saved = try Data(contentsOf: file)
    var steps: [String] = []
    for bad in [#"{"format":2,"entries":[]}"#, "{"] {
        try Data(bad.utf8).write(to: file)
        if name == "inbox" {
            steps += [take(purchase("e20").userInfo!)]
        } else {
            steps += [(try? outbox.queue(purchase("e20"))) == nil ? "refused" : "queued", "\\(send(at(2000)).count)"]
        }
        steps += ["\\(try Data(contentsOf: file) == Data(bad.utf8))"]
    }
    try saved.write(to: file)
    line(name, steps)
}

print(String(decoding: purchase("e1").userInfo!["purchase"] as! Data, as: UTF8.self))
`

// The same, through WatchSender and WatchReceiver on a fake WCSession: the
// Watch app queues, the phone app writes and answers, the Watch applies.
const APPS = `import Foundation
import UIKit
import WatchConnectivity
import WidgetKit

func settle() async { try? await Task.sleep(for: .milliseconds(30)) }
func line(_ name: String, _ steps: [String]) { print(([name] + steps).joined(separator: "|")) }

outboxWait = 0.5
let phone = WCSession()
phone.activationState = .activated
phone.watchDirectoryURL = root.appending(path: "phone-a")
let watch = WCSession()
watch.activationState = .activated
let outbox = PurchaseOutbox.shared()!
let inbox = WatchInbox.shared()!
func state() -> String { (try? outbox.entries().first?.state.rawValue) ?? "missing" }

WCSession.default = watch
let receiver = WatchReceiver.shared
let now = Int64(Date.now.timeIntervalSince1970 * 1000)
let purchase = WatchPurchase(format: 1, pairing: "pair-1", generation: 1, event: "w1", delivery: nil, token: "tok",
                             cardId: "chase-sapphire-preferred", instant: now, day: "2026-12-06",
                             zone: "America/Los_Angeles", cents: 1234, amount: .exact)
var steps = ["\\(receiver.queue(purchase))", state(), "\\(watch.outstandingUserInfoTransfers.count)"]
receiver.flush()
steps += ["\\(watch.outstandingUserInfoTransfers.count)"]

// Before the phone's first unlock its inbox can't be read: no receipt.
let sender = WatchSender.shared
let sent = watch.deliver()!

// Without the Watch's folder, or with its link unreadable, the phone can't
// tell a retired pairing: no receipt, nothing written.
phone.watchDirectoryURL = nil
sender.session(phone, didReceiveUserInfo: sent)
var unknown = ["\\(phone.outstandingUserInfoTransfers.count)", "\\(FileManager.default.fileExists(atPath: inbox.file.path))"]
phone.watchDirectoryURL = root.appending(path: "phone-a")
let linkFile = root.appending(path: "phone-a/" + WatchLink.fileName)
try WatchLink().save(linkFile)
try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: linkFile.path)
sender.session(phone, didReceiveUserInfo: sent)
unknown += ["\\(phone.outstandingUserInfoTransfers.count)", "\\(FileManager.default.fileExists(atPath: inbox.file.path))"]
try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: linkFile.path)
line("no-link", unknown)
try FileManager.default.createDirectory(at: inbox.file.deletingLastPathComponent(), withIntermediateDirectories: true)
try Data(#"{"format":1,"entries":[]}"#.utf8).write(to: inbox.file)
try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: inbox.file.path)
sender.session(phone, didReceiveUserInfo: sent)
steps += ["\\(phone.outstandingUserInfoTransfers.count)", state()]
try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: inbox.file.path)
line("locked", steps)

// Sent again a minute later without an answer, then written and answered,
// once however often it comes.
let resend = try outbox.due(outstanding: [], now: Date.now.addingTimeInterval(61))
steps = ["\\(resend.count)"]
sender.session(phone, didReceiveUserInfo: resend[0].message)
steps += ["\\(phone.outstandingUserInfoTransfers.count)", "\\(try inbox.entries().count)"]
sender.session(phone, didReceiveUserInfo: resend[0].message)
steps += ["\\(phone.outstandingUserInfoTransfers.count)", "\\(try inbox.entries().count)"]
receiver.session(watch, didReceiveUserInfo: phone.deliver()!)
receiver.session(watch, didReceiveUserInfo: phone.deliver()!)
steps += [state(), "\\(try outbox.entries().first?.purchase == nil)"]
line("answered", steps)

watch.isReachable = true
let quick = WatchPurchase(format: 1, pairing: "pair-1", generation: 1, event: "quick", delivery: nil, token: "tok",
                          cardId: purchase.cardId, instant: now, day: purchase.day, zone: purchase.zone, cents: 1200, amount: .exact)
watch.messageReply = { message in
    var reply: [String: Any] = [:]
    sender.session(phone, didReceiveMessage: message, replyHandler: { reply = $0 })
    return reply
}
let queuedQuick = receiver.queue(quick)
let quickState = try outbox.entries().first { $0.event == "quick" }?.state.rawValue ?? "missing"
let backgroundCount = watch.outstandingUserInfoTransfers.count
sender.session(phone, didReceiveUserInfo: quick.userInfo!)
let inboxCount = try inbox.entries().filter { $0.event == "quick" }.count
let duplicateReply = phone.deliver()?[WatchReceipt.key] as? Data
let duplicateReceipt = duplicateReply.flatMap { try? WatchReceipt.decode($0) }
line("fast", ["\\(queuedQuick)", quickState, "\\(backgroundCount)", "\\(inboxCount)", duplicateReceipt?.event ?? "none"])
let fallback = WatchPurchase(format: 1, pairing: "pair-1", generation: 1, event: "fallback", delivery: nil, token: "tok",
                             cardId: purchase.cardId, instant: now, day: purchase.day, zone: purchase.zone, cents: 1200, amount: .exact)
watch.messageReply = { _ in throw CocoaError(.fileWriteUnknown) }
_ = receiver.queue(fallback)
line("fallback", ["\\(watch.outstandingUserInfoTransfers.count)", WatchMessages.event(watch.deliver() ?? [:]) ?? "none"])
_ = try outbox.apply(WatchReceipt(pairing: fallback.pairing, event: fallback.event, step: 1, state: .pending))
watch.isReachable = false


// No receipt back: a transfer that finished, one that failed within its
// wait, and one lost before a snapshot came. None goes again at once; each
// goes once its wait is up, and nothing more once the phone answers.
func waiting() -> Int { watch.outstandingUserInfoTransfers.count }
func waited(_ count: Int) async -> Int {
    var tries = 0
    while waiting() != count, tries < 150 {
        tries += 1
        try? await Task.sleep(for: .milliseconds(20))
    }
    try? await Task.sleep(for: .milliseconds(50))
    return waiting()
}
let second = WatchPurchase(format: 1, pairing: "pair-1", generation: 1, event: "w2", delivery: nil, token: "tok",
                           cardId: "chase-sapphire-preferred", instant: now, day: "2026-12-06",
                           zone: "America/Los_Angeles", cents: 500, amount: .exact)
steps = ["\\(receiver.queue(second))", "\\(waiting())"]
receiver.session(watch, didFinish: WCSessionUserInfoTransfer(watch.deliver()!), error: nil)
steps += ["\\(waiting())", "\\(await waited(1))"]
receiver.session(watch, didFinish: WCSessionUserInfoTransfer(watch.deliver()!), error: NSError(domain: "WCErrorDomain", code: 7014))
steps += ["\\(waiting())", "\\(await waited(1))"]
_ = watch.deliver()
receiver.session(watch, didReceiveApplicationContext: [:])
steps += ["\\(waiting())", "\\(await waited(1))"]
sender.session(phone, didReceiveUserInfo: watch.deliver()!)
receiver.session(watch, didReceiveUserInfo: phone.deliver()!)
try? await Task.sleep(for: .milliseconds(800))
steps += [(try? outbox.entries().first { $0.event == "w2" }?.state.rawValue) ?? "missing", "\\(waiting())"]
line("unanswered", steps)

// An outcome goes to its Watch until a transfer of it finishes: one still
// queued isn't queued twice, and a failed one goes again.
WCSession.default = phone
sender.session(phone, didReceiveApplicationContext: WatchRequest(pairing: "pair-1").message)
await settle()
func receipts() -> Int { phone.outstandingUserInfoTransfers.filter { WatchSender.receipt($0.userInfo) != nil }.count }
_ = try inbox.resolve("w1", to: .recorded)
sender.sendOwed()
steps = ["\\(receipts())"]
sender.sendOwed()
steps += ["\\(receipts())"]
sender.session(phone, didFinish: WCSessionUserInfoTransfer(phone.deliver()!), error: NSError(domain: "WCErrorDomain", code: 7014))
sender.sendOwed()
steps += ["\\(receipts())"]
let delivered = phone.deliver()!
receiver.session(watch, didReceiveUserInfo: delivered)
sender.session(phone, didFinish: WCSessionUserInfoTransfer(delivered), error: nil)
sender.sendOwed()
steps += ["\\(receipts())", state()]
WCSession.default = watch
line("owed", steps)

// A clear from the phone ends the pairing before anything else goes: its
// unsent purchase and the retry go with it; another pairing's stay.
receiver.ask()
let paired = WatchPairing.shared()!.current!
watch.activationState = .notActivated
let third = WatchPurchase(format: 1, pairing: paired, generation: 1, event: "w3", delivery: nil, token: "tok",
                          cardId: "chase-sapphire-preferred", instant: now, day: "2026-12-06",
                          zone: "America/Los_Angeles", cents: 700, amount: .exact)
steps = ["\\(receiver.queue(third))", "\\(waiting())"]
watch.activationState = .activated
let clear = WatchSnapshot(format: 1, pairing: paired, generation: 1, revision: 1, catalog: "",
                          generated: now, zone: TimeZone.current.identifier, tables: nil)
receiver.session(watch, didReceiveApplicationContext: [WatchSnapshot.key: try JSONEncoder().encode(clear)])
await receiver.settle()
try? await Task.sleep(for: .milliseconds(700))
steps += ["\\(waiting())", "\\(try outbox.entries().contains { $0.event == "w3" })"]
steps += ["\\(WatchPairing.shared()!.current == nil)", "\\(try outbox.entries().contains { $0.event == "w1" })"]
line("cleared", steps)
`

test.skipIf(!swiftc)(
  'a Watch purchase is written on both sides before it is acknowledged, sent again until answered, and taken once',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-receipts-'))
    try {
      const parts = await buildWatchApps(path.join(dir, 'parts'), PARTS)
      const lines = execFileSync(parts, [dir, String(NOW)], {
        encoding: 'utf8',
      })
        .trim()
        .split('\n')
      expect(lines.slice(0, -1)).toEqual([
        'queue|queued|true|queued|1|queued+amount|invalid',
        'retry|1|true|true|0|0|1|purchase:e1|true',
        'failing|unreadable|pending@1|locked|queued+amount|1',
        'receipt|pending@1|true|1|applied|pending|ignored|0',
        'outcome|review@2|applied|review|ignored|true|period@2',
        'cancel|review|review+canceling|1|cancel:e1|canceled@3|applied|canceled|0|true|ignored|canceled|canceled@3',
        'unsent|canceled|canceled|0',
        'tombstone|canceled@1|canceled@1',
        'refused|pending@1|rejected@1|rejected@1|rejected@1|rejected@1|rejected@1|none|none|none|true',
        'expired|0|expired+amount|0',
        'unconfirmed|1|queued|1|2|0|expired+amount+canceling|0|unconfirmed|0|missing',
        'prune|pending@1|e13:expired@2|true|true|false',
        'two-watches|e16:expired|e16:expired||e15:expired|e15:expired||',
        'claims|true|canceled@2|true|none|pending:-:true|expired:-:false',
        'logged|review:-:true|pending:-:true|review:-:true|expired:-:false',
        'retired|review:retired:true:true|review:retired:true:true|expired:retired:false:true',
        'inbox|newer|true|unreadable|true',
        'outbox|refused|0|true|refused|0|true',
      ])

      // The engine reads a purchase as the Watch encodes it.
      const event = JSON.parse(lines.at(-1) ?? '') as Record<string, unknown>
      expect(Object.keys(event).sort()).toEqual([
        'amount',
        'cardId',
        'cents',
        'day',
        'event',
        'format',
        'generation',
        'instant',
        'pairing',
        'token',
        'zone',
      ])
      useCatalog(await loadCatalog())
      expect(
        watchPurchase({
          event,
          token: null,
          session: { pairing: 'pair-1', generation: 3 },
          now: NOW,
          today: '2026-12-06',
        }),
      ).toMatchObject({ outcome: 'review', reason: 'stale', cents: 1234 })

      const apps = await buildWatchApps(path.join(dir, 'apps'), APPS)
      expect(
        execFileSync(apps, [dir], { encoding: 'utf8' }).trim().split('\n'),
      ).toEqual([
        'no-link|0|false|0|false',
        'locked|true|queued|1|1|0|queued',
        'answered|1|1|1|2|1|pending|true',
        'fast|true|pending|0|1|quick',
        'fallback|1|purchase:fallback',
        'unanswered|true|1|0|1|0|1|0|1|pending|0',
        'owed|1|1|1|0|recorded',
        'cleared|true|0|0|false|true|true',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  240_000,
)

const PAUSED = `import Foundation
import WatchConnectivity

let watch = WCSession.default
watch.activationState = .activated
let receiver = WatchReceiver.shared
receiver.ask()
let pairing = WatchPairing.shared()!.current!
let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[2]))
let tables = try JSONDecoder().decode(WatchTables.self, from: data)
let now = Int64(Date.now.timeIntervalSince1970 * 1000)
let zone = "America/Los_Angeles"
let snapshot = WatchSnapshot(format: 1, pairing: pairing, generation: 1, revision: 1, catalog: "fixture",
                             generated: now, zone: zone, tables: tables, recording: false)
receiver.session(watch, didReceiveApplicationContext: [WatchSnapshot.key: try JSONEncoder().encode(snapshot)])
await receiver.settle()
guard case .screen(let screen) = receiver.status, !screen.recording else { fatalError("expected a paused snapshot") }

let purchase = WatchPurchase(format: 1, pairing: pairing, generation: 1, event: "paused", delivery: nil, token: "tok",
                             cardId: "chase-sapphire-preferred", instant: now, day: "2026-12-06",
                             zone: zone, cents: 1234, amount: .exact)
let queued = receiver.queue(purchase)
let count = try PurchaseOutbox.shared()!.entries().count
print("\\(queued)|\\(count)")
`

test.skipIf(!swiftc)(
  'a paused phone blocks the Watch outbox unless Debug fixtures enable recording',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-paused-'))
    try {
      const apps = await buildWatchApps(dir, PAUSED, true)
      const fixture = path.join(ROOT, 'tests/fixtures/watch/nine.json')
      const queue = (name: string, flags: string[] = []) =>
        execFileSync(apps, [path.join(dir, name), fixture, ...flags], {
          encoding: 'utf8',
        }).trim()
      expect(queue('paused')).toBe('false|0')
      expect(queue('debug', ['-EarnrateWatchBooking', 'YES'])).toBe('true|1')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  240_000,
)
