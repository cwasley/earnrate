// This browser's own report link, wired to its storage and to the short
// link requests. Started only for the visitor's own wallet: never on a
// shared report, which must not read this browser's storage.
import { catalog } from 'virtual:catalog'
import { localToday } from '../../src/engine/periods.ts'
import { ownReport } from '../rate/own-report.ts'
import { savedRows } from '../rate/source.ts'
import { deleteReport, writeReport } from '../rate/store.ts'
import { LINK_KEY, linkUpdater, parseLink, type MyLink } from './report-link.ts'
import { loadWallet } from './saved-wallet.ts'
import { linkScoreJob, sameJob, type ScoreJob } from './score-job.ts'
import { rememberScore, workOutScore, type Scored } from './score-run.ts'
import { onWalletSaved } from './wallet-events.ts'

function readRows() {
  try {
    return savedRows(localStorage.getItem('earnrate:spending'))
  } catch {
    return null
  }
}

const linkJob = (spending: boolean) =>
  linkScoreJob(catalog, loadWallet(), readRows(), spending, localToday())

// /rate's own score, when it's the saved wallet's as the link reads it, so
// a write at a tap or as the page closes already has it.
export function offerScore(job: ScoreJob, scored: Scored | null): void {
  for (const spending of [false, true]) {
    const mine = linkJob(spending)
    if (mine !== null && sameJob(mine, job)) rememberScore(mine, scored)
  }
}

export const myLink = linkUpdater({
  load: () => {
    try {
      return parseLink(localStorage.getItem(LINK_KEY))
    } catch {
      return null
    }
  },
  store: (link: MyLink | null) => {
    try {
      if (link === null) localStorage.removeItem(LINK_KEY)
      else localStorage.setItem(LINK_KEY, JSON.stringify(link))
    } catch {
      // Without storage the link isn't remembered, or updated, after the
      // page closes; it still opens, and expires as any link does.
    }
  },
  current: (spending) =>
    ownReport(
      catalog,
      loadWallet(),
      spending ? readRows() : null,
      spending,
      localToday(),
    ),
  // My wallet's badge's score: the same job, so either one's answer serves both.
  score: (spending, wait) => {
    const job = linkJob(spending)
    return job === null
      ? Promise.resolve(null)
      : workOutScore(catalog, job, wait)
  },
  write: writeReport,
  remove: deleteReport,
  later: (fn, ms) => setTimeout(fn, ms),
  cancel: (t) => {
    clearTimeout(t as ReturnType<typeof setTimeout>)
  },
})

let started = false

export function startMyLink(): void {
  if (started) return
  started = true
  onWalletSaved(myLink.changed)
  addEventListener('pagehide', myLink.flush)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') myLink.flush()
  })
  // A change saved just before the last page closed.
  myLink.changed()
}
