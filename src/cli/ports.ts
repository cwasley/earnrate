import { parseArgs } from 'node:util'
import { CLI_NAME } from '../brand.ts'
import { loadCatalog, walletPath } from '../data/load.ts'
import {
  findPort,
  portByPort,
  portPlace,
  searchPorts,
  type PortByPort,
} from '../engine/ports.ts'
import { confidenceText, listed, pct } from '../engine/text.ts'
import { cardList, dateProblem, optionErrorText } from './args.ts'
import {
  cardsToUse,
  type Io,
  NO_WALLET_HINT,
  RUNTIME_ERROR,
  USAGE_ERROR,
} from './run.ts'

const PORTS_HELP = `Usage: ${CLI_NAME} ports <port> [<port> ...] [options]
       ${CLI_NAME} ports --search <name>

Port by port for a cruise, in the order you stop: what each port pays in,
the card to bring, and the card machine tip. From your wallet, from cards
you name with --cards, or else from every card earnrate knows.

Options:
  --search <name>        Find ports by name, like --search coz.
  --cards <ids>          Use these cards instead of your wallet, comma separated.
  --every-card           Pick from every card earnrate knows, even with a wallet.
  --date <YYYY-MM-DD>    The day you're in port. Default: today.
  --json                 Print the ports as JSON.
  -h, --help             Show this help.
`

export async function runPorts(argv: string[], io: Io): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        search: { type: 'string' },
        cards: { type: 'string' },
        'every-card': { type: 'boolean' },
        date: { type: 'string' },
        json: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    io.stderr(`${optionErrorText(e, 'ports')}\n${PORTS_HELP}`)
    return USAGE_ERROR
  }
  const { values, positionals } = parsed
  if (values.help) {
    io.stdout(PORTS_HELP)
    return 0
  }
  const catalog = await loadCatalog()

  if (values.search !== undefined) {
    const found = searchPorts(catalog, values.search)
    if (values.json) {
      io.stdout(`${JSON.stringify(found, null, 2)}\n`)
      return 0
    }
    if (found.length === 0) {
      io.stdout(`No port matches "${values.search}".\n`)
      return 0
    }
    io.stdout(
      `${found.map((p) => `${p.id.padEnd(20)} ${p.name}, ${portPlace(p.country)}`).join('\n')}\n`,
    )
    return 0
  }

  const problem =
    positionals.length === 0
      ? `Name the ports, like: ${CLI_NAME} ports nassau cozumel roatan`
      : values['every-card'] && values.cards !== undefined
        ? 'Pick --cards or --every-card, not both.'
        : dateProblem(values.date)
  if (problem !== null) {
    io.stderr(`${problem}\n`)
    return USAGE_ERROR
  }
  const ports = []
  for (const name of positionals) {
    const port = findPort(catalog, name)
    if (port === null) {
      const like = searchPorts(catalog, name, 3).map((p) => p.id)
      io.stderr(
        `"${name}" isn't a port earnrate knows.${like.length > 0 ? ` Did you mean ${like.join(', ')}?` : ` Find one with ${CLI_NAME} ports --search <name>.`}\n`,
      )
      return USAGE_ERROR
    }
    ports.push(port)
  }

  const loaded = values['every-card']
    ? 'none'
    : await cardsToUse(catalog, walletPath(io.env), io, {
        cards: cardList(values.cards),
        members: [],
      })
  if (loaded === null) return RUNTIME_ERROR
  const plan = portByPort(catalog, {
    wallet: loaded === 'none' ? null : loaded,
    stops: ports.map((p) => ({ port: p.id, date: values.date ?? null })),
    today: io.today,
  })
  if (values.json) {
    io.stdout(`${JSON.stringify(plan, null, 2)}\n`)
    return 0
  }
  io.stdout(
    `${formatPorts(plan)}${loaded === 'none' && !values['every-card'] ? `\n${NO_WALLET_HINT}\n` : ''}`,
  )
  return 0
}

export function formatPorts(plan: PortByPort): string {
  const lines = ['Port by port', '']
  for (const stop of plan.stops) {
    lines.push(
      stop.country === 'US' ? stop.name : `${stop.name}, ${stop.place}`,
    )
    lines.push(`  ${stop.line}`)
    if (stop.card) {
      const { rate, reason, intro } = stop.card
      const why = intro || reason.startsWith(rate) ? '' : ` (${reason})`
      lines.push(`  Bring ${stop.card.name}: ${rate}${why}`)
      if (intro) lines.push(`  ${intro}`)
      if (stop.card.confidence !== 'high')
        lines.push(
          `  ${confidenceText(stop.card.confidence, { source: 'category', resolvedName: '' })}`,
        )
    } else if (stop.noCard) lines.push(`  ${stop.noCard}`)
    if (stop.note) lines.push(`  ${stop.note}`)
    if (stop.tip) lines.push(`  ${stop.tip}`)
    lines.push('')
  }
  if (plan.everyPort && plan.stops.filter((s) => !s.cruiseAccount).length > 1)
    lines.push(`Your card for every port: ${plan.everyPort.name}.`)
  const nameOf = (id: string) =>
    plan.stops.find((s) => s.portId === id)?.name ?? id
  const ports = new Set(plan.stops.map((s) => s.portId)).size
  for (const { text, stops } of plan.allCharge)
    lines.push(
      stops.length === ports ? text : `${listed(stops.map(nameOf))}: ${text}`,
    )
  if (plan.keepForHome.length > 0)
    lines.push(
      `Keep for home: ${plan.keepForHome.map((c) => (c.foreignFee === null ? c.name : `${c.name} (${pct(c.foreignFee)} foreign fee)`)).join(', ')}.`,
    )
  // An assumption only some stops' cards make names those stops.
  const carded = plan.stops.filter((s) => s.card !== null)
  const where = new Map<string, Set<string>>()
  for (const stop of carded)
    for (const a of stop.card?.assumptions ?? [])
      where.set(a, (where.get(a) ?? new Set()).add(stop.name))
  const all = new Set(carded.map((s) => s.name)).size
  for (const [a, names] of where)
    lines.push(names.size === all ? a : `${listed([...names])}: ${a}`)
  for (const a of plan.assumptions) if (!where.has(a)) lines.push(a)
  return `${lines.join('\n').trimEnd()}\n`
}
