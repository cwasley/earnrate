import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import {
  arrival,
  lockPick,
  nudgeStores,
  nudgeTargets,
  nudgeWatch,
  shoppingStore,
  shoppingTable,
  useApplePoi,
  useCatalog,
  usePlaceWords,
} from '../ios/engine/entry.ts'
import * as lock from '../ios/engine/lock-pick.ts'
import { LOCK_LINE_MAX, shoppingTableFor } from '../ios/engine/lock-pick.ts'
import {
  loadApplePoi,
  loadCatalog,
  loadPlaceWords,
  loadWallet,
} from '../src/data/load.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
useApplePoi(await loadApplePoi(undefined, catalog))
usePlaceWords(await loadPlaceWords(undefined, catalog))
const nine = await loadWallet(EXAMPLE_WALLET)
const TODAY = '2026-12-06'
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

const placesOf = (queries: string[]) =>
  queries.map((query, i) => ({ id: `place-${String(i)}`, query, exact: true }))
const table = (wallet: unknown, queries: string[], extra: object = {}) =>
  shoppingTable({ wallet, today: TODAY, places: placesOf(queries), ...extra })
const shown = (t: ReturnType<typeof shoppingTable>, id: string) => {
  const row = t.stores[id]
  return row && [row.store, row.name, row.line, row.limit]
}

test('golden: a watched place finds the pick its store would show', () => {
  const t = table(GOLD, [
    'Whole Foods Market',
    'Target',
    'Dunkin',
    'Whole Foods',
    'In-N-Out',
  ])
  expect(t.day).toBe(TODAY)
  expect(t.places).toEqual([
    { id: 'place-0', merchantId: 'whole-foods' },
    { id: 'place-1', merchantId: 'target' },
    { id: 'place-3', merchantId: 'whole-foods' },
    { id: 'place-4', merchantId: 'in-n-out' },
  ])
  expect(t.stores.target?.keys.cardId).toBe('citi-double-cash')
  expect(shown(t, 'whole-foods')).toEqual([
    'Whole Foods Market',
    'Amex Gold',
    '4x Amex Membership Rewards',
    'Up to $25,000 of spending a calendar year.',
  ])
  expect(t.stores['whole-foods']?.art).toMatchObject({ light: true })
  expect(shown(t, 'in-n-out')).toEqual([
    'In-N-Out Burger',
    'Amex Gold',
    '4x Amex Membership Rewards',
    'Up to $50,000 of spending a calendar year.',
  ])
})

test('JetBlue dining has no row while its payment warning applies', () => {
  const wallet = {
    cards: [{ id: 'barclays-jetblue-plus' }, { id: 'capital-one-quicksilver' }],
    valuations: { 'trueblue-points': 1.35 },
  }
  const query = 'In-N-Out'
  expect(arrival({ query, wallet, today: TODAY })?.cardId).toBe(
    'barclays-jetblue-plus',
  )
  expect(table(wallet, [query]).places).toEqual([])

  const updated = structuredClone(catalog)
  const dining = updated.cards
    .find((card) => card.id === 'barclays-jetblue-plus')
    ?.rules.find((rule) => rule.id === 'restaurants')
  if (!dining?.note) throw new Error('Missing JetBlue dining note')
  try {
    dining.note = 'A digital wallet may earn the base rate.'
    useCatalog(updated)
    expect(table(wallet, [query]).stores['in-n-out']).toBeUndefined()

    dining.note = 'Restaurants and fast food, by category code.'
    useCatalog(updated)
    expect(shown(table(wallet, [query]), 'in-n-out')).toEqual([
      'In-N-Out Burger',
      'JetBlue Plus',
      '2x JetBlue TrueBlue points',
      null,
    ])
  } finally {
    useCatalog(catalog)
  }
})

test('a row is the lock pick for its store, made from the same wallet', () => {
  for (const wallet of [GOLD, RESERVE, nine]) {
    const targets = nudgeTargets({ wallet, today: TODAY })
    const t = table(wallet, ['Whole Foods Market', 'Lyft', 'Uber', 'Shell'], {
      targets,
    })
    for (const [id, row] of Object.entries(t.stores)) {
      const merchant = [
        ...catalog.merchants.overrides,
        ...catalog.merchants.seed,
      ].find((m) => m.id === id)
      expect(merchant).toBeDefined()
      const { pick } = lockPick({
        query: merchant?.name ?? '',
        merchantId: id,
        wallet,
        today: TODAY,
      })
      expect(pick).not.toBeNull()
      const { cardId: _card, ...shownPick } = pick ?? { cardId: '' }
      const { art: _art, ...rest } = row
      expect(rest).toEqual(shownPick)
    }
  }
})

test('a credit row carries its period', () => {
  const t = table(RESERVE, ['Lyft', 'Uber'])
  expect(t.places.map((p) => p.merchantId)).toEqual(['lyft', 'uber'])
  expect(shown(t, 'lyft')).toEqual([
    'Lyft',
    'Delta SkyMiles Reserve American Express',
    'Uber, Lyft, Curb and Alto credit: up to $10 this month',
    'U.S. rides with Uber, Lyft, Curb or Alto.',
  ])
  expect(t.stores.lyft?.keys).toMatchObject({
    creditId: 'rideshare',
    period: '2026-12',
  })
})

test('successive tables use the current place mapping, wallet, and credit month', () => {
  const first = table(RESERVE, ['Lyft', 'Uber', 'Costco'])
  expect(first.places).toEqual([
    { id: 'place-0', merchantId: 'lyft' },
    { id: 'place-1', merchantId: 'uber' },
  ])
  expect(first.stores.lyft?.keys.period).toBe('2026-12')

  const changed = table(RESERVE, [], {
    places: [
      { id: 'place-0', query: 'Uber', exact: true },
      { id: 'place-1', query: 'Lyft', exact: true, muted: true },
      { id: 'place-2', query: 'Costco', exact: true },
    ],
  })
  expect(changed.places).toEqual([{ id: 'place-0', merchantId: 'uber' }])
  expect(changed.stores.uber).toEqual(first.stores.uber)
  expect(changed.stores.lyft).toBeUndefined()
  expect(changed.stores.costco).toBeUndefined()

  const nextMonth = table(RESERVE, ['Uber'], { today: '2027-01-01' })
  expect(nextMonth.stores.uber?.keys.period).toBe('2027-01')

  const spent = {
    cards: [
      {
        id: 'amex-delta-skymiles-reserve',
        enrolled: ['rideshare'],
        credit_usage: { rideshare: { period: '2026-12', used: 10 } },
      },
      ...RESERVE.cards.slice(1),
    ],
  }
  const afterUse = table(spent, ['Uber'])
  expect(afterUse.stores.uber?.keys.creditId).toBeNull()
  expect(afterUse.stores.uber?.keys.cardId).toBe('citi-double-cash')
})

test('a place rebuild reuses picks and misses until the time zone or catalog changes', () => {
  const wallet = {
    cards: [{ id: 'barclays-jetblue-plus' }, { id: 'capital-one-quicksilver' }],
    valuations: { 'trueblue-points': 1.35 },
  }
  const picks = vi.spyOn(lock, 'lockPickFor')
  const zone = 'America/Los_Angeles'
  try {
    const first = table(wallet, ['Whole Foods Market', 'In-N-Out'], { zone })
    expect(first.places).toEqual([{ id: 'place-0', merchantId: 'whole-foods' }])
    expect(picks).toHaveBeenCalledTimes(2)

    picks.mockClear()
    const changed = table(wallet, ['In-N-Out', 'Whole Foods'], { zone })
    expect(changed.places).toEqual([
      { id: 'place-1', merchantId: 'whole-foods' },
    ])
    expect(changed.stores).toEqual(first.stores)
    expect(picks).not.toHaveBeenCalled()

    const away = { zone: 'America/New_York' }
    expect(table(wallet, ['Whole Foods', 'In-N-Out'], away)).toEqual(first)
    expect(picks).toHaveBeenCalledTimes(2)

    picks.mockClear()
    useCatalog(catalog, 'cache-test-update')
    expect(table(wallet, ['Whole Foods', 'In-N-Out'], away)).toEqual(first)
    expect(picks).toHaveBeenCalledTimes(2)
  } finally {
    picks.mockRestore()
    useCatalog(catalog)
  }
})

test('uses an eligible card at Costco and skips muted and inexact places', () => {
  const rental = {
    cards: [{ id: 'chase-ink-business-cash' }, { id: 'citi-double-cash' }],
  }
  expect(
    arrival({ query: 'Hertz', wallet: rental, today: TODAY })?.body,
  ).toMatch(/primary rental car coverage/)
  expect(table(rental, ['Hertz', 'Enterprise']).places).toEqual([])

  const visa = {
    cards: [{ id: 'citi-double-cash' }, { id: 'chase-sapphire-preferred' }],
  }
  expect(
    arrival({ query: 'Costco', wallet: visa, today: TODAY })?.body,
  ).toMatch(/takes only Visa/)
  expect(
    lockPick({ query: 'Costco', wallet: visa, today: TODAY }).pick,
  ).not.toBeNull()
  const targets = nudgeTargets({ wallet: visa, today: TODAY })
  expect(Object.keys(targets.periods[0]?.stores ?? {})).toContain('costco')
  const costco = table(visa, ['Costco'], { targets })
  expect(costco.places).toEqual([{ id: 'place-0', merchantId: 'costco' }])
  expect(costco.stores.costco?.keys.cardId).toBe('chase-sapphire-preferred')

  const t = shoppingTable({
    wallet: GOLD,
    today: TODAY,
    places: [
      { id: 'kind', query: 'Whole Foods Market', kind: 'grocery', exact: true },
      { id: 'muted', query: 'Whole Foods Market', muted: true, exact: true },
      { id: 'unknown', query: 'Corner Grocer', exact: true },
      { id: 'near', query: 'Whole Foods Mkt', exact: true },
    ],
  })
  expect(t.places).toEqual([])
})

test('a place Apple Maps names as part of a store gets no row, by either way it was watched', () => {
  const found = [
    {
      name: 'Whole Foods Market Pharmacy',
      category: 'MKPOICategoryPharmacy',
      meters: 100,
    },
    {
      name: 'Whole Foods Market',
      category: 'MKPOICategoryFoodMarket',
      meters: 120,
    },
  ]
  const targets = nudgeTargets({ wallet: GOLD, today: TODAY })
  const picked = nudgeStores({ places: found }).everyday
  const auto = nudgeWatch({ places: found, targets }).rows
  for (const rows of [picked, auto]) {
    expect(rows.map((r) => [r.place, r.query, r.exact])).toEqual([
      [0, 'Whole Foods Market', false],
      [1, 'Whole Foods Market', true],
    ])
    const t = shoppingTable({
      wallet: GOLD,
      today: TODAY,
      places: rows.map((r) => ({
        id: String(r.place),
        query: r.query,
        kind: r.kind,
        exact: r.exact,
      })),
    })
    expect(t.places).toEqual([{ id: '1', merchantId: 'whole-foods' }])
  }
  expect(
    shoppingStore({ query: 'Whole Foods Market Pharmacy' }).merchantId,
  ).toBeNull()
})

test('primary rental coverage skips rate picks for watched and targeted counters', () => {
  const wallet = {
    cards: [{ id: 'chase-sapphire-preferred' }, { id: 'citi-double-cash' }],
  }
  const targets = nudgeTargets({ wallet, today: TODAY })
  expect(targets.periods[0]?.stores.avis?.body).toContain(
    'primary rental car coverage',
  )
  const picks = vi.spyOn(lock, 'lockPickFor')
  try {
    expect(table(wallet, [], { targets }).stores.avis).toBeUndefined()
    expect(table(wallet, ['Avis']).places).toEqual([])
    expect(
      picks.mock.calls.some(([input]) => input.candidate.merchantId === 'avis'),
    ).toBe(false)
  } finally {
    picks.mockRestore()
  }
})

test('a rental counter gets a row when its nudge is about the rate, not coverage', () => {
  const select = {
    cards: [
      { id: 'chase-ihg-one-rewards-premier-select' },
      { id: 'citi-double-cash' },
    ],
  }
  expect(arrival({ query: 'Hertz', wallet: select, today: TODAY })?.card).toBe(
    'IHG Premier Select',
  )
  const t = table(select, ['Hertz'])
  expect(t.places).toEqual([{ id: 'place-0', merchantId: 'hertz' }])
  expect(shown(t, 'hertz')).toEqual([
    'Hertz',
    'IHG One Rewards Premier Select',
    '6x IHG One Rewards points',
    null,
  ])
})

test('nothing without a usable wallet, or abroad', () => {
  const none = { day: TODAY, places: [], stores: {} }
  for (const wallet of [
    undefined,
    null,
    { cards: [] },
    { cards: [{ id: 'no-such-card' }] },
    'wallet',
  ])
    expect(table(wallet, ['Whole Foods Market'])).toEqual(none)
  expect(table(GOLD, ['Whole Foods Market'], { abroad: true })).toEqual(none)
})

test('stores with nudges precede at most nine hour-only places', () => {
  const targets = nudgeTargets({ wallet: GOLD, today: TODAY })
  const places = [
    'Chick-fil-A',
    'Chipotle',
    'McDonald’s',
    'In-N-Out',
    'Taco Bell',
    'Starbucks',
    'Subway',
    'Wendy’s',
    'Burger King',
    'Panera Bread',
    'Pizza Hut',
    'KFC',
  ].flatMap((name, i) =>
    [1, 2].map((n) => ({
      name,
      category: 'MKPOICategoryRestaurant',
      meters: 10 * i + n,
    })),
  )
  places.push({
    name: 'Whole Foods Market',
    category: 'MKPOICategoryFoodMarket',
    meters: 400,
  })
  const { rows } = nudgeWatch({ places, targets, shopping: true })
  expect(rows[0]?.query).toBe('Whole Foods Market')
  expect(rows.filter((row) => row.shoppingOnly)).toHaveLength(9)
})

test('an exact store found during shopping can show the usual card without a nudge', () => {
  const wallet = { cards: [{ id: 'citi-double-cash' }] }
  const targets = nudgeTargets({ wallet, today: TODAY })
  expect(targets.shoppingKinds).toContain('MKPOICategoryFoodMarket')
  const places = ['Whole Foods Market', 'Whole Foods Market Pharmacy'].map(
    (name, meters) => ({ name, meters, category: 'MKPOICategoryFoodMarket' }),
  )
  expect(nudgeWatch({ places, targets }).rows).toEqual([])
  const { rows } = nudgeWatch({ places, targets, shopping: true })
  expect(rows).toMatchObject([{ place: 0, exact: true, shoppingOnly: true }])
  const t = table(
    wallet,
    rows.map((row) => row.query),
    { targets },
  )
  expect(t.stores['whole-foods']?.keys.cardId).toBe('citi-double-cash')
  expect(t.stores['whole-foods']?.line).toBe('2% cash back')
})

test('restaurant discovery is limited to shopping and prepares the everyday card', () => {
  const wallet = { cards: [{ id: 'citi-double-cash' }] }
  const targets = nudgeTargets({ wallet, today: TODAY })
  const category = 'MKPOICategoryRestaurant'
  const places = [{ name: 'Chick-fil-A', category, meters: 40 }]
  expect(targets.kinds).not.toContain(category)
  expect(targets.shoppingKinds).toContain(category)
  expect(nudgeWatch({ places, targets }).rows).toEqual([])
  expect(nudgeWatch({ places, targets, shopping: true }).rows).toMatchObject([
    { query: 'Chick-fil-A', exact: true, shoppingOnly: true },
  ])
  const t = table(wallet, [], { targets })
  expect(t.places).toEqual([])
  expect(
    table(wallet, [], { targets: { ...targets, shoppingKinds: [] } }).stores,
  ).toEqual({})
  expect(t.stores['chick-fil-a']?.keys.cardId).toBe('citi-double-cash')
})

test('a restaurant is prepared before the wallet locks whichever card wins there', () => {
  const targets = nudgeTargets({ wallet: GOLD, today: TODAY })
  const t = table(GOLD, [], { targets })
  expect(t.stores['chick-fil-a']?.keys.cardId).toBe('amex-gold')
})

describe('lookups', () => {
  const targets = nudgeTargets({ wallet: GOLD, today: TODAY })
  const t = table(GOLD, [], { targets })

  test('a store automatic nudges watch is found by the name of a place found later', () => {
    expect(t.places).toEqual([])
    const { merchantId } = shoppingStore({ query: 'Whole Foods' })
    expect(merchantId).toBe('whole-foods')
    expect(t.stores[merchantId ?? '']?.name).toBe('Amex Gold')
  })

  test('only an exact name finds a store, and never a kind', () => {
    expect(shoppingStore({ query: '  whole foods market ' }).merchantId).toBe(
      'whole-foods',
    )
    for (const request of [
      { query: 'Whole Foods Mkt' },
      { query: 'Grocery store' },
      { query: 'Whole Foods Market', kind: 'grocery' },
      { query: '' },
    ])
      expect(shoppingStore(request).merchantId).toBeNull()
  })
})

describe('targets and places from any app', () => {
  const targets = nudgeTargets({ wallet: GOLD, today: TODAY })
  const stores = Object.keys(
    table(GOLD, [], { targets: { ...targets, shoppingKinds: [] } }).stores,
  )

  test('targets saved before 1.4 still name their stores', () => {
    expect(stores).toContain('whole-foods')
    expect(stores).toContain('trader-joes')
    const old = {
      kinds: targets.kinds,
      search: targets.search,
      watching: targets.watching,
      periods: targets.periods.map(({ from, until, kinds, stores: s }) => ({
        from,
        until,
        kinds,
        stores: s,
      })),
    }
    expect(Object.keys(table(GOLD, [], { targets: old }).stores)).toEqual(
      stores,
    )
  })

  test('targets for another quarter, an unknown store or a damaged file give no row', () => {
    const later = {
      ...targets,
      periods: targets.periods.filter((p) => p.from > TODAY),
      shoppingKinds: [],
    }
    for (const damaged of [
      later,
      {
        periods: [
          {
            from: TODAY,
            until: TODAY,
            stores: { 'no-such-store': { title: 'x', body: 'y' } },
          },
        ],
      },
      {
        periods: [
          { from: TODAY, until: TODAY, stores: { 'whole-foods': null } },
        ],
      },
      { periods: 'soon' },
      { periods: [null, 4] },
      [],
      'targets',
      null,
    ])
      expect(table(GOLD, [], { targets: damaged }).stores).toEqual(
        table(GOLD, []).stores,
      )
  })

  test('places as the app saves them, and broken ones, read without a throw', () => {
    const saved = [
      {
        id: 'A',
        name: 'Whole Foods',
        query: 'Whole Foods Market',
        latitude: 37.7,
        longitude: -122.4,
        muted: false,
        exact: true,
      },
      {
        id: 'B',
        name: 'Whole Foods',
        query: 'Whole Foods Market',
        kind: null,
        auto: true,
        muted: false,
        exact: true,
      },
      {
        id: 'saved-before-exact',
        name: 'Whole Foods Market',
        query: 'Whole Foods Market',
        muted: false,
      },
      { id: 'C', query: 'Whole Foods Market', exact: false },
      { id: 'A', query: 'Target' },
      { query: 'Whole Foods Market' },
      { id: 4, query: 'Whole Foods Market' },
      null,
      'Whole Foods Market',
    ]
    expect(
      shoppingTable({ wallet: GOLD, today: TODAY, places: saved }).places,
    ).toEqual([
      { id: 'A', merchantId: 'whole-foods' },
      { id: 'B', merchantId: 'whole-foods' },
    ])
    for (const places of [undefined, null, {}, 'places'])
      expect(
        shoppingTable({ wallet: GOLD, today: TODAY, places }).places,
      ).toEqual([])
  })
})

describe('cost', () => {
  const queries = [
    'Whole Foods Market',
    'Whole Foods',
    'Target',
    'Costco',
    'Shell',
    'Chevron',
    'Kroger',
    'Safeway',
    'Trader Joe’s',
    'Walgreens',
    'CVS',
    'Home Depot',
    'Lowe’s',
    'Best Buy',
    'Starbucks',
    'Dunkin',
    'Lyft',
    'Uber',
    'Lululemon',
    'Exxon',
  ]
  const targets = nudgeTargets({ wallet: nine, today: TODAY })
  const wholeFoods = table(GOLD, ['Whole Foods Market']).stores['whole-foods']
  if (wholeFoods === undefined) throw new Error('no Whole Foods row')

  test('the table is made quickly and stays small', () => {
    const started = performance.now()
    const t = table(nine, queries, { targets })
    const ms = performance.now() - started
    const bytes = JSON.stringify(t).length
    console.info(
      `shoppingTable: ${String(Object.keys(t.stores).length)} stores, ${String(t.places.length)} places, ${String(bytes)} bytes, ${ms.toFixed(0)} ms`,
    )
    expect(Object.keys(t.stores).length).toBeGreaterThan(0)
    expect(ms).toBeLessThan(5000)
    expect(bytes).toBeLessThan(120_000)
    for (const row of Object.values(t.stores)) {
      const { keys: _keys, ...display } = row
      expect(JSON.stringify(display).length).toBeLessThan(600)
      expect(row.line.length).toBeLessThanOrEqual(LOCK_LINE_MAX)
      expect(row.limit?.length ?? 0).toBeLessThanOrEqual(LOCK_LINE_MAX)
      for (const text of [row.store, row.name, row.line, row.limit ?? ''])
        expect(text).not.toMatch(
          /[a-z0-9]+-[a-z0-9-]+|\bundefined\b|\bnull\b|−/,
        )
    }
  })

  test('a store is worked out once, however many places are it', () => {
    const asked: string[] = []
    const t = shoppingTableFor({
      day: TODAY,
      places: [
        { id: 'a', query: 'Whole Foods', exact: true },
        { id: 'b', query: 'Whole Foods Market', exact: true },
        { id: 'c', query: 'Trader Joes', exact: true },
      ],
      stores: ['whole-foods', 'trader-joes', 'kroger', 'kroger'],
      named: (query) =>
        query.startsWith('Whole') ? 'whole-foods' : 'trader-joes',
      row: (id) => {
        asked.push(id)
        return id === 'trader-joes'
          ? null
          : { ...wholeFoods, keys: { ...wholeFoods.keys, merchantId: id } }
      },
    })
    expect(asked).toEqual(['whole-foods', 'trader-joes', 'kroger'])
    expect(t.places.map((p) => p.id)).toEqual(['a', 'b'])
    expect(Object.keys(t.stores)).toEqual(['kroger', 'whole-foods'])
  })
})

const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0
const SWIFT = path.join(ROOT, 'ios/earnrate')
const HARNESS = `import Foundation

let args = CommandLine.arguments
let data = FileManager.default.contents(atPath: args[1])!
guard let table = ShoppingTable(data, generation: 3) else {
    print("unreadable")
    exit(0)
}
print("empty \\(table.isEmpty)")
for ask in args.dropFirst(2) {
    let parts = ask.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
    let generation = Int(parts[3])!
    let row = parts[0] == "place"
        ? table.row(place: parts[1], on: parts[2], generation: generation)
        : table.row(store: parts[1], on: parts[2], generation: generation)
    print("\\(ask) \\(row.map { "\\($0.name) | \\($0.line) | \\($0.limit ?? "-") | \\($0.art.color)" } ?? "none")")
}
let fields = ShoppingTable.fields(
    places: [(id: "A", query: "Whole Foods Market", kind: nil, muted: false, exact: true)],
    targets: "{\\"periods\\":[]}",
    day: "${TODAY}",
    zone: "UTC",
    abroad: false
)
let sent = try! JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])
print(String(decoding: sent, as: UTF8.self))
`

describe.skipIf(!swiftc)('the app decodes the table', () => {
  let dir = ''
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'earnrate-lock-table-'))
    const drawing = await readFile(
      path.join(SWIFT, 'Shared/CardDrawing.swift'),
      'utf8',
    )
    const art = /nonisolated struct CardArt: Codable, Hashable \{[^}]*\}/.exec(
      drawing,
    )?.[0]
    if (art === undefined)
      throw new Error('CardArt not found in CardDrawing.swift')
    await writeFile(
      path.join(dir, 'CardArt.swift'),
      `import Foundation\n\n${art}\n`,
    )
    // What a row shows on the trip's activity; ActivityKit is iOS only.
    await writeFile(
      path.join(dir, 'Attributes.swift'),
      (
        await readFile(
          path.join(SWIFT, 'Shared/ShoppingAttributes.swift'),
          'utf8',
        )
      )
        .replace('import ActivityKit\n', '')
        .replace(': ActivityAttributes', ''),
    )
    await writeFile(path.join(dir, 'main.swift'), HARNESS)
    const t = table(GOLD, ['Whole Foods Market', 'Target'], {
      targets: nudgeTargets({ wallet: GOLD, today: TODAY }),
    })
    await writeFile(path.join(dir, 'table.json'), JSON.stringify(t))
    await writeFile(
      path.join(dir, 'odd.json'),
      JSON.stringify({
        ...t,
        places: [...t.places, { id: 'gone', merchantId: 'no-such-store' }],
      }),
    )
    await writeFile(
      path.join(dir, 'empty.json'),
      JSON.stringify(table(undefined, [])),
    )
    await writeFile(
      path.join(dir, 'broken.json'),
      '{"day":"2026-12-06","places":{}}',
    )
    await promisify(execFile)(
      'xcrun',
      [
        'swiftc',
        '-swift-version',
        '5',
        '-o',
        path.join(dir, 'lookup'),
        path.join(SWIFT, 'earnrate/ShoppingTable.swift'),
        path.join(dir, 'CardArt.swift'),
        path.join(dir, 'Attributes.swift'),
        path.join(dir, 'main.swift'),
      ],
      { timeout: 180_000 },
    )
  }, 200_000)

  afterAll(async () => {
    if (dir !== '') await rm(dir, { recursive: true, force: true })
  })

  const lookup = async (file: string, asks: string[]) =>
    (
      await promisify(execFile)(path.join(dir, 'lookup'), [
        path.join(dir, file),
        ...asks,
      ])
    ).stdout
      .trim()
      .split('\n')

  test('by place and by store, only on its day and trip', async () => {
    const lines = await lookup('table.json', [
      `place:place-0:${TODAY}:3`,
      `store:whole-foods:${TODAY}:3`,
      `place:place-1:${TODAY}:3`,
      `place:place-0:2026-12-07:3`,
      `store:whole-foods:${TODAY}:4`,
    ])
    const pick =
      'Amex Gold | 4x Amex Membership Rewards | Up to $25,000 of spending a calendar year. | #d4af6a'
    expect(lines).toEqual([
      'empty false',
      `place:place-0:${TODAY}:3 ${pick}`,
      `store:whole-foods:${TODAY}:3 ${pick}`,
      `place:place-1:${TODAY}:3 Citi Double Cash | 2% cash back | - | #6aa7a8`,
      'place:place-0:2026-12-07:3 none',
      `store:whole-foods:${TODAY}:4 none`,
      `{"abroad":false,"places":[{"exact":true,"id":"A","kind":null,"muted":false,"query":"Whole Foods Market"}],"targets":{"periods":[]},"today":"${TODAY}","zone":"UTC"}`,
    ])
  })

  test('a place pointing at no row, an empty table and a broken one', async () => {
    expect((await lookup('odd.json', [`place:gone:${TODAY}:3`]))[1]).toBe(
      `place:gone:${TODAY}:3 none`,
    )
    expect((await lookup('empty.json', []))[0]).toBe('empty true')
    expect(await lookup('broken.json', [])).toEqual(['unreadable'])
  })
})
