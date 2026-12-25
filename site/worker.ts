// earnrate.dev is static files; this Worker runs only for /count, /api/*,
// /r, /statement and /app/catalog/*. At /count the page's beacon tallies an event name from EVENTS: it
// keeps no logs and writes only the event and the kind of device to
// Analytics Engine, no IP address, user agent, cookie or id. /api/* is
// opt-in wallet sync with Claude (api.ts), and stores nothing here. /r is
// short report links (reports.ts), the one thing this Worker stores.
// /statement is the statement check's file, sent compressed (statementPage).
import codes from 'earnrate:report-codes'
import { readBody } from '../remote/src/requests.ts'
import { api, type ApiEnv } from './api.ts'
import { deviceOf, isEvent } from './events.ts'
import { reports, type ReportsEnv } from './reports.ts'
import { STATEMENT_GZIP, statementHeaders } from './statement-policy.ts'

type Dataset = {
  writeDataPoint(point: { blobs?: string[]; indexes?: string[] }): void
}
type RateLimit = {
  limit(options: { key: string }): Promise<{ success: boolean }>
}
type Assets = { fetch(request: Request): Promise<Response> }

export type SiteEnv = ApiEnv &
  ReportsEnv & {
    ASSETS: Assets
    USAGE?: Dataset
    LIMITER?: RateLimit // per IP: counts, and opening or deleting report links
  }

const done = () =>
  new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })

export async function count(request: Request, env: SiteEnv): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405 })
  const body = ((await readBody(request, 64)) ?? '').trim()
  if (!isEvent(body)) return done()
  const ip = request.headers.get('cf-connecting-ip')
  if (env.LIMITER && ip && !(await env.LIMITER.limit({ key: ip })).success)
    return done()
  const device = deviceOf(request.headers.get('user-agent') ?? '')
  env.USAGE?.writeDataPoint({ blobs: [body, device], indexes: [body] })
  return done()
}

// The start of the page, where its <meta> policy is, without reading the
// rest of it.
async function pageStart(response: Response): Promise<string> {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined =
    response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  while (text.length < 4096) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  await reader.cancel()
  return text
}

// The statement check, with the headers _headers gives it (its own policy
// and no-transform, which keeps Cloudflare's analytics script off it) and,
// for a browser that takes gzip, the build's gzipped copy: no-transform
// also stops Cloudflare compressing it.
export async function statementPage(
  request: Request,
  env: SiteEnv,
): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return env.ASSETS.fetch(request)
  const plain = await env.ASSETS.fetch(
    new Request(new URL('/statement', request.url)),
  )
  if (plain.status !== 200) return plain
  const gzip = /\bgzip\b/.test(request.headers.get('accept-encoding') ?? '')
  const zipped = gzip
    ? await env.ASSETS.fetch(new Request(new URL(STATEMENT_GZIP, request.url)))
    : null
  if (zipped?.status !== 200) {
    const html = await plain.text()
    return new Response(request.method === 'HEAD' ? null : html, {
      headers: statementHeaders(html),
    })
  }
  const headers = statementHeaders(await pageStart(plain))
  return new Response(request.method === 'HEAD' ? null : zipped.body, {
    headers: { ...headers, 'content-encoding': 'gzip' },
    // The body is already gzipped: sent as it is.
    encodeBody: 'manual',
  } as ResponseInit)
}

// Builds 78–82 bundle both cruise redemption limits but still use the
// shared URL. Never let a shared cache serve one build's file to another.
async function appCatalog(request: Request, env: SiteEnv): Promise<Response> {
  const url = new URL(request.url)
  if (
    /^earnrate\/(?:7[89]|8[0-2]) CFNetwork\//.test(
      request.headers.get('user-agent') ?? '',
    )
  )
    url.pathname = url.pathname.replace(/\.json$/, '.full.json')
  const asset = await env.ASSETS.fetch(new Request(url, request))
  const headers = new Headers(asset.headers)
  headers.set('cache-control', 'no-store')
  return new Response(asset.body, { status: asset.status, headers })
}

// _headers caches these for a year, and Cloudflare sends that with a 404 too.
async function fullCatalog(request: Request, env: SiteEnv): Promise<Response> {
  const asset = await env.ASSETS.fetch(request)
  if (asset.status !== 404) return asset
  const headers = new Headers(asset.headers)
  headers.set('cache-control', 'no-store')
  return new Response(asset.body, { status: 404, headers })
}

export default {
  fetch(request: Request, env: SiteEnv): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname === '/count') return count(request, env)
    if (pathname.startsWith('/api/')) return api(request, env)
    if (pathname === '/r' || pathname.startsWith('/r/'))
      return reports(request, env, codes)
    if (pathname === '/statement') return statementPage(request, env)
    if (/^\/app\/catalog\/[\d.]+\.json$/.test(pathname))
      return appCatalog(request, env)
    if (pathname.startsWith('/app/catalog/')) return fullCatalog(request, env)
    return env.ASSETS.fetch(request)
  },
}
