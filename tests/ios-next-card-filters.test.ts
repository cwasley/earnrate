import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  nextCard,
  useCatalog,
  type NextCard,
  type NextFilters,
} from '../ios/engine/entry.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { compareOffers } from '../src/engine/offers.ts'
import {
  additionsRun,
  simulateAdditions,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { SCORE_TODAY } from './golden/score-wallets.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'
import { swiftc } from './ios-watch-swift.ts'

const today = SCORE_TODAY
const TIMEOUT = 120_000

let catalog: Catalog
let wallet: Wallet

beforeAll(async () => {
  catalog = await loadCatalog()
  const example = await loadWallet(EXAMPLE_WALLET)
  wallet = { ...example, cards: example.cards.slice(0, 4) }
}, TIMEOUT)

const FILTERS: NextFilters[] = [
  { kind: 'cash', noAnnualFee: false, business: false },
  { kind: 'any', noAnnualFee: false, business: false },
  { kind: 'points', noAnnualFee: true, business: false },
  { kind: 'any', noAnnualFee: false, business: true },
]

// useCatalog with a new catalog object starts with nothing worked out.
const alone = (ask: Parameters<typeof nextCard>[0]): NextCard => {
  useCatalog({ ...catalog })
  return nextCard({ ...ask, today })
}

test(
  'Next card gives each filter the answer it gives alone, whatever was asked before',
  () => {
    const expected = FILTERS.map((filters) => alone({ wallet, filters }))
    useCatalog({ ...catalog })
    expect(
      FILTERS.map((filters) => nextCard({ wallet, filters, today })),
    ).toEqual(expected)
    expect(expected[0]?.rows).not.toEqual(expected[1]?.rows)
  },
  TIMEOUT,
)

test(
  'Next card never answers one wallet, spending, issuer list or day from another',
  () => {
    const fewer = { ...wallet, cards: wallet.cards.slice(1) }
    const skipping = { ...wallet, skipped_issuers: ['chase'] }
    const asks = [
      { wallet },
      { wallet: fewer },
      { wallet: skipping },
      { wallet, spending: { Dining: 2000 } },
      { wallet, today: '2027-02-01' },
      { wallet },
    ]
    const expected = asks.map((ask) => {
      useCatalog({ ...catalog })
      return nextCard({ today, ...ask })
    })
    useCatalog({ ...catalog })
    expect(asks.map((ask) => nextCard({ today, ...ask }))).toEqual(expected)
    expect(new Set(expected.map((n) => JSON.stringify(n))).size).toBe(5)
  },
  TIMEOUT,
)

test(
  'a card already tried is not worked out again for another filter',
  () => {
    const lines = typicalSpendLines(catalog)
    const run = additionsRun(catalog, wallet, lines, { start: today })
    let asked = 0
    const worked = new Set<object>()
    const counting = {
      current: run.current,
      tried: (card: Parameters<typeof run.tried>[0]) => {
        asked++
        const found = run.tried(card)
        worked.add(found)
        return found
      },
    }
    const filters = {
      kind: 'any',
      noAnnualFee: false,
      business: false,
      includeHeld: false,
    } as const
    const spending = { lines, typical: true }
    const every = compareOffers(
      catalog,
      wallet,
      filters,
      today,
      spending,
      null,
      counting,
    )
    const first = asked
    expect(worked.size).toBe(first)
    const cash = compareOffers(
      catalog,
      wallet,
      { ...filters, kind: 'cash' },
      today,
      spending,
      null,
      counting,
    )
    expect(asked).toBeGreaterThan(first)
    expect(worked.size).toBe(first)
    expect(cash.offers.length).toBeLessThan(every.offers.length)
    const options = {
      filters: { ...filters, issuer: null, includeClosed: true },
      memberships: wallet.memberships,
      valuations: wallet.valuations,
      start: today,
    }
    expect(
      simulateAdditions(catalog, wallet, lines, options, undefined, run),
    ).toEqual(simulateAdditions(catalog, wallet, lines, options))
  },
  TIMEOUT,
)

test(
  'the tab shows three offers and counts the rest of each filter, whatever is left of it',
  () => {
    const asks: Parameters<typeof nextCard>[0][] = [
      ...FILTERS.flatMap((filters) => [{ filters }, { wallet, filters }]),
      { wallet: { ...wallet, cards: wallet.cards.slice(0, 1) } },
    ]
    for (const ask of asks) {
      const n = nextCard({ ...ask, today })
      expect(n.shown).toBe(Math.min(3, n.rows.length))
      expect(n.moreLabel).toBe(
        n.rows.length > 3 ? `Show ${String(n.rows.length - 3)} more` : null,
      )
      expect(n.rows.map((r) => r.rank)).toEqual(n.rows.map((_, i) => i + 1))
    }
  },
  TIMEOUT,
)

test(
  'with one offer or none ahead the tab still has its tools, and nothing more to show',
  () => {
    const only = (ids: string[]) => ({
      ...catalog,
      cards: catalog.cards.filter((c) => ids.includes(c.id)),
    })
    try {
      useCatalog(only(['chase-sapphire-preferred']))
      const one = nextCard({ today })
      expect([one.rows.length, one.shown, one.moreLabel]).toEqual([1, 1, null])
      const none = nextCard({
        today,
        filters: { kind: 'cash', noAnnualFee: false, business: false },
      })
      expect([none.rows.length, none.shown, none.moreLabel]).toEqual([
        0,
        0,
        null,
      ])
      expect(none.noMatch?.title).toBeTruthy()
      expect(none.tools).toEqual(one.tools)
    } finally {
      useCatalog({ ...catalog })
    }
  },
  TIMEOUT,
)

test.each(['NextCardTab', 'BigPurchaseView', 'BestSetupsView'])(
  '%s never says Loaded over an error',
  async (view) => {
    const swift = await readFile(
      path.join(ROOT, `ios/earnrate/earnrate/${view}.swift`),
      'utf8',
    )
    expect(swift).toMatch(
      /\.speaksWait\(waiting, done: failure == nil \? .+ : nil\)\n/,
    )
  },
)

describe.skipIf(!swiftc)('a slow answer on screen', () => {
  test('shows only a real wait and drops an answer for something since left', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-slow-answer-'))
    try {
      const harness = path.join(dir, 'main.swift')
      const executable = path.join(dir, 'slow-answer')
      await writeFile(harness, HARNESS)
      const run = promisify(execFile)
      await run('xcrun', [
        'swiftc',
        path.join(ROOT, 'ios/earnrate/earnrate/SlowAnswer.swift'),
        harness,
        '-o',
        executable,
      ])
      expect((await run(executable)).stdout.trim().split('\n')).toEqual([
        'quick: a, waited false',
        'slow: b, waited true, waiting false',
        'left: c, waiting false',
        'left for a ready one: e, waited false, waiting false',
        'failed, waiting false',
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 120_000)
})

const HARNESS = `import SwiftUI

struct Refused: Error {}

@MainActor final class Screen {
    var waited = false
    var waiting = false { didSet { if waiting { waited = true } } }
    var shown = "none"

    func ask(_ answer: String, after wait: Double, fails: Bool = false) async {
        await slowAnswer(Binding(get: { self.waiting }, set: { self.waiting = $0 })) {
            // Like the engine, a run that's been left still finishes.
            await Task.detached { try? await Task.sleep(for: .seconds(wait)) }.value
            if fails { throw Refused() }
            return answer
        } landed: {
            switch $0 {
            case .success(let answer): self.shown = answer
            case .failure: self.shown = "failed"
            }
        }
    }
}

let quick = Screen()
await quick.ask("a", after: 0)
try await Task.sleep(for: .seconds(0.5))
print("quick: \\(quick.shown), waited \\(quick.waited)")

let slow = Screen()
await slow.ask("b", after: 1)
print("slow: \\(slow.shown), waited \\(slow.waited), waiting \\(slow.waiting)")

let left = Screen()
let first = Task { await left.ask("late", after: 2) }
try await Task.sleep(for: .seconds(0.5))
first.cancel()
await left.ask("c", after: 0.5)
await first.value
print("left: \\(left.shown), waiting \\(left.waiting)")

let ready = Screen()
let unready = Task { await ready.ask("late", after: 1) }
try await Task.sleep(for: .seconds(0.05))
unready.cancel()
ready.shown = "e"
ready.waiting = false
ready.waited = false
await unready.value
print("left for a ready one: \\(ready.shown), waited \\(ready.waited), waiting \\(ready.waiting)")

let failing = Screen()
await failing.ask("d", after: 0.5, fails: true)
print("\\(failing.shown), waiting \\(failing.waiting)")
`
