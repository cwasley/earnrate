import { mkdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runParallel, type Step } from './run-parallel.ts'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
// Per checkout, never under node_modules: worktrees share that through a link.
export const CACHE = path.join(ROOT, '.check-fast')
// A package's JavaScript entry point, run with process.execPath: the
// extensionless .bin shims don't launch on native Windows.
export const bin = (pkg: string, name = pkg) => {
  const dir = path.join(ROOT, 'node_modules', pkg)
  const manifest = JSON.parse(
    readFileSync(path.join(dir, 'package.json'), 'utf8'),
  ) as { bin: string | Record<string, string> }
  const entry =
    typeof manifest.bin === 'string' ? manifest.bin : manifest.bin[name]
  if (entry === undefined) throw new Error(`${pkg} has no ${name} bin`)
  return path.join(dir, entry)
}

const TSC_PROJECTS = ['.', 'site', 'remote', 'monitor', 'pass']
const tsBuildInfo = (project: string) =>
  path.join(CACHE, `${project === '.' ? 'root' : project}.tsbuildinfo`)

export const tscSteps = (): Step[] =>
  TSC_PROJECTS.map((project) => ({
    name: `tsc -p ${project}`,
    bin: bin('typescript', 'tsc'),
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

const isMain =
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))

if (isMain) {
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
  if (steps.length === 0) {
    console.error('No static checks to run.')
    process.exit(1)
  }
  const failed = await runSteps(steps)
  const took = `${String(Math.round((Date.now() - started) / 100) / 10)}s`
  console.log(
    failed.length === 0
      ? `\nStatic checks passed in ${took}.`
      : `\nStatic checks failed in ${took}: ${failed.join(', ')}`,
  )
  process.exitCode = failed.length === 0 ? 0 : 1
}
