// Writes remote/catalog.gen.json, the card data the remote MCP Worker bundles
// (Workers have no filesystem), with the version, commit and data version
// list_wallet reports. Run before deploying or testing the Worker.
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadCatalog } from '../src/data/load.ts'
import { runningText } from '../src/mcp/running.ts'
import { packageVersion } from '../src/version.ts'
import { buildStamp } from './build-stamp.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const [catalog, version, build] = await Promise.all([
  loadCatalog(),
  packageVersion(),
  buildStamp(ROOT),
])
await writeFile(
  path.join(ROOT, 'remote', 'catalog.gen.json'),
  JSON.stringify({ catalog, version, build }),
)
console.log(
  `Wrote remote/catalog.gen.json (earnrate ${runningText(version, build)}).`,
)
