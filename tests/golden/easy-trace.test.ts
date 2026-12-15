import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  countedLines,
  resolveSpendLines,
  simulateWallet,
  type ResolvedLine,
  type SimulationAllocation,
} from '../../src/engine/simulate.ts'
import { roundCents } from '../../src/engine/text.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()
const groceries = 'grocery.supermarket'
const flex = 'chase-freedom-flex'
const activeCash = 'wells-fargo-active-cash'

function line(category: string, monthly: number): ResolvedLine {
  const [resolved] = resolveSpendLines(catalog, [
    { merchant: null, category, monthly },
  ])
  if (!resolved) throw new Error(category)
  return resolved
}

function trace(wallet: Wallet, lines: ResolvedLine[], start = '2026-10-01') {
  const held = wallet.cards.map((c) => c.id)
  function run(parts: boolean) {
    const events: SimulationAllocation[] = []
    const args = [catalog, wallet, lines, start, held, 'you', parts] as const
    const plain = simulateWallet(...args)
    const traced = simulateWallet(...args, (event) => events.push(event))
    expect(JSON.stringify(traced)).toBe(JSON.stringify(plain))
    for (const result of traced.lines)
      expect(Object.hasOwn(result, 'parts')).toBe(parts)
    return { year: plain, events }
  }

  const { year, events } = run(false)
  expect(run(true).events).toEqual(events)
  const counted = countedLines(catalog, lines)
  let i = 0
  lines.forEach((input, index) => {
    const entries = events.filter((e) => e.lineIndex === index)
    if (!counted.includes(input)) {
      expect(entries).toEqual([])
      return
    }
    const result = year.lines[i++]
    const months = Map.groupBy(entries, (e) => e.date)
    expect(months.size).toBe(12)
    for (const month of months.values())
      expect(month.reduce((sum, e) => sum + e.amount, 0)).toBeCloseTo(
        input.monthly,
        9,
      )
    const earned = entries.reduce(
      (sum, e) => sum + (e.kind === 'allocated' ? e.earned : 0),
      0,
    )
    expect(roundCents(earned)).toBe(result?.earned)
  })
  for (const card of year.byCard) {
    const spend = events.reduce(
      (sum, e) =>
        sum +
        (e.kind === 'allocated' && e.cardId === card.cardId ? e.amount : 0),
      0,
    )
    expect(roundCents(spend)).toBe(card.spend)
  }
  return events
}

describe('monthly simulation allocations', () => {
  goldenTest(
    'skips housing and preserves repeated input positions and wallet order on ties',
    () => {
      const dining = line('dining', 10.13)
      const wallet = WalletSchema.parse({
        cards: [{ id: activeCash }, { id: 'citi-double-cash' }],
      })
      const events = trace(wallet, [line('housing', 900), dining, dining])
      expect(events).toHaveLength(24)
      expect(events.map((e) => e.lineIndex)).toEqual(
        Array.from({ length: 24 }, (_, i) => 1 + (i % 2)),
      )
      expect(events[0]).toMatchObject({
        kind: 'allocated',
        date: '2026-10-15',
        cardId: activeCash,
        amount: 10.13,
        earned: 10.13 * 0.02,
        best: { rule: null },
        booking: null,
        through: null,
      })
    },
  )

  goldenTest(
    'fully allocates dining that exactly fills the quarterly cap',
    () => {
      const wallet = WalletSchema.parse({
        cards: [
          {
            id: flex,
            activated: ['q4-2026-dining'],
            cap_usage: {
              'five-percent-quarterly': { period: '2026-Q4', spent: 1399.9 },
            },
          },
        ],
      })
      const events = trace(wallet, [line('dining', 100.1)])
      expect(
        events.filter((e) => e.date === '2026-10-15').map((e) => e.kind),
      ).toEqual(['allocated'])
    },
  )

  goldenTest(
    'uses held activation and shared cap usage in order, booking even the base-rate remainder',
    () => {
      const wallet = WalletSchema.parse({
        cards: [
          {
            id: flex,
            activated: ['q4-2026-dining'],
            cap_usage: {
              'five-percent-quarterly': { period: '2026-Q4', spent: 1400 },
            },
          },
        ],
      })
      const events = trace(wallet, [line('dining', 70), line(groceries, 80)])
      expect(events.slice(0, 3)).toMatchObject([
        {
          lineIndex: 0,
          amount: 70,
          best: { rule: { id: 'q4-2026-dining' } },
          booking: {
            capKey: 'five-percent-quarterly',
            before: 1400,
            after: 1470,
          },
        },
        {
          lineIndex: 1,
          amount: 30,
          best: { rule: { id: 'q4-2026-grocery' } },
          booking: { before: 1470, after: 1500 },
        },
        {
          lineIndex: 1,
          amount: 50,
          best: { rule: null, rate: 1 },
          nominal: {
            rule: { id: 'q4-2026-grocery' },
            cap: { remaining: 0 },
            afterCap: 1,
          },
          booking: { before: 1500, after: 1550 },
        },
      ])
      expect(events[3]).toMatchObject({
        date: '2026-11-15',
        best: { rule: { id: 'dining' } },
        nominal: { afterCap: 3 },
      })
      expect(
        events.find((e) => e.date === '2027-01-15' && e.lineIndex === 1),
      ).toMatchObject({ best: { rule: null }, booking: null })
    },
  )

  goldenTest(
    'switches cards at the prorated December cap and books the January share only once',
    () => {
      const blue = 'amex-blue-cash-preferred'
      const wallet = WalletSchema.parse({
        cards: [{ id: blue }, { id: activeCash }],
      })
      const events = trace(wallet, [line(groceries, 700)], '2026-12-14')
      expect(events.slice(0, 3)).toMatchObject([
        {
          date: '2026-12-15',
          cardId: blue,
          amount: 500,
          booking: { period: '2026', before: 5500, after: 6000 },
        },
        { date: '2026-12-15', cardId: activeCash, amount: 200, booking: null },
        {
          date: '2027-01-15',
          cardId: blue,
          amount: 700,
          booking: { period: '2027', after: 1200 },
        },
      ])
      const january = events[2]
      expect(
        january?.kind === 'allocated' && january.booking?.before,
      ).toBeCloseTo(500)
      expect(
        events.reduce(
          (sum, e) =>
            sum + (e.kind === 'allocated' && e.cardId === blue ? e.amount : 0),
          0,
        ),
      ).toBeCloseTo(6000)
    },
  )

  goldenTest(
    'a held choice carries across quarters without replacing it with a better pick',
    () => {
      const wallet = WalletSchema.parse({
        cards: [
          {
            id: 'bank-of-america-customized-cash-rewards',
            chosen: {
              period: '2026-Q4',
              picks: { 'three-percent': ['dining'] },
            },
          },
        ],
      })
      const events = trace(wallet, [line('dining', 10), line('gas', 100)])
      expect(events.slice(-2)).toMatchObject([
        { best: { rule: { id: 'three-percent' }, picks: ['dining'] } },
        { best: { rule: null } },
      ])
    },
  )

  goldenTest(
    'records the actual portal and direct rules at the held point value before rounding',
    () => {
      const wallet = WalletSchema.parse({
        cards: [{ id: 'chase-sapphire-preferred' }],
        valuations: { UR: 1.25 },
      })
      const flights = line('travel.flights', 10.11)
      const events = trace(wallet, [flights, { ...flights, direct: true }])
      expect(events.slice(0, 2)).toMatchObject([
        {
          through: { merchant: { id: 'chase-travel-flights' } },
          best: { rule: { id: 'chase-travel' } },
          earned: 10.11 * 0.0625,
        },
        {
          through: null,
          best: { rule: { id: 'travel' } },
          earned: 10.11 * 0.025,
        },
      ])
    },
  )

  goldenTest(
    'reports the actual amount-dependent booking separately from the selected earning',
    () => {
      const wallet = WalletSchema.parse({
        cards: [{ id: 'amex-business-platinum' }],
      })
      expect(
        trace(wallet, [line('other', 5000)], '2026-01-01')[0],
      ).toMatchObject({
        best: { rule: null },
        booking: { ruleId: 'large-purchases', before: 0, after: 5000 },
      })
    },
  )

  goldenTest(
    'distinguishes an ineligible store card from an accepted card earning zero away from its brand',
    () => {
      const lines = [line('dining', 100)]
      const store = { id: 'capital-one-kohls-card' }
      const uncovered = trace(WalletSchema.parse({ cards: [store] }), lines)
      expect(uncovered).toHaveLength(12)
      expect(uncovered[0]).toEqual({
        kind: 'unallocated',
        date: '2026-10-15',
        lineIndex: 0,
        amount: 100,
      })
      const rei = { id: 'capital-one-rei-co-op-mastercard' }
      const covered = trace(WalletSchema.parse({ cards: [store, rei] }), lines)
      expect(covered).toHaveLength(12)
      expect(covered[0]).toMatchObject({
        kind: 'allocated',
        cardId: rei.id,
        amount: 100,
        earned: 0,
      })
    },
  )
})
