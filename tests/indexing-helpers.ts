import { loadCatalog } from '../src/data/load.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  type Exploration,
} from '../src/engine/explore.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Merchant } from '../src/schema/merchant.ts'
import { storeIndexing, type StoreFacts } from '../scripts/pages/indexing.ts'
import { TODAY } from './golden/fixtures.ts'

export const catalog = await loadCatalog()
const options = { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} }
export const top = (r: Exploration) => r.ranked.slice(0, 10)

export const explore = (
  c: Catalog,
  merchant: string | null,
  category: string | null,
) =>
  exploreCards(
    c,
    { merchant, category, amount: null, channel: null, date: TODAY },
    options,
  )

export const merchants = (c: Catalog) => {
  const byId = new Map<string, Merchant>()
  for (const m of [...c.merchants.seed, ...c.merchants.overrides])
    byId.set(m.id, m)
  return [...byId.values()].filter((m) => m.kind !== 'booking')
}

export function decide(c: Catalog) {
  const pageOf = (id: string) =>
    c.categories.find((x) => x.id === id)?.page ?? id
  const categories = new Map<string, Exploration>()
  const facts: StoreFacts[] = merchants(c).map((m) => {
    const id = pageOf(m.category)
    let category = categories.get(id)
    if (!category) {
      category = explore(c, null, id)
      categories.set(id, category)
    }
    return { merchant: m, store: explore(c, m.name, null), category }
  })
  return storeIndexing(c, facts, top)
}

export const withMerchant = (
  id: string,
  change: Partial<Merchant>,
): Catalog => ({
  ...catalog,
  merchants: {
    seed: catalog.merchants.seed.map((m) =>
      m.id === id ? { ...m, ...change } : m,
    ),
    overrides: catalog.merchants.overrides.map((m) =>
      m.id === id ? { ...m, ...change } : m,
    ),
  },
})
