import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  arrival,
  nearby,
  nudgeStop,
  shoppingTable,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  type NudgeLog,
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
const HOUR = 60 * 60 * 1000
const GOLD = {
  cards: [
    { id: 'amex-gold', enrolled: ['dunkin'] },
    { id: 'citi-double-cash' },
  ],
}
const RESERVE = {
  cards: [
    { id: 'amex-delta-skymiles-reserve', enrolled: ['rideshare'] },
    { id: 'citi-double-cash' },
  ],
}

const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

// Far enough apart that the stop rule's 250 m never joins two of them.
const spot = (i: number) => ({ latitude: 40 + i / 10, longitude: -74 })

const tripTable = (wallet: unknown, queries: string[]) =>
  shoppingTable({
    wallet,
    today: DAY,
    places: queries.map((query) => ({ id: query, query, exact: true })),
  })

const watched = (
  wallet: unknown,
  query: string,
  i: number,
  extra: Partial<NudgeStopPlace> = {},
): NudgeStopPlace => ({
  id: query,
  query,
  nudge: arrival({ query, kind: null, wallet, today: DAY }),
  exact: true,
  at: spot(i),
  ...extra,
})

const gold = tripTable(GOLD, ['Whole Foods Market'])
const wfRow = gold.stores['whole-foods']
const wf = watched(GOLD, 'Whole Foods Market', 0)

const live = (
  place: NudgeStopPlace,
  row: unknown,
  log: NudgeLog | null = null,
  now = NOW,
) => nudgeStop({ places: [place], now, day: DAY, log, live: { row } })

describe('one Lock Screen delivery per stop', () => {
  test('a stop shows its trip pick and counts one store event for its place', () => {
    expect(wfRow).toBeDefined()
    const stop = live(wf, wfRow)
    expect(stop).toMatchObject({
      show: true,
      quiet: null,
      id: 'Whole Foods Market',
      live: wfRow,
    })
    expect(stop.log.shown).toBe(1)
    expect(Object.keys(stop.log.places)).toEqual(['Whole Foods Market'])
    expect(stop.log.last).toMatchObject(spot(0))
  })

  test('a repeat callback for the same store is no second delivery', () => {
    const first = live(wf, wfRow)
    for (const later of [NOW + 60_000, NOW + 3 * HOUR]) {
      const again = live(wf, wfRow, first.log, later)
      expect(again).toMatchObject({ show: false, quiet: 'recent', live: null })
      expect(again.log.shown).toBe(1)
    }
  })

  test('a store at the same spot within the hour stays quiet', () => {
    const first = live(wf, wfRow)
    const next = live(
      { ...watched(GOLD, 'Whole Foods', 0), id: 'next door' },
      wfRow,
      first.log,
      NOW + 10 * 60_000,
    )
    expect(next).toMatchObject({ show: false, quiet: 'stop' })
    expect(next.log.shown).toBe(1)
  })

  test('several places at once show nothing and count nothing', () => {
    const stop = nudgeStop({
      places: [wf, watched(GOLD, 'Target', 1)],
      now: NOW,
      day: DAY,
      live: { row: wfRow },
    })
    expect(stop).toMatchObject({ show: false, quiet: 'several', live: null })
    expect(stop.log.shown).toBe(0)
  })

  test('a muted place shows nothing', () => {
    expect(live({ ...wf, muted: true }, wfRow).quiet).toBe('muted')
  })

  test('the banner path is as it was: no live field', () => {
    const banner = nudgeStop({ places: [wf], now: NOW, day: DAY })
    expect(banner.show).toBe(true)
    expect('live' in banner).toBe(false)
  })
})

describe('the pick must agree with the nudge as it is now', () => {
  test('no pick, or one for another day, store or card, is withheld', () => {
    const row = wfRow as NonNullable<typeof wfRow>
    const safeway = watched(GOLD, 'Safeway', 1)
    for (const [place, other] of [
      [wf, null],
      [wf, { ...row, keys: { ...row.keys, day: '2026-12-05' } }],
      [wf, { ...row, keys: { ...row.keys, cardId: 'citi-double-cash' } }],
      [wf, { ...row, keys: { ...row.keys, creditId: 'dunkin' } }],
      [wf, { ...row, line: 4 }],
      [safeway, row],
    ] as const) {
      const stop = live(place, other)
      expect(stop).toMatchObject({ show: false, quiet: 'withheld', live: null })
      expect(stop.log.shown).toBe(0)
      expect(stop.log.places).toEqual({})
    }
  })

  test('a place not named exactly, or known by its kind, gets no pick', () => {
    for (const place of [
      { ...wf, exact: false },
      (({ exact: _exact, ...rest }) => rest)(wf),
      { ...wf, kind: 'grocery.supermarket' },
    ])
      expect(live(place, wfRow).quiet).toBe('withheld')
  })

  test('a row the app sends without its nil fields still reads', () => {
    const row = wfRow as NonNullable<typeof wfRow>
    const keys = Object.fromEntries(
      Object.entries(row.keys).filter(([, v]) => v !== null),
    )
    expect(Object.keys(keys).length).toBeLessThan(Object.keys(row.keys).length)
    const stop = live(wf, { ...row, keys })
    expect(stop.show).toBe(true)
    expect(stop.live).toEqual(row)
  })
})

describe('a credit is said once a period across both deliveries', () => {
  const reserve = tripTable(RESERVE, ['Lyft', 'Uber'])
  const lyft = watched(RESERVE, 'Lyft', 1)
  const uber = watched(RESERVE, 'Uber', 2)
  const key = 'amex-delta-skymiles-reserve|rideshare|2026-12'

  test('a credit stop commits the credit with the stop', () => {
    expect(reserve.stores.lyft?.keys.creditId).toBe('rideshare')
    const stop = live(lyft, reserve.stores.lyft)
    expect(stop.show).toBe(true)
    expect(stop.log.credits).toEqual({ [key]: '2026-12-31' })
  })

  test('a credit said earlier in the trip is not said again', () => {
    const first = live(lyft, reserve.stores.lyft)
    const second = live(uber, reserve.stores.uber, first.log, NOW + 2 * HOUR)
    expect(second).toMatchObject({ show: false, live: null })
    expect(second.log.shown).toBe(1)
    expect(second.log.credits).toEqual({ [key]: '2026-12-31' })
  })

  test('a credit a banner said before the trip is not said on the Lock Screen', () => {
    const banner = nudgeStop({ places: [uber], now: NOW, day: DAY })
    expect(banner.log.credits).toEqual({ [key]: '2026-12-31' })
    const stop = live(lyft, reserve.stores.lyft, banner.log, NOW + 2 * HOUR)
    expect(stop).toMatchObject({ show: false, live: null })
    expect(stop.log.shown).toBe(1)
  })

  test('a pick whose credit the log has said since is withheld, not shown without it', () => {
    const dunkin = watched(GOLD, 'Dunkin', 3)
    const credit = dunkin.nudge?.credit
    expect(credit?.without?.card).toBe('Amex Gold')
    const row = {
      ...(wfRow as NonNullable<typeof wfRow>),
      store: "Dunkin'",
      keys: {
        day: DAY,
        merchantId: 'dunkin',
        cardId: 'amex-gold',
        ruleId: null,
        creditId: 'dunkin',
        capId: null,
        period: '2026-12',
        until: '2026-12-31',
      },
    }
    expect(live(dunkin, row).show).toBe(true)
    const said: NudgeLog = {
      places: {},
      day: DAY,
      shown: 0,
      credits: { [credit?.key ?? '']: credit?.until ?? '' },
    }
    expect(live(dunkin, row, said)).toMatchObject({
      show: false,
      quiet: 'withheld',
    })
  })

  test('a credit said in an earlier period is said again', () => {
    const old: NudgeLog = {
      places: {},
      day: DAY,
      shown: 0,
      credits: { [key.replace('2026-12', '2026-11')]: '2026-11-30' },
    }
    expect(live(lyft, reserve.stores.lyft, old).show).toBe(true)
  })
})

describe('three store events a day across both deliveries', () => {
  test('banners and Lock Screen stops share the count', () => {
    let log: NudgeLog | null = null
    for (const [i, query] of ['Safeway', 'Kroger'].entries()) {
      const banner = nudgeStop({
        places: [watched(GOLD, query, i + 1)],
        now: NOW + i * 2 * HOUR,
        day: DAY,
        log,
      })
      expect(banner.show).toBe(true)
      log = banner.log
    }
    const stop = live(wf, wfRow, log, NOW + 5 * HOUR)
    expect(stop.show).toBe(true)
    expect(stop.log.shown).toBe(3)
    const fourth = nudgeStop({
      places: [watched(GOLD, 'Publix', 5)],
      now: NOW + 7 * HOUR,
      day: DAY,
      log: stop.log,
    })
    expect(fourth).toMatchObject({ show: false, quiet: 'daily' })
    const full = { ...stop.log, shown: 3 }
    expect(
      live({ ...wf, id: 'another', at: spot(6) }, wfRow, full, NOW + 7 * HOUR)
        .quiet,
    ).toBe('daily')
  })
})

describe('Nudge me from Card for here keeps the exact name', () => {
  const rows = (name: string) =>
    nearby({
      places: [{ name, category: 'MKPOICategoryFoodMarket', meters: 40 }],
      wallet: GOLD,
      today: DAY,
    }).rows

  test('a store named exactly is exact; a department of it is not', () => {
    expect(rows('Whole Foods Market')[0]).toMatchObject({
      query: 'Whole Foods Market',
      exact: true,
    })
    expect(rows('Whole Foods Market Pharmacy')[0]).toMatchObject({
      query: 'Whole Foods Market',
      exact: false,
    })
    expect(
      nearby({
        places: [{ name: 'Rosa Deli', category: null, meters: 40 }],
        wallet: GOLD,
        today: DAY,
      }).rows.every((r) => !r.exact),
    ).toBe(true)
  })

  test('only the exact place added that way gets a table row', () => {
    const places = ['Whole Foods Market', 'Whole Foods Market Pharmacy'].map(
      (name, i) => {
        const [row] = rows(name)
        return {
          id: `p${String(i)}`,
          query: row?.query ?? '',
          kind: row?.kind ?? null,
          exact: row?.exact,
        }
      },
    )
    expect(shoppingTable({ wallet: GOLD, today: DAY, places }).places).toEqual([
      { id: 'p0', merchantId: 'whole-foods' },
    ])
  })

  test('the app carries it from the row to the watched place', async () => {
    const here = await swift('Here.swift')
    expect(here).toMatch(
      /Spot\(row\.title, place: row\.place, in: found, exact: row\.exact\)/,
    )
    const views = await swift('NudgeViews.swift')
    const button = views.slice(
      views.indexOf('struct NudgeButton'),
      views.indexOf('struct StoreNudgesSection'),
    )
    expect(button).toMatch(
      /StoreNudges\.shared\.add\(spot, query: query, kind: kind, exact: spot\.exact, max: text\.max\)/,
    )
    const nudges = await swift('StoreNudges.swift')
    expect(nudges).toMatch(
      /init\(_ place: WatchedPlace\) \{[^}]*exact = place\.exact/,
    )
    const models = await swift('Models.swift')
    const row = models.slice(models.indexOf('struct NearbyRow'))
    expect(row.slice(0, row.indexOf('\n}\n'))).toMatch(/let exact: Bool\?/)
  })
})

describe('the app commits a Lock Screen stop once, at dispatch', () => {
  test('no banner budget, and the log only after the update is sent', async () => {
    const source = await swift('StoreNudges.swift')
    const start = source.indexOf('private func live(')
    const body = source.slice(start, source.indexOf('\n    }\n', start))
    expect(body).not.toMatch(/Notices\./)
    expect(body).not.toMatch(/post\(/)
    expect(body).toMatch(/"live": \["row":/)
    expect(body).toMatch(/"exact": place\.exact == true/)
    const send = body.indexOf(
      'await session.show(pending, row: shown, still: stands)',
    )
    expect(send).toBeGreaterThan(0)
    const commit = body.indexOf('state.log =')
    expect(commit).toBeGreaterThan(send)
    expect(body.match(/state\.log =/g)).toHaveLength(1)
    expect(body.match(/save\(\)/g)).toHaveLength(1)
    expect(body.slice(send)).toMatch(
      /^await session\.show\(pending, row: shown, still: stands\) else \{ return \}\s*state\.log =/,
    )
    expect(body.indexOf('stands()')).toBeLessThan(send)
    expect(body.indexOf('session.arriving(')).toBeLessThan(
      body.indexOf('"nudgeStop"'),
    )
  })

  test('a stop is shown only while its trip and stop stand', async () => {
    const source = await swift('ShoppingSession.swift')
    const show = source.slice(source.indexOf('func show('))
    const body = show.slice(0, show.indexOf('\n    }\n'))
    expect(body).toMatch(
      /guard let self, self\.stands\(pending, on: trip\.id\), self\.stop == shown, still\(\) else \{ return \}\s*sent = await activities\.update\(/,
    )
    expect(body).toMatch(
      /await settled\(\)\s*if !sent, stop == shown \{ stop = nil \}/,
    )
    const stands = source.slice(source.indexOf('private func stands('))
    expect(stands.slice(0, stands.indexOf('\n    }\n'))).toMatch(
      /guard let trip, trip\.id == id, trip\.id == pending\.trip, time < trip\.deadline else \{ return false \}\s*return generation == pending\.generation && pending\.table == tableGeneration && pending\.expires > time/,
    )
    expect(source).toMatch(/if stop\?\.place == place \{ return nil \}/)
  })

  test('a stop counts as shown only when the system took its update', async () => {
    const source = await swift('ShoppingSession.swift')
    expect(source).toMatch(
      /func update\(_ id: String, _ state: ShoppingAttributes\.ContentState, stale: Date\?\) async -> Bool\n/,
    )
    const system = source.slice(
      source.indexOf('final class SystemShoppingActivities'),
    )
    const update = system.slice(system.indexOf('func update('))
    expect(update.slice(0, update.indexOf('\n    }\n'))).toMatch(
      /guard let trip = find\(id\), trip\.activityState == \.active \|\| trip\.activityState == \.stale else \{ return false \}[\s\S]*return true$/,
    )
    const show = source.slice(source.indexOf('func show('))
    expect(show.slice(0, show.indexOf('\n    }\n'))).toMatch(
      /sent = await activities\.update\(trip\.id, \.arrived\(row\.shown, link: shown\.link\), stale: pending\.expires\)\s*\}\s*await settled\(\)[\s\S]*return sent$/,
    )
    const checks = await swift('ShoppingChecks.swift')
    expect(checks).toMatch(
      /fake\.updating = \{ fake\.states\[id\] = \.dismissed \}\s*check\(!\(await session\.show\(pending, row: pick\(\)\)\)/,
    )
  })
})

describe('a stop left while its pick was decided is not sent', () => {
  test('the exit or departure is checked after the engine, before the update', async () => {
    const source = await swift('StoreNudges.swift')
    const start = source.indexOf('private func live(')
    const body = source.slice(start, source.indexOf('\n    }\n', start))
    expect(body).toMatch(
      /let stands = \{\s*still\(\) && !time\.expired && basis == Self\.tableBasis\(\)\s*&& !self\.gather\.left\(place\.id, since: pending\.arrived, epoch: begun, departed: self\.departures\.last\(near: place\.location, within: reach\)\)\s*\}/,
    )
    const check = body.indexOf('stands()')
    expect(check).toBeGreaterThan(body.indexOf('"nudgeStop"'))
    expect(check).toBeLessThan(body.indexOf('await session.show('))
    expect(body).toMatch(/await session\.show\([^)]*still: stands\)/)
  })
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// A top-level declaration from the app's source, up to its closing brace.
const declaration = (source: string, head: string) => {
  const start = source.indexOf(head)
  if (start < 0) throw new Error(`${head} not found`)
  let depth = 0
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    if (source[i] === '{') depth++
    else if (source[i] === '}' && --depth === 0)
      return source.slice(start, i + 1)
  }
  throw new Error(`${head} has no end`)
}

const HARNESS = `import CoreLocation
import Foundation

let t = Date(timeIntervalSince1970: 1_000_000)
let after = t.addingTimeInterval(30)
let before = t.addingTimeInterval(-30)
func line(_ label: String, _ value: Bool) { print("\\(label) \\(value)") }

var gather = ArrivalGather(epoch: 1)
line("nothing", gather.left("a", since: t, epoch: 1, departed: nil))
line("departed after", gather.left("a", since: t, epoch: 1, departed: after))
line("departed at", gather.left("a", since: t, epoch: 1, departed: t))
line("departed before", gather.left("a", since: t, epoch: 1, departed: before))
gather.leave("a", on: after, epoch: 1)
line("exited after", gather.left("a", since: t, epoch: 1, departed: nil))
line("exited elsewhere", gather.left("b", since: t, epoch: 1, departed: nil))
line("exited before", gather.left("a", since: after.addingTimeInterval(1), epoch: 1, departed: nil))

func place(_ id: String, exact: Bool?, muted: Bool = false) -> WatchedPlace {
    WatchedPlace(id: id, name: "Whole Foods Market", query: "Whole Foods Market", kind: nil,
                 latitude: 40, longitude: -74, muted: muted, exact: exact)
}
line("exact", WatchedPlace.pickable("a", in: [place("a", exact: true)]))
line("department", WatchedPlace.pickable("a", in: [place("a", exact: false)]))
line("unknown", WatchedPlace.pickable("a", in: [place("a", exact: nil)]))
line("muted", WatchedPlace.pickable("a", in: [place("a", exact: true, muted: true)]))
line("gone", WatchedPlace.pickable("a", in: [place("b", exact: true)]))
`

describe('a place named exactly when its pick was decided must still be', () => {
  test('the stop checks the place as it is now before sending', async () => {
    const source = await swift('StoreNudges.swift')
    const start = source.indexOf('private func live(')
    const body = source.slice(start, source.indexOf('\n    }\n', start))
    expect(body).toMatch(
      /let still = \{[^\n]*WatchedPlace\.pickable\(place\.id, in: self\.places\) \}/,
    )
    expect(body.indexOf('stands()')).toBeGreaterThan(
      body.indexOf('"nudgeStop"'),
    )
  })
})

describe.skipIf(!swiftc)('the app decides whether a stop stands', () => {
  let dir = ''
  let lines: string[] = []
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-lock-stop-'))
    const source = await swift('StoreNudges.swift')
    await writeFile(
      path.join(dir, 'Places.swift'),
      [
        'import CoreLocation',
        'import Foundation',
        declaration(source, 'nonisolated struct WatchedPlace'),
        declaration(source, 'struct ArrivalGather'),
        '',
      ].join('\n\n'),
    )
    await writeFile(path.join(dir, 'main.swift'), HARNESS)
    const run = promisify(execFile)
    await run(
      'xcrun',
      [
        'swiftc',
        '-swift-version',
        '5',
        '-o',
        path.join(dir, 'stands'),
        path.join(dir, 'Places.swift'),
        path.join(dir, 'main.swift'),
      ],
      { timeout: 180_000 },
    )
    lines = (await run(path.join(dir, 'stands'))).stdout.trim().split('\n')
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  test('a stop stands until left, and only for a place still named exactly', () => {
    expect(lines).toEqual([
      'nothing false',
      'departed after true',
      'departed at true',
      'departed before false',
      'exited after true',
      'exited elsewhere false',
      'exited before false',
      'exact true',
      'department false',
      'unknown false',
      'muted false',
      'gone false',
    ])
  })
})
