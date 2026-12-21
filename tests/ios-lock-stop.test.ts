import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  nearby,
  shoppingTable,
  useApplePoi,
  useCatalog,
  usePlaceWords,
} from '../ios/engine/entry.ts'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
useApplePoi(await loadApplePoi(undefined, catalog))
usePlaceWords(await loadPlaceWords(undefined, catalog))

const DAY = '2026-12-06'
const GOLD = {
  cards: [
    { id: 'amex-gold', enrolled: ['dunkin'] },
    { id: 'citi-double-cash' },
  ],
}
const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swift = (file: string) => readFile(path.join(SWIFT, file), 'utf8')

test('an unshown shopping batch reaches the banner decision together', async () => {
  const source = await swift('StoreNudges.swift')
  const live = declaration(source, 'private func live(')
  expect(live).toContain(
    'await session.show(pending, stores: stores, still: stands)',
  )
  expect(live).not.toMatch(/Notices\.|nudgeStop|state\.log|post\(/)
  const arrival = declaration(source, 'private func arrived(at batch:')
  expect(arrival).toMatch(
    /let fallback = await self\.live[\s\S]*guard let fallback, self\.on else \{ return \}\s*stores = fallback[\s\S]*await self\.decide\(stores,/,
  )
  expect(live).toMatch(
    /guard !stores\.isEmpty else \{ return candidates\.filter \{ !hasLeft\(\$0\) \} \}/,
  )
  expect(live).toMatch(
    /await session\.show[^\n]*else \{ return nil \}\s*hereChanged\(true\)\s*return nil/,
  )
  expect(declaration(source, 'private func decide(')).not.toContain(
    '!ShoppingSession.shared.running',
  )
})

describe('Alert me here from Card for here keeps the exact name', () => {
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
    expect(source).toMatch(
      /if stop\?\.places == Set\(arrivals\.keys\) \{ return nil \}/,
    )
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
      /sent = await activities\.update\(trip\.id, shown\.state, stale: pending\.expires\)\s*\}\s*await settled\(\)[\s\S]*return sent$/,
    )
    const checks = await swift('ShoppingChecks.swift')
    expect(checks).toMatch(
      /fake\.updating = \{ fake\.states\[id\] = \.dismissed \}\s*check\(!\(await show\(session, pending, row: pick\(\)\)\)/,
    )
  })
})

describe('a stop left while its pick was decided is not sent', () => {
  test('the exit or departure is checked after the engine, before the update', async () => {
    const source = await swift('StoreNudges.swift')
    const start = source.indexOf('private func live(')
    const body = source.slice(start, source.indexOf('\n    }\n', start))
    expect(body).toContain('let arrived = pending.arrivals[place.id]')
    expect(body).toMatch(
      /self\.gather\.left\(place\.id, since: arrived, epoch: begun, departed: self\.departures\.last\(near: place\.location, within: reach\)\)/,
    )
    const check = body.indexOf('stands()')
    expect(check).toBeGreaterThan(body.indexOf('await tripRow('))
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
    expect(body).toContain('WatchedPlace.pickable(place.id, in: self.places)')
    expect(body.indexOf('stands()')).toBeGreaterThan(
      body.indexOf('await tripRow('),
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
