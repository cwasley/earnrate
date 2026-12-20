import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { useCatalog, watch, watchPurchase } from '../ios/engine/entry.ts'
import type { WatchToken } from '../ios/engine/watch-purchase.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const NOW = Date.parse('2026-12-06T18:00:00Z')
const SWIFT = path.join(ROOT, 'ios/earnrate')
const run = promisify(execFile)
const source = (file: string) =>
  readFileSync(path.join(SWIFT, 'Watch', file), 'utf8')

// A snapshot whose rows the phone stamped (one with a ticket, one without,
// one with no token, and Here), read the way the Watch app reads it, then
// purchases entered from it and the outbox's words for each state.
const HARNESS = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let zone = TimeZone(identifier: "America/Los_Angeles")!
func line(_ parts: [String]) { print(parts.joined(separator: "|")) }

func row(_ id: String, card: String?, token: String? = nil, generation: Int? = nil, ticket: Int? = nil,
         expires: Int64? = nil) -> WatchRow {
    var row = WatchRow(id: id, label: id, cardId: card, name: card.map { "Name of \\($0)" }, rate: card == nil ? nil : "2%",
                       conditions: [], open: card == nil ? .phone : nil, reason: nil, expires: expires)
    row.token = token
    row.tokenGeneration = generation
    row.ticket = ticket
    return row
}
let soon = Int64(now.addingTimeInterval(240).timeIntervalSince1970 * 1000)
let tables = WatchTables(
    day: "2026-12-06", state: .ready, abroad: false,
    everyday: [
        row("category:grocery.supermarket", card: "amex-blue-cash-preferred", token: "t-grocery", generation: 7, ticket: 6000),
        row("category:other", card: "citi-double-cash", token: "t-other", generation: 7),
        row("category:dining", card: "amex-gold"),
        row("merchant:netflix", card: nil, token: "t-nopick", generation: 7),
    ],
    kinds: [], here: row("here", card: "amex-blue-cash-preferred", token: "t-here", generation: 8, ticket: 0, expires: soon),
    bonuses: []
)
let snapshot = WatchSnapshot(format: 1, pairing: "pair-1", generation: 3, revision: 1, catalog: "fixture",
                             generated: Int64(now.addingTimeInterval(-60).timeIntervalSince1970 * 1000),
                             zone: zone.identifier, tables: tables)
let screen = WatchScreen(snapshot, now: now, zone: zone)
let rows = [screen.here].compactMap { $0 } + screen.everyday
line(rows.map { row in
    guard let r = row.record else { return "\\(row.id)=none" }
    return "\\(row.id)=\\(r.token)@\\(r.generation):\\(r.cardId):\\(r.ticket.map(String.init) ?? "-")"
})
let grocery = screen.everyday[0]
let record = grocery.record!
line([
    "\\(WatchScreen.Route.record(grocery.key, token: "t-grocery").isRecord)",
    "\\(WatchScreen.Route.answer(grocery.key).isRecord)",
    "\\(screen.shows(.record(grocery.key, token: "t-grocery")))",
    "\\(screen.shows(.record(grocery.key, token: "t-older")))",
    "\\(screen.shows(.record("category:dining", token: "t-grocery")))",
    "\\(screen.shows(.purchases))",
    screen.names["amex-blue-cash-preferred"] ?? "-",
])

// 11:30 pm in Los Angeles is the next day in UTC: the day is the zone's.
let late = now.addingTimeInterval(13.5 * 60 * 60)
func entered(_ cents: Int, _ amount: WatchPurchase.Amount, at: Date = now, pairing: String = "pair-1") -> WatchPurchase? {
    WatchPurchase.entered(pairing: pairing, token: record.token, generation: record.generation, cardId: record.cardId,
                          event: "e-\\(cents)", cents: cents, amount: amount, now: at, zone: zone)
}
let exact = entered(8450, .exact)!
let estimate = entered(record.ticket!, .estimate, at: late)!
line([
    "\\(exact.generation)", exact.day, exact.zone, "\\(exact.cents)", exact.amount.rawValue, "\\(exact.token)",
    estimate.day, "\\(estimate.cents)", estimate.amount.rawValue,
    entered(0, .exact) == nil ? "zero-refused" : "zero-kept",
    entered(100, .exact, pairing: "") == nil ? "unpaired-refused" : "unpaired-kept",
])
print(String(decoding: try WatchMessages.encoder.encode(estimate), as: UTF8.self))

// Queued once however often it's tapped; each state's few words, and
// which can still be canceled.
let outbox = PurchaseOutbox(file: dir.appending(path: "outbox.json"))
_ = try outbox.queue(exact, now: now)
_ = try outbox.queue(exact, now: now)
func words(_ event: String) -> String {
    let entry = try! outbox.entries().first { $0.event == event }!
    return "\\(entry.status):\\(entry.cancelable)"
}
var said = ["\\(try outbox.entries().count)", words(exact.event)]
for (step, state) in [WatchReceipt.State.pending, .review, .expired, .recorded].enumerated() {
    _ = try outbox.apply(WatchReceipt(pairing: "pair-1", event: exact.event, step: step + 1, state: state))
    said.append(words(exact.event))
}
_ = try outbox.queue(estimate, now: now)
_ = try outbox.apply(WatchReceipt(pairing: "pair-1", event: estimate.event, step: 1, state: .pending))
let kept = try outbox.entries().first { $0.event == estimate.event }!
let held = try outbox.entries().first { $0.event == exact.event }!
said.append("estimate:\\(kept.purchase == nil):\\(kept.isEstimate):\\(held.isEstimate)")
_ = try outbox.apply(WatchReceipt(pairing: "pair-1", event: estimate.event, step: 2, state: .review))
_ = try outbox.cancel(estimate.event, now: now)
said.append(words(estimate.event))
_ = try outbox.apply(WatchReceipt(pairing: "pair-1", event: estimate.event, step: 3, state: .canceled))
said.append(words(estimate.event))
let rejected = entered(500, .exact)!
_ = try outbox.queue(rejected, now: now)
_ = try outbox.apply(WatchReceipt(pairing: "pair-1", event: rejected.event, step: 1, state: .rejected))
said.append(words(rejected.event))
let stale = entered(700, .exact)!
_ = try outbox.queue(stale, now: now)
_ = try outbox.due(outstanding: [], now: now.addingTimeInterval(8 * 24 * 60 * 60))
said.append(words(stale.event))
_ = try outbox.cancel(stale.event, now: now)
said.append(words(stale.event))
let handed = entered(900, .exact)!
_ = try outbox.queue(handed, now: now)
_ = try outbox.due(outstanding: [], now: now)
_ = try outbox.due(outstanding: [], now: now.addingTimeInterval(8 * 24 * 60 * 60))
said.append(words(handed.event))
let again = try outbox.due(outstanding: [], now: now.addingTimeInterval(9 * 24 * 60 * 60))
let resent = again.contains { $0.id.hasSuffix(handed.event) }
let upNext = try outbox.next(outstanding: []) == nil
said.append("\\(resent):\\(upNext)")
_ = try outbox.cancel(handed.event, now: now)
said.append(words(handed.event))
line(said)
print(WatchWords.money(6000) + "|" + WatchWords.money(8450) + "|" + WatchWords.money(123456))
`

test.skipIf(!swiftc)(
  'a Watch purchase is sent with its row’s token, the card shown and the row’s own ticket, and the phone takes the estimate',
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-record-'))
    try {
      await writeFile(path.join(dir, 'main.swift'), HARNESS)
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'record'),
          path.join(SWIFT, 'WatchShared/Snapshot.swift'),
          path.join(SWIFT, 'WatchShared/PurchaseMessage.swift'),
          path.join(SWIFT, 'Watch/WatchScreen.swift'),
          path.join(SWIFT, 'Watch/PurchaseOutbox.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      const lines = (
        await run(path.join(dir, 'record'), [dir, String(NOW)])
      ).stdout
        .trim()
        .split('\n')
      expect(lines.filter((_, i) => i !== 3)).toEqual([
        // Only a pick with a token can be recorded; a ticket of 0 is none.
        [
          'here=t-here@8:amex-blue-cash-preferred:-',
          'category:grocery.supermarket=t-grocery@7:amex-blue-cash-preferred:6000',
          'category:other=t-other@7:citi-double-cash:-',
          'category:dining=none',
          'merchant:netflix=none',
        ].join('|'),
        // Amount entry stays open only for the token it was opened with.
        'true|false|true|false|false|true|Name of amex-blue-cash-preferred',
        // The token's generation, never the snapshot's; the day in the
        // purchase's own zone; nothing at all for no cents or no pairing.
        '7|2026-12-06|America/Los_Angeles|8450|exact|t-grocery|2026-12-06|6000|estimate|zero-refused|unpaired-refused',
        [
          '1',
          'Waiting for iPhone:true',
          'Sent to iPhone:true',
          'Check on iPhone:true',
          'Check on iPhone:true',
          'Recorded:false',
          // An estimate stays one after the phone's receipt drops it.
          'estimate:true:true:false',
          'Canceling:false',
          'Canceled:false',
          'Not recorded:false',
          // Expired here unanswered: never sent, so Cancel is local.
          'Not sent:true',
          'Canceled:false',
          // Handed over before it expired: the phone may have it.
          'Check on iPhone:true',
          'false:true',
          'Canceling:false',
        ].join('|'),
        '$60|$84.50|$1,234.56',
      ])

      // The phone books the exact one and keeps the estimate apart, from
      // the token issued for the same row.
      useCatalog(await loadCatalog())
      const nine = await loadWallet(EXAMPLE_WALLET)
      const route = watch({
        wallet: nine,
        today: '2026-12-06',
        now: NOW,
      }).routes.find((r) => r.rowId === 'category:grocery.supermarket')
      expect(route?.ticket).toBe(6000)
      if (!route) return
      const token: WatchToken = {
        ...route,
        token: 't-grocery',
        pairing: 'pair-1',
        generation: 7,
        expires: NOW + 6 * 60 * 60 * 1000,
      }
      const sent = JSON.parse(lines[3] ?? '') as Record<string, unknown>
      const check = (event: Record<string, unknown>) =>
        watchPurchase({
          event: {
            ...event,
            cardId: route.cardId,
            instant: NOW,
            day: '2026-12-06',
          },
          token,
          session: { pairing: 'pair-1', generation: 7 },
          wallet: nine,
          today: '2026-12-06',
          now: NOW,
        })
      expect(check(sent)).toMatchObject({ outcome: 'estimate' })
      expect(check({ ...sent, amount: 'exact', cents: 8450 })).toMatchObject({
        outcome: 'exact',
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  200_000,
)

test('a purchase is recorded only from its own controls, gated like the phone’s booking, and hidden when private', () => {
  const app = source('WatchApp.swift')
  const answer = source('HereView.swift')
  const list = source('EverydayView.swift')
  const amount = source('AmountView.swift')
  const watchFiles = [
    'WatchApp.swift',
    'HereView.swift',
    'EverydayView.swift',
    'AmountView.swift',
    'BonusView.swift',
  ].map(source)

  // Only where the phone books Watch purchases, as its snapshot says, or a
  // Debug fixture launched with booking.
  expect(source('WatchRecording.swift')).toMatch(
    /#if DEBUG\s*\/\/ `-EarnrateWatchBooking YES`[^\n]*\s*static let launched = argument\("-EarnrateWatchBooking"\) == "YES"\s*#else\s*static let launched = false\s*#endif\s*static func enabled\(_ screen: WatchScreen\?, launched: Bool = launched\) -> Bool \{\s*launched \|\| screen\?\.recording == true/,
  )
  // I used it is its own button, under the gate, and only for a row the
  // phone issued a token for; Purchases shows only under the gate.
  expect(app).toContain('recording: WatchRecording.enabled(screen)')
  expect(answer).toMatch(
    /if recording, let record = row\.record \{\s*Button\("I used it"\) \{ use\(record\) \}/,
  )
  expect(list).toMatch(
    /if WatchRecording\.enabled\(screen\), purchases > 0 \{\s*Button \{\s*open\(\.purchases\)/,
  )
  // Never from a tap on the answer or a Double Tap.
  for (const file of watchFiles) {
    expect(file).not.toMatch(/handGestureShortcut|primaryAction/)
  }
  expect(answer).not.toMatch(/onTapGesture/)
  // Amount entry is bound to the token it opened with, and opens from I
  // used it; sending replaces it with the purchase's screen.
  expect(app).toMatch(/\{\s*open\(\.record\(row\.key, token: \$0\.token\)\)/)
  expect(app).toMatch(/path\[path\.count - 1\] = \.sent\(sent\)/)
  expect(app).toMatch(
    /SentView\(sent: sent\) \{\s*if path\.last == route \{ path\.removeAll\(\) \}/,
  )
  expect(amount).toMatch(/Button\(action: done\) \{\s*Text\("Done"\)/)
  expect(amount).toMatch(/Task\.sleep\(for: \.seconds\(3\)\)\s*done\(\)/)
  // A double tap on I used it opens one Amount screen.
  expect(app).toMatch(
    /private func open\(_ route: Route\) \{\s*guard path\.last != route, !path\.contains\(where: \\\.isRecord\)/,
  )
  expect(amount).toMatch(/Button\("Estimate · [^\n]*\{ fill\(ticket\) \}/)
  expect(amount).toMatch(
    /func fill\(_ ticket: Int\) \{\s*dollars = min\(Double\(ticket \/ 100\), Self\.most\)\s*cents = Double\(ticket % 100\)\s*part = \.dollars\s*\}/,
  )
  expect(amount).toMatch(/cents: cents, amount: \.exact, now: now/)
  expect(amount).toMatch(/Button \{\s*send\(total\)/)
  expect(amount).toMatch(/@State private var event = UUID\(\)\.uuidString/)
  expect(amount).toMatch(/\.disabled\(total == 0 \|\| done\)/)
  expect(amount).toMatch(/guard !done else \{ return \}/)
  expect(amount).toMatch(
    /ToolbarItem\(placement: \.topBarLeading\) \{\s*Button\(action: close\)[\s\S]*?\.accessibilityLabel\("Cancel"\)/,
  )
  // Short enough for one line on a 42 mm Watch.
  expect(amount).toContain('Button("Estimate · \\(WatchWords.money(ticket))")')
  // Cancel purchase asks first.
  expect(amount).toContain(
    'Button("Cancel purchase", role: .destructive) { confirming = true }',
  )
  expect(amount).toMatch(
    /\.confirmationDialog\("Cancel this purchase\?", isPresented: \$confirming, titleVisibility: \.visible\) \{\s*Button\("Cancel purchase", role: \.destructive\) \{ desk\.cancel\(shown\.event\) \}/,
  )
  // Cents never show or send as 100.
  expect(amount).toContain('min(99, Int(cents.rounded()))')
  expect(amount.match(/Int\(cents\.rounded\(\)\)/g)).toHaveLength(1)
  // The Crown and VoiceOver both adjust dollars and cents.
  expect(amount).toMatch(
    /digitalCrownRotation\(\$dollars, [^\n]*sensitivity: \.medium/,
  )
  expect(amount).toMatch(
    /digitalCrownRotation\(\$cents, [^\n]*sensitivity: \.low/,
  )
  expect(amount.match(/\.accessibilityAdjustableAction/g)).toHaveLength(2)
  // Amounts and card names are hidden on a locked or dimmed Watch, and
  // spoken only as "Purchase" then.
  expect(amount).toMatch(/Text\(record\.name\)[\s\S]*?\.privacySensitive\(\)/)
  expect(amount).toMatch(
    /private var amount: some View \{[\s\S]*?\.privacySensitive\(\)/,
  )
  expect(
    amount.match(/redaction\.contains\(\.privacy\) \? "Purchase"/g),
  ).toHaveLength(2)
  expect(amount).toMatch(/redaction\.contains\(\.privacy\) \? "" : /)
  expect(amount).toContain(
    '.accessibilityLabel(redaction.contains(.privacy) ? "Card" : record.name)',
  )
  expect(amount).toMatch(
    /\.accessibilityLabel\(redaction\.contains\(\.privacy\)\s*\? "Typical estimate" : "Typical estimate, /,
  )
  expect(amount).toMatch(/if entry\.notSent \{ return "xmark\.circle" \}/)
  // An estimate waiting on iPhone shows the phone, on its screen and the
  // list alike.
  expect(amount).toMatch(
    /if status\(entry, estimate: estimate\) == WatchScreen\.checkPhone \{ return "iphone" \}/,
  )
  expect(amount).toContain('estimate: entry.isEstimate,')
  // With no pairing, trying again can't help.
  expect(amount).toContain(
    'Text(desk.pairing == nil ? WatchScreen.Message.openPhone.text : "Not saved. Try again.")',
  )
  // Few words: the rest is on iPhone.
  expect(amount).not.toMatch(/Watch purchases on iPhone|Confirm the amount/)
  expect(watchFiles.join('\n')).not.toMatch(/\u2212|lineLimit/)
})
