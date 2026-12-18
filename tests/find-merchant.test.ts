import { beforeEach, describe, expect, it } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  findMerchant,
  merchantFamily,
  resolveMerchantById,
} from '../src/merchants/resolve.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Merchant } from '../src/schema/merchant.ts'

let catalog: Catalog
beforeEach(async () => {
  catalog = await loadCatalog()
})

const seedAt = (i: number): Merchant => {
  const m = catalog.merchants.seed[i]
  if (!m) throw new Error(`no seed merchant ${String(i)}`)
  return m
}

const linear = (c: Catalog, id: string) =>
  c.merchants.overrides.find((m) => m.id === id) ??
  c.merchants.seed.find((m) => m.id === id)

const merchant = (id: string, name: string): Merchant => ({
  ...structuredClone(seedAt(0)),
  id,
  name,
  aliases: [],
  domains: [],
})

describe('findMerchant', () => {
  it('finds what a scan of overrides, then seed, finds', () => {
    const ids = [
      ...catalog.merchants.overrides.map((m) => m.id),
      ...catalog.merchants.seed.map((m) => m.id),
      'no-such-merchant',
    ]
    for (const id of ids)
      expect(findMerchant(catalog, id)).toBe(linear(catalog, id))
  })

  it('sees merchants added to a list after it was searched', () => {
    expect(findMerchant(catalog, 'test-added')).toBeUndefined()
    catalog.merchants.seed.push(merchant('test-added', 'Added'))
    expect(findMerchant(catalog, 'test-added')?.name).toBe('Added')
    expect(resolveMerchantById(catalog, 'test-added', null)?.source).toBe(
      'seed',
    )
  })

  it('takes an override added after the seed entry was found', () => {
    const id = seedAt(0).id
    expect(findMerchant(catalog, id)).toBe(catalog.merchants.seed[0])
    catalog.merchants.overrides.unshift(merchant(id, 'Overridden'))
    expect(findMerchant(catalog, id)?.name).toBe('Overridden')
    expect(resolveMerchantById(catalog, id, null)?.source).toBe('override')
  })

  it('follows entries that moved or were replaced', () => {
    const seed = catalog.merchants.seed
    const [first, second] = [seedAt(0), seedAt(1)]
    expect(findMerchant(catalog, second.id)).toBe(second)
    seed.reverse()
    expect(findMerchant(catalog, first.id)).toBe(first)
    expect(findMerchant(catalog, second.id)).toBe(second)
    const replacement = merchant(second.id, 'Replaced')
    seed[seed.indexOf(second)] = replacement
    expect(findMerchant(catalog, second.id)).toBe(replacement)
  })

  it('takes an override put in place of another after a search', () => {
    const overrides = catalog.merchants.overrides
    const seeded = catalog.merchants.seed.find(
      (m) => !overrides.some((o) => o.id === m.id),
    )
    if (!seeded) throw new Error('no seed merchant without an override')
    expect(findMerchant(catalog, seeded.id)).toBe(seeded)
    overrides[0] = merchant(seeded.id, 'Overridden')
    expect(findMerchant(catalog, seeded.id)?.name).toBe('Overridden')
    expect(resolveMerchantById(catalog, seeded.id, null)?.source).toBe(
      'override',
    )
  })

  it("doesn't keep a removed merchant", () => {
    const gone = seedAt(5)
    expect(findMerchant(catalog, gone.id)).toBe(gone)
    catalog.merchants.seed.splice(5, 1)
    expect(findMerchant(catalog, gone.id)).toBe(linear(catalog, gone.id))
  })

  it("names a brand's parent from a list given a new array", () => {
    const parent = seedAt(0).id
    catalog.merchants.seed = [
      ...catalog.merchants.seed,
      { ...merchant('test-brand', 'Brand'), brand_of: parent },
    ]
    expect(merchantFamily(catalog, 'test-brand')).toEqual([
      'test-brand',
      parent,
    ])
  })
})
