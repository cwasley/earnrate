import { execFileSync, spawn } from 'node:child_process'
import {
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

// Runs a command (by default `yarn validate`) once one of a few shared slots
// is free, so parallel agents' full checks don't starve each other's CPU.
// Slots are directories in the git common dir, which every worktree shares.
// A slot whose process is gone, or that is older than any check takes, is
// stale and taken over, so a killed run never blocks the next one.
const SLOTS = Number(process.env.EARNRATE_VALIDATE_SLOTS ?? 2)
const STALE_MS = 30 * 60_000
const POLL_MS = 2_000
const command = process.argv.slice(2)
if (command.length === 0) command.push('yarn', 'validate')

const common = execFileSync(
  'git',
  ['rev-parse', '--path-format=absolute', '--git-common-dir'],
  { encoding: 'utf8' },
).trim()
const dir = path.join(common, 'earnrate-validate-slots')
mkdirSync(dir, { recursive: true })

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function stale(slot: string): boolean {
  let age: number
  try {
    age = Date.now() - statSync(slot).mtimeMs
  } catch {
    return false
  }
  if (age > STALE_MS) return true
  let pid: number
  try {
    pid = Number(readFileSync(path.join(slot, 'pid'), 'utf8'))
  } catch {
    // Created a moment ago and its pid not written yet.
    return age > 10_000
  }
  return !alive(pid)
}

function take(): string | null {
  for (let i = 0; i < SLOTS; i++) {
    const slot = path.join(dir, String(i))
    try {
      mkdirSync(slot)
    } catch {
      if (!stale(slot)) continue
      rmSync(slot, { recursive: true, force: true })
      try {
        mkdirSync(slot)
      } catch {
        continue
      }
    }
    writeFileSync(path.join(slot, 'pid'), String(process.pid))
    return slot
  }
  return null
}

let slot = take()
if (slot === null) {
  console.error(
    `Waiting for one of ${String(SLOTS)} validate slots (${dir})...`,
  )
  while (slot === null) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    slot = take()
  }
}
const held = slot
const release = () => {
  rmSync(held, { recursive: true, force: true })
}

const [bin = 'yarn', ...args] = command
// Its own process group, so a signal reaches the checks yarn and sh start
// in parallel under it rather than leaving them running.
const child = spawn(bin, args, { stdio: 'inherit', detached: true })
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const)
  process.on(signal, () => {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, signal)
    } catch {
      child.kill(signal)
    }
  })
child.on('exit', (code, signal) => {
  release()
  process.exitCode = code ?? (signal === null ? 1 : 128)
})
child.on('error', (e) => {
  release()
  console.error(e.message)
  process.exitCode = 1
})
