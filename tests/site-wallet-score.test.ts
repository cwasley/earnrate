import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, parseWalletText } from '../src/data/load.ts'
import { spendingLines } from '../site/rate/own-report.ts'
import { liveCredits } from '../src/engine/credits.ts'
import {
  scratchBest,
  walletScore,
  walletScoreInput,
} from '../src/engine/wallet-score.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import {
  badgeWaits,
  jobKey,
  scoreAnswer,
  scoreJob,
  scoreSpending,
  scratchKey,
  type ScoreAnswer,
  type ScoreRequest,
} from '../site/app/score-job.ts'
import { ORDINARY, SCORE_TODAY, typical } from './golden/score-wallets.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

let catalog: Catalog
let example: Wallet

beforeAll(async () => {
  catalog = await loadCatalog()
  example = parseWalletText(await readFile(EXAMPLE_WALLET, 'utf8'))
})

const walletOf = (ids: string[]): Wallet => ({
  ...example,
  cards: ids.map((id) => ({ id, activated: [], cap_usage: {} })),
})

// Every credit and free night answered: ORDINARY's used, the rest not.
function answeredWallet(wallet: Wallet): Wallet {
  return {
    ...wallet,
    cards: wallet.cards.map((h) => {
      const card = catalog.cards.find((c) => c.id === h.id)
      if (!card) return h
      const used = ORDINARY[h.id] ?? []
      const all = [
        ...liveCredits(catalog, card, h, SCORE_TODAY).map((c) => c.id),
        ...card.free_nights.map((n) => n.id),
      ]
      return {
        ...h,
        enrolled: used,
        skipped_credits: all.filter((id) => !used.includes(id)),
      }
    }),
  }
}

const engineRank = (wallet: Wallet) => {
  const s = walletScore(
    catalog,
    walletScoreInput(catalog, wallet, SCORE_TODAY),
    SCORE_TODAY,
    typical(catalog),
  )
  return s === null || s.creditsUnanswered > 0 ? null : s.rank
}

// The root project has no DOM types, so the worker loads at run time only.
const WORKER = path.join(ROOT, 'site/app/score-worker.ts')

// Runs score-worker.ts as a worker would, with a stand-in for its global.
const scope = {
  onmessage: null as ((e: { data: ScoreRequest }) => void) | null,
  posted: [] as ScoreAnswer[],
  postMessage(m: ScoreAnswer) {
    this.posted.push(m)
  },
}

const g = globalThis as { self?: unknown }
const hadSelf = g.self

afterAll(() => {
  g.self = hadSelf
})

async function askWorker(request: ScoreRequest): Promise<ScoreAnswer> {
  if (scope.onmessage === null) {
    g.self = scope
    await import(WORKER)
  }
  scope.posted = []
  scope.onmessage?.({ data: request })
  expect(scope.posted).toHaveLength(1)
  return scope.posted[0] as ScoreAnswer
}

describe("My wallet's rank badge", () => {
  test("the worker answers the engine's rank for the example wallet, its credits answered", async () => {
    const wallet = answeredWallet(example)
    const job = scoreJob(catalog, wallet, SCORE_TODAY, typical(catalog))
    const answer = await askWorker({ catalog, job })
    expect(answer.rank).not.toBeNull()
    expect(answer.rank).toBe(engineRank(wallet))
    expect(badgeWaits(catalog, wallet)).toBe(false)
  })

  test('the yardstick kept from one answer gives the same rank', () => {
    const wallet = answeredWallet(example)
    const job = scoreJob(catalog, wallet, SCORE_TODAY, typical(catalog))
    const first = scoreAnswer(catalog, job)
    expect(first.scratch).toEqual(
      scratchBest(catalog, job.input, SCORE_TODAY, typical(catalog)),
    )
    expect(scoreAnswer(catalog, { ...job, scratch: first.scratch }).rank).toBe(
      first.rank,
    )
  })

  test("one card's yardstick isn't kept with the pair its card to add makes", () => {
    const job = scoreJob(
      catalog,
      walletOf(['citi-double-cash']),
      SCORE_TODAY,
      typical(catalog),
    )
    expect(scoreAnswer(catalog, job).scratch).toEqual(
      scratchBest(catalog, job.input, SCORE_TODAY, typical(catalog)),
    )
  })

  test('the badge shows while a credit is unanswered, counting it as not used', async () => {
    const job = scoreJob(catalog, example, SCORE_TODAY, typical(catalog))
    const engine = walletScore(catalog, job.input, SCORE_TODAY, job.spending)
    expect(engine?.creditsUnanswered).toBeGreaterThan(0)
    expect(badgeWaits(catalog, example)).toBe(false)
    const answer = await askWorker({ catalog, job })
    expect(answer.rank).toBe(engine?.rank)
    expect(answer.score).toBe(engine?.score)

    const gold = walletOf(['amex-gold'])
    expect(badgeWaits(catalog, gold)).toBe(false)
    expect(badgeWaits(catalog, answeredWallet(gold))).toBe(false)
  })

  test('no badge with no cards, or none earnrate knows', () => {
    expect(badgeWaits(catalog, null)).toBe(true)
    expect(badgeWaits(catalog, walletOf([]))).toBe(true)
    expect(badgeWaits(catalog, walletOf(['no-such-card']))).toBe(true)
    const job = scoreJob(catalog, walletOf([]), SCORE_TODAY, typical(catalog))
    expect(scoreAnswer(catalog, { ...job, scratch: null }).rank).toBeNull()
  })

  test('a no-fee card with nothing to answer gets its rank', () => {
    const wallet = walletOf(['citi-double-cash'])
    expect(badgeWaits(catalog, wallet)).toBe(false)
    const job = scoreJob(catalog, wallet, SCORE_TODAY, typical(catalog))
    expect(scoreAnswer(catalog, job).rank).toBe(engineRank(wallet))
  })

  test("it's scored on the spending /rate uses for the person's own wallet", () => {
    const rows = [
      { what: 'Groceries', monthly: 900 },
      { what: 'Dining', monthly: 100 },
    ]
    expect(scoreSpending(catalog, null, true)).toEqual(typical(catalog))
    expect(scoreSpending(catalog, rows, false)).toEqual(typical(catalog))
    const own = scoreSpending(catalog, rows, true)
    expect(own.typical).toBe(false)
    expect(own.lines).toEqual(spendingLines(catalog, rows))
    expect(own.lines.map((l) => l.monthly)).toEqual([900, 100])
  })

  test('a new job when the wallet or spending changes; the yardstick kept across cards', () => {
    const a = scoreJob(
      catalog,
      walletOf(['citi-double-cash']),
      SCORE_TODAY,
      typical(catalog),
    )
    const b = scoreJob(
      catalog,
      walletOf(['citi-double-cash', 'amex-gold']),
      SCORE_TODAY,
      typical(catalog),
    )
    expect(jobKey(a)).not.toBe(jobKey(b))
    expect(scratchKey(a)).toBe(scratchKey(b))
    const spent = scoreSpending(
      catalog,
      [{ what: 'Groceries', monthly: 900 }],
      true,
    )
    const c = scoreJob(
      catalog,
      walletOf(['citi-double-cash']),
      SCORE_TODAY,
      spent,
    )
    expect(scratchKey(c)).not.toBe(scratchKey(a))
  })

  test('the badge gets its rank as a prop, and its link a fixed class', () => {
    const text = readFileSync(path.join(ROOT, 'site/app/MyWallet.tsx'), 'utf8')
    const uses = [...text.matchAll(/<ScoreBadge\b[^>]*\/>/g)].map((m) => m[0])
    expect(uses).toEqual(['<ScoreBadge rank={rank} size="small" />'])
    expect(text).toMatch(
      /<a href="\/rate" data-count="wallet-rate" class="wallet-rank">/,
    )
    expect(text).not.toMatch(/class(Name)?=\{[^}]*rank/i)
  })

  test("the badge's kept place is the small badge's size, so nothing moves when it arrives", () => {
    const css = readFileSync(path.join(ROOT, 'site/app/app.css'), 'utf8')
    const rule = (selector: string) => {
      const at = css.indexOf(`${selector} {`)
      expect(at, selector).toBeGreaterThan(-1)
      return css.slice(at, css.indexOf('}', at))
    }
    const badge = rule(".score-badge[data-size='small']")
    const wait = rule('.wallet-rank-wait')
    const px = (text: string, name: string) =>
      new RegExp(`(?:^|\\s)${name}: (\\d+(?:\\.\\d+)?px);`).exec(text)?.[1]
    expect(px(wait, 'width')).toBe(px(badge, '--w'))
    expect(px(wait, 'height')).toBe(px(badge, '--h'))
    const text = readFileSync(path.join(ROOT, 'site/app/MyWallet.tsx'), 'utf8')
    expect(text).toContain(
      '<span class="wallet-rank-wait" aria-hidden="true" />',
    )
  })
})
