import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chromium, webkit, type Page } from 'playwright'
import { loadCatalog } from '../src/data/load.ts'
import { encodeWhoPays } from '../src/engine/who-pays-link.ts'
import { MOVE_POLICY } from './app-links.ts'

const read = (file: string) =>
  readFile(new URL('../site-dist/' + file, import.meta.url), 'utf8')
const [html, statement, rules, sitemap, catalog] = await Promise.all([
  read('who-pays.html'),
  read('statement.html'),
  read('_headers'),
  read('sitemap.xml'),
  loadCatalog(),
])

function hashSources(page: string, tag: string) {
  const elements = [
    ...page.matchAll(
      new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>', 'g'),
    ),
  ]
  assert.ok(elements.length)
  return elements
    .map(
      ([, content]) =>
        "'sha256-" +
        createHash('sha256')
          .update(content ?? '')
          .digest('base64') +
        "'",
    )
    .join(' ')
}
function sealedPolicy(page: string) {
  return `default-src 'none'; script-src ${hashSources(page, 'script')}; style-src ${hashSources(page, 'style')}; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`
}

function headers(route: string) {
  const result = new Headers()
  let matching = false
  for (const line of rules.split('\n')) {
    if (line.startsWith('/')) matching = line === route
    if (matching && line.startsWith('  ')) {
      const index = line.indexOf(':')
      result.append(line.slice(2, index), line.slice(index + 1).trim())
    }
  }
  return result
}
const routes = ['/who-pays', '/who-pays.html', '/who-pays/']
const policy = sealedPolicy(html)
assert.match(html, /name="robots" content="noindex, nofollow"/)
assert.match(html, /name="referrer" content="no-referrer"/)
assert.doesNotMatch(html, /apple-itunes-app/)
assert.doesNotMatch(sitemap, /\/who-pays/)
for (const file of await readdir(new URL('../site-dist/', import.meta.url), {
  recursive: true,
})) {
  if (!file.endsWith('.html') || file === 'who-pays.html') continue
  assert.doesNotMatch(
    await read(file),
    /href=["'](?:https:\/\/earnrate\.dev)?\/who-pays(?:[./#?"'])/,
    file,
  )
}
assert.ok(
  html.includes(
    'http-equiv="Content-Security-Policy" content="' + policy + '"',
  ),
)
for (const route of [...routes, '/statement', '/statement.html']) {
  const fields = headers(route)
  const reader = routes.includes(route)
  assert.equal(
    fields.get('content-security-policy'),
    (reader ? policy : sealedPolicy(statement)) + "; frame-ancestors 'none'",
  )
  assert.equal(fields.get('cache-control'), 'no-transform')
  if (reader) {
    assert.equal(fields.get('referrer-policy'), 'no-referrer')
    assert.equal(fields.get('x-robots-tag'), 'noindex, nofollow')
  }
}
assert.equal(headers('/move').get('content-security-policy'), MOVE_POLICY)
assert.equal(headers('/move').get('cache-control'), 'no-transform')
const link = (ids: string[]) => {
  const result = encodeWhoPays(catalog, ids)
  assert.ok(result.ok)
  return result.fragment
}
const forty = catalog.cards.slice(0, 40)
const shared = link(['capital-one-savor'])
const wireErrors: string[] = []
const server = createServer((request, response) => {
  const route = request.url ?? ''
  if (
    request.method !== 'GET' ||
    request.headers.referer ||
    request.headers.cookie ||
    ![...routes, '/exit'].includes(route)
  ) {
    wireErrors.push('Unexpected request, credentials or referrer')
    response.writeHead(400).end()
    return
  }
  // Cloudflare applies both the wildcard and route-specific headers.
  for (const fields of [headers('/*'), headers(route)]) {
    for (const [name, value] of fields) response.appendHeader(name, value)
  }
  response.setHeader('content-type', 'text/html; charset=utf-8')
  if (route === '/who-pays/')
    response.writeHead(308, { location: '/who-pays' }).end()
  else
    response.end(
      route === '/exit'
        ? '<title>Exit</title><link rel="icon" href="data:,">'
        : html,
    )
})

async function categoryCheck(page: Page, webKit: boolean) {
  const search = page.getByLabel('Find a store or category')
  await search.fill('Example café xyz')
  await search.press('Enter')
  const status = page.getByRole('status')
  const initial = await status.innerText()
  assert.ok(initial)
  const every = page.locator('.every')
  assert.equal(await every.getAttribute('open'), null)
  await every.locator('summary').first().press('Enter')
  const summary = page.locator('.category summary')
  const options = page.locator('.category .products')
  for (const name of ['Restaurants', 'Gas stations', 'Clear category']) {
    await summary.press('Enter')
    await page.keyboard.press(webKit ? 'Alt+Tab' : 'Tab')
    assert.ok(
      await options
        .getByRole('button')
        .first()
        .evaluate((el) => el === document.activeElement),
    )
    if (name !== 'Restaurants')
      assert.equal(
        await options.locator('button[aria-pressed="true"]').innerText(),
        name === 'Gas stations' ? 'Restaurants' : 'Gas stations',
      )
    const choice = options.getByRole('button', { name, exact: true })
    await choice.press(name === 'Gas stations' ? 'Space' : 'Enter')
    assert.ok(
      await summary.evaluate(
        (el) => el === document.activeElement && !el.closest('details')?.open,
      ),
    )
    const announcement = await status.innerText()
    if (name === 'Clear category') assert.equal(announcement, initial)
    else assert.ok(announcement.startsWith(name + '. '))
  }
  assert.equal(await summary.innerText(), 'Choose a category')
  assert.equal(await search.inputValue(), 'Example café xyz')
}

async function exercise(page: Page, origin: string, webKit: boolean) {
  const ready = () =>
    page.getByRole('heading', { name: 'Who pays?', exact: true }).waitFor()
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true })
  const amount = page.getByLabel('Amount in dollars (optional)')
  const search = page.getByLabel('Find a store or category')
  const clear = async () => {
    await button('Clear').click()
    assert.equal(await amount.inputValue(), '')
    assert.equal(await search.inputValue(), '')
    assert.equal(
      await page.locator('.result,.every,.picker li,.picks > button').count(),
      0,
    )
  }
  const replace = async (hash: string) => {
    await page.evaluate((hash) => {
      location.hash = hash
    }, hash)
    await page.waitForFunction(() => location.hash === '')
  }
  const requests: string[] = []
  page.context().on('request', (req) => {
    requests.push(
      req.isNavigationRequest() && req.method() === 'GET'
        ? req.url().replace(/#.*$/, '')
        : 'unexpected resource request',
    )
  })
  const expectRequests = (...paths: string[]) => {
    assert.deepEqual(
      requests.splice(0),
      paths.map((path) => origin + path),
    )
  }

  const response = await page.goto(origin + '/who-pays/#' + shared)
  await ready()
  assert.equal(
    response?.request().redirectedFrom()?.url().split('#')[0],
    origin + '/who-pays/',
  )
  expectRequests('/who-pays/', '/who-pays')
  assert.equal(page.url(), origin + '/who-pays')
  assert.match((await page.locator('.picker li').textContent()) ?? '', /Savor/)
  await page.reload()
  await ready()
  expectRequests('/who-pays')
  assert.equal(await page.locator('.picker li').count(), 0)

  await page.goto(origin + '/who-pays.html#broken')
  await page.getByText('This link didn’t work').waitFor()
  assert.equal(page.url(), origin + '/who-pays.html')
  expectRequests('/who-pays.html')
  await replace(link(forty.map((card) => card.id)))
  assert.deepEqual(
    (await page.locator('.picker li').allTextContents()).sort(),
    forty.map((card) => card.name).sort(),
  )
  await button('Dining').click()
  await amount.fill('80')
  await page.goBack()
  await page.waitForFunction(
    () => !document.querySelector('.picker li,.result,.every'),
  )
  await page.goForward()
  await ready()
  assert.equal(await page.locator('.picker li,.result,.every').count(), 0)
  assert.equal(await amount.inputValue(), '')
  expectRequests()

  await page.context().setOffline(true)
  for (const friend of [false, true]) {
    if (friend) await replace(shared)
    await categoryCheck(page, webKit)
    await amount.fill('-2')
    await page.getByRole('alert').waitFor()
    await amount.fill('40')
    await button('Dining').click()
    await page.locator('.every summary').first().waitFor()
    const own = page.locator('.picks details').last()
    await own.locator('summary').click()
    await page.getByLabel('Search your cards').fill('Active Cash')
    await own.getByRole('button', { name: /Active Cash/ }).click()
    await own.locator('summary').click()
    assert.equal(await page.locator('.result .row').count(), friend ? 2 : 1)
    if (friend) {
      await page.getByText('Friend pays', { exact: true }).waitFor()
      await amount.fill('80')
      await page.locator('.difference').waitFor()
    }
    await clear()
  }
  await page.context().setOffline(false)
  expectRequests()

  await replace(shared)
  await button('Dining').click()
  await page.locator('.result').waitFor()
  // A link click exercises the page's outgoing referrer policy.
  await page.evaluate(() => {
    const exit = document.createElement('a')
    exit.href = '/exit'
    exit.textContent = 'Exit'
    document.body.append(exit)
    addEventListener('pagehide', () => {
      if (document.querySelector('main')?.childNodes.length)
        console.error('Reader data survived pagehide')
    })
  })
  await page.getByText('Exit', { exact: true }).click()
  await page.waitForURL(origin + '/exit')
  expectRequests('/exit')
  await page.goBack()
  await ready()
  const restored = await page.evaluate(
    () => document.documentElement.dataset.restored === 'yes',
  )
  if (restored) expectRequests()
  else expectRequests('/who-pays.html')
  assert.equal(await page.locator('.result,.every,.picker li').count(), 0)
  assert.equal(await amount.inputValue(), '')
  assert.equal(page.url(), origin + '/who-pays.html')
  if (!restored) {
    assert.ok(webKit, 'Chromium did not restore the cached reader')
    // Automation can evict a real entry. Exercise its persisted event path too.
    await replace(shared)
    await button('Dining').click()
    await page.locator('.result').waitFor()
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    })
    assert.equal(await page.locator('main > *').count(), 0)
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await ready()
    assert.equal(await page.locator('.result,.every,.picker li').count(), 0)
    expectRequests()
  }
  return restored
}

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin =
  'http://127.0.0.1:' + String((server.address() as AddressInfo).port)
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch({
      ...(engine === chromium && {
        channel: 'chromium',
        ignoreDefaultArgs: ['--disable-back-forward-cache'],
      }),
    })
    try {
      for (const seeded of [false, true]) {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          ...(seeded && {
            storageState: {
              cookies: [
                {
                  name: '__Secure-earnrate-wallet',
                  value: 'synthetic',
                  domain: '127.0.0.1',
                  path: '/api',
                  expires: -1,
                  secure: true,
                  httpOnly: true,
                  sameSite: 'Strict',
                },
              ],
              origins: [
                {
                  origin,
                  localStorage: [
                    {
                      name: 'earnrate:wallet',
                      value: JSON.stringify({
                        cards: [
                          { id: 'amex-gold', cap_usage: {}, activated: [] },
                        ],
                        valuations: {},
                        memberships: [],
                      }),
                    },
                    { name: 'earnrate:sync', value: '{"on":true}' },
                  ],
                },
              ],
            },
          }),
        })
        const page = await context.newPage()
        page.setDefaultTimeout(8000)
        const errors: string[] = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (msg) => {
          if (msg.type() === 'error') errors.push(msg.text())
        })
        await page.addInitScript(() => {
          if (!location.pathname.startsWith('/who-pays')) return
          for (const [obj, names] of [
            [
              window,
              [
                'localStorage',
                'sessionStorage',
                'indexedDB',
                'caches',
                'cookieStore',
              ],
            ],
            [document, ['cookie']],
            [navigator, ['storage', 'serviceWorker']],
          ] as const) {
            for (const name of names) {
              const forbidden = () => {
                console.error('Unexpected access to ' + name)
                throw new Error('Reader storage access')
              }
              Object.defineProperty(obj, name, {
                get: forbidden,
                set: forbidden,
              })
            }
          }
          addEventListener('pageshow', (event) => {
            document.documentElement.dataset.restored = event.persisted
              ? 'yes'
              : 'no'
          })
          const allowed = new Set(
            'reader privacy panel problem purchase suggestions chips picks picker picker-body products category category-question category-choice sr-only every result difference row notes card-art card-link'.split(
              ' ',
            ),
          )
          new MutationObserver(() => {
            for (const el of document.querySelectorAll('[id],[class]')) {
              for (const token of [el.id, ...el.classList])
                if (token && !allowed.has(token))
                  throw new Error('Unexpected reader selector')
            }
          }).observe(document, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['id', 'class'],
          })
        })
        const restored = await exercise(page, origin, engine === webkit)
        assert.deepEqual(errors, [])
        const injection = await page.evaluate(async () => {
          const blocked = new Promise<string>((resolve) => {
            document.addEventListener(
              'securitypolicyviolation',
              (event) => {
                resolve(event.effectiveDirective)
              },
              { once: true },
            )
            setTimeout(() => {
              resolve('no violation')
            }, 1500)
          })
          const extra = document.createElement('script')
          extra.textContent =
            'document.documentElement.dataset.injected = "yes"'
          document.head.append(extra)
          return {
            directive: await blocked,
            executed: !!document.documentElement.dataset.injected,
          }
        })
        assert.match(injection.directive, /^script-src/)
        assert.equal(injection.executed, false)
        assert.deepEqual(wireErrors, [])
        console.log(
          engine.name(),
          seeded ? 'seeded wallet and sync' : 'clean',
          restored ? 'restored from back/forward cache' : 'reloaded on back',
        )
        await context.close()
      }
    } finally {
      await browser.close()
    }
  }
  console.log('Reader passed at', Buffer.byteLength(html), 'uncompressed bytes')
} finally {
  server.close()
}
