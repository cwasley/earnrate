import { describe, expect, test } from 'vitest'
import type { Catalog } from '../src/schema/catalog.ts'
import { catalog, decide, withMerchant } from './indexing-helpers.ts'

describe('which store pages are indexed', () => {
  test('a store page indexes itself once the data gives it something of its own', () => {
    const card = catalog.cards.find((c) => c.id === 'citi-double-cash')
    if (!card) throw new Error('no citi-double-cash')
    const named: Catalog = {
      ...catalog,
      cards: catalog.cards.map((c) =>
        c.id === card.id
          ? {
              ...c,
              rules: [
                ...c.rules,
                {
                  ...(c.rules[0] ?? ({} as never)),
                  id: 'stater-bros-test',
                  match: { merchants: ['stater-bros'] },
                },
              ],
            }
          : c,
      ),
    }
    const decided = decide(named).get('stater-bros')
    expect(decided?.reasons).toContain("a card's terms name it")
    expect(decided?.indexed).toBe(true)
  }, 60_000)

  test('a note about a store is not enough to index its page', () => {
    const noted = withMerchant('stater-bros', {
      note: 'Some locations take only debit.',
    })
    expect(decide(noted).get('stater-bros')?.indexed).toBe(false)
  }, 60_000)
})
