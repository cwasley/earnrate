import { vi } from 'vitest'
import type * as Load from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'

// A Vitest setup file: each test file (its own process) parses data/ once,
// however many times it or the CLI and MCP code it runs load the catalog.
// Every caller still gets its own deep copy, as from a fresh parse, so a
// test that changes its catalog can't change another's. Other directories
// load as before.
vi.mock('../src/data/load.ts', async (importOriginal) => {
  const real = await importOriginal<typeof Load>()
  let parsed: Promise<Catalog> | undefined
  return {
    ...real,
    loadCatalog: async (dir: string = real.DATA_DIR): Promise<Catalog> => {
      if (dir !== real.DATA_DIR) return real.loadCatalog(dir)
      parsed ??= real.loadCatalog()
      return structuredClone(await parsed)
    },
  }
})
