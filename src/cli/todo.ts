import { writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { CLI_NAME } from '../brand.ts'
import { fileProblem } from '../data/file-problem.ts'
import { loadCatalog, walletPath } from '../data/load.ts'
import { checklist, checklistCalendar } from '../engine/checklist.ts'
import { cardText } from '../format/card-text.ts'
import { dateProblem, optionErrorText } from './args.ts'
import {
  displayPath,
  readWallet,
  RUNTIME_ERROR,
  USAGE_ERROR,
  usableWallet,
  type Io,
} from './run.ts'

const TODO_HELP = `Usage: ${CLI_NAME} todo [--ics <file>] [--date <YYYY-MM-DD>]

What your saved cards need this period, soonest first: bonuses to activate,
categories to pick, spending caps running low, welcome bonuses to finish,
spend bonuses you're close to, statement credits to enroll in or use, first-year
rates ending, and rotating categories the bank hasn't posted yet. Then, for
60 days, changes a bank made to your cards' terms and corrections earnrate
made to its data about them.

Options:
  --ics <file>          Also write the dated items as a calendar file to import
                        into your calendar app, with reminders two days before.
  --date <YYYY-MM-DD>   The day to check. Default: today.
  -h, --help            Show this help.
`

export async function runTodo(argv: string[], io: Io): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        ics: { type: 'string' },
        date: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    io.stderr(`${optionErrorText(e, 'todo')}\n${TODO_HELP}`)
    return USAGE_ERROR
  }
  const { values } = parsed
  if (values.help) {
    io.stdout(TODO_HELP)
    return 0
  }
  const problem = dateProblem(values.date)
  if (problem !== null) {
    io.stderr(`${problem}\n`)
    return USAGE_ERROR
  }
  const catalog = await loadCatalog()
  const file = walletPath(io.env)
  const loaded = await readWallet(file, io)
  const wallet = loaded && usableWallet(loaded, catalog, file, io)
  if (wallet === null) return RUNTIME_ERROR
  const today = values.date ?? io.today
  const items = checklist(
    catalog,
    wallet,
    today,
    undefined,
    cardText(catalog).shortName,
  )
  io.stdout(
    items.length === 0
      ? 'Nothing to do: every bonus is activated, every pick is made, and no cap or welcome bonus needs attention.\n'
      : `${items.map((i) => `- ${i.text}`).join('\n')}\n`,
  )
  if (values.ics !== undefined) {
    const stamp = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`
    try {
      await writeFile(values.ics, checklistCalendar(items, stamp))
    } catch (e) {
      const problem = fileProblem(e)
      if (problem === null) throw e
      io.stderr(`Couldn't write ${displayPath(values.ics)}: ${problem}.\n`)
      return RUNTIME_ERROR
    }
    io.stdout(
      `Wrote ${displayPath(values.ics)}; open it to add the dates to your calendar.\n`,
    )
  }
  return 0
}
