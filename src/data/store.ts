import { bookPurchase, type BookedPurchase } from '../engine/record.ts'
import type { SetupNote } from '../engine/setup.ts'
import type { MerchantResolution, RecordedPurchase } from '../engine/types.ts'
import {
  addToWallet,
  removeFromWallet,
  updateInWallet,
  withMemberships,
  withPastCards,
  withSkippedIssuers,
  withValuations,
  type CardInput,
  type PastCardInput,
  type WalletChange,
} from '../engine/wallet-change.ts'
import { withoutCardNumbers } from '../schema/card-number.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  WALLET_VERSION,
  WalletCardSchema,
  WalletSchema,
  type Wallet,
  type WalletCard,
} from '../schema/wallet.ts'

export const REFRESH_FOR_BONUS =
  'Refresh this page and try again to keep your welcome bonus terms.'

const bonusKeys = WalletCardSchema.shape.bonus.unwrap().keyof().options

export type SetupResult =
  | {
      ok: true
      wallet: Wallet
      created: boolean // there was no saved wallet before
      notes: SetupNote[] // what the changed card still needs
    }
  | { ok: false; error: string }

export type RecordResult =
  ({ ok: true } & BookedPurchase) | { ok: false; error: string }

// Every change goes through the pure rules in src/engine/wallet-change.ts
// and record.ts, so every store behaves the same. A wallet is optional:
// load() returns null when none is saved, and a saved one may have no cards.
export interface WalletStore {
  readonly where: string // for messages: a file path, or "your saved wallet"
  load(): Promise<Wallet | null> // throws when a saved wallet can't be read
  addCard(input: CardInput, today: string): Promise<SetupResult>
  updateCard(input: CardInput, today: string): Promise<SetupResult>
  // With `keep`, the card moves to the card history, closed this month.
  removeCard(
    cardId: string,
    keep?: { today: string } | null,
  ): Promise<SetupResult>
  // The cards the person used to have; [] clears them.
  setPastCards(list: PastCardInput[], today: string): Promise<SetupResult>
  setMemberships(memberships: string[]): Promise<SetupResult>
  // Issuers to leave out of next-card answers; [] clears them.
  setSkippedIssuers(issuers: string[]): Promise<SetupResult>
  // Cents per point by currency id; null goes back to the default.
  setValuations(changes: Record<string, number | null>): Promise<SetupResult>
  record(
    purchase: RecordedPurchase,
    merchant: MerchantResolution,
    country?: string,
  ): Promise<RecordResult>
}

// A saved wallet the user can also replace or delete outright: the hosted
// server's, where there's no file to edit or remove by hand.
export interface AccountStore extends WalletStore {
  addCard(
    input: CardInput,
    today: string,
    savedBonus?: WalletCard['bonus'],
  ): Promise<SetupResult>
  // Synced removals must match the browser's bonus (null for none).
  // A direct MCP removal has no browser snapshot.
  removeCard(
    cardId: string,
    keep?: { today: string } | null,
    expectedBonus?: WalletCard['bonus'] | null,
  ): Promise<SetupResult>
  replace(wallet: Wallet): Promise<SetupResult>
  erase(): Promise<void>
  disconnect(): Promise<void> // signs this app out; the wallet stays
  started(): Promise<string | null> // ISO time, when the wallet began
  codeChanged(): Promise<string | null> // ISO time, in the last 30 days
}

export type JsonBackend = {
  read(): Promise<string | null>
  write(text: string): Promise<void>
  remove(): Promise<void>
}

const failed = (error: string) => ({ ok: false as const, error })

// Memberships and point values can be saved before any card.
export const emptyWallet = (): Wallet =>
  WalletSchema.parse({ version: WALLET_VERSION })

// A wallet stored as JSON text. Writes are serialized within this instance;
// a backend shared across processes must serialize them itself (one Durable
// Object per wallet does).
export class JsonWalletStore implements AccountStore {
  readonly where: string
  private readonly catalog: Catalog
  private readonly backend: JsonBackend
  private queue: Promise<unknown> = Promise.resolve()

  constructor(catalog: Catalog, backend: JsonBackend, where: string) {
    this.catalog = catalog
    this.backend = backend
    this.where = where
  }

  async load(): Promise<Wallet | null> {
    const text = await this.backend.read()
    return text === null
      ? null
      : WalletSchema.parse(withoutCardNumbers(JSON.parse(text)))
  }

  private serialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(() => undefined)
    return run
  }

  private change(
    apply: (wallet: Wallet | null) => WalletChange,
  ): Promise<SetupResult> {
    return this.serialized(async () => {
      const before = await this.load()
      const change = apply(before)
      if (!change.ok) return failed(change.error)
      await this.backend.write(JSON.stringify(change.wallet))
      return {
        ok: true,
        wallet: change.wallet,
        created: before === null,
        notes: change.notes,
      }
    })
  }

  private needsWallet(
    apply: (wallet: Wallet) => WalletChange,
  ): (wallet: Wallet | null) => WalletChange {
    return (wallet) =>
      wallet === null
        ? failed("There's no saved wallet yet. Add a card first to start one.")
        : apply(wallet)
  }

  addCard(
    input: CardInput,
    today: string,
    savedBonus?: WalletCard['bonus'],
  ): Promise<SetupResult> {
    return this.change((w) =>
      addToWallet(this.catalog, w, input, today, savedBonus),
    )
  }

  updateCard(input: CardInput, today: string): Promise<SetupResult> {
    return this.change(
      this.needsWallet((w) => updateInWallet(this.catalog, w, input, today)),
    )
  }

  removeCard(
    cardId: string,
    keep: { today: string } | null = null,
    expectedBonus?: WalletCard['bonus'] | null,
  ): Promise<SetupResult> {
    return this.change(
      this.needsWallet((w) => {
        const held = w.cards.find((card) => card.id === cardId)
        if (
          held &&
          expectedBonus !== undefined &&
          bonusKeys.some((key) => held.bonus?.[key] !== expectedBonus?.[key])
        )
          return failed(REFRESH_FOR_BONUS)
        return removeFromWallet(w, cardId, keep)
      }),
    )
  }

  setPastCards(list: PastCardInput[], today: string): Promise<SetupResult> {
    return this.change((w) =>
      withPastCards(this.catalog, w ?? emptyWallet(), list, today),
    )
  }

  setMemberships(memberships: string[]): Promise<SetupResult> {
    return this.change((w) =>
      withMemberships(this.catalog, w ?? emptyWallet(), memberships),
    )
  }

  setSkippedIssuers(issuers: string[]): Promise<SetupResult> {
    return this.change((w) =>
      withSkippedIssuers(this.catalog, w ?? emptyWallet(), issuers),
    )
  }

  setValuations(changes: Record<string, number | null>): Promise<SetupResult> {
    return this.change((w) =>
      withValuations(this.catalog, w ?? emptyWallet(), changes),
    )
  }

  replace(wallet: Wallet): Promise<SetupResult> {
    return this.change(() => ({ ok: true, wallet, fields: {}, notes: [] }))
  }

  erase(): Promise<void> {
    return this.serialized(() => this.backend.remove())
  }

  // Nothing to sign out of: the backend is the caller's own storage.
  disconnect(): Promise<void> {
    return Promise.resolve()
  }

  // The backend doesn't record when it began.
  started(): Promise<string | null> {
    return Promise.resolve(null)
  }

  codeChanged(): Promise<string | null> {
    return Promise.resolve(null)
  }

  record(
    purchase: RecordedPurchase,
    merchant: MerchantResolution,
    country?: string,
  ): Promise<RecordResult> {
    return this.serialized(async () => {
      const wallet = await this.load()
      if (!wallet) return failed("There's no saved wallet to record it in.")
      if (!wallet.cards.some((c) => c.id === purchase.cardId))
        return failed(`${purchase.cardId} isn't in the wallet.`)
      const booked = bookPurchase(
        this.catalog,
        wallet,
        purchase,
        merchant,
        country,
      )
      if (
        booked.cap ||
        booked.bonus ||
        booked.milestones.length > 0 ||
        booked.credit
      )
        await this.backend.write(JSON.stringify(booked.wallet))
      return { ok: true, ...booked }
    })
  }
}
