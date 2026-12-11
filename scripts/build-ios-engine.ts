// Writes the iPhone app's engine (one script for JavaScriptCore) and its
// card data into ios/earnrate/earnrate/Engine/. The engine carries
// data/apple-poi.yaml (Card for here's Apple Maps kinds) and
// data/place-words.yaml (its guesses from a name), which stay out of the
// catalog so downloaded card data never has them. All three are build output:
// catalog.json is the parsed catalog with its data version (the form the
// app also stores a downloaded update in), and catalog-version.json the
// version alone, which the app compares before loading either.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { CATALOG_FILE_FORMAT } from '../src/data/catalog-file.ts'
import {
  DATA_DIR,
  loadApplePoi,
  loadCatalog,
  loadPlaceWords,
} from '../src/data/load.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = path.join(ROOT, 'ios', 'earnrate', 'earnrate', 'Engine')
await mkdir(OUT, { recursive: true })
// The bundled catalog's checked and offer days are all an app has until
// its first visit to earnrate.dev, and checks/sources.json is gitignored: a
// clean checkout has none, and the main one's may be old.
execFileSync(
  process.execPath,
  [path.join(ROOT, 'scripts', 'fetch-checks.ts')],
  { cwd: ROOT, stdio: 'inherit' },
)
const catalog = await loadCatalog()
if (catalog.checks === undefined && process.env.EARNRATE_CHECKS !== '')
  throw new Error(
    "No checked dates to bundle (checks/sources.json): the app would date every card and offer by its review. EARNRATE_CHECKS='' builds without them.",
  )
const applePoi = await loadApplePoi(DATA_DIR, catalog)
const placeWords = await loadPlaceWords(DATA_DIR, catalog)
await build({
  entryPoints: [path.join(ROOT, 'ios', 'engine', 'entry.ts')],
  bundle: true,
  format: 'iife',
  platform: 'neutral',
  target: 'es2022',
  minify: true,
  outfile: path.join(OUT, 'engine.js'),
  logLevel: 'warning',
  banner: {
    js: `var EARNRATE_APPLE_POI = ${JSON.stringify(applePoi)};\nvar EARNRATE_PLACE_WORDS = ${JSON.stringify(placeWords)};`,
  },
})
const version = (await readFile(path.join(DATA_DIR, 'VERSION'), 'utf8')).trim()
await writeFile(
  path.join(OUT, 'catalog.json'),
  JSON.stringify({ version, catalog }),
)
await writeFile(
  path.join(OUT, 'catalog-version.json'),
  JSON.stringify({ format: CATALOG_FILE_FORMAT, version }),
)
console.log(
  `Wrote ${path.relative(ROOT, OUT)}/engine.js, catalog.json and catalog-version.json (card data ${version}).`,
)
