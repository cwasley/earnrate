import { expect } from 'vitest'
import { makeWorker, type Env } from '../remote/src/app.ts'
import { RESOURCE } from '../remote/src/auth.ts'
import { WalletVault, type VaultStorage } from '../remote/src/vault.ts'
import { loadCatalog } from '../src/data/load.ts'
import { TODAY } from './golden/fixtures.ts'

export const ORIGIN = 'https://mcp.earnrate.dev'
export const catalog = await loadCatalog()
export const BUILD = { commit: 'a1b2c3d', dataVersion: '2026.12.12.2' }

export function memoryStorage(): VaultStorage & {
  values: Map<string, unknown>
  alarm: number | null
} {
  const values = new Map<string, unknown>()
  const storage = {
    values,
    alarm: null as number | null,
    get: <T>(key: string) => Promise.resolve(values.get(key) as T | undefined),
    put: (key: string, value: unknown) => {
      values.set(key, structuredClone(value))
      return Promise.resolve()
    },
    delete: (key: string) => Promise.resolve(values.delete(key)),
    deleteAll: () => {
      values.clear()
      return Promise.resolve()
    },
    setAlarm: (at: number) => {
      storage.alarm = at
      return Promise.resolve()
    },
    deleteAlarm: () => {
      storage.alarm = null
      return Promise.resolve()
    },
  }
  return storage
}

// `lag` keeps deleted keys readable, like a revocation that hasn't reached
// every location yet.
export function memoryKv(lag = false) {
  const entries = new Map<string, { value: string; metadata?: unknown }>()
  return {
    get(key: string, options?: { type?: string } | string) {
      const found = entries.get(key)?.value ?? null
      const type = typeof options === 'string' ? options : options?.type
      return Promise.resolve(
        found !== null && type === 'json'
          ? (JSON.parse(found) as unknown)
          : found,
      )
    },
    put(key: string, value: string, options?: { metadata?: unknown }) {
      entries.set(key, { value, metadata: options?.metadata })
      return Promise.resolve()
    },
    delete(key: string) {
      if (!lag) entries.delete(key)
      return Promise.resolve()
    },
    list(options: { prefix?: string } = {}) {
      const keys = [...entries]
        .filter(([k]) => k.startsWith(options.prefix ?? ''))
        .map(([name, e]) => ({ name, metadata: e.metadata }))
      return Promise.resolve({ keys, list_complete: true, cacheStatus: null })
    },
  }
}

// One Worker with its own KV and wallet storage, like a fresh deploy.
export function deployment({ kvLag = false } = {}) {
  const storages = new Map<string, ReturnType<typeof memoryStorage>>()
  const vaults = new Map<string, WalletVault>()
  const worker = makeWorker<Env>(
    { catalog, version: '0.0.0-test', build: BUILD },
    (_env, walletId) => {
      let vault = vaults.get(walletId)
      if (!vault) {
        const storage = memoryStorage()
        storages.set(walletId, storage)
        vault = new WalletVault(storage, catalog)
        vaults.set(walletId, vault)
      }
      return vault
    },
    () => TODAY,
  )
  const env: Env = { OAUTH_KV: memoryKv(kvLag) }
  const ctx = { waitUntil: () => undefined }
  const fetch = (
    input: string | Request,
    init?: RequestInit,
    extra: Partial<Env> = {},
  ) =>
    worker.fetch(
      typeof input === 'string'
        ? new Request(`${ORIGIN}${input}`, init)
        : input,
      { ...env, ...extra },
      ctx,
    )
  return { worker, env, fetch, storages }
}

export const CALLBACK = 'https://claude.ai/api/mcp/auth_callback'

export const unescape = (html: string) =>
  html.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))

export const cookiesOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')

export const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

// The page that ends a sign-in, and the address back to the app on it.
export async function finishSignIn(
  d: Pick<ReturnType<typeof deployment>, 'fetch'>,
  step: Response, // the answer to a choice: a code page, or on to "Connected"
): Promise<string> {
  const to =
    step.headers.get('location') ??
    unescape(
      /class="button" href="([^"]+)"/.exec(await step.clone().text())?.[1] ??
        '',
    )
  if (!to.startsWith('/connected?')) return to
  const res = await d.fetch(to, { headers: { cookie: cookiesOf(step) } })
  return (
    res.headers.get('location') ??
    unescape(/class="return" href="([^"]+)"/.exec(await res.text())?.[1] ?? '')
  )
}

// What Claude does: register, send the user to /authorize, trade the code.
export async function signIn(
  d: ReturnType<typeof deployment>,
  choose: (
    page: string,
    post: (
      fields: Record<string, string>,
      moreCookies?: string,
    ) => Promise<Response>,
    redeem: (code: string | null) => Promise<Response>,
  ) => Promise<string>, // returns the redirect back to Claude
  clientName = 'Claude',
  resource = RESOURCE,
) {
  const registered = await d.fetch('/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: clientName,
      redirect_uris: [CALLBACK],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  expect(registered.status).toBe(201)
  const { client_id: clientId } = (await registered.json()) as {
    client_id: string
  }
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)))
  const challenge = base64url(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    ),
  )
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'state-123',
    scope: 'wallet',
    resource,
  })
  const path = `/authorize?${query.toString()}`
  const shown = await d.fetch(path)
  expect(shown.status).toBe(200)
  const cookie = cookiesOf(shown)
  const page = await shown.text()
  const handle = unescape(/name="handle" value="([^"]+)"/.exec(page)?.[1] ?? '')
  const post = (fields: Record<string, string>, moreCookies = '') =>
    d.fetch(path, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `${cookie}; ${moreCookies}`,
      },
      body: new URLSearchParams({ handle, ...fields }).toString(),
      redirect: 'manual',
    })
  const redeem = (code: string | null) =>
    d.fetch('/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code ?? '',
        redirect_uri: CALLBACK,
        client_id: clientId,
        code_verifier: verifier,
        resource,
      }).toString(),
    })
  const back = new URL(await choose(page, post, redeem))
  expect(back.origin + back.pathname).toBe(CALLBACK)
  expect(back.searchParams.get('state')).toBe('state-123')
  const tokens = await redeem(back.searchParams.get('code'))
  expect(tokens.status).toBe(200)
  return ((await tokens.json()) as { access_token: string }).access_token
}

export async function startWallet(d: ReturnType<typeof deployment>) {
  let code = ''
  const token = await signIn(d, async (_page, post) => {
    const res = await post({ choice: 'new' })
    expect(res.status).toBe(200)
    code = shownCode(await res.clone().text()) ?? ''
    return finishSignIn(d, res)
  })
  return { token, code }
}

export const changeCode = (
  d: ReturnType<typeof deployment>,
  code: string,
  extra: Partial<Env> = {},
) =>
  d.fetch(
    '/change-code',
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code }).toString(),
    },
    extra,
  )

export const shownCode = (html: string) =>
  /<div class="code">([^<]+)<\/div>/.exec(html)?.[1] ?? null
