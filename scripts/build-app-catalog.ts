// Writes the card data the iPhone app downloads (src/data/catalog-file.ts)
// into site-dist/app/: the full and legacy catalogs, and a
// tiny catalog-version.json the app checks first (src/data/catalog-file.ts;
// site/public/_headers sets how long each is cached), with the announcements
// still to show from site/app-news.yaml (scripts/app-news.ts). `yarn
// site:build` runs it after the pages, which an announcement's path must name.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  appCards,
  AppOffSchema,
  CATALOG_VERSION_FILE,
  catalogFilePath,
  parsePart,
  versionFile,
} from '../src/data/catalog-file.ts'
import { catalogFile, loadCatalog } from '../src/data/load.ts'
import { localToday } from '../src/engine/periods.ts'
import { newsToSend, readAppNews } from './app-news.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = process.env.EARNRATE_PAGES_OUT ?? path.join(ROOT, 'site-dist')
const offFile =
  process.env.EARNRATE_APP_OFF ?? path.join(ROOT, 'site/app-off.json')
const [file, catalog, news, offText] = await Promise.all([
  catalogFile(),
  loadCatalog(),
  readAppNews(),
  readFile(offFile, 'utf8'),
])
const off = parsePart(offFile, JSON.parse(offText), AppOffSchema)
const sent = newsToSend(news, catalog, OUT, localToday())
const write = async (name: string, value: unknown) => {
  const text = JSON.stringify(value)
  await mkdir(path.dirname(path.join(OUT, name)), { recursive: true })
  await writeFile(path.join(OUT, name), text)
  console.log(`Wrote ${name} (${String(Buffer.byteLength(text))} bytes).`)
}
await write(catalogFilePath(file.version), {
  ...file,
  data: { ...file.data, cards: appCards(file.data.cards) },
})
await write(catalogFilePath(`${file.version}.full`), file)
await write(CATALOG_VERSION_FILE, versionFile(file, catalog, sent, off))
