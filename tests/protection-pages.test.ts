import { type Browser, chromium } from 'playwright'
import { beforeAll, describe, expect, test } from 'vitest'
import { pageContext } from '../scripts/pages/context.ts'
import {
  coveredCards,
  protectionPage,
  protectionPath,
  storesOf,
  YOURS_SCRIPT,
} from '../scripts/pages/protections.ts'
import {
  DESCRIPTION_MAX,
  siteFooter,
  TITLE_MAX,
} from '../scripts/pages/site.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../src/engine/explore.ts'
import { appRoute } from '../src/engine/site-paths.ts'
import { money } from '../src/engine/text.ts'
import { unescape } from './pages-helpers.ts'

const TODAY = '2026-12-29'
const catalog = await loadCatalog()
const ctx = pageContext(catalog, { today: TODAY, dataVersion: 'test' })
const KINDS = ['cell_phone', 'car_rental'] as const
const pageOf = (kind: (typeof KINDS)[number]) =>
  protectionPage(
    ctx,
    kind,
    (id) => `/best/${id}`,
    () => TODAY,
  )
const pages = {
  cell_phone: pageOf('cell_phone'),
  car_rental: pageOf('car_rental'),
}
const entries = {
  cell_phone: catalog.protections?.cell_phone ?? [],
  car_rental: catalog.protections?.car_rental ?? [],
}
const plain = (html: string) =>
  unescape(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
const rowsOf = (html: string) =>
  [
    ...html.matchAll(
      /<li data-card="([^"]+)">([\s\S]*?)<span class="ye-mark">/g,
    ),
  ].map((m) => ({ id: m[1] ?? '', text: plain(m[2] ?? ''), html: m[2] ?? '' }))
const section = (html: string, heading: string) => {
  const from = html.indexOf(`<h2>${heading}</h2>`)
  expect(from, heading).toBeGreaterThan(-1)
  return html.slice(from, html.indexOf('<h2>', from + 4))
}

describe.each(KINDS)('the %s page', (kind) => {
  const page = pages[kind]
  const rows = rowsOf(page.html)

  test('lists every card with the protection once, and no other, each linked to its page', () => {
    expect(entries[kind].length).toBeGreaterThan(5)
    expect(rows.map((r) => r.id).sort()).toEqual(
      entries[kind].map((e) => e.card).sort(),
    )
    for (const r of rows) expect(r.html).toContain(`href="/cards/${r.id}"`)
  })

  test("each row's figures are its entry's", () => {
    for (const e of entries[kind]) {
      const text = rows.find((r) => r.id === e.card)?.text ?? ''
      const claim = kind === 'cell_phone' ? ' a claim' : ''
      expect(text.includes('Up to $'), e.card).toBe(
        e.max !== undefined || text.includes('of spending'),
      )
      if (e.max !== undefined)
        expect(text).toContain(`Up to ${money(e.max)}${claim}`)
      if (e.deductible === undefined) expect(text).not.toContain('deductible')
      else expect(text).toContain(`${money(e.deductible)} deductible`)
      if (e.claims === undefined) expect(text).not.toContain('claims in')
      else expect(text).toContain(`${String(e.claims)} claims in 12 months`)
    }
  })

  test('says what it needs, when it was checked, and no raw id', () => {
    const text = plain(page.html.slice(page.html.indexOf('<main>')))
    expect(text).toContain(
      kind === 'cell_phone'
        ? 'To be covered, pay the monthly phone bill with the card.'
        : "To be covered, pay for the whole rental with the card and decline the rental company's collision waiver.",
    )
    expect(page.html).toContain(
      ctx.updatedHtml(
        TODAY,
        rows.map((r) => r.id),
      ),
    )
    const shown = text.replace(/\(\(\) => \{[\s\S]*?\}\)\(\)/g, '')
    for (const c of catalog.cards) expect(shown).not.toContain(c.id)
    expect(shown).not.toMatch(
      /cell_phone|car_rental|us_only|undefined|null|NaN/,
    )
  })

  test('has an address the iPhone app opens, fits its limits and is indexed', () => {
    expect(appRoute(catalog, `https://earnrate.dev${page.path}`)).toEqual({
      kind: 'protection',
      id: kind === 'cell_phone' ? 'phone' : 'rental',
    })
    expect(page.file).toBe(`${page.path.slice(1)}.html`)
    const title = /<title>([^<]+)<\/title>/.exec(page.html)?.[1] ?? ''
    const description =
      /<meta name="description" content="([^"]+)"/.exec(page.html)?.[1] ?? ''
    expect(unescape(title).length).toBeLessThanOrEqual(TITLE_MAX)
    expect(unescape(description).length).toBeLessThanOrEqual(DESCRIPTION_MAX)
    expect(page.html).not.toContain('noindex')
    expect(siteFooter()).toContain(`href="${protectionPath(kind)}"`)
  })

  test('nothing about a card goes in an id or class', () => {
    const named = [...page.html.matchAll(/\s(?:id|class)="([^"]*)"/g)].map(
      (m) => m[1] ?? '',
    )
    for (const r of rows)
      expect(named.filter((n) => n.includes(r.id))).toEqual([])
  })
})

test('phone protection lists personal cards, then business, by what each earns on the bill', () => {
  const business = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.business
  for (const [heading, want] of [
    ['Personal cards', false],
    ['Business cards', true],
  ] as const) {
    const rows = rowsOf(section(pages.cell_phone.html, heading))
    expect(rows.every((r) => business(r.id) === want)).toBe(true)
    const rates = rows.map((r) =>
      Number.parseFloat(/([\d.]+)% on the bill/.exec(r.text)?.[1] ?? 'NaN'),
    )
    expect(rates).toEqual([...rates].sort((a, b) => b - a))
  }
})

test('rental coverage lists primary, then secondary, then cards whose type is not on file', () => {
  const idsIn = (heading: string) =>
    rowsOf(section(pages.car_rental.html, heading))
      .map((r) => r.id)
      .sort()
  const withCoverage = (coverage: string | undefined) =>
    entries.car_rental
      .filter((e) => 'coverage' in e === (coverage !== undefined))
      .filter((e) => ('coverage' in e ? e.coverage : undefined) === coverage)
      .map((e) => e.card)
      .sort()
  expect(idsIn('Primary coverage')).toEqual(withCoverage('primary'))
  expect(idsIn('Secondary coverage')).toEqual(withCoverage('secondary'))
  expect(idsIn('Primary or secondary not on file')).toEqual(
    withCoverage(undefined),
  )
  expect(section(pages.car_rental.html, 'Primary coverage')).toContain(
    'It pays before your own car insurance.',
  )
})

test('each rental row says where the coverage applies, and the condition the bank adds', () => {
  const rows = rowsOf(pages.car_rental.html)
  for (const e of catalog.protections?.car_rental ?? []) {
    const text = rows.find((r) => r.id === e.card)?.text ?? ''
    if (e.note !== undefined) expect(text).toContain(e.note)
    expect(text.includes('Worldwide')).toBe(e.geography === 'worldwide')
    expect(text.includes("Outside the U.S., check the bank's guide.")).toBe(
      e.geography === undefined && e.not_in === undefined,
    )
  }
})

test('a rate only named stores earn is shown with them, as at the stores themselves', () => {
  const aspire = rowsOf(pages.car_rental.html).find(
    (r) => r.id === 'amex-hilton-honors-aspire',
  )?.text
  expect(aspire).toContain('2.8% on the rental')
  expect(aspire).toContain(
    'At Alamo, Avis, Budget Car Rental, Dollar Rent A Car, E-Z Rent-A-Car, Enterprise Rent-A-Car, Fox Rent A Car, Hertz, National Car Rental, Payless Car Rental, Sixt and Thrifty. 1.2% elsewhere.',
  )
})

test('no covered card earns more at a store than its row says', () => {
  for (const kind of KINDS) {
    const category = kind === 'cell_phone' ? 'phone' : 'travel.car_rental'
    const cards = coveredCards(ctx, kind)
    for (const m of storesOf(ctx, category))
      for (const business of [false, true]) {
        const r = exploreCards(
          catalog,
          {
            merchant: m.id,
            category: null,
            amount: null,
            channel: null,
            date: TODAY,
            country: 'US',
          },
          {
            filters: { ...ALL_PERSONAL_CARDS, business, includeClosed: true },
            memberships: [],
            valuations: {},
          },
        )
        for (const e of [...r.ranked, ...r.membersOnly]) {
          const row = cards.find((c) => c.card.id === e.cardId)
          if (row)
            expect(
              e.effectiveReturnPct,
              `${e.cardId} at ${m.id}`,
            ).toBeLessThanOrEqual(row.entry?.effectiveReturnPct ?? 0)
        }
      }
  }
})

test('a card closed to applicants comes after the open ones of its kind and says so', () => {
  const cards = coveredCards(ctx, 'car_rental')
  const at = cards.findIndex((c) => c.card.id === 'amex-green')
  const { card, coverage } = cards[at] ?? {}
  expect(card?.applications_closed).toBeDefined()
  expect(
    cards
      .slice(at + 1)
      .some(
        (c) =>
          c.coverage === coverage &&
          !c.card.business &&
          c.card.applications_closed === undefined,
      ),
  ).toBe(false)
  expect(
    rowsOf(pages.car_rental.html).find((r) => r.id === 'amex-green')?.text,
  ).toContain('American Express no longer takes applications for it.')
})

describe('cards saved in this browser', () => {
  let browser: Browser
  beforeAll(async () => {
    browser = await chromium
      .launch()
      .catch(() => chromium.launch({ channel: 'chrome' }))
    return () => browser.close()
  }, 60_000)

  const open = async (cards: string[]) => {
    const page = await browser.newPage()
    const asked: string[] = []
    await page.route('**/*', (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname === pages.car_rental.path)
        return route.fulfill({
          contentType: 'text/html',
          body: pages.car_rental.html,
        })
      asked.push(pathname)
      return route.fulfill({ status: 404, body: '' })
    })
    await page.addInitScript(
      (wallet) => {
        localStorage.setItem('earnrate:wallet', wallet)
      },
      JSON.stringify({ cards: cards.map((id) => ({ id })) }),
    )
    await page.goto(`http://localhost${pages.car_rental.path}`)
    const seen = await page.evaluate<{
      held: string[]
      lists: string[][]
      rest: string
      hidden: number
      wallet: string
    }>(`(() => {
      const ids = (rows) => [...rows].map((r) => r.dataset.card)
      return {
        held: ids(document.querySelectorAll('[data-held]')),
        lists: [...document.querySelectorAll('[data-cover-list]')].map((box) =>
          ids(box.querySelectorAll('li[data-card]')),
        ),
        rest: document.querySelector('[data-rest]').textContent,
        hidden: document.querySelectorAll('details.more-offers li[data-card]').length,
        wallet: localStorage.getItem('earnrate:wallet'),
      }
    })()`)
    await page.close()
    return { ...seen, asked }
  }

  test('are marked and lead their list, and the rest keep their order', async () => {
    const none = await open([])
    const green = await open(['amex-green', 'citi-double-cash'])
    expect(none.held).toEqual([])
    expect(green.held).toEqual(['amex-green'])
    expect(green.lists[0]).toEqual(none.lists[0])
    expect(green.lists[1]).toEqual([
      'amex-green',
      ...(none.lists[1] ?? []).filter((id) => id !== 'amex-green'),
    ])
    expect(green.rest).toBe(String(green.hidden))
  })

  test('stay in the browser: the script only reads them', async () => {
    const { asked, wallet } = await open(['amex-green'])
    expect(asked.filter((p) => p.includes('amex'))).toEqual([])
    expect(wallet).toBe(JSON.stringify({ cards: [{ id: 'amex-green' }] }))
    expect(YOURS_SCRIPT).not.toMatch(
      /fetch|sendBeacon|XMLHttpRequest|setItem|className|classList|\.id\s*=(?!=)/,
    )
  })
})
