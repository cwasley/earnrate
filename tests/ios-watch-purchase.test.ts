import { expect, test } from 'vitest'
import {
  recordPurchase,
  useCatalog,
  watch,
  watchCount,
  watchPurchase,
  watchSaved,
  watchSettle,
} from '../ios/engine/entry.ts'
import {
  WATCH_TICKETS,
  watchEstimateText,
  watchTicket,
} from '../ios/engine/watch-estimates.ts'
import {
  WATCH_RECEIPT_MS,
  WATCH_RETRY_MS,
  WATCH_SKEW_MS,
  type WatchPending,
  type WatchRoute,
  type WatchToken,
} from '../ios/engine/watch-purchase.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { EXAMPLE_WALLET, withoutRuleNotes } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const nine = await loadWallet(EXAMPLE_WALLET)
const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')
const HOUR = 60 * 60 * 1000
const session = { pairing: 'pair-1', generation: 3 }
const flat = { cards: [{ id: 'wells-fargo-active-cash', added: '2026-11-01' }] }

const routesOf = (wallet: unknown, store = 'Kroger', today = TODAY) =>
  watch({
    wallet,
    today,
    now: NOW,
    store: { query: store, seen: NOW - 60_000 },
  }).routes

const routeOf = (wallet: unknown, rowId: string, store?: string) => {
  const route = routesOf(wallet, store).find((r) => r.rowId === rowId)
  if (!route) throw new Error(`no route for ${rowId}`)
  return route
}

const tokenOf = (route: WatchRoute): WatchToken => ({
  ...route,
  token: `tok-${route.rowId}`,
  pairing: session.pairing,
  generation: session.generation,
  expires: NOW + 6 * HOUR,
})

const eventOf = (token: WatchToken, extra: Record<string, unknown> = {}) => ({
  format: 1,
  pairing: session.pairing,
  generation: session.generation,
  event: 'event-1',
  delivery: null,
  token: token.token,
  cardId: token.cardId,
  instant: NOW,
  day: token.day,
  zone: 'America/Los_Angeles',
  cents: 1234,
  amount: 'exact',
  ...extra,
})

const check = (
  token: WatchToken | null,
  event: unknown,
  extra: Partial<Parameters<typeof watchPurchase>[0]> = {},
) =>
  watchPurchase({
    event,
    token,
    session,
    wallet: nine,
    today: TODAY,
    now: NOW,
    ...extra,
  })

const capSpent = (wallet: Wallet | null, cardId: string) =>
  Object.values(
    wallet?.cards.find((c) => c.id === cardId)?.cap_usage ?? {},
  ).reduce((sum, u) => sum + u.spent, 0)

test('golden: the approved tickets, in whole dollars', () => {
  expect(WATCH_TICKETS).toEqual({
    'grocery.supermarket': 60,
    dining: 30,
    'dining.fast_food': 15,
    'dining.fast_food|Coffee shop': 10,
    gas: 25,
    'gas.superstore': 25,
    'gas.grocery_store': 25,
    drugstore: 25,
    'merchant:costco': 100,
    'merchant:starbucks': 10,
    'merchant:dunkin': 10,
    'merchant:dutch-bros': 10,
    'merchant:tim-hortons': 10,
    'merchant:peets-coffee': 10,
    'merchant:caribou-coffee': 10,
    'merchant:scooters-coffee': 10,
    'merchant:biggby-coffee': 10,
    'merchant:coffee-bean-and-tea-leaf': 10,
    'merchant:philz-coffee': 10,
  })
  expect(watchEstimateText(6000)).toBe('Typical estimate · $60')
  const ids = new Set(
    [...catalog.merchants.seed, ...catalog.merchants.overrides].map(
      (m) => m.id,
    ),
  )
  const categories = new Set(catalog.categories.map((c) => c.id))
  for (const key of Object.keys(WATCH_TICKETS)) {
    const [id = ''] = key.split('|')
    expect([
      key,
      id.startsWith('merchant:')
        ? ids.has(id.slice('merchant:'.length))
        : categories.has(id),
    ]).toEqual([key, true])
  }
})

test('each row gets its approved ticket, and the rest none', () => {
  const tickets = Object.fromEntries(
    routesOf(flat, 'Starbucks').map((r) => [r.rowId, [r.ticket, r.estimate]]),
  )
  expect(tickets).toEqual({
    'category:grocery.supermarket': [6000, 'Typical estimate · $60'],
    'category:dining': [3000, 'Typical estimate · $30'],
    'category:gas': [2500, 'Typical estimate · $25'],
    'merchant:costco': [10000, 'Typical estimate · $100'],
    'category:drugstore': [2500, 'Typical estimate · $25'],
    'category:other': [null, null],
    'kind:grocery.supermarket': [6000, 'Typical estimate · $60'],
    'kind:dining': [3000, 'Typical estimate · $30'],
    'kind:dining.fast_food': [1500, 'Typical estimate · $15'],
    'kind:dining.fast_food|Coffee shop': [1000, 'Typical estimate · $10'],
    'kind:dining.bars': [null, null],
    'kind:gas': [2500, 'Typical estimate · $25'],
    'kind:drugstore': [2500, 'Typical estimate · $25'],
    here: [1000, 'Typical estimate · $10'],
  })
  for (const category of ['travel.flights', 'travel.hotels', 'other'])
    expect(
      watchTicket({ kind: null, category, merchantId: null, abroad: false }),
    ).toBeNull()
  expect(
    watchTicket({
      kind: null,
      category: 'grocery.supermarket',
      merchantId: null,
      abroad: true,
    }),
  ).toBeNull()
})

test('a Here store uses its own ticket, else its category ticket', () => {
  const here = (query: string, extra: object = {}) =>
    watch({
      wallet: flat,
      today: TODAY,
      now: NOW,
      store: { query, seen: NOW - 60_000, ...extra },
    }).routes.find((r) => r.rowId === 'here')
  expect(here('Kroger')).toMatchObject({
    merchantId: 'kroger',
    category: 'grocery.supermarket',
    ticket: 6000,
  })
  expect(here('Costco')?.ticket).toBe(10000)
  expect(here('Shell')?.ticket).toBe(2500)
  expect(here('CVS')?.ticket).toBe(2500)
  expect(here('Starbucks')?.ticket).toBe(1000)
  expect(here("Dunkin'")?.ticket).toBe(1000)
  expect(here('McDonalds')?.ticket).toBe(1500)
  expect(here('Costco Gas')).toMatchObject({
    merchantId: 'costco-gas',
    category: 'gas.superstore',
    ticket: 2500,
  })
  expect(
    watchTicket({
      kind: null,
      category: 'gas.grocery_store',
      merchantId: null,
      abroad: false,
    }),
  ).toBe(2500)
})

test('a Here token keeps earnrate’s name for the store, never the place’s name as searched', () => {
  for (const name of ['WHOLEFDS', 'whole  foods']) {
    const route = routeOf(nine, 'here', name)
    expect(route).toMatchObject({
      merchantId: 'whole-foods',
      query: 'Whole Foods Market',
    })
    const kept = JSON.stringify(tokenOf(route))
    expect(kept).not.toContain(name)
    expect(kept.toLowerCase()).not.toContain(name.toLowerCase())
    const booked = check(tokenOf(route), eventOf(tokenOf(route)))
    expect(booked).toMatchObject({ outcome: 'exact' })
    if (booked.outcome === 'exact')
      expect(booked.request.query).toBe('Whole Foods Market')
  }
})

test('routes name the shown card and omit online-only and abroad picks', () => {
  const w = watch({
    wallet: nine,
    today: TODAY,
    now: NOW,
    store: { query: 'Kroger', seen: NOW - 60_000 },
  })
  const picked = [...w.compact.everyday, ...w.compact.kinds, w.compact.here]
    .filter((r) => r !== null && r.cardId !== null)
    .map((r) => [r?.id, r?.cardId])
  expect(picked).toContainEqual([
    'merchant:netflix',
    'amex-blue-cash-preferred',
  ])
  expect(w.routes.map((r) => [r.rowId, r.cardId])).toEqual(
    picked.filter(
      ([id]) =>
        !['merchant:amazon', 'merchant:netflix', 'abroad'].includes(id ?? ''),
    ),
  )
  expect(w.routes.map((r) => r.rowId)).not.toContain('kind:dining')
  expect(JSON.stringify(w.compact)).not.toContain('ticket')
})

test('Amazon still shows a pick without a purchase route', () => {
  const wallet = { cards: [{ id: 'amex-gold' }] }
  const w = watch({ wallet, today: TODAY, now: NOW })
  expect(
    w.compact.everyday.find((row) => row.id === 'merchant:amazon')?.cardId,
  ).toBe('amex-gold')
  expect(w.routes.some((route) => route.rowId === 'merchant:amazon')).toBe(
    false,
  )
})

test('abroad mode still shows picks without issuing purchase routes', () => {
  const w = watch({ wallet: nine, today: TODAY, now: NOW, abroad: true })
  expect(w.compact.everyday.some((row) => row.cardId !== null)).toBe(true)
  expect(w.compact.kinds.some((row) => row.cardId !== null)).toBe(true)
  expect(w.routes).toEqual([])
})

test('a JetBlue Plus dining purchase from before the payment-note hold books once', () => {
  const wallet = {
    cards: [
      {
        id: 'barclays-jetblue-plus',
        bonus: { opened: '2026-11-20', spent: 100 },
      },
    ],
  }
  useCatalog(withoutRuleNotes(catalog, ['barclays-jetblue-plus']))
  let token: WatchToken
  try {
    token = tokenOf(routeOf(wallet, 'here', 'Olive Garden'))
  } finally {
    useCatalog(catalog)
  }
  const event = eventOf(token)
  const result = check(token, event, { wallet })
  expect(result).toMatchObject({
    outcome: 'exact',
    request: { cardId: 'barclays-jetblue-plus', amount: 12.34 },
  })
  if (result.outcome !== 'exact') throw new Error(result.outcome)
  const booked = recordPurchase({ wallet, ...result.request })
  expect(booked).toMatchObject({
    ok: true,
    recorded: true,
    wallet: { cards: [{ bonus: { spent: 112.34 } }] },
  })
  if (!booked.ok) throw new Error('purchase did not book')
  expect(
    check(token, event, { wallet: booked.wallet, seen: [result.event] }),
  ).toEqual({ outcome: 'duplicate', event: result.event })
})

test('a Peloton purchase books below the minimum and goes to review when the rule changes', () => {
  const wallet = { cards: [{ id: 'chase-sapphire-preferred' }] }
  const updated = structuredClone(catalog)
  const rule = updated.cards
    .find((card) => card.id === 'chase-sapphire-preferred')
    ?.rules.find((rule) => rule.id === 'peloton')
  if (!rule) throw new Error('missing Peloton rule')
  rule.min_amount = 150.01
  useCatalog(updated)
  try {
    const token = tokenOf(routeOf(wallet, 'here', 'Peloton'))
    expect(
      check(token, eventOf(token, { cents: 15000 }), { wallet }),
    ).toMatchObject({
      outcome: 'exact',
      cents: 15000,
    })
    for (const cents of [15001, 16000]) {
      expect(check(token, eventOf(token, { cents }), { wallet })).toMatchObject(
        {
          outcome: 'review',
          reason: 'conditions',
          cents,
        },
      )
    }
  } finally {
    useCatalog(catalog)
  }
})

test('a Watch purchase that still needs activation goes to review', () => {
  const card = { id: 'chase-freedom-flex' }
  const active = { cards: [{ ...card, activated: ['q4-2026-dining'] }] }
  const token = tokenOf(routeOf(active, 'here', 'Olive Garden'))
  expect(
    check(token, eventOf(token), { wallet: { cards: [card] } }),
  ).toMatchObject({
    outcome: 'review',
    reason: 'conditions',
  })
})

test('an exact amount becomes one booking for the card shown, at the counter', () => {
  const token = tokenOf(routeOf(nine, 'kind:grocery.supermarket'))
  const result = check(token, eventOf(token))
  expect(result).toEqual({
    outcome: 'exact',
    event: 'event-1',
    cents: 1234,
    request: {
      cardId: 'amex-blue-cash-preferred',
      query: 'Supermarket',
      kind: 'grocery.supermarket',
      kindFrom: 'picked',
      amount: 12.34,
      abroad: false,
      whole: false,
      counter: true,
      today: TODAY,
      capturedDay: TODAY,
    },
  })
  if (result.outcome !== 'exact') return
  const done = recordPurchase({ wallet: nine, ...result.request })
  expect(done.ok && done.recorded).toBe(true)
  if (!done.ok) return
  expect(capSpent(done.wallet, 'amex-blue-cash-preferred')).toBeCloseTo(
    capSpent(nine, 'amex-blue-cash-preferred') + 12.34,
  )
  expect(check(token, eventOf(token), { seen: ['event-1'] })).toEqual({
    outcome: 'duplicate',
    event: 'event-1',
  })
})

test('the nine-card wallet books each eligible route at its own store', () => {
  for (const route of routesOf(nine)) {
    const token = tokenOf(route)
    const result = check(token, eventOf(token))
    expect([route.rowId, result.outcome]).toEqual([route.rowId, 'exact'])
  }
  const here = tokenOf(routeOf(nine, 'here'))
  const result = check(here, eventOf(here))
  expect(result.outcome === 'exact' && result.request).toMatchObject({
    query: 'Kroger',
    merchantId: 'kroger',
    whole: true,
    counter: true,
  })
})

test('a purchase from a nudge’s I used it books only at the store and card that nudge named, on its day', () => {
  const here = tokenOf(routeOf(nine, 'here'))
  const named = { merchantId: 'kroger', cardId: here.cardId, day: here.day }
  const outcome = (delivery: unknown, extra: Record<string, unknown> = {}) => {
    const result = check(here, eventOf(here, { delivery: 'd-1', ...extra }), {
      delivery: delivery as typeof named | null,
    })
    return result.outcome === 'review' ? result.reason : result.outcome
  }
  expect(outcome(named)).toBe('exact')
  expect(outcome(null)).toBe('stale')
  expect(outcome({ ...named, merchantId: 'safeway' })).toBe('stale')
  expect(outcome({ ...named, cardId: 'citi-double-cash' })).toBe('stale')
  expect(outcome({ ...named, day: '2026-12-05' })).toBe('stale')
  const grocery = tokenOf(routeOf(nine, 'kind:grocery.supermarket'))
  const kind = check(grocery, eventOf(grocery, { delivery: 'd-2' }), {
    delivery: { ...named, cardId: grocery.cardId },
  })
  expect(kind.outcome === 'review' && kind.reason).toBe('stale')
  expect(check(here, eventOf(here)).outcome).toBe('exact')
})

test('a purchase whose nudge the phone already took is held as used, which confirming never counts', () => {
  const here = tokenOf(routeOf(nine, 'here'))
  const result = check(here, eventOf(here, { delivery: 'd-1' }), {
    delivery: 'used',
  })
  expect(result.outcome === 'review' && result.reason).toBe('used')
  // Ahead of a reason confirming could count, such as a stale row.
  const stale = check(
    { ...here, generation: here.generation + 1 },
    eventOf(here, { delivery: 'd-1' }),
    { delivery: 'used' },
  )
  expect(stale.outcome === 'review' && stale.reason).toBe('used')
  // Without a delivery, the phone's word on one is beside the point.
  expect(check(here, eventOf(here), { delivery: 'used' }).outcome).toBe('exact')
})

test('an estimate waits as pending and counts nothing', () => {
  const token = tokenOf(routeOf(nine, 'here'))
  const before = JSON.stringify(nine)
  const result = check(
    token,
    eventOf(token, { amount: 'estimate', cents: 6000 }),
  )
  expect(result).toEqual({
    outcome: 'estimate',
    event: 'event-1',
    pending: {
      event: 'event-1',
      cents: 6000,
      day: TODAY,
      text: 'Typical estimate · $60',
      route: routeOf(nine, 'here'),
      generation: session.generation,
    },
  })
  expect(JSON.stringify(nine)).toBe(before)
  expect(Object.keys(result)).not.toContain('request')
})

test('an estimate keeps the card shown even when another now earns more', () => {
  const route = routeOf(
    { cards: [{ id: 'citi-double-cash' }] },
    'kind:dining.fast_food',
  )
  const token = tokenOf(route)
  const result = check(
    token,
    eventOf(token, { amount: 'estimate', cents: 1500 }),
    {
      wallet: {
        cards: [{ id: 'citi-double-cash' }, { id: 'capital-one-savor' }],
      },
    },
  )
  expect(result.outcome).toBe('estimate')
  if (result.outcome !== 'estimate') return
  expect(result.pending.route.cardId).toBe('citi-double-cash')
})

test('a confirmed estimate and an exact match each count once', () => {
  const token = tokenOf(routeOf(nine, 'kind:grocery.supermarket'))
  const result = check(
    token,
    eventOf(token, { amount: 'estimate', cents: 6000 }),
  )
  if (result.outcome !== 'estimate') throw new Error(result.outcome)
  const pending: WatchPending = result.pending
  const settle = (s: Parameters<typeof watchSettle>[0]['settle']) =>
    watchSettle({
      pending,
      settle: s,
      generation: session.generation,
      wallet: nine,
      today: TODAY,
    })

  const confirmed = settle({ by: 'confirmed', cents: 5432 })
  expect(confirmed).toMatchObject({
    ok: true,
    from: 'confirmed',
    cents: 5432,
    request: {
      cardId: 'amex-blue-cash-preferred',
      amount: 54.32,
      capturedDay: TODAY,
      counter: true,
    },
  })
  const matched = settle({
    by: 'matched',
    cents: 6188,
    cardId: 'amex-blue-cash-preferred',
    day: '2026-12-05',
  })
  expect(matched).toMatchObject({
    ok: true,
    from: 'matched',
    request: { amount: 61.88, capturedDay: '2026-12-05' },
  })
  for (const done of [confirmed, matched]) {
    if (!done.ok) throw new Error(done.reason)
    const booked = recordPurchase({ wallet: nine, ...done.request })
    if (!booked.ok) throw new Error(booked.error)
    expect(capSpent(booked.wallet, 'amex-blue-cash-preferred')).toBeCloseTo(
      capSpent(nine, 'amex-blue-cash-preferred') + done.request.amount,
    )
  }
  expect(
    settle({
      by: 'matched',
      cents: 6188,
      cardId: 'chase-sapphire-preferred',
      day: TODAY,
    }),
  ).toEqual({ ok: false, reason: 'card' })
  expect(settle({ by: 'confirmed', cents: 0 })).toEqual({
    ok: false,
    reason: 'amount',
  })
  expect(
    watchSettle({
      pending,
      settle: { by: 'confirmed', cents: 6000 },
      generation: session.generation + 1,
      wallet: nine,
      today: TODAY,
    }),
  ).toEqual({ ok: false, reason: 'stale' })
})

test('a row with no ticket offers exact entry or phone review only', () => {
  for (const rowId of [
    'kind:dining.bars',
    'category:other',
    'merchant:costco',
  ]) {
    const route = routeOf(flat, rowId)
    const token = tokenOf(route)
    const estimate = check(
      token,
      eventOf(token, { amount: 'estimate', cents: 3000 }),
      { wallet: flat },
    )
    const exact = check(token, eventOf(token), { wallet: flat })
    expect([rowId, estimate.outcome, exact.outcome]).toEqual([
      rowId,
      'review',
      'exact',
    ])
    if (estimate.outcome === 'review')
      expect(estimate.reason).toBe(
        route.ticket === null ? 'no-ticket' : 'ticket',
      )
  }
})

test('malformed, newer, foreign, future and late purchases are refused', () => {
  const token = tokenOf(routeOf(nine, 'kind:gas'))
  const refused = (event: unknown, extra = {}) => {
    const result = check(token, event, extra)
    return result.outcome === 'rejected' ? result.reason : result.outcome
  }
  const { cents: _cents, ...noCents } = eventOf(token)
  for (const bad of [
    null,
    'event',
    noCents,
    eventOf(token, { cents: 0 }),
    eventOf(token, { cents: -500 }),
    eventOf(token, { cents: 12.5 }),
    eventOf(token, { cents: Number.NaN }),
    eventOf(token, { cents: 2 ** 60 }),
    eventOf(token, { cents: '1234' }),
    eventOf(token, { amount: 'guess' }),
    eventOf(token, { day: '2026-13-01' }),
    eventOf(token, { event: '' }),
    eventOf(token, { format: 0 }),
  ])
    expect(refused(bad)).toBe('malformed')
  expect(refused(eventOf(token, { format: 2 }))).toBe('newer')
  expect(refused(eventOf(token, { pairing: 'pair-0' }))).toBe('pairing')
  expect(refused(eventOf(token, { instant: NOW + HOUR }))).toBe('future')
  expect(refused(eventOf(token, { instant: NOW - WATCH_RECEIPT_MS - 1 }))).toBe(
    'late',
  )
  expect(refused(eventOf(token, { delivery: 'd-1' }), { seen: ['d-1'] })).toBe(
    'duplicate',
  )
})

test('a row that no longer stands, a turned period or another route goes to review', () => {
  const route = routeOf(nine, 'kind:grocery.supermarket')
  const token = tokenOf(route)
  const reason = (
    t: WatchToken | null,
    event: unknown,
    extra: Partial<Parameters<typeof watchPurchase>[0]> = {},
  ) => {
    const result = check(t, event, extra)
    return result.outcome === 'review' ? result.reason : result.outcome
  }
  const later = (day: string, instant = Date.parse(`${day}T18:00:00Z`)) => {
    const t = tokenOf({ ...route, day, issued: instant - HOUR })
    return [
      { ...t, expires: instant + HOUR },
      eventOf(t, { instant, day }),
    ] as const
  }

  expect(
    reason(token, eventOf(token, { instant: NOW - WATCH_RETRY_MS - 1 })),
  ).toBe('late')
  for (const [t, event, extra] of [
    [null, eventOf(token), {}],
    [{ ...token, token: 'other' }, eventOf(token), {}],
    [token, eventOf(token, { cardId: 'chase-freedom-flex' }), {}],
    [token, eventOf(token, { generation: 2 }), {}],
    [token, eventOf(token), { session: { ...session, generation: 2 } }],
    [
      token,
      eventOf(token, { day: '2026-12-05', instant: NOW - 24 * HOUR }),
      {},
    ],
  ] as const)
    expect(reason(t, event, extra)).toBe('stale')

  const without = {
    ...nine,
    cards: nine.cards.filter((c) => c.id !== 'amex-blue-cash-preferred'),
  }
  expect(reason(token, eventOf(token), { wallet: without })).toBe('stale')
  expect(reason(token, eventOf(token), { wallet: { cards: 'x' } })).toBe(
    'wallet',
  )

  const [nov, novEvent] = later('2026-11-30')
  expect(
    reason(nov, novEvent, {
      today: '2026-12-01',
      now: novEvent.instant + HOUR,
    }),
  ).toBe('period')
  const [dec, decEvent] = later('2026-12-02')
  const sameMonth = check(dec, decEvent, {
    today: '2026-12-03',
    now: decEvent.instant + HOUR,
  })
  expect(sameMonth.outcome === 'exact' && sameMonth.request).toMatchObject({
    today: '2026-12-03',
    capturedDay: '2026-12-02',
  })
  const yearly = {
    ...nine,
    cards: nine.cards.map((c) =>
      c.id === 'amex-blue-cash-preferred' ? { ...c, anniversary: '12-03' } : c,
    ),
  }
  expect(
    reason(dec, decEvent, {
      wallet: yearly,
      today: '2026-12-03',
      now: decEvent.instant + HOUR,
    }),
  ).toBe('period')
  const [ahead, aheadEvent] = later('2026-12-07', NOW)
  expect(reason(ahead, { ...aheadEvent, zone: 'Asia/Tokyo' })).toBe('day')

  const abroad = tokenOf({ ...routeOf(nine, 'kind:gas'), abroad: true })
  expect(reason(abroad, eventOf(abroad))).toBe('route')
  const amazon = tokenOf({
    ...routeOf({ cards: [{ id: 'amex-gold' }] }, 'kind:gas'),
    rowId: 'merchant:amazon',
    query: 'Amazon',
    kind: null,
    kindFrom: null,
    merchantId: 'amazon',
    category: 'online_retail',
  })
  expect(
    reason(amazon, eventOf(amazon), {
      wallet: { cards: [{ id: 'amex-gold' }] },
    }),
  ).toBe('route')
})

test('a purchase books directly only between its token issue and expiry, give or take skew', () => {
  const token = {
    ...tokenOf(routeOf(nine, 'kind:gas')),
    issued: NOW - HOUR,
    expires: NOW + HOUR,
  }
  const at = (instant: number) => {
    const result = check(token, eventOf(token, { instant }), {
      now: NOW + 2 * HOUR,
    })
    return result.outcome === 'review' ? result.reason : result.outcome
  }
  expect(at(token.issued - WATCH_SKEW_MS)).toBe('exact')
  expect(at(token.issued - WATCH_SKEW_MS - 1)).toBe('stale')
  expect(at(token.expires + WATCH_SKEW_MS)).toBe('exact')
  expect(at(token.expires + WATCH_SKEW_MS + 1)).toBe('stale')
})

test('an estimate that is not the row ticket goes to review', () => {
  const token = tokenOf(routeOf(nine, 'kind:gas'))
  const result = check(
    token,
    eventOf(token, { amount: 'estimate', cents: 3000 }),
  )
  expect(result).toMatchObject({
    outcome: 'review',
    reason: 'ticket',
    cents: 3000,
    from: 'estimate',
    cardId: 'chase-sapphire-preferred',
  })
  const changed = check(
    { ...token, ticket: 9900 },
    eventOf(token, { amount: 'estimate', cents: 9900 }),
  )
  expect(changed).toMatchObject({ outcome: 'review', reason: 'ticket' })
})

test('a card removed and added back the same day is a new wallet generation', () => {
  const wallet = {
    cards: [
      {
        id: 'amex-blue-cash-preferred',
        added: TODAY,
        bonus: { opened: '2026-11-20', spent: 100 },
      },
    ],
  }
  const first = watchSaved({ wallet })
  expect(first.state.generation).toBe(1)
  const gen = { ...session, generation: first.state.generation }
  const token = {
    ...tokenOf(routeOf(wallet, 'kind:grocery.supermarket')),
    generation: gen.generation,
  }
  const purchase = (extra: Record<string, unknown>, w: unknown = wallet) =>
    watchPurchase({
      event: eventOf(token, { generation: gen.generation, ...extra }),
      token,
      session: gen,
      wallet: w,
      today: TODAY,
      now: NOW,
    })
  const estimate = purchase({ amount: 'estimate', cents: 6000 })
  if (estimate.outcome !== 'estimate') throw new Error(estimate.outcome)
  const exact = purchase({ event: 'event-2' })
  if (exact.outcome !== 'exact') throw new Error(exact.outcome)
  const booked = recordPurchase({ wallet, ...exact.request })
  if (!booked.ok) throw new Error(booked.error)
  expect(capSpent(booked.wallet, 'amex-blue-cash-preferred')).toBe(12.34)
  expect(booked.wallet?.cards[0]?.bonus?.spent).toBe(112.34)

  const kept = watchSaved({
    wallet: booked.wallet,
    state: first.state,
    tokens: [token],
    pending: [estimate.pending],
  })
  expect(kept).toEqual({
    state: first.state,
    tokens: [token],
    pending: [estimate.pending],
  })

  const second = purchase({ event: 'second-exact' }, booked.wallet)
  if (second.outcome !== 'exact') throw new Error(second.outcome)
  const next = recordPurchase({ wallet: booked.wallet, ...second.request })
  if (!next.ok) throw new Error(next.error)
  expect(capSpent(next.wallet, token.cardId)).toBe(24.68)

  const removed = watchSaved({ wallet: { cards: [] }, ...kept })
  expect(removed.tokens).toEqual([])
  const readded = watchSaved({ wallet, ...removed })
  expect([removed.state.generation, readded.state.generation]).toEqual([2, 3])
  expect(readded.tokens).toEqual([])
  expect(readded.pending).toEqual([{ ...estimate.pending, stale: true }])
  const now = { ...gen, generation: readded.state.generation }
  expect(
    watchPurchase({
      event: eventOf(token, { generation: gen.generation, event: 'event-3' }),
      token: readded.tokens[0] ?? null,
      session: now,
      wallet,
      today: TODAY,
      now: NOW,
    }),
  ).toMatchObject({ outcome: 'review', reason: 'stale' })
  for (const pending of [estimate.pending, ...readded.pending])
    expect(
      watchSettle({
        pending,
        settle: { by: 'confirmed', cents: 6000 },
        generation: now.generation,
        wallet,
        today: TODAY,
      }),
    ).toEqual({ ok: false, reason: 'stale' })
  expect(
    watchSaved({ wallet: { cards: 'x' }, state: readded.state }).state
      .generation,
  ).toBe(4)
})

test('an unknown zone, or a day that is not the instant day in its zone, goes to review', () => {
  // 2026-12-07 00:30 in New York is still 2026-12-06 in Los Angeles.
  const late = Date.parse('2026-12-07T05:30:00Z')
  const token = {
    ...tokenOf(routeOf(nine, 'kind:gas')),
    expires: late + HOUR,
  }
  const outcome = (zone: string) => {
    const result = check(token, eventOf(token, { instant: late, zone }), {
      now: late + HOUR,
    })
    return result.outcome === 'rejected' || result.outcome === 'review'
      ? `${result.outcome}:${result.reason}`
      : result.outcome
  }
  expect(outcome('America/Los_Angeles')).toBe('exact')
  expect(outcome('America/New_York')).toBe('review:day')
  expect(outcome('Mars/Olympus_Mons')).toBe('review:day')
})

test('an exact purchase is checked with new card data while a legacy estimate is held', () => {
  const token = tokenOf(routeOf(nine, 'here'))
  expect(token).toMatchObject({
    merchantId: 'kroger',
    category: 'grocery.supermarket',
    catalog: '',
  })
  const estimate = check(
    token,
    eventOf(token, { amount: 'estimate', cents: 6000 }),
  )
  if (estimate.outcome !== 'estimate') throw new Error(estimate.outcome)
  const updated = structuredClone(catalog)
  for (const m of [...updated.merchants.seed, ...updated.merchants.overrides])
    if (m.id === 'kroger') m.category = 'other'
  useCatalog(updated, '2026.12.19')
  try {
    expect(check(token, eventOf(token))).toMatchObject({
      outcome: 'exact',
      request: { merchantId: 'kroger', amount: 12.34 },
    })
    expect(
      watchSettle({
        pending: estimate.pending,
        settle: { by: 'confirmed', cents: 6000 },
        generation: session.generation,
        wallet: nine,
        today: TODAY,
      }),
    ).toEqual({ ok: false, reason: 'stale' })
    const fresh = tokenOf(routeOf(nine, 'here'))
    expect(fresh).toMatchObject({ category: 'other', catalog: '2026.12.19' })
    expect(check(fresh, eventOf(fresh)).outcome).toBe('exact')
  } finally {
    useCatalog(catalog)
  }
})

test('a welcome bonus that opened after the purchase sends it to review', () => {
  const route = routeOf(nine, 'kind:grocery.supermarket')
  const day = '2026-12-02'
  const instant = Date.parse(`${day}T18:00:00Z`)
  const token = {
    ...tokenOf({ ...route, day, issued: instant - HOUR }),
    expires: instant + HOUR,
  }
  const withBonus = (opened: string) => ({
    ...nine,
    cards: nine.cards.map((c) =>
      c.id === route.cardId
        ? { ...c, anniversary: '03-15', bonus: { opened, spent: 0 } }
        : c,
    ),
  })
  const at = (opened: string) => {
    const result = check(token, eventOf(token, { instant, day }), {
      wallet: withBonus(opened),
      today: '2026-12-04',
      now: instant + HOUR,
    })
    return result.outcome === 'review' ? result.reason : result.outcome
  }
  expect(at('2026-12-01')).toBe('exact')
  expect(at('2026-12-03')).toBe('period')
})

test('a named Here store keeps its own ticket whatever kind it was hinted as', () => {
  const here = (store: {
    query: string
    kind: string
    kindFrom: 'picked' | 'apple' | 'guess'
  }) =>
    watch({
      wallet: flat,
      today: TODAY,
      now: NOW,
      store: { ...store, seen: NOW - 60_000 },
    }).routes.find((r) => r.rowId === 'here')
  for (const kindFrom of ['picked', 'apple', 'guess'] as const) {
    const kroger = here({ query: 'Kroger', kind: 'gas', kindFrom })
    expect(kroger).toMatchObject({
      merchantId: 'kroger',
      category: 'grocery.supermarket',
      ticket: 6000,
    })
    expect(here({ query: 'Costco', kind: 'gas', kindFrom })?.ticket).toBe(10000)
  }
  const hinted = here({ query: 'Kroger', kind: 'gas', kindFrom: 'picked' })
  if (!hinted) throw new Error('no Here route')
  const token = tokenOf(hinted)
  expect(
    check(token, eventOf(token, { amount: 'estimate', cents: 6000 }), {
      wallet: flat,
    }).outcome,
  ).toBe('estimate')
})

test('a committed wallet replacement is a new generation, even with the same cards', () => {
  const wallet = flat
  const first = watchSaved({ wallet })
  const gen = { ...session, generation: first.state.generation }
  const token = {
    ...tokenOf(routeOf(wallet, 'kind:grocery.supermarket')),
    generation: gen.generation,
  }
  const estimate = watchPurchase({
    event: eventOf(token, {
      generation: gen.generation,
      amount: 'estimate',
      cents: 6000,
    }),
    token,
    session: gen,
    wallet,
    today: TODAY,
    now: NOW,
  })
  if (estimate.outcome !== 'estimate') throw new Error(estimate.outcome)
  const held = { tokens: [token], pending: [estimate.pending] }

  const saved = watchSaved({ wallet, state: first.state, ...held })
  expect(saved.state).toEqual(first.state)
  const replaced = watchSaved({
    wallet,
    state: first.state,
    ...held,
    replaced: true,
  })
  expect(replaced.state).toEqual({
    generation: first.state.generation + 1,
    holdings: first.state.holdings,
  })
  expect(replaced.tokens).toEqual([])
  expect(replaced.pending).toEqual([{ ...estimate.pending, stale: true }])

  const now = { ...gen, generation: replaced.state.generation }
  expect(
    watchPurchase({
      event: eventOf(token, { generation: gen.generation, event: 'event-2' }),
      token: replaced.tokens[0] ?? null,
      session: now,
      wallet,
      today: TODAY,
      now: NOW,
    }),
  ).toMatchObject({ outcome: 'review', reason: 'stale' })
  expect(
    watchSettle({
      pending: estimate.pending,
      settle: { by: 'confirmed', cents: 6000 },
      generation: now.generation,
      wallet,
      today: TODAY,
    }),
  ).toEqual({ ok: false, reason: 'stale' })
})

test('a credit ending or a milestone starting after the purchase day sends it to review', () => {
  const route = routeOf(nine, 'kind:grocery.supermarket')
  const day = '2026-12-02'
  const instant = Date.parse(`${day}T18:00:00Z`)
  const token = {
    ...tokenOf({ ...route, day, issued: instant - HOUR }),
    expires: instant + HOUR,
  }
  const at = (edit: (card: (typeof catalog.cards)[number]) => void) => {
    const updated = structuredClone(catalog)
    const card = updated.cards.find((c) => c.id === route.cardId)
    if (!card) throw new Error(route.cardId)
    edit(card)
    useCatalog(updated)
    try {
      const result = check(token, eventOf(token, { instant, day }), {
        today: '2026-12-04',
        now: instant + HOUR,
      })
      return result.outcome === 'review' ? result.reason : result.outcome
    } finally {
      useCatalog(catalog)
    }
  }
  const credit = {
    id: 'watch-test-credit',
    name: 'Test',
    amount: 10,
    period: 'monthly' as const,
    match: { categories: ['streaming'] },
  }
  const milestone = {
    id: 'watch-test-milestone',
    spend: 15000,
    period: 'calendar_year' as const,
    points: 10000,
  }
  expect(at(() => {})).toBe('exact')
  expect(
    at((c) => c.credits.push({ ...credit, valid_to: '2026-12-31' } as never)),
  ).toBe('exact')
  expect(
    at((c) => c.credits.push({ ...credit, valid_to: '2026-12-02' } as never)),
  ).toBe('period')
  expect(
    at((c) => c.milestones.push({ ...milestone, valid_from: '2026-12-01' })),
  ).toBe('exact')
  expect(
    at((c) => c.milestones.push({ ...milestone, valid_from: '2026-12-03' })),
  ).toBe('period')
})

test('the exact amount decides the final check, for the card the Watch showed', () => {
  const wallet = {
    cards: [{ id: 'amex-business-platinum', added: '2026-11-01' }],
  }
  const token = tokenOf(routeOf(wallet, 'category:other'))
  expect(token.cardId).toBe('amex-business-platinum')
  const at = (cents: number) =>
    check(token, eventOf(token, { cents }), { wallet })
  expect(at(1234)).toMatchObject({
    outcome: 'exact',
    request: { cardId: 'amex-business-platinum', amount: 12.34 },
  })
  expect(at(501234)).toMatchObject({
    outcome: 'review',
    reason: 'conditions',
    cents: 501234,
    cardId: 'amex-business-platinum',
  })

  const estimateToken = tokenOf(routeOf(wallet, 'kind:grocery.supermarket'))
  const estimate = check(
    estimateToken,
    eventOf(estimateToken, { amount: 'estimate', cents: 6000 }),
    { wallet },
  )
  if (estimate.outcome !== 'estimate') throw new Error(estimate.outcome)
  const settle = (cents: number) =>
    watchSettle({
      pending: estimate.pending,
      settle: { by: 'confirmed', cents },
      generation: session.generation,
      wallet,
      today: TODAY,
    })
  expect(settle(6000)).toMatchObject({ ok: true, cents: 6000 })
  expect(settle(500000)).toEqual({ ok: false, reason: 'conditions' })
})

test('a held purchase confirmed on the phone runs the booking checks again', () => {
  const route = routeOf(nine, 'kind:grocery.supermarket')
  const count = (extra: Partial<Parameters<typeof watchCount>[0]> = {}) =>
    watchCount({
      route,
      cents: 1234,
      day: TODAY,
      wallet: nine,
      today: TODAY,
      ...extra,
    })
  expect(count()).toMatchObject({
    ok: true,
    cents: 1234,
    request: {
      cardId: route.cardId,
      amount: 12.34,
      capturedDay: TODAY,
      counter: true,
    },
  })
  // Paid Nov 30, confirmed in December: never booked into December.
  expect(count({ day: '2026-11-30' })).toEqual({ ok: false, reason: 'period' })
  expect(count({ day: '2026-12-07' })).toEqual({ ok: false, reason: 'day' })
  expect(count({ route: { ...route, abroad: true } })).toEqual({
    ok: false,
    reason: 'route',
  })
  expect(count({ wallet: flat })).toEqual({ ok: false, reason: 'stale' })
  // The card held in a wallet that changed another way still counts.
  expect(
    count({
      wallet: {
        cards: [
          ...flat.cards,
          ...nine.cards.filter((c) => c.id === route.cardId),
        ],
      },
    }),
  ).toMatchObject({ ok: true, cents: 1234 })
  expect(count({ cents: 0 })).toEqual({ ok: false, reason: 'amount' })
  expect(count({ cents: 2 ** 53 })).toEqual({ ok: false, reason: 'amount' })

  const business = {
    cards: [{ id: 'amex-business-platinum', added: '2026-11-01' }],
  }
  const other = routeOf(business, 'category:other')
  expect(
    watchCount({
      route: other,
      cents: 501234,
      day: TODAY,
      wallet: business,
      today: TODAY,
    }),
  ).toEqual({ ok: false, reason: 'conditions' })
})
