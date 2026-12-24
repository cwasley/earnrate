// My wallet's rank badge: what the worker is asked and what it answers.
// Free of the page and of `virtual:catalog`, so the worker and the tests
// load it as it is.
import type { Spending } from '../../src/engine/renewal.ts'
import { typicalSpendLines } from '../../src/engine/simulate.ts'
import {
  scratchBest,
  walletScore,
  walletScoreInput,
  type ScoreInput,
  type ScoreRank,
  type ScratchBest,
} from '../../src/engine/wallet-score.ts'
import {
  spendingAmounts,
  type SpendingRangeId,
} from '../../src/engine/spending-range.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { spendingLines } from '../rate/own-report.ts'
import type { Row } from './spending-rows.ts'

export type ScoreJob = {
  input: ScoreInput
  today: string
  spending: Spending
  // Undefined: the worker works it out. It's the slow part, and depends
  // only on what `scratchKey` names.
  scratch?: ScratchBest | null
}

export type ScoreRequest = { catalog: Catalog; job: ScoreJob }

// The rank and score, or null when there's none to show: no card earnrate
// knows, or nothing to score against. Credits not yet answered count as not
// used.
export type ScoreAnswer = {
  rank: ScoreRank | null
  score: number | null
  scratch: ScratchBest | null
}

// The spending /rate scores the person's own wallet on: their Best setups
// rows, unless they took spending out of their report link. A range tapped
// in Next card counts only with no rows of their own, and never for the
// link's own score (`linkScoreJob`), since that score is sent with it.
export function scoreSpending(
  catalog: Catalog,
  rows: Row[] | null,
  ownSpending: boolean,
  range: SpendingRangeId | null = null,
): Spending {
  const own = spendingLines(catalog, rows)
  if (own === null && range !== null)
    return {
      lines: spendingAmounts(catalog, { range }).middle.lines,
      typical: false,
    }
  const lines = ownSpending ? own : null
  return lines === null
    ? { lines: typicalSpendLines(catalog), typical: true }
    : { lines, typical: false }
}

// Whether the badge waits without asking the worker: no card earnrate
// knows. Credits not yet answered don't hold it back.
export function badgeWaits(catalog: Catalog, wallet: Wallet | null): boolean {
  return !(wallet?.cards ?? []).some((h) =>
    catalog.cards.some((c) => c.id === h.id),
  )
}

export function scoreJob(
  catalog: Catalog,
  wallet: Wallet,
  today: string,
  spending: Spending,
): ScoreJob {
  return { input: walletScoreInput(catalog, wallet, today), today, spending }
}

// The job for the score a report link carries: the saved wallet's, on the
// spending its link uses, the same job My wallet's badge asks for. Null
// with no cards.
export function linkScoreJob(
  catalog: Catalog,
  wallet: Wallet | null,
  rows: Row[] | null,
  ownSpending: boolean,
  today: string,
): ScoreJob | null {
  if (wallet === null || wallet.cards.length === 0) return null
  return scoreJob(
    catalog,
    wallet,
    today,
    scoreSpending(catalog, rows, ownSpending),
  )
}

export const jobKey = (job: ScoreJob) =>
  JSON.stringify([job.input, job.today, job.spending.lines])

// Keys sorted, and lists of ids (picks, credit answers, activations,
// memberships) as sets.
const canonical = (_key: string, v: unknown): unknown => {
  if (Array.isArray(v))
    return v.every((x) => typeof x === 'string') ? [...v].sort() : v
  if (v === null || typeof v !== 'object') return v
  return Object.fromEntries(
    Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
}

// Whether two jobs ask the same thing, however they were put together:
// /rate builds its own score's job apart from the link's.
export const sameJob = (a: ScoreJob, b: ScoreJob) =>
  JSON.stringify([a.input, a.today, a.spending.lines], canonical) ===
  JSON.stringify([b.input, b.today, b.spending.lines], canonical)

// What the yardstick's best one or two cards depend on.
export const scratchKey = (job: ScoreJob) =>
  JSON.stringify([
    job.input.memberships,
    job.input.valuations,
    job.today,
    job.spending.lines,
  ])

export function scoreAnswer(catalog: Catalog, job: ScoreJob): ScoreAnswer {
  const { input, today, spending } = job
  const scratch =
    job.scratch === undefined
      ? scratchBest(catalog, input, today, spending)
      : job.scratch
  const score = walletScore(catalog, input, today, spending, { scratch })
  return { rank: score?.rank ?? null, score: score?.score ?? null, scratch }
}
