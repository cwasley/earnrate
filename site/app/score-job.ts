// My wallet's rank badge: what the worker is asked and what it answers.
// Free of the page and of `virtual:catalog`, so the worker and the tests
// load it as it is.
import { creditChoices } from '../../src/engine/credits.ts'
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

// The rank, or null when there's none to show: no card earnrate knows, a
// credit still unanswered, or nothing to score against.
export type ScoreAnswer = {
  rank: ScoreRank | null
  scratch: ScratchBest | null
}

// The spending /rate scores the person's own wallet on: their Best setups
// rows, unless they took spending out of their report link.
export function scoreSpending(
  catalog: Catalog,
  rows: Row[] | null,
  ownSpending: boolean,
): Spending {
  const lines = ownSpending ? spendingLines(catalog, rows) : null
  return lines === null
    ? { lines: typicalSpendLines(catalog), typical: true }
    : { lines, typical: false }
}

// Whether the badge waits without asking the worker: no card earnrate
// knows, or a credit or free night not yet marked used or not.
export function badgeWaits(
  catalog: Catalog,
  wallet: Wallet | null,
  today: string,
): boolean {
  const held = (wallet?.cards ?? []).flatMap((h) => {
    const card = catalog.cards.find((c) => c.id === h.id)
    return card ? [{ card, h }] : []
  })
  if (held.length === 0 || wallet === null) return true
  return held.some(({ card, h }) =>
    creditChoices(catalog, card, h, today, wallet.valuations).some(
      (c) => c.answer === null,
    ),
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

export const jobKey = (job: ScoreJob) =>
  JSON.stringify([job.input, job.today, job.spending.lines])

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
  return {
    rank: score === null || score.creditsUnanswered > 0 ? null : score.rank,
    scratch,
  }
}
