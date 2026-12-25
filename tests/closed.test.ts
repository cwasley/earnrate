import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { catalogProblems } from '../src/data/integrity.ts'
import { cardDetails } from '../src/engine/card-details.ts'
import { closedText } from '../src/engine/closed.ts'
import { cardInfo } from '../src/engine/setup.ts'
import { formatCardInfo } from '../src/format/cards.ts'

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

  test('every one says so for its welcome offer, not that none is published', () => {
    const today = '2026-12-25'
    const closed = catalog.cards.filter((c) => c.applications_closed)
    expect(closed.length).toBeGreaterThan(1)
    for (const card of closed) {
      const [details = null] =
        cardDetails(catalog, [card.id], null, today) ?? []
      const text = formatCardInfo(
        catalog,
        cardInfo(catalog, card, null, today),
        details,
      )
      expect(text).toContain(
        `welcome offer: ${closedText(catalog, card) ?? ''}`,
      )
      expect(text).not.toContain('published welcome offer')
    }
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
