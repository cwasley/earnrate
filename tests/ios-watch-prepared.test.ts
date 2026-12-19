import { expect, test } from 'vitest'
import {
  useCatalog,
  watch,
  watchPrepared,
  WATCH_PREPARED_MAX,
} from '../ios/engine/entry.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const nine = await loadWallet(EXAMPLE_WALLET)
const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')

const places = [
  { id: 'a', query: 'Whole Foods Market', kind: null, exact: true },
  { id: 'b', query: 'Costco', kind: null, exact: true },
  { id: 'c', query: 'Target Optical', kind: null, exact: false },
  { id: 'd', query: 'Steep Brew', kind: 'dining', exact: false },
  { id: 'e', query: 'Shell', kind: null, exact: true },
  { id: 'f', query: 'Zzyzx Outfitters', kind: null, exact: true },
  { id: 'g', query: 'Amazon', kind: null, exact: true },
]

const one = (
  wallet: unknown,
  place: (typeof places)[number] | null,
  abroad = false,
) =>
  watch({
    wallet,
    today: TODAY,
    now: NOW,
    abroad,
    store: place && {
      query: place.query,
      kind: place.kind,
      exact: place.exact,
      seen: NOW,
    },
  })

test('each watched place gets what watch gives for it alone, in one run', () => {
  const prepared = watchPrepared({
    wallet: nine,
    today: TODAY,
    now: NOW,
    places,
  })
  const base = one(nine, null)
  expect(prepared.compact).toEqual(base.compact)
  expect(prepared.routes).toEqual(base.routes)
  expect(Object.keys(prepared.places)).toEqual(places.map((p) => p.id))
  for (const place of places) {
    const alone = one(nine, place)
    const got = prepared.places[place.id]
    expect(got?.compact ?? base.compact).toEqual(alone.compact)
    expect(got?.compact === null).toBe(alone.compact.here === null)
    expect(got?.route ?? null).toEqual(
      alone.routes.find((r) => r.rowId === 'here') ?? null,
    )
  }
  // A pick, a choice and a store sent to the phone are each covered.
  const heres = Object.values(prepared.places).map((p) => p.compact?.here)
  expect(heres.some((h) => h?.cardId)).toBe(true)
  expect(prepared.places.f?.compact?.here?.open).toBe('choice')
  expect(heres.some((h) => h?.open === 'phone')).toBe(true)
  // A non-exact match never gets a pick or a route.
  expect(prepared.places.c?.compact?.here?.cardId ?? null).toBeNull()
  expect(prepared.places.c?.route ?? null).toBeNull()
})

test('the same wallet and time give the same table', () => {
  const run = () =>
    JSON.stringify(
      watchPrepared({ wallet: nine, today: TODAY, now: NOW, places }),
    )
  expect(run()).toBe(run())
})

test('abroad, or with no cards, no place has a Here of its own', () => {
  const abroad = watchPrepared({
    wallet: nine,
    today: TODAY,
    now: NOW,
    abroad: true,
    places,
  })
  expect(abroad.compact).toEqual(one(nine, null, true).compact)
  for (const place of Object.values(abroad.places))
    expect(place).toEqual({ compact: null, route: null })
  const empty = watchPrepared({ wallet: { cards: [] }, now: NOW, places })
  expect(empty.compact.state).toBe('empty')
  expect(empty.routes).toEqual([])
  for (const place of Object.values(empty.places))
    expect(place).toEqual({ compact: null, route: null })
})

test('a place is worked out once, and no more places than iOS can watch', () => {
  const many = Array.from({ length: WATCH_PREPARED_MAX + 5 }, (_, i) => ({
    id: `p${String(i)}`,
    query: 'Costco',
    exact: true,
  }))
  const prepared = watchPrepared({
    wallet: nine,
    today: TODAY,
    now: NOW,
    places: [...many, { id: 'p0', query: 'Shell', exact: true }],
  })
  expect(Object.keys(prepared.places)).toHaveLength(WATCH_PREPARED_MAX)
  expect(prepared.places.p0?.compact?.here?.label).toBe('Shell')
})
