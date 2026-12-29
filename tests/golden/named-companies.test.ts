import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()
const GOLD = 'amex-business-gold'
const PLATINUM = 'amex-business-platinum'
const BEFORE = '2027-02-16'
const AFTER = '2027-02-17'

const answer = (
  merchant: string,
  cardId: string,
  date: string,
  amount: number | null = null,
  picks = ['us-advertising', 'us-wireless-phone'],
) =>
  recommend(
    catalog,
    WalletSchema.parse({
      cards: [
        cardId === GOLD
          ? {
              id: GOLD,
              chosen: { period: date.slice(0, 7), picks: { 'top-two': picks } },
            }
          : { id: cardId },
      ],
    }),
    { merchant, amount, channel: null, date, country: 'US' },
    resolvePlace(catalog, merchant, null),
    { today: date },
  )
const rate = (...of: Parameters<typeof answer>) => answer(...of).ranked[0]?.rate

describe('golden #92: rates Amex keeps to companies it names from February 17, 2027', () => {
  test.each([
    ['Google Ads', 4],
    ['Meta ads', 4],
    ['Facebook Ads', 4],
    ['Amazon Ads', 4],
    ['Microsoft Advertising', 4],
    ['GoDaddy Ads', 4],
    ['Yelp Ads', 4],
    ['TikTok Ads', 1],
    ['LinkedIn Ads', 1],
    ['advertising', 1],
    ['Verizon', 4],
    ['AT&T', 4],
    ['T-Mobile', 4],
    ['Xfinity Mobile', 4],
    ['Spectrum Mobile', 4],
    ['US Cellular', 4],
    ['Optimum Mobile', 4],
    ['Ultra Mobile', 4],
    ['Mint Mobile', 4],
    ['Visible', 1],
    ['Cricket', 1],
    ['Metro by T-Mobile', 1],
    ['US Mobile', 1],
    ['phone bill', 1],
    ['wireless bill', 1],
  ])(
    '#92a Business Gold at %s: 4x on Feb 16, %ix on Feb 17',
    (store, after) => {
      expect(rate(store, GOLD, BEFORE)).toBe(4)
      expect(rate(store, GOLD, AFTER)).toBe(after)
    },
  )

  test.each([
    ['UPS', 2],
    ['FedEx', 2],
    ['USPS', 2],
    ['DHL', 2],
    ['Auctane', 2],
    ['Stamps.com', 2],
    ['ShipStation', 2],
    ['Worldwide Express', 2],
    ['Old Dominion Freight Line', 2],
    ['shipping', 1],
  ])(
    '#92b Business Platinum at %s: 2x on Feb 16, %ix on Feb 17',
    (store, after) => {
      expect(rate(store, PLATINUM, BEFORE)).toBe(2)
      expect(rate(store, PLATINUM, AFTER)).toBe(after)
    },
  )

  test('#92c Google Fi earns 1x on both days', () => {
    expect(rate('Google Fi', GOLD, BEFORE)).toBe(1)
    expect(rate('Google Fi', GOLD, AFTER)).toBe(1)
  })

  test('#92d GoDaddy and Microsoft software stay software', () => {
    const software = ['us-electronics-software-cloud', 'us-wireless-phone']
    for (const store of ['GoDaddy', 'Microsoft 365', 'Microsoft Azure'])
      for (const date of [BEFORE, AFTER]) {
        expect(rate(store, GOLD, date, null, software)).toBe(4)
        expect(rate(store, GOLD, date)).toBe(1)
        expect(rate(store, PLATINUM, date)).toBe(2)
      }
  })

  test.each(['us-restaurants', 'us-gas-stations', 'transit'])(
    '#92e %s is unchanged',
    (option) => {
      const store = {
        'us-restaurants': 'dining',
        'us-gas-stations': 'gas',
        transit: 'transit',
      }[option] as string
      for (const date of [BEFORE, AFTER])
        expect(rate(store, GOLD, date, null, [option])).toBe(4)
    },
  )

  test('#92f a $5,000 shipping bill still earns 2x at any company', () => {
    expect(rate('shipping', PLATINUM, AFTER, 5000)).toBe(2)
  })

  test('#92g the yearly cap is shared across the change', () => {
    const wallet = WalletSchema.parse({
      cards: [
        {
          id: GOLD,
          chosen: {
            period: '2027-02',
            picks: { 'top-two': ['us-advertising', 'us-restaurants'] },
          },
          cap_usage: { 'top-two': { period: '2027', spent: 150000 } },
        },
      ],
    })
    for (const store of ['Google Ads', 'dining'])
      expect(
        recommend(
          catalog,
          wallet,
          {
            merchant: store,
            amount: null,
            channel: null,
            date: AFTER,
            country: 'US',
          },
          resolvePlace(catalog, store, null),
        ).ranked[0]?.rate,
      ).toBe(1)
  })
})
