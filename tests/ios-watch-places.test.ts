import { format } from 'prettier'
import { expect, test } from 'vitest'
import { answer, useCatalog, watch } from '../ios/engine/entry.ts'
import {
  WATCH_HERE_MS,
  WATCH_HERE_UNSURE,
  WATCH_KINDS,
  WATCH_KINDS_MAX,
} from '../ios/engine/watch-tables.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { placeKinds } from '../site/app/place-kinds.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const nine = await loadWallet(EXAMPLE_WALLET)
const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')
const at = (query: string, extra: object = {}) => ({
  query,
  seen: NOW - 60_000,
  ...extra,
})
const labels = new Map(
  [...placeKinds(catalog).quick, ...placeKinds(catalog).more].map((k) => [
    k.key,
    k.label,
  ]),
)

test('golden: the nine-card wallet at Whole Foods and each kind of place', () => {
  const w = watch({
    wallet: nine,
    today: TODAY,
    now: NOW,
    store: at('Whole Foods Market'),
  })
  expect(
    w.kinds.map((r) => [r.id, r.pick?.cardId, r.pick?.rate, r.detail.ruleId]),
  ).toEqual([
    [
      'kind:grocery.supermarket',
      'amex-blue-cash-preferred',
      '6% cash back',
      'us-supermarkets',
    ],
    ['kind:dining', 'amex-gold', '4x Amex Membership Rewards', 'restaurants'],
    [
      'kind:dining.fast_food',
      'amex-gold',
      '4x Amex Membership Rewards',
      'restaurants',
    ],
    [
      'kind:dining.fast_food|Coffee shop',
      'amex-gold',
      '4x Amex Membership Rewards',
      'restaurants',
    ],
    [
      'kind:dining.bars',
      'chase-freedom-flex',
      '3x Chase Ultimate Rewards',
      'dining',
    ],
    [
      'kind:gas',
      'chase-sapphire-preferred',
      '3x Chase Ultimate Rewards',
      'gas-and-ev-charging',
    ],
    [
      'kind:drugstore',
      'chase-freedom-flex',
      '3x Chase Ultimate Rewards',
      'drugstores',
    ],
  ])
  expect(w.here).toMatchObject({
    id: 'here',
    label: 'Whole Foods Market',
    open: null,
    expires: NOW - 60_000 + WATCH_HERE_MS,
    pick: { cardId: 'amex-blue-cash-preferred', rate: '6% cash back' },
    detail: { merchantId: 'whole-foods', ruleId: 'us-supermarkets' },
  })
  expect(w.here?.pick?.conditions).toContain('U.S. purchases only.')
  expect(w.here?.pick?.conditions).toContain(
    'Up to $6,000 of spending a calendar year.',
  )
  expect(w.here?.detail.evidence?.url).toMatch(/^https:/)
})

test('every kind and named store picks the card the phone answer picks', () => {
  const wallets = [
    nine,
    { cards: [{ id: 'citi-costco-anywhere-visa' }, { id: 'amex-gold' }] },
    {
      cards: [
        { id: 'chase-freedom-flex', activated: ['q4-2026-dining'] },
        { id: 'capital-one-savor' },
      ],
    },
  ]
  const stores = [
    'Whole Foods Market',
    'Costco',
    'Target',
    'Starbucks',
    'Shell',
    'CVS',
    'Trader Joes',
    'Uber',
  ]
  for (const wallet of wallets) {
    const w = watch({ wallet, today: TODAY, now: NOW })
    for (const row of w.kinds) {
      const key = row.id.slice('kind:'.length)
      const phone = answer({
        query: labels.get(key) ?? key,
        kind: key,
        kindFrom: 'picked',
        wallet,
        today: TODAY,
      })
      expect(row.pick?.cardId ?? null, row.id).toBe(phone.pick?.cardId ?? null)
    }
    for (const store of stores) {
      const here = watch({
        wallet,
        today: TODAY,
        now: NOW,
        store: at(store),
      }).here
      const phone = answer({ query: store, wallet, today: TODAY, whole: true })
      expect(here?.open ?? null, store).toBeNull()
      expect(here?.pick?.cardId ?? null, store).toBe(phone.pick?.cardId ?? null)
    }
  }
})

test("a usable credit leads as the phone's answer does, and only then", () => {
  const credit = (platinum: object) => {
    const wallet = {
      cards: [{ id: 'citi-double-cash' }, { id: 'amex-platinum', ...platinum }],
    }
    const here = watch({
      wallet,
      today: TODAY,
      now: NOW,
      store: at('Lululemon'),
    }).here
    const phone = answer({
      query: 'Lululemon',
      wallet,
      today: TODAY,
      whole: true,
    })
    expect(here?.pick?.cardId).toBe(phone.pick?.cardId)
    return here
  }
  const enrolled = credit({ enrolled: ['lululemon'] })
  expect(enrolled?.pick).toMatchObject({
    cardId: 'amex-platinum',
    rate: '$75 credit left',
  })
  expect(enrolled?.pick?.conditions[0]).toBe(
    "Once it's used up, Citi Double Cash earns 2%.",
  )
  expect(enrolled?.detail.credit).toEqual({
    id: 'lululemon',
    left: 75,
    until: '2026-12-31',
  })
  const partial = credit({
    enrolled: ['lululemon'],
    credit_usage: { lululemon: { period: '2026-Q4', used: 50 } },
  })
  expect(partial?.pick?.rate).toBe('$25 credit left')
  for (const state of [
    {
      enrolled: ['lululemon'],
      credit_usage: { lululemon: { period: '2026-Q4', used: 75 } },
    },
    { skipped_credits: ['lululemon'] },
    {},
  ]) {
    const here = credit(state)
    expect(here?.pick?.cardId).toBe('citi-double-cash')
    expect(here?.detail.credit).toBeNull()
  }
  const unconfirmed = credit({})
  expect(unconfirmed?.pick?.conditions.join(' ')).not.toContain('enrolled')
  expect(unconfirmed?.detail.conditions.join(' ')).toContain(
    "if you've enrolled",
  )
})

test('a tax payment shows what its card nets after the IRS fee, with the fee note', () => {
  const wallet = {
    cards: [{ id: 'usbank-smartly' }, { id: 'citi-double-cash' }],
  }
  const key = 'government.taxes'
  const phone = answer({
    query: labels.get(key) ?? key,
    kind: key,
    kindFrom: 'picked',
    wallet,
    today: TODAY,
  })
  const [row] = watch({ wallet, today: TODAY, now: NOW, kinds: [key] }).compact
    .kinds
  expect(phone.taxFee).toBeTruthy()
  expect(row).toMatchObject({
    cardId: phone.pick?.cardId,
    rate: phone.pick?.detail,
  })
  expect(row?.rate).toMatch(/^Nets about /)
  expect(row?.conditions).toContain(phone.taxFee)
})

test('a store matched by part of its name, by another id or not at all opens a choice or the phone', () => {
  const wallet = { cards: [{ id: 'citi-double-cash' }, { id: 'amex-gold' }] }
  const here = (store: { query: string; merchantId?: string }) =>
    watch({ wallet, today: TODAY, now: NOW, store: { seen: NOW, ...store } })
      .here
  expect(here({ query: 'Target Optical' })).toMatchObject({
    open: 'choice',
    pick: null,
    label: WATCH_HERE_UNSURE,
  })
  expect(here({ query: 'Target Optical', merchantId: 'target' })).toMatchObject(
    { open: null, label: 'Target', detail: { merchantId: 'target' } },
  )
  expect(here({ query: 'Target', merchantId: 'walmart' })).toMatchObject({
    open: 'phone',
    pick: null,
  })
  expect(here({ query: 'Lulu' })).toMatchObject({ open: 'choice', pick: null })
  expect(here({ query: "Joe's Diner" })).toMatchObject({
    open: 'choice',
    pick: null,
  })
  expect(here({ query: 'Lululemon' })?.open).toBeNull()
})

test("a store Here isn't sure of keeps the name the phone searched off the Watch", () => {
  const wallet = { cards: [{ id: 'citi-double-cash' }] }
  for (const store of [
    at('12 Elm St Apt 4'),
    at('Target Optical'),
    at('Target', { merchantId: 'walmart' }),
  ]) {
    const w = watch({ wallet, today: TODAY, now: NOW, store })
    expect(w.here?.label).toBe(WATCH_HERE_UNSURE)
    expect(JSON.stringify(w.compact)).not.toContain(store.query)
  }
})

test('a store the phone places abroad is never Here', () => {
  const w = watch({
    wallet: { cards: [{ id: 'citi-double-cash' }] },
    today: TODAY,
    now: NOW,
    store: at('Target abroad', { merchantId: 'target' }),
  })
  expect(w.here).toBeNull()
  expect(w.compact.here).toBeNull()
})

test('an online checkout hands Here to the phone', () => {
  const here = watch({
    wallet: { cards: [{ id: 'citi-double-cash' }] },
    today: TODAY,
    now: NOW,
    store: at('Amazon'),
  }).here
  expect(here).toMatchObject({ open: 'phone', pick: null, label: 'Amazon' })
})

test('a car rental whose pick turns on coverage opens the phone', () => {
  for (const other of ['citi-double-cash', 'capital-one-venture-x']) {
    const w = watch({
      wallet: { cards: [{ id: 'chase-sapphire-preferred' }, { id: other }] },
      today: TODAY,
      now: NOW,
      kinds: ['travel.car_rental'],
      store: at('Hertz'),
    })
    expect(w.here).toMatchObject({ open: 'phone', pick: null })
    expect(w.kinds).toMatchObject([{ open: 'phone', pick: null }])
  }
})

test('the compact state follows the rows the Watch gets', () => {
  const only = (id: string) => ({ cards: [{ id }] })
  const abroad = watch({
    wallet: only('amazon-store-card'),
    today: TODAY,
    now: NOW,
    abroad: true,
  })
  expect(abroad.state).toBe('ready')
  expect(abroad.compact.state).toBe('no-pick')
  const target = watch({
    wallet: only('td-bank-target-circle-card'),
    today: TODAY,
    now: NOW,
    store: at('Target'),
  })
  expect(target.state).toBe('no-pick')
  expect(target.compact.here?.cardId).toBe('td-bank-target-circle-card')
  expect(target.compact.state).toBe('ready')
})

test('Here lasts five minutes from when the phone saw the store', () => {
  const wallet = { cards: [{ id: 'amex-gold' }] }
  const seen = (ago: number, now = NOW) =>
    watch({
      wallet,
      today: TODAY,
      now,
      store: { query: 'Whole Foods Market', seen: NOW - ago },
    })
  expect(seen(WATCH_HERE_MS - 1).here?.expires).toBe(NOW + 1)
  expect(seen(WATCH_HERE_MS).here).toBeNull()
  expect(seen(-1).here).toBeNull()
  expect(seen(0).compact.here?.label).toBe('Whole Foods Market')
})

test('abroad, kinds are priced for paying abroad and Here and the U.S. rows stay off the Watch', () => {
  const wallet = {
    cards: [
      { id: 'chase-freedom-unlimited' },
      { id: 'chase-sapphire-preferred' },
    ],
  }
  const w = watch({
    wallet,
    today: TODAY,
    now: NOW,
    abroad: true,
    store: at('Whole Foods Market'),
  })
  expect(w.here).toBeNull()
  expect(w.compact.here).toBeNull()
  expect(w.compact.everyday.map((r) => r.id)).toEqual(['abroad'])
  const dining = w.kinds.find((r) => r.id === 'kind:dining')
  const phone = answer({
    query: 'Restaurant',
    kind: 'dining',
    kindFrom: 'picked',
    abroad: true,
    wallet,
    today: TODAY,
  })
  expect(dining?.detail.country).toBe('ZZ')
  expect(dining?.pick?.cardId).toBe(phone.pick?.cardId)
  expect(dining?.pick?.cardId).toBe('chase-sapphire-preferred')

  const freedomFeeUnknown = {
    ...catalog,
    cards: catalog.cards.map((card) =>
      card.id === 'chase-freedom-unlimited'
        ? { ...card, foreign_transaction_fee: null }
        : card,
    ),
  }
  useCatalog(freedomFeeUnknown)
  try {
    const unpriced = watch({
      wallet: { cards: [{ id: 'chase-freedom-unlimited' }] },
      today: TODAY,
      now: NOW,
      abroad: true,
    })
    expect(unpriced.kinds.every((r) => r.open === 'phone' && !r.pick)).toBe(
      true,
    )
  } finally {
    useCatalog(catalog)
  }
})

test('a store that turns the cards away says so with no pick', () => {
  const here = watch({
    wallet: { cards: [{ id: 'amex-gold' }] },
    today: TODAY,
    now: NOW,
    store: at('Costco'),
  }).here
  expect(here).toMatchObject({
    pick: null,
    open: null,
    detail: { noPick: 'None of your cards work here.' },
  })
  expect(here?.detail.conditions.join(' ')).toContain('Visa')
})

test('kinds are bounded, unknown ones skipped, and empty or invalid wallets get nothing', () => {
  const wallet = { cards: [{ id: 'citi-double-cash' }] }
  const many = [...labels.keys()]
  expect(
    watch({ wallet, today: TODAY, now: NOW, kinds: many }).kinds,
  ).toHaveLength(WATCH_KINDS_MAX)
  expect(
    watch({
      wallet,
      today: TODAY,
      now: NOW,
      kinds: ['made-up', 'gas'],
    }).kinds.map((r) => r.id),
  ).toEqual(['kind:gas'])
  expect(watch({ wallet, today: TODAY, now: NOW }).kinds).toHaveLength(
    WATCH_KINDS.length,
  )
  for (const bad of [null, { cards: [] }, { cards: [{ id: 'nope' }] }]) {
    const w = watch({
      wallet: bad,
      today: TODAY,
      now: NOW,
      store: at('Target'),
    })
    expect([w.kinds, w.here, w.compact.kinds, w.compact.here]).toEqual([
      [],
      null,
      [],
      null,
    ])
  }
})

test('the compact projection carries no place name the phone searched, place ids, explanations or spending', () => {
  const wallet = {
    cards: [
      { id: 'amex-gold', checkout_label: 'Private nickname' },
      { id: 'citi-double-cash', cap_usage: {} },
    ],
  }
  const compact = watch({
    wallet,
    today: TODAY,
    now: NOW,
    store: at('Target Optical', { merchantId: 'target', kind: 'superstore' }),
  }).compact
  const text = JSON.stringify(compact)
  for (const word of [
    'Target Optical',
    'merchantId',
    'evidence',
    'confidence',
    'seen',
    'query',
    'latitude',
    'longitude',
    'Private nickname',
    'spent',
  ])
    expect(text).not.toContain(word)
  expect(compact.here?.label).toBe('Target')
  expect(
    watch({
      wallet,
      today: TODAY,
      now: NOW + WATCH_HERE_MS,
      store: at('Target'),
    }).compact.here,
  ).toBeNull()
})

test('the full and compact encodings stay small for the nine-card and every-card wallets', () => {
  const every = {
    cards: catalog.cards.filter((c) => !c.only_at).map((c) => ({ id: c.id })),
  }
  const sizes = [nine, every].map((wallet) => {
    const { compact, ...full } = watch({
      wallet,
      today: TODAY,
      now: NOW,
      store: at('Whole Foods Market'),
    })
    return {
      full: JSON.stringify(full).length,
      compact: JSON.stringify(compact).length,
    }
  })
  for (const { full, compact } of sizes) {
    expect(compact).toBeLessThan(full / 2)
    expect(compact).toBeLessThan(16_000)
    expect(full).toBeLessThan(64_000)
  }
})

test('fixtures for the Watch snapshot decode', async () => {
  const fixtures = {
    empty: watch({ wallet: { cards: [] }, today: TODAY, now: NOW }),
    invalid: watch({ wallet: { cards: 'bad' }, today: TODAY, now: NOW }),
    'no-pick': watch({
      wallet: { cards: [{ id: 'capital-one-rei-co-op-mastercard' }] },
      today: TODAY,
      now: NOW,
    }),
    nine: watch({
      wallet: nine,
      today: TODAY,
      now: NOW,
      store: at('Whole Foods Market'),
    }),
    abroad: watch({
      wallet: nine,
      today: TODAY,
      now: NOW,
      abroad: true,
    }),
    choice: watch({
      wallet: { cards: [{ id: 'amex-gold' }] },
      today: TODAY,
      now: NOW,
      store: at('Target Optical'),
    }),
  }
  for (const [name, w] of Object.entries(fixtures))
    await expect(
      await format(JSON.stringify(w.compact), { parser: 'json' }),
    ).toMatchFileSnapshot(`fixtures/watch/${name}.json`)
})
