import { readFile } from 'node:fs/promises'
import { parseWalletText } from '../../src/data/load.ts'
import { creditChoices } from '../../src/engine/credits.ts'
import { idealHolding, type Picks } from '../../src/engine/explore.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import { typicalSpendLines } from '../../src/engine/simulate.ts'
import {
  walletScoreInput,
  type ScoreInput,
} from '../../src/engine/wallet-score.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { EXAMPLE_WALLET } from '../helpers.ts'

// The score's golden cases: the 1.5 score table's wallets, run 2026-12-08.
export const SCORE_TODAY = '2026-12-08'

export const typical = (catalog: Catalog): Spending => ({
  lines: typicalSpendLines(catalog),
  typical: true,
})

export const plain = (
  ids: string[],
  memberships: string[] = [],
): ScoreInput => ({
  cards: ids.map((id) => ({ id, picks: {} })),
  memberships,
  valuations: {},
})

const cardOf = (catalog: Catalog, id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(`no card ${id}`)
  return card
}

export const creditIds = (catalog: Catalog, id: string) =>
  creditChoices(
    catalog,
    cardOf(catalog, id),
    idealHolding(cardOf(catalog, id), SCORE_TODAY),
    SCORE_TODAY,
    {},
  ).map((c) => c.id)

// Every credit answered: those named used, the rest not used.
export function answered(
  catalog: Catalog,
  input: ScoreInput,
  used: Record<string, string[]> | 'all' | 'none',
): ScoreInput {
  return {
    ...input,
    cards: input.cards.map((c) => {
      const all = creditIds(catalog, c.id)
      const yes =
        used === 'all' ? all : used === 'none' ? [] : (used[c.id] ?? [])
      const no = all.filter((x) => !yes.includes(x))
      const { used: _u, skipped: _s, ...rest } = c
      return {
        ...rest,
        ...(yes.length > 0 ? { used: yes } : {}),
        ...(no.length > 0 ? { skipped: no } : {}),
      }
    }),
  }
}

export const withCard = (
  input: ScoreInput,
  id: string,
  change: Partial<ScoreInput['cards'][number]>,
): ScoreInput => ({
  ...input,
  cards: input.cards.map((c) => (c.id === id ? { ...c, ...change } : c)),
})

// The credits the 1.5 table counts as ordinary use.
export const ORDINARY: Record<string, string[]> = {
  'amex-gold': ['uber-cash', 'dining'],
  'amex-platinum': [
    'uber-cash',
    'digital-entertainment',
    'clear-plus',
    'airline-fee',
  ],
  'chase-sapphire-preferred': ['chase-travel-hotels'],
  'chase-sapphire-reserve': ['travel', 'doordash'],
  'amex-blue-cash-preferred': ['disney-streaming'],
  'amex-blue-cash-everyday': ['disney-streaming'],
}

export const FLEX_Q4 = [
  'q4-2026-grocery',
  'q4-2026-dining',
  'q4-2026-american-red-cross',
]
export const DISCOVER_Q4 = [
  'q4-2026-restaurants',
  'q4-2026-entertainment',
  'q4-2026-utilities',
]
export const CASH_PLUS_PICKS = {
  'five-percent': ['cell-phone', 'tv-internet-streaming'],
  'two-percent': ['gas-ev-charging'],
}

export const CHASE_TRIO = [
  'chase-sapphire-preferred',
  'chase-freedom-flex',
  'chase-freedom-unlimited',
]
export const GOLD_CSP_DC = [
  'amex-gold',
  'chase-sapphire-preferred',
  'citi-double-cash',
]
export const NO_FEE_FOUR = [
  'citi-custom-cash',
  'usbank-cash-plus',
  'amex-blue-cash-everyday',
  'wells-fargo-active-cash',
]
export const PREMIUM_TRIO = [
  'amex-platinum',
  'amex-gold',
  'chase-sapphire-reserve',
]
export const HOTEL_FIVE = [
  'amex-hilton-honors-aspire',
  'amex-marriott-bonvoy-brilliant',
  'chase-ihg-one-rewards-premier',
  'chase-sapphire-preferred',
  'chase-freedom-unlimited',
]
// population.json's one wallet at 100 with the $25 line (typical spending,
// ordinary credits, everything set up).
export const CASHBACK_NINE = [
  'citi-custom-cash',
  'usbank-cash-plus',
  'amex-blue-cash-preferred',
  'citi-double-cash',
  'chase-freedom-flex',
  'discover-it-cash-back',
  'capital-one-savor',
  'bank-of-america-customized-cash-rewards',
  'chase-prime-visa',
]

export async function exampleInput(catalog: Catalog): Promise<ScoreInput> {
  const wallet = parseWalletText(await readFile(EXAMPLE_WALLET, 'utf8'))
  return walletScoreInput(catalog, wallet, SCORE_TODAY)
}

// The wallet with the score's card to add added and set up as its row says,
// its credits unanswered.
export function withAdded(
  input: ScoreInput,
  row: { cardId: string; done: { picks: Picks; activated: string[] } },
): ScoreInput {
  return {
    ...input,
    cards: [
      ...input.cards,
      {
        id: row.cardId,
        picks: row.done.picks,
        ...(row.done.activated.length > 0
          ? { activated: row.done.activated }
          : {}),
      },
    ],
  }
}
