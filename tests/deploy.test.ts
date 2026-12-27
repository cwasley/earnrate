import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  branchCheck,
  checksOverride,
  ciCheck,
  datesCheck,
  originCheck,
  parseDeployArgs,
  treeCheck,
  type Ran,
} from '../scripts/deploy-preflight.ts'
import { deploy } from '../scripts/deploy.ts'
import {
  GUARD_PASSED,
  PAGES_WAITING,
  GUARDED_BUILDS,
  STALE_BANNER,
} from '../scripts/shown-dates.ts'
import { ROOT } from './helpers.ts'

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const RUN_URL = 'https://github.com/cwasley/earnrate/actions/runs/101'

const ran = (stdout = '', code: number | null = 0, stderr = ''): Ran => ({
  code,
  stdout,
  stderr,
})

const ciRun = (
  status: string,
  conclusion: string | null,
  n = 101,
  createdAt = '2026-12-12T10:00:00Z',
) => ({
  status,
  conclusion,
  url: `https://github.com/cwasley/earnrate/actions/runs/${String(n)}`,
  createdAt,
})
const gh = (...runs: unknown[]) => ran(JSON.stringify(runs))

// A checkout a deploy may go from; each test changes what it's about.
const WORLD: Record<string, Ran> = {
  'git status --porcelain': ran(''),
  'git branch --show-current': ran('main\n'),
  'git fetch origin': ran(''),
  'git rev-parse HEAD': ran(`${SHA}\n`),
  'git rev-parse origin/main': ran(`${SHA}\n`),
  'git rev-list': ran('0\t0\n'),
  'git rev-parse --short HEAD': ran('a1b2c3d\n'),
  'gh run list': gh(ciRun('completed', 'success')),
  'node scripts/fetch-checks.ts': ran(`${GUARD_PASSED}\n`),
  'yarn remote:deploy': ran(),
  'yarn site:deploy': ran(),
  'yarn pass:deploy': ran(),
  'node scripts/live-check.ts': ran(),
}

async function attempt(
  argv: string[],
  changes: Record<string, Ran> = {},
  env: Record<string, string> = {},
  notes = '',
) {
  const world = { ...WORLD, ...changes }
  const calls: { line: string; how: string; env: Record<string, string> }[] = []
  const said: string[] = []
  const code = await deploy(argv, {
    run: (command, args, how = 'capture', childEnv = {}) => {
      const line = [
        command === process.execPath ? 'node' : command,
        ...args,
      ].join(' ')
      calls.push({ line, how, env: childEnv })
      const key = Object.keys(world)
        .filter((k) => line === k || line.startsWith(`${k} `))
        .sort((a, b) => b.length - a.length)[0]
      if (key === undefined) throw new Error(`unexpected command: ${line}`)
      return Promise.resolve(world[key] ?? ran())
    },
    env,
    say: (line) => said.push(line),
    clock: { now: () => 0, sleep: () => Promise.reject(new Error('waited')) },
    versions: () =>
      Promise.resolve({ version: '0.2.45', dataVersion: '2026.12.12.2' }),
    notes: { file: '/tmp/notes', read: () => Promise.resolve(notes) },
  })
  const lines = calls.map((c) => c.line)
  return {
    code,
    calls,
    out: said.join('\n'),
    deploys: lines.filter((l) => l.startsWith('yarn ')),
    askedCi: lines.some((l) => l.startsWith('gh ')),
    ranGuard: lines.some((l) => l.includes('fetch-checks.ts')),
    liveCheck: lines.find((l) => l.includes('live-check.ts')),
  }
}

describe('yarn deploy stops before deploying', () => {
  test('on a dirty tree, naming the files', async () => {
    const r = await attempt([], {
      'git status --porcelain': ran(' M data/cards/amex-gold.yaml\n?? notes\n'),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.askedCi).toBe(false)
    expect(r.out).toBe(
      [
        'Preflight for remote, site, pass',
        '  STOP  The working tree has 2 uncommitted changes. Commit or stash them: a deploy ships exactly what CI checked.',
        '         M data/cards/amex-gold.yaml',
        '        ?? notes',
        '  ok    On main.',
        '  ok    HEAD is origin/main (a1b2c3d).',
        '  -     CI: not checked.',
        '  -     Checked dates: not checked.',
        '',
        'Nothing was deployed.',
      ].join('\n'),
    )
  })

  test('when git status itself fails', () => {
    expect(treeCheck(ran('', 128, 'fatal: not a git repository'))).toEqual({
      outcome: 'stop',
      text: "git status failed, so the working tree can't be read: fatal: not a git repository",
    })
  })

  test('when any other git command fails, naming it', async () => {
    const r = await attempt([], {
      'git rev-parse HEAD': ran('HEAD\n', 128, 'fatal: bad revision\nmore'),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.askedCi).toBe(false)
    expect(r.out).toContain(
      '  STOP  git rev-parse HEAD failed: fatal: bad revision',
    )
    expect(r.out).toMatch(/Nothing was deployed\.$/)
  })

  test('on a branch other than main, or a detached HEAD', async () => {
    const r = await attempt([], {
      'git branch --show-current': ran('fee-answer-fix-round\n'),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain(
      '  STOP  On fee-answer-fix-round, not main. Deploys go from main: git switch main',
    )
    expect(branchCheck('\n').text).toBe(
      'HEAD is detached, not on main. Deploys go from main: git switch main',
    )
  })

  test('behind origin/main, ahead of it, or diverged from it', async () => {
    const r = await attempt([], {
      'git rev-parse origin/main': ran('ffff111\n'),
      'git rev-list': ran('0\t2\n'),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.askedCi).toBe(false)
    expect(r.out).toContain(
      '  STOP  HEAD is 2 commits behind origin/main. Run: git pull',
    )
    const facts = { fetch: ran(), head: SHA, origin: 'ffff111' }
    expect(originCheck({ ...facts, counts: '1\t0' }).text).toBe(
      "HEAD has 1 commit that origin/main doesn't. Push, then wait for CI.",
    )
    expect(originCheck({ ...facts, counts: '1\t3' }).text).toBe(
      "HEAD and origin/main have diverged (1 commit only here, 3 commits only on origin). Deploys go from origin/main's commit.",
    )
  })

  test('when the fetch fails, even if the old origin/main matches', async () => {
    const r = await attempt([], {
      'git fetch origin': ran('', 128, 'fatal: unable to access origin\nmore'),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.askedCi).toBe(false)
    expect(r.out).toContain(
      "  STOP  Fetching origin's main failed, so origin/main may be out of date: fatal: unable to access origin",
    )
  })

  test('after a fetch that names origin/main as the ref to move', async () => {
    const r = await attempt(['pass'])
    expect(r.calls.map((c) => c.line)).toContain(
      'git fetch origin +refs/heads/main:refs/remotes/origin/main',
    )
  })

  test('when CI is red, with the run', async () => {
    const r = await attempt([], {
      'gh run list': gh(ciRun('completed', 'failure')),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.ranGuard).toBe(false)
    expect(r.out).toBe(
      [
        'Preflight for remote, site, pass',
        '  ok    The working tree is clean.',
        '  ok    On main.',
        '  ok    HEAD is origin/main (a1b2c3d).',
        `  STOP  CI did not pass for a1b2c3d (failure): ${RUN_URL}`,
        '        Fix main first. Only for an urgent fix, --skip-ci deploys without this check.',
        '  -     Checked dates: not checked.',
        '',
        'Nothing was deployed.',
      ].join('\n'),
    )
  })

  test('when CI is still running, with the run', async () => {
    const r = await attempt([], {
      'gh run list': gh(ciRun('in_progress', null)),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain(
      `  STOP  CI is still running for a1b2c3d (in_progress): ${RUN_URL}`,
    )
  })

  test('on the newest run when a commit has several, and when it has none', () => {
    const older = ciRun('completed', 'success', 100, '2026-12-12T09:00:00Z')
    const newer = ciRun('completed', 'failure', 102, '2026-12-12T11:00:00Z')
    expect(ciCheck(gh(older, newer), SHA).text).toContain('runs/102')
    expect(ciCheck(gh(newer, older), SHA).outcome).toBe('stop')
    expect(ciCheck(gh(), SHA)).toEqual({
      outcome: 'wait',
      text: 'No CI run for a1b2c3d yet. A push to main starts one; wait for it. Only for an urgent fix, --skip-ci deploys without this check.',
    })
  })

  test('when gh is missing, without a stack trace', async () => {
    const r = await attempt([], { 'gh run list': ran('', null) })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.ranGuard).toBe(false)
    expect(r.out).toContain("  STOP  gh isn't installed")
    expect(r.out).toMatch(/Nothing was deployed\.$/)
  })

  test('when gh answers something that is not a list of runs', () => {
    const odd = {
      outcome: 'wait',
      text: "gh's answer about CI for a1b2c3d wasn't a list of runs.",
    }
    for (const stdout of ['<html>', '{}', 'null', '"x"', '[null]', '[{}]'])
      expect(ciCheck(ran(stdout), SHA), stdout).toEqual(odd)
  })

  test('when gh is missing or signed out, saying what to do', () => {
    expect(ciCheck(ran('', null), SHA).text).toBe(
      "gh isn't installed, so CI for a1b2c3d can't be read. Install the GitHub CLI (brew install gh), then: gh auth login",
    )
    const signedOut =
      "gh is signed out, so CI for a1b2c3d can't be read. Run: gh auth login"
    expect(
      ciCheck(ran('', 4, 'To get started, run: gh auth login'), SHA).text,
    ).toBe(signedOut)
    expect(ciCheck(ran('', 1, 'HTTP 401: Bad credentials'), SHA).text).toBe(
      signedOut,
    )
    expect(ciCheck(ran('', 1, 'HTTP 502: Bad gateway\nmore'), SHA)).toEqual({
      outcome: 'wait',
      text: "gh couldn't read CI for a1b2c3d: HTTP 502: Bad gateway",
    })
  })

  test('when a card would show a stale date', async () => {
    const r = await attempt([], {
      'node scripts/fetch-checks.ts': ran(
        '',
        1,
        '1 card(s) would show a date before the last weekly source check',
      ),
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain(
      '  STOP  The check-date guard (scripts/fetch-checks.ts) stopped the deploy: its message is above.',
    )
    expect(r.out).toMatch(/Nothing was deployed\.$/)
  })

  test('when EARNRATE_CHECKS would swap or drop the checked dates', async () => {
    const r = await attempt([], {}, { EARNRATE_CHECKS: '' })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.ranGuard).toBe(false)
    expect(r.out).toContain(
      "  STOP  EARNRATE_CHECKS is set (empty), so the builds wouldn't use origin's checked dates. Unset it to deploy.",
    )
    expect(checksOverride('/tmp/sources.json')?.text).toContain(
      'EARNRATE_CHECKS is set (/tmp/sources.json)',
    )
    expect(checksOverride(undefined)).toBeNull()
  })

  test('on a name that is not a Worker, or a flag it does not have', async () => {
    const r = await attempt(['monitor'])
    expect(r.code).toBe(2)
    expect(r.calls).toEqual([])
    expect(r.out).toContain('Not a Worker or a flag: monitor')
    expect(parseDeployArgs(['--skip-dates'])).toEqual({
      error: 'Not a Worker or a flag: --skip-dates',
    })
  })
})

describe('yarn deploy, once the preflight passes', () => {
  test('deploys all three in order, checks the live server for this build and sums up', async () => {
    const r = await attempt([])
    expect(r.code).toBe(0)
    expect(r.deploys).toEqual([
      'yarn remote:deploy',
      'yarn site:deploy',
      'yarn pass:deploy',
    ])
    expect(r.liveCheck).toBe(
      'node scripts/live-check.ts --running 0.2.45 (a1b2c3d, data 2026.12.12.2)',
    )
    expect(r.out).toBe(
      [
        'Preflight for remote, site, pass',
        '  ok    The working tree is clean.',
        '  ok    On main.',
        '  ok    HEAD is origin/main (a1b2c3d).',
        `  ok    CI passed for a1b2c3d: ${RUN_URL}`,
        '  ok    The check-date guard passed.',
        '',
        'Deploying remote: yarn remote:deploy',
        '',
        'Deploying site: yarn site:deploy',
        '',
        'Deploying pass: yarn pass:deploy',
        '',
        "Live check: node scripts/live-check.ts --running '0.2.45 (a1b2c3d, data 2026.12.12.2)'",
        '',
        'Summary',
        `  commit      a1b2c3d (${SHA})`,
        `  CI          main's run on a1b2c3d: ${RUN_URL}`,
        '  earnrate    0.2.45',
        '  data        2026.12.12.2',
        '  remote      deployed',
        '  site        deployed',
        '  pass        deployed',
        '  live check  passed',
      ].join('\n'),
    )
  })

  test('runs the check-date guard as a guarded build', async () => {
    const r = await attempt(['pass'])
    const guard = r.calls.find((c) => c.line.includes('fetch-checks.ts'))
    expect(guard?.env.npm_lifecycle_event).toBe('deploy')
    expect(guard?.how).toBe('tee')
    expect(GUARDED_BUILDS.has('deploy')).toBe(true)
    const pkg = JSON.parse(
      await readFile(path.join(ROOT, 'package.json'), 'utf8'),
    ) as { scripts: Record<string, string> }
    expect(pkg.scripts.deploy).toBe('node scripts/deploy.ts')
  })

  test('deploys only the Workers named, in its own order, with no live check without remote', async () => {
    const r = await attempt(['pass', 'site'])
    expect(r.code).toBe(0)
    expect(r.deploys).toEqual(['yarn site:deploy', 'yarn pass:deploy'])
    expect(r.liveCheck).toBeUndefined()
    expect(r.out).toContain(
      "  live check  not run (remote wasn't part of this deploy)",
    )
    expect(parseDeployArgs(['site', 'remote', 'site'])).toEqual({
      workers: ['remote', 'site'],
      skipCi: false,
      wait: false,
    })
  })

  test('repeats a warning the site deploy left in the summary', async () => {
    const r = await attempt(['site'], {}, {}, 'OLD FILES NOT KEPT\n')
    expect(r.code).toBe(0)
    expect(r.calls.find((c) => c.line === 'yarn site:deploy')?.env).toEqual({
      EARNRATE_DEPLOY_NOTES: '/tmp/notes',
    })
    expect(r.out).toContain('  warning     OLD FILES NOT KEPT')
  })

  test('--skip-ci never asks GitHub, and says loudly what it skipped', async () => {
    const r = await attempt(['--skip-ci', 'remote'], {
      'gh run list': gh(ciRun('completed', 'failure')),
    })
    expect(r.code).toBe(0)
    expect(r.askedCi).toBe(false)
    expect(r.ranGuard).toBe(true)
    expect(r.deploys).toEqual(['yarn remote:deploy'])
    const skipped =
      '--skip-ci: CI FOR a1b2c3d WAS NOT CHECKED. It may be red or still running.'
    expect(r.out).toContain(`  WARN  ${skipped}`)
    expect(r.out).toContain(`  warning     ${skipped}`)
    expect(r.out).toContain('  CI          not checked (--skip-ci)')
  })

  test('EARNRATE_STALE_DATES=warn deploys, and the summary says stale dates shipped', async () => {
    const r = await attempt(['site'], {
      'node scripts/fetch-checks.ts': ran(
        '',
        0,
        `${STALE_BANNER}\n- amex-gold: checked Dec 1, 2026\n${STALE_BANNER}`,
      ),
    })
    expect(r.code).toBe(0)
    expect(r.deploys).toEqual(['yarn site:deploy'])
    const warned =
      'EARNRATE_STALE_DATES=warn: SHIPPING DATES OLDER THAN THE LAST WEEKLY SOURCE CHECK (cards above). Record their check right after.'
    expect(r.out).toContain(`  WARN  ${warned}`)
    expect(r.out).toContain(`  warning     ${warned}`)
  })

  test('says so, in the summary too, when the guard never ran', async () => {
    const r = await attempt(['pass'], {
      'node scripts/fetch-checks.ts': ran(
        'No source-checks branch on origin yet: pages show review dates.\n',
      ),
    })
    expect(r.code).toBe(0)
    const unrun =
      'THE CHECK-DATE GUARD DID NOT RUN (scripts/fetch-checks.ts says why above), so no date was held to the last weekly source check.'
    expect(r.out).toContain(`  WARN  ${unrun}`)
    expect(r.out).toContain(`  warning     ${unrun}`)
    expect(datesCheck(ran(`${GUARD_PASSED}\n`)).outcome).toBe('ok')
    expect(
      datesCheck(ran(`${GUARD_PASSED}\n`, 0, `1 ${PAGES_WAITING}`)).outcome,
    ).toBe('warn')
  })

  test('stops at the first deploy that fails, and says which went out', async () => {
    const r = await attempt([], { 'yarn site:deploy': ran('', 1) })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual(['yarn remote:deploy', 'yarn site:deploy'])
    expect(r.liveCheck).toBeDefined()
    expect(r.out).toContain(
      [
        '  remote      deployed',
        '  site        FAILED (yarn site:deploy exited 1); its output above says how far it got',
        '  pass        NOT DEPLOYED (stopped after site)',
        '  live check  passed',
      ].join('\n'),
    )
  })

  test('runs no live check when remote did not deploy', async () => {
    const r = await attempt([], { 'yarn remote:deploy': ran('', null) })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual(['yarn remote:deploy'])
    expect(r.liveCheck).toBeUndefined()
    expect(r.out).toContain(
      [
        "  remote      FAILED (yarn remote:deploy couldn't start); its output above says how far it got",
        '  site        NOT DEPLOYED (stopped after remote)',
        '  pass        NOT DEPLOYED (stopped after remote)',
        "  live check  not run (remote wasn't deployed)",
      ].join('\n'),
    )
  })

  test('fails when the live check does', async () => {
    const r = await attempt(['remote'], {
      'node scripts/live-check.ts': ran('', 1),
    })
    expect(r.code).toBe(1)
    expect(r.out).toContain('  live check  FAILED (its report is above)')
  })
})
