import { readFile } from 'node:fs/promises'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, parseWalletText } from '../src/data/load.ts'
import type { Spending } from '../src/engine/renewal.ts'
import { resolveSpendLines, spendLineFor } from '../src/engine/simulate.ts'
import {
  nextText,
  reportStart,
  type ReportInput,
} from '../src/engine/wallet-report.ts'
import {
  walletScore,
  walletScoreInput,
  type ScoreInput,
  type WalletScore,
} from '../src/engine/wallet-score.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { encodeReport } from '../site/rate/link.ts'
import { walletReportInput } from '../site/rate/own-report.ts'
import {
  ownScoreInput,
  raiseFirst,
  sharedScoreInput,
  steps,
  type Job,
  type Part,
} from '../site/rate/steps.ts'
import {
  answered,
  plain,
  SCORE_TODAY,
  typical,
} from './golden/score-wallets.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

let catalog: Catalog
let report: ReportInput
let base: ScoreInput

beforeAll(async () => {
  catalog = await loadCatalog()
  const wallet = parseWalletText(await readFile(EXAMPLE_WALLET, 'utf8'))
  report = walletReportInput(catalog, wallet, SCORE_TODAY)
  base = walletScoreInput(catalog, wallet, SCORE_TODAY)
})

// The report input with each card's credits answered as `scored` has them.
const withAnswers = (input: ReportInput, scored: ScoreInput): ReportInput => ({
  ...input,
  cards: input.cards.map((c) => {
    const s = scored.cards.find((x) => x.id === c.id)
    const { used: _u, skipped: _s, ...rest } = c
    return {
      ...rest,
      ...(s?.used ? { used: s.used } : {}),
      ...(s?.skipped ? { skipped: s.skipped } : {}),
    }
  }),
})

// The job the page runs for its own wallet, as Rated builds it: the report
// with the picks it used, and the score's input, answered or not.
function pageJob(
  input: ReportInput,
  scoreBase: ScoreInput,
  spending: Spending,
) {
  const start = reportStart(catalog, input, SCORE_TODAY, spending)
  const linked: ReportInput = {
    ...input,
    cards: start.cards.map((c) => ({
      ...input.cards.find((x) => x.id === c.cardId),
      id: c.cardId,
      picks: c.picks,
    })),
  }
  const job: Job = {
    input: linked,
    today: SCORE_TODAY,
    spending,
    voice: 'you',
    score: ownScoreInput(scoreBase, input),
  }
  return { start, job }
}

const scorePart = (job: Job): WalletScore | null | undefined => {
  for (const step of steps(catalog, job)) {
    const p: Part = step()
    if (p.part === 'score') return p.value
    if (p.part === 'fee') break
  }
  return undefined
}

describe('the score on /rate', () => {
  test('the score shows with credits unanswered, counting them as not used, and asks for them first', () => {
    const { start, job } = pageJob(report, base, typical(catalog))
    expect(
      start.creditChoices.some((c) => c.choices.some((x) => x.answer === null)),
    ).toBe(true)
    const engine = walletScore(catalog, base, SCORE_TODAY, typical(catalog))
    expect(engine?.creditsUnanswered).toBeGreaterThan(0)
    const page = scorePart(job)
    expect(page?.score).toBe(engine?.score)
    expect(page?.rank).toBe(engine?.rank)
    const rows = raiseFirst(page?.raise ?? [])
    expect(rows[0]?.kind).toBe('credits')
    expect(rows).toHaveLength(page?.raise.length ?? -1)
    expect(new Set(rows)).toEqual(new Set(page?.raise))
  })

  test('with every credit answered, nothing asks for them', () => {
    const rows = raiseFirst([
      {
        kind: 'card',
        title: 'A card to add',
        cardId: 'citi-double-cash',
        points: 2,
        dollars: 40,
        done: { picks: {}, activated: [] },
      },
    ])
    expect(rows.map((r) => r.kind)).toEqual(['card'])
  })

  test("the page's score is the engine's for the example wallet", () => {
    const own: Spending = {
      lines: resolveSpendLines(catalog, [
        spendLineFor(catalog, 'Groceries', 615),
        spendLineFor(catalog, 'Dining', 335),
        spendLineFor(catalog, 'Amazon', 145),
      ]),
      typical: false,
    }
    for (const [used, spending] of [
      ['all', typical(catalog)],
      ['none', own],
    ] as const) {
      const scored = answered(catalog, base, used)
      const { start, job } = pageJob(
        withAnswers(report, scored),
        scored,
        spending,
      )
      expect(
        start.creditChoices.every((c) => c.choices.every((x) => x.answer)),
      ).toBe(true)
      const page = scorePart(job)
      const engine = walletScore(catalog, scored, SCORE_TODAY, spending)
      expect(engine).not.toBeNull()
      expect(engine?.creditsUnanswered).toBe(0)
      expect(page?.score).toBe(engine?.score)
      expect(page?.rank).toBe(engine?.rank)
      expect(page?.raise).toEqual(engine?.raise)
    }
  }, 120_000)

  test("the report and the score count a free night at its owner's value", () => {
    const id = 'amex-hilton-honors-aspire'
    const nets = (more: object) => {
      const wallet = WalletSchema.parse({
        cards: [{ id, enrolled: ['anniversary-night'], ...more }],
      })
      const { start, job } = pageJob(
        walletReportInput(catalog, wallet, SCORE_TODAY),
        walletScoreInput(catalog, wallet, SCORE_TODAY),
        typical(catalog),
      )
      return [start.net, scorePart(job)?.net ?? NaN]
    }
    const [report = NaN, score = NaN] = nets({})
    expect(score).toBeCloseTo(report)
    const [reportAt = NaN, scoreAt = NaN] = nets({
      night_values: { 'anniversary-night': 600 },
    })
    expect(reportAt - report).toBeCloseTo(600)
    expect(scoreAt - score).toBeCloseTo(600)
  }, 60_000)

  test('picks changed on the page count; stale ones from the wallet stay out', () => {
    const scored = answered(catalog, base, 'none')
    const input = withAnswers(report, scored)
    const card = catalog.cards.find((c) => c.id === 'usbank-cash-plus')
    const choice = card?.choices[0]
    if (!choice) throw new Error('no choice')
    const edited = {
      [choice.id]: Object.keys(choice.options).slice(0, choice.pick),
    }
    const stale = ownScoreInput(scored, {
      ...input,
      cards: input.cards.map((c) =>
        c.id === 'usbank-cash-plus' ? { ...c, picks: edited } : c,
      ),
    })
    expect(stale.cards.find((c) => c.id === 'usbank-cash-plus')?.picks).toEqual(
      scored.cards.find((c) => c.id === 'usbank-cash-plus')?.picks,
    )
    const page = ownScoreInput(scored, input, { 'usbank-cash-plus': edited })
    expect(page.cards.find((c) => c.id === 'usbank-cash-plus')?.picks).toEqual(
      edited,
    )
    const csp = page.cards.find((c) => c.id === 'chase-sapphire-preferred')
    expect(csp?.used).toEqual(
      scored.cards.find((c) => c.id === 'chase-sapphire-preferred')?.used,
    )
  })

  test("a shared report's score counts its bonuses as activated, since its link holds none", () => {
    const shared = sharedScoreInput(catalog, {
      cards: [{ id: 'chase-freedom-flex', picks: {} }],
      memberships: [],
      valuations: {},
    })
    expect(shared.cards[0]?.activated?.length).toBeGreaterThan(0)
    const s = walletScore(catalog, shared, SCORE_TODAY, typical(catalog))
    expect(s?.todos.filter((t) => t.action === 'activate')).toEqual([])
    const unshared = walletScore(
      catalog,
      plain(['chase-freedom-flex']),
      SCORE_TODAY,
      typical(catalog),
    )
    expect(s?.score).toBeGreaterThanOrEqual(unshared?.score ?? 101)
  })

  test('a shared report with credits unanswered still gets its score', () => {
    const input: ReportInput = {
      cards: [{ id: 'amex-platinum', picks: {}, used: ['uber-cash'] }],
      memberships: [],
      valuations: {},
    }
    const start = reportStart(
      catalog,
      input,
      SCORE_TODAY,
      typical(catalog),
      'neutral',
    )
    expect(
      start.creditChoices.some((c) => c.choices.some((x) => x.answer === null)),
    ).toBe(true)
    const s = walletScore(
      catalog,
      sharedScoreInput(catalog, input),
      SCORE_TODAY,
      typical(catalog),
    )
    expect(s?.creditsUnanswered).toBeGreaterThan(0)
    expect(s?.score).toBeGreaterThanOrEqual(0)
  })

  test('the page no longer holds the score back for credits', async () => {
    const [page, frame] = await Promise.all([
      readFile(new URL('../site/rate/Rate.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../site/rate/frame.ts', import.meta.url), 'utf8'),
    ])
    for (const text of [page, frame]) {
      expect(text).not.toContain('Tell us which credits')
      expect(text).not.toContain('rate-score-ask')
    }
  })

  test('with no cards there is nothing to score', () => {
    expect(
      walletScore(catalog, plain([]), SCORE_TODAY, typical(catalog)),
    ).toBeNull()
  })
})

describe('banks the person skips', () => {
  const partsFor = (skipped: string[]) => {
    const wallet = WalletSchema.parse({
      cards: [{ id: 'citi-double-cash' }, { id: 'amex-blue-cash-everyday' }],
      ...(skipped.length > 0 ? { skipped_issuers: skipped } : {}),
    })
    const { job } = pageJob(
      walletReportInput(catalog, wallet, SCORE_TODAY),
      walletScoreInput(catalog, wallet, SCORE_TODAY),
      typical(catalog),
    )
    const parts = steps(catalog, job).map((step) => step())
    const part = <K extends Part['part']>(name: K) =>
      parts.find((p): p is Extract<Part, { part: K }> => p.part === name)
    const score = part('score')?.value
    return {
      next: part('next')?.value?.cardId,
      best: part('best')?.value,
      score: score?.score,
      yardstick: score?.yardstick,
      raise: score?.raise.find((r) => r.kind === 'card')?.cardId,
      gaps: (part('gaps')?.value ?? []).map((g) => g.bestCardId),
    }
  }
  const bank = (id: string | undefined) =>
    catalog.cards.find((c) => c.id === id)?.issuer ?? ''

  test("no card of theirs is suggested, and the score doesn't move", () => {
    const all = partsFor([])
    const skipped = [...new Set([all.next, ...all.gaps].map(bank))]
    const some = partsFor(skipped)
    expect(all.raise).toBe(all.next)
    expect(some.next).toBeDefined()
    expect(some.raise).toBe(some.next)
    for (const id of [some.next, ...some.gaps])
      expect(skipped).not.toContain(bank(id))
    expect(some.score).toBe(all.score)
    expect(some.yardstick).toBe(all.yardstick)
    expect(some.best).toEqual(all.best)
    expect(nextText(catalog, null, ['chase', 'amex'])).toBe(
      'No other card would add more than its annual fee on this spending. Leaves out cards from Chase and American Express, as you asked.',
    )
  })

  test('the list stays out of a report link', () => {
    const wallet = WalletSchema.parse({
      cards: [{ id: 'citi-double-cash' }],
      skipped_issuers: ['chase'],
    })
    const { skippedIssuers, ...input } = walletReportInput(
      catalog,
      wallet,
      SCORE_TODAY,
    )
    expect(skippedIssuers).toEqual(['chase'])
    expect(
      encodeReport(catalog, {
        input: { ...input, skippedIssuers: ['chase'] },
        lines: null,
      }),
    ).toBe(encodeReport(catalog, { input, lines: null }))
  })
})
