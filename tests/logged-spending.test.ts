import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { loggedSpending } from '../src/engine/logged-spending.ts'
import { TYPICAL_MONTHLY_SPEND } from '../src/engine/simulate.ts'
import {
  foldTotals,
  type SpendContribution,
  type SpendTotals,
} from '../src/engine/spend-totals.ts'

const catalog = await loadCatalog()
const today = '2026-12-14'
const november = '2026-11'
type Purchase = Omit<SpendContribution, 'sequence'>
const purchase = (
  kind: string,
  spentCents: number,
  month = november,
  cardId = 'amex-gold',
): Purchase => ({
  generation: 0,
  capturedAtMs: 1,
  day: month + '-15',
  cardId,
  kind,
  spentCents,
  earnedCents: null,
  bestCents: null,
  bestCardId: null,
  skip: 'unknown',
  credits: spentCents === 0 ? { [cardId]: 1000 } : {},
})
function history(
  replacement: Purchase[],
  coverageStart: string | null = '2026-01-01',
): SpendTotals {
  const empty = {
    version: 2,
    generation: 0,
    clearedAtMs: null,
    coverageStart,
    retentionMonth: today.slice(0, 7),
    migrationComplete: true,
    monthly: [],
    daily: [],
  }
  const batch = replacement.map((item, sequence) => ({ ...item, sequence }))
  const result = foldTotals(empty, { today, replacement: batch })
  if (!result.ok && result.problem === 'unsupported-version') {
    for (const item of batch) Reflect.deleteProperty(item, 'sequence')
    const first = foldTotals(
      { ...empty, version: 1 },
      { today, replacement: batch },
    )
    if (!first.ok) throw Error(first.problem)
    return first.totals
  }
  if (!result.ok) throw Error(result.problem)
  return result.totals
}

test('38 November purchases change three amounts and leave the other ten alone', () => {
  const totals = history(
    [
      ...Array.from({ length: 20 }, () =>
        purchase('grocery.supermarket', 3250),
      ),
      ...Array.from({ length: 13 }, () => purchase('dining', 2500)),
      ...Array.from({ length: 5 }, () => purchase('gas', 2500)),
      purchase('gas', 9999, '2026-10'),
      purchase('gas', 9999, '2026-12'),
    ],
    '2026-10-12',
  )
  const before = structuredClone(totals)
  const result = loggedSpending(catalog, totals, today)
  expect(result).toMatchObject({
    ok: true,
    eligibleMonths: [november],
    coverageGaps: ['2026-09', '2026-10'],
    suggestions: [
      {
        what: 'Groceries',
        amount: 650,
        months: [{ month: november, count: 20, spentCents: 65000 }],
      },
      {
        what: 'Dining',
        amount: 325,
        months: [{ month: november, count: 13, spentCents: 32500 }],
      },
      {
        what: 'Gas',
        amount: 125,
        months: [{ month: november, count: 5, spentCents: 12500 }],
      },
    ],
  })
  const rows = TYPICAL_MONTHLY_SPEND
  expect(rows.reduce((n, r) => n + r.monthly, 0)).toBe(1990)
  expect(
    rows.reduce(
      (n, r) =>
        n +
        (result.suggestions.find((s) => s.what === r.what)?.amount ??
          r.monthly),
      0,
    ),
  ).toBe(2190)
  expect(totals).toEqual(before)
})

test('each ranked kind contributes once to the most specific of the 13 rows', () => {
  const kinds = [
    'grocery.supermarket',
    'dining.fast_food',
    'gas.superstore',
    'row:online-store',
    'streaming',
    'travel.flights',
    'travel.hotels',
    'travel.car_rental',
    'phone',
    'tv_internet',
    'transit.rideshare',
    'drugstore',
    'superstore',
  ]
  const totals = history(
    [...kinds, 'online_retail', 'unknown', 'housing', 'missing'].map(
      (kind, i) => purchase(kind, (i + 1) * 10000),
    ),
  )
  const { suggestions } = loggedSpending(catalog, totals, today)
  expect(suggestions.map((s) => [s.key, s.what, s.rawCents])).toEqual([
    ['grocery.supermarket', 'Groceries', 10000],
    ['dining', 'Dining', 20000],
    ['gas', 'Gas', 30000],
    ['row:online-store', 'Amazon', 40000],
    ['streaming', 'Streaming (Netflix)', 50000],
    ['travel.flights', 'Flights', 60000],
    ['travel.hotels', 'Hotels', 70000],
    ['travel', 'Other travel', 80000],
    ['phone', 'Cell phone (Verizon)', 90000],
    ['tv_internet', 'TV and internet service', 100000],
    ['transit', 'Transit', 110000],
    ['drugstore', 'Drugstores', 120000],
    ['other', 'Everything else', 270000],
  ])
})

test('combines products before averaging disjoint active months across New Year', () => {
  const totals = history(
    [
      purchase('dining', 10000, '2026-09'),
      purchase('dining', 5000, '2026-10'),
      purchase('dining.bars', 5000, '2026-10', 'amex-platinum'),
      purchase('gas', 7000),
      purchase('dining', 12499, '2026-12'),
    ],
    '2026-10-01',
  )
  expect(loggedSpending(catalog, totals, '2027-01-01')).toMatchObject({
    coverageGaps: [],
    suggestions: [
      {
        key: 'dining',
        rawCents: 11249.5,
        amount: 100,
        missingMonths: [november],
        months: [
          { month: '2026-10', count: 2, spentCents: 10000 },
          { month: '2026-12', count: 1, spentCents: 12499 },
        ],
      },
      {
        key: 'gas',
        amount: 75,
        missingMonths: ['2026-10', '2026-12'],
        months: [{ month: november, count: 1 }],
      },
    ],
  })
})

test('a fully covered ride counts as an observed month in the average', () => {
  const totals = history([
    purchase('transit.rideshare', 0, '2026-10'),
    purchase('transit.rideshare', 8000),
  ])
  expect(loggedSpending(catalog, totals, today).suggestions).toMatchObject([
    {
      key: 'transit',
      rawCents: 4000,
      amount: 40,
      missingMonths: ['2026-09'],
      months: [
        { month: '2026-10', count: 1, spentCents: 0 },
        { month: november, count: 1, spentCents: 8000 },
      ],
    },
  ])
})

test.each(['amex-gold', 'amex-platinum'])(
  'counts both November rides when the fully covered ride uses %s',
  (cardId) => {
    const totals = history([
      purchase('transit.rideshare', 0, november, cardId),
      purchase('transit.rideshare', 8000),
    ])
    expect(loggedSpending(catalog, totals, today).suggestions).toMatchObject([
      {
        amount: 80,
        months: [{ month: november, count: 2, spentCents: 8000 }],
      },
    ])
  },
)

test.each([
  [99, 0, undefined],
  [99, 500, 10],
  [100, 1250, 25],
  [299, 1250, 25],
  [300, 2500, 50],
  [300, 2499, undefined],
  [300, 2000000, 20000],
  [300, 2002500, undefined],
])('typical $%i rounds %i cents once', (monthly, spent, amount) => {
  const { suggestions } = loggedSpending(
    catalog,
    history([purchase('gas', spent)]),
    today,
    { rows: [{ what: 'Gas', monthly }] },
  )
  expect(suggestions.map((s) => s.amount)).toEqual(amount ? [amount] : [])
})

test('omits defaults, unchanged edits, and values beyond the editor limit', () => {
  const totals = history([
    purchase('gas', 14999),
    purchase('phone', 20000),
    purchase('dining', 40000),
  ])
  const current = { Gas: 0, 'Cell phone (Verizon)': 200 }
  expect(
    loggedSpending(catalog, totals, today, { current, maximum: 350 })
      .suggestions,
  ).toEqual([])
  expect(current).toEqual({ Gas: 0, 'Cell phone (Verizon)': 200 })
})

test('no coverage, partial history and no activity yield no estimates', () => {
  for (const start of [null, '2026-11-02', '2026-12-01']) {
    expect(
      loggedSpending(catalog, history([purchase('gas', 8000)], start), today),
    ).toMatchObject({ ok: true, eligibleMonths: [], suggestions: [] })
  }
  expect(loggedSpending(catalog, history([]), today).suggestions).toEqual([])
})

test('invalid totals suspend every suggestion without resetting history', () => {
  const totals = history([purchase('gas', 8000)])
  totals.daily = []
  expect(loggedSpending(catalog, totals, today)).toEqual({
    ok: false,
    problem: 'corrupt',
    suggestions: [],
  })
  expect(
    loggedSpending(catalog, { ...totals, version: 99 }, today),
  ).toMatchObject({
    ok: false,
    problem: 'unsupported-version',
    suggestions: [],
  })
})
