import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { exploreCards, ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'

const catalog = await loadCatalog()

test.each([
  'shore excursion',
  'Shore excursions',
  'excursion',
  'cruise excursions',
])('"%s" is a shore excursion', (query) => {
  expect(resolvePlace(catalog, query, null).category).toBe('cruise_excursion')
})

test("an excursion earns each card's everyday rate, abroad after its foreign fee", () => {
  const rank = (category: string, country: string) =>
    exploreCards(
      catalog,
      {
        merchant: null,
        category,
        amount: null,
        channel: null,
        date: '2026-12-17',
        country,
        payment: null,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
  for (const country of ['US', 'MX']) {
    const excursion = rank('cruise_excursion', country)
    const everyday = rank('other', country)
    expect(
      excursion.ranked.slice(0, 5).map((r) => r.effectiveReturnPct),
    ).toEqual(everyday.ranked.slice(0, 5).map((r) => r.effectiveReturnPct))
    expect(excursion.categoryNote).toContain(
      'Some card companies leave excursions out of travel',
    )
  }
})
