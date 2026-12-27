import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  NO_PAGES_YET,
  pagesProblem,
  pagesWarning,
} from '../../scripts/shown-dates.ts'
import { loadCatalog } from '../data/load.ts'
import {
  compareSources,
  formatReport,
  needsHandCheck,
  pagesForBrowser,
  type PageSnapshot,
} from './check.ts'
import {
  citedPages,
  loadPageQuotes,
  readSourceFiles,
  weeklySources,
} from './coverage.ts'
import {
  applyPages,
  formatTodo,
  handPageResults,
  pageCheckedOn,
  pageResults,
  PageStatusSchema,
  pagesDue,
  pagesWithoutWay,
  weeklyPages,
  weeklyRunRecorded,
  type PageStatus,
} from './pages.ts'
import { handPages, historyPages } from './ways.ts'
import { failedSources } from './weekly.ts'

const { catalog, others } = weeklySources(await loadCatalog())
const files = await readSourceFiles()
const pages = weeklyPages(files, catalog, others)
const page = (url: string) => {
  const found = pages.find((p) => p.url === url)
  if (!found) throw new Error(`not cited: ${url}`)
  return found
}
const TPG = 'https://thepointsguy.com/loyalty-programs/monthly-valuations/'
const MSC = handPages[0]?.url ?? ''
const CITI = 'https://www.thankyou.com/pointsTransparency.htm'
const CHASE_FAQ =
  'https://www.chase.com/personal/credit-cards/rewards-category-faq'
const MONDAY = '2026-12-28'

const recorded = (day: string): PageStatus => ({
  version: 1,
  pages: Object.fromEntries(
    pages.map(({ url, way, hash }) => [url, { passed: day, way, hash }]),
  ),
})

describe('every page the data cites has a weekly way', () => {
  it('reads and quotes each automatic page, and lists the rest', () => {
    expect(pagesWithoutWay(files, catalog, others)).toEqual([])
    expect(pages.length).toBeGreaterThan(400)
  })

  it('finds an address under any key', () => {
    const added = new Map([
      ...files,
      ['tax-payments.yaml', { e_file_url: 'https://www.irs.gov/new#top' }],
      ['new.yaml', [{ deep: { any_key: 'See https://example.com/terms.' } }]],
    ])
    expect(pagesWithoutWay(added, catalog, others)).toEqual(
      expect.arrayContaining([
        'https://www.irs.gov/new (tax-payments.yaml): the weekly check never reads it',
        'https://example.com/terms (new.yaml): the weekly check never reads it',
      ]),
    )
  })

  it('refuses a page read with nothing to look for', () => {
    const bare = others.map((o) =>
      o.id === 'page-quotes'
        ? { ...o, evidence: o.evidence.filter((e) => e.url !== TPG) }
        : o,
    )
    expect(pagesWithoutWay(files, catalog, bare)).toEqual([
      `${TPG} (changes.yaml, currencies.yaml): no stored quote to look for (data/page-quotes.yaml)`,
    ])
  })

  it('refuses a stored quote for a page nothing cites any more', () => {
    const url = 'https://www.sofi.com/card/rewards?cardtype=c'
    const without = new Map([
      ...files,
      ['currencies.yaml', []],
      ['changes.yaml', []],
    ])
    expect(pagesWithoutWay(without, catalog, others)).toContain(
      `${url}: quoted in page-quotes.yaml, but no data cites it`,
    )
  })

  it('refuses a page called history that live data cites', () => {
    const url = historyPages[0]?.url ?? ''
    const live = new Map([...files, ['bill-prices.yaml', { url }]])
    expect(pagesWithoutWay(live, catalog, others)).toContain(
      `${url}: called history, but live data cites it`,
    )
  })

  it('has no address a hand check could split', () => {
    for (const p of pages) expect(p.url).not.toMatch(/[\s,']/)
  })

  it('quotes a point value for each currency that cites The Points Guy, the one its note gives', () => {
    const quotes = loadPageQuotes().filter((q) => q.url === TPG)
    const month = quotes.find((q) => q.rule === 'month')?.quote
    const cited = catalog.currencies.filter((c) => c.sources.includes(TPG))
    for (const c of cited) {
      const value = /([\d.]+)¢ is TPG's (\w+ \d{4}) valuation/.exec(
        c.note ?? '',
      )
      expect(month, c.id).toContain(`TPG's ${value?.[2] ?? '?'} monthly`)
      const quoted = quotes.find((q) => q.rule === `range.${c.id}`)?.quote
      expect(Number(quoted?.split(' ').at(-1)), c.id).toBe(Number(value?.[1]))
    }
    expect(quotes).toHaveLength(cited.length + 1)
  })

  it('quotes the ISO list for every country on file, with its currency code', () => {
    const iso = loadPageQuotes().filter((q) => q.url.endsWith('/list-one.xml'))
    expect(
      Object.fromEntries(iso.map((q) => [q.rule, q.quote.split(' ').at(-1)])),
    ).toEqual(catalog.countryCurrencies?.currencies)
  })
})

describe('the record of each page', () => {
  const read = (missing?: string): Map<string, PageSnapshot> =>
    new Map(
      pages.map(({ url, quotes }) => {
        const text = quotes
          .map((q) => q.quote)
          .filter((q) => q !== missing)
          .join(' . ')
        const load = { innerText: text, fullText: text, pageData: '' }
        return [url, { url, ok: true, loads: [load, load] }]
      }),
    )
  const report = (snapshots: Map<string, PageSnapshot>) =>
    compareSources(
      catalog,
      snapshots,
      { version: 1, pages: {} },
      MONDAY,
      undefined,
      others,
    ).report

  it('passes a page only when every quote on it was found', () => {
    const results = pageResults(
      pages,
      report(read('Chase Ultimate Rewards 2.1')),
    )
    expect(results.filter((r) => !r.passed).map((r) => r.url)).toEqual([TPG])
    expect(results).toHaveLength(
      pages.filter((p) => p.way === 'automatic').length,
    )
  })

  it('keeps the earlier day of a page that failed, never moves one back, and drops one no longer cited', () => {
    const before = recorded('2026-12-21')
    before.pages['https://example.com/gone'] = {
      passed: '2026-12-21',
      way: 'automatic',
      hash: '0'.repeat(16),
    }
    const later = page('https://www.sofi.com/card/rewards?cardtype=c')
    before.pages[later.url] = {
      passed: '2026-12-29',
      way: 'chrome',
      hash: later.hash,
    }
    const results = pageResults(
      pages,
      report(read('Chase Ultimate Rewards 2.1')),
    )
    const next = applyPages(before, results, MONDAY, pages)
    expect(next.pages[TPG]?.passed).toBe('2026-12-21')
    expect(next.pages[later.url]?.passed).toBe('2026-12-29')
    expect(next.pages['https://www.delta.com/paywithmiles']?.passed).toBe(
      MONDAY,
    )
    expect(next.pages['https://example.com/gone']).toBeUndefined()
    expect(PageStatusSchema.parse(next)).toEqual(next)
  })

  it("records a hand-checked card's pages, and pages by address, with who opens them", () => {
    const card = catalog.cards.find((c) => c.id === 'chase-prime-visa')
    const results = handPageResults(pages, ['chase-prime-visa'], [`${MSC}#top`])
    expect(results.map((r) => r.url).sort()).toEqual(
      [...new Set([MSC, ...(card?.source_urls ?? [])])].sort(),
    )
    const way = (url: string) => results.find((r) => r.url === url)?.way
    expect(way(MSC)).toBe('chrome')
    expect(way('https://www.amazon.com/primevisa/benefits')).toBe('collin')
    expect(() =>
      handPageResults(pages, [], ['https://example.com/typo']),
    ).toThrow('No data cites this page: https://example.com/typo')
  })

  it("records Citi's other card views apart from the view the run reads", () => {
    const view = page(`${CITI}#other-cards`)
    expect(page(CITI).way).toBe('automatic')
    expect(view.way).toBe('chrome')
    const note = catalog.currencies.find((c) => c.id === 'TYP')?.note ?? ''
    expect(note).toContain(view.compare?.split('Cash back is ')[1])
    const urls = (named: string) =>
      handPageResults(pages, [], [named]).map((r) => r.url)
    expect(urls(view.url)).toEqual([view.url])
    expect(urls(CITI)).toEqual([CITI])
    const results = pageResults(pages, report(read()))
    const next = applyPages({ version: 1, pages: {} }, results, MONDAY, pages)
    expect(next.pages[CITI]?.passed).toBe(MONDAY)
    expect(next.pages[view.url]).toBeUndefined()
    expect(
      formatTodo(pagesDue(pages, next, MONDAY), { automatic: true }),
    ).toContain(view.url)
  })

  it('has a new hash when a quote changes', () => {
    const edited = others.map((o) =>
      o.id === 'page-quotes'
        ? {
            ...o,
            evidence: o.evidence.map((e) =>
              e.quote === 'Bilt 2.2' ? { ...e, quote: 'Bilt 2.3' } : e,
            ),
          }
        : o,
    )
    const next = weeklyPages(files, catalog, edited)
    const changed = next.filter((p) => p.hash !== page(p.url).hash)
    expect(changed.map((p) => p.url)).toEqual([TPG])
    expect(pageCheckedOn(page(TPG), recorded(MONDAY))).toBe(MONDAY)
    expect(pageCheckedOn(changed[0], recorded(MONDAY))).toBe(null)
  })
})

describe('a page keeps its passes on what was compared before', () => {
  const was = { ...page(CHASE_FAQ), hash: 'a'.repeat(16) }
  const now = page(CHASE_FAQ)
  const pass = ({ url, way, hash }: typeof now) => [
    { url, way, hash, passed: true },
  ]
  const others = pages.filter((p) => p.url !== CHASE_FAQ)
  const moved = applyPages(
    applyPages(recorded('2026-12-20'), pass(was), '2026-12-24', [
      ...others,
      was,
    ]),
    pass(now),
    '2026-12-27',
    pages,
  )

  it('so a commit from before main moved finds its own day', () => {
    expect(pageCheckedOn(now, moved)).toBe('2026-12-27')
    expect(pageCheckedOn(was, moved)).toBe('2026-12-24')
    expect(pageCheckedOn({ ...now, hash: 'b'.repeat(16) }, moved)).toBe(null)
    expect(pagesWarning([was], moved, '2026-12-28')).toBe(null)
    expect(PageStatusSchema.parse(moved)).toEqual(moved)
  })

  it('and after its 7 days it counts as one with no pass, as before', () => {
    expect(pagesProblem([was], moved, '2027-01-02')).toBe(null)
    expect(pagesWarning([was], moved, '2027-01-02')).toContain(CHASE_FAQ)
  })

  it('whichever run is merged first, and with the page gone from main', () => {
    const late = applyPages(
      applyPages(recorded('2026-12-20'), pass(now), '2026-12-27', pages),
      pass(was),
      '2026-12-24',
      pages,
    )
    expect(pageCheckedOn(now, late)).toBe('2026-12-27')
    expect(pageCheckedOn(was, late)).toBe('2026-12-24')
    const gone = applyPages(moved, [], '2026-12-28', others)
    expect(gone.pages[CHASE_FAQ]).toBeUndefined()
    expect(pageCheckedOn(now, gone)).toBe('2026-12-27')
    expect(pageCheckedOn(was, gone)).toBe('2026-12-24')
  })
})

describe('the release guard', () => {
  it('holds nothing to a weekly check before one has recorded pages', () => {
    expect(pagesProblem(pages, undefined, MONDAY)).toBe(null)
    const handOnly = applyPages(
      { version: 1, pages: {} },
      handPageResults(pages, ['amex-gold'], [MSC]),
      '2026-12-26',
    )
    expect(weeklyRunRecorded(handOnly)).toBe(false)
    expect(pagesProblem(pages, handOnly, MONDAY)).toBe(null)
    expect(NO_PAGES_YET).toContain('checks/pages.json')
  })

  it('passes for 7 days after a check, and no longer', () => {
    expect(pagesProblem(pages, recorded(MONDAY), '2027-01-04')).toBe(null)
    expect(pagesProblem(pages, recorded(MONDAY), '2027-01-05')).toContain(
      `${String(pages.length)} page(s) the data cites have no passing check in the last 7 days:`,
    )
  })

  const changed = (status: PageStatus, url: string, passed: string) => {
    status.pages[url] = { passed, way: page(url).way, hash: '0'.repeat(16) }
    return status
  }
  const without = (status: PageStatus, url: string): PageStatus => ({
    ...status,
    pages: Object.fromEntries(
      Object.entries(status.pages).filter(([u]) => u !== url),
    ),
  })

  it('lets an urgent quote change through with a warning, even on a page Monday failed', () => {
    const status = changed(recorded(MONDAY), CHASE_FAQ, '2026-12-21')
    expect(pagesProblem(pages, status, '2026-12-29')).toBe(null)
    const warning = pagesWarning(pages, status, '2026-12-29') ?? ''
    expect(warning).toContain('1 page(s) have no passing check yet')
    expect(warning).toContain('what earnrate quotes from it changed')
  })

  it('prints a command that records only the automatic page, not the cards on it', () => {
    expect(page(CHASE_FAQ).cards.length).toBeGreaterThan(1)
    const status = changed(recorded(MONDAY), CHASE_FAQ, MONDAY)
    const warning = pagesWarning(pages, status, '2026-12-29')
    expect(warning).toContain(`-f pages='${CHASE_FAQ}'`)
    expect(warning).not.toContain('-f cards=')
  })

  it('fails on a pass 8 days old, with the command for a page opened by hand', () => {
    const status = recorded(MONDAY)
    const prime = 'https://www.amazon.com/primevisa/benefits'
    status.pages[prime] = {
      passed: '2026-12-21',
      way: 'collin',
      hash: page(prime).hash,
    }
    expect(pagesProblem(pages, status, MONDAY)).toBe(null)
    const problem = pagesProblem(pages, status, '2026-12-29') ?? ''
    expect(problem).toContain('1 page(s)')
    expect(problem).toContain(
      `${prime} (Collin opens it; chase-prime-visa): last checked Dec 21, 2026`,
    )
    expect(problem).toContain('-f cards=chase-prime-visa')
    expect(pagesWarning(pages, status, '2026-12-29')).toBe(null)
  })

  it('fails on a page left unrecorded, or changed and never re-read, more than 7 days after a check first saw it', () => {
    const unrecorded = without(recorded(MONDAY), MSC)
    const before = changed(unrecorded, TPG, MONDAY)
    expect(pagesProblem(pages, before, MONDAY)).toBe(null)
    expect(pagesWarning(pages, before, MONDAY)).toContain('2 page(s)')

    const later = (status: PageStatus, day: string) =>
      applyPages(
        status,
        pages
          .filter((p) => p.url !== MSC && p.url !== TPG)
          .map(({ url, way, hash }) => ({ url, way, hash, passed: true })),
        day,
        pages,
      )
    const second = later(later(before, MONDAY), '2027-01-04')
    expect(second.waiting).toEqual({ [MSC]: MONDAY, [TPG]: MONDAY })
    expect(PageStatusSchema.parse(second)).toEqual(second)
    expect(pagesProblem(pages, second, '2027-01-04')).toBe(null)
    const problem = pagesProblem(pages, second, '2027-01-05')
    expect(problem).toContain('2 page(s)')
    expect(problem).toContain(
      `${MSC} (opened in Chrome; cruise-lines.yaml): no check on record, waiting since Dec 28, 2026`,
    )

    const read = applyPages(
      second,
      handPageResults(pages, [], [MSC, TPG]),
      '2027-01-05',
      pages,
    )
    expect(read.waiting).toBeUndefined()
    expect(pagesProblem(pages, read, '2027-01-05')).toBe(null)
  })

  it("says to update the data for a new month at The Points Guy, in the guard, the to-do and Monday's report", () => {
    const status = recorded(MONDAY)
    status.pages[TPG] = {
      passed: '2026-12-21',
      way: 'automatic',
      hash: page(TPG).hash,
    }
    const say = 'update the data from it'
    expect(pagesProblem(pages, status, '2026-12-29')).toContain(say)
    expect(
      formatTodo(pagesDue(pages, status, MONDAY), { automatic: true }),
    ).toContain(say)
    const load = { innerText: 'gone', fullText: 'gone', pageData: '' }
    const { report } = compareSources(
      catalog,
      new Map([[TPG, { url: TPG, ok: true, loads: [load, load] }]]),
      { version: 1, pages: {} },
      MONDAY,
      new Set(['page-quotes']),
      others,
    )
    expect(formatReport(report, MONDAY).split(say)).toHaveLength(2)
  })
})

it('never tries a page opened by hand again, or lists it as one the check failed on', () => {
  const report = compareSources(
    catalog,
    new Map([
      [MSC, { url: MSC, ok: false, reason: 'opened by hand', byHand: true }],
    ]),
    { version: 1, pages: {} },
    MONDAY,
    new Set(['cruise-lines']),
    others,
  ).report
  expect(report.unreachable.map((u) => u.url)).toContain(MSC)
  expect(pagesForBrowser(report)).not.toContain(MSC)
  expect(Object.keys(failedSources(report, new Map()))).not.toContain(MSC)
  expect(formatReport(report, MONDAY)).not.toContain(`- ${MSC}`)
  expect(needsHandCheck(report)).toBe(true)
})

describe('the weekly to-do', () => {
  it('lists the pages opened by hand until they are recorded that week', () => {
    const status = recorded('2026-12-27')
    const due = pagesDue(pages, status, MONDAY)
    expect(due).toHaveLength(pages.length)
    const before = formatTodo(due, { automatic: false })
    for (const p of handPages) expect(before).toContain(p.url)
    expect(before).not.toContain(TPG)
    expect(before).toContain('### Collin')
    expect(before).toContain('  - "the onboard currency is the US Dollar ($)"')
    expect(
      formatTodo(pagesDue(pages, recorded(MONDAY), '2027-01-03'), {
        automatic: true,
      }),
    ).toContain('None: every page has passed this week.')
  })

  it('adds a page the run read without finding everything', () => {
    const status = recorded(MONDAY)
    status.pages[TPG] = {
      passed: '2026-12-21',
      way: 'automatic',
      hash: page(TPG).hash,
    }
    const text = formatTodo(pagesDue(pages, status, MONDAY), {
      automatic: true,
    })
    expect(text).toContain("the automatic check didn't pass them")
    expect(text).toContain(`-f pages='${TPG}'`)
  })
})

it('merges a run into pages.json beside the cards, and leaves it out of an offers run', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'source-pages-'))
  const run = (...args: string[]) =>
    execFileSync(process.execPath, ['src/sources/bin.ts', ...args], {
      encoding: 'utf8',
      env: { ...process.env, EARNRATE_CHECKS: path.join(dir, 'sources.json') },
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  const load = async (file: string) =>
    JSON.parse(await readFile(path.join(dir, file), 'utf8')) as PageStatus
  try {
    const results = path.join(dir, 'results.json')
    await writeFile(
      results,
      JSON.stringify({
        version: 1,
        day: '2099-01-05',
        run: 'full',
        cards: [],
        pages: [{ ...pageOf(TPG), passed: true }],
      }),
    )
    const record = ['--record', path.join(dir, 'sources.json')]
    run('--apply', results, ...record)
    run('--pages', MSC, ...record)
    const { pages: saved } = await load('pages.json')
    expect(saved[TPG]?.passed).toBe('2099-01-05')
    expect(saved[MSC]?.way).toBe('chrome')
    await writeFile(
      results,
      JSON.stringify({
        version: 1,
        day: '2099-01-08',
        run: 'offers',
        cards: [],
      }),
    )
    run('--apply', results, ...record)
    expect((await load('pages.json')).pages).toEqual(saved)
    expect(run('--todo')).toContain('## Pages to open by hand this week')
  } finally {
    await rm(dir, { recursive: true })
  }
  // Four runs of the checker, each loading data/ in a process of its own.
}, 60_000)

function pageOf(url: string) {
  const { way, hash } = page(url)
  return { url, way, hash }
}

it('reads every kind of address once', () => {
  expect([
    ...citedPages(
      new Map([['a.yaml', { x: 'https://a.com/b#c', y: ['https://a.com/b'] }]]),
    ),
  ]).toEqual([['https://a.com/b', new Set(['a.yaml'])]])
})
