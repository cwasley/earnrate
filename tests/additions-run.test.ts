import { beforeAll, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { compareOffers } from '../src/engine/offers.ts'
import {
  additionsRun,
  simulateAdditions,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'
import { SCORE_TODAY as today } from './golden/score-wallets.ts'
import { EXAMPLE_WALLET } from './helpers.ts'

const TIMEOUT = 120_000

let catalog: Catalog
let wallet: Wallet

beforeAll(async () => {
  catalog = await loadCatalog()
  const example = await loadWallet(EXAMPLE_WALLET)
  wallet = { ...example, cards: example.cards.slice(0, 4) }
}, TIMEOUT)

const filters = {
  kind: 'any',
  noAnnualFee: false,
  business: false,
  includeHeld: false,
} as const

test(
  'offers asked for again with other filters reuse the cards already tried and answer the same',
  () => {
    const lines = typicalSpendLines(catalog)
    const spending = { lines, typical: true }
    const run = additionsRun(catalog, wallet, lines, { start: today })
    const worked = new Set<object>()
    const counting = {
      current: run.current,
      tried: (card: Parameters<typeof run.tried>[0]) => {
        const found = run.tried(card)
        worked.add(found)
        return found
      },
    }
    const ask = (kind: 'any' | 'cash', shared?: typeof run) =>
      compareOffers(
        catalog,
        wallet,
        { ...filters, kind },
        today,
        spending,
        null,
        shared,
      )
    const every = ask('any', counting)
    const tried = worked.size
    const cash = ask('cash', counting)
    expect(worked.size).toBe(tried)
    expect(cash.offers.length).toBeLessThan(every.offers.length)
    expect(cash).toEqual(ask('cash'))
    expect(every).toEqual(ask('any'))
  },
  TIMEOUT,
)

test(
  'with no cards named, only a card with an offer today is tried',
  () => {
    const lines = typicalSpendLines(catalog)
    const run = additionsRun(catalog, wallet, lines, { start: today })
    const tried: string[] = []
    const { offers, membersOnly, withoutOffer } = compareOffers(
      catalog,
      wallet,
      filters,
      today,
      { lines, typical: true },
      null,
      {
        current: run.current,
        tried: (card) => {
          tried.push(card.id)
          return run.tried(card)
        },
      },
    )
    expect(withoutOffer.length).toBeGreaterThan(0)
    expect(tried.toSorted()).toEqual(
      [...offers, ...membersOnly].map((o) => o.cardId).toSorted(),
    )
  },
  TIMEOUT,
)

test(
  'simulated additions are the same with a shared run and without one',
  () => {
    const lines = typicalSpendLines(catalog)
    const run = additionsRun(catalog, wallet, lines, { start: today })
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
