import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, chromium, type Locator, type Page } from 'playwright'
import { build } from 'vite'
import { afterEach, beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { localToday } from '../src/engine/periods.ts'
import { shortCardName } from '../src/engine/text.ts'
import { encodeWhoPays } from '../src/engine/who-pays-link.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { encodeReport } from '../site/rate/link.ts'
import { encodeSheet } from '../site/sheet/link.ts'
import { ROOT } from './helpers.ts'
import { AMEX_CSV } from './statement-fixtures.ts'

// Every card shown on the site has a way to its page, on the built site.

const catalog = await loadCatalog()
const HELD = [
  'chase-freedom-flex',
  'amex-platinum',
  'citi-custom-cash',
  'capital-one-quicksilver',
  'amex-gold',
]
const wallet = {
  valuations: {},
  memberships: ['amazon-prime'],
  past_cards: [{ id: 'chase-sapphire-preferred' }],
  cards: HELD.map((id) => ({ id, cap_usage: {}, activated: [] })),
}
const SAVED = { 'earnrate:wallet': JSON.stringify(wallet) }
const BILLS = {
  'earnrate:bills': JSON.stringify([
    { key: 'netflix', monthly: 55 },
    { key: 'verizon', monthly: null },
    { key: 'category:rent', monthly: null },
  ]),
}
const NAMES = Object.fromEntries(
  catalog.cards.flatMap((c) =>
    [c.name, shortCardName(c.name), c.short_name ?? c.name].map((n) => [
      n,
      c.id,
    ]),
  ),
)

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
}

let browser: Browser
let base: string
let page: Page

beforeAll(async () => {
  const dist = await mkdtemp(path.join(tmpdir(), 'earnrate-links-'))
  for (const config of ['vite', 'statement', 'who-pays'])
    await build({
      root: path.join(ROOT, 'site'),
      configFile: path.join(ROOT, 'site', `${config}.config.ts`),
      logLevel: 'error',
      build: { outDir: dist, emptyOutDir: config === 'vite' },
    })
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    if (pathname.startsWith('/cards/')) {
      res.writeHead(200, { 'content-type': TYPES['.html'] ?? '' })
      res.end('<!doctype html><title>A card</title>')
      return
    }
    const name =
      pathname === '/'
        ? 'index.html'
        : path.extname(pathname) === ''
          ? `${pathname.slice(1)}.html`
          : pathname.slice(1)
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

async function open(at: string, saved: Record<string, string> = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
  })
  await context.addInitScript((entries: Record<string, string>) => {
    if (sessionStorage.getItem('seeded')) return
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v)
    sessionStorage.setItem('seeded', '1')
  }, saved)
  page = await context.newPage()
  await page.goto(base + at)
}

const idOf = async (link: Locator) =>
  ((await link.getAttribute('href')) ?? '').slice('/cards/'.length)

// Opens every row that opens in place, one at a time, and gives the cards
// each one linked. A row that links none is named in place of an id.
async function openRows(
  selector = '.app :is(.result-toggle, .held-row)',
): Promise<string[]> {
  const rows = page.locator(selector)
  const ids: string[] = []
  for (let i = 0; i < (await rows.count()); i++) {
    const row = rows.nth(i)
    if ((await row.getAttribute('aria-expanded')) === 'false') await row.click()
    const links = await row
      .locator('xpath=ancestor::li[1]')
      .locator('a[href^="/cards/"]')
      .all()
    ids.push(
      ...(links.length > 0
        ? await Promise.all(links.map(idOf))
        : [`no link in: ${await row.innerText()}`]),
    )
  }
  return ids
}

// The cards shown with no way to their page, links and buttons nested in one
// another, links with more than a card's id, and drawn cards whose tap area
// isn't theirs or is under 44px high. `opened`: cards linked inside a row.
// A button or label that picks a card isn't a card shown.
async function problems(opened: string[] = []): Promise<string[]> {
  await page.evaluate(
    `document.querySelectorAll('details').forEach((d) => { d.open = true })`,
  )
  // /who-pays fills its fold once it's open.
  await page.waitForTimeout(300)
  const found = await page.evaluate<string[]>(
    `((names, opened) => {
      const out = opened.filter((id) => id.startsWith('no link'))
      const seen = (el) => el.checkVisibility({ visibilityProperty: true })
      const links = [...document.querySelectorAll('a[href^="/cards/"]')].filter(seen)
      // A page's own section ("#recent-changes") is no more than the id.
      const idOf = (a) => a.getAttribute('href').slice('/cards/'.length).replace(/#[a-z-]+$/, '')
      const linked = new Set([
        ...opened,
        ...links.map(idOf),
      ])
      const known = new Set(Object.values(names))
      const root = document.querySelector('.app') ?? document.querySelector('main')
      for (const a of links)
        if (root.contains(a) && idOf(a) !== '' && !known.has(idOf(a)))
          out.push('more than an id: ' + a.getAttribute('href'))
      const words = new RegExp(
        '(' +
          Object.keys(names)
            .sort((a, b) => b.length - a.length)
            .map((n) => n.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&'))
            .join('|') +
          ')(?!\\\\w)',
        'g',
      )
      let shown = 0
      const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (texts.nextNode()) {
        const el = texts.currentNode.parentElement
        if (!seen(el) || el.closest('script, style, select, label, legend, button:not([aria-expanded])'))
          continue
        for (const [name] of texts.currentNode.data.matchAll(words)) {
          shown++
          if (!linked.has(names[name])) out.push('no way to its page: ' + name + ', in: ' + texts.currentNode.data)
        }
      }
      if (shown === 0) out.push('no card shown')
      for (const el of root.querySelectorAll('a a, a button, button a, label a'))
        out.push('nested: ' + el.outerHTML.slice(0, 100))
      for (const art of root.querySelectorAll('.card-art')) {
        if (!seen(art) || art.closest('button, label, .art-pair')) continue
        art.scrollIntoView({ block: 'center', behavior: 'instant' })
        const box = art.getBoundingClientRect()
        const at = (dy) =>
          document
            .elementFromPoint(box.x + box.width / 2, box.y + box.height / 2 + dy)
            ?.closest('a')
        const link = at(0)
        let high = 1
        if (link) {
          for (let up = 1; up < 60 && at(-up) === link; up++) high++
          for (let down = 1; down < 60 && at(down) === link; down++) high++
        }
        if (!link?.getAttribute('href').startsWith('/cards/'))
          out.push('art not tappable: ' + art.parentElement.textContent)
        // A pixel each way for a row that starts between pixels.
        else if (high < 42) out.push(high + 'px high: ' + link.textContent)
      }
      return out
    })(${JSON.stringify(NAMES)}, ${JSON.stringify(opened)})`,
  )
  return [...new Set(found)]
}

const linkTo = (id: string) => page.locator(`a[href="/cards/${id}"]:visible`)

async function allInNewTabs(moreThan: number) {
  const links = page.locator('a[href^="/cards/"]:not([href="/cards/"])')
  expect(await links.count()).toBeGreaterThan(moreThan)
  for (const a of await links.all()) {
    expect(await a.getAttribute('target')).toBe('_blank')
    expect(await a.getAttribute('rel')).toBe('noopener noreferrer')
  }
}

describe('no card is shown without a way to its page', () => {
  test('At a store, before a search', async () => {
    await open('/')
    await page.locator('.example-list a').first().waitFor()
    expect(await problems()).toEqual([])
  })

  test.each(['Dining $80', 'Costco', 'Amazon', 'Whole Foods'])(
    'At a store, %s, Your cards then Every card',
    async (asked) => {
      await open(`/#best=${encodeURIComponent(asked)}`, SAVED)
      await page.locator('.app .answer').waitFor()
      const more = page.locator('.result-list button.more')
      if ((await more.count()) > 0) await more.first().click()
      expect(await problems()).toEqual([])
      await page.locator('.scope label', { hasText: 'Every card' }).click()
      await page
        .locator('.result-list [data-held], .result-list a')
        .first()
        .waitFor()
      const all = page.getByRole('button', { name: /^Show all \d+ cards$/ })
      if ((await all.count()) > 0) await all.first().click()
      expect(await problems()).toEqual([])
    },
  )

  test('Next card, First two years then Every year', async () => {
    await open('/#spending', SAVED)
    await page.locator('.new-card [data-whatif]').first().waitFor()
    expect(await problems(await openRows())).toEqual([])
    await page.locator('.whatif-view label', { hasText: 'Every year' }).click()
    expect(await problems(await openRows())).toEqual([])
  })

  test('Best cards from scratch', async () => {
    await open('/#spending')
    await page
      .locator('.find-mode label', { hasText: 'Best cards from scratch' })
      .click()
    await page.locator('[data-single]').first().waitFor()
    expect(await problems(await openRows())).toEqual([])
  })

  test("My wallet, in each card's Settings too", async () => {
    await open('/#wallet', SAVED)
    await page.locator('.held-row').first().waitFor()
    await page.locator('.sheet button.more').click()
    await page.locator('.todo-more').click()
    const opened = await openRows()
    expect(opened).toEqual(expect.arrayContaining(HELD))
    expect(await problems(opened)).toEqual([])
  })

  test("the cheaper cards in a card's place", async () => {
    await open('/#wallet', {
      'earnrate:wallet': JSON.stringify({
        ...wallet,
        past_cards: [],
        cards: wallet.cards.filter((c) => c.id === 'amex-gold'),
      }),
    })
    await page.locator('.held-row').click()
    await page.locator('[data-keep] button').click()
    await page.locator('.keep-list li').first().waitFor()
    const opened = await openRows('.keep-list .result-toggle')
    expect(opened.length).toBeGreaterThan(1)
    expect(await problems(opened)).toEqual([])
  })

  test('a link that asks to add a card', async () => {
    await open('/#wallet&add=chase-sapphire-reserve', SAVED)
    await page.locator('.add-ask').waitFor()
    expect(await problems(await openRows())).toEqual([])
  })

  test.each([
    ['your cards', { ...SAVED, ...BILLS }],
    ['every card', BILLS],
  ])('Bills, from %s', async (_whose, saved) => {
    await open('/bills', saved)
    await page.locator('.bills-card').first().waitFor()
    expect(await problems()).toEqual([])
  })

  test('/rate, your own cards and a report someone shared', async () => {
    const drawn = () =>
      page.locator('.rate-gaps .card-tap').first().waitFor({ timeout: 40_000 })
    await open('/rate', SAVED)
    await drawn()
    expect(await problems()).toEqual([])
    await page.context().close()
    const shared = encodeReport(catalog, {
      input: {
        cards: HELD.map((id) => ({ id, picks: {} })),
        memberships: [],
        valuations: {},
      },
      lines: null,
    })
    await open(`/rate#${shared}`)
    await drawn()
    expect(await problems()).toEqual([])
  }, 90_000)

  test('a cheat sheet someone sent', async () => {
    const sent = encodeSheet(catalog, WalletSchema.parse(wallet), localToday())
    await open(`/sheet#${sent}`)
    await page.locator('.sheet-rows li').first().waitFor()
    expect(await problems()).toEqual([])
  })

  test('a statement, in a new tab, since leaving can lose the file', async () => {
    await open('/statement', SAVED)
    await page.locator('input[type=file]').setInputFiles([
      {
        name: 'activity.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(AMEX_CSV),
      },
    ])
    await page.locator('fieldset.which input').first().fill('gold')
    await linkTo('amex-gold').first().waitFor()
    await allInNewTabs(0)
    await page.locator('fieldset.which input').first().fill('')
    await page
      .locator('fieldset.which')
      .getByRole('button', { name: 'Amex Gold', exact: true })
      .click()
    await page.locator('#best-title').waitFor()
    expect(await problems()).toEqual([])
    await allInNewTabs(1)
  })

  test('Who pays?, in a new tab, since leaving clears the bill and both lists', async () => {
    const link = encodeWhoPays(catalog, ['capital-one-savor'])
    if (!link.ok) throw new Error(link.reason)
    await open(`/who-pays#${link.fragment}`)
    await page.getByRole('button', { name: 'Dining', exact: true }).click()
    await page.locator('.every summary').first().click()
    expect(await problems()).toEqual([])
    await allInNewTabs(3)
  })
})

describe('a card in a list', () => {
  const store = async () => {
    await open('/#best=Dining+%2480', SAVED)
    await page.locator('.result-list a').first().waitFor()
  }

  test("is reached by keyboard, named as the card, and leaves the row's Why alone", async () => {
    await store()
    const why = page.locator('.result summary').first()
    await why.click()
    expect(await page.locator('.result details[open]').count()).toBe(1)
    expect(new URL(page.url()).pathname).toBe('/')
    await page.locator('.result-list button, .result-list a').first().focus()
    for (let i = 0; i < 20; i++) {
      if (
        (await page.evaluate('document.activeElement.textContent')) ===
        'Amex Gold'
      )
        break
      await page.keyboard.press('Tab')
    }
    await page.keyboard.press('Enter')
    await page.waitForURL(`${base}/cards/amex-gold`)
  })

  test('Back from its page brings back the search, the amount and the wallet', async () => {
    await store()
    const verdict = await page.locator('.verdict').textContent()
    await page.locator('.result-list a').first().click()
    await page.waitForURL(`${base}/cards/*`)
    await page.goBack()
    await expect
      .poll(() => page.locator('.verdict').textContent())
      .toBe(verdict)
    expect(await page.locator('#best-for').inputValue()).toBe('Dining $80')
    expect(await page.evaluate(`localStorage.getItem('earnrate:wallet')`)).toBe(
      SAVED['earnrate:wallet'],
    )
  })

  test('Back to /rate brings back an amount typed there', async () => {
    await open('/rate', SAVED)
    await page.locator('.spend-edit > summary').click()
    await page.locator('.spend input').first().fill('777')
    await linkTo('amex-gold').first().click()
    await page.waitForURL(`${base}/cards/amex-gold`)
    await page.goBack()
    await expect
      .poll(() => page.locator('.spend input').first().inputValue())
      .toBe('777')
  })
})
