import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  cardsToCheck,
  compareOfferSources,
  compareSources,
  formatReport,
  hasChanges,
  loadLine,
  needsHandCheck,
  offerSourceUrls,
  pagesToConfirm,
  pagesToLoadAgain,
  SourcesLockSchema,
  sourceUrls,
  takingTurns,
  withLoads,
  withPerkEvidence,
  type PageSnapshot,
  type SourcesLock,
} from '../src/sources/check.ts'
import {
  containsQuote,
  earningLines,
  errorPage,
  lineKey,
  normalizeText,
  splitPage,
} from '../src/sources/text.ts'
import {
  isPdf,
  isXml,
  PDF_NOT_READ,
  readPdf,
  readXml,
  refusedAtEdge,
} from '../src/sources/fetch.ts'

const realCatalog = await loadCatalog()
const sofi = realCatalog.cards.find((c) => c.id === 'sofi-unlimited-2')
if (!sofi) throw new Error('sofi card missing')
const [page] = sofi.source_urls
if (page === undefined) throw new Error('no source url')
const card = {
  ...sofi,
  source_urls: [page],
  evidence: sofi.evidence.filter((e) => e.url === page),
}
const catalog = { ...realCatalog, cards: [card] }
const [url] = [...sourceUrls(catalog).keys()]
if (url === undefined) throw new Error('no source url')

const quotes = card.evidence.map((e) => e.quote).join('. ')
const PAGE = `SoFi Unlimited 2% Credit Card\n${quotes}.\nVariable APR 19.99% to 29.99%.\nEarn 2% cash back on every purchase when you redeem into SoFi.`

const loadsOf = (texts: string[]) =>
  (texts.length === 1 ? [texts[0] ?? '', texts[0] ?? ''] : texts).map((t) => ({
    innerText: t,
    fullText: t,
    pageData: '',
  }))
// One text: two loads that both show it, as a run without --once reads a page.
const ok = (...texts: string[]): PageSnapshot => ({
  url,
  ok: true,
  loads: loadsOf(texts),
})

describe('text', () => {
  test('normalization ignores trademark marks, curly quotes and spacing', () => {
    expect(normalizeText('Card Members’ 5X  Points ® on “flights” .')).toBe(
      'card members\' 5x points on "flights".',
    )
    expect(
      containsQuote(['Amex Travel App ™ . Earn more'], 'Amex Travel App.'),
    ).toBe(true)
  })

  test('a quote ending or starting in a number is not found inside another number', () => {
    const on = (text: string, quote: string) => containsQuote([text], quote)
    expect(on('Wells Fargo Rewards 1.85', 'Wells Fargo Rewards 1.8')).toBe(
      false,
    )
    expect(on('Bilt 2.2', 'Bilt 2')).toBe(false)
    expect(on('a $5,000 minimum', 'a $5')).toBe(false)
    expect(on('Earn 1.5% cash back', '5% cash back')).toBe(false)
    expect(on('Earn 15% cash back', '5% cash back')).toBe(false)
    expect(on('Capital One 1.85 and 1.8. More', 'and 1.8')).toBe(true)
    expect(on('Aeroplan 1.4 (down from 1.45)', 'Aeroplan 1.4')).toBe(true)
    expect(on('It was 15% once. Now 5% back', '5% back')).toBe(true)
    expect(on('on purchases.5% back at stores', '5% back')).toBe(true)
    expect(on('ends December 31, 2026', 'December 31')).toBe(true)
  })

  test("an issuer's error page is recognized", () => {
    expect(
      errorPage(
        'Log In Loading Error Sorry, we are unable to load this page at this time. Please try again later.',
      ),
    ).toMatch(/unable to load this page/)
    expect(
      errorPage(
        'Target Circle We’re sorry! This page is currently unavailable. Please try again later.',
      ),
    ).toMatch(/currently unavailable/)
    expect(errorPage(PAGE)).toBeNull()
  })

  test('page text leaves script, style, template and noscript contents out', () => {
    const html = [
      '<html><head><title>Card</title><script>var s = "<body>in head"</script></head>',
      '<body class="page" data-note="a > b"><h1>Earn&nbsp;5X &amp; more</h1>',
      '<!-- <script> -->',
      '<script id="__NEXT_DATA__" type="application/json">{"offer":"old offer"}</script>',
      '<style>.offer::after { content: "styled" }</style>',
      '<template><p>outer <template>inner</template> template</p></template>',
      '<noscript><p>Turn on JavaScript</p></noscript>',
      '<p>Card Members&#8217; &#x2018;offer&#x2019; &lt;terms&gt;</p></body></html>',
    ].join('')
    const { text, data } = splitPage(html)
    expect(text).toBe('Earn\u00a05X & moreCard Members’ ‘offer’ <terms>')
    expect(data).toContain('{"offer":"old offer"}')
    expect(data).toContain('outer  template')
    expect(data).toContain('inner')
    expect(data).not.toContain('styled')
  })

  test('list items read apart even with no space between them in the markup', () => {
    const { text } = splitPage(
      '<body><ul><li>Amazon</li><li>Crate &amp; Barrel</li><li>Walmart</li></ul></body>',
    )
    expect(containsQuote([text], 'Amazon Crate & Barrel Walmart')).toBe(true)
  })

  test('earning lines skip APRs and short fragments', () => {
    const lines = earningLines(PAGE)
    expect(lines).toContain(
      'Earn 2% cash back on every purchase when you redeem into SoFi.',
    )
    expect(lines.join(' ')).not.toMatch(/APR/)
  })
})

describe('compareSources', () => {
  const baseline = (innerText: string): SourcesLock =>
    compareSources(
      catalog,
      new Map([[url, ok(innerText)]]),
      { version: 1, pages: {} },
      '2026-10-24',
    ).nextLock

  test('an unchanged page reports nothing', () => {
    const { report } = compareSources(
      catalog,
      new Map([[url, ok(PAGE)]]),
      baseline(PAGE),
      '2026-10-31',
    )
    expect(hasChanges(report)).toBe(false)
    expect(formatReport(report, '2026-10-31')).toMatch(
      /Every rule is still backed/,
    )
  })

  test('the lock stores hashes, not the issuer text', () => {
    const lock = baseline(PAGE)
    expect(JSON.stringify(lock)).not.toMatch(/cash back/)
    expect(lock.pages[url]?.lines).toContain(
      lineKey('Earn 2% cash back on every purchase when you redeem into SoFi.'),
    )
  })

  test('a quote that disappears flags its rule', () => {
    const first = card.evidence[0]
    if (!first) throw new Error('no evidence')
    const changed = PAGE.replace(first.quote, 'something else entirely')
    const { report } = compareSources(
      catalog,
      new Map([[url, ok(changed)]]),
      baseline(PAGE),
      '2026-10-31',
    )
    expect(report.missingEvidence).toEqual([
      expect.objectContaining({ cardId: 'sofi-unlimited-2', rule: first.rule }),
    ])
    expect(formatReport(report, '2026-10-31')).toMatch(/backing text is gone/)
  })

  describe('a quote only in hidden text', () => {
    const first = card.evidence[0]
    if (!first) throw new Error('no evidence')
    const visible = PAGE.replace(first.quote, '')
    const check = (hidden: string, inPopup = false) => {
      const html = `<html><body><main>${visible}</main>${hidden}</body></html>`
      const { text, data } = splitPage(html)
      const load = { innerText: visible, fullText: text, pageData: data }
      const evidence = card.evidence.map((e) =>
        e === first && inPopup ? { ...e, in_popup: true as const } : e,
      )
      return compareSources(
        { ...catalog, cards: [{ ...card, evidence }] },
        new Map([[url, { url, ok: true, loads: [load, load] }]]),
        baseline(PAGE),
        '2026-10-31',
      ).report
    }
    const missing = (hidden: string, inPopup = false) =>
      check(hidden, inPopup).missingEvidence.map((m) => m.rule)
    const data = JSON.stringify({ props: { offer: first.quote } })
    const script = `<script id="__NEXT_DATA__" type="application/json">${data}</script>`

    test('fails when it is only in page data inside a script', () => {
      const report = check(script)
      expect(report.missingEvidence).toEqual([
        expect.objectContaining({ rule: first.rule, onlyInPageData: true }),
      ])
      expect(formatReport(report, '2026-10-31')).toMatch(
        /only in the page's embedded data/,
      )
    })

    test('passes in page data when marked in_popup', () => {
      expect(missing(script, true)).toEqual([])
    })

    test('fails when marked in_popup but gone from the page data too', () => {
      expect(missing('', true)).toEqual([first.rule])
      expect(check('').missingEvidence[0]?.onlyInPageData).toBe(false)
    })

    test('passes in a collapsed section, since it is not an offer quote', () => {
      expect(
        missing(`<details><summary>Terms</summary>${first.quote}</details>`),
      ).toEqual([])
    })

    test('passes in an overlay hidden with display: none', () => {
      expect(
        missing(
          `<div role="dialog" style="display: none"><p>${first.quote}</p></div>`,
        ),
      ).toEqual([])
    })
  })

  describe('an offer quote', () => {
    const offer = 'Earn a $200 bonus after you spend $500 in the first 3 months'
    const check = (
      shown: string,
      hidden: string,
      flags: { in_collapsed?: true; in_popup?: true } = {},
      rule = 'welcome_offer',
    ) => {
      const html = `<html><body><main>${PAGE}\n${shown}</main>${hidden}</body></html>`
      const { text, data } = splitPage(html)
      const load = {
        innerText: `${PAGE}\n${shown}`,
        fullText: text,
        pageData: data,
      }
      const withOffer = {
        ...card,
        welcome_offer: { dollars: 200, spend: 500, months: 3 },
        evidence: [...card.evidence, { rule, url, quote: offer, ...flags }],
      }
      return compareSources(
        { ...catalog, cards: [withOffer] },
        new Map([[url, { url, ok: true, loads: [load, load] }]]),
        baseline(PAGE),
        '2026-10-31',
      ).report
    }
    const details = `<details><summary>Offer terms</summary>${offer}</details>`
    const stale = `<div class="offer-v1" style="display: none">${offer}</div>`

    test('passes where the page shows it', () => {
      expect(check(offer, '').missingEvidence).toEqual([])
    })

    test('fails when only stale hidden copy has it, and says so', () => {
      const report = check('Earn a $250 bonus after you spend $500', stale)
      expect(report.missingEvidence).toEqual([
        expect.objectContaining({
          rule: 'welcome_offer',
          onlyInHiddenText: true,
          onlyInPageData: false,
        }),
      ])
      expect(formatReport(report, '2026-10-31')).toMatch(
        /only in the page's hidden text, not what it shows\. .*`in_collapsed: true`.*stale copy and the offer has changed/,
      )
    })

    test('fails in a collapsed section unless marked in_collapsed', () => {
      expect(check('', details).missingEvidence.map((m) => m.rule)).toEqual([
        'welcome_offer',
      ])
      expect(
        check('', details, { in_collapsed: true }).missingEvidence,
      ).toEqual([])
    })

    test('holds the first-year fee and offer exclusions to the same rule', () => {
      for (const rule of ['first_year_fee', 'not_with'])
        expect(
          check('', stale, {}, rule).missingEvidence.map((m) => m.rule),
        ).toEqual([rule])
    })

    test('marked in_collapsed but gone from the page altogether still fails', () => {
      const [m] = check('', '', { in_collapsed: true }).missingEvidence
      expect(m).toMatchObject({ onlyInHiddenText: false })
      expect(formatReport(check('', ''), '2026-10-31')).not.toMatch(
        /hidden text/,
      )
    })

    test('marked in_popup, it matches hidden text and page data as before', () => {
      expect(check('', stale, { in_popup: true }).missingEvidence).toEqual([])
    })
  })

  test('a new earning line and a removed one are both reported', () => {
    const changed = PAGE.replace(
      'Earn 2% cash back on every purchase when you redeem into SoFi.',
      'Earn 3% cash back at restaurants through 12/31/27.',
    )
    const { report } = compareSources(
      catalog,
      new Map([[url, ok(changed)]]),
      baseline(PAGE),
      '2026-10-31',
    )
    expect(report.newLines).toEqual([
      {
        url,
        lines: ['Earn 3% cash back at restaurants through 12/31/27.'],
        plain: false,
      },
    ])
    const gone =
      'Earn 2% cash back on every purchase when you redeem into SoFi.'
    expect(report.removedLines).toEqual([
      { url, keys: [lineKey(gone)], plain: false },
    ])
    expect(formatReport(report, '2026-10-31')).toContain(`- ${url}: 1 line(s)`)
    expect(formatReport(report, '2026-10-31', { [url]: [gone] })).toContain(
      `  - ${gone}`,
    )
  })

  test('copy that varies between loads is neither new nor removed', () => {
    const promo = 'Limited time: earn 10% back on select purchases this week.'
    const lock = baseline(PAGE)
    const withPromo = `${PAGE}\n${promo}`
    const firstOnly = compareSources(
      catalog,
      new Map([[url, ok(withPromo, PAGE)]]),
      lock,
      '2026-10-31',
    ).report
    expect(firstOnly.newLines).toEqual([])

    const shownOnce = PAGE.replace(
      'Earn 2% cash back on every purchase when you redeem into SoFi.',
      '',
    )
    const stillThere = compareSources(
      catalog,
      new Map([[url, ok(shownOnce, PAGE)]]),
      lock,
      '2026-10-31',
    ).report
    expect(stillThere.removedLines).toEqual([])
  })

  test("a page that can't be fetched is reported, not treated as changed", () => {
    const { report, nextLock } = compareSources(
      catalog,
      new Map([[url, { url, ok: false, reason: 'HTTP 403' }]]),
      baseline(PAGE),
      '2026-10-31',
    )
    expect(hasChanges(report)).toBe(false)
    expect(report.unreachable).toEqual([
      {
        url,
        reason: 'HTTP 403',
        cards: ['sofi-unlimited-2'],
        lastRead: '2026-10-24',
        quotes: card.evidence.map((e) => ({
          cardId: 'sofi-unlimited-2',
          rule: e.rule,
          quote: e.quote,
        })),
      },
    ])
    expect(nextLock.pages[url]?.checked).toBe('2026-10-24')
    const text = formatReport(report, '2026-10-31')
    expect(text).toMatch(/HTTP 403; last read 2026-10-24/)
    expect(text).toContain(`"${card.evidence[0]?.quote ?? ''}"`)
  })

  test('an unreachable page lists its quotes as unchecked', () => {
    const { report } = compareSources(
      catalog,
      new Map([[url, { url, ok: false, reason: 'HTTP 500' }]]),
      baseline(PAGE),
      '2026-10-31',
    )
    expect(report.checkedQuotes).toEqual(
      card.evidence.map((e) => ({
        cardId: card.id,
        rule: e.rule,
        url: e.url,
        quote: e.quote,
        result: 'unreachable',
        loads: 0,
      })),
    )
  })

  test('a quote missing from a page read as plain HTML says to check it in a browser', () => {
    const first = card.evidence[0]?.quote ?? ''
    const plain = (text: string): PageSnapshot => ({
      url,
      ok: true,
      plain: true,
      loads: loadsOf([text]),
    })
    const { report } = compareSources(
      catalog,
      new Map([[url, plain(first)]]),
      baseline(PAGE),
      '2026-10-31',
    )
    expect(report.missingEvidence.length).toBeGreaterThan(0)
    expect(report.missingEvidence.some((m) => m.quote === first)).toBe(false)
    expect(report.missingEvidence.every((m) => m.plainRead)).toBe(true)
    expect(formatReport(report, '2026-10-31')).toMatch(
      /refused the browser, so the page was read as plain HTML without its scripts\. Check it in a browser/,
    )
    const browser = compareSources(
      catalog,
      new Map([[url, ok(first)]]),
      baseline(PAGE),
      '2026-10-31',
    ).report
    expect(browser.missingEvidence.some((m) => m.plainRead)).toBe(false)
  })

  test("a plain HTML read with none of the page's quotes counts as unreachable", () => {
    const empty: PageSnapshot = {
      url,
      ok: true,
      plain: true,
      loads: [{ innerText: 'Menu', fullText: 'Menu', pageData: '' }],
    }
    const { report, nextLock } = compareSources(
      catalog,
      new Map([[url, empty]]),
      baseline(PAGE),
      '2026-10-31',
    )
    expect(report.missingEvidence).toEqual([])
    expect(report.unreachable.map((u) => u.url)).toEqual([url])
    expect(report.unreachable[0]?.reason).toMatch(
      /plain HTML has none of its quotes/,
    )
    expect(nextLock.pages[url]?.checked).toBe('2026-10-24')
  })

  test('only the named cards are checked; other pages keep their lock entries', () => {
    const other = 'https://other.example.com/'
    const lock = baseline(PAGE)
    const withOther: SourcesLock = {
      ...lock,
      pages: { ...lock.pages, [other]: { checked: '2026-01-01', lines: [] } },
    }
    const twoCards = {
      ...catalog,
      cards: [
        ...catalog.cards,
        { ...card, id: 'someone-else', source_urls: [other], evidence: [] },
      ],
    }
    const { report, nextLock } = compareSources(
      twoCards,
      new Map([[url, ok(PAGE)]]),
      withOther,
      '2026-10-31',
      new Set(['sofi-unlimited-2']),
    )
    expect(report.unreachable).toEqual([])
    expect(nextLock.pages[other]?.checked).toBe('2026-01-01')
    expect(nextLock.pages[url]?.checked).toBe('2026-10-31')
  })

  test('pages that are no longer sources drop out of the lock', () => {
    const lock = baseline(PAGE)
    const stale: SourcesLock = {
      ...lock,
      pages: {
        ...lock.pages,
        'https://old.example.com/': { checked: '2026-01-01', lines: [] },
      },
    }
    const { nextLock } = compareSources(
      catalog,
      new Map([[url, ok(PAGE)]]),
      stale,
      '2026-10-31',
    )
    expect(Object.keys(nextLock.pages)).toEqual([url])
  })

  test('an offer shown on some visits but not others is reported', () => {
    const offer = 'Earn a $300 bonus after you spend $3,000'
    const withOffer = {
      ...catalog,
      cards: [
        {
          ...card,
          welcome_offer: { dollars: 300, spend: 3000, months: 3 },
          evidence: [
            ...card.evidence,
            { rule: 'welcome_offer', url, quote: offer },
          ],
        },
      ],
    }
    const loads = new Map([[url, ok(`${PAGE}\n${offer}.`, PAGE)]])
    const { report } = compareSources(withOffer, loads, baseline(PAGE), 'today')
    expect(report.varyingOffers).toEqual([
      { cardId: card.id, url, quote: offer },
    ])
    expect(hasChanges(report)).toBe(true)
    expect(formatReport(report, 'today')).toMatch(/differed between visits/)

    const marked = {
      ...withOffer,
      cards: withOffer.cards.map((c) => ({
        ...c,
        welcome_offer: { ...c.welcome_offer, varies: true as const },
      })),
    }
    expect(
      compareSources(marked, loads, baseline(PAGE), 'today').report
        .varyingOffers,
    ).toEqual([])
  })
})

const GONE = 'Earn 2% cash back on every purchase when you redeem into SoFi.'
const ADDED = 'Earn 3% cash back at restaurants through 12/31/27.'
const CHANGED = PAGE.replace(GONE, ADDED)
const OFFER = 'Earn a $200 bonus after you spend $500 in the first 3 months'
const withOffer = {
  ...catalog,
  cards: [
    {
      ...card,
      welcome_offer: { dollars: 200, spend: 500, months: 3 },
      evidence: [
        ...card.evidence,
        { rule: 'welcome_offer', url, quote: OFFER },
      ],
    },
  ],
}
const lockOf = (text: string): SourcesLock =>
  compareSources(
    catalog,
    new Map([[url, ok(text)]]),
    { version: 1, pages: {} },
    '2026-10-24',
  ).nextLock

describe('a page read as plain HTML', () => {
  const plain = (...texts: string[]): PageSnapshot => ({
    url,
    ok: true,
    plain: true,
    loads: loadsOf(texts),
  })
  const run = (snap: PageSnapshot, cat = catalog) =>
    compareSources(cat, new Map([[url, snap]]), lockOf(PAGE), '2026-10-31')

  test("a quote found there is in the page's HTML, not confirmed as shown: neither verified nor missing", () => {
    const { report } = run(plain(PAGE))
    expect(report.missingEvidence).toEqual([])
    expect(report.plainReadQuotes).toEqual(
      card.evidence.map((e) => ({
        cardId: card.id,
        rule: e.rule,
        url: e.url,
        quote: e.quote,
      })),
    )
    expect(report.checkedQuotes.map((q) => q.result)).toEqual(
      card.evidence.map(() => 'plain-html'),
    )
    expect(hasChanges(report)).toBe(false)
    expect(needsHandCheck(report)).toBe(true)
    const text = formatReport(report, '2026-10-31')
    expect(text).not.toMatch(/Every rule is still backed/)
    expect(text).toMatch(
      /## Quotes found only in a plain HTML read\n\n.*not confirmed as shown/,
    )
    const [first] = card.evidence
    expect(text).toContain(
      `- **${card.id}** \`${first?.rule ?? ''}\`: "${first?.quote ?? ''}" (${url})`,
    )
  })

  test('the same quotes read in a browser are verified', () => {
    const { report } = run(ok(PAGE))
    expect(report.plainReadQuotes).toEqual([])
    expect(
      report.checkedQuotes.every((q) => q.result === 'shown' && q.loads === 2),
    ).toBe(true)
    expect(needsHandCheck(report)).toBe(false)
  })

  test('an offer quote found there is unconfirmed in the offers-only check too', () => {
    const report = compareOfferSources(
      withOffer,
      new Map([[url, plain(`${PAGE}\n${OFFER}.`)]]),
      lockOf(PAGE),
    )
    expect(report.missingEvidence).toEqual([])
    expect(report.varyingOffers).toEqual([])
    expect(report.plainReadQuotes).toEqual([
      { cardId: card.id, rule: 'welcome_offer', url, quote: OFFER },
    ])
    expect(formatReport(report, '2026-11-20', {}, true)).not.toMatch(
      /Every welcome offer is still/,
    )
  })

  test('every page read this way is marked: its lines, the page list, the lock and the load log', () => {
    const { report, nextLock } = run(plain(CHANGED))
    expect(report.plainPages).toEqual([{ url, cards: [card.id] }])
    expect(report.newLines).toEqual([{ url, lines: [ADDED], plain: true }])
    expect(report.removedLines).toEqual([
      { url, keys: [lineKey(GONE)], plain: true },
    ])
    const text = formatReport(report, '2026-10-31')
    expect(text).toContain(`- ${url} (read as plain HTML)\n  - ${ADDED}`)
    expect(text).toContain(`- ${url} (read as plain HTML): 1 line(s)`)
    expect(text).toMatch(
      new RegExp(
        `## Pages read as plain HTML\n\n.*\n\n- ${url.replace(/[.?*+()]/g, '\\$&')} \\(${card.id}\\)`,
      ),
    )
    expect(formatReport(run(plain(PAGE)).report, 'd')).toMatch(
      /## Pages read as plain HTML/,
    )
    expect(nextLock.pages[url]).toMatchObject({
      checked: '2026-10-31',
      plain: true,
    })
    expect(SourcesLockSchema.parse(nextLock)).toEqual(nextLock)
    expect(run(ok(CHANGED)).nextLock.pages[url]).not.toHaveProperty('plain')
    expect(SourcesLockSchema.parse(lockOf(PAGE))).toEqual(lockOf(PAGE))
    expect(loadLine(plain(PAGE), 'again')).toBe(
      `ok   again ${url} (plain HTML)\n`,
    )
    expect(loadLine(ok(PAGE), '  3s')).toBe(`ok     3s ${url}\n`)
  })

  test('a miss there blames the plain read, even when its HTML hides the quote', () => {
    const { text } = splitPage(
      `<html><body><main>${PAGE}</main><div style="display: none">${OFFER}</div></body></html>`,
    )
    const load = { innerText: PAGE, fullText: text, pageData: '' }
    const { report } = run(
      { url, ok: true, plain: true, loads: [load, load] },
      withOffer,
    )
    expect(report.missingEvidence).toEqual([
      expect.objectContaining({
        rule: 'welcome_offer',
        onlyInHiddenText: true,
        plainRead: true,
      }),
    ])
    const out = formatReport(report, '2026-10-31')
    expect(out).toMatch(
      /read as plain HTML without its scripts\..* Its HTML has the text, hidden, which a script may show\./,
    )
    expect(out).not.toMatch(/the offer has changed/)
  })
})

describe('a page read once', () => {
  const once = (text: string): PageSnapshot => ({
    url,
    ok: true,
    loads: [{ innerText: text, fullText: text, pageData: '' }],
  })
  const run = (snaps: Map<string, PageSnapshot>, cat = catalog) =>
    compareSources(cat, snaps, lockOf(PAGE), '2026-10-31').report
  const one = (text: string) => new Map([[url, once(text)]])
  const two = (first: string, second: string) =>
    withLoads(one(first), one(second))

  test('new and removed lines on its one load are unconfirmed, not changes', () => {
    const report = run(one(CHANGED))
    expect(report.newLines).toEqual([])
    expect(report.removedLines).toEqual([])
    expect(report.oneLoad.newLines).toEqual([
      { url, lines: [ADDED], plain: false },
    ])
    expect(report.oneLoad.removedLines).toEqual([
      { url, keys: [lineKey(GONE)], plain: false },
    ])
    expect(hasChanges(report)).toBe(false)
    expect(needsHandCheck(report)).toBe(true)
    expect(pagesToConfirm(report)).toEqual([url])
    const text = formatReport(report, '2026-10-31')
    expect(text).not.toMatch(/## New earning lines/)
    expect(text).toMatch(/## Seen on one load only/)
    expect(text).toContain(`  - ${ADDED}`)
  })

  test('a second load confirms them, or shows they varied', () => {
    const confirmed = run(two(CHANGED, CHANGED))
    expect(confirmed.newLines).toEqual([{ url, lines: [ADDED], plain: false }])
    expect(confirmed.oneLoad.newLines).toEqual([])
    expect(pagesToConfirm(confirmed)).toEqual([])
    expect(
      withLoads(
        one(PAGE),
        new Map([[url, { ...once(PAGE), plain: true }]]),
      ).get(url),
    ).toMatchObject({ plain: true })
    const varied = run(two(CHANGED, PAGE))
    expect(varied.newLines).toEqual([])
    expect(varied.removedLines).toEqual([])
    expect(hasChanges(varied)).toBe(false)
    expect(needsHandCheck(varied)).toBe(false)
  })

  test('a quote missing from its one load is unconfirmed until a second load', () => {
    const report = run(one(PAGE), withOffer)
    expect(report.missingEvidence).toEqual([])
    expect(report.oneLoad.missingEvidence).toEqual([
      expect.objectContaining({ rule: 'welcome_offer', quote: OFFER }),
    ])
    expect(
      report.checkedQuotes.find((q) => q.rule === 'welcome_offer'),
    ).toMatchObject({ result: 'missing', loads: 1 })
    expect(hasChanges(report)).toBe(false)
    expect(pagesToConfirm(report)).toEqual([url])
    expect(formatReport(report, 'd')).toMatch(
      /## Seen on one load only[\s\S]*\*\*sofi-unlimited-2\*\* `welcome_offer`/,
    )

    const shownOnSecond = run(two(PAGE, `${PAGE}\n${OFFER}.`), withOffer)
    expect(shownOnSecond.varyingOffers).toEqual([
      { cardId: card.id, url, quote: OFFER },
    ])
    expect(
      run(two(PAGE, PAGE), withOffer).missingEvidence.map((m) => m.rule),
    ).toEqual(['welcome_offer'])
  })

  test('a page that passes on its one load says offers that vary between visits were not looked for', () => {
    const report = run(one(PAGE))
    expect(report.readOnce).toEqual([url])
    expect(hasChanges(report)).toBe(false)
    expect(needsHandCheck(report)).toBe(false)
    expect(
      report.checkedQuotes.every((q) => q.result === 'shown' && q.loads === 1),
    ).toBe(true)
    const text = formatReport(report, 'd')
    expect(text).toMatch(/Every rule is still backed/)
    expect(text).toMatch(
      /## Pages read once\n\n.*offers that vary between visits.*\n\n- /,
    )
    expect(run(two(PAGE, PAGE)).readOnce).toEqual([])
  })

  test('the offers-only check holds a one-load miss back the same way', () => {
    const report = compareOfferSources(withOffer, one(PAGE), lockOf(PAGE))
    expect(report.missingEvidence).toEqual([])
    expect(report.oneLoad.missingEvidence.map((m) => m.rule)).toEqual([
      'welcome_offer',
    ])
    expect(report.readOnce).toEqual([url])
    expect(pagesToConfirm(report)).toEqual([url])
  })
})

describe('a data file that is not a card', () => {
  const irs =
    'https://www.irs.gov/payments/pay-your-taxes-by-debit-or-credit-card'
  const quote = 'Credit card 1.75% ($2.50 minimum)'
  const tax = {
    id: 'tax-payments',
    source_urls: [irs],
    evidence: [{ rule: 'pay1040', url: irs, quote }],
  }
  const snap = (text: string): PageSnapshot => ({
    url: irs,
    ok: true,
    loads: loadsOf([text]),
  })
  const run = (text: string, only?: ReadonlySet<string>) =>
    compareSources(
      catalog,
      new Map([
        [url, ok(PAGE)],
        [irs, snap(text)],
      ]),
      { version: 1, pages: {} },
      'today',
      only,
      [tax],
    )

  test('has its pages checked beside the cards, alone with --cards', () => {
    expect([...sourceUrls(catalog, undefined, [tax]).keys()]).toEqual([
      url,
      irs,
    ])
    expect([
      ...sourceUrls(catalog, new Set(['tax-payments']), [tax]).keys(),
    ]).toEqual([irs])
    expect(run(`Pay1040 Fees ${quote}`).report.missingEvidence).toEqual([])
  })

  test('a fee whose quote is gone is reported under the file', () => {
    const { report } = run('Pay1040 Fees Credit card 1.95% ($2.50 minimum)')
    expect(report.missingEvidence).toEqual([
      expect.objectContaining({ cardId: 'tax-payments', rule: 'pay1040' }),
    ])
  })
})

describe('offers-only check', () => {
  const offer = 'Earn a $300 bonus after you spend $3,000'
  const offerPage = 'https://example.com/card-offer'
  const withOffer = {
    ...catalog,
    cards: [
      {
        ...card,
        source_urls: [url, offerPage],
        welcome_offer: { dollars: 300, spend: 3000, months: 3 },
        evidence: [
          ...card.evidence,
          { rule: 'welcome_offer', url: offerPage, quote: offer },
        ],
      },
    ],
  }
  const snap = (page: string, ...texts: string[]): PageSnapshot => ({
    url: page,
    ok: true,
    loads: loadsOf(texts),
  })

  test('reads only the pages with offer quotes', () => {
    expect([...offerSourceUrls(withOffer).keys()]).toEqual([offerPage])
    expect([...offerSourceUrls(withOffer, new Set(['other'])).keys()]).toEqual(
      [],
    )
  })

  test('an unchanged offer reports nothing, and earning lines are left alone', () => {
    const report = compareOfferSources(
      withOffer,
      new Map([
        [offerPage, snap(offerPage, `New line: earn 9x on gas.\n${offer}.`)],
      ]),
      { version: 1, pages: {} },
    )
    expect(hasChanges(report)).toBe(false)
    expect(report.newPages).toEqual([])
    expect(formatReport(report, '2026-11-20', {}, true)).toMatch(
      /^# Welcome offer check, 2026-11-20[\s\S]*Every welcome offer is still on its issuer page\./,
    )
  })

  test('a changed offer, or one shown on only some visits, is reported', () => {
    const changed = compareOfferSources(
      withOffer,
      new Map([
        [
          offerPage,
          snap(offerPage, 'Earn a $200 bonus after you spend $3,000.'),
        ],
      ]),
      { version: 1, pages: {} },
    )
    expect(changed.missingEvidence.map((m) => m.rule)).toEqual([
      'welcome_offer',
    ])
    expect(hasChanges(changed)).toBe(true)
    expect(formatReport(changed, '2026-11-20', {}, true)).toMatch(
      /## Offers whose text is gone[\s\S]*\*\*sofi-unlimited-2\*\* `welcome_offer`/,
    )
    const varying = compareOfferSources(
      withOffer,
      new Map([[offerPage, snap(offerPage, `${offer}.`, 'Another offer.')]]),
      { version: 1, pages: {} },
    )
    expect(varying.varyingOffers).toEqual([
      { cardId: card.id, url: offerPage, quote: offer },
    ])
  })

  test('an "up to" offer missing from both loads gets a third, and is reported only if it is missing there too', () => {
    const varies = {
      ...withOffer,
      cards: withOffer.cards.map((c) => ({
        ...c,
        welcome_offer: { ...c.welcome_offer, varies: true as const },
      })),
    }
    const other = 'Earn a $200 bonus after you spend $500.'
    const twoLoads = new Map([[offerPage, snap(offerPage, other, other)]])
    const lock: SourcesLock = { version: 1, pages: {} }
    const first = compareOfferSources(varies, twoLoads, lock)
    expect(first.missingEvidence).toHaveLength(1)
    expect(pagesToLoadAgain(varies, first)).toEqual([offerPage])
    expect(pagesToLoadAgain(withOffer, first)).toEqual([])

    const shown = withLoads(
      twoLoads,
      new Map([[offerPage, snap(offerPage, `${offer}.`)]]),
    )
    expect(compareOfferSources(varies, shown, lock).missingEvidence).toEqual([])
    const stillGone = withLoads(
      twoLoads,
      new Map([[offerPage, snap(offerPage, other)]]),
    )
    expect(
      compareOfferSources(varies, stillGone, lock).missingEvidence,
    ).toHaveLength(1)
    expect(
      withLoads(
        twoLoads,
        new Map([
          [offerPage, { url: offerPage, ok: false, reason: 'HTTP 503' }],
        ]),
      ).get(offerPage),
    ).toEqual(twoLoads.get(offerPage))
  })

  test('the full check takes the third load the same way', () => {
    const varies = {
      ...withOffer,
      cards: withOffer.cards.map((c) => ({
        ...c,
        welcome_offer: { ...c.welcome_offer, varies: true as const },
      })),
    }
    const lock: SourcesLock = { version: 1, pages: {} }
    const loads = new Map([
      [url, ok(PAGE, PAGE)],
      [offerPage, snap(offerPage, 'Other offer.', 'Other offer.')],
    ])
    const first = compareSources(varies, loads, lock, 'today').report
    expect(pagesToLoadAgain(varies, first)).toEqual([offerPage])
    const again = withLoads(
      loads,
      new Map([[offerPage, snap(offerPage, `${offer}.`)]]),
    )
    expect(
      compareSources(varies, again, lock, 'today').report.missingEvidence,
    ).toEqual([])
  })

  test('a page it could not read lists only its offer quotes', () => {
    const report = compareOfferSources(
      withOffer,
      new Map([[offerPage, { url: offerPage, ok: false, reason: 'HTTP 503' }]]),
      {
        version: 1,
        pages: { [offerPage]: { checked: '2026-11-16', lines: [] } },
      },
    )
    expect(report.unreachable).toEqual([
      {
        url: offerPage,
        reason: 'HTTP 503',
        cards: [card.id],
        lastRead: '2026-11-16',
        quotes: [{ cardId: card.id, rule: 'welcome_offer', quote: offer }],
      },
    ])
  })

  test('pages take turns by site', () => {
    expect(
      takingTurns([
        'https://a.com/1',
        'https://a.com/2',
        'https://a.com/3',
        'https://b.com/1',
        'https://c.com/1',
        'https://b.com/2',
      ]),
    ).toEqual([
      'https://a.com/1',
      'https://b.com/1',
      'https://c.com/1',
      'https://a.com/2',
      'https://b.com/2',
      'https://a.com/3',
    ])
  })
})

test("data/protections.yaml's quotes are checked with their card's, popups marked", () => {
  const url =
    'https://creditcards.chase.com/rewards-credit-cards/sapphire/preferred'
  const checked = withPerkEvidence({
    ...realCatalog,
    perks: { checkout: [], perks: [], activate: [] },
    protections: {
      cell_phone: [],
      car_rental: [
        {
          card: 'chase-sapphire-preferred',
          coverage: 'primary',
          evidence: [
            { url, quote: 'a quote in a drawer', in_popup: true },
            { url, quote: 'a quote in its text' },
          ],
        },
      ],
    },
  })
  const csp = checked.cards.find((c) => c.id === 'chase-sapphire-preferred')
  expect(csp?.evidence.filter((e) => e.rule === 'car-rental-coverage')).toEqual(
    [
      {
        rule: 'car-rental-coverage',
        url,
        quote: 'a quote in a drawer',
        in_popup: true,
      },
      { rule: 'car-rental-coverage', url, quote: 'a quote in its text' },
    ],
  )
})

describe('splitting a run by issuer', () => {
  const tax = { id: 'tax-payments', source_urls: [], evidence: [] }
  const amex = realCatalog.cards
    .filter((c) => c.issuer === 'amex')
    .map((c) => c.id)

  test('without issuers, the run checks what --cards names', () => {
    expect(cardsToCheck(realCatalog, [tax])).toBeUndefined()
    const only = new Set(['amex-gold'])
    expect(cardsToCheck(realCatalog, [tax], only)).toBe(only)
  })

  test("one issuer's run and the rest's run check every card once", () => {
    const amexRun = cardsToCheck(
      realCatalog,
      [tax],
      undefined,
      new Set(['amex']),
    )
    const rest = cardsToCheck(
      realCatalog,
      [tax],
      undefined,
      undefined,
      new Set(['amex']),
    )
    expect(amex.length).toBeGreaterThan(0)
    expect([...(amexRun ?? [])].sort()).toEqual([...amex].sort())
    expect(rest?.has('tax-payments')).toBe(true)
    expect(amex.some((id) => rest?.has(id))).toBe(false)
    expect((amexRun?.size ?? 0) + (rest?.size ?? 0)).toBe(
      realCatalog.cards.length + 1,
    )
  })

  test('--cards narrows an issuer run', () => {
    expect([
      ...(cardsToCheck(
        realCatalog,
        [tax],
        new Set(['amex-gold', 'tax-payments']),
        new Set(['amex']),
      ) ?? []),
    ]).toEqual(['amex-gold'])
  })
})

describe('fetching', () => {
  test("a firewall's refusal of the browser is told apart from other failures", () => {
    expect(refusedAtEdge('HTTP 403')).toBe(true)
    expect(
      refusedAtEdge(
        'page.goto: net::ERR_HTTP2_PROTOCOL_ERROR at https://www.pnc.com/',
      ),
    ).toBe(true)
    expect(refusedAtEdge('HTTP 404')).toBe(false)
    expect(refusedAtEdge('no response within 120s')).toBe(false)
    expect(refusedAtEdge('only 455 characters of text (likely blocked)')).toBe(
      false,
    )
  })

  test('a PDF is named as one, not as a blocked page', () => {
    expect(
      isPdf(
        'page.goto: Download is starting\nCall log: navigating to "https://www.pnc.com/x.pdf"',
      ),
    ).toBe(true)
    expect(isPdf('', 'application/pdf')).toBe(true)
    expect(isPdf('', 'Application/PDF; charset=binary')).toBe(true)
    expect(isPdf('', 'text/html; charset=utf-8')).toBe(false)
    expect(isPdf('only 10 characters of text (likely blocked)')).toBe(false)
  })

  test("a PDF's text is read like a page's, on every line", async () => {
    const result = await readPdf(
      tinyPdf([
        'Cash Rewards Visa',
        'Earn 4% cash back on gas (up to $8,000 a year).',
        'Earn 1% cash back on all other eligible purchases.',
      ]),
    )
    if (!result.ok) throw new Error(result.reason)
    expect(result.pdf).toBe(true)
    expect(
      containsQuote(
        [result.load.innerText],
        'Earn 4% cash back on gas (up to $8,000 a year).',
      ),
    ).toBe(true)
    expect(result.load.fullText).toBe(result.load.innerText)
    expect(earningLines(result.load.innerText)).toEqual([
      'Earn 4% cash back on gas (up to $8,000 a year).',
      'Earn 1% cash back on all other eligible purchases.',
    ])
  })

  test("an XML list's values are read in order, a quote to an entry", () => {
    const bytes = new TextEncoder().encode(
      '\uFEFF<?xml version="1.0" encoding="UTF-8"?><ISO_4217><CcyTbl><CcyNtry><CtryNm>PANAMA</CtryNm><CcyNm>US Dollar</CcyNm><Ccy>USD</Ccy><CcyNbr>840</CcyNbr></CcyNtry></CcyTbl></ISO_4217>',
    )
    expect(isXml(bytes)).toBe(true)
    expect(isXml(new TextEncoder().encode('%PDF-1.7'))).toBe(false)
    const result = readXml(bytes)
    if (!result.ok) throw new Error(result.reason)
    expect(containsQuote([result.load.innerText], 'PANAMA US Dollar USD')).toBe(
      true,
    )
  })

  test("a PDF that doesn't parse, or has no text, is named as unread", async () => {
    expect(
      await readPdf(new TextEncoder().encode('<html>not a pdf</html>')),
    ).toEqual({ ok: false, reason: PDF_NOT_READ })
    expect(await readPdf(tinyPdf([]))).toEqual({
      ok: false,
      reason: PDF_NOT_READ,
    })
  })
})

function tinyPdf(lines: string[]): Uint8Array {
  const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`)
  const content = `BT /F1 12 Tf 16 TL 72 720 Td ${lines.map((l) => `(${escape(l)}) Tj T*`).join(' ')} ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = pdf.length
    pdf += `${String(i + 1)} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = pdf.length
  pdf += `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`
  for (const at of offsets) pdf += `${String(at).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}
