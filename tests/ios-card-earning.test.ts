import { beforeAll, expect, test } from 'vitest'
import { cardPage, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import type { Catalog } from '../src/schema/catalog.ts'

const today = '2026-12-15'
let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
})

test('a store card page names where it earns and leaves out the rest', () => {
  const page = cardPage({ id: 'tjx-rewards-credit-card', today })
  expect(page.earning).toEqual([
    '5x TJX Rewards points at T.J. Maxx, Marshalls, HomeGoods, Sierra and Homesense',
  ])
  expect(
    cardPage({ id: 'td-bank-nordstrom-visa', today }).earningShort,
  ).toContain('1x on everything else')
})

test('no card page says a card earns 0x or 0%', () => {
  const zero = catalog.cards.flatMap((card) => {
    const page = cardPage({ id: card.id, today })
    return [...page.earning, ...page.earningShort]
      .filter((line) => /(^|\s)0(\.0+)?(x|%)/.test(line))
      .map((line) => `${card.id}: ${line}`)
  })
  expect(zero).toEqual([])
})
