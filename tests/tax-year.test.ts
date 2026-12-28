import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { billsAudit } from '../src/engine/bills.ts'
import { easyMode } from '../src/engine/easy-mode.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { rateWords } from '../src/engine/fee-baseline.ts'
import { feeCheckBasis, feeCheckView } from '../src/engine/fee-check.ts'
import {
  keepOrReplace,
  keepOrReplaceAssumes,
} from '../src/engine/keep-or-replace.ts'
import { cardWorthBasis } from '../src/engine/offer-worth.ts'
import {
  resolveSpendLines,
  simulateAdditions,
  simulateWallet,
  spendLineFor,
} from '../src/engine/simulate.ts'
import { spendingAmounts } from '../src/engine/spending-range.ts'
import {
  bestText,
  flatNote,
  flatText,
  gapText,
  walletReport,
  type ReportInput,
} from '../src/engine/wallet-report.ts'
import { walletScore } from '../src/engine/wallet-score.ts'
import type { Card } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { decodeReport, encodeReport } from '../site/rate/link.ts'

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
      'On taxes, your cards earn 0% after the IRS fee; the Citi Double Cash earns 1.25%, about $150 a year more on $12,000.',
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

  test('a rate that ends in half a hundredth reads the same however it was reached', () => {
    const after = (rate: number) => rateWords({ rate, split: false }, true)
    expect(after(3 * 1.075 - 1.75)).toBe('1.48%')
    expect(after(1.475)).toBe('1.48%')
    expect(after(17700 / 12000)).toBe('1.48%')
    expect(after(1.47)).toBe('1.47%')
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

describe('federal and other taxes in one year', () => {
  type Spend = [string, number][]
  const inOrder = (spend: Spend) => ({
    lines: resolveSpendLines(
      catalog,
      spend.map(([what, n]) => spendLineFor(catalog, what, n)),
    ),
    typical: false,
  })
  const reportOn = (id: string, spend: Spend) =>
    walletReport(catalog, input(id), START, inOrder(spend), 'test')
  const other =
    'On other taxes, your cards earn 1%; the Citi Double Cash earns 2%, about $120 a year more on $12,000.'

  test.each<[string, Spend, string]>([
    // 0.25% of $12,000 and of $36,000; 1% of $12,000 on the property tax.
    [
      'federal first',
      [
        ['taxes', 1000],
        ['property tax', 1000],
      ],
      'about $30 a year more on $12,000.',
    ],
    [
      'more federal',
      [
        ['taxes', 3000],
        ['property tax', 1000],
      ],
      'about $90 a year more on $36,000.',
    ],
    [
      'property first',
      [
        ['property tax', 1000],
        ['taxes', 3000],
      ],
      'about $90 a year more on $36,000.',
    ],
    [
      'two of each',
      [
        ['property tax', 400],
        ['irs', 2000],
        ['state tax', 600],
        ['taxes', 1000],
      ],
      'about $90 a year more on $36,000.',
    ],
  ])('each has its own gap: %s', (_, spend, federal) => {
    const { gaps } = reportOn('amex-blue-cash-everyday', spend)
    expect(gaps.map((g) => gapText(catalog, g))).toEqual([
      other,
      `On taxes, your cards earn 0% after the IRS fee; the Citi Double Cash earns 0.25%, ${federal}`,
    ])
  })

  const venture = (spend: Spend, valuations: Record<string, number>) => {
    const card = catalog.cards.find((c) => c.id === 'capital-one-venture')
    if (!card) throw new Error('no card')
    const basis = feeCheckBasis(catalog, card, START, {
      spending: inOrder(spend),
      wallet: { ...walletOf(card.id, 'amex-blue-cash-everyday'), valuations },
    })
    const level = basis?.levels.find((l) => l.id === 'typical')
    return level?.cards?.rows.map((r) => [r.label, r.added, r.detail])
  }

  test.each<[string, Spend]>([
    [
      'federal first',
      [
        ['taxes', 3000],
        ['property tax', 1000],
      ],
    ],
    [
      'property first',
      [
        ['property tax', 1000],
        ['taxes', 3000],
      ],
    ],
  ])('the annual-fee section counts each apart: %s', (_, spend) => {
    // 2% less 1% of $12,000, and 2% less the 1.75% fee of $36,000.
    expect(venture(spend, {})).toEqual([
      ['Other taxes', 120, '2% vs. 1% on Amex Blue Cash Everyday'],
      ['Taxes', 90, '0.25% here'],
    ])
    // 2 miles at 1.7 cents: 3.4% less 1.75% of $36,000, and less 1%.
    expect(venture(spend, { C1: 1.7 })).toEqual([
      ['Taxes', 594, '1.65% here'],
      ['Other taxes', 288, '3.4% vs. 1% on Amex Blue Cash Everyday'],
    ])
  })

  test('the best two cards name them apart', () => {
    const report = reportOn('amex-blue-cash-everyday', [
      ['taxes', 1000],
      ['property tax', 1000],
      ['groceries', 600],
    ])
    expect(bestText(catalog, report, report.best)).toContain(
      'for taxes and other taxes',
    )
  })

  // $1,000 a month at 2%, then $300 a month of groceries at 2%.
  test.each([
    'property tax',
    'state tax',
    'other taxes',
    'franchise tax board',
  ])('a shared link counts %s as the sender does', (what) => {
    const { lines: sent } = inOrder([
      [what, 1000],
      ['groceries', 300],
    ])
    const card = input('citi-double-cash')
    const opened = decodeReport(
      catalog,
      encodeReport(catalog, { input: card, lines: sent }),
    )
    if (!opened.ok) throw new Error(opened.message)
    expect(opened.link.lines).toEqual(sent)
    const net = (l: typeof sent) =>
      walletReport(catalog, card, START, { lines: l, typical: false }, 'test')
        .net
    expect(net(sent)).toBe(312)
    expect(net(opened.link.lines ?? [])).toBe(312)
  })

  test.each([
    ['1000cqjo5', [['Taxes', 1000]], 30],
    ['1000oqjo5', [['Other taxes', 1000]], 240],
    ['1000cqjo5,3000cqjo5', [['Taxes', 4000]], 120],
  ])('a link saved earlier still opens: %s', (saved, shown, rewards) => {
    const opened = decodeReport(catalog, `w=1/5meq///${saved}`)
    if (!opened.ok) throw new Error(opened.message)
    const { lines: read } = opened.link
    expect(read?.map((l) => [l.label, l.monthly])).toEqual(shown)
    expect(
      simulateWallet(catalog, walletOf('citi-double-cash'), read ?? [], START, [
        'citi-double-cash',
      ]).rewards,
    ).toBe(rewards)
  })
})

describe('what the words say', () => {
  test('keep or replace says how taxes are counted, only with taxes', () => {
    const said = (spend: Record<string, number>) => {
      const id = 'capital-one-venture'
      const wallet = walletOf(id, 'amex-blue-cash-everyday')
      const k = keepOrReplace(catalog, wallet, id, START, spending(spend))
      if (!k) throw new Error('no answer')
      return keepOrReplaceAssumes(catalog, k).join(' ')
    }
    expect(said({ taxes: 2000, dining: 300 })).toContain(NOTE)
    expect(said({ 'property tax': 2000 })).toContain(
      'Tax offices may charge a fee to pay by card',
    )
    expect(said({ dining: 300 })).not.toMatch(/tax/i)
  })

  test('the flat rate is after the fee when all the spending is federal taxes', () => {
    const report = (s: Record<string, number>) =>
      walletReport(
        catalog,
        input('amex-blue-cash-everyday'),
        START,
        spending(s),
        'test',
      )
    const only = report({ taxes: 1000 })
    expect(flatText(catalog, only)).toContain(
      'the best no-fee card with one rate for everything (0.25% after the IRS fee; ',
    )
    expect(flatNote(only)).toContain('(0.25% after the IRS fee; ')
    expect(flatNote(report({ taxes: 1000, dining: 100 }))).toContain('(2%; ')
    expect(flatNote(report({ 'property tax': 1000 }))).toContain('(2%; ')
  })
})
