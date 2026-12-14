import { describe, expect, test } from 'vitest'
import {
  categoryIndexed,
  SEARCHED_STORES,
  storeHref,
} from '../scripts/pages/indexing.ts'
import { catalog, decide, explore, merchants, top } from './indexing-helpers.ts'

const decisions = decide(catalog)
const indexed = (id: string) => decisions.get(id)?.indexed

describe('which store pages are indexed', () => {
  test('a store whose answer is its category page’s, with nothing of its own, is not', () => {
    expect(decisions.get('stater-bros')).toMatchObject({
      reasons: [],
      indexed: false,
    })
    // An issuer naming it among its example stores doesn't change its answer.
    expect(indexed('aldi')).toBe(false)
    expect(indexed('chevron')).toBe(false)
  })

  test('a store with an answer of its own, a credit, a store card, or cards it refuses is', () => {
    expect(decisions.get('costco')?.reasons).toEqual(
      expect.arrayContaining([
        "cards it doesn't take",
        'a ranking unlike its category',
      ]),
    )
    expect(indexed('costco')).toBe(true)
    expect(decisions.get('lululemon')?.reasons).toContain(
      'a statement credit there',
    )
    expect(indexed('amazon')).toBe(true)
    expect(indexed('walmart')).toBe(true)
  })

  test("a store a card's own rule names for its rate is", () => {
    for (const id of ['netflix', 'delta', 'marriott'])
      expect(decisions.get(id)?.reasons, id).toContain("a card's terms name it")
    expect(indexed('netflix')).toBe(true)
  })

  test("a brand ranked like its parent store is answered by the parent's page", () => {
    expect(decisions.get('hampton-inn')).toMatchObject({
      indexed: false,
      parent: 'hilton',
    })
    expect(indexed('hilton')).toBe(true)
    expect(storeHref('hampton-inn', false, 'hotel', 'hilton')).toBe(
      '/best/hilton',
    )
    // The resort credit is the Hilton resorts' own, so they keep their page.
    expect(decisions.get('hilton-resorts')).toMatchObject({
      indexed: true,
      parent: null,
    })
  })

  test('many stores that differ from their category in only one shared ranking are answered by the category page', () => {
    expect(decisions.get('j-crew')).toMatchObject({
      reasons: ['a ranking unlike its category'],
      indexed: false,
      parent: null,
    })
    expect(storeHref('j-crew', false, 'clothes')).toBe('/best/clothes#j-crew')
    // A store with its own store card keeps its page.
    expect(indexed('gap')).toBe(true)
  })

  test('a store page people found in search stays indexed', () => {
    for (const id of SEARCHED_STORES) {
      expect(
        merchants(catalog).some((m) => m.id === id),
        id,
      ).toBe(true)
      expect(indexed(id), id).toBe(true)
    }
    expect(decisions.get('trader-joes')?.reasons).toContain(
      'people find it in search',
    )
  })

  test('the indexed store pages stay a fraction of all of them', () => {
    const n = [...decisions.values()].filter((d) => d.indexed).length
    expect(n).toBeGreaterThan(100)
    expect(n).toBeLessThan(220)
  })
})

describe('which category pages are indexed', () => {
  const everyday = explore(catalog, null, 'other')
  test('a category ranked like everyday spending is not, unless it has lines of its own', () => {
    const superstore = explore(catalog, null, 'superstore')
    expect(categoryIndexed(superstore, everyday, top, false)).toBe(false)
    expect(categoryIndexed(superstore, everyday, top, true)).toBe(true)
    expect(
      categoryIndexed(explore(catalog, null, 'dining'), everyday, top, false),
    ).toBe(true)
    expect(categoryIndexed(everyday, everyday, top, false)).toBe(true)
  })

  test('a category that is only a note is not', () => {
    expect(
      categoryIndexed(explore(catalog, null, 'housing'), everyday, top, true),
    ).toBe(false)
  })
})
