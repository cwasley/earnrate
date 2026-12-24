import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { catalogProblems } from '../src/data/integrity.ts'
import { closedText } from '../src/engine/closed.ts'

const catalog = await loadCatalog()
const cardOf = (id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

describe('a card closed to applications', () => {
  test("gives the day its bank's page gives", () => {
    expect(closedText(catalog, cardOf('citi-custom-cash'))).toBe(
      'Citi stopped taking applications for it on May 28, 2026',
    )
  })

  test('gives no day when only others report one', () => {
    expect(closedText(catalog, cardOf('amex-green'))).toBe(
      'American Express no longer takes applications for it',
    )
  })

  test('says nothing of a card still open', () => {
    expect(closedText(catalog, cardOf('amex-gold'))).toBeNull()
  })

  test("a quote for it has to give the card's day", () => {
    const id = 'citi-custom-cash'
    const cards = catalog.cards.map((c) =>
      c.id === id ? { ...c, applications_closed: '2026-05-29' } : c,
    )
    expect(catalogProblems({ ...catalog, cards }).join('\n')).toContain(
      "evidence for applications_closed: the quote doesn't give the day",
    )
  })
})
