import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { serialize } from 'node:v8'
import type { TestProject } from 'vitest/node'
import { checksFile, loadCatalog } from '../src/data/load.ts'

declare module 'vitest' {
  export interface ProvidedContext {
    catalog: { file: string; checks: string | null } | undefined
  }
}

const PREFIX = 'earnrate-catalog-'
const FILE = 'catalog.v8'
const DAY_MS = 24 * 60 * 60 * 1000

// A killed run skips its teardown and leaves its directory behind. A watch
// session idle that long loses its directory too, and writes it again on its
// next rerun.
const removeStale = () => {
  const now = Date.now()
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(PREFIX)) continue
    const dir = path.join(tmpdir(), name)
    try {
      const file = path.join(dir, FILE)
      const touched = Math.max(
        statSync(dir).mtimeMs,
        existsSync(file) ? statSync(file).mtimeMs : 0,
      )
      if (now - touched > DAY_MS) rmSync(dir, { recursive: true, force: true })
    } catch {
      // Another run removed it first.
    }
  }
}

// A Vitest global setup: parses and checks data/ once per run, and again
// before each watch-mode rerun, for tests/catalog-cache.ts to hand out.
// Several worktrees run the suite at once, so the file gets a directory of
// its own, never a fixed name.
export default async function setup(project: TestProject) {
  removeStale()
  const env = { ...process.env, ...project.config.env }
  const dir = mkdtempSync(path.join(tmpdir(), PREFIX))
  const file = path.join(dir, FILE)
  const parse = async () => {
    const saved = process.env.EARNRATE_CHECKS
    try {
      if (env.EARNRATE_CHECKS === undefined) delete process.env.EARNRATE_CHECKS
      else process.env.EARNRATE_CHECKS = env.EARNRATE_CHECKS
      const catalog = serialize(await loadCatalog())
      mkdirSync(dir, { recursive: true })
      writeFileSync(file, catalog)
      project.provide('catalog', { file, checks: checksFile(undefined, env) })
    } finally {
      if (saved === undefined) delete process.env.EARNRATE_CHECKS
      else process.env.EARNRATE_CHECKS = saved
    }
  }
  try {
    await parse()
  } catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw e
  }
  // A data/ edit that doesn't parse leaves each test to load, and report,
  // the catalog itself.
  project.onTestsRerun(() =>
    parse().catch(() => {
      project.provide('catalog', undefined)
    }),
  )
  return () => {
    rmSync(dir, { recursive: true, force: true })
  }
}
