import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
} from '../src/engine/offer-worth.ts'
import { compareOffers, historyOf } from '../src/engine/offers.ts'
import {
  simulateAdditions,
  TYPICAL_MONTHLY_SPEND,
} from '../src/engine/simulate.ts'
import {
  SPENDING_RANGES,
  spendingAmounts,
  type SpendingRangeId,
} from '../src/engine/spending-range.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import type { Spending } from '../src/engine/renewal.ts'
import { NEW_PERSONAL_CARDS, steps, type Job } from '../site/app/find/steps.ts'
import {
  loadRange,
  loadSpendingBasis,
  RANGE_KEY,
  rangeRows,
  savedRange,
  saveRange,
  type SpendingBasis,
} from '../site/app/spending-range.ts'
import { saveSpendingRows, SPENDING_KEY } from '../site/app/spending-rows.ts'

// Next card on earnrate.dev against the engine, and where its one tap for
// monthly spending is kept.

const TODAY = '2026-12-23'
const catalog = await loadCatalog()
// These read the card data the site's build makes, so only at run time.
vi.mock('virtual:catalog', async () => ({
  catalog: await loadCatalog(),
  dataVersion: 'test',
}))
type Settings = Record<string, unknown> & { issuer: string | null }
const { jobFor } = await vi.importActual<{
  jobFor: (
    basis: SpendingBasis,
    settings: Settings,
    saved: Wallet,
    today: string,
    add: boolean,
    startingOut?: boolean,
  ) => Job
}>('../site/app/find/run.ts')
const { DEFAULT_SETTINGS } = await vi.importActual<{
  DEFAULT_SETTINGS: Settings
}>('../site/app/settings.ts')
const { savedSpending } = await vi.importActual<{
  savedSpending: () => Spending
}>('../site/app/saved-spending.ts')

const typicalRows = () => TYPICAL_MONTHLY_SPEND.map((t) => ({ ...t }))
const ranges: (SpendingRangeId | null)[] = [
  null,
  ...SPENDING_RANGES.map((r) => r.id),
]
const wallet = (ids: string[], more: object = {}) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })), ...more })
const PAIR = wallet(['capital-one-quicksilver', 'discover-it-cash-back'])
const FREEDOM = wallet(['chase-freedom-unlimited', 'citi-double-cash'], {
  past_cards: [{ id: 'chase-freedom-flex', bonus_received: '2026-03' }],
})
const NONE = wallet([])

function answer(
  basis: SpendingBasis,
  saved: Wallet,
  startingOut = false,
  settings = DEFAULT_SETTINGS,
) {
  const job = jobFor(basis, settings, saved, TODAY, true, startingOut)
  const part = steps(catalog, job)[0]?.()
  if (part?.part !== 'answer' || part.additions === null)
    throw new Error('no answer')
  return part.additions
}

let store: Map<string, string>
beforeEach(() => {
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('where the tapped amount is kept', () => {
  test('in an entry of its own, that only a range can fill', () => {
    saveRange('500-to-1000')
    expect([...store.keys()]).toEqual([RANGE_KEY])
    expect(loadRange()).toBe('500-to-1000')
    for (const raw of [null, 'x', '"lots"', '3', '{"id":"under-500"}'])
      expect(savedRange(raw)).toBeNull()
    saveRange(null)
    expect(store.size).toBe(0)
  })

  test("amounts by category win over it, and stay the person's to the dollar", () => {
    const own = [
      { what: 'Groceries', monthly: 640 },
      { what: 'Everything else', monthly: 311 },
    ]
    saveSpendingRows(own)
    const before = savedSpending()
    saveRange('over-4000')
    expect(loadSpendingBasis()).toEqual({ rows: own, range: null })
    expect(savedSpending()).toEqual(before)
    expect(JSON.parse(store.get(SPENDING_KEY) ?? '')).toEqual(own)
  })

  test("the rest of the site counts a range's middle amount, or typical spending with none", () => {
    expect(savedSpending().typical).toBe(true)
    saveRange('1000-to-2000')
    const total = savedSpending().lines.reduce((t, l) => t + l.monthly, 0)
    expect(total).toBeCloseTo(1500)
  })

  test.each(SPENDING_RANGES)(
    '$name opens by category in whole dollars that add up',
    ({ id, middle }) => {
      const rows = rangeRows(id)
      expect(rows.map((r) => r.what)).toEqual(
        TYPICAL_MONTHLY_SPEND.map((t) => t.what),
      )
      for (const r of rows) {
        expect(Number.isInteger(r.monthly)).toBe(true)
        expect(r.monthly).toBeGreaterThan(0)
      }
      expect(rows.reduce((t, r) => t + r.monthly, 0)).toBe(middle)
    },
  )
})

describe("Next card's numbers are the engine's", () => {
  test.each([
    ['two cards', PAIR],
    ['cards whose bank refuses others', FREEDOM],
    ['no cards', NONE],
  ])('with %s, at every range and with none', (_name, saved) => {
    for (const range of ranges) {
      const { worth } = answer({ rows: typicalRows(), range }, saved)
      const spending = spendingAmounts(catalog, { range })
      const history = saved.cards.length > 0 ? null : historyOf(saved)
      const engine = worthOffers(
        catalog,
        saved,
        NEW_PERSONAL_CARDS,
        TODAY,
        spending,
        { history },
      )
      expect(worth).toEqual(engine)
      // The same number the card's own page gives.
      for (const o of [
        ...worth.keep.slice(0, 2),
        ...worth.bonus.slice(0, 2),
        ...worth.unlikely.slice(0, 1),
      ]) {
        const basis = cardWorthBasis(
          catalog,
          saved,
          o.cardId,
          TODAY,
          spending,
          { history },
        )
        if (basis === null) throw new Error(o.cardId)
        expect(cardWorthView(basis).twoYears, o.cardId).toBe(
          Math.round(o.plan.twoYears),
        )
      }
    }
  })

  test("a visitor's own amounts, and typical ones when they skip the tap, keep the amounts they had", () => {
    const own = [
      { what: 'Groceries', monthly: 900 },
      { what: 'Dining', monthly: 700 },
      { what: 'Everything else', monthly: 1900 },
    ]
    for (const rows of [own, typicalRows()]) {
      const spending = spendingAmounts(
        catalog,
        rows === own
          ? { lines: linesOf({ rows, range: null }) }
          : { range: null },
      )
      const before = compareOffers(catalog, PAIR, NEW_PERSONAL_CARDS, TODAY, {
        lines: spending.middle.lines,
        typical: rows !== own,
      })
      const { worth, whatIf } = answer({ rows, range: null }, PAIR)
      expect(whatIf).toEqual(
        simulateAdditions(catalog, PAIR, spending.middle.lines, {
          filters: ALL_PERSONAL_CARDS,
          memberships: [],
          valuations: {},
          start: TODAY,
        }),
      )
      let same = 0
      for (const o of [...worth.keep, ...worth.bonus, ...worth.leftOut]) {
        const was = before.offers.find((x) => x.cardId === o.cardId)
        // The engine's four changes: windows in days, bonuses the bank
        // likely won't give, one that needs exactly the $2,000 a month
        // typical spending is named as, and activations that have closed.
        const exact = rows !== own && was?.spend === 2000 * (was?.months ?? 0)
        if (was?.days != null || was?.ineligible != null || exact) continue
        if (o.cardId === 'chase-freedom-flex') continue
        expect(o.plan.twoYears, o.cardId).toBe(was?.plan?.twoYears)
        same++
      }
      expect(same).toBeGreaterThan(40)
    }
  })

  test('with no cards, the amounts are next to a no-fee card until they say they have none', () => {
    const basis = { rows: typicalRows(), range: null }
    const beside = answer(basis, NONE)
    const alone = answer(basis, NONE, true)
    expect(beside.whatIf).toBeNull()
    expect(beside.worth.against.kind).toBe('baseline')
    expect(alone.worth.against.kind).toBe('nothing')
    expect(alone.worth.keep[0]?.plan.twoYears).toBeGreaterThan(
      beside.worth.keep[0]?.plan.twoYears ?? 0,
    )
    // Starting out means nothing once a card is saved.
    expect(answer(basis, PAIR, true).worth.against.kind).toBe('cards')
  })

  test('with no cards, every filter still narrows the list', () => {
    const { worth } = answer(
      { rows: typicalRows(), range: null },
      NONE,
      false,
      {
        ...DEFAULT_SETTINGS,
        issuer: 'capital-one',
        noFee: true,
      },
    )
    const shown = [...worth.keep, ...worth.bonus, ...worth.leftOut]
    expect(shown.length).toBeGreaterThan(0)
    for (const o of shown) {
      expect(o.issuer).toBe('capital-one')
      expect(o.annualFee).toBe(0)
    }
  })
})

function linesOf(basis: SpendingBasis) {
  const job = jobFor(basis, DEFAULT_SETTINGS, PAIR, TODAY, true)
  store.set(SPENDING_KEY, JSON.stringify(job.rows))
  return savedSpending().lines
}
