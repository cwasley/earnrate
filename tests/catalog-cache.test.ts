import { expect, inject, test } from 'vitest'
import { DATA_DIR, loadCatalog } from '../src/data/load.ts'

test("the run's shared catalog equals a fresh parse of data/", async () => {
  expect(inject('catalog')).toBeDefined()
  const fresh = await loadCatalog(DATA_DIR.replace(/[/\\]$/, ''))
  expect(await loadCatalog()).toStrictEqual(fresh)
})

test('each load is its own copy', async () => {
  const first = await loadCatalog()
  const card = first.cards[0]
  if (!card) throw new Error('no cards')
  const name = card.name
  card.name = 'Changed'
  first.merchants.seed.length = 0
  const second = await loadCatalog()
  expect(second).not.toBe(first)
  expect(second.cards[0]?.name).toBe(name)
  expect(second.merchants.seed.length).toBeGreaterThan(0)
})
