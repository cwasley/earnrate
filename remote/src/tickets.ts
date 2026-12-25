// One step of sign-in handed to the next through the person's own browser: a
// cookie its scripts can't read holds the only key, and the wallet's storage
// holds what it opens, until it's used once or runs out. Neither half opens
// anything alone, and neither is ever in an address or a page.
import { newWalletKey, openText, sealText } from './vault-crypto.ts'
import type { TicketKind, VaultApi } from './vault.ts'

// The pass earnrate.dev asks for before "Get a new recovery code?".
export const PASS_SECONDS = 2 * 60
export const PASS_COOKIE = '__Secure-earnrate-new-code'
// From a typed or shown code to "Connected", as long as a sign-in page lasts.
export const SIGN_IN_SECONDS = 10 * 60

const ID = /^[\w-]{8,64}$/

async function hashOf(secret: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(secret),
  )
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const contextOf = (kind: TicketKind, id: string) => `ticket:${kind}:${id}`

export type NewTicket = { id: string; value: string }

// null when the wallet is gone.
export async function issueTicket(
  vault: VaultApi,
  walletId: string,
  kind: TicketKind,
  content: unknown,
): Promise<NewTicket | null> {
  const id = crypto.randomUUID()
  const secret = newWalletKey()
  return (await storeTicket(vault, { id, secret }, kind, content))
    ? { id, value: `${walletId}.${id}.${secret}` }
    : null
}

// Also puts a used ticket back when the step it was for failed.
export async function storeTicket(
  vault: VaultApi,
  { id, secret }: { id: string; secret: string },
  kind: TicketKind,
  content: unknown,
): Promise<boolean> {
  return vault.putTicket(
    id,
    kind,
    await hashOf(secret),
    await sealText(JSON.stringify(content), secret, contextOf(kind, id)),
    (kind === 'pass' ? PASS_SECONDS : SIGN_IN_SECONDS) * 1000,
  )
}

type Parsed = { walletId: string; id: string; secret: string }

export function parseTicket(value: string | null): Parsed | null {
  const [walletId, id, secret, ...rest] = (value ?? '').split('.')
  return walletId &&
    /^[0-9a-f]{64}$/.test(walletId) &&
    id &&
    ID.test(id) &&
    secret &&
    ID.test(secret) &&
    rest.length === 0
    ? { walletId, id, secret }
    : null
}

export async function useTicket(
  vault: VaultApi,
  { id, secret }: Parsed,
  kind: TicketKind,
): Promise<{ content: unknown } | 'used' | null> {
  const taken = await vault.takeTicket(id, kind, await hashOf(secret))
  if (taken === null || taken === 'used') return taken
  const text = await openText(taken.sealed, secret, contextOf(kind, id))
  return text === null ? null : { content: JSON.parse(text) as unknown }
}

// One cookie per sign-in, so two apps connecting at once don't cross.
const signInCookie = (id: string) => `__Host-earnrate-sign-in-${id}`

export const ticketCookie = ({ id, value }: NewTicket) =>
  `${signInCookie(id)}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=3600`

export const signInCookieName = (id: string | null) =>
  id !== null && ID.test(id) ? signInCookie(id) : null

// Set by earnrate.dev for the sign-in page alone; both are one site.
export const passCookie = (value: string, seconds = PASS_SECONDS) =>
  `${PASS_COOKIE}=${value}; Domain=earnrate.dev; Path=/authorize; HttpOnly; Secure; SameSite=Strict; Max-Age=${String(seconds)}`
export const clearPass = () => passCookie('', 0)
