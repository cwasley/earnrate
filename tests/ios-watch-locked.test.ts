import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { useCatalog, watch, watchPrepared } from '../ios/engine/entry.ts'
import { WATCH_HERE_MS } from '../ios/engine/watch-tables.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const nine = await loadWallet(EXAMPLE_WALLET)
const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')
const SEEN = NOW + 90_000
const APP = path.join(ROOT, 'ios/earnrate')
const source = (file: string) => readFile(path.join(APP, file), 'utf8')
const run = promisify(execFile)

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

const places = [
  {
    id: 'a',
    query: 'Whole Foods Market',
    kind: null,
    exact: true,
    merchantId: 'whole-foods',
  },
  { id: 'c', query: 'Target Optical', kind: null, exact: false },
]

const HARNESS = `import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let seen = Date(timeIntervalSince1970: Double(CommandLine.arguments[2])! / 1000)
let result = try JSONSerialization.jsonObject(with: Data(contentsOf: dir.appending(path: "prepared.json"))) as! [String: Any]
let given = try JSONSerialization.jsonObject(with: Data(contentsOf: dir.appending(path: "tokens.json"))) as! [String: [String: Any]]
let tokens = given.mapValues { WatchPrepared.Token(token: $0["token"] as! String, generation: $0["generation"] as! Int, cardId: $0["cardId"] as! String, ticket: $0["ticket"] as? Int) }
let asked: [WatchPrepared.Watched] = [
    (id: "a", query: "Whole Foods Market", kind: nil, exact: true, merchantId: "whole-foods"),
    (id: "c", query: "Target Optical", kind: nil, exact: false, merchantId: nil),
]
let table = WatchHereTable()
let prepared = WatchPrepared(result, asked: asked + [(id: "n", query: "Nowhere", kind: nil, exact: true, merchantId: nil)], generation: table.generation, basis: "b", link: 1, pairing: "p",
                             catalog: "fixture", booking: 4, tokens: tokens)!
func json(_ value: Any) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), as: UTF8.self)
}
func line(_ label: String, _ here: WatchPrepared.Here?) {
    let shown = prepared.shown(here)
    let base = NSDictionary(dictionary: shown.compact).isEqual(to: prepared.base)
    print([label, base ? "base" : "here", shown.route == nil ? "no route" : "route",
           shown.tokens.keys.sorted().joined(separator: ","), shown.stale ? "stale" : "fresh"].joined(separator: "|"))
}
let a = WatchPrepared.Here(place: "a", query: "Whole Foods Market", kind: nil, exact: true, merchantId: "whole-foods", seen: seen)
print(json(prepared.shown(a).compact))
line("at a", a)
line("none", nil)
line("a not exact now", WatchPrepared.Here(place: "a", query: "Whole Foods Market", kind: nil, exact: false, merchantId: "whole-foods", seen: seen))
line("a renamed", WatchPrepared.Here(place: "a", query: "Whole Foods", kind: nil, exact: true, merchantId: "whole-foods", seen: seen))
line("not prepared", WatchPrepared.Here(place: "z", query: "Costco", kind: nil, exact: true, merchantId: "costco", seen: seen))
line("not exact", WatchPrepared.Here(place: "c", query: "Target Optical", kind: nil, exact: false, merchantId: nil, seen: seen))
line("no Here there", WatchPrepared.Here(place: "n", query: "Nowhere", kind: nil, exact: true, merchantId: nil, seen: seen))

var held = WatchHeldTokens()
let route = prepared.shown(a).route!
var n = 0
let name = { () -> String in n += 1; return "held-\\(n)" }
let ms = WatchPrepared.ms(seen)
let first = held.issue(route, pairing: "p", generation: 4, expires: ms + 300_000, now: seen, name: name)
let again = held.issue(route, pairing: "p", generation: 4, expires: ms + 400_000, now: seen, name: name)
let other = held.issue(route, pairing: "p", generation: 5, expires: ms + 300_000, now: seen, name: name)
print("held|\\(first)|\\(again)|\\(other)|\\(held.tokens.count)|\\(held.tokens[0]["expires"]!)|\\(held.tokens[0]["query"] ?? "none")")
let week = seen.addingTimeInterval(WatchHeldTokens.retry + 500)
_ = held.issue(route, pairing: "q", generation: 4, expires: WatchPrepared.ms(week), now: week, name: name)
print("pruned|\\(held.tokens.map { $0["token"] as! String }.joined(separator: ","))")
let taken = held.take()
print("taken|\\(taken.count)|\\(held.tokens.count)")
_ = held.issue(route, pairing: "q", generation: 6, expires: ms, now: seen, name: name)
held.putBack(taken)
print("back|\\(held.tokens.map { $0["token"] as! String }.joined(separator: ","))")

print("use|\\(table.use(prepared))|\\(table.current(basis: "b", link: 1, pairing: "p") != nil)|\\(table.current(basis: "other", link: 1, pairing: "p") == nil)")
print("link|\\(table.current(basis: "b", link: 2, pairing: "p") == nil)|\\(table.current(basis: "b", link: 1, pairing: "q") == nil)|\\(table.current(basis: "b", link: 1, pairing: nil) == nil)")
let same = asked.map { (id: $0.id, query: $0.query, kind: $0.kind, exact: $0.exact, merchantId: $0.merchantId) }
print("places|\\(WatchPrepared.samePlaces(asked, Array(same.reversed())))|\\(WatchPrepared.samePlaces(asked, [asked[0]]))|\\(WatchPrepared.samePlaces(asked, [asked[0], (id: "d", query: "Target Optical", kind: nil, exact: false, merchantId: nil)]))|\\(WatchPrepared.samePlaces(asked, [asked[0], (id: "c", query: "Target", kind: nil, exact: false, merchantId: nil)]))|\\(WatchPrepared.samePlaces(asked, [asked[0], (id: "c", query: "Target Optical", kind: "optical", exact: false, merchantId: nil)]))|\\(WatchPrepared.samePlaces(asked, [asked[0], (id: "c", query: "Target Optical", kind: nil, exact: true, merchantId: nil)]))")
table.invalidate()
print("invalidated|\\(table.current(basis: "b", link: 1, pairing: "p") == nil)|\\(table.use(prepared))")
let ticket = prepared.shown(a).tokens["category:grocery.supermarket"]?.ticket
print("ticket|\\(ticket.map(String.init) ?? "-")|\\((route["ticket"] as? Int).map(String.init) ?? "-")")
line("a another store", WatchPrepared.Here(place: "a", query: "Whole Foods Market", kind: nil, exact: true, merchantId: "costco", seen: seen))
line("a store unknown now", WatchPrepared.Here(place: "a", query: "Whole Foods Market", kind: nil, exact: true, merchantId: nil, seen: seen))
print("store|\\(WatchPrepared.samePlaces(asked, [(id: "a", query: "Whole Foods Market", kind: nil, exact: true, merchantId: nil), asked[1]]))")
`

describe.skipIf(!swiftc)(
  'the phone sends Here while locked from the prepared picks',
  () => {
    let lines: string[] = []
    let dir = ''
    const prepared = watchPrepared({
      wallet: nine,
      today: TODAY,
      now: NOW,
      places,
    })
    const grocery = prepared.compact.everyday.find(
      (r) => r.id === 'category:grocery.supermarket',
    )
    const groceryRoute = prepared.routes.find(
      (r) => r.rowId === 'category:grocery.supermarket',
    )
    beforeAll(async () => {
      dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-locked-'))
      await Promise.all([
        writeFile(path.join(dir, 'main.swift'), HARNESS),
        writeFile(
          path.join(dir, 'prepared.json'),
          JSON.stringify({
            ...prepared,
            places: { ...prepared.places, n: { compact: null, route: null } },
          }),
        ),
        writeFile(
          path.join(dir, 'tokens.json'),
          JSON.stringify({
            'category:grocery.supermarket': {
              token: 't-grocery',
              generation: 4,
              cardId: grocery?.cardId,
              ticket: groceryRoute?.ticket,
            },
            'category:dining': {
              token: 't-stale',
              generation: 4,
              cardId: 'not-the-card-shown',
            },
          }),
        ),
      ])
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, 'locked'),
          path.join(APP, 'earnrate/WatchHereTable.swift'),
          path.join(APP, 'earnrate/WatchArrival.swift'),
          path.join(APP, 'earnrate/PreviewFeatures.swift'),
          path.join(dir, 'main.swift'),
        ],
        { timeout: 180_000 },
      )
      lines = (await run(path.join(dir, 'locked'), [dir, String(SEEN)])).stdout
        .trim()
        .split('\n')
    }, 200_000)

    afterAll(async () => {
      if (dir !== '') await rm(dir, { recursive: true, force: true })
    })

    test('an arrival gets what the phone would send unlocked, timed from the stop', () => {
      expect(grocery?.cardId).toBeTruthy()
      const unlocked = watch({
        wallet: nine,
        today: TODAY,
        now: SEEN + 1000,
        store: {
          query: 'Whole Foods Market',
          exact: true,
          merchantId: 'whole-foods',
          seen: SEEN,
        },
      }).compact
      expect(unlocked.here?.expires).toBe(SEEN + WATCH_HERE_MS)
      expect(JSON.parse(lines[0] ?? '')).toEqual(unlocked)
    })

    test('only a place watched as it was prepared gets its Here; one changed since is owed to the unlock', () => {
      expect(lines.slice(1, 8)).toEqual([
        'at a|here|route|category:grocery.supermarket|fresh',
        'none|base|no route|category:grocery.supermarket|fresh',
        'a not exact now|base|no route|category:grocery.supermarket|stale',
        'a renamed|base|no route|category:grocery.supermarket|stale',
        'not prepared|base|no route|category:grocery.supermarket|stale',
        'not exact|here|no route|category:grocery.supermarket|fresh',
        'no Here there|base|no route|category:grocery.supermarket|fresh',
      ])
    })

    test('a Here token waits in memory, once per route, pairing and generation', () => {
      expect(lines[8]).toBe(
        `held|held-1|held-1|held-2|2|${String(SEEN + 400_000)}|Whole Foods Market`,
      )
      expect(lines[9]).toBe('pruned|held-3')
      expect(lines[10]).toBe('taken|1|0')
      expect(lines[11]).toBe('back|held-3,held-4')
    })

    test('a table is refused after a change and for another day, zone, country or card data', () => {
      expect(lines[12]).toBe('use|true|true|true')
      expect(lines[15]).toBe('invalidated|true|false')
    })

    test('the locked table’s tokens and Here’s route keep the typical ticket', () => {
      const here = prepared.places.a?.route?.ticket
      expect(groceryRoute?.ticket).toBeGreaterThan(0)
      expect(here).toBeGreaterThan(0)
      expect(lines[16]).toBe(
        `ticket|${String(groceryRoute?.ticket)}|${String(here)}`,
      )
    })

    test('the watched places count as changed for any place, name, kind, exactness or store', () => {
      expect(lines[14]).toBe('places|true|false|false|false|false|false')
      expect(lines[19]).toBe('store|false')
    })

    test('a Here whose nudge names another store, or none now, is owed to the unlock', () => {
      expect(lines.slice(17, 19)).toEqual([
        'a another store|base|no route|category:grocery.supermarket|stale',
        'a store unknown now|base|no route|category:grocery.supermarket|stale',
      ])
    })

    test('a table is refused for another Watch link generation or pairing', () => {
      expect(lines[13]).toBe('link|true|true|true')
    })
  },
)

test('the app prepares while the wallet can be read and sends it only while locked', async () => {
  const app = await source('earnrate/AppModel.swift')
  const send = body(app, 'private func sendWatch(')
  expect(send).toMatch(
    /\} catch SpendFailure\.locked \{\s*\/\/[^\n]*\n\s*if !sendPrepared\(sender, generation: generation\) \{ sender\.owe\(\) \}\s*return\s*\} catch \{\s*sender\.owe\(\)/,
  )
  expect(send).toMatch(
    /sender\.send\(tables, catalog: catalog, generation: generation, recording: WatchBooking\.enabled\)\s*await prepareWatch\(saved, link: generation, catalog: catalog\)\s*\}$/,
  )
  const prepare = body(app, 'private func prepareWatch(')
  expect(prepare).toContain('guard WatchArrival.offered, nudges.monitoring')
  expect(prepare).toContain('!writesWaiting')
  expect(prepare).toContain('raw("watchPrepared", fields, wallet: true')
  expect(prepare).toContain('table.generation == started')
  expect(prepare).toContain('sender.unchanged(since: saved')
  expect(prepare).toContain('table.use(prepared)')
  expect(prepare).not.toMatch(/write\(|save\(|UserDefaults/)
  const locked = body(app, 'private func sendPrepared(')
  expect(locked).toMatch(
    /guard let prepared = table\.current\(basis: StoreNudges\.tableBasis\(\), link: generation, pairing: sender\.pairing\(\)\)/,
  )
  expect(prepare).toContain(
    'table.current(basis: basis, link: link, pairing: sender.pairing()) == nil',
  )
  expect(body(app, 'func prepareWatchIfWanted(')).toMatch(
    /let link = sender\.asked\(\),\s*WatchHereTable\.shared\.current\(basis: StoreNudges\.tableBasis\(\), link: link, pairing: sender\.pairing\(\)\) == nil/,
  )
  expect(locked).toContain('table.held.issue(')
  // Rows and Here sent while locked carry the typical estimate too.
  expect(prepare).toContain('cardId: card, ticket: token.ticket)')
  expect(locked).toContain(
    'WatchBooking.Issued(token: $0.token, generation: $0.generation, ticket: $0.ticket)',
  )
  expect(locked).toContain(
    'WatchBooking.Issued(token: token, generation: booking, ticket: WatchBooking.ticket(route))',
  )
  expect(locked).toContain('compact = WatchBooking.stamped(compact, tokens)')
  expect(locked).toContain('nudges.watchLive(at: now)')
  // A Here the table wasn't made for stays owed to the unlock.
  expect(locked).toMatch(
    /sender\.send\(tables, catalog: prepared\.catalog, generation: generation, recording: WatchBooking\.enabled\)\n\s*if shown\.stale \{ sender\.owe\(\) \}\n\s*return true/,
  )
  // Held tokens are saved at unlock before any purchase is booked.
  expect(body(app, 'func bookWatch(')).toMatch(
    /await self\.keepHeldTokens\(pairing: pairing, engine: engine\)\s*let before = try\? inbox\.reviewEvents\(\)\s*if await WatchBooking\.shared\.book\(/,
  )
  expect(body(app, 'private func keepHeldTokens(')).toMatch(
    /catch SpendFailure\.locked \{\s*WatchHereTable\.shared\.held\.putBack\(held\)/,
  )
  const sender = await source('earnrate/WatchSender.swift')
  expect(sender).toMatch(
    /AppModel\.shared\.bookWatch\(\)\s*AppModel\.shared\.prepareWatchIfWanted\(\)/,
  )
})

test('every change a trip’s table is dropped for drops the Watch’s too, and a place change', async () => {
  for (const file of [
    'earnrate/AppModel.swift',
    'earnrate/ApplePayLog.swift',
    'earnrate/StoreNudges.swift',
  ]) {
    const text = await source(file)
    const trips = text.match(
      /ShoppingSession\.shared\.invalidateTable\(\)\n\s*WatchHereTable\.shared\.invalidate\(\)/g,
    )
    expect(trips?.length).toBe(
      text.match(/ShoppingSession\.shared\.invalidateTable\(\)/g)?.length,
    )
  }
  const nudges = await source('earnrate/StoreNudges.swift')
  expect(body(nudges, 'private func changed(')).toContain(
    'WatchHereTable.shared.invalidate()',
  )
  // Places a look finds or drops change without `changed()`, and compare
  // once their nudges, which name each place's store, are in.
  expect(body(nudges, 'private func replaceNearby(')).toMatch(
    /let watched = watchPlaces\(\)[\s\S]*places = picked \+ kept \+ quiet\n\s*state\.places = places\n\s*state\.autoNudges = nudges\n\s*dropPrepared\(since: watched\)[\s\S]*AppModel\.shared\.updateNudges\(\)/,
  )
  expect(body(nudges, 'private func dropNearby(')).toMatch(
    /let watched = watchPlaces\(\)\n\s*places = picked\n\s*state\.places = places\n\s*state\.autoNudges = nil\n\s*let moved = dropPrepared\(since: watched\)[\s\S]*if moved \{ AppModel\.shared\.updateWatch\(\) \}/,
  )
  // Unlocked, a place change drops the table, made again at once. Locked,
  // it can't be made again: it stays for the places that didn't change
  // (`shown` checks each Here's place against it) and goes at the unlock.
  expect(body(nudges, 'private func dropPrepared(')).toMatch(
    /guard !WatchPrepared\.samePlaces\(watched, watchPlaces\(\)\) else \{ return false \}\n\s*if UIApplication\.shared\.isProtectedDataAvailable \{\s*preparedOwed = false\s*WatchHereTable\.shared\.invalidate\(\)\s*\} else \{\s*preparedOwed = true\s*\}\s*return true/,
  )
  expect(body(nudges, 'func unlockedIfOwed(')).toMatch(
    /guard preparedOwed else \{ return \}\s*preparedOwed = false\s*WatchHereTable\.shared\.invalidate\(\)/,
  )
  // A wallet read for the Watch settles what's owed before it prepares,
  // in case the unlock's notification never came.
  const send = body(
    await source('earnrate/AppModel.swift'),
    'private func sendWatch(',
  )
  expect(send).toMatch(
    /\} catch \{\s*sender\.owe\(\)\s*return\s*\}\s*StoreNudges\.shared\.unlockedIfOwed\(\)/,
  )
  expect(send.indexOf('StoreNudges.shared.unlockedIfOwed()')).toBeLessThan(
    send.indexOf('await prepareWatch('),
  )
  // Synchronous in the unlock's own notification, so before WatchSender's
  // work there, which runs in a Task and asks for a table only once none
  // is current.
  const unlock = nudges.search(
    /MainActor\.assumeIsolated \{\s*let nudges = StoreNudges\.shared\s*nudges\.reread\(\)\s*StoreNudges\.shared\.resumeShopping\(\)\s*StoreNudges\.shared\.unlockedIfOwed\(\)\s*nudges\.monitorRetry\.unlocked\(\)/,
  )
  expect(unlock).toBeGreaterThan(-1)
  expect(unlock).toBeLessThan(
    nudges.indexOf(
      'Task { @MainActor in await StoreNudges.shared.prepareTableIfWanted() }',
    ),
  )
  const start = await source('earnrate/Reminders.swift')
  expect(start).toMatch(
    /StoreNudges\.shared\.launch\(\)\s*WatchSender\.shared\.start\(\)/,
  )
  // The places read late (before the first unlock) aren't those a table was made for.
  expect(body(nudges, 'private func reread(')).toMatch(
    /places = state\.places[\s\S]*WatchHereTable\.shared\.invalidate\(\)\n\s*\}$/,
  )
  expect(body(nudges, 'func watchHere(')).toContain('WatchArrival.offered')
  expect(body(nudges, 'func watchPlaces(')).toContain('!$0.muted')
  const booking = await source('earnrate/WatchBooking.swift')
  expect(booking).toMatch(
    /static let retry: TimeInterval = 7 \* 24 \* 60 \* 60/,
  )
  expect(await source('earnrate/WatchHereTable.swift')).toMatch(
    /static let retry: TimeInterval = 7 \* 24 \* 60 \* 60/,
  )
  // The locked table's tokens go with the file's.
  expect(body(booking, 'func retire(')).toMatch(
    /try write\(kept\)\n\s*WatchHereTable\.shared\.invalidate\(\)\n\s*\}$/,
  )
  expect(body(booking, 'func reset(')).toMatch(
    /WatchHereTable\.shared\.held = WatchHeldTokens\(\)\n\s*WatchHereTable\.shared\.invalidate\(\)/,
  )
  expect(body(booking, 'func replaced(')).toContain(
    'WatchHereTable.shared.held = WatchHeldTokens()',
  )
  const adopt = body(booking, 'func adopt(')
  expect(adopt).toContain('$0["pairing"] as? String == pairing')
})

test('locked Here tokens are checked with the saved tokens against the current wallet', async () => {
  const booking = await source('earnrate/WatchBooking.swift')
  expect(body(booking, 'func adopt(')).toContain(
    'saved(current, engine: engine, adopting: adopted)',
  )
  expect(body(booking, 'func saved(')).toContain(
    '"tokens": kept.tokens + adopted',
  )
})
