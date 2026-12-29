import { expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import type { Purchase } from '../../src/engine/types.ts'
import { whoPays } from '../../src/engine/who-pays.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { withOnePayIntro } from '../helpers.ts'

const catalog = await loadCatalog()
const today = '2026-12-08'
const blue = 'amex-blue-cash-preferred'
const active = 'wells-fargo-active-cash'
const savor = 'capital-one-savor'
const flex = 'chase-freedom-flex'
const platinum = 'amex-platinum'
const key = 'us-supermarkets'

function compare(
  merchant: string,
  local: Wallet | string[],
  other: string[],
  options: Partial<Purchase> = {},
  travelSites = false,
  source = catalog,
) {
  const purchase = {
    merchant,
    date: today,
    amount: 80,
    country: 'US',
    channel: null,
    ...options,
  }
  const bill = {
    purchase,
    merchant: resolvePlace(source, merchant, purchase.channel),
    travelSites,
  }
  const before = structuredClone({ bill, local, other })
  const result = whoPays(source, bill, local, other, today)
  expect({ bill, local, other }).toEqual(before)
  return result
}

const uncertain = { outcome: 'undecided', delta: null }

test.each([
  [5920, 4.8, 'local', 3.2],
  [5960, 2.8, 'local', 1.2],
  [5984, 1.6, 'either', null],
  [5992, 1.2, 'other', 0.4],
  [6000, 0.8, 'other', 0.8],
] as const)(
  'Kroger with %i spent this year blends only the remaining room',
  (spent, earned, outcome, delta) => {
    const wallet = WalletSchema.parse({
      cards: [{ id: blue, cap_usage: { [key]: { period: '2026', spent } } }],
    })
    const result = compare('Kroger', wallet, [active])
    expect(result).toMatchObject({ outcome, delta, capBounds: [] })
    expect(result.rows.map((r) => r.pick?.earned)).toEqual([earned, 1.6])
  },
)

test('untracked cap room is assumed, and either owner is told the cap could change who pays', () => {
  for (const owner of ['local', 'other'] as const) {
    const result =
      owner === 'local'
        ? compare('Kroger', [blue], [active])
        : compare('Kroger', [active], [blue])
    expect(result).toMatchObject({
      outcome: owner,
      delta: 3.2,
      confidence: 'medium',
      capBounds: [
        {
          owner,
          caps: [{ cardId: blue, key, period: '2026' }],
          upper: { cardId: blue, earned: 4.8 },
          lower: { cardId: blue, earned: 0.8 },
          mayChangePayer: true,
        },
      ],
    })
  }
  const large = compare('Kroger', [blue], [active], { amount: 8000 })
  expect(large.capBounds[0]).toMatchObject({
    upper: { earned: 380 },
    lower: { earned: 80 },
  })
  const noAmount = compare('Kroger', [blue], [active], { amount: null })
  expect(noAmount.capBounds[0]).toMatchObject({
    upper: { earned: null, effectiveReturnPct: 6 },
    lower: { earned: null, effectiveReturnPct: 1 },
  })
})

test('the floor follows a different winner, including another unknown cap', () => {
  const everyday = 'amex-blue-cash-everyday'
  const quicksilver = 'capital-one-quicksilver'
  const result = compare('Kroger', [blue, everyday, quicksilver], [active])
  expect(result.capBounds).toMatchObject([
    {
      caps: [
        { cardId: blue, key },
        { cardId: everyday, key },
      ],
      upper: { cardId: blue, earned: 4.8 },
      lower: { cardId: quicksilver, earned: 1.2 },
      mayChangePayer: true,
    },
  ])
  expect(compare('Kroger', [blue, savor], [active]).capBounds[0]).toMatchObject(
    {
      lower: { cardId: savor, earned: 2.4 },
      mayChangePayer: false,
    },
  )
  const both = compare('Kroger', [blue], [blue])
  expect(both.capBounds.map((b) => [b.owner, b.mayChangePayer])).toEqual([
    ['local', true],
    ['other', true],
  ])
})

test('an exhausted shared cap uses this quarter, activation and the original checkout', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: flex,
        activated: ['q4-2026-dining'],
        cap_usage: {
          'five-percent-quarterly': { period: '2026-Q3', spent: 1500 },
        },
      },
    ],
  })
  const result = compare('Dining', wallet, [active], { country: 'CA' })
  expect(result.capBounds).toMatchObject([
    {
      caps: [{ key: 'five-percent-quarterly', period: '2026-Q4' }],
      upper: { earned: 5.6 },
      lower: { earned: 2.4 },
    },
  ])
  const paypal = 'paypal-cashback-mastercard'
  expect(
    compare('Kroger', [blue, paypal], [active], {
      payment: 'paypal',
      channel: 'online',
    }).capBounds[0]?.lower,
  ).toMatchObject({ cardId: paypal, earned: 2.4 })
  expect(
    compare('Kroger', [blue, paypal], [active], {
      payment: 'card',
      channel: 'in_store',
    }).capBounds[0]?.lower,
  ).toMatchObject({ cardId: paypal, earned: 1.2 })
})

test('a cardmember year uses the anniversary and never invents a missing period', () => {
  const id = 'pnc-cash-rewards-visa'
  const wallet = WalletSchema.parse({ cards: [{ id, anniversary: '12-12' }] })
  expect(compare('Dining', wallet, [active]).capBounds[0]).toMatchObject({
    caps: [{ period: '2025' }],
    lower: { earned: 0.8 },
  })
  expect(compare('Dining', [id], [active]).capBounds[0]).toMatchObject({
    caps: [{ period: null }],
    lower: null,
    mayChangePayer: null,
  })
})

test('missing settings stay at ordinary rates, hold back only a side that would lose, and never manufacture an upside', () => {
  for (const [id, kind, rate, verdict] of [
    [flex, 'activation', 3, { outcome: 'other', delta: 0.8 }],
    ['bank-of-america-customized-cash-rewards', 'choice', 1, uncertain],
  ] as const) {
    const result = compare('Dining', [active], [id])
    expect(result).toMatchObject({
      ...verdict,
      capBounds: [],
      confidence: 'medium',
    })
    expect(result.rows[1].pick?.effectiveReturnPct).toBe(rate)
    expect(result.conditions).toContainEqual(
      expect.objectContaining({ owner: 'other', kind, cardId: id }),
    )
  }
  expect(
    compare('Kroger', [blue, 'amex-gold'], [active]).capBounds[0],
  ).toMatchObject({
    upper: { cardId: blue, earned: 4.8 },
    lower: { cardId: 'amex-gold', earned: 0.8 },
    mayChangePayer: true,
  })
})

test('a ready credit on the same card can reverse the payer without exposing a balance', () => {
  const at = (used: number, amount: number | null = 80) =>
    compare(
      'Lululemon',
      WalletSchema.parse({
        valuations: { MR: 1 },
        cards: [
          {
            id: platinum,
            enrolled: ['lululemon'],
            credit_usage: { lululemon: { period: '2026-Q4', used } },
          },
        ],
      }),
      [active],
      { amount },
    )
  for (const result of [at(0), at(52.49), at(0, null)]) {
    expect(result).toMatchObject({ ...uncertain, confidence: 'medium' })
    expect(result.personal).toEqual({
      benefits: ['credit'],
      changesCard: false,
      mayChangePayer: true,
      showYourCards: true,
    })
    expect(result.rows[0].pick?.credit).toBeNull()
  }
  expect(at(0)).toEqual(at(52.49))
  expect(at(74.99)).toMatchObject({ outcome: 'other', personal: null })
  expect(at(75)).toMatchObject({ outcome: 'other', personal: null })
  expect(compare('Lululemon', [platinum], [active]).personal).toBeNull()
})

test('a different personal card can lead without changing the payer', () => {
  const wallet = WalletSchema.parse({
    valuations: { MR: 1 },
    cards: [{ id: active }, { id: platinum, enrolled: ['lululemon'] }],
  })
  const result = compare('Lululemon', wallet, [savor])
  expect(result).toMatchObject({
    outcome: 'local',
    personal: {
      benefits: ['credit'],
      changesCard: true,
      mayChangePayer: false,
    },
  })
  expect(result.rows[0].pick?.cardId).toBe(active)
})

test('pooled checkout money stays private and never reduces the ordinary charge', () => {
  const at = (used: number) =>
    compare(
      'Uber',
      WalletSchema.parse({
        valuations: { MR: 1 },
        cards: [platinum, 'amex-gold'].map((id) => ({
          id,
          enrolled: ['uber-cash'],
          credit_usage: {
            'uber-cash': {
              period: '2026-12',
              used: id === platinum ? 34.5 : used,
            },
          },
        })),
      }),
      [active],
    )
  expect(at(10)).toMatchObject({ outcome: 'other', personal: null })
  expect(at(9.7)).toMatchObject({ outcome: 'other', personal: null })
  const result = at(9.5)
  expect(result).toMatchObject({
    ...uncertain,
    personal: { benefits: ['checkout'], mayChangePayer: true },
  })
  expect(result.rows.map((r) => r.pick?.charged)).toEqual([80, 80])
  expect(result.rows[0].recommendation?.balance).toBeNull()
})

test('milestones and welcome offers can change the payer even on the ordinary local winner', () => {
  const wallet = WalletSchema.parse({
    valuations: { 'ihg-points': 0.5 },
    cards: [
      {
        id: 'chase-ihg-one-rewards',
        milestone_usage: { 'spend-15k': { period: '2026', spent: 14950 } },
      },
    ],
  })
  const milestone = compare('Dining', wallet, [savor])
  expect(milestone).toMatchObject({
    ...uncertain,
    personal: {
      benefits: ['milestone'],
      changesCard: false,
      mayChangePayer: true,
    },
  })
  expect(milestone.rows[0].pick?.milestoneBonus).toBeNull()
  const at = (spent: number) =>
    compare(
      'Dining',
      WalletSchema.parse({
        cards: [{ id: active, bonus: { opened: '2026-10-01', spent } }],
      }),
      [savor],
    )
  for (const result of [at(23), at(423)]) {
    expect(result).toMatchObject({
      ...uncertain,
      personal: { benefits: ['welcome'], mayChangePayer: true },
    })
    expect(result.rows[0].recommendation?.bonus).toBeNull()
  }
  expect(at(500)).toMatchObject({ outcome: 'other', personal: null })
})

test('a side whose cards the store refuses leaves the other paying', () => {
  const blocked = compare('Costco in store', [blue], [active])
  expect(blocked.rows[0].recommendation?.excluded[0]?.cardId).toBe(blue)
  expect(blocked).toMatchObject({ outcome: 'other', delta: null })
  const mine = compare('Costco in store', [active], [blue, savor])
  expect(mine).toMatchObject({ outcome: 'local', delta: null })
})

test('a store taken to be in store gives a payer only if paying online would too', () => {
  const visa = 'citi-costco-anywhere-visa'
  expect(compare('Costco', [visa, 'amex-gold'], [savor, flex])).toMatchObject({
    outcome: 'local',
    delta: null,
  })
  expect(
    compare('Costco', [visa], [savor], { channel: 'online' }),
  ).toMatchObject({ outcome: 'local', delta: 0.8 })
})

test('outside-brand rewards and incompatible bookings stay incomparable', () => {
  const brand = compare(
    'Dining',
    ['capital-one-rei-co-op-mastercard'],
    [active],
  )
  const sites = compare(
    'hotels',
    ['chase-sapphire-preferred'],
    ['capital-one-venture-x'],
    {},
    true,
  )
  expect(sites.conditions.some((c) => c.kind === 'booking')).toBe(true)
  for (const result of [brand, sites])
    expect(result).toMatchObject({ ...uncertain, capBounds: [] })
  const rent = compare('rent', [active], [savor])
  expect(rent).toMatchObject({
    ...uncertain,
    confidence: null,
    resolutionConfidence: 'high',
  })
})

test('tax comparisons preserve processor evidence, including business fees', () => {
  const result = compare('taxes', ['capital-one-spark-cash-plus'], [active], {
    amount: 1000,
  })
  expect(result).toMatchObject(uncertain)
  expect(result.taxNet).toEqual(
    result.rows.map((r) => r.recommendation?.taxNet),
  )
  expect(result.taxNet?.every((n) => n?.headline && n.note)).toBe(true)
  expect(result.taxNet?.[0]).not.toEqual(result.taxNet?.[1])
})

test("money sent through PayPal is as sure as PayPal Cashback's terms", () => {
  const sent = (other: string) =>
    compare('send money', ['paypal-cashback-mastercard'], [other], {
      amount: 100,
      payment: 'paypal',
    })
  expect(sent('chase-freedom-unlimited')).toMatchObject({
    confidence: 'medium',
  })
  expect(sent('sofi-unlimited-2')).toMatchObject({ confidence: 'low' })
})

test('guesses stay low, known foreign fees stay net and a displayed tie has no delta', () => {
  expect(compare('Unlisted cafe xyz', [savor], [active])).toMatchObject({
    ...uncertain,
    confidence: 'low',
  })
  expect(
    compare('Chipotle', [active], [savor], { country: 'FR' }),
  ).toMatchObject({
    outcome: 'other',
    delta: 3.2,
    confidence: 'medium',
    taxNet: null,
  })
  expect(compare('Dining', [active], [savor], { amount: 0.01 })).toMatchObject({
    outcome: 'either',
    delta: null,
  })
})

test('overlapping ranges can make either cap matter even when the higher ceiling wins at first', () => {
  const result = compare('Kroger', ['amex-blue-cash-everyday'], [blue])
  expect(result.capBounds.map((b) => b.mayChangePayer)).toEqual([true, true])
})

test('a replacement card can introduce missing choices or activations only after exhaustion', () => {
  const custom = 'citi-custom-cash'
  const discover = 'discover-it-cash-back'
  const dining = WalletSchema.parse({
    cards: [
      { id: flex, activated: ['q4-2026-dining'] },
      { id: discover, opened: '2023-10-01' },
    ],
  })
  for (const [result, kind, cardId] of [
    [compare('Kroger', [blue, custom], [active]), 'choice', custom],
    [
      compare('Dining', dining, ['credit-one-wander-amex']),
      'activation',
      discover,
    ],
  ] as const) {
    expect(result).toMatchObject({ outcome: 'local' })
    expect(result.conditions.map((c) => c.kind)).toEqual(['cap'])
    expect(result.capBounds[0]?.lower).toBeNull()
    expect(result.capBounds[0]?.conditions).toContainEqual(
      expect.objectContaining({ kind, cardId }),
    )
  }
})

test('a welcome offer can break an ordinary tie but cannot outweigh a larger loss', () => {
  const wallet = (spent: number, dollars: number) =>
    WalletSchema.parse({
      cards: [{ id: active, bonus: { opened: '2026-10-01', spent, dollars } }],
    })
  const tie = compare('Dining', wallet(405, 50), [active])
  expect(tie).toMatchObject({
    ...uncertain,
    personal: { benefits: ['welcome'], mayChangePayer: true },
  })
  expect(compare('Dining', wallet(0, 0.01), [savor])).toMatchObject({
    outcome: 'other',
    personal: null,
  })
})

test('clearing the amount still checks private milestones and offers without exposing their thresholds', () => {
  const at = (spent: number) =>
    compare(
      'Dining',
      WalletSchema.parse({
        valuations: { 'ihg-points': 0.5 },
        cards: [
          {
            id: 'chase-ihg-one-rewards',
            milestone_usage: { 'spend-15k': { period: '2026', spent } },
          },
        ],
      }),
      [savor],
      { amount: null },
    )
  expect(at(14950)).toMatchObject({
    ...uncertain,
    confidence: 'medium',
    personal: {
      benefits: ['milestone'],
      mayChangePayer: true,
      showYourCards: true,
    },
  })
  expect(at(14950)).toEqual(at(14970))
  expect(at(15000)).toMatchObject({ outcome: 'other', personal: null })
  const offer = WalletSchema.parse({
    cards: [{ id: active, bonus: { opened: '2026-10-01', spent: 423 } }],
  })
  expect(compare('Dining', offer, [savor], { amount: null })).toMatchObject({
    ...uncertain,
    personal: { benefits: ['welcome'], mayChangePayer: true },
  })
})

test('an off-brand card can have a personal offer without a shared pick', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'capital-one-rei-co-op-mastercard',
        bonus: {
          opened: '2026-10-01',
          spent: 10,
          spend: 200,
          by: '2026-12-19',
          dollars: 200,
        },
      },
    ],
  })
  const result = compare('Dining', wallet, [savor])
  expect(result).toMatchObject({
    ...uncertain,
    personal: { benefits: ['welcome'], showYourCards: true },
  })
  expect(result.rows[0].pick).toBeNull()
  expect(result.rows[0].recommendation?.bonus).toBeNull()
})

test('a credit can change the payer at the saved point value without changing either ordinary pick', () => {
  const at = (MR?: number) =>
    compare(
      'Lululemon',
      WalletSchema.parse({
        valuations: MR ? { MR } : {},
        cards: [
          {
            id: platinum,
            enrolled: ['lululemon'],
            credit_usage: { lululemon: { period: '2026-Q4', used: 74 } },
          },
        ],
      }),
      ['robinhood-gold-card'],
    )
  for (const result of [at(1), at()])
    expect(result).toMatchObject({ outcome: 'other', personal: null })
  const two = at(2)
  expect(two).toMatchObject({
    ...uncertain,
    confidence: 'medium',
    personal: { benefits: ['credit'], mayChangePayer: true },
  })
  expect(two.conditions).toEqual([])
})

test('a minimum-purchase credit can matter when the amount is missing', () => {
  const wallet = WalletSchema.parse({
    valuations: { WFR: 1 },
    cards: [{ id: 'wells-fargo-autograph-journey', anniversary: '01-01' }],
  })
  const at = (amount: number | null) =>
    compare('Delta', wallet, ['credit-one-wander-amex'], { amount })
  expect(at(49)).toMatchObject({ outcome: 'other', personal: null })
  for (const amount of [null, 80])
    expect(at(amount)).toMatchObject({
      ...uncertain,
      personal: { benefits: ['credit'], mayChangePayer: true },
    })
})

test('an unpriced milestone can change the choice without assigning it a dollar value', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'capital-one-spark-cash-plus',
        anniversary: '01-01',
        milestone_usage: {
          'fee-refund-150k': { period: '2026', spent: 149950 },
        },
      },
    ],
  })
  for (const amount of [null, 80])
    expect(compare('Dining', wallet, [savor], { amount })).toMatchObject({
      ...uncertain,
      personal: { benefits: ['milestone'], mayChangePayer: true },
    })
  expect(compare('Dining', wallet, [savor], { amount: 49 })).toMatchObject({
    outcome: 'other',
    personal: null,
  })
})

test('with cap room assumed, a welcome offer never holds back a payer who already wins', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: flex,
        activated: ['q4-2026-dining'],
        bonus: { opened: '2026-10-01', spent: 10 },
      },
    ],
  })
  expect(compare('Dining', wallet, ['credit-one-wander-amex'])).toMatchObject({
    outcome: 'local',
    personal: null,
  })
})

test('Amex Gold at a restaurant pays at the default point value with cap room assumed', () => {
  const result = compare('Chipotle', ['amex-gold'], [savor])
  expect(result).toMatchObject({
    outcome: 'local',
    delta: 0.8,
    capBounds: [
      {
        upper: { cardId: 'amex-gold', earned: 3.2 },
        lower: { cardId: 'amex-gold', earned: 0.8 },
        mayChangePayer: true,
      },
    ],
  })
  expect(result.conditions.map((c) => c.kind)).toEqual(['cap'])
})

test('tracked spending near the cap still depends on the amount', () => {
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: 'amex-gold',
        cap_usage: { restaurants: { period: '2026', spent: 49990 } },
      },
    ],
  })
  const open = compare('Chipotle', wallet, [savor], { amount: null })
  expect(open).toMatchObject({ ...uncertain, capBounds: [] })
  expect(open.conditions).toContainEqual(
    expect.objectContaining({ owner: 'local', kind: 'amount' }),
  )
  expect(compare('Chipotle', wallet, [savor])).toMatchObject({
    outcome: 'other',
    delta: 1.3,
  })
})

test('another point value is named only when it would change who pays', () => {
  const ulta = (high: number) =>
    compare(
      'Ulta',
      WalletSchema.parse({
        valuations: { UR: { value: 1, range: [1, high] } },
        cards: [{ id: 'chase-sapphire-preferred' }],
      }),
      [active],
      { amount: 1000 },
    )
  const exact = ulta(2.004)
  expect(exact).toMatchObject({ outcome: 'other', delta: 10 })
  expect(exact.conditions).toContainEqual({
    owner: 'local',
    kind: 'valuation',
    cardId: 'chase-sapphire-preferred',
    evidence: { currency: 'UR', centsPerUnit: 2.004 },
    flips: 'local',
  })
  expect(ulta(2.0045).conditions.some((c) => c.flips)).toBe(false)
  const dinner = compare('Chipotle', ['amex-gold'], [savor])
  expect(dinner.conditions.some((c) => c.kind === 'valuation')).toBe(false)
  const saved = WalletSchema.parse({
    valuations: { MR: 2 },
    cards: [{ id: 'amex-gold' }],
  })
  const valued = compare('Kroger', saved, [blue])
  expect(valued).toMatchObject({ outcome: 'local', delta: 1.6 })
  expect(valued.conditions.some((c) => c.kind === 'valuation')).toBe(false)
})

test('an unsaved category choice holds back the side it could lower', () => {
  const obsidian = 'bilt-obsidian'
  const mine = compare('Chipotle', [obsidian], [active])
  expect(mine).toMatchObject(uncertain)
  expect(mine.conditions).toContainEqual(
    expect.objectContaining({ kind: 'choice', cardId: obsidian }),
  )
  expect(compare('Chipotle', [active], [obsidian])).toMatchObject(uncertain)
  const picked = WalletSchema.parse({
    cards: [
      {
        id: obsidian,
        chosen: { period: '2026', picks: { 'three-x-category': ['dining'] } },
      },
    ],
  })
  expect(compare('Chipotle', picked, [active])).toMatchObject({
    outcome: 'local',
    delta: 0.8,
  })
})

test('a point value changes the payer only once the wallet is reranked at it', () => {
  const quicksilver = 'capital-one-quicksilver'
  const preferred = 'chase-sapphire-preferred'
  const wallet = WalletSchema.parse({
    valuations: { UR: { value: 2.05, range: [1, 2.05] } },
    cards: [{ id: preferred }, { id: active }],
  })
  const result = compare('Ulta', wallet, [quicksilver])
  expect(result).toMatchObject({ outcome: 'local', delta: 0.44 })
  expect(result.conditions.some((c) => c.flips)).toBe(false)
  const alone = compare(
    'Ulta',
    { ...wallet, cards: wallet.cards.slice(0, 1) },
    [quicksilver],
  )
  expect(alone.conditions).toContainEqual(
    expect.objectContaining({
      kind: 'valuation',
      evidence: { currency: 'UR', centsPerUnit: 1 },
      flips: 'other',
    }),
  )
})

test('a store taken to be in store checks personal bonuses online before naming a payer', () => {
  const visa = 'citi-costco-anywhere-visa'
  const wallet = WalletSchema.parse({
    cards: [{ id: flex, bonus: { opened: '2026-11-01', spent: 450 } }],
  })
  expect(
    compare('Costco', wallet, [visa], { channel: 'online' }),
  ).toMatchObject({ ...uncertain, personal: { mayChangePayer: true } })
  expect(compare('Costco', wallet, [visa])).toMatchObject(uncertain)
  expect(compare('Costco', [flex], [visa])).toMatchObject({
    outcome: 'other',
    delta: null,
  })
})

test('a point value names no payer while a welcome bonus could still decide it', () => {
  const preferred = 'chase-sapphire-preferred'
  const plain = compare('Chipotle', [savor], [preferred])
  expect(plain.conditions).toContainEqual(
    expect.objectContaining({ kind: 'valuation', flips: 'other' }),
  )
  const wallet = WalletSchema.parse({
    cards: [{ id: savor, bonus: { opened: '2026-11-01', spent: 450 } }],
  })
  const result = compare('Chipotle', wallet, [preferred])
  expect(result).toMatchObject({
    ...uncertain,
    personal: { mayChangePayer: true },
  })
  expect(result.conditions.some((c) => c.flips)).toBe(false)
})

test('a point value names no payer while an activation or a cap could change it there', () => {
  const preferred = 'chase-sapphire-preferred'
  const wallet = WalletSchema.parse({
    valuations: { UR: 1.5 },
    cards: [{ id: 'chase-sapphire-reserve' }, { id: flex }],
  })
  const alone = compare(
    'Chipotle',
    { ...wallet, cards: wallet.cards.slice(0, 1) },
    [preferred],
  )
  expect(alone.conditions).toContainEqual(
    expect.objectContaining({
      owner: 'other',
      evidence: { currency: 'UR', centsPerUnit: 2.1 },
      flips: 'other',
    }),
  )
  const cases: [string, Wallet | string[], string, string][] = [
    ['Chipotle', wallet, preferred, 'local'],
    ['Chipotle', ['amex-gold', flex], preferred, 'local'],
    ['Kroger', ['amex-gold'], blue, 'other'],
  ]
  for (const [merchant, local, other, outcome] of cases) {
    const result = compare(merchant, local, [other])
    expect(result).toMatchObject({ outcome })
    expect(result.conditions.some((c) => c.flips)).toBe(false)
  }
})

test('Costco with no channel asks online or in store when an intro rate could win online', async () => {
  const pinned = await withOnePayIntro()
  const onepay = 'onepay-cashrewards-mastercard'
  for (const [local, other, owner] of [
    [[active], [onepay], 'other'],
    [[onepay], [active], 'local'],
  ] as const) {
    const result = compare('Costco', [...local], [...other], {}, false, pinned)
    expect(result).toMatchObject({ ...uncertain, confidence: 'medium' })
    expect(result.conditions).toContainEqual(
      expect.objectContaining({ owner, kind: 'channel', cardId: onepay }),
    )
  }
})

test('a cap whose fallback is unknown keeps the payer at medium confidence', () => {
  const custom = 'citi-custom-cash'
  const wallet = WalletSchema.parse({ cards: [{ id: blue }, { id: custom }] })
  expect(compare('Kroger', wallet, [active])).toMatchObject({
    outcome: 'local',
    confidence: 'medium',
    capBounds: [{ lower: null, mayChangePayer: null }],
  })
})

test('the same points on both sides name no payer at another point value', () => {
  const preferred = 'chase-sapphire-preferred'
  for (const amount of [null, 50]) {
    const result = compare('Gas', [preferred], [preferred], { amount })
    expect(result).toMatchObject({ outcome: 'either', delta: null })
    expect(result.conditions.some((c) => c.flips)).toBe(false)
  }
  const reserve = compare('Chipotle', ['chase-sapphire-reserve'], [preferred])
  expect(reserve).toMatchObject({ outcome: 'either' })
  expect(reserve.conditions.some((c) => c.flips)).toBe(false)
})

test('a point value that changes the payer only on both sides is marked shared', () => {
  const preferred = 'chase-sapphire-preferred'
  const unlimited = 'chase-freedom-unlimited'
  const result = compare('Ulta', [preferred, active], [preferred, unlimited])
  expect(result).toMatchObject({ outcome: 'local', delta: 0.4 })
  const flips = result.conditions.filter((c) => c.flips)
  expect(flips.map((c) => [c.owner, c.flips, c.shared])).toEqual([
    ['local', 'other', true],
    ['other', 'other', true],
  ])
  const mine = WalletSchema.parse({
    valuations: { UR: 2.05 },
    cards: [{ id: preferred }, { id: active }],
  })
  expect(compare('Ulta', mine, [preferred, unlimited]).outcome).not.toBe(
    'other',
  )
  const alone = compare('Chipotle', [savor], [preferred])
  expect(alone.conditions).toContainEqual(
    expect.objectContaining({ owner: 'other', flips: 'other' }),
  )
  expect(alone.conditions.some((c) => c.shared)).toBe(false)
})
