import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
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
    'AXS',
    'viagogo',
    'TickPick',
    'Gametime Tickets',
    'TodayTix',
    'Tickets.com',
    'Broadway.com',
    'Fandango',
    'Atom Tickets',
  ])(
    'Savor earns 1%% on tickets from %s, a third-party ticket site',
    (merchant) => {
      expect(earns('capital-one-savor', merchant)).toEqual({
        rate: 1,
        rule: null,
      })
    },
  )

  goldenTest.each(['Live Nation', 'AMC', 'Regal'])(
    'Savor keeps 3%% on entertainment bought from %s itself',
    (merchant) => {
      expect(earns('capital-one-savor', merchant)).toEqual({
        rate: 3,
        rule: 'entertainment',
      })
    },
  )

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

describe('Bilt cards on tax payments', () => {
  const BILT = ['bilt-blue', 'bilt-obsidian', 'bilt-palladium']
  const ranking = (merchant: string, cards: string[]) =>
    recommend(
      catalog,
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      purchase(merchant, { amount: 1000 }),
      resolvePlace(catalog, merchant, null),
      { today: TODAY },
    )

  goldenTest.each(['IRS', 'property tax'])(
    '%s earns nothing on all three, and a 1%% card is the pick over them',
    (merchant) => {
      const rec = ranking(merchant, [...BILT, 'amex-gold'])
      expect(rec.merchant.category).toBe('government.taxes')
      expect(rec.decision?.cardId).toBe('amex-gold')
      for (const cardId of BILT)
        expect(rec.ranked.find((r) => r.cardId === cardId)).toMatchObject({
          rate: 0,
          effectiveReturnPct: 0,
          matchedRule: 'taxes',
        })
    },
  )

  goldenTest.each(BILT)(
    '%s says property tax billed with rent or a mortgage earns as a housing payment',
    (cardId) => {
      const rec = ranking('property tax', [cardId])
      const row = rec.ranked[0]
      if (!row) throw new Error('No ranking')
      expect(rowWording(catalog, rec.merchant, row).conditions.join(' ')).toBe(
        'Property tax billed with rent or a mortgage, paid through Bilt, earns as a housing payment.',
      )
    },
  )

  goldenTest('other government fees keep the everyday rate', () => {
    expect(earns('bilt-palladium', 'DMV')).toEqual({ rate: 2, rule: null })
  })
})

describe("Nordstrom Rack's 5% needs the card itself, not Apple Pay or PayPal", () => {
  const DOUBLE_CASH = 'citi-double-cash'
  const VISA = 'td-bank-nordstrom-visa'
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
          ).not.toBe('nordstrom-rack')
        },
      )
    },
  )

  goldenTest.each(['apple-pay', 'paypal'] as const)(
    'both cards earn 0 paid with %s',
    (payment) => {
      for (const cardId of [VISA, 'td-bank-nordstrom-credit-card'])
        expect(
          rack(cardId, payment).ranked.find((r) => r.cardId === cardId),
        ).toMatchObject({
          rate: 0,
          effectiveReturnPct: 0,
          matchedRule: 'nordstrom-rack-no-points',
        })
    },
  )

  goldenTest.each(['apple-pay', 'paypal'] as const)(
    'paid with %s, every card that earns anything ranks above the Visa',
    (payment) => {
      const { ranked } = exploreCards(
        catalog,
        {
          merchant: 'Nordstrom Rack',
          category: null,
          channel: null,
          amount: null,
          date: TODAY,
          payment,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      const at = ranked.findIndex((r) => r.cardId === VISA)
      expect(at).toBeGreaterThan(-1)
      expect(ranked[at]?.effectiveReturnPct).toBe(0)
      expect(
        ranked.slice(at + 1).filter((r) => r.effectiveReturnPct > 0),
      ).toEqual([])
      expect(ranked.slice(0, at).some((r) => r.effectiveReturnPct === 1)).toBe(
        true,
      )
    },
  )

  goldenTest(
    'the Visa keeps its everyday 1x at other department stores',
    () => {
      expect(earns(VISA, "Macy's")).toEqual({ rate: 1, rule: null })
    },
  )
})

describe('Google Fi, which American Express leaves out of its wireless rates', () => {
  const earnsPicked = (merchant: string) =>
    recommend(
      catalog,
      WalletSchema.parse({
        cards: [
          {
            id: 'amex-business-gold',
            chosen: {
              period: TODAY.slice(0, 7),
              picks: { 'top-two': ['us-wireless-phone', 'us-restaurants'] },
            },
          },
        ],
      }),
      purchase(merchant),
      resolvePlace(catalog, merchant, null),
      { today: TODAY },
    ).ranked[0]?.rate

  goldenTest('Marriott Bonvoy Business earns its everyday 2x', () => {
    expect(earns('amex-marriott-bonvoy-business', 'Google Fi')).toEqual({
      rate: 2,
      rule: null,
    })
    expect(earns('amex-marriott-bonvoy-business', 'Verizon').rate).toBe(4)
  })

  goldenTest('Business Gold earns 1x with wireless as a top category', () => {
    expect(earnsPicked('Google Fi')).toBe(1)
    expect(earnsPicked('Verizon')).toBe(4)
  })
})

describe("Chase's rates on ads, kept to social media sites and search engines", () => {
  const INK = 'chase-ink-business-preferred'
  const IHG = 'chase-ihg-one-rewards-business'
  const HYATT = 'chase-world-of-hyatt-business'
  const row = (cardId: string, merchant: string) => {
    const rec = recommend(
      catalog,
      WalletSchema.parse({
        cards: [
          {
            id: cardId,
            chosen:
              cardId === HYATT
                ? {
                    period: '2027-Q1',
                    picks: { 'top-three': ['social-media-search-advertising'] },
                  }
                : undefined,
          },
        ],
      }),
      purchase(merchant, { date: '2027-02-17' }),
      resolvePlace(catalog, merchant, null),
      { today: '2027-02-17' },
    )
    return { rec, rate: rec.ranked[0]?.rate }
  }

  goldenTest.each([
    [INK, 3, 1],
    [IHG, 5, 3],
    [HYATT, 2, 1],
  ])(
    '%s earns %ix on Google, Meta and Microsoft ads, %ix on Amazon, GoDaddy and Yelp ads',
    (cardId, bonus, everyday) => {
      for (const store of ['Google Ads', 'Meta ads', 'Microsoft Advertising'])
        expect(row(cardId, store).rate, store).toBe(bonus)
      for (const store of ['Amazon Ads', 'GoDaddy Ads', 'Yelp Ads'])
        expect(row(cardId, store).rate, store).toBe(everyday)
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
