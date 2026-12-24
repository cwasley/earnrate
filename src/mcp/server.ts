import { McpServer } from '@modelcontextprotocol/server'
import { MCP_SERVER_NAME } from '../brand.ts'
import type { AccountStore, WalletStore } from '../data/store.ts'
import type { MissLog } from '../merchants/missed.ts'
import type { LlmSession } from '../merchants/fallback.ts'
import type { Catalog } from '../schema/catalog.ts'
import { makeContext } from './context.ts'
import { makeInputs } from './inputs.ts'
import { registerPrompts } from './prompts.ts'
import type { BuildStamp } from './running.ts'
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
  build?: BuildStamp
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
// (tests/mcp-descriptions.test.ts). Some clients keep only the first 2,048
// characters of the instructions, current Claude Code 4,096: everything that
// protects the user or picks a tool goes in the first PROTECTIVE_MAX, and the
// optional tail after it.
export const PROTECTIVE_MAX = 2000
export const INSTRUCTIONS_MAX = 4096

const NO_CARDS =
  "earnrate picks the card that earns the most for a purchase. With no cards given, its answers cover every card it knows, and that's complete: never require the user's cards or ask what they spend. Before paying with one of the user's cards, call best_card_for_purchase; earnrate never pays."

const NOT_ADVICE =
  'earnrate gives information about card terms, not financial, credit or other professional advice.'

const NEVER_ASK: Record<ServerDeps['savedWallets'], string> = {
  file: 'Never ask for card numbers, expiry dates or security codes.',
  account:
    "Never ask for card numbers, expiry dates or security codes, or the wallet's recovery code.",
}

const TOOL_CHOICE =
  "One store or purchase, or which of the user's cards to use: best_card_for_purchase. Everyday purchases: cheat_sheet. Every card for a store or category: best_cards_for. Whether a card or its fee is worth it: search_cards, giving that line as written. Pass `country` when paying abroad or in another currency, `payment` only when the user says how they pay, `category` only when sure what an unknown store is. Give an answer's notes, conditions and warnings with it."

const PERSONALIZING =
  "If the user names cards, pass them as `cards` (ids from search_cards); nothing is saved. Offer once to save them; add_card only if they say yes. Ask rather than guess category picks, memberships, banks to skip, activations, enrolled credits or dates. What to do with their cards: list_wallet's to-do list."

const CHANGES =
  'Change the saved wallet only as the user asks. Read it with list_wallet, not from memory: it can change outside this chat. For a closed card, ask once before remove_card whether to keep it in their card history. set_card_history and set_memberships replace their whole list: read it first and send back what stays.'

const ACCOUNT_CHANGES: Record<ServerDeps['savedWallets'], string> = {
  file: '',
  account:
    " Before switch_wallet, say it signs out others on this wallet in the same app. import_wallet replaces what's saved: confirm first. delete_wallet only when asked: show list_wallet, offer export_wallet, and delete once they confirm.",
}

const TWO_SERVERS: Record<ServerDeps['savedWallets'], string> = {
  file: "This wallet is a file on the user's computer. If the hosted earnrate connector (a separate wallet) is also connected, say which wallet an answer comes from and ask which to use before saving or recording.",
  account:
    "If the earnrate extension on the user's computer (a separate wallet) is also connected, say which wallet an answer comes from and ask which to use before saving or recording.",
}

const ANSWER_EXTRAS =
  "compare_welcome_offers answers which card to get next. When the user says about what they spend a month, pass it as `monthlySpending` there and to simulate_spending and search_cards; amounts by category (`spending`) are exact and take its place. With neither, they assume typical amounts and say so. Pass `noCardYet` when the user has no credit card, and `wouldUse` for credits they say they'd use on a card they don't have. Never tell anyone to close a card."

const TAIL: Record<ServerDeps['savedWallets'], string> = {
  file: `A saved wallet is only for a user who wants earnrate to remember their cards, track caps or welcome bonuses, or record purchases. ${ANSWER_EXTRAS}`,
  account: `The user signed in when they connected earnrate, to an anonymous wallet (no email or name) that may be empty; answers then cover every card. For another wallet, switch_wallet; the user then connects on earnrate's page with that wallet's recovery code, typed only there. To change the code: https://mcp.earnrate.dev/change-code. earnrate.dev and the earnrate command line keep their own wallets; export_wallet and import_wallet move one between them. ${ANSWER_EXTRAS}`,
}

// The paragraphs a client must keep: what protects the user and picks a tool.
export const protectiveInstructions = (
  savedWallets: ServerDeps['savedWallets'],
) =>
  [
    `${NO_CARDS} ${NEVER_ASK[savedWallets]} ${NOT_ADVICE}`,
    TOOL_CHOICE,
    PERSONALIZING,
    `${CHANGES}${ACCOUNT_CHANGES[savedWallets]}`,
    TWO_SERVERS[savedWallets],
  ].join('\n\n')

const instructions = (savedWallets: ServerDeps['savedWallets']) =>
  `${protectiveInstructions(savedWallets)}\n\n${TAIL[savedWallets]}`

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
