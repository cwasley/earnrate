import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { mergeSiteRules } from '../src/engine/rule-text.ts'

const catalog = await loadCatalog()
const rules = (id: string) => {
  const found = catalog.cards.find((c) => c.id === id)
  if (!found) throw new Error(id)
  return found.rules
}
const merged = (id: string) =>
  mergeSiteRules(catalog, rules(id))
    .filter((r) => r.ids.length > 1)
    .map((r) => r.ids)

describe('mergeSiteRules', () => {
  test('merges rules whose notes one of them fully covers', () => {
    expect(merged('capital-one-venture')).toEqual([
      [
        'capital-one-travel-hotels-vacation-rentals-car-rentals',
        'capital-one-travel-activities',
      ],
    ])
  })

  test.each(['amex-gold', 'amex-platinum'])(
    'keeps rules with different conditions apart on %s',
    (id) => {
      expect(merged(id)).toEqual([])
    },
  )

  test('never splits a web address in a note', () => {
    const [cruises] = rules('amex-platinum').filter(
      (r) => r.id === 'cruises-amex-travel',
    )
    const note = cruises?.note
    if (!cruises || note === undefined) throw new Error('cruises-amex-travel')
    const twin = { ...cruises, id: 'cruises-twin', note: 'Cruises only.' }
    const both = {
      ...cruises,
      id: 'cruises-both',
      note: `Cruises only. ${note}`,
    }
    const [out] = mergeSiteRules(catalog, [both, twin])
    expect(out?.ids).toEqual(['cruises-both', 'cruises-twin'])
    expect(out?.note).toBe(`Cruises only. ${note}`)
    expect(out?.note).toContain('AmexTravel.com')
  })
})
