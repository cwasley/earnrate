// What a source-check run did to the checked dates people see: how many of
// the cards it checked now show its day, which don't and why.
//   node scripts/check-dates.ts <results.json> [--fail-unchecked]
// The workflows end with --fail-unchecked, so a run that leaves any card
// with a date older than the run's fails where Collin sees it, after its
// issue comment, unless a person re-read it by hand on or after the run.
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { checksFile, loadCatalog } from '../src/data/load.ts'
import { shortDate } from '../src/engine/text.ts'
import { quotesHash, type SourceStatus } from '../src/schema/checks.ts'
import { withPerkEvidence } from '../src/sources/check.ts'
import {
  loadPageStatus,
  pagesCommand,
  pagesFileBeside,
} from '../src/sources/pages.ts'
import {
  failing,
  failingPages,
  handCheck,
  handCheckCommand,
  problemLines,
  runVerdict,
  RunResultsSchema,
  unchecked,
  type RunResults,
} from '../src/sources/status.ts'

export function datesSummary(
  results: RunResults,
  currentHash: (id: string, mode: 'offers' | 'full') => string | null,
  status?: SourceStatus,
): string {
  const mode = results.run === 'offers' ? 'offers' : 'full'
  const failed = new Set(unchecked(results).map((c) => c.id))
  const passed = results.cards.filter((c) => !failed.has(c.id))
  // A pass on quotes the card no longer has (edited since the run) is
  // recorded, but no page will show it.
  const stale = passed.filter((c) => {
    const v = runVerdict(results, c)
    return v !== undefined && currentHash(c.id, mode) !== v.hash
  })
  const count = (by: string) =>
    passed.filter((c) => runVerdict(results, c)?.by === by).length
  const out = [
    `${results.run} run of ${results.day}: ${String(results.cards.length)} cards checked`,
    `  current date (${results.day}): ${String(passed.length - stale.length)}`,
    `    automatic ${String(count('automatic'))}, browser ${String(count('browser'))}, hand ${String(count('hand'))}`,
  ]
  if (stale.length > 0)
    out.push(
      `  passed, but the card's quotes changed since, so no page shows it: ${String(stale.length)}`,
      ...stale.map((c) => `    ${c.id}`),
    )
  out.push(`  keep an earlier date: ${String(failed.size)}`)
  for (const c of results.cards) {
    if (!failed.has(c.id)) continue
    const hand = handCheck(results, c, status)
    out.push(
      `    ${c.id}${hand === null ? '' : ` (hand-checked on ${shortDate(hand)})`}`,
    )
    for (const line of problemLines(runVerdict(results, c)?.problems ?? []))
      out.push(`      ${line}`)
  }
  return `${out.join('\n')}\n`
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { 'fail-unchecked': { type: 'boolean' } },
  })
  const file = positionals[0]
  if (file === undefined) {
    process.stderr.write(
      'Usage: node scripts/check-dates.ts <results.json> [--fail-unchecked]\n',
    )
    process.exit(1)
  }
  const results = RunResultsSchema.parse(
    JSON.parse(await readFile(file, 'utf8')),
  )
  const catalog = withPerkEvidence(await loadCatalog())
  process.stdout.write(
    datesSummary(
      results,
      (id, mode) => {
        const card = catalog.cards.find((c) => c.id === id)
        return card ? quotesHash(card, mode) : null
      },
      catalog.checks,
    ),
  )
  const red = failing(results, catalog.checks)
  if (values['fail-unchecked'] === true && red.length > 0) {
    process.stderr.write(
      `${String(red.length)} card(s) weren't checked this run or by hand since, so they'd show a date older than it; re-read their pages, then: ${handCheckCommand(red.map((c) => c.id))}\n`,
    )
    process.exitCode = 1
  }
  const checks = checksFile()
  const redPages = failingPages(
    results,
    await loadPageStatus(checks === null ? null : pagesFileBeside(checks)),
  )
  if (redPages.length > 0) {
    process.stdout.write(
      `  pages not checked: ${String(redPages.length)}\n${redPages.map((u) => `    ${u}\n`).join('')}`,
    )
    if (values['fail-unchecked'] === true) {
      process.stderr.write(
        `Open them in Chrome; record a card's pages with its card (above), and any others with: ${pagesCommand(redPages)}\n`,
      )
      process.exitCode = 1
    }
  }
}
