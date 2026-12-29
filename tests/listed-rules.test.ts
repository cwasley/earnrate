import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { listedRules, rateEnd } from '../src/engine/named-companies.ts'
import { ruleWhat } from '../src/engine/rule-text.ts'
import { capLabel, headlineRates } from '../src/engine/wallet-summary.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const catalog = await loadCatalog()
const card = (id: string) => {
  const found = catalog.cards.find((c) => c.id === id)
  if (!found) throw new Error(id)
  return found
}
const GOLD = card('amex-business-gold')
const PLATINUM = card('amex-business-platinum')
const DAYS = ['2026-12-29', '2027-02-16', '2027-02-17', '2027-06-01']

const list = (c: typeof GOLD, day: string) => listedRules(catalog, c, day)
const limits = (c: typeof GOLD, day: string) =>
  list(c, day).flatMap((r) => r.limits ?? [])

describe('a rate about to be kept to named companies is one line', () => {
  test('Business Platinum has one shipping line on every day', () => {
    for (const day of DAYS)
      expect(
        list(PLATINUM, day).filter((r) =>
          r.match.categories?.includes('shipping'),
        ),
        day,
      ).toHaveLength(1)
  })

  test('Business Gold lists its pick once, and transit', () => {
    for (const day of DAYS)
      expect(
        list(GOLD, day)
          .filter((r) => r.match.choice === 'top-two')
          .map((r) => r.id),
        day,
      ).toEqual(['top-two-us', 'top-two-transit'])
  })

  test('it says what changes until the day, then which companies count', () => {
    const shipping =
      'at UPS, FedEx, USPS, Auctane, DHL, Worldwide Express and Old Dominion Freight Line'
    expect(limits(PLATINUM, '2027-02-16')).toEqual([
      `from Feb 17, 2027, only ${shipping}`,
    ])
    expect(limits(PLATINUM, '2027-02-17')).toEqual([
      `only ${shipping}`,
      'not yet confirmed at Stamps.com and ShipStation',
    ])
    expect(limits(GOLD, '2027-02-16')[0]).toBe(
      'Social media and search advertising: from Feb 17, 2027, only at Meta, Google, Amazon, Microsoft, GoDaddy and Yelp',
    )
    expect(limits(GOLD, '2027-02-17').at(-1)).toBe(
      'Cell phone service: not yet confirmed at Xfinity Mobile',
    )
  })

  test("every other card's list is its rules", () => {
    for (const c of catalog.cards)
      if (c !== GOLD && c !== PLATINUM)
        for (const day of DAYS)
          expect(listedRules(catalog, c, day)).toEqual(c.rules)
  })

  test('only a rate that really ends has an end', () => {
    expect(rateEnd(PLATINUM, 'us-shipping')).toBeNull()
    expect(rateEnd(GOLD, 'top-two-wireless')).toBeNull()
    expect(rateEnd(card('discover-it-cash-back'), 'q1-2027-grocery')).toBe(
      '2027-03-31',
    )
  })
})

describe("a wallet's lines name shipping once", () => {
  const wallet = WalletSchema.parse({ cards: [{ id: PLATINUM.id }] })
  const rates = (day: string) =>
    wallet.cards
      .flatMap((held) =>
        headlineRates(catalog, wallet, PLATINUM, held, PLATINUM.currency, day),
      )
      .join('; ')

  test('its rates', () => {
    expect(rates('2027-02-16')).toMatch(/shipping and couriers(?! at named)/)
    expect(rates('2027-02-17')).toContain(
      'shipping and couriers at named companies',
    )
    for (const day of DAYS)
      expect(rates(day).match(/shipping/g), day).toHaveLength(1)
  })

  test('its cap', () => {
    expect(
      capLabel(catalog, PLATINUM, 'key-business-categories').match(/shipping/g),
    ).toHaveLength(1)
  })

  test('a rule kept to named companies reads as its kind of purchase', () => {
    const named = PLATINUM.rules.find((r) => r.id === 'us-shipping-named')
    expect(named && ruleWhat(catalog, named, PLATINUM)).toBe(
      'shipping and couriers at named companies',
    )
  })
})
