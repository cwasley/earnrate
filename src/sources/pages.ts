import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { loadCatalog } from '../data/load.ts'
import { shortDate } from '../engine/text.ts'
import type { Catalog } from '../schema/catalog.ts'
import { fnv1a64, keepPass, OFFER_CHECK_RULES } from '../schema/checks.ts'
import { sourceUrls, type OtherSource, type SourcesReport } from './check.ts'
import { citedPages, readSourceFiles, weeklySources } from './coverage.ts'
import { pageKey } from './text.ts'
import {
  handPages,
  handViews,
  historyPages,
  pageUpdates,
  WAYS,
  type Way,
} from './ways.ts'
import { monday } from './weekly.ts'

const Day = z.iso.date()
const Hash = z.string().regex(/^[0-9a-f]{16}$/)

// checks/pages.json on the source-checks branch: when each cited page last
// passed, never page text. Kept apart from sources.json, whose strict schema
// older checkouts parse. Not strict, so a later field can't break a reader.
const PagePassSchema = z.object({
  passed: Day,
  way: z.enum(WAYS),
  hash: Hash,
})
type PagePass = z.infer<typeof PagePassSchema>
export const PageStatusSchema = z.object({
  version: z.literal(1),
  pages: z.record(z.string(), PagePassSchema),
  // Each page's passes on what was compared before, newest first, for a
  // commit whose quotes aren't main's. A page main no longer cites has all of
  // its passes here.
  earlier: z.record(z.string(), z.array(PagePassSchema)).optional(),
  // Pages with no pass on what's compared now, and the day a recorded check
  // first saw each that way. Without it one could wait forever.
  waiting: z.record(z.string(), Day).optional(),
})
export type PageStatus = z.infer<typeof PageStatusSchema>

export const PageResultSchema = z.strictObject({
  url: z.string(),
  way: z.enum(WAYS),
  hash: Hash,
  passed: z.boolean(),
})
export type PageResult = z.infer<typeof PageResultSchema>

export type PageQuote = {
  owner: string
  rule: string
  quote: string
  in_popup: boolean
  in_collapsed: boolean
}
export type CitedPage = {
  url: string
  way: Way
  compare?: string
  // What to do when it was replaced, not just unread (pageUpdates).
  update?: string
  files: string[]
  // The cards that list the page: a hand check of one covers it.
  cards: string[]
  quotes: PageQuote[]
  hash: string
}

const PAGE_QUOTES = 'page-quotes.yaml'
const byHand = new Map(handPages.map((p) => [pageKey(p.url), p]))
const history = new Set(historyPages.map((p) => pageKey(p.url)))
const updates = new Map(pageUpdates.map((p) => [pageKey(p.url), p.update]))
const viewUrl = (v: { url: string; view: string }) =>
  `${pageKey(v.url)}#${v.view}`

export const handWay = (url: string): Exclude<Way, 'automatic'> =>
  byHand.get(pageKey(url))?.way ?? 'chrome'

function pageHash(quotes: PageQuote[], compare = ''): string {
  return fnv1a64(
    [
      compare,
      ...new Set(
        quotes
          .map((q) =>
            JSON.stringify([
              q.quote,
              q.in_popup,
              q.in_collapsed,
              OFFER_CHECK_RULES.has(q.rule),
            ]),
          )
          .sort(),
      ),
    ].join('\n'),
  )
}

// Every page the data cites, with how it's checked and what is compared.
// `catalog` and `others` are weeklySources'.
export function weeklyPages(
  files: ReadonlyMap<string, unknown>,
  catalog: Catalog,
  others: OtherSource[],
): CitedPage[] {
  const quotes = new Map<string, PageQuote[]>()
  for (const owner of [...catalog.cards, ...others])
    for (const e of owner.evidence) {
      const key = pageKey(e.url)
      quotes.set(key, [
        ...(quotes.get(key) ?? []),
        {
          owner: owner.id,
          rule: e.rule,
          quote: e.quote,
          in_popup: e.in_popup === true,
          in_collapsed: e.in_collapsed === true,
        },
      ])
    }
  const cards = sourceUrls(catalog)
  return [...citedPages(files)]
    .filter(([url]) => !history.has(url))
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([url, cited]): CitedPage[] => {
      const hand = byHand.get(url)
      const found = quotes.get(url) ?? []
      const update = updates.get(url)
      const page: CitedPage = {
        url,
        way: hand?.way ?? 'automatic',
        ...(hand ? { compare: hand.compare } : {}),
        ...(update === undefined ? {} : { update }),
        files: [...cited].filter((f) => f !== PAGE_QUOTES).sort(),
        cards: cards.get(url) ?? [],
        quotes: found,
        hash: pageHash(found, hand?.compare),
      }
      return [
        page,
        ...handViews
          .filter((v) => pageKey(v.url) === url)
          .map((v): CitedPage => ({
            url: viewUrl(v),
            way: 'chrome',
            compare: v.compare,
            files: page.files,
            cards: [],
            quotes: [],
            hash: pageHash([], v.compare),
          })),
      ]
    })
}

export async function loadWeeklyPages(): Promise<CitedPage[]> {
  const { catalog, others } = weeklySources(await loadCatalog())
  return weeklyPages(await readSourceFiles(), catalog, others)
}

// A page with no weekly way: an automatic one the run doesn't read, or has
// nothing to compare on. Entries in ways.ts that no data cites any more, or
// that call a page history while a live file cites it, are errors too.
export function pagesWithoutWay(
  files: ReadonlyMap<string, unknown>,
  catalog: Catalog,
  others: OtherSource[],
): string[] {
  const read = sourceUrls(catalog, undefined, others)
  const cited = citedPages(files)
  return [
    ...weeklyPages(files, catalog, others)
      .filter((p) => p.way === 'automatic')
      .flatMap((p) =>
        !read.has(p.url)
          ? [
              `${p.url} (${p.files.join(', ')}): the weekly check never reads it`,
            ]
          : p.quotes.length === 0
            ? [
                `${p.url} (${p.files.join(', ')}): no stored quote to look for (data/page-quotes.yaml)`,
              ]
            : [],
      ),
    ...weeklyPages(files, catalog, others)
      .filter((p) => p.files.length === 0)
      .map((p) => `${p.url}: quoted in ${PAGE_QUOTES}, but no data cites it`),
    ...[
      ...byHand.keys(),
      ...history,
      ...updates.keys(),
      ...handViews.map((v) => pageKey(v.url)),
    ]
      .filter((url) => !cited.has(url))
      .map((url) => `${url}: in src/sources/ways.ts, but no data cites it`),
    ...[...history]
      .filter((url) =>
        [...(cited.get(url) ?? [])].some((f) => f !== 'changes.yaml'),
      )
      .map((url) => `${url}: called history, but live data cites it`),
  ]
}

const FOUND = new Set(['shown', 'varies'])

// The run's verdict on each automatic page it read: every quote stored for it
// found. `report` must cover every owner, not only the run's cards: a page
// can back an Amex card and something the other part of the run checks.
export function pageResults(
  pages: readonly CitedPage[],
  report: SourcesReport,
): PageResult[] {
  const checked = new Map<string, SourcesReport['checkedQuotes']>()
  for (const q of report.checkedQuotes) {
    const key = pageKey(q.url)
    checked.set(key, [...(checked.get(key) ?? []), q])
  }
  return pages
    .filter((p) => p.way === 'automatic')
    .map(({ url, way, hash }) => {
      const found = checked.get(url) ?? []
      return {
        url,
        way,
        hash,
        passed: found.length > 0 && found.every((q) => FOUND.has(q.result)),
      }
    })
}

// Pages a person re-read: those named, and every page of the cards named.
export function handPageResults(
  pages: readonly CitedPage[],
  cards: readonly string[],
  urls: readonly string[],
): PageResult[] {
  const named = new Set(
    urls.map((url) => (pages.some((p) => p.url === url) ? url : pageKey(url))),
  )
  for (const url of named)
    if (!pages.some((p) => p.url === url))
      throw new Error(`No data cites this page: ${url}`)
  return pages
    .filter((p) => named.has(p.url) || p.cards.some((c) => cards.includes(c)))
    .map(({ url, hash }) => ({ url, way: handWay(url), hash, passed: true }))
}

// The page's last pass on exactly what's compared on it.
export const pagePass = (
  { url, hash }: Pick<CitedPage, 'url' | 'hash'>,
  status: PageStatus | undefined,
): PagePass | undefined => pageSets(status, url).find((p) => p.hash === hash)

const pageSets = (status: PageStatus | undefined, url: string): PagePass[] => {
  const newest = status?.pages[url]
  return [...(newest ? [newest] : []), ...(status?.earlier?.[url] ?? [])]
}

// Each page that passed gets the run's day on what the run compared; its
// other sets, and the rest, keep theirs. With `cited`, pages no longer cited
// leave `pages`, and those without a pass on what's compared now start
// waiting, or go on.
export function applyPages(
  previous: PageStatus,
  results: readonly PageResult[],
  day: string,
  cited?: readonly CitedPage[],
): PageStatus {
  const known = cited && new Set(cited.map((p) => p.url))
  const ran = new Map(results.map((r) => [r.url, r]))
  const pages: PageStatus['pages'] = {}
  const earlier: NonNullable<PageStatus['earlier']> = {}
  const urls = new Set([
    ...Object.keys(previous.pages),
    ...Object.keys(previous.earlier ?? {}),
    ...ran.keys(),
  ])
  for (const url of [...urls].sort((a, b) => a.localeCompare(b))) {
    const run = ran.get(url)
    const before = pageSets(previous, url)
    const sets = run?.passed
      ? keepPass(before, { passed: day, way: run.way, hash: run.hash })
      : before
    const listed = known?.has(url) ?? (run || previous.pages[url]) !== undefined
    if (listed && sets[0]) pages[url] = sets[0]
    const rest = listed ? sets.slice(1) : sets
    if (rest.length > 0) earlier[url] = rest
  }
  const waiting = cited
    ? Object.fromEntries(
        cited
          .filter((p) => pages[p.url]?.hash !== p.hash)
          .map((p) => [p.url, previous.waiting?.[p.url] ?? day]),
      )
    : previous.waiting
  return {
    version: 1,
    pages,
    ...(Object.keys(earlier).length > 0 ? { earlier } : {}),
    ...(waiting && Object.keys(waiting).length > 0 ? { waiting } : {}),
  }
}

export async function loadPageStatus(
  file: string | null,
): Promise<PageStatus | undefined> {
  if (file === null) return undefined
  try {
    return PageStatusSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT')
      return undefined
    throw e
  }
}

export const pagesFileBeside = (sourcesFile: string): string =>
  path.join(path.dirname(sourcesFile), 'pages.json')

// The day the page last passed on the quotes stored for it now.
export function pageCheckedOn(
  page: CitedPage | undefined,
  status: PageStatus | undefined,
): string | null {
  return (page && pagePass(page, status)?.passed) ?? null
}

// Hand checks alone don't count: until a weekly run has written its pages,
// there is nothing to hold the rest to.
export const weeklyRunRecorded = (status: PageStatus | undefined): boolean =>
  Object.values(status?.pages ?? {}).some((p) => p.way === 'automatic')

export const MAX_PAGE_AGE_DAYS = 7
const age = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000

export type StalePage = { page: CitedPage; why: string; overdue: boolean }

// Overdue: more than 7 days since it last passed or, when it has no pass on
// what's quoted now, since a recorded check first saw it that way. Until
// then such a page is only named, so a fix to a wrong rate isn't held up. A
// pass on quotes main has moved on from, or gone back to, counts for its 7
// days, and after them the page is one with no pass.
export function stalePages(
  pages: readonly CitedPage[],
  status: PageStatus,
  today: string,
): StalePage[] {
  return pages.flatMap((page) => {
    const entry = status.pages[page.url]
    const own = pagePass(page, status)
    const passed =
      own && (own === entry || age(own.passed, today) <= MAX_PAGE_AGE_DAYS)
        ? own.passed
        : undefined
    const since = passed ?? status.waiting?.[page.url]
    const overdue = since !== undefined && age(since, today) > MAX_PAGE_AGE_DAYS
    if (passed !== undefined)
      return overdue
        ? [{ page, why: `last checked ${shortDate(passed)}`, overdue }]
        : []
    const why = entry
      ? 'what earnrate quotes from it changed since its last check'
      : 'no check on record'
    return [
      {
        page,
        why:
          since === undefined
            ? why
            : `${why}, waiting since ${shortDate(since)}`,
        overdue,
      },
    ]
  })
}

export const pagesCommand = (urls: readonly string[]): string =>
  `gh workflow run hand-check.yml -f pages='${urls.join(' ')}'`

export function pagesDue(
  pages: readonly CitedPage[],
  status: PageStatus | undefined,
  today: string,
): CitedPage[] {
  const week = monday(today)
  return pages.filter((p) => (pageCheckedOn(p, status) ?? '') < week)
}

function pageEntry(p: CitedPage): string[] {
  const out = [
    `- ${p.url} (${p.cards.length > 0 ? p.cards.join(', ') : p.files.join(', ')})${p.compare === undefined ? '' : `: ${p.compare}`}`,
  ]
  const seen = [...new Set(p.quotes.map((q) => q.quote))]
  for (const quote of seen) out.push(`  - "${quote}"`)
  if (p.update !== undefined) out.push(`  - ${p.update}.`)
  return out
}

// The week's pages a person opens: Collin's, Claude's in Chrome, then the
// automatic ones the run read without finding everything. `automatic: false`
// when Monday's run hasn't finished, so its pages aren't all listed as due.
export function formatTodo(
  due: readonly CitedPage[],
  { automatic }: { automatic: boolean },
): string {
  const out = ['## Pages to open by hand this week', '']
  const group = (title: string, pages: readonly CitedPage[]) => {
    if (pages.length === 0) return
    out.push(`### ${title}`, '', ...pages.flatMap(pageEntry), '')
  }
  group(
    'Collin',
    due.filter((p) => p.way === 'collin'),
  )
  group(
    'Claude, in Chrome',
    due.filter((p) => p.way === 'chrome'),
  )
  const failed = automatic ? due.filter((p) => p.way === 'automatic') : []
  group("Claude, in Chrome: the automatic check didn't pass them", failed)
  const listed = [...due.filter((p) => p.way !== 'automatic'), ...failed]
  if (listed.length === 0)
    out.push('None: every page has passed this week.', '')
  else
    out.push(
      'When every quote is on the page, record it. `cards` marks every page of those cards checked, so read them all first; `pages` marks only the pages named:',
      '',
      ...recordCommands(listed).map((c) => `    ${c}`),
      '',
    )
  if (!automatic)
    out.push("Monday's automatic check isn't on record yet this week.", '')
  return out.join('\n')
}

// An automatic page is recorded alone: its cards' check would mark every
// page of every one of them read. A page opened by hand holds its card's
// date too, so it goes with the card.
export function recordCommands(pages: readonly CitedPage[]): string[] {
  const withCard = pages.filter(
    (p) => p.way !== 'automatic' && p.cards.length > 0,
  )
  const cards = [...new Set(withCard.flatMap((p) => p.cards))].sort()
  const rest = pages.filter((p) => !withCard.includes(p)).map((p) => p.url)
  return [
    ...(cards.length > 0
      ? [`gh workflow run hand-check.yml -f cards=${cards.join(',')}`]
      : []),
    ...(rest.length > 0 ? [pagesCommand(rest)] : []),
  ]
}
