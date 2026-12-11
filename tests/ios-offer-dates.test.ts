import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { GUARDED_BUILDS } from '../scripts/shown-dates.ts'
import { versionFile } from '../src/data/catalog-file.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { checkedEvidence, quotesHash } from '../src/schema/checks.ts'
import {
  cardPage,
  nextCard,
  useCatalog,
  useChecks,
} from '../ios/engine/entry.ts'
import { ROOT } from './helpers.ts'

const VERSION = '2026.12.11'
const FULL = '2026-12-08'
const OFFER = '2026-12-10'

const loaded = await loadCatalog()
const { checks: _, ...unchecked } = loaded

// The bundle as `yarn ios:engine` writes it: the catalog with the source
// check's status file, here every card's full pass on FULL and offers pass
// on OFFER.
const bundled: Catalog = {
  ...unchecked,
  checks: {
    version: 1,
    cards: Object.fromEntries(
      loaded.cards.map((card) => [
        card.id,
        {
          full: {
            passed: FULL,
            hash: quotesHash(
              { evidence: checkedEvidence(loaded, card) },
              'full',
            ),
            by: 'automatic' as const,
          },
          offers: {
            passed: OFFER,
            hash: quotesHash(card, 'offers'),
            by: 'automatic' as const,
          },
        },
      ]),
    ),
  },
}

const live = versionFile({ format: 1, version: VERSION }, bundled).checks ?? {}
const { offers: _offers, ...beforeOffers } = live

const shown = () => ({
  sapphire: cardPage({ id: 'chase-sapphire-preferred', feeWorth: false }).offer
    ?.asOf,
  gold: cardPage({ id: 'amex-gold', feeWorth: false }).offer?.asOf,
  next: nextCard({ all: true }).rows.map((r) => r.asOf),
})

const expectSeen = () => {
  const { sapphire, gold, next } = shown()
  expect(sapphire).toBe("Offer seen on Chase's page Dec 10, 2026.")
  expect(gold).toBe("Offer seen on American Express' page Dec 10, 2026.")
  expect(next.length).toBeGreaterThan(0)
  for (const line of next) {
    const day = /^Offer (?:seen|as of) Dec (\d+), 2026/.exec(line)?.[1]
    expect(Number(day), line).toBeGreaterThanOrEqual(8)
  }
}

describe("the app's offer dates on its own card data", () => {
  test("before any visit to earnrate.dev, offers show the bundle's seen days", () => {
    useCatalog(bundled, VERSION)
    useChecks('{}')
    expectSeen()
  })

  test("with checks saved from a version file that had no offer days, offers still show the bundle's", () => {
    useCatalog(bundled, VERSION)
    useChecks(JSON.stringify(beforeOffers))
    expectSeen()
  })

  test("with the live version file's checks, offers show its days", () => {
    useCatalog(bundled, VERSION)
    useChecks(JSON.stringify(live))
    expectSeen()
  })

  test('downloaded card data, which carries no checks, takes its offer days from the version file', () => {
    useCatalog(unchecked, VERSION)
    useChecks(JSON.stringify(live))
    expectSeen()
  })
})

describe('the bundled card data carries the source checks', () => {
  test('the engine build fetches the checks, runs the stale-date guard and refuses to bundle none', async () => {
    const script = await readFile(
      path.join(ROOT, 'scripts', 'build-ios-engine.ts'),
      'utf8',
    )
    const fetches = script.indexOf("'fetch-checks.ts'")
    expect(fetches).toBeGreaterThan(-1)
    expect(fetches).toBeLessThan(script.indexOf('await loadCatalog()'))
    expect(script).toMatch(/catalog\.checks === undefined/)
    expect(GUARDED_BUILDS.has('ios:engine')).toBe(true)
  })
})
