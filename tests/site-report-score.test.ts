import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import { addToWallet } from '../src/engine/wallet-change.ts'
import { reportStart } from '../src/engine/wallet-report.ts'
import {
  rankOf,
  SCORE_RANKS,
  scoreShareTitle,
  scratchBest,
  walletScore,
} from '../src/engine/wallet-score.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { RANK_FROM, rankOfScore, RANKS } from '../site/app/score-badge.ts'
import {
  jobKey,
  linkScoreJob,
  scoreAnswer,
  scoreJob,
  scoreSpending,
} from '../site/app/score-job.ts'
import preview from '../site/preview-worker.ts'
import { decodeReport, encodeReport, reportCodes } from '../site/rate/link.ts'
import { ownReport, walletReportInput } from '../site/rate/own-report.ts'
import { storedSource } from '../site/rate/source.ts'
import { sharedScoreInput, storedShown } from '../site/rate/steps.ts'
import { inMode, linkTitleScore, shareTitle } from '../site/rate/share.ts'
import { loadReport, storedId, writeReport } from '../site/rate/store.ts'
import {
  checkScore,
  storedScore,
  type LinkScore,
} from '../site/report-check.ts'
import {
  DARK_QUERY,
  DELETE_HEADER,
  ID_HEADER,
  newId,
  newKey,
  RANK_HEADER,
  REPORT_HEADER,
  SCORE_HEADER,
} from '../site/report-ids.ts'
import { REPORT_META_KEYS, REPORT_REFRESH_DAYS } from '../site/report-policy.ts'
import {
  MAX_SCORE,
  rankImage,
  reports,
  SCORE_IMAGE_SIZE,
  scoreImage,
  scoredTitle,
  SHARED_LINK_TITLE,
  sharedPage,
  type ReportMeta,
  type ReportStore,
} from '../site/reports.ts'
import { decodePng, encodePng, SCORE_IMAGES } from '../scripts/score-images.ts'
import { TODAY } from './golden/fixtures.ts'
import { ROOT } from './helpers.ts'

const SITE = 'https://earnrate.dev'
const catalog = await loadCatalog()
const codes = reportCodes(catalog)
const rate = await readFile(path.join(ROOT, 'site/rate.html'), 'utf8')
const REPORT = encodeReport(catalog, {
  input: {
    cards: [{ id: 'citi-double-cash', picks: {} }],
    memberships: [],
    valuations: {},
  },
  lines: null,
}).slice(2)
const SCORED: LinkScore = { score: 88, rank: '4x' }

type Entry = { value: string; metadata: ReportMeta }

function site() {
  const entries = new Map<string, Entry>()
  const store: ReportStore = {
    get: (key) => Promise.resolve(entries.get(key)?.value ?? null),
    getWithMetadata: (key) => {
      const e = entries.get(key)
      return Promise.resolve({
        value: e?.value ?? null,
        metadata: e?.metadata ?? null,
      })
    },
    put: (key, value, { metadata }) => {
      entries.set(key, { value, metadata: metadata ?? { key: '', opened: 0 } })
      return Promise.resolve()
    },
    delete: (key) => {
      entries.delete(key)
      return Promise.resolve()
    },
  }
  const env = {
    ASSETS: {
      fetch: (r: Request) =>
        Promise.resolve(
          new Response(r.method === 'HEAD' ? null : rate, {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
        ),
    },
    REPORTS: store,
  }
  const call = (
    pathname: string,
    init: { method?: string; body?: string } = {},
    headers: Record<string, string> = {},
  ) =>
    reports(
      new Request(`${SITE}${pathname}`, {
        ...init,
        headers: {
          [REPORT_HEADER]: '1',
          origin: SITE,
          'sec-fetch-site': 'same-origin',
          ...headers,
        },
      }),
      env,
      codes,
    )
  const link = { id: newId(), key: newKey() }
  const write = (score: Record<string, string> = {}, body = REPORT) =>
    call(
      '/r',
      { method: 'POST', body },
      { [ID_HEADER]: link.id, [DELETE_HEADER]: link.key, ...score },
    )
  const scoreHeaders = (s: LinkScore) => ({
    [SCORE_HEADER]: String(s.score),
    [RANK_HEADER]: s.rank,
  })
  return { env, entries, call, link, write, scoreHeaders }
}

const tags = (html: string) => ({
  title: /<title>([^<]*)<\/title>/.exec(html)?.[1],
  og: /property="og:title"\s+content="([^"]*)"/.exec(html)?.[1],
  image: /property="og:image"\s+content="([^"]*)"/.exec(html)?.[1],
  twitterImage: /name="twitter:image"\s+content="([^"]*)"/.exec(html)?.[1],
})

const shape = (html: string) => ({
  url: /property="og:url"\s+content="([^"]*)"/.exec(html)?.[1],
  image: /property="og:image"\s+content="([^"]*)"/.exec(html)?.[1],
  twitterImage: /name="twitter:image"\s+content="([^"]*)"/.exec(html)?.[1],
  width: /property="og:image:width"\s+content="([^"]*)"/.exec(html)?.[1],
  height: /property="og:image:height"\s+content="([^"]*)"/.exec(html)?.[1],
})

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

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the score stored with a short report link', () => {
  test("a whole number from 0 to 100 and one of the six ranks, both or neither; a rank other than the score's is dropped", () => {
    expect(checkScore(null, null)).toBeNull()
    expect(checkScore('88', '4x')).toEqual(SCORED)
    expect(checkScore('0', '1x')).toEqual({ score: 0, rank: '1x' })
    expect(checkScore('100', '10x')).toEqual({ score: 100, rank: '10x' })
    for (const [score, rank] of [
      ['101', '10x'],
      ['-1', '1x'],
      ['08', '1x'],
      ['88.5', '4x'],
      ['1e2', '10x'],
      [' 88', '4x'],
      ['88', '4X'],
      ['88', '6x'],
      ['88', null],
      [null, '4x'],
      ['', ''],
    ] as const)
      expect(checkScore(score, rank), `${String(score)} ${String(rank)}`).toBe(
        false,
      )
    for (const [score, rank] of [
      ['88', '3x'],
      ['88', '5x'],
      ['0', '2x'],
      ['97', '5x'],
    ] as const)
      expect(checkScore(score, rank), `${score} ${rank}`).toBeNull()
  })

  test("the Worker's rank thresholds are the engine's", () => {
    expect(SCORE_RANKS.map((r) => [r.rank, r.from])).toEqual(
      Object.entries(RANK_FROM),
    )
    for (let n = 0; n <= 100; n++) {
      expect(rankOfScore(n), String(n)).toBe(rankOf(n))
      expect(checkScore(String(n), rankOf(n))).toEqual({
        score: n,
        rank: rankOf(n),
      })
    }
  })

  test('a stored rank reads back as stored, so a link keeps the rank its maker saw', () => {
    expect(storedScore({ score: 88, rank: '4x' })).toEqual(SCORED)
    expect(storedScore({ score: 88, rank: '3x' })).toEqual({
      score: 88,
      rank: '3x',
    })
    expect(storedScore({ score: 88 })).toBeNull()
    expect(storedScore({ score: 88, rank: 'gold' })).toBeNull()
  })

  test('it is stored beside the report and handed back with it', async () => {
    const s = site()
    expect((await s.write(s.scoreHeaders(SCORED))).status).toBe(201)
    const entry = s.entries.get(`report:${s.link.id}`)
    expect(entry?.value).toBe(REPORT)
    expect(entry?.metadata).toMatchObject({ score: 88, rank: '4x' })
    expect(Object.keys(entry?.metadata ?? {}).sort()).toEqual(
      [...REPORT_META_KEYS].sort(),
    )
    const read = await s.call(`/r/${s.link.id}/data`)
    expect(await read.text()).toBe(REPORT)
    expect(read.headers.get(SCORE_HEADER)).toBe('88')
    expect(read.headers.get(RANK_HEADER)).toBe('4x')
  })

  test('a bad score is refused, and nothing is stored', async () => {
    const s = site()
    for (const bad of [
      { [SCORE_HEADER]: '101', [RANK_HEADER]: '10x' },
      { [SCORE_HEADER]: '88' },
      { [RANK_HEADER]: '4x' },
      { [SCORE_HEADER]: '88', [RANK_HEADER]: 'gold' },
    ])
      expect((await s.write(bad)).status).toBe(400)
    expect(s.entries.size).toBe(0)
  })

  test("a save whose rank isn't its score's, from a tab open across a threshold change, stores the report without a score", async () => {
    const s = site()
    const mismatched = { [SCORE_HEADER]: '88', [RANK_HEADER]: '3x' }
    expect((await s.write(mismatched)).status).toBe(201)
    const made = s.entries.get(`report:${s.link.id}`)
    expect(made?.value).toBe(REPORT)
    expect(made?.metadata).not.toHaveProperty('score')
    expect(made?.metadata).not.toHaveProperty('rank')

    await s.write(s.scoreHeaders(SCORED))
    const updated = encodeReport(catalog, {
      input: {
        cards: [
          { id: 'citi-double-cash', picks: {} },
          { id: 'amex-gold', picks: {} },
        ],
        memberships: [],
        valuations: {},
      },
      lines: null,
    }).slice(2)
    expect((await s.write(mismatched, updated)).status).toBe(204)
    const read = await s.call(`/r/${s.link.id}/data`)
    expect(await read.text()).toBe(updated)
    expect(read.headers.get(SCORE_HEADER)).toBeNull()
    expect(read.headers.get(RANK_HEADER)).toBeNull()
    for (const { metadata } of s.entries.values())
      if (metadata.score !== undefined)
        expect(metadata.rank).toBe(rankOfScore(metadata.score))
  })

  test('an update without a score drops the old one; opening the link keeps it', async () => {
    const s = site()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'))
    await s.write(s.scoreHeaders(SCORED))
    vi.setSystemTime(
      new Date(
        Date.parse('2026-12-01T12:00:00Z') +
          (REPORT_REFRESH_DAYS + 1) * 86_400_000,
      ),
    )
    await s.call(`/r/${s.link.id}/data`)
    const pushed = s.entries.get(`report:${s.link.id}`)?.metadata
    expect(pushed?.opened).toBe(Math.floor(Date.now() / 86_400_000))
    expect(pushed).toMatchObject({ score: 88, rank: '4x' })
    expect((await s.write()).status).toBe(204)
    const read = await s.call(`/r/${s.link.id}/data`)
    expect(read.headers.get(SCORE_HEADER)).toBeNull()
    expect(s.entries.get(`report:${s.link.id}`)?.metadata).not.toHaveProperty(
      'score',
    )
  })

  test("Share's title on /rate is the link preview's title", () => {
    expect(shareTitle(88)).toBe(scoredTitle(88))
    expect(shareTitle(null)).toBe(SHARED_LINK_TITLE)
    expect(linkTitleScore({ score: 91 }, false, '80 3x')).toBe(91)
    expect(linkTitleScore(null, false, '80 3x')).toBeNull()
    expect(linkTitleScore(undefined, false, '80 3x')).toBe(80)
    expect(linkTitleScore({ score: 91 }, true, '80 3x')).toBe(80)
    expect(linkTitleScore({ score: 91 }, true, null)).toBeNull()
  })

  test('its page previews the score in og:title and twitter:title over its score picture', async () => {
    expect(scoredTitle(88)).toBe(scoreShareTitle(88))
    const link = 'https://earnrate.dev/r/abcdefgh'
    const page = sharedPage(rate, link, SCORED)
    expect(tags(page)).toEqual({
      title: SHARED_LINK_TITLE,
      og: 'My earnrate score: 88',
      image: 'https://earnrate.dev/og/score/88.png',
      twitterImage: 'https://earnrate.dev/og/score/88.png',
    })
    expect(
      /name="twitter:title"\s+content="([^"]*)"/.exec(
        sharedPage(
          '<title>x</title><meta name="twitter:title" content="Rate my wallet">',
          link,
          SCORED,
        ),
      )?.[1],
    ).toBe('My earnrate score: 88')

    const s = site()
    await s.write(s.scoreHeaders(SCORED))
    expect(tags(await (await s.call(`/r/${s.link.id}`)).text())).toEqual(
      tags(sharedPage(rate, `${SITE}/r/${s.link.id}`, SCORED)),
    )
    const viewed = await preview.fetch(
      new Request(`https://preview.earnrate.dev/r/${s.link.id}`),
      s.env,
    )
    expect(tags(await viewed.text())).toMatchObject({
      og: 'My earnrate score: 88',
      image: 'https://preview.earnrate.dev/og/score/88.png',
    })
  })

  test('a link opened with exactly ?dark previews the dark picture; without it, the light one', async () => {
    const s = site()
    await s.write(s.scoreHeaders(SCORED))
    const at = `${SITE}/r/${s.link.id}`
    const light = await (await s.call(`/r/${s.link.id}`)).text()
    const dark = await (await s.call(`/r/${s.link.id}?dark`)).text()
    expect(shape(light)).toEqual({
      url: at,
      image: `${SITE}/og/score/88.png`,
      twitterImage: `${SITE}/og/score/88.png`,
      width: '1080',
      height: '1350',
    })
    expect(shape(dark)).toEqual({
      url: `${at}?dark`,
      image: `${SITE}/og/score/88-dark.png`,
      twitterImage: `${SITE}/og/score/88-dark.png`,
      width: '1080',
      height: '1350',
    })
    expect(tags(dark).og).toBe('My earnrate score: 88')
    const untagged = (html: string) =>
      html.replace(/<meta\b[^>]*(?:og:url|og:image|twitter:image)[^>]*>/g, '')
    expect(untagged(dark)).toBe(untagged(light))
    expect(SCORE_IMAGE_SIZE).toEqual({ width: 1080, height: 1350 })

    const viewed = await preview.fetch(
      new Request(`https://preview.earnrate.dev/r/${s.link.id}?dark`),
      s.env,
    )
    expect(shape(await viewed.text())).toMatchObject({
      url: `https://preview.earnrate.dev/r/${s.link.id}?dark`,
      image: `https://preview.earnrate.dev/og/score/88-dark.png`,
    })
  })

  test('any query other than exactly ?dark is read as none', async () => {
    const s = site()
    await s.write(s.scoreHeaders(SCORED))
    const plain = await (await s.call(`/r/${s.link.id}`)).text()
    for (const query of [
      '?dark=1',
      '?dark=',
      '?dark&dark',
      '?x&dark',
      '?Dark',
      '?DARK',
      '??dark',
      '?darkk',
      '?light',
      '?',
    ]) {
      const response = await s.call(`/r/${s.link.id}${query}`)
      expect(response.status, query).toBe(200)
      expect(await response.text(), query).toBe(plain)
    }
    const slashed = await (await s.call(`/r/${s.link.id}/?dark`)).text()
    expect(shape(slashed).image).toBe(`${SITE}/og/score/88-dark.png`)
  })

  test('a link copied or shared in dark mode ends in ?dark and opens the same report', async () => {
    const link = `${SITE}/r/7kq3mdx9`
    expect(inMode(link, false)).toBe(link)
    expect(inMode(link, true)).toBe(`${link}?dark`)
    const opened = new URL(inMode(link, true))
    expect(opened.search).toBe(DARK_QUERY)
    expect(storedId(opened.pathname)).toBe('7kq3mdx9')
    const page = await readFile(path.join(ROOT, 'site/rate/Rate.tsx'), 'utf8')
    expect(page).toContain('return inMode(t.url, prefersDark())')
    expect(page).toContain('inMode(shortUrl(location.origin, have.id), dark)')
  })

  test('a link without a score keeps the generic preview, with ?dark or without', async () => {
    const s = site()
    await s.write()
    const generic = {
      image: `${SITE}/og/rate.jpg`,
      twitterImage: `${SITE}/og/rate.jpg`,
      width: '1200',
      height: '630',
    }
    const light = await (await s.call(`/r/${s.link.id}`)).text()
    const dark = await (await s.call(`/r/${s.link.id}?dark`)).text()
    expect(shape(light)).toEqual({ url: `${SITE}/r/${s.link.id}`, ...generic })
    expect(shape(dark)).toEqual({
      url: `${SITE}/r/${s.link.id}?dark`,
      ...generic,
    })
    expect(tags(dark).og).toBe(SHARED_LINK_TITLE)
  })

  test("a link whose stored rank isn't its score's keeps its rank's picture", () => {
    const link = `${SITE}/r/abcdefgh`
    for (const dark of [false, true])
      expect(
        shape(sharedPage(rate, link, { score: 88, rank: '3x' }, dark)),
      ).toEqual({
        url: dark ? `${link}?dark` : link,
        image: `${SITE}${rankImage('3x')}`,
        twitterImage: `${SITE}${rankImage('3x')}`,
        width: '1200',
        height: '630',
      })
  })

  test('every score from 0 to 100 has its own picture, light and dark, which the site build makes', async () => {
    const wanted = new Set(
      Array.from({ length: MAX_SCORE + 1 }, (_, score) =>
        [false, true].map((dark) => scoreImage(score, dark).slice(1)),
      ).flat(),
    )
    expect(MAX_SCORE).toBe(100)
    expect(wanted.size).toBe(202)
    expect(new Set(SCORE_IMAGES.map((i) => i.file))).toEqual(wanted)
    for (const i of SCORE_IMAGES)
      expect(i.file).toBe(scoreImage(i.score, i.dark).slice(1))
    const pkg = JSON.parse(
      await readFile(path.join(ROOT, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> }
    expect(pkg.scripts['site:build']).toMatch(
      /&& node scripts\/make-score-images\.ts/,
    )
    for (const name of ['site:deploy', 'site:preview'])
      expect(pkg.scripts[name], name).toMatch(
        /^(EARNRATE_STALE_DATES=warn )?yarn site:build && /,
      )
  })

  test('a link made before scores were stored keeps the generic preview', async () => {
    const s = site()
    await s.write()
    const generic = tags(await (await s.call(`/r/${s.link.id}`)).text())
    expect(generic).toEqual({
      title: SHARED_LINK_TITLE,
      og: SHARED_LINK_TITLE,
      image: 'https://earnrate.dev/og/rate.jpg',
      twitterImage: 'https://earnrate.dev/og/rate.jpg',
    })
    expect(sharedPage(rate, `${SITE}/r/${s.link.id}`)).toBe(
      sharedPage(rate, `${SITE}/r/${s.link.id}`, null),
    )
  })

  test('the pictures are saved again without losing a pixel', async () => {
    const original = await readFile(
      path.join(ROOT, 'site/public', rankImage('10x')),
    )
    const pixels = decodePng(original)
    expect([pixels.width, pixels.height]).toEqual([1200, 630])
    const saved = encodePng(pixels.width, pixels.height, pixels.rgb)
    expect(decodePng(saved).rgb.equals(pixels.rgb)).toBe(true)
    expect(encodePng(pixels.width, pixels.height, pixels.rgb)).toEqual(saved)
    expect(saved.length).toBeLessThan(original.length)
  })

  test('each rank has its 1200x630 picture', async () => {
    for (const rank of RANKS) {
      const png = await readFile(
        path.join(ROOT, 'site/public', rankImage(rank)),
      )
      expect(png.subarray(1, 4).toString(), rank).toBe('PNG')
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], rank).toEqual([
        1200, 630,
      ])
    }
  })

  test('the page sends the score with the report and reads it back', async () => {
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
    const saved = { id: newId(), key: newKey() }
    expect(await writeReport(saved, REPORT, SCORED)).toBe('ok')
    expect(spy.mock.calls[0]?.[1]?.headers).toMatchObject({
      [SCORE_HEADER]: '88',
      [RANK_HEADER]: '4x',
    })
    spy.mockResolvedValueOnce(
      new Response(REPORT, {
        headers: { [SCORE_HEADER]: '88', [RANK_HEADER]: '4x' },
      }),
    )
    const loaded = await loadReport(saved.id)
    expect(loaded).toEqual({ kind: 'found', report: REPORT, scored: SCORED })
    expect(storedSource(catalog, loaded)).toMatchObject({ scored: SCORED })
    spy.mockResolvedValueOnce(new Response(REPORT))
    expect(await loadReport(saved.id)).toEqual({
      kind: 'found',
      report: REPORT,
      scored: null,
    })
  })

  test('a stored rank is read back as stored, as its preview shows it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(REPORT, {
        headers: { [SCORE_HEADER]: '88', [RANK_HEADER]: '3x' },
      }),
    )
    expect(await loadReport(newId())).toEqual({
      kind: 'found',
      report: REPORT,
      scored: { score: 88, rank: '3x' },
    })
    expect(storedScore({ score: 88, rank: '3x' })).toEqual({
      score: 88,
      rank: '3x',
    })
  })

  test('the link stores the score its owner sees, which its page shows over the one its contents give', async () => {
    // Cash+ with no picks: the owner's score counts none, while a report
    // with the picks /rate's report assumed counts them as made.
    const w = wallet('usbank-cash-plus', 'citi-double-cash')
    const job = linkScoreJob(catalog, w, null, true, TODAY)
    if (job === null) throw new Error('no job')
    expect(jobKey(job)).toBe(
      jobKey(scoreJob(catalog, w, TODAY, scoreSpending(catalog, null, true))),
    )
    const owner = scoreAnswer(catalog, job)
    if (owner.score === null || owner.rank === null) throw new Error('no score')

    const spending = { lines: typicalSpendLines(catalog), typical: true }
    const held = walletReportInput(catalog, w, TODAY)
    const start = reportStart(catalog, held, TODAY, spending)
    const report = encodeReport(catalog, {
      input: {
        ...held,
        cards: start.cards.map((c) => ({
          ...held.cards.find((x) => x.id === c.cardId),
          id: c.cardId,
          picks: c.picks,
        })),
      },
      lines: null,
    }).slice(2)
    expect(report).not.toBe(ownReport(catalog, w, null, true, TODAY))
    const decoded = decodeReport(catalog, `w=${report}`)
    if (!decoded.ok) throw new Error('bad report')
    const input = sharedScoreInput(catalog, decoded.link.input)
    const fromLink = walletScore(catalog, input, TODAY, spending, {
      scratch: scratchBest(catalog, input, TODAY, spending),
    })
    expect(fromLink?.score).toBeGreaterThan(owner.score)

    const stored = { score: owner.score, rank: owner.rank }
    expect(storedShown(stored)).toMatchObject(stored)
    const source = storedSource(catalog, {
      kind: 'found',
      report,
      scored: stored,
    })
    expect(source).toMatchObject({ kind: 'shared', scored: stored })
    const page = await readFile(path.join(ROOT, 'site/rate/Rate.tsx'), 'utf8')
    expect(page).toContain('score={stored ?? parts.score}')
    expect(page).toContain('scored={source.scored ?? null}')
  })

  test('the privacy page, terms and site notes say a link keeps the score and rank', async () => {
    const flat = (t: string) => t.replace(/\s+/g, ' ')
    const read = async (f: string) =>
      flat(await readFile(path.join(ROOT, f), 'utf8'))
    const privacy = await read('site/privacy.html')
    const terms = await read('site/terms.html')
    const notes = await read('site/CLAUDE.md')
    const section = privacy.slice(privacy.indexOf('id="report-links"'))
    expect(section.slice(0, 2600)).toContain(
      'with your earnrate score and its rank as the earnrate score page and My wallet show them',
    )
    expect(terms).toContain(
      'It holds the report and your earnrate score and its rank',
    )
    expect(notes).toContain('`REPORT_META_KEYS` in `site/report-policy.ts`')
    expect(REPORT_META_KEYS).toEqual(['key', 'opened', 'score', 'rank'])
  })

  test('a stored score shows how far the next rank is, as the engine says it', () => {
    expect(storedShown({ score: 88, rank: '4x' }).next).toEqual({
      rank: '5x',
      points: 2,
    })
    expect(storedShown({ score: 97, rank: '10x' }).next).toBeNull()
    expect(storedShown({ score: 0, rank: '1x' }).next?.rank).toBe('2x')
  })
})
