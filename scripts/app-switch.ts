// yarn app:switch                      what's live, on and off
// yarn app:switch off|on <feature> [--now]
// Changes site/app-off.json on main, pushes it, waits for CI, deploys the site
// and checks the live file. Safe to run again after any failure. --now skips
// the wait for CI, for something doing harm.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppOffSchema, CATALOG_VERSION_FILE } from '../src/data/catalog-file.ts'
import {
  branchCheck,
  CI_COMMAND,
  checksOverride,
  datesCheck,
  FETCH_MAIN,
  firstLine,
  newestRun,
  treeCheck,
  type Check,
  type Ran,
} from './deploy-preflight.ts'
import { realRun, type DeployDeps } from './deploy.ts'

const FILE = 'site/app-off.json'
const LIVE_URL = `https://earnrate.dev/${CATALOG_VERSION_FILE}`
const POLL_MS = 15_000
const RETRY_MS = 5_000
const CI_WAIT_MS = 45 * 60_000
// The live file is cached for 5 minutes.
const LIVE_WAIT_MS = 6 * 60_000
const MAX_ERRORS = 8
const MAX_MOVES = 3

type Key = (typeof AppOffSchema)['element']['options'][number]
export const FEATURES: Record<Key, { name: string; what: string }> = {
  deals: { name: 'deals', what: 'all of Deals' },
  dealsAmex: { name: 'amex', what: 'Amex deals' },
  dealsChase: { name: 'chase', what: 'Chase deals' },
  dealsUSBank: { name: 'usbank', what: 'U.S. Bank deals' },
  lockScreen: { name: 'lock-screen', what: 'the Lock Screen card' },
  watchHere: { name: 'watch-here', what: 'the Watch card for here' },
  watchPurchases: { name: 'watch-purchases', what: 'purchases on the Watch' },
  nudgeUsed: { name: 'nudge-used', what: 'I used it on store alerts' },
}
const KEYS = AppOffSchema.element.options

const USAGE = `Usage: yarn app:switch [off|on <feature>] [--now]
Features: ${KEYS.map((k) => FEATURES[k].name).join(', ')}`

export function listed(off: readonly Key[]): string {
  return KEYS.map((k) => {
    const { name, what } = FEATURES[k]
    const bank = k !== 'deals' && k.startsWith('deals') && off.includes('deals')
    const state = off.includes(k) ? 'off' : bank ? 'off, with deals' : 'on'
    return `${name.padEnd(16)} ${state.padEnd(16)} ${what}`
  }).join('\n')
}

type Asked = { to: 'off' | 'on'; key: Key; now: boolean }

export function parseSwitch(argv: string[]): 'list' | Asked | null {
  const now = argv.includes('--now')
  const [to, name, ...rest] = argv.filter((a) => a !== '--now')
  if (to === undefined) return now ? null : 'list'
  const key = KEYS.find((k) => FEATURES[k].name === name)
  if ((to !== 'off' && to !== 'on') || !key || rest.length > 0) return null
  return { to, key, now }
}

export function switched(off: readonly Key[], to: 'off' | 'on', key: Key) {
  return KEYS.filter((k) => (k === key ? to === 'off' : off.includes(k)))
}

// As Prettier formats it: CI checks this file too.
export function fileText(off: readonly Key[]): string {
  const line = `[${off.map((k) => JSON.stringify(k)).join(', ')}]`
  return `${line.length <= 80 ? line : JSON.stringify(off, null, 2)}\n`
}

export type SwitchDeps = {
  run: DeployDeps['run']
  env: DeployDeps['env']
  say: (line: string) => void
  fetch: (url: string, init: RequestInit) => Promise<Response>
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const same = (a: readonly Key[], b: readonly Key[]) =>
  KEYS.every((k) => a.includes(k) === b.includes(k))

// git and gh put a heading, hints or warnings above the line with the error.
const errorLine = (text: string) => {
  const lines = text.split('\n').map((l) => l.trim())
  return (
    lines.find((l) => /^(! \[|X )/.test(l)) ??
    lines.find(
      (l) => l && !/^(To |remote:|hint:|warning:|\*\* |\S+\.com$)/i.test(l),
    ) ??
    firstLine(text)
  )
}

const why = (ran: Ran) =>
  ran.code === null
    ? "it isn't installed"
    : ran.code === 0
      ? 'an answer that makes no sense'
      : errorLine(ran.stderr) || `exit ${String(ran.code)}`

const NOT_PUSHED = 'Nothing was pushed or deployed.'
const MAYBE_PUSHED = 'The change may be on main. Nothing was deployed.'
const NOT_DEPLOYED = 'The change is on main but not deployed.'
const MAYBE_LIVE = 'The change is on main but may not be live.'
const AGAIN = 'then run the same command again.'

export async function appSwitch(
  argv: string[],
  deps: SwitchDeps,
): Promise<number> {
  const { run, env, say, now, sleep } = deps
  const asked = parseSwitch(argv)
  if (asked === null) {
    say(USAGE)
    return 2
  }
  let state = NOT_PUSHED

  const gitWith = async (env: Record<string, string>, args: string[]) => {
    const done = await run('git', args, 'capture', env)
    if (done.code === 0) return done.stdout.trim()
    const lock = /'([^']+\.lock)': File exists/.exec(done.stderr)?.[1]
    throw new Error(
      `git ${args[0] ?? ''} failed: ${why(done)}${lock ? `\nA git command that was cut off can leave that file. If no other git command is running, clear it with: rm '${lock}'` : ''}`,
    )
  }
  const git = (...args: string[]) => gitWith({}, args)
  const fileAt = async (ref: string) =>
    AppOffSchema.parse(JSON.parse(await git('show', `${ref}:${FILE}`)))
  const mustPass = (check: Check, hint = '') => {
    if (check.outcome === 'stop') throw new Error(check.text + hint)
    if (check.outcome === 'warn') say(check.text)
  }
  const live = async (): Promise<Key[] | null> => {
    try {
      const got = await deps.fetch(LIVE_URL, {
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      })
      if (!got.ok) return null
      const { off = [] } = (await got.json()) as { off?: unknown }
      return AppOffSchema.parse(off)
    } catch {
      return null
    }
  }
  const retried = async (command: string, args: string[]) => {
    let done = await run(command, args)
    for (let i = 0; i < 2 && done.code !== 0 && done.code !== null; i++) {
      if (i === 0) say(`${command} failed. Trying again.`)
      await sleep(RETRY_MS)
      done = await run(command, args)
    }
    return done
  }

  const list = async () => {
    const fetched = await run('git', FETCH_MAIN)
    const file = await fileAt('origin/main')
    const shown = await live()
    if (fetched.code !== 0)
      say(`Couldn't reach GitHub, so main may be newer: ${why(fetched)}`)
    if (shown === null) {
      say(`Couldn't read ${LIVE_URL}. This is what main says:\n`)
      say(listed(file))
      return 1
    }
    say(`Live on earnrate.dev:\n\n${listed(shown)}`)
    const differ = KEYS.filter((k) => file.includes(k) !== shown.includes(k))
    if (differ.length === 0) return 0
    say('\nMain and the live site differ:')
    for (const k of differ) {
      const to = file.includes(k) ? 'off' : 'on'
      say(
        `  ${FEATURES[k].what}: ${to} on main, ${to === 'off' ? 'on' : 'off'} live. To make it ${to}: yarn app:switch ${to} ${FEATURES[k].name}`,
      )
    }
    say('A deploy from the last 5 minutes may not show yet.')
    return 0
  }

  const follow = async (ref: string) => {
    mustPass(branchCheck(await git('branch', '--show-current')))
    await git('merge', '--ff-only', ref)
  }

  const catchUp = async () => {
    const ahead = await git('rev-list', '--count', 'origin/main..HEAD')
    if (ahead !== '0')
      throw new Error(
        `main here has commits that aren't on GitHub (${ahead}). Push or undo them, ${AGAIN}`,
      )
    await follow('origin/main')
    return git('rev-parse', 'HEAD')
  }

  // Everything but the switch file itself has to have passed CI.
  const checkCode = async () => {
    const sha = await git(
      ...'log --first-parent -1 --format=%H HEAD -- .'.split(' '),
      `:(exclude)${FILE}`,
    )
    const short = sha.slice(0, 7)
    const done = await retried('gh', CI_COMMAND(sha))
    const last = done.code === 0 ? newestRun(done.stdout) : null
    if (last === null)
      throw new Error(`Couldn't read CI for ${short}: ${why(done)}`)
    if (last?.conclusion === 'success') return
    throw new Error(
      last?.status === 'completed'
        ? `--now needs the code on main to have passed CI, and ${short} failed: ${last.url}\nFix main, ${AGAIN}`
        : `--now needs the code on main to have passed CI, and ${short} hasn't finished. Run it without --now to wait.`,
    )
  }

  // null: GitHub couldn't be asked.
  const onGitHub = async (sha: string) => {
    if ((await retried('git', FETCH_MAIN)).code !== 0) return null
    const args = ['merge-base', '--is-ancestor', sha, 'origin/main']
    return (await run('git', args)).code === 0
  }

  // Made in a temporary index, so nothing in this checkout changes until the
  // push has landed: a run cut off before then leaves nothing to undo.
  const commitOn = async (head: string, off: Key[], message: string) => {
    const temp = await mkdtemp(path.join(tmpdir(), 'app-switch-'))
    try {
      const file = path.join(temp, 'app-off.json')
      await writeFile(file, fileText(off))
      const blob = await git('hash-object', '-w', '--no-filters', file)
      const index = { GIT_INDEX_FILE: path.join(temp, 'index') }
      await gitWith(index, ['read-tree', head])
      const entry = `100644,${blob},${FILE}`
      await gitWith(index, ['update-index', '--cacheinfo', entry])
      const tree = await gitWith(index, ['write-tree'])
      return await git('commit-tree', tree, '-p', head, '-m', message)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }

  const commitAndPush = async (head: string, off: Key[], message: string) => {
    const mine = await commitOn(head, off, message)
    if ((await git('rev-parse', 'HEAD')) !== head)
      throw new Error(
        `main on this Mac changed while this ran. Push or undo that, ${AGAIN}`,
      )
    const pushed = await run('git', [
      'push',
      'origin',
      `${mine}:refs/heads/main`,
    ])
    if (pushed.code !== 0) {
      // A push can land and still lose its answer.
      const landed = await onGitHub(mine)
      if (landed === null) state = MAYBE_PUSHED
      if (!landed)
        throw new Error(
          `The push failed: ${why(pushed)}\nRun the same command again.`,
        )
    }
    state = NOT_DEPLOYED
    try {
      await follow(mine)
    } catch (e) {
      throw new Error(
        `The change was pushed, but main on this Mac couldn't be updated: ${(e as Error).message}\nFix that, ${AGAIN}`,
        { cause: e },
      )
    }
    return mine
  }

  const movedFrom = async (head: string) => {
    const fetched = await run('git', FETCH_MAIN)
    if (fetched.code !== 0) return null
    return (await git('rev-parse', 'origin/main')) !== head
  }

  const waitForCi = async (head: string): Promise<'passed' | 'moved'> => {
    const short = head.slice(0, 7)
    const end = now() + CI_WAIT_MS
    let errors = 0
    let url = ''
    while (now() < end) {
      const done = await run('gh', CI_COMMAND(head))
      const last = done.code === 0 ? newestRun(done.stdout) : null
      const moved = await movedFrom(head)
      if (moved === true) return 'moved'
      if (last === null || moved === null) {
        errors += 1
        if (errors === 1) say("Couldn't reach GitHub. Trying again.")
        if (errors === MAX_ERRORS)
          throw new Error(
            `Couldn't reach GitHub ${String(MAX_ERRORS)} times in a row${last === null ? `: ${why(done)}` : ''}. Check the connection and gh auth status, ${AGAIN}`,
          )
      } else {
        errors = 0
        url = last?.url ?? ''
        if (last?.status === 'completed') {
          if (last.conclusion === 'success') return 'passed'
          throw new Error(
            `CI failed for ${short}: ${url}\nRerun the failed job or fix main, ${AGAIN}`,
          )
        }
      }
      await sleep(POLL_MS)
    }
    throw new Error(
      `CI for ${short} isn't done after 45 minutes${url && `: ${url}`}\nWhen it is, run the same command again.`,
    )
  }

  // Returns the list that was deployed.
  const ship = async (first: string, list: Key[], { to, key, now }: Asked) => {
    let head = first
    let off = list
    let skipCi = now
    for (let moves = 0; moves <= MAX_MOVES; moves++) {
      if (moves > 0) {
        head = await catchUp()
        off = await fileAt('HEAD')
        if (!same(off, switched(off, to, key))) {
          state = 'Nothing more was deployed.'
          throw new Error(
            `Someone turned ${to === 'off' ? 'on' : 'off'} ${FEATURES[key].what} on main while this ran.`,
          )
        }
        skipCi = false
        say(`Someone pushed to main. Waiting for CI on ${head.slice(0, 7)}.`)
      }
      if (!skipCi) {
        if ((await waitForCi(head)) === 'moved') continue
        say('CI passed. Deploying.')
      }
      state = MAYBE_LIVE
      const args = ['deploy', 'site', ...(skipCi ? ['--skip-ci'] : [])]
      if ((await run('yarn', args, 'show')).code === 0) return off
      if ((await movedFrom(head)) !== true)
        throw new Error(
          `The deploy didn't finish: its message is above. Fix that, ${AGAIN}`,
        )
    }
    throw new Error(
      `main kept changing, so this stopped. Pause merging, ${AGAIN}`,
    )
  }

  const confirm = async (off: Key[]) => {
    say('\nDeployed. Checking the live site, which can take 6 minutes.')
    const end = now() + LIVE_WAIT_MS
    let shown = await live()
    while ((shown === null || !same(shown, off)) && now() < end) {
      await sleep(POLL_MS)
      shown = await live()
    }
    if (shown !== null && same(shown, off)) {
      say(
        `It's live. iPhones pick it up when the app is opened, within a day.\n\n${listed(off)}`,
      )
      return 0
    }
    say(
      shown === null
        ? `Deployed, but ${LIVE_URL} couldn't be read, so it isn't confirmed.`
        : 'Deployed, but the live site still shows the old list.',
    )
    say('Run yarn app:switch in a few minutes to check.')
    return 1
  }

  try {
    if (asked === 'list') return await list()
    const { to, key } = asked
    const { what } = FEATURES[key]
    const status = await run('git', ['status', '--porcelain'])
    mustPass(
      treeCheck(status),
      status.stdout.includes(FILE)
        ? `\nIf ${FILE} was left by a switch that was cut off, clear it with: git restore --staged --worktree -- ${FILE}`
        : '',
    )
    mustPass(branchCheck(await git('branch', '--show-current')))
    const signedIn = await retried('gh', ['auth', 'status', '--active'])
    if (signedIn.code !== 0)
      throw new Error(
        signedIn.code === null
          ? `gh isn't installed. Run brew install gh and gh auth login, ${AGAIN}`
          : `gh can't sign in to GitHub: ${why(signedIn)}\nRun gh auth login, ${AGAIN}`,
      )
    await git(...FETCH_MAIN)
    let head = await catchUp()
    const before = await fileAt('HEAD')
    const after = switched(before, to, key)
    const already = same(before, after)
    if (already) {
      state = 'The change was already on main. Nothing was deployed.'
      say(`Main already has ${what} ${to}. Making sure it's live.`)
    }
    const override = checksOverride(env.EARNRATE_CHECKS)
    if (override) mustPass(override)
    mustPass(
      datesCheck(
        await run(process.execPath, ['scripts/fetch-checks.ts'], 'tee', {
          npm_lifecycle_event: 'deploy',
        }),
      ),
      `\nIf this can't wait, run it again with EARNRATE_STALE_DATES=warn in front.`,
    )
    if (asked.now) await checkCode()
    say('Everything on main goes live with this.')
    if (!already) {
      const message = `Turn ${to} ${what} in the iPhone app`
      head = await commitAndPush(head, after, message)
      say(`Pushed ${head.slice(0, 7)}: ${what} ${to}.`)
    }
    say(asked.now ? 'Deploying without waiting for CI.' : 'Waiting for CI.')
    return await confirm(await ship(head, after, asked))
  } catch (e) {
    say(`\n${e instanceof Error ? e.message : String(e)}`)
    if (asked !== 'list') say(state)
    return 1
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = await appSwitch(process.argv.slice(2), {
    run: realRun,
    env: process.env,
    say: (line) => {
      console.log(line)
    },
    fetch,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  })
