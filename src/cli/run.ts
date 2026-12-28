import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CLI_NAME,
  CONFIG_DIR,
  LLM_ENV_VAR,
  LLM_MAX_CALLS_ENV_VAR,
  LLM_MODEL_ENV_VAR,
  MERCHANT_CACHE_ENV_VAR,
  WALLET_ENV_VAR,
} from '../brand.ts'
import { unknownCards, walletProblems } from '../data/integrity.ts'
import {
  loadCatalog,
  loadWallet,
  unreadableWalletText,
  walletPath,
} from '../data/load.ts'
import { costcoTravelLines } from '../engine/costco-travel.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../engine/explore.ts'
import { effectiveMemberships } from '../engine/memberships.ts'
import { findPort, PORT_TEXT } from '../engine/ports.ts'
import {
  profileText,
  savedValueIds,
  VALUATION_PROFILES,
  withValuationProfile,
} from '../engine/profiles.ts'
import { noteOnly, recommend } from '../engine/recommend.ts'
import { walletFromCards } from '../engine/transient.ts'
import type { MerchantResolution, Purchase } from '../engine/types.ts'
import { formatExploration } from '../format/explore.ts'
import {
  formatRecommendation,
  plain,
  type Style,
} from '../format/recommendation.ts'
import { DEFAULT_LLM_MODEL } from '../merchants/anthropic.ts'
import type { Classifier } from '../merchants/classifier.ts'
import { DEFAULT_MAX_CALLS } from '../merchants/fallback.ts'
import { llmEnabled, openLlmSession } from '../merchants/from-env.ts'
import { missedPath, missLogAt } from '../merchants/missed.ts'
import {
  atCountryGiven,
  namedWithNumber,
  resolvePlace,
  withCallerCategory,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { packageVersion } from '../version.ts'
import {
  ignoredAmountText,
  membershipProblem,
  PAYING_HELP,
  parseCliArgs,
  withCountryOption,
} from './args.ts'
import { runCheatSheet } from './cheatsheet.ts'
import { runMissed } from './missed.ts'
import { runTodo } from './todo.ts'
import { runBest, runSimulate } from './explore.ts'
import { runImport } from './import.ts'
import { runOffers } from './offers.ts'
import { runPorts } from './ports.ts'
import { runWalletCommand, WALLET_HELP } from './wallet.ts'

export type Io = {
  env: NodeJS.ProcessEnv
  today: string // YYYY-MM-DD
  stdout: (text: string) => void
  stderr: (text: string) => void
  style?: Style
  classifier?: Classifier // replaces the Anthropic classifier in tests
}

const HELP = `Usage: ${CLI_NAME} <store> [amount] [options]

Picks the card that earns the most at a store, and says why: from your
wallet if you've saved one, from cards you name with --cards, or else from
every card earnrate knows.

Examples:
  ${CLI_NAME} whole foods 80
  ${CLI_NAME} costco --in-store
  ${CLI_NAME} delta.com 450 --valuation points-heavy

Compare every card, no wallet needed:
  ${CLI_NAME} best <store or category>             Rank all cards for one purchase.
  ${CLI_NAME} simulate groceries=600 dining=300    Best cards and pairs for a year of spending.

Save your cards (optional):
  ${CLI_NAME} cards [search words]                 Find cards and their ids.
  ${CLI_NAME} add <card-id> [--pick ...]           Add a card you hold.
  ${CLI_NAME} update <card-id> [--pick ...]        Change picks, label or activations.
  ${CLI_NAME} remove <card-id>                     Remove a card.
  ${CLI_NAME} memberships [names...]               Show or set memberships (amazon-prime, costco).
  ${CLI_NAME} values [UR=1.5 ...]                  Show or set what your points are worth.
  ${CLI_NAME} skip-issuers [chase ...]             Banks to leave out of next-card answers.
  ${CLI_NAME} history [card-id]                    Cards you used to have, for repeat-bonus rules.

Other commands:
  ${CLI_NAME} cheatsheet                           The best card for each category this quarter.
  ${CLI_NAME} todo [--ics file]                    What your cards need this quarter, with dates.
  ${CLI_NAME} missed                               Stores earnrate didn't recognize, kept on this computer.
  ${CLI_NAME} import <statement.csv> --card <id>   Replay a statement against your wallet.
  ${CLI_NAME} offers [--cash | --points]           Rank welcome offers on cards you don't have.
  ${CLI_NAME} ports <port> [<port> ...]            A cruise's ports: currency and card for each.
  ${CLI_NAME} mcp                                  Run the MCP server over stdio, for AI assistants.
  Add --help to any command for its options.

Options:
  --online, --in-store   How you're paying. Default: inferred from the store.
  --valuation <profile>  flat (${profileText('flat')}) or points-heavy (${profileText('points-heavy')}),
                         instead of your saved point values.
                         Default: the values in your wallet.
  --all                  List every card, not just the top three.
  --json                 Print the full recommendation as JSON.
  --date <YYYY-MM-DD>    Purchase date. Default: today.
  --country <code>       Where you're paying. Abroad, cards rank after their
                         foreign transaction fees. Default: US, or the
                         country a web address ends in (amazon.co.uk).
  --port <name>          A cruise port you're paying in, in place of
                         --country: --port cozumel.
  ${PAYING_HELP}
  --cards <ids>          Answer for these cards instead of your wallet, comma
                         separated: --cards amex-gold,chase-prime-visa.
  --enrolled <card>=<credits>
                         For a named card, statement credits you've enrolled
                         in and free nights you use:
                         --enrolled amex-platinum=lululemon. Repeat per card.
  --skipped-credits <card>=<credits>
                         For a named card, statement credits and free nights
                         you don't use: --skipped-credits amex-gold=dunkin.
                         Repeat per card.
  --opened <card>=<date> For a named card, the day it opened (YYYY-MM-DD), for
                         a first-year rate. Repeat per card.
  --member <name>        A membership you have, in place of the saved ones.
  --category <id>        For a store earnrate doesn't know: its category,
                         e.g. grocery.supermarket. Ignored for known stores.
  --llm, --no-llm        Ask Claude to classify stores earnrate doesn't know.
                         Off unless you pass --llm or set ${LLM_ENV_VAR}=on.
  -h, --help             Show this help.
  -v, --version          Show the version.

Wallet: $${WALLET_ENV_VAR}, or ~/${CONFIG_DIR}/wallet.yaml.

Claude lookups use your own key (ANTHROPIC_API_KEY) and send only the
store name you typed, never amounts or cards. Results are saved in
~/${CONFIG_DIR}/merchant-cache.json (or $${MERCHANT_CACHE_ENV_VAR}), so each store is
looked up once. ${LLM_MODEL_ENV_VAR} picks the model (default ${DEFAULT_LLM_MODEL}).
${LLM_MAX_CALLS_ENV_VAR} caps calls per session (default ${String(DEFAULT_MAX_CALLS)}).
`

export const USAGE_ERROR = 2
export const RUNTIME_ERROR = 1

const EXAMPLE_WALLET = fileURLToPath(
  new URL('../../wallet.example.yaml', import.meta.url),
)

export function displayPath(file: string): string {
  const home = homedir()
  return file.startsWith(`${home}/`) ? `~${file.slice(home.length)}` : file
}

// The cards to answer for: those named with --cards, else the wallet file.
// 'none' means no cards saved or named, which answers from every card.
// Named cards use the saved memberships (unless --member names some) and the
// saved point values, as the MCP tools do.
export async function cardsToUse(
  catalog: Catalog,
  file: string,
  io: Io,
  named: {
    cards: string[] | null
    members: string[]
    enrolled?: Record<string, string[]>
    skipped?: Record<string, string[]>
    opened?: Record<string, string>
  },
): Promise<Wallet | 'none' | null> {
  const problem = membershipProblem(catalog, named.members)
  if (problem !== null) {
    io.stderr(`${problem}\n`)
    return null
  }
  if (named.cards !== null) {
    const saved = await savedSettings(io, catalog)
    const wallet = walletFromCards(
      catalog,
      {
        cards: named.cards.map((id) => ({
          id,
          ...(named.enrolled?.[id] ? { enrolled: named.enrolled[id] } : {}),
          ...(named.skipped?.[id] ? { skippedCredits: named.skipped[id] } : {}),
          ...(named.opened?.[id] ? { opened: named.opened[id] } : {}),
        })),
        memberships:
          named.members.length > 0 ? named.members : saved.memberships,
      },
      io.today,
    )
    if (typeof wallet === 'string') {
      io.stderr(`${wallet}\n`)
      return null
    }
    return {
      ...wallet,
      valuations: saved.valuations,
      ...(saved.skipped_issuers
        ? { skipped_issuers: saved.skipped_issuers }
        : {}),
      ...(saved.past_cards ? { past_cards: saved.past_cards } : {}),
    }
  }
  try {
    await access(file)
  } catch {
    return 'none'
  }
  const loaded = await readWallet(file, io)
  if (!loaded) return null
  const wallet = usableWallet(loaded, catalog, file, io)
  return wallet?.cards.length === 0 ? 'none' : wallet
}

export const NO_WALLET_HINT = `These are every card earnrate knows. For the best of your own cards, name them with --cards amex-gold,chase-prime-visa, or save them: ${CLI_NAME} add <card-id> (${CLI_NAME} cards finds ids).`

// The point values, memberships, skipped banks and card history saved in the
// wallet, which every answer uses (cards or not) unless --valuation or
// --member says otherwise, and its cards, which
// cards ranked from every card combine their points through. No wallet, or
// one that can't be read, has none.
export async function savedSettings(
  io: Io,
  catalog: Catalog,
): Promise<
  Pick<
    Wallet,
    'valuations' | 'memberships' | 'skipped_issuers' | 'past_cards'
  > & {
    heldCards: WalletCard[]
  }
> {
  try {
    const { valuations, memberships, skipped_issuers, past_cards, cards } =
      await loadWallet(walletPath(io.env))
    return {
      valuations,
      // A saved card's own membership counts: its holder has it.
      memberships: effectiveMemberships(
        catalog,
        memberships,
        cards.map((c) => c.id),
      ),
      ...(skipped_issuers ? { skipped_issuers } : {}),
      ...(past_cards && past_cards.length > 0 ? { past_cards } : {}),
      heldCards: cards,
    }
  } catch {
    return { valuations: {}, memberships: [], heldCards: [] }
  }
}

// The wallet to answer from, without the cards this version doesn't have
// (said on stderr) when it holds others. Never write it back: they'd be lost.
// Null, with what's wrong said, when it can't be used.
export function usableWallet(
  wallet: Wallet,
  catalog: Catalog,
  file: string,
  io: Io,
): Wallet | null {
  const known = (held: { id: string }) =>
    catalog.cards.some((c) => c.id === held.id)
  const left: Wallet = {
    ...wallet,
    cards: wallet.cards.filter(known),
    ...(wallet.past_cards
      ? { past_cards: wallet.past_cards.filter(known) }
      : {}),
  }
  const answerable = left.cards.length > 0 || wallet.cards.length === 0
  const problems = walletProblems(answerable ? left : wallet, catalog)
  if (problems.length > 0)
    io.stderr(
      `Your wallet at ${displayPath(file)} has problems:\n${problems.map((p) => `  - ${p}\n`).join('')}`,
    )
  if (problems.length > 0) return null
  for (const u of unknownCards(wallet, catalog)) io.stderr(`Left out: ${u}.\n`)
  return left
}

export async function readWallet(file: string, io: Io): Promise<Wallet | null> {
  try {
    return await loadWallet(file)
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') {
      io.stderr(
        `No wallet at ${displayPath(file)} yet. Add the cards you hold:\n  ${CLI_NAME} cards sapphire          find a card's id\n  ${CLI_NAME} add chase-sapphire-preferred\nOr start from the example: mkdir -p ${displayPath(path.dirname(file))} && cp ${displayPath(EXAMPLE_WALLET)} ${displayPath(file)}\nOr set ${WALLET_ENV_VAR} to your wallet's path.\n`,
      )
    } else {
      io.stderr(`${unreadableWalletText(displayPath(file), e)}\n`)
    }
    return null
  }
}

export async function run(argv: string[], io: Io): Promise<number> {
  if (argv[0] === 'import') return runImport(argv.slice(1), io)
  if (argv[0] === 'offers') return runOffers(argv.slice(1), io)
  if (argv[0] === 'ports') return runPorts(argv.slice(1), io)
  if (argv[0] === 'best') return runBest(argv.slice(1), io)
  if (argv[0] === 'cheatsheet') return runCheatSheet(argv.slice(1), io)
  if (argv[0] === 'todo') return runTodo(argv.slice(1), io)
  if (argv[0] === 'missed') return runMissed(argv.slice(1), io)
  if (argv[0] === 'simulate') return runSimulate(argv.slice(1), io)
  const command = argv[0]
  if (command !== undefined && Object.hasOwn(WALLET_HELP, command)) {
    return runWalletCommand(
      command as keyof typeof WALLET_HELP,
      argv.slice(1),
      io,
    )
  }
  if (argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v')) {
    io.stdout(`${CLI_NAME} ${await packageVersion()}\n`)
    return 0
  }
  return runStore(argv, io)
}

// The answer for a store, with no command word first.
export async function runStore(argv: string[], io: Io): Promise<number> {
  const args = parseCliArgs(argv)
  if (args.kind === 'help') {
    io.stdout(HELP)
    return 0
  }
  if (args.kind === 'error') {
    io.stderr(`${args.message}\nRun ${CLI_NAME} --help for usage.\n`)
    return USAGE_ERROR
  }
  const { options } = args

  const llmOn = options.llm ?? llmEnabled(io.env)

  const catalog = await loadCatalog()
  let country = options.country
  let onAccount: { port: string; note: string; portNote?: string } | null = null
  let maybeOnAccount = false
  if (options.port !== null) {
    const port = findPort(catalog, options.port)
    if (port === null) {
      io.stderr(
        `"${options.port}" isn't a port earnrate knows. Find one with ${CLI_NAME} ports --search <name>.\n`,
      )
      return USAGE_ERROR
    }
    country = port.country
    if (port.paid_on === 'cruise-account')
      onAccount = {
        port: port.id,
        note: PORT_TEXT.onAccount(port.name),
        ...(port.note ? { portNote: port.note.text } : {}),
      }
    maybeOnAccount = port.paid_on === 'maybe-cruise-account'
  }
  const loaded = await cardsToUse(catalog, walletPath(io.env), io, options)
  if (loaded === null) return RUNTIME_ERROR
  // The cruise line settles the account on a card later, on terms earnrate
  // doesn't have: no card is ranked for the stop itself.
  if (onAccount !== null) {
    io.stdout(
      options.json
        ? `${JSON.stringify({ ...onAccount, paidOn: 'cruise-account' }, null, 2)}\n`
        : `${[onAccount.note, onAccount.portNote ?? ''].join('\n').trim()}\n`,
    )
    return 0
  }
  const numbered = namedWithNumber(catalog, options.typed)
  const purchase: Purchase = {
    merchant: numbered ? options.typed : options.merchant,
    amount: numbered ? null : options.amount,
    channel: options.channel,
    date: options.date ?? io.today,
    country,
    payment: options.payment,
  }

  if (
    options.category !== null &&
    !catalog.categories.some((c) => c.id === options.category)
  ) {
    io.stderr(
      `Unknown category "${options.category}". Use one of: ${catalog.categories.map((c) => c.id).join(', ')}.\n`,
    )
    return USAGE_ERROR
  }

  let merchant: MerchantResolution = withCallerCategory(
    resolvePlace(catalog, purchase.merchant, purchase.channel),
    options.category,
    catalog,
  )
  const portNote = maybeOnAccount ? { note: PORT_TEXT.maybeCruiseAccount } : {}
  const notices: string[] = maybeOnAccount ? [PORT_TEXT.maybeCruiseAccount] : []
  const ignored = ignoredAmountText(catalog, purchase.merchant)
  if (ignored !== null) notices.push(ignored)
  if (llmOn && merchant.source === 'none') {
    const opened = await openLlmSession({
      env: io.env,
      today: () => io.today,
      classifier: io.classifier,
    })
    if (opened.kind === 'error') {
      io.stderr(`${opened.message}\n`)
      return USAGE_ERROR
    }
    notices.push(...opened.notices)
    const resolved = await opened.session.resolve(
      catalog,
      purchase.merchant,
      purchase.channel,
    )
    merchant = resolved.merchant
    notices.push(...resolved.notices)
  }
  if (options.countryGiven || options.port !== null)
    merchant = atCountryGiven(merchant, country)
  const missedFile = missedPath(io.env)
  if (
    missedFile !== null &&
    (merchant.source === 'none' ||
      merchant.source === 'caller' ||
      merchant.source === 'llm')
  )
    await missLogAt(missedFile).note(
      purchase.merchant,
      merchant.source === 'none' ? null : merchant.category,
      io.today,
    )
  if (loaded === 'none') {
    const saved = await savedSettings(io, catalog)
    const explored = exploreCards(
      catalog,
      {
        merchant: purchase.merchant,
        category: null,
        amount: purchase.amount,
        channel: purchase.channel,
        date: purchase.date,
        country: purchase.country,
        payment: purchase.payment ?? null,
      },
      {
        filters: ALL_PERSONAL_CARDS,
        today: io.today,
        memberships:
          options.members.length > 0 ? options.members : saved.memberships,
        valuations: options.valuation
          ? VALUATION_PROFILES[options.valuation]
          : saved.valuations,
        savedValues: options.valuation ? [] : Object.keys(saved.valuations),
        travelSites: true,
      },
      merchant,
    )
    const costco = costcoTravelLines(
      catalog,
      merchant.merchantId,
      options.members.length > 0 ? options.members : saved.memberships,
    )
    if (options.json) {
      io.stdout(
        `${JSON.stringify({ ...explored, ...(costco ? { costcoTravel: costco } : {}), ...portNote }, null, 2)}\n`,
      )
    } else {
      const hint = noteOnly(explored) ? '' : `\n${NO_WALLET_HINT}\n`
      io.stdout(
        `${formatExploration({ ...explored, assumptions: withCountryOption(explored.assumptions) }, catalog, options.all)}${costcoText(costco)}${hint}`,
      )
    }
    for (const n of notices) io.stderr(`${n}\n`)
    return 0
  }
  const wallet = options.valuation
    ? withValuationProfile(loaded, options.valuation)
    : loaded
  const answer = recommend(catalog, wallet, purchase, merchant, {
    today: io.today,
    savedValues: savedValueIds(loaded.valuations, options.valuation),
    travelSites: true,
  })
  const rec =
    maybeOnAccount && answer.decision?.confidence === 'high'
      ? {
          ...answer,
          decision: { ...answer.decision, confidence: 'medium' as const },
        }
      : answer

  const costco = costcoTravelLines(
    catalog,
    merchant.merchantId,
    effectiveMemberships(
      catalog,
      options.members.length > 0 ? options.members : wallet.memberships,
      wallet.cards.map((c) => c.id),
    ),
  )
  if (options.json) {
    io.stdout(
      `${JSON.stringify({ ...rec, ...(costco ? { costcoTravel: costco } : {}), ...portNote }, null, 2)}\n`,
    )
    for (const n of notices) io.stderr(`${n}\n`)
  } else {
    io.stdout(
      `${formatRecommendation(
        { ...rec, assumptions: withCountryOption(rec.assumptions) },
        purchase,
        catalog,
        {
          all: options.all,
          style: io.style ?? plain,
          notices,
        },
      )}${costcoText(costco)}`,
    )
  }
  return 0
}

const costcoText = (lines: ReturnType<typeof costcoTravelLines>) =>
  lines === null ? '' : `\n${lines.reward}\n${lines.shopCard}\n`
