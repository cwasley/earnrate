import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { loadCatalog } from '../data/load.ts'
import { shortDate } from '../engine/text.ts'
import type { Catalog } from '../schema/catalog.ts'
import { fnv1a64, OFFER_CHECK_RULES } from '../schema/checks.ts'
import { sourceUrls, type OtherSource, type SourcesReport } from './check.ts'
import { citedPages, readSourceFiles, weeklySources } from './coverage.ts'
import { pageKey } from './text.ts'
import { handPages, historyPages, WAYS, type Way } from './ways.ts'
import { monday } from './weekly.ts'

const Day = z.iso.date()
const Hash = z.string().regex(/^[0-9a-f]{16}$/)

// checks/pages.json on the source-checks branch: when each cited page last
// passed, never page text. Kept apart from sources.json, whose strict schema
// older checkouts parse. Not strict, so a later field can't break a reader.
export const PageStatusSchema = z.object({
  version: z.literal(1),
  pages: z.record(
    z.string(),
    z.object({ passed: Day, way: z.enum(WAYS), hash: Hash }),
  ),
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
  files: string[]
  // The cards that list the page: a hand check of one covers it.
  cards: string[]
  quotes: PageQuote[]
  hash: string
}

const PAGE_QUOTES = 'page-quotes.yaml'
const byHand = new Map(handPages.map((p) => [pageKey(p.url), p]))
const history = new Set(historyPages.map((p) => pageKey(p.url)))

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
    .map(([url, cited]) => {
      const hand = byHand.get(url)
      const found = quotes.get(url) ?? []
      return {
        url,
        way: hand?.way ?? 'automatic',
        ...(hand ? { compare: hand.compare } : {}),
        files: [...cited].filter((f) => f !== PAGE_QUOTES).sort(),
        cards: cards.get(url) ?? [],
        quotes: found,
        hash: pageHash(found, hand?.compare),
      }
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
    ...[...byHand.keys(), ...history]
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
  const named = new Set(urls.map(pageKey))
  for (const url of named)
    if (!pages.some((p) => p.url === url))
      throw new Error(`No data cites this page: ${url}`)
  return pages
    .filter((p) => named.has(p.url) || p.cards.some((c) => cards.includes(c)))
    .map(({ url, hash }) => ({ url, way: handWay(url), hash, passed: true }))
}

// Each page that passed gets the run's day; the rest keep theirs, and a date
// never moves back. With `known`, pages no longer cited drop out.
export function applyPages(
  previous: PageStatus,
  results: readonly PageResult[],
  day: string,
  known?: ReadonlySet<string>,
): PageStatus {
  const pages: PageStatus['pages'] = {}
  for (const [url, entry] of Object.entries(previous.pages))
    if (!known || known.has(url)) pages[url] = entry
  for (const { url, way, hash, passed } of results) {
    if (!passed || (known && !known.has(url))) continue
    const before = pages[url]
    if (before && before.passed > day) continue
    pages[url] = { passed: day, way, hash }
  }
  return {
    version: 1,
    pages: Object.fromEntries(
      Object.entries(pages).sort(([a], [b]) => a.localeCompare(b)),
    ),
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
  const entry = page && status?.pages[page.url]
  return entry && entry.hash === page.hash ? entry.passed : null
}

// Hand checks alone don't count: until a weekly run has written its pages,
// there is nothing to hold the rest to.
export const weeklyRunRecorded = (status: PageStatus | undefined): boolean =>
  Object.values(status?.pages ?? {}).some((p) => p.way === 'automatic')

export const MAX_PAGE_AGE_DAYS = 7
const age = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000

export function stalePages(
  pages: readonly CitedPage[],
  status: PageStatus,
  today: string,
): { page: CitedPage; why: string }[] {
  return pages.flatMap((page) => {
    const entry = status.pages[page.url]
    const why =
      entry === undefined
        ? 'no check on record'
        : entry.hash !== page.hash
          ? 'what earnrate quotes from it changed since its last check'
          : age(entry.passed, today) > MAX_PAGE_AGE_DAYS
            ? `last checked ${shortDate(entry.passed)}`
            : null
    return why === null ? [] : [{ page, why }]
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
      "When every quote is on the page, record it. A card's check records its pages too, so use `cards` for a page a card lists, once all of that card's pages are read:",
      '',
      ...recordCommands(listed).map((c) => `    ${c}`),
      '',
    )
  if (!automatic)
    out.push("Monday's automatic check isn't on record yet this week.", '')
  return out.join('\n')
}

function recordCommands(pages: readonly CitedPage[]): string[] {
  const cards = [...new Set(pages.flatMap((p) => p.cards))].sort()
  const rest = pages.filter((p) => p.cards.length === 0).map((p) => p.url)
  return [
    ...(cards.length > 0
      ? [`gh workflow run hand-check.yml -f cards=${cards.join(',')}`]
      : []),
    ...(rest.length > 0 ? [pagesCommand(rest)] : []),
  ]
}
