import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { billsAudit } from '../src/engine/bills.ts'
import { easyMode } from '../src/engine/easy-mode.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import { cardWorthBasis } from '../src/engine/offer-worth.ts'
import {
  resolveSpendLines,
  simulateAdditions,
  simulateWallet,
  spendLineFor,
} from '../src/engine/simulate.ts'
import { spendingAmounts } from '../src/engine/spending-range.ts'
import {
  gapText,
  walletReport,
  type ReportInput,
} from '../src/engine/wallet-report.ts'
import { walletScore } from '../src/engine/wallet-score.ts'
import type { Card } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const START = '2026-12-26'
const NOTE =
  "Counts taxes as federal, at what's left after the lowest IRS card fee (1.75%), or $0 on a card that earns less. State and local tax offices set their own fees."

const lines = (spend: Record<string, number>, from: Catalog = catalog) =>
  resolveSpendLines(
    from,
    Object.entries(spend).map(([what, n]) => spendLineFor(from, what, n)),
  )
const walletOf = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const year = (
  ids: string[],
  spend: Record<string, number>,
  from: Catalog = catalog,
) => simulateWallet(from, walletOf(...ids), lines(spend, from), START, ids)
const spending = (spend: Record<string, number>) => ({
  lines: lines(spend),
  typical: false,
})
const input = (...ids: string[]): ReportInput => ({
  cards: ids.map((id) => ({ id, picks: {} })),
  memberships: [],
  valuations: {},
})
const withCard = (id: string, changes: Partial<Card>): Catalog => ({
  ...catalog,
  cards: catalog.cards.map((c) => (c.id === id ? { ...c, ...changes } : c)),
})

describe('a year of federal taxes', () => {
  test.each([
    // 12 x ($20 - $17.50), 12 x ($100 - $87.50), 12 x ($4 - $3.50)
    [1000, 30],
    [5000, 150],
    [200, 6],
    // $2 back against the $2.50 minimum fee
    [100, 0],
  ])('a 2%% card on $%i a month counts $%i', (monthly, rewards) => {
    const sim = year(['citi-double-cash'], { taxes: monthly })
    expect(sim.rewards).toBe(rewards)
    expect(sim.net).toBe(rewards)
    expect(sim.lines[0]?.earned).toBe(rewards)
    expect(sim.byCard[0]?.rewards).toBe(rewards)
  })

  test.each(['amex-blue-cash-everyday', 'chase-ink-business-unlimited'])(
    'none of it goes on %s, which earns less than its fee',
    (id) => {
      const sim = year([id], { taxes: 1000 })
      expect(sim.rewards).toBe(0)
      expect(sim.spend).toBe(12000)
      expect(sim.byCard[0]).toMatchObject({ spend: 0, rewards: 0 })
      expect(sim.lines[0]).toMatchObject({ cards: [], returnPct: 0 })
    },
  )

  test('goes on the card that keeps the most after its own fee', () => {
    // 3% less the 2.89% business fee keeps less than 2% less 1.75%.
    const from = withCard('chase-ink-business-unlimited', { base_rate: 3 })
    const ids = ['chase-ink-business-unlimited', 'citi-double-cash']
    const sim = year(ids, { taxes: 1000 }, from)
    expect(sim.lines[0]?.cards).toEqual(['citi-double-cash'])
    expect(sim.rewards).toBe(30)
  })

  test('the lines and the cards still add up to the total', () => {
    const sim = year(['citi-double-cash', 'amex-gold'], {
      groceries: 600,
      other: 1000,
      taxes: 1000,
    })
    // 4x and 2% on the rest as without taxes, then $30.
    expect(sim.rewards).toBe(288 + 240 + 30)
    expect(sim.lines.map((l) => l.earned)).toEqual([288, 240, 30])
    expect(sim.byCard.map((c) => c.rewards)).toEqual([270, 288])
  })

  test('says so once', () => {
    expect(year(['citi-double-cash'], { taxes: 1000 }).notes).toContain(NOTE)
    const both = year(['citi-double-cash', 'chase-ink-business-unlimited'], {
      taxes: 100,
    }).notes.join(' ')
    expect(both).toContain(
      'the lowest IRS card fee ($2.50 on a payment this size, or 2.89% for business cards)',
    )
  })

  test.each(['property taxes', 'state income tax', 'other taxes'])(
    '%s count at the full rate with the warning an answer gives',
    (what) => {
      const sim = year(['citi-double-cash'], { [what]: 1000 })
      expect(sim.rewards).toBe(240)
      expect(sim.notes).toContain(
        'Tax offices may charge a fee to pay by card, and it can be more than the card earns.',
      )
      expect(sim.notes.join(' ')).not.toContain('IRS')
    },
  )
})

describe('every yearly total agrees', () => {
  const plain = { groceries: 600, other: 1000 }
  const taxed = { ...plain, taxes: 1000 }

  test.each([
    ['citi-double-cash', 30],
    ['amex-blue-cash-everyday', 0],
  ])('taxes on %s add $%i to each', (id, added) => {
    const report = (s: Record<string, number>) =>
      walletReport(catalog, input(id), START, spending(s), 'test')
    expect(year([id], taxed).rewards - year([id], plain).rewards).toBeCloseTo(
      added,
      2,
    )
    expect(report(taxed).net - report(plain).net).toBeCloseTo(added, 2)
    const bill = billsAudit(
      catalog,
      walletOf(id),
      [{ merchant: null, category: 'government.taxes', monthly: 1000 }],
      { date: START },
    )
    expect(bill.total.yearly).toBeCloseTo(added, 2)
    expect(bill.bills[0]?.returnPct).toBeCloseTo((added / 12000) * 100)
  })

  test('the score rates the same year as the report', () => {
    const score = walletScore(
      catalog,
      input('citi-double-cash'),
      START,
      spending({ taxes: 1000 }),
    )
    // Nothing on file beats a no-fee 2% card on taxes alone after the fee.
    expect(score?.score).toBe(100)
  })

  test('a new card adds what it nets on taxes', () => {
    const gain = (...held: string[]) =>
      simulateAdditions(catalog, walletOf(...held), lines({ taxes: 1000 }), {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
        start: START,
      }).additions.find((a) => a.cardId === 'citi-double-cash')?.gain
    expect(gain()).toBe(30)
    expect(gain('amex-blue-cash-everyday')).toBe(30)
    expect(gain('wells-fargo-active-cash')).toBe(0)
  })

  test("a card's own page counts it the same and says so", () => {
    const basis = cardWorthBasis(
      catalog,
      walletOf(),
      'citi-double-cash',
      START,
      spendingAmounts(catalog, { lines: lines({ taxes: 1000 }) }),
    )
    expect(basis?.notes).toContain(NOTE)
  })

  test('the flat-rate card keeps its own rate in words', () => {
    const report = (s: Record<string, number>) =>
      walletReport(catalog, input('amex-gold'), START, spending(s), 'test').flat
    expect(report(taxed)?.returnPct).toBeCloseTo(2)
    expect((report(taxed)?.net ?? 0) - (report(plain)?.net ?? 0)).toBeCloseTo(
      30,
      2,
    )
  })

  test('a gap on taxes says its rates are after the fee', () => {
    expect(
      gapText(catalog, {
        label: 'Taxes',
        spend: 12000,
        heldPct: 0,
        heldCardId: null,
        afterIrsFee: true,
        bestCardId: 'citi-double-cash',
        bestPct: 1.25,
        fee: 0,
        dollars: 150,
      }),
    ).toBe(
      'On taxes, your cards earn 0% after the IRS fee; the Citi Double Cash earns 1.3%, about $150 a year more on $12,000.',
    )
  })

  test('Easy mode still answers when the card earns less than the fee', () => {
    const run = (s: Record<string, number>) =>
      easyMode(catalog, walletOf('amex-blue-cash-everyday'), {
        start: START,
        lines: lines(s),
        basis: 'edited',
      })
    expect(run(taxed).best?.earned).toBeCloseTo(run(plain).best?.earned ?? 0, 2)
    expect(run(taxed).comparison?.best.gap).toBeNull()
  })
})

describe('the annual-fee section', () => {
  const taxRow = (from: Catalog, id: string) => {
    const card = from.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    const basis = feeCheckBasis(from, card, START, {
      spending: { lines: lines({ taxes: 1000, dining: 100 }), typical: false },
    })
    const level = basis?.levels.find((l) => l.id === 'typical')
    return {
      basis,
      row: level?.baseline.rows.find((r) => r.label === 'Taxes'),
    }
  }

  test('counts what the card keeps beyond what a no-fee 2% card keeps', () => {
    // 3% less 1.75% beside 2% less 1.75%: 1% of $12,000.
    const from = withCard('amex-gold', { base_rate: 3 })
    const { basis, row } = taxRow(from, 'amex-gold')
    expect(row?.added).toBeCloseTo(120, 2)
    expect(row?.detail).toBe('1.25% vs. 0.25%, on $12,000 a year')
    expect(basis?.levels[1]?.said.baseline).toContain(NOTE)
  })

  test('adds nothing for a card that earns less than the fee', () => {
    expect(taxRow(catalog, 'amex-gold').row).toBeUndefined()
  })

  test('a business card pays the business fee', () => {
    // 4% less 2.89% is 1.11%, beside the 2% card's 0.25%: 0.86% of $12,000.
    const from = withCard('chase-ink-business-preferred', { base_rate: 4 })
    const { row } = taxRow(from, 'chase-ink-business-preferred')
    expect(row?.added).toBeCloseTo(103.2, 2)
  })

  test('the point value that covers the fee counts taxes once they beat it', () => {
    const from = withCard('amex-gold', { base_rate: 2 })
    const card = from.cards.find((c) => c.id === 'amex-gold')
    if (!card) throw new Error('no card')
    const valueOn = (spend: Record<string, number>) => {
      const basis = feeCheckBasis(from, card, START, {
        spending: spending(spend),
      })
      return basis && feeCheckView(basis, { picked: [] }).pointValue
    }
    // 2% of $24,000 and 4% of $1,200 at c cents, less 2% of both, is the
    // $325 fee at 829 / 528 = 1.57 cents, up to the next twentieth.
    expect(valueOn({ taxes: 2000, dining: 100 })).toBe(1.6)
    expect(valueOn({ dining: 100 })).toBeNull()
  })
})
