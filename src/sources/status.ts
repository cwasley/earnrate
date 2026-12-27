import { z } from 'zod'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  CHECKED_BY,
  checkedQuotes,
  keepPass,
  passOf,
  passSets,
  quotesHash,
  statusFrom,
  type CheckedBy,
  type CheckMode,
  type CheckPass,
  type PassesFile,
  type SourceStatus,
} from '../schema/checks.ts'
import { shortDate } from '../engine/text.ts'
import { pageKey } from './text.ts'
import type { SourcesReport } from './check.ts'
import { PageResultSchema, pagePass, type PageStatus } from './pages.ts'

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const ProblemSchema = z.strictObject({
  rule: z.string(),
  url: z.string(),
  // The quote's result on its page (QuoteResult, less the found ones).
  result: z.enum(['missing', 'unreachable', 'plain-html']),
  // Why the page couldn't be read, for `unreachable`.
  reason: z.string().optional(),
})
export type QuoteProblem = z.infer<typeof ProblemSchema>

const ModeResultSchema = z.strictObject({
  passed: z.boolean(),
  by: z.enum(CHECKED_BY),
  hash: z.string(),
  varied: z.literal(true).optional(),
  problems: z.array(ProblemSchema),
})
export type ModeResult = z.infer<typeof ModeResultSchema>

// One run's verdict on each card it checked, before it's merged into the
// status file. It holds card ids, rules, page addresses and hashes, never
// issuer text, so the workflows can keep it as an artifact and re-merge it
// into the newest status file when a push races another run's.
export const RunResultsSchema = z.strictObject({
  version: z.literal(1),
  day: Day,
  run: z.enum(['full', 'offers', 'hand']),
  cards: z.array(
    z.strictObject({
      id: z.string(),
      offers: ModeResultSchema.optional(),
      full: ModeResultSchema.optional(),
    }),
  ),
  // The weekly run's and hand checks' pages (pages.ts); Thursday's has none.
  pages: z.array(PageResultSchema).optional(),
})
export type RunResults = z.infer<typeof RunResultsSchema>
export type CardResult = RunResults['cards'][number]

const FOUND = new Set(['shown', 'varies'])

// A card passes a mode when every one of its quotes of that kind was found
// on what its page shows, in the first read or the full-browser one; then
// the day it shows moves. A quote missing, on a page that couldn't be read,
// or found only in a plain HTML read fails it, and the card keeps its
// earlier date. Earning lines that changed around the quotes don't fail it:
// the report flags them for a person.
function modeResult(
  card: Card,
  mode: CheckMode,
  report: SourcesReport,
  browserPages: ReadonlySet<string>,
): ModeResult | undefined {
  const quotes = checkedQuotes(card, mode)
  if (quotes.length === 0) return undefined
  const problems: QuoteProblem[] = []
  let browser = false
  for (const q of quotes) {
    const found = report.checkedQuotes.find(
      (c) =>
        c.cardId === card.id &&
        c.rule === q.rule &&
        c.url === q.url &&
        c.quote === q.quote,
    )
    const result = found?.result ?? 'unreachable'
    if (FOUND.has(result)) {
      if (browserPages.has(pageKey(q.url))) browser = true
      continue
    }
    const reason = report.unreachable.find(
      (u) => u.url === pageKey(q.url),
    )?.reason
    problems.push({
      rule: q.rule,
      url: q.url,
      result: result as QuoteProblem['result'],
      ...(result === 'unreachable' && reason !== undefined ? { reason } : {}),
    })
  }
  const varied =
    mode === 'offers' && report.varyingOffers.some((v) => v.cardId === card.id)
  return {
    passed: problems.length === 0,
    by: browser ? 'browser' : 'automatic',
    hash: quotesHash(card, mode),
    ...(varied ? { varied: true as const } : {}),
    problems,
  }
}

// `catalog` must be the one the run checked (withPerkEvidence). The Monday
// run checks every quote, so it gives each card both verdicts; the Thursday
// run only the offers one. `browserPages`: the pages read in a full browser
// after the first read failed.
export function cardResults(
  catalog: Catalog,
  report: SourcesReport,
  run: CheckMode,
  day: string,
  browserPages: ReadonlySet<string> = new Set(),
): RunResults {
  const checked = new Set(report.checked)
  const cards: CardResult[] = []
  for (const card of catalog.cards) {
    if (!checked.has(card.id)) continue
    const offers = modeResult(card, 'offers', report, browserPages)
    const full =
      run === 'full'
        ? modeResult(card, 'full', report, browserPages)
        : undefined
    if (offers || full)
      cards.push({
        id: card.id,
        ...(offers ? { offers } : {}),
        ...(full ? { full } : {}),
      })
  }
  return { version: 1, day, run, cards }
}

// A person re-read every page of these cards in Chrome and found every
// quote (`yarn check-sources --hand`).
export function handResults(
  catalog: Catalog,
  ids: readonly string[],
  day: string,
): RunResults {
  const cards = ids.map((id): CardResult => {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(`Unknown card id: ${id}`)
    const pass = (mode: CheckMode): ModeResult | undefined =>
      checkedQuotes(card, mode).length === 0
        ? undefined
        : {
            passed: true,
            by: 'hand',
            hash: quotesHash(card, mode),
            problems: [],
          }
    const offers = pass('offers')
    const full = pass('full')
    return {
      id,
      ...(offers ? { offers } : {}),
      ...(full ? { full } : {}),
    }
  })
  return { version: 1, day: day, run: 'hand', cards }
}

function merged(
  sets: CheckPass[],
  result: ModeResult | undefined,
  day: string,
): CheckPass[] {
  if (!result?.passed) return sets
  const { hash, by } = result
  const varied = result.varied ? day : sets.find((p) => p.hash === hash)?.varied
  return keepPass(sets, {
    passed: day,
    hash,
    by,
    ...(varied === undefined ? {} : { varied }),
  })
}

// The status after a run: each card that passed gets the run's day on the
// quotes the run read; its other sets, and cards that didn't pass, keep
// theirs. With `known`, a card no longer in the catalog leaves `cards`, and
// its passes stay in `earlier` for commits that have it.
export function applyResults(
  previous: SourceStatus,
  results: RunResults,
  known?: ReadonlySet<string>,
): SourceStatus {
  const ran = new Map(results.cards.map((r) => [r.id, r]))
  return statusFrom(
    [
      ...Object.keys(previous.cards),
      ...Object.keys(previous.earlier ?? {}),
      ...ran.keys(),
    ],
    (id, mode) =>
      merged(passSets(previous, id, mode), ran.get(id)?.[mode], results.day),
    (id) => known?.has(id) ?? (ran.has(id) || previous.cards[id] !== undefined),
  )
}

export function recordStatus(
  catalog: Catalog,
  report: SourcesReport,
  mode: CheckMode,
  today: string,
  previous: SourceStatus = { version: 1, cards: {} },
  browserPages: ReadonlySet<string> = new Set(),
): SourceStatus {
  return applyResults(
    previous,
    cardResults(catalog, report, mode, today, browserPages),
    new Set(catalog.cards.map((c) => c.id)),
  )
}

const entry = (p: CheckPass): CheckPass => ({
  passed: p.passed,
  hash: p.hash,
  by: p.by,
  ...(p.varied === undefined ? {} : { varied: p.varied }),
})

// checks/sources.json: each card's newest passes, cards by id and each
// entry's keys in one order, so a run changes only the lines whose dates
// moved. Released commits parse it strictly: no new fields.
export function formatStatus(status: SourceStatus): string {
  const cards = Object.fromEntries(
    Object.keys(status.cards)
      .sort()
      .map((id) => {
        const c = status.cards[id] ?? {}
        return [
          id,
          {
            ...(c.offers ? { offers: entry(c.offers) } : {}),
            ...(c.full ? { full: entry(c.full) } : {}),
          },
        ]
      }),
  )
  return `${JSON.stringify({ version: 1, cards }, null, 2)}\n`
}

// checks/passes.json: the same with every set kept, the newest included.
export function formatPasses(status: SourceStatus): string {
  const ids = [
    ...new Set([
      ...Object.keys(status.cards),
      ...Object.keys(status.earlier ?? {}),
    ]),
  ].sort()
  const file: PassesFile = { version: 1, cards: {} }
  for (const id of ids) {
    const offers = passSets(status, id, 'offers').map(entry)
    const full = passSets(status, id, 'full').map(entry)
    file.cards[id] = {
      ...(offers.length > 0 ? { offers } : {}),
      ...(full.length > 0 ? { full } : {}),
    }
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

// The verdict the run's own mode decides the date by: the full one on
// Mondays and for hand checks, the offers one on Thursdays.
export const runVerdict = (
  results: RunResults,
  card: CardResult,
): ModeResult | undefined =>
  results.run === 'offers' ? card.offers : (card.full ?? card.offers)

export const unchecked = (results: RunResults): CardResult[] =>
  results.cards.filter((c) => runVerdict(results, c)?.passed !== true)

// The day a person last re-read this card in Chrome (`--hand`) and found
// every quote the run checked, however long ago; null without one.
export function handCheck(
  results: RunResults,
  card: CardResult,
  status: SourceStatus | undefined,
): string | null {
  const verdict = runVerdict(results, card)
  const mode: CheckMode =
    results.run === 'offers' || card.full === undefined ? 'offers' : 'full'
  const pass = verdict && passOf(status, card.id, mode, verdict.hash)
  return pass?.by === 'hand' ? pass.passed : null
}

// The cards that make the run red: every card whose shown date would be
// older than this run (Collin's rule, 2026-12-11; the deploy guard,
// scripts/shown-dates.ts, holds dates to it too): not checked, and not
// re-read by hand on or after the run's day. Cards the scheduled reads can't
// check (PNC, PenFed) are asked for by hand each run, not at the next deploy.
export const failing = (
  results: RunResults,
  status: SourceStatus | undefined,
): CardResult[] =>
  unchecked(results).filter(
    (c) => (handCheck(results, c, status) ?? '') < results.day,
  )

// The same for pages: read by the run without finding every quote, and not
// passed since.
export const failingPages = (
  results: RunResults,
  status: PageStatus | undefined,
): string[] =>
  (results.pages ?? [])
    .filter(
      (p) => !p.passed && (pagePass(p, status)?.passed ?? '') < results.day,
    )
    .map((p) => p.url)

// The command that records a hand check of these cards.
export const handCheckCommand = (ids: readonly string[]): string =>
  `gh workflow run hand-check.yml -f cards=${ids.join(',')}`

const handNote = (day: string | null) =>
  day === null ? '' : ` (hand-checked on ${shortDate(day)})`

const PROBLEM: Record<QuoteProblem['result'], string> = {
  missing: 'not on the page',
  unreachable: "page couldn't be read",
  'plain-html': 'only in the plain HTML, not confirmed as shown',
}

// One line per page and kind of problem: "`base`, `annual_fee`: page
// couldn't be read (HTTP 403), https://…".
export function problemLines(problems: readonly QuoteProblem[]): string[] {
  const groups = new Map<string, QuoteProblem[]>()
  for (const p of problems) {
    const key = `${p.url}\n${p.result}\n${p.reason ?? ''}`
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  return [...groups.values()].map((ps) => {
    const p = ps[0] as QuoteProblem
    return `${[...new Set(ps.map((q) => `\`${q.rule}\``))].join(', ')}: ${PROBLEM[p.result]}${p.reason === undefined ? '' : ` (${p.reason})`}, ${p.url}`
  })
}

// The report's summary of which cards' dates moved, and the cards that
// keep an earlier date with each quote that stopped them.
export function formatResults(
  results: RunResults,
  status?: SourceStatus,
): string {
  const failed = unchecked(results)
  const passed = results.cards.length - failed.length
  const byKind = (kind: CheckedBy) =>
    results.cards.filter((c) => {
      const v = runVerdict(results, c)
      return v?.passed === true && v.by === kind
    }).length
  const out = [
    '## Checked dates',
    '',
    `${String(passed)} of ${String(results.cards.length)} cards passed: every quote checked was found, so their checked date moves to ${results.day} (${String(byKind('automatic'))} on the first read, ${String(byKind('browser'))} in a full browser after the first read failed).`,
  ]
  if (failed.length > 0) {
    out.push(
      '',
      `### Cards not checked this run (${String(failed.length)})`,
      '',
      "Each keeps its earlier checked date, older than this run's, which a deploy or release won't ship. Re-read its pages in Chrome; when every quote is there, record it, or fix the card if one isn't.",
    )
    const red = failing(results, status).map((c) => c.id)
    if (red.length > 0) out.push('', `\`${handCheckCommand(red)}\``)
    out.push('')
    for (const c of failed) {
      out.push(`- **${c.id}**${handNote(handCheck(results, c, status))}`)
      for (const line of problemLines(runVerdict(results, c)?.problems ?? []))
        out.push(`  - ${line}`)
    }
  }
  if (results.pages !== undefined && results.pages.length > 0) {
    const ok = results.pages.filter((p) => p.passed).length
    out.push(
      '',
      `${String(ok)} of ${String(results.pages.length)} pages passed: every quote stored for them was found.`,
    )
  }
  return `${out.join('\n')}\n`
}
