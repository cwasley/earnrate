import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { build } from 'esbuild'
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import {
  answer,
  shoppingTable,
  suggest,
  useCatalog,
  walletCopy,
  watch,
  widgets,
} from '../ios/engine/entry.ts'
import { AppOffSchema } from '../src/data/catalog-file.ts'
import { loadCatalog } from '../src/data/load.ts'
import { CHASE, deal, saved, TODAY, WALLET } from './golden/deals-fixtures.ts'
import { ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const run = promisify(execFile)
const APP = path.join(ROOT, 'ios/earnrate/earnrate')
const SHARED = path.join(ROOT, 'ios/earnrate/DealsShared')
const swift = (name: string) => readFileSync(path.join(APP, name), 'utf8')
const swiftFiles = readdirSync(APP).filter((f) => f.endsWith('.swift'))
const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const CHECKS = readFileSync(
  path.join(ROOT, 'tests/fixtures/deals/store-checks.swift'),
  'utf8',
)

describe.skipIf(!swiftc)('the deals file and the inbox', () => {
  test('through a kill, a lock, damage, a newer file, edits and wallet changes', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-deals-store-'))
    try {
      await writeFile(path.join(dir, 'main.swift'), CHECKS)
      await writeFile(
        path.join(dir, 'catalog.json'),
        JSON.stringify({ version: '1', catalog }),
      )
      await Promise.all([
        build({
          entryPoints: [path.join(ROOT, 'ios/engine/entry.ts')],
          bundle: true,
          format: 'iife',
          platform: 'neutral',
          target: 'es2022',
          outfile: path.join(dir, 'engine.js'),
          logLevel: 'warning',
        }),
        run(
          'xcrun',
          [
            'swiftc',
            '-swift-version',
            '5',
            '-D',
            'DEBUG',
            '-o',
            path.join(dir, 'checks'),
            ...readdirSync(SHARED)
              .filter((f) => f.endsWith('.swift'))
              .map((f) => path.join(SHARED, f)),
            path.join(APP, 'DealsStore.swift'),
            path.join(APP, 'PreviewFeatures.swift'),
            path.join(APP, 'Models.swift'),
            path.join(APP, 'WhoPaysModels.swift'),
            path.join(ROOT, 'ios/earnrate/Shared/CardDrawing.swift'),
            path.join(dir, 'main.swift'),
          ],
          { timeout: 180_000 },
        ),
      ])
      // A check that fails says which on its way out.
      const { stdout } = await run(path.join(dir, 'checks'), [dir], {
        timeout: 60_000,
      }).catch((stopped: unknown) => stopped as { stdout: string })
      expect(stdout.trim().split('\n').at(-1)).toBe('passed')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 240_000)
})

test('the deals file is fully protected, out of backups and written whole', () => {
  const store = swift('DealsStore.swift')
  expect(store).toContain('[.protectionKey: FileProtectionType.complete]')
  expect(store).toContain('.fileProtection == .complete')
  expect(store).toContain('isExcludedFromBackup = true')
  expect(store).toContain('.applicationSupportDirectory')
  expect(store).toMatch(/rename\(temporary\.path, url\.path\)/)
  expect(store).not.toMatch(/UserDefaults|suiteName|NSUbiquitous|print\(|Log/)
  expect(swiftFiles.filter((f) => swift(f).includes('deals.json'))).toEqual([
    'DealsStore.swift',
  ])
})

describe('deals stay out of', () => {
  const DEALS = saved({ [CHASE]: [deal('Harbor Drug', '10% back')] })
  const request = { wallet: WALLET, today: TODAY }

  afterEach(() => vi.useRealTimers())

  test("the wallet's copy, the Watch, the widgets and the Lock Screen, even when sent", () => {
    vi.useFakeTimers({ now: Date.parse(`${TODAY}T18:00:00Z`) })
    for (const make of [walletCopy, watch, widgets, shoppingTable]) {
      const plain = make(request)
      const sent = make({ ...request, deals: DEALS } as never)
      expect(sent).toEqual(plain)
      expect(JSON.stringify(sent)).not.toMatch(/"deals?"|Harbor Drug/)
    }
    expect(
      readFileSync(path.join(ROOT, 'ios/engine/entry.ts'), 'utf8'),
    ).toMatch(/WALLET_COPY_FORMAT = 1\b/)
  })

  test('every engine call but the ones that show or change them', () => {
    const model = swift('AppModel.swift')
    const calls = [
      ...model.matchAll(/(?:addDeals\(to: &fields\)|\["deals"\] = )/g),
    ]
    const inside = calls.map(
      ({ index }) =>
        [...model.slice(0, index).matchAll(/func (\w+)/g)].at(-1)?.[1],
    )
    expect(inside.sort()).toEqual([
      'addDeals',
      'answer',
      'dealsAtStore',
      'dealsScreen',
      'suggest',
    ])
    expect(model).toContain('if scope != .every { addDeals(to: &fields) }')
    for (const f of swiftFiles.filter(
      (f) => !['AppModel.swift', 'DealsStore.swift'].includes(f),
    ))
      expect(swift(f)).not.toMatch(/\["deals"\] =|deals\.sent\(/)
  })

  test("Every card's answer", () => {
    const every = { ...request, query: 'Harbor Drug', scope: 'every' as const }
    expect(answer({ ...every, deals: DEALS })).toEqual(answer(every))
    expect(
      answer({ ...every, scope: 'yours', deals: DEALS }).deals?.rows,
    ).toHaveLength(1)
  })
})

test("a deal's store is offered in the search box, never to Siri or Shortcuts", () => {
  expect(swift('AppModel.swift')).toMatch(
    /func suggest\(_ query: String, deals: Bool = false\)[^}]*if deals \{ addDeals\(to: &fields\) \}/,
  )
  expect(swift('StoreTab.swift')).toContain('model.suggest(query, deals: true)')
  expect(swift('Intents.swift')).toContain('.suggest(asked)')
})

test("a deal's store tapped in the search box isn't kept in recent searches", () => {
  const { suggestions } = suggest({
    query: 'harbor dr',
    deals: saved({ [CHASE]: [deal('Harbor Drug', '10% back')] }),
    today: TODAY,
  })
  const ofDeals = suggestions.filter((s) => s.deal)
  expect(ofDeals.map((s) => s.text)).toEqual(['Harbor Drug'])
  expect(swift('StoreTab.swift')).toMatch(
    /if typed \|\| !suggestions\.contains\(where: \{ \$0\.deal == true && \$0\.query == trimmed \}\) \{ model\.remember\(trimmed\) \}/,
  )
})

test('a replaced wallet deletes its deals, and every change settles them', () => {
  const model = swift('AppModel.swift')
  expect(model).toMatch(/replaced: \{[^}]*try deals\.reset\(\)/)
  expect(model).toContain('if walletLoaded { Task { await settleDeals() } }')
})

test('one file holds every bank address and way to open one', () => {
  const holds = swiftFiles.filter((f) =>
    /https:[^"]*(?:chase|usbank|americanexpress)\.com|SFSafariView|x-safari/.test(
      swift(f),
    ),
  )
  expect(holds).toEqual(['BankPages.swift'])
  const pages = swift('BankPages.swift')
  expect(pages).toContain(
    'case .chase: ("https://secure.chase.com/web/auth/nav?navKey=reviewMerchantOffers&treatment=chase#/logon/logon/chaseOnline", .safari)',
  )
  expect(pages).toContain(
    'case .usbank: ("https://onlinebanking.usbank.com/digital/servicing/dominjection/cashback-deals", .link)',
  )
  expect(pages).not.toMatch(/amex/i)
})

test('earnrate.dev can switch off each part of Deals', () => {
  const keys = ['deals', 'dealsChase', 'dealsUSBank', 'dealsAmex']
  expect(AppOffSchema.parse(keys)).toEqual(keys)
  // With every bank off, Siri says Deals is off, never that there are none.
  expect(swift('AppModel.swift')).toMatch(
    /func dealsAtStore\([^{]*\{\s*guard PreviewFeatures\.on\(\.deals\), !DealsBank\.allOn\.isEmpty else \{ throw DealsFailure\.off \}/,
  )
})

test('the made-up deals are only in Debug builds', () => {
  expect(swift('DealsFixtures.swift')).toMatch(/^#if DEBUG\n[\s\S]*#endif\n$/)
  const released = swift('AppModel.swift').replaceAll(
    /#if DEBUG\n[\s\S]*?#(?:else|endif)/g,
    '',
  )
  expect(released).not.toContain('DealsFixture')
})
