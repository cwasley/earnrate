import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  arrival,
  arrivals,
  nudgeStop,
  shoppingTable,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  watch,
  watchCount,
  type Arrival,
  type NudgeStopPlace,
} from '../ios/engine/entry.ts'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
useApplePoi(await loadApplePoi(undefined, catalog))
usePlaceWords(await loadPlaceWords(undefined, catalog))

const DAY = '2026-12-06'
const NOW = Date.UTC(2026, 11, 6, 18)
const GOLD = {
  cards: [
    { id: 'amex-gold', enrolled: ['dunkin'] },
    { id: 'citi-double-cash' },
  ],
}

const APP = path.join(ROOT, 'ios/earnrate')
const source = (file: string) => readFile(path.join(APP, file), 'utf8')
const run = promisify(execFile)
const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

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

const spot = (i: number) => ({ latitude: 40 + i / 10, longitude: -74 })

const place = (
  query: string,
  i = 0,
  extra: Partial<NudgeStopPlace> = {},
  wallet: unknown = GOLD,
): NudgeStopPlace => ({
  id: `${query}#${String(i)}`,
  query,
  nudge: arrival({ query, kind: null, wallet, today: DAY }),
  exact: true,
  at: spot(i),
  ...extra,
})

const stop = (places: NudgeStopPlace[], extra = {}) =>
  nudgeStop({ places, now: NOW, day: DAY, ...extra })

describe('a nudge names its store and card by id', () => {
  test('a store earnrate knows by name, the card it says to use and its credit’s fallback', () => {
    expect(
      arrival({ query: 'Whole Foods Market', wallet: GOLD, today: DAY }),
    ).toMatchObject({ merchantId: 'whole-foods', cardId: 'amex-gold' })
    const dunkin = arrival({ query: "Dunkin'", wallet: GOLD, today: DAY })
    expect(dunkin).toMatchObject({ merchantId: 'dunkin', cardId: 'amex-gold' })
    expect(dunkin?.credit?.without).toMatchObject({ cardId: 'amex-gold' })
  })

  test('a place known by its kind names no store; a store no card works at names no card', () => {
    const kind = arrival({
      query: "Rosa's Corner Market",
      kind: 'grocery.supermarket',
      wallet: GOLD,
      today: DAY,
    })
    expect(kind?.cardId).toBe('amex-gold')
    expect(kind?.merchantId).toBeUndefined()
    const costco = arrival({ query: 'Costco', wallet: GOLD, today: DAY })
    expect(costco?.merchantId).toBe('costco')
    expect(costco?.cardId).toBeUndefined()
  })

  test('a rental counter’s coverage card is never the card to pay with', () => {
    const hertz = arrival({
      query: 'Hertz',
      wallet: {
        cards: [{ id: 'amex-gold' }, { id: 'chase-sapphire-preferred' }],
      },
      today: DAY,
    })
    expect(hertz?.card).toBe('Sapphire Preferred')
    expect(hertz?.merchantId).toBe('hertz')
    expect(hertz?.cardId).toBeUndefined()
  })

  test('the picked places’ cache carries it for every period', () => {
    const { periods } = arrivals({
      places: [{ id: 'p', query: 'Whole Foods Market' }],
      wallet: GOLD,
      today: DAY,
    })
    expect(periods.length).toBe(2)
    for (const period of periods)
      expect(period.nudges.p).toMatchObject({ merchantId: 'whole-foods' })
  })
})

describe('a stop names one store for an action only when that’s safe', () => {
  const wf = place('Whole Foods Market')

  test('one store named exactly, with a card to pay with', () => {
    expect(stop([wf]).identity).toEqual({
      merchantId: 'whole-foods',
      cardId: 'amex-gold',
    })
    expect(
      stop([wf, place('Whole Foods Market', 1)]).identity,
      'two places of the same store',
    ).toEqual({ merchantId: 'whole-foods', cardId: 'amex-gold' })
  })

  test('none for a place not named exactly or known by its kind', () => {
    expect(stop([{ ...wf, exact: false }]).identity).toBeNull()
    const { exact: _exact, ...unchecked } = wf
    expect(stop([unchecked]).identity).toBeNull()
    const market = place("Rosa's Corner Market", 0, {
      kind: 'grocery.supermarket',
      nudge: arrival({
        query: "Rosa's Corner Market",
        kind: 'grocery.supermarket',
        wallet: GOLD,
        today: DAY,
      }),
    })
    const shown = stop([market])
    expect(shown.show).toBe(true)
    expect(shown.identity).toBeNull()
  })

  test('none beside another store, quiet or named in Also here', () => {
    const quiet = place('Target', 0, { nudge: null })
    const beside = stop([wf, quiet])
    expect(beside.show).toBe(true)
    expect(beside.identity).toBeNull()
    const also = stop([wf, place("Dunkin'", 0)])
    expect(also.nudge?.body).toContain('Also here')
    expect(also.identity).toBeNull()
    expect(
      stop([wf, { ...place('Whole Foods Market', 1), muted: true }]).identity,
    ).toBeNull()
  })

  test('none for a nudge with no card, or worked out before 1.8', () => {
    const costco = stop([place('Costco')])
    expect(costco.show).toBe(true)
    expect(costco.identity).toBeNull()
    const old = wf.nudge as Arrival
    const { merchantId: _m, cardId: _c, ...legacy } = old
    const before = stop([{ ...wf, nudge: legacy }])
    expect(before.show).toBe(true)
    expect(before.identity).toBeNull()
  })

  test('a credit’s fallback while the credit still runs names nothing; after its period, its own card', () => {
    const dunkin = place("Dunkin'")
    const credit = dunkin.nudge?.credit
    expect(credit).toBeDefined()
    const said = {
      places: {},
      day: DAY,
      shown: 0,
      credits: { [credit?.key ?? '']: credit?.until ?? '' },
    }
    const fallback = stop([dunkin], { log: said })
    expect(fallback.show).toBe(true)
    expect(fallback.nudge?.body).toBe(credit?.without?.body)
    expect(fallback.identity).toBeNull()
    expect(stop([dunkin]).identity).toEqual({
      merchantId: 'dunkin',
      cardId: 'amex-gold',
    })
    const after = nudgeStop({
      places: [dunkin],
      now: Date.UTC(2027, 0, 2, 18),
      day: '2027-01-02',
    })
    expect(after.show).toBe(true)
    expect(after.identity).toEqual({
      merchantId: 'dunkin',
      cardId: credit?.without?.cardId,
    })
  })
})

describe('the Lock Screen stop shares the nudge’s store and card', () => {
  const table = shoppingTable({
    wallet: GOLD,
    today: DAY,
    places: [{ id: 'a', query: 'Whole Foods Market', exact: true }],
  })
  const row = table.stores['whole-foods']
  const wf = place('Whole Foods Market')
  const live = (p: NudgeStopPlace) =>
    nudgeStop({ places: [p], now: NOW, day: DAY, live: { row } })

  test('its identity is the row’s, which is the nudge’s', () => {
    expect(row).toBeDefined()
    const shown = live(wf)
    expect(shown.show).toBe(true)
    expect(shown.identity).toEqual({
      merchantId: row?.keys.merchantId,
      cardId: row?.keys.cardId,
    })
    expect(shown.identity).toEqual({
      merchantId: wf.nudge?.merchantId,
      cardId: wf.nudge?.cardId,
    })
  })

  test('a nudge naming another store or card withholds the pick, whatever the name', () => {
    const nudge = wf.nudge as Arrival
    expect(
      live({ ...wf, nudge: { ...nudge, merchantId: 'costco' } }),
    ).toMatchObject({ show: false, quiet: 'withheld', identity: null })
    expect(
      live({ ...wf, nudge: { ...nudge, cardId: 'citi-double-cash' } }),
    ).toMatchObject({ show: false, quiet: 'withheld', identity: null })
    const { merchantId: _m, cardId: _c, ...legacy } = nudge
    expect(live({ ...wf, nudge: legacy }).show, 'by name before 1.8').toBe(true)
  })
})

describe('the Watch’s Here and its purchase go by the same store', () => {
  const seen = NOW - 60_000
  const here = (merchantId?: string) =>
    watch({
      wallet: GOLD,
      today: DAY,
      now: NOW,
      store: {
        query: 'Whole Foods Market',
        exact: true,
        seen,
        ...(merchantId === undefined ? {} : { merchantId }),
      },
    })

  test('Here names the nudge’s store, and This place when the name reads as another', () => {
    expect(here('whole-foods').compact.here).toMatchObject({
      label: 'Whole Foods Market',
      open: null,
      store: 'whole-foods',
    })
    expect(here('costco').compact.here).toMatchObject({
      label: 'This place',
      cardId: null,
      open: 'phone',
    })
    expect(
      here('costco').compact.here,
      'no store without a pick',
    ).not.toHaveProperty('store')
    expect(
      here('whole-foods').compact,
      'nothing more goes to the Watch',
    ).toEqual(here().compact)
  })

  test('a purchase books against the store the Watch showed, never one its name reads as now', () => {
    const route = here('whole-foods').routes.find((r) => r.rowId === 'here')
    expect(route).toMatchObject({
      merchantId: 'whole-foods',
      query: 'Whole Foods Market',
    })
    if (route === undefined) return
    const count = (r: typeof route) =>
      watchCount({ route: r, cents: 4200, day: DAY, wallet: GOLD, today: DAY })
    expect(count(route)).toMatchObject({
      ok: true,
      request: { merchantId: 'whole-foods', cardId: route.cardId },
    })
    expect(count({ ...route, merchantId: 'costco' })).toEqual({
      ok: false,
      reason: 'route',
    })
  })
})

describe('the app carries one store from the nudge to the Watch and Lock Screen', () => {
  test('Here, the prepared places and a trip’s new place take the nudge’s store', async () => {
    const nudges = await source('earnrate/StoreNudges.swift')
    expect(body(nudges, 'func merchantId(of id:')).toContain(
      'nudge(for: id, on: day)?.merchantId',
    )
    expect(body(nudges, 'private func hereArrived(')).toContain(
      'merchantId(of: place.id, on: day)',
    )
    expect(body(nudges, 'func watchPlaces(')).toContain(
      'merchantId: merchantId(of: $0.id, on: day)',
    )
    expect(body(nudges, 'func watchHere(')).toContain(
      'merchantId: merchantId(of: store.place, on: Day.text(now))',
    )
    expect(body(nudges, 'func watchStore(')).toContain(
      'merchantId(of: store.place, on: Day.text(now))',
    )
    expect(body(nudges, 'func watchHere(')).not.toContain('store.merchantId')
    expect(body(nudges, 'private func tripRow(')).toMatch(
      /guard place\.kind == nil, place\.exact == true else \{ return nil \}\s*if let store = merchantId\(of: place\.id, on: day\) \{ return session\.row\(store: store, on: day\) \}/,
    )
    expect(body(nudges, 'func useNudges(')).toMatch(
      /let watched = watchPlaces\(\)[\s\S]*if dropPrepared\(since: watched\) \{ AppModel\.shared\.updateWatch\(\) \}/,
    )
    expect(body(nudges, 'private func decide(')).toContain(
      '"exact": place.exact == true,',
    )
    const app = await source('earnrate/AppModel.swift')
    expect(body(app, 'private func prepareWatch(')).toContain(
      '"merchantId": orNull($0.merchantId)',
    )
  })
})

const HARNESS = `import Foundation

let legacy = """
{"periods":[{"from":"2026-10-01","until":"2026-12-31","nudges":{"a":{"title":"Dunkin'","body":"Use Amex Gold: its credit.","card":"Amex Gold","credit":{"key":"k","until":"2026-12-31","also":"also","without":{"body":"Use Amex Gold: 4x.","card":"Amex Gold"}}},"b":null},"quiet":{"b":"Your usual card is the best here."}}]}
"""
let current = """
{"periods":[{"from":"2026-10-01","until":"2026-12-31","nudges":{"a":{"title":"Dunkin'","body":"Use Amex Gold: its credit.","card":"Amex Gold","merchantId":"dunkin","cardId":"amex-gold","credit":{"key":"k","until":"2026-12-31","also":"also","without":{"body":"Use Amex Gold: 4x.","card":"Amex Gold","cardId":"amex-gold"}}}},"quiet":{}}]}
"""
struct Periods: Codable { let periods: [ArrivalPeriod] }
func json(_ value: Any) -> String {
    String(decoding: try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), as: UTF8.self)
}
for (label, text) in [("legacy", legacy), ("current", current)] {
    let read = try! JSONDecoder().decode(Periods.self, from: Data(text.utf8))
    let again = try! JSONDecoder().decode(Periods.self, from: JSONEncoder().encode(read))
    let a = read.periods[0].nudges["a"]!!
    let b = again.periods[0].nudges["a"]!!
    print("\\(label)|\\(a == b)|\\(a.merchantId ?? "-")|\\(a.cardId ?? "-")|\\(json(a.engine))")
    let later = a.on("2027-01-02")!
    print("\\(label) after|\\(later.body)|\\(later.merchantId ?? "-")|\\(later.cardId ?? "-")|\\(later.credit == nil)")
}

let t = Date(timeIntervalSince1970: 1_000_000)
var here = WatchArrival()
_ = here.arrived([("a", "Whole Foods Market", nil, "whole-foods", t)], now: t)
let field = here.field(at: t)!
print("field|" + field.keys.sorted().map { "\\($0)=\\(field[$0]!)" }.joined(separator: " "))
_ = here.arrived([("a", "Whole Foods Market", nil, nil, t.addingTimeInterval(5))], now: t.addingTimeInterval(5))
print("repeat|\\(here.store(at: t.addingTimeInterval(5))?.merchantId ?? "-")")
var unknown = WatchArrival()
_ = unknown.arrived([("b", "Corner Cafe", "dining", nil, t)], now: t)
print("unknown|" + unknown.field(at: t)!.keys.sorted().joined(separator: ","))
`

describe.skipIf(!swiftc)('the phone’s nudge files', () => {
  let dir = ''
  let lines: string[] = []
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-watch-nudge-'))
    const models = await source('earnrate/Models.swift')
    const types = [
      body(models, 'nonisolated struct Arrival: Codable, Hashable {'),
      body(models, 'nonisolated struct ArrivalPeriod: Codable {'),
    ].join('\n\n')
    await Promise.all([
      writeFile(path.join(dir, 'main.swift'), HARNESS),
      writeFile(
        path.join(dir, 'Arrival.swift'),
        `import Foundation\n\n${types}\n`,
      ),
    ])
    await run(
      'xcrun',
      [
        'swiftc',
        '-swift-version',
        '5',
        '-o',
        path.join(dir, 'nudge'),
        path.join(dir, 'Arrival.swift'),
        path.join(APP, 'earnrate/WatchArrival.swift'),
        path.join(APP, 'earnrate/PreviewFeatures.swift'),
        path.join(dir, 'main.swift'),
      ],
      { timeout: 180_000 },
    )
    lines = (await run(path.join(dir, 'nudge'))).stdout.trim().split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  test('a file from before 1.8 reads and writes back as it was, with no ids', () => {
    expect(lines[0]).toBe(
      'legacy|true|-|-|{"body":"Use Amex Gold: its credit.","card":"Amex Gold","credit":{"also":"also","key":"k","until":"2026-12-31","without":{"body":"Use Amex Gold: 4x.","card":"Amex Gold"}},"title":"Dunkin\'"}',
    )
    expect(lines[1]).toBe('legacy after|Use Amex Gold: 4x.|-|-|true')
  })

  test('the ids round-trip, go back to the engine, and the credit’s fallback keeps the store', () => {
    expect(lines[2]).toBe(
      'current|true|dunkin|amex-gold|{"body":"Use Amex Gold: its credit.","card":"Amex Gold","cardId":"amex-gold","credit":{"also":"also","key":"k","until":"2026-12-31","without":{"body":"Use Amex Gold: 4x.","card":"Amex Gold","cardId":"amex-gold"}},"merchantId":"dunkin","title":"Dunkin\'"}',
    )
    expect(lines[3]).toBe(
      'current after|Use Amex Gold: 4x.|dunkin|amex-gold|true',
    )
  })

  test('Here sends the engine the nudge’s store, kept from the stop’s first report', () => {
    expect(lines[4]).toBe(
      'field|merchantId=whole-foods query=Whole Foods Market seen=1000000000',
    )
    expect(lines[5]).toBe('repeat|whole-foods')
    expect(lines[6]).toBe('unknown|kind,query,seen')
  })
})
