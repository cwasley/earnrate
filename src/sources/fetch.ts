import { chromium, type Browser } from 'playwright'
import type { PageLoad, PageSnapshot } from './check.ts'
import { errorPage, splitPage } from './text.ts'

// Headless Chrome's default user agent is often blocked outright.
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
const MIN_TEXT = 1500

// Some issuers' firewalls (Bank of America, PNC, Fidelity, Synchrony) refuse
// any headless browser from a cloud host such as GitHub's runners, before
// the page loads: an "Access Denied" 403 or a reset HTTP/2 stream. Some do
// serve a plain request that says what it is. So such a page is read again
// as plain HTML, by a client that names earnrate, fetching only the page and
// its stylesheets (so text the page's CSS hides stays hidden) and running
// none of its scripts. Nothing here hides that it's automated; a site that
// refuses this too is reported as unreachable, for a check by hand.
const PLAIN_USER_AGENT = 'earnrate-source-check (+https://earnrate.dev)'
const PLAIN_HEADERS = {
  'user-agent': PLAIN_USER_AGENT,
  accept: 'text/html,text/css,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
}

// A refusal of the browser itself, as opposed to a missing page or a slow one.
export function refusedAtEdge(reason: string): boolean {
  return reason === 'HTTP 403' || reason.includes('ERR_HTTP2_PROTOCOL_ERROR')
}

async function load(
  browser: Browser,
  url: string,
  plain = false,
): Promise<{ ok: true; load: PageLoad } | { ok: false; reason: string }> {
  // Some issuers' content security policies block page scripts that read the
  // DOM; bypassCSP and the locator text APIs avoid that.
  const context = await browser.newContext(
    plain
      ? { userAgent: PLAIN_USER_AGENT, javaScriptEnabled: false }
      : { userAgent: USER_AGENT, bypassCSP: true },
  )
  const page = await context.newPage()
  if (plain)
    // Playwright's own HTTP client (HTTP/1.1, from Node) makes the requests.
    await page.route('**/*', async (route) => {
      const request = route.request()
      const type = request.resourceType()
      const wanted =
        type === 'stylesheet' ||
        (type === 'document' && request.frame() === page.mainFrame())
      if (!wanted || request.method() !== 'GET') {
        await route.abort()
        return
      }
      try {
        const response = await route.fetch({ headers: PLAIN_HEADERS })
        await route.fulfill({ response })
      } catch {
        await route.abort().catch(() => undefined)
      }
    })
  try {
    const response = await page.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    })
    const status = response?.status() ?? 0
    if (status >= 400) return { ok: false, reason: `HTTP ${String(status)}` }
    await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {
      // Pages with long-polling never go idle; what has rendered is enough.
    })
    const read = async (): Promise<PageLoad> => {
      // With scripts off, the browser renders <noscript> content as page text.
      if (plain)
        await page
          .locator('noscript')
          .evaluateAll((els: { remove(): void }[]) => {
            for (const el of els) el.remove()
          })
      const innerText = await page.locator('body').innerText()
      const { text, data } = splitPage(await page.content())
      return { innerText, fullText: text, pageData: data }
    }
    const size = (t: PageLoad) =>
      Math.max(t.innerText.length, t.fullText.length)
    let text = await read()
    if (size(text) < MIN_TEXT) {
      await page.waitForTimeout(8_000)
      text = await read()
    }
    if (size(text) < MIN_TEXT) {
      return {
        ok: false,
        reason: `only ${String(size(text))} characters of text (likely blocked)`,
      }
    }
    const shown = () => errorPage(`${text.innerText}\n${text.fullText}`)
    if (shown() !== null) {
      // A rate limit often lifts after a short wait.
      await page.waitForTimeout(30_000)
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 })
      await page
        .waitForLoadState('networkidle', { timeout: 5_000 })
        .catch(() => undefined)
      text = await read()
    }
    const error = shown()
    if (error !== null)
      return { ok: false, reason: `the issuer's error page ("${error}")` }
    return { ok: true, load: text }
  } catch (e) {
    return {
      ok: false,
      reason:
        e instanceof Error
          ? (e.message.split('\n')[0] ?? e.message)
          : String(e),
    }
  } finally {
    await context.close()
  }
}

const LOADS_PER_PAGE = 2
// Playwright's own timeouts don't cover every hang (a page can stall inside
// a text read), so each load also gets a hard deadline.
const PAGE_DEADLINE_MS = 120_000

function withDeadline<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | { ok: false; reason: string }> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<{ ok: false; reason: string }>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false, reason: `no response within ${String(ms / 1000)}s` })
    }, ms)
  })
  return Promise.race([work, deadline]).finally(() => {
    clearTimeout(timer)
  })
}

// `sameHostPauseMs`: a wait before a page from the same site as the one
// just read.
export async function fetchSnapshots(
  urls: string[],
  onPage: (s: PageSnapshot) => void = () => undefined,
  sameHostPauseMs = 0,
  loadsPerPage = LOADS_PER_PAGE,
): Promise<Map<string, PageSnapshot>> {
  const browser = await chromium.launch()
  const snapshots = new Map<string, PageSnapshot>()
  let lastHost: string | null = null
  const read = async (url: string): Promise<PageSnapshot> => {
    const host = new URL(url).hostname
    if (host === lastHost && sameHostPauseMs > 0)
      await new Promise((resolve) => setTimeout(resolve, sameHostPauseMs))
    lastHost = host
    const loads: PageLoad[] = []
    let plain = false
    let failure: string | null = null
    for (let i = 0; i < loadsPerPage && failure === null; i++) {
      let result = await withDeadline(
        load(browser, url, plain),
        PAGE_DEADLINE_MS,
      )
      if (
        !result.ok &&
        !plain &&
        loads.length === 0 &&
        refusedAtEdge(result.reason)
      ) {
        plain = true
        const again = await withDeadline(
          load(browser, url, true),
          PAGE_DEADLINE_MS,
        )
        result = again.ok
          ? again
          : {
              ok: false,
              reason: `${result.reason} in the browser, and ${again.reason} as plain HTML`,
            }
      }
      if (result.ok) loads.push(result.load)
      else failure = result.reason
    }
    return failure === null
      ? { url, ok: true, loads, ...(plain ? { plain: true as const } : {}) }
      : { url, ok: false, reason: failure }
  }
  try {
    for (const url of urls) {
      const s = await read(url)
      snapshots.set(url, s)
      onPage(s)
    }
  } finally {
    await browser.close()
  }
  return snapshots
}
