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
}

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
  create(walletId: string, wrappedKey: string): Promise<boolean> {
    return this.serialized(async () => {
      if (await this.storage.get<Meta>('meta')) return false
      const now = this.now()
      await this.storage.put('meta', {
        walletId,
        wrappedKey,
        created: now,
        lastUsed: now,
      } satisfies Meta)
      await this.storage.setAlarm(now + UNUSED_NEW_WALLET_MS)
      return true
    })
  }

  // Any tool call counts as use, so a wallet used only for questions isn't
  // deleted; an app's own setup requests don't. Written at most once a day
  // and once a week, and those writes are the wallet's first use today and
  // this week, which the Worker counts with no id. 'refused' when the wallet
  // is gone or the request's grant was signed out.
  checkIn(used: boolean, grantId: string | null): Promise<CheckIn> {
    return this.serialized(async (): Promise<CheckIn> => {
      const meta = await this.storage.get<Meta>('meta')
      if (!meta) return 'refused'
      const now = this.now()
      const signedOut = await this.storage.get<SignedOut>('signed-out')
      if (signedOut) {
        const kept = unexpired(signedOut, now)
        if (Object.keys(kept).length < Object.keys(signedOut).length)
          await this.storage.put('signed-out', kept)
        if (grantId !== null && (await grantHash(grantId)) in kept)
          return 'refused'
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
    cardId: string,
    keep: { today: string } | null = null,
  ): Promise<SetupResult> {
    return this.change(walletKey, (s) => s.removeCard(cardId, keep))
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

  // Deletes the wallet once it has moved, only if this move still holds it:
  // 'deleted' when it was deleted meanwhile, 'expired' when the move's minute
  // ran out (it may have taken changes since) or another move took over.
  finishMove(token: string): Promise<'finished' | 'deleted' | 'expired'> {
    return this.serialized(async () => {
      if (!(await this.storage.get<Meta>('meta'))) return 'deleted' as const
      if ((await this.move())?.token !== token) return 'expired' as const
      await this.storage.deleteAlarm()
      await this.storage.deleteAll()
      return 'finished' as const
    })
  }

  // When the wallet began, as milliseconds since 1970; null once it's gone.
  async started(): Promise<number | null> {
    return (await this.storage.get<Meta>('meta'))?.created ?? null
  }

  // Everything, including the recovery code's wrapped key.
  destroy(): Promise<void> {
    return this.serialized(async () => {
      await this.storage.deleteAlarm()
      await this.storage.deleteAll()
    })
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
  | 'started'
  | 'destroy'
>
