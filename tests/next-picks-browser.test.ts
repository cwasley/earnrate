import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import { build } from 'vite'
import { afterEach, beforeAll, expect, test } from 'vitest'
import { VaultWalletStore } from '../remote/src/account-store.ts'
import { newWalletKey } from '../remote/src/vault-crypto.ts'
import { WalletVault } from '../remote/src/vault.ts'
import { walletApi } from '../src/mcp/wallet-api.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { ROOT } from './helpers.ts'
import { catalog } from './mcp-helpers.ts'
import { memoryStorage } from './remote-helpers.ts'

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
      () => res.writeHead(404).end('Not found'),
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
    cards: {
      chosen?: object
      next_chosen?: object
      night_values?: object
    }[]
  }
  return wallet.cards[0]
}
const focused = () =>
  page.evaluate<string>(
    `(document.activeElement.closest('label') ?? document.activeElement).textContent.trim()`,
  )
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
  await expect.poll(focused).toBe('Next quarter')
  expect(await page.locator('.picks-ask').innerText()).toBe(
    'Choose at U.S. Bank by Mar 26, then here',
  )
  expect(await on()).toEqual([])
  for (const name of ['Home utilities', 'TV, internet & streaming'])
    await chip(name).click()
  expect(await page.locator('.picks-start').innerText()).toBe('Starts Apr 1')
  expect(await page.locator('.picks-ask').innerText()).toBe(
    'Choose at U.S. Bank by Mar 26 too',
  )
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
  const same = page.getByRole('button', { name: 'Same as this quarter' })
  await same.focus()
  await page.keyboard.press('Enter')
  await expect
    .poll(() => page.locator('.picks-start').innerText())
    .toBe('Starts Apr 2')
  await expect.poll(focused).toBe('Cell phone service')
  expect(await page.locator('.picks-ask').count()).toBe(0)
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
  // Not Playwright's click: a late focus event turns the day first, and it
  // would wait forever for the chip April disables.
  await chip('Gyms and fitness').evaluate((e) => {
    ;(e as unknown as { click: () => void }).click()
  })
  expect(await card()).toMatchObject({ chosen: Q1, next_chosen: AHEAD })
  await expect
    .poll(on)
    .toEqual(['Home utilities', 'TV, internet & streaming', 'Restaurants'])
})

test('a total typed after the day turned in the computer’s sleep is saved', async () => {
  const gold = {
    valuations: {},
    memberships: [],
    cards: [
      {
        id: 'amex-gold',
        cap_usage: {},
        activated: [],
        bonus: { opened: '2027-04-01', spent: 100, spend: 6000 },
      },
    ],
  }
  await open('2027-05-11T23:50:00-07:00', JSON.stringify(gold))
  await settings()
  const boxes = page.locator('.editor input[type="number"]')
  const values = await boxes.evaluateAll((all) =>
    all.map((e) => (e as unknown as { value: string }).value),
  )
  const spent = boxes.nth(values.indexOf('100'))
  await page.clock.setSystemTime(new Date('2027-05-12T08:00:00-07:00'))
  await spent.fill('250')
  await spent.press('Tab')
  await expect
    .poll(async () => (await card()) as object)
    .toMatchObject({ bonus: { spent: 250 } })
})

test('a pick on a new day of the same quarter is saved', async () => {
  await open('2027-02-10T23:50:00-08:00', saved())
  await settings()
  await page.clock.setSystemTime(new Date('2027-02-11T08:00:00-08:00'))
  await chip('Restaurants').click()
  await expect
    .poll(async () => (await card())?.chosen)
    .toEqual({
      ...Q1,
      picks: { ...Q1.picks, 'two-percent': ['restaurants'] },
    })
})

test('both 5% picks swapped after the last day still start April 1', async () => {
  await open('2027-03-30T12:00:00-07:00', saved(AHEAD))
  await settings()
  await chip('Next quarter').click()
  for (const name of [
    'Home utilities',
    'TV, internet & streaming',
    'Fast food',
    'Movie theaters',
  ])
    await chip(name).click()
  expect(await page.locator('.picks-start').innerText()).toBe('Starts Apr 1')
  expect((await card())?.next_chosen).toEqual({
    period: '2027-Q2',
    picks: { ...NEW, 'five-percent': ['fast-food', 'movie-theaters'] },
  })
})

test('late picks swapped once the quarter has begun keep their day', async () => {
  const starts = { 'five-percent': '2027-04-05', 'two-percent': '2027-04-05' }
  await open('2027-04-02T12:00:00-07:00', saved({ ...AHEAD, starts }))
  await settings()
  for (const name of [
    'Home utilities',
    'TV, internet & streaming',
    'Fast food',
    'Movie theaters',
    'Grocery stores',
  ])
    await chip(name).click()
  expect(await page.locator('.picks-start').innerText()).toBe('Starts Apr 5')
  expect(await card()).toMatchObject({
    chosen: Q1,
    next_chosen: {
      period: '2027-Q2',
      picks: {
        'five-percent': ['fast-food', 'movie-theaters'],
        'two-percent': ['grocery-stores'],
      },
      starts,
    },
  })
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

test('late picks turned off, Settings closed, then picked again keep their day', async () => {
  const starts = { 'five-percent': '2027-04-05', 'two-percent': '2027-04-05' }
  await open('2027-03-30T12:00:00-07:00', saved({ ...AHEAD, starts }))
  await settings()
  await chip('Next quarter').click()
  for (const name of ['Home utilities', 'TV, internet & streaming'])
    await chip(name).click()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.clock.setSystemTime(new Date('2027-04-02T12:00:00-07:00'))
  await page.evaluate("dispatchEvent(new Event('focus'))")
  await settings()
  for (const name of ['Fast food', 'Movie theaters']) await chip(name).click()
  expect(await page.locator('.picks-start').innerText()).toBe('Starts Apr 5')
  expect(await card()).toMatchObject({
    chosen: Q1,
    next_chosen: {
      period: '2027-Q2',
      picks: { ...NEW, 'five-percent': ['fast-food', 'movie-theaters'] },
      starts,
    },
  })
})

test('a card removed and added again starts its picks as a new one does', async () => {
  const starts = { 'five-percent': '2027-04-05', 'two-percent': '2027-04-05' }
  await open('2027-04-02T12:00:00-07:00', saved({ ...AHEAD, starts }))
  await settings()
  for (const name of ['Home utilities', 'TV, internet & streaming'])
    await chip(name).click()
  await page.getByRole('button', { name: 'Remove card' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await settings()
  await chip('Fast food').click()
  await expect
    .poll(async () => (await card())?.chosen)
    .toEqual({
      period: '2027-Q2',
      picks: { 'five-percent': ['fast-food'] },
    })
})

const one = (id: string, more: object) =>
  JSON.stringify({
    valuations: {},
    memberships: [],
    cards: [{ id, cap_usage: {}, activated: [], ...more }],
  })
const GOLD = { enrolled: ['uber-cash'] }
const uberCash = () =>
  page.locator('.credit-detail[data-credit="uber-cash"] input')
const openCredits = async () => {
  await settings()
  await page.locator('.credit-details summary').first().click()
}
const wake = async (at: string, seen: boolean) => {
  await page.clock.setSystemTime(new Date(at))
  if (seen) await page.evaluate("dispatchEvent(new Event('focus'))")
}

test.each([true, false])(
  'a credit typed before midnight isn’t the next month’s (page redrawn first: %s)',
  async (seen) => {
    await open('2027-04-30T23:50:00-07:00', one('amex-gold', GOLD))
    await openCredits()
    await uberCash().fill('10')
    await wake('2027-05-01T08:00:00-07:00', seen)
    await uberCash().press('Tab')
    await expect.poll(() => uberCash().inputValue()).toBe('')
    expect(await card()).not.toHaveProperty('credit_usage')
    await uberCash().fill('4')
    await uberCash().press('Tab')
    await expect.poll(card).toMatchObject({
      credit_usage: { 'uber-cash': { period: '2027-05', used: 4 } },
    })
  },
)

test('a credit typed on another day of the same month is saved', async () => {
  await open('2027-04-29T23:50:00-07:00', one('amex-gold', GOLD))
  await openCredits()
  await uberCash().fill('10')
  await wake('2027-04-30T08:00:00-07:00', true)
  await uberCash().press('Tab')
  await expect.poll(card).toMatchObject({
    credit_usage: { 'uber-cash': { period: '2027-04', used: 10 } },
  })
})

test('a credit first typed after midnight, on a page not redrawn yet, is saved', async () => {
  await open('2027-04-30T23:50:00-07:00', one('amex-gold', GOLD))
  await openCredits()
  await wake('2027-05-01T08:00:00-07:00', false)
  await uberCash().fill('10')
  await uberCash().press('Tab')
  await expect.poll(card).toMatchObject({
    credit_usage: { 'uber-cash': { period: '2027-05', used: 10 } },
  })
})

test.each([true, false])(
  'the year’s spending typed on December 31 isn’t the next year’s (page redrawn first: %s)',
  async (seen) => {
    await open('2027-12-31T23:50:00-08:00', one('chase-united-explorer', {}))
    await settings()
    await page.locator('.more-settings summary').first().click()
    const box = page.getByLabel('Spent on this card so far this year')
    await box.fill('9000')
    await wake('2028-01-01T08:00:00-08:00', seen)
    await box.press('Tab')
    await expect.poll(() => box.inputValue()).toBe('')
    expect(await card()).not.toHaveProperty('milestone_usage')
  },
)

test('what a free night is worth, typed before midnight, is saved after it', async () => {
  await open('2027-12-31T23:50:00-08:00', one('chase-world-of-hyatt', {}))
  await openCredits()
  const box = page.getByLabel(/^Worth to you/)
  await box.fill('150')
  await wake('2028-01-01T08:00:00-08:00', true)
  await box.press('Tab')
  await expect
    .poll(async () => JSON.stringify((await card())?.night_values))
    .toMatch(/^\{"[a-z-]+":150\}$/)
})

test('late picks swapped while a synced save fails keep their day', async () => {
  const starts = { 'five-percent': '2027-04-05', 'two-percent': '2027-04-05' }
  const start = saved({ ...AHEAD, starts })
  const vault = new WalletVault(memoryStorage(), catalog)
  await vault.create('wallet', 'wrapped')
  const done = () => Promise.resolve()
  const store = new VaultWalletStore(vault, newWalletKey(), done, done, done)
  await store.replace(WalletSchema.parse(JSON.parse(start)))
  const api = walletApi({ catalog, store, today: () => '2027-04-02' })
  await open('2027-04-02T12:00:00-07:00', start)
  let failing = false
  let failed = 0
  await page.route('**/api/wallet', async (route) => {
    const request = route.request()
    const post = request.method() === 'POST'
    if (post && failing) {
      failed++
      await route.abort()
      return
    }
    const { status, body } = post
      ? await api.change(request.postDataJSON())
      : await api.read()
    await route.fulfill({ status, json: body })
  })
  await page.evaluate(`localStorage.setItem('earnrate:sync', '{"on":true}')`)
  await page.reload()
  await settings()
  const ahead = async () =>
    ((await card()) as { next_chosen?: { picks: Record<string, string[]> } })
      .next_chosen?.picks['five-percent']
  await chip('Home utilities').click()
  await expect.poll(ahead).toEqual(['tv-internet-streaming'])
  await chip('TV, internet & streaming').click()
  await expect.poll(ahead).toBeUndefined()
  failing = true
  await chip('Fast food').click()
  await expect.poll(() => failed).toBe(1)
  failing = false
  await page.evaluate("dispatchEvent(new Event('online'))")
  await expect.poll(() => chip('Fast food').isEnabled()).toBe(true)
  await chip('Fast food').click()
  await expect.poll(ahead).toEqual(['fast-food'])
  expect(await card()).toMatchObject({
    chosen: Q1,
    next_chosen: { period: '2027-Q2', starts },
  })
})

test('a synced change refused for a later month leaves what’s saved showing', async () => {
  const vault = new WalletVault(memoryStorage(), catalog)
  await vault.create('wallet', 'wrapped')
  const done = () => Promise.resolve()
  const store = new VaultWalletStore(vault, newWalletKey(), done, done, done)
  const start = one('amex-gold', GOLD)
  await store.replace(WalletSchema.parse(JSON.parse(start)))
  const api = walletApi({ catalog, store, today: () => '2027-05-01' })
  await open('2027-04-30T22:00:00-07:00', start)
  await page.route('**/api/wallet', async (route) => {
    const request = route.request()
    const { status, body } =
      request.method() === 'POST'
        ? await api.change(request.postDataJSON())
        : await api.read()
    await route.fulfill({ status, json: body })
  })
  await page.evaluate(`localStorage.setItem('earnrate:sync', '{"on":true}')`)
  await page.reload()
  await openCredits()
  const newYork = await api.change({
    tool: 'update_card',
    input: { cardId: 'amex-gold', creditUsed: { 'uber-cash': 4 } },
    day: '2027-05-01',
  })
  expect(newYork.status).toBe(200)
  await uberCash().fill('9')
  await uberCash().press('Tab')
  await expect
    .poll(() => page.locator('.editor .callout').innerText())
    .toBe(
      'Its Uber Cash is already counting May 2027, so nothing was saved for April 2027.',
    )
  expect(await uberCash().inputValue()).toBe('')
  expect(await card()).toMatchObject({
    credit_usage: { 'uber-cash': { period: '2027-05', used: 4 } },
  })
})
