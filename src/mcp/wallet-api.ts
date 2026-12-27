import { z } from 'zod'
import { REFRESH_FOR_BONUS, type AccountStore } from '../data/store.ts'
import { deviceDay } from '../engine/periods.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate, KebabId } from '../schema/common.ts'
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

// Only earnrate.dev gives them, when putting back a card it removed or
// combining two wallets. Claude's tools don't take them.
const { chosen, next_chosen: nextChosen } = WalletCardSchema.shape
const AddCard = CardChange.extend({ chosen, nextChosen })
const RestoreCard = AddCard.extend({
  bonus: WalletCardSchema.shape.bonus
    .unwrap()
    .refine((bonus) => !bonus.statement_credit, FIXED_WELCOME_UNSUPPORTED),
})

const ChangeRequest = z.object({
  supportsRestoreCard: z.boolean().optional(),
  tool: z.enum(WALLET_CHANGES),
  input: z.record(z.string(), z.unknown()).optional(),
})

// The hosted wallet over plain HTTP: reads give what list_wallet gives, and
// each change runs the MCP tool's own handler, so the rules and refusals
// can't drift between earnrate.dev and Claude.
export function walletApi(deps: WalletApiDeps) {
  const inputs = makeInputs(deps.catalog)
  const own = walletApiOn(deps, inputs)
  return {
    read: own.read,
    // A change is made on the browser's day: at 10 pm in California on a
    // quarter's last day, the server's own is already in the next.
    change: (body: unknown) => {
      const sent = typeof body === 'object' && body !== null && 'day' in body
      const day = deviceDay(sent ? body.day : null, deps.today())
      return day === deps.today()
        ? own.change(body)
        : walletApiOn({ ...deps, today: () => day }, inputs).change(body)
    },
  }
}

function walletApiOn(
  deps: WalletApiDeps,
  inputs: ReturnType<typeof makeInputs>,
) {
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
  const tools = walletHandlers(server, ctx, inputs)
  const add: Handler<typeof AddCard> = {
    input: AddCard,
    run: (args) => tools.add_card.run(args),
  }
  const RemoveCard = tools.remove_card.input.extend({
    // A cached tab without a snapshot can only remove a plain card.
    expectedBonus: WalletCardSchema.shape.bonus.nullable().default(null),
  })
  const remove: Handler<typeof RemoveCard> = {
    input: RemoveCard,
    run: ({ expectedBonus, ...args }) =>
      tools.remove_card.run(args, expectedBonus),
  }
  // Card Settings corrects a date with keepTerms, so the terms come from the
  // wallet as stored here. Claude's update_card doesn't take it.
  const DateCorrection = CardChange.shape.bonus
    .unwrap()
    .unwrap()
    .extend({
      keepTerms: z.literal(true).optional(),
    })
  const UpdateCard = tools.update_card.input.extend({
    bonus: DateCorrection.nullable().optional(),
    nextChosen,
    // Settings' chips, cleared to pick others one at a time.
    pickStarts: z.record(KebabId, IsoDate).optional(),
  })
  const update: Handler<typeof UpdateCard> = {
    input: UpdateCard,
    run: (args) => tools.update_card.run(args),
  }
  const handlers: Record<WalletChangeName, Handler<z.ZodType>> = {
    ...tools,
    add_card: add,
    update_card: update,
    remove_card: remove,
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
    // A tab that can restore a bonus but omits its snapshot could bring
    // back terms another writer cleared, even if the card is plain now.
    if (
      tool === 'remove_card' &&
      supportsRestoreCard &&
      input?.expectedBonus === undefined
    )
      return { status: 422, tool, body: { error: REFRESH_FOR_BONUS } }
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
