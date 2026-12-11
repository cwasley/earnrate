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
])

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
    `${String(ids.length)} card(s) would show a date before the last weekly source check (${shortDate(run)}):`,
    ...lines,
    "Their quotes changed after their last pass, or the run couldn't read them.",
    `Re-read each one's pages in Chrome, then record it (it hashes main's quotes, so merge first): gh workflow run hand-check.yml -f cards=${ids.join(',')}`,
    'Once that run finishes, build again.',
  ].join('\n')
}
