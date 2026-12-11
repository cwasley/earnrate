import { expect } from 'vitest'
import { feeVerdict } from '../src/engine/fee-verdict.ts'
import { loadCatalog } from '../src/data/load.ts'
import { feeWorthAnswer, feeWorthKit } from '../src/engine/fee-worth.ts'
import {
  keepOrReplace,
  keepOrReplaceText,
} from '../src/engine/keep-or-replace.ts'
import type { Spending } from '../src/engine/renewal.ts'
import {
  resolveSpendLines,
  spendLineFor,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import {
  breakdownText,
  cardShares,
  feeCardCreditsShort,
  feeCardKeepShort,
  gapText,
  nextText,
  shareCreditsShort,
  walletReport,
  walletReportText,
} from '../src/engine/wallet-report.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { feeFigure, shareFigures } from '../site/rate/fee-figures.ts'
import {
  amountText,
  comparisonRows,
  rateHeadline,
} from '../site/rate/picture-text.ts'
import {
  EVERY_CARD,
  scan,
  sweptCards,
  unexplained,
  type Allowed,
  type Finding,
} from './no-minus-helpers.ts'

// The wallet sweeps of the no-minus-wallets*.test.ts files, split across
// files so Vitest runs them side by side.

export const TODAY = '2026-12-06'

export const ALLOWED: Allowed[] = []

export const found: Finding[] = []
const alone = (id: string) => WalletSchema.parse({ cards: [{ id }] })

export const check = (from: number) => {
  expect(unexplained(found.slice(from), ALLOWED)).toEqual([])
}

export const listed = (await loadCatalog()).cards

// A card with no annual fee can't net below zero on its own.
export const feeCards = sweptCards(listed)
  .filter((c) => (c.annual_fee ?? 0) > 0)
  .map((c) => c.id)

// Every other fee card, from the first or the second: each half of the
// report sweep runs in a file of its own.
export const feeCardsHalf = (half: 0 | 1) =>
  feeCards.filter((_, i) => i % 2 === half)

export function keepAndFeeWorth(catalog: Catalog, id: string): void {
  const from = found.length
  const card = catalog.cards.find((c) => c.id === id)
  expect(card).toBeDefined()
  if (!card) return
  const k = keepOrReplace(catalog, alone(id), id, TODAY)
  if (k !== null) {
    scan(`keep ${id}`, keepOrReplaceText(catalog, k), found)
    scan(`keep ${id}`, k, found)
  }
  const w = feeWorthKit(catalog, TODAY).feeWorth(card)
  if (w !== null) {
    const v = feeVerdict(catalog, w, TODAY)
    scan(`fee worth ${id}`, v, found)
    scan(`fee worth ${id}`, feeWorthAnswer(catalog, w, {}, v.sentence), found)
  }
  check(from)
}

export function reportAndRate(catalog: Catalog, id: string): void {
  const from = found.length
  const typical = { lines: typicalSpendLines(catalog), typical: true }
  const tiny = {
    lines: resolveSpendLines(catalog, [
      spendLineFor(catalog, 'Dining', 10),
      spendLineFor(catalog, 'Groceries', 5),
    ]),
    typical: false,
  }
  const setups: [string[], Spending][] = [
    [[], typical],
    [[], tiny],
    [['citi-double-cash'], typical],
    ...(EVERY_CARD
      ? ([
          [['citi-double-cash'], tiny],
          [['amex-gold'], tiny],
        ] as [string[], Spending][])
      : []),
  ]
  const name = (cardId: string) =>
    catalog.cards.find((c) => c.id === cardId)?.name ?? cardId
  for (const [others, spending] of setups) {
    if (others.includes(id)) continue
    const where = `${id} [${others.join(', ')}] ${spending.typical ? 'typical' : 'tiny'}`
    const r = walletReport(
      catalog,
      {
        cards: [id, ...others].map((cardId) => ({ id: cardId, picks: {} })),
        memberships: [],
        valuations: {},
      },
      TODAY,
      spending,
      '2026.12.06',
    )
    scan(`report ${where}`, walletReportText(catalog, r), found)
    scan(`/rate ${where}`, rateHeadline(r), found)
    scan(`/rate ${where}`, nextText(catalog, r.next), found)
    for (const voice of ['you', 'neutral'] as const)
      scan(
        `/rate rows ${where}`,
        comparisonRows(r, r.best, name, voice).map((row) => ({
          label: row.label,
          amount: row.value === null ? '' : amountText(row.value),
        })),
        found,
      )
    const shares = cardShares(catalog, r)
    for (const s of shares) {
      scan(`/rate share ${where}`, shareFigures(s), found)
      scan(
        `/rate share ${where}`,
        shareCreditsShort(
          s,
          r.credits.find((c) => c.cardId === s.cardId),
        ),
        found,
      )
    }
    for (const voice of ['you', 'neutral'] as const) {
      scan(`/rate ${where}`, breakdownText(catalog, r, voice), found)
      for (const g of r.gaps)
        scan(`/rate gap ${where}`, gapText(catalog, g, voice), found)
      for (const v of r.feeCards) {
        scan(`/rate fee ${where}`, feeFigure(v.net), found)
        scan(`/rate fee ${where}`, feeCardCreditsShort(v, voice), found)
        const s = shares.find((x) => x.cardId === v.cardId)
        if (s) {
          scan(
            `/rate fee ${where}`,
            feeCardKeepShort(catalog, s, v, voice),
            found,
          )
          scan(`/rate fee ${where}`, shareFigures(s, v, voice), found)
        }
      }
    }
  }
  check(from)
}

export const REPORT_TEST =
  'the wallet report and /rate, for %s alone and beside a no-fee card, at typical and tiny spending'
