import {
  JsonWalletStore,
  type RecordResult,
  type SetupResult,
} from '../../src/data/store.ts'
import type {
  MerchantResolution,
  RecordedPurchase,
} from '../../src/engine/types.ts'
import type {
  CardInput,
  PastCardInput,
} from '../../src/engine/wallet-change.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import {
  CODE_NOTICE_DAYS,
  CONNECTION_IDLE_DAYS,
  RETENTION_MONTHS,
  UNUSED_NEW_WALLET,
} from './policy.ts'
import { decryptWallet, encryptWallet } from './vault-crypto.ts'

export type VaultStorage = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<boolean>
  deleteAll(): Promise<void>
  setAlarm(scheduledTime: number): Promise<void>
  deleteAlarm(): Promise<void>
}

type Meta = {
  walletId: string
  wrappedKey: string // the wallet key, wrapped by the recovery code
  created: number
  lastUsed: number
  // When the week of the wallet's latest counted use began (ms since 1970).
  // Absent until its first use after weekly counting started.
  activeWeek?: number
  // The wallet this one replaces under a new code, until the new code is used.
  from?: Origin
  // How many times the wallet came back from an unfinished code change. A
  // sign-in from before that no longer counts.
  returns?: number
  codeChanged?: number // when this wallet's code replaced another
}

type Origin = { walletId: string; token: string; claimed?: true }

// A wallet whose code changed, kept until the new code's page has loaded. Its
// 'meta' lives in here instead of under its own key, so everything that needs
// a live wallet, an older Worker included, finds none.
type Parked = { meta: Meta; to: string; token: string; since: number }

export const DELETED =
  'This saved wallet was deleted. Sign in again to start a new one.'
export const MOVING =
  "This wallet's recovery code is being changed, so saves are paused. Try again in a minute; if the code changed, sign in again with the new one."

// How long a wallet stays closed to changes while its code changes. A move
// takes a few calls; this only matters if one stops halfway.
const MOVE_MS = 60 * 1000

// A move in progress (see moveOut). A bare time, an older Worker's format,
// reads as a move no token matches.
type Move = { since: number; token: string }

// A new wallet nobody has used yet is deleted after a week; any use keeps
// it for 13 months from then.
const DAY_MS = 24 * 60 * 60 * 1000
const UNUSED_NEW_WALLET_MS = UNUSED_NEW_WALLET.days * DAY_MS

// Weeks run Sunday to Saturday in UTC, the weeks Analytics Engine's
// toStartOfWeek() groups by, so a week's 'wallet-active-week' rows add up to
// the wallets used that week.
export function weekStart(now: number): number {
  const day = new Date(now)
  return (
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()) -
    day.getUTCDay() * DAY_MS
  )
}

// A step someone's browser is in the middle of (tickets.ts): content only the
// browser's own cookie can open, by the ticket's id. A pass opens once. A
// sign-in opens until the app has it, and a changed code until the person has
// left its page, so either page can be loaded again. A used one keeps nothing
// but the fact, so coming back to its page can say so.
export type TicketKind = 'pass' | 'sign-in' | 'code'
type Ticket = {
  kind: TicketKind
  hash: string
  until: number
  sealed: string | null
  challenge?: string // the PKCE challenge of the sign-in it's for
}
type Tickets = Record<string, Ticket>
const USED_TICKET_MS = 60 * 60 * 1000
// From a pass being used to its move starting (moveOut), at the very most.
const TAP_MS = 5 * 1000
const MAX_TICKETS = 20

// Signed-out sign-in grants: a SHA-256 hash of each grant id, never a token,
// with when the grant would have expired anyway (ms since 1970).
type SignedOut = Record<string, number>

async function grantHash(grantId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(grantId),
  )
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const unexpired = (list: SignedOut, now: number): SignedOut =>
  Object.fromEntries(Object.entries(list).filter(([, until]) => until > now))

const openTickets = (list: Tickets, now: number): Tickets =>
  Object.fromEntries(Object.entries(list).filter(([, t]) => t.until > now))

function retentionEnd(lastUsed: number): number {
  const end = new Date(lastUsed)
  end.setUTCMonth(end.getUTCMonth() + RETENTION_MONTHS)
  return end.getTime()
}

// One saved wallet, encrypted, inside its own Durable Object. Calls run one
// at a time, so concurrent changes can't overwrite each other.
export class WalletVault {
  private readonly storage: VaultStorage
  private readonly catalog: Catalog
  private readonly now: () => number
  private queue: Promise<unknown> = Promise.resolve()

  constructor(storage: VaultStorage, catalog: Catalog, now = Date.now) {
    this.storage = storage
    this.catalog = catalog
    this.now = now
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async touch(): Promise<Meta | null> {
    const meta = await this.storage.get<Meta>('meta')
    if (!meta) return null
    const now = this.now()
    await this.storage.put('meta', { ...meta, lastUsed: now })
    await this.storage.setAlarm(retentionEnd(now))
    return meta
  }

  private storeFor(meta: Meta, walletKey: string): JsonWalletStore {
    return new JsonWalletStore(
      this.catalog,
      {
        read: async () => {
          const sealed = await this.storage.get<string>('wallet')
          return sealed === undefined
            ? null
            : decryptWallet(sealed, walletKey, meta.walletId)
        },
        write: async (text) => {
          await this.storage.put(
            'wallet',
            await encryptWallet(text, walletKey, meta.walletId),
          )
        },
        remove: async () => {
          await this.storage.delete('wallet')
        },
      },
      'your saved wallet',
    )
  }

  // The move in progress, if one started less than a minute ago.
  private async move(): Promise<Move | null> {
    const stored = await this.storage.get<Move | number>('moving')
    if (stored === undefined) return null
    const move =
      typeof stored === 'number' ? { since: stored, token: '' } : stored
    return this.now() - move.since < MOVE_MS ? move : null
  }

  // `whileMoving` is what a change answers while the code changes; reads
  // leave it out and go ahead.
  private withStore<T>(
    walletKey: string,
    missing: T,
    task: (store: JsonWalletStore) => Promise<T>,
    whileMoving?: T,
  ): Promise<T> {
    return this.serialized(async () => {
      const meta = await this.touch()
      if (!meta) return missing
      if (whileMoving !== undefined && (await this.move())) return whileMoving
      return task(this.storeFor(meta, walletKey))
    })
  }

  private change<T>(
    walletKey: string,
    task: (store: JsonWalletStore) => Promise<T>,
  ): Promise<T | ReturnType<typeof failed>> {
    return this.withStore<T | ReturnType<typeof failed>>(
      walletKey,
      failed(),
      task,
      failed(MOVING),
    )
  }

  // False when this wallet already exists.
  create(
    walletId: string,
    wrappedKey: string,
    from?: { walletId: string; token: string },
  ): Promise<boolean> {
    return this.serialized(async () => {
      if (await this.storage.get<Meta>('meta')) return false
      const now = this.now()
      await this.storage.put('meta', {
        walletId,
        wrappedKey,
        created: now,
        lastUsed: now,
        ...(from ? { from, codeChanged: now } : {}),
      } satisfies Meta)
      await this.storage.setAlarm(now + UNUSED_NEW_WALLET_MS)
      return true
    })
  }

  // Any tool call counts as use, so a wallet used only for questions isn't
  // deleted; an app's own setup requests don't. Written at most once a day
  // and once a week, and those writes are the wallet's first use today and
  // this week, which the Worker counts with no id. 'refused' when the wallet
  // is gone or the request's grant was signed out. `returns` is the wallet's
  // count when that grant was made.
  checkIn(
    used: boolean,
    grantId: string | null,
    returns = 0,
  ): Promise<CheckIn> {
    return this.serialized(async (): Promise<CheckIn> => {
      const meta = await this.storage.get<Meta>('meta')
      if (!meta || returns !== (meta.returns ?? 0)) return 'refused'
      const now = this.now()
      const signedOut = await this.storage.get<SignedOut>('signed-out')
      if (signedOut) {
        const kept = unexpired(signedOut, now)
        if (Object.keys(kept).length < Object.keys(signedOut).length)
          await this.storage.put('signed-out', kept)
        if (grantId !== null && (await grantHash(grantId)) in kept)
          return 'refused'
      }
      const tickets = await this.storage.get<Tickets>('tickets')
      if (tickets) {
        const kept = openTickets(tickets, now)
        if (Object.keys(kept).length === 0) await this.storage.delete('tickets')
        else if (Object.keys(kept).length < Object.keys(tickets).length)
          await this.storage.put('tickets', kept)
      }
      const week = weekStart(now)
      const firstToday =
        used &&
        (meta.lastUsed === meta.created || now - meta.lastUsed >= DAY_MS)
      const firstThisWeek = used && meta.activeWeek !== week
      if (firstToday || firstThisWeek) {
        await this.storage.put('meta', {
          ...meta,
          lastUsed: firstToday ? now : meta.lastUsed,
          activeWeek: week,
        })
        if (firstToday) await this.storage.setAlarm(retentionEnd(now))
      }
      return { firstToday, firstThisWeek }
    })
  }

  // Revoking a grant in KV takes a while to reach every location; this
  // refuses it here at once. `expiresAt` (ms) is when the grant would have
  // expired; null when unknown, so the longest an idle grant lasts.
  signOutGrants(
    grants: { id: string; expiresAt: number | null }[],
  ): Promise<void> {
    return this.serialized(async () => {
      if (!(await this.storage.get<Meta>('meta'))) return
      const now = this.now()
      const list = unexpired(
        (await this.storage.get<SignedOut>('signed-out')) ?? {},
        now,
      )
      for (const g of grants)
        list[await grantHash(g.id)] =
          g.expiresAt ?? now + CONNECTION_IDLE_DAYS * DAY_MS
      await this.storage.put('signed-out', list)
      // A browser that stopped syncing can't have a pass or a code waiting.
      const tickets = await this.storage.get<Tickets>('tickets')
      if (tickets)
        await this.storage.put(
          'tickets',
          Object.fromEntries(
            Object.entries(tickets).filter(([, t]) => t.kind === 'sign-in'),
          ),
        )
    })
  }

  // False when the wallet is gone. A new pass replaces the one before it, and
  // none is given while a tap is moving the wallet: its sign-in would take the
  // place of the one that tap has to finish.
  putTicket(
    id: string,
    kind: TicketKind,
    hash: string,
    sealed: string,
    ms: number,
    challenge?: string,
  ): Promise<boolean> {
    return this.serialized(async () => {
      if (!(await this.storage.get<Meta>('meta'))) return false
      const now = this.now()
      const tickets = Object.entries(
        openTickets((await this.storage.get<Tickets>('tickets')) ?? {}, now),
      )
      if (
        kind === 'pass' &&
        ((await this.move()) ||
          tickets.some(
            ([, t]) =>
              t.kind === 'pass' &&
              t.sealed === null &&
              t.until - now > USED_TICKET_MS - TAP_MS,
          ))
      )
        return false
      const kept = tickets.filter(
        ([, t]) => kind !== 'pass' || t.kind !== 'pass',
      )
      await this.storage.put(
        'tickets',
        Object.fromEntries([
          ...kept.slice(1 - MAX_TICKETS),
          [
            id,
            {
              kind,
              hash,
              until: now + ms,
              sealed,
              ...(challenge === undefined ? {} : { challenge }),
            } satisfies Ticket,
          ],
        ]),
      )
      return true
    })
  }

  // A ticket's content: 'used' once a pass was opened or another kind ended,
  // null when it isn't one, ran out or the wallet is gone.
  takeTicket(
    id: string,
    kind: TicketKind,
    hash: string,
  ): Promise<{ sealed: string } | 'used' | null> {
    return this.serialized(async () => {
      if (!(await this.storage.get<Meta>('meta'))) return null
      const now = this.now()
      const tickets = openTickets(
        (await this.storage.get<Tickets>('tickets')) ?? {},
        now,
      )
      const ticket = Object.hasOwn(tickets, id) ? tickets[id] : undefined
      if (ticket?.kind !== kind || ticket.hash !== hash) return null
      if (ticket.sealed === null) return 'used' as const
      if (kind === 'pass') {
        tickets[id] = { ...ticket, sealed: null, until: now + USED_TICKET_MS }
        await this.storage.put('tickets', tickets)
      }
      return { sealed: ticket.sealed }
    })
  }

  // The app has its sign-in, or the person left the page with the code.
  endTicket(kind: TicketKind, challenge: string): Promise<void> {
    return this.serialized(async () => {
      const tickets = await this.storage.get<Tickets>('tickets')
      if (!tickets || !(await this.storage.get<Meta>('meta'))) return
      const until = this.now() + USED_TICKET_MS
      await this.storage.put(
        'tickets',
        Object.fromEntries(
          Object.entries(tickets).map(([id, t]) => [
            id,
            t.kind === kind && t.challenge === challenge
              ? { ...t, sealed: null, until }
              : t,
          ]),
        ),
      )
    })
  }

  async wrappedKey(): Promise<string | null> {
    return (await this.storage.get<Meta>('meta'))?.wrappedKey ?? null
  }

  load(walletKey: string): Promise<Wallet | null> {
    return this.withStore(walletKey, null, (s) => s.load())
  }

  addCard(
    walletKey: string,
    ...args: Parameters<JsonWalletStore['addCard']>
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.addCard(...args))
  }

  updateCard(
    walletKey: string,
    input: CardInput,
    today: string,
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.updateCard(input, today))
  }

  removeCard(
    walletKey: string,
    ...args: Parameters<JsonWalletStore['removeCard']>
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.removeCard(...args))
  }

  setPastCards(
    walletKey: string,
    list: PastCardInput[],
    today: string,
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.setPastCards(list, today))
  }

  setMemberships(
    walletKey: string,
    memberships: string[],
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.setMemberships(memberships))
  }

  setSkippedIssuers(
    walletKey: string,
    issuers: string[],
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.setSkippedIssuers(issuers))
  }

  setValuations(
    walletKey: string,
    changes: Record<string, number | null>,
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.setValuations(changes))
  }

  replace(walletKey: string, wallet: Wallet): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.replace(wallet))
  }

  record(
    walletKey: string,
    purchase: RecordedPurchase,
    merchant: MerchantResolution,
    country?: string,
  ): Promise<RecordResult> {
    return this.change(walletKey, (s) => s.record(purchase, merchant, country))
  }

  // The wallet as it is when its recovery code starts to change, read in the
  // same step that closes it to changes, so a change during the move is
  // refused, not lost. null when the wallet is gone, 'moving' while another
  // move holds it. The token is that move's: reopen(token) undoes it if the
  // move fails, finishMove(token) ends it.
  moveOut(
    walletKey: string,
  ): Promise<{ wallet: Wallet | null; token: string } | 'moving' | null> {
    return this.serialized(async () => {
      const meta = await this.storage.get<Meta>('meta')
      if (!meta) return null
      if (await this.move()) return 'moving' as const
      const wallet = await this.storeFor(meta, walletKey).load()
      const token = crypto.randomUUID()
      await this.storage.put('moving', { since: this.now(), token })
      return { wallet, token }
    })
  }

  reopen(token: string): Promise<void> {
    return this.serialized(async () => {
      if ((await this.move())?.token === token)
        await this.storage.delete('moving')
    })
  }

  // Parks the wallet once it has moved to wallet `to`, only if this move
  // still holds it: 'deleted' when it was deleted meanwhile, 'expired' when
  // the move's minute ran out (it may have taken changes since) or another
  // move took over. Without `to`, as an older Worker calls it, the wallet is
  // deleted.
  finishMove(
    token: string,
    to?: string,
  ): Promise<'finished' | 'deleted' | 'expired'> {
    return this.serialized(async () => {
      const meta = await this.storage.get<Meta>('meta')
      if (!meta) return 'deleted' as const
      if ((await this.move())?.token !== token) return 'expired' as const
      if (to === undefined) {
        await this.erase()
        return 'finished' as const
      }
      const now = this.now()
      // A wallet with cards gets its full 13 months again, like the new one.
      const kept = (await this.storage.get('wallet')) !== undefined
      if (kept) await this.storage.setAlarm(retentionEnd(now))
      // Started together, so a Durable Object stores all of it or none.
      await Promise.all([
        this.storage.put('parked', {
          meta: kept ? { ...meta, lastUsed: now } : meta,
          to,
          token,
          since: now,
        } satisfies Parked),
        this.storage.delete('meta'),
        this.storage.delete('moving'),
      ])
      return 'finished' as const
    })
  }

  // Set while this wallet's code has changed and nothing says the new one was
  // seen. `recent` for a minute: it may still be on its way to the page.
  async parked(): Promise<{
    wrappedKey: string
    to: string
    token: string
    recent: boolean
  } | null> {
    if (await this.storage.get<Meta>('meta')) return null
    const parked = await this.storage.get<Parked>('parked')
    if (!parked) return null
    const { meta, to, token, since } = parked
    return {
      wrappedKey: meta.wrappedKey,
      to,
      token,
      recent: this.now() - since < MOVE_MS,
    }
  }

  // On the new wallet, when the old code is typed: gives it up for good,
  // unless its own code was seen or used. This and claim() run in one object,
  // so only one code wins. What says it was given up is kept until the old
  // wallet is back: one that's merely gone was used, then deleted or changed
  // again, and the old code must stay dead.
  giveUp(token: string): Promise<boolean> {
    return this.serialized(async () => {
      if ((await this.storage.get('given-up')) !== token) {
        const meta = await this.storage.get<Meta>('meta')
        if (
          !meta ||
          meta.from?.token !== token ||
          meta.from.claimed ||
          meta.activeWeek !== undefined
        )
          return false
      }
      await Promise.all([
        this.storage.put('given-up', token),
        this.storage.delete('meta'),
        this.storage.delete('wallet'),
        this.storage.setAlarm(retentionEnd(this.now())),
      ])
      return true
    })
  }

  // On the old wallet, only after giveUp() deleted the new one.
  takeBack(token: string): Promise<void> {
    return this.serialized(async () => {
      const parked = await this.storage.get<Parked>('parked')
      if (parked?.token !== token || (await this.storage.get('meta'))) return
      const { meta } = parked
      await Promise.all([
        this.storage.put('meta', {
          ...meta,
          returns: (meta.returns ?? 0) + 1,
        } satisfies Meta),
        this.storage.delete('parked'),
      ])
    })
  }

  // On the old wallet, once the new code was seen or used.
  forget(token: string): Promise<void> {
    return this.serialized(async () => {
      const parked = await this.storage.get<Parked>('parked')
      if (parked?.token === token && !(await this.storage.get('meta')))
        await this.erase()
    })
  }

  // On the new wallet, when its code is used, or its page says it was seen
  // (with the change's token): from here the old code can't take the wallet
  // back. Gives the old wallet to forget, if it may still be there, and how
  // many times this wallet came back; null when it's gone.
  claim(
    token?: string,
  ): Promise<{ from: Origin | null; returns: number } | null> {
    return this.serialized(async () => {
      const meta = await this.storage.get<Meta>('meta')
      if (!meta || (await this.storage.get('given-up')) !== undefined)
        return null
      if (token !== undefined && meta.from && meta.from.token !== token)
        return null
      if (meta.from && !meta.from.claimed)
        await this.storage.put('meta', {
          ...meta,
          from: { ...meta.from, claimed: true },
        } satisfies Meta)
      return { from: meta.from ?? null, returns: meta.returns ?? 0 }
    })
  }

  // The old wallet is gone.
  claimed(): Promise<void> {
    return this.serialized(async () => {
      const meta = await this.storage.get<Meta>('meta')
      if (!meta?.from?.claimed) return
      const { from: _from, ...rest } = meta
      await this.storage.put('meta', rest)
    })
  }

  // The data first: an alarm left behind finds nothing, but data left without
  // its alarm would never be deleted.
  private async erase(): Promise<void> {
    await this.storage.deleteAll()
    await this.storage.deleteAlarm()
  }

  // When the wallet began, as milliseconds since 1970; null once it's gone.
  async started(): Promise<number | null> {
    return (await this.storage.get<Meta>('meta'))?.created ?? null
  }

  // When the recovery code last changed, for as long as it's worth saying.
  async codeChanged(): Promise<number | null> {
    const at = (await this.storage.get<Meta>('meta'))?.codeChanged
    return at !== undefined && this.now() - at < CODE_NOTICE_DAYS * DAY_MS
      ? at
      : null
  }

  // Everything, including the recovery code's wrapped key.
  destroy(): Promise<void> {
    return this.serialized(() => this.erase())
  }
}

export type CheckIn =
  'refused' | { firstToday: boolean; firstThisWeek: boolean }

const failed = (error = DELETED) => ({ ok: false as const, error })

// What the Worker calls, on a Durable Object stub or a vault in tests.
export type VaultApi = Pick<
  WalletVault,
  | 'create'
  | 'checkIn'
  | 'signOutGrants'
  | 'wrappedKey'
  | 'load'
  | 'addCard'
  | 'updateCard'
  | 'removeCard'
  | 'setPastCards'
  | 'setMemberships'
  | 'setSkippedIssuers'
  | 'setValuations'
  | 'replace'
  | 'record'
  | 'moveOut'
  | 'reopen'
  | 'finishMove'
  | 'parked'
  | 'giveUp'
  | 'takeBack'
  | 'forget'
  | 'claim'
  | 'claimed'
  | 'started'
  | 'putTicket'
  | 'takeTicket'
  | 'endTicket'
  | 'codeChanged'
  | 'destroy'
>

// While a deploy spreads, a wallet's object can still run the version before,
// which lacks the newest methods and does without them.
export async function onNewWallets<T, F>(
  call: () => Promise<T>,
  before: F,
): Promise<T | F> {
  try {
    return await call()
  } catch (e) {
    if (e instanceof Error && /does not implement the method/.test(e.message))
      return before
    throw e
  }
}
