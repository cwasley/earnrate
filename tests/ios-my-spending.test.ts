import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { TYPICAL_MONTHLY_SPEND } from '../src/engine/simulate.ts'
import {
  bestSetups,
  cardFeeWorth,
  compareCards,
  feeWorthView,
  mySpending,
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
const groceries = { Groceries: 1200 }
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
      fee: cardFeeWorth({ id: 'amex-gold', wallet, today, spending }),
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
    const total = TYPICAL_TOTAL - 500 + 1200
    const mo = `$${total.toLocaleString('en-US')}`
    const worth = walletWorth({ wallet, today, spending })
    expect(worth?.assumes[0]).toBe(`On your spending, ${mo} a month.`)
    const next = nextCard({ wallet, today, spending })
    expect(next.about).toBe(`2-year value · your ${mo}/mo`)
    expect(next.basis).toMatch(/^On your spending, /)
    expect(next.best.text).toMatch(/your spending/)
    const fee = cardFeeWorth({ id: 'amex-gold', today, spending })
    expect(fee.view?.spending?.levels.map((l) => l.name)).toEqual([
      'Less',
      'Yours',
      'More',
    ])
    expect(fee.view?.spending?.hint).toMatch(
      /^Yours: about \$[\d,]+ a month on /,
    )
    expect(fee.counted).toContainEqual(
      expect.stringMatching(/^Your spending is /),
    )
    const { spending: steps, ...view } = fee.view ?? {}
    expect(
      JSON.stringify([view, steps?.levels.map((l) => l.name), fee.counted]),
    ).not.toMatch(/typical/i)
    const typicalFee = cardFeeWorth({ id: 'amex-gold', today })
    expect(fee.basis?.levels).not.toEqual(typicalFee.basis?.levels)
    const held = cardFeeWorth({ id: 'amex-gold', wallet, today, spending })
    expect(held.basis?.mode).toBe('held')
    expect(held.basis?.othersCounted).toContainEqual(
      expect.stringMatching(/^The spending is yours, about /),
    )
    const heldTypical = cardFeeWorth({ id: 'amex-gold', wallet, today })
    expect(held.basis?.levels).not.toEqual(heldTypical.basis?.levels)
    expect(held.basis?.others).not.toEqual(heldTypical.basis?.others)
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

  test('on your spending both tabs of the fee section show Yours, and the rows still add up to Adds', () => {
    for (const spending of [groceries, { Dining: 900, Flights: 0 }]) {
      const { basis } = cardFeeWorth({
        id: 'amex-gold',
        wallet,
        today,
        spending,
      })
      if (basis === null) throw new Error('no fee section')
      expect(basis.yours).toBe(true)
      for (const level of ['less', 'typical', 'more'] as const) {
        const [noFee, others] = (['no-fee', 'others'] as const).map((against) =>
          feeWorthView({ basis, level, picked: [], against }),
        )
        for (const view of [noFee, others])
          if (view?.spending) {
            expect(view.spending.levels.map((l) => l.name)).toEqual([
              'Less',
              'Yours',
              'More',
            ])
            expect(view.spending.level).toBe(level)
            if (level === 'typical')
              expect(view.spending.hint).toMatch(/^Yours: about /)
          }
        const adds = others?.legend.find((x) => x.kind === 'extra')?.value
        const rows = others?.breakdown?.rows ?? []
        const sum = rows.reduce(
          (s, r) =>
            s +
            (r.value.startsWith('Costs') ? -1 : 1) *
              Number(r.value.replace(/[^\d]/g, '')),
          0,
        )
        expect(rows.length, level).toBeGreaterThan(0)
        expect(`$${String(sum)}`, level).toBe(adds)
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
      `$${(TYPICAL_TOTAL + 700).toLocaleString('en-US')}/mo`,
    )
  })
})
