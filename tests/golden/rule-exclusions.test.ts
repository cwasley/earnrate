import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const goldenTest = test

let catalog: Catalog
beforeAll(async () => {
  catalog = await loadCatalog()
})

const earns = (cardId: string, merchant: string) => {
  const rec = recommend(
    catalog,
    WalletSchema.parse({ cards: [{ id: cardId }] }),
    purchase(merchant),
    resolvePlace(catalog, merchant, null),
    { today: TODAY },
  )
  const ranked = rec.ranked.find((r) => r.cardId === cardId)
  return { rate: ranked?.rate, rule: ranked?.matchedRule ?? null }
}

describe("rules that leave out what the issuer's terms exclude", () => {
  goldenTest.each([
    'StubHub',
    'SeatGeek',
    'Vivid Seats',
    'Eventbrite',
    'Ticketmaster',
  ])(
    'Savor earns 1%% on tickets from %s, a third-party ticket site',
    (merchant) => {
      expect(earns('capital-one-savor', merchant)).toEqual({
        rate: 1,
        rule: null,
      })
    },
  )

  goldenTest('Savor keeps 3% on entertainment bought from the promoter', () => {
    expect(earns('capital-one-savor', 'Live Nation')).toEqual({
      rate: 3,
      rule: 'entertainment',
    })
  })

  goldenTest(
    'Marriott Bonvoy Bevy earns no restaurant bonus at a nightclub',
    () => {
      expect(earns('amex-marriott-bonvoy-bevy', 'nightclub').rule).toBeNull()
      expect(earns('amex-marriott-bonvoy-bevy', 'restaurant')).toMatchObject({
        rate: 4,
        rule: 'restaurants',
      })
    },
  )
})

describe('quotes and notes', () => {
  test("Amex Gold's restaurant rule quotes the restaurants inside other places it leaves out", () => {
    const gold = catalog.cards.find((c) => c.id === 'amex-gold')
    expect(
      gold?.evidence.some(
        (e) =>
          e.rule === 'restaurants' &&
          e.quote.includes(
            'a restaurant inside a hotel, casino, or event venue',
          ),
      ),
    ).toBe(true)
  })

  test("Blue Cash Preferred's transit note leaves out only what Amex's terms do", () => {
    const bcp = catalog.cards.find((c) => c.id === 'amex-blue-cash-preferred')
    const note = bcp?.rules.find((r) => r.id === 'transit')?.note
    expect(note).toContain("Airfare, car rental and cruises aren't transit.")
    expect(note).not.toContain('tram')
  })
})
