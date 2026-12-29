// The report's slower parts, in the order the page gets them: the card to
// add first, since the best two cards and the gaps both use it, then the
// best two cards, the score (which reuses them), each fee card, and the gaps.
import { EPSILON } from '../../src/engine/compare.ts'
import type { Picks } from '../../src/engine/explore.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import type { Addition } from '../../src/engine/simulate.ts'
import type { Voice } from '../../src/engine/text.ts'
import {
  feeCheckBasis,
  type FeeCheckBasis,
} from '../../src/engine/fee-check.ts'
import {
  reportAdditions,
  reportBest,
  reportGaps,
  reportStart,
  reportWallet,
  type BestCards,
  type Gap,
  type ReportInput,
} from '../../src/engine/wallet-report.ts'
import {
  SCORE_RANKS,
  walletScore,
  type RaiseRow,
  type ScoreInput,
  type ScoreOptions,
  type ScratchBest,
  type WalletScore,
} from '../../src/engine/wallet-score.ts'
import {
  cardWorthBasis,
  type CardWorthBasis,
} from '../../src/engine/offer-worth.ts'
import type { SpendingAmounts } from '../../src/engine/spending-range.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import type { LinkScore } from '../report-check.ts'

export type Job = {
  input: ReportInput
  today: string
  spending: Spending
  voice: Voice
  // The wallet as the score reads it, credits not yet answered counted as
  // not used; null when the score isn't worked out (a short link that
  // stored one).
  score: ScoreInput | null
  // A card not among them to weigh against them, from a card page's "Your
  // cards" link (`#fee=<id>`); null without one.
  check?: string | null
  // What that card is weighed beside: the saved wallet Next card reads, so
  // both give the same number.
  worth?: { wallet: Wallet; spending: SpendingAmounts } | null
}

export type Part =
  | { part: 'best'; value: BestCards }
  | { part: 'score'; value: WalletScore | null }
  | { part: 'worth'; value: CardWorthBasis }
  | { part: 'fee'; cardId: string; value: FeeCheckBasis | null }
  | { part: 'next'; value: Addition | null }
  | { part: 'gaps'; value: Gap[] }
  | { part: 'done' }

export type WorkerRequest = { catalog: Catalog; job: Job }

// Raise your score's rows, answering credits first while any is open: the
// score counts them as not used until then.
export const raiseFirst = (rows: RaiseRow[]): RaiseRow[] => [
  ...rows.filter((r) => r.kind === 'credits'),
  ...rows.filter((r) => r.kind !== 'credits'),
]

// The visitor's own wallet as the score reads it (`walletScoreInput`), with
// the page's credit answers and any picks changed on the page (`edited`).
export function ownScoreInput(
  base: ScoreInput,
  input: ReportInput,
  edited: Record<string, Picks> = {},
): ScoreInput {
  return {
    ...base,
    cards: base.cards.flatMap((c) => {
      const page = input.cards.find((x) => x.id === c.id)
      if (!page) return []
      const { used: _u, skipped: _s, ...rest } = c
      return [
        {
          ...rest,
          picks: edited[c.id] ?? c.picks,
          ...(page.used && page.used.length > 0 ? { used: page.used } : {}),
          ...(page.skipped && page.skipped.length > 0
            ? { skipped: page.skipped }
            : {}),
        },
      ]
    }),
  }
}

// A shared report's wallet as the score reads it. Its link holds the picks
// the report used but no activations, so every bonus that needs one counts
// as activated, as the picks count as made.
export function sharedScoreInput(
  catalog: Catalog,
  input: ReportInput,
): ScoreInput {
  return {
    ...input,
    cards: input.cards.map((c) => {
      const activated = (catalog.cards.find((x) => x.id === c.id)?.rules ?? [])
        .filter((r) => r.requires?.activation === true)
        .map((r) => r.id)
      return activated.length > 0 ? { ...c, activated } : c
    }),
  }
}

// What a short link's page shows of the score stored with it: the score its
// maker sees, which can differ from the one `sharedScoreInput` works out
// from the link (that counts every bonus as activated and every pick as
// made), so the page, the link's preview and its maker agree.
export type StoredScore = Pick<WalletScore, 'score' | 'rank' | 'next'>

export function storedShown(scored: LinkScore): StoredScore {
  const up = SCORE_RANKS.find((r) => r.from > scored.score)
  return {
    score: scored.score,
    rank: scored.rank,
    next: up ? { rank: up.rank, points: up.from - scored.score } : null,
  }
}

// The score's yardstick from the best cards the report already worked out,
// as `scratchBest` would have it. Undefined when they can't stand in for
// it: a wallet of business cards only also ranks business cards, and the
// score's yardstick never does.
export function scratchFrom(
  catalog: Catalog,
  input: ReportInput,
  best: BestCards,
): ScratchBest | null | undefined {
  const held = input.cards.flatMap((c) => {
    const card = catalog.cards.find((x) => x.id === c.id)
    return card ? [card] : []
  })
  if (held.length > 0 && held.every((c) => c.business)) return undefined
  const { pair, single } = best
  const top =
    pair !== null && (single === null || pair.net > single.net + EPSILON)
      ? pair
      : single
  return top === null
    ? null
    : { cardIds: top.cards.map((c) => c.cardId), net: top.net }
}

function scoreOptions(
  catalog: Catalog,
  input: ReportInput,
  best: BestCards | null,
): ScoreOptions {
  if (best === null) return {}
  const scratch = scratchFrom(catalog, input, best)
  return scratch === undefined ? {} : { scratch }
}

export function steps(catalog: Catalog, job: Job): (() => Part)[] {
  const { input, today, spending, score } = job
  const ids = input.cards.map((c) => c.id)
  const asked = job.check && !ids.includes(job.check) ? job.check : null
  const fees = ids.filter(
    (id) => (catalog.cards.find((c) => c.id === id)?.annual_fee ?? 0) > 0,
  )
  let wallet: ReturnType<typeof reportWallet>['wallet'] | null = null
  let add: ReturnType<typeof reportAdditions> = { best: null, next: null }
  let best: BestCards | null = null
  const feePart = (cardId: string): Part => {
    wallet ??= reportWallet(catalog, input, today, spending).wallet
    const card = catalog.cards.find((c) => c.id === cardId)
    return {
      part: 'fee',
      cardId,
      value: card
        ? feeCheckBasis(catalog, card, today, {
            wallet,
            spending,
            voice: job.voice,
          })
        : null,
    }
  }
  return [
    ...(asked === null
      ? []
      : [
          (): Part => {
            const { worth } = job
            const value = worth
              ? cardWorthBasis(
                  catalog,
                  worth.wallet,
                  asked,
                  today,
                  worth.spending,
                )
              : null
            // One closed to applicants keeps the yearly fee section.
            return value === null ? feePart(asked) : { part: 'worth', value }
          },
        ]),
    () => {
      add = reportAdditions(catalog, input, today, spending)
      return { part: 'next', value: add.next }
    },
    () => {
      best = reportBest(catalog, input, today, spending, add.best)
      return { part: 'best', value: best }
    },
    ...(score === null
      ? []
      : [
          (): Part => ({
            part: 'score',
            value: walletScore(
              catalog,
              score,
              today,
              spending,
              scoreOptions(catalog, input, best),
            ),
          }),
        ]),
    ...fees.map((cardId) => () => feePart(cardId)),
    () => ({
      part: 'gaps',
      value: reportGaps(
        catalog,
        input,
        today,
        spending,
        reportStart(catalog, input, today, spending).simulation,
        add.next?.cardId ?? null,
      ),
    }),
    () => ({ part: 'done' }),
  ]
}
