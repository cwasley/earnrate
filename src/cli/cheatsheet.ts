import { parseArgs } from 'node:util'
import { CLI_NAME } from '../brand.ts'
import { loadCatalog, walletPath } from '../data/load.ts'
import { catalogCheatSheet, cheatSheet } from '../engine/cheat-sheet.ts'
import { ALL_PERSONAL_CARDS } from '../engine/explore.ts'
import {
  isValuationProfile,
  savedValueIds,
  VALUATION_PROFILES,
  withValuationProfile,
} from '../engine/profiles.ts'
import { formatCheatSheet } from '../format/cheat-sheet.ts'
import {
  cardList,
  dateProblem,
  optionErrorText,
  valuationProblem,
} from './args.ts'
import {
  cardsToUse,
  type Io,
  NO_WALLET_HINT,
  RUNTIME_ERROR,
  savedSettings,
  USAGE_ERROR,
} from './run.ts'

const CHEATSHEET_HELP = `Usage: ${CLI_NAME} cheatsheet [options]

The card to use for each everyday kind of purchase this quarter: from your
wallet (with your caps, picks and activations as they are now), from cards you
name with --cards, or else from every card earnrate knows.

Options:
  --cards <ids>          Use these cards instead of your wallet, comma separated.
  --every-card           Pick from every card earnrate knows, even with a wallet.
  --member <name>        A membership you have, like amazon-prime or costco. Repeatable.
  --valuation <profile>  flat or points-heavy, instead of your wallet's values.
  --date <YYYY-MM-DD>    The day to check. Default: today.
  --json                 Print the cheat sheet as JSON.
  -h, --help             Show this help.
`

export async function runCheatSheet(argv: string[], io: Io): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        valuation: { type: 'string' },
        date: { type: 'string' },
        cards: { type: 'string' },
        'every-card': { type: 'boolean' },
        member: { type: 'string', multiple: true },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    io.stderr(`${optionErrorText(e, 'cheatsheet')}\n${CHEATSHEET_HELP}`)
    return USAGE_ERROR
  }
  const { values } = parsed
  if (values.help) {
    io.stdout(CHEATSHEET_HELP)
    return 0
  }
  const problem =
    values['every-card'] && values.cards !== undefined
      ? 'Pick --cards or --every-card, not both.'
      : (valuationProblem(values.valuation) ?? dateProblem(values.date))
  if (problem !== null) {
    io.stderr(`${problem}\n`)
    return USAGE_ERROR
  }
  const catalog = await loadCatalog()
  const loaded = await cardsToUse(catalog, walletPath(io.env), io, {
    cards: cardList(values.cards),
    members: values.member ?? [],
  })
  if (loaded === null) return RUNTIME_ERROR
  const date = values.date ?? io.today
  if (loaded === 'none' || values['every-card']) {
    const saved = await savedSettings(io, catalog)
    const sheet = catalogCheatSheet(catalog, date, {
      today: io.today,
      filters: ALL_PERSONAL_CARDS,
      memberships: values.member ?? saved.memberships,
      valuations:
        values.valuation !== undefined && isValuationProfile(values.valuation)
          ? VALUATION_PROFILES[values.valuation]
          : saved.valuations,
      savedValues:
        values.valuation === undefined ? Object.keys(saved.valuations) : [],
    })
    io.stdout(
      values.json
        ? `${JSON.stringify(sheet, null, 2)}\n`
        : `${formatCheatSheet(sheet, catalog)}${loaded === 'none' ? `\n${NO_WALLET_HINT}\n` : ''}`,
    )
    return 0
  }
  const wallet =
    values.valuation !== undefined && isValuationProfile(values.valuation)
      ? withValuationProfile(loaded, values.valuation)
      : loaded
  const sheet = cheatSheet(catalog, wallet, date, undefined, {
    today: io.today,
    values: savedValueIds(
      loaded.valuations,
      values.valuation !== undefined && isValuationProfile(values.valuation)
        ? values.valuation
        : null,
    ),
  })
  io.stdout(
    values.json
      ? `${JSON.stringify(sheet, null, 2)}\n`
      : formatCheatSheet(sheet, catalog),
  )
  return 0
}
