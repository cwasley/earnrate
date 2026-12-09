// My wallet's rank, worked out in a module worker once the page has loaded,
// so the page never waits on it. Without workers there's no badge: the
// score takes about a second, too long for the page's own thread.
import type { ScoreRank, ScratchBest } from '../../src/engine/wallet-score.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import {
  jobKey,
  scratchKey,
  type ScoreAnswer,
  type ScoreJob,
  type ScoreRequest,
} from './score-job.ts'

type Asked = {
  job: ScoreJob
  done: (rank: ScoreRank | null) => void
}

let running = false
let waiting: Asked | null = null
let workers = typeof Worker === 'function'
const ranks = new Map<string, ScoreRank | null>()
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

function next(catalog: Catalog) {
  if (running || waiting === null) return
  const asked = waiting
  waiting = null
  const key = jobKey(asked.job)
  const known = ranks.get(key)
  if (known !== undefined) {
    asked.done(known)
    next(catalog)
    return
  }
  if (!workers) {
    asked.done(null)
    return
  }
  let worker: Worker
  try {
    worker = new Worker(new URL('./score-worker.ts', import.meta.url), {
      type: 'module',
    })
  } catch {
    workers = false
    asked.done(null)
    return
  }
  running = true
  const sKey = scratchKey(asked.job)
  const job: ScoreJob =
    scratch?.key === sKey ? { ...asked.job, scratch: scratch.value } : asked.job
  const finish = (rank: ScoreRank | null) => {
    worker.terminate()
    running = false
    asked.done(rank)
    next(catalog)
  }
  worker.onmessage = (e: MessageEvent<ScoreAnswer>) => {
    scratch = { key: sKey, value: e.data.scratch }
    if (ranks.size > 20) ranks.clear()
    ranks.set(key, e.data.rank)
    finish(e.data.rank)
  }
  worker.onerror = () => {
    workers = false
    finish(null)
  }
  const request: ScoreRequest = { catalog, job }
  worker.postMessage(request)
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
  const known = ranks.get(jobKey(job))
  if (known !== undefined) {
    onRank(known)
    return () => {}
  }
  afterLoad(() => {
    if (stopped) return
    waiting = {
      job,
      done: (rank) => {
        if (!stopped) onRank(rank)
      },
    }
    next(catalog)
  })
  return () => {
    stopped = true
  }
}
