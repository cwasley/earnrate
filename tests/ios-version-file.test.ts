import { execFile, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { createContext, runInContext } from 'node:vm'
import { transform } from 'esbuild'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { versionFile } from '../src/data/catalog-file.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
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
const harness = (news: boolean, switches = false) => `import Foundation

let base = URL(string: CommandLine.arguments[1])!
do {
    let latest = try await CardDataFetcher(base: base).latest(etag: nil)
    if case .version(let version, _, let checks${news ? ', let news' : ''}${switches ? ', let off' : ''}) = latest {
        print("version \\(version.version)")
        print("checks \\(checks.map { String(decoding: $0, as: UTF8.self) } ?? "none")")${
          news
            ? `
        print("news \\(news.map { String(decoding: $0, as: UTF8.self) } ?? "none")")`
            : ''
        }
        ${switches ? 'if !off.isEmpty { print("off " + off.joined(separator: ",")) }' : ''}
    }
} catch {
    print("refused \\(error)")
}
`
const HARNESS = harness(true, true)
// Builds before 1.5.2 had no news in their fetcher's answer.
const SHIPPED_HARNESS = harness(false)

// What yarn site:build writes once a source check has passed: the shape
// build 49's reader keeps.
const CHECKED_CARDS = [
  'alliant-cashback-visa-signature',
  'amex-blue-business-cash',
  'amex-blue-business-plus',
]
const checked: Catalog = {
  ...catalog,
  checks: {
    version: 1,
    cards: Object.fromEntries(
      catalog.cards
        .filter((c) => CHECKED_CARDS.includes(c.id))
        .map((c) => [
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
            offers: {
              passed: '2099-01-02',
              hash: quotesHash(c, 'offers'),
              by: 'automatic' as const,
            },
          },
        ]),
    ),
  },
}
const built = versionFile({ format: 1, version: '2026.12.05.6' }, checked)
// The same with an announcement (site/app-news.yaml) beside the checks.
const withNews = versionFile({ format: 1, version: '2026.12.05.6' }, checked, [
  {
    id: '2026-12-20-new-card',
    title: 'A new card worth a look',
    body: 'The best card for groceries changed this week.',
    starts: '2026-12-20',
    ends: '2027-01-05',
    card: catalog.cards[0]?.id ?? '',
    for: { lacks: [catalog.cards[0]?.id ?? ''] },
  },
])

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
  news: withNews,
  off: { ...withNews, off: ['watchHere', 'future'] },
  malformedOff: { ...withNews, off: ['watchHere', 1] },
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
  await writeFile(path.join(dir, 'news.json'), JSON.stringify(withNews))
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

const fetchVersion = async (name: string, fetcher = 'fetch') =>
  (await run(path.join(dir, fetcher), [`${base}/${name}/`])).stdout.trim()

const sortedValue = (v: unknown): unknown =>
  typeof v === 'object' && v !== null ? sorted(v) : v
const sorted = (o: object): object =>
  Array.isArray(o)
    ? o.map(sortedValue)
    : Object.fromEntries(
        Object.entries(o)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([k, v]) => [k, sortedValue(v)]),
      )
const shippedRead = () =>
  `version 2026.12.05.6\nchecks ${JSON.stringify(sorted(built.checks ?? {}))}`
const builtRead = (news = 'none') => `${shippedRead()}\nnews ${news}`

describe.skipIf(!swiftc)("the app's card data check", () => {
  test('reads a version file with check days, and keeps them', async () => {
    expect(await fetchVersion('with')).toBe(
      'version 2026.12.05.6\nchecks {"amex-platinum":"2026-12-01"}\nnews none',
    )
  })

  test('reads the version file the site builds from the source check, and keeps its checks and offer days as sent', async () => {
    const offers = built.checks?.offers
    expect(Object.keys(built.checks ?? {})).toHaveLength(4)
    expect(typeof offers === 'object' ? offers.version : null).toBe(
      '2026.12.05.6',
    )
    expect(
      Object.keys(typeof offers === 'object' ? offers.days : {}),
    ).toHaveLength(2)
    expect(await fetchVersion('built')).toBe(builtRead())
  })

  test('reads one with news beside the checks, keeping the checks as sent and the news apart', async () => {
    expect(Object.keys(withNews)).toEqual([
      'format',
      'version',
      'checks',
      'news',
    ])
    expect(await fetchVersion('news')).toBe(
      builtRead(JSON.stringify(sorted(withNews.news ?? []))),
    )
  })

  test('reads a list of strings and treats an unreadable list as all on', async () => {
    const expected = builtRead(JSON.stringify(sorted(withNews.news ?? [])))
    expect(await fetchVersion('off')).toBe(expected + '\noff watchHere,future')
    expect(await fetchVersion('malformedOff')).toBe(expected)
  })

  test('iPhone 1.3 reads one with news too', async () => {
    const { stdout } = await run(path.join(dir, 'decode-1.3'), [
      path.join(dir, 'news.json'),
    ])
    expect(stdout.trim()).toBe('version 2026.12.05.6')
  })

  test('iPhone 1.3 reads that file too, ignoring the checks and offer days', async () => {
    const { stdout } = await run(path.join(dir, 'decode-1.3'), [
      path.join(dir, 'built.json'),
    ])
    expect(stdout.trim()).toBe('version 2026.12.05.6')
  })

  test('reads one without them as before', async () => {
    expect(await fetchVersion('without')).toBe(
      'version 2026.12.05.6\nchecks none\nnews none',
    )
  })

  test('reads one whose checks it can make nothing of, and keeps none', async () => {
    expect(await fetchVersion('odd')).toBe(
      'version 2026.12.05.6\nchecks none\nnews none',
    )
  })
})

// useChecks as builds 49 (1.4) through 1.5.1 shipped it: the offer days
// under `checks.offers` aren't a string, so those engines drop them and keep
// every card's day as before.
const BEFORE_NEWS = ['fba6000e', '0e8af311', '35433ff5']
const SHIPPED = [...BEFORE_NEWS, 'f7da57ba', 'e342c93d', '112710d8']
const shipped = SHIPPED.every(
  (c) =>
    spawnSync('git', ['cat-file', '-e', `${c}:ios/engine/entry.ts`], {
      cwd: ROOT,
    }).status === 0,
)

// CI's shallow checkout lacks those commits; say so rather than pass quietly.
if (!shipped) {
  console.warn(
    `Skipped "engines already shipped": commits ${SHIPPED.join(', ')} aren't in this checkout (a shallow clone). It runs in a full clone.`,
  )
  test.skip("engines already shipped: skipped, the shipped commits aren't in this checkout", () => {})
}

describe.skipIf(!shipped)('engines already shipped', () => {
  test.each(BEFORE_NEWS)(
    "%s's useChecks drops the offer days",
    async (commit) => {
      const source = (
        await run('git', ['show', `${commit}:ios/engine/entry.ts`], {
          cwd: ROOT,
          maxBuffer: 64 * 1024 * 1024,
        })
      ).stdout
      const fn = /^export function useChecks[\s\S]*?^}$/m.exec(source)?.[0]
      expect(fn).toBeDefined()
      const { code } = await transform(
        `let pageChecks = {}\n${(fn ?? '').replace(/^export /, '')}\nglobalThis.result = [useChecks(input), pageChecks]`,
        { loader: 'ts' },
      )
      const context = createContext({ input: JSON.stringify(built.checks) })
      runInContext(code, context)
      const [count, kept] = context.result as [number, Record<string, string>]
      expect(count).toBe(3)
      expect(kept).toEqual(
        Object.fromEntries(
          catalog.cards
            .filter((c) => CHECKED_CARDS.includes(c.id))
            .map((c) => [c.id, '2099-01-01']),
        ),
      )
    },
  )
})

const shippedFile = async (commit: string, file: string) =>
  (
    await run('git', ['show', `${commit}:ios/earnrate/earnrate/${file}`], {
      cwd: ROOT,
      maxBuffer: 64 * 1024 * 1024,
    })
  ).stdout

// CardData.swift and Engine.swift as those builds shipped them, each distinct
// pair compiled once with the fetcher harness.
const shippedFetcher = new Map<string, string>()

describe.skipIf(!shipped || !swiftc)('apps already shipped', () => {
  beforeAll(async () => {
    const byPair = new Map<string, string>()
    for (const commit of SHIPPED) {
      const files = await Promise.all(
        ['CardData.swift', 'Engine.swift'].map((f) => shippedFile(commit, f)),
      )
      const main = BEFORE_NEWS.includes(commit)
        ? SHIPPED_HARNESS
        : harness(true)
      const pair = [...files, main].join('\u0000')
      const done = byPair.get(pair)
      if (done !== undefined) {
        shippedFetcher.set(commit, done)
        continue
      }
      const src = path.join(dir, commit)
      await mkdir(src)
      await writeFile(path.join(src, 'CardData.swift'), files[0] ?? '')
      await writeFile(path.join(src, 'Engine.swift'), files[1] ?? '')
      await writeFile(path.join(src, 'main.swift'), main)
      const name = `fetch-${commit}`
      await run(
        'xcrun',
        [
          'swiftc',
          '-swift-version',
          '5',
          '-o',
          path.join(dir, name),
          ...['CardData.swift', 'Engine.swift', 'main.swift'].map((f) =>
            path.join(src, f),
          ),
        ],
        { timeout: 120_000 },
      )
      byPair.set(pair, name)
      shippedFetcher.set(commit, name)
    }
  }, 360_000)

  test.each(BEFORE_NEWS)(
    "%s's CardData.swift reads a version file with news as it reads one without",
    async (commit) => {
      expect(await fetchVersion('news', shippedFetcher.get(commit) ?? '')).toBe(
        shippedRead(),
      )
    },
  )

  test.each(SHIPPED)(
    "%s's CardData.swift ignores the off list",
    async (commit) => {
      const fetcher = shippedFetcher.get(commit) ?? ''
      const expected = BEFORE_NEWS.includes(commit)
        ? shippedRead()
        : builtRead(JSON.stringify(sorted(withNews.news ?? [])))
      expect(await fetchVersion('off', fetcher)).toBe(expected)
    },
  )
})
