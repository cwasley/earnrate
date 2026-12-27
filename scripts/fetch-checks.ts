// Before a build: checks/sources.json, with passes.json and pages.json beside
// it, from origin's source-checks branch, which only the source-check
// workflows write, so a stale checkout can never show older checked dates than the last run's. With no such branch yet the
// file is removed and pages show review dates, as before. EARNRATE_CHECKS
// set names another file (or none, when empty) instead of fetching. Run by a
// build (GUARDED_BUILDS), it then fails when a card would show a date before
// the last weekly check, or a page the data cites has none in 7 days
// (scripts/shown-dates.ts), with that file too, and only names a page that
// is new or whose quotes just changed; with
// EARNRATE_STALE_DATES=warn it prints them and builds anyway (CI, the
// preview site, or an urgent fix).
import { execFile } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { loadCatalog, passesFileBeside } from '../src/data/load.ts'
import { localToday } from '../src/engine/periods.ts'
import { PassesSchema, SourceStatusSchema } from '../src/schema/checks.ts'
import {
  loadPageStatus,
  loadWeeklyPages,
  pagesFileBeside,
  weeklyRunRecorded,
  type PageStatus,
} from '../src/sources/pages.ts'
import {
  GUARD_PASSED,
  GUARDED_BUILDS,
  NO_PAGES_YET,
  pagesProblem,
  pagesWarning,
  shownDatesProblem,
  STALE_BANNER,
  STALE_DATES_VAR,
  STALE_DATES_WARN,
} from './shown-dates.ts'

const run = promisify(execFile)
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FILE = path.join(ROOT, 'checks', 'sources.json')
const PASSES = passesFileBeside(FILE)
const PAGES = pagesFileBeside(FILE)
const BRANCH = 'source-checks'
const REF = `refs/remotes/origin/${BRANCH}`

const guarded = GUARDED_BUILDS.has(process.env.npm_lifecycle_event ?? '')

function annotate(title: string, text: string): void {
  if (process.env.GITHUB_ACTIONS === 'true')
    console.log(`::warning title=${title}::${text.replaceAll('\n', '%0A')}`)
}

async function guard(pages: PageStatus | undefined): Promise<void> {
  if (!guarded) return
  if (!weeklyRunRecorded(pages)) console.warn(NO_PAGES_YET)
  const cited = await loadWeeklyPages()
  const waiting = pagesWarning(cited, pages, localToday())
  if (waiting !== null) {
    console.warn(waiting)
    annotate('Pages waiting for a check', waiting)
  }
  const problems = [
    shownDatesProblem(await loadCatalog()),
    pagesProblem(cited, pages, localToday()),
  ].filter((p) => p !== null)
  const problem = problems.length === 0 ? null : problems.join('\n\n')
  if (problem === null) {
    console.log(GUARD_PASSED)
  } else if (process.env[STALE_DATES_VAR] === STALE_DATES_WARN) {
    console.error([STALE_BANNER, problem, STALE_BANNER].join('\n'))
    annotate('Shown dates older than the weekly check', problem)
  } else {
    console.error(problem)
    process.exit(1)
  }
}

const given = process.env.EARNRATE_CHECKS
if (given === '') {
  console.log(
    guarded
      ? 'EARNRATE_CHECKS is empty: no checked dates, so answers show review dates and the stale-date check is skipped (there is no weekly run to hold them to).'
      : 'EARNRATE_CHECKS is empty: no checked dates.',
  )
} else if (given !== undefined) {
  console.log(`EARNRATE_CHECKS names ${given}: using it for checked dates.`)
  await guard(await loadPageStatus(pagesFileBeside(path.resolve(given))))
} else {
  const git = (...args: string[]) => run('git', args, { cwd: ROOT })
  const { stdout: heads } = await git('ls-remote', '--heads', 'origin', BRANCH)
  if (heads.trim() === '') {
    // A package or bundle without the file would ship review dates and say
    // nothing, so packing stops here instead.
    const packing = ['prepack', 'mcpb:pack'].includes(
      process.env.npm_lifecycle_event ?? '',
    )
    if (packing) {
      console.error(
        `No ${BRANCH} branch on origin: not packing without checked dates.`,
      )
      process.exit(1)
    }
    await rm(FILE, { force: true })
    await rm(PASSES, { force: true })
    await rm(PAGES, { force: true })
    console.log(`No ${BRANCH} branch on origin yet: pages show review dates.`)
  } else {
    await git('fetch', '--quiet', 'origin', `+${BRANCH}:${REF}`)
    const { stdout } = await git('show', `${REF}:checks/sources.json`)
    const status = SourceStatusSchema.parse(JSON.parse(stdout))
    await mkdir(path.dirname(FILE), { recursive: true })
    await writeFile(FILE, stdout)
    console.log(
      `Checked dates for ${String(Object.keys(status.cards).length)} cards from origin/${BRANCH}.`,
    )
    // Neither is on the branch until a run writes it.
    const beside = async (file: string) => {
      const name = `checks/${path.basename(file)}`
      const { stdout: listed } = await git('ls-tree', '--name-only', REF, name)
      if (listed.trim() === '') {
        await rm(file, { force: true })
        return null
      }
      const text = (await git('show', `${REF}:${name}`)).stdout
      await writeFile(file, text)
      return text
    }
    const passes = await beside(PASSES)
    if (passes !== null) PassesSchema.parse(JSON.parse(passes))
    await beside(PAGES)
    await guard(await loadPageStatus(PAGES))
  }
}
