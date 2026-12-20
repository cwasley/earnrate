import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const NOW = Date.parse('2026-12-06T18:00:00Z')
const FIXTURES = ['empty', 'invalid', 'no-pick', 'nine', 'abroad', 'choice']
const SWIFT = path.join(ROOT, 'ios/earnrate')
const source = (file: string) =>
  readFileSync(path.join(SWIFT, 'Watch', file), 'utf8')

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// The engine's fixtures, cached on the Watch, as the app's screen works
// them out at several moments.
const HARNESS = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let zone = TimeZone(identifier: WatchFixtures.zone)!

func screen(_ name: String, at moment: Date = now, made: Date = now, in here: TimeZone = zone) throws -> WatchScreen {
    let tables = try Data(contentsOf: dir.appending(path: name + ".json"))
    let snapshot = try WatchSnapshot.decode(WatchFixtures.snapshot(tables, revision: 1, generated: made))
    return WatchScreen(snapshot, now: moment, zone: here)
}

func line(_ name: String, _ steps: [String]) { print(([name] + steps).joined(separator: "|")) }

func shape(_ s: WatchScreen) -> String {
    if let message = s.message { return message.text }
    let picks = (s.everyday + s.places).filter { $0.pick != nil }.count
    return "\\(s.everyday.count) everyday, \\(s.places.count) places, \\(picks) picks, here \\(s.here?.label ?? "none")"
}

for name in ["empty", "invalid", "no-pick", "nine", "abroad", "choice"] {
    line(name, [shape(try screen(name))])
}

let nine = try screen("nine")
let next = nine.next.map { Int64($0.timeIntervalSince1970 * 1000) } ?? 0
line("here", [
    "\\(next)",
    shape(try screen("nine", at: now.addingTimeInterval(4 * 60))),
    "\\(try screen("nine", at: now.addingTimeInterval(4 * 60)).next.map { Int64($0.timeIntervalSince1970 * 1000) } ?? 0)",
])
line("expired", [
    shape(try screen("nine", at: now.addingTimeInterval(25 * 60 * 60))),
    shape(try screen("nine", in: TimeZone(identifier: "America/New_York")!)),
    shape(try screen("empty", at: now.addingTimeInterval(25 * 60 * 60))),
])

let groceries = nine.row("category:grocery.supermarket")!
let dining = nine.row("category:dining")!
let costco = nine.row("merchant:costco")!
let netflix = nine.row("merchant:netflix")!
line("rows", [
    groceries.spoken, groceries.marker ?? "none",
    dining.spoken, "\\(dining.onPhone)",
    costco.spoken, costco.marker ?? "none",
    netflix.spoken,
    nine.row(nine.here!.key)?.label ?? "none", "\\(nine.row(nine.here!.key)!.here)", nine.row("here")?.label ?? "none",
    nine.row("kind:gas")?.label ?? "none",
    nine.row("category:nothing")?.label ?? "none",
])
let none = try screen("no-pick").row("category:gas")!
let choice = try screen("choice")
let unsure = choice.here!
line("delivery", [choice.row("category:dining")!.spoken])
line("explain", [
    groceries.pick?.rule?.rule ?? "none", groceries.pick?.rule?.confidence ?? "none",
    costco.pick?.rule?.rule ?? "none", nine.here?.pick?.rule?.rule ?? "none",
])
line("no-pick", [none.spoken, "\\(none.onPhone)", unsure.spoken, "\\(unsure.onPhone)"])
line("routes", [
    nine.shows(.answer(groceries.id)), nine.shows(.explain(groceries.id)),
    nine.shows(.answer(dining.id)), nine.shows(.explain(dining.id)),
    nine.shows(.explain("category:nothing")),
].map { "\\($0)" })
// Another arrival, at another store or at the same one again, never opens
// under a screen opened for the first; the same arrival in a newer snapshot
// still does.
func arrival(_ label: String, later: Int64) throws -> WatchScreen {
    var tables = try JSONSerialization.jsonObject(with: Data(contentsOf: dir.appending(path: "nine.json"))) as! [String: Any]
    var here = tables["here"] as! [String: Any]
    here["label"] = label
    here["expires"] = (here["expires"] as! NSNumber).int64Value + later
    tables["here"] = here
    let data = try WatchFixtures.snapshot(JSONSerialization.data(withJSONObject: tables), revision: 2, generated: now)
    return WatchScreen(try WatchSnapshot.decode(data), now: now, zone: zone)
}
let opened = nine.here!.key
line("arrival", try [
    screen("nine", made: now.addingTimeInterval(-60)), arrival("Target", later: 60_000),
    arrival("Whole Foods Market", later: 60_000), arrival("Target", later: 0),
].flatMap { [$0.shows(.answer(opened)), $0.shows(.explain(opened))] }.map { "\\($0)" })
line("private", [dining.spokenPrivately, groceries.spokenPrivately, nine.here!.spokenPrivately, unsure.spokenPrivately])

var fixtures = [WatchFixtures.launchScreen(["watch", "-EarnrateWatch", "here"], now: now)?.here?.label ?? "none"]
for arguments in [["watch", "-EarnrateWatch", "nope"], ["watch", "-EarnrateWatch"], ["watch"]] {
    fixtures.append(WatchFixtures.launchScreen(arguments, now: now) == nil ? "nil" : "screen")
}
for case_ in WatchFixtures.Screen.allCases {
    fixtures.append(case_.rawValue + " " + shape(WatchFixtures.screen(case_, now: now)))
}
line("fixtures", fixtures)
let tracked = WatchFixtures.screen(.bonus, now: now)
line("bonuses", tracked.bonuses.map { "\\($0.id):\\($0.fraction.map { "\\($0)" } ?? "none"):\\($0.color ?? "none")" } + [
    "\\(tracked.shows(.bonuses))", "\\(try screen("empty").shows(.bonuses))", "\\(nine.bonuses.count)",
    tracked.bonuses[1].spoken,
])
line("colors", [groceries.pick?.color ?? "none", costco.pick?.color ?? "none", dining.pick?.color ?? "none"])
let links = [
    WatchRoute.row("category:grocery.supermarket").url.absoluteString,
    WatchRoute.bonuses.url.absoluteString,
] + [
    "earnrate-watch://row?id=category:dining", "earnrate-watch://row?id=merchant:costco", "earnrate-watch://row?id=abroad",
    "earnrate-watch://bonuses", "earnrate-watch://row?id=here", "earnrate-watch://row?id=kind:gas",
    "earnrate-watch://row?id=category:Dining", "earnrate-watch://row?id=category:", "earnrate-watch://row",
    "earnrate-watch://row?id=category:gas&amount=12", "earnrate-watch://bonuses?card=amex-gold", "earnrate-watch://row/x?id=abroad",
    "https://www.earnrate.dev/row?id=abroad", "earnrate-watch://store?id=category:gas",
].map { text -> String in
    switch WatchRoute(URL(string: text)!) {
    case .row(let id): "row " + id
    case .place(let id): "place " + id
    case .here: "here"
    case .bonuses: "bonuses"
    case nil: "nil"
    }
}
line("links", links + [
    WatchFixtures.launchLink(["watch", "-EarnrateWatchOpen", "earnrate-watch://bonuses"]).flatMap(WatchRoute.init) == .bonuses ? "open" : "none",
    WatchFixtures.launchLink(["watch"]) == nil ? "nil" : "route",
    // A row that left the list after the face was drawn opens the list.
    nine.everydayRow("category:grocery.supermarket")?.label ?? "none",
    nine.everydayRow("kind:gas")?.label ?? "none",
    try screen("abroad").everydayRow("category:grocery.supermarket")?.label ?? "none",
])
let face = WatchFixtures.face(.bonus, now: now)
line("face", [face.bonus?.name ?? "none", face.rows.first?.color ?? "none", WatchFixtures.face(.picks, now: now).bonus?.name ?? "none"])
let amazon = nine.row("merchant:amazon")!
line("markers", [
    dining.marker ?? "none", amazon.marker ?? "none", netflix.marker ?? "none", none.marker ?? "none",
    nine.row("category:gas")!.marker ?? "none", unsure.marker ?? "none",
] + WatchFixtures.screen(.picks, now: now).everyday.map { $0.marker ?? "none" })
line("percent", [0, 0.29, 1160.0 / 4000, 0.31, 0.57, 3999.0 / 4000, 0.9999999, 1, 1.4, -0.2].map(WatchWords.percent))
line("fixture-rules", WatchFixtures.Screen.allCases.map { case_ in
    let s = WatchFixtures.screen(case_, now: now)
    return "\\(([s.here].compactMap { $0 } + s.everyday + s.places).allSatisfy { $0.pick == nil || $0.pick?.rule != nil })"
})
`

test.skipIf(!swiftc)(
  "the Watch app's screen shows current rows, Here while fresh, and a message otherwise",
  async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-screen-'))
    try {
      await Promise.all([
        writeFile(path.join(dir, 'main.swift'), HARNESS),
        ...FIXTURES.map((name) =>
          writeFile(
            path.join(dir, `${name}.json`),
            readFileSync(
              path.join(ROOT, `tests/fixtures/watch/${name}.json`),
              'utf8',
            ),
          ),
        ),
      ])
      execFileSync(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-D',
          'DEBUG',
          '-o',
          path.join(dir, 'screen'),
          path.join(SWIFT, 'WatchShared/Snapshot.swift'),
          path.join(SWIFT, 'WatchShared/SnapshotStore.swift'),
          path.join(SWIFT, 'WatchShared/WatchRoute.swift'),
          path.join(SWIFT, 'Watch/WatchFixtures.swift'),
          path.join(SWIFT, 'Watch/WatchScreen.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 120_000 },
      )
      const lines = execFileSync(path.join(dir, 'screen'), [dir, String(NOW)], {
        encoding: 'utf8',
      })
        .trim()
        .split('\n')
      expect(lines).toEqual([
        'empty|Add cards on iPhone',
        'invalid|Open earnrate on iPhone',
        'no-pick|11 everyday, 7 places, 0 picks, here none',
        'nine|11 everyday, 7 places, 9 picks, here Whole Foods Market',
        'abroad|1 everyday, 7 places, 3 picks, here none',
        'choice|11 everyday, 7 places, 11 picks, here This place',
        // Here goes at its own expiry; the rest stay until the day's end.
        `here|${String(NOW + 4 * 60 * 1000)}|11 everyday, 7 places, 9 picks, here none|${String(Date.parse('2026-12-07T08:00:00Z'))}`,
        // Expired or another zone: the phone has to send new picks. An
        // empty wallet still says to add cards.
        'expired|Open earnrate on iPhone|Open earnrate on iPhone|Add cards on iPhone',
        [
          'rows',
          'Groceries. Amex Blue Cash Preferred, 6% cash back. U.S. purchases only. Up to $6,000 of spending a calendar year. Superstores, convenience stores, warehouse clubs and meal-kit delivery services are not supermarkets',
          '3 conditions',
          "Dining. Activate Freedom Flex's bonus by Dec 14 to earn 7% here. Check on iPhone",
          'true',
          'Costco. Chase Sapphire Preferred, 1x Chase Ultimate Rewards. Visa only in-store. Assumes an in-store purchase',
          '2 conditions',
          'Streaming (Netflix). Terms apply. Check on iPhone',
          'Whole Foods Market',
          'true',
          'none',
          'Gas station',
          'none',
        ].join('|'),
        // How this is worked out: the matched rule and how sure it is.
        'delivery|Dining. Delivery terms: check on iPhone',
        'explain|6% cash back at supermarkets|This is a sure answer.|1x Chase Ultimate Rewards on everything else|6% cash back at supermarkets',
        'no-pick|Gas. None of your cards earns rewards you can spend here|false|This place. Check on iPhone|true',
        // An explanation goes with its row's pick.
        'routes|true|true|true|false|false',
        'arrival|true|true|false|false|false|false|false|false',
        // Locked or Always On, VoiceOver says what a row is for and nothing
        // that names a store, card, rate or offer.
        'private|Dining|Groceries|Here|Here',
        [
          'fixtures',
          'Whole Foods Market',
          'nil',
          'nil',
          'nil',
          'picks 6 everyday, 3 places, 7 picks, here none',
          'here 6 everyday, 3 places, 7 picks, here Whole Foods Market',
          'long 6 everyday, 3 places, 7 picks, here Whole Foods Market Columbus Circle',
          'choice 6 everyday, 3 places, 7 picks, here This place',
          'abroad 1 everyday, 3 places, 4 picks, here none',
          'no-pick 6 everyday, 0 places, 0 picks, here none',
          'empty Add cards on iPhone',
          'invalid Open earnrate on iPhone',
          'expired Open earnrate on iPhone',
          'bonus 6 everyday, 3 places, 7 picks, here none',
        ].join('|'),
        // Every tracked bonus in the engine's order, with its card's color;
        // the bonuses show beside the picks, never over a message.
        [
          'bonuses',
          'amex-gold:0.31:#d4af6a',
          'chase-freedom-flex:none:#22314f',
          'chase-sapphire-preferred:1.0:#1f4f9c',
          'true',
          'false',
          '0',
          'Freedom Flex. $200 spent. 62 days left',
        ].join('|'),
        'colors|#1d3f7a|#1f4f9c|none',
        // A complication opens an everyday row or the bonuses, and nothing
        // else: no store, card or amount, and no other shape of link.
        [
          'links',
          'earnrate-watch://row?id=category:grocery.supermarket',
          'earnrate-watch://bonuses',
          'row category:dining',
          'row merchant:costco',
          'row abroad',
          'bonuses',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'nil',
          'open',
          'nil',
          'Groceries',
          'none',
          'none',
        ].join('|'),
        'face|Amex Gold|#1d3f7a|none',
        // The lists show a count, a tag or a short reason, never a sentence:
        // the row's own screen has them whole.
        [
          'markers',
          'Activate first',
          'Requires Amazon Prime.',
          'Terms apply',
          'No pick',
          'none',
          'none',
          '3 conditions',
          'Activate first',
          'none',
          '2 conditions',
          'none',
          'none',
        ].join('|'),
        // Whole percents stay whole, and only a met bonus reads 100%.
        'percent|0%|29%|29%|31%|57%|99%|99%|100%|100%|0%',
        `fixture-rules|${Array(10).fill('true').join('|')}`,
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  },
  120_000,
)

test('the Watch screens keep picks private, spoken whole and one tap from their reasons', () => {
  const app = source('WatchApp.swift')
  const list = source('EverydayView.swift')
  const answer = source('HereView.swift')
  const explain = source('ExplanationView.swift')
  const views = [app, list, answer, explain].join('\n')

  // Card names and rates are hidden when the Watch is locked or dimmed.
  for (const view of [list, answer])
    expect(view).toMatch(/Text\(pick\.name\)[\s\S]*?\.privacySensitive\(\)/)
  // How this is worked out gives the matched rule and how sure it is, not
  // the card and rate again, and points to iPhone for the assumptions.
  expect(explain).toMatch(
    /Text\(rule\.rule\)\s*Text\(rule\.confidence\)[\s\S]*?\.privacySensitive\(\)/,
  )
  expect(explain).toMatch(/"See the assumptions on iPhone"/)
  expect(explain).not.toMatch(
    /Text\(pick\.(name|rate)\)|Based on your saved cards/,
  )
  // A reason with no pick can name a card and its offer, so it's hidden
  // too, and so is the list's few words in its place.
  expect(answer).toMatch(/Text\(reason\)[^}]*?\.privacySensitive\(\)/)
  expect(list).toMatch(/Text\(marker\)[^}]*?\.privacySensitive\(\)/)
  // Each row and answer is read as one: card, what it's for, every
  // condition, and only what it's for while private text is hidden.
  for (const view of [list, answer])
    expect(view).toMatch(
      /\.accessibilityLabel\(redaction\.contains\(\.privacy\) \? row\.spokenPrivately : row\.spoken\)/,
    )
  // Every condition shows on the answer; the list shows only a count, or a
  // few words in a reason's place.
  expect(answer).toMatch(/ForEach\(pick\.conditions/)
  expect(list).toMatch(/row\.marker/)
  expect(list).not.toMatch(/pick\.conditions|Text\(reason\)/)
  // The explanation is its own button, only under a pick.
  expect(answer).toMatch(
    /if row\.pick != nil \{\s*Button\("How this is worked out"/,
  )
  // Out of iPhone's reach, the picks show with when they were worked out.
  expect(app).toMatch(/nearby: receiver\.nearby/)
  // The list and every open answer, a cached Here that opened by itself
  // included.
  expect(list).toMatch(
    /struct NotNearby[\s\S]*?"iPhone not nearby"[\s\S]*?"Updated at \\\(updated\.formatted/,
  )
  expect(list).toMatch(
    /if !nearby \{\s*Section \{ NotNearby\(updated: screen\.updated\) \}/,
  )
  expect(answer).toMatch(/if !nearby \{\s*NotNearby\(updated: updated\)/)
  expect(app).toMatch(
    /AnswerView\(row: row, nearby: nearby, updated: screen\.updated, recording: WatchRecording\.enabled\(screen\)\)/,
  )
  // A tap rechecks the cached picks before opening a row, and a new
  // snapshot closes whatever no longer applies.
  expect(app).toMatch(/guard [^\n]*\(recheck\(\) \?\? screen\)\.shows\(route\)/)
  expect(app).toMatch(/path\.firstIndex\(where: \{ !screen\.shows\(\$0\) \}\)/)
  // Screens open for a row's key, Here's naming its arrival, and a new
  // arrival opens by itself only over the list.
  expect(list).toMatch(/open\(\.answer\(row\.key\)\)/)
  expect(app).toMatch(/open\(\.explain\(row\.key\)\)/)
  expect(app).toMatch(/if onList \{ path = \[\.answer\(here\.key\)\] \}/)
  // No card id on screen, and no text cut short at large sizes.
  expect(views).not.toMatch(/cardId|lineLimit/)
  expect(views).not.toMatch(/\u2212/)
})

test('the face keeps the condition count on a narrow face, and the bonus screen hides its dates with its figures', () => {
  const face = readFileSync(
    path.join(SWIFT, 'WatchShared/WatchFaceViews.swift'),
    'utf8',
  )
  const bonus = source('BonusView.swift')
  // The rate is cut before the count.
  expect(face).toMatch(
    /Text\(pick\.rate\)\s*if let marker = Self\.marker\(pick\) \{\s*Text\(marker\)\s*\.fixedSize\(\)\s*\.layoutPriority\(1\)/,
  )
  expect(face).toMatch(/WatchWords\.percent\(fraction\)/)
  // One modifier over the whole panel, after the deadline and posting month.
  expect(bonus).toMatch(
    /Text\(posts\)[\s\S]*?\}\s*\}\s*(\/\/[^\n]*\n\s*)?\.privacySensitive\(\)\s*\}\s*private var figure/,
  )
  expect(bonus.match(/\.privacySensitive\(\)/g)).toHaveLength(1)
})

test('a locked Watch’s face speaks and draws no card, amount or bonus progress', () => {
  const face = readFileSync(
    path.join(SWIFT, 'WatchShared/WatchFaceViews.swift'),
    'utf8',
  )
  const bonus = source('BonusView.swift')
  // The bonus complication draws and says only "Bonus" while private.
  expect(face).toMatch(
    /struct BonusRing[\s\S]*?if redaction\.contains\(\.privacy\) \{\s*gift\s*\} else if let bonus, let fraction/,
  )
  // The rectangle's one label says only the purchase while private.
  expect(face).toMatch(
    /\.accessibilityElement\(children: \.ignore\)\s*\.accessibilityLabel\(Self\.spoken\(face, row: row, label: label, privately: redaction\.contains\(\.privacy\)\)\)/,
  )
  expect(face).toMatch(/if privately \{ return pick\.label \}/)
  expect(face).not.toMatch(/children: \.combine/)
  // The swatch's color and the panel's ring progress tell which card.
  expect(face).toMatch(
    /\.fill\(hidden \? Color\.gray\.opacity\(0\.4\) : Color\(watchHex: color\)\)/,
  )
  expect(bonus).toMatch(
    /\.trim\(from: 0, to: redaction\.contains\(\.privacy\) \? 0 : min\(max\(fraction, 0\), 1\)\)/,
  )
})
