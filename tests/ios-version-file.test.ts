import { execFile, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { versionFile } from '../src/data/catalog-file.ts'
import { loadCatalog } from '../src/data/load.ts'
import { checkedEvidence, quotesHash } from '../src/schema/checks.ts'
import { ROOT } from './helpers.ts'

const catalog = await loadCatalog()

const run = promisify(execFile)
const SWIFT = path.join(ROOT, 'ios/earnrate/earnrate')
const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

// The app's own fetcher (CardData.swift), compiled on its own, asks a local
// server for catalog-version.json and prints what it made of it.
const HARNESS = `import Foundation

let base = URL(string: CommandLine.arguments[1])!
do {
    let latest = try await CardDataFetcher(base: base).latest(etag: nil)
    if case .version(let version, _, let checks) = latest {
        print("version \\(version.version)")
        print("checks \\(checks.map { String(decoding: $0, as: UTF8.self) } ?? "none")")
    }
} catch {
    print("refused \\(error)")
}
`

// What yarn site:build writes once a source check has passed: the shape
// build 49's reader keeps.
const built = versionFile(
  { format: 1, version: '2026.12.05.6' },
  {
    ...catalog,
    checks: {
      version: 1,
      cards: Object.fromEntries(
        catalog.cards.slice(0, 3).map((c) => [
          c.id,
          {
            full: {
              passed: '2099-01-01',
              hash: quotesHash(
                { evidence: checkedEvidence(catalog, c) },
                'full',
              ),
              by: 'automatic' as const,
            },
          },
        ]),
      ),
    },
  },
)

// iPhone 1.3 (build 45, on the App Store) decodes the version file with this
// struct and nothing else; Codable skips keys it doesn't declare.
const APP_1_3 = `import Foundation

struct CatalogVersion: Codable, Equatable {
    let format: Int
    let version: String
}

let data = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
do {
    let version = try JSONDecoder().decode(CatalogVersion.self, from: data)
    print("version \\(version.version)")
} catch {
    print("refused \\(error)")
}
`

const FILES: Record<string, unknown> = {
  built,
  with: {
    format: 1,
    version: '2026.12.05.6',
    checks: { 'amex-platinum': '2026-12-01' },
  },
  without: { format: 1, version: '2026.12.05.6' },
  odd: { format: 1, version: '2026.12.05.6', checks: ['amex-platinum'] },
}

let dir = ''
let server: Server | null = null
let base = ''

beforeAll(async () => {
  if (!swiftc) return
  dir = await mkdtemp(path.join(tmpdir(), 'earnrate-version-file-'))
  await writeFile(path.join(dir, 'main.swift'), HARNESS)
  await mkdir(path.join(dir, 'old'))
  await writeFile(path.join(dir, 'old', 'main.swift'), APP_1_3)
  await writeFile(path.join(dir, 'built.json'), JSON.stringify(built))
  await run(
    'xcrun',
    [
      'swiftc',
      '-swift-version',
      '5',
      '-o',
      path.join(dir, 'decode-1.3'),
      path.join(dir, 'old', 'main.swift'),
    ],
    { timeout: 120_000 },
  )
  await run(
    'xcrun',
    [
      'swiftc',
      '-swift-version',
      '5',
      '-o',
      path.join(dir, 'fetch'),
      path.join(SWIFT, 'CardData.swift'),
      path.join(SWIFT, 'Engine.swift'),
      path.join(dir, 'main.swift'),
    ],
    { timeout: 120_000 },
  )
  server = createServer((req, res) => {
    const name = /^\/(\w+)\/app\/catalog-version\.json$/.exec(
      req.url ?? '',
    )?.[1]
    const body = name === undefined ? undefined : FILES[name]
    res.writeHead(body === undefined ? 404 : 200, {
      'content-type': 'application/json',
    })
    res.end(body === undefined ? '' : JSON.stringify(body))
  })
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
}, 180_000)

afterAll(async () => {
  server?.close()
  if (dir !== '') await rm(dir, { recursive: true, force: true })
})

const fetchVersion = async (name: string) =>
  (await run(path.join(dir, 'fetch'), [`${base}/${name}/`])).stdout.trim()

describe.skipIf(!swiftc)("the app's card data check", () => {
  test('reads a version file with check days, and keeps them', async () => {
    expect(await fetchVersion('with')).toBe(
      'version 2026.12.05.6\nchecks {"amex-platinum":"2026-12-01"}',
    )
  })

  test('reads the version file the site builds from the source check, and keeps its checks', async () => {
    expect(Object.keys(built.checks ?? {})).toHaveLength(3)
    expect(await fetchVersion('built')).toBe(
      `version 2026.12.05.6\nchecks ${JSON.stringify(
        Object.fromEntries(Object.entries(built.checks ?? {}).sort()),
      )}`,
    )
  })

  test('iPhone 1.3 reads that file too, ignoring the checks', async () => {
    const { stdout } = await run(path.join(dir, 'decode-1.3'), [
      path.join(dir, 'built.json'),
    ])
    expect(stdout.trim()).toBe('version 2026.12.05.6')
  })

  test('reads one without them as before', async () => {
    expect(await fetchVersion('without')).toBe(
      'version 2026.12.05.6\nchecks none',
    )
  })

  test('reads one whose checks it can make nothing of, and keeps none', async () => {
    expect(await fetchVersion('odd')).toBe('version 2026.12.05.6\nchecks none')
  })
})
