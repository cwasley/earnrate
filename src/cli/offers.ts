import { parseArgs } from 'node:util'
import { CLI_NAME } from '../brand.ts'
import { loadCatalog, walletPath } from '../data/load.ts'
import { offerAnswer, offerData, shownOffers } from '../engine/offer-answer.ts'
import { isValuationProfile, withValuationProfile } from '../engine/profiles.ts'
import { findCatalogCard } from '../engine/wallet-change.ts'
import { spendingAmounts } from '../engine/spending-range.ts'
import { SAVED_HISTORY_USED } from '../engine/text.ts'
import { formatOffers } from '../format/offers.ts'
import {
  cardList,
  monthlyHelp,
  monthlyOf,
  optionErrorText,
  valuationProblem,
} from './args.ts'
import {
  cardsToUse,
  RUNTIME_ERROR,
  savedSettings,
  USAGE_ERROR,
  type Io,
} from './run.ts'

const EACH_GROUP = 5

const OFFERS_HELP = `Usage: ${CLI_NAME} offers [--monthly <dollars>] [--cash | --points] [--no-fee] [--business] [options]

Which card to get next: cards you don't have, as worth keeping or just for
the bonus, ranked on their first two years. That's what each adds to your
cards (with none saved, to a no-fee 2% card), plus its welcome bonus if your
spending reaches it, less its fees. Statement credits and free nights aren't
counted. Banks saved with ${CLI_NAME} skip-issuers are left out.

Options:
  ${monthlyHelp(25)}
                         Without it, typical U.S. spending.
  --no-card-yet          You have no credit card yet: compare with having none.
  --cash                 Cash back cards only.
  --points               Points and miles cards only.
  --no-fee               Cards with no annual fee.
  --business             Business cards instead of personal ones.
  --held                 Include cards already in your wallet.
  --compare <ids>        Compare just these cards, comma separated, held or
                         not, in place of the filters above.
  --cards <ids>          Cards you have, instead of your wallet, comma separated.
  --member <name>        A membership you have, in place of the saved ones.
  --skip-issuer <id>     Leave out a bank's cards (chase), in place of the
                         saved list. Repeat for more.
  --valuation <profile>  flat or points-heavy, instead of your wallet's values.
  --all                  List every offer, not just the top ${String(EACH_GROUP)} of each group.
  --json                 Print the full comparison as JSON.
  -h, --help             Show this help.
`

export async function runOffers(argv: string[], io: Io): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        monthly: { type: 'string' },
        'no-card-yet': { type: 'boolean' },
        cash: { type: 'boolean' },
        points: { type: 'boolean' },
        'no-fee': { type: 'boolean' },
        business: { type: 'boolean' },
        held: { type: 'boolean' },
        compare: { type: 'string' },
        cards: { type: 'string' },
        member: { type: 'string', multiple: true },
        'skip-issuer': { type: 'string', multiple: true },
        valuation: { type: 'string' },
        all: { type: 'boolean' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    io.stderr(`${optionErrorText(e, 'offers')}\n${OFFERS_HELP}`)
    return USAGE_ERROR
  }
  const { values } = parsed
  if (values.help) {
    io.stdout(OFFERS_HELP)
    return 0
  }
  if (values.cash && values.points) {
    io.stderr('Pick --cash or --points, not both.\n')
    return USAGE_ERROR
  }
  const problem = valuationProblem(values.valuation)
  if (problem !== null) {
    io.stderr(`${problem}\n`)
    return USAGE_ERROR
  }
  const monthly = monthlyOf(values.monthly)
  if ('problem' in monthly) {
    io.stderr(`${monthly.problem}\n`)
    return USAGE_ERROR
  }

  const catalog = await loadCatalog()
  const compare = cardList(values.compare)
  for (const id of compare ?? []) {
    const card = findCatalogCard(catalog, id, io.today)
    if (typeof card === 'string') {
      io.stderr(`${card}\n`)
      return USAGE_ERROR
    }
  }
  const found = await cardsToUse(catalog, walletPath(io.env), io, {
    cards: cardList(values.cards),
    members: values.member ?? [],
  })
  if (found === null) return RUNTIME_ERROR
  const loaded =
    found === 'none'
      ? await savedSettings(io, catalog).then((saved) => ({
          valuations: saved.valuations,
          memberships: values.member ?? saved.memberships,
          ...(saved.skipped_issuers
            ? { skipped_issuers: saved.skipped_issuers }
            : {}),
          ...(saved.past_cards ? { past_cards: saved.past_cards } : {}),
          cards: [],
        }))
      : found
  const skips = values['skip-issuer']
  const issuers = new Set(catalog.cards.map((c) => c.issuer))
  const unknown = (skips ?? []).filter((i) => !issuers.has(i))
  if (unknown.length > 0) {
    io.stderr(
      `No card earnrate knows is from ${unknown.map((i) => `'${i}'`).join(', ')}. Banks: ${[...issuers].sort().join(', ')}.\n`,
    )
    return USAGE_ERROR
  }
  const skipped = skips ? { ...loaded, skipped_issuers: skips } : loaded
  const wallet =
    values.valuation && isValuationProfile(values.valuation)
      ? withValuationProfile(skipped, values.valuation)
      : skipped

  const answer = offerAnswer(
    catalog,
    wallet,
    {
      kind: values.cash ? 'cash' : values.points ? 'points' : 'any',
      business: values.business ?? false,
      noAnnualFee: values['no-fee'] ?? false,
      includeHeld: values.held ?? false,
      ...(compare !== null && compare.length > 0
        ? { only: [...new Set(compare)] }
        : {}),
    },
    io.today,
    spendingAmounts(catalog, monthly),
    values['no-card-yet'] ?? false,
  )
  const shown = shownOffers(answer, values.all ? Infinity : EACH_GROUP)
  if (values.json) {
    io.stdout(
      `${JSON.stringify(offerData(answer, shownOffers(answer, Infinity)), null, 2)}\n`,
    )
    return 0
  }
  const cardsNamed = (cardList(values.cards)?.length ?? 0) > 0
  if (cardsNamed && (wallet.past_cards ?? []).length > 0)
    io.stdout(`${SAVED_HISTORY_USED}\n`)
  io.stdout(
    formatOffers(answer, shown, catalog, {
      cardsNamed,
      more: ' (--all lists them)',
    }),
  )
  return 0
}
