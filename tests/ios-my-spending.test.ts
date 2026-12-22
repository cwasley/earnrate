import { novemberHistory } from './ios-app-text-helpers.ts'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { TYPICAL_MONTHLY_SPEND } from '../src/engine/simulate.ts'
import {
  bestSetups,
  cardFeeCheck,
  compareCards,
  feeCheckView,
  mySpending,
  preview,
  applyLogged,
  spendingBasis,
  nextCard,
  useCatalog,
  walletHome,
  walletSettings,
  walletWorth,
} from '../ios/engine/entry.ts'

const today = '2026-11-19'
const wallet = {
  cards: [
    { id: 'amex-gold' },
    { id: 'chase-sapphire-preferred' },
    { id: 'citi-double-cash' },
  ],
}
const TYPICAL_TOTAL = TYPICAL_MONTHLY_SPEND.reduce((s, t) => s + t.monthly, 0)
const groceries = { Groceries: 3000 }
const allZero = Object.fromEntries(
  TYPICAL_MONTHLY_SPEND.map((t) => [t.what, 0]),
)
const asTypical = Object.fromEntries(
  TYPICAL_MONTHLY_SPEND.map((t) => [t.what, t.monthly]),
)

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

describe('My spending', () => {
  test('no amounts, typical amounts and all at $0 answer as the app does today', () => {
    const screens = (spending?: unknown) => ({
      worth: walletWorth({ wallet, today, spending }),
      next: nextCard({ wallet, today, spending }),
      fee: cardFeeCheck({ id: 'amex-gold', wallet, today, spending }),
      compare: compareCards({
        a: 'amex-gold',
        b: 'citi-double-cash',
        today,
        spending,
      }),
      home: walletHome({ wallet, today, spending }),
    })
    const before = screens()
    expect(before.next.about).toBe('2-year value · typical spending')
    for (const given of [{}, asTypical, allZero, { Groceries: -5 }, 'x'])
      expect(screens(given)).toEqual(before)
  })

  test('a changed row turns every yearly figure to the person’s spending, and says so', () => {
    const spending = groceries
    const total = TYPICAL_TOTAL - 500 + 3000
    const mo = `$${total.toLocaleString('en-US')}`
    const worth = walletWorth({ wallet, today, spending })
    expect(worth?.assumes[0]).toBe(`On your spending, ${mo} a month.`)
    const next = nextCard({ wallet, today, spending })
    expect(next.about).toBe(`2-year value · your ${mo}/mo`)
    expect(next.basis).toMatch(/^On your spending, /)
    expect(next.tools[0]?.hint).toMatch(/your spending/)
    const fee = cardFeeCheck({ id: 'amex-gold', today, spending })
    expect(fee.view?.tap?.options.map((l) => l.name)).toEqual([
      'Less',
      'Yours',
      'More',
    ])
    expect(fee.view?.tap?.hint).toMatch(/^About \$[\d,]+ a month on /)
    expect(fee.view?.counted).toContainEqual(
      expect.stringMatching(/^The spending is yours, /),
    )
    expect(fee.view?.sentence).toMatch(/^On your spending /)
    const { tap, ...view } = fee.view ?? {}
    expect(JSON.stringify([view, tap?.options.map((l) => l.name)])).not.toMatch(
      /typical/i,
    )
    const typicalFee = cardFeeCheck({ id: 'amex-gold', today })
    expect(fee.basis?.levels).not.toEqual(typicalFee.basis?.levels)
    const held = cardFeeCheck({ id: 'amex-gold', wallet, today, spending })
    expect(held.basis?.held).toBe(true)
    expect(held.basis?.counted.cards).toContainEqual(
      expect.stringMatching(/^The spending is yours, about /),
    )
    const heldTypical = cardFeeCheck({ id: 'amex-gold', wallet, today })
    expect(held.basis?.levels).not.toEqual(heldTypical.basis?.levels)
    const compare = compareCards({
      a: 'amex-gold',
      b: 'citi-double-cash',
      today,
      spending,
    })
    expect(compare.year.title).toBe('Your year')
    expect(compare.verdict).toMatch(/^For you, /)
    expect(compare.basis).toMatch(/^On your spending, /)
    const typical = nextCard({ wallet, today })
    expect(next.rows.map((r) => r.total)).not.toEqual(
      typical.rows.map((r) => r.total),
    )
  })

  test('on your spending both comparisons show Yours, and the rows add up to what covers the fee', () => {
    for (const spending of [groceries, { Dining: 900, Flights: 0 }]) {
      const { basis } = cardFeeCheck({
        id: 'amex-gold',
        wallet,
        today,
        spending,
      })
      if (basis === null) throw new Error('no fee section')
      for (const { id: level } of basis.levels)
        for (const against of ['baseline', 'cards'] as const) {
          const view = feeCheckView({ basis, level, picked: [], against })
          expect(view.against?.selected).toBe(against)
          if (view.tap) {
            expect(view.tap.options.map((l) => l.name)).toEqual([
              'Less',
              'Yours',
              'More',
            ])
            expect(view.tap.selected).toBe(level)
          }
          const sum = view.rows.items.reduce(
            (s, r) =>
              s +
              (r.value.startsWith('Costs') ? -1 : 1) *
                Number(r.value.replace(/[^\d]/g, '')),
            0,
          )
          expect(sum, `${level} ${against}`).toBe(view.covered)
        }
    }
  })

  test('Best setups says whose spending its figures are on', () => {
    expect(bestSetups({ today }).about).toBe(
      `A year · about $${TYPICAL_TOTAL.toLocaleString('en-US')}/mo typical`,
    )
    const own = bestSetups({ today, spending: { Groceries: 0 } })
    expect(own.about).toBe(
      `A year · your $${(TYPICAL_TOTAL - 500).toLocaleString('en-US')}/mo`,
    )
    expect(own.basis).toMatch(/^On your spending, /)
  })

  test('the screen lists the typical month with taps to change each row', () => {
    const s = mySpending({})
    expect(s.rows).toHaveLength(TYPICAL_MONTHLY_SPEND.length)
    expect(s.tag).toBe('Typical')
    expect(s.total).toBe(`$${TYPICAL_TOTAL.toLocaleString('en-US')}`)
    expect(s.reset).toBeNull()
    const [first] = s.rows
    expect(first).toMatchObject({
      key: 'Groceries',
      label: 'Supermarkets',
      value: '$500',
      monthly: 500,
      typical: 500,
      changed: false,
      up: 550,
      down: 450,
    })
    expect(first?.choices.map((c) => c.value)).toEqual([
      0, 250, 500, 750, 1000, 1500, 2000,
    ])
    expect(first?.choices.find((c) => c.on)?.value).toBe(500)
    for (const row of s.rows) {
      expect(row.label).not.toMatch(/\(/)
      expect(row.choices.every((c) => c.value >= 0)).toBe(true)
    }
  })

  test('changed rows are marked, and Back to typical shows', () => {
    const s = mySpending({ spending: { Groceries: 0, Dining: 400 } })
    expect(s.tag).toBe('Yours')
    expect(s.total).toBe(
      `$${(TYPICAL_TOTAL - 500 + 150).toLocaleString('en-US')}`,
    )
    expect(s.reset).toBe('Back to typical')
    const [groceryRow, dining] = s.rows
    expect(groceryRow).toMatchObject({ changed: true, value: '$0', down: null })
    expect(dining).toMatchObject({ changed: true, monthly: 400 })
    expect(s.rows.filter((r) => r.changed)).toHaveLength(2)
  })

  test('the last row with spending can’t go to $0', () => {
    const only = { ...allZero, Dining: 100 }
    const s = mySpending({ spending: only })
    const dining = s.rows.find((r) => r.key === 'Dining')
    expect(dining?.down).toBe(75)
    expect(
      mySpending({ spending: { ...allZero, Dining: 25 } }).rows.find(
        (r) => r.key === 'Dining',
      )?.down,
    ).toBeNull()
    expect(dining?.choices.some((c) => c.value === 0)).toBe(false)
  })

  test('the settings row says typical or the monthly total', () => {
    expect(walletSettings({}).spending).toEqual({
      title: 'My spending',
      value: 'Typical',
    })
    expect(walletSettings({ spending: groceries }).spending.value).toBe(
      `$${(TYPICAL_TOTAL + 2500).toLocaleString('en-US')}/mo`,
    )
  })
})

const logged = { ...novemberHistory, wallet }

test('reviews 38 November purchases and applies just the selected editor rows', () => {
  const review = preview(logged)
  expect(review).toMatchObject({
    before: 1990,
    after: 2190,
    bulk: true,
    heading: '3 suggestions',
    withAll: '$2,190/mo with all 3',
    showAll: null,
  })
  expect(review.copy.useAll).toBe("Use what I've logged")
  expect(review.first.map((r) => r.amount)).toEqual([650, 325, 125])
  const request = {
    ...logged,
    selected: ['Groceries'],
    revision: review.revision,
  }
  const applied = applyLogged(request)
  expect(applied.overrides).toEqual({ Groceries: 650 })
  expect(applied.evidence.Groceries?.months[0]?.count).toBe(20)
  expect(
    spendingBasis({
      ...logged,
      spending: applied.overrides,
      evidence: applied.evidence,
      keys: ['Groceries'],
    }).lines.join(' '),
  ).toContain('Nov 2026')
  expect(applyLogged({ ...request, spending: { Groceries: 0 } }).status).toBe(
    'review',
  )
  const edited = { ...logged, spending: { Groceries: 0 } }
  const conflict = {
    ...edited,
    selected: ['Groceries'],
    revision: preview(edited).revision,
  }
  expect(applyLogged(conflict)).toMatchObject({
    status: 'conflict',
    changes: ['Supermarkets: $0 to $650'],
  })
  expect(applyLogged(conflict).choices.map((c) => c.text)).toEqual([
    'Replace · $2,140/mo',
    'Cancel · $1,490/mo',
  ])
  expect(applyLogged({ ...conflict, policy: 'replace' }).overrides).toEqual({
    Groceries: 650,
  })
  expect(preview({ ...logged, wallet: { cards: [] } }).all).toEqual([])
})

test('expanded bulk review preserves edits and explains only effective rows', () => {
  const gas = logged.totals.monthly.find((r) => r.kind === 'gas')
  const day = logged.totals.daily[0]
  if (!gas || !day) throw Error('Missing November fixture')
  const totals = {
    ...logged.totals,
    coverageStart: '2026-09-01',
    monthly: [
      ...logged.totals.monthly,
      { ...gas, kind: 'streaming', month: '2026-10', spentCents: 8100 },
    ],
    daily: [
      ...logged.totals.daily,
      {
        ...day,
        day: '2026-10-14',
        count: 5,
        unavailable: 5,
      },
    ],
  }
  const request = { ...logged, totals, spending: { Groceries: 0, Dining: 325 } }
  const fresh = preview({ ...logged, totals })
  const all = {
    ...logged,
    totals,
    selected: fresh.all.map((r) => r.key),
    revision: fresh.revision,
  }
  expect(fresh.first).toHaveLength(3)
  expect(fresh.showAll).toBe(`Show all ${String(fresh.all.length)}`)
  expect(applyLogged(all).status).toBe('review')
  const result = applyLogged({ ...all, expanded: true })
  const basis = spendingBasis({
    ...all,
    spending: result.overrides,
    evidence: result.evidence,
  })
  expect(basis.lines.join(' ')).toMatch(/Oct 2026/)
  expect(basis.lines.join(' ')).toMatch(/Rounded from/)
  const review = preview(request)
  const selected = {
    ...request,
    revision: review.revision,
    selected: review.all.map((r) => r.key),
    expanded: true,
  }
  expect(applyLogged(selected).choices.map((c) => c.policy)).toEqual([
    'keep',
    'replace',
    'cancel',
  ])
  const kept = applyLogged({ ...selected, policy: 'keep' })
  expect(kept.overrides).toMatchObject({ Groceries: 0, Dining: 325, Gas: 125 })
  expect(kept.evidence.Groceries).toBeUndefined()
  const missing = spendingBasis({
    ...logged,
    totals: null,
    spending: kept.overrides,
    evidence: kept.evidence,
    keys: ['Groceries', 'Gas'],
  })
  expect(missing.lines).toHaveLength(2)
  expect(missing.lines.join(' ')).toMatch(/Excluded/)
  expect(missing.lines.join(' ')).toMatch(/edited/)
  expect(spendingBasis({ ...logged, spending: allZero }).lines).toEqual([
    `All ${String(TYPICAL_MONTHLY_SPEND.length)} amounts are typical.`,
  ])
  expect(
    spendingBasis({ ...logged, spending: { Groceries: 0 } }).lines,
  ).toEqual([
    'Supermarkets · $0 a month. Excluded from this estimate.',
    `The other ${String(TYPICAL_MONTHLY_SPEND.length - 1)} amounts are typical.`,
  ])
  expect(preview({ ...logged, totals: null, copyOn: false })).toMatchObject({
    bulk: false,
    withAll: null,
    all: [],
    privacy: 'Your log and saved amounts stay on this iPhone.',
  })
})

test('restored typical overrides require review while absent amounts can be applied', () => {
  for (const [spending, status] of [
    [{ Groceries: 500 }, 'conflict'],
    [{}, 'applied'],
  ] as const) {
    const request = { ...logged, spending }
    expect(
      applyLogged({
        ...request,
        revision: preview(request).revision,
        selected: ['Groceries'],
      }).status,
    ).toBe(status)
  }
})

test('the disclosure separates partial tracking from an empty tracked month', () => {
  const request = {
    ...logged,
    totals: { ...logged.totals, coverageStart: '2026-09-12' },
  }
  const applied = applyLogged({
    ...request,
    revision: preview(request).revision,
    selected: ['Gas'],
  })
  const gas = spendingBasis({
    ...request,
    spending: applied.overrides,
    evidence: applied.evidence,
    keys: ['Gas'],
  }).lines.join(' ')
  expect(gas).toContain('Tracking was incomplete for Sep 2026.')
  expect(gas).toContain('No qualifying purchases for this row in Oct 2026.')
})

test('fresh and partial tracking explain when a complete month can be used', () => {
  const totals = {
    ...logged.totals,
    coverageStart: null,
    monthly: [],
    daily: [],
  }
  expect(spendingBasis({ ...logged, totals })).toMatchObject({
    expanded: false,
    history: 'Suggestions need a full calendar month of tracking.',
  })
  const partial = { ...totals, coverageStart: '2026-12-12' }
  expect(spendingBasis({ ...logged, totals: partial }).history).toContain(
    'Jan 2027 can first be used in Feb 2027.',
  )
})
