// The CI half of `yarn deploy`'s preflight. Main's own run on HEAD decides;
// until it's done, the pull request that became HEAD can stand in for it when
// its run tested exactly HEAD's files.
import {
  CI_COMMAND,
  ciCheck,
  ciRuns,
  firstLine,
  MAC_COMMAND,
  newestRun,
  PR_CI_COMMAND,
  readRun,
  type Check,
  type CiRun,
  type Ran,
} from './deploy-preflight.ts'

type Run = (command: string, args: string[]) => Promise<Ran>

// What the summary says the deploy relied on, once a check passes.
export type CiAnswer = Check & { reliedOn?: string }

// Every job ci.yml gives a pull request, by the name GitHub lists it under.
// tests/deploy-ci.test.ts holds it to ci.yml.
export const CI_JOBS = [
  'static',
  'test (1)',
  'test (2)',
  'test (3)',
  'build',
  'package-on-node-22',
  'bundle-on-windows',
]

const SHA = /^[0-9a-f]{40}$/
const INDENT = '\n        '
const REPO = 'repos/{owner}/{repo}' // gh fills these in
const api = (route: string) => ['api', `${REPO}/${route}`]

// Why the pull request doesn't count: never a refusal, only "wait for main".
class NoProof extends Error {}

type Job = {
  id: number
  name: string
  status: string
  conclusion: string | null
}

function parsed(done: Ran, what: string): unknown {
  if (done.code !== 0)
    throw new NoProof(
      `GitHub didn't give ${what} (${firstLine(done.stderr) || `exit ${String(done.code)}`})`,
    )
  try {
    return JSON.parse(done.stdout) as unknown
  } catch {
    throw new NoProof(`GitHub's answer about ${what} couldn't be read`)
  }
}

async function jobsOf(run: Run, ci: CiRun, whose: string): Promise<Job[]> {
  const what = `the jobs of ${whose} run`
  if (typeof ci.databaseId !== 'number')
    throw new NoProof(`GitHub's answer about ${what} couldn't be read`)
  const route = `actions/runs/${String(ci.databaseId)}/jobs?per_page=100`
  const answer = parsed(await run('gh', api(route)), what) as {
    total_count?: number
    jobs?: Job[]
  } | null
  const jobs = answer?.jobs
  if (!Array.isArray(jobs) || answer?.total_count !== jobs.length)
    throw new NoProof(`GitHub's list of ${what} isn't complete`)
  return jobs
}

const failed = (r: { status: string; conclusion: string | null }) =>
  r.status === 'completed' && r.conclusion !== 'success'

type Pull = { number: number; sha: string }

async function pullMergedAs(run: Run, head: string): Promise<Pull> {
  const what = 'the pull request behind this commit'
  const answer = parsed(
    await run('gh', api(`commits/${head}/pulls?per_page=100`)),
    what,
  )
  if (!Array.isArray(answer))
    throw new NoProof(`GitHub's answer about ${what} couldn't be read`)
  const pulls = (
    answer as ({
      number?: number
      merged_at?: string | null
      merge_commit_sha?: string | null
      base?: { ref?: string }
      head?: { sha?: string }
    } | null)[]
  ).filter(
    (p) =>
      p?.merge_commit_sha === head && p.merged_at && p.base?.ref === 'main',
  )
  const [pull] = pulls
  if (!pull || pulls.length > 1)
    throw new NoProof("this commit isn't one pull request's merge into main")
  const sha = pull.head?.sha ?? ''
  if (typeof pull.number !== 'number' || !SHA.test(sha))
    throw new NoProof(`GitHub's answer about ${what} couldn't be read`)
  return { number: pull.number, sha }
}

async function gitLine(run: Run, args: string[]): Promise<string | null> {
  const done = await run('git', args)
  return done.code === 0 ? done.stdout.trim() : null
}

async function treeOf(run: Run, sha: string): Promise<string | null> {
  const tree = await gitLine(run, ['rev-parse', '--verify', `${sha}^{tree}`])
  return tree !== null && SHA.test(tree) ? tree : null
}

// A pull request's run tests its head merged into its base at the time, which
// isn't always the head's own files (main can move and move back, the base can
// be changed), and nothing in GitHub's API keeps that commit. The checkout
// step prints it before any of the repo's own code runs, so the first is real.
export function testedCommit(log: string, pull: number): string | null {
  const ref = `:refs/remotes/pull/${String(pull)}/merge`
  const at = log.indexOf(ref)
  const sha = at < 40 ? '' : log.slice(at - 40, at)
  return SHA.test(sha) ? sha : null
}

async function pullProof(run: Run, head: string) {
  const pull = await pullMergedAs(run, head)
  const name = `pull request #${String(pull.number)}`

  const parents = await gitLine(run, ['rev-list', '--parents', '-n', '1', head])
  if (parents?.split(' ').length !== 2)
    throw new NoProof(`${name} wasn't squash-merged`)

  const tree = await treeOf(run, head)
  let theirs = await treeOf(run, pull.sha)
  if (theirs === null) {
    await run('git', [
      'fetch',
      'origin',
      `refs/pull/${String(pull.number)}/head`,
    ])
    theirs = await treeOf(run, pull.sha)
  }
  if (tree === null || theirs === null)
    throw new NoProof(`${name}'s last commit couldn't be fetched`)
  if (tree !== theirs)
    throw new NoProof(`main's code isn't the same as ${name}'s last commit`)

  const latest = readRun(
    await run('gh', PR_CI_COMMAND(pull.sha)),
    `CI for ${name}`,
  )
  if (latest && 'outcome' in latest)
    throw new NoProof(`CI for ${name} couldn't be read`)
  if (latest === undefined) throw new NoProof(`${name} has no CI run`)
  if (latest.status !== 'completed' || latest.conclusion !== 'success')
    throw new NoProof(
      `CI for ${name} isn't green (${latest.conclusion || latest.status}): ${latest.url}`,
    )
  const jobs = await jobsOf(run, latest, `${name}'s`)
  const bad = jobs.find(
    (j) => j.status !== 'completed' || j.conclusion !== 'success',
  )
  if (bad)
    throw new NoProof(
      `${bad.name} didn't pass on ${name} (${bad.conclusion ?? bad.status})`,
    )
  const missing = CI_JOBS.filter((n) => !jobs.some((j) => j.name === n))
  if (missing.length > 0)
    throw new NoProof(`${missing.join(', ')} didn't run on ${name}`)

  const job = jobs.find((j) => j.name === CI_JOBS[0])
  const log = await run('gh', [
    'run',
    'view',
    '--job',
    String(job?.id),
    '--log',
  ])
  const tested = log.code === 0 ? testedCommit(log.stdout, pull.number) : null
  if (tested === null)
    throw new NoProof(`the log doesn't say which commit ${name}'s run tested`)
  const what = `the commit ${name}'s run tested`
  const commit = parsed(
    await run('gh', api(`git/commits/${tested}`)),
    what,
  ) as { tree?: { sha?: string } } | null
  if (commit?.tree?.sha !== tree)
    throw new NoProof(`${name}'s run tested other code than main has now`)

  return { name, sha: pull.sha, url: latest.url }
}

function macNote(gh: Ran): string {
  const mac = readRun(gh, 'the Mac bundle check')
  if (mac && 'outcome' in mac) return "The Mac bundle run couldn't be read."
  if (mac === undefined) return "The Mac bundle run hasn't started."
  if (mac.status !== 'completed')
    return `The Mac bundle run is still going: ${mac.url}`
  return mac.conclusion === 'success'
    ? 'The Mac bundle run passed.'
    : `The Mac bundle run did not pass: ${mac.url}`
}

export async function ciAnswer(run: Run, head: string): Promise<CiAnswer> {
  const short = head.slice(0, 7)
  const gh = await run('gh', CI_COMMAND(head))
  const main = ciCheck(gh, head)
  const latest = newestRun(gh.stdout)
  if (main.outcome === 'ok')
    return { ...main, reliedOn: `main's run on ${short}: ${latest?.url ?? ''}` }
  // Unread, main could be red, and a red main outranks the pull request.
  if (main.outcome === 'stop' || gh.code !== 0 || latest === null) return main

  try {
    const runs = ciRuns(gh.stdout) ?? []
    if (runs.some(failed) || (latest && latest.attempt !== 1))
      throw new NoProof('main has run CI on this commit before')
    if (latest) {
      const red = (await jobsOf(run, latest, "main's")).find(failed)
      if (red)
        return {
          outcome: 'stop',
          text: `CI is failing for ${short} (${red.name}: ${red.conclusion ?? 'no conclusion'}): ${latest.url}${INDENT}Fix main first.`,
        }
    }
    const proof = await pullProof(run, head)
    const own = latest
      ? `Main's own run is still going: ${latest.url}`
      : "Main's own run hasn't started."
    const mac = macNote(await run('gh', MAC_COMMAND(head)))
    return {
      outcome: 'ok',
      text: [
        `CI passed for the same code on ${proof.name} (${proof.sha.slice(0, 7)}): ${proof.url}`,
        own,
        `${mac} An npm release needs both green.`,
      ].join(INDENT),
      reliedOn: `${proof.name}'s run, same code: ${proof.url}\n${' '.repeat(14)}${own}`,
    }
  } catch (e) {
    if (!(e instanceof NoProof)) throw e
    return {
      ...main,
      text: `${main.text}${INDENT}The pull request's CI can't stand in: ${e.message}.`,
    }
  }
}

export const WAIT_MS = 20 * 60_000
export const POLL_MS = 20_000

export type Clock = {
  now: () => number
  sleep: (ms: number) => Promise<void>
}

// Asks until the answer is a yes or a no. Each new reason to wait is said once.
export async function waitForCi(
  ask: () => Promise<CiAnswer>,
  clock: Clock,
  waiting: (text: string) => void,
): Promise<{ answer: CiAnswer; waited: boolean }> {
  const end = clock.now() + WAIT_MS
  let said = ''
  for (let waited = false; ; waited = true) {
    const answer = await ask()
    if (answer.outcome !== 'wait') return { answer, waited }
    if (clock.now() + POLL_MS > end)
      return {
        answer: {
          outcome: 'stop',
          text: `Waited ${String(WAIT_MS / 60_000)} minutes for CI. ${answer.text}`,
        },
        waited,
      }
    if (answer.text !== said) waiting(answer.text)
    said = answer.text
    await clock.sleep(POLL_MS)
  }
}
