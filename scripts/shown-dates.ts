// The guard fetch-checks.ts runs for a build: every card's shown checked
// date (and offer date) is on or after the last weekly source check, so a
// deploy or release can't ship an older one, and editing a card's quotes
// needs a recorded check before it ships.
import { staleCheckedDates, type CheckCatalog } from '../src/engine/checked.ts'
import { shortDate } from '../src/engine/text.ts'
import {
  MAX_PAGE_AGE_DAYS,
  recordCommands,
  stalePages,
  weeklyRunRecorded,
  type CitedPage,
  type PageStatus,
  type StalePage,
} from '../src/sources/pages.ts'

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

// What the guard says when no weekly run has recorded pages yet: a warning,
// since there is nothing to hold a page to.
export const NO_PAGES_YET =
  "No page is held to its weekly check yet: checks/pages.json on the source-checks branch has no weekly run's pages. Monday's run writes them."

const WHO = {
  automatic: 'automatic',
  chrome: 'opened in Chrome',
  collin: 'Collin opens it',
}
const stalePageLines = (stale: readonly StalePage[]): string[] =>
  stale.map(
    ({ page, why }) =>
      `- ${page.url} (${WHO[page.way]}; ${(page.cards.length > 0 ? page.cards : page.files).join(', ')}): ${why}${page.update === undefined ? '' : `. ${page.update}`}`,
  )
const recordPages = (stale: readonly StalePage[]): string[] => [
  "1. Open each in Chrome (`yarn check-todo` prints what to compare); Collin's are his to open.",
  '2. Record it once what it backs is on main (`cards` marks every page of those cards checked, so read them all first):',
  ...recordCommands(stale.map((s) => s.page)).map((c) => `   ${c}`),
]

function pagesHeld(
  pages: readonly CitedPage[],
  status: PageStatus | undefined,
  today: string,
  overdue: boolean,
): StalePage[] {
  if (status === undefined || !weeklyRunRecorded(status)) return []
  return stalePages(pages, status, today).filter((s) => s.overdue === overdue)
}

// Every page the data cites was checked in the last 7 days (Collin's rule,
// 2026-12-24). The failure's message, or null when every page holds or no
// weekly run has recorded pages.
export function pagesProblem(
  pages: readonly CitedPage[],
  status: PageStatus | undefined,
  today: string,
): string | null {
  const stale = pagesHeld(pages, status, today, true)
  if (stale.length === 0) return null
  return [
    `${String(stale.length)} page(s) the data cites have no passing check in the last ${String(MAX_PAGE_AGE_DAYS)} days:`,
    ...stalePageLines(stale),
    'The fix:',
    ...recordPages(stale),
    '3. Once that run finishes, build again.',
    `Only to ship an urgent fix (a wrong rate, or an outage): ${STALE_DATES_VAR}=${STALE_DATES_WARN} builds anyway and prints these pages as a warning.`,
  ].join('\n')
}

// `yarn deploy` looks for it in what the guard printed.
export const PAGES_WAITING =
  'page(s) have no passing check yet on what earnrate quotes from them now. This build goes ahead'

// The pages with no pass on what's quoted now that aren't overdue yet: named,
// never held against a build.
export function pagesWarning(
  pages: readonly CitedPage[],
  status: PageStatus | undefined,
  today: string,
): string | null {
  const stale = pagesHeld(pages, status, today, false)
  if (stale.length === 0) return null
  return [
    `${String(stale.length)} ${PAGES_WAITING}; one still waiting ${String(MAX_PAGE_AGE_DAYS)} days after a recorded check first saw it stops the next:`,
    ...stalePageLines(stale),
    ...recordPages(stale),
  ].join('\n')
}
