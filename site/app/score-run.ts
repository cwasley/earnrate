// My wallet's rank, worked out in a module worker once the page has loaded,
// so the page never waits on it. Without workers there's no badge: the
// score takes about a second, too long for the page's own thread. The
// report link sends the same score with its report (`workOutScore`), and
// shares what's been worked out with the badge and with /rate's own score
// (`rememberScore`).
import type { ScoreRank, ScratchBest } from '../../src/engine/wallet-score.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import {
  jobKey,
  scratchKey,
  type ScoreAnswer,
  type ScoreJob,
  type ScoreRequest,
} from './score-job.ts'

export type Scored = { score: number; rank: ScoreRank }

type Asked = {
  job: ScoreJob
  done: (scored: Scored | null) => void
}

let running = false
let waiting: Asked | null = null
let workers = typeof Worker === 'function'
const known = new Map<string, Scored | null>()
let scratch: { key: string; value: ScratchBest | null } | null = null

function afterLoad(fn: () => void) {
  if (document.readyState === 'complete') setTimeout(fn, 0)
  else
    addEventListener(
      'load',
      () => {
        setTimeout(fn, 0)
      },
      { once: true },
    )
}

const scoredOf = (answer: ScoreAnswer): Scored | null =>
  answer.rank === null || answer.score === null
    ? null
    : { score: answer.score, rank: answer.rank }

// Works out one job in a worker of its own: null without workers.
function inWorker(
  catalog: Catalog,
  job: ScoreJob,
  done: (scored: Scored | null) => void,
) {
  if (!workers) {
    done(null)
    return
  }
  let worker: Worker
  try {
    worker = new Worker(new URL('./score-worker.ts', import.meta.url), {
      type: 'module',
    })
  } catch {
    workers = false
    done(null)
    return
  }
  const key = jobKey(job)
  const sKey = scratchKey(job)
  const asked: ScoreJob =
    scratch?.key === sKey ? { ...job, scratch: scratch.value } : job
  worker.onmessage = (e: MessageEvent<ScoreAnswer>) => {
    worker.terminate()
    scratch = { key: sKey, value: e.data.scratch }
    if (known.size > 20) known.clear()
    const scored = scoredOf(e.data)
    known.set(key, scored)
    done(scored)
  }
  worker.onerror = () => {
    worker.terminate()
    workers = false
    done(null)
  }
  const request: ScoreRequest = { catalog, job: asked }
  worker.postMessage(request)
}

const pending = new Map<string, Promise<Scored | null>>()

// Each job worked out once, however many ask for it at the same time.
function run(catalog: Catalog, job: ScoreJob): Promise<Scored | null> {
  const key = jobKey(job)
  const was = known.get(key)
  if (was !== undefined) return Promise.resolve(was)
  const on = pending.get(key)
  if (on) return on
  const asked = new Promise<Scored | null>((resolve) => {
    inWorker(catalog, job, resolve)
  }).finally(() => pending.delete(key))
  pending.set(key, asked)
  return asked
}

function next(catalog: Catalog) {
  if (running || waiting === null) return
  const asked = waiting
  waiting = null
  const was = known.get(jobKey(asked.job))
  if (was !== undefined) {
    asked.done(was)
    next(catalog)
    return
  }
  running = true
  void run(catalog, asked.job).then((scored) => {
    running = false
    asked.done(scored)
    next(catalog)
  })
}

// Calls `onRank` once with the rank, or null for none. Only the latest job
// is worked out: one asked for while another runs replaces any still
// waiting, and the function returned stops this one reaching `onRank`.
export function workOutRank(
  catalog: Catalog,
  job: ScoreJob,
  onRank: (rank: ScoreRank | null) => void,
): () => void {
  let stopped = false
  const was = known.get(jobKey(job))
  if (was !== undefined) {
    onRank(was?.rank ?? null)
    return () => {}
  }
  afterLoad(() => {
    if (stopped) return
    waiting = {
      job,
      done: (scored) => {
        if (!stopped) onRank(scored?.rank ?? null)
      },
    }
    next(catalog)
  })
  return () => {
    stopped = true
  }
}

// The score and rank for `job`. With `wait` false, only one already worked
// out, and undefined when there's none yet: a link written as the page
// closes can't wait for a worker.
export function workOutScore(
  catalog: Catalog,
  job: ScoreJob,
  wait = true,
): Promise<Scored | null | undefined> {
  if (!wait) return Promise.resolve(known.get(jobKey(job)))
  return run(catalog, job)
}

// Whether a score can be worked out here, for a link to carry: no workers,
// no score.
export const canWorkOutScores = () => workers

// A score worked out for `job` elsewhere: /rate's own report.
export function rememberScore(job: ScoreJob, scored: Scored | null): void {
  if (known.size > 20) known.clear()
  known.set(jobKey(job), scored)
}
