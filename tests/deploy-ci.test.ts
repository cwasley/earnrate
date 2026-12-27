import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'
import {
  CI_JOBS,
  POLL_MS,
  testedCommit,
  WAIT_MS,
} from '../scripts/deploy-ci.ts'
import type { Ran } from '../scripts/deploy-preflight.ts'
import { deploy } from '../scripts/deploy.ts'
import { GUARD_PASSED } from '../scripts/shown-dates.ts'
import { ROOT } from './helpers.ts'

const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const PARENT = '0'.repeat(40)
const PULL_HEAD = 'c'.repeat(40)
const TESTED = 'd'.repeat(40)
const TREE = '1'.repeat(40)
const OTHER_TREE = '2'.repeat(40)
const url = (id: number) =>
  `https://github.com/cwasley/earnrate/actions/runs/${String(id)}`
const MAIN = 101
const PULL = 202
const MAC = 303

const ran = (stdout = '', code: number | null = 0, stderr = ''): Ran => ({
  code,
  stdout,
  stderr,
})
const json = (value: unknown) => ran(JSON.stringify(value))
const DOWN = ran('', 1, 'HTTP 502: Bad gateway')

const run = (
  databaseId: number,
  status: string,
  conclusion: string,
  attempt = 1,
) => ({
  databaseId,
  attempt,
  status,
  conclusion,
  url: url(databaseId),
  createdAt: '2026-12-27T10:00:00Z',
})
const jobs = (changes: Record<string, string | null> = {}) => {
  const list = CI_JOBS.map((name, id) => ({
    id,
    name,
    status: 'completed',
    conclusion: 'success',
    ...(name in changes ? { conclusion: changes[name] } : {}),
  })).filter((j) => j.conclusion !== null)
  return json({ total_count: list.length, jobs: list })
}
const pull = (changes: Record<string, unknown> = {}) => ({
  number: 7,
  merged_at: '2026-12-27T10:00:00Z',
  merge_commit_sha: HEAD,
  base: { ref: 'main' },
  head: { sha: PULL_HEAD },
  ...changes,
})

const RUNNING = json([run(MAIN, 'in_progress', '')])
const GREEN = json([run(MAIN, 'completed', 'success')])
const RED = json([run(MAIN, 'completed', 'failure')])

// Main's run is still going, and the pull request that became HEAD was green
// on the same code. Each test changes what it's about.
const WORLD: Record<string, Ran> = {
  'git status --porcelain': ran(),
  'git branch --show-current': ran('main\n'),
  'git fetch origin': ran(),
  'git rev-parse HEAD': ran(`${HEAD}\n`),
  'git rev-parse origin/main': ran(`${HEAD}\n`),
  'git rev-parse --short HEAD': ran('a1b2c3d\n'),
  'git rev-list --left-right': ran('0\t0\n'),
  'git rev-list --parents': ran(`${HEAD} ${PARENT}\n`),
  [`git rev-parse --verify ${HEAD}^{tree}`]: ran(`${TREE}\n`),
  [`git rev-parse --verify ${PULL_HEAD}^{tree}`]: ran(`${TREE}\n`),
  [`gh run list --workflow ci.yml --commit ${HEAD} --branch main --event push`]:
    RUNNING,
  [`gh run list --workflow mac-bundle.yml --commit ${HEAD}`]: json([
    run(MAC, 'queued', ''),
  ]),
  [`gh run list --workflow ci.yml --commit ${PULL_HEAD} --event pull_request`]:
    json([run(PULL, 'completed', 'success')]),
  [`gh api repos/{owner}/{repo}/actions/runs/${String(MAIN)}/jobs?per_page=100`]:
    json({
      total_count: 1,
      jobs: [{ id: 1, name: 'static', status: 'queued', conclusion: null }],
    }),
  [`gh api repos/{owner}/{repo}/actions/runs/${String(PULL)}/jobs?per_page=100`]:
    jobs(),
  [`gh api repos/{owner}/{repo}/commits/${HEAD}/pulls?per_page=100`]: json([
    pull(),
  ]),
  'gh run view --job 0 --log': ran(
    `static\tcheckout\tgit fetch origin +${TESTED}:refs/remotes/pull/7/merge\n`,
  ),
  [`gh api repos/{owner}/{repo}/git/commits/${TESTED}`]: json({
    tree: { sha: TREE },
  }),
  'node scripts/fetch-checks.ts': ran(`${GUARD_PASSED}\n`),
  'yarn pass:deploy': ran(),
}
const KEYS = Object.keys(WORLD)
const only = (...parts: string[]) => {
  const found = KEYS.filter((k) => parts.every((p) => k.includes(p)))
  if (found.length !== 1) throw new Error(`${parts.join()}: ${found.join()}`)
  return found[0] ?? ''
}
const MAIN_RUN = only('ci.yml', '--branch main')
const MAIN_JOBS = only(`runs/${String(MAIN)}/jobs`)
const PULL_RUN = only('--event pull_request')
const PULL_JOBS = only(`runs/${String(PULL)}/jobs`)
const PULLS = only('/pulls')
const PULL_TREE = only(`${PULL_HEAD}^{tree}`)
const MAC_RUN = only('mac-bundle.yml')
const LOG = only('run view')
const TESTED_TREE = only('git/commits')

// An answer may be a function of how long the deploy has waited.
type Answer = Ran | ((waited: number, asked: number) => Ran)

async function attempt(
  changes: Record<string, Answer> = {},
  flags: string[] = [],
) {
  const world: Record<string, Answer> = { ...WORLD, ...changes }
  const lines: string[] = []
  const said: string[] = []
  let clock = 0
  const code = await deploy(['pass', ...flags], {
    run: (command, args) => {
      const line = [
        command === process.execPath ? 'node' : command,
        ...args,
      ].join(' ')
      lines.push(line)
      const key = Object.keys(world)
        .filter((k) => line === k || line.startsWith(`${k} `))
        .sort((a, b) => b.length - a.length)[0]
      if (key === undefined) throw new Error(`unexpected command: ${line}`)
      const answer = world[key] ?? ran()
      const asked = lines.filter((l) => l === line).length
      return Promise.resolve(
        typeof answer === 'function' ? answer(clock, asked) : answer,
      )
    },
    env: {},
    say: (line) => said.push(line),
    clock: {
      now: () => clock,
      sleep: (ms) => {
        clock += ms
        return Promise.resolve()
      },
    },
    versions: () =>
      Promise.resolve({ version: '0.2.45', dataVersion: '2026.12.12.2' }),
    notes: { file: '/tmp/notes', read: () => Promise.resolve('') },
  })
  return {
    code,
    lines,
    waited: clock,
    deployed: lines.includes('yarn pass:deploy'),
    out: said.join('\n'),
  }
}

describe("before main's run is done, the pull request's run counts", () => {
  test('when it was green on the same code, saying what is still running', async () => {
    const r = await attempt()
    expect(r.code).toBe(0)
    expect(r.deployed).toBe(true)
    expect(r.waited).toBe(0)
    expect(r.out).toContain(
      [
        `  ok    CI passed for the same code on pull request #7 (ccccccc): ${url(PULL)}`,
        `        Main's own run is still going: ${url(MAIN)}`,
        `        The Mac bundle run is still going: ${url(MAC)} An npm release needs both green.`,
      ].join('\n'),
    )
    expect(r.out).toContain(
      [
        `  CI          pull request #7's run, same code: ${url(PULL)}`,
        `              Main's own run is still going: ${url(MAIN)}`,
      ].join('\n'),
    )
  })

  test("when main's run hasn't been created yet", async () => {
    const r = await attempt({ [MAIN_RUN]: json([]) })
    expect(r.deployed).toBe(true)
    expect(r.out).toContain("Main's own run hasn't started.")
  })

  test('fetching its last commit when this clone lacks it', async () => {
    const r = await attempt({
      [PULL_TREE]: (_, asked) => (asked === 1 ? ran('', 128) : ran(TREE)),
    })
    expect(r.lines).toContain('git fetch origin refs/pull/7/head')
    expect(r.deployed).toBe(true)
  })

  test("whatever the Mac bundle's run says", async () => {
    const r = await attempt({
      [MAC_RUN]: json([run(MAC, 'completed', 'failure')]),
    })
    expect(r.deployed).toBe(true)
    expect(r.out).toContain(`The Mac bundle run did not pass: ${url(MAC)}`)
    expect((await attempt({ [MAC_RUN]: DOWN })).out).toContain(
      "The Mac bundle run couldn't be read.",
    )
  })
})

describe("the deploy waits for main's run", () => {
  const cases: [string, Record<string, Answer>, string][] = [
    [
      'when a job failed on the pull request',
      { [PULL_JOBS]: jobs({ build: 'failure' }) },
      "build didn't pass on pull request #7 (failure)",
    ],
    [
      'when a job was skipped',
      { [PULL_JOBS]: jobs({ 'test (2)': 'skipped' }) },
      "test (2) didn't pass on pull request #7 (skipped)",
    ],
    [
      'when a job was canceled',
      { [PULL_JOBS]: jobs({ static: 'cancelled' }) },
      "static didn't pass",
    ],
    [
      'when a job is missing',
      { [PULL_JOBS]: jobs({ 'bundle-on-windows': null }) },
      "bundle-on-windows didn't run on pull request #7",
    ],
    [
      'when the list of jobs is cut short',
      { [PULL_JOBS]: json({ total_count: 9, jobs: [] }) },
      "isn't complete",
    ],
    [
      "when the pull request's run failed",
      { [PULL_RUN]: json([run(PULL, 'completed', 'failure')]) },
      "CI for pull request #7 isn't green (failure)",
    ],
    [
      "when the pull request's run is still going",
      { [PULL_RUN]: json([run(PULL, 'in_progress', '')]) },
      "isn't green (in_progress)",
    ],
    [
      'when the pull request has no run',
      { [PULL_RUN]: json([]) },
      'pull request #7 has no CI run',
    ],
    [
      'when the code differs',
      { [PULL_TREE]: ran(OTHER_TREE) },
      "main's code isn't the same as pull request #7's last commit",
    ],
    [
      "when the pull request's commit can't be fetched",
      { [PULL_TREE]: ran('', 128) },
      "couldn't be fetched",
    ],
    [
      "when its run tested it merged into code main doesn't have",
      { [TESTED_TREE]: json({ tree: { sha: OTHER_TREE } }) },
      "pull request #7's run tested other code than main has now",
    ],
    [
      "when the log doesn't name the commit tested",
      { [LOG]: ran('expired', 0) },
      "the log doesn't say which commit",
    ],
    [
      'on a direct push to main',
      { [PULLS]: json([]) },
      "this commit isn't one pull request's merge into main",
    ],
    [
      'when the commit is only listed in a pull request, not its merge',
      { [PULLS]: json([pull({ merge_commit_sha: PULL_HEAD })]) },
      "this commit isn't one pull request's merge into main",
    ],
    [
      'when the pull request was merged into another branch',
      { [PULLS]: json([pull({ base: { ref: 'release' } })]) },
      "this commit isn't one pull request's merge into main",
    ],
    [
      'on a merge commit',
      {
        [only('--parents')]: ran(`${HEAD} ${PARENT} ${PULL_HEAD}`),
      },
      "pull request #7 wasn't squash-merged",
    ],
    [
      "when GitHub can't name the pull request",
      { [PULLS]: DOWN },
      'HTTP 502: Bad gateway',
    ],
    [
      "when GitHub can't list its runs",
      { [PULL_RUN]: DOWN },
      "CI for pull request #7 couldn't be read",
    ],
    [
      "when GitHub can't list its jobs",
      { [PULL_JOBS]: DOWN },
      'HTTP 502: Bad gateway',
    ],
    [
      "when GitHub can't say how main's jobs are doing",
      { [MAIN_JOBS]: DOWN },
      'HTTP 502: Bad gateway',
    ],
    [
      "when main's run is a second attempt",
      { [MAIN_RUN]: json([run(MAIN, 'in_progress', '', 2)]) },
      'main has run CI on this commit before',
    ],
  ]
  test.each(cases)('%s', async (_, changes, says) => {
    const r = await attempt(changes)
    expect(r.code).toBe(1)
    expect(r.deployed).toBe(false)
    expect(r.waited).toBe(0)
    expect(r.out).toContain('  STOP  CI is still running for a1b2c3d')
    expect(r.out).toContain("The pull request's CI can't stand in: ")
    expect(r.out).toContain(says)
    expect(r.out).toContain('yarn deploy --wait')
  })

  test("and never reads the pull request when main's run is unreadable", async () => {
    for (const answer of [DOWN, ran('<html>'), ran('', null)]) {
      const r = await attempt({ [MAIN_RUN]: answer })
      expect(r.deployed).toBe(false)
      expect(r.lines.some((l) => l.includes('/pulls'))).toBe(false)
    }
  })
})

describe('a red main refuses, whatever the pull request says', () => {
  test('when its run failed or was canceled', async () => {
    for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
      const r = await attempt(
        { [MAIN_RUN]: json([run(MAIN, 'completed', conclusion)]) },
        ['--wait'],
      )
      expect(r.deployed).toBe(false)
      expect(r.waited).toBe(0)
      expect(r.out).toContain(
        `  STOP  CI did not pass for a1b2c3d (${conclusion})`,
      )
    }
  })

  test('when one of its jobs has failed and the rest still run', async () => {
    const r = await attempt({ [MAIN_JOBS]: jobs({ 'test (3)': 'failure' }) }, [
      '--wait',
    ])
    expect(r.deployed).toBe(false)
    expect(r.waited).toBe(0)
    expect(r.out).toContain(
      `  STOP  CI is failing for a1b2c3d (test (3): failure): ${url(MAIN)}`,
    )
  })
})

describe('--wait', () => {
  const DIRECT_PUSH = { [PULLS]: json([]) }
  const later = (ms: number, before: Ran, after: Ran) => (waited: number) =>
    waited < ms ? before : after

  test("deploys once main's run is green, saying the wait once", async () => {
    const r = await attempt(
      { ...DIRECT_PUSH, [MAIN_RUN]: later(POLL_MS * 3, RUNNING, GREEN) },
      ['--wait'],
    )
    expect(r.code).toBe(0)
    expect(r.waited).toBe(POLL_MS * 3)
    expect(r.out.match(/ {2}wait {2}/g)).toHaveLength(1)
    expect(r.out).toContain(`  CI          main's run on a1b2c3d: ${url(MAIN)}`)
  })

  test("deploys on the pull request's run when that is green first", async () => {
    const r = await attempt(
      {
        [PULL_RUN]: later(
          POLL_MS,
          json([run(PULL, 'in_progress', '')]),
          json([run(PULL, 'completed', 'success')]),
        ),
      },
      ['--wait'],
    )
    expect(r.code).toBe(0)
    expect(r.waited).toBe(POLL_MS)
    expect(r.out).toContain("pull request #7's run, same code")
  })

  test("stops as soon as main's run is red", async () => {
    const r = await attempt(
      { ...DIRECT_PUSH, [MAIN_RUN]: later(POLL_MS * 2, RUNNING, RED) },
      ['--wait'],
    )
    expect(r.deployed).toBe(false)
    expect(r.waited).toBe(POLL_MS * 2)
  })

  test('gives up after 20 minutes', async () => {
    const r = await attempt(DIRECT_PUSH, ['--wait'])
    expect(r.code).toBe(1)
    expect(r.deployed).toBe(false)
    expect(r.waited).toBe(WAIT_MS)
    expect(WAIT_MS).toBe(20 * 60 * 1000)
    expect(r.out).toContain(
      '  STOP  Waited 20 minutes for CI. CI is still running for a1b2c3d',
    )
    expect(r.out).toMatch(/Nothing was deployed\.$/)
    expect(r.out).not.toContain('--wait')
  })

  test('keeps asking through a GitHub outage, but not without gh', async () => {
    const back = await attempt({ [MAIN_RUN]: later(POLL_MS, DOWN, GREEN) }, [
      '--wait',
    ])
    expect(back.code).toBe(0)
    expect(back.waited).toBe(POLL_MS)
    for (const gone of [ran('', null), ran('', 4)]) {
      const r = await attempt({ [MAIN_RUN]: gone }, ['--wait'])
      expect(r.deployed).toBe(false)
      expect(r.waited).toBe(0)
    }
  })

  test('checks the checkout again after waiting', async () => {
    const waits = {
      ...DIRECT_PUSH,
      [MAIN_RUN]: later(POLL_MS, RUNNING, GREEN),
    }
    const moved = `${'e'.repeat(40)}\n`
    for (const change of [
      { 'git status --porcelain': later(POLL_MS, ran(), ran(' M a.ts\n')) },
      { 'git rev-parse origin/main': later(POLL_MS, ran(HEAD), ran(moved)) },
      {
        'git rev-parse HEAD': later(POLL_MS, ran(HEAD), ran(moved)),
        'git rev-parse origin/main': later(POLL_MS, ran(HEAD), ran(moved)),
      },
    ]) {
      const r = await attempt({ ...waits, ...change }, ['--wait'])
      expect(r.waited).toBe(POLL_MS)
      expect(r.code).toBe(1)
      expect(r.deployed).toBe(false)
    }
  })
})

test("the tested commit is the first one checked out for that pull request's merge", () => {
  const line = (sha: string, n: number) =>
    `x +${sha}:refs/remotes/pull/${String(n)}/merge\n`
  expect(testedCommit(line(TESTED, 7) + line(TREE, 7), 7)).toBe(TESTED)
  expect(testedCommit(line(TESTED, 71), 7)).toBeNull()
  expect(testedCommit(line('short', 7), 7)).toBeNull()
  expect(testedCommit('', 7)).toBeNull()
})

test('ci.yml gives a pull request every job it gives main, and CI_JOBS names them all', async () => {
  const text = await readFile(
    path.join(ROOT, '.github', 'workflows', 'ci.yml'),
    'utf8',
  )
  const ci = parse(text) as {
    on: Record<string, unknown>
    jobs: Record<
      string,
      {
        name?: string
        if?: string
        'continue-on-error'?: boolean
        strategy?: { matrix: Record<string, unknown[]> }
        steps: { if?: string; 'continue-on-error'?: boolean }[]
      }
    >
  }
  expect(ci.on).toEqual({ push: { branches: ['main'] }, pull_request: null })
  const names = Object.entries(ci.jobs).flatMap(([id, job]) => {
    expect(job.name).toBeUndefined()
    expect(job.if).toBeUndefined()
    expect(job['continue-on-error']).toBeUndefined()
    for (const step of job.steps) {
      expect(step['continue-on-error']).toBeUndefined()
      if (step.if !== undefined) expect(step.if).toMatch(/^steps\./)
    }
    const [values, ...more] = Object.values(job.strategy?.matrix ?? {})
    expect(more).toEqual([])
    return values ? values.map((v) => `${id} (${String(v)})`) : [id]
  })
  expect(names.sort()).toEqual([...CI_JOBS].sort())
})
