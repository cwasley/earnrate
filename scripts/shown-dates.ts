// The guard fetch-checks.ts runs for a build: every card's shown checked
// date (and offer date) is on or after the last weekly source check, so a
// deploy or release can't ship an older one, and editing a card's quotes
// needs a recorded check before it ships.
import { staleCheckedDates, type CheckCatalog } from '../src/engine/checked.ts'
import { shortDate } from '../src/engine/text.ts'

// The npm scripts that build something people see.
export const GUARDED_BUILDS: ReadonlySet<string> = new Set([
  'prepack',
  'mcpb:pack',
  'site:build',
  'site:deploy',
  'remote:build',
  'remote:deploy',
  // The iPhone app's build, in its own repo, runs this guard by this name.
  'ios:engine',
  'deploy',
])

// The variable that lets a build ship anyway, and the value that does it.
export const STALE_DATES_VAR = 'EARNRATE_STALE_DATES'
export const STALE_DATES_WARN = 'warn'
// What the guard prints when it ran and every date held, and what it prints
// around the stale cards when the override ships them. `yarn deploy` reads
// both, to tell a pass from a warning from a guard that never ran.
export const GUARD_PASSED =
  'No card shows a date before the last weekly source check.'
export const STALE_BANNER = `!!! ${STALE_DATES_VAR}=${STALE_DATES_WARN}: building with dates older than the last weekly source check !!!`

// The failure's message, or null when every date holds.
export function shownDatesProblem(catalog: CheckCatalog): string | null {
  const { run, stale } = staleCheckedDates(catalog)
  if (run === null || stale.length === 0) return null
  const ids = [...new Set(stale.map((s) => s.id))]
  const lines = ids.map((id) => {
    const parts = stale
      .filter((s) => s.id === id)
      .map(
        (s) => `${s.kind === 'card' ? 'checked' : 'offer'} ${shortDate(s.day)}`,
      )
    return `- ${id}: ${parts.join(', ')}`
  })
  return [
    `${String(ids.length)} card(s) would show a date before the last weekly source check (${shortDate(run)}): ${ids.join(', ')}`,
    ...lines,
    "Their quotes changed after their last pass, or the run couldn't read them.",
    'The fix:',
    "1. Re-read each card's pages in Chrome.",
    `2. Record it (it hashes main's quotes, so merge first): gh workflow run hand-check.yml -f cards=${ids.join(',')}`,
    '3. Once that run finishes, build again.',
    `Only to ship an urgent fix (a wrong rate, or an outage) while these cards are stale: ${STALE_DATES_VAR}=${STALE_DATES_WARN} builds anyway and prints these cards as a warning. Record their check right after.`,
  ].join('\n')
}
