import { bookPurchase } from '../engine/record.ts'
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
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { fileProblem } from './file-problem.ts'
import { loadWallet } from './load.ts'
import {
  emptyWallet,
  type RecordResult,
  type SetupResult,
  type WalletStore,
} from './store.ts'
import {
  addCardText,
  commitWalletText,
  EMPTY_WALLET_TEXT,
  readWalletText,
  removeCardText,
  setPastCardsText,
  setMembershipsText,
  setTopListText,
  setValuationsText,
  updateCardText,
  writeProgress,
} from './wallet-edit.ts'

type Applied = Extract<WalletChange, { ok: true }>

const failed = (error: string) => ({ ok: false as const, error })
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

const queues = new Map<string, Promise<unknown>>()

// Runs `task` after every earlier task for the same file has settled, so a
// read-modify-write of the wallet never interleaves with another.
function withWalletLock<T>(file: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(file) ?? Promise.resolve()
  const run = previous.then(task, task)
  queues.set(
    file,
    run.catch(() => undefined),
  )
  return run
}

// The wallet as a YAML file (the CLI, the local MCP server and the .mcpb).
// Each change is worked out on the parsed wallet, then spliced into the text,
// which must re-parse to exactly that wallet before it's written, so the
// user's comments survive.
export class FileWalletStore implements WalletStore {
  readonly where: string
  private readonly catalog: Catalog

  constructor(catalog: Catalog, file: string) {
    this.catalog = catalog
    this.where = file
  }

  async load(): Promise<Wallet | null> {
    try {
      return await loadWallet(this.where)
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return null
      const problem = fileProblem(e)
      throw problem === null ? e : new Error(problem, { cause: e })
    }
  }

  private change(
    plan: (wallet: Wallet | null) => WalletChange | string,
    edit: (text: string | null, change: Applied) => string,
  ): Promise<SetupResult> {
    return withWalletLock(this.where, async () => {
      try {
        const { text, wallet } = await readWalletText(this.where)
        const change = plan(wallet)
        if (typeof change === 'string') return failed(change)
        if (!change.ok) return change
        await commitWalletText(this.where, edit(text, change), change.wallet)
        return {
          ok: true,
          wallet: change.wallet,
          created: text === null,
          notes: change.notes,
        }
      } catch (e) {
        return failed(errorText(e))
      }
    })
  }

  // Changing or removing a card needs a wallet file to change.
  private existing(apply: (wallet: Wallet) => WalletChange) {
    return (wallet: Wallet | null) =>
      wallet === null
        ? `No wallet at ${this.where} yet. Add a card first to create it.`
        : apply(wallet)
  }

  addCard(input: CardInput, today: string): Promise<SetupResult> {
    return this.change(
      (wallet) => addToWallet(this.catalog, wallet, input, today),
      (text, change) => addCardText(text, { id: input.id, ...change.fields }),
    )
  }

  updateCard(input: CardInput, today: string): Promise<SetupResult> {
    return this.change(
      this.existing((w) => updateInWallet(this.catalog, w, input, today)),
      (text, change) => updateCardText(text ?? '', input.id, change.fields),
    )
  }

  removeCard(
    cardId: string,
    keep: { today: string } | null = null,
  ): Promise<SetupResult> {
    return this.change(
      this.existing((w) => removeFromWallet(w, cardId, keep)),
      (text, change) => {
        const removed = removeCardText(text ?? '', cardId)
        return keep
          ? setPastCardsText(removed, change.wallet.past_cards ?? [])
          : removed
      },
    )
  }

  setPastCards(list: PastCardInput[], today: string): Promise<SetupResult> {
    return this.change(
      (w) => withPastCards(this.catalog, w ?? emptyWallet(), list, today),
      (text, change) =>
        setPastCardsText(
          text ?? EMPTY_WALLET_TEXT,
          change.wallet.past_cards ?? [],
        ),
    )
  }

  setMemberships(memberships: string[]): Promise<SetupResult> {
    return this.change(
      (w) => withMemberships(this.catalog, w ?? emptyWallet(), memberships),
      (text, change) =>
        setMembershipsText(
          text ?? EMPTY_WALLET_TEXT,
          change.wallet.memberships,
        ),
    )
  }

  setSkippedIssuers(issuers: string[]): Promise<SetupResult> {
    return this.change(
      (w) => withSkippedIssuers(this.catalog, w ?? emptyWallet(), issuers),
      (text, change) =>
        setTopListText(
          text ?? EMPTY_WALLET_TEXT,
          'skipped_issuers',
          change.wallet.skipped_issuers ?? [],
        ),
    )
  }

  setValuations(changes: Record<string, number | null>): Promise<SetupResult> {
    return this.change(
      (w) => withValuations(this.catalog, w ?? emptyWallet(), changes),
      (text) => setValuationsText(text ?? EMPTY_WALLET_TEXT, changes),
    )
  }

  record(
    purchase: RecordedPurchase,
    merchant: MerchantResolution,
    country?: string,
  ): Promise<RecordResult> {
    return withWalletLock(this.where, async () => {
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
      try {
        if (
          booked.cap ||
          booked.bonus ||
          booked.milestones.length > 0 ||
          booked.credit
        )
          await writeProgress(
            this.where,
            booked.cap ? [booked.cap] : [],
            booked.bonus ? [booked.bonus] : [],
            booked.milestones,
            booked.credits,
          )
      } catch (e) {
        return failed(errorText(e))
      }
      return { ok: true, ...booked }
    })
  }
}
