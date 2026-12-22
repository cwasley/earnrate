// node scripts/ios-deals-pages.ts patch [app]
// node scripts/ios-deals-pages.ts serve [port]
// Lets the simulator share made-up bank pages. `patch` changes PageReader.js
// inside a built simulator app, never in the source, so no archive can hold
// it: run it after `yarn ios:sim build` and before installing. `serve` answers
// http://localhost:8791/<name> with tests/fixtures/deals/<name>.html;
// a name starting with chase or usbank is read as that bank's page, and
// <bank>-signed-out as its signed-out one.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const APP = path.join(
  ROOT,
  'ios/earnrate/DerivedData/Build/Products/Debug-iphonesimulator/earnrate.app',
)
const FIXTURES = path.join(ROOT, 'tests/fixtures/deals')
const OPENING = 'function bankOf(place) {\n'

// ios-archive.ts refuses an app that holds this.
export const LOCAL_MARKER = 'localhost'

export function patched(script: string): string {
  if (script.includes(LOCAL_MARKER)) return script
  if (script.split(OPENING).length !== 2)
    throw new Error('PageReader.js has no single bankOf to patch')
  return script.replace(
    OPENING,
    `${OPENING}  if (place.hostname === '${LOCAL_MARKER}') return (/^\\/(chase|usbank)/.exec(place.pathname) || [null, null])[1]\n`,
  )
}

export function fixtureFor(url: string): string | null {
  const name = /^\/([a-z-]+)(?:\.html)?(?:[?#].*)?$/.exec(url)?.[1]
  if (name === undefined) return null
  const file = name.replace(/^(?:chase|usbank)-(?=signed-out$)/, '')
  const found = path.join(FIXTURES, `${file}.html`)
  return existsSync(found) ? found : null
}

function patch(app: string): void {
  const extension = path.join(app, 'PlugIns/earnrateDeals.appex')
  const info = execFileSync(
    'plutil',
    [
      '-extract',
      'DTPlatformName',
      'raw',
      '-o',
      '-',
      path.join(extension, 'Info.plist'),
    ],
    { encoding: 'utf8' },
  )
  if (info.trim() !== 'iphonesimulator')
    throw new Error(`${app} isn't a simulator build`)
  const file = path.join(extension, 'PageReader.js')
  writeFileSync(file, patched(readFileSync(file, 'utf8')))
  // The inner one first: the app's signature covers the extension's.
  for (const bundle of [extension, app])
    execFileSync('codesign', [
      '--force',
      '--sign',
      '-',
      '--preserve-metadata=identifier,entitlements,flags',
      bundle,
    ])
  console.log(`Patched ${file}`)
}

function serve(port: number): void {
  createServer((request, response) => {
    const file = fixtureFor(request.url ?? '')
    if (file === null) response.writeHead(404).end('No such page')
    else
      response
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(readFileSync(file))
  }).listen(port, '127.0.0.1', () => {
    console.log(`Made-up pages at http://localhost:${String(port)}/chase`)
  })
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const [command, value] = process.argv.slice(2)
  if (command === 'patch') patch(value ?? APP)
  else if (command === 'serve') serve(Number(value ?? 8791))
  else {
    console.error('node scripts/ios-deals-pages.ts patch [app] | serve [port]')
    process.exitCode = 1
  }
}
