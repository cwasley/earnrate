import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import { build } from 'vite'
import { afterEach, beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { FEE_CHECK_TITLE } from '../src/engine/fee-check.ts'
import { cardWorthBasis, cardWorthView } from '../src/engine/offer-worth.ts'
import { WORTH_CREDITS, WORTH_TITLE } from '../src/engine/offer-worth-text.ts'
import { localToday } from '../src/engine/periods.ts'
import { spendingAmounts } from '../src/engine/spending-range.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { cardWorthSection } from '../scripts/pages/worth.ts'
import { PAST_TYPICAL } from '../site/app/spending-rows.ts'
import { worthTilesHtml } from '../site/cards/worth-html.ts'
import { ROOT } from './helpers.ts'

// "Is this card worth it for you?" in a real browser, on the built site.

const catalog = await loadCatalog()
const WALLET = 'earnrate:wallet'
const RANGE = 'earnrate:spending-range'
const SPENDING = 'earnrate:spending'
const OWN = JSON.stringify([
  { what: 'Groceries', monthly: 640 },
  { what: 'Everything else', monthly: 311 },
])
const wallet = (...ids: string[]) =>
  JSON.stringify({
    valuations: {},
    memberships: [],
    cards: ids.map((id) => ({ id, cap_usage: {}, activated: [] })),
  })

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
}

let browser: Browser
let base: string
let page: Page

beforeAll(async () => {
  const dist = await mkdtemp(path.join(tmpdir(), 'earnrate-worth-'))
  await build({
    root: path.join(ROOT, 'site'),
    configFile: path.join(ROOT, 'site', 'vite.config.ts'),
    logLevel: 'error',
    build: { outDir: dist, emptyOutDir: true },
  })
  await build({
    configFile: path.join(ROOT, 'site', 'cards.config.ts'),
    logLevel: 'error',
    build: { outDir: dist },
  })
  const ctx = pageContext(catalog, { today: localToday(), dataVersion: 'test' })
  const css = await readFile(path.join(ROOT, 'site/public/pages.css'), 'utf8')
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    const card = catalog.cards.find((c) => pathname === `/cards/${c.id}`)
    if (card) {
      const room = '<div style="height: 1200px"></div>'
      res.writeHead(200, { 'content-type': TYPES['.html'] ?? '' })
      res.end(
        `<!doctype html><html lang="en"><style>${css}</style><main>${room}${cardWorthSection(ctx, card)}${room}</main></html>`,
      )
      return
    }
    const name =
      pathname === '/'
        ? 'index.html'
        : pathname.slice(1).replace(/^rate$/, 'rate.html')
    readFile(path.join(dist, name)).then(
      (body) => {
        res.writeHead(200, {
          'content-type': TYPES[path.extname(name)] ?? 'text/plain',
        })
        res.end(body)
      },
      () => res.writeHead(404).end(),
    )
  })
  await new Promise<void>((done) => server.listen(0, done))
  base = `http://localhost:${String((server.address() as AddressInfo).port)}`
  // CI's test job has no Playwright browser, so this starts the runner's
  // Chrome.
  browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: 'chrome' }))
  return async () => {
    await browser.close()
    server.close()
    await rm(dist, { recursive: true, force: true })
  }
}, 120_000)

afterEach(() => page.context().close())

async function open(
  at: string,
  saved: Record<string, string>,
  width = 390,
): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  await context.addInitScript((entries: Record<string, string>) => {
    if (sessionStorage.getItem('seeded')) return
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v)
    sessionStorage.setItem('seeded', '1')
  }, saved)
  page = await context.newPage()
  await page.goto(base + at)
  return page
}

const focused = () => page.evaluate('document.activeElement.textContent')

describe('Next card', () => {
  test.each([390, 768, 1100, 1440])(
    'the answer takes the room its placeholder held, %i px wide',
    async (width) => {
      await open('/#spending', { [RANGE]: '"1000-to-2000"' }, width)
      await page.locator('.new-card [data-whatif]').first().waitFor()
      const shift = await page.evaluate(
        `new Promise((done) => {
          let total = 0
          new PerformanceObserver((list) => {
            for (const e of list.getEntries()) total += e.value
          }).observe({ type: 'layout-shift', buffered: true })
          setTimeout(() => done(total), 500)
        })`,
      )
      expect(shift).toBeLessThan(0.02)
    },
  )

  test('Cancel under "Replace your amounts?" goes back to the amount tapped', async () => {
    await open('/#spending', { [SPENDING]: OWN })
    await page.locator('.spend-edit > summary').click()
    await page.getByRole('button', { name: '$500 to $1,000' }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect(await focused()).toBe('$500 to $1,000')
    expect(await page.evaluate(`localStorage.getItem('${SPENDING}')`)).toBe(OWN)
  })

  test.each([320, 390])(
    "a row's amount sits beside the card's name, over its pills, at %i px",
    async (width) => {
      await open('/#spending', { [RANGE]: '"1000-to-2000"' }, width)
      const row = page.locator('.new-card .result-top.result-toggle').first()
      await row.waitFor()
      const box = async (part: string) => {
        const found = await row.locator(part).boundingBox()
        if (!found) throw new Error(`no ${part}`)
        return { ...found, bottom: found.y + found.height }
      }
      const [name, amount, pills] = [
        await box('.result-name'),
        await box('.rate'),
        await box('.card-pills'),
      ]
      expect(amount.y).toBeLessThan(name.bottom)
      expect(amount.x).toBeGreaterThanOrEqual(name.x + name.width)
      expect(pills.y).toBeGreaterThanOrEqual(
        Math.max(name.bottom, amount.bottom),
      )
    },
  )

  test.each([
    ['sams-club-mastercard', "With a Sam's Club membership ($60 a year)", null],
    [
      'citi-costco-anywhere-visa',
      'With a Costco membership ($65 a year)',
      null,
    ],
    ['amazon-store-card', '', 'Annual fee not on file'],
  ])(
    'Every year, asked about %s, says what it needs and an unknown fee without a tap',
    async (id, needs, fee) => {
      await open(`/#wallet&whatif=${id}`, {
        [WALLET]: wallet('chase-freedom-unlimited'),
      })
      await page
        .locator('.whatif-view label', { hasText: 'Every year' })
        .click()
      const row = page.locator(`[data-whatif="${id}"]`)
      const toggle = row.locator('.result-toggle')
      await toggle.waitFor()
      if ((await toggle.getAttribute('aria-expanded')) === 'true')
        await toggle.click()
      expect(await page.locator('.new-card').innerText()).toContain(needs)
      const line = row.locator('.result-facts > .muted')
      expect(await line.allInnerTexts()).toEqual(fee === null ? [] : [fee])
      if (fee !== null)
        expect(await page.locator('.new-card').innerText()).toContain(
          "wouldn't add anything:",
        )
    },
  )
})

describe('adding cards', () => {
  test('Bank of America reads BofA, and in full to a screen reader', async () => {
    await open('/#wallet', { [WALLET]: wallet('amex-gold') })
    await page.getByRole('button', { name: 'Add a card' }).first().click()
    const full = 'Bank of America Customized Cash Rewards'
    const tile = page.getByRole('button', { name: full, exact: true })
    expect(await tile.locator('.quick-name > [aria-hidden]').innerText()).toBe(
      'BofA Customized Cash Rewards',
    )
    for (const typed of ['bank of america', 'boa', 'bofa']) {
      await page.locator('#card-search').fill(typed)
      await page
        .locator('.found')
        .getByRole('link', { name: full, exact: true })
        .waitFor()
    }
  })

  test("the search gives a card's bank or brand only where its name doesn't", async () => {
    await open('/#wallet', { [WALLET]: wallet('amex-gold') })
    await page.getByRole('button', { name: 'Add a card' }).first().click()
    for (const [typed, id, label] of [
      ['sapphire preferred', 'chase-sapphire-preferred', null],
      ['costco', 'citi-costco-anywhere-visa', null],
      ['prime visa', 'chase-prime-visa', '· Amazon'],
    ] as const) {
      await page.locator('#card-search').fill(typed)
      const row = page
        .locator('.found li')
        .filter({ has: page.locator(`a[href="/cards/${id}"]`) })
      await row.waitFor()
      const shown = await row.locator('.found-name .muted').allInnerTexts()
      expect(
        shown.map((t) => t.trim()),
        id,
      ).toEqual(label === null ? [] : [label])
    }
  })
})

describe('/rate#fee= for a card not held', () => {
  test('a credit ticked by keyboard keeps the focus, on the tiles a card page draws', async () => {
    const id = 'amex-platinum'
    await open(`/rate#fee=${id}`, {
      [WALLET]: wallet('capital-one-quicksilver'),
    })
    await page.locator('.worth summary', { hasText: WORTH_CREDITS }).click()
    const tiles = page.locator('.worth-credits')
    const basis = cardWorthBasis(
      catalog,
      WalletSchema.parse(JSON.parse(wallet('capital-one-quicksilver'))),
      id,
      localToday(),
      spendingAmounts(catalog, {}),
    )
    if (basis === null) throw new Error(id)
    const drawn = (picked: string[]) =>
      page.evaluate(
        `(() => {
          const ul = document.createElement('ul')
          ul.innerHTML = ${JSON.stringify(worthTilesHtml(cardWorthView(basis, picked)))}
          return ul.innerHTML
        })()`,
      )
    expect(await tiles.innerHTML()).toBe(await drawn([]))
    const second = tiles.locator('[data-credit]').nth(1)
    const credit = (await second.getAttribute('data-credit')) ?? ''
    await second.focus()
    await page.keyboard.press('Space')
    await page
      .locator(`[data-credit="${credit}"][aria-pressed="true"]`)
      .waitFor()
    expect(await page.evaluate('document.activeElement.dataset.credit')).toBe(
      credit,
    )
    expect(await tiles.innerHTML()).toBe(await drawn([credit]))
  })
})

describe('a card page', () => {
  test.each([
    ["someone who doesn't hold the card", WORTH_TITLE, []],
    ['a holder', FEE_CHECK_TITLE, ['amex-platinum']],
  ])('#annual-fee opens on the section, for %s', async (_who, title, held) => {
    await open('/cards/amex-platinum#annual-fee', {
      [WALLET]: wallet(...held),
    })
    const heading = page.getByRole('heading', { name: title })
    await expect
      .poll(async () => Math.round((await heading.boundingBox())?.y ?? NaN))
      .toBe(0)
  })

  test("someone's own amounts take the question's place, and point to Your cards", async () => {
    const asks = () => page.locator('[data-worth-spend]').isVisible()
    const points = () => page.getByText('Your cards uses the amounts you set.')
    await open('/cards/amex-platinum', {
      [SPENDING]: OWN,
      [RANGE]: '"under-500"',
    })
    expect(await asks()).toBe(false)
    expect(await points().isVisible()).toBe(true)
    expect(await points().getByRole('link').getAttribute('href')).toBe(
      '/rate#fee=amex-platinum',
    )
    expect(await page.locator('.worth-assumes:visible').count()).toBe(1)
    for (const typical of [...PAST_TYPICAL.map((r) => r.toReversed()), null]) {
      await page.context().close()
      await open(
        '/cards/amex-platinum',
        typical === null ? {} : { [SPENDING]: JSON.stringify(typical) },
      )
      expect(await asks()).toBe(true)
      expect(await points().isVisible()).toBe(false)
    }
  })

  test('an amount or a credit tapped is announced once, as the title and amount on screen', async () => {
    await open('/cards/amex-platinum', {})
    const status = page.locator('.worth [role="status"]')
    expect(
      await page.locator('.worth [aria-live], .worth [role="status"]').count(),
    ).toBe(1)
    expect(await status.textContent()).toBe('')
    const shown = async () =>
      (
        await page
          .locator('.worth-title:visible, .worth-amount:visible')
          .allTextContents()
      ).join('. ')
    const typical = await shown()
    await page.getByText('Over $4,000', { exact: true }).click()
    const tapped = await shown()
    expect(tapped).not.toBe(typical)
    expect(await status.textContent()).toBe(tapped)
    await page.locator('.worth summary', { hasText: WORTH_CREDITS }).click()
    expect(await status.textContent()).toBe(tapped)
    await page.locator('[data-credit]').first().click()
    const ticked = await shown()
    expect(ticked).not.toBe(tapped)
    expect(await status.textContent()).toBe(ticked)
  })

  test.each([
    ['nothing marked', {}, {}, '$116 short'],
    [
      'two used, two not',
      {
        enrolled: ['uber-cash', 'dining'],
        skipped_credits: ['resy', 'dunkin'],
      },
      {},
      null,
    ],
    ['an amount tapped', {}, { [RANGE]: '"over-4000"' }, null],
    [
      'a free night at $600',
      {
        id: 'amex-hilton-honors-aspire',
        enrolled: ['anniversary-night'],
        night_values: { 'anniversary-night': 600 },
      },
      {},
      '$116 ahead',
    ],
  ])(
    'a holder reads what /rate says there: %s',
    async (_name, held, more, result) => {
      const { id } = { id: 'amex-gold', ...held }
      const at = {
        [WALLET]: JSON.stringify({
          valuations: {},
          memberships: [],
          cards: [{ id, cap_usage: {}, activated: [], ...held }],
        }),
        ...more,
      }
      const said = async (where: string) => {
        await open(where, at)
        const top = page.locator('.fee-check').filter({ visible: true })
        await top.locator('.fee-result').filter({ visible: true }).waitFor()
        const read = (part: string) =>
          top.locator(part).filter({ visible: true }).allInnerTexts()
        const all = [
          await read('.fee-headline'),
          await read('.fee-result'),
          (await read('.fee-legend li p')).map((t) => t.trim()),
        ]
        await page.context().close()
        return all
      }
      const onPage = await said(`/cards/${id}`)
      expect(onPage).toEqual(await said('/rate'))
      if (result !== null) expect(onPage[1]?.[0]).toContain(result)
    },
  )

  test("a holder gets a link to /rate, not figures or a gap, when the page's script doesn't load", async () => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 900 },
    })
    page = await context.newPage()
    await page.route('**/card-credits.js', (route) => route.abort())
    await page.goto(base)
    await page.evaluate(
      `localStorage.setItem('${WALLET}', ${JSON.stringify(wallet('amex-gold'))})`,
    )
    await page.goto(`${base}/cards/amex-gold`)
    const section = page.locator('[data-held-fee]')
    const link = section.getByRole('link').filter({ visible: true })
    await link.waitFor()
    expect(await link.allInnerTexts()).toEqual(['See it with your cards'])
    expect(await link.getAttribute('href')).toBe('/rate#fee=amex-gold')
    expect((await section.boundingBox())?.height).toBeLessThan(80)
    expect(
      await page.locator('.fee-result').filter({ visible: true }).count(),
    ).toBe(0)
  })

  test.each([
    ['amounts', { [SPENDING]: OWN }, 'See it with your amounts'],
    [
      'point value',
      {
        [WALLET]: JSON.stringify({
          valuations: { MR: 1.3 },
          cards: [{ id: 'amex-gold' }],
        }),
      },
      'See it with your point values',
    ],
  ])(
    "a holder's own %s lead to /rate, and typical figures aren't shown",
    async (_name, more, link) => {
      await open('/cards/amex-gold', { [WALLET]: wallet('amex-gold'), ...more })
      expect(
        await page
          .getByRole('link', { name: link, exact: true })
          .getAttribute('href'),
      ).toBe('/rate#fee=amex-gold')
      expect(
        await page.locator('.fee-check').filter({ visible: true }).count(),
      ).toBe(0)
    },
  )
})
