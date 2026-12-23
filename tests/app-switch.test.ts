import { spawnSync } from 'node:child_process'
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { format } from 'prettier'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from 'vitest'
import {
  appSwitch,
  FEATURES,
  fileText,
  listed,
  parseSwitch,
  switched,
} from '../scripts/app-switch.ts'
import type { Ran } from '../scripts/deploy-preflight.ts'
import { GUARD_PASSED } from '../scripts/shown-dates.ts'
import { AppOffSchema } from '../src/data/catalog-file.ts'

test('every feature the list knows has a name of its own', () => {
  const names = Object.values(FEATURES).map((f) => f.name)
  expect(Object.keys(FEATURES).sort()).toEqual(
    [...AppOffSchema.element.options].sort(),
  )
  expect(new Set(names).size).toBe(names.length)
})

test('one bank goes off and comes back without touching the others', () => {
  const off = switched(['dealsChase'], 'off', 'dealsAmex')
  expect(off).toEqual(expect.arrayContaining(['dealsAmex', 'dealsChase']))
  expect(off).toHaveLength(2)
  expect(switched(off, 'on', 'dealsAmex')).toEqual(['dealsChase'])
  expect(switched(off, 'off', 'dealsAmex')).toEqual(off)
})

test('turning Deals back on leaves a bank that was off on its own off', () => {
  const off = switched(['dealsAmex'], 'off', 'deals')
  expect(switched(off, 'on', 'deals')).toEqual(['dealsAmex'])
})

test('writes every possible list the way Prettier would', async () => {
  const keys = AppOffSchema.element.options
  for (let bits = 0; bits < 2 ** keys.length; bits++) {
    const text = fileText(keys.filter((_, i) => bits & (1 << i)))
    expect(await format(text, { parser: 'json' })).toBe(text)
  }
})

test('the list says a bank is off when all of Deals is', () => {
  expect(listed(['deals'])).toMatch(/^chase +off, with deals/m)
  expect(listed([])).toMatch(/^chase +on/m)
})

test('reads the command and refuses anything else', () => {
  expect(parseSwitch([])).toBe('list')
  expect(parseSwitch(['off', 'amex'])).toEqual({
    to: 'off',
    key: 'dealsAmex',
    now: false,
  })
  expect(parseSwitch(['on', 'deals', '--now'])).toEqual({
    to: 'on',
    key: 'deals',
    now: true,
  })
  for (const bad of [['off'], ['off', 'citi'], ['stop', 'amex'], ['--now']])
    expect(parseSwitch(bad)).toBeNull()
})

// Git is real, in throwaway repos; GitHub's answers, the guard, the deploy,
// the live site and the clock are fakes.
describe('yarn app:switch', () => {
  const FILE = 'site/app-off.json'
  const MINUTE = 60_000
  const PUSH = 'git push origin'
  const FETCH = 'git fetch origin'
  const CI = 'gh run list'
  const DEPLOY = 'yarn deploy site'
  const GUARD = 'node scripts/fetch-checks.ts'
  const failed = (stderr: string, code: number | null = 1): Ran => ({
    code,
    stdout: '',
    stderr,
  })
  const ok = (stdout = ''): Ran => ({ code: 0, stdout, stderr: '' })
  const ci = (status: string, conclusion: string | null = null) =>
    ok(
      JSON.stringify([
        { status, conclusion, url: 'https://ci/1', createdAt: '2026-12-23' },
      ]),
    )
  const GREEN = ci('completed', 'success')
  const RED = ci('completed', 'failure')
  const RUNNING = ci('in_progress')

  let root = ''
  let dir = ''
  let count = 0
  const gitWith = (
    env: Record<string, string>,
    cwd: string,
    args: string[],
  ): Ran => {
    const done = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_AUTHOR_NAME: 'a',
        GIT_AUTHOR_EMAIL: 'a@example.com',
        GIT_COMMITTER_NAME: 'a',
        GIT_COMMITTER_EMAIL: 'a@example.com',
        ...env,
      },
    })
    return { code: done.status, stdout: done.stdout, stderr: done.stderr }
  }
  const gitIn = (cwd: string, ...args: string[]) => gitWith({}, cwd, args)
  const must = (cwd: string, ...args: string[]) => {
    const done = gitIn(cwd, ...args)
    if (done.code !== 0) throw new Error(done.stderr)
    return done.stdout.trim()
  }
  const here = (...args: string[]) => must(path.join(dir, 'here'), ...args)
  const onGitHub = () =>
    must(path.join(dir, 'origin'), 'show', `main:${FILE}`).trim()
  const someonePushes = async (file: string, text: string) => {
    const other = path.join(dir, 'other')
    must(other, 'pull', '-q', 'origin', 'main')
    await writeFile(path.join(other, file), text)
    must(other, 'add', file)
    must(other, 'commit', '-qm', `Change ${file}`)
    must(other, 'push', '-q', 'origin', 'main')
  }

  beforeAll(async () => {
    root = await realpath(
      await mkdtemp(path.join(tmpdir(), 'earnrate-app-switch-')),
    )
    vi.stubEnv('TMPDIR', root)
    const made = path.join(root, 'made')
    await mkdir(made)
    must(made, 'init', '-q', '--bare', '-b', 'main', 'origin')
    const first = path.join(made, 'here')
    must(made, 'clone', '-q', '../made/origin', 'here')
    must(first, 'switch', '-q', '-C', 'main')
    await mkdir(path.join(first, 'site'))
    await writeFile(path.join(first, FILE), '[]\n')
    await writeFile(path.join(first, 'code'), '1\n')
    must(first, 'add', '.')
    must(first, 'commit', '-qm', 'Start')
    must(first, 'remote', 'set-url', 'origin', '../origin')
    must(first, 'push', '-q', '-u', 'origin', 'main')
    await cp(first, path.join(made, 'other'), { recursive: true })
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  // What a person's Mac, GitHub and earnrate.dev hold between two runs.
  let live: string[] | null = []
  let clock = 0
  beforeEach(async () => {
    count += 1
    dir = path.join(root, String(count))
    await cp(path.join(root, 'made'), dir, { recursive: true })
    live = []
    clock = 0
  })

  // A function is given the real command to run, or not.
  type Answer = Ran | ((real: () => Ran) => Ran | Promise<Ran>)

  // Each command's answers in order, the last one repeating.
  async function go(
    args: string,
    answers: Record<string, Answer[]> = {},
    options: {
      lag?: number
      step?: number
      env?: Record<string, string>
    } = {},
  ) {
    const checkout = path.join(dir, 'here')
    const queues: Record<string, Answer[]> = {
      'gh auth status': [ok()],
      [CI]: [GREEN],
      [GUARD]: [ok(GUARD_PASSED)],
      [DEPLOY]: [ok()],
      ...Object.fromEntries(
        Object.entries(answers).map(([k, v]) => [k, [...v]]),
      ),
    }
    const lines: string[] = []
    const said: string[] = []
    let shows: { from: number; off: string[] } | undefined
    const code = await appSwitch(args === '' ? [] : args.split(' '), {
      run: async (command, rest, _how, env) => {
        const name = command === process.execPath ? 'node' : command
        const line = [name, ...rest].join(' ')
        lines.push(line)
        if (line.startsWith(GUARD))
          expect(env).toEqual({ npm_lifecycle_event: 'deploy' })
        const queue = Object.entries(queues).find(([k]) =>
          line.startsWith(k),
        )?.[1]
        const real = () => {
          if (command !== 'git') throw new Error(`unexpected command: ${line}`)
          return gitWith(env ?? {}, checkout, rest)
        }
        let done: Ran | undefined
        if (queue && queue.length > 0) {
          const next = queue.length > 1 ? queue.shift() : queue[0]
          done = typeof next === 'function' ? await next(real) : next
        }
        done ??= real()
        if (line.startsWith(DEPLOY) && done.code === 0)
          shows = {
            from: clock + (options.lag ?? 0),
            off: JSON.parse(here('show', `HEAD:${FILE}`)) as string[],
          }
        return done
      },
      env: options.env ?? {},
      say: (line) => said.push(line),
      fetch: () => {
        if (shows && live && clock >= shows.from) live = shows.off
        if (live === null) return Promise.reject(new Error('offline'))
        const off = live.length > 0 ? { off: live } : {}
        return Promise.resolve(Response.json({ format: 1, ...off }))
      },
      now: () => clock,
      sleep: (ms) => {
        clock += options.step ?? ms
        return Promise.resolve()
      },
    })
    const ran = (start: string) => lines.filter((l) => l.startsWith(start))
    return {
      code,
      out: said.join('\n'),
      pushes: ran(PUSH).length,
      deploys: ran(DEPLOY),
      lines,
    }
  }

  const commitHere = () => here('commit', '-q', '--allow-empty', '-m', 'Mine')
  const clean = () => {
    expect(here('status', '--porcelain')).toBe('')
    expect(here('rev-list', '--count', 'origin/main..HEAD')).toBe('0')
  }
  // The same command again, with nothing in its way, finishes the job.
  const rerunFinishes = async (pushes: number) => {
    const again = await go('off amex')
    if (pushes === 0)
      expect(again.out).toContain('Main already has Amex deals off.')
    expect(again.out).toContain("It's live.")
    expect(again.code).toBe(0)
    expect(again.pushes).toBe(pushes)
    expect(again.deploys).toEqual([DEPLOY])
    expect(live).toEqual(['dealsAmex'])
    clean()
  }

  test('pushes, waits for CI, deploys and says it is live', async () => {
    const before = here('rev-parse', 'HEAD')
    const r = await go('off amex', { [CI]: [ok('[]'), RUNNING, GREEN] })
    expect(here('rev-parse', 'HEAD^')).toBe(before)
    const sha = here('rev-parse', '--short=7', 'HEAD')
    expect(r.out).toBe(
      [
        'Everything on main goes live with this.',
        `Pushed ${sha}: Amex deals off.`,
        'Waiting for CI.',
        'CI passed. Deploying.',
        '',
        'Deployed. Checking the live site, which can take 6 minutes.',
        "It's live. iPhones pick it up when the app is opened, within a day.",
        '',
        listed(['dealsAmex']),
      ].join('\n'),
    )
    expect(r.code).toBe(0)
    expect(r.deploys).toEqual([DEPLOY])
    expect(JSON.parse(onGitHub())).toEqual(['dealsAmex'])
    expect(here('show', '--format=%s', '--name-only', 'HEAD')).toBe(
      `Turn off Amex deals in the iPhone app\n\n${FILE}`,
    )
    const back = await go('on amex')
    expect(back.code).toBe(0)
    expect(live).toEqual([])
  })

  test('after red CI, a rerun waits for CI and deploys', async () => {
    const r = await go('off amex', { [CI]: [RUNNING, RED] })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toMatch(/CI failed for \w{7}: https:\/\/ci\/1\nRerun/)
    expect(r.out).toMatch(/The change is on main but not deployed\.$/)
    await rerunFinishes(0)
  })

  test('one gh error does not end the wait', async () => {
    const r = await go('off amex', { [CI]: [failed('HTTP 502'), GREEN] })
    expect(r.out).toContain("Couldn't reach GitHub. Trying again.")
    expect(r.code).toBe(0)
  })

  test('gh failing for good ends the wait, and a rerun deploys', async () => {
    const r = await go('off amex', { [CI]: [failed('HTTP 502')] })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain('8 times in a row: HTTP 502. Check')
    expect(r.out).toMatch(/The change is on main but not deployed\.$/)
    await rerunFinishes(0)
  })

  test('CI that never ends is given up on, and a rerun deploys', async () => {
    const r = await go('off amex', { [CI]: [RUNNING] }, { step: 15 * MINUTE })
    expect(clock).toBe(45 * MINUTE)
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain("isn't done after 45 minutes: https://ci/1")
    await rerunFinishes(0)
  })

  test('a failed deploy says so, and a rerun deploys', async () => {
    const r = await go('off amex', { [DEPLOY]: [failed('')] })
    expect(r.code).toBe(1)
    expect(r.deploys).toHaveLength(1)
    expect(r.out).toContain("The deploy didn't finish: its message is above.")
    expect(r.out).toMatch(/The change is on main but may not be live\.$/)
    await rerunFinishes(0)
  })

  test('a push to main during the wait is pulled and waited for', async () => {
    const r = await go('off amex', {
      [CI]: [
        async () => {
          await someonePushes('code', '2\n')
          return RED
        },
        RUNNING,
        GREEN,
      ],
    })
    expect(r.out).toContain('Someone pushed to main. Waiting for CI on ')
    expect(r.code).toBe(0)
    expect(r.deploys).toHaveLength(1)
    expect(await readFile(path.join(dir, 'here/code'), 'utf8')).toBe('2\n')
    clean()
  })

  test('a push to main just before the deploy is waited for, even with --now', async () => {
    const r = await go('off amex --now', {
      [DEPLOY]: [
        async () => {
          await someonePushes('code', '2\n')
          return failed('')
        },
        ok(),
      ],
    })
    expect(r.code).toBe(0)
    expect(r.deploys).toEqual([`${DEPLOY} --skip-ci`, DEPLOY])
  })

  test('main that keeps moving is given up on, and a rerun deploys', async () => {
    let n = 1
    const r = await go('off amex', {
      [CI]: [
        async () => {
          await someonePushes('code', `${String((n += 1))}\n`)
          return GREEN
        },
      ],
    })
    expect(r.code).toBe(1)
    expect(n).toBe(5)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain('main kept changing, so this stopped.')
    await rerunFinishes(0)
  })

  test('stops when someone switches it back during the wait', async () => {
    const r = await go('off amex', {
      [CI]: [
        async () => {
          await someonePushes(FILE, '[]\n')
          return GREEN
        },
      ],
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain('Someone turned on Amex deals on main')
  })

  test('a failed push leaves nothing behind, and a rerun pushes', async () => {
    const before = here('rev-parse', 'HEAD')
    const r = await go('off amex', { [PUSH]: [failed('no network')] })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain('The push failed: no network')
    expect(r.out).toMatch(/Nothing was pushed or deployed\.$/)
    expect(here('rev-parse', 'HEAD')).toBe(before)
    clean()
    await rerunFinishes(1)
  })

  test('undoing a failed push touches no other file', async () => {
    const note = path.join(dir, 'here/code')
    const r = await go('off amex', {
      [PUSH]: [
        async () => {
          await writeFile(note, 'mine\n')
          return failed('no network')
        },
      ],
    })
    expect(r.code).toBe(1)
    expect(await readFile(note, 'utf8')).toBe('mine\n')
    expect(here('status', '--porcelain')).toBe('M code')
  })

  test('a push that landed without an answer carries on', async () => {
    const r = await go('off amex', {
      [PUSH]: [
        (real) => {
          real()
          return failed('timed out')
        },
      ],
    })
    expect(r.code).toBe(0)
    expect(live).toEqual(['dealsAmex'])
  })

  test('a rejected push shows the line that says why', async () => {
    const r = await go('off amex', {
      [PUSH]: [
        async (real) => {
          await someonePushes('code', '2\n')
          return real()
        },
      ],
    })
    expect(r.code).toBe(1)
    expect(r.out).toMatch(
      /The push failed: ! \[rejected\] .* -> main \(fetch first\)\n/,
    )
    expect(r.out).toMatch(/Nothing was pushed or deployed\.$/)
    clean()
    await rerunFinishes(1)
  })

  test("doesn't say nothing was pushed when GitHub can't be asked", async () => {
    const r = await go('off amex', {
      [PUSH]: [
        (real) => {
          real()
          return failed('timed out')
        },
      ],
      [FETCH]: [(real) => real(), failed('no network')],
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).not.toContain('Nothing was pushed')
    expect(r.out).toMatch(/The change may be on main\. Nothing was deployed\.$/)
    await rerunFinishes(0)
  })

  test.each(['off amex', 'off amex --now'])(
    '%s: a commit made here before the push is not pushed or dropped',
    async (command) => {
      const before = here('rev-parse', 'HEAD')
      const r = await go(command, {
        'git commit-tree': [
          (real) => {
            commitHere()
            return real()
          },
        ],
      })
      expect(r.code).toBe(1)
      expect(r.pushes).toBe(0)
      expect(r.deploys).toEqual([])
      expect(r.out).toContain('main on this Mac changed while this ran')
      expect(r.out).toMatch(/Nothing was pushed or deployed\.$/)
      expect(here('log', '-1', '--format=%s')).toBe('Mine')
      expect(must(path.join(dir, 'origin'), 'rev-parse', 'main')).toBe(before)
    },
  )

  test('a commit made here during the push is not pushed or dropped', async () => {
    const r = await go('off amex --now', {
      [PUSH]: [
        (real) => {
          commitHere()
          return real()
        },
      ],
    })
    expect(r.code).toBe(1)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain("main on this Mac couldn't be updated: ")
    expect(r.out).toMatch(/The change is on main but not deployed\.$/)
    expect(here('log', '-1', '--format=%s')).toBe('Mine')
    expect(must(path.join(dir, 'origin'), 'log', '--format=%s', 'main')).toBe(
      'Turn off Amex deals in the iPhone app\nStart',
    )
  })

  test('a commit made here during a failed push is kept', async () => {
    const r = await go('off amex', {
      [PUSH]: [
        () => {
          commitHere()
          return failed('no network')
        },
      ],
    })
    expect(r.code).toBe(1)
    expect(here('log', '-2', '--format=%s')).toBe('Mine\nStart')
  })

  const PULL = 'git merge --ff-only origin/main'
  test.each([
    ['before the commit', 'git commit-tree', false, 1],
    ['before the push', PUSH, false, 1],
    ['after the push landed', PUSH, true, 0],
    ['before main here follows', 'git merge', false, 0],
  ])('killed %s, a rerun finishes', async (_, step, runs, pushes) => {
    await new Promise<void>((killed) => {
      void go('off amex', {
        [PULL]: [],
        [step]: [
          (real) => {
            if (runs) real()
            killed()
            return new Promise<Ran>(() => {})
          },
        ],
      })
    })
    expect(here('status', '--porcelain')).toBe('')
    await rerunFinishes(pushes)
  })

  test('says how to clear what a killed git command left', async () => {
    const clear = (out: string, command: string) => {
      expect(out).toContain(command)
      const done = spawnSync('sh', ['-c', command], {
        cwd: path.join(dir, 'here'),
      })
      expect(done.status).toBe(0)
    }
    await writeFile(path.join(dir, 'here', FILE), '["dealsAmex"]\n')
    here('add', FILE)
    const half = await go('off amex')
    expect(half.pushes).toBe(0)
    clear(half.out, `git restore --staged --worktree -- ${FILE}`)

    await someonePushes('code', '2\n')
    const lock = path.join(dir, 'here/.git/index.lock')
    await writeFile(lock, '')
    const locked = await go('off amex')
    expect(locked.pushes).toBe(0)
    clear(locked.out, `rm '${lock}'`)
    await rerunFinishes(1)
  })

  test('a failed commit leaves nothing behind', async () => {
    const r = await go('off amex', { 'git commit-tree': [failed('no name')] })
    expect(r.code).toBe(1)
    expect(r.out).toContain('git commit-tree failed: no name')
    clean()
    await rerunFinishes(1)
  })

  test.each([
    [
      'signed out',
      failed(
        'github.com\n  X Failed to log in to github.com account a (keyring)\n  - Active account: true',
      ),
      "gh can't sign in to GitHub: X Failed to log in to github.com account a (keyring)\nRun gh auth login, then",
    ],
    ['not installed', failed('', null), "gh isn't installed."],
  ])('gh %s stops it before a push', async (_, answer, text) => {
    const r = await go('off amex', { 'gh auth status': [answer] })
    expect(r.code).toBe(1)
    expect(r.pushes).toBe(0)
    expect(r.out).toContain(text)
    expect(r.out).toMatch(/Nothing was pushed or deployed\.$/)
    clean()
    await rerunFinishes(1)
  })

  test('the check-date guard stops it before a push, even with --now', async () => {
    const r = await go('off amex --now', { [GUARD]: [failed('stale')] })
    expect(r.code).toBe(1)
    expect(r.pushes).toBe(0)
    expect(r.out).toContain('EARNRATE_STALE_DATES=warn in front')
    expect(r.out).toMatch(/Nothing was pushed or deployed\.$/)
    await rerunFinishes(1)
    const set = await go('on amex', {}, { env: { EARNRATE_CHECKS: '' } })
    expect(set.code).toBe(1)
    expect(set.pushes).toBe(0)
  })

  test('--now deploys without waiting once the commit before is green', async () => {
    const before = here('rev-parse', 'HEAD')
    const r = await go('off amex --now')
    expect(r.code).toBe(0)
    expect(r.deploys).toEqual([`${DEPLOY} --skip-ci`])
    const asked = r.lines.filter((l) => l.startsWith(CI))
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain(`--commit ${before} `)
  })

  test.each([
    ['red', RED, 'failed: https://ci/1'],
    ['running', RUNNING, 'Run it without --now to wait.'],
    ['missing', ok('[]'), 'Run it without --now to wait.'],
    ['unreadable', failed('HTTP 502'), "Couldn't read CI for"],
  ])('--now with %s CI before it pushes nothing', async (_, answer, text) => {
    const r = await go('off amex --now', { [CI]: [answer] })
    expect(r.code).toBe(1)
    expect(r.pushes).toBe(0)
    expect(r.deploys).toEqual([])
    expect(r.out).toContain(text)
    await rerunFinishes(1)
  })

  test('--now after red CI on the switch itself asks about the code before it', async () => {
    const code = here('rev-parse', 'HEAD')
    await go('off amex', { [CI]: [RED] })
    const r = await go('off amex --now')
    expect(r.code).toBe(0)
    expect(r.pushes).toBe(0)
    expect(r.lines.find((l) => l.startsWith(CI))).toContain(code)
    expect(live).toEqual(['dealsAmex'])
  })

  test('waits out the live cache, and says when it could not confirm', async () => {
    const slow = await go('off amex', {}, { lag: 5 * MINUTE })
    expect(slow.code).toBe(0)
    expect(slow.out).toContain("It's live.")
    const never = await go('on amex', {}, { lag: 60 * MINUTE })
    expect(never.code).toBe(1)
    expect(never.out).toContain('the live site still shows the old list')
    live = null
    const unread = await go('on amex')
    expect(unread.code).toBe(1)
    expect(unread.out).toContain("couldn't be read, so it isn't confirmed")
  })

  test('alone, shows what is live and nothing else changes', async () => {
    const r = await go('')
    expect(r.code).toBe(0)
    expect(r.out).toBe(`Live on earnrate.dev:\n\n${listed([])}`)
    expect(r.pushes).toBe(0)
  })

  test('alone, says when main and the live site differ', async () => {
    await someonePushes(FILE, '["dealsAmex"]\n')
    const r = await go('')
    expect(r.out).toContain(
      'Amex deals: off on main, on live. To make it off: yarn app:switch off amex',
    )
    live = null
    const unread = await go('')
    expect(unread.code).toBe(1)
    expect(unread.out).toContain("Couldn't read https://earnrate.dev/app/")
    expect(unread.out).toContain(listed(['dealsAmex']))
  })

  test('stops on uncommitted changes, another branch or unpushed commits', async () => {
    commitHere()
    expect((await go('off amex')).out).toContain("aren't on GitHub (1)")
    here('switch', '-q', '-c', 'side')
    expect((await go('off amex')).out).toContain('On side, not main.')
    await writeFile(path.join(dir, 'here/code'), '2\n')
    const r = await go('off amex')
    expect(r.out).toContain('1 uncommitted change')
    expect(r.pushes).toBe(0)
  })

  test('explains itself on a command it does not know', async () => {
    const r = await go('off citi')
    expect(r.code).toBe(2)
    expect(r.out).toContain('Usage: yarn app:switch [off|on <feature>]')
    expect(r.lines).toEqual([])
  })
})
