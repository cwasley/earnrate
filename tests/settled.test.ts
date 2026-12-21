import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import type { Purchase } from '../src/engine/types.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema, type WalletCard } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const today = '2026-12-08'
const active = 'wells-fargo-active-cash'
const savor = 'capital-one-savor'
const preferred = 'chase-sapphire-preferred'
const quicksilver = 'capital-one-quicksilver'
const gap = 'barclays-gap-encore-mastercard'
const flex = 'chase-freedom-flex'
const blue = 'amex-blue-cash-preferred'
const customized = 'bank-of-america-customized-cash-rewards'
const platinum = 'amex-business-platinum'

function check(
  merchant: string,
  cards: (string | (Pick<WalletCard, 'id'> & Partial<WalletCard>))[],
  options: Partial<Purchase> = {},
  travelSites = false,
  credits = false,
  valuations: Record<string, number> = {},
  source = catalog,
) {
  const wallet = WalletSchema.parse({
    valuations,
    cards: cards.map((card) =>
      typeof card === 'string' ? { id: card } : card,
    ),
  })
  const purchase = {
    merchant,
    date: today,
    amount: 80,
    channel: null,
    country: 'US',
    ...options,
  }
  const at = resolvePlace(source, merchant, purchase.channel)
  const before = structuredClone({ wallet, purchase, at })
  const settings = { credits, today, travelSites }
  const native = recommend(source, wallet, purchase, at, settings)
  const { settled, conditions, ...result } = recommend(
    source,
    wallet,
    purchase,
    at,
    { ...settings, checkSettled: true },
  )
  expect(native).not.toHaveProperty('settled')
  expect(native).not.toHaveProperty('conditions')
  expect(result).toEqual(native)
  expect({ wallet, purchase, at }).toEqual(before)
  expect(settled).toBe(Boolean(result.decision) && conditions.length === 0)
  return conditions
}

test('an alternate coding matters only when the card or its return changes', () => {
  expect(
    check('Dodger Stadium', [preferred, active]).find(
      (c) => c.kind === 'coding',
    ),
  ).toMatchObject({ cardId: preferred, evidence: { category: 'dining' } })
  expect(check('Dodger Stadium', [active])).toEqual([])
})

test.each([
  'Wawa at the pump',
  'Wawa pump',
  'CircleK at pump 3',
  'Quick Trip at the fuel pump #12',
  'Holiday Gas pump #4',
  'Sheetz PAY-AT-THE-PUMP',
  'Circle K pump #4',
  'QuikTrip at gas pumps',
])(
  '%s leaves ordinary recommendations intact and removes hypothetical PayPal',
  (name) => {
    expect(check(name, ['paypal-cashback-mastercard', active])).toEqual([])
  },
)

test('payment exclusions and upgrades use the whole ranking', () => {
  const x5 = {
    id: 'credit-one-platinum-x5',
    cap_usage: { 'five-percent': { period: '2026', spent: 0 } },
  }
  const paypal = 'paypal-cashback-mastercard'
  expect(check('Verizon', [x5, active], { channel: 'online' })).toMatchObject([
    {
      kind: 'payment',
      cardId: active,
      evidence: { payment: 'paypal', affectedCardId: x5.id },
    },
  ])
  expect(check('etsy.com', [paypal, active])).toMatchObject([
    { kind: 'payment', cardId: paypal, evidence: { payment: 'paypal' } },
  ])
  expect(check('Kroger', [paypal, x5])).toMatchObject([
    { kind: 'payment', cardId: paypal },
  ])
  expect(
    check('Kroger', [
      paypal,
      {
        id: blue,
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 0 } },
      },
    ]),
  ).toEqual([])
  expect(check('Verizon', [x5, active], { payment: 'card' })).toEqual([])
})

test('a payment can supply the channel even without a payment-specific rule', () => {
  const everyday = 'amex-blue-cash-everyday'
  expect(check('Best Buy', [active, everyday])).toMatchObject([
    { kind: 'channel', cardId: everyday, evidence: { channel: 'online' } },
    { kind: 'payment', cardId: everyday, evidence: { payment: 'paypal' } },
  ])
  expect(
    check('Best Buy', [active, everyday], { channel: 'in_store' }),
  ).toEqual([])
})

test('a missing fee matters only if the card can compete without the assumed fee', () => {
  const fixture = structuredClone(catalog)
  const card = fixture.cards.find((c) => c.id === gap)
  if (!card) throw new Error('Missing Gap Encore Mastercard')
  card.foreign_transaction_fee = null
  const abroad = (merchant: string, cards: string[]) =>
    check(merchant, cards, { country: 'CA' }, false, false, {}, fixture)
  expect(abroad('Gap', [quicksilver, gap])).toMatchObject([
    { kind: 'foreign-fee', cardId: gap, evidence: { country: 'CA' } },
  ])
  expect(abroad('Dining', [savor, gap])).toEqual([])
  expect(abroad('Dining', [active])).toEqual([])
})

test('the Gap Encore Mastercard nets 1% after its known fee in Canada', () => {
  const purchase = {
    merchant: 'Gap',
    amount: 80,
    channel: null,
    country: 'CA',
    date: today,
  }
  const result = recommend(
    catalog,
    WalletSchema.parse({ cards: [{ id: gap }, { id: quicksilver }] }),
    purchase,
    resolvePlace(catalog, purchase.merchant, purchase.channel),
    { credits: false, today, checkSettled: true },
  )
  expect(result).toMatchObject({
    settled: true,
    conditions: [],
    decision: { cardId: quicksilver },
    ranked: [
      { cardId: quicksilver, earned: 1.2 },
      { cardId: gap, foreignFee: 3, effectiveReturnPct: 1, earned: 0.8 },
    ],
  })
})

test('a bare site checks other booking kinds even if the assumed hotel rate leads', () => {
  expect(
    check('Amex Travel', ['amex-platinum'], {}, true).find(
      (c) => c.kind === 'booking',
    ),
  ).toMatchObject({ cardId: 'amex-platinum', evidence: { assumed: true } })
  expect(check('Amex Travel', [active], {}, true)).toEqual([])
  expect(check('hotels', [preferred], {}, true)).toMatchObject([
    { kind: 'booking', cardId: preferred },
  ])
  expect(check('hotels', [active], {}, true)).toEqual([])
})

test('a missing quarter matters only for a usable card with room on its rotating cap', () => {
  const unlisted = { date: '2026-09-10' }
  expect(check('Kroger', [active, flex], unlisted)).toMatchObject([
    { kind: 'rotation', cardId: flex, evidence: { period: '2026-Q3' } },
  ])
  expect(
    check(
      'Kroger',
      [
        active,
        {
          id: flex,
          cap_usage: {
            'five-percent-quarterly': { period: '2026-Q3', spent: 1500 },
          },
        },
      ],
      unlisted,
    ),
  ).toEqual([])
  expect(check('Costco in store', [active, flex], unlisted)).toEqual([])
  expect(check('Costco', [active, flex], unlisted)).toMatchObject([
    { kind: 'rotation', cardId: flex },
  ])
})

test('missing room on the pick can change its return, missing room below it cannot improve a card', () => {
  expect(check('Kroger', [blue, active])).toMatchObject([
    {
      kind: 'cap',
      cardId: blue,
      evidence: { key: 'us-supermarkets', period: '2026' },
    },
  ])
  const known = {
    id: blue,
    cap_usage: { 'us-supermarkets': { period: '2026', spent: 0 } },
  }
  expect(check('Kroger', [known, 'amex-blue-cash-everyday'])).toEqual([])
})

test('a relevant activation can still be unknown after the deadline', () => {
  expect(
    check('Dining', [savor, flex], { date: '2026-12-20' }).find(
      (c) => c.kind === 'activation',
    ),
  ).toMatchObject({ cardId: flex, evidence: { ruleId: 'q4-2026-dining' } })
  expect(
    check('Kroger', [
      flex,
      {
        id: blue,
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 0 } },
      },
    ]),
  ).toEqual([])
})

test('a default choice and a possible introductory choice are both conditional', () => {
  expect(check('Dining', ['bilt-obsidian'])).toMatchObject([
    { kind: 'choice', cardId: 'bilt-obsidian' },
  ])
  expect(
    check('Dining', [savor, customized]).find((c) => c.kind === 'choice'),
  ).toMatchObject({
    cardId: customized,
    evidence: { option: 'dining', intro: true },
  })
  expect(
    check('Dining', [savor, { id: customized, opened: '2024-01-01' }]),
  ).toEqual([])
})

test('an undated intro matters only if it can win', () => {
  const miles = 'discover-it-miles'
  expect(check('Dining', [active, miles])).toMatchObject([
    { kind: 'intro', cardId: miles },
  ])
  expect(check('Dining', [savor, miles])).toEqual([])
})

test('an omitted amount can change the category or cross a minimum', () => {
  const unknown = { amount: null }
  expect(check('phone', ['wells-fargo-autograph'], unknown)).toMatchObject([
    { kind: 'amount', evidence: { category: 'electronics' } },
  ])
  expect(check('Dining', [platinum], unknown)).toMatchObject([
    { kind: 'amount', evidence: { amount: 5000 } },
  ])
  expect(
    check('Dining', [savor, platinum], unknown).map((c) => c.kind),
  ).toEqual(expect.arrayContaining(['amount', 'valuation']))
  expect(
    check('Dining', [savor, platinum], unknown, false, false, { MR: 1 }),
  ).toEqual([])
  expect(check('phone', [active], unknown)).toEqual([])
})

test('a point value matters when it moves another card ahead', () => {
  expect(check('Dining', [platinum, quicksilver])).toMatchObject([
    { kind: 'valuation', cardId: platinum, evidence: { currency: 'MR' } },
  ])
  expect(check('Dining', [platinum, savor])).toEqual([])
})

test('low confidence and stale evidence block a pick but a harmless ambiguity does not', () => {
  expect(check('Unlisted cafe xyz', [savor])).toMatchObject([
    { kind: 'confidence', evidence: { confidence: 'low' } },
  ])
  expect(check('Dining', [savor], { date: '2030-04-10' })).toMatchObject([
    { kind: 'confidence', evidence: { confidence: 'medium' } },
  ])
  expect(check('Chipotle', [savor])).toEqual([])
})

test('unresolved processor fees block a comparison even with one card, known foreign charges do not', () => {
  expect(check('taxes', [active])).toMatchObject([
    { kind: 'processor', cardId: active },
  ])
  expect(check('Dining', [active], { country: 'FR' })).toEqual([])
})

test('a missing decision is never settled', () => {
  for (const place of ['rent', 'Costco']) check(place, [savor])
})

test('an unconfirmed enrollment matters only when its credit can put the card ahead', () => {
  const at = (amount: number, valuations?: Record<string, number>) =>
    check(
      'Lululemon',
      [active, 'amex-platinum'],
      { amount },
      false,
      true,
      valuations,
    )
  expect(at(80)).toMatchObject([
    {
      kind: 'enrollment',
      cardId: 'amex-platinum',
      evidence: { creditId: 'lululemon' },
    },
  ])
  expect(at(10000).map((c) => c.kind)).toEqual(
    expect.arrayContaining(['enrollment', 'valuation']),
  )
  expect(at(10000, { MR: 1 })).toEqual([])
})

test('a ready credit still leads when a payment method leaves the recommendation unchanged', () => {
  expect(
    check(
      'Lululemon',
      [active, { id: 'amex-platinum', enrolled: ['lululemon'] }],
      { amount: null },
      false,
      true,
    ),
  ).toEqual([])
})

test('alternate coding changes the return of the welcome bonus pick below Savor', () => {
  const premium = 'bank-of-america-premium-rewards'
  const bonus = {
    opened: '2026-10-01',
    spent: 0,
    by: '2026-12-09',
    spend: 2000,
    dollars: 200,
  }
  expect(
    check('Dodger Stadium', [savor, { id: premium, bonus }]),
  ).toMatchObject([
    {
      kind: 'coding',
      cardId: premium,
      evidence: { category: 'dining', effectiveReturnPct: 2 },
    },
  ])
})

test('a wallet above the scenario limit stays undecided deterministically', () => {
  const cards = [
    flex,
    preferred,
    'discover-it-cash-back',
    'discover-it-miles',
    'discover-it-chrome',
    customized,
    platinum,
    'wells-fargo-autograph',
    'onepay-cashrewards-mastercard',
    active,
  ]
  const conditions = check('Dining', cards)
  expect(conditions).toContainEqual(expect.objectContaining({ kind: 'limit' }))
  expect(check('Dining', cards)).toEqual(conditions)
})

test('dining coding at Bellagio favors Discover only with both activation and the intro match', () => {
  const discover = 'discover-it-cash-back'
  const conditions = check('Bellagio', [
    savor,
    'credit-one-wander-amex',
    {
      id: discover,
      cap_usage: { 'five-percent-quarterly': { period: '2026-Q4', spent: 0 } },
    },
  ])
  expect(conditions).toContainEqual({
    kind: 'coding',
    cardId: discover,
    evidence: { category: 'dining', effectiveReturnPct: 10 },
  })
})

test('a phone must cost enough to count as electronics before blending the Cash+ cap', () => {
  const at = (spent: number) =>
    check(
      'phone',
      [
        active,
        {
          id: 'usbank-cash-plus',
          chosen: {
            period: '2026-Q4',
            picks: { 'five-percent': ['electronics-stores', 'gyms-fitness'] },
          },
          cap_usage: { 'five-percent-combined': { period: '2026-Q4', spent } },
        },
      ],
      { amount: null },
    )
  expect(at(1999)).toEqual([])
  expect(at(1800)).toMatchObject([
    {
      kind: 'amount',
      cardId: 'usbank-cash-plus',
      evidence: { amount: 400, category: 'electronics' },
    },
  ])
})

test('a tracked IHG milestone can overtake Savor at the remaining spend', () => {
  const id = 'chase-ihg-one-rewards'
  const held = {
    id,
    milestone_usage: { 'spend-15k': { period: '2026', spent: 14950 } },
  }
  expect(check('Dining', [savor, id], { amount: null })).toEqual([])
  expect(check('Dining', [savor, held], { amount: null })).toContainEqual({
    kind: 'amount',
    cardId: id,
    evidence: { amount: 50 },
  })
})

test('an airline credit can change the pick at its minimum purchase', () => {
  const id = 'wells-fargo-autograph-journey'
  const cards = ['amex-gold', { id, anniversary: '01-01' }]
  const at = (credits: boolean) =>
    check('Delta', cards, { amount: null }, false, credits, { MR: 1.5, WFR: 1 })
  expect(at(false)).toEqual([])
  expect(at(true)).toContainEqual({
    kind: 'amount',
    cardId: id,
    evidence: { amount: 50 },
  })
})
