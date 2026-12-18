import { readFileSync } from 'node:fs'
import { deserialize } from 'node:v8'
import { inject, vi } from 'vitest'
import type * as Load from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'

// A Vitest setup file: data/ is parsed once per run (tests/catalog-setup.ts)
// however many times tests or the CLI and MCP code they run load the
// catalog. Every caller still gets its own deep copy, as from a fresh parse,
// so a test that changes its catalog can't change another's. A file whose
// first load sees another status file than the run's parses its own, as do
// other directories.
vi.mock('../src/data/load.ts', async (importOriginal) => {
  const real = await importOriginal<typeof Load>()
  const shared = inject('catalog')
  let parsed: Promise<() => Catalog> | undefined
  const first = async (): Promise<() => Catalog> => {
    if (shared && real.checksFile() === shared.checks) {
      const bytes = readFileSync(shared.file)
      return () => deserialize(bytes) as Catalog
    }
    const own = await real.loadCatalog()
    return () => structuredClone(own)
  }
  return {
    ...real,
    loadCatalog: async (dir: string = real.DATA_DIR): Promise<Catalog> => {
      if (dir !== real.DATA_DIR) return real.loadCatalog(dir)
      parsed ??= first()
      return (await parsed)()
    },
  }
})
