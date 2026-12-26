import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { catalogProblems } from '../../src/data/integrity.ts'
import { US_TERRITORIES } from '../../src/engine/countries.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { portByPort } from '../../src/engine/ports.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { TERRITORY_FEES } from '../../src/engine/text.ts'
import { tripPlan } from '../../src/engine/trip.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-26'
const TERRITORIES = Object.keys(US_TERRITORIES)

const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })

const ask = (
  ids: string[],
  merchant: string,
  country: string,
  memberships: string[] = [],
) =>
  recommend(
    catalog,
    { ...wallet(...ids), memberships },
    { merchant, amount: 100, channel: 'in_store', date: DATE, country },
    resolvePlace(catalog, merchant, 'in_store'),
  )

const returnOf = (r: ReturnType<typeof ask>, id: string) =>
  r.ranked.find((c) => c.cardId === id)?.effectiveReturnPct

describe('purchases in U.S. territories', () => {
  goldenTest.each(TERRITORIES)(
    'American Express pays its U.S. rates and charges no foreign fee in %s',
    (country) => {
      const cards = [
        'amex-blue-cash-preferred',
        'amex-gold',
        'citi-double-cash',
      ]
      const there = ask(cards, 'grocery store', country)
      const home = ask(cards, 'grocery store', 'US')
      expect(there.decision).toMatchObject({
        cardId: 'amex-blue-cash-preferred',
        effectiveReturnPct: 6,
        confidence: 'high',
      })
      for (const id of cards.slice(0, 2)) {
        const card = there.ranked.find((r) => r.cardId === id)
        expect(card?.foreignFee).toBeNull()
        expect(card?.warnings).toEqual([])
        expect(card?.effectiveReturnPct).toBe(returnOf(home, id))
      }
      expect(there.assumptions).toContain(TERRITORY_FEES)
      expect(there.notes.join(' ')).not.toContain('Blue Cash')
    },
  )

  goldenTest(
    'a bank whose terms settle neither keeps its fee and its rate',
    () => {
      const r = ask(['citi-double-cash'], 'restaurants', 'PR')
      expect(returnOf(r, 'citi-double-cash')).toBe(-1)
      const discover = ask(['discover-it-chrome'], 'restaurants', 'PR')
      expect(returnOf(discover, 'discover-it-chrome')).toBe(1)
      const paypal = ask(['paypal-cashback-mastercard'], 'restaurants', 'PR')
      expect(paypal.ranked[0]?.foreignFee).toBe(3)
    },
  )

  goldenTest(
    'a rate paid only in the U.S. is the reason given abroad, but not in a territory',
    () => {
      const why = (id: string, merchant: string, country: string) =>
        ask([id], merchant, country).ranked[0]?.reasoning[0]
      expect(why('amex-blue-cash-preferred', 'grocery store', 'FR')).toBe(
        '1% cash back, its everyday rate (6% U.S. only).',
      )
      expect(why('amex-gold', 'supermarkets', 'ZZ')).toBe(
        '1x Amex Membership Rewards, its everyday rate (4x U.S. only), 1% back at 1¢ a point.',
      )
      expect(why('onepay-cashrewards-mastercard', 'walmart', 'MX')).toBe(
        '1.5% cash back, its everyday rate (3% U.S. only).',
      )
      expect(why('amex-gold', 'restaurants', 'FR')).toMatch(
        /^4x Amex Membership Rewards on restaurants/,
      )
      expect(why('amex-blue-cash-preferred', 'hair salon', 'FR')).toBe(
        '1% cash back, its everyday rate (no bonus here).',
      )
      expect(why('discover-it-chrome', 'restaurants', 'PR')).toBe(
        '1% cash back, its everyday rate (no bonus here).',
      )
    },
  )

  goldenTest('outside the U.S. and its territories nothing changes', () => {
    for (const country of ['FR', 'VG', 'ZZ']) {
      const r = ask(['amex-blue-cash-preferred'], 'grocery store', country)
      expect(returnOf(r, 'amex-blue-cash-preferred')).toBeCloseTo(-1.7)
      expect(r.ranked[0]?.foreignFee).toBe(2.7)
    }
  })

  goldenTest('TJX names Puerto Rico alone', () => {
    const id = 'tjx-rewards-platinum-mastercard'
    expect(returnOf(ask([id], 'tj maxx', 'PR'), id)).toBe(5)
    expect(returnOf(ask([id], 'tj maxx', 'VI'), id)).toBe(1)
  })

  goldenTest('OnePay counts Walmart stores in every territory', () => {
    const id = 'onepay-cashrewards-mastercard'
    expect(returnOf(ask([id], 'walmart', 'PR'), id)).toBe(3)
    expect(returnOf(ask([id], 'walmart', 'FR'), id)).toBe(1.5)
  })

  goldenTest(
    "Robinhood's fee is only on purchases in a foreign currency",
    () => {
      const id = 'robinhood-gold-card'
      expect(returnOf(ask([id], 'restaurants', 'PR'), id)).toBe(3)
      expect(returnOf(ask([id], 'restaurants', 'FR'), id)).toBe(0)
    },
  )

  goldenTest('the every-card ranking agrees', () => {
    const top = (country: string) =>
      exploreCards(
        catalog,
        {
          merchant: null,
          category: 'grocery.supermarket',
          amount: null,
          channel: 'in_store',
          date: DATE,
          country,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      ).ranked.find((r) => r.cardId === 'amex-blue-cash-preferred')
    expect(top('GU')?.effectiveReturnPct).toBe(6)
    expect(top('GU')?.conditions).toEqual(top('US')?.conditions)
  })

  goldenTest(
    'ports and trips count no fee there and still count one abroad',
    () => {
      const held = wallet('amex-blue-cash-preferred', 'citi-double-cash')
      const ports = (...stops: string[]) =>
        portByPort(catalog, {
          wallet: held,
          stops: stops.map((port) => ({ port })),
          today: DATE,
        })
      const juan = ports('san-juan')
      expect(juan.stops[0]?.card).toMatchObject({
        cardId: 'amex-blue-cash-preferred',
        foreignFee: 0,
        rate: '1%',
      })
      expect(juan.allCharge).toEqual([])
      expect(juan.keepForHome.map((c) => c.cardId)).toEqual([
        'citi-double-cash',
      ])
      const both = ports('san-juan', 'cozumel')
      expect(both.allCharge.map((a) => a.stops)).toEqual([['cozumel']])
      const trip = (country: string) =>
        tripPlan(catalog, { wallet: held, country, today: DATE })
      expect(trip('PR').allCharge).toBeNull()
      expect(trip('FR').allCharge).not.toBeNull()
    },
  )
})

describe('data/territories.yaml', () => {
  const problems = (
    edit: (t: NonNullable<typeof catalog.territories>) => void,
  ) => {
    const copy = structuredClone(catalog)
    if (copy.territories) edit(copy.territories)
    return catalogProblems(copy).filter((p) => p.startsWith('territories'))
  }

  test('has no problems', () => {
    expect(problems(() => undefined)).toEqual([])
  })

  test('covers every American Express card with a foreign fee', () => {
    const listed = catalog.territories?.fee_only_in_foreign_currency.flatMap(
      (e) => e.cards,
    )
    for (const c of catalog.cards)
      if (c.issuer === 'amex' && c.foreign_transaction_fee)
        expect(listed).toContain(c.id)
  })

  test('refuses a territory, fee or card its quotes or the cards do not back', () => {
    const tjx = 'tjx-rewards-platinum-mastercard'
    expect(
      problems((t) =>
        t.us_purchases
          .find((e) => e.cards?.[0] === tjx)
          ?.territories.push('VI'),
      ),
    ).toEqual([`territories us_purchases ${tjx}: no quote names VI`])
    expect(
      problems((t) => {
        t.fee_only_in_foreign_currency = [
          {
            cards: ['amex-gold'],
            last_verified: DATE,
            evidence: [
              { url: 'https://example.com', quote: '3% of each transaction' },
            ],
          },
        ]
      }),
    ).toEqual([
      "territories fee_only_in_foreign_currency amex-gold: 'amex-gold' has no foreign transaction fee",
      'territories fee_only_in_foreign_currency amex-gold: no quote names a foreign currency',
    ])
  })
})
