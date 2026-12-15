import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import {
  cardIssuerPhrases,
  cardMatchesTyped,
  cardSearchWords,
  matchesTyped,
  typedIssuerPhrases,
} from '../src/engine/card-search.ts'
import { cardText } from '../src/format/card-text.ts'

test('cached card filtering agrees with the uncached filter across searches', async () => {
  const catalog = await loadCatalog()
  const { shortName } = cardText(catalog)
  for (const query of [
    '',
    'a',
    'amex',
    'American Express',
    'amex gold',
    'visa',
    'discover',
    'credit one',
    'Chase',
    'citi',
    'bofa',
    'U.S. Bank',
    'us bank',
    'capital one',
    'sapphire',
    'cash+',
    'zzzz',
    'amex',
  ]) {
    const asked = typedIssuerPhrases(catalog, query)
    const expected = catalog.cards.filter((card) => {
      if (!matchesTyped(cardSearchWords(catalog, card, shortName), query))
        return false
      if (!asked.length) return true
      const own = cardIssuerPhrases(catalog, card, shortName)
      return asked.some((a) => own.includes(a.phrase.trim()))
    })
    const actual = catalog.cards.filter((card) =>
      cardMatchesTyped(catalog, card, shortName, query),
    )
    expect(
      actual.map((c) => c.id),
      query,
    ).toEqual(expected.map((c) => c.id))
  }
})
