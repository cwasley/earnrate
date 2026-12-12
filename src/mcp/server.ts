import { McpServer } from '@modelcontextprotocol/server'
import { MCP_SERVER_NAME } from '../brand.ts'
import type { AccountStore, WalletStore } from '../data/store.ts'
import type { MissLog } from '../merchants/missed.ts'
import type { LlmSession } from '../merchants/fallback.ts'
import type { Catalog } from '../schema/catalog.ts'
import { makeContext } from './context.ts'
import { makeInputs } from './inputs.ts'
import { registerPrompts } from './prompts.ts'
import { registerAccountTools } from './tools/account.ts'
import { registerAnswerTools } from './tools/answers.ts'
import { registerWalletTools } from './tools/wallet.ts'

// Where a saved wallet lives: 'file' is the local YAML file, 'account' the
// hosted server's anonymous wallets, which add export, import and delete.
export type WalletSaving =
  | { savedWallets: 'file'; store: WalletStore }
  | { savedWallets: 'account'; store: AccountStore }

export type ServerDeps = {
  catalog: Catalog
  today: () => string // YYYY-MM-DD
  llm: LlmSession | null // shared across connections, so the call limit holds
  version: string
  // Unrecognized stores, logged on the user's computer; the hosted server
  // has none.
  missed?: MissLog | null
} & WalletSaving

export const ANSWER_TOOLS = [
  'best_card_for_purchase',
  'best_cards_for',
  'simulate_spending',
  'compare_welcome_offers',
  'cheat_sheet',
  'resolve_merchant',
  'search_cards',
]

export const SAVED_WALLET_TOOLS = [
  'list_wallet',
  'record_purchase',
  'add_card',
  'update_card',
  'remove_card',
  'set_card_history',
  'set_memberships',
  'set_point_values',
  'export_wallet',
  'import_wallet',
  'delete_wallet',
  'switch_wallet',
]

// Guidance for the model lives here; tool descriptions only describe
// (tests/mcp-descriptions.test.ts). Some clients keep only the first
// INSTRUCTIONS_KEPT characters, so the paragraphs run from what matters most
// to least and the first three must fit.
export const INSTRUCTIONS_KEPT = 2048

const RECOVERY_CODE: Record<ServerDeps['savedWallets'], string> = {
  file: '',
  account:
    " Never ask for the wallet's recovery code either: it's typed only on earnrate's page.",
}

const SAVING: Record<ServerDeps['savedWallets'], string> = {
  file: 'A saved wallet is only for a user who wants earnrate to remember their cards, track spending caps or welcome bonuses, or record purchases: save it with add_card and the other wallet tools.',
  account:
    "The user signed in to earnrate when they connected it, to an anonymous saved wallet (no email or name). It may have no cards yet; answers then cover every card. The wallet can change outside this conversation when the user signs in again on earnrate's page, so read it with list_wallet rather than from memory.",
}

const WHICH_WALLET: Record<ServerDeps['savedWallets'], string> = {
  file: "This server's saved wallet is a file on the user's computer.",
  account:
    "This server's saved wallet is hosted by earnrate, not a file on the user's computer.",
}

const ACCOUNT: Record<ServerDeps['savedWallets'], string> = {
  file: '',
  account:
    "\n\nTo use a different wallet or start a new one, call switch_wallet, after telling the user it also signs out anyone else connected to this wallet through the same app; the user then connects on earnrate's page with that wallet's recovery code. To change the code, the user opens https://mcp.earnrate.dev/change-code. earnrate.dev and the earnrate command line keep their own separate wallets; export_wallet and import_wallet move one between them, and import_wallet replaces what's saved, so confirm with the user first. Call delete_wallet only when the user asks to delete the wallet: show it with list_wallet, offer export_wallet, and delete once they confirm.",
}

const instructions = (
  savedWallets: ServerDeps['savedWallets'],
) => `earnrate answers which credit card earns the most for a purchase, from each bank's own terms. Anyone can use it without entering anything: with no cards given, best_card_for_purchase, best_cards_for, cheat_sheet, simulate_spending and compare_welcome_offers answer from every card earnrate knows, and that's a complete answer. Never require the user's cards, and don't ask what they spend unless the answer depends on it; simulate_spending assumes typical amounts when none are given and says so. If you're about to pay for something with one of the user's cards, call best_card_for_purchase first to pick the card; earnrate only picks it, and never pays or sees card numbers. Never ask for card numbers, expiry dates or security codes: the wallet lists cards by product id.${RECOVERY_CODE[savedWallets]} earnrate gives information about card terms, not financial, credit or other professional advice.

Personalizing is optional. If the user names their cards, pass them as \`cards\` (ids from search_cards) for that answer; nothing is saved. After answering, offer once to save those cards, and save them with add_card only if the user says yes. When a card needs category picks, memberships like Amazon Prime, activations, enrolled credits or dates, ask the user rather than guessing. When the user asks what to do with their cards (this quarter, or what they're forgetting), call list_wallet: it starts with a to-do list.

For one store or purchase, or which of the user's cards to use, call best_card_for_purchase; cheat_sheet is for everyday kinds of purchase, and best_cards_for ranks every card for a store or category. For whether a card's annual fee is worth it, call search_cards and give its fee line as written. Pass \`country\` when the user is paying abroad or in another currency, \`payment\` only when they say how they're paying, and \`category\` only when sure what kind of business an unknown store is. Give an answer's notes, conditions and warnings with it.

${SAVING[savedWallets]} Before remove_card on a card the user closed, ask once whether to keep it in their card history. set_card_history and set_memberships replace their whole list: read it with list_wallet first and send back what stays.

${WHICH_WALLET[savedWallets]} The earnrate extension on the user's computer and the hosted earnrate connector keep separate wallets with the same tools. If both are connected, say which wallet an answer comes from, and ask the user which one to use before saving or recording anything.${ACCOUNT[savedWallets]}`

export function createEarnrateServer(deps: ServerDeps): McpServer {
  const server = new McpServer(
    {
      name: MCP_SERVER_NAME,
      version: deps.version,
      websiteUrl: 'https://earnrate.dev',
      icons: [
        {
          src: 'https://earnrate.dev/icon-192.png',
          mimeType: 'image/png',
          sizes: ['192x192'],
        },
        {
          src: 'https://earnrate.dev/favicon.svg',
          mimeType: 'image/svg+xml',
          sizes: ['any'],
        },
      ],
    },
    { instructions: instructions(deps.savedWallets) },
  )
  const ctx = makeContext(deps)
  const inputs = makeInputs(deps.catalog)
  registerAnswerTools(server, deps, ctx, inputs)
  registerWalletTools(server, deps, ctx, inputs)
  registerPrompts(server, deps, ctx)
  if (deps.savedWallets === 'account')
    registerAccountTools(server, deps.catalog, deps.store, ctx)
  return server
}
