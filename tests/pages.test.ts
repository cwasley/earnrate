import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  dateRange,
  listedCreditText,
  longDate,
  quarterYear,
  shortDate,
  wholeDollars,
} from '../src/engine/text.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { quarters } from '../scripts/pages/quarterly.ts'
import { protectionPath } from '../scripts/pages/protections.ts'
import { yearEnd } from '../scripts/pages/year-end.ts'
import { PILLS_CSS, pillsHtml } from '../scripts/pages/card-pills.ts'
import { cardPills } from '../src/engine/card-pills.ts'
import { offerCheckedOn } from '../src/engine/offers.ts'
import { offerChecked } from '../src/engine/checked.ts'
import { FEE_CHECK_TITLE } from '../src/engine/fee-check.ts'
import { FROM_OPENING } from '../src/engine/welcome-offers.ts'
import { formatStatus } from '../src/sources/status.ts'
import {
  OFFER_HISTORY_CAVEAT,
  offerHistoryText,
} from '../src/engine/offer-history.ts'
import { addDays, inEffect, periodKey } from '../src/engine/periods.ts'
import { allCreditsYear } from '../src/engine/credits.ts'
import {
  DESCRIPTION_MAX,
  esc,
  ANDROID_CTA,
  PHONE_CTA,
  TITLE_MAX,
  AI_LINK,
} from '../scripts/pages/site.ts'
import { ROOT } from './helpers.ts'
import { scan, unexplained, type Finding } from './no-minus-helpers.ts'
import { PAGES_CSS_LINK } from '../scripts/pages/site.ts'
import { FILTER_SCRIPT, filterScript } from '../scripts/pages/filter.ts'
import {
  cardMatchesTyped,
  familiarName,
  plainName,
} from '../src/engine/card-search.ts'
import { otherNames } from '../src/engine/other-names.ts'
import { cardText } from '../src/format/card-text.ts'
import { landingPage } from '../site/vite.config.ts'
import { APP_BANNER, APP_STORE_URL } from '../site/app-store.ts'
import { homeScreenScript } from '../site/home-screen.ts'
import { siteFooter } from '../scripts/pages/site.ts'
import { LIFE_EVENTS } from '../src/engine/life-events.ts'
import { eventPath } from '../scripts/pages/life-events.ts'
import { PICKER_SCRIPT } from '../scripts/pages/welcome-offers.ts'
import { CARD_SURCHARGE_NOTE, OFFERS_MAY_DIFFER } from '../src/engine/offers.ts'
import {
  catalog,
  today,
  ctx,
  unescape,
  htmlFiles,
  STALE,
  checks,
  buildPages,
  answerAndRanking,
} from './pages-helpers.ts'

const PROTECTION_PATHS = [
  protectionPath('cell_phone'),
  protectionPath('car_rental'),
]

describe('the built static pages', () => {
  let out = ''
  // The same build with a checks/sources.json.
  let outChecked = ''
  let pages: { file: string; html: string }[] = []

  beforeAll(async () => {
    out = mkdtempSync(path.join(tmpdir(), 'earnrate-pages-'))
    outChecked = mkdtempSync(path.join(tmpdir(), 'earnrate-pages-checked-'))
    const status = path.join(outChecked, 'sources.json')
    writeFileSync(status, formatStatus(checks))
    await Promise.all([buildPages(out, ''), buildPages(outChecked, status)])
    rmSync(status)
    pages = [
      ...htmlFiles(out),
      ...htmlFiles(path.join(ROOT, 'site')).filter(
        (f) => !f.includes(`${path.sep}public${path.sep}`),
      ),
    ].map((file) => ({ file, html: readFileSync(file, 'utf8') }))
  }, 420_000)

  afterAll(() => {
    rmSync(out, { recursive: true, force: true })
    rmSync(outChecked, { recursive: true, force: true })
  })

  // The life-event pages' rows carry no date.
  const offerPages = (dir: string) => [path.join(dir, 'welcome-offers.html')]
  const rowDates = (html: string) =>
    new Map(
      html
        .split('<li data-anchor="')
        .slice(1)
        .map((row) => [
          row.slice(0, row.indexOf('"')),
          /· ((?:checked|offer seen on [^<]*? page) [A-Z][a-z]{2} \d+, \d{4})<\/span>/.exec(
            row,
          )?.[1],
        ]),
    )

  test('welcome-offer rows show the last passed offers check, or the review date without one', () => {
    let later = 0
    for (const [plain, checked] of offerPages(out).map((f) => [
      f,
      f.replace(out, outChecked),
    ])) {
      const before = rowDates(readFileSync(plain ?? '', 'utf8'))
      const after = rowDates(readFileSync(checked ?? '', 'utf8'))
      expect(before.size, plain).toBeGreaterThan(0)
      expect([...after.keys()]).toEqual([...before.keys()])
      for (const [id, date] of before) {
        const card = catalog.cards.find((c) => c.id === id)
        if (!card) throw new Error(`no card ${id}`)
        expect(date, id).toBe(`checked ${shortDate(offerCheckedOn(card))}`)
        const shown = offerChecked(card, { ...catalog, checks }).day
        if (shown === offerCheckedOn(card))
          expect(after.get(id), id).toBe(`checked ${shortDate(shown)}`)
        else {
          expect(after.get(id), id).toMatch(
            new RegExp(` page ${shortDate(shown)}$`),
          )
          expect(after.get(id), id).toMatch(/^offer seen on /)
          later++
        }
        if (id === STALE) expect(shown).toBe(offerCheckedOn(card))
      }
    }
    expect(later).toBeGreaterThan(0)
  })

  test('the status file moves no lastmod, sitemap entry, JSON-LD date or IndexNow input', () => {
    const files = (dir: string) =>
      readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((f) => statSync(path.join(dir, f)).isFile())
        .sort()
    const names = files(out)
    expect(files(outChecked)).toEqual(names)
    expect(names).toContain('sitemap.xml')
    let changed = 0
    for (const name of names) {
      const a = readFileSync(path.join(out, name), 'utf8')
      const b = readFileSync(path.join(outChecked, name), 'utf8')
      if (!name.endsWith('.html')) {
        expect(b === a, name).toBe(true)
        continue
      }
      expect(b.match(/"dateModified":"[^"]*"/g), name).toEqual(
        a.match(/"dateModified":"[^"]*"/g),
      )
      if (b !== a) changed++
    }
    expect(changed).toBeGreaterThan(100)
  })

  test('card pages give the last check, with the full review behind a tap', () => {
    const page = (dir: string, id: string) =>
      readFileSync(path.join(dir, 'cards', `${id}.html`), 'utf8')
    const card = catalog.cards.find((c) => c.id === 'chase-freedom-unlimited')
    if (!card) throw new Error('card missing')
    const day = shortDate(addDays(card.last_verified, 1))
    expect(page(out, card.id)).toContain(
      `Checked against Chase's terms ${shortDate(card.last_verified)}</p>`,
    )
    const checked = page(outChecked, card.id)
    expect(checked).toContain(
      `<details class="updated checked-on"><summary>Chase · Personal card · Checked ${day}</summary><p>Automatic check: every quoted term is still on Chase's pages.</p></details>`,
    )
    const stale = page(outChecked, STALE)
    expect(stale).not.toContain('checked-on')
  })

  test("no check confirms an absence: a comparison's card with no offer is undated", () => {
    const dir = path.join(outChecked, 'compare')
    const absent = readdirSync(dir)
      .map((f) => readFileSync(path.join(dir, f), 'utf8'))
      .flatMap((html) =>
        [
          ...html.matchAll(
            /<li><strong>[^<]*:<\/strong> no public welcome offer[^<]*<\/li>/g,
          ),
        ].map((m) => m[0]),
      )
    expect(absent.length).toBeGreaterThan(0)
    for (const line of absent)
      expect(line).toMatch(
        / no public welcome offer on its bank's page\.<\/li>$/,
      )
  })

  test('pages about many cards say when they were checked and when they last changed', () => {
    const plain = readFileSync(path.join(out, 'welcome-offers.html'), 'utf8')
    const checked = readFileSync(
      path.join(outChecked, 'welcome-offers.html'),
      'utf8',
    )
    const updated = /<p class="updated">Updated ([^<]+)<\/p>/.exec(plain)?.[1]
    expect(updated).toBeDefined()
    expect(checked).toMatch(
      new RegExp(
        `<details class="updated checked-on checked-older"><summary>Checked [A-Z][a-z]{2} \\d+(, \\d{4})? – [A-Z][a-z]{2} \\d+, \\d{4} · Last changed ${updated ?? ''}</summary>`,
      ),
    )
  })

  test('every page that links pages.css opts in to page fades inline first', async () => {
    const plugin = landingPage()
    const transform = plugin.transformIndexHtml as unknown as (
      html: string,
      ctx: { filename: string },
    ) => Promise<string>
    const missing: string[] = []
    let checked = 0
    for (const { file, html } of pages) {
      // The statement check carries all of pages.css inside the page.
      if (!html.includes(PAGES_CSS_LINK) || file.endsWith('statement.html'))
        continue
      const built = file.startsWith(out)
        ? html
        : await transform(html, { filename: file })
      const head = built.slice(0, built.indexOf('</head>'))
      const optIn = head.indexOf('@view-transition { navigation: auto; }')
      if (optIn === -1 || optIn > head.indexOf(PAGES_CSS_LINK))
        missing.push(path.relative(ROOT, file))
      checked++
    }
    expect(checked).toBeGreaterThan(100)
    expect(missing).toEqual([])
  }, 30_000)

  test('every title and description fits in a search result', () => {
    const over: string[] = []
    for (const { file, html } of pages) {
      const title = unescape(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '')
      const description = unescape(
        /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1] ?? '',
      ).replace(/\s+/g, ' ')
      if (title.length > TITLE_MAX)
        over.push(`${file}: title is ${String(title.length)}: ${title}`)
      if (description.length > DESCRIPTION_MAX)
        over.push(
          `${file}: description is ${String(description.length)}: ${description}`,
        )
    }
    expect(over).toEqual([])
  })

  test("every page except the statement check and private reader offers the iPhone app in Safari's banner", () => {
    const head = (html: string) => html.slice(0, html.indexOf('</head>'))
    const missing = pages
      .filter(
        ({ file }) =>
          !file.endsWith('statement.html') &&
          file !== path.join(ROOT, 'site/who-pays.html'),
      )
      .filter(({ html }) => head(html).split(APP_BANNER).length !== 2)
      .map(({ file }) => file)
    expect(missing).toEqual([])
    const statement = pages.find(({ file }) => file.endsWith('statement.html'))
    expect(statement?.html).not.toContain('apple-itunes-app')
    expect(
      readFileSync(path.join(ROOT, 'site/who-pays.html'), 'utf8'),
    ).not.toContain('apple-itunes-app')
    expect(readFileSync(path.join(out, 'sitemap.xml'), 'utf8')).not.toContain(
      '/who-pays',
    )
    const site = (file: string) =>
      readFileSync(path.join(ROOT, 'site', file), 'utf8')
    for (const file of ['index.html', 'rate.html', 'sheet.html'])
      expect(site(file), file).toContain(APP_BANNER)
    for (const file of ['index.html', 'privacy.html'])
      expect(site(file), file).toContain(`href="${APP_STORE_URL}"`)
    expect(
      readFileSync(path.join(out, 'cards', 'amex-gold.html'), 'utf8'),
    ).toContain(APP_BANNER)
    expect(pages.length).toBeGreaterThan(100)
  })

  test('a card page has one row for a store that pays only by some ways of paying, and none at 0x', () => {
    const html = readFileSync(
      path.join(out, 'cards', 'td-bank-nordstrom-visa.html'),
      'utf8',
    )
    const rows = html.split('<ol class="cards rules">')[1]?.split('</ol>')[0]
    expect(rows?.match(/<strong>Nordstrom Rack<\/strong>/g)).toHaveLength(1)
    expect(rows).toContain(
      '<strong>Everything else</strong> <span class="rate">1x</span>',
    )
    expect(html).not.toMatch(/\b0x\b/)
  })

  test("a card page's rate that needs a membership sits right above the card's own rate it improves", () => {
    const rates = (id: string) =>
      (
        readFileSync(path.join(out, 'cards', `${id}.html`), 'utf8')
          .split('<ol class="cards rules">')[1]
          ?.split('</ol>')[0] ?? ''
      )
        .split('<li><div><span class="row-head">')
        .slice(1)
        .map((row) => {
          const rate = /<span class="rate">([^<]+)</.exec(row)?.[1] ?? ''
          const member =
            /<span class="rate-with">(With [^<]+)<\/span><\/strong>/.exec(
              row,
            )?.[1]
          return member === undefined ? rate : `${rate} ${member}`
        })
    expect(rates('bank-of-america-customized-cash-rewards')).toEqual([
      '5.25% With BofA Rewards Premier',
      '4.5% With BofA Rewards Preferred Honors',
      '3.75% With BofA Rewards Preferred Plus',
      '3.3% With BofA Rewards Member',
      '3%',
      '3.5% With BofA Rewards Premier',
      '3% With BofA Rewards Preferred Honors',
      '2.5% With BofA Rewards Preferred Plus',
      '2.2% With BofA Rewards Member',
      '2%',
      '1.75% With BofA Rewards Premier',
      '1.5% With BofA Rewards Preferred Honors',
      '1.25% With BofA Rewards Preferred Plus',
      '1.1% With BofA Rewards Member',
      '1%',
    ])
    expect(rates('chase-prime-visa').slice(6)).toEqual([
      '3%',
      '5% With Amazon Prime',
      '3%',
      '5% With Amazon Prime',
      '3%',
      '2%',
      '2%',
      '2%',
      '1%',
    ])
  })

  test('no page links to a page that does not exist', () => {
    const exists = (href: string) => {
      const p = decodeURIComponent(href.split(/[?#]/)[0] ?? '')
      if (p === '/' || p === '' || p === '/connect') return true
      const candidates = p.endsWith('/')
        ? [path.join(out, p, 'index.html')]
        : [
            path.join(out, `${p}.html`),
            path.join(out, p),
            path.join(ROOT, 'site', `${p}.html`),
            path.join(ROOT, 'site/public', p),
          ]
      return candidates.some((c) => existsSync(c))
    }
    const broken: string[] = []
    for (const { file, html } of pages)
      for (const m of html.matchAll(/href="(\/[^"]*)"/g)) {
        const href = unescape(m[1] ?? '')
        if (!exists(href)) broken.push(`${file} → ${href}`)
      }
    expect([...new Set(broken)]).toEqual([])
  })

  test('every card drawn in a list links to its page, or its comparison', () => {
    const rows = pages.flatMap(({ file, html }) =>
      [
        ...html.matchAll(
          /<li\b(?:(?!<\/?li\b)[\s\S])*?class="card-art"[\s\S]*?<\/li>/g,
        ),
      ].map(([row]) => ({ file, row })),
    )
    expect(rows.length).toBeGreaterThan(1000)
    expect(
      rows
        .filter(({ row }) => !/href="\/(cards|compare)\/[a-z]/.test(row))
        .map(
          ({ file, row }) =>
            `${file}: ${row
              .replace(/<[^>]*>/g, ' ')
              .trim()
              .slice(0, 80)}`,
        ),
    ).toEqual([])
  })

  test('every page is in the sitemap and linked from another page', () => {
    const sitemap = readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
    const listed = new Set(
      [...sitemap.matchAll(/<loc>https:\/\/earnrate\.dev([^<]*)<\/loc>/g)].map(
        (m) => m[1] ?? '',
      ),
    )
    const linked = new Set(
      pages.flatMap(({ html }) =>
        [...html.matchAll(/href="(\/[^"#?]*)/g)].map((m) => m[1] ?? ''),
      ),
    )
    const missing: string[] = []
    for (const file of htmlFiles(out)) {
      const rel = path.relative(out, file).split(path.sep).join('/')
      if (rel === '404.html') continue
      const url = `/${rel.replace(/index\.html$/, '').replace(/\.html$/, '')}`
      const html = readFileSync(file, 'utf8')
      const noindex = html.includes(
        '<meta name="robots" content="noindex, follow" />',
      )
      const canonical =
        /<link rel="canonical" href="https:\/\/earnrate\.dev([^"]*)" \/>/.exec(
          html,
        )?.[1]
      if (canonical === undefined) missing.push(`${url} has no canonical`)
      // The sitemap is exactly the pages to index: not noindex, and their
      // own canonical.
      const indexable = !noindex && canonical === url
      if (!indexable && listed.has(url))
        missing.push(`${url} is not to be indexed but is in the sitemap`)
      if (indexable && !listed.has(url))
        missing.push(`${url} not in the sitemap`)
      if (
        canonical !== undefined &&
        canonical !== url &&
        !listed.has(canonical)
      )
        missing.push(`${url}'s canonical ${canonical} is not in the sitemap`)
      // Links to a page that isn't indexed go to the page that answers for
      // it, so it may have none.
      if (!linked.has(url) && !noindex)
        missing.push(`${url} not linked from any page`)
    }
    expect(missing).toEqual([])
    const indexed = (prefix: string) =>
      [...listed].filter((u) => u.startsWith(prefix) && u !== prefix).length
    // Store and category pages, comparisons and year-end pages are each
    // indexed only where they say something of their own.
    const guides = PROTECTION_PATHS.filter((p) => listed.has(p)).length
    expect(guides).toBe(2)
    expect(indexed('/best/') - guides).toBeGreaterThan(130)
    expect(indexed('/best/') - guides).toBeLessThan(270)
    expect(indexed('/compare/')).toBeGreaterThan(40)
    expect(indexed('/compare/')).toBeLessThan(100)
    expect(indexed('/year-end/')).toBeLessThan(25)
    expect(indexed('/cards/')).toBe(catalog.cards.length)
  })

  test('no static page links a page that is not to be indexed, except a category page its stores fall back to', () => {
    const noindex = new Map<string, string>()
    for (const file of htmlFiles(out)) {
      const rel = path.relative(out, file).split(path.sep).join('/')
      const url = `/${rel.replace(/index\.html$/, '').replace(/\.html$/, '')}`
      const html = readFileSync(file, 'utf8')
      if (html.includes('<meta name="robots" content="noindex, follow" />'))
        noindex.set(url, html)
    }
    // A category page that stays out of search (its ranking is everyday
    // spending's, or it's only a note) is still the page for its kind of
    // purchase, and holds the rows its stores' links go to.
    const index = readFileSync(path.join(out, 'best', 'index.html'), 'utf8')
    const categories = new Set(
      [
        ...index.matchAll(
          /<h2><a href="(\/best\/[^"]+)"|class="cat-all"[^>]*><a href="(\/best\/[^"]+)"/g,
        ),
      ].map((m) => m[1] ?? m[2] ?? ''),
    )
    expect(categories.size).toBeGreaterThan(30)
    const fallback = (url: string) => categories.has(url)
    const bad: string[] = []
    for (const { file, html } of pages) {
      if (file.endsWith('404.html')) continue
      const self = `/${path
        .relative(out, file)
        .split(path.sep)
        .join('/')
        .replace(/index\.html$/, '')
        .replace(/\.html$/, '')}`
      for (const m of html.matchAll(/href="(\/[^"#?]*)/g)) {
        const to = m[1] ?? ''
        if (to !== self && noindex.has(to) && !fallback(to))
          bad.push(`${path.relative(out, file)} → ${to}`)
      }
    }
    expect([...new Set(bad)]).toEqual([])
  })

  test('The earnrate score page is in the sitemap, linked from every page, with its own title and one preview image', () => {
    const sitemap = readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
    expect(sitemap).toContain('<loc>https://earnrate.dev/rate</loc>')
    const rate = readFileSync(path.join(ROOT, 'site/rate.html'), 'utf8')
    expect(unescape(/<title>([^<]*)<\/title>/.exec(rate)?.[1] ?? '')).toBe(
      'earnrate score: what your cards earn in a year · earnrate',
    )
    expect(rate).toContain('<!--earnrate:header-->')
    expect(rate).toContain('<!--earnrate:footer-->')
    expect(rate).toContain('content="https://earnrate.dev/og/rate.jpg"')
    const descriptions = [
      ...rate.matchAll(
        /<meta\s+(?:name="description"|property="og:description")\s+content="([^"]*)"/g,
      ),
    ].map((m) => m[1] ?? '')
    expect(descriptions).toHaveLength(2)
    for (const d of descriptions) {
      expect(d.length).toBeLessThanOrEqual(155)
      expect(d).not.toMatch(/flat-rate|best two/)
    }
    const card = readFileSync(path.join(out, 'cards', 'amex-gold.html'), 'utf8')
    expect(card).toContain('<a href="/rate">Your earnrate score</a>')
  })

  test('the welcome-offer hub and each life-event page are built, indexed and linked: the hub from the footer, card pages and bonus rules, each event from the hub', () => {
    const sitemap = readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
    const hub = readFileSync(path.join(out, 'welcome-offers.html'), 'utf8')
    expect(hub).toContain(
      'Applying can affect your credit score, and approval is up to the bank.',
    )
    const events = LIFE_EVENTS.map((e) => ({
      path: eventPath(e),
      html: readFileSync(
        path.join(out, `${eventPath(e).slice(1)}.html`),
        'utf8',
      ),
    }))
    for (const page of [{ path: '/welcome-offers', html: hub }, ...events]) {
      expect(page.html, page.path).not.toContain('noindex')
      expect(sitemap, page.path).toContain(
        `<loc>https://earnrate.dev${page.path}</loc>`,
      )
      expect(page.html.split(PICKER_SCRIPT).length - 1, page.path).toBe(1)
      expect(page.html, page.path).toMatch(
        /<section class="picker" data-picker hidden>/,
      )
      expect(page.html, page.path).toContain('BreadcrumbList')
    }
    for (const e of events) expect(hub, e.path).toContain(`href="${e.path}"`)
    const bigExpense = hub.indexOf('<h2 id="big-expense">')
    expect(bigExpense).toBeGreaterThan(hub.indexOf('<section class="picker"'))
    expect(bigExpense).toBeLessThan(hub.indexOf('id="personal"'))
    expect(hub).toContain('"@type":"ItemList"')
    expect(hub).toContain('<h1>Best credit card welcome offers</h1>')
    expect(
      events.find((e) => e.path === '/welcome-offers/wedding')?.html,
    ).toContain('<h1>Best credit cards for wedding expenses</h1>')
    const bonus = readFileSync(path.join(out, 'bonus-rules.html'), 'utf8')
    expect(bonus).toContain('href="/welcome-offers"')
    const gold = readFileSync(path.join(out, 'cards', 'amex-gold.html'), 'utf8')
    expect(gold).toContain('href="/welcome-offers"')
    expect(siteFooter()).toContain('href="/welcome-offers"')
    expect(siteFooter()).toContain('href="/bonus-rules"')
    expect(siteFooter()).toContain(
      '<p>Free, no affiliate links, made by Collin Wasley. Information, not financial advice.',
    )
    expect(siteFooter()).toContain('href="/terms"')
    const taxes = events.find((e) => e.path === '/welcome-offers/taxes')?.html
    expect(taxes).toContain('<h2 id="fees">')
    expect(taxes).toContain('Pay1040')
    expect(taxes).toMatch(/minimum as tax costs \$/)
    // The one sentence on these pages not from card data, said once each,
    // except on taxes, where the IRS's own fee takes its place.
    for (const e of events)
      expect(e.html.split(esc(CARD_SURCHARGE_NOTE)).length - 1, e.path).toBe(
        e.path === '/welcome-offers/taxes' ? 0 : 1,
      )
  })

  test('comparison pages, fee tables, cheaper-card leads and offer rows never show a minus figure', () => {
    for (const { file, html } of pages) {
      if (!file.startsWith(out)) continue
      if (file.includes(`${path.sep}compare${path.sep}`))
        expect(html, file).not.toContain('−$')
      expect(html, file).not.toMatch(
        /<td>−\$|class="(?:rate|tile-num)">−|a year to the [^.<]*−\$/,
      )
    }
  })

  test('only points that move to partners are said to transfer', () => {
    const page = (file: string) => readFileSync(path.join(out, file), 'utf8')
    const transfers = /transferr(?:ed|ing) (?:them )?to airlines or hotels/
    const united = page('cards/chase-united-explorer.html')
    expect(united).not.toMatch(transfers)
    expect(united).toContain('; a published estimate is about ')
    expect(page('cards/capital-one-venture-x.html')).toMatch(transfers)
    expect(
      page('compare/chase-united-explorer-vs-chase-united-gateway.html'),
    ).not.toMatch(transfers)
  })

  test("a card's page has its pills under its name, and says once that it's a business card", () => {
    const page = (file: string) => readFileSync(path.join(out, file), 'utf8')
    for (const card of catalog.cards) {
      const html = page(`cards/${card.id}.html`)
      expect(html, card.id).toContain(
        `<h1>${esc(card.name)}</h1></div>\n      ${pillsHtml(cardPills(catalog, card, card.name))}`,
      )
      expect(html, card.id).toContain(`<style>${PILLS_CSS}</style>`)
    }
    const spark = page('cards/capital-one-spark-cash.html')
    expect(spark).toContain('>Business</span>')
    expect(spark).not.toContain('· Business card ·')
  })

  test('the page of a card that earns nothing says no rewards throughout', () => {
    const id = 'caltech-efcu-platinum-mastercard'
    const html = readFileSync(path.join(out, `cards/${id}.html`), 'utf8')
    expect(html).toContain('earns <strong>no rewards</strong>.')
    expect(html).toContain('<dt>Rewards</dt><dd>None</dd>')
    expect(html).toContain(
      '<title>Caltech EFCU Platinum Mastercard: no rewards, no annual fee',
    )
    expect(html).toContain('"description":"No rewards."')
    expect(html).not.toMatch(/0% cash back|bonus rates|usual rates/)
  })

  test('a comparison with a card that earns nothing never says both earn', () => {
    const compared = (other: string) =>
      readFileSync(
        path.join(out, `compare/capital-one-platinum-vs-${other}.html`),
        'utf8',
      )
    for (const other of [
      'capital-one-platinum-secured',
      'capital-one-quicksilver',
    ])
      expect(compared(other), other).not.toContain('Both earn cash back.')
  })

  test('every "Costs …" figure is marked data-cost, so pages.css shows it muted', () => {
    let costs = 0
    for (const { file, html } of pages) {
      const body = html.replace(/<script[^]*?<\/script>/g, '')
      for (const m of body.matchAll(/>(Costs [$\d][^<]*)</g)) {
        costs++
        const before = body.slice(0, m.index + 1)
        expect(
          before.endsWith('<span data-cost>'),
          `${file}: ${m[1] ?? ''}`,
        ).toBe(true)
      }
    }
    expect(costs).toBeGreaterThan(50)
    const css = readFileSync(path.join(ROOT, 'site/public/pages.css'), 'utf8')
    expect(css).toMatch(/\n\[data-cost\] \{\n {2}color: var\(--muted\);\n\}/)
  })

  test("each welcome-offer page says once when an offer's window starts, the event pages under Before you pay", () => {
    let checked = 0
    for (const { file, html } of pages) {
      if (!file.includes('welcome-offers')) continue
      checked++
      expect(html.split(FROM_OPENING).length - 1, file).toBe(1)
      if (file.includes(`welcome-offers${path.sep}`))
        expect(html, file).toMatch(
          new RegExp(
            `<h2 id="before">Before you pay</h2>\\s*<ul class="change-notes">(?:<li>[^<]*</li>)*<li>${FROM_OPENING.replace(/[.,]/g, '\\$&')}</li>`,
          ),
        )
    }
    expect(checked).toBeGreaterThan(5)
  })

  test('no page shows a negative figure in its words, its labels, its description or its structured data', () => {
    const found: Finding[] = []
    for (const { file, html } of pages) {
      const where = path.relative(out, file)
      for (const m of html.matchAll(
        /<script type="application\/ld\+json">([^]*?)<\/script>/g,
      ))
        scan(`${where} ld+json`, JSON.parse(m[1] ?? 'null'), found)
      for (const m of html.matchAll(
        /\s(?:alt|title|aria-label|content|placeholder)="([^"]*)"/g,
      ))
        scan(`${where} attribute`, unescape(m[1] ?? ''), found)
      const words = html.replace(
        /<script[^]*?<\/script>|<style[^]*?<\/style>|<!--[^]*?-->/g,
        '<>',
      )
      for (const m of words.matchAll(/>([^<]+)</g))
        scan(where, unescape(m[1] ?? '').trim(), found)
    }
    expect(pages.length).toBeGreaterThan(500)
    expect(unexplained(found, [])).toEqual([])
  })

  test('welcome-offer rows say each offer is the public one, and one visible line says an offer sent to you can differ', () => {
    const outsideDetails = (html: string) =>
      html.replace(/<details[\s\S]*?<\/details>/g, '')
    const differ = esc(OFFERS_MAY_DIFFER)
    const hub = readFileSync(path.join(out, 'welcome-offers.html'), 'utf8')
    const rows = hub.split('<li data-anchor=').slice(1)
    expect(rows.length).toBeGreaterThan(10)
    for (const row of rows)
      expect(row.slice(0, row.indexOf('</li>'))).toMatch(
        /class="muted row-note">Public offer of /,
      )
    expect(hub.split(differ).length - 1).toBe(1)
    expect(outsideDetails(hub)).toContain(differ)
    expect(hub.indexOf(differ)).toBeLessThan(hub.indexOf('<h2 id="personal">'))
    expect(hub).not.toMatch(/Yours may differ|vary by person:/)
    for (const e of LIFE_EVENTS) {
      const html = readFileSync(
        path.join(out, `${eventPath(e).slice(1)}.html`),
        'utf8',
      )
      expect(html.split(differ).length - 1, e.slug).toBe(1)
      const picker = html.slice(html.indexOf('<section class="picker"'))
      expect(outsideDetails(picker).indexOf(differ), e.slug).toBeLessThan(
        picker.indexOf('data-picker-list'),
      )
      expect(outsideDetails(picker).indexOf(differ), e.slug).toBeGreaterThan(0)
    }
    for (const page of [
      hub,
      readFileSync(path.join(out, 'welcome-offers', 'wedding.html'), 'utf8'),
    ]) {
      const picks = page.split('data-unlocks=').slice(1)
      expect(picks.length).toBeGreaterThan(0)
      for (const p of picks)
        expect(p).toMatch(
          /^[^<]*><div>.*?class="muted row-note">Public offer of /,
        )
    }
  })

  test('the store, card and bonus-rule lists share one search box and script, hidden until the script runs', () => {
    for (const file of [
      'best/index.html',
      'cards/index.html',
      'bonus-rules.html',
    ]) {
      const html = readFileSync(path.join(out, file), 'utf8')
      expect(html.split(filterScript()).length - 1, file).toBe(1)
      expect(html, file).toMatch(
        /<div class="filter" hidden>\s*<label for="filter">/,
      )
      expect(
        html.match(/<input id="filter" type="search"/g),
        file,
      ).toHaveLength(1)
      expect(html.match(/ data-filtered>/g), file).toHaveLength(1)
      expect(html, file).toMatch(/<p id="no-match"[^>]* hidden>/)
    }
    expect(FILTER_SCRIPT).not.toMatch(
      /fetch|sendBeacon|XMLHttpRequest|Storage|cookie|history|location/,
    )
  })

  test('the card index marks exactly the cards with no foreign transaction fee for its tap filter', () => {
    const html = readFileSync(path.join(out, 'cards/index.html'), 'utf8')
    expect(html).toContain('<input id="filter-no-fx" type="checkbox" />')
    const marked = [
      ...html.matchAll(
        /<li data-q="[^"]*"(?: data-by="[^"]*")?(?: data-also="[^"]*")?(?: data-brand="[^"]*")?(?: data-name="[^"]*")? data-no-fx><a href="\/cards\/([^"]+)"/g,
      ),
    ].map((m) => m[1])
    expect(marked.sort()).toEqual(
      catalog.cards
        .filter((c) => c.foreign_transaction_fee === 0)
        .map((c) => c.id)
        .sort(),
    )
    expect(html).toContain('href="/abroad"')
  })

  test('the protection pages are linked from the card pages that have each, the phone bill and rental pages and both indexes', () => {
    const read = (file: string) => {
      const html = readFileSync(path.join(out, file), 'utf8')
      return html.slice(0, html.indexOf('<footer>'))
    }
    const phone = 'href="/best/phone-protection"'
    const rental = 'href="/best/rental-car-coverage"'
    for (const c of catalog.cards) {
      const html = read(`cards/${c.id}.html`)
      const has = (list: { card: string }[] | undefined) =>
        list?.some((e) => e.card === c.id) ?? false
      expect(html.includes(phone), c.id).toBe(
        has(catalog.protections?.cell_phone),
      )
      expect(html.includes(rental), c.id).toBe(
        has(catalog.protections?.car_rental),
      )
    }
    expect(read('best/phone.html')).toContain(phone)
    expect(read('best/car-rental.html')).toContain(rental)
    expect(read('best/dining.html')).not.toMatch(
      /phone-protection|rental-car-coverage/,
    )
    for (const index of ['best/index.html', 'cards/index.html']) {
      expect(read(index)).toContain(phone)
      expect(read(index)).toContain(rental)
    }
  })

  test('a closed card gives the day applications ended only when its bank does', () => {
    const page = (id: string) =>
      readFileSync(path.join(out, `cards/${id}.html`), 'utf8')
    expect(page('citi-custom-cash')).toContain(
      ' Citi stopped taking applications for it on May 28, 2026; cardholders keep earning.',
    )
    expect(page('amex-green')).toContain(
      ' American Express no longer takes applications for it; cardholders keep earning.',
    )
    expect(page('amex-green')).not.toContain('July 23')
    expect(page('amex-green')).not.toContain('Jul 23')
  })

  test("the card index's box keeps to an issuer once its name is typed in full", () => {
    const html = readFileSync(path.join(out, 'cards/index.html'), 'utf8')
    const rows = [
      ...html.matchAll(
        /<li data-q="([^"]*)"(?: data-by="([^"]*)")?(?: data-also="([^"]*)")?(?: data-brand="([^"]*)")?(?: data-name="([^"]*)")?[^>]*><a href="\/cards\/([^"]+)"/g,
      ),
    ].map((m) => ({
      id: m[6] ?? '',
      hidden: false,
      dataset: {
        q: unescape(m[1] ?? ''),
        ...(m[2] === undefined ? {} : { by: unescape(m[2]) }),
        ...(m[3] === undefined ? {} : { also: unescape(m[3]) }),
        ...(m[4] === undefined ? {} : { brand: unescape(m[4]) }),
        ...(m[5] === undefined ? {} : { name: unescape(m[5]) }),
      },
    }))
    expect(rows).toHaveLength(catalog.cards.length)
    const listeners: (() => void)[] = []
    const input = {
      value: '',
      closest: () => wrap,
      addEventListener: (_: string, f: () => void) => listeners.push(f),
    }
    const box = () => ({ top: 0, bottom: 0 })
    const wrap = { hidden: true, offsetHeight: 0, getBoundingClientRect: box }
    const none = {
      hidden: true,
      querySelector: () => null,
      getBoundingClientRect: box,
    }
    const section = {
      hidden: false,
      tagName: 'SECTION',
      querySelectorAll: () => rows,
      querySelector: () => null,
    }
    const list = {
      parentElement: { closest: () => null },
      style: { setProperty: () => undefined },
      addEventListener: () => undefined,
      getBoundingClientRect: box,
      querySelectorAll: (q: string) =>
        q === '[data-by]'
          ? rows.filter((r) => r.dataset.by !== undefined)
          : [section],
    }
    const ids: Record<string, unknown> = {
      filter: input,
      'filter-no-fx': null,
      'no-match': none,
    }
    runInNewContext(FILTER_SCRIPT, {
      document: {
        getElementById: (id: string) => ids[id],
        querySelector: () => list,
      },
      ResizeObserver: class {
        observe() {}
      },
      window: { scrollBy: () => undefined },
    })
    const shown = (typed: string) => {
      input.value = typed
      for (const f of listeners) f()
      return rows.filter((r) => !r.hidden).map((r) => r.id)
    }
    const issuers = (typed: string) => [
      ...new Set(
        shown(typed).map(
          (id) => catalog.cards.find((c) => c.id === id)?.issuer,
        ),
      ),
    ]
    expect(issuers('credit one')).toEqual(['credit-one'])
    expect(shown('Credit One Wander')).toEqual(['credit-one-wander-amex'])
    expect(issuers('us bank')).toEqual(['usbank'])
    expect(issuers('U.S. Bank')).toEqual(['usbank'])
    for (const query of ['ba', 'BA Visa', 'ba card'])
      expect(shown(query)).toContain('chase-british-airways')
    for (const query of [
      'amex',
      'american express',
      'visa',
      'mastercard',
      'discover',
    ]) {
      const network = query === 'american express' ? 'amex' : query
      const cards = catalog.cards.filter((card) => card.network === network)
      const results = shown(query)
      expect(results).toEqual(
        expect.arrayContaining(cards.map((card) => card.id)),
      )
      const own = cards.filter((card) => card.issuer === network)
      expect(results.slice(0, own.length).sort()).toEqual(
        own.map((card) => card.id).sort(),
      )
    }
    expect(issuers('one')).toEqual(
      expect.arrayContaining(['capital-one', 'credit-one']),
    )
    expect(shown('')).toHaveLength(catalog.cards.length)
    const { shortName } = cardText(catalog)
    const starts = (name: string) =>
      Array.from(name, (_, i) => name.slice(0, i + 1))
    for (const typed of [
      ...catalog.cards.flatMap((c) => [
        c.id,
        ...otherNames(catalog, c).map((n) => n.name),
        ...starts(plainName(familiarName(catalog, c.id) ?? '')),
      ]),
      'american card',
      'american airlines card',
      'american express card',
      'alaska card',
      'chase amazon',
      'citi american airlines',
      'american airlines citi',
      'citibank american card',
      'chase american airlines',
      'U.S. Bank Amazon',
      'synchrony bank tj ma',
      'barclays aadvantage',
      'the prime visa card',
      'sams club',
      'kohls',
      'citi rewards+',
      'uber card',
      'ritz carlton visa',
      'card',
    ])
      expect(shown(typed).sort(), typed).toEqual(
        catalog.cards
          .filter((c) => cardMatchesTyped(catalog, c, shortName, typed))
          .map((c) => c.id)
          .sort(),
      )
  })

  test('the card index and bonus rules find cards by name, short name and issuer', () => {
    const rows = (file: string, tag: string) =>
      new Map(
        [
          ...readFileSync(path.join(out, file), 'utf8').matchAll(
            new RegExp(
              `<${tag} (?:data-anchor="[^"]*" )?data-q="([^"]*)"[^>]*>[\\s\\S]*?href="/cards/([^"]+)"`,
              'g',
            ),
          ),
        ].map((m) => [m[2] ?? '', unescape(m[1] ?? '')]),
      )
    const index = rows('cards/index.html', 'li')
    const bonus = rows('bonus-rules.html', 'tr')
    expect([...index.keys()].sort()).toEqual(
      catalog.cards.map((c) => c.id).sort(),
    )
    expect(bonus.size).toBeGreaterThan(40)
    const found = (list: Map<string, string>, q: string) =>
      [...list]
        .filter(([, text]) => q.split(' ').every((w) => text.includes(w)))
        .map(([id]) => id)
    for (const list of [index, bonus]) {
      expect(found(list, 'amex plat')).toContain('amex-platinum')
      expect(found(list, 'sapphire')).toContain('chase-sapphire-preferred')
      expect(found(list, 'southwest').length).toBeGreaterThan(1)
      expect(
        found(list, 'chase').every(
          (id) => catalog.cards.find((c) => c.id === id)?.issuer === 'chase',
        ),
      ).toBe(true)
      expect(found(list, 'bofa').length).toBeGreaterThan(0)
    }
    for (const [id, text] of index) {
      const card = catalog.cards.find((c) => c.id === id)
      expect(text).toContain(card?.name.toLowerCase())
      if (card?.short_name)
        expect(text).toContain(card.short_name.toLowerCase())
    }
  })

  test('the store index links every store (or its row on its category page) and category page, each store inside its closed category', () => {
    const index = readFileSync(path.join(out, 'best', 'index.html'), 'utf8')
    const built = readdirSync(path.join(out, 'best'))
      .filter((f) => f.endsWith('.html') && f !== 'index.html')
      .map((f) => `/best/${f.replace(/\.html$/, '')}`)
    const linked = new Set(
      [...index.matchAll(/href="\/best\/([^"#]+)(?:#([^"]+))?"/g)].map(
        (m) => `/best/${m[2] ?? m[1] ?? ''}`,
      ),
    )
    // A brand answered by its parent store's page is listed with that link.
    const parent = new Map(
      [...catalog.merchants.seed, ...catalog.merchants.overrides].flatMap(
        (m) => (m.brand_of ? [[`/best/${m.id}`, `/best/${m.brand_of}`]] : []),
      ),
    )
    expect(
      built.filter((p) => !linked.has(p) && !linked.has(parent.get(p) ?? '')),
    ).toEqual([])
    expect(index).not.toMatch(/<details[^>]*\sopen/)
    const groups = [
      ...index.matchAll(/<details class="cat"[^>]*>(.*?)<\/details>/g),
    ]
    expect(groups.length).toBeGreaterThan(0)
    const costco = groups.find((g) => g[1]?.includes('href="/best/costco"'))
    expect(costco?.[1]).toContain('<h2>Warehouse clubs</h2>')
    expect(costco?.[1]).toContain('href="/best/warehouse-club"')
  })

  test("a category page gives a shared pick rule's terms for that category only", () => {
    const dining = readFileSync(
      path.join(out, 'categories', 'dining.html'),
      'utf8',
    )
    const gold = dining.slice(dining.indexOf('/cards/amex-business-gold'))
    const block = gold.slice(0, gold.indexOf('</div>'))
    expect(block).toContain('restaurants located in the U.S')
    expect(block).not.toMatch(
      /Any purchases from Google Fi|gas at grocery|When transit/,
    )
    // Personal cards come before business cards within an issuer.
    expect(dining.indexOf('/cards/amex-gold"')).toBeLessThan(
      dining.indexOf('/cards/amex-business-gold'),
    )
  })

  test("a card page's next step follows what the visitor has saved", () => {
    const html = readFileSync(path.join(out, 'cards', 'amex-gold.html'), 'utf8')
    const actions = /<div class="page-actions"[\s\S]*?<\/script>/.exec(
      html,
    )?.[0]
    expect(actions).toContain(
      'data-when="none"><a class="button" href="/#spending&amp;card=amex-gold"',
    )
    expect(actions).toContain(
      'data-when="other" hidden><a class="button" href="/#wallet&amp;whatif=amex-gold"',
    )
    expect(actions).toContain(
      'data-when="holds" hidden><a class="button" href="/#wallet&amp;card=amex-gold"',
    )
    // It reads the wallet saved in this browser and sends nothing.
    expect(actions).toContain("localStorage.getItem('earnrate:wallet')")
    expect(actions).not.toMatch(/fetch|sendBeacon|XMLHttpRequest/)
  })

  test("the year-end page is linked from the footer, and each card it lists has a page of its own, linked from the card when it's indexed and otherwise to the card's block on the hub", () => {
    const year = Number(today.slice(0, 4))
    const y = yearEnd(ctx, year)
    const listed = new Set(
      [
        ...y.credits,
        ...y.monthly,
        ...y.ending,
        ...y.milestones,
        ...y.caps,
        ...y.rotation,
      ].map((c) => c.card.id),
    )
    const built = readdirSync(path.join(out, 'year-end', String(year)))
      .map((f) => f.replace(/\.html$/, ''))
      .sort()
    expect(built).toEqual([...listed].sort())
    const hub = readFileSync(path.join(out, 'year-end', 'index.html'), 'utf8')
    const sitemap = readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
    for (const id of listed) {
      const address = `/year-end/${String(year)}/${id}`
      const page = readFileSync(path.join(out, `${address}.html`), 'utf8')
      const indexed = !page.includes('noindex')
      const card = readFileSync(path.join(out, 'cards', `${id}.html`), 'utf8')
      expect(hub.includes(`href="${address}"`), id).toBe(indexed)
      expect(card.includes(`href="${address}"`), id).toBe(indexed)
      if (!indexed) {
        const anchor = new RegExp(`href="/year-end/#([a-z-]+-${id})"`).exec(
          card,
        )?.[1]
        expect(anchor, id).toBeDefined()
        expect(hub, id).toContain(`data-anchor="${anchor ?? ''}"`)
      }
      expect(page, id).toContain(
        `<link rel="canonical" href="https://earnrate.dev${address}" />`,
      )
      expect(page, id).toContain(
        `<meta property="og:image" content="https://earnrate.dev/og${address}.jpg" />`,
      )
      expect(
        sitemap.includes(`<loc>https://earnrate.dev${address}</loc>`),
        id,
      ).toBe(!page.includes('noindex'))
    }
    const credits = readFileSync(
      path.join(out, 'cards', 'amex-platinum.html'),
      'utf8',
    )
    const section = credits.slice(credits.indexOf('<h2>Credits</h2>'))
    expect(section.slice(0, section.indexOf('<h2>', 4))).toContain(
      `href="/year-end/${String(year)}/amex-platinum"`,
    )
    expect(
      readFileSync(path.join(out, 'cards', 'citi-double-cash.html'), 'utf8'),
    ).toContain('<li><a href="/year-end/">')
  })

  test("a fee card's annual-fee section is what covers its fee, every dropdown closed, with no table of other cards", () => {
    const section = (id: string) => {
      const html = readFileSync(path.join(out, 'cards', `${id}.html`), 'utf8')
      const start = html.indexOf(`>${FEE_CHECK_TITLE}</h2>`)
      return start === -1
        ? ''
        : html.slice(start, html.indexOf('<h2', start + 4))
    }
    let shown = 0
    for (const card of catalog.cards) {
      const fee = section(card.id)
      if (fee === '') continue
      shown++
      expect(fee, card.id).toMatch(
        /<p class="fee-headline">(Just covers|Covers)/,
      )
      expect(fee, card.id).toContain(`href="/rate#fee=${card.id}"`)
      expect(fee, card.id).not.toContain('<table')
      expect(fee, card.id).not.toMatch(/<details[^>]* open/)
    }
    expect(shown).toBeGreaterThan(40)
    expect(section('amex-gold')).toContain('Covers its $325 fee')
    expect(section('citi-double-cash')).toBe('')
    const priority = section('chase-southwest-priority')
    expect(priority).toContain('Fly Southwest?')
    expect(
      priority.match(/<input type="radio" name="fee-level"/g),
    ).toHaveLength(3)
    expect(priority).toMatch(/value="few" checked/)
  })

  test("a card page dates its offer from the offer's last reading", () => {
    let rechecked = 0
    for (const card of catalog.cards) {
      const html = readFileSync(
        path.join(out, 'cards', `${card.id}.html`),
        'utf8',
      )
      const dated = /per the bank's page as of ([^.<]+)\./.exec(html)?.[1]
      if (dated === undefined) continue
      expect(dated, card.id).toBe(shortDate(offerCheckedOn(card)))
      if (card.offer_checked !== undefined) rechecked++
    }
    expect(rechecked).toBeGreaterThan(0)
  })

  test("a card page's offer history is the engine's, with its caveat, and never calls an offer a deal", () => {
    expect(OFFER_HISTORY_CAVEAT).toContain('twice a week')
    for (const card of catalog.cards) {
      const html = unescape(
        readFileSync(path.join(out, 'cards', `${card.id}.html`), 'utf8'),
      )
      expect(html, card.id).not.toMatch(/\b(good|great|best) (deal|offer)\b/i)
      expect(html, card.id).not.toContain('vary by person')
      if (html.includes('<h2>Public welcome offer</h2>'))
        expect(html, card.id).toMatch(
          new RegExp(
            `<h2>Public welcome offer</h2><p>[^<]*per the bank's page as of [^<]*\\. ${OFFERS_MAY_DIFFER}</p>`,
          ),
        )
      const history = offerHistoryText(catalog, card, today)
      if (history === null) {
        expect(html, card.id).not.toContain('Offer history')
        continue
      }
      expect(html, card.id).toContain(history.lead)
      expect(html, card.id).toContain(OFFER_HISTORY_CAVEAT)
      expect(html, card.id).toContain(
        '<p class="muted">Checked twice a week.</p>',
      )
      for (const e of history.earlier)
        expect(html, card.id).toContain(`${dateRange(e.from, e.to)}</time>: `)
    }
  })

  test('only store pages with something of their own are indexed', () => {
    const page = (slug: string) =>
      readFileSync(path.join(out, 'best', `${slug}.html`), 'utf8')
    const noindex = (slug: string) => page(slug).includes('content="noindex')
    // Cards it refuses, a credit there, an answer of its own.
    for (const slug of ['costco', 'lululemon', 'amazon', 'groceries'])
      expect(noindex(slug), slug).toBe(false)
    // Ranked exactly like supermarkets, with nothing about Stater Bros. itself.
    expect(noindex('stater-bros')).toBe(true)
    expect(page('groceries')).toMatch(
      /<span class="store-row" id="stater-bros">Stater Bros\.[^<]*<\/span>/,
    )
    // American Express names Aldi among its example supermarkets, but its
    // answer is still the supermarkets'.
    expect(noindex('aldi')).toBe(true)
    expect(page('groceries')).toContain('id="aldi"')
  })

  test("a kind of travel ranks each card's own travel site with its reminder and the cards booked direct; a named hotel stays booked direct", () => {
    const page = (dir: string, slug: string) =>
      unescape(readFileSync(path.join(out, dir, `${slug}.html`), 'utf8'))
    const query = (q: { merchant?: string; category?: string }) => ({
      merchant: q.merchant ?? null,
      category: q.category ?? null,
      amount: null,
      channel: null,
      date: today,
    })
    const options = {
      filters: ALL_PERSONAL_CARDS,
      memberships: [],
      valuations: {},
    }
    const sites = { ...options, travelSites: true }

    const flights = page('best', 'flights')
    const [top] = exploreCards(
      catalog,
      query({ category: 'travel.flights' }),
      sites,
    ).ranked
    if (!top?.through || top.reminder === undefined)
      throw new Error('no flights pick through a travel site')
    expect(/<title>(.*?)<\/title>/.exec(flights)?.[1]).toContain(
      `via ${top.through.site}`,
    )
    expect(/name="description" content="([^"]*)"/.exec(flights)?.[1]).toContain(
      top.reminder,
    )
    expect(flights).toContain(`<li>${top.reminder}</li>`)
    const direct = exploreCards(
      catalog,
      query({ category: 'travel.flights' }),
      options,
    ).ranked.slice(0, 3)
    const chips =
      /<strong>Booked direct:<\/strong><\/p><ul class="rate-chips">(.*?)<\/ul>/.exec(
        flights,
      )?.[1] ?? ''
    expect(
      [...chips.matchAll(/href="\/cards\/([^"]+)"/g)].map((m) => m[1]),
    ).toEqual(direct.map((e) => e.cardId))

    const marriott = page('best', 'marriott')
    const at = exploreCards(catalog, query({ merchant: 'Marriott' }), sites)
    expect(at.ranked.some((e) => e.through !== undefined)).toBe(false)
    expect(at.notes?.length).toBeGreaterThan(0)
    for (const note of at.notes ?? [])
      expect(marriott).toContain(`<p class="small">${note}</p>`)
    expect(marriott).not.toContain('Only for hotels booked through')

    const vs = page(
      'compare',
      'capital-one-venture-x-vs-chase-sapphire-reserve',
    )
    expect(vs).toMatch(
      /<th scope="row">Hotels<\/th><td[^>]*><span class="rate">[^<]+<\/span>[^]*?Only for hotels booked through Capital One Travel/,
    )
    expect(page('cards', 'capital-one-venture-x')).toMatch(
      /<p class="answer">[^]*?booked through Capital One Travel[^]*?<\/p>/,
    )
    const venture = page('cards', 'capital-one-venture')
    expect(venture).toMatch(
      /<p class="answer">[^]*?on hotels, vacation rentals, car rentals and activities booked through Capital One Travel[^]*?<\/p>/,
    )
    expect(
      venture.match(/<strong>[^<]*through Capital One Travel<\/strong>/g),
    ).toEqual([
      '<strong>Hotels, vacation rentals, car rentals and activities through Capital One Travel</strong>',
    ])
    // A card's travel-site rate joins its own bonuses, after them.
    const description = (html: string) =>
      /name="description" content="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(description(page('cards', 'chase-sapphire-preferred'))).toMatch(
      /at restaurants.*2x on travel.*Chase Travel/,
    )
    expect(page('cards', 'chase-united-quest')).toMatch(
      /<p class="answer">[^<]*<strong>[^<]*at United Airlines[^<]*Renowned Hotels/,
    )
    const trip = page('welcome-offers', 'travel')
    expect(trip).toContain('<h2 id="booked-direct">Booked direct</h2>')
  })

  test('a category page names a business card that earns more than every personal card, once, and is indexed for it', () => {
    const page = (slug: string) =>
      readFileSync(path.join(out, 'best', `${slug}.html`), 'utf8')
    const office = page('office-supply-stores')
    expect(office).not.toContain('content="noindex')
    const lines = office.match(/<p class="small">For a business: /g) ?? []
    expect(lines).toHaveLength(1)
    expect(office).toMatch(
      /For a business: <a href="\/cards\/chase-ink-business-cash">Ink Business Cash<\/a>, 5%/,
    )
    // The personal ranking above it is unchanged: no business card in it.
    const list = office.slice(0, office.indexOf('For a business'))
    expect(list).not.toContain('chase-ink-business-cash')
    // Where personal cards earn as much, there is no line.
    expect(page('dining')).not.toContain('For a business')
  })

  test('a brand ranked like its parent store links to the parent, which names it', () => {
    const hilton = readFileSync(path.join(out, 'best', 'hilton.html'), 'utf8')
    expect(hilton).toMatch(
      /The top cards are the same at its brands: [^<]*Hampton Inn/,
    )
    const card = readFileSync(path.join(out, 'best', 'index.html'), 'utf8')
    expect(card).toMatch(/<a href="\/best\/hilton">Hampton Inn<\/a>/)
  })

  test("links to a store page that is not indexed go to its row on its category page, or a brand's parent store", () => {
    const best = path.join(out, 'best')
    const stores = new Set(
      [...catalog.merchants.seed, ...catalog.merchants.overrides].map(
        (m) => m.id,
      ),
    )
    const noindex = new Set(
      readdirSync(best)
        .filter((f) => f.endsWith('.html') && f !== 'index.html')
        .filter((f) =>
          readFileSync(path.join(best, f), 'utf8').includes(
            '<meta name="robots" content="noindex, follow" />',
          ),
        )
        .map((f) => f.replace(/\.html$/, ''))
        .filter((slug) => stores.has(slug)),
    )
    expect(noindex.size).toBeGreaterThan(0)
    // A brand whose parent store's page names it.
    const named = (slug: string) => {
      const parent = [
        ...catalog.merchants.seed,
        ...catalog.merchants.overrides,
      ].find((m) => m.id === slug)?.brand_of
      if (!parent || noindex.has(parent)) return false
      const label = [...catalog.merchants.seed, ...catalog.merchants.overrides]
        .filter((m) => m.id === slug)
        .at(-1)?.name
      const html = readFileSync(path.join(best, `${parent}.html`), 'utf8')
      return label !== undefined && html.includes(esc(label))
    }
    const ids = new Map<string, string[]>()
    const idsOn = (slug: string) => {
      let list = ids.get(slug)
      if (list === undefined) {
        const file = path.join(best, `${slug}.html`)
        list = existsSync(file)
          ? [...readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map(
              (m) => m[1] ?? '',
            )
          : []
        ids.set(slug, list)
      }
      return list
    }
    const bad: string[] = []
    const rows = new Set<string>()
    for (const { file, html } of pages)
      for (const m of html.matchAll(
        /href="(?:https:\/\/earnrate\.dev)?\/best\/([^"#?/]+)(?:#([^"]*))?"/g,
      )) {
        const [href, slug = '', anchor] = m
        const own = file === path.join(best, `${slug}.html`)
        if (noindex.has(slug) && !own) bad.push(`${file} → ${href}`)
        if (anchor === undefined || !noindex.has(anchor)) continue
        const found = idsOn(slug).filter((id) => id === anchor).length
        if (found !== 1)
          bad.push(`${file} → ${href}: ${String(found)} rows with that id`)
        rows.add(anchor)
      }
    // Every such store is linked from somewhere, by its row or its parent's
    // page.
    for (const slug of noindex)
      if (!rows.has(slug) && !named(slug))
        bad.push(`/best/${slug} has no link to its row`)
    expect(bad).toEqual([])
    const sitemap = readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
    for (const slug of noindex) expect(sitemap).not.toContain(`/best/${slug}<`)
  })

  test("a store page says what an issuer's list of example stores says about it, with the quote", () => {
    const page = (slug: string) =>
      readFileSync(path.join(out, 'best', `${slug}.html`), 'utf8')
    const vons = page('vons')
    expect(vons).toContain(
      'American Express names Vons among its examples of stores that count as a supermarket for the bonus on these cards: ',
    )
    expect(vons).toMatch(/<a href="\/cards\/amex-gold">[^<]+<\/a> \(4x [^)]+\)/)
    expect(vons).toContain(
      "American Express' examples include Smart &amp; Final, Stop &amp; Shop, Trader Joe's, Vons, Whole Foods and Winn-Dixie.",
    )
    expect(vons).toContain(
      'href="https://www.americanexpress.com/us/content/rewards-info/retail.html"',
    )
    const sevenEleven = page('seven-eleven')
    expect(sevenEleven).toContain(
      "American Express names 7-Eleven among its examples of stores that don't count as a supermarket for the bonus on these cards: ",
    )
    expect(sevenEleven).toContain('Convenience stores (e.g., 7Eleven)')
    // The issuer settles how Meijer codes for its own cards.
    const meijer = page('meijer')
    expect(meijer).toContain('American Express names Meijer among its examples')
    expect(meijer).not.toMatch(
      /<li><a href="\/cards\/amex-gold">[^<]+<\/a>: 4x/,
    )
  })

  test("a store page's issuer lists are rows, cards sharing the same words in one, the quotes kept", () => {
    const html = readFileSync(path.join(out, 'best', 'target.html'), 'utf8')
    const start = html.indexOf('<h2 id="how-it-codes">')
    const section = html.slice(start, html.indexOf('<h3', start))
    expect(section).toContain('<div class="issuer-lists">')
    const quote =
      'grocery store and supermarket (wholesale clubs and discount stores/supercenters such as Target and Walmart will earn only 1 Point)'
    expect(section.split(quote).length - 1).toBe(1)
    expect(section).toMatch(
      /<li><a href="\/cards\/usbank-altitude-connect">[^<]+<\/a><\/li><li><a href="\/cards\/usbank-altitude-go">/,
    )
    expect(section).toContain(
      'href="https://www.usbank.com/credit-cards/altitude-go-visa-signature-credit-card.html"',
    )
    expect(section).not.toMatch(/<\/details>\s*<p>[^<]*names Target among/)
  })

  test('a store named in a long list quotes only its own piece, and a pick says which one covers it', () => {
    const page = (slug: string) =>
      readFileSync(path.join(out, 'best', `${slug}.html`), 'utf8')
    const sprouts = page('sprouts')
    expect(sprouts).toContain(
      "pays its bonus on grocery stores, when that's your pick.",
    )
    expect(sprouts).toContain('Kroger, Sprouts Farmers Market and Fred Meyer.')
    expect(sprouts).not.toContain("Applebee's, Grubhub")
    // The gas list's "Kroger Fuel Center" is about the gas pick.
    const kroger = page('kroger')
    expect(kroger).not.toContain('Phillips 66')
    expect(kroger).not.toContain('Fuel Center')
    // "XFINITY MOBILE" names Xfinity Mobile, not Comcast Xfinity.
    expect(page('comcast')).not.toContain('XFINITY MOBILE')
    const netflix = page('netflix')
    expect(netflix).toContain("when that's one of your picks.")
    expect(netflix).not.toContain('Sonic Chick-fil-A')
    expect(page('target')).toContain(
      'Examples of merchants where you will NOT earn additional rewards include:',
    )
  })

  test('a card page that opens on a member rate says the rate without it', () => {
    const opening = (id: string) =>
      unescape(
        /<p class="answer">(.*?)<\/p>/s
          .exec(
            readFileSync(path.join(out, 'cards', `${id}.html`), 'utf8'),
          )?.[1]
          ?.replace(/<[^>]+>/g, '') ?? '',
      )
    expect(opening('chase-prime-visa')).toContain(
      'with Amazon Prime, 3% at Amazon and Whole Foods Market without it, 2% at',
    )
    expect(opening('onepay-cashrewards-mastercard')).toContain(
      'with Walmart+ membership, 3% without it and 1.5% on everything else',
    )
    expect(opening('amazon-store-card')).not.toContain('without')
  })

  test('page titles and descriptions say bank, not issuer', () => {
    const said = pages.filter(({ html }) =>
      [
        /<title>([^<]*)<\/title>/.exec(html)?.[1],
        /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1],
      ].some((text) => /\bissuers?\b/i.test(text ?? '')),
    )
    expect(said.map(({ file }) => file)).toEqual([])
  })

  test("the taxes page's rows show what its first line says the IRS fee leaves", () => {
    const html = readFileSync(path.join(out, 'best', 'tax.html'), 'utf8')
    const ahead = /comes out about ([\d.]+%) ahead/.exec(html)?.[1]
    const rows = [
      ...(/<ol class="cards">.*?<\/ol>/s.exec(html)?.[0] ?? '').matchAll(
        /<span class="rate">(.*?)<\/span><\/span><span class="muted/g,
      ),
    ].map((m) => m[1])
    expect(rows).toHaveLength(10)
    expect(rows[0]).toBe(ahead)
    const said = [
      /<title>([^<]*)/.exec(html)?.[1],
      /"description":\s*"([^"]*; [^"]*)"/.exec(html)?.[1],
    ]
    for (const text of said)
      expect(text).toContain(`${ahead ?? ''} after the IRS fee`)
    for (const row of rows)
      expect(row).toMatch(/^([\d.]+%|<span data-cost>Costs [\d.]+%<\/span>)$/)
  })

  test("a store page's How it codes reads as its ranking does", () => {
    const page = (slug: string) =>
      unescape(
        readFileSync(path.join(out, 'best', `${slug}.html`), 'utf8').replace(
          /<[^>]+>/g,
          '',
        ),
      )
    const walmart = page('walmart')
    expect(walmart).not.toContain('As a superstore, ')
    expect(page('best-buy')).not.toContain('Amex Blue Cash Everyday (3%')
    expect(page('netflix')).toContain(
      'Bank of America Customized Cash Rewards (3% cash back, up to 5.25% with BofA Rewards Premier)',
    )
    expect(page('costco')).not.toMatch(/\(3\.5% cash back with/)
    expect(page('costco')).not.toContain('Amex Gold: 4x')
    const wholeFoods = page('whole-foods')
    expect(wholeFoods).toContain(
      'Prime Visa: 5% cash back at Whole Foods Market with Amazon Prime, 3% without. “including any physical Whole Foods Market locations',
    )
    expect(wholeFoods).not.toContain('Prime Visa: 3% cash back')
    expect(page('marriott')).toContain(
      'Autograph Journey: “with retailers whose merchant category code is classified as hotel/motel”',
    )
    expect(page('starbucks')).toContain(
      "U.S. Bank Cash+: 2% cash back on restaurants. “Excludes most fast food restaurants like McDonald's”",
    )
    expect(walmart).toContain(
      "Verizon says Verizon Visa's 4% bonus is for Verizon store purchases, and names Walmart among the stores that earn 1% instead.",
    )
    expect(page('expedia')).toContain(
      'SoFi says the 3x bonus on SoFi Unlimited 2% is for SoFi Travel purchases, not purchases at Expedia, which earn 2x.',
    )
    expect(page('best-buy')).toContain(
      'My Best Buy Visa: 2.5x My Best Buy rewards (5% back) at Best Buy',
    )
  })

  test("a card page names each pick as the issuer's categories, not its id", () => {
    const html = unescape(
      readFileSync(path.join(out, 'cards', 'usbank-cash-plus.html'), 'utf8'),
    )
    expect(html).toContain(
      'Pick 1 of: gas stations and EV charging; grocery stores; restaurants (each quarter).',
    )
    expect(html).toContain('TV, internet & streaming (each quarter)')
    expect(html).not.toContain('gas ev charging')
  })

  test('Costco Gas exclusions apply to bonuses', () => {
    const html = readFileSync(path.join(out, 'best', 'costco-gas.html'), 'utf8')
    expect(html).toContain(
      '<h3>Bonuses that exclude gas at superstores and warehouse clubs</h3>',
    )
  })

  test('the streaming answer is for a service like Netflix, and says so', () => {
    const { answer } = answerAndRanking(out, 'streaming.html')
    expect(answer).toContain(
      '<strong>Amex Blue Cash Preferred</strong> earns the most on streaming services: 6%.',
    )
    expect(answer).toMatch(
      /Assumes a service like Netflix\. Banks differ on which ones count\.$/,
    )
    const compared = readFileSync(
      path.join(
        out,
        'compare',
        'amex-blue-cash-preferred-vs-capital-one-savor.html',
      ),
      'utf8',
    )
    expect(compared).toMatch(
      /Streaming services<\/th><td class="win"><span class="rate">6%<\/span>/,
    )
    expect(compared).toContain(
      'Rates on streaming services are for one like Netflix. Banks differ on which ones count.',
    )
  })

  test('a gym answer gives the quarterly pick and cap in its first sentence; the ranking keeps the full lines', () => {
    const { answer, ranking } = answerAndRanking(out, 'gym.html')
    expect(answer).toContain(
      'earns the most at gyms and fitness: 5% if you pick it as a quarterly category, up to $2,000 a quarter.',
    )
    expect(answer).not.toContain('then 1% cash back')
    expect(ranking).toContain(
      'Pick gyms and fitness as a bonus category (each quarter)',
    )
    expect(ranking).toContain('Up to $2,000 of spending a quarter, then 1%')
  })

  test('a pick named differently from the page names the pick instead of "it"', () => {
    for (const page of ['public-transit.html', 'rideshare.html']) {
      const { answer } = answerAndRanking(out, page)
      expect(answer).not.toContain('if you pick it as')
      expect(answer).toContain(
        'if you pick ground transportation as a quarterly category',
      )
    }
  })

  test('a capped category answer gives the cap as a clause', () => {
    const { answer, ranking } = answerAndRanking(out, 'groceries.html')
    expect(answer).toContain(
      'earns the most at supermarkets: 6%, up to $6,000 a calendar year.',
    )
    expect(ranking).toContain('Up to $6,000 of spending a calendar year, then')
  })

  test("a category page's answer names its top card first, and no-fee cards that tie are counted", () => {
    for (const file of readdirSync(path.join(out, 'best'))) {
      const html = readFileSync(path.join(out, 'best', file), 'utf8')
      const answer = /<p class="answer">([\s\S]*?)<\/p>/.exec(html)?.[1]
      const first =
        /<a class="row-link" href="\/cards\/[^"]+">([^<]+)<\/a>/.exec(html)?.[1]
      if (!html.includes('<h1>Best credit cards for')) continue
      if (answer === undefined || first === undefined) continue
      if (!answer.includes('With no annual fee')) continue
      if (answer.includes('cards tie for the most')) continue
      expect(answer.startsWith(`<strong>${first}</strong>`), file).toBe(true)
    }
    const groceries = readFileSync(
      path.join(out, 'best', 'groceries.html'),
      'utf8',
    )
    expect(groceries).toMatch(
      /<p class="answer"><strong>[^<]+<\/strong> earns the most[^<]*\. With no annual fee, \d+ cards tie at [^,]+, including <strong>/,
    )
  })

  test('an online store page says its rates are for buying online; a store with shops of its own says nothing of it', () => {
    const answer = (slug: string) =>
      /<p class="answer">[\s\S]*?<\/p>/.exec(
        readFileSync(path.join(out, 'best', `${slug}.html`), 'utf8'),
      )?.[0] ?? ''
    expect(answer('amazon')).toContain(
      'These rates are for buying online, since Amazon sells online.',
    )
    expect(answer('chewy')).toContain(
      'These rates are for buying online, since Chewy sells online.',
    )
    const chewyRanking = /<ol class="cards">[\s\S]*?<\/ol>/.exec(
      readFileSync(path.join(out, 'best', 'chewy.html'), 'utf8'),
    )?.[0]
    expect(chewyRanking).toContain('amex-blue-cash-everyday')
    expect(answer('petco')).not.toBe('')
    expect(answer('petco')).not.toContain('buying online')
  })

  test("a card page gives the rotating categories' own rate, not one that stacks on an everyday rate", () => {
    const flex = readFileSync(
      path.join(out, 'cards', 'chase-freedom-flex.html'),
      'utf8',
    )
    expect(flex).toContain(
      '5% cash back on categories that rotate each quarter',
    )
    expect(flex).not.toMatch(/7% cash back on categories that rotate/)
  })

  test("a store page names the store's own cards earnrate holds, and claims nothing where it holds none", () => {
    const page = (slug: string) =>
      readFileSync(path.join(out, 'best', `${slug}.html`), 'utf8')
    const kohls = page('kohls')
    expect(kohls).toContain("Kohl's own cards, ")
    expect(kohls).toContain('href="/cards/capital-one-kohls-card"')
    expect(page('target')).toContain("is Target's own card.")
    const nordstrom = page('nordstrom')
    expect(nordstrom).toContain("Nordstrom's own cards are")
    expect(nordstrom).not.toContain('among the top')
    const vons = page('vons')
    const said = [
      /<p class="answer">[\s\S]*?<\/p>/.exec(vons)?.[0],
      /<meta name="description" content="[^"]*"/.exec(vons)?.[0],
    ].join(' ')
    expect(said).not.toMatch(/own card|store card|no card/i)
    expect(/<title>([^<]*)<\/title>/.exec(vons)?.[1]).toMatch(
      /^Best credit card for Vons: .+, \d/,
    )
  })

  test('a time-limited winning rate is titled only with its quarter, and the description gives its end', () => {
    const html = readFileSync(path.join(out, 'best', 'dining.html'), 'utf8')
    const title = unescape(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '')
    const description = unescape(
      /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '',
    )
    const r = exploreCards(
      catalog,
      {
        merchant: null,
        category: 'dining',
        amount: null,
        channel: null,
        date: today,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    const [top] = r.ranked
    const end = catalog.cards
      .find((c) => c.id === top?.cardId)
      ?.rules.find((rule) => rule.id === top?.matchedRule)?.valid_to
    if (end === undefined || title.includes('cards tie')) return
    if (title.includes('%')) expect(title).toContain(`in ${quarterYear(today)}`)
    expect(description).toContain(`through ${longDate(end)}`)
  })

  test('a comparison description gives a dollar figure only with the spending it assumes', () => {
    const missing = htmlFiles(path.join(out, 'compare'))
      .map((file) =>
        unescape(
          /<meta name="description" content="([^"]*)"/.exec(
            readFileSync(file, 'utf8'),
          )?.[1] ?? '',
        ),
      )
      .filter((d) => d.includes('$') && !d.includes('at typical U.S. spending'))
    expect(missing).toEqual([])
  })

  test('a comparison answers in one sentence and two tiles, the transfer switch only where it changes the picture', () => {
    let switched = 0
    for (const file of htmlFiles(path.join(out, 'compare'))) {
      if (file.endsWith('index.html')) continue
      const html = readFileSync(file, 'utf8')
      const answer = /<p class="answer">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ''
      expect(answer, file).toMatch(/^At typical U\.S\. spending, /)
      expect(answer, file).not.toMatch(/That's|Counting|against/)
      const tiles = html.match(/<div class="vs-tiles"( data-costs)?>/g) ?? []
      const toggle = html.includes('name="rank-value"')
      expect(tiles.length, file).toBe(toggle ? 2 : 1)
      if (toggle) switched++
      expect(html, file).toContain(
        'How this is worked out</summary><p>At typical U.S. spending, ',
      )
    }
    expect(switched).toBeGreaterThan(0)
    const gold = readFileSync(
      path.join(out, 'compare', 'amex-gold-vs-chase-sapphire-preferred.html'),
      'utf8',
    )
    expect(gold).toContain('name="rank-value" value="transfer"')
    expect(gold).toMatch(
      /<h2>Who each card suits<\/h2><div class="issuer-lists suits">/,
    )
  })

  test("a comparison's one headline agrees with the tiles at each point value", () => {
    const dollars = (s: string) =>
      (s.startsWith('Costs ') ? -1 : 1) *
      Number(s.replace(/^Costs /, '').replace(/[$,]/g, ''))
    const re = (t: string) => t.replace(/[.+()$]/g, '\\$&')
    let checked = 0
    let flipped = 0
    for (const file of htmlFiles(path.join(out, 'compare'))) {
      if (file.endsWith('index.html')) continue
      const html = unescape(readFileSync(file, 'utf8'))
      const answers = [
        ...html.matchAll(/<p class="answer">([\s\S]*?)<\/p>/g),
      ].map((m) => m[1] ?? '')
      const tiles = [
        ...html.matchAll(
          /<div( class="ahead")?><span class="tile-name">([^<]+)<\/span><span class="tile-num">(?:<span data-cost>)?([^<]+)(?:<\/span>)?<small>/g,
        ),
      ].map((m) => ({
        ahead: m[1] !== undefined,
        name: m[2] ?? '',
        net: dollars(m[3] ?? ''),
      }))
      const toggle = html.includes('name="rank-value"')
      expect(answers.length, file).toBe(1)
      expect(tiles.length, file).toBe(toggle ? 4 : 2)
      const [answer = ''] = answers
      const [lead = '', transfer] = toggle
        ? answer.split(/; if you transfer \([\d.]+¢\), /)
        : [answer]
      const winners: string[] = []
      ;[lead, transfer].forEach((part, i) => {
        if (part === undefined) return
        const [x, y] = tiles.slice(i * 2, i * 2 + 2)
        if (!x || !y) throw new Error(file)
        const gap = x.net - y.net
        if (gap === 0) {
          expect(part, file).toMatch(
            i === 0
              ? new RegExp(
                  `, the ${re(x.name)} and the ${re(y.name)} come out even`,
                )
              : /^they come out even\.$/,
          )
          expect(x.ahead || y.ahead, file).toBe(false)
          winners.push('')
          return
        }
        const win = gap > 0 ? x : y
        winners.push(win.name)
        expect(win.ahead, file).toBe(true)
        if (i === 0)
          expect(part, file).toContain(
            `<strong>${win.name}</strong> nets ${wholeDollars(Math.abs(gap))} a year more`,
          )
        else
          expect(part, file).toMatch(
            new RegExp(
              `^(the <strong>${re(win.name)}</strong> nets )?${re(wholeDollars(Math.abs(gap)))} more\\.$`,
            ),
          )
      })
      if (toggle) {
        checked++
        expect(lead, file).toMatch(
          / (with points at [\d.]+¢|at earnrate's point values)$/,
        )
        if (winners[0] !== winners[1]) {
          flipped++
          expect(transfer, file).toMatch(/^(the <strong>|they come out even)/)
        }
      }
    }
    expect(checked).toBeGreaterThan(0)
    expect(flipped).toBeGreaterThan(0)
  })

  test("a card page's rate rows say when activation opens and closes", () => {
    const flex = catalog.cards.find((c) => c.id === 'chase-freedom-flex')
    const html = readFileSync(
      path.join(out, 'cards', 'chase-freedom-flex.html'),
      'utf8',
    )
    for (const rule of flex?.rules ?? []) {
      if (rule.requires?.activation !== true) continue
      if (rule.activate_by !== undefined && rule.activate_by < today)
        expect(html, rule.id).toContain(
          `Activation closed ${shortDate(rule.activate_by)}. Only if you activated`,
        )
      else if (rule.activate_from && rule.activate_by)
        expect(html, rule.id).toContain(
          `Requires activation with Chase between ${shortDate(rule.activate_from)} and ${shortDate(rule.activate_by)}`,
        )
      else if (rule.activate_by)
        expect(html, rule.id).toContain(`by ${shortDate(rule.activate_by)}`)
    }
  })

  test('a card page lists its fees and rewards near the top', () => {
    const html = readFileSync(
      path.join(out, 'cards', 'paypal-cashback-mastercard.html'),
      'utf8',
    )
    const facts = /<dl class="facts">[\s\S]*?<\/dl>/.exec(html)?.[0] ?? ''
    expect(html.indexOf('<dl class="facts">')).toBeLessThan(
      html.indexOf('<h2>'),
    )
    for (const label of ['Annual fee', 'Foreign transaction fee', 'Rewards'])
      expect(facts).toContain(`<dt>${label}</dt>`)
  })

  test("a card page lists the credits earnrate can't match to a purchase with the rest, says so, and counts them in the year's total", () => {
    const section = (id: string) => {
      const html = readFileSync(path.join(out, 'cards', `${id}.html`), 'utf8')
      const start = html.search(/<h2>(Statement credits|Credits)<\/h2>/)
      return unescape(html.slice(start, html.indexOf('<h2', start + 4)))
    }
    const platinum = section('amex-platinum')
    expect(platinum).toContain(
      "earnrate can't tell which purchases the airline fee and hotel credits cover, so they only count against the annual fee; say in your wallet which you use.",
    )
    expect(section('chase-sapphire-preferred')).toMatch(
      /earnrate can't tell which purchases the .+ credit covers, so it only counts against the annual fee; say in your wallet whether you use it\./,
    )
    expect(section('chase-freedom-flex')).toContain(
      `Dollars back on these purchases. ${listedCreditText({ annual_fee: 0 })}. With your cards saved, earnrate counts it if you use it; say in your wallet whether you do.`,
    )
    expect(section('chase-freedom-flex')).toContain(
      "earnrate can't tell which purchases it covers, so it isn't counted toward any purchase.",
    )
    expect(section('chase-ink-business-preferred')).toContain(
      `Dollars back on these purchases. ${listedCreditText({ annual_fee: 95 })}.`,
    )
    expect(listedCreditText({ annual_fee: 95 })).toBe(
      "earnrate can't tell which purchases it covers, so it only counts against the annual fee",
    )
    expect(platinum).toContain(
      '$200 back each calendar year on incidental fees charged by the one airline you select',
    )
    expect(platinum).toContain(
      '$300 back each half year on prepaid Fine Hotels + Resorts, The Hotel Collection and Airbnb Luxe bookings through Amex Travel',
    )
    const card = catalog.cards.find((c) => c.id === 'amex-platinum')
    const year = card ? allCreditsYear(catalog, card, today, {}).yearly : 0
    expect(platinum).toMatch(
      new RegExp(
        `^<h2>Credits</h2><p>\\${wholeDollars(year)} a year in credits, if you use them all\\.</p>`,
      ),
    )
    const globe = section('citi-aadvantage-globe')
    expect(globe).toMatch(
      /^<h2>Statement credits<\/h2><p>\$200 a year in credits, if you use them all\.<\/p>/,
    )
    expect(globe).toContain(
      "<summary>How earnrate counts them</summary><p>Dollars back on these purchases. earnrate can't tell which purchases they cover, so they only count against the annual fee. With your cards saved, earnrate counts the ones you use;",
    )
    expect(globe).not.toContain('counts one toward a purchase')
  })

  test('Uber Cash is no statement credit, and DashPass is a perk with its activate-by date', () => {
    const page = (id: string) =>
      unescape(readFileSync(path.join(out, 'cards', `${id}.html`), 'utf8'))
    const gold = page('amex-gold')
    expect(gold).toContain('<h2>Credits</h2>')
    expect(gold).toContain(
      '$10 of Uber Cash each month at Uber, Uber Eats and Postmates, spent with any Amex card',
    )
    const preferred = page('chase-sapphire-preferred')
    const perks = preferred.slice(preferred.indexOf('<h2>Perks</h2>'))
    expect(perks).toContain(
      "DashPass at DoorDash and Caviar ($0 delivery fees and reduced service fees on eligible orders), only when you pay with this card: free for 12 months from activation, or through Dec 31, 2029 if that's later; activate by Dec 31, 2029.",
    )
    const doordash = unescape(
      readFileSync(path.join(out, 'best', 'doordash.html'), 'utf8'),
    )
    expect(doordash).toMatch(/<h2>With a credit<\/h2>/)
    expect(doordash).toMatch(
      /<p>DashPass \(\$0 delivery fees and reduced service fees on eligible orders\) comes free for a time with Chase Sapphire Preferred, Chase Sapphire Reserve, /,
    )
  })

  test("rent's page links the cards its note names", () => {
    const html = readFileSync(path.join(out, 'best', 'rent.html'), 'utf8')
    for (const id of ['bilt-blue', 'bilt-obsidian', 'bilt-palladium'])
      expect(html).toContain(`href="/cards/${id}"`)
  })

  test('grocery stores and supermarkets share one page, and the other address redirects', () => {
    const best = readdirSync(path.join(out, 'best'))
    expect(best.filter((f) => /^grocer(y|ies)\.html$/.test(f))).toEqual([
      'groceries.html',
    ])
    const redirects = readFileSync(path.join(out, '_redirects'), 'utf8')
    expect(redirects).toContain('/best/grocery /best/groceries 301\n')
    const sitemap = readFileSync(path.join(out, 'sitemap.xml'), 'utf8')
    expect(sitemap).not.toContain('/best/grocery<')
  })

  test('every redirect leaves a missing address for a built page', () => {
    const file = (p: string) => path.join(out, `${p}.html`)
    const lines = readFileSync(path.join(out, '_redirects'), 'utf8')
      .trim()
      .split('\n')
    expect(lines.some((l) => l.startsWith('/connect '))).toBe(true)
    for (const line of lines) {
      const [from = '', to = '', status] = line.split(' ')
      if (from === '/connect') {
        expect(line).toBe('/connect /#wallet&connect 302')
        expect(existsSync(file(from))).toBe(false)
        continue
      }
      expect(status, line).toBe('301')
      expect(existsSync(file(from)), line).toBe(false)
      expect(existsSync(file(to)), line).toBe(true)
    }
  })

  test('pages carry breadcrumbs and no review, rating or FAQ markup', () => {
    for (const { file, html } of pages) {
      expect(html, file).not.toMatch(/FAQPage|"Review"|AggregateRating/)
      if (file.startsWith(out) && !file.endsWith('404.html')) {
        expect(html, file).toContain('"@type":"BreadcrumbList"')
        expect(html, file).toContain('aria-label="Breadcrumb"')
      }
    }
  })

  test("Safari's Notify Me line is on the quarter hub while a card's next quarter is missing, and the app's line on a card's offer and /changes", () => {
    const read = (...p: string[]) => readFileSync(path.join(out, ...p), 'utf8')
    const tip = (html: string) =>
      /<p class="muted" data-notify-tip hidden>([^<]*)<\/p><script>/.exec(
        html,
      )?.[1]
    const all = quarters(catalog, today)
    const now = all.find((q) => q.start <= today && today <= q.end)
    const nextKey = periodKey('quarter', addDays(now?.end ?? today, 1), null)
    const next = all.find((q) => q.key === nextKey)
    const waiting =
      next === undefined ||
      next.cards.some((c) => c.kind === 'rotating' && c.rules.length === 0)
    const hub = read('quarterly', 'index.html')
    expect(hub).toContain(
      `Next quarter: Q${nextKey?.slice(-1) ?? ''} ${nextKey?.slice(0, 4) ?? ''}`,
    )
    if (hub.includes('<h2>Categories you pick each quarter</h2>')) {
      expect(hub).toMatch(
        /<ul class="rate-chips pick-chips"><li><b>[^<]+<\/b> · pick \d<\/li>/,
      )
      expect(hub).not.toMatch(/Pick \d for [^<]*;/)
    }
    expect(tip(hub)).toBe(
      waiting
        ? "On a Mac or iPhone, Safari's Notify Me (in the page menu) can tell you when next quarter's categories are posted."
        : undefined,
    )
    for (const qc of next?.cards ?? [])
      if (qc.kind === 'rotating' && qc.rules.length === 0)
        expect(hub).toContain(
          `">${esc(ctx.shortName(qc.card.id))}</a>: not posted yet.`,
        )
    const app = (html: string) =>
      new RegExp(
        `<p class="muted" data-app-tip hidden>The <a href="${APP_STORE_URL}">iPhone app</a> ([^<]*)</p><script>`,
      ).exec(html)?.[1]
    const gold = read('cards', 'amex-gold.html')
    expect(tip(gold)).toBeUndefined()
    expect(app(gold)).toBe('can tell you when this offer goes up.')
    const offerless = catalog.cards.find(
      (c) => !c.welcome_offer || !inEffect(c.welcome_offer, today),
    )
    if (offerless)
      expect(app(read('cards', `${offerless.id}.html`))).toBeUndefined()
    const changes = read('changes.html')
    expect(tip(changes)).toBeUndefined()
    expect(app(changes)).toBe(
      'can tell you when a bank changes a rate, fee or credit on your cards.',
    )
    expect(changes.match(/RSS feed/g)).toHaveLength(1)
  })

  test("every built page's header offers the iPhone app, with AI apps beside it, and its last step leads with the app", () => {
    const nav = `<a class="nav-link" href="/#claude">${AI_LINK}</a><a class="header-cta" data-iphone-offer href="${APP_STORE_URL}">${PHONE_CTA}</a><button class="header-cta" type="button" data-add-home hidden>${ANDROID_CTA}</button>`
    const next = `<p class="actions" data-add-spot><a class="button" data-iphone-offer href="${APP_STORE_URL}">${PHONE_CTA}</a><button class="button" type="button" data-add-home hidden>${ANDROID_CTA}</button><a class="button quiet" href="/#wallet">Add my cards</a>`
    for (const { file, html } of pages)
      if (file.startsWith(out)) {
        expect(html, file).toContain(nav)
        expect(html, file).toContain(next)
        expect(html.split('</head>')[0], file).toContain(
          homeScreenScript({ storage: true }),
        )
      }
    const home = readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8')
    const flat = home.replace(/\s+/g, ' ')
    expect(flat).toContain(
      `href="${APP_STORE_URL}" data-count="app-store" >${PHONE_CTA}</a`,
    )
    expect(flat).toContain(
      `class="nav-link" href="#claude" data-count="cta-claude" >${AI_LINK}</a`,
    )
    expect(home).toMatch(/id="tab-iphone" checked/)
    const support = readFileSync(
      path.join(ROOT, 'site', 'support.html'),
      'utf8',
    )
    expect(support).toContain('<!--earnrate:header-->')
    expect(support).toContain('<nav class="crumbs" aria-label="Breadcrumb">')
  })
})
