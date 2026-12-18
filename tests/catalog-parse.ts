import { writeFileSync } from 'node:fs'
import { serialize } from 'node:v8'
import { checksFile, loadCatalog } from '../src/data/load.ts'

// Run by tests/catalog-setup.ts in a process of its own: imported there, the
// loader would join global setup's import graph, and Vitest would count an
// edit to any file under it as touching every test. It also loads the
// current code on each watch-mode rerun.
const file = process.argv[2]
if (file === undefined) throw new Error('usage: catalog-parse.ts <file>')
writeFileSync(file, serialize(await loadCatalog()))
process.stdout.write(JSON.stringify(checksFile()))
