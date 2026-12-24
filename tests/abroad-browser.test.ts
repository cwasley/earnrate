import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import { build } from 'vite'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { abroadPage } from '../scripts/pages/abroad.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { loadCatalog } from '../src/data/load.ts'
import { localToday } from '../src/engine/periods.ts'
import { ROOT } from './helpers.ts'

// /abroad with and without a saved wallet, in a real browser on the built
// site.

const WALLET = JSON.stringify({
  valuations: {},
  memberships: [],
  cards: ['amex-gold', 'chase-sapphire-preferred'].map((id) => ({
    id,
    cap_usage: {},
    activated: [],
  })),
})
const TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
}

let browser: Browser
let base: string
let page: Page
let asked: string[]

beforeAll(async () => {
  const dist = await mkdtemp(path.join(tmpdir(), 'earnrate-abroad-'))
  await build({
    root: path.join(ROOT, 'site'),
    configFile: path.join(ROOT, 'site', 'vite.config.ts'),
    logLevel: 'error',
    build: { outDir: dist, emptyOutDir: true },
  })
  const { html } = abroadPage(
    pageContext(await loadCatalog(), {
      today: localToday(),
      dataVersion: 'test',
    }),
    () => localToday(),
  )
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    if (pathname === '/abroad' || pathname.startsWith('/cards/')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(pathname === '/abroad' ? html : '<!doctype html><title>A card')
      return
    }
    readFile(path.join(dist, pathname.slice(1))).then(
      (body) => {
        res.writeHead(200, {
          'content-type': TYPES[path.extname(pathname)] ?? 'text/plain',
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

async function open(wallet: string | null, javaScriptEnabled = true) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    javaScriptEnabled,
  })
  if (wallet !== null)
    await context.addInitScript((w: string) => {
      localStorage.setItem('earnrate:wallet', w)
    }, wallet)
  page = await context.newPage()
  asked = []
  page.on('request', (r) => asked.push(new URL(r.url()).pathname))
  await page.goto(`${base}/abroad`, { waitUntil: 'networkidle' })
}

const best = () => page.locator('[data-answer] h3').first().textContent()
const stored = () => page.evaluate(() => JSON.stringify(localStorage))

test('with no saved cards, or scripts off, the page is as it was', async () => {
  await open(null)
  expect(await page.getByText('Where to?').isVisible()).toBe(false)
  expect(asked).not.toContain('/abroad-cards.js')
  await page.context().close()
  await open(null, false)
  expect(await page.getByText('Where to?').isVisible()).toBe(false)
  expect(await page.locator('ol.cards').first().isVisible()).toBe(true)
})

test('a tapped country changes the answer, and nothing is sent, saved or put in the address', async () => {
  await open(WALLET)
  expect(await best()).toBe('Your best card abroad')
  asked.length = 0
  const before = await stored()
  await page.locator('.where label', { hasText: 'Japan' }).click()
  expect(await best()).toBe('Your best card in Japan')
  expect(await page.getByRole('status').textContent()).toContain('in Japan: ')
  await page.locator('.where select').selectOption('FR')
  expect(await best()).toBe('Your best card in France')
  expect(await page.locator('.where input:checked').count()).toBe(0)
  await page.locator('.where label', { hasText: 'Italy' }).click()
  expect(await best()).toBe('Your best card in Italy')
  expect(await page.locator('.where select').inputValue()).toBe('')
  expect(asked).toEqual([])
  expect(await stored()).toBe(before)
  expect(page.url()).toBe(`${base}/abroad`)
})

test('works from the keyboard', async () => {
  await open(WALLET)
  await page.locator('.where input').first().focus()
  await page.keyboard.press('Space')
  expect(await best()).toBe('Your best card in Japan')
  await page.keyboard.press('ArrowRight')
  expect(await best()).toBe('Your best card in Mexico')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  expect(await page.locator('[data-answer] .row-link:focus').count()).toBe(1)
})

test('Back from a card keeps the country', async () => {
  await open(WALLET)
  await page.locator('.where label', { hasText: 'Mexico' }).click()
  await page.locator('[data-answer] .row-link').first().click()
  await page.waitForURL('**/cards/*')
  await page.goBack({ waitUntil: 'networkidle' })
  expect(await best()).toBe('Your best card in Mexico')
})

test('a wallet emptied or saved in another tab is followed', async () => {
  await open(null)
  const other = await page.context().newPage()
  await other.goto(`${base}/cards/amex-gold`)
  await other.evaluate((w) => {
    localStorage.setItem('earnrate:wallet', w)
  }, WALLET)
  await page.locator('[data-answer] .row-link').first().waitFor()
  await other.evaluate(() => {
    localStorage.removeItem('earnrate:wallet')
  })
  await page.getByText('Where to?').waitFor({ state: 'hidden' })
  expect(
    await page.getByText('ranked by what each earns abroad').isVisible(),
  ).toBe(true)
})
