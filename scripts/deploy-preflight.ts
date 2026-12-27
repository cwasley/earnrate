// What `yarn deploy` decides before it deploys, as pure functions over what
// git, gh and the check-date guard said, so tests never shell out.
import { GUARD_PASSED, PAGES_WAITING, STALE_BANNER } from './shown-dates.ts'

export const WORKERS = ['remote', 'site', 'pass'] as const
export type Worker = (typeof WORKERS)[number]

// A finished command. `code` is null when the program isn't installed.
export type Ran = { code: number | null; stdout: string; stderr: string }

// wait: no for now, and asking again later may answer yes.
export type Check = { outcome: 'ok' | 'warn' | 'stop' | 'wait'; text: string }

const ok = (text: string): Check => ({ outcome: 'ok', text })
const stop = (text: string): Check => ({ outcome: 'stop', text })
const wait = (text: string): Check => ({ outcome: 'wait', text })

const count = (n: number, noun: string) =>
  `${String(n)} ${noun}${n === 1 ? '' : 's'}`
export const firstLine = (text: string) => text.trim().split('\n')[0] ?? ''

export const USAGE =
  'Usage: yarn deploy [remote] [site] [pass] [--wait] [--skip-ci]\nNo names deploys all three, in that order. --wait gives CI up to 20 minutes.'

export type DeployArgs = { workers: Worker[]; skipCi: boolean; wait: boolean }

const FLAGS = ['--skip-ci', '--wait']

export function parseDeployArgs(
  argv: string[],
): DeployArgs | { error: string } {
  const unknown = argv.filter(
    (a) => !FLAGS.includes(a) && !(WORKERS as readonly string[]).includes(a),
  )
  if (unknown.length > 0)
    return { error: `Not a Worker or a flag: ${unknown.join(', ')}` }
  const named = WORKERS.filter((w) => argv.includes(w))
  return {
    workers: named.length === 0 ? [...WORKERS] : named,
    skipCi: argv.includes('--skip-ci'),
    wait: argv.includes('--wait'),
  }
}

// `git status --porcelain`: ignored files never appear in it.
export function treeCheck(status: Ran): Check {
  if (status.code !== 0)
    return stop(
      `git status failed, so the working tree can't be read: ${firstLine(status.stderr) || 'no message'}`,
    )
  const lines = status.stdout.split('\n').filter((l) => l.trim() !== '')
  if (lines.length === 0) return ok('The working tree is clean.')
  const shown = lines.slice(0, 5).map((l) => `        ${l}`)
  const more =
    lines.length > 5 ? [`        and ${String(lines.length - 5)} more`] : []
  return stop(
    [
      `The working tree has ${count(lines.length, 'uncommitted change')}. Commit or stash them: a deploy ships exactly what CI checked.`,
      ...shown,
      ...more,
    ].join('\n'),
  )
}

// `git branch --show-current`, empty on a detached HEAD.
export function branchCheck(branch: string): Check {
  const name = branch.trim()
  if (name === 'main') return ok('On main.')
  return stop(
    name === ''
      ? 'HEAD is detached, not on main. Deploys go from main: git switch main'
      : `On ${name}, not main. Deploys go from main: git switch main`,
  )
}

export type OriginFacts = {
  fetch: Ran // FETCH_MAIN
  head: string // git rev-parse HEAD
  origin: string // git rev-parse origin/main
  counts: string // git rev-list --left-right --count HEAD...origin/main
}

// Names origin/main as the ref to move: a bare `git fetch origin main` leaves
// it where it was in a clone whose fetch refspec doesn't cover main.
export const FETCH_MAIN = [
  'fetch',
  'origin',
  '+refs/heads/main:refs/remotes/origin/main',
]

export function originCheck(facts: OriginFacts): Check {
  if (facts.fetch.code !== 0)
    return stop(
      `Fetching origin's main failed, so origin/main may be out of date: ${firstLine(facts.fetch.stderr) || 'no message'}`,
    )
  const head = facts.head.trim()
  if (head !== '' && head === facts.origin.trim())
    return ok(`HEAD is origin/main (${head.slice(0, 7)}).`)
  const [ahead = 0, behind = 0] = facts.counts.trim().split(/\s+/).map(Number)
  if (ahead > 0 && behind > 0)
    return stop(
      `HEAD and origin/main have diverged (${count(ahead, 'commit')} only here, ${count(behind, 'commit')} only on origin). Deploys go from origin/main's commit.`,
    )
  if (behind > 0)
    return stop(
      `HEAD is ${count(behind, 'commit')} behind origin/main. Run: git pull`,
    )
  if (ahead > 0)
    return stop(
      `HEAD has ${count(ahead, 'commit')} that origin/main doesn't. Push, then wait for CI.`,
    )
  return stop('HEAD is not origin/main.')
}

const runsCommand = (workflow: string, sha: string, only: string[]) => [
  'run',
  'list',
  '--workflow',
  workflow,
  '--commit',
  sha,
  ...only,
  '--limit',
  '20',
  '--json',
  'status,conclusion,url,createdAt,databaseId,attempt',
]
const ON_MAIN = ['--branch', 'main', '--event', 'push']
export const CI_COMMAND = (sha: string) => runsCommand('ci.yml', sha, ON_MAIN)
export const MAC_COMMAND = (sha: string) =>
  runsCommand('mac-bundle.yml', sha, ON_MAIN)
export const PR_CI_COMMAND = (sha: string) =>
  runsCommand('ci.yml', sha, ['--event', 'pull_request'])

export type CiRun = {
  status: string
  conclusion: string | null
  url: string
  createdAt: string
  databaseId?: number
  attempt?: number
}

export function ciRuns(stdout: string): CiRun[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const runs = parsed as (Partial<CiRun> | null)[]
  return runs.every(
    (r) =>
      typeof r?.status === 'string' &&
      typeof r.url === 'string' &&
      typeof r.createdAt === 'string',
  )
    ? (runs as CiRun[])
    : null
}

// The commit's newest run, undefined when it has none and null when gh's
// answer isn't a list of runs.
export function newestRun(stdout: string): CiRun | null | undefined {
  const runs = ciRuns(stdout)
  if (runs === null) return null
  return runs.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
}

const SKIP_HINT =
  'Only for an urgent fix, --skip-ci deploys without this check.'

// The newest run for the commit (a re-run keeps its run and takes its newest
// attempt's state), undefined when it has none, or why gh couldn't say.
export function readRun(gh: Ran, what: string): Check | CiRun | undefined {
  if (gh.code === null)
    return stop(
      `gh isn't installed, so ${what} can't be read. Install the GitHub CLI (brew install gh), then: gh auth login`,
    )
  if (gh.code !== 0) {
    const signedOut =
      gh.code === 4 || /gh auth login|HTTP 401|Bad credentials/i.test(gh.stderr)
    return signedOut
      ? stop(`gh is signed out, so ${what} can't be read. Run: gh auth login`)
      : wait(
          `gh couldn't read ${what}: ${firstLine(gh.stderr) || `exit ${String(gh.code)}`}`,
        )
  }
  const latest = newestRun(gh.stdout)
  if (latest === null)
    return wait(`gh's answer about ${what} wasn't a list of runs.`)
  return latest
}

export function ciCheck(gh: Ran, sha: string): Check {
  const short = sha.trim().slice(0, 7)
  const latest = readRun(gh, `CI for ${short}`)
  if (latest && 'outcome' in latest) return latest
  if (latest === undefined)
    return wait(
      `No CI run for ${short} yet. A push to main starts one; wait for it. ${SKIP_HINT}`,
    )
  if (latest.status !== 'completed')
    return wait(
      `CI is still running for ${short} (${latest.status}): ${latest.url}\n        Wait for it to finish. ${SKIP_HINT}`,
    )
  if (latest.conclusion !== 'success')
    return stop(
      `CI did not pass for ${short} (${latest.conclusion ?? 'no conclusion'}): ${latest.url}\n        Fix main first. ${SKIP_HINT}`,
    )
  return ok(`CI passed for ${short}: ${latest.url}`)
}

// An npm release's own check: the Mac bundle run isn't part of ci.yml, and a
// deploy doesn't wait for it. There is no way past it.
export function macCheck(gh: Ran, sha: string): Check {
  const short = sha.trim().slice(0, 7)
  const latest = readRun(gh, `the Mac bundle check for ${short}`)
  if (latest && 'outcome' in latest) return stop(latest.text)
  if (latest === undefined)
    return stop(
      `No Mac bundle run for ${short}. A push to main starts one for the commit it ends on: release that commit.`,
    )
  if (latest.status !== 'completed')
    return stop(
      `The Mac bundle check hasn't finished for ${short} (${latest.status}): ${latest.url}\n        Once it's green, run this again.`,
    )
  if (latest.conclusion !== 'success')
    return stop(
      `The Mac bundle check did not pass for ${short} (${latest.conclusion ?? 'no conclusion'}): ${latest.url}\n        If it never got a Mac, gh run rerun ${latest.url.split('/').at(-1) ?? ''}; if it ran and failed, fix main.`,
    )
  return ok(`The Mac bundle check passed for ${short}: ${latest.url}`)
}

export function ciSkipped(sha: string): Check {
  return {
    outcome: 'warn',
    text: `--skip-ci: CI FOR ${sha.trim().slice(0, 7)} WAS NOT CHECKED. It may be red or still running.`,
  }
}

// EARNRATE_CHECKS swaps or drops the checked dates a build ships, and an
// empty one skips the guard: fine for tests, never for a deploy.
export function checksOverride(value: string | undefined): Check | null {
  if (value === undefined) return null
  return stop(
    `EARNRATE_CHECKS is set (${value === '' ? 'empty' : value}), so the builds wouldn't use origin's checked dates. Unset it to deploy.`,
  )
}

// scripts/fetch-checks.ts run as a guarded build; its own output is shown
// as it runs. It exits 0 without running the guard when origin has no
// source-checks branch, which a build allows and a deploy should hear about.
export function datesCheck(guard: Ran): Check {
  if (guard.code !== 0)
    return stop(
      'The check-date guard (scripts/fetch-checks.ts) stopped the deploy: its message is above.',
    )
  if (guard.stderr.includes(STALE_BANNER))
    return {
      outcome: 'warn',
      text: 'EARNRATE_STALE_DATES=warn: SHIPPING DATES OLDER THAN THE LAST WEEKLY SOURCE CHECK (cards above). Record their check right after.',
    }
  if (guard.stderr.includes(PAGES_WAITING))
    return {
      outcome: 'warn',
      text: 'The check-date guard passed, but some pages are waiting for a check (listed above). Record it within the week.',
    }
  if (guard.stdout.includes(GUARD_PASSED))
    return ok('The check-date guard passed.')
  return {
    outcome: 'warn',
    text: 'THE CHECK-DATE GUARD DID NOT RUN (scripts/fetch-checks.ts says why above), so no date was held to the last weekly source check.',
  }
}

export type Deployed = {
  worker: Worker
  state: 'deployed' | 'failed' | 'not run'
  code?: number | null
}

export async function deployEach(
  workers: readonly Worker[],
  deployOne: (worker: Worker) => Promise<number | null>,
): Promise<Deployed[]> {
  const results: Deployed[] = []
  let stopped = false
  for (const worker of workers) {
    if (stopped) {
      results.push({ worker, state: 'not run' })
      continue
    }
    const code = await deployOne(worker)
    if (code === 0) results.push({ worker, state: 'deployed' })
    else {
      results.push({ worker, state: 'failed', code })
      stopped = true
    }
  }
  return results
}

export type Live =
  'passed' | 'failed' | 'remote not chosen' | 'remote not deployed'

export type Summary = {
  commit: string
  ci: string
  version: string
  dataVersion: string
  deployed: Deployed[]
  live: Live
  warnings: string[]
}

const LIVE_TEXT: Record<Live, string> = {
  passed: 'passed',
  failed: 'FAILED (its report is above)',
  'remote not chosen': "not run (remote wasn't part of this deploy)",
  'remote not deployed': "not run (remote wasn't deployed)",
}

function deployedText(d: Deployed, all: Deployed[]): string {
  if (d.state === 'deployed') return 'deployed'
  const failed = all.find((x) => x.state === 'failed')?.worker ?? ''
  if (d.state === 'not run') return `NOT DEPLOYED (stopped after ${failed})`
  // A deploy command can fail after wrangler finished (the site's ends with
  // an IndexNow ping), so a failure isn't proof the old build is still live.
  return `FAILED (yarn ${d.worker}:deploy ${d.code === null ? "couldn't start" : `exited ${String(d.code)}`}); its output above says how far it got`
}

export function summaryLines(s: Summary): string[] {
  const row = (label: string, value: string) => `  ${label.padEnd(12)}${value}`
  return [
    'Summary',
    row('commit', s.commit),
    row('CI', s.ci),
    row('earnrate', s.version),
    row('data', s.dataVersion),
    ...s.deployed.map((d) => row(d.worker, deployedText(d, s.deployed))),
    row('live check', LIVE_TEXT[s.live]),
    ...s.warnings.map((w) => row('warning', w)),
  ]
}

export function succeeded(s: Summary): boolean {
  return (
    s.deployed.every((d) => d.state === 'deployed') &&
    (s.live === 'passed' || s.live === 'remote not chosen')
  )
}
