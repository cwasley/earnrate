import { z } from 'zod'
import type { AccountStore } from '../data/store.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  FIXED_WELCOME_UNSUPPORTED,
  hasFixedWelcomeCredit,
  WalletCardSchema,
} from '../schema/wallet.ts'
import { makeContext } from './context.ts'
import { CardChange, cardInput, makeInputs } from './inputs.ts'
import type { ServerDeps } from './server.ts'
import { importHandler } from './tools/account.ts'
import { walletHandlers, walletListing, type Handler } from './tools/wallet.ts'

// The changes earnrate.dev can make to a synced wallet, by MCP tool name.
// import_wallet replaces it all, with the tool's own confirmation.
export const WALLET_CHANGES = [
  'add_card',
  'restore_card',
  'update_card',
  'remove_card',
  'set_card_history',
  'set_memberships',
  'set_point_values',
  'record_purchase',
  'import_wallet',
] as const
export type WalletChangeName = (typeof WALLET_CHANGES)[number]

export type WalletApiDeps = {
  catalog: Catalog
  store: AccountStore
  today: () => string
}

export type ApiAnswer = { status: number; body: Record<string, unknown> }

const RestoreCard = CardChange.extend({
  bonus: WalletCardSchema.shape.bonus
    .unwrap()
    .refine((bonus) => !bonus.statement_credit, FIXED_WELCOME_UNSUPPORTED),
})

const REFRESH_FOR_BONUS =
  'Refresh this page and try again to keep your welcome bonus terms.'

const ChangeRequest = z.object({
  supportsRestoreCard: z.boolean().optional(),
  tool: z.enum(WALLET_CHANGES),
  input: z.record(z.string(), z.unknown()).optional(),
})

// The hosted wallet over plain HTTP: reads give what list_wallet gives, and
// each change runs the MCP tool's own handler, so the rules and refusals
// can't drift between earnrate.dev and Claude.
export function walletApi(deps: WalletApiDeps) {
  const server: ServerDeps = {
    ...deps,
    savedWallets: 'account',
    llm: null,
    version: '',
  }
  const ctx = makeContext(server)
  const restore: Handler<typeof RestoreCard> = {
    input: RestoreCard,
    run: async ({ bonus, ...args }) =>
      ctx.changed(
        await deps.store.addCard(cardInput(args), deps.today(), bonus),
        `Restored ${ctx.cardName(args.cardId)} (${args.cardId}).`,
        { cardId: args.cardId },
      ),
  }
  const handlers: Record<WalletChangeName, Handler<z.ZodType>> = {
    ...walletHandlers(server, ctx, makeInputs(deps.catalog)),
    restore_card: restore,
    import_wallet: importHandler(deps.catalog, deps.store, ctx),
  }

  async function read(): Promise<ApiAnswer> {
    const found = await walletListing(server, ctx)
    if (typeof found === 'string')
      return { status: 422, body: { error: found } }
    if (hasFixedWelcomeCredit(found.wallet))
      return { status: 422, body: { error: FIXED_WELCOME_UNSUPPORTED } }
    return {
      status: 200,
      body: { wallet: found.wallet, summary: found.summary },
    }
  }

  // `body` is the request's parsed JSON: {"tool": "add_card", "input": {...}}.
  async function change(body: unknown): Promise<ApiAnswer & { tool?: string }> {
    const request = ChangeRequest.safeParse(body)
    if (!request.success)
      return {
        status: 400,
        body: {
          error: `Send one change as {"tool": ..., "input": {...}}, where tool is one of ${WALLET_CHANGES.join(', ')}.`,
        },
      }
    const { tool, input, supportsRestoreCard } = request.data
    // Cached Undo and Combine send progress but omit the saved reward. A
    // 400 or 422 makes old Combine overwrite its local copy even on refusal.
    const bonus = input?.bonus
    if (
      !supportsRestoreCard &&
      tool === 'add_card' &&
      bonus &&
      typeof bonus === 'object' &&
      ('spent' in bonus || input.added !== undefined) &&
      !('points' in bonus || 'dollars' in bonus)
    )
      return { status: 409, tool, body: { error: REFRESH_FOR_BONUS } }
    const handler = handlers[tool]
    const args = handler.input.safeParse(input ?? {})
    if (!args.success)
      return {
        status: 400,
        tool,
        body: {
          error: `Invalid input for ${tool}: ${z.prettifyError(args.error)}`,
        },
      }
    const before = await deps.store.load()
    if (before && hasFixedWelcomeCredit(before))
      return { status: 422, tool, body: { error: FIXED_WELCOME_UNSUPPORTED } }
    if (
      !supportsRestoreCard &&
      tool === 'remove_card' &&
      before?.cards.some((card) => card.id === input?.cardId && card.bonus)
    )
      return { status: 422, tool, body: { error: REFRESH_FOR_BONUS } }
    const result = await handler.run(args.data)
    const text = result.content.map((c) => c.text).join('\n')
    if (result.isError) return { status: 422, tool, body: { error: text } }
    const after = await read()
    return {
      status: after.status,
      tool,
      body:
        after.status === 200 ? { message: text, ...after.body } : after.body,
    }
  }

  return { read, change }
}
