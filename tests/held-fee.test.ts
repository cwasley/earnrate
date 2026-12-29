import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  feeCheckBasis,
  feeCheckView,
  type FeeCheckLevelId,
} from '../src/engine/fee-check.ts'
import { VALUATION_PROFILES } from '../src/engine/profiles.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import {
  SPENDING_RANGES,
  spendingAmounts,
  type SpendingRangeId,
} from '../src/engine/spending-range.ts'
import { reportWallet } from '../src/engine/wallet-report.ts'
import type { Card } from '../src/schema/card.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import { heldFeeData } from '../scripts/pages/fee-worth.ts'
import { normalizeWallet } from '../site/app/saved-wallet.ts'
import { heldFee, type SavedHere } from '../site/cards/held-fee.ts'
import { walletReportInput } from '../site/rate/own-report.ts'

const TODAY = '2026-12-24'
const ASPIRE = 'amex-hilton-honors-aspire'
const catalog = await loadCatalog()
const feeCards = catalog.cards.flatMap((card) => {
  const data = heldFeeData(catalog, card, TODAY)
  // As the page hands it over.
  return data === null
    ? []
    : [{ card, data: JSON.parse(JSON.stringify(data)) as typeof data }]
})
const goldOf = () => {
  const found = feeCards.find((x) => x.card.id === 'amex-gold')
  if (found === undefined) throw new Error('amex-gold')
  return found
}

const idsOf = (card: Card) => [
  ...card.credits.map((c) => c.id),
  ...card.free_nights.map((n) => n.id),
]
const nightsAt = (card: Card, dollars: number) =>
  Object.fromEntries(card.free_nights.map((n) => [n.id, dollars]))
const HEAVY = { ...VALUATION_PROFILES['points-heavy'] }

type Held = Record<string, unknown>
const wallets: [string, (card: Card) => { held: Held; rest?: object }][] = [
  ['nothing marked', () => ({ held: {} })],
  ['every credit used', (c) => ({ held: { enrolled: idsOf(c) } })],
  ['every credit skipped', (c) => ({ held: { skipped_credits: idsOf(c) } })],
  [
    'the first used, the rest skipped',
    (c) => ({
      held: {
        enrolled: idsOf(c).slice(0, 1),
        skipped_credits: idsOf(c).slice(1),
      },
    }),
  ],
  [
    'enrolled in all but skipping the first, the rest unanswered',
    (c) => ({
      held: {
        enrolled: idsOf(c).slice(0, 2),
        skipped_credits: idsOf(c).slice(0, 1),
      },
    }),
  ],
  [
    'credits already paid out, none marked',
    (c) => ({
      held: {
        credit_usage: Object.fromEntries(
          c.credits.map((x) => [x.id, { period: '2026', used: 5 }]),
        ),
      },
    }),
  ],
  [
    'other cards, memberships and transferred points',
    (c) => ({
      held: { enrolled: idsOf(c).slice(0, 1) },
      rest: {
        valuations: HEAVY,
        memberships: catalog.memberships.map((m) => m.id),
      },
    }),
  ],
  [
    "every credit used, a free night at the person's own value",
    (c) => ({ held: { enrolled: idsOf(c), night_values: nightsAt(c, 600) } }),
  ],
  [
    'a free night given a value and never marked, as older wallets have it',
    (c) => ({ held: { night_values: nightsAt(c, 425.5) } }),
  ],
  [
    "a free night with a value, then marked as one they don't use",
    (c) => ({
      held: {
        skipped_credits: c.free_nights.map((n) => n.id),
        night_values: nightsAt(c, 600),
      },
    }),
  ],
  [
    'a free night worth less than its points, with transferred points',
    (c) => ({
      held: { enrolled: idsOf(c), night_values: nightsAt(c, 40) },
      rest: { valuations: HEAVY },
    }),
  ],
]

const walletOf = (card: Card, { held, rest }: { held: Held; rest?: object }) =>
  WalletSchema.parse({
    ...rest,
    cards: [
      { id: card.id, ...held },
      ...(rest === undefined || card.id === 'wells-fargo-active-cash'
        ? []
        : [{ id: 'wells-fargo-active-cash' }]),
    ],
  })

const spendingFor = (range: SpendingRangeId | null) =>
  range === null
    ? { lines: typicalSpendLines(catalog), typical: true }
    : {
        lines: spendingAmounts(catalog, { range }).middle.lines,
        typical: false,
      }

// /rate's own section for the card, as its worker works it out.
function rateBasis(card: Card, wallet: Wallet, range: SpendingRangeId | null) {
  const spending = spendingFor(range)
  const { wallet: read } = reportWallet(
    catalog,
    walletReportInput(catalog, wallet, TODAY),
    TODAY,
    spending,
  )
  const basis = feeCheckBasis(catalog, card, TODAY, { wallet: read, spending })
  if (basis === null) throw new Error(card.id)
  return basis
}

const saved = (wallet: unknown, more: Partial<SavedHere> = {}): SavedHere => ({
  wallet,
  rows: null,
  range: null,
  ...more,
})

describe("a held card's fee section on its own page", () => {
  test('there is one for every card with a fee', () => {
    expect(feeCards.length).toBeGreaterThan(60)
  })

  test.each(wallets)(
    'says what /rate and the engine say: %s',
    (_name, walletFor) => {
      const wrong: string[] = []
      for (const { card, data } of feeCards) {
        const wallet = walletOf(card, walletFor(card))
        for (const range of [null, '500-to-1000', 'over-4000'] as const) {
          const mine = heldFee(data, saved(wallet, { range }), TODAY)
          if (mine.kind !== 'year') {
            wrong.push(`${card.id}: ${mine.kind}`)
            continue
          }
          const spending = spendingFor(range)
          const engine = feeCheckBasis(catalog, card, TODAY, {
            wallet,
            spending,
          })
          const rate = rateBasis(card, wallet, range)
          const levels: (FeeCheckLevelId | undefined)[] =
            range === null || rate.tap.kind === 'brand'
              ? rate.levels.map((l) => l.id)
              : [undefined]
          for (const level of levels) {
            const at = { level, against: 'baseline' as const }
            const said = (b: typeof rate | null) => {
              if (b === null) throw new Error(card.id)
              const v = feeCheckView(b, at)
              return JSON.stringify([
                v.kind,
                v.headline,
                v.result,
                v.covered,
                v.fee,
                v.parts,
                v.potential,
                v.ifMarkedLine,
                v.breakEven,
                v.credits,
                v.rows,
                // A tapped amount has no Less and More on the page to explain.
                level === undefined ? [] : v.counted,
              ])
            }
            const page = said(mine.basis)
            const where = `${card.id} ${range ?? 'typical'} ${level ?? ''}`
            if (page !== said(rate)) wrong.push(`${where}: not /rate's`)
            if (page !== said(engine)) wrong.push(`${where}: not the engine's`)
          }
        }
      }
      expect(wrong).toEqual([])
    },
    120_000,
  )

  test('an Amex Gold with nothing marked, two used and all used', () => {
    const { card, data } = goldOf()
    const result = (enrolled: string[]) => {
      const fee = heldFee(
        data,
        saved({ cards: [{ id: card.id, enrolled }] }),
        TODAY,
      )
      if (fee.kind !== 'year') throw new Error(fee.kind)
      const v = feeCheckView(fee.basis)
      return [v.result, v.ifMarkedLine]
    }
    expect(result([])).toEqual([
      '$116 short',
      'Counting its $424 in credits, it would be $308 ahead.',
    ])
    expect(result(idsOf(card))).toEqual(['$308 ahead', null])
  })

  test("a Hilton Aspire's free night at $600 counts on both pages", () => {
    const found = feeCards.find((x) => x.card.id === ASPIRE)
    if (found === undefined) throw new Error(ASPIRE)
    const { card, data } = found
    const results = (held: Held) => {
      const wallet = walletOf(card, { held })
      const mine = heldFee(data, saved(wallet), TODAY)
      if (mine.kind !== 'year') throw new Error(mine.kind)
      const engine = feeCheckBasis(catalog, card, TODAY, { wallet })
      if (engine === null) throw new Error(ASPIRE)
      return [mine.basis, rateBasis(card, wallet, null), engine].map(
        (b) => feeCheckView(b).result,
      )
    }
    const all = { enrolled: ['anniversary-night'] }
    expect(results(all)).toEqual(['$484 short', '$484 short', '$484 short'])
    expect(
      results({ ...all, night_values: { 'anniversary-night': 600 } }),
    ).toEqual(['$116 ahead', '$116 ahead', '$116 ahead'])
  })

  test("a free night's value that can't be read is left out, as /rate leaves it", () => {
    const found = feeCards.find((x) => x.card.id === ASPIRE)
    if (found === undefined) throw new Error(ASPIRE)
    for (const dollars of ['600', null, 0, -5]) {
      const raw = {
        cards: [{ id: ASPIRE, night_values: { 'anniversary-night': dollars } }],
      }
      const mine = heldFee(found.data, saved(raw), TODAY)
      const read = normalizeWallet(raw)
      if (mine.kind !== 'year' || read === null) throw new Error(ASPIRE)
      expect(feeCheckView(mine.basis).credits).toEqual(
        feeCheckView(rateBasis(found.card, read, null)).credits,
      )
    }
  })

  test("amounts by category, or a point value of the person's own, go to /rate for the figure", () => {
    const { card, data } = goldOf()
    const wallet = { cards: [{ id: card.id }] }
    const rows = [{ what: 'Groceries', monthly: 640 }]
    expect(heldFee(data, saved(wallet, { rows }), TODAY)).toEqual({
      kind: 'amounts',
    })
    const valued = (value: unknown) =>
      heldFee(data, saved({ ...wallet, valuations: { MR: value } }), TODAY).kind
    expect(valued(1.3)).toBe('values')
    expect(valued({ value: 1.3 })).toBe('values')
    expect(valued({ redemption: 'x' })).toBe('values')
    expect(valued(HEAVY.MR)).toBe('year')
    expect(valued({ value: HEAVY.MR })).toBe('year')
  })

  test('the smallest and the largest amount tapped are both on the page', () => {
    const { card, data } = goldOf()
    for (const { id, name } of SPENDING_RANGES) {
      const fee = heldFee(
        data,
        saved({ cards: [{ id: card.id }] }, { range: id }),
        TODAY,
      )
      expect(fee).toMatchObject({ kind: 'year', note: `${name} a month` })
    }
  })
})
