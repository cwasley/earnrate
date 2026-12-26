import { expect } from 'vitest'
import { SYNC_HEADER } from '../site/api.ts'
import worker, { type SiteEnv } from '../site/worker.ts'
import { deployment, ORIGIN, shownCode, unescape } from './remote-helpers.ts'

export const SITE = 'https://earnrate.dev'
export const TOKENS = '__Secure-earnrate-wallet'
export const SIGN_IN = '__Secure-earnrate-sign-in'
export const PAGE = { [SYNC_HEADER]: '1' }

type Tokens = { access: string; refresh: string; expiresAt: number }

export const decodeTokens = (value: string): Tokens =>
  JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
        c.charCodeAt(0),
      ),
    ),
  ) as Tokens

const encodeTokens = (tokens: Tokens) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(tokens))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

// A browser on earnrate.dev (or the preview), talking to the site Worker,
// whose MCP binding reaches an in-memory hosted server, and to that server's
// own pages. Each host has its cookies, and one set for the whole domain goes
// to both, on its path.
export function browser(
  origin = SITE,
  site = worker,
  d: Pick<
    ReturnType<typeof deployment>,
    'env' | 'fetch' | 'storages' | 'worker'
  > = deployment(),
) {
  const forwarded: Request[] = []
  const env: SiteEnv = {
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
    MCP: {
      fetch: (request) => {
        forwarded.push(request.clone())
        return d.fetch(request)
      },
    },
  }
  const jar = new Map<string, string>()
  const hostedJar = new Map<string, string>()
  const shared = new Map<string, { value: string; path: string }>()
  const tokensSeen = new Set<string>()
  const pageSaw: { body: string; location: string | null }[] = []
  const setCookies: string[] = []

  const cookiesFor = (own: Map<string, string>, path: string) =>
    [
      ...own,
      ...[...shared]
        .filter(([, c]) => path.startsWith(c.path))
        .map(([k, c]) => [k, c.value] as const),
    ]
      .map(([k, v]) => `${k}=${v}`)
      .join('; ')

  function keep(own: Map<string, string>, c: string) {
    const [pair = ''] = c.split(';')
    const at = pair.indexOf('=')
    const name = pair.slice(0, at)
    const value = pair.slice(at + 1)
    const gone = /Max-Age=0\b/.test(c)
    if (/Domain=earnrate\.dev/.test(c)) {
      if (gone) shared.delete(name)
      else shared.set(name, { value, path: /Path=([^;]+)/.exec(c)?.[1] ?? '/' })
    } else if (gone) own.delete(name)
    else own.set(name, value)
    return { name, value }
  }

  async function fetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    const cookies = cookiesFor(jar, path)
    if (cookies) headers.set('cookie', cookies)
    headers.set('cf-connecting-ip', '198.51.100.4')
    const res = await site.fetch(
      new Request(`${origin}${path}`, { ...init, headers, redirect: 'manual' }),
      env,
    )
    for (const c of res.headers.getSetCookie()) {
      setCookies.push(c)
      const { name, value } = keep(jar, c)
      if (name === TOKENS && value) {
        const t = decodeTokens(value)
        tokensSeen.add(t.access)
        tokensSeen.add(t.refresh)
      }
    }
    pageSaw.push({
      body: await res.clone().text(),
      location: res.headers.get('location'),
    })
    return res
  }

  const tokens = () => {
    const value = jar.get(TOKENS)
    return value ? decodeTokens(value) : null
  }
  const setTokens = (t: Tokens) => jar.set(TOKENS, encodeTokens(t))

  // A page or form on mcp.earnrate.dev.
  async function hosted(to: string, fields?: Record<string, string>) {
    const url = new URL(to, ORIGIN)
    const res = await d.fetch(
      new Request(url, {
        headers: {
          cookie: cookiesFor(hostedJar, url.pathname),
          ...(fields
            ? { 'content-type': 'application/x-www-form-urlencoded' }
            : {}),
        },
        ...(fields
          ? { method: 'POST', body: new URLSearchParams(fields).toString() }
          : {}),
        redirect: 'manual',
      }),
    )
    for (const c of res.headers.getSetCookie()) keep(hostedJar, c)
    return res
  }

  // The page at `authorize`, and what answering it leads to.
  async function signInPage(authorize: string) {
    const shown = await hosted(authorize)
    const page = await shown.text()
    const handle = unescape(
      /name="handle" value="([^"]+)"/.exec(page)?.[1] ?? '',
    )
    return {
      status: shown.status,
      page,
      choose: (choice: string, more: Record<string, string> = {}) =>
        hosted(authorize, { handle, choice, ...more }),
    }
  }

  // Follows redirects between the two hosts. Stops at a page, which for
  // earnrate.dev is the redirect to it, and before the step `until` names.
  async function follow(
    res: Response,
    until: (to: URL) => boolean = () => false,
  ) {
    let at = res
    for (let n = 0; n < 10; n++) {
      const location = at.headers.get('location')
      if (location === null || location.includes('#')) return at
      const to = new URL(location, ORIGIN)
      if (until(to)) return at
      at =
        to.origin === origin
          ? await fetch(to.pathname + to.search)
          : await hosted(to.href)
    }
    throw new Error('redirects never end')
  }

  // The button under a code just shown, back to My wallet.
  async function goOn(html: string) {
    const next = unescape(/class="button" href="([^"]+)"/.exec(html)?.[1] ?? '')
    return follow(await hosted(next))
  }

  function comeBack(location: string) {
    const callback = new URL(location)
    expect(callback.origin).toBe(origin)
    return fetch(callback.pathname + callback.search)
  }

  // Connect, then on earnrate's sign-in page start a wallet (or type a
  // code), and come back to the callback.
  async function syncOn(code: string | null = null) {
    const start = await fetch('/api/connect')
    expect(start.status).toBe(302)
    const authorize = start.headers.get('location') ?? ''
    expect(authorize.startsWith(`${ORIGIN}/authorize?`)).toBe(true)
    const { choose } = await signInPage(authorize)
    if (code !== null) {
      const chosen = await choose('recover', { code })
      return {
        back: await comeBack(chosen.headers.get('location') ?? ''),
        code,
      }
    }
    const html = await (await choose('new')).text()
    return { back: await goOn(html), code: shownCode(html) ?? '' }
  }

  // My wallet's "Get a new code", as far as the page asking to go on.
  async function askNewCode() {
    const res = await fetch('/api/new-code', { method: 'POST', headers: PAGE })
    const { location = '' } = (await res.clone().json()) as {
      location?: string
    }
    return { res, location }
  }

  const wallet = (init: RequestInit = {}) =>
    fetch('/api/wallet', {
      ...init,
      headers: { ...PAGE, ...(init.headers as Record<string, string>) },
    })
  const change = (tool: string, input: Record<string, unknown>) =>
    wallet({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool, input }),
    })

  return {
    d,
    env,
    jar,
    hostedJar,
    shared,
    fetch,
    hosted,
    signInPage,
    follow,
    goOn,
    comeBack,
    askNewCode,
    syncOn,
    wallet,
    change,
    tokens,
    setTokens,
    tokensSeen,
    pageSaw,
    setCookies,
    forwarded,
  }
}
