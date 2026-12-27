// Builds earnrate.mcpb, the one-click install for Claude Desktop: the built
// server, the card data, the source check's dates as of this build and
// production node_modules, with mcpb/manifest.json.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const STAGE = path.join(ROOT, '.mcpb-build')
const OUT = path.join(ROOT, 'earnrate.mcpb')
// yarn is yarn.cmd on Windows, which only runs through a shell.
const run = (command: string, args: string[], cwd = ROOT) =>
  execFileSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })

const pkg = JSON.parse(
  await readFile(path.join(ROOT, 'package.json'), 'utf8'),
) as {
  version: string
}
const manifest = JSON.parse(
  await readFile(path.join(ROOT, 'mcpb', 'manifest.json'), 'utf8'),
) as { version: string }
if (manifest.version !== pkg.version)
  throw new Error(
    `mcpb/manifest.json is ${manifest.version} but package.json is ${pkg.version}`,
  )

execFileSync(
  process.execPath,
  [path.join(ROOT, 'scripts', 'fetch-checks.ts')],
  { cwd: ROOT, stdio: 'inherit' },
)
run('yarn', ['build'])
await rm(STAGE, { recursive: true, force: true })
await mkdir(STAGE)
await mkdir(path.join(STAGE, 'checks'))
for (const name of ['sources.json', 'passes.json']) {
  const file = path.join(ROOT, 'checks', name)
  if (existsSync(file)) await cp(file, path.join(STAGE, 'checks', name))
}
for (const item of [
  'dist',
  'data',
  'wallet.example.yaml',
  'LICENSE',
  'package.json',
  'yarn.lock',
])
  await cp(path.join(ROOT, item), path.join(STAGE, item), {
    recursive: true,
    filter: (src) =>
      !src.endsWith('sources.lock.json') && !src.endsWith('CLAUDE.md'),
  })
await cp(path.join(ROOT, 'mcpb', 'icon.png'), path.join(STAGE, 'icon.png'))
await writeFile(
  path.join(STAGE, 'manifest.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
)
run(
  'yarn',
  [
    'install',
    '--production',
    '--frozen-lockfile',
    '--ignore-scripts',
    '--non-interactive',
    '--silent',
  ],
  STAGE,
)
const mcpb = path.join(
  ROOT,
  'node_modules',
  '@anthropic-ai',
  'mcpb',
  'dist',
  'cli',
  'cli.js',
)
const node = (args: string[]) =>
  execFileSync(process.execPath, [mcpb, ...args], {
    cwd: ROOT,
    stdio: 'inherit',
  })
node(['validate', path.join(STAGE, 'manifest.json')])
await rm(OUT, { force: true })
node(['pack', STAGE, OUT])
