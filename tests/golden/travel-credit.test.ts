import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { bookPurchase } from '../../src/engine/record.ts'
import { purchaseTally } from '../../src/engine/spend-tally.ts'
import type { Channel } from '../../src/engine/types.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, withProfile } from './fixtures.ts'

const catalog = await loadCatalog()
const date = '2026-12-25'
type Held = { id: string } & Record<string, unknown>
const walletOf = (cards: Held[]) =>
  withProfile(WalletSchema.parse({ cards }), 'flat')

const answer = (
  cards: Held[],
  place: string,
  amount: number | null,
  channel: Channel | null = null,
) => {
  const asked = purchase(place, { amount, channel, date })
  const rec = recommend(
    catalog,
    walletOf(cards),
    asked,
    resolvePlace(catalog, place, channel),
    { travelSites: true, today: date },
  )
  return { rec, text: formatRecommendation(rec, asked, catalog, { all: true }) }
}

describe('#68 points count only on what a travel credit leaves', () => {
  const since = { anniversary: '06-15' }

  test.each([
    ['citi-strata-elite', {}, 'hotel through Citi Travel', 300, 0, 300],
    ['citi-strata-elite', {}, 'hotel through Citi Travel', 500, 24, 300],
    ['citi-strata-premier', {}, 'hotel through Citi Travel', 600, 50, 100],
    [
      'chase-sapphire-preferred',
      since,
      'hotel through Chase Travel',
      300,
      10,
      100,
    ],
    ['chase-sapphire-reserve', since, 'Delta', 500, 8, 300],
    ['chase-sapphire-reserve', since, 'Delta', 200, 0, 200],
    [
      'capital-one-venture-x',
      since,
      'hotel through Capital One Travel',
      400,
      10,
      300,
    ],
    [
      'capital-one-venture-x-business',
      since,
      'hotel through Capital One Business Travel',
      400,
      10,
      300,
    ],
  ])('#68a %s %j: %s, $%d', (id, held, place, amount, earned, back) => {
    const row = answer([{ id, ...held }], place, amount).rec.ranked[0]
    expect(row?.credit?.dollars).toBe(back)
    expect(row?.earned).toBeCloseTo(earned)
  })

  test('#68b a credit that pays for all of it says so, with no points beside it', () => {
    const elite = answer(
      [{ id: 'citi-strata-elite' }],
      'hotel through Citi Travel',
      300,
    ).text
    expect(elite).toContain(
      'Use Citi Strata Elite Card: $300 off with its Citi Travel hotel credit covers all of it.',
    )
    const reserve = answer(
      [{ id: 'chase-sapphire-reserve', ...since }],
      'Delta',
      200,
    ).text
    expect(reserve).toContain(
      'Use Chase Sapphire Reserve: $200 back from its travel credit covers all of it.',
    )
  })

  test('#68c a statement credit is still charged, one taken off at booking is not', () => {
    const reserve = answer(
      [{ id: 'chase-sapphire-reserve', ...since }],
      'Delta',
      500,
    ).rec.ranked[0]
    expect(reserve?.charged).toBe(500)
    expect(reserve?.credit).toMatchObject({
      checkout: false,
      earnsOnRest: true,
    })
    const elite = answer(
      [{ id: 'citi-strata-elite' }],
      'hotel through Citi Travel',
      500,
    ).rec.ranked[0]
    expect(elite?.charged).toBe(200)
    expect(elite?.credit?.checkout).toBe(true)
  })

  test('#68d a welcome bonus counts what the card is charged', () => {
    const bonus = { opened: '2026-12-01', spent: 0 }
    const spent = (id: string, place: string) => {
      const booked = bookPurchase(
        catalog,
        walletOf([{ id, ...since, opened: '2026-12-01', bonus }]),
        { cardId: id, merchant: place, amount: 500, channel: null, date },
        resolvePlace(catalog, place, null),
      )
      expect(booked.credit).toMatchObject({ before: 0, after: 300 })
      return booked.bonus?.after
    }
    expect(spent('chase-sapphire-reserve', 'Delta')).toBe(500)
    expect(
      spent('capital-one-venture-x', 'hotel through Capital One Travel'),
    ).toBe(200)
  })

  test('#68e the credit is used up first, and a card with none left earns on all of it', () => {
    const used = (spent: number) =>
      answer(
        [
          {
            id: 'chase-sapphire-reserve',
            ...since,
            credit_usage: { travel: { period: '2026', used: spent } },
          },
        ],
        'Delta',
        500,
      ).rec.ranked[0]?.earned
    expect(used(200)).toBeCloseTo(16)
    expect(used(300)).toBeCloseTo(20)
  })

  test("#68f a card whose terms don't say keeps its rate on the whole purchase", () => {
    const aspire = answer([{ id: 'amex-hilton-honors-aspire' }], 'Delta', 300)
      .rec.ranked[0]
    expect(aspire?.credit?.dollars).toBe(50)
    expect(aspire?.earned).toBeCloseTo(
      (300 * (aspire?.effectiveReturnPct ?? 0)) / 100,
    )
    const palladium = answer(
      [{ id: 'bilt-palladium' }],
      'hotel through Bilt Travel',
      300,
    ).rec.ranked[0]
    expect(palladium?.credit?.dollars).toBe(200)
    expect(palladium?.earned).toBeCloseTo(
      (300 * (palladium?.effectiveReturnPct ?? 0)) / 100,
    )
  })

  test('#68g the point value that changes the pick counts points on the rest alone', () => {
    const cards = [
      { id: 'chase-sapphire-reserve', ...since },
      { id: 'amex-platinum' },
    ]
    const { rec } = answer(cards, 'Delta', 10000)
    expect(rec.ranked[0]?.earned).toBeCloseTo(388)
    // $688 on the Reserve is 1.376¢ on each of the Platinum's 50,000 points.
    expect(rec.sensitivity).toContain(
      'points are worth 1.38¢ or more to you, Amex Platinum earns more here',
    )
  })

  test('#68h the running tally books the points on what the credit leaves', () => {
    const before = walletOf([{ id: 'chase-sapphire-reserve', ...since }])
    const merchant = resolvePlace(catalog, 'Delta', null)
    const tally = purchaseTally(catalog, {
      event: 'personal',
      before,
      cardId: 'chase-sapphire-reserve',
      merchant,
      day: date,
      date,
      amount: 500,
      amountKind: 'gross',
      country: 'US',
      payment: null,
      quality: 'known',
      booked: bookPurchase(
        catalog,
        before,
        {
          cardId: 'chase-sapphire-reserve',
          merchant: 'Delta',
          amount: 500,
          channel: null,
          date,
        },
        merchant,
      ),
    })
    expect(tally).toMatchObject({ spentCents: 50000, earnedCents: 800 })
  })

  test("#68i a site's rate says the part its credit pays earns nothing", () => {
    expect(answer([{ id: 'citi-strata-elite' }], 'hotels', 300).text).toContain(
      'the part its $300 credit pays earns nothing.',
    )
    expect(answer([{ id: 'bilt-palladium' }], 'hotels', 300).text).toContain(
      'the part its $200 credit pays may earn nothing.',
    )
  })

  test("#68j two credits that each cover it say nothing of the other card's rate", () => {
    const { rec } = answer(
      [
        { id: 'capital-one-venture-x', ...since },
        { id: 'chase-sapphire-reserve', ...since },
      ],
      'hotel through Capital One Travel',
      250,
    )
    expect(rec.ranked.map((r) => r.credit?.dollars)).toEqual([250, 250])
    expect(rec.notes.filter((n) => n.includes('also earns'))).toEqual([])
  })

  test.each([
    ['chase-sapphire-reserve', 'Delta', 200],
    ['chase-sapphire-reserve', 'Delta', 300],
    ['citi-strata-elite', 'hotel through Citi Travel', 200],
    ['citi-strata-elite', 'hotel through Citi Travel', 300],
    ['amex-gold', 'Uber', 10],
  ])('#68k %s at %s, $%d: no rest to earn on', (id, place, amount) => {
    const { rec, text } = answer([{ id, ...since }], place, amount)
    expect(rec.ranked[0]?.credit?.dollars).toBe(amount)
    expect(text).not.toContain('only on the rest')
  })

  test("#68l what a stay leaves of Citi Strata Elite's hotel credit goes to the next", () => {
    const { rec, text } = answer(
      [
        {
          id: 'citi-strata-elite',
          credit_usage: { hotel: { period: '2026', used: 200 } },
        },
      ],
      'hotel through Citi Travel',
      500,
    )
    expect(rec.ranked[0]?.credit?.dollars).toBe(100)
    expect(text).toContain('the rest goes toward your next one that year.')
  })
})

describe('#69 a backup for a declined Amex counts what it earns booked direct', () => {
  const backup = (
    cards: Held[],
    place: string,
    channel: Channel | null = null,
    amount: number | null = null,
  ) => {
    const { rec } = answer(cards, place, amount, channel)
    const line = rec.warnings.find((w) => w.includes("If it's declined"))
    return {
      pick: rec.decision?.cardId,
      card: /declined, (.+?) (?:is your|costs|earns)/.exec(line ?? '')?.[1],
    }
  }
  const flyers = [
    { id: 'amex-platinum' },
    { id: 'chase-freedom-unlimited' },
    { id: 'wells-fargo-autograph-journey' },
  ]

  test.each([null, 'online', 'in_store'] as const)(
    '#69a flights, typed channel %s',
    (channel) => {
      expect(backup(flyers, 'flights', channel)).toEqual({
        pick: 'amex-platinum',
        card: 'Wells Fargo Autograph Journey',
      })
    },
  )

  test.each([
    [['chase-freedom-flex', 'citi-double-cash'], 'Citi Double Cash'],
    [
      ['capital-one-venture', 'chase-sapphire-preferred'],
      'Chase Sapphire Preferred',
    ],
    [['chase-freedom-flex'], 'Chase Freedom Flex'],
  ])('#69b flights, an Amex Platinum beside %j', (others, card) => {
    expect(
      backup(
        ['amex-platinum', ...others].map((id) => ({ id })),
        'flights',
        null,
        400,
      ),
    ).toEqual({ pick: 'amex-platinum', card })
  })
})
