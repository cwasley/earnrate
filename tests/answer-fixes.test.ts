import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { yearTexts } from '../src/engine/next-card-text.ts'
import { recommend } from '../src/engine/recommend.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import { breakdownText, reportStart } from '../src/engine/wallet-report.ts'
import {
  backWords,
  confidenceText,
  groupedNotes,
  pointValuesText,
  verdictDetail,
} from '../src/engine/text.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import type { Wallet } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()

const wallet = (ids: string[]): Wallet => ({
  cards: ids.map((id) => ({ id, cap_usage: {}, activated: [] })),
  memberships: [],
  valuations: {},
})

const ask = (
  ids: string[],
  merchant: string,
  date: string,
  more: { amount?: number; country?: string } = {},
) =>
  recommend(
    catalog,
    wallet(ids),
    {
      merchant,
      amount: more.amount ?? null,
      channel: null,
      date,
      country: more.country ?? 'US',
    },
    resolvePlace(catalog, merchant, null),
    { today: date },
  )

const warningsOf = (
  r: ReturnType<typeof recommend>,
  cardId: string,
): string[] => r.ranked.find((e) => e.cardId === cardId)?.warnings ?? []

describe('activation lines', () => {
  test('a bonus that opens later says when to activate it, with one "activate"', () => {
    const r = recommend(
      catalog,
      wallet(['chase-freedom-flex']),
      {
        merchant: 'groceries',
        amount: null,
        channel: null,
        date: '2027-01-10',
        country: 'US',
      },
      resolvePlace(catalog, 'groceries', null),
      { today: '2026-12-07' },
    )
    const line = warningsOf(r, 'chase-freedom-flex').find((w) =>
      w.startsWith('Activate'),
    )
    expect(line).toMatch(/between Dec 15, 2026 and Mar 14, 2027/)
    expect(line?.match(/activat/gi)).toHaveLength(1)
  })

  test("after a quarter's activation closes, the next quarter's open one is named", () => {
    const lines = warningsOf(
      ask(['chase-freedom-flex'], 'groceries', '2026-12-20'),
      'chase-freedom-flex',
    )
    expect(lines).toContain(
      'The bonus here (5% cash back) needed activating by Dec 14, 2026.',
    )
    expect(lines.join(' ')).toMatch(
      /Activate its next bonus here with Chase \(it's free\) by Mar 14, 2027 to earn [^.]+ from Jan 1, 2027 through Mar 31, 2027\./,
    )
    const before = warningsOf(
      ask(['chase-freedom-flex'], 'groceries', '2026-12-10'),
      'chase-freedom-flex',
    )
    expect(before.join(' ')).not.toMatch(/next bonus/)
  })
})

describe('answer wording', () => {
  test('gas at a store says nothing about buying it online', () => {
    const r = ask(['citi-double-cash'], '7-eleven gas', '2026-12-07')
    expect(r.assumptions.join(' ')).not.toMatch(/online/)
  })

  test('a pick that nets nothing abroad says so instead of 0% back', () => {
    const r = ask(['chase-freedom-unlimited'], 'restaurants', '2026-12-07', {
      country: 'FR',
      amount: 50,
    })
    const top = r.ranked[0]
    expect(top?.effectiveReturnPct).toBeCloseTo(0)
    expect(backWords(top?.effectiveReturnPct ?? 1)).toBe(
      'nothing back after fees',
    )
    expect(verdictDetail(0, 0, null)).toBe('nothing back after fees')
    expect(verdictDetail(2, 1, null)).toBe('2% back, about $1.00')
  })

  test('confidence is a sentence', () => {
    const named = { source: 'seed', resolvedName: 'Starbucks' } as const
    expect(confidenceText('high', named)).toBe(
      'earnrate knows Starbucks, so this is a sure answer.',
    )
    expect(confidenceText('low', named)).toBe('This is a guess.')
  })

  test('point values group by value, saved ones first', () => {
    expect(
      pointValuesText(
        catalog,
        [
          { currency: 'MR', centsPerUnit: 1 },
          { currency: 'UR', centsPerUnit: 1.5 },
          { currency: 'WFR', centsPerUnit: 1 },
        ],
        ['UR'],
      ),
    ).toBe(
      'Points count at 1.5¢ for Chase Ultimate Rewards (your saved value); at 1¢ for Amex Membership Rewards and Wells Fargo Rewards.',
    )
  })

  test('a saved value equal to the defaults is listed with them', () => {
    expect(
      pointValuesText(
        catalog,
        [
          { currency: 'MR', centsPerUnit: 1 },
          { currency: 'UR', centsPerUnit: 1 },
          { currency: 'WFR', centsPerUnit: 1.5 },
        ],
        ['UR'],
      ),
    ).toBe(
      'Points count at 1¢ for Chase Ultimate Rewards (your saved value) and Amex Membership Rewards; at 1.5¢ for Wells Fargo Rewards.',
    )
  })

  test('travel-site notes come after the rest, grouped by spending line', () => {
    expect(
      groupedNotes([
        'Hotels: counts the A rate only for hotels.',
        "B's fee is $0 the first year.",
        'Flights: counts the C rate only for flights.',
        'Hotels: counts the D rate only for hotels.',
        "B's fee is $0 the first year.",
      ]),
    ).toEqual([
      "B's fee is $0 the first year.",
      'Hotels: counts the A rate only for hotels.',
      'Hotels: counts the D rate only for hotels.',
      'Flights: counts the C rate only for flights.',
    ])
  })

  test('a next card worth nothing in year two shows year one only', () => {
    expect(yearTexts(250, 0)).toEqual([yearTexts(250, 100)[0]])
    expect(yearTexts(250, 100)).toHaveLength(2)
  })
})

describe('a phone at a bill-sized amount', () => {
  const explore = (amount: number | null) =>
    exploreCards(
      catalog,
      {
        merchant: 'phone',
        category: null,
        amount,
        channel: null,
        date: '2026-12-07',
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    ).merchant.category

  test('is the phone bill, and a phone bought above it', () => {
    expect(explore(null)).toBe('phone')
    expect(explore(90)).toBe('phone')
    expect(explore(1200)).toBe('electronics')
    expect(
      ask(['citi-double-cash'], 'phone', '2026-12-07', { amount: 1200 })
        .merchant.category,
    ).toBe('electronics')
    expect(
      ask(['citi-double-cash'], 'phone bill', '2026-12-07', { amount: 1200 })
        .merchant.category,
    ).toBe('phone')
  })
})

describe("/rate's breakdown", () => {
  test('its parts add up to the headline figure', () => {
    const spending = { lines: typicalSpendLines(catalog), typical: true }
    const sets = [
      ['amex-gold', 'chase-sapphire-preferred', 'citi-double-cash'],
      ['amex-platinum', 'amex-blue-cash-preferred'],
      ['capital-one-venture-x', 'chase-freedom-flex', 'amex-gold'],
    ]
    const used = (id: string) =>
      catalog.cards.find((c) => c.id === id)?.credits.map((c) => c.id) ?? []
    for (const ids of sets) {
      const start = reportStart(
        catalog,
        {
          cards: ids.map((id) => ({ id, picks: {}, used: used(id) })),
          memberships: [],
          valuations: {},
        },
        '2026-12-07',
        spending,
      )
      const text = breakdownText(catalog, start)
      const [rewards = 0, ...rest] = [...text.matchAll(/\$([\d,]+)/g)].map(
        (m) => Number((m[1] ?? '').replace(/,/g, '')),
      )
      const fees = /less/.test(text) ? (rest.pop() ?? 0) : 0
      const sum = rewards + rest.reduce((a, b) => a + b, 0) - fees
      expect(sum, `${ids.join(' ')}: ${text}`).toBe(Math.round(start.net))
    }
  })
})
