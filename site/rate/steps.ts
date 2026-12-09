// The report's slower parts, in the order the page gets them: the card to
// add first, since the best two cards and the gaps both use it, then the
// best two cards, the score (which reuses them), each fee card, and the gaps.
import { EPSILON } from '../../src/engine/compare.ts'
import type { Picks } from '../../src/engine/explore.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import type { Addition } from '../../src/engine/simulate.ts'
import type { Voice } from '../../src/engine/text.ts'
import {
  reportBest,
  reportFeeCards,
  reportGaps,
  reportNext,
  reportStart,
  type BestCards,
  type FeeVerdict,
  type Gap,
  type ReportInput,
  type ReportStart,
} from '../../src/engine/wallet-report.ts'
import {
  walletScore,
  type ScoreInput,
  type ScoreOptions,
  type ScratchBest,
  type WalletScore,
} from '../../src/engine/wallet-score.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

export type Job = {
  input: ReportInput
  today: string
  spending: Spending
  voice: Voice
  // The wallet as the score reads it; null while any credit is unanswered,
  // and then the score isn't worked out.
  score: ScoreInput | null
}

export type Part =
  | { part: 'best'; value: BestCards }
  | { part: 'score'; value: WalletScore | null }
  | { part: 'fee'; cardId: string; value: FeeVerdict | null }
  | { part: 'next'; value: Addition | null }
  | { part: 'gaps'; value: Gap[] }
  | { part: 'done' }

export type WorkerRequest = { catalog: Catalog; job: Job }

// Credits or free nights not yet marked used or not used.
export const creditsOpen = (start: Pick<ReportStart, 'creditChoices'>) =>
  start.creditChoices.some((c) => c.choices.some((x) => x.answer === null))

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
  const { input, today, spending, voice, score } = job
  const fees = input.cards
    .map((c) => c.id)
    .filter(
      (id) => (catalog.cards.find((c) => c.id === id)?.annual_fee ?? 0) > 0,
    )
  let next: Addition | null = null
  let best: BestCards | null = null
  return [
    () => {
      next = reportNext(catalog, input, today, spending)
      return { part: 'next', value: next }
    },
    () => {
      best = reportBest(catalog, input, today, spending, next)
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
    ...fees.map((cardId) => (): Part => ({
      part: 'fee',
      cardId,
      value:
        reportFeeCards(catalog, input, today, spending, cardId, voice)[0] ??
        null,
    })),
    () => ({
      part: 'gaps',
      value: reportGaps(
        catalog,
        input,
        today,
        spending,
        reportStart(catalog, input, today, spending).simulation,
        next?.cardId ?? null,
      ),
    }),
    () => ({ part: 'done' }),
  ]
}
