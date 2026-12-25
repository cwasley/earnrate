import {
  AuthorizationError,
  OAuthAuthorizationServer,
  type AuthRequest,
  type OAuthHelpers,
} from '@cloudflare/workers-oauth-provider'
import {
  changeCodePage,
  changedCodePage,
  codeEndedPage,
  choosePage,
  connectedPage,
  errorPage,
  html,
  newCodePage,
  type Mistake,
  siteCodePage,
  siteNewCodePage,
  stoppedPage,
  sitePage,
  type SiteStart,
} from './pages.ts'
import { CONNECTION_IDLE_DAYS } from './policy.ts'
import { readBody, readCookie } from './requests.ts'
import {
  keysFromCode,
  newRecoveryCode,
  newWalletKey,
  normalizeRecoveryCode,
  unwrapWalletKey,
  wrapWalletKey,
} from './vault-crypto.ts'
import { DELETED, MOVING, onNewWallets, type VaultApi } from './vault.ts'
import {
  clearPass,
  CODE_COOKIE,
  codeCookie,
  issueTicket,
  NEW_CODE_PATH,
  parseTicket,
  PASS_COOKIE,
  pkceChallenge,
  signInCookieName,
  SYNCED_COOKIE,
  syncedCookie,
  ticketCookie,
  useTicket,
} from './tickets.ts'
import { onSiteHost, SITE_CLIENT_ID, withSiteClient } from './site-client.ts'

export const ORIGIN = 'https://mcp.earnrate.dev'
export const SCOPE = 'wallet'
const DAY_SECONDS = 24 * 60 * 60
const NOT_A_CODE =
  "That isn't a recovery code. It's 25 letters and digits, like ABCDE-12345-…"
const CHANGED_ELSEWHERE =
  'This code was changed. Use the new one. Never saw it? Get another at mcp.earnrate.dev/change-code.'
const NO_MATCH = 'No saved wallet matches that recovery code.'
const ALREADY_CHANGED =
  'This code was already changed. Use the new one. Never saw it? Type this code again to get another.'
const MAX_FORM = 8 * 1024
const START_AGAIN = 'Go back to earnrate.dev and tap Get a new code again.'
const NOT_CHANGED = "Couldn't change the code. Your current code still works."
const TOO_LONG = 'That took too long.'
const NOT_SHOWN = "Your new code isn't shown here anymore."
const SYNCED = '/#wallet&sync=on' // My wallet, after a sign-in
const GET_ANOTHER =
  "Didn't save it? Go back to earnrate.dev and get another one."

// Which step of sign-in threw, for the error tally. It carries the step's
// name and the error, never anything the person sent.
export class SignInFailure extends Error {
  readonly step: string
  constructor(step: string, cause: unknown) {
    super('sign-in failed', { cause })
    this.step = step
  }
}

// A sign-in form's fields; empty for anything else or anything too large.
async function readForm(request: Request): Promise<URLSearchParams> {
  const text = await readBody(request, MAX_FORM)
  return new URLSearchParams(text ?? '')
}

const SITE_REDIRECT = {
  description: "Redirect URIs on earnrate.dev are earnrate's own.",
}

// Registrations are stored for months; anything bigger than an app needs
// is refused so they can't fill storage.
function registrationProblem(metadata: Record<string, unknown>) {
  const uris = metadata.redirect_uris
  const name = metadata.client_name
  if (JSON.stringify(metadata).length > 4096)
    return { description: 'Client metadata is too large.' }
  if (Array.isArray(uris) && uris.length > 10)
    return { description: 'Too many redirect URIs.' }
  if (typeof name === 'string' && name.length > 100)
    return { description: 'The client name is too long.' }
  // RFC 7591 names this error for a redirect URI that isn't allowed.
  if (Array.isArray(uris) && uris.some(onSiteHost))
    return { code: 'invalid_redirect_uri', ...SITE_REDIRECT }
  return undefined
}

// /mcp is an alias with its own resource, so connections made there keep
// working.
export const RESOURCE = ORIGIN
export const ALIAS_RESOURCE = `${ORIGIN}/mcp`
const RESOURCES = [RESOURCE, ALIAS_RESOURCE]

export const resourceFor = (pathname: string) =>
  pathname === '/mcp' ? ALIAS_RESOURCE : RESOURCE

const metadataUrl = (resource: string) =>
  `${ORIGIN}/.well-known/oauth-protected-resource${new URL(resource).pathname.replace(/^\/$/, '')}`

// What a grant carries, encrypted by the OAuth library for the token holder.
// `returns` is the wallet's count of that name (vault.ts), left out at zero.
type Grant = { walletId: string; walletKey: string; returns?: number }

// What a sign-in carries from its code to "Connected" (tickets.ts).
type Pending = { request: AuthRequest; app: string | null } & Omit<
  Grant,
  'walletId'
>
// What earnrate.dev's pass carries: the wallet's key, for the sign-in it was
// asked for and no other.
type Pass = { walletKey: string; challenge: string }
// A new code waiting until its page finishes the move and the browser it's for
// is synced again.
type Waiting = { request: AuthRequest; challenge: string; made: Made }

// A wallet copied under a new code, which nothing uses until finishMove.
type Made = {
  code: string
  walletId: string
  walletKey: string
  change: string // what the new code's page proves it loaded with
  old: { walletId: string; token: string }
  remembers: boolean // whether the new wallet knows the old one
}

// Onward with nothing kept: an address here can hold an app's sign-in.
const goTo = (location: string, headers = new Headers()) => {
  headers.set('Location', location)
  headers.set('Cache-Control', 'no-store')
  headers.set('Referrer-Policy', 'no-referrer')
  return new Response(null, { status: 303, headers })
}

// A browser fetching ahead must not take a sign-in's last step.
const fetchedAhead = (request: Request) =>
  /prefetch|prerender/.test(request.headers.get('sec-purpose') ?? '')

export type AuthEnv = { OAUTH_KV: unknown }

// Which kind of app a connection comes from, the only thing usage counts
// say about who asked. Never an app's own name, which it chooses itself.
export type AppKind =
  'claude' | 'chatgpt' | 'site' | 'check' | 'local' | 'other'
export const LIVE_CHECK_CLIENT = 'earnrate live check'
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

const CLAUDE_HOSTS = ['claude.ai', 'claude.com', 'anthropic.com']
const CHATGPT_HOSTS = ['chatgpt.com', 'openai.com']
const onHost = (host: string, domains: string[]) =>
  domains.some((d) => host === d || host.endsWith(`.${d}`))

// The name to call an app on a page: only Claude or ChatGPT, published by
// its own domain and sending access back there. Any other could be lying.
export function trustedName(facts: {
  clientDomain?: string | undefined
  redirectHost: string
}): string | null {
  const from = [facts.clientDomain ?? '', facts.redirectHost]
  if (from.every((h) => onHost(h, CLAUDE_HOSTS))) return 'Claude'
  if (from.every((h) => onHost(h, CHATGPT_HOSTS))) return 'ChatGPT'
  return null
}

export function appKind(client: {
  clientId: string
  redirectUris: string[]
  clientName?: string
}): AppKind {
  if (client.clientName === LIVE_CHECK_CLIENT) return 'check'
  const hosts = [client.clientId, ...client.redirectUris].flatMap((u) => {
    try {
      return [new URL(u).hostname]
    } catch {
      return []
    }
  })
  if (hosts.some((h) => onHost(h, CLAUDE_HOSTS))) return 'claude'
  if (hosts.some((h) => onHost(h, CHATGPT_HOSTS))) return 'chatgpt'
  if (
    client.clientId === SITE_CLIENT_ID &&
    client.redirectUris.length > 0 &&
    client.redirectUris.every(onSiteHost)
  )
    return 'site'
  if (hosts.length > 0 && hosts.every((h) => LOOPBACK.has(h))) return 'local'
  return 'other'
}

export type VaultFor<Env> = (env: Env, walletId: string) => VaultApi

// The OAuth library's tokens are "{userId}:{grantId}:{secret}". Only the
// grant id is read from one, to refuse a signed-out grant in the vault.
function grantIdOf(token: string): string | null {
  const parts = token.split(':')
  return parts.length === 3 && parts[1] ? parts[1] : null
}

export type RevokedGrant = { id: string; expiresAt: number | null } // ms

export function protectedResourceMetadata(resource: string): Response {
  return Response.json({
    resource,
    authorization_servers: [ORIGIN],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'earnrate',
    resource_documentation: 'https://earnrate.dev/',
  })
}

// Sends the client to sign in: earnrate's page, where the user starts or
// reconnects a wallet.
export function challenge(resource: string, invalidToken = false): Response {
  const params = [
    ...(invalidToken ? ['error="invalid_token"'] : []),
    `resource_metadata="${metadataUrl(resource)}"`,
    `scope="${SCOPE}"`,
  ]
  return Response.json(
    {
      error: invalidToken ? 'invalid_token' : 'unauthorized',
      error_description: invalidToken
        ? 'Sign in to earnrate again: start a wallet or reconnect one with its recovery code.'
        : 'Sign in to earnrate: start a wallet or reconnect one with its recovery code.',
    },
    {
      status: 401,
      headers: { 'WWW-Authenticate': `Bearer ${params.join(', ')}` },
    },
  )
}

// The env the OAuth library sees: its KV also holds earnrate.dev's client.
const withClients = <Env extends AuthEnv>(env: Env): Env => ({
  ...env,
  OAUTH_KV: withSiteClient(env.OAUTH_KV),
})

// Which button on earnrate.dev opened the page.
function siteStart(request: Request): SiteStart {
  const start = new URL(request.url).searchParams.get('start')
  return start === 'new' || start === 'code' || start === 'new-code'
    ? start
    : null
}

async function nameOf(
  oauth: OAuthHelpers,
  request: AuthRequest,
): Promise<string | null> {
  try {
    return trustedName(await oauth.describeConsent(request))
  } catch {
    return null
  }
}

type Resent = { resent: string } // the change's token

// The change whose page this browser was sent, so loading that page again
// never undoes it: a day is far past its last try to say it loaded. It opens
// nothing.
const SENT_COOKIE = '__Host-earnrate-code-sent'
const sentCookie = (change: string, seconds = DAY_SECONDS) =>
  `${SENT_COOKIE}=${change}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${String(seconds)}`
const PROOF = /^([0-9a-f]{64})\.([\w-]{36})$/

export function makeAuth<Env extends AuthEnv>(
  vaultFor: VaultFor<Env>,
  onWalletCreated: (env: Env, kind: AppKind) => void = () => undefined,
  // A failed step the person's request still succeeds without.
  onCleanupFailed: (env: Env, path: string, e: SignInFailure) => void = () =>
    undefined,
) {
  const server = new OAuthAuthorizationServer<Env>({
    issuer: ORIGIN,
    resources: RESOURCES,
    defaultResource: RESOURCE,
    scopesSupported: [SCOPE],
    clientIdMetadataDocumentEnabled: true,
    clientRegistrationEndpoint: '/oauth/register',
    clientRegistrationCallback: ({ clientMetadata }) =>
      registrationProblem(clientMetadata),
    accessTokenTTL: 60 * 60,
    // Stays signed in while used; 90 idle days ends it.
    refreshTokenTTL: CONNECTION_IDLE_DAYS * DAY_SECONDS,
    refreshTokenIdleTTL: CONNECTION_IDLE_DAYS * DAY_SECONDS,
  })

  // Either address's token works at either address: they reach the same
  // server, so the audience split only keeps old connections valid.
  async function validate(
    env: Env,
    token: string,
    first: string, // the resource of the address the request came to
  ): Promise<{
    grant: Grant
    clientId: string
    grantId: string | null
  } | null> {
    for (const resource of [first, ...RESOURCES.filter((r) => r !== first)]) {
      const found = await server.validateToken<Grant>(
        resource,
        token,
        withClients(env),
      )
      if (found)
        return found.scope.includes(SCOPE)
          ? {
              grant: found.props,
              clientId: found.clientId,
              grantId: grantIdOf(token),
            }
          : null
    }
    return null
  }

  // Cached per isolate: a client's registration doesn't change.
  const kinds = new Map<string, AppKind>()
  async function clientKind(env: Env, clientId: string): Promise<AppKind> {
    const cached = kinds.get(clientId)
    if (cached) return cached
    let kind: AppKind = 'other'
    try {
      // A client metadata document's id is its URL; no need to fetch it.
      const client = /^https:\/\//.test(clientId)
        ? { clientId, redirectUris: [] }
        : await server.getOAuthApi(withClients(env)).lookupClient(clientId)
      if (client) kind = appKind(client)
    } catch {
      // counted as 'other'
    }
    if (kinds.size >= 1000) kinds.clear()
    kinds.set(clientId, kind)
    return kind
  }

  // `clientId` limits it to one app's connections. A token doesn't say
  // which grant it came from, so every connection that app made to this
  // wallet is signed out (for claude.ai, every account connected to it).
  // Returns the grants it revoked.
  async function signOutEverywhere(
    env: Env,
    walletId: string,
    clientId: string | null = null,
  ): Promise<RevokedGrant[]> {
    const oauth = server.getOAuthApi(withClients(env))
    const revoked: RevokedGrant[] = []
    let cursor: string | undefined
    do {
      const page = await oauth.listUserGrants(
        walletId,
        cursor ? { cursor } : {},
      )
      for (const grant of page.items)
        if (clientId === null || grant.clientId === clientId) {
          await oauth.revokeGrant(grant.id, walletId)
          revoked.push({
            id: grant.id,
            expiresAt:
              grant.expiresAt === undefined ? null : grant.expiresAt * 1000,
          })
        }
      cursor = page.cursor
    } while (cursor)
    return revoked
  }

  // Ends one connection, such as one browser's, and leaves the wallet's
  // other connections alone, even the same app's.
  async function signOutGrant(
    env: Env,
    walletId: string,
    grantId: string,
  ): Promise<void> {
    await server.getOAuthApi(withClients(env)).revokeGrant(grantId, walletId)
  }

  // A client metadata document never passes the registration endpoint, so
  // its redirect URIs meet the earnrate.dev rule here, before the sign-in
  // page is shown. The request's own redirect is checked too: a document can
  // differ between reads. The size limits guard stored registrations, which
  // documents aren't.
  async function parseChecked(
    oauth: OAuthHelpers,
    request: Request,
  ): Promise<AuthRequest> {
    const parsed = await oauth.parseAuthRequest(request)
    if (parsed.clientId === SITE_CLIENT_ID) return parsed
    const client = await oauth.lookupClient(parsed.clientId)
    if (onSiteHost(parsed.redirectUri) || client?.redirectUris.some(onSiteHost))
      throw new AuthorizationError('invalid_request', SITE_REDIRECT)
    return parsed
  }

  function connect(
    oauth: OAuthHelpers,
    request: AuthRequest,
    walletId: string,
    walletKey: string,
    returns = 0,
  ) {
    return oauth.completeAuthorization({
      request,
      userId: walletId,
      metadata: {},
      scope: [SCOPE],
      props: {
        walletId,
        walletKey,
        ...(returns > 0 ? { returns } : {}),
      } satisfies Grant,
      // One wallet can be connected from several apps and accounts.
      revokeExistingGrants: false,
    })
  }

  // What a typed code opens: null for nothing, 'moving' while the wallet's
  // code is being changed. The new code's first use settles a change nothing
  // has yet, before anything is signed in or moved. The old code brings its
  // wallet back only if nothing says the new one's page arrived, and in the
  // browser it was sent to only when `again` names that change (Resent).
  async function unlock(
    env: Env,
    keys: Awaited<ReturnType<typeof keysFromCode>>,
    request: Request,
    again: string | null = null,
  ): Promise<
    { walletKey: string; returns: number } | 'moving' | Resent | null
  > {
    const vault = vaultFor(env, keys.walletId)
    const parked = await onNewWallets(() => vault.parked(), null)
    if (parked) {
      if (!(await unwrapWalletKey(parked.wrappedKey, keys))) return null
      if (parked.recent) return 'moving'
      if (
        again !== parked.token &&
        readCookie(request, SENT_COOKIE) === `${parked.to}.${parked.token}`
      )
        return { resent: parked.token }
      if (!(await vaultFor(env, parked.to).giveUp(parked.token))) {
        await vault.forget(parked.token)
        return null
      }
      await vault.takeBack(parked.token)
      await vaultFor(env, parked.to).destroy()
    }
    const wrapped = await vault.wrappedKey()
    const walletKey = wrapped && (await unwrapWalletKey(wrapped, keys))
    if (!walletKey) return null
    const settled = await settle(env, keys.walletId)
    return settled && { walletKey, returns: settled.returns }
  }

  // Makes a code change final, if this wallet came from one: the old wallet
  // is deleted and its code never works again. Safe to repeat. Null when the
  // wallet is gone.
  async function settle(
    env: Env,
    walletId: string,
    token?: string,
  ): Promise<{ returns: number } | null> {
    const vault = vaultFor(env, walletId)
    const claim = await onNewWallets(() => vault.claim(token), {
      from: null,
      returns: 0,
    })
    if (claim?.from) {
      const { walletId: old, token: change } = claim.from
      await onNewWallets(() => vaultFor(env, old).forget(change), undefined)
      await vault.claimed()
    }
    return claim && { returns: claim.returns }
  }

  // Where a signed-in browser goes next: `/connected`, which only its cookie
  // opens. Null when the wallet is gone.
  async function nextStep(
    env: Env,
    approved: { request: AuthRequest; headers: Headers },
    walletId: string,
    signedIn: Omit<Pending, 'request'>,
  ): Promise<string | null> {
    const { request, headers } = approved
    const ticket = await onNewWallets(
      () =>
        issueTicket(
          vaultFor(env, walletId),
          walletId,
          'sign-in',
          { request, ...signedIn } satisfies Pending,
          request.codeChallenge,
        ),
      'none' as const,
    )
    if (ticket === null) return null
    if (ticket === 'none') {
      const oauth = server.getOAuthApi(withClients(env))
      const { walletKey, returns } = signedIn
      return (await connect(oauth, request, walletId, walletKey, returns))
        .redirectTo
    }
    headers.append('Set-Cookie', ticketCookie(ticket))
    return `/connected?t=${ticket.id}`
  }

  // The first page: earnrate.dev's own by the button pressed there, or the
  // question for any other app.
  async function firstPage(
    oauth: OAuthHelpers,
    request: Request,
    parsed: AuthRequest,
    handle: string,
    mistake: Mistake | null = null,
  ): Promise<string> {
    if (parsed.clientId === SITE_CLIENT_ID)
      return sitePage(
        siteStart(request),
        new URL(parsed.redirectUri).origin,
        handle,
        mistake,
      )
    const facts = await oauth.describeConsent(parsed)
    return choosePage(facts, trustedName(facts), handle, mistake)
  }

  // Shows the page again after a wrong code. The form posts back to the
  // authorize URL, so its query still describes the request.
  async function chooseAgain(
    env: Env,
    request: Request,
    handle: string,
    mistake: Mistake,
  ): Promise<Response> {
    const oauth = server.getOAuthApi(withClients(env))
    const again = await parseChecked(
      oauth,
      new Request(request.url, { method: 'GET' }),
    )
    return html(await firstPage(oauth, request, again, handle, mistake), 400)
  }

  async function authorizePage(
    request: Request,
    env: Env,
    at: (step: string) => void,
  ): Promise<Response> {
    const oauth = server.getOAuthApi(withClients(env))
    if (request.method === 'GET') {
      at('page')
      const parsed = await parseChecked(oauth, request)
      if (
        parsed.clientId === SITE_CLIENT_ID &&
        siteStart(request) === 'new-code' &&
        !parseTicket(readCookie(request, PASS_COOKIE))
      )
        return html(errorPage(TOO_LONG, START_AGAIN), 400)
      const consent = await oauth.beginConsent(parsed)
      return html(
        await firstPage(oauth, request, parsed, consent.handle),
        200,
        consent.headers,
      )
    }
    if (request.method !== 'POST')
      return new Response('Method not allowed', { status: 405 })

    const form = await readForm(request)
    const field = (name: string) => form.get(name) ?? ''
    const handle = field('handle')
    const choice = form.get('choice')

    if (choice === 'deny') {
      at('deny')
      const denied = await oauth.denyConsent(request, handle)
      return new Response(null, { status: 302, headers: denied.headers })
    }

    if (choice === 'new') {
      at('new-consent')
      const approved = await oauth.approveConsent(request, handle, {
        scope: [SCOPE],
      })
      const code = newRecoveryCode()
      const keys = await keysFromCode(code)
      const walletKey = newWalletKey()
      at('new-vault')
      const created = await vaultFor(env, keys.walletId).create(
        keys.walletId,
        await wrapWalletKey(walletKey, keys),
      )
      if (!created)
        return html(errorPage("Couldn't start a wallet. Try again."), 500)
      at('new-connect')
      onWalletCreated(env, await clientKind(env, approved.request.clientId))
      const app = await nameOf(oauth, approved.request)
      const next = await nextStep(env, approved, keys.walletId, {
        app,
        walletKey,
      })
      if (next === null)
        return html(errorPage("Couldn't start a wallet. Try again."), 500)
      return html(
        approved.request.clientId === SITE_CLIENT_ID
          ? siteCodePage(code, next)
          : newCodePage(code, next, app),
        200,
        approved.headers,
      )
    }

    if (choice === 'new-code') {
      at('new-code-consent')
      const approved = await oauth.approveConsent(request, handle, {
        scope: [SCOPE],
      })
      const pass = parseTicket(readCookie(request, PASS_COOKIE))
      approved.headers.append('Set-Cookie', clearPass())
      const refuse = (error: string, status: number) =>
        html(errorPage(error, START_AGAIN), status, approved.headers)
      if (!pass || approved.request.clientId !== SITE_CLIENT_ID)
        return refuse(TOO_LONG, 400)
      at('new-code-pass')
      const old = vaultFor(env, pass.walletId)
      const used = await useTicket(old, pass, 'pass')
      if (used === null || used === 'used') return refuse(TOO_LONG, 400)
      const { walletKey, challenge } = used.content as Pass
      if (challenge !== approved.request.codeChallenge)
        return refuse(TOO_LONG, 400)
      at('new-code-move')
      const headers = approved.headers
      const made = await startMove(env, pass.walletId, walletKey)
      if (made === 'moving') return refuse(MOVING, 409)
      if (made === 'failed') return refuse(NOT_CHANGED, 500)
      if (made === 'gone') return refuse(DELETED, 410)
      const ticket =
        made.remembers &&
        (await onNewWallets(
          () =>
            issueTicket(
              vaultFor(env, made.walletId),
              made.walletId,
              'code',
              { request: approved.request, challenge, made } satisfies Waiting,
              challenge,
            ),
          null,
        ))
      if (!ticket) {
        await undoMove(env, made)
        return refuse(NOT_CHANGED, 500)
      }
      // The old wallet is given up only once the browser comes back with this
      // cookie (newCodeStep), so an answer lost here changes nothing.
      headers.append('Set-Cookie', codeCookie(ticket.value))
      headers.append('Set-Cookie', sentCookie(made.change))
      return goTo(NEW_CODE_PATH, headers)
    }

    if (choice === 'recover') {
      const row = form.get('row') === 'site' ? 'site' : 'app'
      const wrong = (error: string) =>
        chooseAgain(env, request, handle, { error, row })
      const code = normalizeRecoveryCode(field('code'))
      if (!code) return wrong(NOT_A_CODE)
      const keys = await keysFromCode(code)
      at('recover-vault')
      const opened = await unlock(env, keys, request)
      if (!opened) return wrong(NO_MATCH)
      if (opened === 'moving') return wrong(MOVING)
      if ('resent' in opened) return wrong(CHANGED_ELSEWHERE)
      at('recover-consent')
      const approved = await oauth.approveConsent(request, handle, {
        scope: [SCOPE],
      })
      at('recover-connect')
      if (approved.request.clientId !== SITE_CLIENT_ID) {
        const next = await nextStep(env, approved, keys.walletId, {
          app: await nameOf(oauth, approved.request),
          ...opened,
        })
        if (next === null) return html(errorPage(DELETED), 410)
        approved.headers.set('Location', next)
        return new Response(null, { status: 303, headers: approved.headers })
      }
      const { redirectTo } = await connect(
        oauth,
        approved.request,
        keys.walletId,
        opened.walletKey,
        opened.returns,
      )
      approved.headers.set('Location', redirectTo)
      return new Response(null, { status: 302, headers: approved.headers })
    }

    return html(errorPage('Choose to start a wallet or connect one.'), 400)
  }

  // The end of every sign-in. Its address holds nothing: only the browser's
  // cookie opens it, and only then is the app's one-time sign-in made. Loaded
  // again, it says Connected once the app has used one, and until then makes
  // another: the same one sent twice would sign the app out. `now` goes
  // straight on, for a page whose own was already sent.
  async function connectedStep(
    request: Request,
    env: Env,
    at: (step: string) => void,
  ): Promise<Response> {
    if (request.method !== 'GET')
      return new Response('Method not allowed', { status: 405 })
    if (fetchedAhead(request)) return new Response(null, { status: 503 })
    const params = new URL(request.url).searchParams
    const name = signInCookieName(params.get('t'))
    const ticket = parseTicket(name && readCookie(request, name))
    if (!ticket) return html(errorPage(TOO_LONG), 400)
    at('ticket')
    const used = await useTicket(
      vaultFor(env, ticket.walletId),
      ticket,
      'sign-in',
    )
    if (used === 'used') return html(connectedPage(null))
    if (used === null) return html(errorPage(TOO_LONG), 400)
    at('claim')
    if (!(await settle(env, ticket.walletId)))
      return html(errorPage(DELETED), 410)
    at('connect')
    const { request: asked, app, walletKey, returns } = used.content as Pending
    const { redirectTo: to } = await connect(
      server.getOAuthApi(withClients(env)),
      asked,
      ticket.walletId,
      walletKey,
      returns,
    )
    return asked.clientId === SITE_CLIENT_ID || params.has('now')
      ? goTo(to)
      : html(connectedPage(to, app))
  }

  // Where a synced browser's new code is shown, only once earnrate.dev has
  // signed that browser in to the wallet's new place: until its cookie says so,
  // this finishes the move and sends it there first, so whoever sees the code,
  // the browser can still replace it. Loaded again, it goes on from wherever it
  // stopped. `done` leaves the page for good, and again, or late, just leaves.
  async function newCodeStep(
    request: Request,
    env: Env,
    at: (step: string) => void,
  ): Promise<Response> {
    if (request.method !== 'GET')
      return new Response('Method not allowed', { status: 405 })
    if (fetchedAhead(request)) return new Response(null, { status: 503 })
    const params = new URL(request.url).searchParams
    const over = () =>
      params.has('done')
        ? goTo(`https://earnrate.dev${SYNCED}`)
        : html(errorPage(NOT_SHOWN, GET_ANOTHER), 400)
    const ticket = parseTicket(readCookie(request, CODE_COOKIE))
    if (!ticket) return over()
    at('ticket')
    const vault = vaultFor(env, ticket.walletId)
    const opened = await useTicket(vault, ticket, 'code')
    if (opened === null || opened === 'used') return over()
    const { request: asked, challenge, made } = opened.content as Waiting
    const verifier = readCookie(request, SYNCED_COOKIE)
    if (verifier === null || (await pkceChallenge(verifier)) !== challenge) {
      if (params.has('failed')) return html(stoppedPage(), 503)
      at('move')
      const moved = await finishMove(env, made, '/new-code')
      if (moved === 'deleted') return html(errorPage(DELETED, START_AGAIN), 410)
      if (moved === 'failed')
        return html(errorPage(NOT_CHANGED, START_AGAIN), 500)
      at('connect')
      const oauth = server.getOAuthApi(withClients(env))
      const { redirectTo } = await connect(
        oauth,
        asked,
        made.walletId,
        made.walletKey,
      )
      return goTo(redirectTo)
    }
    if (!params.has('done'))
      return html(
        siteNewCodePage(made.code, `${NEW_CODE_PATH}?done`, made.change),
        200,
        undefined,
        { posts: true },
      )
    at('claim')
    await settle(env, ticket.walletId)
    await vault.endTicket('code', challenge)
    const headers = new Headers()
    headers.append('Set-Cookie', codeCookie('', 0))
    headers.append('Set-Cookie', syncedCookie('', 0))
    return goTo(`${new URL(asked.redirectUri).origin}${SYNCED}`, headers)
  }

  const authorize = (request: Request, env: Env) =>
    signInPage(authorizePage, request, env)
  const connected = (request: Request, env: Env) =>
    signInPage(connectedStep, request, env)
  const newCode = (request: Request, env: Env) =>
    signInPage(newCodeStep, request, env)

  async function signInPage(
    show: typeof authorizePage,
    request: Request,
    env: Env,
  ): Promise<Response> {
    let step = 'form'
    try {
      return await show(request, env, (s) => {
        step = s
      })
    } catch (e) {
      if (!(e instanceof AuthorizationError)) throw new SignInFailure(step, e)
      if (e.redirectTo) return Response.redirect(e.redirectTo, 302)
      return html(errorPage(e.description), 400)
    }
  }

  // The wallet moves to a new object under a new code and a new key; the old
  // object is parked, which signs out every app connected to it. The old
  // wallet is closed to changes from the moment it's read, so a card saved
  // during the move is refused, not lost. It's deleted as soon as the page with
  // the new code has loaded (seen); until then the old code brings it back, in
  // case that page never arrived. startMove only makes the copy: finishMove
  // gives up the old wallet, within the minute it's closed, and can be repeated.
  async function startMove(
    env: Env,
    oldId: string,
    oldKey: string,
  ): Promise<Made | 'gone' | 'moving' | 'failed'> {
    const oldVault = vaultFor(env, oldId)
    const moving = await oldVault.moveOut(oldKey)
    if (!moving) return 'gone'
    if (moving === 'moving') return 'moving'
    const code = newRecoveryCode()
    const keys = await keysFromCode(code)
    const walletKey = newWalletKey()
    const vault = vaultFor(env, keys.walletId)
    // An object still on the version before wouldn't remember the old wallet,
    // so nothing could delete it later: it's deleted at the end of the move.
    const remembers = await onNewWallets(
      async () => (await vault.parked()) === null,
      false,
    )
    const old = { walletId: oldId, token: moving.token }
    if (
      !(await vault.create(
        keys.walletId,
        await wrapWalletKey(walletKey, keys),
        old,
      ))
    ) {
      await oldVault.reopen(moving.token)
      return 'failed'
    }
    const made: Made = {
      code,
      walletId: keys.walletId,
      walletKey,
      change: `${keys.walletId}.${moving.token}`,
      old,
      remembers,
    }
    if (moving.wallet && !(await vault.replace(walletKey, moving.wallet)).ok) {
      await undoMove(env, made)
      return 'failed'
    }
    return made
  }

  async function undoMove(env: Env, { walletId, old }: Made): Promise<void> {
    await vaultFor(env, walletId).destroy()
    await vaultFor(env, old.walletId).reopen(old.token)
  }

  async function finishMove(
    env: Env,
    made: Made,
    path: string,
  ): Promise<'moved' | 'deleted' | 'failed'> {
    const { walletId, old, remembers } = made
    const finished = await vaultFor(env, old.walletId).finishMove(
      old.token,
      remembers ? walletId : undefined,
    )
    if (finished !== 'finished') {
      // A new code already seen or used means the move finished before, and its
      // wallet is the only one: never delete that.
      if (remembers && !(await vaultFor(env, walletId).giveUp(old.token)))
        return 'moved'
      await undoMove(env, made)
      return finished === 'deleted' ? 'deleted' : 'failed'
    }
    try {
      await signOutEverywhere(env, old.walletId)
    } catch (e) {
      cleanupFailed(env, path, 'change-sign-out', e)
    }
    return 'moved'
  }

  // The wallet has moved: nothing here may stop the new code being shown.
  function cleanupFailed(env: Env, path: string, step: string, e: unknown) {
    try {
      onCleanupFailed(env, path, new SignInFailure(step, e))
    } catch {
      // Counting is all that was lost.
    }
  }

  async function changeCode(request: Request, env: Env): Promise<Response> {
    if (request.method === 'GET') return html(changeCodePage())
    if (request.method !== 'POST')
      return new Response('Method not allowed', { status: 405 })
    const form = await readForm(request)
    const code = normalizeRecoveryCode(form.get('code') ?? '')
    if (!code) return html(changeCodePage(NOT_A_CODE), 400)
    const oldKeys = await keysFromCode(code)
    const opened = await unlock(env, oldKeys, request, form.get('again'))
    if (!opened) return html(changeCodePage(NO_MATCH), 400)
    if (opened === 'moving') return html(changeCodePage(MOVING), 409)
    if ('resent' in opened)
      return html(changeCodePage(ALREADY_CHANGED, opened.resent), 409)
    const made = await startMove(env, oldKeys.walletId, opened.walletKey)
    if (made === 'gone') return html(changeCodePage(NO_MATCH), 400)
    if (made === 'moving') return html(changeCodePage(MOVING), 409)
    const moved =
      made === 'failed' ? made : await finishMove(env, made, '/change-code')
    if (made === 'failed' || moved === 'failed')
      return html(errorPage(NOT_CHANGED, 'Try again in a few minutes.'), 500)
    if (moved === 'deleted') return html(changeCodePage(DELETED), 410)
    return html(
      changedCodePage(made.code, made.change),
      200,
      new Headers({ 'Set-Cookie': sentCookie(made.change) }),
      { posts: true },
    )
  }

  // The pass earnrate.dev's own Worker asks for with this browser's sign-in,
  // for one sign-in page it's about to open. Null for any other app.
  async function newCodePass(
    env: Env,
    clientId: string,
    grant: Grant,
    challenge: unknown,
  ): Promise<string | null> {
    if (clientId !== SITE_CLIENT_ID) return null
    if (typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge))
      return null
    const ticket = await issueTicket(
      vaultFor(env, grant.walletId),
      grant.walletId,
      'pass',
      { walletKey: grant.walletKey, challenge } satisfies Pass,
    )
    return ticket?.value ?? null
  }

  // The page with the new code, saying it loaded: its script does, or its
  // button with scripts off. The proof is only on that page, so nothing else
  // can say it, and it opens nothing.
  async function seen(request: Request, env: Env): Promise<Response> {
    if (request.method !== 'POST')
      return new Response('Method not allowed', { status: 405 })
    const proof = (await readForm(request)).get('seen') ?? ''
    const [, walletId, token] = PROOF.exec(proof) ?? []
    const settled =
      walletId && token ? await settle(env, walletId, token) : null
    const headers = new Headers(
      settled ? { 'Set-Cookie': sentCookie('', 0) } : {},
    )
    if (request.headers.get('accept')?.includes('text/html'))
      return html(codeEndedPage(settled !== null), settled ? 200 : 410, headers)
    return new Response(null, { status: settled ? 204 : 410, headers })
  }

  // The OAuth library's own endpoints. A sign-in the app has now used is over,
  // so its page stops sending (connectedStep).
  async function oauthFetch(
    request: Request,
    env: Env,
    ctx: ExecutionContextLike,
  ): Promise<Response> {
    const form =
      request.method === 'POST' &&
      new URL(request.url).pathname === '/oauth/token'
        ? new URLSearchParams(await request.clone().text())
        : null
    const response = await server.fetch(request, withClients(env), ctx as never)
    const walletId = form?.get('code')?.split(':')[0]
    const verifier = form?.get('code_verifier')
    if (response.ok && walletId && verifier)
      try {
        const challenge = await pkceChallenge(verifier)
        await onNewWallets(
          () => vaultFor(env, walletId).endTicket('sign-in', challenge),
          undefined,
        )
      } catch (e) {
        cleanupFailed(env, '/oauth/token', 'end-ticket', e)
      }
    return response
  }

  return {
    authorize,
    connected,
    newCode,
    newCodePass,
    settle,
    changeCode,
    seen,
    validate,
    clientKind,
    signOutEverywhere,
    signOutGrant,
    fetch: oauthFetch,
  }
}

export type ExecutionContextLike = {
  waitUntil(promise: Promise<unknown>): void
}
