import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// A quick check while iterating, for files changed since main (committed or
// not): incremental typecheck, cached lint and format check on those files,
// and the tests that import them. Data edits run every test, since tests
// read data/ at run time rather than importing it. `yarn validate` stays
// the gate before committing: the caches here can miss a lint rule that
// depends on types in an unchanged file. --all-tests runs every test.
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const CACHE = path.join(ROOT, '.check-fast')
mkdirSync(CACHE, { recursive: true })

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
const lines = (s: string) => s.split('\n').filter((l) => l !== '')

function changedFiles(): string[] {
  let base = 'HEAD'
  try {
    base = git('merge-base', 'HEAD', 'main').trim()
  } catch {
    // No main branch here: compare with the last commit.
  }
  const files = new Set([
    ...lines(git('diff', '--name-only', '--diff-filter=d', base)),
    ...lines(git('ls-files', '--others', '--exclude-standard')),
  ])
  return [...files].filter((f) => existsSync(path.join(ROOT, f))).sort()
}

const failed: string[] = []
function step(name: string, bin: string, args: string[]) {
  console.log(`\n▶ ${name}`)
  const started = Date.now()
  const { status } = spawnSync(bin, args, { cwd: ROOT, stdio: 'inherit' })
  console.log(
    `  ${name}: ${status === 0 ? 'ok' : 'FAILED'} in ${String(Math.round((Date.now() - started) / 100) / 10)}s`,
  )
  if (status !== 0) failed.push(name)
}
const bin = (name: string) => path.join(ROOT, 'node_modules', '.bin', name)

const changed = changedFiles()
if (changed.length === 0) {
  console.log('Nothing changed since main.')
  process.exit(0)
}
console.log(`${String(changed.length)} changed: ${changed.join(', ')}`)

for (const project of ['.', 'site', 'remote', 'monitor', 'pass'])
  step(`tsc -p ${project}`, bin('tsc'), [
    '-p',
    project,
    '--incremental',
    '--tsBuildInfoFile',
    path.join(CACHE, `${project === '.' ? 'root' : project}.tsbuildinfo`),
  ])

const lintable = changed.filter((f) => /\.(ts|tsx|js|mjs)$/.test(f))
if (lintable.length > 0)
  step('eslint (changed files)', bin('eslint'), [
    '--cache',
    '--cache-location',
    path.join(CACHE, 'eslint'),
    '--no-warn-ignored',
    ...lintable,
  ])

step('prettier (changed files)', bin('prettier'), [
  '--check',
  '--cache',
  '--cache-location',
  path.join(CACHE, 'prettier'),
  '--ignore-unknown',
  ...changed,
])

const code = changed.filter((f) => /\.(ts|tsx)$/.test(f))
const everyTest =
  process.argv.includes('--all-tests') ||
  changed.some(
    (f) =>
      (f.startsWith('data/') && !f.endsWith('.md')) ||
      (f.startsWith('tests/') && !/\.(ts|tsx)$/.test(f)) ||
      ['package.json', 'yarn.lock', 'vitest.config.ts'].includes(f),
  )
// The pages test builds the site in a child process, out of Vitest's sight.
const pages = changed.some((f) => f.startsWith('scripts/'))
  ? [
      'tests/pages.test.ts',
      'tests/pages-march.test.ts',
      'tests/pages-sections.test.ts',
    ]
  : []
if (everyTest) step('vitest (every test)', bin('vitest'), ['run'])
else if (code.length > 0)
  step('vitest related', bin('vitest'), [
    'related',
    '--run',
    '--passWithNoTests',
    ...code,
    ...pages,
  ])

console.log(
  failed.length === 0
    ? '\ncheck:fast passed. Run yarn validate before committing.'
    : `\ncheck:fast failed: ${failed.join(', ')}`,
)
process.exitCode = failed.length === 0 ? 0 : 1
