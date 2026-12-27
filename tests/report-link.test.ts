import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Picks } from '../src/engine/explore.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import { addToWallet, updateInWallet } from '../src/engine/wallet-change.ts'
import { walletScoreInput } from '../src/engine/wallet-score.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import {
  linkUpdater,
  parseLink,
  RETRY_MS,
  SETTLE_MS,
  STALE,
  type MyLink,
} from '../site/app/report-link.ts'
import { linkScoreJob, sameJob, type ScoreJob } from '../site/app/score-job.ts'
import { decodeReport } from '../site/rate/link.ts'
import {
  ownReport,
  spendingLines,
  walletReportInput,
} from '../site/rate/own-report.ts'
import { ownScoreInput } from '../site/rate/steps.ts'
import type { Saved, Written } from '../site/rate/store.ts'
import type { LinkScore } from '../site/report-check.ts'
import { newId, newKey } from '../site/report-ids.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()

function wallet(...ids: string[]): Wallet {
  let w: Wallet | null = null
  for (const id of ids) {
    const change = addToWallet(catalog, w, { id }, TODAY)
    if (!change.ok) throw new Error(change.error)
    w = change.wallet
  }
  if (!w) throw new Error('no wallet')
  return w
}

// A browser: its saved link and report, and a server that answers writes.
function browser(answers: Written[] = []) {
  let saved: string | null = null
  let report: string | null = 'R1'
  let score: LinkScore | null = { score: 88, rank: '4x' }
  let worked = true // whether the score is already worked out
  const writes: { link: Saved; report: string; keepalive: boolean }[] = []
  const scores: (LinkScore | null)[] = []
  const removed: Saved[] = []
  let pending: (() => void)[] = []
  let hold = false
  const updater = linkUpdater({
    load: () => parseLink(saved),
    store: (l) => {
      saved = l === null ? null : JSON.stringify(l)
    },
    current: (spending) =>
      report === null ? null : spending ? `${report}/c/m/v/spend` : report,
    score: (_spending, wait) =>
      Promise.resolve(wait || worked ? score : undefined),
    write: (link, r, scored, keepalive = false) => {
      writes.push({ link, report: r, keepalive })
      scores.push(scored)
      const answer = answers.shift() ?? 'ok'
      if (!hold) return Promise.resolve(answer)
      return new Promise((resolve) => {
        pending.push(() => {
          resolve(answer)
        })
      })
    },
    remove: (link) => {
      removed.push(link)
      return Promise.resolve(true)
    },
    later: (fn, ms) => setTimeout(fn, ms),
    cancel: (t) => {
      clearTimeout(t as ReturnType<typeof setTimeout>)
    },
  })
  return {
    updater,
    writes,
    scores,
    removed,
    setScore: (s: LinkScore | null, isWorked = true) => {
      score = s
      worked = isWorked
    },
    link: () => parseLink(saved),
    raw: () => saved,
    setReport: (r: string | null) => {
      report = r
    },
    hold: (on: boolean) => {
      hold = on
    },
    release: () => {
      const p = pending
      pending = []
      for (const fn of p) fn()
    },
  }
}

const settle = async (ms = SETTLE_MS) => {
  await vi.advanceTimersByTimeAsync(ms)
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('your own report link', () => {
  test('making a link writes it once and remembers only its id, key, spending choice and report', async () => {
    const b = browser()
    const link = { id: newId(), key: newKey() }
    expect(await b.updater.make(link, true)).toBe('ok')
    expect(b.writes).toEqual([
      { link, report: 'R1/c/m/v/spend', keepalive: false },
    ])
    expect(b.scores).toEqual([{ score: 88, rank: '4x' }])
    expect(JSON.parse(b.raw() ?? '')).toEqual({
      ...link,
      spending: true,
      sent: 'R1/c/m/v/spend',
      scored: '88 4x',
    })
  })

  test('the link carries the score its owner sees, and a change to that score alone rewrites it', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.updater.changed()
    await settle()
    expect(b.writes).toHaveLength(1)
    b.setScore({ score: 91, rank: '5x' })
    b.updater.changed()
    await settle()
    expect(b.writes.map((w) => w.report)).toEqual(['R1', 'R1'])
    expect(b.scores).toEqual([
      { score: 88, rank: '4x' },
      { score: 91, rank: '5x' },
    ])
    expect(b.link()?.scored).toBe('91 5x')
  })

  test('a flush right after a wallet change carries the score worked out for it', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.setReport('R2')
    b.setScore({ score: 91, rank: '5x' })
    b.updater.changed()
    b.updater.flush()
    await settle(0)
    expect(b.writes.at(-1)).toMatchObject({ report: 'R2', keepalive: true })
    expect(b.scores.at(-1)).toEqual({ score: 91, rank: '5x' })
    expect(b.link()?.scored).toBe('91 5x')
  })

  test('a flush with no score worked out yet sends nothing that would drop the stored one; a write that works it out follows', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.setScore({ score: 91, rank: '5x' }, false)
    b.setReport('R2')
    b.updater.changed()
    b.updater.flush()
    await settle(0)
    expect(b.writes.filter((w) => w.keepalive)).toEqual([])
    expect(b.writes.at(-1)).toMatchObject({ report: 'R2', keepalive: false })
    expect(b.scores.at(-1)).toEqual({ score: 91, rank: '5x' })
    expect(b.scores).not.toContain(null)
  })

  test("/rate's own score, worked out for the saved wallet, is the job the link's score is kept under", () => {
    const w = wallet('amex-gold', 'chase-freedom-flex')
    const held: Wallet = {
      ...w,
      cards: w.cards.map((c) =>
        c.id === 'amex-gold'
          ? { ...c, enrolled: ['dunkin'] }
          : { ...c, activated: ['q4-2026-grocery'] },
      ),
    }
    const linkJob = linkScoreJob(catalog, held, null, false, TODAY)
    if (linkJob === null) throw new Error('no job')
    const page = (picks: Record<string, Picks> = {}): ScoreJob => ({
      input: ownScoreInput(
        walletScoreInput(catalog, held, TODAY),
        walletReportInput(catalog, held, TODAY),
        picks,
      ),
      today: TODAY,
      spending: { lines: typicalSpendLines(catalog), typical: true },
    })
    expect(page().input.cards[0]).toMatchObject({ used: ['dunkin'] })
    expect(sameJob(page(), linkJob)).toBe(true)
    expect(sameJob(page({ 'chase-freedom-flex': { x: ['y'] } }), linkJob)).toBe(
      false,
    )
  })

  test('a failed first write forgets the link, whatever the reason', async () => {
    for (const answer of ['busy', 'full', 'refused', 'offline'] as const) {
      const b = browser([answer])
      expect(await b.updater.make({ id: newId(), key: newKey() }, false)).toBe(
        answer,
      )
      expect(b.link(), answer).toBeNull()
      b.setReport('R2')
      b.updater.changed()
      await settle()
      expect(b.writes, answer).toHaveLength(1)
    }
  })

  test('a run of changes is one write, a few seconds after the last', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    for (const r of ['R2', 'R3', 'R4']) {
      b.setReport(r)
      b.updater.changed()
      await settle(SETTLE_MS - 1000)
    }
    expect(b.writes).toHaveLength(1)
    await settle(1000)
    expect(b.writes.map((w) => w.report)).toEqual(['R1', 'R4'])
    expect(b.link()?.sent).toBe('R4')
  })

  test('a change that leaves the report as it was sends nothing', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.setReport('R2')
    b.setReport('R1')
    b.updater.changed()
    await settle()
    expect(b.writes).toHaveLength(1)
  })

  test('one write at a time: changes during a write go in the next one', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.hold(true)
    b.setReport('R2')
    b.updater.changed()
    await settle()
    expect(b.writes).toHaveLength(2)
    b.setReport('R3')
    b.updater.changed()
    await settle()
    b.setReport('R4')
    b.updater.changed()
    await settle()
    expect(b.writes).toHaveLength(2)
    b.hold(false)
    b.release()
    await settle(0)
    expect(b.writes.map((w) => w.report)).toEqual(['R1', 'R2', 'R4'])
    expect(b.link()?.sent).toBe('R4')
  })

  test('when busy it tries again later, and says so only if it keeps failing', async () => {
    const b = browser(['ok', 'busy', 'busy', 'offline', 'ok'])
    const states: (string | null)[] = []
    b.updater.subscribe((s) => states.push(s.trouble))
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.setReport('R2')
    b.updater.changed()
    await settle()
    expect(b.writes).toHaveLength(2)
    expect(b.updater.state().trouble).toBeNull()
    await settle(RETRY_MS[0])
    expect(b.writes).toHaveLength(3)
    expect(b.updater.state().trouble).toBeNull()
    await settle(RETRY_MS[1])
    expect(b.writes).toHaveLength(4)
    expect(b.updater.state().trouble).toBe(STALE)
    await settle(RETRY_MS[2])
    expect(b.writes).toHaveLength(5)
    expect(b.updater.state().trouble).toBeNull()
    expect(b.link()?.sent).toBe('R2')
    expect(states).toContain(STALE)
  })

  test("a report the server refuses isn't sent again until it changes", async () => {
    const b = browser(['ok', 'refused'])
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.setReport('R2')
    b.updater.changed()
    await settle()
    expect(b.updater.state().trouble).toBe(STALE)
    b.updater.changed()
    await settle(RETRY_MS.reduce((a, c) => a + c, 0))
    expect(b.writes).toHaveLength(2)
    b.setReport('R3')
    b.updater.changed()
    await settle()
    expect(b.writes.map((w) => w.report)).toEqual(['R1', 'R2', 'R3'])
    expect(b.updater.state().trouble).toBeNull()
  })

  test('ticking spending in or out updates the link', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.updater.setSpending(true)
    await settle()
    expect(b.writes.map((w) => w.report)).toEqual(['R1', 'R1/c/m/v/spend'])
    expect(b.link()?.spending).toBe(true)
  })

  test('delete removes it on the server and forgets it here, after any write under way', async () => {
    const b = browser()
    const link = { id: newId(), key: newKey() }
    await b.updater.make(link, false)
    b.hold(true)
    b.setReport('R2')
    b.updater.changed()
    await settle()
    const done = b.updater.remove()
    await settle(0)
    expect(b.removed).toEqual([])
    b.hold(false)
    b.release()
    expect(await done).toBe(true)
    expect(b.removed).toEqual([link])
    expect(b.link()).toBeNull()
    b.setReport('R3')
    b.updater.changed()
    await settle()
    expect(b.writes).toHaveLength(2)
  })

  test('a change waiting when delete is pressed is never sent', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.setReport('R2')
    b.updater.changed()
    await b.updater.remove()
    await settle()
    expect(b.writes).toHaveLength(1)
    expect(b.link()).toBeNull()
  })

  test('an emptied wallet deletes the link', async () => {
    const b = browser()
    const link = { id: newId(), key: newKey() }
    await b.updater.make(link, false)
    b.setReport(null)
    b.updater.changed()
    await settle()
    expect(b.removed).toEqual([link])
    expect(b.link()).toBeNull()
    expect(b.writes).toHaveLength(1)
  })

  test("with no link, changes send nothing and nothing's stored", async () => {
    const b = browser()
    b.setReport('R2')
    b.updater.changed()
    b.updater.flush()
    b.updater.setSpending(true)
    await settle(60_000)
    expect(b.writes).toEqual([])
    expect(b.raw()).toBeNull()
  })

  test('leaving the page sends a waiting write at once, one that outlives the page', async () => {
    const b = browser()
    await b.updater.make({ id: newId(), key: newKey() }, false)
    b.setReport('R2')
    b.updater.changed()
    b.updater.flush()
    await settle(0)
    expect(b.writes.at(-1)).toMatchObject({ report: 'R2', keepalive: true })
    await settle()
    expect(b.writes).toHaveLength(2)
  })

  test('a saved link that is damaged reads as none', () => {
    const good: MyLink = {
      id: newId(),
      key: newKey(),
      spending: false,
      sent: null,
      scored: null,
    }
    expect(parseLink(JSON.stringify(good))).toEqual(good)
    for (const raw of [
      null,
      'nope',
      '[]',
      JSON.stringify({ ...good, id: 'abc' }),
      JSON.stringify({ ...good, key: 'short' }),
    ])
      expect(parseLink(raw), String(raw)).toBeNull()
  })
})

describe("your link's report", () => {
  test("it carries the saved wallet's cards, picks, credit answers, memberships and point values", () => {
    let w = wallet('amex-platinum', 'citi-custom-cash')
    const change = updateInWallet(
      catalog,
      w,
      { id: 'amex-platinum', enrolled: ['resy'], skippedCredits: ['equinox'] },
      TODAY,
    )
    if (!change.ok) throw new Error(change.error)
    w = {
      ...change.wallet,
      memberships: ['amazon-prime'],
      valuations: { MR: 1.6 },
    }
    const report = ownReport(catalog, w, null, true, TODAY)
    if (report === null) throw new Error('no report')
    const decoded = decodeReport(catalog, `w=${report}`)
    if (!decoded.ok) throw new Error(decoded.message)
    expect(decoded.link.lines).toBeNull()
    expect(decoded.link.input.memberships).toEqual(['amazon-prime'])
    expect(decoded.link.input.valuations).toEqual({ MR: 1.6 })
    const plat = decoded.link.input.cards.find((c) => c.id === 'amex-platinum')
    expect(plat?.used).toContain('resy')
    expect(plat?.skipped).toContain('equinox')
    expect(decoded.link.input.cards.map((c) => c.id)).toEqual([
      'amex-platinum',
      'citi-custom-cash',
    ])
  })

  test('what a free night is worth to its owner stays out of it', () => {
    const id = 'amex-hilton-honors-aspire'
    const valued = updateInWallet(
      catalog,
      wallet(id),
      { id, nightValues: { 'anniversary-night': 612 } },
      TODAY,
    )
    const marked = updateInWallet(
      catalog,
      wallet(id),
      { id, enrolled: ['anniversary-night'] },
      TODAY,
    )
    if (!valued.ok || !marked.ok) throw new Error(id)
    expect(
      walletReportInput(catalog, valued.wallet, TODAY).cards[0]?.nights,
    ).toEqual({
      'anniversary-night': 612,
    })
    expect(ownReport(catalog, valued.wallet, null, true, TODAY)).toBe(
      ownReport(catalog, marked.wallet, null, true, TODAY),
    )
  })

  test('spending goes in only when ticked, and only when it is the person’s own', () => {
    const w = wallet('amex-gold')
    const rows = [
      { what: 'Dining', monthly: 402 },
      { what: 'Groceries', monthly: 600 },
    ]
    expect(ownReport(catalog, w, rows, false, TODAY)).not.toContain('///')
    const withSpend = ownReport(catalog, w, rows, true, TODAY) ?? ''
    const decoded = decodeReport(catalog, `w=${withSpend}`)
    expect(decoded.ok && decoded.link.lines?.map((l) => l.monthly)).toEqual([
      400, 600,
    ])
    expect(spendingLines(catalog, null)).toBeNull()
  })

  test('a wallet with no card earnrate lists makes no report', () => {
    expect(ownReport(catalog, null, null, false, TODAY)).toBeNull()
    const w = wallet('amex-gold')
    expect(
      ownReport(catalog, { ...w, cards: [] }, null, false, TODAY),
    ).toBeNull()
    expect(
      ownReport(
        catalog,
        { ...w, cards: [{ id: 'no-such-card', cap_usage: {}, activated: [] }] },
        null,
        false,
        TODAY,
      ),
    ).toBeNull()
  })
})
