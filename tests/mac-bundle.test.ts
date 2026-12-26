import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { parse } from 'yaml'
import {
  CI_COMMAND,
  MAC_COMMAND,
  macCheck,
  type Ran,
} from '../scripts/deploy-preflight.ts'
import { ROOT } from './helpers.ts'

const SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const URL = 'https://github.com/cwasley/earnrate/actions/runs/7'
const gh = (...runs: unknown[]): Ran => ({
  code: 0,
  stdout: JSON.stringify(runs),
  stderr: '',
})
const macRun = (
  status: string,
  conclusion: string,
  createdAt = '2026-12-24T10:00:00Z',
) => ({ status, conclusion, url: URL, createdAt })

type Workflow = {
  name: string
  on: Record<string, { branches?: string[]; workflows?: string[] } | null>
  permissions: Record<string, string>
  jobs: Record<
    string,
    { 'runs-on': string; steps: { run?: string; if?: string }[] }
  >
}
const text = (file: string) =>
  readFile(path.join(ROOT, '.github', 'workflows', file), 'utf8')
const workflow = async (file: string) => parse(await text(file)) as Workflow

describe('an npm release needs a green Mac bundle run for its commit', () => {
  test('passes only a finished, green run', () => {
    const green = macCheck(gh(macRun('completed', 'success')), SHA)
    expect(green).toEqual({
      outcome: 'ok',
      text: `The Mac bundle check passed for a1b2c3d: ${URL}`,
    })
    for (const [answer, says] of [
      [gh(), 'No Mac bundle run for a1b2c3d'],
      [gh(macRun('queued', '')), "hasn't finished for a1b2c3d (queued)"],
      [gh(macRun('in_progress', '')), "hasn't finished"],
      [
        gh(macRun('completed', 'failure')),
        'did not pass for a1b2c3d (failure)',
      ],
      [gh(macRun('completed', 'cancelled')), 'did not pass'],
      [gh(macRun('completed', 'skipped')), 'did not pass'],
      [{ code: 1, stdout: '', stderr: 'HTTP 502' }, 'HTTP 502'],
      [{ code: 4, stdout: '', stderr: '' }, 'gh auth login'],
      [{ code: null, stdout: '', stderr: '' }, "gh isn't installed"],
      [{ code: 0, stdout: 'oops', stderr: '' }, "wasn't a list of runs"],
    ] satisfies [Ran, string][]) {
      const check = macCheck(answer, SHA)
      expect(check.outcome, says).toBe('stop')
      expect(check.text).toContain(says)
      expect(check.text).not.toContain('--skip-ci')
    }
  })

  test('goes by the newest run', () => {
    const old = macRun('completed', 'success', '2026-12-24T09:00:00Z')
    expect(macCheck(gh(old, macRun('queued', '')), SHA).outcome).toBe('stop')
  })

  test('asks about that exact commit, on main, in the Mac workflow', () => {
    const command = MAC_COMMAND(SHA)
    expect(command.join(' ')).toContain(
      `--workflow mac-bundle.yml --commit ${SHA} --branch main --event push`,
    )
    expect(CI_COMMAND(SHA)).toContain('ci.yml')
  })

  test('release.yml checks before it stages, and may read runs', async () => {
    const release = await workflow('release.yml')
    expect(release.permissions.actions).toBe('read')
    const steps = release.jobs.stage?.steps ?? []
    const check = steps.findIndex((s) => s.run === 'yarn check:mac-bundle')
    const stage = steps.findIndex((s) => s.run?.includes('npm stage publish'))
    expect(check).toBeGreaterThan(-1)
    expect(stage).toBeGreaterThan(check)
    expect(steps[check]).not.toHaveProperty('if')
    expect(steps[check]).not.toHaveProperty('continue-on-error')
  })
})

test('the Mac job runs after a merge only, apart from CI, and its retry follows it', async () => {
  const mac = await workflow('mac-bundle.yml')
  expect(mac.on).toEqual({ push: { branches: ['main'] } })
  expect(Object.values(mac.jobs).map((j) => j['runs-on'])).toEqual([
    'macos-latest',
  ])
  const ci = await workflow('ci.yml')
  expect(await text('ci.yml')).not.toContain('macos')
  expect(Object.values(ci.jobs).map((j) => j['runs-on'])).toContain(
    'windows-latest',
  )
  const retry = await workflow('retry-mac-runner.yml')
  expect(retry.on.workflow_run?.workflows).toEqual([mac.name])
})
