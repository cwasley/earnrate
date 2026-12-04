import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { analyzeStatement, type CardLine } from '../../src/import/analyze.ts'
import { parseStatement } from '../../src/import/statement.ts'
import {
  fileJoins,
  lastTwelveMonthsFrom,
  YEAR_MAX_DAYS,
  YEAR_MIN_MONTHS,
  yearRecap,
  yearSpan,
} from '../../src/import/year.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()

// Synthetic Amex activity: made-up purchases in Amex's columns.
const AMEX_HEADER =
  'Date,Description,Amount,Extended Details,Appears On Your Statement As,Address,City/State,Zip Code,Country,Reference,Category'

type Row = [date: string, description: string, amount: number, category: string]

const amexCsv = (rows: Row[]) =>
  [
    AMEX_HEADER,
    ...rows.map(
      ([date, description, amount, category]) =>
        `${date.slice(5, 7)}/${date.slice(8)}/${date.slice(0, 4)},${description},${amount.toFixed(2)},"",${description},"","","",UNITED STATES,'0',${category}`,
    ),
  ].join('\r\n')

const GROCERY = 'Merchandise & Supplies-Groceries'
const DINING = 'Restaurant-Restaurant'

const entries = (cardId: string, rows: Row[]): CardLine[] =>
  parseStatement(amexCsv(rows)).lines.map((line) => ({ cardId, line }))

const wallet = (cards: string[]): Wallet => ({
  valuations: {},
  memberships: [],
  cards: cards.map((id) => ({ id, cap_usage: {}, activated: [] })),
})

const MONTHS = Array.from({ length: 12 }, (_, i) =>
  String(i + 1).padStart(2, '0'),
)

// A year of 2026 on Blue Cash Preferred: $600 a month at Whole Foods
// ($7,200, past the $6,000 supermarket cap in November) and $80 a month at
// a restaurant earnrate doesn't know.
const YEAR: Row[] = MONTHS.flatMap((m): Row[] => [
  [`2026-${m}-05`, 'WHOLEFDS MKT 10234', 600, GROCERY],
  [`2026-${m}-12`, 'TST* HARBOR NOODLE BAR', 80, DINING],
])

const TODAY = '2027-01-10'
const BCP = 'amex-blue-cash-preferred'

describe('a year in rewards', () => {
  const one = analyzeStatement(
    catalog,
    wallet([BCP]),
    entries(BCP, YEAR),
    TODAY,
  )
  const recap = yearRecap(one)
  if (!recap) throw new Error('no recap')

  test('counts the supermarket cap once across the year', () => {
    expect(recap.earned).toBe(381.6) // 6% on $6,000, 1% on $1,200 and dining
    expect(recap.months.map((m) => m.earned)).toEqual([
      ...Array.from({ length: 10 }, () => 36.8),
      6.8,
      6.8,
    ])
    expect(recap.months.map((m) => m.month)).toEqual(
      MONTHS.map((m) => `2026-${m}`),
    )
  })

  test('two files for the card share its cap, as one file does', () => {
    const split = analyzeStatement(
      catalog,
      wallet([BCP]),
      [...entries(BCP, YEAR.slice(12)), ...entries(BCP, YEAR.slice(0, 12))],
      TODAY,
    )
    expect(yearRecap(split)).toEqual(recap)
  })

  test('names the biggest category, the best month and the top purchase', () => {
    expect(recap.purchases).toBe(24)
    expect(recap.spend).toBe(8160)
    expect(recap.category).toEqual({
      category: 'grocery',
      purchases: 12,
      spend: 7200,
      earned: 372,
    })
    expect(recap.bestMonth?.month).toBe('2026-01')
    expect(recap.topPurchase).toEqual({
      cardId: BCP,
      merchant: 'Whole Foods Market',
      date: '2026-01-05',
      amount: 600,
      earned: 36,
      category: 'grocery.supermarket',
    })
  })

  test('with the best of the cards held, each month shows what it would have earned', () => {
    const both = analyzeStatement(
      catalog,
      wallet([BCP, 'amex-gold']),
      entries(BCP, YEAR),
      TODAY,
    )
    const r = yearRecap(both)
    expect(r?.earned).toBe(381.6)
    expect(r?.best).toBeGreaterThan(r?.earned ?? 0)
    const sum = (r?.months ?? []).reduce((n, m) => n + m.best, 0)
    expect(sum).toBeCloseTo(r?.best ?? 0, 2)
  })

  test('a month with nothing bought is in the year at zero', () => {
    const quiet = analyzeStatement(
      catalog,
      wallet([BCP]),
      entries(
        BCP,
        YEAR.filter(([date]) => !date.startsWith('2026-04')),
      ),
      TODAY,
    )
    const r = yearRecap(quiet)
    expect(r?.months).toHaveLength(12)
    expect(r?.months[3]).toEqual({
      month: '2026-04',
      purchases: 0,
      spend: 0,
      earned: 0,
      best: 0,
    })
  })
})

describe('when the recap shows', () => {
  test(`purchases across at least ${String(YEAR_MIN_MONTHS)} calendar months, within ${String(YEAR_MAX_DAYS)} days`, () => {
    expect(yearSpan('2026-01-05', '2026-09-28')).toBe('short') // 9 months
    expect(yearSpan('2026-01-28', '2026-10-02')).toBe('year') // 10 months
    expect(yearSpan('2026-01-01', '2026-12-31')).toBe('year')
    expect(yearSpan('2025-12-03', '2026-12-02')).toBe('year') // 13 months, 365 days
    expect(yearSpan('2025-12-01', '2026-12-02')).toBe('long')
    expect(yearSpan('', '')).toBe('short')
  })

  test('a shorter file has no recap', () => {
    const short = analyzeStatement(
      catalog,
      wallet([BCP]),
      entries(BCP, YEAR.slice(0, 18)),
      TODAY,
    )
    expect(yearRecap(short)).toBeNull()
  })

  test('files longer than a year: the recap is of their last 12 months', () => {
    expect(lastTwelveMonthsFrom('2026-11-15')).toBe('2025-12-01')
    expect(lastTwelveMonthsFrom('2026-12-31')).toBe('2026-01-01')
    expect(lastTwelveMonthsFrom('2027-01-02')).toBe('2026-02-01')
    const longer: Row[] = [
      ['2025-06-05', 'WHOLEFDS MKT 10234', 600, GROCERY],
      ...YEAR,
    ]
    const all = entries(BCP, longer)
    const to =
      all
        .map((e) => e.line.date)
        .sort()
        .at(-1) ?? ''
    expect(yearSpan('2025-06-05', to)).toBe('long')
    const from = lastTwelveMonthsFrom(to)
    const recent = analyzeStatement(
      catalog,
      wallet([BCP]),
      all.filter((e) => e.line.date >= from),
      TODAY,
    )
    expect(yearRecap(recent)?.months).toHaveLength(12)
  })
})

describe('how the files fit together', () => {
  const span = (from: number, to: number) =>
    YEAR.filter(([date]) => {
      const m = Number(date.slice(5, 7))
      return m >= from && m <= to
    })
  const file = (cardId: string, rows: Row[]) => ({
    cardId,
    lines: parseStatement(amexCsv(rows)).lines,
  })

  test('one file, or files that meet, say nothing', () => {
    expect(fileJoins([file(BCP, YEAR)])).toEqual({ repeats: [], gaps: [] })
    expect(fileJoins([file(BCP, span(1, 6)), file(BCP, span(7, 12))])).toEqual({
      repeats: [],
      gaps: [],
    })
  })

  test("two of a card's files with the same purchases", () => {
    expect(
      fileJoins([file(BCP, span(1, 6)), file(BCP, span(6, 12))]).repeats,
    ).toEqual([{ cardId: BCP, count: 2, from: '2026-06-05', to: '2026-06-12' }])
  })

  test('purchases on two cards on the same day are not repeats', () => {
    expect(
      fileJoins([file(BCP, YEAR), file('amex-gold', YEAR)]).repeats,
    ).toEqual([])
  })

  test('months no file covers', () => {
    expect(
      fileJoins([file(BCP, span(1, 4)), file('amex-gold', span(7, 12))]).gaps,
    ).toEqual([{ cardId: null, from: '2026-05', to: '2026-06' }])
  })

  test("months a card's files skip while another card's file covers them", () => {
    expect(
      fileJoins([
        file(BCP, span(1, 4)),
        file(BCP, span(7, 12)),
        file('amex-gold', YEAR),
      ]).gaps,
    ).toEqual([{ cardId: BCP, from: '2026-05', to: '2026-06' }])
  })

  test('a gap no file covers is named once', () => {
    expect(
      fileJoins([file(BCP, span(1, 3)), file(BCP, span(9, 12))]).gaps,
    ).toEqual([{ cardId: null, from: '2026-04', to: '2026-08' }])
  })
})
