// yarn deploy [remote] [site] [pass] [--wait] [--skip-ci]
// Deploys the chosen Workers (all three by default) from main, and only
// after a preflight: a clean tree, HEAD at origin/main, that code's CI
// green (deploy-ci.ts), and the check-date guard. Then the live check, and
// one summary.
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { runningText } from '../src/mcp/running.ts'
import { packageVersion } from '../src/version.ts'
import { dataVersion } from './build-stamp.ts'
import { ciAnswer, waitForCi, type CiAnswer, type Clock } from './deploy-ci.ts'
import {
  branchCheck,
  checksOverride,
  ciSkipped,
  datesCheck,
  deployEach,
  FETCH_MAIN,
  firstLine,
  originCheck,
  parseDeployArgs,
  succeeded,
  summaryLines,
  treeCheck,
  USAGE,
  type Check,
  type Live,
  type Ran,
} from './deploy-preflight.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

// capture: nothing shown. tee: shown and kept. show: the terminal is the
// command's own (wrangler may ask something).
type How = 'capture' | 'tee' | 'show'

export type DeployDeps = {
  run: (
    command: string,
    args: string[],
    how?: How,
    env?: Record<string, string>,
  ) => Promise<Ran>
  env: Record<string, string | undefined>
  say: (line: string) => void
  clock: Clock
  versions: () => Promise<{ version: string; dataVersion: string }>
  // Where a deploy command, whose output isn't captured, leaves warnings for
  // the summary, one a line (scripts/keep-old-assets.ts).
  notes: { file: string; read: () => Promise<string> }
}

class GitFailed extends Error {}

const MARK: Record<Check['outcome'], string> = {
  ok: 'ok   ',
  warn: 'WARN ',
  stop: 'STOP ',
  wait: 'STOP ',
}

export async function deploy(argv: string[], deps: DeployDeps) {
  const { run, env, say } = deps
  const args = parseDeployArgs(argv)
  if ('error' in args) {
    say(`${args.error}\n${USAGE}`)
    return 2
  }
  const git = async (...a: string[]) => {
    const done = await run('git', a)
    if (done.code !== 0)
      throw new GitFailed(
        `git ${a.join(' ')} failed: ${firstLine(done.stderr) || 'no message'}`,
      )
    return done.stdout
  }
  const warnings: string[] = []
  const passes = (check: Check) => {
    say(`  ${MARK[check.outcome]} ${check.text}`)
    if (check.outcome === 'warn') warnings.push(check.text)
    return check.outcome === 'ok' || check.outcome === 'warn'
  }
  const refuse = (unchecked: string[]) => {
    for (const name of unchecked) say(`  -     ${name}: not checked.`)
    say('\nNothing was deployed.')
    return 1
  }

  // The checkout's commit when a deploy may go from it, null when it may not.
  const checkout = async (): Promise<{
    head: string
    commit: string
  } | null> => {
    try {
      const tree = passes(
        treeCheck(await run('git', ['status', '--porcelain'])),
      )
      const branch = passes(branchCheck(await git('branch', '--show-current')))
      const fetched = await run('git', FETCH_MAIN)
      const head = (await git('rev-parse', 'HEAD')).trim()
      const commit = (await git('rev-parse', '--short', 'HEAD')).trim()
      const origin = passes(
        originCheck({
          fetch: fetched,
          head,
          origin: await git('rev-parse', 'origin/main'),
          counts: await git(
            'rev-list',
            '--left-right',
            '--count',
            'HEAD...origin/main',
          ),
        }),
      )
      return tree && branch && origin ? { head, commit } : null
    } catch (e) {
      if (!(e instanceof GitFailed)) throw e
      passes({ outcome: 'stop', text: e.message })
      return null
    }
  }

  say(`Preflight for ${args.workers.join(', ')}`)
  const from = await checkout()
  if (!from) return refuse(['CI', 'Checked dates'])
  const { head, commit } = from

  let ci: CiAnswer
  if (args.skipCi) ci = ciSkipped(head)
  else if (args.wait) {
    const { answer, waited } = await waitForCi(
      () => ciAnswer(run, head),
      deps.clock,
      (text) => {
        say(`  wait  ${text}`)
      },
    )
    ci = answer
    if (waited && ci.outcome === 'ok') {
      say('  -     The wait is over. The checkout again:')
      const now = await checkout()
      if (now && now.head !== head)
        passes({ outcome: 'stop', text: 'HEAD moved during the wait.' })
      if (now?.head !== head) return refuse(['Checked dates'])
    }
  } else {
    ci = await ciAnswer(run, head)
    if (ci.outcome === 'wait')
      ci.text += '\n        Or let it wait for you: yarn deploy --wait'
  }
  if (!passes(ci)) return refuse(['Checked dates'])

  const dates =
    checksOverride(env.EARNRATE_CHECKS) ??
    datesCheck(
      // fetch-checks.ts runs its guard only for a build it knows by this
      // name, and `node scripts/deploy.ts` has none.
      await run(process.execPath, ['scripts/fetch-checks.ts'], 'tee', {
        npm_lifecycle_event: 'deploy',
      }),
    )
  if (!passes(dates)) return refuse([])

  const { version, dataVersion } = await deps.versions()
  const deployed = await deployEach(args.workers, async (worker) => {
    say(`\nDeploying ${worker}: yarn ${worker}:deploy`)
    const notes = { EARNRATE_DEPLOY_NOTES: deps.notes.file }
    return (await run('yarn', [`${worker}:deploy`], 'show', notes)).code
  })
  warnings.push(...(await deps.notes.read()).split('\n').filter(Boolean))

  let live: Live = 'remote not chosen'
  if (args.workers.includes('remote')) {
    live = 'remote not deployed'
    if (deployed.some((d) => d.worker === 'remote' && d.state === 'deployed')) {
      const running = runningText(version, { commit, dataVersion })
      say(`\nLive check: node scripts/live-check.ts --running '${running}'`)
      const checked = await run(
        process.execPath,
        ['scripts/live-check.ts', '--running', running],
        'show',
      )
      live = checked.code === 0 ? 'passed' : 'failed'
    }
  }

  const summary = {
    commit: `${commit} (${head})`,
    ci: ci.reliedOn ?? 'not checked (--skip-ci)',
    version,
    dataVersion,
    deployed,
    live,
    warnings,
  }
  say(`\n${summaryLines(summary).join('\n')}`)
  return succeeded(summary) ? 0 : 1
}

export const realRun: DeployDeps['run'] = (
  command,
  args,
  how = 'capture',
  env = {},
) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: ROOT,
      env: { ...process.env, ...env },
      // gh has no limit of its own on a connection that never answers.
      timeout: command === 'gh' ? 60_000 : undefined,
      stdio: how === 'show' ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
      if (how === 'tee') process.stdout.write(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
      if (how === 'tee') process.stderr.write(chunk)
    })
    child.on('error', (e: NodeJS.ErrnoException) => {
      resolve({
        code: e.code === 'ENOENT' ? null : 1,
        stdout,
        stderr: e.message,
      })
    })
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr })
    })
  })

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-deploy-'))
  const file = path.join(dir, 'notes')
  try {
    process.exitCode = await deploy(process.argv.slice(2), {
      run: realRun,
      env: process.env,
      say: (line) => {
        console.log(line)
      },
      clock: { now: Date.now, sleep: (ms) => sleep(ms) },
      versions: async () => ({
        version: await packageVersion(),
        dataVersion: await dataVersion(ROOT),
      }),
      notes: { file, read: () => readFile(file, 'utf8').catch(() => '') },
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
