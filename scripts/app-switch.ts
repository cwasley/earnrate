// yarn app:switch                      what's on and off
// yarn app:switch off|on <feature> [--now]
// Changes site/app-off.json on main, pushes it, waits for CI and deploys the
// site. --now skips the wait for CI, for something doing harm.
import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppOffSchema } from '../src/data/catalog-file.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const FILE = 'site/app-off.json'
const CI_WAIT_MS = 45 * 60_000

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

const USAGE = `yarn app:switch [off|on <feature>] [--now]
Features: ${KEYS.map((k) => FEATURES[k].name).join(', ')}`

export function listed(off: readonly Key[]): string {
  return KEYS.map((k) => {
    const { name, what } = FEATURES[k]
    const bank = k !== 'deals' && k.startsWith('deals') && off.includes('deals')
    const state = off.includes(k) ? 'off' : bank ? 'off, with deals' : 'on'
    return `${name.padEnd(16)} ${state.padEnd(16)} ${what}`
  }).join('\n')
}

export function parseSwitch(
  argv: string[],
): 'list' | { to: 'off' | 'on'; key: Key; now: boolean } | null {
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

function run(command: string, args: string[], show = false): string {
  const done = spawnSync(command, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: show ? 'inherit' : ['ignore', 'pipe', 'pipe'],
  })
  if (done.status !== 0)
    throw new Error(
      `${command} ${args.join(' ')} failed${show ? '' : `: ${done.stderr.trim()}`}`,
    )
  return show ? '' : done.stdout.trim()
}

async function waitForCi(head: string) {
  const end = Date.now() + CI_WAIT_MS
  while (Date.now() < end) {
    const [last] = JSON.parse(
      run(
        'gh',
        `run list --workflow ci.yml --commit ${head} --limit 1 --json status,conclusion`.split(
          ' ',
        ),
      ),
    ) as { status: string; conclusion: string }[]
    if (last?.status === 'completed') {
      if (last.conclusion === 'success') return
      throw new Error(`CI ended as ${last.conclusion}. Nothing was deployed.`)
    }
    await new Promise((resolve) => setTimeout(resolve, 15_000))
  }
  throw new Error('CI took too long. Run yarn deploy site when it passes.')
}

async function main(argv: string[]) {
  const file = path.join(ROOT, FILE)
  const asked = parseSwitch(argv)
  if (asked === null) throw new Error(USAGE)
  const read = async () =>
    AppOffSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  if (asked === 'list') {
    console.log(listed(await read()))
    return
  }
  if (run('git', ['status', '--porcelain']) !== '')
    throw new Error('This checkout has unsaved changes.')
  if (run('git', ['branch', '--show-current']) !== 'main')
    throw new Error('Run this on main.')
  run('git', ['pull', '--ff-only', 'origin', 'main'])
  if (run('git', ['rev-list', '--count', 'origin/main..HEAD']) !== '0')
    throw new Error('main has commits that are not pushed.')
  const before = await read()
  const after = switched(before, asked.to, asked.key)
  const { what } = FEATURES[asked.key]
  if (after.length === before.length) {
    console.log(`Already ${asked.to}: ${what}.\n\n${listed(before)}`)
    return
  }
  await writeFile(file, `${JSON.stringify(after)}\n`)
  run('yarn', ['-s', 'prettier', '--write', FILE])
  run('git', ['add', FILE])
  run('git', ['commit', '-m', `Turn ${asked.to} ${what} in the iPhone app`])
  run('git', ['push', 'origin', 'main'])
  if (!asked.now) {
    console.log('Pushed. Waiting for CI.')
    await waitForCi(run('git', ['rev-parse', 'HEAD']))
  }
  run('yarn', ['deploy', 'site', ...(asked.now ? ['--skip-ci'] : [])], true)
  console.log(
    `\n${listed(after)}\n\niPhones pick it up when the app is opened, within a day.`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  try {
    await main(process.argv.slice(2))
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    process.exitCode = 1
  }
