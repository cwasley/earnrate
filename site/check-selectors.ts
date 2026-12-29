// Checks the built site (yarn site:build first) in Chromium and WebKit: a
// saved wallet adds no element id or class that names a card the visitor
// holds or marks one as held. Cloudflare's analytics script sends the id and
// class path of the element behind the slowest interaction and the biggest
// layout shift, so those must say nothing about the visitor. Ids every
// visitor gets, like a public page's anchor for each card, are page content.
// It also checks each dropdown on those pages draws the shared arrow.
//
//   yarn site:check-selectors
import { readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { Browser, Page } from 'playwright'
import { loadCatalog } from '../src/data/load.ts'
import { liveCredits } from '../src/engine/credits.ts'
import { localToday } from '../src/engine/periods.ts'
import { encodeReport } from './rate/link.ts'
import { encodeSheet } from './sheet/link.ts'

const DIST = path.join(import.meta.dirname, '..', 'site-dist')
const HELD = ['chase-freedom-flex', 'amex-platinum', 'citi-custom-cash']
// Classes that once marked a held card; that state goes in data-* now.
const STATE = /(^|\s)(kept|ye-held)(\s|$)/
const SAVED = {
  'earnrate:wallet': JSON.stringify({
    valuations: {},
    memberships: ['amazon-prime'],
    cards: HELD.map((id) => ({ id, cap_usage: {}, activated: [] })),
  }),
  'earnrate:spending': JSON.stringify([
    { what: 'Groceries', monthly: 500 },
    { what: 'Everything else', monthly: 900 },
  ]),
}

const catalog = await loadCatalog()
const SENT = encodeSheet(
  catalog,
  JSON.parse(SAVED['earnrate:wallet']) as Parameters<typeof encodeSheet>[1],
  localToday(),
)
// Every credit and free night on the held cards, marked not used.
const ANSWERED = Object.fromEntries(
  HELD.map((id) => {
    const card = catalog.cards.find((c) => c.id === id)
    return [
      id,
      card
        ? [
            ...liveCredits(catalog, card, null, localToday()).map((c) => c.id),
            ...card.free_nights.map((n) => n.id),
          ]
        : [],
    ]
  }),
)

// A report someone shared on the same cards, with credits answered both ways.
const REPORT = encodeReport(catalog, {
  input: {
    cards: [
      { id: 'amex-platinum', picks: {}, used: ['uber-cash'] },
      ...HELD.filter((id) => id !== 'amex-platinum').map((id) => ({
        id,
        picks: {},
      })),
    ],
    memberships: [],
    valuations: {},
  },
  lines: null,
})

let failed = 0
function check(name: string, ok: boolean, detail = '') {
  if (!ok) failed++
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`)
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
}

const server = createServer((req, res) => {
  void (async () => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (url.pathname === '/count') {
      res.writeHead(204).end()
      return
    }
    const base = path.join(DIST, decodeURIComponent(url.pathname))
    for (const file of [base, `${base}.html`, path.join(base, 'index.html')])
      try {
        if (!(await stat(file)).isFile()) continue
        res.writeHead(200, {
          'content-type': TYPES[path.extname(file)] ?? 'text/plain',
        })
        res.end(await readFile(file))
        return
      } catch {
        // the next candidate
      }
    res.writeHead(404).end()
  })()
})
await new Promise<void>((r) => server.listen(0, r))
const BASE = `http://localhost:${String((server.address() as AddressInfo).port)}`

// Each element's id and class, as Cloudflare's selector would read them.
const marks = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('[id], [class]')].map(
      (el) => `id="${el.id}" class="${el.getAttribute('class') ?? ''}"`,
    ),
  )

// Each dropdown's arrow as drawn: app.css's shared select rule puts it 10px
// in from the right edge, past 30px of padding the text stops at.
const ARROW_OK = 'none, 30px, right 10px, svg'
const arrows = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('select')].map((el) => {
      const s = getComputedStyle(el)
      const x = s.backgroundPositionX.replace('calc(100% - 10px)', 'right 10px')
      const svg = s.backgroundImage.startsWith('url("data:image/svg+xml')
      return `${el.getAttribute('aria-label') ?? el.closest('label')?.firstChild?.textContent?.trim() ?? 'select'}: ${s.appearance}, ${s.paddingRight}, ${x}, ${svg ? 'svg' : s.backgroundImage.slice(0, 12)}`
    }),
  )

async function wallet(browser: Browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  })
  await context.addInitScript((saved: Record<string, string>) => {
    if (sessionStorage.getItem('seeded')) return
    for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, v)
    sessionStorage.setItem('seeded', '1')
  }, SAVED)
  return context
}

type Step = {
  name: string
  url: string
  ready: string
  act?: (page: Page) => Promise<void>
}

const STEPS: Step[] = [
  { name: 'My wallet', url: '/#wallet', ready: '.held-row' },
  {
    name: "a held card's Settings and Cheaper cards in its place",
    url: '/#wallet&card=amex-platinum',
    ready: 'fieldset.keep',
    act: async (page) => {
      await page
        .getByRole('button', { name: 'Compare with cheaper cards' })
        .click()
      await page.waitForSelector('.keep-answer')
    },
  },
  {
    name: 'A new card for my wallet, at a card',
    url: '/#wallet&whatif=chase-sapphire-preferred',
    ready: '.new-card .result',
  },
  {
    name: 'At a store from your own cards',
    url: '/#best=groceries',
    ready: '.results .verdict',
  },
  {
    name: 'At a store from every card, with yours marked',
    url: '/#best=groceries',
    ready: '.results',
    act: async (page) => {
      await page.getByText('Every card', { exact: true }).click()
      // The held cards can rank below the rows shown before "Show all".
      await page.getByRole('button', { name: /^Show all \d+ cards$/ }).click()
      await page.waitForSelector('.results [data-yours]')
    },
  },
  {
    name: 'the add flow with held cards in it',
    url: '/#wallet',
    ready: '.held-row',
    act: async (page) => {
      await page.getByRole('button', { name: 'Add a card' }).click()
      await page.waitForSelector('.quick-cards')
    },
  },
  {
    name: 'Best setups at a card',
    url: '/#spending&card=amex-platinum',
    ready: '.result-list',
  },
  { name: 'a card page', url: '/cards/amex-platinum', ready: 'main' },
  {
    name: 'the page of a card not held, with an amount and a credit tapped',
    url: '/cards/amex-gold',
    ready: '[data-worth]',
    act: async (page) => {
      // The question shows only without amounts by category.
      const own = SAVED['earnrate:spending']
      await page.evaluate(() => {
        localStorage.removeItem('earnrate:spending')
      })
      await page.reload()
      await page.locator('.worth-ranges label').nth(1).click()
      await page.locator('[data-worth] details:has(.worth-credits)').click({
        position: { x: 20, y: 20 },
      })
      await page.locator('[data-credit]').first().click()
      await page.waitForSelector('[data-credit][aria-pressed="true"]')
      await page.evaluate((rows) => {
        localStorage.setItem('earnrate:spending', rows)
      }, own)
    },
  },
  {
    name: 'Rate my wallet on the saved wallet, with the share box',
    url: '/rate',
    ready: '.rate-share',
    act: async (page) => {
      await page.waitForFunction(
        () => !document.body.innerText.includes('Working it out'),
      )
    },
  },
  {
    name: 'Rate my wallet after tapping credits, All and None',
    url: '/rate',
    ready: '.credit-tile',
    act: async (page) => {
      const settle = () =>
        page.waitForFunction(
          () => document.querySelector('[aria-busy="true"]') === null,
        )
      // The score's panel shows once every credit is answered; its classes
      // are the same for everyone, and its rank is checked below.
      const classes = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('[class]')]
            .filter((el) => el.closest('.rate-score') === null)
            .map((el) => el.getAttribute('class') ?? ''),
        )
      await settle()
      const before = new Set(await classes())
      await page.locator('.credit-use').first().click()
      await page.locator('.credit-use').nth(1).click()
      await page.waitForSelector('.credit-use[aria-pressed="true"]')
      await page
        .getByRole('button', { name: /^I don't use .* other credits/ })
        .first()
        .click()
      await page.waitForSelector('.credit-use[data-answer="skipped"]')
      await page
        .getByRole('button', { name: /^I use all of/ })
        .first()
        .click()
      const none = page.getByRole('button', { name: /^I use none of/ }).first()
      const group = none.locator(
        'xpath=ancestor::div[@class="credit-picks-card"]',
      )
      await none.click()
      await group
        .locator('.credit-use[aria-pressed="true"]')
        .first()
        .waitFor({ state: 'detached' })
      await settle()
      const added = (await classes()).filter((c) => !before.has(c))
      check(
        'marking credits on Rate my wallet adds no class',
        added.length === 0,
        added.join(' '),
      )
      await page.waitForSelector('.rate-score .score-badge')
      const rank = await page.evaluate(() => {
        const badge = document.querySelector('.rate-score .score-badge')
        const named = [...document.querySelectorAll('[id], [class]')].filter(
          (el) =>
            /\b(10|[1-5])x\b|\br(10|[1-5])\b/.test(
              `${el.id} ${el.getAttribute('class') ?? ''}`,
            ),
        )
        return {
          data: badge?.getAttribute('data-rank') ?? '',
          named: named.length,
        }
      })
      check(
        'the score on Rate my wallet carries its rank only in data-rank',
        /^(10|[1-5])x$/.test(rank.data) && rank.named === 0,
        JSON.stringify(rank),
      )
    },
  },
  {
    name: 'the year-end page',
    url: '/year-end/',
    ready: 'main',
    act: async (page) => {
      const shown = await page.evaluate(() =>
        [...document.querySelectorAll('.ye-mark')].map(
          (m) =>
            (m.closest('[data-held]') !== null) ===
            (getComputedStyle(m).display !== 'none'),
        ),
      )
      check(
        'the year-end page marks your cards, and only those',
        shown.length > 0 && shown.every(Boolean),
      )
    },
  },
  {
    name: 'Which card for each bill after tapping bills, on your cards',
    url: '/bills',
    ready: '.bills-groups',
    act: async (page) => {
      await page.locator('.bills-group > summary').first().click()
      await page.getByRole('button', { name: 'Verizon', exact: true }).click()
      await page.locator('.bills-group > summary').nth(2).click()
      await page.getByRole('button', { name: 'Netflix', exact: true }).click()
      await page.waitForSelector('.bills-list .bills-card')
    },
  },
  {
    name: 'Cards for spending abroad, on your cards in a country',
    url: '/abroad',
    ready: '[data-answer] .row-link',
    act: async (page) => {
      await page.locator('.where label').first().click()
      await page.waitForSelector('[data-answer] h3')
    },
  },
  // Last: tapping saves the answers, which Rate my wallet would then fold.
  {
    name: "a held card's Settings after tapping credits, All and None",
    url: '/#wallet&card=amex-platinum',
    ready: '.editor .credit-picks',
    act: async (page) => {
      // Credits answered on Rate my wallet start folded to one line.
      const line = page.locator('.editor .credit-picks-line')
      if ((await line.count()) > 0) await line.click()
      await page.waitForSelector('.editor .credit-use')
      const classes = async () =>
        (await marks(page)).map((m) => /class="([^"]*)"/.exec(m)?.[1] ?? '')
      const before = new Set(await classes())
      // Earlier steps may have left a tile used, and tapping that one
      // unmarks it, so tap one that isn't.
      const tile = page
        .locator('.editor .credit-tile')
        .filter({ has: page.locator('.credit-use[aria-pressed="false"]') })
        .first()
      const credit = await tile.getAttribute('data-credit')
      await tile.locator('.credit-use').click()
      await page.waitForSelector(
        `.editor .credit-tile[data-credit="${String(credit)}"] .credit-use[aria-pressed="true"]`,
      )
      await page
        .getByRole('button', { name: /^I (use none of|don't use)/ })
        .first()
        .click()
      await page.waitForTimeout(300)
      const added = (await classes()).filter((c) => !before.has(c))
      check(
        "marking credits in a card's Settings adds no class",
        added.length === 0,
        added.join(' '),
      )
    },
  },
  // Last: it answers every credit in the saved wallet, which the badge
  // waits for.
  {
    name: 'My wallet with its rank badge',
    url: '/#wallet',
    ready: '.held-row',
    act: async (page) => {
      await page.evaluate((answered) => {
        const w = JSON.parse(
          localStorage.getItem('earnrate:wallet') ?? '{"cards":[]}',
        ) as { cards: { id: string; skipped_credits?: string[] }[] }
        for (const c of w.cards) c.skipped_credits = answered[c.id] ?? []
        localStorage.setItem('earnrate:wallet', JSON.stringify(w))
      }, ANSWERED)
      await page.reload()
      const badge = await page.waitForSelector('.wallet-rank .score-badge')
      check(
        'the rank badge carries its rank in data-rank only',
        (await badge.getAttribute('class')) === 'score-badge' &&
          /^\d+x$/.test((await badge.getAttribute('data-rank')) ?? ''),
      )
    },
  },
]

const { chromium, webkit } = await import('playwright')
for (const [name, type] of [
  ['chromium', chromium],
  ['webkit', webkit],
] as const) {
  const browser = await type.launch()
  const plain = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage()
  await plain.goto(`${BASE}/#wallet`)
  await plain.getByRole('button', { name: 'Add my cards' }).click()
  await plain.getByRole('button', { name: 'Back', exact: true }).click()
  await plain.getByRole('heading', { name: 'Plans' }).waitFor()

  const saved = await (await wallet(browser)).newPage()
  const dropdowns: string[] = []
  for (const step of STEPS) {
    await plain.goto(`${BASE}${step.url}`)
    await plain.waitForSelector('main')
    const everyone = new Set(await marks(plain))
    await saved.goto(`${BASE}${step.url}`)
    await saved.waitForSelector(step.ready)
    await step.act?.(saved)
    dropdowns.push(...(await arrows(saved)).map((a) => `${step.name}: ${a}`))
    const found = [
      ...new Set(
        (await marks(saved)).filter(
          (m) =>
            STATE.test(/class="([^"]*)"/.exec(m)?.[1] ?? '') ||
            (!everyone.has(m) && HELD.some((id) => m.includes(id))),
        ),
      ),
    ]
    check(`${name}: ${step.name}`, found.length === 0, found.join(' '))
  }

  const misplaced = dropdowns.filter((d) => !d.endsWith(ARROW_OK))
  check(
    `${name}: every dropdown's arrow sits 10px in from its edge, clear of its text (${String(dropdowns.length)})`,
    dropdowns.length > 0 && misplaced.length === 0,
    misplaced.join('; '),
  )

  // Rate my wallet with no saved wallet: cards tapped in, then rated, with
  // the share box showing. Nothing here should name a card in an id or class.
  const named = async () =>
    (await marks(plain)).filter((m) => HELD.some((id) => m.includes(id)))
  await plain.goto(`${BASE}/rate`)
  await plain.waitForSelector('.quick-cards')
  for (const card of ['Chase Freedom Flex', 'Amex Platinum'])
    await plain
      .getByRole('button', { name: new RegExp(card) })
      .first()
      .click()
  check(
    `${name}: Rate my wallet's picker after tapping cards`,
    (await named()).length === 0,
    (await named()).join(' '),
  )
  await plain.getByRole('button', { name: /^Rate them$/ }).click()
  await plain.waitForSelector('.rate-share')
  await plain.waitForFunction(
    () => !document.body.innerText.includes('Working it out'),
  )
  check(
    `${name}: the rated cards and the share box`,
    (await named()).length === 0,
    (await named()).join(' '),
  )
  await plain.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', {
      value: undefined,
      configurable: true,
    })
  })
  const [image] = await Promise.all([
    plain.waitForEvent('download'),
    plain.getByRole('button', { name: 'Save as image' }).click(),
  ])
  check(
    `${name}: Save as image on Rate my wallet, then the page`,
    image.suggestedFilename() === 'earnrate-score.png' &&
      (await named()).length === 0,
    `${image.suggestedFilename()} ${(await named()).join(' ')}`,
  )

  // A cheat sheet someone sent, in an empty profile and beside a saved
  // wallet: its cards come from the link, so no page without one shows
  // them; none may be in an id or class, and storage stays as it was.
  const fresh = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage()
  const storage = (page: Page) =>
    page.evaluate(() =>
      JSON.stringify(
        [localStorage, sessionStorage].map((s) =>
          Array.from({ length: s.length }, (_, i) => {
            const key = s.key(i) ?? ''
            return [key, s.getItem(key)]
          }),
        ),
      ),
    )
  await saved.goto(`${BASE}/#wallet`)
  await saved.waitForSelector('.held-row')
  const before = await storage(saved)
  for (const [who, page] of [
    ['an empty profile', fresh],
    ['a saved wallet', saved],
  ] as const) {
    await page.goto(`${BASE}/sheet#${SENT}`)
    await page.waitForSelector('.sent-sheet .sheet-rows li')
    const found = (await marks(page)).filter((m) =>
      HELD.some((id) => m.includes(id)),
    )
    check(
      `${name}: a sent cheat sheet, with ${who}`,
      found.length === 0,
      found.join(' '),
    )
  }
  check(
    `${name}: opening a sent cheat sheet stores nothing`,
    (await storage(fresh)) === '[[],[]]' && (await storage(saved)) === before,
  )

  // A shared report, read only: its credits are lines, not tiles, and
  // nothing names a card in an id or class or touches storage.
  for (const [who, page] of [
    ['an empty profile', fresh],
    ['a saved wallet', saved],
  ] as const) {
    await page.goto(`${BASE}/rate#${REPORT}`)
    await page.waitForSelector('.rate-credit-lines li')
    await page.waitForFunction(
      () => document.querySelector('[aria-busy="true"]') === null,
    )
    const found = (await marks(page)).filter((m) =>
      HELD.some((id) => m.includes(id)),
    )
    check(
      `${name}: a shared report, with ${who}`,
      found.length === 0 && (await page.locator('.credit-use').count()) === 0,
      found.join(' '),
    )
  }
  check(
    `${name}: opening a shared report stores nothing`,
    (await storage(fresh)) === '[[],[]]' && (await storage(saved)) === before,
  )
  await browser.close()
}
server.close()
console.log(failed === 0 ? 'All checks passed.' : `${String(failed)} failed.`)
process.exit(failed === 0 ? 0 : 1)
