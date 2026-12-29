import { expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { EPSILON } from '../../src/engine/compare.ts'
import { recommend } from '../../src/engine/recommend.ts'
import type { Purchase } from '../../src/engine/types.ts'
import {
  comparisonWallet,
  whoPays,
  type WhoPaysBill,
  type WhoPaysResult,
} from '../../src/engine/who-pays.ts'
import {
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import type { PaymentMethod } from '../../src/schema/card.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { withOnePayIntro } from '../helpers.ts'

const catalog = await loadCatalog()
const today = '2026-12-08'
const savor = 'capital-one-savor'
const active = 'wells-fargo-active-cash'
const gap = 'barclays-gap-encore-mastercard'
const double = 'citi-double-cash'
const autograph = 'wells-fargo-autograph'
const preferred = 'chase-sapphire-preferred'
const blue = 'amex-blue-cash-preferred'
const flex = 'chase-freedom-flex'
const customized = 'bank-of-america-customized-cash-rewards'

const temporary = (ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })

function bill(
  merchant = 'Dining',
  options: Partial<Purchase> = {},
  travelSites = false,
): WhoPaysBill {
  const purchase = {
    merchant,
    date: today,
    country: 'US',
    channel: null,
    amount: 80,
    ...options,
  }
  return {
    purchase,
    merchant: resolvePlace(catalog, merchant, purchase.channel),
    travelSites,
  }
}

function compare(
  request: WhoPaysBill,
  local: Wallet | string[],
  other: string[],
  ordinary = Array.isArray(local) ? temporary(local) : local,
  source = catalog,
) {
  const before = structuredClone({ request, local, other })
  const result = whoPays(source, request, local, other, today)
  const wallets = { local: ordinary, other: temporary(other) }
  expect(result.rows.map((r) => r.owner)).toEqual(['local', 'other'])
  for (const row of result.rows) {
    const wallet = wallets[row.owner]
    const native = wallet.cards.length
      ? recommend(source, wallet, request.purchase, request.merchant, {
          credits: false,
          checkSettled: true,
          today,
          travelSites: request.travelSites,
        })
      : null
    expect(row.recommendation).toEqual(native)
    expect(row.pick).toEqual(
      native?.ranked.find((r) => r.cardId === native.decision?.cardId) ?? null,
    )
  }
  const conditions = result.rows.flatMap(({ owner, recommendation }) =>
    (recommendation?.conditions ?? []).map((condition) => ({
      owner,
      ...condition,
    })),
  )
  expect(result.conditions.slice(0, conditions.length)).toMatchObject(
    conditions,
  )
  for (const extra of result.conditions.slice(conditions.length))
    expect(extra.kind).toBe('valuation')
  expect({ request, local, other }).toEqual(before)
  return result
}

// A payer at the saved or default point value, with assumed cap room, that
// another point value or the cap could change.
function expectNoted(
  result: WhoPaysResult,
  outcome: WhoPaysResult['outcome'],
  kind: WhoPaysResult['conditions'][number]['kind'],
) {
  expect(result.outcome).toBe(outcome)
  expect(result.confidence).not.toBe('high')
  expect(result.conditions.map((c) => c.kind)).toContain(kind)
}

function expectConditional(
  result: WhoPaysResult,
  kind: WhoPaysResult['conditions'][number]['kind'],
) {
  expect(result).toMatchObject({ outcome: 'undecided', delta: null })
  expect(result.confidence).not.toBe('high')
  expect(result.conditions.map((c) => c.kind)).toContain(kind)
}

test('the same dinner switches owners, including when the amount is cleared', () => {
  const a = [savor, 'capital-one-quicksilver']
  const b = [active]
  const result = compare(bill(), a, b)
  expect(result).toMatchObject({
    outcome: 'local',
    delta: 0.8,
    confidence: 'high',
  })
  expect(result.conditions).toEqual([])
  expect(result.rows.map((r) => r.pick?.earned)).toEqual([2.4, 1.6])
  expect(compare(bill(), b, a)).toMatchObject({ outcome: 'other', delta: 0.8 })
  expect(compare(bill('Dining', { amount: null }), a, b)).toMatchObject({
    outcome: 'local',
    delta: null,
  })
})

test('a local projection keeps rate settings and resolves opening dates before dropping progress', () => {
  const settings = {
    memberships: ['amazon-prime'],
    valuations: { UR: { value: 1.5 } },
    cards: [
      {
        id: customized,
        anniversary: '02-01',
        chosen: { period: '2026-Q4', picks: { 'three-percent': ['dining'] } },
      },
      {
        id: flex,
        activated: ['q4-2026-dining'],
        cap_usage: {
          'five-percent-quarterly': { period: '2026-Q4', spent: 1480 },
        },
      },
      { id: 'chase-ihg-one-rewards' },
    ],
  }
  const [first, second, third] = settings.cards
  const saved = WalletSchema.parse({
    ...settings,
    cards: [
      { ...first, bonus: { opened: '2026-11-01', spent: 900 } },
      {
        ...second,
        opened: '2025-04-01',
        bonus: { opened: '2026-11-02', spent: 450 },
      },
      {
        ...third,
        milestone_usage: { 'spend-15k': { period: '2026', spent: 14950 } },
      },
    ],
  })
  const ordinary = WalletSchema.parse({
    ...settings,
    cards: [
      { ...first, opened: '2026-11-01' },
      { ...second, opened: '2025-04-01' },
      third,
    ],
  })
  const projection = comparisonWallet(catalog, saved)
  expect(projection).toEqual(ordinary)
  expect(projection?.cards[1]?.cap_usage).not.toBe(saved.cards[1]?.cap_usage)
  expect(projection?.valuations.UR).not.toBe(saved.valuations.UR)
  expect(comparisonWallet(catalog, [customized, flex])).toEqual(
    temporary([customized, flex]),
  )
  const result = compare(bill(), saved, [customized, flex], ordinary)
  expect(result.rows.map((row) => row.pick?.effectiveReturnPct)).toEqual([6, 3])
  expect(result.rows[0].recommendation?.bonus).toBeNull()
  expect(
    result.rows[0].recommendation?.ranked.every((r) => !r.milestoneBonus),
  ).toBe(true)
})

test('the same product has separate cap histories, and unknown room is assumed', () => {
  const saved = WalletSchema.parse({
    cards: [
      {
        id: blue,
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 6000 } },
      },
    ],
  })
  const result = compare(bill('Kroger'), saved, [blue])
  expect(result.rows.map((r) => r.pick?.earned)).toEqual([0.8, 4.8])
  expect(result).toMatchObject({ outcome: 'other', delta: 4 })
  const exhausted = compare(bill('Kroger'), saved, [active])
  expect(exhausted.rows.map((r) => r.pick?.earned)).toEqual([0.8, 1.6])
  expect(exhausted).toMatchObject({ outcome: 'other', delta: 0.8 })
  expect(exhausted.rows[0].pick?.warnings.join(' ')).toMatch(/used up/i)
})

test('a temporary owner gets neither manual activation nor a category pick', () => {
  for (const id of [flex, customized]) {
    const result = compare(bill(), [active], [id])
    expect(result.rows[1].pick?.effectiveReturnPct).toBe(id === flex ? 3 : 1)
    expect(result).toMatchObject({
      outcome: id === flex ? 'other' : 'undecided',
      delta: id === flex ? 0.8 : null,
      confidence: 'medium',
    })
  }
})

test('a membership and pooled point values never cross owners', () => {
  const prime = 'chase-prime-visa'
  const member = { ...temporary([prime]), memberships: ['amazon-prime'] }
  const amazon = compare(bill('Amazon'), member, [prime])
  expect(amazon.rows.map((r) => r.pick?.effectiveReturnPct)).toEqual([5, 3])
  expect(amazon.outcome).toBe('local')
  const freedom = 'chase-freedom-unlimited'
  const pooled = { ...temporary([preferred, freedom]), valuations: { UR: 1.5 } }
  const phone = compare(bill('Verizon'), pooled, [freedom])
  expect(phone.rows.map((r) => r.pick?.currency)).toEqual(['UR', 'cash'])
  expect(phone.rows.map((r) => r.pick?.earned)).toEqual([1.8, 1.2])
})

test('a checkout balance cannot reduce either charge', () => {
  const amex = WalletSchema.parse({
    cards: [{ id: 'amex-platinum', enrolled: ['uber-cash'] }],
  })
  const result = compare(
    bill('Uber'),
    amex,
    [active],
    temporary(['amex-platinum']),
  )
  expect(result.rows.map((r) => r.pick?.charged)).toEqual([80, 80])
  expect(result.rows[0].recommendation?.balance).toBeNull()
})

test('empty and invalid sides never enter the ranking or cause a fallback', () => {
  for (const [a, b] of [
    [[], []],
    [[active], []],
    [[], [active]],
  ] as const) {
    expect(compare(bill(), [...a], [...b])).toMatchObject({
      outcome: 'undecided',
      delta: null,
    })
  }
  const invalid = { ...temporary([active]), version: 999 }
  for (const local of [
    invalid,
    [active, active],
    [active, 'unknown-product'],
    { ...temporary([active]), memberships: ['unknown'] },
  ]) {
    const result = whoPays(catalog, bill(), local, [savor], today)
    expect(result.rows[0]).toMatchObject({
      status: 'invalid',
      recommendation: null,
    })
    expect(result.rows[1].pick?.cardId).toBe(savor)
    expect(result).toMatchObject({ outcome: 'undecided', delta: null })
  }
  const result = whoPays(catalog, bill(), [active], [savor, 'missing'], today)
  expect(result.rows[1]).toMatchObject({
    status: 'invalid',
    recommendation: null,
  })
  expect(result.outcome).toBe('undecided')
})

test('invalid charges and dates stop both rankings', () => {
  for (const options of [
    { amount: 0 },
    { amount: -1 },
    { amount: NaN },
    { country: 'USA' },
    { date: '2026-02-30' },
  ]) {
    const result = whoPays(
      catalog,
      bill('Dining', options),
      [active],
      [savor],
      today,
    )
    expect(result.rows.map((r) => r.recommendation)).toEqual([null, null])
    expect(result).toMatchObject({ outcome: 'undecided', delta: null })
  }
})

test('no pick for rent or store cards elsewhere, and refused cards leave the other side paying', () => {
  const rent = compare(bill('rent'), [savor], [active])
  expect(rent.rows[0].recommendation?.categoryNote).toBeTruthy()
  expect(rent).toMatchObject({ confidence: null, resolutionConfidence: 'high' })
  const costco = compare(bill('Costco'), [savor], [active])
  expect(costco.rows[0].recommendation?.excluded[0]?.cardId).toBe(savor)
  expect(costco.rows[1].pick?.cardId).toBe(active)
  const online = compare(
    bill('Costco', { channel: 'online' }),
    [savor],
    [active],
  )
  expect(online.rows[0].pick?.cardId).toBe(savor)
  expect(online.outcome).toBe('other')
  const store = compare(bill(), ['amazon-store-card'], [active])
  expect(store.rows[0].recommendation?.excluded).toEqual([])
  for (const result of [rent, costco, store])
    expect(result.rows[0].pick).toBeNull()
  for (const result of [rent, store])
    expect(result).toMatchObject({ outcome: 'undecided', delta: null })
  expect(costco).toMatchObject({ outcome: 'other', delta: null })
})

test('a ranked brand-only card without a decision cannot win or lose', () => {
  const rei = 'capital-one-rei-co-op-mastercard'
  const result = compare(bill(), [rei], [active])
  expect(result.rows[0].recommendation?.ranked[0]?.brandOnly).toBeDefined()
  expect(result.rows[0].pick).toBeNull()
  expect(result).toMatchObject({ outcome: 'undecided', delta: null })
  expect(compare(bill('REI'), [rei], [active]).rows[0].pick?.cardId).toBe(rei)
})

test('payment conditions survive until the same checkout method is supplied', () => {
  const paypal = 'paypal-cashback-mastercard'
  const pending = compare(bill('etsy.com'), [paypal], [active])
  expect(pending.rows[0].recommendation?.ifPaying[0]?.payment).toBe('paypal')
  expect(pending).toMatchObject({ outcome: 'undecided', delta: null })
  const online = bill('etsy.com', { channel: 'online', payment: 'paypal' })
  expect(compare(online, [paypal], [active])).toMatchObject({
    outcome: 'local',
    delta: 0.8,
  })
})

test('direct and site bookings retain their requirements without comparing different bookings', () => {
  expectNoted(
    compare(bill('hotels'), [preferred], [active]),
    'either',
    'valuation',
  )
  expect(
    compare(
      bill('hotels'),
      { ...temporary([preferred]), valuations: { UR: 1 } },
      [active],
    ).outcome,
  ).toBe('either')
  const sites = compare(bill('hotels', {}, true), [preferred], [active])
  expect(sites.rows[0].pick?.through?.site).toBe('Chase Travel')
  expect(sites).toMatchObject({ outcome: 'undecided', delta: null })
  const hilton = compare(bill('Hilton', {}, true), [preferred], [active])
  expect(hilton.rows[0].pick?.siteOption?.site).toBe('Chase Travel')
  expect(hilton.rows[0].pick?.through).toBeUndefined()
  expectConditional(hilton, 'booking')
})

test('tax fees and unresolved merchants prevent a definitive verdict', () => {
  const tax = compare(bill('taxes'), [active], [savor])
  expect(tax.rows[0].recommendation?.taxNet?.headline).toBeTruthy()
  const unknown = compare(bill('Unlisted cafe xyz'), [savor], [active])
  expect(unknown.confidence).toBe('low')
  for (const result of [tax, unknown]) {
    expect(result).toMatchObject({ outcome: 'undecided', delta: null })
  }
})

test('known foreign fees and harmless alternate coding still allow a verdict', () => {
  const result = compare(bill('Chipotle', { country: 'FR' }), [active], [savor])
  expect(result.rows.map((r) => r.pick?.earned)).toEqual([-0.8, 2.4])
  expect(result.confidence).toBe('medium')
  expect(result).toMatchObject({ outcome: 'other', delta: 3.2 })
  expect(
    compare(bill('Dining', { country: 'FR' }), [savor], [active]),
  ).toMatchObject({ outcome: 'local', delta: 3.2 })
})

test('phone protection settles only the tie inside a wallet', () => {
  const result = compare(bill('Verizon'), [double, active], [double])
  expect(result.rows[0].pick?.cardId).toBe(active)
  expect(result.rows[0].recommendation?.notes.join(' ')).toContain(
    'cell phone protection',
  )
  expect(result).toMatchObject({ outcome: 'either', delta: null })
})

test('either equal rates within tolerance or equal cents settle a tie', () => {
  const near = { ...temporary([active]), valuations: { cash: 1 + EPSILON / 4 } }
  const tiny = compare(bill('Dining', { amount: null }), near, [active])
  expect(tiny.rows[0].pick?.effectiveReturnPct).toBeGreaterThan(2)
  expect(tiny).toMatchObject({ outcome: 'either', delta: null })
  const nearBelow = {
    ...temporary([active]),
    valuations: { cash: 1 - EPSILON / 4 },
  }
  const boundary = compare(bill('Dining', { amount: 0.25 }), nearBelow, [
    active,
  ])
  expect(boundary.rows.map((r) => r.pick?.earned)).toEqual([0, 0.01])
  expect(boundary).toMatchObject({ outcome: 'either', delta: null })
  expect(
    compare(bill('Dining', { amount: 0.4 }), [savor], [active]),
  ).toMatchObject({
    outcome: 'either',
    delta: null,
  })
  expect(
    compare(bill('Dining', { amount: 0.2 }), [savor], [active]),
  ).toMatchObject({
    outcome: 'local',
    delta: 0.01,
  })
})

test('only relevant unconfirmed choices matter, even below the current pick', () => {
  const cards = [customized, 'capital-one-quicksilver']
  for (const result of [
    compare(bill(), [active], cards),
    compare(bill(), cards, [active]),
  ]) {
    expectConditional(result, 'choice')
  }
  expectConditional(compare(bill(), ['bilt-obsidian'], [active]), 'choice')
  const confirmed = WalletSchema.parse({
    cards: [
      {
        id: customized,
        chosen: {
          period: '2026-Q4',
          picks: { 'three-percent': ['gas-ev-charging'] },
        },
      },
    ],
  })
  expect(compare(bill(), confirmed, [active]).outcome).toBe('other')
  expectNoted(compare(bill(), ['citi-strata'], [active]), 'either', 'valuation')
  expect(
    compare(bill(), { ...temporary(['citi-strata']), valuations: { TYP: 1 } }, [
      active,
    ]).outcome,
  ).toBe('either')
})

test('a missing amount can move a lower-ranked card past the other owner', () => {
  const platinum = {
    id: 'amex-business-platinum',
    cap_usage: { 'key-business-categories': { period: '2026', spent: 0 } },
  }
  const saved = WalletSchema.parse({ cards: [platinum], valuations: { MR: 1 } })
  const quicksilver = 'capital-one-quicksilver'
  const unknown = bill('Dining', { amount: null })
  expect(compare(unknown, saved, [quicksilver])).toMatchObject({
    outcome: 'undecided',
    delta: null,
    confidence: 'medium',
  })
  expect(compare(unknown, [active], [platinum.id, quicksilver]).outcome).toBe(
    'undecided',
  )
  expectConditional(compare(unknown, saved, [savor]), 'amount')
  const cards = [savor, platinum.id]
  expectConditional(compare(unknown, cards, [active]), 'valuation')
  const fixed = { ...temporary(cards), valuations: { MR: 1 } }
  expect(compare(unknown, fixed, [active]).outcome).toBe('local')
  expect(
    compare(bill('Dining', { amount: 4999 }), saved, [quicksilver]).outcome,
  ).toBe('other')
  expect(
    compare(bill('Dining', { amount: 5000 }), saved, [quicksilver]).outcome,
  ).toBe('local')
})

test('an unknown opening date blocks a pick even when the payer would stay the same', () => {
  const miles = 'discover-it-miles'
  const result = compare(bill(), [active], [miles])
  expect(result.rows[1].pick?.effectiveReturnPct).toBe(1.5)
  expect(result).toMatchObject({
    outcome: 'undecided',
    delta: null,
    confidence: 'medium',
  })
  expect(compare(bill(), [miles, active], [double]).outcome).toBe('undecided')
  const dated = (opened: string) =>
    WalletSchema.parse({ cards: [{ id: miles, opened }] })
  expect(compare(bill(), dated('2026-11-01'), [active]).outcome).toBe('local')
  expect(compare(bill(), dated('2024-11-01'), [active]).outcome).toBe('other')
  expectConditional(compare(bill(), [miles], ['amex-platinum']), 'intro')
  expect(compare(bill(), [savor, miles], [active]).outcome).toBe('local')
})

test('a stale merchant resolution stops both rankings before checking acceptance', () => {
  const costco = bill('Costco')
  for (const merchant of [
    bill().merchant,
    bill('Costco.com').merchant,
    { ...costco.merchant, category: 'dining' },
    { ...costco.merchant, accepts: null },
  ]) {
    const result = whoPays(
      catalog,
      { ...costco, merchant },
      [savor],
      [active],
      today,
    )
    expect(result.rows.map((r) => r.status)).toEqual([
      'invalid-bill',
      'invalid-bill',
    ])
    expect(result.outcome).toBe('undecided')
  }
})

test('normalized names, place suffixes and caller categories still rank', () => {
  const normalized = {
    ...bill('  COSTCO. '),
    merchant: bill('Costco').merchant,
  }
  expect(compare(normalized, [savor], [active]).rows[0].pick).toBeNull()
  const abroad = compare(bill('at Chipotle abroad'), [savor], [active])
  expect(abroad.rows.map((r) => r.pick?.earned)).toEqual([2.4, -0.8])
  expect(abroad).toMatchObject({ outcome: 'local', delta: 3.2 })
  for (const name of ['cafe', 'Unlisted cafe xyz']) {
    const request = bill(name)
    request.merchant = withCallerCategory(request.merchant, 'dining', catalog)
    const result = compare(request, [savor], [active])
    expect(result.rows.map((r) => r.pick?.earned)).toEqual([2.4, 1.6])
    if (name === 'cafe') expect(result.outcome).toBe('local')
    else expectConditional(result, 'confidence')
    request.merchant.confidence = 'low'
    expect(compare(request, [savor], [active]).outcome).toBe('undecided')
  }
})

test('a missing amount can cross the known remaining cap and reverse the payer', () => {
  const saved = WalletSchema.parse({
    cards: [
      {
        id: blue,
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 5920 } },
      },
    ],
  })
  const at = (amount: number | null) =>
    compare(bill('Kroger', { amount }), saved, [active])
  expectConditional(at(null), 'amount')
  const within = at(80)
  const across = at(500)
  expect(within.rows.map((r) => r.pick?.earned)).toEqual([4.8, 1.6])
  expect(across.rows.map((r) => r.pick?.earned)).toEqual([9, 10])
  expect(within).toMatchObject({ outcome: 'local', delta: 3.2 })
  expect(across).toMatchObject({ outcome: 'other', delta: 1 })
})

test('an unpicked category can overtake the pick only at the intro rate', () => {
  const cards = [savor, customized]
  for (const result of [
    compare(bill(), cards, [savor]),
    compare(bill(), [savor], cards),
  ]) {
    expectConditional(result, 'choice')
  }
  const dated = (opened: string) =>
    WalletSchema.parse({
      cards: [
        { id: savor },
        {
          id: customized,
          opened,
          chosen: { period: '2026-Q4', picks: { 'three-percent': ['dining'] } },
          cap_usage: {
            'three-and-two-percent-combined': { period: '2026-Q4', spent: 0 },
          },
        },
      ],
    })
  expect(compare(bill(), dated('2026-11-01'), [savor]).outcome).toBe('local')
  expect(compare(bill(), dated('2024-11-01'), [savor]).outcome).toBe('either')
})

test.each(['2026-12-08', '2026-12-20'])(
  'a runner-up may already be activated on %s',
  (date) => {
    const request = bill('Dining', { date })
    const result = compare(request, [active], [savor, flex])
    expect(result.rows[1].pick?.cardId).toBe(savor)
    expectNoted(result, 'other', 'activation')
  },
)

test('the amount can change phone service to an electronics purchase', () => {
  const at = (amount: number | null) =>
    compare(bill('phone', { amount }), [autograph], [active])
  expectConditional(at(null), 'amount')
  expect(at(80).outcome).toBe('local')
  expect(at(500).outcome).toBe('other')
  expect(
    compare(bill('phone bill', { amount: null }), [autograph], [active])
      .outcome,
  ).toBe('local')
})

test('normalized merchant spellings must still agree at the charge amount', () => {
  for (const [name, input] of [
    ['phone', 'phone.'],
    ['phone.', 'phone'],
  ] as const) {
    const request = {
      ...bill(name, { amount: 500 }),
      merchant: bill(input).merchant,
    }
    const result = whoPays(catalog, request, [autograph], [active], today)
    expect(result.outcome).toBe('undecided')
    expect(result.rows.map((r) => r.status)).toEqual([
      'invalid-bill',
      'invalid-bill',
    ])
  }
})

test('Dodger Stadium may code as dining and reverse who pays', () => {
  const result = compare(bill('Dodger Stadium'), [preferred], [active])
  expectConditional(result, 'coding')
  expect(result.conditions).toMatchObject([
    { owner: 'local', cardId: preferred, evidence: { category: 'dining' } },
  ])
})

test('Verizon excludes PayPal from the X5 bonus even with known cap room', () => {
  const saved = WalletSchema.parse({
    cards: [
      {
        id: 'credit-one-platinum-x5',
        cap_usage: { 'five-percent': { period: '2026', spent: 0 } },
      },
    ],
  })
  const at = (payment: PaymentMethod | null) =>
    compare(bill('Verizon', { channel: 'online', payment }), saved, [active])
  expectConditional(at(null), 'payment')
  expect(at('card').outcome).toBe('local')
  expect(at('paypal').outcome).toBe('other')
})

test('an assumed foreign fee on a Gap Encore challenger can change the pick', () => {
  const fixture = structuredClone(catalog)
  const card = fixture.cards.find((c) => c.id === gap)
  if (!card) throw new Error('Missing Gap Encore Mastercard')
  card.foreign_transaction_fee = null
  const result = compare(
    bill('Gap', { country: 'CA' }),
    ['capital-one-quicksilver', gap],
    ['capital-one-venture-x'],
    undefined,
    fixture,
  )
  expect(result.rows[0].pick?.cardId).toBe('capital-one-quicksilver')
  expectConditional(result, 'foreign-fee')
  expect(result.conditions).toMatchObject([
    {
      owner: 'local',
      cardId: gap,
      evidence: { country: 'CA' },
    },
  ])
})

test('the known Gap Encore Mastercard fee leaves Venture X ahead in Canada', () => {
  const result = compare(
    bill('Gap', { country: 'CA' }),
    ['capital-one-quicksilver', gap],
    ['capital-one-venture-x'],
  )
  expect(result).toMatchObject({
    outcome: 'other',
    delta: 0.4,
    conditions: [],
    rows: [
      { pick: { cardId: 'capital-one-quicksilver', earned: 1.2 } },
      { pick: { cardId: 'capital-one-venture-x', earned: 1.6 } },
    ],
  })
})

test('Amex Travel needs a known booking and matching booking metadata', () => {
  const request = bill('Amex Travel', {}, true)
  for (const merchant of [
    { ...request.merchant, bookedVia: [] },
    {
      ...request.merchant,
      bookedThrough: { brand: null, site: 'Amex Travel' },
    },
  ]) {
    const result = whoPays(
      catalog,
      { ...request, merchant },
      ['amex-platinum'],
      [active],
      today,
    )
    expect(result.outcome).toBe('undecided')
    expect(result.rows.map((r) => r.status)).toEqual([
      'invalid-bill',
      'invalid-bill',
    ])
  }
  expectConditional(compare(request, ['amex-platinum'], [active]), 'booking')
})

test('a missing Freedom Flex quarter leaves the Kroger comparison open', () => {
  const result = compare(
    bill('Kroger', { date: '2026-09-10' }),
    [active],
    [flex],
  )
  expectConditional(result, 'rotation')
  expect(result.conditions).toMatchObject([
    { owner: 'other', cardId: flex, evidence: { period: '2026-Q3' } },
  ])
})

test('a lower-confidence pick keeps the engine warning that explains it', () => {
  const result = compare(
    bill('Dining', { date: '2030-04-10' }),
    [savor],
    [active],
  )
  expectConditional(result, 'confidence')
})

test('a point value that could change the other pick keeps its condition', () => {
  const result = compare(
    bill(),
    [savor],
    ['amex-business-platinum', 'capital-one-quicksilver'],
  )
  expectNoted(result, 'local', 'valuation')
  expect(result.conditions).toMatchObject([
    {
      owner: 'other',
      cardId: 'amex-business-platinum',
      evidence: { currency: 'MR' },
    },
  ])
})

test('both sides keep their own evidence even for identical products', () => {
  const result = compare(bill('Kroger'), [blue], [blue])
  expectNoted(result, 'either', 'cap')
  expect(result.conditions).toMatchObject([
    { owner: 'local', kind: 'cap', cardId: blue },
    { owner: 'other', kind: 'cap', cardId: blue },
  ])
})

test.each([
  ['phone', 500, autograph, false],
  ['Amex Travel', 80, active, true],
] as const)(
  'low confidence survives a rewrite of %s',
  (place, amount, card, travelSites) => {
    const request = bill(place, { amount }, travelSites)
    request.merchant.confidence = 'low'
    const result = compare(request, [card], [active])
    expectConditional(result, 'confidence')
    expect(result.confidence).toBe('low')
    for (const row of result.rows) {
      expect(row.recommendation?.settled).toBe(false)
      expect(
        row.recommendation?.conditions.find((c) => c.kind === 'confidence'),
      ).toMatchObject({ evidence: { confidence: 'low' } })
    }
  },
)

test('a known card payment leaves the Best Buy channel open', () => {
  const saved = WalletSchema.parse({
    cards: [
      {
        id: 'amex-blue-cash-everyday',
        cap_usage: { 'us-online-retail': { period: '2026', spent: 0 } },
      },
    ],
  })
  const at = (channel: Purchase['channel']) =>
    compare(bill('Best Buy', { channel, payment: 'card' }), saved, [active])
  expect(at('in_store').outcome).toBe('other')
  expect(at('online').outcome).toBe('local')
  expectConditional(at(null), 'channel')
  expect(
    compare(bill('bestbuy.com', { payment: 'card' }), saved, [active]).outcome,
  ).toBe('local')
})

test('Discover overtakes Wander only with activation and a first-year match together', () => {
  const wander = 'credit-one-wander-amex'
  const discover = 'discover-it-cash-back'
  const at = (activated: string[], opened?: string) =>
    compare(
      bill(),
      WalletSchema.parse({
        cards: [
          { id: wander },
          {
            id: discover,
            activated,
            opened,
            cap_usage: {
              'five-percent-quarterly': { period: '2026-Q4', spent: 0 },
            },
          },
        ],
      }),
      [wander],
    )
  const activation = ['q4-2026-restaurants']
  expect(at(activation, '2026-11-01').rows[0].pick?.effectiveReturnPct).toBe(10)
  expect(at(activation, '2024-11-01').outcome).toBe('either')
  const result = at([])
  expectConditional(result, 'activation')
  expectConditional(result, 'intro')
  expect(result.conditions.find((c) => c.kind === 'intro')).toMatchObject({
    cardId: discover,
    evidence: { returnPct: 10 },
  })
})

test('an unconfirmed online shopping choice can win at Best Buy through PayPal', () => {
  const at = (payment: PaymentMethod | null, option?: string) =>
    compare(
      bill('Best Buy', { payment }),
      WalletSchema.parse({
        cards: [
          {
            id: customized,
            opened: '2024-12-01',
            cap_usage: {
              'three-and-two-percent-combined': { period: '2026-Q4', spent: 0 },
            },
            chosen: option
              ? { period: '2026-Q4', picks: { 'three-percent': [option] } }
              : undefined,
          },
        ],
      }),
      [active],
    )
  expect(at('paypal', 'online-shopping').outcome).toBe('local')
  expect(at(null, 'dining').outcome).toBe('other')
  const result = at(null)
  expectConditional(result, 'payment')
  expectConditional(result, 'choice')
  expect(result.conditions.find((c) => c.kind === 'choice')).toMatchObject({
    cardId: customized,
    evidence: { option: 'online-shopping', intro: false },
  })
})

test('Petco defaults to the store but its website can reverse who pays', () => {
  const saved = WalletSchema.parse({
    cards: [
      {
        id: 'amex-blue-cash-everyday',
        cap_usage: { 'us-online-retail': { period: '2026', spent: 0 } },
      },
    ],
  })
  const at = (channel: Purchase['channel']) =>
    compare(bill('Petco', { channel }), saved, [active])
  expect(at('in_store').outcome).toBe('other')
  expect(at('online').outcome).toBe('local')
  expect(compare(bill('petco.com'), saved, [active]).outcome).toBe('local')
  expectConditional(at(null), 'channel')
})

test('Costco online can admit a Mastercard excluded at the register', () => {
  const cards = { ...temporary([preferred, double]), valuations: { UR: 1 } }
  expect(compare(bill('Costco in store'), cards, [active]).outcome).toBe(
    'other',
  )
  expect(compare(bill('costco.com'), cards, [active]).outcome).toBe('either')
  expectConditional(compare(bill('Costco'), cards, [active]), 'channel')
})

test('pooled points can reverse the payer when foreign fees differ', () => {
  const cards = [preferred, 'chase-freedom-unlimited']
  const at = (UR?: number) =>
    compare(
      bill('drugstore', { country: 'CA' }),
      { ...temporary(cards), valuations: UR === undefined ? {} : { UR } },
      ['capital-one-quicksilver'],
    )
  expect(at(1).outcome).toBe('other')
  expect(at(2.1).outcome).toBe('local')
  expectNoted(at(), 'other', 'valuation')
  expect(at().conditions).toContainEqual({
    owner: 'local',
    kind: 'valuation',
    cardId: cards[1],
    evidence: { currency: 'UR', centsPerUnit: 2.1 },
    flips: 'local',
  })
})

test('Hilton through Chase Travel fixes the booking just like a hotel through the site', () => {
  for (const name of ['hotel', 'Hilton']) {
    const result = compare(
      bill(`${name} through Chase Travel`, {}, true),
      [preferred],
      [active],
    )
    expect(result.outcome).toBe('local')
    expect(result.rows[0].pick?.effectiveReturnPct).toBe(5)
  }
})

test('Delta can still bill a ticket booked through Chase Travel', () => {
  expectConditional(
    compare(
      bill('Delta through Chase Travel', {}, true),
      [preferred],
      [active],
    ),
    'booking',
  )
})

test('irrelevant Cash+ and Custom Cash picks leave Chewy below the scenario limit', () => {
  const cards = ['usbank-cash-plus', 'citi-custom-cash', active]
  for (const payment of ['card', null] as const) {
    const result = compare(bill('Chewy', { payment }), cards, [
      'capital-one-quicksilver',
    ])
    expect(result.conditions).toEqual([])
    expect(result.outcome).toBe('local')
  }
})

test('Cash+ electronics stays relevant only above the phone category threshold', () => {
  const cards = ['usbank-cash-plus', 'citi-custom-cash', active]
  const result = compare(bill('phone', { amount: null }), cards, [
    'capital-one-quicksilver',
  ])
  expectConditional(result, 'amount')
  expect(result.conditions).toContainEqual({
    owner: 'local',
    kind: 'choice',
    cardId: 'usbank-cash-plus',
    evidence: {
      choiceId: 'five-percent',
      option: 'electronics-stores',
      intro: false,
    },
  })
})

test('point values can reverse the payer without changing either pick', () => {
  const request = bill('Ulta Beauty', { payment: 'card', amount: null })
  const blue = 'bilt-blue'
  const spark = 'capital-one-spark-cash-plus'
  const local = (BILT: number) => ({
    ...temporary([blue]),
    valuations: { BILT },
  })
  expect(compare(request, local(1), [spark]).outcome).toBe('other')
  expect(compare(request, local(2.2), [spark]).outcome).toBe('local')
  expectNoted(compare(request, [blue], [spark]), 'other', 'valuation')
  expectNoted(compare(request, [spark], [blue]), 'local', 'valuation')
  expect(compare(request, [blue], [blue])).toMatchObject({
    outcome: 'either',
    conditions: [],
  })
  expect(compare(bill(), [blue], [savor]).outcome).toBe('other')
})

test('a card first accepted online can overtake the register pick at its intro rate', async () => {
  const pinned = await withOnePayIntro()
  const onepay = 'onepay-cashrewards-mastercard'
  const pays = (request: WhoPaysBill, local: Wallet | string[]) =>
    compare(request, local, [active], undefined, pinned)
  expectConditional(pays(bill('Costco'), [active, onepay]), 'intro')
  expect(pays(bill('Costco in store'), [active, onepay]).outcome).toBe('either')
  const saved = WalletSchema.parse({
    cards: [{ id: active }, { id: onepay, opened: today }],
  })
  expect(pays(bill('costco.com'), saved).outcome).toBe('local')
})

test('a phone purchase abroad keeps its foreign fees when the amount means electronics', () => {
  const request = bill('phone abroad', { amount: 500 })
  const result = whoPays(catalog, request, [active], [savor], today)
  expect(result).toEqual(
    compare(
      bill('phone abroad', { amount: 500, country: 'ZZ' }),
      [active],
      [savor],
    ),
  )
  expect(result).toMatchObject({ outcome: 'other', delta: 10 })
})

test('stale in-store wording cannot rule out Costco online', () => {
  const request = {
    ...bill('Costco'),
    merchant: bill('Costco in store').merchant,
  }
  const result = whoPays(
    catalog,
    request,
    ['chase-freedom-unlimited', double],
    [active],
    today,
  )
  expect(result.rows.map((row) => row.status)).toEqual([
    'invalid-bill',
    'invalid-bill',
  ])
})

test('Costco Gas does not admit online-only networks at the pump', () => {
  expect(
    compare(bill('Costco Gas'), ['chase-freedom-unlimited', double], [active])
      .outcome,
  ).toBe('other')
})

test('direct Airbnb excludes Amex Travel while a bare portal keeps its possible bookings', () => {
  const platinum = 'amex-platinum'
  const saved = { ...temporary([platinum]), valuations: { MR: 1 } }
  expect(compare(bill('Airbnb'), saved, [active]).outcome).toBe('other')
  expect(
    compare(bill('Airbnb'), [platinum], [active]).conditions.map((c) => c.kind),
  ).toEqual(['valuation'])
  expectConditional(
    compare(bill('Airbnb', {}, true), saved, [active]),
    'booking',
  )
  expectConditional(compare(bill('Amex Travel'), saved, [active]), 'booking')
})

test('a portal can lose a direct flight rate even if no card earns more through the site', () => {
  const rise = ['chase-freedom-rise']
  const hyatt = {
    ...temporary(['chase-world-of-hyatt']),
    valuations: { 'world-of-hyatt': 1 },
  }
  expect(compare(bill('flights'), hyatt, rise).outcome).toBe('local')
  expectConditional(compare(bill('flights', {}, true), hyatt, rise), 'booking')
  expect(
    compare(bill('flights through Citi Travel'), hyatt, rise).outcome,
  ).toBe('other')
})

test.each([
  'Walmart Gas',
  'Sam’s Club Gas',
  'BJ’s Gas',
  'Kroger fuel center',
  'gas',
])('%s does not imply an online PayPal checkout', (name) => {
  const paypal = ['paypal-cashback-mastercard']
  expect(compare(bill(name, { amount: 100 }), paypal, [active])).toMatchObject({
    outcome: 'other',
    delta: 0.5,
    conditions: [],
  })
})

test('explicit pump checkout rules out PayPal at every gas and convenience chain', () => {
  const stores = [
    ...catalog.merchants.overrides,
    ...catalog.merchants.seed,
  ].filter(
    (m) =>
      m.category === 'gas' &&
      m.ambiguity?.may_code_as.includes('convenience_store'),
  )
  expect(stores.length).toBeGreaterThan(0)
  for (const { name } of stores) {
    const request = bill(`${name} at the pump`, { amount: 100, payment: null })
    expect(
      compare(request, ['paypal-cashback-mastercard'], [active]),
      name,
    ).toMatchObject({
      outcome: 'other',
      delta: 0.5,
      conditions: [],
    })
  }
})

test('pump wording preserves supplied checkout details and app purchases', () => {
  const at = (merchant: string, options: Partial<Purchase> = {}) =>
    compare(
      bill(merchant, { amount: 100, ...options }),
      ['paypal-cashback-mastercard'],
      [active],
    )
  const pump = 'Wawa at the pump'
  expect(at(pump, { payment: 'paypal' })).toMatchObject({
    outcome: 'local',
    delta: 1,
  })
  expect(at(pump, { payment: 'card' })).toMatchObject({
    outcome: 'other',
    delta: 0.5,
  })
  expectConditional(at(pump, { channel: 'online' }), 'payment')
  for (const name of [
    'Wawa',
    'Wawa pumpkin coffee',
    'Wawa in Short Pump',
    'Wawa, Short Pump',
    'Wawa Short Pump',
    'Wawa at Pump Road',
    'Wawa not at the pump',
    'Wawa at the pump/online',
    'Wawa at the pump / app',
    'Wawa online at the pump',
    'Wawa in the app at the pump',
    'Wawa at the pump in app',
  ])
    expectConditional(at(name), 'payment')
})

test('an explicit app checkout keeps online methods available', () => {
  const paypal = ['paypal-cashback-mastercard']
  expectConditional(
    compare(bill('Walmart Gas', { channel: 'online' }), paypal, [active]),
    'payment',
  )
  expect(
    compare(bill('Walmart Gas', { payment: 'paypal' }), paypal, [active])
      .outcome,
  ).toBe('local')
})

test('an open valuation answers at its value and notes the range, while a saved value settles it', () => {
  const request = bill('Ulta Beauty', { payment: 'card', amount: null })
  const at = (BILT: Wallet['valuations'][string]) =>
    compare(request, { ...temporary(['bilt-blue']), valuations: { BILT } }, [
      'capital-one-spark-cash-plus',
    ])
  expectNoted(at({}), 'other', 'valuation')
  expectNoted(at({ value: 1, range: [1, 2.2] }), 'other', 'valuation')
  expect(at({ range: [1, 1.6] }).outcome).toBe('other')
  expect(at({ value: 1 }).outcome).toBe('other')
  expect(at({ value: 2.2 }).outcome).toBe('local')
})

test('PayPal selects the online view and its accepted networks unless the store is explicit', () => {
  const paypal = ['paypal-cashback-mastercard']
  const cash = ['chase-freedom-unlimited', double]
  const paid = (name: string, local: string[]) =>
    whoPays(
      catalog,
      bill(name, { amount: 100, payment: 'paypal' }),
      local,
      [active],
      today,
    )
  expect(paid('Petco', paypal)).toMatchObject({ outcome: 'local', delta: 1 })
  expect(paid('Costco', cash).outcome).toBe('either')
  expect(paid('Costco in store', cash).outcome).toBe('other')
  expect(paid('Costco Gas', cash).outcome).toBe('other')
  const explicit = compare(
    bill('Petco', { amount: 100, channel: 'online', payment: 'paypal' }),
    paypal,
    [active],
  )
  expect(paid('Petco', paypal)).toEqual({
    ...explicit,
    rows: explicit.rows.map((row) => ({
      ...row,
      recommendation: row.recommendation && {
        ...row.recommendation,
        assumptions: [
          ...row.recommendation.assumptions,
          'Assumes an online purchase, since PayPal checkout is online.',
        ],
      },
    })),
  })
})

test('an in-store fuel purchase cannot trigger the online PayPal exclusion', () => {
  const local = WalletSchema.parse({
    cards: [
      {
        id: 'credit-one-platinum-x5',
        cap_usage: { 'five-percent': { period: '2026', spent: 2575 } },
      },
    ],
  })
  const request = bill('gas', {
    amount: 1460.02,
    channel: 'in_store',
    date: '2026-05-24',
  })
  expect(
    compare(request, local, ['chase-ihg-one-rewards-premier-select']).outcome,
  ).toBe('local')
})

test.each(['Kroger', 'Verizon'])(
  '%s cannot require PayPal for an explicitly in-store purchase',
  (name) => {
    const local = WalletSchema.parse({
      cards: [
        {
          id: 'credit-one-platinum-x5',
          cap_usage: { 'five-percent': { period: '2026', spent: 0 } },
        },
      ],
    })
    for (const request of [
      bill(name, { amount: 100, channel: 'in_store' }),
      bill(`${name} in store`, { amount: 100 }),
    ])
      expect(compare(request, local, [active])).toMatchObject({
        outcome: 'local',
        delta: 3,
        conditions: [],
      })
    expectConditional(compare(bill(name), local, [active]), 'payment')
  },
)

test.each(['Wawa', 'Sheetz', 'Circle K'])(
  '%s may be a convenience store with app checkout',
  (name) => {
    const local = WalletSchema.parse({
      cards: [
        {
          id: customized,
          opened: '2024-12-01',
          cap_usage: {
            'three-and-two-percent-combined': { period: '2026-Q4', spent: 0 },
          },
          chosen: {
            period: '2026-Q4',
            picks: { 'three-percent': ['online-shopping'] },
          },
        },
      ],
    })
    const at = (merchant: string) =>
      compare(bill(merchant, { amount: 100, payment: 'card' }), local, [active])
    expectConditional(at(name), 'channel')
    expect(at(`${name} at the pump`)).toMatchObject({
      outcome: 'other',
      delta: 1,
    })
    expect(at(`${name} in store`)).toMatchObject({ outcome: 'other', delta: 1 })
    expect(at(`${name} in app`)).toMatchObject({ outcome: 'local', delta: 1 })
  },
)
