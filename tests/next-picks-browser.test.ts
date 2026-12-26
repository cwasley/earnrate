import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import { build } from 'vite'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

// Next quarter's picks in a real browser on Los Angeles time, on the built
// site, with the clock set.

const ID = 'usbank-cash-plus'
const KEY = 'earnrate:wallet'
const Q1 = {
  period: '2027-Q1',
  picks: {
    'five-percent': ['cell-phone', 'gyms-fitness'],
    'two-percent': ['grocery-stores'],
  },
}
const NEW = {
  'five-percent': ['home-utilities', 'tv-internet-streaming'],
  'two-percent': ['restaurants'],
}
const saved = (next?: object) =>
  JSON.stringify({
    valuations: {},
    memberships: [],
    cards: [
      {
        id: ID,
        chosen: Q1,
        cap_usage: {},
        activated: [],
        ...(next ? { next_chosen: next } : {}),
      },
    ],
  })
const AHEAD = { period: '2027-Q2', picks: NEW }

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
}
let browser: Browser
let base: string
let page: Page

beforeAll(async () => {
  const dist = await mkdtemp(path.join(tmpdir(), 'earnrate-picks-'))
  await build({
    root: path.join(ROOT, 'site'),
    configFile: path.join(ROOT, 'site', 'vite.config.ts'),
    logLevel: 'error',
    build: { outDir: dist, emptyOutDir: true },
  })
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost')
    const name = pathname === '/' ? 'index.html' : pathname.slice(1)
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

async function open(at: string, wallet: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 900 },
    timezoneId: 'America/Los_Angeles',
  })
  await context.addInitScript(
    ([key, value]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
    },
    [KEY, wallet] as const,
  )
  page = await context.newPage()
  await page.clock.install({ time: new Date(at) })
  await page.goto(`${base}/#wallet`)
  await page.locator('.held-row').waitFor()
  return page
}
const settings = () => page.locator('.held-row').click()
const chip = (name: string) =>
  page.locator('.editor').getByText(name, { exact: true })
const on = () =>
  page
    .locator(
      '.editor .chip[aria-pressed="true"], .editor .chip[aria-checked="true"]',
    )
    .allTextContents()
const card = async () => {
  const text = await page.evaluate(`localStorage.getItem('${KEY}')`)
  const wallet = JSON.parse(String(text)) as {
    cards: { chosen?: object; next_chosen?: object }[]
  }
  return wallet.cards[0]
}
const picksTodo = () =>
  page.locator('.todo-row', { hasText: "Choose next quarter's categories" })

test('before the window, only this quarter’s chips', async () => {
  await open('2027-02-14T12:00:00-08:00', saved())
  await settings()
  expect(await page.locator('.picks-when').count()).toBe(0)
  expect(await page.locator('.editor legend').first().innerText()).toContain(
    '5% categories, this quarter · 2 of 2 picked',
  )
  expect(await picksTodo().count()).toBe(0)
})

test('the to-do’s Pick opens next quarter’s, set once, and is gone', async () => {
  await open('2027-03-14T12:00:00-07:00', saved())
  await picksTodo().getByRole('button', { name: 'Pick' }).click()
  expect(await page.locator('.picks-ask').innerText()).toBe(
    'Choose at U.S. Bank by Mar 26, then here',
  )
  expect(await on()).toEqual([])
  for (const name of ['Home utilities', 'TV, internet & streaming'])
    await chip(name).click()
  expect(await page.locator('.picks-start').innerText()).toBe('Starts Apr 1')
  expect(await picksTodo().count()).toBe(1)
  await chip('Restaurants').click()
  await expect.poll(() => picksTodo().count()).toBe(0)
  expect(await card()).toMatchObject({ chosen: Q1, next_chosen: AHEAD })
  await chip('This quarter').click()
  expect(await on()).toEqual([
    'Cell phone service',
    'Gyms and fitness',
    'Grocery stores',
  ])
})

test('one tap keeps the same picks; made late, they say when they start', async () => {
  await open('2027-03-30T12:00:00-07:00', saved())
  await settings()
  await chip('Next quarter').click()
  await page.getByRole('button', { name: 'Same as this quarter' }).click()
  await expect
    .poll(() => page.locator('.picks-start').innerText())
    .toBe('Starts Apr 2')
  expect((await card())?.next_chosen).toEqual({
    period: '2027-Q2',
    picks: Q1.picks,
    starts: { 'five-percent': '2027-04-02', 'two-percent': '2027-04-02' },
  })
})

test('a tab left open past midnight moves to the new quarter by itself', async () => {
  await open('2027-03-31T23:58:00-07:00', saved(AHEAD))
  await settings()
  await chip('Next quarter').click()
  expect(await page.locator('.sheet-head').innerText()).toContain('Q1 2027')
  await page.clock.runFor(3 * 60_000)
  await expect
    .poll(() => page.locator('.sheet-head').innerText())
    .toContain('Q2 2027')
  expect(await page.locator('.picks-when').count()).toBe(0)
  expect(await on()).toEqual([
    'Home utilities',
    'TV, internet & streaming',
    'Restaurants',
  ])
  await chip('Home utilities').click()
  await expect
    .poll(async () => (await card())?.chosen)
    .toEqual({
      period: '2027-Q2',
      picks: { ...NEW, 'five-percent': ['tv-internet-streaming'] },
    })
})

test('a tap on a page drawn yesterday, its timers stopped, files nothing', async () => {
  await open('2027-03-31T23:58:00-07:00', saved(AHEAD))
  await settings()
  await page.clock.setSystemTime(new Date('2027-04-01T00:05:00-07:00'))
  await chip('Gyms and fitness').click()
  expect(await card()).toMatchObject({ chosen: Q1, next_chosen: AHEAD })
  await expect
    .poll(on)
    .toEqual(['Home utilities', 'TV, internet & streaming', 'Restaurants'])
})

test('Remove, then Undo, past midnight, puts both sets back', async () => {
  await open('2027-03-31T23:58:00-07:00', saved(AHEAD))
  await settings()
  await page.getByRole('button', { name: 'Remove card' }).click()
  await page.clock.runFor(3 * 60_000)
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.locator('.held-row').waitFor()
  expect(await card()).toMatchObject({ chosen: Q1, next_chosen: AHEAD })
})

test('tapping a late pick that’s already on doesn’t start it early', async () => {
  const late = { ...AHEAD, starts: { 'two-percent': '2027-04-02' } }
  await open('2027-04-01T12:00:00-07:00', saved(late))
  await settings()
  expect(await page.locator('.picks-start').allInnerTexts()).toEqual([
    'Starts Apr 2',
  ])
  await chip('Restaurants').click()
  expect(await card()).toMatchObject({ chosen: Q1, next_chosen: late })
})

test('a second tab’s picks show in the first', async () => {
  await open('2027-03-14T12:00:00-07:00', saved())
  expect(await picksTodo().count()).toBe(1)
  const other = await page.context().newPage()
  await other.goto(`${base}/missing`)
  await other.evaluate(
    `localStorage.setItem('${KEY}', ${JSON.stringify(saved(AHEAD))})`,
  )
  await expect.poll(() => picksTodo().count()).toBe(0)
})
