import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  checksFile,
  DATA_DIR,
  loadCatalog,
  loadChecks,
} from '../src/data/load.ts'
import { offerCheckedOn } from '../src/engine/offers.ts'
import { offerChecked } from '../src/engine/checked.ts'
import type { Card } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import {
  passedOn,
  quotesHash,
  SourceStatusSchema,
  type SourceStatus,
} from '../src/schema/checks.ts'
import {
  compareOfferSources,
  compareSources,
  pagesForBrowser,
  withBrowserReads,
  withLoads,
  withPerkEvidence,
  type PageSnapshot,
  type SourcesLock,
} from '../src/sources/check.ts'
import {
  applyResults,
  cardResults,
  failing,
  formatResults,
  formatStatus,
  handResults,
  recordStatus,
  RunResultsSchema,
  unchecked,
} from '../src/sources/status.ts'
import { honestUserAgent } from '../src/sources/fetch.ts'

const realCatalog = await loadCatalog()
const sofi = realCatalog.cards.find((c) => c.id === 'sofi-unlimited-2')
if (!sofi) throw new Error('sofi card missing')
const { welcome_offer: _ignored, ...plain } = sofi

const TERMS = 'https://example.com/terms'
const OFFER = 'https://example.com/offer'
const FINE = 'https://example.com/fine-print'
const OTHER = 'https://example.com/other-card'
const rate = 'Earn 2% cash back on every purchase you make'
const offer = 'Earn a $300 bonus after you spend $3,000'
const otherRate = 'Earn 1.5% cash back on everything you buy'

const alpha: Card = {
  ...plain,
  id: 'alpha',
  last_verified: '2026-11-04',
  source_urls: [TERMS, OFFER, FINE],
  welcome_offer: { dollars: 300, spend: 3000, months: 3 },
  evidence: [
    { rule: 'base', url: TERMS, quote: rate },
    { rule: 'welcome_offer', url: OFFER, quote: offer },
  ],
}
// No offer: the offers check has nothing of it to pass.
const beta: Card = {
  ...plain,
  id: 'beta',
  last_verified: '2026-11-04',
  source_urls: [OTHER],
  evidence: [{ rule: 'base', url: OTHER, quote: otherRate }],
}
const catalog: Catalog = { ...realCatalog, cards: [alpha, beta] }
const varies: Catalog = {
  ...catalog,
  cards: [
    {
      ...alpha,
      welcome_offer: { dollars: 300, spend: 3000, months: 3, varies: true },
    },
    beta,
  ],
}

const PAGES: Record<string, string> = {
  [TERMS]: `Card terms.\n${rate}.`,
  [OFFER]: `Apply today.\n${offer}.`,
  [FINE]: 'Fine print. Rewards terms apply to this account.',
  [OTHER]: `Other card.\n${otherRate}.`,
}
const snap = (url: string, ...texts: string[]): PageSnapshot => ({
  url,
  ok: true,
  loads: texts.map((t) => ({ innerText: t, fullText: t, pageData: '' })),
})
const pages = (
  changed: Record<string, string | null | string[]> = {},
): Map<string, PageSnapshot> =>
  new Map(
    Object.entries({ ...PAGES, ...changed }).map(([url, text]) => [
      url,
      text === null
        ? { url, ok: false, reason: 'HTTP 503' }
        : Array.isArray(text)
          ? snap(url, ...text)
          : snap(url, text, text),
    ]),
  )
const lock: SourcesLock = compareSources(
  catalog,
  pages(),
  { version: 1, pages: {} },
  '2026-11-30',
).nextLock

const TODAY = '2026-12-03'
const full = (
  changed: Record<string, string | null | string[]> = {},
  cat: Catalog = catalog,
  only?: ReadonlySet<string>,
) => compareSources(cat, pages(changed), lock, TODAY, only).report
const offers = (
  changed: Record<string, string | null | string[]> = {},
  cat: Catalog = catalog,
  only?: ReadonlySet<string>,
) => compareOfferSources(cat, pages(changed), lock, only)

const earlier: SourceStatus = {
  version: 1,
  cards: {
    alpha: {
      offers: {
        passed: '2026-11-27',
        hash: quotesHash(alpha, 'offers'),
        by: 'automatic',
      },
      full: {
        passed: '2026-11-24',
        hash: quotesHash(alpha, 'full'),
        by: 'automatic',
      },
    },
  },
}

describe('recordStatus', () => {
  test('a card whose offer quotes are all found on readable pages passes the offers check', () => {
    const status = recordStatus(catalog, offers(), 'offers', TODAY)
    expect(status.cards).toEqual({
      alpha: {
        offers: {
          passed: TODAY,
          hash: quotesHash(alpha, 'offers'),
          by: 'automatic',
        },
      },
    })
  })

  test('the full check passes a card on every quote, readable page and no new earning lines, and records its offers too', () => {
    const status = recordStatus(catalog, full(), 'full', TODAY)
    expect(status.cards).toEqual({
      alpha: {
        offers: {
          passed: TODAY,
          hash: quotesHash(alpha, 'offers'),
          by: 'automatic',
        },
        full: {
          passed: TODAY,
          hash: quotesHash(alpha, 'full'),
          by: 'automatic',
        },
      },
      beta: {
        full: {
          passed: TODAY,
          hash: quotesHash(beta, 'full'),
          by: 'automatic',
        },
      },
    })
  })

  test('a missing offer quote leaves the previous date untouched', () => {
    const gone = { [OFFER]: 'Earn a $200 bonus after you spend $3,000.' }
    expect(
      recordStatus(catalog, offers(gone), 'offers', TODAY, earlier),
    ).toEqual(earlier)
    expect(
      recordStatus(catalog, full(gone), 'full', TODAY, earlier).cards.alpha,
    ).toEqual(earlier.cards.alpha)
    expect(recordStatus(catalog, offers(gone), 'offers', TODAY).cards).toEqual(
      {},
    )
  })

  test('an unreadable page its quotes cite leaves the previous date untouched', () => {
    expect(
      recordStatus(
        catalog,
        offers({ [OFFER]: null }),
        'offers',
        TODAY,
        earlier,
      ),
    ).toEqual(earlier)
    expect(
      recordStatus(catalog, full({ [TERMS]: null }), 'full', TODAY, earlier)
        .cards.alpha,
    ).toEqual({
      offers: {
        passed: TODAY,
        hash: quotesHash(alpha, 'offers'),
        by: 'automatic',
      },
      full: earlier.cards.alpha?.full,
    })
  })

  test("an unreadable page with none of the card's quotes does not hold its date back", () => {
    const status = recordStatus(
      catalog,
      full({ [FINE]: null }),
      'full',
      TODAY,
      earlier,
    )
    expect(status.cards.alpha?.full?.passed).toBe(TODAY)
    expect(status.cards.alpha?.offers?.passed).toBe(TODAY)
  })

  test('a missing quote of another kind fails only the full check', () => {
    const status = recordStatus(
      catalog,
      full({
        [TERMS]: 'Card terms.\nEarn 2% back on most purchases you make.',
      }),
      'full',
      TODAY,
      earlier,
    )
    expect(status.cards.alpha?.full).toEqual(earlier.cards.alpha?.full)
    expect(status.cards.alpha?.offers?.passed).toBe(TODAY)
  })

  test('new earning lines and first-read pages are flagged, and the quotes still pass', () => {
    const report = full({
      [FINE]: 'Fine print. Earn 5% cash back at gas stations through 12/31/27.',
    })
    expect(report.newLines).toHaveLength(1)
    const status = recordStatus(catalog, report, 'full', TODAY, earlier)
    expect(status.cards.alpha?.full?.passed).toBe(TODAY)
    const first = compareSources(
      catalog,
      pages(),
      { version: 1, pages: {} },
      TODAY,
    ).report
    expect(first.newPages.length).toBeGreaterThan(0)
    expect(
      recordStatus(catalog, first, 'full', TODAY).cards.alpha?.full?.passed,
    ).toBe(TODAY)
  })

  test('a quote found only in a plain HTML read is not confirmed, so the card keeps its date', () => {
    const plainPages = pages()
    const t = PAGES[TERMS] ?? ''
    plainPages.set(TERMS, {
      url: TERMS,
      ok: true,
      plain: true,
      loads: [{ innerText: t, fullText: t, pageData: '' }],
    })
    const report = compareSources(catalog, plainPages, lock, TODAY).report
    const results = cardResults(catalog, report, 'full', TODAY)
    const a = results.cards.find((c) => c.id === 'alpha')
    expect(a?.full?.passed).toBe(false)
    expect(a?.full?.problems).toEqual([
      { rule: 'base', url: TERMS, result: 'plain-html' },
    ])
    expect(a?.offers?.passed).toBe(true)
    expect(pagesForBrowser(report)).toEqual([TERMS])
  })

  test('a page read in the full browser after the first read failed passes its cards as `browser`', () => {
    const first = pages({ [OFFER]: null })
    const firstReport = compareSources(catalog, first, lock, TODAY).report
    expect(pagesForBrowser(firstReport)).toEqual([OFFER])
    const browser = new Map([
      [OFFER, snap(OFFER, PAGES[OFFER] ?? '', PAGES[OFFER] ?? '')],
    ])
    const report = compareSources(
      catalog,
      withBrowserReads(first, browser),
      lock,
      TODAY,
    ).report
    const status = recordStatus(
      catalog,
      report,
      'full',
      TODAY,
      undefined,
      new Set([OFFER]),
    )
    expect(status.cards.alpha?.full?.by).toBe('browser')
    expect(status.cards.alpha?.offers?.by).toBe('browser')
    expect(status.cards.beta?.full?.by).toBe('automatic')
  })

  test('a page the full browser could not read either stays unreadable, with both reasons', () => {
    const first = pages({ [OFFER]: null })
    const merged = withBrowserReads(
      first,
      new Map([
        [OFFER, { url: OFFER, ok: false as const, reason: 'HTTP 403' }],
      ]),
    )
    const s = merged.get(OFFER)
    expect(s?.ok).toBe(false)
    expect(s?.ok === false && s.reason).toBe(
      'HTTP 503; in a full browser too: HTTP 403',
    )
    const results = cardResults(
      catalog,
      compareSources(catalog, merged, lock, TODAY).report,
      'full',
      TODAY,
    )
    expect(unchecked(results).map((c) => c.id)).toEqual(['alpha'])
    expect(
      results.cards.find((c) => c.id === 'alpha')?.offers?.problems,
    ).toEqual([
      {
        rule: 'welcome_offer',
        url: OFFER,
        result: 'unreachable',
        reason: 'HTTP 503; in a full browser too: HTTP 403',
      },
    ])
    const text = formatResults(results)
    expect(text).toContain('1 of 2 cards passed')
    expect(text).toContain('### Cards not checked this run (1)')
    expect(text).toContain('**alpha**')
  })

  test('an "up to" offer passes when it showed on any load, the third included', () => {
    const missing = [
      'Earn a $200 bonus after you spend $500.',
      'Earn a $200 bonus after you spend $500.',
    ]
    const two = offers({ [OFFER]: missing }, varies)
    expect(recordStatus(varies, two, 'offers', TODAY).cards).toEqual({})
    const third = compareOfferSources(
      varies,
      withLoads(
        pages({ [OFFER]: missing }),
        new Map([[OFFER, snap(OFFER, `${offer}.`)]]),
      ),
      lock,
    )
    const status = recordStatus(varies, third, 'offers', TODAY)
    expect(status.cards.alpha?.offers?.passed).toBe(TODAY)
    expect(status.cards.alpha?.offers?.varied).toBeUndefined()
  })

  test('an offer shown on only some loads still passes, with a varied date', () => {
    const some = { [OFFER]: [`${offer}.`, 'Earn a $200 bonus today.'] }
    const report = offers(some)
    expect(report.varyingOffers).toHaveLength(1)
    const status = recordStatus(catalog, report, 'offers', '2026-12-03')
    expect(status.cards.alpha?.offers).toEqual({
      passed: '2026-12-03',
      hash: quotesHash(alpha, 'offers'),
      by: 'automatic',
      varied: '2026-12-03',
    })
    const steady = recordStatus(
      catalog,
      offers(),
      'offers',
      '2026-12-07',
      status,
    )
    expect(steady.cards.alpha?.offers).toEqual({
      passed: '2026-12-07',
      hash: quotesHash(alpha, 'offers'),
      by: 'automatic',
      varied: '2026-12-03',
    })
    expect(
      recordStatus(catalog, full(some), 'full', '2026-12-07').cards.alpha
        ?.offers?.varied,
    ).toBe('2026-12-07')
  })

  test('a varied date belongs to the quotes it was seen with', () => {
    const edited: Card = {
      ...alpha,
      evidence: alpha.evidence.map((e) =>
        e.rule === 'welcome_offer' ? { ...e, quote: `${offer}.` } : e,
      ),
    }
    const cat = { ...catalog, cards: [edited, beta] }
    const before: SourceStatus = {
      version: 1,
      cards: {
        alpha: {
          offers: {
            passed: '2026-11-27',
            hash: quotesHash(alpha, 'offers'),
            by: 'automatic',
            varied: '2026-11-27',
          },
        },
      },
    }
    expect(
      recordStatus(cat, offers({}, cat), 'offers', TODAY, before).cards.alpha
        ?.offers,
    ).toEqual({
      passed: TODAY,
      hash: quotesHash(edited, 'offers'),
      by: 'automatic',
    })
  })

  test('cards the run did not check, or that have nothing it can read, never get a date from it', () => {
    const only = new Set(['beta'])
    const status = recordStatus(
      catalog,
      full({}, catalog, only),
      'full',
      TODAY,
      earlier,
    )
    expect(status.cards.alpha).toEqual(earlier.cards.alpha)
    expect(status.cards.beta?.full?.passed).toBe(TODAY)
    const unread = recordStatus(
      catalog,
      full(Object.fromEntries(Object.keys(PAGES).map((u) => [u, null]))),
      'full',
      TODAY,
    )
    expect(unread.cards).toEqual({})
    expect(
      recordStatus(catalog, offers(), 'offers', TODAY).cards.beta,
    ).toBeUndefined()
  })

  test('a file the check watches that is not a card gets no date', () => {
    const tax = {
      id: 'tax-payments',
      source_urls: [OTHER],
      evidence: [{ rule: 'pay1040', url: OTHER, quote: otherRate }],
    }
    const report = compareSources(catalog, pages(), lock, TODAY, undefined, [
      tax,
    ]).report
    expect(report.checked).toContain('tax-payments')
    expect(
      Object.keys(recordStatus(catalog, report, 'full', TODAY).cards),
    ).toEqual(['alpha', 'beta'])
  })

  test('a date never moves backwards, and cards no longer in the catalog drop out', () => {
    const later: SourceStatus = {
      version: 1,
      cards: {
        ...earlier.cards,
        alpha: {
          offers: {
            passed: '2026-12-10',
            hash: quotesHash(alpha, 'offers'),
            by: 'automatic',
          },
        },
        gone: {
          offers: {
            passed: '2026-11-01',
            hash: '0123456789abcdef',
            by: 'automatic',
          },
        },
      },
    }
    const status = recordStatus(catalog, offers(), 'offers', TODAY, later)
    expect(status.cards.alpha?.offers?.passed).toBe('2026-12-10')
    expect(status.cards.gone).toBeUndefined()
  })

  test('the report lists the cards each run checked', () => {
    expect(full().checked).toEqual(['alpha', 'beta'])
    expect(offers({}, catalog, new Set(['alpha'])).checked).toEqual(['alpha'])
  })
})

describe('hand checks and merging', () => {
  test('a hand check passes every quote of the named cards, as `hand`', () => {
    const results = handResults(catalog, ['alpha', 'beta'], TODAY)
    expect(RunResultsSchema.parse(results)).toEqual(results)
    const status = applyResults(earlier, results)
    expect(status.cards.alpha).toEqual({
      offers: { passed: TODAY, hash: quotesHash(alpha, 'offers'), by: 'hand' },
      full: { passed: TODAY, hash: quotesHash(alpha, 'full'), by: 'hand' },
    })
    expect(status.cards.beta?.offers).toBeUndefined()
    expect(() => handResults(catalog, ['nope'], TODAY)).toThrow(/nope/)
  })

  test('results merged into a newer status file keep the later dates', () => {
    const results = cardResults(catalog, full(), 'full', '2026-12-01')
    const newer = applyResults(earlier, handResults(catalog, ['alpha'], TODAY))
    const status = applyResults(newer, results)
    expect(status.cards.alpha?.full?.passed).toBe(TODAY)
    expect(status.cards.alpha?.full?.by).toBe('hand')
    expect(status.cards.beta?.full?.passed).toBe('2026-12-01')
  })

  test('an older run never moves a date back, even on quotes the card has since changed', () => {
    const edited: Card = {
      ...alpha,
      evidence: [
        { rule: 'base', url: TERMS, quote: rate },
        { rule: 'welcome_offer', url: OFFER, quote: `${offer} in 3 months` },
      ],
    }
    const newer = applyResults(
      earlier,
      handResults({ ...catalog, cards: [edited, beta] }, ['alpha'], TODAY),
    )
    const status = applyResults(
      newer,
      cardResults(catalog, full(), 'full', '2026-12-01'),
    )
    expect(status.cards.alpha).toEqual(newer.cards.alpha)
    expect(status.cards.alpha?.offers?.hash).toBe(quotesHash(edited, 'offers'))
  })

  test('a card not checked this run and not re-read by hand since turns the run red, with the command to record it', () => {
    const results = cardResults(catalog, full({ [OFFER]: null }), 'full', TODAY)
    expect(unchecked(results).map((c) => c.id)).toEqual(['alpha'])
    const handOn = (day: string, cat: Catalog = catalog) =>
      applyResults(earlier, handResults(cat, ['alpha'], day))
    expect(failing(results, handOn(TODAY))).toEqual([])
    expect(formatResults(results, handOn(TODAY))).toContain(
      '- **alpha** (hand-checked on Dec 3, 2026)',
    )
    expect(formatResults(results, handOn(TODAY))).not.toContain(
      'hand-check.yml',
    )
    const dayBefore = handOn('2026-12-02')
    expect(failing(results, dayBefore).map((c) => c.id)).toEqual(['alpha'])
    const report = formatResults(results, dayBefore)
    expect(report).toContain('- **alpha** (hand-checked on Dec 2, 2026)')
    expect(report).toContain('`gh workflow run hand-check.yml -f cards=alpha`')
    expect(failing(results, undefined).map((c) => c.id)).toEqual(['alpha'])
    expect(failing(results, earlier).map((c) => c.id)).toEqual(['alpha'])
    const edited: Card = {
      ...alpha,
      evidence: [...alpha.evidence, { rule: 'base', url: TERMS, quote: rate }],
    }
    const stale = handOn(TODAY, { ...catalog, cards: [edited, beta] })
    expect(failing(results, stale).map((c) => c.id)).toEqual(['alpha'])
    expect(formatResults(results, stale)).toContain('- **alpha**\n')
  })

  test('the offers run counts a hand check of the offer quotes', () => {
    const results = cardResults(
      catalog,
      offers({ [OFFER]: null }),
      'offers',
      TODAY,
    )
    const status = applyResults(earlier, handResults(catalog, ['alpha'], TODAY))
    expect(unchecked(results).map((c) => c.id)).toEqual(['alpha'])
    expect(failing(results, status)).toEqual([])
  })

  test('the results file holds no issuer text', () => {
    const text = JSON.stringify(
      cardResults(
        catalog,
        full({ [TERMS]: 'Nothing here at all.' }),
        'full',
        TODAY,
      ),
    )
    expect(text).not.toContain(rate)
    expect(text).not.toContain(offer)
  })

  test('the checker names itself in the browser user agent', () => {
    expect(
      honestUserAgent(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36',
      ),
    ).toBe(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 earnrate-source-check',
    )
  })
})

describe('the status file', () => {
  test('holds only dates, card ids and hashes, keys sorted, with a trailing newline', () => {
    const status = recordStatus(catalog, full(), 'full', TODAY)
    const text = formatStatus({
      version: 1,
      cards: { beta: status.cards.beta ?? {}, alpha: status.cards.alpha ?? {} },
    })
    expect(text.endsWith('}\n')).toBe(true)
    expect(
      Object.keys(SourceStatusSchema.parse(JSON.parse(text)).cards),
    ).toEqual(['alpha', 'beta'])
    expect(text.indexOf('"offers"')).toBeLessThan(text.indexOf('"full"'))
    expect(text).not.toContain(offer)
    expect(text).not.toContain('example.com')
    expect(SourceStatusSchema.parse(JSON.parse(text))).toEqual(status)
  })

  test('the offers hash ignores the quotes data/perks.yaml and the like add', () => {
    for (const card of withPerkEvidence(realCatalog).cards) {
      const own = realCatalog.cards.find((c) => c.id === card.id)
      if (own)
        expect(quotesHash(card, 'offers')).toBe(quotesHash(own, 'offers'))
    }
  })
})

describe('reading a pass', () => {
  test('a date whose hash no longer matches the card is ignored', () => {
    expect(passedOn(earlier, alpha, 'offers')).toBe('2026-11-27')
    const edited: Card = {
      ...alpha,
      evidence: alpha.evidence.map((e) =>
        e.rule === 'welcome_offer'
          ? { ...e, quote: 'Earn a $400 bonus after you spend $3,000' }
          : e,
      ),
    }
    expect(passedOn(earlier, edited, 'offers')).toBeNull()
    expect(passedOn(earlier, edited, 'full')).toBeNull()
    expect(passedOn(undefined, alpha, 'offers')).toBeNull()
  })

  test('an edit to quotes of another kind leaves the offers date standing', () => {
    const edited: Card = {
      ...alpha,
      evidence: alpha.evidence.map((e) =>
        e.rule === 'base' ? { ...e, quote: 'Earn 2% on everything' } : e,
      ),
    }
    expect(passedOn(earlier, edited, 'offers')).toBe('2026-11-27')
    expect(passedOn(earlier, edited, 'full')).toBeNull()
  })

  test("an offer's date is the later of its review and a valid offers pass", () => {
    const offerLastChecked = (card: Card, checks: SourceStatus | undefined) =>
      offerChecked(card, { cards: [], ...(checks ? { checks } : {}) }).day
    expect(offerCheckedOn(alpha)).toBe('2026-11-04')
    expect(offerLastChecked(alpha, undefined)).toBe('2026-11-04')
    expect(offerLastChecked(alpha, earlier)).toBe('2026-11-27')
    expect(
      offerLastChecked({ ...alpha, offer_checked: '2026-12-01' }, earlier),
    ).toBe('2026-12-01')
    const stale: SourceStatus = {
      version: 1,
      cards: {
        alpha: {
          offers: {
            passed: '2026-12-04',
            hash: '0123456789abcdef',
            by: 'automatic',
          },
        },
      },
    }
    expect(offerLastChecked(alpha, stale)).toBe('2026-11-04')
  })
})

describe('loading', () => {
  test('the status file sits beside data/, and EARNRATE_CHECKS can name another or none', () => {
    expect(checksFile('/repo/data/', {})).toBe('/repo/checks/sources.json')
    expect(checksFile('/repo/data/', { EARNRATE_CHECKS: '/x/s.json' })).toBe(
      '/x/s.json',
    )
    expect(checksFile('/repo/data/', { EARNRATE_CHECKS: '' })).toBeNull()
  })

  test('loadCatalog attaches the status as checks, and leaves the field out with no file', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'earnrate-checks-'))
    const given = process.env.EARNRATE_CHECKS
    try {
      delete process.env.EARNRATE_CHECKS
      symlinkSync(DATA_DIR, path.join(root, 'data'))
      const dir = `${path.join(root, 'data')}/`
      expect('checks' in (await loadCatalog(dir))).toBe(false)
      mkdirSync(path.join(root, 'checks'))
      writeFileSync(
        path.join(root, 'checks', 'sources.json'),
        formatStatus(earlier),
      )
      expect((await loadCatalog(dir)).checks).toEqual(earlier)
      expect(await loadChecks(path.join(root, 'none.json'))).toBeUndefined()
      writeFileSync(
        path.join(root, 'checks', 'sources.json'),
        '{"version":1,"cards":{"alpha":{"offers":{"passed":"soon"}}}}',
      )
      await expect(loadCatalog(dir)).rejects.toThrow(/sources\.json/)
    } finally {
      if (given === undefined) delete process.env.EARNRATE_CHECKS
      else process.env.EARNRATE_CHECKS = given
      rmSync(root, { recursive: true, force: true })
    }
  })
})
