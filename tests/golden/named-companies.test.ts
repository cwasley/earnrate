import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { resolveLine } from '../../src/import/analyze.ts'
import { exploreCards } from '../../src/engine/explore.ts'
import { answerWording, recommend } from '../../src/engine/recommend.ts'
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

describe('golden #92: the line that says which companies count', () => {
  const WIRELESS =
    "Amex Business Gold's 4x on cell phone service counts only at Verizon, AT&T, T-Mobile, Frontier, Comcast, Charter, Spectrum Mobile, UScellular, Optimum, Ultra Mobile and Mint Mobile."
  const ADS =
    "Amex Business Gold's 4x on social media and search advertising counts only at Meta, Google, Amazon, Microsoft, GoDaddy and Yelp."
  const SHIPPING =
    "Amex Business Platinum's 2x on shipping and couriers counts only at UPS, FedEx, USPS, Auctane, DHL, Worldwide Express and Old Dominion Freight Line."

  test.each([
    ['phone bill', GOLD, WIRELESS],
    ['US Mobile', GOLD, WIRELESS],
    ['Google Fi', GOLD, WIRELESS],
    ['advertising', GOLD, ADS],
    ['TikTok Ads', GOLD, ADS],
    ['shipping', PLATINUM, SHIPPING],
  ])('#92h %s from Feb 17', (store, card, line) => {
    expect(answer(store, card, AFTER).notes).toContain(line)
    expect(answer(store, card, BEFORE).notes).not.toContain(line)
  })

  test('#92i not where the company counts, or where the rate is not in play', () => {
    const none = (
      store: string,
      card: string,
      amount: number | null = null,
    ) => {
      expect(answer(store, card, AFTER, amount).notes.join(' ')).not.toMatch(
        /counts only at/,
      )
    }
    none('Verizon', GOLD)
    none('dining', GOLD)
    none('GoDaddy', GOLD)
    none('UPS', PLATINUM)
    none('shipping', PLATINUM, 5000)
    expect(
      answer('phone bill', GOLD, AFTER, null, [
        'us-restaurants',
        'transit',
      ]).notes.join(' '),
    ).not.toMatch(/counts only at/)
  })

  test.each([
    ['phone bill', GOLD],
    ['advertising', GOLD],
    ['shipping', PLATINUM],
  ])('#92j "%s" is never a sure answer from Feb 17', (kind, card) => {
    expect(answer(kind, card, BEFORE).decision?.confidence).toBe('high')
    expect(answer(kind, card, AFTER).decision?.confidence).toBe('medium')
  })

  test.each([
    ['Xfinity Mobile', GOLD, 'Amex names Comcast'],
    ['Stamps.com', PLATINUM, 'Amex names Auctane'],
    ['ShipStation', PLATINUM, 'Amex names Auctane'],
  ])('#92k %s earns it from Feb 17, but never surely', (store, card, said) => {
    const after = answer(store, card, AFTER)
    expect(after.decision?.confidence).toBe('medium')
    expect(after.ranked[0]?.warnings.join(' ')).toContain(said)
    expect(answer(store, card, BEFORE).ranked[0]?.warnings).toEqual([])
  })

  test('#92l with no top categories saved, the line says that one has to be too', () => {
    const bare = (date: string, merchant = 'phone bill') =>
      recommend(
        catalog,
        WalletSchema.parse({ cards: [{ id: GOLD }] }),
        {
          merchant,
          amount: null,
          channel: null,
          date,
          country: 'US',
        },
        resolvePlace(catalog, merchant, null),
      )
    expect(bare(BEFORE).pickFirst).toBeDefined()
    expect(bare(AFTER).pickFirst).toBeUndefined()
    expect(bare(AFTER).notes).toEqual([
      'Amex Business Gold earns 4% if cell phone service is one of your 4% categories, but only at Verizon, AT&T, T-Mobile, Frontier, Comcast, Charter, Spectrum Mobile, UScellular, Optimum, Ultra Mobile and Mint Mobile.',
    ])
    // At a named carrier, what's missing is the pick.
    const named = bare(AFTER, 'Verizon')
    expect(named.notes.join(' ')).toContain('if cell phone service is one of')
    expect(named.notes.join(' ')).not.toMatch(/only at/)
  })

  test('#92m a card that earns more wherever it is bought needs no line', () => {
    const rec = recommend(
      catalog,
      WalletSchema.parse({
        cards: [
          { id: PLATINUM },
          {
            id: GOLD,
            chosen: {
              period: '2027-02',
              picks: { 'top-two': ['us-electronics-software-cloud'] },
            },
          },
          { id: 'chase-ink-business-preferred' },
        ],
      }),
      {
        merchant: 'shipping',
        amount: null,
        channel: null,
        date: AFTER,
        country: 'US',
      },
      resolvePlace(catalog, 'shipping', null),
    )
    expect(rec.decision).toMatchObject({
      cardId: 'chase-ink-business-preferred',
      confidence: 'high',
    })
    expect(rec.notes.join(' ')).not.toMatch(/counts only at/)
  })

  test('#92n a rate that goes on at named companies is never said to end', () => {
    const said = (store: string, card: string) =>
      answerWording(catalog, answer(store, card, BEFORE)).conditions.join(' ')
    expect(said('Verizon', GOLD)).not.toContain('Through')
    expect(said('UPS', PLATINUM)).not.toContain('Through')
    expect(said('TikTok Ads', GOLD)).toContain('Through Feb 16, 2027.')
    expect(said('shipping', PLATINUM)).toContain('Through Feb 16, 2027.')
  })

  test('#92o ranking every business card names the companies too', () => {
    const ranked = (merchant: string, date: string) =>
      exploreCards(
        catalog,
        { merchant, category: null, amount: null, channel: null, date },
        {
          filters: {
            kind: 'any',
            business: true,
            noAnnualFee: false,
            issuer: null,
            includeClosed: false,
          },
          memberships: [],
          valuations: {},
        },
      ).notes ?? []
    for (const [kind, line] of [
      [
        'phone bill',
        `${WIRELESS} Counts when cell phone service is one of the 2 categories you spend the most in that month.`,
      ],
      [
        'advertising',
        `${ADS} Counts when social media and search advertising is one of the 2 categories you spend the most in that month.`,
      ],
      [
        'TikTok Ads',
        `${ADS} Counts when social media and search advertising is one of the 2 categories you spend the most in that month.`,
      ],
    ] as const) {
      expect(ranked(kind, AFTER)).toContain(line)
      expect(ranked(kind, BEFORE)).toEqual([])
    }
    expect(ranked('Verizon', AFTER)).toEqual([])
    // Ten cards with lower fees earn as much on shipping anywhere.
    expect(ranked('shipping', AFTER)).toEqual([])
  })
})

test('golden #92p a statement line from ShipStation is ShipStation, not its owner', () => {
  const line = (description: string) =>
    resolveLine(catalog, {
      date: AFTER,
      description,
      issuerCategory: null,
      category: null,
      amount: 20,
    }).merchant.merchantId
  expect(line('AUCTANE SHIPSTATION')).toBe('shipstation')
  expect(line('AUCTANE LLC')).toBe('auctane')
})
