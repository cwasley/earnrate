import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { stringify } from 'yaml'
import { afterEach, describe, expect, test } from 'vitest'
import {
  CATALOG_VERSION_FILE,
  parseCatalogVersion,
  versionFile,
} from '../src/data/catalog-file.ts'
import { catalogFile, loadCatalog } from '../src/data/load.ts'
import { addDays, localToday } from '../src/engine/periods.ts'
import {
  appNewsProblems,
  currentNews,
  idsIn,
  NewsEntrySchema,
  type NewsEntry,
} from '../src/schema/app-news.ts'
import { readAppNews, sitePathExists } from '../scripts/app-news.ts'
import { ROOT } from './helpers.ts'

const run = promisify(execFile)
const catalog = await loadCatalog()
const TODAY = '2026-12-11'

const known = {
  cards: new Set(catalog.cards.map((c) => c.id)),
  ids: idsIn(catalog),
  hasPath: (p: string) => p === '/welcome-offers',
}

const entry = (over: Partial<NewsEntry> = {}): NewsEntry => ({
  id: '2026-12-20-new-card',
  title: 'A new card worth a look',
  body: 'The best card for groceries changed this week. Tap to see which one.',
  starts: '2026-12-20',
  ends: '2027-01-05',
  ...over,
})

const problems = (news: NewsEntry[], today = TODAY) =>
  appNewsProblems(news, known, today)

describe('site/app-news.yaml', () => {
  test('parses, and breaks no rule but the page check, which the build makes against the built site', async () => {
    const news = await readAppNews(path.join(ROOT, 'site/app-news.yaml'))
    expect(
      appNewsProblems(news, { ...known, hasPath: () => true }, localToday()),
    ).toEqual([])
  })
})

describe('the announcement rules', () => {
  test('a well-formed entry passes, with a card, a path or neither, and a for', () => {
    expect(problems([entry()])).toEqual([])
    expect(problems([entry({ card: 'amex-gold' })])).toEqual([])
    expect(problems([entry({ path: '/welcome-offers' })])).toEqual([])
    expect(
      problems([
        entry({ for: { holds: ['amex-gold'], lacks: ['amex-platinum'] } }),
      ]),
    ).toEqual([])
  })

  test('ids are never reused', () => {
    expect(
      problems([entry(), entry({ starts: '2027-03-01', ends: '2027-03-02' })]),
    ).toEqual(['2026-12-20-new-card is used twice; ids are never reused'])
  })

  test('a title over 30 characters or a body over 120 fails', () => {
    expect(problems([entry({ title: 'x'.repeat(30) })])).toEqual([])
    expect(problems([entry({ title: 'x'.repeat(31) })])).toHaveLength(1)
    expect(problems([entry({ body: 'x'.repeat(120) })])).toEqual([])
    expect(problems([entry({ body: 'x'.repeat(121) })])).toHaveLength(1)
  })

  test('starts and ends are at most 30 days apart, in order', () => {
    expect(problems([entry({ ends: '2027-01-19' })])).toEqual([])
    expect(problems([entry({ ends: '2027-01-20' })])).toHaveLength(1)
    expect(problems([entry({ ends: '2026-12-19' })])).toEqual([
      '2026-12-20-new-card ends before it starts',
    ])
  })

  test('a card and a path together fail', () => {
    expect(
      problems([entry({ card: 'amex-gold', path: '/welcome-offers' })]),
    ).toEqual([
      '2026-12-20-new-card has both a card and a path; give one or neither',
    ])
  })

  test('an unknown card, in card or for, fails', () => {
    expect(problems([entry({ card: 'no-such-card' })])).toHaveLength(1)
    expect(
      problems([entry({ for: { holds: ['no-such-card'] } })]),
    ).toHaveLength(1)
    expect(
      problems([entry({ for: { lacks: ['no-such-card'] } })]),
    ).toHaveLength(1)
    expect(problems([entry({ for: {} })])).toEqual([
      '2026-12-20-new-card has an empty for',
    ])
    expect(
      problems([
        entry({ for: { holds: ['amex-gold'], lacks: ['amex-gold'] } }),
      ]),
    ).toHaveLength(1)
  })

  test("a path the site doesn't have fails", () => {
    expect(problems([entry({ path: '/no-such-page' })])).toEqual([
      "2026-12-20-new-card links to a page the site doesn't have: /no-such-page",
    ])
  })

  test.for([
    'Earn −$5 back',
    'A -$90 fee',
    'Now $-90 a year',
    'Try amex-gold today',
    'Good at travel.car_rental now',
    'Works with Apple Pay',
    'APPLE news',
    'Earn \u2010$5 back',
    'Earn \u2011$5 back',
    'Earn \u2012$5 back',
    'Earn \u2013$5 back',
    'Earn \u2014$5 back',
    'Down \u207B5 points',
    'Points - 5',
    'Points \u2013 $5',
  ])('the text %j fails', (text) => {
    expect(problems([entry({ title: text.slice(0, 30) })])).toHaveLength(1)
    expect(problems([entry({ body: text })])).toHaveLength(1)
  })

  test.for(['/abroad', '/welcome-offers', '/a/b-c/'])(
    'the path %j passes the schema',
    (p) => {
      expect(NewsEntrySchema.safeParse({ ...entry(), path: p }).success).toBe(
        true,
      )
    },
  )

  test.for([
    '/../package.json',
    '/a/../b',
    '/%2e%2e/package.json',
    '/a%2Fb',
    '/a%5cb',
    '/a\\b',
    '/abroad?x=1',
    '/abroad#top',
  ])('the path %j fails the schema', (p) => {
    expect(NewsEntrySchema.safeParse({ ...entry(), path: p }).success).toBe(
      false,
    )
  })

  test.for([
    'Dec 20 – Jan 5 only',
    '3–5 business days',
    'Up to $95 back',
    'A short-lived, no-fee offer',
    'Dec 20 to Jan 5',
    'Dec 20 - Jan 5',
    'Valid 20 - 25 days',
  ])('the text %j passes', (text) => {
    expect(problems([entry({ body: text })])).toEqual([])
  })

  test('more than 2 announcements starting in any 30 days fails', () => {
    const at = (id: string, starts: string) =>
      entry({ id: `${starts}-${id}`, starts, ends: addDays(starts, 5) })
    expect(
      problems([
        at('a', '2027-01-01'),
        at('b', '2027-01-15'),
        at('c', '2027-01-31'),
      ]),
    ).toEqual([])
    expect(
      problems([
        at('a', '2027-01-01'),
        at('b', '2027-01-15'),
        at('c', '2027-01-30'),
      ]),
    ).toEqual([
      'More than 2 announcements start in the 30 days from 2027-01-01',
    ])
  })

  test('cards, paths and text are checked only on entries still sent, so an old entry never breaks the build', () => {
    const old = entry({
      id: '2026-01-02-old',
      starts: '2026-01-02',
      ends: '2026-01-10',
      card: 'retired-card',
    })
    expect(problems([old])).toEqual([])
    expect(problems([old], '2026-01-10')).toHaveLength(1)
  })

  test('only entries ending today or later are sent', () => {
    const news = [
      entry({
        id: '2026-12-01-gone',
        starts: '2026-12-01',
        ends: '2026-12-10',
      }),
      entry({ id: '2026-12-05-last', starts: '2026-12-05', ends: TODAY }),
      entry(),
    ]
    expect(currentNews(news, TODAY).map((n) => n.id)).toEqual([
      '2026-12-05-last',
      '2026-12-20-new-card',
    ])
  })

  test("the version file's reader takes news, and refuses one it can't read", () => {
    const file = { format: 1, version: '2026.12.05.6', news: [entry()] }
    expect(parseCatalogVersion(file)).toEqual(file)
    expect(() =>
      parseCatalogVersion({ ...file, news: [{ ...entry(), id: 'new-card' }] }),
    ).toThrow()
    expect(() =>
      parseCatalogVersion({
        ...file,
        news: [{ ...entry(), path: 'https://example.com/' }],
      }),
    ).toThrow()
  })
})

describe('yarn site:build sends the current announcements', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const d of dirs.splice(0))
      await rm(d, { recursive: true, force: true })
  })

  const build = async (news: NewsEntry[], pages: string[] = []) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-news-'))
    dirs.push(dir)
    const out = path.join(dir, 'out')
    const file = path.join(dir, 'app-news.yaml')
    await writeFile(file, stringify(news))
    await mkdir(out, { recursive: true })
    for (const p of pages) await writeFile(path.join(out, `${p}.html`), '')
    await run(process.execPath, ['scripts/build-app-catalog.ts'], {
      cwd: ROOT,
      env: { ...process.env, EARNRATE_PAGES_OUT: out, EARNRATE_APP_NEWS: file },
    })
    return path.join(out, CATALOG_VERSION_FILE)
  }

  const today = localToday()
  const gone = entry({
    id: `${addDays(today, -20)}-gone`,
    starts: addDays(today, -20),
    ends: addDays(today, -1),
    card: 'amex-gold',
  })
  const soon = entry({
    id: `${addDays(today, 2)}-soon`,
    starts: addDays(today, 2),
    ends: addDays(today, 12),
    path: '/abroad',
  })

  test('with none current, the version file is byte for byte what it was before announcements', async () => {
    const written = await build([gone])
    const file = await catalogFile()
    expect(await readFile(written, 'utf8')).toBe(
      JSON.stringify(versionFile(file, catalog)),
    )
    expect(await readFile(written, 'utf8')).not.toContain('news')
  }, 60_000)

  test('with one current, it sends only that one, beside checks', async () => {
    const written = await build([gone, soon], ['abroad'])
    const sent = JSON.parse(await readFile(written, 'utf8')) as Record<
      string,
      unknown
    >
    expect(sent.news).toEqual([soon])
    expect(Object.keys(sent).at(-1)).toBe('news')
    expect(parseCatalogVersion(sent).news).toEqual([soon])
  }, 60_000)

  test('a broken rule fails the build and writes nothing', async () => {
    await expect(build([soon])).rejects.toThrow(
      /links to a page the site doesn't have: \/abroad/,
    )
    const dir = dirs.at(-1) ?? ''
    expect(existsSync(path.join(dir, 'out', CATALOG_VERSION_FILE))).toBe(false)
  }, 60_000)
})

describe('sitePathExists', () => {
  const dirs: string[] = []
  afterEach(async () => {
    for (const d of dirs.splice(0))
      await rm(d, { recursive: true, force: true })
  })

  const site = async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-site-'))
    dirs.push(dir)
    const out = path.join(dir, 'out')
    await mkdir(path.join(out, 'cards', 'gold'), { recursive: true })
    await mkdir(path.join(out, 'app'), { recursive: true })
    await mkdir(path.join(out, 'og'), { recursive: true })
    await writeFile(path.join(out, 'abroad.html'), '')
    await writeFile(path.join(out, 'cards', 'index.html'), '')
    await writeFile(path.join(out, 'cards', 'gold', 'index.html'), '')
    await writeFile(path.join(out, 'og', 'a.png'), '')
    await writeFile(path.join(dir, 'secret.html'), '')
    return out
  }

  test.for([
    '/',
    '/abroad',
    '/cards',
    '/cards/',
    '/cards/gold',
    '/cards/gold/',
  ])('the page %j exists', async (p) => {
    expect(sitePathExists(await site())(p)).toBe(true)
  })

  test.for([
    '/app',
    '/og',
    '/og/a.png',
    '/Abroad',
    '/CARDS/gold',
    '/cards/Gold',
    '/../secret',
    '/../secret.html',
    '/%2e%2e/secret',
    '/nope',
  ])('the page %j does not exist', async (p) => {
    expect(sitePathExists(await site())(p)).toBe(false)
  })
})
