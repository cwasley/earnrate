import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  membersOnlyLines,
} from '../../src/engine/explore.ts'
import { isFederalTax } from '../../src/engine/federal-tax.ts'
import { afterIrsFee } from '../../src/engine/irs-fee.ts'
import { answerWording, recommend } from '../../src/engine/recommend.ts'
import { categoryTitle, pct } from '../../src/engine/text.ts'
import { whoPays } from '../../src/engine/who-pays.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const catalog = await loadCatalog()
const DATE = '2026-12-24'
const PLUS = 'amex-blue-business-plus'
const DOUBLE = 'citi-double-cash'
const UNLIMITED = 'chase-freedom-unlimited'
const RAISED = { MR: 1.1 }
const HIGHER =
  "Ranked by what's left after the IRS fee, which is higher for business cards."

type Held = string | ({ id: string } & Record<string, unknown>)
const wallet = (cards: Held[], valuations = {}) =>
  WalletSchema.parse({
    cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
    valuations,
  })
const answer = (
  typed: string,
  cards: Held[],
  amount: number | null = 1000,
  valuations = {},
) =>
  recommend(
    catalog,
    wallet(cards, valuations),
    purchase(typed, { amount, date: DATE }),
    resolvePlace(catalog, typed, null),
    { today: DATE },
  )

const federal = (typed: string) =>
  isFederalTax(resolvePlace(catalog, typed, null))

describe('a federal tax goes on the card that keeps the most after the IRS fee', () => {
  test('two cards at 2%: the one charged the lower fee', () => {
    const a = answer('federal tax', [PLUS, DOUBLE])
    expect(a.decision?.cardId).toBe(DOUBLE)
    expect(a.ranked.map((r) => r.cardId)).toEqual([DOUBLE, PLUS])
    expect(a.ranked.map((r) => r.effectiveReturnPct)).toEqual([2, 2])
    expect(a.taxNet?.headline).toBe('Nets about $2.50 after the IRS fee')
    expect(a.notes).toEqual([HIGHER])
  })

  test('a 2.2% business card falls behind a 2% personal one', () => {
    for (const amount of [1000, null]) {
      const a = answer('irs', [PLUS, DOUBLE], amount, RAISED)
      expect(a.decision?.cardId).toBe(DOUBLE)
      expect(a.ranked[1]?.effectiveReturnPct).toBeCloseTo(2.2)
      expect(a.notes).toEqual([HIGHER])
    }
  })

  test('with no amount, by percent', () => {
    const a = answer('taxes', [PLUS, DOUBLE], null)
    expect(a.decision?.cardId).toBe(DOUBLE)
    expect(a.taxNet?.headline).toBe('Nets about 0.25% after the IRS fee')
  })

  test("a payment small enough for the fee's minimum costs both the same", () => {
    const a = answer('federal tax', [PLUS, DOUBLE], 80, RAISED)
    expect(a.decision?.cardId).toBe(PLUS)
    expect(a.notes).toEqual([])
  })

  test('when every card loses money, the one that loses least leads', () => {
    const a = answer('federal tax', [PLUS, UNLIMITED])
    expect(a.decision?.cardId).toBe(UNLIMITED)
    expect(a.taxNet?.headline).toBe('Costs about $2.50 after the IRS fee')
  })

  test('the point value that would change the pick covers the higher fee', () => {
    expect(answer('federal tax', [PLUS, DOUBLE]).sensitivity).toContain(
      'are worth more than 1.57¢ to you, Amex Blue Business Plus earns more here',
    )
  })

  test('every-card answers never mix cards charged different fees', () => {
    for (const business of [false, true]) {
      const { ranked, membersOnly } = exploreCards(
        catalog,
        {
          merchant: 'federal tax',
          category: null,
          amount: 1000,
          channel: null,
          date: DATE,
        },
        {
          filters: { ...ALL_PERSONAL_CARDS, business },
          memberships: [],
          valuations: {},
        },
      )
      const kinds = [...ranked, ...membersOnly].map(
        (e) => catalog.cards.find((c) => c.id === e.cardId)?.business,
      )
      expect(new Set(kinds)).toEqual(new Set([business]))
    }
  })

  test('each side of Who pays? names its card by it', () => {
    for (const amount of [1000, null]) {
      const { rows } = whoPays(
        catalog,
        {
          purchase: purchase('federal tax', { amount, date: DATE }),
          merchant: resolvePlace(catalog, 'federal tax', null),
          travelSites: true,
        },
        [PLUS, DOUBLE],
        [PLUS, UNLIMITED],
        DATE,
      )
      expect(rows.map((r) => r.pick?.cardId)).toEqual([DOUBLE, UNLIMITED])
    }
  })
})

describe('a welcome bonus on a federal tax', () => {
  const behind = {
    id: PLUS,
    bonus: {
      opened: '2026-10-05',
      spent: 0,
      spend: 3000,
      by: '2027-01-05',
      dollars: 150,
    },
  }

  test('behind pace, the bonus card leads and the fee counts in what it gives up', () => {
    const a = answer('federal tax', [behind, DOUBLE])
    expect(a.decision?.cardId).toBe(PLUS)
    expect(a.bonus?.costHere).toBeCloseTo(11.4)
    expect(a.notes[0]).toContain(
      'After the IRS fee, using it here earns $11.40 less than Citi Double Cash, which the bonus outweighs.',
    )
    expect(answerWording(catalog, a).welcomeBonus?.lead).toContain(
      'With Citi Double Cash you’d earn $11.40 more here.',
    )
  })

  test('with no amount, both cards are given after the fee', () => {
    const a = answer('federal tax', [behind, DOUBLE], null)
    expect(a.decision?.cardId).toBe(PLUS)
    expect(a.notes[0]).toContain(
      'After the IRS fee, it costs 0.89% here and Citi Double Cash earns 0.25%.',
    )
    const said = answerWording(catalog, a).welcomeBonus?.lead
    expect(said).toContain('after the IRS fee')
    expect(said).not.toContain('earns the same')
  })

  test('on pace, a card that only ties before the fee is not the pick', () => {
    const onPace = {
      ...behind,
      bonus: { ...behind.bonus, opened: '2026-12-20', by: '2027-03-20' },
    }
    const a = answer('federal tax', [onPace, DOUBLE])
    expect(a.decision?.cardId).toBe(DOUBLE)
    expect(a.bonus).toBeNull()
  })
})

describe('any other tax ranks by what each card earns', () => {
  test.each([
    'state tax',
    'state income tax',
    'property tax',
    'city tax',
    'local taxes',
    'taxes in washington state',
    'income tax in new york city',
  ])('%s', (typed) => {
    expect(federal(typed)).toBe(false)
    const a = answer(typed, [PLUS, DOUBLE], 1000, RAISED)
    expect(a.decision?.cardId).toBe(PLUS)
    expect(a.notes).not.toContain(HIGHER)
  })

  test.each([
    'irs',
    'taxes',
    'my taxes',
    'income tax',
    'estimated taxes',
    'federal tax in new york',
    'irs payment in texas',
  ])('%s is federal', (typed) => {
    expect(federal(typed)).toBe(true)
  })
})

test('a tax office typed as a web address keeps its small letters', () => {
  for (const typed of ['irs.gov', 'irs.gov/payments', 'ftb.ca.gov'])
    expect(categoryTitle(catalog, resolvePlace(catalog, typed, null))).toBe(
      typed,
    )
  expect(categoryTitle(catalog, resolvePlace(catalog, 'irs taxes', null))).toBe(
    'IRS taxes',
  )
})

describe("a tax ranking's rows show what the IRS fee leaves", () => {
  const every = (typed: string, amount: number | null) =>
    exploreCards(
      catalog,
      { ...purchase(typed, { amount, date: DATE }), category: null },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      resolvePlace(catalog, typed, null),
    )

  test('as the line above them does, in percent and in dollars', () => {
    const r = every('irs', 2000)
    const rows = r.ranked.map((e) => afterIrsFee(catalog, r.merchant, e, 2000))
    expect(r.taxNet?.headline).toBe('Nets about $5.00 after the IRS fee')
    expect(rows[0]?.effectiveReturnPct).toBeCloseTo(0.25, 9)
    expect(rows[0]?.earned).toBe(5)
    const one = rows.find((e) => e.cardId === 'amex-gold')
    expect(one?.effectiveReturnPct).toBeCloseTo(-0.75, 9)
    expect(one?.earned).toBe(-15)
  })

  test("with no amount, by the lowest percent; a card's member rate too", () => {
    const r = every('taxes', null)
    const row = r.ranked.find(
      (e) => e.cardId === 'bank-of-america-travel-rewards',
    )
    if (!row) throw new Error('no row')
    const left = afterIrsFee(catalog, r.merchant, row, null)
    expect(left.earned).toBeNull()
    expect(left.effectiveReturnPct).toBe(-0.25)
    expect(pct(left.withMembership[0]?.effectiveReturnPct ?? NaN)).toBe('0.88%')
  })

  test('a business card by the fee it is charged', () => {
    const a = answer('irs', [PLUS])
    const [row] = a.ranked
    if (!row) throw new Error('no row')
    expect(
      afterIrsFee(catalog, a.merchant, row, 1000).effectiveReturnPct,
    ).toBeCloseTo(2 - 2.89)
  })

  test('any other purchase, and any other tax, is left as it is', () => {
    for (const typed of ['costco', 'state tax']) {
      const r = every(typed, 100)
      for (const e of r.ranked)
        expect(afterIrsFee(catalog, r.merchant, e, 100)).toBe(e)
    }
  })

  test('a card that needs a membership is said the same way', () => {
    const r = every('taxes', null)
    const line = membersOnlyLines(catalog, r.membersOnly, undefined, {
      payment: r.merchant,
      amount: null,
    }).find((l) => l.includes('cashRewards Plus'))
    expect(line).toMatch(/cashRewards Plus Credit Card nets 0\.25%/)
    expect(membersOnlyLines(catalog, r.membersOnly).join(' ')).toMatch(
      /cashRewards Plus Credit Card earns 2%/,
    )
  })
})
