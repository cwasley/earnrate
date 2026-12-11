// Before a build: checks/sources.json from origin's source-checks branch,
// which only the source-check workflows write, so a stale checkout can never
// show older checked dates than the last run's. With no such branch yet the
// file is removed and pages show review dates, as before. EARNRATE_CHECKS
// set (a file, or empty for none) skips this. Run by a build (GUARDED_BUILDS),
// it then fails when a card would show a date before the last weekly check
// (scripts/shown-dates.ts), or only warns with EARNRATE_STALE_DATES=warn.
import { execFile } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { loadCatalog } from '../src/data/load.ts'
import { SourceStatusSchema } from '../src/schema/checks.ts'
import { GUARDED_BUILDS, shownDatesProblem } from './shown-dates.ts'

const run = promisify(execFile)
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FILE = path.join(ROOT, 'checks', 'sources.json')
const BRANCH = 'source-checks'
const REF = `refs/remotes/origin/${BRANCH}`

if (process.env.EARNRATE_CHECKS !== undefined) {
  console.log('EARNRATE_CHECKS is set: using it for checked dates.')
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
    if (GUARDED_BUILDS.has(process.env.npm_lifecycle_event ?? '')) {
      const problem = shownDatesProblem(await loadCatalog())
      // CI sets warn: a pull request's author can't record a check on
      // quotes that aren't on main yet, nor fix another card's.
      if (problem !== null && process.env.EARNRATE_STALE_DATES === 'warn') {
        console.log(
          `::warning title=Shown dates older than the weekly check::${problem.replaceAll('\n', '%0A')}`,
        )
      } else if (problem !== null) {
        console.error(problem)
        process.exit(1)
      }
    }
  }
}
