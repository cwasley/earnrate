import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runParallel, type Step } from './run-parallel.ts'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
// Per checkout, never under node_modules: worktrees share that through a link.
export const CACHE = path.join(ROOT, '.check-fast')
export const bin = (name: string) =>
  path.join(ROOT, 'node_modules', '.bin', name)

export const TSC_PROJECTS = ['.', 'site', 'remote', 'monitor', 'pass']
export const tsBuildInfo = (project: string) =>
  path.join(CACHE, `${project === '.' ? 'root' : project}.tsbuildinfo`)

export const tscSteps = (): Step[] =>
  TSC_PROJECTS.map((project) => ({
    name: `tsc -p ${project}`,
    bin: bin('tsc'),
    args: [
      '-p',
      project,
      '--incremental',
      '--tsBuildInfoFile',
      tsBuildInfo(project),
      ...(process.stdout.isTTY ? ['--pretty'] : []),
    ],
  }))

export const prettierCacheArgs = [
  '--cache',
  '--cache-strategy',
  'content',
  '--cache-location',
  path.join(CACHE, 'prettier'),
]

const GROUPS: Record<string, () => Step[]> = {
  typecheck: tscSteps,
  // No eslint cache here: type-aware rules can change with an unchanged file.
  lint: () => [
    { name: 'eslint', bin: bin('eslint'), args: ['--concurrency', '4'] },
  ],
  format: () => [
    {
      name: 'prettier --check',
      bin: bin('prettier'),
      args: ['--check', ...prettierCacheArgs, '.'],
    },
  ],
}

export async function runSteps(steps: Step[]): Promise<string[]> {
  mkdirSync(CACHE, { recursive: true })
  return runParallel(steps, ROOT)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = process.argv.slice(2)
  const unknown = names.filter((name) => !(name in GROUPS))
  if (unknown.length > 0) {
    console.error(
      `Unknown check: ${unknown.join(', ')}. Pick from ${Object.keys(GROUPS).join(', ')}.`,
    )
    process.exit(2)
  }
  const started = Date.now()
  const steps = (names.length > 0 ? names : Object.keys(GROUPS)).flatMap(
    (name) => GROUPS[name]?.() ?? [],
  )
  const failed = await runSteps(steps)
  const took = `${String(Math.round((Date.now() - started) / 100) / 10)}s`
  console.log(
    failed.length === 0
      ? `\nStatic checks passed in ${took}.`
      : `\nStatic checks failed in ${took}: ${failed.join(', ')}`,
  )
  process.exitCode = failed.length === 0 ? 0 : 1
}
