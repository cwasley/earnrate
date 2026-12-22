import { expect, test, vi } from 'vitest'
import type * as Recommend from '../src/engine/recommend.ts'
import type { Purchase } from '../src/engine/types.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'

type Case = { catalog: Catalog; wallet: Wallet; purchase: Purchase }

const seen = vi.hoisted(() => ({
  cases: new Map<unknown, Map<string, unknown>>(),
  on: true,
}))

// Runs the golden cases as they are and keeps each catalog, wallet and
// purchase they rank, for the test below to ask the app about.
vi.mock('../src/engine/recommend.ts', async (original) => {
  const real = await original<typeof Recommend>()
  return {
    ...real,
    recommend: (...args: Parameters<typeof Recommend.recommend>) => {
      const [catalog, wallet, purchase] = args
      if (seen.on) {
        const own = seen.cases.get(catalog) ?? new Map<string, unknown>()
        seen.cases.set(catalog, own)
        const key = JSON.stringify([wallet, purchase])
        if (!own.has(key)) own.set(key, { catalog, wallet, purchase })
      }
      return real.recommend(...args)
    },
  }
})

await import('./golden/golden.test.ts')
const { answer, useCatalog } = await import('../ios/engine/entry.ts')
const { dealsFor } = await import('./golden/deals-fixtures.ts')

test('every golden case gets the same answer with deals saved at its store', () => {
  seen.on = false
  let cases = 0
  let shown = 0
  let led = 0
  for (const [catalog, own] of seen.cases) {
    useCatalog(catalog as Catalog)
    for (const { wallet, purchase } of own.values() as Iterable<Case>) {
      const request = {
        query: purchase.merchant,
        amount: purchase.amount ?? 0,
        channel: purchase.channel,
        country: purchase.country,
        payment: purchase.payment ?? null,
        today: purchase.date,
        wallet,
      }
      const without = answer(request)
      const { deals, ...rest } = answer({
        ...request,
        deals: dealsFor(
          catalog as Catalog,
          wallet,
          purchase.merchant,
          purchase.date,
        ),
      })
      expect(rest).toEqual(without)
      cases++
      if (deals) shown++
      if (deals?.lead) led++
    }
  }
  expect(cases).toBeGreaterThan(300)
  expect(shown).toBeGreaterThan(100)
  expect(led).toBeGreaterThan(20)
}, 120_000)
