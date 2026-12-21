import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend, rowWording } from '../../src/engine/recommend.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { PaymentMethod } from '../../src/schema/card.ts'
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

  goldenTest.each(['pub', 'nightclub'])(
    "Marriott Bevy keeps 4x at a %s, with Amex's nightclub exclusion as a condition",
    (merchant) => {
      const rec = recommend(
        catalog,
        WalletSchema.parse({ cards: [{ id: 'amex-marriott-bonvoy-bevy' }] }),
        purchase(merchant),
        resolvePlace(catalog, merchant, null),
        { today: TODAY },
      )
      const row = rec.ranked[0]
      if (!row) throw new Error('No ranking')
      expect(row).toMatchObject({ rate: 4, matchedRule: 'restaurants' })
      expect(
        rowWording(catalog, rec.merchant, row).conditions.join(' '),
      ).toContain('Not nightclubs or convenience stores')
    },
  )
})

describe("Nordstrom Rack's 5% needs the card itself, not Apple Pay or PayPal", () => {
  const DOUBLE_CASH = 'citi-double-cash'
  const rack = (cardId: string, payment: PaymentMethod | null) =>
    recommend(
      catalog,
      WalletSchema.parse({ cards: [{ id: cardId }, { id: DOUBLE_CASH }] }),
      purchase('Nordstrom Rack', { payment }),
      resolvePlace(catalog, 'Nordstrom Rack', null),
      { today: TODAY },
    )

  describe.each(['td-bank-nordstrom-visa', 'td-bank-nordstrom-credit-card'])(
    '%s',
    (cardId) => {
      goldenTest.each(['card', 'google-pay', null] as const)(
        'paid with %s: 5%%, and the pick',
        (payment) => {
          const rec = rack(cardId, payment)
          expect(rec.decision?.cardId).toBe(cardId)
          expect(rec.ranked.find((r) => r.cardId === cardId)).toMatchObject({
            rate: 5,
            matchedRule: 'nordstrom-rack',
          })
        },
      )

      goldenTest.each(['apple-pay', 'paypal'] as const)(
        'paid with %s: no 5%%, and the other card is the pick',
        (payment) => {
          const rec = rack(cardId, payment)
          expect(rec.decision?.cardId).toBe(DOUBLE_CASH)
          expect(
            rec.ranked.find((r) => r.cardId === cardId)?.matchedRule,
          ).toBeNull()
        },
      )
    },
  )

  goldenTest.each(['apple-pay', 'paypal'] as const)(
    'the store card earns 0 paid with %s',
    (payment) => {
      const id = 'td-bank-nordstrom-credit-card'
      expect(
        rack(id, payment).ranked.find((r) => r.cardId === id),
      ).toMatchObject({ rate: 0, effectiveReturnPct: 0 })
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
