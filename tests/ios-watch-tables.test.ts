import { expect, test } from 'vitest'
import { useCatalog, watch } from '../ios/engine/entry.ts'
import { watchTables } from '../ios/engine/watch-tables.ts'
import { loadCatalog } from '../src/data/load.ts'
import { withoutRuleNotes } from './helpers.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const TODAY = '2026-12-06'

test('the watch table never falls back to catalog cards', () => {
  for (const wallet of [null, { cards: [] }]) {
    expect(watchTables(catalog, wallet, TODAY)).toMatchObject({
      state: 'empty',
      everyday: [],
      bonuses: [],
    })
  }
  for (const wallet of [
    { cards: 'bad' },
    { cards: [{ id: 'unknown-card' }] },
  ]) {
    expect(watchTables(catalog, wallet, TODAY)).toMatchObject({
      state: 'invalid',
      everyday: [],
      bonuses: [],
    })
  }
  expect(watchTables(catalog, null, '2026-02-30').state).toBe('invalid')
})

test('everyday rows that need a travel site or booking direct open on iPhone, the rest keep their explanation', () => {
  const { everyday } = watchTables(
    withoutRuleNotes(catalog, ['amex-gold']),
    {
      cards: [{ id: 'amex-gold', checkout_label: 'Private nickname' }],
    },
    TODAY,
  )
  const hotels = everyday.find((r) => r.id === 'category:travel.hotels')
  expect(hotels).toMatchObject({
    pick: null,
    open: 'phone',
    reason: 'Only for prepaid hotels booked through Amex Travel.',
    detail: {
      ruleId: 'prepaid-hotels-amex-travel',
      site: 'Amex Travel',
      merchantId: 'amex-travel-hotels',
      channel: null,
    },
  })
  expect(
    everyday.find((r) => r.id === 'category:travel.flights'),
  ).toMatchObject({ pick: null, open: 'phone', reason: 'Booked direct.' })
  const dining = everyday.find((r) => r.id === 'category:dining')
  expect(dining).toMatchObject({
    open: null,
    reason: null,
    pick: {
      cardId: 'amex-gold',
      name: 'Amex Gold',
      rate: '4x Amex Membership Rewards',
    },
    detail: { ruleId: 'restaurants' },
  })
  expect(dining?.detail.evidence?.url).toMatch(/^https:/)
  expect(dining?.detail.confidence).toContain('sure answer')
  expect(JSON.stringify(everyday)).not.toContain('Private nickname')
  expect(everyday.find((r) => r.id === 'merchant:costco')).toMatchObject({
    pick: null,
    open: null,
    reason: 'Visa only in-store.',
    detail: { conditions: ['Visa only in-store.'], channel: 'in_store' },
  })
  const miles = watchTables(
    catalog,
    { cards: [{ id: 'capital-one-venture' }] },
    TODAY,
  )
  expect(
    miles.everyday.find((r) => r.id === 'category:other')?.pick?.rate,
  ).toBe('2x Capital One miles')
})

test("Costco's rule note stays in the detail alongside the in-store assumption", () => {
  const { everyday } = watchTables(
    catalog,
    { cards: [{ id: 'citi-costco-anywhere-visa' }] },
    TODAY,
  )
  const costco = everyday.find((row) => row.id === 'merchant:costco')
  expect(costco).toMatchObject({
    pick: { cardId: 'citi-costco-anywhere-visa', rate: '2% cash back' },
    open: null,
    detail: { channel: 'in_store', ruleId: 'costco' },
  })
  expect(costco?.detail.conditions).toContain('Assumes an in-store purchase.')
  expect(costco?.detail.conditions).not.toContain('Only in-store.')
})

test('abroad retains net cost and the foreign fee, separately from domestic rates', () => {
  const { everyday } = watchTables(
    catalog,
    { cards: [{ id: 'chase-freedom-unlimited' }] },
    TODAY,
  )
  const abroad = everyday.find((r) => r.id === 'abroad')
  expect(abroad).toMatchObject({
    pick: { rate: 'Costs 1.5%' },
    detail: { country: 'ZZ' },
  })
  expect(abroad?.pick?.conditions.join(' ')).toContain(
    '3% foreign transaction fee',
  )
})

test('a valid wallet can have no spendable everyday pick', () => {
  const table = watchTables(
    catalog,
    { cards: [{ id: 'capital-one-rei-co-op-mastercard' }] },
    TODAY,
  )
  expect(table.state).toBe('no-pick')
  expect(table.everyday.length).toBeGreaterThan(0)
  expect(table.everyday.every((r) => r.pick === null)).toBe(true)
})

test('rotating and capped rates retain their activation and spending conditions', () => {
  const date = '2027-02-15'
  const cards = [{ id: 'chase-freedom-flex', activated: ['q1-2027-grocery'] }]
  const plain = withoutRuleNotes(catalog, ['chase-freedom-flex'])
  const groceries = (current: typeof cards) =>
    watchTables(plain, { cards: current }, date).everyday.find(
      (r) => r.id === 'category:grocery.supermarket',
    )
  const pick = groceries(cards)?.pick
  expect(pick?.cardId).toBe('chase-freedom-flex')
  expect(pick?.conditions).toContain('Requires activation.')
  expect(pick?.conditions).toContain('Up to $1,500 of spending a quarter.')
  expect(
    groceries([{ id: 'chase-freedom-flex', activated: [] }])?.detail.ruleId,
  ).toBeNull()
})

test('the separate bonus table keeps the engine order and progress independent of the everyday pick', () => {
  const { everyday, bonuses } = watchTables(
    catalog,
    {
      cards: [
        {
          id: 'amex-blue-cash-preferred',
          bonus: { opened: '2026-10-01', spent: 200 },
        },
        {
          id: 'chase-sapphire-preferred',
          bonus: { opened: '2026-11-16', spent: 100 },
        },
        { id: 'citi-double-cash' },
      ],
    },
    TODAY,
  )
  expect(bonuses.map((b) => b.cardId)).toEqual([
    'chase-sapphire-preferred',
    'amex-blue-cash-preferred',
  ])
  expect(bonuses[0]?.progress).toContain('$100')
  expect(everyday.find((r) => r.id === 'category:other')?.pick?.cardId).toBe(
    'citi-double-cash',
  )
})

test('a used-up cap changes the pick and a nearly used cap shows the remaining spending', () => {
  const groceries = (spent: number) =>
    watchTables(
      withoutRuleNotes(catalog, ['amex-blue-cash-preferred']),
      {
        cards: [
          {
            id: 'amex-blue-cash-preferred',
            cap_usage: {
              'us-supermarkets': { period: '2026', spent },
            },
          },
          { id: 'citi-double-cash' },
        ],
      },
      TODAY,
    ).everyday.find((row) => row.id === 'category:grocery.supermarket')?.pick

  const nearlyUsed = groceries(5950)
  expect(nearlyUsed?.cardId).toBe('amex-blue-cash-preferred')
  expect(nearlyUsed?.conditions.join(' ')).toContain('Only $50 left')
  expect(groceries(6000)?.cardId).toBe('citi-double-cash')
})

test('a winning rule without its source is withheld instead of switching cards', () => {
  const plain = withoutRuleNotes(catalog, ['amex-gold'])
  const withoutQuote = {
    ...plain,
    cards: plain.cards.map((card) =>
      card.id === 'amex-gold'
        ? {
            ...card,
            evidence: card.evidence.filter(
              (q) => q.rule !== 'prepaid-hotels-amex-travel',
            ),
          }
        : card,
    ),
  }
  const { everyday } = watchTables(
    withoutQuote,
    { cards: [{ id: 'amex-gold' }] },
    TODAY,
  )
  expect(everyday.some((r) => r.id === 'category:travel.hotels')).toBe(false)
  expect(everyday.find((r) => r.id === 'category:dining')?.pick?.cardId).toBe(
    'amex-gold',
  )
})

test('a tied bonus pick carries its own rule and issuer evidence', () => {
  const { everyday } = watchTables(
    withoutRuleNotes(catalog, ['chase-freedom-unlimited']),
    {
      cards: [
        { id: 'chase-freedom-unlimited', bonus: { opened: '2026-11-16' } },
        { id: 'capital-one-savor' },
      ],
    },
    TODAY,
  )
  const dining = everyday.find((row) => row.id === 'category:dining')
  expect(dining).toMatchObject({
    pick: { cardId: 'chase-freedom-unlimited' },
    detail: { ruleId: 'dining' },
  })
  expect(dining?.detail.evidence?.url).toContain('chase.com')
})

test('a rate tied to a membership opens on iPhone and says so', () => {
  const { everyday } = watchTables(
    catalog,
    {
      cards: [{ id: 'chase-prime-visa' }],
      memberships: ['amazon-prime'],
    },
    TODAY,
  )
  const amazon = everyday.find((row) => row.id === 'merchant:amazon')
  expect(amazon).toMatchObject({
    pick: null,
    open: 'phone',
    reason: 'Requires Amazon Prime.',
    detail: { channel: 'online', ruleId: 'amazon' },
  })
})

test('the bridge hands the phone the same table as plain JSON, malformed wallets included', () => {
  const wallet = { cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }] }
  const table = watch({ wallet, today: TODAY })
  expect(table).toMatchObject(watchTables(catalog, wallet, TODAY))
  expect(JSON.parse(JSON.stringify(table))).toEqual(table)
  expect(table.state).toBe('ready')
  expect(watch({ wallet: { cards: [{ id: 7 }] }, today: TODAY }).state).toBe(
    'invalid',
  )
  expect(watch({ today: TODAY }).state).toBe('empty')
})
