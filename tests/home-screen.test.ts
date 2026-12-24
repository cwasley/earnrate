import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'vitest'
import { ADDED_KEY, homeScreenScript } from '../site/home-screen.ts'
import { ROOT } from './helpers.ts'

const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const flat = (text: string) => text.replace(/\s+/g, ' ')

const PIXEL =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
const ANDROID_FIREFOX =
  'Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0'
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'

type Listener = (event: object) => unknown

function open(
  userAgent: string,
  { opened = false, storage = true, saved = {} } = {},
) {
  const code = homeScreenScript({ storage }).replace(
    /^<script>|<\/script>$/g,
    '',
  )
  const listeners = new Map<string, Listener>()
  const dataset: Record<string, string> = {}
  const touched: string[] = []
  const store = new Map(Object.entries(saved))
  const listen = (name: string, f: Listener) => void listeners.set(name, f)
  runInNewContext(code, {
    navigator: { userAgent },
    matchMedia: () => ({ matches: opened }),
    localStorage: {
      getItem: (k: string) => (touched.push(k), store.get(k) ?? null),
      setItem: (k: string, v: string) => (touched.push(k), store.set(k, v)),
      removeItem: (k: string) => (touched.push(k), store.delete(k)),
    },
    document: {
      documentElement: { dataset },
      addEventListener: listen,
      querySelectorAll: () => [],
      querySelector: () => ({}),
    },
    addEventListener: listen,
  })
  return {
    dataset,
    touched,
    store,
    listeners,
    fire: (name: string, event: object = {}) => listeners.get(name)?.(event),
  }
}

describe('which visitor sees which button', () => {
  test.each([
    ['iPhone', IPHONE],
    ['iPad or Mac', MAC],
    ['Windows', WINDOWS],
  ])('%s: the page is left as it was', (_name, ua) => {
    const page = open(ua, { opened: true })
    expect(page.dataset).toEqual({})
    expect(page.touched).toEqual([])
    expect(page.listeners.size).toBe(0)
  })

  test.each([
    ['Chrome', PIXEL],
    ['Firefox', ANDROID_FIREFOX],
  ])('%s on Android: Add to Home Screen', (_name, ua) => {
    expect(open(ua).dataset.android).toBe('add')
  })

  test('neither button once open from the Home Screen, or on later visits', () => {
    const first = open(PIXEL, { opened: true })
    expect(first.dataset.android).toBe('added')
    const saved = Object.fromEntries(first.store)
    expect(Object.keys(saved)).toEqual([ADDED_KEY])
    expect(open(PIXEL, { saved }).dataset.android).toBe('added')
  })

  test('neither button as soon as it is installed', () => {
    const page = open(PIXEL)
    page.fire('appinstalled')
    expect(page.dataset.android).toBe('added')
    expect(page.store.has(ADDED_KEY)).toBe(true)
  })

  test('the button is back on the next visit after earnrate is removed', () => {
    const page = open(PIXEL, { saved: { [ADDED_KEY]: '1' } })
    page.fire('beforeinstallprompt', { preventDefault: () => undefined })
    expect(page.dataset.android).toBe('added')
    expect(
      open(PIXEL, { saved: Object.fromEntries(page.store) }).dataset,
    ).toEqual({ android: 'add' })
  })

  test("a page that may not touch the visitor's storage doesn't", () => {
    const page = open(PIXEL, { storage: false })
    page.fire('beforeinstallprompt', { preventDefault: () => undefined })
    page.fire('appinstalled')
    expect(page.touched).toEqual([])
    expect(homeScreenScript({ storage: false })).not.toContain('localStorage')
  })
})

test("a tap opens the browser's own prompt, once", async () => {
  const page = open(PIXEL)
  let held = 0
  let prompts = 0
  page.fire('beforeinstallprompt', {
    preventDefault: () => held++,
    prompt: () => Promise.resolve(prompts++),
  })
  expect([held, prompts]).toEqual([1, 0])
  await page.fire('click', { target: { closest: () => null } })
  expect(prompts).toBe(0)
  await page.fire('click', { target: { closest: () => ({}) } })
  expect(prompts).toBe(1)
})

describe('the pages', () => {
  test('carry the script in the head, without storage on /rate and /sheet', () => {
    const head = (file: string) => read(file).split('</head>')[0]
    for (const f of ['index', 'bills', 'support'])
      expect(head(`site/${f}.html`), f).toContain('<!--earnrate:home-screen-->')
    for (const f of ['rate', 'sheet'])
      expect(head(`site/${f}.html`), f).toContain(
        '<!--earnrate:home-screen-no-storage-->',
      )
  })

  test('every App Store link on the home page is for iPhones or gives way on Android', () => {
    const html = flat(read('site/index.html'))
    const offers = html.split('https://apps.apple.com/').slice(0, -1)
    expect(offers).toHaveLength(3)
    for (const before of offers)
      expect(before.slice(-600)).toMatch(/data-iphone-offer|data-iphone hidden/)
  })

  test('both stylesheets swap the buttons the same way', () => {
    const rule =
      "html:not([data-android='add']) [data-add-home], html:not([data-android]) [data-android-only], html[data-android] [data-iphone-offer] { display: none; } html[data-android='add'] [data-add-home] { display: inline-block; }"
    expect(flat(read('site/index.html'))).toContain(rule)
    expect(flat(read('site/public/pages.css'))).toContain(rule)
  })
})

test('the manifest has what a browser needs to install earnrate', () => {
  const manifest = JSON.parse(read('site/public/manifest.webmanifest')) as {
    name: string
    start_url: string
    scope: string
    display: string
    icons: { sizes: string; type: string }[]
  }
  expect(manifest).toMatchObject({ scope: '/', display: 'standalone' })
  expect(manifest.start_url).toMatch(/^\/\?/)
  expect(manifest.icons.map((i) => i.sizes)).toEqual(
    expect.arrayContaining(['192x192', '512x512']),
  )
})
