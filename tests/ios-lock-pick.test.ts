import { expect, onTestFinished, test } from 'vitest'
import { answer, lockPick, useCatalog } from '../ios/engine/entry.ts'
import { LOCK_LINE_MAX } from '../ios/engine/lock-pick.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { EXAMPLE_WALLET, withoutRuleNotes } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const nine = await loadWallet(EXAMPLE_WALLET)
const TODAY = '2026-12-06'
const GOLD = {
  cards: [
    { id: 'amex-gold', enrolled: ['dunkin'] },
    { id: 'citi-double-cash' },
  ],
}

const at = (query: string, wallet: unknown, extra: object = {}) =>
  lockPick({ query, wallet, today: TODAY, ...extra })
const shown = (query: string, wallet: unknown, extra: object = {}) => {
  const { pick } = at(query, wallet, extra)
  return pick && [pick.name, pick.line, pick.limit]
}
const withCatalog = <T>(next: Catalog, run: () => T): T => {
  useCatalog(next)
  try {
    return run()
  } finally {
    useCatalog(catalog)
  }
}

test('golden: Amex Gold and Citi Double Cash at four stops', () => {
  expect(at('Dunkin', GOLD)).toEqual({ pick: null, withheld: 'too-long' })
  expect(shown('Whole Foods Market', GOLD)).toEqual([
    'Amex Gold',
    '4x Amex Membership Rewards',
    'Up to $25,000 of spending a calendar year.',
  ])
  expect(shown('Target', GOLD)).toEqual([
    'Citi Double Cash',
    '2% cash back',
    null,
  ])
  expect(shown('In-N-Out', GOLD)).toEqual([
    'Amex Gold',
    '4x Amex Membership Rewards',
    'Up to $50,000 of spending a calendar year.',
  ])
})

test('JetBlue dining stays off the Lock Screen when its payment warning is edited', () => {
  const wallet = { cards: [{ id: 'barclays-jetblue-plus' }] }
  const query = 'In-N-Out'
  expect(at(query, wallet)).toEqual({ pick: null, withheld: 'condition' })

  const updated = structuredClone(catalog)
  const dining = updated.cards
    .find((card) => card.id === 'barclays-jetblue-plus')
    ?.rules.find((rule) => rule.id === 'restaurants')
  if (!dining?.note) throw new Error('Missing JetBlue dining note')
  dining.note = 'The bonus may not apply when you tap to pay.'
  expect(withCatalog(updated, () => at(query, wallet))).toEqual({
    pick: null,
    withheld: 'condition',
  })

  dining.note = 'Restaurants and fast food, by category code.'
  expect(
    withCatalog(updated, () => at(query, wallet)).pick?.keys,
  ).toMatchObject({
    cardId: 'barclays-jetblue-plus',
    ruleId: 'restaurants',
  })
})

test("a credit's pick carries its terms, or is withheld when they won't fit", () => {
  const reserve = (extra: object = {}) => ({
    cards: [
      { id: 'amex-delta-skymiles-reserve', enrolled: ['rideshare'], ...extra },
      { id: 'citi-double-cash' },
    ],
  })
  expect(shown('Lyft', reserve())).toEqual([
    'Delta SkyMiles Reserve American Express',
    'Uber, Lyft, Curb and Alto credit: up to $10 this month',
    'U.S. rides with Uber, Lyft, Curb or Alto.',
  ])
  expect(
    shown(
      'Lyft',
      reserve({
        credit_usage: { rideshare: { period: '2026-12', used: 4 } },
      }),
    )?.[1],
  ).toBe('Uber, Lyft, Curb and Alto credit: $6 left this month')
  expect(at('Lyft', reserve()).pick?.keys).toEqual({
    day: TODAY,
    merchantId: 'lyft',
    cardId: 'amex-delta-skymiles-reserve',
    ruleId: null,
    creditId: 'rideshare',
    capId: null,
    period: '2026-12',
    until: '2026-12-31',
  })
  expect(
    at('Lululemon', {
      cards: [
        { id: 'amex-platinum', enrolled: ['lululemon'] },
        { id: 'citi-double-cash' },
      ],
    }),
  ).toEqual({ pick: null, withheld: 'too-long' })
})

test('a cap names the spending left only from usage recorded for this period', () => {
  useCatalog(withoutRuleNotes(catalog, ['amex-blue-cash-preferred']))
  onTestFinished(() => {
    useCatalog(catalog)
  })
  const bcp = (usage?: Record<string, { period: string; spent: number }>) => ({
    cards: [
      {
        id: 'amex-blue-cash-preferred',
        ...(usage ? { cap_usage: usage } : {}),
      },
      { id: 'citi-double-cash' },
    ],
  })
  const general = [
    'Amex Blue Cash Preferred',
    '6% cash back',
    'Up to $6,000 of spending a calendar year.',
  ]
  expect(shown('Whole Foods Market', bcp())).toEqual(general)
  expect(
    shown(
      'Whole Foods Market',
      bcp({ 'us-supermarkets': { period: '2025', spent: 5920 } }),
    ),
  ).toEqual(general)
  const partial = at(
    'Whole Foods Market',
    bcp({ 'us-supermarkets': { period: '2026', spent: 5920 } }),
  ).pick
  expect(partial?.limit).toBe('$80 more spending earns this rate this year.')
  expect(partial?.keys).toMatchObject({
    capId: 'us-supermarkets',
    period: '2026',
    ruleId: 'us-supermarkets',
  })
  expect(
    shown(
      'Whole Foods Market',
      bcp({ 'us-supermarkets': { period: '2026', spent: 6000 } }),
    ),
  ).toEqual(['Citi Double Cash', '2% cash back', null])
})

test('a rate the issuer gives the top category says so beside its cap', () => {
  useCatalog(withoutRuleNotes(catalog, ['citi-custom-cash']))
  onTestFinished(() => {
    useCatalog(catalog)
  })
  const wallet = {
    cards: [
      {
        id: 'citi-custom-cash',
        chosen: {
          period: '2026-12',
          picks: { 'top-category': ['grocery-stores'] },
        },
        cap_usage: { 'top-category': { period: '2026-12', spent: 300 } },
      },
      { id: 'citi-double-cash' },
    ],
  }
  const line = '5% cash back on the category you spend the most in each month'
  expect(shown('Whole Foods Market', wallet)).toEqual([
    'Citi Custom Cash',
    line,
    '$200 more spending earns this rate this month.',
  ])
  expect(
    answer({ query: 'Whole Foods Market', wallet, today: TODAY, whole: true })
      .pick?.reason,
  ).toBe(line)
})

test('a shared cap counts what every rule on it spent', () => {
  const wallet = {
    cards: [
      {
        id: 'usbank-cash-plus',
        chosen: {
          period: '2026-Q4',
          picks: {
            'five-percent': ['department-stores', 'electronics-stores'],
          },
        },
        cap_usage: {
          'five-percent-combined': { period: '2026-Q4', spent: 1900 },
        },
      },
      { id: 'citi-double-cash' },
    ],
  }
  for (const store of ['Best Buy', "Macy's"]) {
    const { pick } = at(store, wallet)
    expect(pick?.cardId, store).toBe('usbank-cash-plus')
    expect(pick?.limit, store).toBe(
      '$100 more spending earns this rate this quarter.',
    )
    expect(pick?.keys.capId).toBe('five-percent-combined')
  }
})

test('a credit shows only when enrolled, unused and not already said', () => {
  const platinum = (extra: object) => ({
    cards: [{ id: 'citi-double-cash' }, { id: 'amex-platinum', ...extra }],
  })
  expect(at('Lululemon', platinum({ enrolled: ['lululemon'] })).withheld).toBe(
    'too-long',
  )
  expect(
    shown(
      'Lululemon',
      platinum({
        enrolled: ['lululemon'],
        credit_usage: { lululemon: { period: '2026-Q4', used: 75 } },
      }),
    ),
  ).toEqual(['Citi Double Cash', '2% cash back', null])
  expect(
    shown('Lululemon', platinum({ skipped_credits: ['lululemon'] })),
  ).toEqual(['Citi Double Cash', '2% cash back', null])
  expect(at('Lululemon', platinum({})).withheld).toBe('condition')
  expect(
    at('Lululemon', platinum({ enrolled: ['lululemon'] }), {
      creditSaid: true,
    }),
  ).toEqual({ pick: null, withheld: 'credit' })
})

test('a name the person gave a card never reaches the Lock Screen', () => {
  const label = 'Private Wallet Label'
  const named = (cards: object[]) => ({
    cards: cards.map((h) => ({ ...h, checkout_label: label })),
  })
  const wallets = [
    named([
      { id: 'amex-platinum', enrolled: ['lululemon'] },
      { id: 'citi-double-cash' },
    ]),
    named([{ id: 'citi-aadvantage-executive' }, { id: 'citi-double-cash' }]),
    named(GOLD.cards),
  ]
  let picks = 0
  for (const wallet of wallets)
    for (const store of ['Lululemon', 'Avis', 'Dunkin', 'Target']) {
      const { pick } = at(store, wallet)
      if (pick) picks += 1
      expect(JSON.stringify(pick)).not.toContain(label)
    }
  expect(picks).toBeGreaterThan(3)
})

test('a credit with a minimum purchase never leads the pick', () => {
  const plain = withoutRuleNotes(catalog, ['amex-gold'])
  const minimum = {
    ...plain,
    cards: plain.cards.map((card) =>
      card.id === 'amex-gold'
        ? {
            ...card,
            credits: card.credits.map((c) =>
              c.id === 'dunkin' ? { ...c, min_amount: 10 } : c,
            ),
          }
        : card,
    ),
  }
  const pick = withCatalog(minimum, () => at('Dunkin', GOLD).pick)
  expect(pick).toMatchObject({
    cardId: 'amex-gold',
    line: '4x Amex Membership Rewards',
    keys: { creditId: null },
  })
})

test('unsafe stops are withheld', () => {
  expect(at('Dunkin', GOLD, { abroad: true }).withheld).toBe('abroad')
  expect(at('Lulu', GOLD).withheld).toBe('not-named')
  expect(at('Target Optical', GOLD).withheld).toBe('not-named')
  expect(at('restaurants', GOLD).withheld).toBe('not-named')
  expect(at("Joe's Diner", GOLD).withheld).toBe('not-named')
  expect(at('Target', GOLD, { merchantId: 'walmart' }).withheld).toBe(
    'not-named',
  )
  expect(
    at('Target Optical', GOLD, { merchantId: 'target' }).pick?.cardId,
  ).toBe('citi-double-cash')
  expect(at('Amazon', nine).withheld).toBe('not-named')
  expect(at('Costco', GOLD).withheld).toBe('no-pick')
  expect(at('Uber', nine).withheld).toBe('condition')
  expect(at('Hertz', nine).withheld).toBe('condition')
  expect(
    at('Whole Foods Market', {
      cards: [
        {
          id: 'chase-sapphire-preferred',
          bonus: { opened: '2026-11-16', spent: 0 },
        },
        { id: 'amex-blue-cash-preferred' },
      ],
    }).withheld,
  ).toBe('bonus')
  expect(
    at('Target', { cards: [{ id: 'capital-one-rei-co-op-mastercard' }] })
      .withheld,
  ).toBe('no-pick')
  for (const wallet of [
    null,
    { cards: [] },
    { cards: [{ id: 'unknown-card' }] },
    { cards: 'bad' },
  ])
    expect(at('Target', wallet)).toEqual({ pick: null, withheld: 'wallet' })
})

test('a rate that needs a membership the card must be tied to is withheld', () => {
  const onePay = {
    cards: [
      { id: 'onepay-cashrewards-mastercard' },
      { id: 'citi-double-cash' },
    ],
    memberships: ['walmart-plus'],
  }
  expect(at('Walmart', onePay)).toEqual({ pick: null, withheld: 'condition' })
})

test('a special financing note keeps the pick off the Lock Screen', () => {
  expect(
    at("Lowe's", {
      cards: [
        { id: 'mylowes-rewards-credit-card' },
        { id: 'citi-double-cash' },
      ],
    }),
  ).toEqual({ pick: null, withheld: 'condition' })
})

test('a rental counter shows a plain rate, never a credit for bookings made online', () => {
  for (const cards of [
    [{ id: 'citi-aadvantage-executive' }, { id: 'citi-double-cash' }],
    [{ id: 'citi-double-cash' }],
  ])
    expect(shown('Avis', { cards })).toEqual([
      'Citi Double Cash',
      '2% cash back',
      null,
    ])
})

test("an intro rate's last day is the pick's limit and expiry", () => {
  const { pick } = at('Target', {
    cards: [{ id: 'discover-it-miles', opened: '2025-12-08' }],
  })
  expect(pick?.line).toBe('3x Discover miles')
  expect(pick?.limit).toBe('Through Dec 7, 2026.')
  expect(pick?.keys.until).toBe('2026-12-07')
})

test('two saved cards with the same name are never told apart by name', () => {
  const plain = withoutRuleNotes(catalog, ['amex-gold'])
  const twin = {
    ...plain,
    cards: plain.cards.map((card) =>
      card.id === 'citi-double-cash'
        ? { ...card, name: 'American Express Gold Card' }
        : card,
    ),
  }
  expect(withCatalog(twin, () => at('Whole Foods Market', GOLD).withheld)).toBe(
    'name',
  )
})

test("every pick is the person's own answer, in short lines with no minus", () => {
  const wallets = [
    GOLD,
    nine,
    {
      cards: [
        { id: 'chase-freedom-flex', activated: ['q4-2026-dining'] },
        { id: 'capital-one-savor' },
        { id: 'wells-fargo-active-cash' },
      ],
    },
  ]
  const stores = [
    'Whole Foods Market',
    'Trader Joes',
    'Starbucks',
    'Chipotle',
    'Shell',
    'CVS',
    'Walgreens',
    'Target',
    'Costco',
    'Best Buy',
    'Home Depot',
    'Dunkin',
    'Lululemon',
  ]
  let picks = 0
  for (const wallet of wallets)
    for (const store of stores) {
      const { pick } = at(store, wallet)
      if (!pick) continue
      picks += 1
      expect(pick.cardId, store).toBe(
        answer({ query: store, wallet, today: TODAY, whole: true }).pick
          ?.cardId,
      )
      for (const line of [pick.line, pick.limit ?? '']) {
        expect(line.length).toBeLessThanOrEqual(LOCK_LINE_MAX)
        expect(line).not.toMatch(/[-−]\$?\d/)
      }
    }
  expect(picks).toBeGreaterThan(20)
})
