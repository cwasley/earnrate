import {
  chromium,
  type Browser,
  type BrowserContext,
  type Page,
} from 'playwright'
import { extractText } from 'unpdf'
import type { PageLoad, PageSnapshot } from './check.ts'
import { errorPage, splitPage } from './text.ts'

const MIN_TEXT = 1500

// Every read names earnrate's checker (Collin's call, 2026-12-07): the
// browser's own user agent with this added, and this alone for a plain read.
// Never pose as a person's browser.
export const CHECKER_NAME = 'earnrate-source-check'
const PLAIN_USER_AGENT = CHECKER_NAME

// The browser's own user agent, naming the checker. Headless Chromium calls
// itself HeadlessChrome, which many issuers refuse outright; it is Chrome,
// and the name added says it's automated.
export function honestUserAgent(own: string): string {
  return `${own.replace('HeadlessChrome/', 'Chrome/')} ${CHECKER_NAME}`
}

async function userAgentOf(browser: Browser): Promise<string> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    return honestUserAgent(
      await page.evaluate(() => globalThis.navigator.userAgent),
    )
  } finally {
    await context.close()
  }
}

// Some issuers' firewalls refuse any headless browser from GitHub's runners
// (a 403 or a reset HTTP/2 stream) but serve a plain request that names
// itself. Keep this read honest: it names earnrate, runs no scripts and hides
// nothing about being automated. A site that refuses it too is unreachable.
const PLAIN_HEADERS = {
  'user-agent': PLAIN_USER_AGENT,
  accept: 'text/html,text/css,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
}

export function refusedAtEdge(reason: string): boolean {
  return reason === 'HTTP 403' || reason.includes('ERR_HTTP2_PROTOCOL_ERROR')
}

export const PDF_NOT_READ = "a PDF, which the checker can't read"

// The headless shell downloads a PDF instead of opening it ("Download is
// starting"); full Chromium opens it in a viewer with no page text.
export function isPdf(failure: string, contentType = ''): boolean {
  return (
    failure.includes('Download is starting') ||
    contentType.split(';')[0]?.trim().toLowerCase() === 'application/pdf'
  )
}

type LoadResult =
  { ok: true; load: PageLoad; pdf?: true } | { ok: false; reason: string }

const firstLine = (e: unknown) =>
  e instanceof Error ? (e.message.split('\n')[0] ?? e.message) : String(e)

// A PDF has no hidden or collapsed text to tell apart: all of it is shown.
export async function readPdf(bytes: Uint8Array): Promise<LoadResult> {
  try {
    const { text } = await extractText(bytes, { mergePages: true })
    if (text.trim() === '') return { ok: false, reason: PDF_NOT_READ }
    return {
      ok: true,
      load: { innerText: text, fullText: text, pageData: '' },
      pdf: true,
    }
  } catch {
    return { ok: false, reason: PDF_NOT_READ }
  }
}

// An XML list (the ISO currency codes) as its values in order, a line per
// closing tag's worth: "PANAMA US Dollar USD 840 2".
export const isXml = (bytes: Uint8Array): boolean =>
  /^\s*<\?xml\b/.test(
    new TextDecoder().decode(bytes.subarray(0, 100)).replace(/^\uFEFF/, ''),
  )
export function readXml(bytes: Uint8Array): LoadResult {
  const { text } = splitPage(
    new TextDecoder().decode(bytes).replace(/(?=<)/g, ' '),
  )
  return {
    ok: true,
    load: { innerText: text, fullText: text, pageData: '' },
    pdf: true,
  }
}

// Fetched with the context's user agent, which names the checker.
async function loadFile(
  context: BrowserContext,
  url: string,
): Promise<LoadResult> {
  try {
    const response = await context.request.get(url, { timeout: 60_000 })
    if (response.status() >= 400)
      return { ok: false, reason: `HTTP ${String(response.status())}` }
    const bytes = new Uint8Array(await response.body())
    return isXml(bytes) ? readXml(bytes) : await readPdf(bytes)
  } catch (e) {
    return { ok: false, reason: firstLine(e) }
  }
}

export async function readLazyPanels(page: Page): Promise<string> {
  const triggers = page.locator(
    'button[type="button"][aria-controls]:is([data-slot="accordion-trigger"][aria-expanded="false"], [role="tab"][aria-selected="false"])',
  )
  const pending = []
  // Opening a panel can remove the previous one and reorder the closed triggers.
  for (const button of (await triggers.elementHandles()).slice(0, 20)) {
    try {
      const id = await button.getAttribute('aria-controls')
      if (!id || !/^[\w:-]+$/.test(id) || !(await button.isVisible())) continue
      const panel = page.locator(`[id="${id}"]`)
      if (await panel.filter({ hasText: /\S/ }).count()) continue
      pending.push({ button, id })
    } catch {
      // A trigger can detach while the page is loading.
    }
  }
  const panels: string[] = []
  for (const { button, id } of pending) {
    try {
      await button.click({ timeout: 1000 })
      const body = page.locator(
        `[id="${id}"]:is([role="region"], [role="tabpanel"]):visible`,
      )
      const deadline = Date.now() + 1000
      for (;;) {
        const timeout = deadline - Date.now()
        if (timeout <= 0) break
        const text = await body.innerText({ timeout })
        if (text.trim()) {
          panels.push(text)
          break
        }
        await page.waitForTimeout(50)
      }
    } catch {
      // Detached or unresponsive controls leave their quotes unconfirmed.
    }
  }
  return panels.join('\n')
}

async function load(
  browser: Browser,
  userAgent: string,
  url: string,
  plain = false,
): Promise<LoadResult> {
  // Some issuers' content security policies block page scripts that read the
  // DOM; bypassCSP and the locator text APIs avoid that.
  const context = await browser.newContext(
    plain
      ? { userAgent: PLAIN_USER_AGENT, javaScriptEnabled: false }
      : { userAgent, bypassCSP: true },
  )
  const page = await context.newPage()
  if (plain)
    // route.fetch sends from Node, not Chrome's network stack, which these
    // firewalls refuse. Stylesheets load so text the page's CSS hides stays
    // hidden.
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
    if (isPdf('', response?.headers()['content-type']))
      return await loadFile(context, url)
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
    // Closed panels can't confirm an offer that must be visible on arrival.
    if (!plain) {
      const panels = await readLazyPanels(page)
      if (panels) text.fullText += '\n' + panels
    }
    return { ok: true, load: text }
  } catch (e) {
    const reason = firstLine(e)
    return isPdf(reason) ? await loadFile(context, url) : { ok: false, reason }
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

// The second read of pages the first couldn't read: full Chromium rather
// than the headless shell, in a window where there's a display (the
// workflows run it under xvfb-run with EARNRATE_HEADED=1), with no plain
// fallback, since a plain read can't confirm what a page shows.
const launch = (fullBrowser: boolean) =>
  fullBrowser
    ? chromium.launch({
        channel: 'chromium',
        headless: process.env.EARNRATE_HEADED !== '1',
      })
    : chromium.launch()

// `sameHostPauseMs`: a wait before a page from the same site as the one
// just read.
export async function fetchSnapshots(
  urls: string[],
  onPage: (s: PageSnapshot) => void = () => undefined,
  sameHostPauseMs = 0,
  loadsPerPage = LOADS_PER_PAGE,
  fullBrowser = false,
): Promise<Map<string, PageSnapshot>> {
  const browser = await launch(fullBrowser)
  const userAgent = await userAgentOf(browser)
  const snapshots = new Map<string, PageSnapshot>()
  let lastHost: string | null = null
  const read = async (url: string): Promise<PageSnapshot> => {
    const host = new URL(url).hostname
    if (host === lastHost && sameHostPauseMs > 0)
      await new Promise((resolve) => setTimeout(resolve, sameHostPauseMs))
    lastHost = host
    const loads: PageLoad[] = []
    let plain = false
    let pdf = false
    let failure: string | null = null
    for (let i = 0; i < loadsPerPage && failure === null; i++) {
      let result = await withDeadline(
        load(browser, userAgent, url, plain),
        PAGE_DEADLINE_MS,
      )
      if (
        !result.ok &&
        !plain &&
        !fullBrowser &&
        loads.length === 0 &&
        refusedAtEdge(result.reason)
      ) {
        plain = true
        const again = await withDeadline(
          load(browser, userAgent, url, true),
          PAGE_DEADLINE_MS,
        )
        result =
          again.ok || again.reason === PDF_NOT_READ
            ? again
            : {
                ok: false,
                reason: `${result.reason} in the browser, and ${again.reason} as plain HTML`,
              }
      }
      if (result.ok) {
        loads.push(result.load)
        // A file's text is the same whichever read fetched it.
        if (result.pdf === true) pdf = true
      } else failure = result.reason
    }
    return failure === null
      ? {
          url,
          ok: true,
          loads,
          ...(plain && !pdf ? { plain: true as const } : {}),
        }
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
