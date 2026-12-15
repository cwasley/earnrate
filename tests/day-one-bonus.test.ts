import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { countsTowardBonus } from '../src/engine/bonus.ts'
import { bonusPlan } from '../src/engine/day-one-bonus.ts'
import { resolveSpendLines, typicalSpendLines } from '../src/engine/simulate.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const id = 'amex-gold'
const today = '2024-01-31'
const terms = { opened: today, by: '2024-07-31', spend: 8000, points: 32000 }
const wallet = WalletSchema.parse({})
const lines = resolveSpendLines(catalog, [
  {
    merchant: null,
    category: 'grocery.supermarket',
    monthly: 500,
    label: 'Food',
  },
  { merchant: null, category: 'dining', monthly: 250 },
  { merchant: null, category: 'phone', monthly: 50, label: 'Dining' },
  { merchant: null, category: 'other', monthly: 1200 },
])
const base = {
  catalog,
  wallet,
  id,
  today,
  spending: { lines, typical: false },
}
const input = { ...base, terms }
const unpublished = {
  ...catalog,
  cards: catalog.cards.map((c) =>
    c.id === id ? { ...c, welcome_offer: undefined } : c,
  ),
}

test('six months from January 31 with bills already in the full month', () => {
  expect(bonusPlan(input)).toMatchObject({
    status: { state: 'open', remaining: 8000, deadline: terms.by },
    forecast: {
      monthsLeft: 6,
      requiredMonthly: 1333.34,
      all: { monthly: 2000, reaches: true, finish: '2024-05-31', percent: 100 },
      groceriesAndDining: {
        monthly: 750,
        projected: 4500,
        percent: 56.25,
        reaches: false,
        finish: null,
      },
      bills: [{ label: 'Dining', monthly: 50 }],
    },
  })
})

test('leap day and fractional months stay anchored to January 31', () => {
  const forecast = bonusPlan({
    ...input,
    terms: { ...terms, by: '2024-03-15', spent: 6000 },
  }).forecast
  expect(forecast?.monthsLeft).toBeCloseTo(1 + 15 / 31)
  expect(forecast?.requiredMonthly).toBe(1347.83)
  expect(forecast?.all.finish).toBe('2024-02-29')
  expect(forecast?.groceriesAndDining.percent).toBeCloseTo(
    (6000 + 750 * (1 + 15 / 31)) / 80,
  )
})

test('one day left compares before rounding and rounds the finish up to a day', () => {
  const plan = (monthly: number) =>
    bonusPlan({
      ...input,
      terms: { ...terms, spend: 1, by: '2024-02-01' },
      spending: {
        typical: false,
        lines: lines.map((l) => ({
          ...l,
          monthly: l.label === 'Food' ? monthly : 0,
        })),
      },
    }).forecast
  expect(plan(28.99)).toMatchObject({
    requiredMonthly: 29,
    all: { projected: 1, reaches: false, finish: null },
  })
  expect(plan(29)?.all).toMatchObject({ reaches: true, finish: '2024-02-01' })
})

test('due today retains the balance and accepts a purchase', () => {
  const result = bonusPlan({ ...input, today: terms.by })
  expect(result).toMatchObject({
    dueToday: true,
    status: { state: 'open', remaining: 8000 },
    forecast: null,
  })
  expect(
    countsTowardBonus(
      { opened: terms.opened, deadline: result.status.deadline },
      terms.by,
    ),
  ).toBe(true)
})

test('met, expired and missing terms have no forecast', () => {
  expect(
    bonusPlan({ ...input, terms: { ...terms, spent: 9000 } }),
  ).toMatchObject({ status: { state: 'met', remaining: 0 }, forecast: null })
  expect(bonusPlan({ ...input, today: '2024-08-01' })).toMatchObject({
    status: { state: 'expired' },
    forecast: null,
  })
  expect(
    bonusPlan({ ...input, catalog: unpublished, terms: { opened: today } }),
  ).toMatchObject({ status: { state: 'incomplete' }, forecast: null })
  expect(
    bonusPlan({
      ...base,
      wallet: WalletSchema.parse({ cards: [{ id, added: today }] }),
    }),
  ).toMatchObject({
    status: { state: 'incomplete', opened: null },
    forecast: null,
  })
})

test('uses saved personal terms without a public offer and leaves the wallet untouched', () => {
  const saved = WalletSchema.parse({
    cards: [{ id, bonus: { ...terms, spent: 2000 } }],
  })
  const before = structuredClone(saved)
  expect(
    bonusPlan({
      ...base,
      catalog: unpublished,
      wallet: saved,
    }),
  ).toMatchObject({
    reward: { points: 32000 },
    status: { remaining: 6000 },
    forecast: { requiredMonthly: 1000, all: { finish: '2024-04-30' } },
  })
  expect(saved).toEqual(before)
})

test('variable maximum is never the agreed reward and the new holder is not a repeat applicant', () => {
  const source = {
    ...catalog,
    cards: catalog.cards.map((c) =>
      c.id === id
        ? {
            ...c,
            welcome_offer: {
              spend: 4000,
              months: 3,
              points: 90000,
              varies: true as const,
              repeat: { may: true as const },
            },
          }
        : c,
    ),
  }
  const preview = { ...input, catalog: source }
  expect(bonusPlan({ ...preview, terms: { opened: today } })).toMatchObject({
    reward: null,
    status: { value: null, state: 'incomplete' },
    forecast: null,
  })
  const held = bonusPlan({
    ...preview,
    wallet: WalletSchema.parse({ cards: [{ id }] }),
  })
  expect(held.repeatRule).toBeTruthy()
  expect(held).toMatchObject({
    eligibility: null,
    reward: { points: 32000 },
  })
  expect(
    bonusPlan({
      ...preview,
      wallet: WalletSchema.parse({ past_cards: [{ id }] }),
    }).eligibility,
  ).not.toBeNull()
})

test('zero rows stay zero in a mixed month and all zeros use typical spending', () => {
  const zero = lines.map((l) => ({ ...l, monthly: 0 }))
  const mixed = bonusPlan({
    ...input,
    spending: { typical: false, lines: [...zero, ...lines.slice(2)] },
  })
  expect(mixed.forecast?.groceriesAndDining).toMatchObject({
    monthly: 0,
    finish: null,
    percent: 0,
  })
  const fallback = bonusPlan({
    ...input,
    spending: { typical: false, lines: zero },
  })
  expect(fallback.forecast).toEqual(
    bonusPlan({
      ...input,
      spending: { typical: true, lines: typicalSpendLines(catalog) },
    }).forecast,
  )
  expect(fallback.forecast?.source).toBe('typical')
})

test('unranked or refused spending cannot inflate either projection or trigger typical fallback', () => {
  const excluded = resolveSpendLines(catalog, [
    { merchant: 'Costco', category: null, monthly: 200 },
    { merchant: null, category: 'housing', monthly: 300 },
  ])
  expect(
    bonusPlan({ ...input, spending: { lines: excluded, typical: false } })
      .forecast,
  ).toMatchObject({ all: { monthly: 0, finish: null }, bills: [] })
})

test('a same-opening edit keeps saved terms and progress unless explicitly replaced', () => {
  const saved = WalletSchema.parse({
    cards: [{ id, bonus: { ...terms, spent: 500 } }],
  })
  const plan = {
    ...base,
    wallet: saved,
    terms: { opened: today, by: '2024-04-30' },
  }
  expect(bonusPlan(plan)).toMatchObject({
    reward: { points: 32000 },
    status: { remaining: 7500, deadline: '2024-04-30' },
  })
  expect(
    bonusPlan({ ...plan, terms: { ...plan.terms, dollars: 150 } }),
  ).toMatchObject({
    reward: { dollars: 150 },
    status: { remaining: 7500, value: 150 },
  })
})

test('the last cent makes a difference over a full window', () => {
  const plan = (spend: number) =>
    bonusPlan({ ...input, terms: { ...terms, spend } }).forecast
      ?.groceriesAndDining
  expect(plan(4500)).toMatchObject({ reaches: true, finish: terms.by })
  expect(plan(4500.01)).toMatchObject({ reaches: false, finish: null })
})

test('a proposed fixed statement credit cannot create a projection', () => {
  const draft = {
    opened: today,
    by: terms.by,
    spend: terms.spend,
    dollars: 150,
    statementCredit: true,
  }
  expect(bonusPlan({ ...input, terms: draft })).toMatchObject({
    status: { state: 'incomplete' },
    forecast: null,
  })
})

test('changing both opening dates previews the new terms without resetting progress', () => {
  const opened = '2026-12-01'
  const offer = { by: '2027-02-01', spend: 200, dollars: 100 }
  const saved = WalletSchema.parse({
    cards: [{ id, opened, bonus: { ...offer, opened, spent: 20 } }],
  })
  const before = structuredClone(saved)
  const draft = { ...offer, opened: '2026-12-02' }
  const plan = { ...base, wallet: saved, today: '2026-12-15', terms: draft }
  expect(bonusPlan({ ...plan, terms: { ...draft, spent: 20 } })).toMatchObject({
    status: { state: 'open', opened: draft.opened, remaining: 180, value: 100 },
    forecast: { all: { reaches: true } },
  })
  expect(bonusPlan(plan).status.spent).toBe(20)
  expect(saved).toEqual(before)
})

test('cash pooled into points discloses its valuation while fixed credits stay at face value', () => {
  const id = 'chase-freedom-unlimited'
  const bonus = { opened: today, by: terms.by, spend: 200, dollars: 100 }
  const plan = (fixed: boolean) =>
    bonusPlan({
      ...base,
      id,
      wallet: WalletSchema.parse({
        valuations: { UR: 2 },
        cards: [
          { id, bonus: fixed ? { ...bonus, statement_credit: true } : bonus },
          { id: 'chase-sapphire-preferred' },
        ],
      }),
    })
  expect(plan(false)).toMatchObject({
    status: { value: 200 },
    valuation: { currency: 'UR', centsPerUnit: 2, pooledFrom: 'cash' },
  })
  expect(plan(true)).toMatchObject({ status: { value: 100 }, valuation: null })
})

test('half a cent rounds up for display without reaching the next cent', () => {
  const opened = '2026-06-01'
  const forecast = bonusPlan({
    ...base,
    today: opened,
    terms: { ...terms, opened, by: '2026-06-16', spend: 32.04 },
    spending: {
      typical: false,
      lines: resolveSpendLines(catalog, [
        { merchant: null, category: 'dining', monthly: 64.07 },
      ]),
    },
  }).forecast
  expect(forecast?.all).toMatchObject({ projected: 32.04, reaches: false })
})
