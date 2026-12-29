import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'vitest'
import { rotationGapText } from '../src/engine/rotation.ts'
import { simulateSingles } from '../src/engine/simulate.ts'
import { earnText, money, shortDate, wholeDollars } from '../src/engine/text.ts'
import { creditsOn } from '../src/engine/account-terms.ts'
import { pageContext, type PageContext } from '../scripts/pages/context.ts'
import { EVENTS } from '../site/events.ts'
import {
  feeWorthKit,
  type FeeWorth,
  MAX_MONTHLY,
  STEP,
} from '../src/engine/fee-worth.ts'
import { quarterlyPages, quarters } from '../scripts/pages/quarterly.ts'
import {
  yearEnd,
  yearEndLinks,
  yearEndPages,
  yearEndRedirects,
} from '../scripts/pages/year-end.ts'
import { creditWhere } from '../src/engine/rule-text.ts'
import {
  OFFER_HISTORY_CAVEAT,
  offerRecords,
} from '../src/engine/offer-history.ts'
import { offerHistorySection } from '../scripts/pages/offer-history.ts'
import { CardSchema } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { currentPeriodEnd, inEffect, periodKey } from '../src/engine/periods.ts'
import { periodAmount } from '../src/engine/credits.ts'
import { issuerRows, recentChangesSection } from '../scripts/pages/changes.ts'
import { cardChangesUrl } from '../src/engine/changes.ts'
import { ChangesFileSchema } from '../src/schema/changes.ts'
import {
  DESCRIPTION_MAX,
  esc,
  NOTIFY_SCRIPT,
  APP_TIP_SCRIPT,
  safariOnApple,
  TITLE_MAX,
} from '../scripts/pages/site.ts'
import { quoteText } from '../scripts/pages/rules.ts'
import { catalog, today, ctx, unescape } from './pages-helpers.ts'

test("a card page's offer history names the higher offer it fell from, and lists earlier ones", () => {
  const card = CardSchema.parse({
    id: 'hotel',
    name: 'Hotel Card',
    issuer: 'chase',
    network: 'visa',
    currency: 'hotel-points',
    last_verified: '2026-11-17',
    verified_by: 'test',
    source_urls: ['https://example.com/card'],
    base_rate: 1,
    foreign_transaction_fee: 0,
    annual_fee: 0,
    welcome_offer: { points: 140000, spend: 3000, months: 3 },
  })
  const offer = (points: number, spend: number) => ({
    points,
    spend,
    months: 3,
  })
  const releases = ChangesFileSchema.parse([
    {
      version: '2026.11.17',
      date: '2026-11-17',
      changes: [
        {
          cause: 'issuer',
          card: 'hotel',
          field: 'welcome_offer',
          was: offer(180000, 3000),
          now: offer(140000, 3000),
          source: 'https://example.com/card',
          detected: '2026-11-16',
        },
      ],
    },
    {
      version: '2026.11.01',
      date: '2026-11-01',
      changes: [
        {
          cause: 'issuer',
          card: 'hotel',
          field: 'welcome_offer',
          was: offer(100000, 2000),
          now: offer(180000, 3000),
          source: 'https://example.com/card',
        },
      ],
    },
    {
      version: '2026.10.27',
      date: '2026-10-27',
      changes: [
        {
          cause: 'addition',
          card: 'hotel',
          field: 'welcome_offer',
          summary: 'Public welcome offers.',
        },
      ],
    },
  ])
  const fixture = {
    ...catalog,
    cards: [card],
    currencies: [
      { id: 'hotel-points', name: 'Hotel points', value_cents: 0.5 },
    ],
    offerRecords: offerRecords(releases),
  } as Catalog
  const html = unescape(
    offerHistorySection(
      { catalog: fixture, today: '2026-11-17' } as PageContext,
      card,
    ),
  )
  expect(html).toContain(
    "<h3>Offer history</h3><p>It's been the public offer since Nov 16, 2026. Lower than the 180,000 Hotel points after $3,000 in purchases within 3 months seen Nov 1 – Nov 15, 2026.</p>",
  )
  expect(html).toContain(
    '<li><time datetime="2026-11-01">Nov 1 – Nov 15, 2026</time>: 180,000 Hotel points after $3,000 in purchases within 3 months</li><li><time datetime="2026-10-27">Oct 27 – Oct 31, 2026</time>: 100,000 Hotel points after $2,000 in purchases within 3 months</li>',
  )
  expect(html).toContain(OFFER_HISTORY_CAVEAT)
})

describe('quarterly pages', () => {
  const pages = quarterlyPages(
    ctx,
    { category: () => null, merchant: () => null },
    () => today,
  )

  test('state each rotating rule as the card file has it', () => {
    for (const q of quarters(catalog, today)) {
      const page = pages.find((p) => p.path === `/quarterly/${q.slug}`)
      expect(page, q.key).toBeDefined()
      const html = page?.html ?? ''
      for (const qc of q.cards) {
        expect(html).toContain(`/cards/${qc.card.id}`)
        if (qc.kind === 'rotating' && qc.rules.length === 0) {
          const issuer = catalog.issuers.find((i) => i.id === qc.card.issuer)
          expect(html).toContain(
            esc(
              rotationGapText(ctx.shortName(qc.card.id), q.key, issuer?.name),
            ),
          )
          continue
        }
        if (qc.kind === 'rotating')
          expect(html).toContain(
            `Up to $${qc.cap.amount.toLocaleString('en-US')} of combined purchases`,
          )
        for (const rule of qc.rules) {
          expect(html).toContain(
            esc(earnText(catalog, rule.rate, qc.card.currency)),
          )
          if (rule.activate_by && rule.activate_by >= today)
            expect(html).toContain(`by ${shortDate(rule.activate_by)}`)
          if (rule.note) expect(html).toContain(esc(rule.note))
          for (const e of qc.card.evidence.filter((e) => e.rule === rule.id))
            expect(html).toContain(esc(quoteText(e.quote)))
        }
      }
    }
  })

  test('activation buttons and merchant rankings include the deadline day', () => {
    for (const date of ['2026-12-14', '2026-12-15']) {
      const dated = quarterlyPages(
        pageContext(catalog, { today: date, dataVersion: 'test' }),
        { category: () => null, merchant: () => null },
        () => date,
      )
      const q4 = dated.find((p) => p.path === '/quarterly/2026-q4')?.html
      const q1 = dated.find((p) => p.path === '/quarterly/2027-q1')?.html
      const redCross = q4
        ?.split('On American Red Cross</h3>')[1]
        ?.split('</ol>')[0]
      expect(redCross).toBeDefined()
      expect(q4).not.toContain('gifts to local chapters')
      expect(redCross?.includes('/cards/chase-freedom-flex')).toBe(
        date === '2026-12-14',
      )
      expect(q4).not.toContain('>Activate with Chase</a>')
      expect(q1).not.toContain('>Activate with Chase</a>')
      expect(q4?.includes('>Activate by Dec 14, 2026</a>')).toBe(
        date === '2026-12-14',
      )
      expect(q1?.includes('>Activate by Mar 14, 2027</a>')).toBe(
        date === '2026-12-15',
      )
    }
  })

  test('the hub is the current quarter', () => {
    const hub = pages.find((p) => p.path === '/quarterly/')
    const current = quarters(catalog, today).find(
      (q) => q.start <= today && today <= q.end,
    )
    expect(hub?.html).toContain(`/quarterly/${current?.slug ?? ''}`)
    expect(hub?.html).toContain(current?.label ?? '?')
  })
})

describe('year-end pages', () => {
  const year = Number(today.slice(0, 4))
  const y = yearEnd(ctx, year)
  const pages = yearEndPages(ctx, () => today)
  const hub = pages.find((p) => p.path === '/year-end/')?.html ?? ''
  const block = (section: string, cardId: string) => {
    const start = hub.indexOf(`data-anchor="${section}-${cardId}"`)
    return start === -1
      ? ''
      : hub.slice(start, hub.indexOf('</section>', start))
  }

  test('the hub and the permanent address are this year', () => {
    expect(pages.map((p) => p.path)).toContain(`/year-end/${String(year)}`)
    expect(hub).toContain(`December 31, ${String(year)}`)
    expect(hub).toContain(`href="/year-end/${String(year)}"`)
  })

  test("list every credit whose period ends December 31, the monthly ones apart and collapsed, with the issuer's quote and note", () => {
    for (const card of catalog.cards)
      for (const credit of card.credits) {
        const monthly = credit.period === 'month'
        const section = monthly ? y.monthly : y.credits
        const listed = section.some(
          (c) =>
            c.card.id === card.id &&
            c.items.some((i) => i.credit.id === credit.id),
        )
        const ends =
          creditsOn(catalog, card, null, today).includes(credit) &&
          inEffect(credit, y.end) &&
          currentPeriodEnd(credit.period, y.end, null) === y.end
        expect(listed, `${card.id}/${credit.id}`).toBe(ends)
        if (!ends) continue
        const html = block(monthly ? 'monthly' : 'credits', card.id)
        expect(html, card.id).toContain(
          esc(
            `${money(periodAmount(credit, periodKey(credit.period, y.end, null)))} back ${creditWhere(catalog, credit)}`,
          ),
        )
        if (credit.note) expect(html, credit.id).toContain(esc(credit.note))
        const quotes = card.evidence.filter((e) => e.rule === credit.id)
        const december = credit.month_amounts?.['12'] !== undefined
        const quote =
          (december
            ? quotes.find((e) => e.quote.includes('December'))
            : undefined) ?? quotes[0]
        if (quote) expect(html, credit.id).toContain(esc(quote.quote))
      }
    expect(
      [...y.credits, ...y.monthly].flatMap((c) =>
        c.items.filter((i) => i.credit.period === 'cardmember_year'),
      ),
    ).toEqual([])
    const details = hub.indexOf('<details class="ye-monthly">')
    expect(details).toBeGreaterThan(hub.indexOf('id="spend"'))
    expect(hub.indexOf('data-anchor="monthly-')).toBeGreaterThan(details)
    // Inside the monthly list, only each credit's own row opens.
    expect(hub.slice(details + 1, hub.indexOf('<h2', details))).not.toMatch(
      /<details(?! class="ye-row")/,
    )
  })

  test('state each calendar-year spend bonus as what has to happen by December 31', () => {
    for (const card of catalog.cards)
      for (const m of card.milestones.filter(
        (m) => m.period === 'calendar_year' && inEffect(m, y.end),
      ))
        expect(block('spend', card.id), m.id).toContain(
          `${wholeDollars(m.spend)} on the card in ${String(year)}`,
        )
  })

  test("give next quarter's rotating categories only where the data has them", () => {
    const next = quarters(catalog, today).find(
      (q) => q.key === `${String(year + 1)}-Q1`,
    )
    for (const r of y.rotation) {
      const html = block('rotating', r.card.id)
      const posted = next?.cards.find(
        (qc) => qc.card.id === r.card.id && qc.kind === 'rotating',
      )
      if (posted?.kind !== 'rotating') continue
      if (posted.rules.length === 0)
        expect(html).not.toContain(next?.label ?? '?')
      for (const rule of posted.rules)
        if (rule.note) expect(html).toContain(esc(rule.note))
    }
  })

  test('saved cards come first in the browser, and nothing is sent', () => {
    const scripts = [...hub.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
      (m) => m[1] ?? '',
    )
    const wallet = scripts.findIndex((t) =>
      t.includes("localStorage.getItem('earnrate:wallet')"),
    )
    expect(wallet).toBeGreaterThan(-1)
    expect(scripts[wallet]).not.toMatch(/fetch|sendBeacon|XMLHttpRequest/)
    // It goes to a linked block once the page is laid out: after the send
    // script has shown its rows.
    const send = scripts.findIndex((t) => t.includes('[data-send]'))
    expect(send).toBeGreaterThan(-1)
    expect(send).toBeLessThan(wallet)
    expect(hub).toContain('data-ye-list')
    // With saved cards it shows only those until the visitor picks all.
    expect(hub).toContain('data-ye-mode="yours"')
    expect(hub).toContain('data-ye-mode="all"')
    expect(scripts[wallet]).toContain('document.body.dataset.yeOnly')
  })

  describe("each card's own page", () => {
    const cardPages = pages.filter((p) =>
      p.path.startsWith(`/year-end/${String(year)}/`),
    )
    const pageOf = (id: string) =>
      cardPages.find((p) => p.path === `/year-end/${String(year)}/${id}`)
    const title = (html: string) =>
      unescape(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '')
    const description = (html: string) =>
      unescape(
        /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '',
      )

    test('leads its title with the card and the count of credits it lists, and fits', () => {
      expect(cardPages.length).toBeGreaterThan(0)
      for (const page of cardPages) {
        const t = title(page.html)
        const d = description(page.html)
        expect(t.length, t).toBeLessThanOrEqual(TITLE_MAX)
        expect(d.length, d).toBeLessThanOrEqual(DESCRIPTION_MAX)
        const n = /: (\d+) (?:monthly )?credits? (?:that )?ends? /.exec(t)?.[1]
        if (n === undefined) continue
        const listed = page.html.match(/<strong>\$[\d,.]+ back /g) ?? []
        expect(listed.length, t).toBe(Number(n))
        expect(d, t).toMatch(new RegExp(`^(${n}|One) credits? on the `))
      }
      expect(title(pageOf('amex-platinum')?.html ?? '')).toMatch(
        /^Amex Platinum: \d+ credits that end Dec 31, \d{4}/,
      )
    })

    test('lists a credit that stops for good on December 31 once, and says it ends', () => {
      const credits = [...y.credits, ...y.monthly]
        .filter((c) => c.card.id === 'amex-platinum')
        .flatMap((c) => c.items.map((i) => i.credit.id))
      expect(credits.length).toBeGreaterThan(1)
      const until = (end: string) => {
        const cards = catalog.cards.map((card) =>
          card.id === 'amex-platinum'
            ? {
                ...card,
                credits: card.credits
                  .filter((c) => credits.includes(c.id))
                  .map((c) => ({ ...c, valid_to: end })),
              }
            : card,
        )
        const dated = pageContext(
          { ...catalog, cards },
          { today, dataVersion: 'test' },
        )
        return (
          yearEndPages(dated, () => today).find(
            (p) => p.path === `/year-end/${String(year)}/amex-platinum`,
          )?.html ?? ''
        )
      }
      const rows = (html: string) =>
        html.match(/<strong>\$[\d,.]+ back /g)?.length
      const ending = until(y.end)
      expect(title(ending)).toContain(`${String(credits.length)} credits`)
      expect(rows(ending)).toBe(credits.length)
      expect(ending.match(/, then it ends</g)).toHaveLength(credits.length)
      const later = until(`${String(year + 1)}-12-31`)
      expect(rows(later)).toBe(credits.length)
      expect(later).not.toContain('then it ends')
    })

    test("shows only that card's items, as the year's page words them", () => {
      for (const { card, items } of [...y.credits, ...y.monthly]) {
        const html = pageOf(card.id)?.html ?? ''
        for (const { credit } of items)
          expect(html, credit.id).toContain(
            esc(
              `${money(periodAmount(credit, periodKey(credit.period, y.end, null)))} back ${creditWhere(catalog, credit)}`,
            ),
          )
      }
      const platinum = pageOf('amex-platinum')?.html ?? ''
      expect(platinum).not.toContain('data-card="amex-gold"')
      expect(platinum).not.toMatch(/data-anchor="[a-z]+-amex-gold"/)
      expect(platinum).toContain('href="/cards/amex-platinum"')
      expect(platinum).toContain('href="/year-end/#')
      expect(platinum).toContain('href="/#wallet&amp;add=amex-platinum"')
      expect(platinum).toContain(
        `"item":"https://earnrate.dev/year-end/${String(year)}"`,
      )
    })

    test("counts a monthly credit at December's own amount, and says when next quarter's activation opens", () => {
      const platinum = pageOf('amex-platinum')?.html ?? ''
      const card = catalog.cards.find((c) => c.id === 'amex-platinum')
      const credits = [...y.credits, ...y.monthly]
        .filter((c) => c.card.id === 'amex-platinum')
        .flatMap((c) => c.items)
      const total = credits.reduce(
        (sum, i) => sum + periodAmount(i.credit, i.key),
        0,
      )
      expect(card?.credits.find((c) => c.id === 'uber-cash')).toMatchObject({
        month_amounts: { '12': 35 },
      })
      if (year === 2026) expect(platinum).toContain('$35 back at Uber')
      expect(platinum).toContain(`worth up to ${wholeDollars(total)} together`)
      const flex = pageOf('chase-freedom-flex')?.html ?? ''
      const opens = catalog.cards
        .find((c) => c.id === 'chase-freedom-flex')
        ?.rules.find((r) => r.activate_from !== undefined)?.activate_from
      if (opens !== undefined && opens > today && flex !== '')
        expect(flex).toContain(
          `Activate with Chase starting ${shortDate(opens)}`,
        )
    })

    test("says what kinds of credit the lists leave out before they start, and links each card's issuer page", () => {
      const scope = /<p class="ye-scope">([^<]*)/
      const sentence = scope.exec(hub)?.[1] ?? ''
      const said = unescape(sentence)
      const lead =
        "This page lists credits paid each month, quarter, half year or year, including ones earnrate can't tie to a purchase. It leaves out a few others, among them credits that pay only after other purchases and ones limited per booking or stay"
      expect(said.startsWith(lead)).toBe(true)
      const bofa = catalog.cards.find(
        (c) => c.id === 'bank-of-america-premium-rewards',
      )
      const unread = /Bank of America Premium Rewards/
      expect(unread.test(said)).toBe(bofa?.credits.length === 0)
      for (const page of cardPages) {
        const own = unescape(scope.exec(page.html)?.[1] ?? '')
        const id = page.path.split('/').at(-1) ?? ''
        expect(own.startsWith(lead), id).toBe(true)
        expect(unread.test(own), id).toBe(
          id === bofa?.id && bofa.credits.length === 0,
        )
        expect(own.split('. ').length, id).toBeLessThanOrEqual(3)
      }
      const platinum = unescape(pageOf('amex-platinum')?.html ?? '')
      for (const id of ['airline-fee', 'hotel']) {
        const credit = catalog.cards
          .find((c) => c.id === 'amex-platinum')
          ?.credits.find((c) => c.id === id)
        expect(credit?.listed, id).toBeDefined()
        if (credit)
          expect(platinum, id).toContain(`back ${creditWhere(catalog, credit)}`)
      }
      expect(hub.indexOf('class="ye-scope"')).toBeLessThan(
        hub.indexOf('<h2 id="credits">'),
      )
      for (const page of cardPages) {
        const id = page.path.split('/').at(-1) ?? ''
        const card = catalog.cards.find((c) => c.id === id)
        expect(page.html.indexOf('class="ye-scope"'), id).toBeLessThan(
          page.html.indexOf('<h2 id='),
        )
        const href = unescape(
          /class="ye-issuer" href="([^"]*)"/.exec(page.html)?.[1] ?? '',
        )
        expect(card?.source_urls, id).toContain(href)
        const label = unescape(
          /class="ye-issuer"[^>]*>([^<]*)</.exec(page.html)?.[1] ?? '',
        )
        const host = new URL(href).hostname.replace(/^www\./, '')
        expect(label, id).toMatch(/ page (for the .+|on [a-z0-9.-]+)$/)
        if (label.includes(' page on ')) expect(label, id).toContain(host)
        if (card?.only_at) expect(label, id).toContain(card.name)
        expect(href, id).not.toMatch(/terms|pricing|disclosure|faq/i)
      }
    })

    test('no id or class carries a card id, and every link into a year-end page lands on an id or a data-anchor', () => {
      const ids = new Set(catalog.cards.map((c) => c.id))
      const named = (html: string) =>
        [...html.matchAll(/\s(?:id|class)="([^"]*)"/g)].flatMap((m) =>
          (m[1] ?? '').split(/\s+/),
        )
      for (const page of pages) {
        const leaks = named(page.html).filter((n) =>
          [...ids].some((id) => n === id || n.includes(id)),
        )
        expect(leaks, page.path).toEqual([])
      }
      const yearPage = pages.find((p) => p.path === `/year-end/${String(year)}`)
      const targets = (html: string) =>
        new Set(
          [...html.matchAll(/\s(?:id|data-anchor)="([^"]*)"/g)].map(
            (m) => m[1] ?? '',
          ),
        )
      const onPage = new Map([
        ['/year-end/', targets(hub)],
        [`/year-end/${String(year)}`, targets(yearPage?.html ?? '')],
      ])
      const sources = [
        ...pages.map((p) => ({ path: p.path, html: p.html })),
        ...[...yearEndLinks(ctx).values()].map((l) => ({
          path: 'card page',
          html: l.html,
        })),
      ]
      for (const { path: from, html } of sources)
        for (const m of html.matchAll(
          /href="(\/year-end\/[^"#]*)?#([^"]+)"/g,
        )) {
          const page = m[1] ?? from
          const found = onPage.get(page)
          if (!found) continue
          expect(found.has(m[2] ?? ''), `${from} → ${page}#${m[2] ?? ''}`).toBe(
            true,
          )
        }
    })

    test('is indexed only when 3 or more of its credits end with the year', () => {
      let indexed = 0
      for (const page of cardPages) {
        const id = page.path.split('/').at(-1) ?? ''
        const credits = (page.html.match(/<strong>\$[\d,.]+ back /g) ?? [])
          .length
        expect(page.noindex ?? false, id).toBe(credits < 3)
        expect(page.html.includes('noindex'), id).toBe(credits < 3)
        if (credits >= 3) indexed++
      }
      expect(indexed).toBeGreaterThan(5)
      expect(pageOf('amex-platinum')?.noindex ?? false).toBe(false)
    })

    test("sends the card's own address and title, counts only that it was used, and nothing about the visitor", () => {
      for (const page of cardPages) {
        const url = `https://earnrate.dev${page.path}`
        expect(page.html).toContain(`class="ye-send" data-url="${url}"`)
        expect(page.html).toContain(
          `data-title="${esc(title(page.html).replace(/ \| earnrate$/, ''))}"`,
        )
        expect(hub).toContain(`class="ye-send" data-url="${url}"`)
      }
      for (const html of [hub, pageOf('amex-platinum')?.html ?? '']) {
        const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
          .map((m) => m[1] ?? '')
          .join('\n')
        expect(scripts).toContain('navigator.share({ url, title })')
        const beacons = scripts.match(/sendBeacon\([^)]*\)/g) ?? []
        expect(beacons).toEqual(["sendBeacon('/count', 'year-end-share')"])
        expect(EVENTS).toContain('year-end-share')
        expect(scripts).not.toMatch(/fetch|XMLHttpRequest/)
      }
    })
  })

  test("a card page's link to a spend reward names the reward, not a bonus", () => {
    const link =
      yearEndLinks(ctx).get('chase-marriott-bonvoy-boundless')?.html ?? ''
    expect(link).toContain(`for Gold Elite status</a>`)
    expect(link).not.toContain('for its bonus')
  })

  test('in January the hub is the new year, and last year keeps an address', () => {
    const january = pageContext(catalog, {
      today: `${String(year + 1)}-01-05`,
      dataVersion: 'test',
    })
    const later = yearEndPages(january, () => january.today)
    const hubLater = later.find((p) => p.path === '/year-end/')?.html ?? ''
    expect(hubLater).toContain(`December 31, ${String(year + 1)}`)
    const past = later.find((p) => p.path === `/year-end/${String(year)}`)
    expect(past?.html).toContain('href="/year-end/"')
    expect(hubLater).toContain(`href="/year-end/${String(year)}"`)
    expect(
      later.filter((p) => p.path.startsWith(`/year-end/${String(year)}/`)),
    ).toEqual([])
    expect(yearEndRedirects(january)).toContain(
      `/year-end/${String(year)}/* /year-end/${String(year)}`,
    )
  })
})

describe('is the annual fee worth it', () => {
  const kit = feeWorthKit(catalog, today)
  const personal = catalog.cards.filter(
    (c) => !c.business && (c.annual_fee ?? 0) > 0,
  )
  const options = {
    filters: {
      kind: 'any' as const,
      business: false,
      noAnnualFee: true,
      issuer: null,
      includeClosed: false,
    },
    memberships: [],
    valuations: {},
    start: today,
  }
  const noFee = catalog.cards.filter(
    (c) =>
      c.annual_fee === 0 &&
      !c.business &&
      c.applications_closed === undefined &&
      c.requires_membership === undefined,
  )
  const first = (wanted: (w: FeeWorth) => boolean) => {
    for (const card of personal) {
      const w = kit.feeWorth(card)
      if (w && wanted(w)) return w
    }
    return null
  }
  const lead = (worth: FeeWorth, monthly: number) => {
    const lines = worth.lines.map((l) => ({
      ...l,
      monthly: l.monthly * monthly,
    }))
    const own =
      simulateSingles(catalog, [worth.card], lines, options)[0]?.net ?? 0
    const best = simulateSingles(catalog, noFee, lines, options)[0]?.net ?? 0
    return own - best
  }

  test('a break-even matches the engine run directly', () => {
    const worth = first((w) => w.breakEven !== null)
    if (!worth) return
    const breakEven = worth.breakEven ?? 0
    expect(lead(worth, breakEven), worth.card.id).toBeGreaterThan(0)
    expect(lead(worth, breakEven - 10), worth.card.id).toBeLessThanOrEqual(0)
  }, 60_000)

  test('a card that never comes out ahead is behind at every amount', () => {
    const worth = first((w) => w.breakEven === null)
    if (!worth) return
    for (const m of [STEP, 1000, MAX_MONTHLY])
      expect(lead(worth, m), worth.card.id).toBeLessThanOrEqual(0)
  }, 60_000)
})

test("a card page's recent changes list earnrate's recent corrections, where the to-do list links", () => {
  const releases = ChangesFileSchema.parse([
    {
      version: '2026.11.20',
      date: '2026-11-20',
      changes: [
        {
          cause: 'correction',
          card: 'chase-prime-visa',
          field: 'rules.amazon',
          summary: '5% at Audible.com with Prime.',
        },
      ],
    },
    {
      version: '2026.09.01',
      date: '2026-09-01',
      changes: [
        {
          cause: 'correction',
          card: 'chase-prime-visa',
          field: 'rules.whole-foods',
          summary: 'An older fix.',
        },
      ],
    },
  ])
  const html = recentChangesSection(ctx, releases, 'chase-prime-visa')
  expect(cardChangesUrl('chase-prime-visa')).toMatch(/#recent-changes$/)
  expect(html).toMatch(/^<h2 id="recent-changes">Recent changes<\/h2>/)
  expect(html).toContain(
    "Corrections earnrate made to its own data about this card; Chase didn't change anything:",
  )
  expect(html).toContain('5% at Audible.com with Prime.')
  expect(html).not.toContain('An older fix.')
  expect(recentChangesSection(ctx, releases, 'amex-gold')).toBe('')
})

test('/changes gives cards with the same changes on a day one row naming them all', () => {
  const offer = (card: string, field: string, was: unknown, now: unknown) => ({
    version: '2026.12.14',
    date: '2026-12-14',
    change: {
      cause: 'issuer' as const,
      cards: [card],
      field,
      was,
      now,
      source: 'https://www.nordstrom.com/becomecardmember',
    },
  })
  const both = (card: string) => [
    offer(
      card,
      'welcome_offer',
      { dollars: 60, spend: 0, months: 1 },
      { dollars: 40, spend: 0, months: 1 },
    ),
    offer(card, 'welcome_offer.valid_to', '2026-12-13', null),
  ]
  const store = 'td-bank-nordstrom-credit-card'
  const visa = 'td-bank-nordstrom-visa'
  const rows = issuerRows(ctx, [...both(store), ...both(visa)])
  expect(rows).toHaveLength(1)
  expect(rows[0]?.cards).toEqual([store, visa])
  expect(rows[0]?.whats).toHaveLength(2)
  const reversed = issuerRows(ctx, [...both(store), ...both(visa).reverse()])
  expect(reversed).toEqual(rows)
  const firstReversed = issuerRows(ctx, [
    ...both(store).reverse(),
    ...both(visa),
  ])
  expect(firstReversed[0]?.whats).toEqual(rows[0]?.whats.toReversed())
  const apart = issuerRows(ctx, [...both(store), ...both(visa).slice(0, 1)])
  expect(apart.map((r) => r.cards)).toEqual([[store], [visa]])
})

test("the app's line shows only on an iPhone, reading nothing but the user agent", () => {
  expect(APP_TIP_SCRIPT).not.toMatch(
    /fetch|sendBeacon|XMLHttpRequest|Storage|cookie/,
  )
  const ua = {
    'iPhone Safari':
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    'iPhone Chrome':
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1',
    'Mac Safari':
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
    'Android Chrome':
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36',
  }
  for (const [name, userAgent] of Object.entries(ua)) {
    const tip = {
      hidden: true,
      hasAttribute: (a: string) => a === 'data-app-tip',
    }
    const document = { currentScript: { previousElementSibling: tip } }
    runInNewContext(APP_TIP_SCRIPT, { document, navigator: { userAgent } })
    expect(tip.hidden, name).toBe(!name.startsWith('iPhone'))
  }
})

describe("Safari's Notify Me line", () => {
  const UA = {
    macSafari:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
    iPhoneSafari:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    iPadSafari:
      'Mozilla/5.0 (iPad; CPU OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
    iPhoneChrome:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1',
    iPhoneFirefox:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/144.0 Mobile/15E148 Safari/605.1.15',
    iPhoneGoogleApp:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/392.0.802498612 Mobile/15E148 Safari/604.1',
    macChrome:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    macEdge:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0',
    macFirefox:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0',
    windowsChrome:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    androidChrome:
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36',
  }
  const safari = new Set(['macSafari', 'iPhoneSafari', 'iPadSafari'])

  test('is for Safari on a Mac, iPhone or iPad only', () => {
    for (const [name, ua] of Object.entries(UA))
      expect(safariOnApple(ua), name).toBe(safari.has(name))
  })

  test("the page's script shows it exactly where safariOnApple says, reading nothing but the user agent", () => {
    expect(NOTIFY_SCRIPT).not.toMatch(
      /fetch|sendBeacon|XMLHttpRequest|Storage|cookie/,
    )
    for (const [name, ua] of Object.entries(UA)) {
      const tip = {
        hidden: true,
        hasAttribute: (a: string) => a === 'data-notify-tip',
      }
      const document = { currentScript: { previousElementSibling: tip } }
      runInNewContext(NOTIFY_SCRIPT, {
        document,
        navigator: { userAgent: ua },
      })
      expect(tip.hidden, name).toBe(!safariOnApple(ua))
    }
  })
})
