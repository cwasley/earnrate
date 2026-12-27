import { parseArgs } from 'node:util'
import { CLI_NAME } from '../brand.ts'
import { FileWalletStore } from '../data/file-store.ts'
import { loadCatalog, loadWallet, walletPath } from '../data/load.ts'
import type { SetupResult } from '../data/store.ts'
import {
  isValuationProfile,
  profileText,
  VALUATION_PROFILES,
} from '../engine/profiles.ts'
import {
  cardDetails,
  DETAILED_UP_TO,
  DETAILS_LEFT_OUT,
  searchDetailIds,
  wouldUseProblem,
} from '../engine/card-details.ts'
import { membershipName } from '../engine/memberships.ts'
import { issuerName } from '../format/card-text.ts'
import { knownMemberships, searchCards } from '../engine/setup.ts'
import {
  currencyChanges,
  heldInHistoryLine,
  pastCardInputOf,
  type CardInput,
  type PastCardInput,
} from '../engine/wallet-change.ts'
import { nextPicksText, walletSummary } from '../engine/wallet-summary.ts'
import { spendingAmounts } from '../engine/spending-range.ts'
import { capitalize, currencyLabel } from '../engine/text.ts'
import { formatPastCards, trackedBonus } from '../format/wallet.ts'
import { formatCardInfo, formatNotes } from '../format/cards.ts'
import type { Wallet } from '../schema/wallet.ts'
import { cardList, monthlyHelp, monthlyOf, optionErrorText } from './args.ts'
import { displayPath, RUNTIME_ERROR, USAGE_ERROR, type Io } from './run.ts'

const CARD_OPTIONS = `Options:
  --label <text>             How the card appears at checkout, e.g. "Amex Gold".
  --pick <choice>=<options>  Bonus categories you picked for this period, e.g.
                             --pick five-percent=fast-food,movie-theaters.
                             Repeat for each choice.
  --next-pick <choice>=<options>
                             The same for next quarter, once your bank lets
                             you choose it (U.S. Bank Cash+). They take over
                             when it starts.
  --anniversary <MM-DD>      Renewal date, for caps that reset on it
                             and a fee card's renewal check.
  --opened <date>            Optional: the day the account opened (YYYY-MM-DD),
                             for cards with a first-year rate. Without it the
                             card is ranked at its standard rates.
  --activated <rules>        Rules you've activated with the bank, comma
                             separated. Replaces the current list.
  --enrolled <credits>       Statement credits you've enrolled in with the
                             bank (or activated or opted in to), or use if
                             they need no enrolling, and free nights you
                             use, comma separated, e.g. --enrolled
                             lululemon. They count against the annual fee.
                             Replaces the current list.
  --credit-used <credit>=<dollars>
                             How much of a credit you've received this period,
                             e.g. --credit-used lululemon=40. Repeat for each.
  --skipped-credits <credits>
                             Statement credits and free nights you don't use,
                             comma separated, e.g. --skipped-credits dunkin.
                             They're left out of picks, the to-do list and
                             annual-fee math. Replaces the current list.
  --night-value <night>=<dollars>
                             Optional: what a yearly free night is worth to
                             you, e.g. --night-value anniversary-night=300.
                             It counts at that instead of its point cap, and
                             is marked used; a night with no point cap counts
                             only this way. <night>=none clears it.
  --cap-spent <cap>=<dollars>
                             Spending toward a cap so far this period, e.g.
                             --cap-spent us-supermarkets=1200. Repeat for each.
  --milestone-spent <bonus>=<dollars>
                             Spending this year toward a spend bonus, e.g.
                             --milestone-spent spend-15k=9000. Repeat for each.
  --bonus-opened <date>      Track a welcome bonus: the day the account opened
                             (YYYY-MM-DD). Spending needed and the deadline
                             stay as you set them, or default to the card's
                             published offer.
  --bonus-spent <dollars>    Spending toward it so far. Default 0.
  --bonus-spend <dollars>    The spending needed, if your offer differs.
  --bonus-by <date>          The deadline, if your offer differs.
  --no-bonus                 Stop tracking the welcome bonus.
  --bonus-received <month>   The month the welcome bonus posted (YYYY-MM), or
                             none if it never paid one. Banks count
                             repeat-bonus waits from it.
  -h, --help                 Show this help.`

export const WALLET_HELP = {
  cards: `Usage: ${CLI_NAME} cards [search words]

Finds cards in earnrate's catalog by name or bank, with the id to add them
by and anything they need set up. With no words, lists every card. A search
that finds ${String(DETAILED_UP_TO)} cards or fewer also says whether each is worth it: its first two
years, for a card you don't have, or a year of its fee, for one you do.

Examples:
  ${CLI_NAME} cards sapphire
  ${CLI_NAME} cards bofa
  ${CLI_NAME} cards amex gold --monthly 1500 --would-use uber-cash,dining

Options:
  ${monthlyHelp(25)}
  --would-use <ids>      Credits and free nights you'd use on a card you don't
                         have, comma separated, by the ids a search lists.
                         Without it, none are counted.
`,
  add: `Usage: ${CLI_NAME} add <card-id> [options]

Adds a card you hold to your wallet, creating the wallet if needed. Find the
id with \`${CLI_NAME} cards\`.

${CARD_OPTIONS}
`,
  update: `Usage: ${CLI_NAME} update <card-id> [options]

Changes a card in your wallet: picks for this period, label, anniversary,
opening date, activations, spending toward caps and spend bonuses, statement
credits or welcome bonus. Picks for the current period are merged with ones
already set.

${CARD_OPTIONS}
`,
  remove: `Usage: ${CLI_NAME} remove <card-id> [--keep-history]

Removes a card from your wallet, with its tracked cap usage, welcome-bonus
progress, spend-bonus spending and statement credits used. Your memberships
and point values stay.

Options:
  --keep-history   Keep it in your card history, closed this month, so
                   ${CLI_NAME} offers can say when its welcome bonus can be
                   earned again.
`,
  history: `Usage: ${CLI_NAME} history [<card-id> [options]] [--remove <card-id>] [--none]

Cards you used to have. ${CLI_NAME} offers checks each bank's published
repeat-bonus rule against them ("Chase says you may not get this bonus
again", "Not before March 2027"). With no arguments, shows the list. With a
card id, adds it, or sets the months given on its latest entry and keeps
the rest. Months are YYYY-MM and optional; give the ones the bank's rule
counts from.

Examples:
  ${CLI_NAME} history chase-sapphire-preferred
  ${CLI_NAME} history chase-southwest-plus --bonus-received 2025-03
  ${CLI_NAME} history wells-fargo-active-cash --opened 2025-06 --closed 2026-01

Options:
  --opened <month>           When the account opened.
  --closed <month>           When you closed it.
  --bonus-received <month>   When its welcome bonus posted, or none.
  --remove <card-id>         Take a card out of the history.
  --none                     Clear the history.
`,
  memberships: `Usage: ${CLI_NAME} memberships [<membership>...] [--none]

With no arguments, shows your memberships and the ones earnrate knows. With
names, replaces the list. --none clears it. No cards need to be saved first.
`,
  'skip-issuers': `Usage: ${CLI_NAME} skip-issuers [<bank>...] [--none]

Banks you can't or won't get a new card from (for example chase, if
you're over its 5/24 rule). ${CLI_NAME} offers and the cards that would add
the most leave them out. With no arguments, shows the list and the banks
earnrate knows. With banks, replaces the list. --none clears it.
`,
  values: `Usage: ${CLI_NAME} values [<currency>=<cents>...] [--profile <name>]

What your points are worth to you, in cents per point, saved in your wallet
file; every answer then uses them unless you pass --valuation. With no
arguments, shows them.

Examples:
  ${CLI_NAME} values UR=1.5 MR=1.6
  ${CLI_NAME} values UR=default          back to earnrate's value
  ${CLI_NAME} values --profile points-heavy

Options:
  --profile <name>       flat (${profileText('flat')}) or points-heavy (${profileText('points-heavy')}).
`,
}

type Command = keyof typeof WALLET_HELP

// `history` shares --opened with the card options; the others it takes are
// its own.
function onlyHistoryOptions(values: Record<string, unknown>): boolean {
  const card = [
    'label',
    'pick',
    'next-pick',
    'anniversary',
    'activated',
    'enrolled',
    'skipped-credits',
    'credit-used',
    'night-value',
    'cap-spent',
    'milestone-spent',
    'bonus-opened',
    'bonus-spent',
    'bonus-spend',
    'bonus-by',
    'no-bonus',
  ]
  return card.every((k) => values[k] === undefined)
}

const HINTS: Record<string, (id: string) => string> = {
  pick: (id) => `${CLI_NAME} update ${id} --pick <choice>=<option>,...`,
  membership: () => `${CLI_NAME} memberships <membership>...`,
  activation: (id) => `${CLI_NAME} update ${id} --activated <rule>,...`,
  anniversary: (id) => `${CLI_NAME} update ${id} --anniversary MM-DD`,
}

function parsePicks(
  flag: 'pick' | 'next-pick',
  values: string[],
): Record<string, string[]> | string {
  const picks: Record<string, string[]> = {}
  for (const v of values) {
    const [choice, options] = v.split('=', 2)
    const ids = (options ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o !== '')
    if (!choice || ids.length === 0) {
      return `"--${flag} ${v}" should look like --${flag} five-percent=fast-food,movie-theaters.`
    }
    picks[choice] = ids
  }
  return picks
}

async function heldWallet(io: Io): Promise<Wallet | null> {
  try {
    return await loadWallet(walletPath(io.env))
  } catch {
    return null
  }
}

function report(
  result: SetupResult,
  message: string,
  cardId: string | null,
  io: Io,
): number {
  if (!result.ok) {
    io.stderr(`${result.error}\n`)
    return RUNTIME_ERROR
  }
  const lines = [message]
  if (cardId !== null) {
    const notes = formatNotes(result.notes)
    if (notes !== '') lines.push(notes)
    const hints = [...new Set(result.notes.map((n) => n.kind))]
      .map((kind) => HINTS[kind]?.(cardId))
      .filter((h) => h !== undefined)
    if (hints.length > 0)
      lines.push(`Set them with:\n${hints.map((h) => `  ${h}`).join('\n')}`)
  }
  io.stdout(`${lines.join('\n')}\n`)
  return 0
}

export async function runWalletCommand(
  command: Command,
  argv: string[],
  io: Io,
): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        label: { type: 'string' },
        pick: { type: 'string', multiple: true },
        'next-pick': { type: 'string', multiple: true },
        anniversary: { type: 'string' },
        opened: { type: 'string' },
        activated: { type: 'string' },
        enrolled: { type: 'string' },
        'skipped-credits': { type: 'string' },
        'credit-used': { type: 'string', multiple: true },
        'night-value': { type: 'string', multiple: true },
        'cap-spent': { type: 'string', multiple: true },
        'milestone-spent': { type: 'string', multiple: true },
        'bonus-opened': { type: 'string' },
        'bonus-spent': { type: 'string' },
        'bonus-spend': { type: 'string' },
        'bonus-by': { type: 'string' },
        'no-bonus': { type: 'boolean' },
        'bonus-received': { type: 'string' },
        'keep-history': { type: 'boolean' },
        closed: { type: 'string' },
        remove: { type: 'string' },
        none: { type: 'boolean' },
        profile: { type: 'string' },
        monthly: { type: 'string' },
        'would-use': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    io.stderr(
      `${optionErrorText(e, command)}\nRun ${CLI_NAME} ${command} --help for usage.\n`,
    )
    return USAGE_ERROR
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.stdout(WALLET_HELP[command])
    return 0
  }
  const usage = (message: string) => {
    io.stderr(`${message}\nRun ${CLI_NAME} ${command} --help for usage.\n`)
    return USAGE_ERROR
  }
  const cardOptionsGiven =
    values.label !== undefined ||
    values.pick !== undefined ||
    values.anniversary !== undefined ||
    values.opened !== undefined ||
    values.activated !== undefined ||
    values.enrolled !== undefined ||
    values['skipped-credits'] !== undefined ||
    values['credit-used'] !== undefined ||
    values['night-value'] !== undefined ||
    values['cap-spent'] !== undefined ||
    values['milestone-spent'] !== undefined ||
    values['bonus-opened'] !== undefined ||
    values['bonus-spent'] !== undefined ||
    values['bonus-spend'] !== undefined ||
    values['bonus-by'] !== undefined ||
    values['no-bonus'] !== undefined
  const historyOption =
    values.closed !== undefined || values.remove !== undefined
  if (
    command !== 'add' &&
    command !== 'update' &&
    cardOptionsGiven &&
    !(command === 'history' && onlyHistoryOptions(values))
  ) {
    return usage(`${CLI_NAME} ${command} doesn't take card options.`)
  }
  if (command !== 'history' && historyOption)
    return usage('--closed and --remove are only for history.')
  if (command !== 'remove' && values['keep-history'])
    return usage('--keep-history is only for remove.')
  if (
    values['bonus-received'] !== undefined &&
    command !== 'add' &&
    command !== 'update' &&
    command !== 'history'
  )
    return usage('--bonus-received is only for add, update and history.')
  if (
    command !== 'memberships' &&
    command !== 'skip-issuers' &&
    command !== 'history' &&
    values.none
  ) {
    return usage('--none is only for memberships, skip-issuers and history.')
  }
  if (
    command !== 'cards' &&
    (values.monthly !== undefined || values['would-use'] !== undefined)
  )
    return usage('--monthly and --would-use are only for cards.')

  const catalog = await loadCatalog()
  const file = walletPath(io.env)
  const where = displayPath(file)
  const store = new FileWalletStore(catalog, file)

  if (command === 'cards') {
    const query = positionals.join(' ')
    const held = await heldWallet(io)
    const result = searchCards(catalog, query, held, io.today)
    if (result.cards.length === 0) {
      io.stderr(
        `No card matches "${query}". Run ${CLI_NAME} cards with no words to list all ${String(catalog.cards.length)}.\n`,
      )
      return RUNTIME_ERROR
    }
    const header = result.exact ? '' : 'No card matches every word. Closest:\n'
    const monthly = monthlyOf(values.monthly)
    if ('problem' in monthly) return usage(monthly.problem)
    const detailed = searchDetailIds(result)
    const credits = cardList(values['would-use']) ?? []
    const problem = wouldUseProblem(result.cards, detailed, credits)
    if (problem !== null) return usage(problem)
    const details = cardDetails(catalog, detailed, held, io.today, {
      valued: true,
      worth: { spending: spendingAmounts(catalog, monthly), credits },
    })
    const footer =
      details === null || details.length < result.cards.length
        ? `\n${DETAILS_LEFT_OUT}\n`
        : ''
    io.stdout(
      `${header}${result.cards.map((c, i) => formatCardInfo(catalog, c, details?.[i], { memberships: held?.memberships ?? [], today: io.today })).join('\n')}\n${footer}`,
    )
    return 0
  }

  if (command === 'values') {
    const changes: Record<string, number | null> = {}
    if (values.profile !== undefined) {
      if (!isValuationProfile(values.profile))
        return usage(
          `Unknown profile "${values.profile}". Use flat or points-heavy.`,
        )
      Object.assign(changes, VALUATION_PROFILES[values.profile])
    }
    for (const arg of positionals) {
      const [id, value] = arg.split('=')
      const cents = value === 'default' ? null : Number(value)
      if (
        !id ||
        value === undefined ||
        (cents !== null && !Number.isFinite(cents))
      )
        return usage(`"${arg}" isn't <currency>=<cents>, like UR=1.5.`)
      changes[id] = cents
    }
    const given = currencyChanges(catalog, changes)
    if (!given.ok) return usage(given.error)
    if (Object.keys(changes).length === 0) {
      const held = await heldWallet(io)
      const set = Object.entries(held?.valuations ?? {})
      io.stdout(
        `${set.length > 0 ? `Yours: ${set.map(([id, v]) => `${id}=${typeof v === 'number' ? String(v) : JSON.stringify(v)}`).join(' ')}` : "Yours: earnrate's defaults"}\nCurrencies: ${catalog.currencies.map((c) => c.id).join(', ')}\n`,
      )
      return 0
    }
    return report(
      await store.setValuations(given.changes),
      `Point values updated in ${where}: ${Object.entries(given.changes)
        .map(
          ([id, c]) =>
            `${id} ${c === null ? `back to earnrate's default, ${String(catalog.currencies.find((x) => x.id === id)?.value_cents ?? 1)}¢` : `${String(c)}¢`}`,
        )
        .join(', ')}.`,
      null,
      io,
    )
  }

  if (command === 'skip-issuers') {
    const issuerList = (ids: string[]) =>
      ids.map((i) => `${issuerName(catalog, i)} (${i})`).join(', ')
    if (positionals.length === 0 && !values.none) {
      const held = await heldWallet(io)
      const known = [...new Set(catalog.cards.map((c) => c.issuer))].sort()
      io.stdout(
        `Left out: ${held?.skipped_issuers?.length ? issuerList(held.skipped_issuers) : 'none'}\nKnown: ${known.join(', ')}\n`,
      )
      return 0
    }
    if (positionals.length > 0 && values.none) {
      return usage('Give banks or --none, not both.')
    }
    const list = values.none ? [] : positionals
    return report(
      await store.setSkippedIssuers(list),
      list.length > 0
        ? `Next-card answers now leave out ${issuerList(list)} (${where}).`
        : `Next-card answers include every bank again (${where}).`,
      null,
      io,
    )
  }

  if (command === 'history') {
    const held = await heldWallet(io)
    const list: PastCardInput[] = (held?.past_cards ?? []).map(pastCardInputOf)
    const nameOf = (id: string) =>
      catalog.cards.find((c) => c.id === id)?.name ?? id
    if (values.none) {
      if (positionals.length > 0 || values.remove !== undefined)
        return usage('Give --none alone.')
      return report(
        await store.setPastCards([], io.today),
        `Card history cleared in ${where}.`,
        null,
        io,
      )
    }
    if (values.remove !== undefined) {
      if (positionals.length > 0) return usage('Give a card or --remove.')
      const id = values.remove
      if (!list.some((p) => p.id === id))
        return usage(`${id} isn't in your card history.`)
      return report(
        await store.setPastCards(
          list.filter((p) => p.id !== id),
          io.today,
        ),
        `Took ${nameOf(id)} out of your card history in ${where}.`,
        null,
        io,
      )
    }
    if (positionals.length === 0) {
      const past = held ? walletSummary(catalog, held, io.today).pastCards : []
      io.stdout(
        past.length === 0
          ? `No card history saved. Add one with ${CLI_NAME} history <card-id>.\n`
          : `${formatPastCards(past)}\n`,
      )
      return 0
    }
    if (positionals.length !== 1) return usage('Give one card id.')
    const id = positionals[0] ?? ''
    const given: Omit<PastCardInput, 'id'> = {
      ...(values.opened === undefined ? {} : { opened: values.opened }),
      ...(values.closed === undefined ? {} : { closed: values.closed }),
      ...(values['bonus-received'] === undefined
        ? {}
        : { bonusReceived: values['bonus-received'] }),
    }
    // The months given go on the card's latest entry; what it already
    // holds, and any earlier entries for the same card, stay.
    const at = list.findLastIndex((p) => p.id === id)
    const next =
      at === -1
        ? [...list, { id, ...given }]
        : list.map((p, i) => (i === at ? { ...p, ...given } : p))
    const result = await store.setPastCards(next, io.today)
    const heldNow = result.ok
      ? heldInHistoryLine(catalog, result.wallet, [id])
      : null
    return report(
      result,
      `${at === -1 ? 'Added' : 'Updated'} ${nameOf(id)} in your card history (${where}).${heldNow === null ? '' : `\n${heldNow}`}`,
      null,
      io,
    )
  }

  if (command === 'memberships') {
    if (positionals.length === 0 && !values.none) {
      const held = await heldWallet(io)
      io.stdout(
        `Yours: ${held && held.memberships.length > 0 ? held.memberships.map((m) => `${membershipName(catalog, m)} (${m})`).join(', ') : 'none'}\nKnown: ${knownMemberships(catalog).join(', ')}\n`,
      )
      return 0
    }
    if (positionals.length > 0 && values.none) {
      return usage('Give memberships or --none, not both.')
    }
    const list = values.none ? [] : positionals
    return report(
      await store.setMemberships(list),
      list.length > 0
        ? `Memberships set to ${list.map((m) => `${membershipName(catalog, m)} (${m})`).join(', ')} in ${where}.`
        : `Memberships cleared in ${where}.`,
      null,
      io,
    )
  }

  if (positionals.length !== 1) {
    return usage('Give one card id.')
  }
  const id = positionals[0] ?? ''
  const name = catalog.cards.find((c) => c.id === id)?.name ?? id

  if (command === 'remove') {
    const keep = values['keep-history'] === true
    return report(
      await store.removeCard(id, keep ? { today: io.today } : null),
      `Removed ${name} from ${where}${keep ? ', and kept it in your card history' : ''}.`,
      null,
      io,
    )
  }

  const input: CardInput = { id }
  if (values.label !== undefined) input.checkoutLabel = values.label
  if (values.anniversary !== undefined) input.anniversary = values.anniversary
  if (values.opened !== undefined) input.opened = values.opened
  if (values.activated !== undefined) {
    input.activated = values.activated
      .split(',')
      .map((r) => r.trim())
      .filter((r) => r !== '')
  }
  if (values.pick !== undefined) {
    const picks = parsePicks('pick', values.pick)
    if (typeof picks === 'string') return usage(picks)
    input.picks = picks
  }
  if (values['next-pick'] !== undefined) {
    const picks = parsePicks('next-pick', values['next-pick'])
    if (typeof picks === 'string') return usage(picks)
    input.nextPicks = picks
  }
  const dollarsFlag = (flag: string, text: string | undefined) => {
    if (text === undefined) return undefined
    const n = Number(text.replace(/[$,]/g, ''))
    return Number.isFinite(n) ? n : `--${flag} takes dollars, like 1200.`
  }
  const idList = (text: string) =>
    text
      .split(',')
      .map((r) => r.trim())
      .filter((r) => r !== '')
  if (values.enrolled !== undefined) input.enrolled = idList(values.enrolled)
  if (values['skipped-credits'] !== undefined)
    input.skippedCredits = idList(values['skipped-credits'])
  // --credit-used, --cap-spent and --milestone-spent: <id>=<dollars>, repeated.
  const dollarPairs = (
    flag: 'credit-used' | 'cap-spent' | 'milestone-spent',
    example: string,
  ): Record<string, number> | string | undefined => {
    const pairs = values[flag]
    if (pairs === undefined) return undefined
    const out: Record<string, number> = {}
    for (const pair of pairs) {
      const [id = '', dollars] = pair.split('=')
      const n = dollarsFlag(flag, dollars)
      if (id.trim() === '' || n === undefined || typeof n === 'string')
        return `--${flag} takes <id>=<dollars>, like ${example}.`
      out[id.trim()] = n
    }
    return out
  }
  const creditUsed = dollarPairs('credit-used', 'lululemon=40')
  const capSpent = dollarPairs('cap-spent', 'us-supermarkets=1200')
  const milestoneSpent = dollarPairs('milestone-spent', 'spend-15k=9000')
  for (const result of [creditUsed, capSpent, milestoneSpent])
    if (typeof result === 'string') return usage(result)
  if (typeof creditUsed === 'object') input.creditUsed = creditUsed
  if (typeof capSpent === 'object') input.capSpent = capSpent
  if (values['night-value'] !== undefined) {
    const nightValues: Record<string, number | null> = {}
    for (const pair of values['night-value']) {
      const [night = '', dollars = ''] = pair.split('=')
      const n =
        dollars.trim() === 'none' ? null : dollarsFlag('night-value', dollars)
      if (night.trim() === '' || dollars.trim() === '' || typeof n === 'string')
        return usage(
          '--night-value takes <night>=<dollars>, like anniversary-night=300, or <night>=none.',
        )
      nightValues[night.trim()] = n ?? null
    }
    input.nightValues = nightValues
  }
  if (typeof milestoneSpent === 'object') input.milestoneSpent = milestoneSpent
  if (values['bonus-received'] !== undefined)
    input.bonusReceived = values['bonus-received']
  if (values['no-bonus']) {
    input.bonus = null
  } else if (values['bonus-opened'] !== undefined) {
    const spent = dollarsFlag('bonus-spent', values['bonus-spent'])
    const spend = dollarsFlag('bonus-spend', values['bonus-spend'])
    if (typeof spent === 'string') return usage(spent)
    if (typeof spend === 'string') return usage(spend)
    input.bonus = {
      opened: values['bonus-opened'],
      ...(spent === undefined ? {} : { spent }),
      ...(spend === undefined ? {} : { spend }),
      ...(values['bonus-by'] === undefined ? {} : { by: values['bonus-by'] }),
    }
  } else if (
    values['bonus-spent'] !== undefined ||
    values['bonus-spend'] !== undefined ||
    values['bonus-by'] !== undefined
  ) {
    return usage('Give --bonus-opened with the other --bonus options.')
  }

  const nextText = (result: SetupResult) => {
    const text =
      result.ok && (input.nextPicks ?? input.picks) !== undefined
        ? nextPicksText(
            catalog,
            result.wallet,
            id,
            io.today,
            input.nextPicks ? undefined : input.picks,
          )
        : undefined
    return text === undefined ? '' : `\n${text}.`
  }
  if (command === 'add') {
    const result = await store.addCard(input, io.today)
    return report(
      result,
      `Added ${name} to ${where}${result.ok && result.created ? ' (a new wallet)' : ''}.${nextText(result)}`,
      id,
      io,
    )
  }
  const updated = await store.updateCard(input, io.today)
  const bonus =
    updated.ok && input.bonus
      ? updated.wallet.cards.find((c) => c.id === id)?.bonus
      : undefined
  const currency = catalog.cards.find((c) => c.id === id)?.currency
  const tracked =
    bonus && currency !== undefined
      ? `\n${capitalize(trackedBonus(bonus, currencyLabel(catalog, currency)))}.`
      : ''
  return report(
    updated,
    `Updated ${name} in ${where}.${nextText(updated)}${tracked}`,
    id,
    io,
  )
}
