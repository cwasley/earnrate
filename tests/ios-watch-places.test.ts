import { format } from 'prettier'
import { expect, onTestFinished, test } from 'vitest'
import {
  answer,
  recordPurchase,
  useApplePoi,
  useCatalog,
  walletHome,
  watch,
} from '../ios/engine/entry.ts'
import {
  WATCH_HERE_MS,
  WATCH_HERE_UNSURE,
  WATCH_KINDS,
  WATCH_KINDS_MAX,
  watchTag,
} from '../ios/engine/watch-tables.ts'
import { shortLine } from '../ios/engine/pick-terms.ts'
import type { Recommendation } from '../src/engine/types.ts'
import { loadApplePoi, loadCatalog, loadWallet } from '../src/data/load.ts'
import { placeKinds } from '../site/app/place-kinds.ts'
import { EXAMPLE_WALLET, withoutRuleNotes } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
useApplePoi(await loadApplePoi(undefined, catalog))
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
  const activate = "Activate Freedom Flex's bonus by Dec 14 to earn 7% here."
  expect(
    w.kinds.map((r) => [
      r.id,
      r.pick?.cardId ?? r.open,
      r.pick?.rate ?? r.reason,
      r.detail.ruleId,
    ]),
  ).toEqual([
    [
      'kind:grocery.supermarket',
      'amex-blue-cash-preferred',
      '6% cash back',
      'us-supermarkets',
    ],
    ['kind:dining', 'phone', activate, null],
    ['kind:dining.fast_food', 'phone', activate, null],
    ['kind:dining.fast_food|Coffee shop', 'phone', activate, null],
    ['kind:dining.bars', 'phone', null, null],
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

test('the listing wallet shows the iPhone’s Freedom Flex picks for groceries and dining', () => {
  const wallet = {
    version: 1,
    cards: [
      {
        id: 'amex-gold',
        enrolled: ['uber-cash', 'dining', 'resy'],
        skipped_credits: ['dunkin'],
      },
      {
        id: 'chase-sapphire-preferred',
        enrolled: ['chase-travel-hotels'],
        skipped_credits: ['doordash-non-restaurant'],
      },
      {
        id: 'chase-freedom-flex',
        activated: ['q4-2026-grocery'],
        skipped_credits: ['doordash-non-restaurant'],
      },
      { id: 'citi-double-cash' },
    ],
  }
  const today = '2026-12-19'
  const phone = walletHome({ wallet, today }).sheet?.rows
  const { compact, routes } = watch({
    wallet,
    today,
    now: Date.parse(`${today}T18:00:00Z`),
  })
  for (const [label, rate] of [
    ['Groceries', '5%'],
    ['Dining', '7%'],
  ] as const) {
    const cardId = 'chase-freedom-flex'
    const earn = `${rate.replace('%', 'x')} Chase Ultimate Rewards`
    expect(phone?.find((r) => r.label === label)).toMatchObject({
      cardId,
      rate,
    })
    expect(answer({ query: label, wallet, today }).pick?.reason).toContain(earn)
    expect(compact.everyday.find((r) => r.label === label)).toMatchObject({
      cardId,
      name: 'Chase Freedom Flex',
      rate: earn,
      open: null,
      reason: null,
      tag: null,
    })
  }
  expect(routes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ rowId: 'category:grocery.supermarket' }),
      expect.objectContaining({ rowId: 'category:dining' }),
    ]),
  )
})

test('Amex Gold dining shows 4x on Everyday and More picks with delivery terms in the detail', () => {
  const w = watch({
    wallet: nine,
    today: '2026-12-19',
    now: Date.parse('2026-12-19T18:00:00Z'),
  })
  const rows = [
    w.compact.everyday.find((r) => r.label === 'Dining'),
    w.compact.kinds.find((r) => r.id === 'kind:dining'),
    w.compact.kinds.find((r) => r.id === 'kind:dining.fast_food'),
  ]
  for (const row of rows) {
    expect(row).toMatchObject({
      cardId: 'amex-gold',
      name: 'Amex Gold',
      rate: '4x Amex Membership Rewards',
      open: null,
      reason: null,
      tag: null,
    })
    expect(row?.conditions.join(' ')).toMatch(/third-party delivery/i)
  }
})

test('Amex Gold hotels keeps the Amex Travel booking condition', () => {
  const w = watch({
    wallet: { cards: [{ id: 'amex-gold' }] },
    today: TODAY,
    now: NOW,
  })
  expect(w.compact.everyday.find((r) => r.label === 'Hotels')).toMatchObject({
    open: 'phone',
    reason: 'Only for prepaid hotels booked through Amex Travel.',
  })
})

test('JetBlue Plus dining holds the payment-note rate in Everyday, More picks and Here', () => {
  const { compact } = watch({
    wallet: { cards: [{ id: 'barclays-jetblue-plus' }] },
    today: TODAY,
    now: NOW,
    store: at('Starbucks'),
  })

  for (const row of [
    compact.everyday.find((r) => r.id === 'category:dining'),
    compact.kinds.find((r) => r.id === 'kind:dining'),
    compact.here,
  ]) {
    expect(row).toMatchObject({
      cardId: null,
      name: null,
      rate: null,
      open: 'phone',
      reason: null,
      tag: null,
    })
  }
  expect(compact.everyday.find((r) => r.id === 'category:other')).toMatchObject(
    {
      cardId: 'barclays-jetblue-plus',
      rate: '1x JetBlue TrueBlue points',
      open: null,
    },
  )
})

test("every kind and named store picks the phone answer's card or opens on iPhone", () => {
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
  let picks = 0
  const same = (
    row: { pick: { cardId: string } | null; open: string | null } | null,
    phone: string | null,
    what: string,
  ) => {
    if (row?.pick) picks += 1
    if (row?.open === 'phone') expect(row.pick, what).toBeNull()
    else expect(row?.pick?.cardId ?? null, what).toBe(phone)
  }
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
      same(row, phone.pick?.cardId ?? null, row.id)
    }
    for (const store of stores) {
      const here = watch({
        wallet,
        today: TODAY,
        now: NOW,
        store: at(store),
      }).here
      const phone = answer({ query: store, wallet, today: TODAY, whole: true })
      expect(here?.open, store).not.toBe('choice')
      same(here, phone.pick?.cardId ?? null, store)
    }
  }
  expect(picks).toBeGreaterThan(10)
})

test("a usable credit leads as the phone's answer does, only when its terms fit", () => {
  const here = (store: string, platinum: object) => {
    const wallet = {
      cards: [{ id: 'citi-double-cash' }, { id: 'amex-platinum', ...platinum }],
    }
    const row = watch({ wallet, today: TODAY, now: NOW, store: at(store) }).here
    const phone = answer({ query: store, wallet, today: TODAY, whole: true })
    if (row?.pick) expect(row.pick.cardId).toBe(phone.pick?.cardId)
    return row
  }
  const equinox = here('Equinox', { enrolled: ['equinox'] })
  expect(equinox).toMatchObject({
    open: null,
    pick: { cardId: 'amex-platinum', rate: '$300 credit left' },
    detail: { credit: { id: 'equinox', left: 300, until: '2026-12-31' } },
  })
  expect(equinox?.pick?.conditions).toEqual([
    'U.S. Equinox club memberships or an Equinox+ subscription.',
    "Once it's used up, Citi Double Cash earns 2%.",
  ])

  expect(here('Lululemon', { enrolled: ['lululemon'] })).toMatchObject({
    pick: null,
    open: 'phone',
    reason: 'Lululemon credit: $75 back each quarter',
  })
  expect(here('Lululemon', {})).toMatchObject({
    pick: null,
    open: 'phone',
    detail: { credit: null },
  })
  for (const state of [
    {
      enrolled: ['lululemon'],
      credit_usage: { lululemon: { period: '2026-Q4', used: 75 } },
    },
    { skipped_credits: ['lululemon'] },
  ]) {
    const row = here('Lululemon', state)
    expect(row?.pick?.cardId).toBe('citi-double-cash')
    expect(row?.detail.credit).toBeNull()
  }
})

test("a credit-led pick cites the credit's own source, or opens on iPhone without one", () => {
  const wallet = {
    cards: [
      { id: 'amex-platinum', enrolled: ['equinox'] },
      { id: 'citi-double-cash' },
    ],
  }
  const platinum = catalog.cards.find((c) => c.id === 'amex-platinum')
  const quotes = platinum?.evidence.filter((e) => e.rule === 'equinox') ?? []
  expect(quotes.length).toBeGreaterThan(0)
  const here = watch({
    wallet,
    today: TODAY,
    now: NOW,
    store: at('Equinox'),
  }).here
  expect(quotes).toContainEqual(
    expect.objectContaining({
      url: here?.detail.evidence?.url,
      quote: here?.detail.evidence?.quote,
    }),
  )
  expect(here?.detail.rule[0]).toMatch(/^Equinox credit: /)
  const unsourced = {
    ...catalog,
    cards: catalog.cards.map((card) =>
      card.id === 'amex-platinum'
        ? {
            ...card,
            evidence: card.evidence.filter((e) => e.rule !== 'equinox'),
          }
        : card,
    ),
  }
  useCatalog(unsourced)
  try {
    expect(
      watch({ wallet, today: TODAY, now: NOW, store: at('Equinox') }).here,
    ).toMatchObject({ pick: null, open: 'phone' })
  } finally {
    useCatalog(catalog)
  }
})

test("Lowe's financing note holds the Here pick", () => {
  const w = watch({
    wallet: {
      cards: [
        { id: 'mylowes-rewards-credit-card' },
        { id: 'citi-double-cash' },
      ],
    },
    today: TODAY,
    now: NOW,
    store: at("Lowe's"),
  })
  expect(w.compact.here).toMatchObject({
    label: "Lowe's",
    cardId: null,
    rate: null,
    open: 'phone',
  })
  expect(w.routes.some((r) => r.rowId === 'here')).toBe(false)
})

test('a welcome bonus that picks a card earning less opens on iPhone with why', () => {
  const wallet = {
    cards: [
      { id: 'chase-sapphire-preferred', bonus: { opened: '2026-09-08' } },
      { id: 'amex-blue-cash-preferred' },
    ],
  }
  const w = watch({
    wallet,
    today: TODAY,
    now: NOW,
    store: at('Whole Foods Market'),
  })
  expect(
    answer({ query: 'Whole Foods Market', wallet, today: TODAY, whole: true })
      .pick?.cardId,
  ).toBe('chase-sapphire-preferred')
  expect(w.compact.here).toMatchObject({
    cardId: null,
    open: 'phone',
    reason: 'For its welcome bonus.',
  })
  const kind = w.compact.kinds.find((r) => r.id === 'kind:grocery.supermarket')
  expect(kind).toMatchObject({ cardId: null, open: 'phone' })
  const row = (id: string) => w.compact.everyday.find((r) => r.id === id)
  expect(row('category:grocery.supermarket')?.cardId).not.toBe(
    'chase-sapphire-preferred',
  )
  expect(row('category:grocery.supermarket')?.conditions).not.toContain(
    'For its welcome bonus.',
  )
  expect(row('category:other')?.conditions).toContain('For its welcome bonus.')
})

test('the Netflix rule note stays in detail and the row shows the pick', () => {
  const w = watch({
    wallet: {
      cards: [{ id: 'wells-fargo-autograph' }, { id: 'citi-double-cash' }],
    },
    today: TODAY,
    now: NOW,
  })
  expect(
    w.compact.everyday.find((r) => r.id === 'merchant:netflix'),
  ).toMatchObject({
    cardId: 'wells-fargo-autograph',
    open: null,
    reason: null,
  })
})

test('a rental counter ranks without a credit for bookings made online', () => {
  for (const cards of [
    [{ id: 'citi-aadvantage-executive' }, { id: 'citi-double-cash' }],
    [{ id: 'citi-double-cash' }],
  ]) {
    const wallet = { cards }
    const w = watch({ wallet, today: TODAY, now: NOW, store: at('Avis') })
    expect(w.compact.here).toMatchObject({
      label: 'Avis',
      cardId: 'citi-double-cash',
      rate: '2% cash back',
      open: null,
    })
    expect(
      answer({ query: 'Avis', wallet, today: TODAY, whole: true }).pick?.cardId,
    ).toBe('citi-double-cash')
  }
})

test('every card at a rental counter leaves out a credit for bookings made online', () => {
  const credits = (extra: object) =>
    answer({ query: 'Avis', today: TODAY, ...extra }).credits.map((r) => [
      r.card.id,
      r.credit,
    ])
  const avis = ['citi-aadvantage-executive', 'avis-budget']
  const here = { whole: true }
  const saved = { wallet: { cards: [{ id: 'citi-double-cash' }] } }
  expect(credits(here)).not.toContainEqual(avis)
  expect(credits({ ...here, ...saved, scope: 'every' })).not.toContainEqual(
    avis,
  )
  expect(credits({})).toContainEqual(avis)
})

test('a purchase at a rental counter never uses a credit for bookings made online', () => {
  const wallet = { cards: [{ id: 'citi-aadvantage-executive' }] }
  const used = (whole: boolean) => {
    const done = recordPurchase({
      wallet,
      cardId: 'citi-aadvantage-executive',
      query: 'Avis',
      amount: 80,
      today: TODAY,
      whole,
    })
    if (!done.ok) throw new Error(done.error)
    return done.wallet?.cards[0]?.credit_usage?.['avis-budget']
  }
  expect(used(true)).toBeUndefined()
  expect(used(false)).toMatchObject({ used: 80 })
})

test('a row with no pick keeps its reason on the Watch', () => {
  const w = watch({
    wallet: { cards: [{ id: 'amex-gold' }] },
    today: TODAY,
    now: NOW,
    store: at('Costco'),
  })
  expect(w.compact.here).toMatchObject({
    cardId: null,
    open: null,
    reason: 'Costco takes only Visa in-store.',
  })
  expect(
    w.compact.everyday.find((r) => r.id === 'merchant:costco'),
  ).toMatchObject({ cardId: null, open: null, reason: 'Visa only in-store.' })
  expect(w.compact.state).toBe('ready')
  for (const row of [...w.compact.everyday, ...w.compact.kinds])
    if (row.cardId === null) expect(row.open ?? row.reason).not.toBeNull()
})

test("the lists' tag says another card's bonus comes first, and only that", () => {
  const w = watch({ wallet: nine, today: TODAY, now: NOW })
  const rows = [...w.compact.everyday, ...w.compact.kinds]
  const dining = w.compact.everyday.find((r) => r.id === 'category:dining')
  expect(dining).toMatchObject({
    cardId: null,
    open: 'phone',
    reason: "Activate Freedom Flex's bonus by Dec 14 to earn 7% here.",
    tag: 'Activate first',
  })
  for (const row of rows) {
    if (row.tag !== null) expect(row.reason).toMatch(/^Activate /)
    if (row.cardId !== null) expect(row.tag).toBeNull()
  }
  expect(
    w.compact.everyday.find((r) => r.id === 'merchant:amazon'),
  ).toMatchObject({ reason: 'Requires Amazon Prime.', tag: null })
})

test('the tag says Activate first only when the activation is the first hold', () => {
  const text = "Activate Freedom Flex's bonus by Dec 14 to earn 7% here."
  const rec = {
    activateFirst: { cardId: 'chase-freedom-flex', ruleId: 'q', text },
  } as unknown as Recommendation
  const reason = shortLine(text)
  expect(watchTag(rec, reason, { reason, first: text })).toBe('Activate first')
  // A hold too long to say came first: the reason falls through to the
  // activation's line, but it isn't what holds the pick.
  const long = `${'Booked through the card’s travel site, '.repeat(4)}only.`
  expect(shortLine(long)).toBeNull()
  expect(watchTag(rec, reason, { reason, first: long })).toBeNull()
  expect(watchTag(rec, reason, { reason, first: null })).toBeNull()
  expect(watchTag(rec, reason, null)).toBeNull()
})

test('Here carries the same network restriction as the everyday store row', () => {
  const wallet = {
    cards: [{ id: 'chase-sapphire-preferred' }, { id: 'citi-double-cash' }],
  }
  const w = watch({ wallet, today: TODAY, now: NOW, store: at('Costco') })
  const everyday = w.compact.everyday.find((r) => r.id === 'merchant:costco')
  expect(everyday?.conditions).toContain('Visa only in-store.')
  expect(w.here?.detail.conditions).toContain('Visa only in-store.')
  expect(w.compact.here).toMatchObject({
    cardId: 'chase-sapphire-preferred',
    conditions: everyday?.conditions,
  })
})

test('a store where the card it takes earns nothing spendable says that, not why the other is turned away', () => {
  const wallet = {
    cards: [{ id: 'amex-gold' }, { id: 'td-bank-nordstrom-visa' }],
  }
  const phone = answer({ query: 'Costco', wallet, today: TODAY, whole: true })
  expect(phone.pick).toBeNull()
  const w = watch({ wallet, today: TODAY, now: NOW, store: at('Costco') })
  expect(w.here?.detail.noPick).toBeTruthy()
  expect(w.compact.here).toMatchObject({
    cardId: null,
    open: null,
    reason: w.here?.detail.noPick,
  })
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
  const nordstrom = watch({
    wallet: only('td-bank-nordstrom-visa'),
    today: TODAY,
    now: NOW,
    store: at('Nordstrom'),
  })
  expect(nordstrom.state).toBe('no-pick')
  expect(nordstrom.compact.here?.cardId).toBe('td-bank-nordstrom-visa')
  expect(nordstrom.compact.state).toBe('ready')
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
  useCatalog(
    withoutRuleNotes(catalog, [
      'chase-freedom-unlimited',
      'chase-sapphire-preferred',
    ]),
  )
  onTestFinished(() => {
    useCatalog(catalog)
  })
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

test('the compact projection carries no place name the phone searched, place ids, quotes, spending, rule text or confidence', () => {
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
    'earnrate knows',
    'seen',
    'query',
    'latitude',
    'longitude',
    'Private nickname',
    '"rule',
    'confidence',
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

test('each kind carries the Apple Maps kinds of place it stands for, each one once', () => {
  const { kinds, compact } = watch({ wallet: nine, today: TODAY, now: NOW })
  const poi = kinds.map((k) => [k.id, k.poi ?? []])
  expect(poi).toEqual([
    ['kind:grocery.supermarket', ['MKPOICategoryFoodMarket']],
    ['kind:dining', ['MKPOICategoryRestaurant']],
    ['kind:dining.fast_food', []],
    ['kind:dining.fast_food|Coffee shop', ['MKPOICategoryCafe']],
    ['kind:dining.bars', ['MKPOICategoryNightlife']],
    ['kind:gas', ['MKPOICategoryGasStation']],
    ['kind:drugstore', ['MKPOICategoryPharmacy']],
  ])
  expect(compact.kinds.map((k) => [k.id, k.poi ?? []])).toEqual(poi)
  expect(compact.here?.poi).toBeUndefined()
  expect(
    watch({
      wallet: nine,
      today: TODAY,
      now: NOW,
      abroad: true,
    }).compact.kinds.map((k) => [k.id, k.poi ?? []]),
  ).toEqual(poi)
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
