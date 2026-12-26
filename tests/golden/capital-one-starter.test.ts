import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { compareOffers } from '../../src/engine/offers.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { searchCards } from '../../src/engine/setup.ts'
import { NONE_EARN } from '../../src/engine/text.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DECEMBER = '2026-12-26'
const NO_REWARDS = ['capital-one-platinum', 'capital-one-platinum-secured']
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const at = (ids: string[], merchant: string, country = 'US') =>
  recommend(
    catalog,
    wallet(...ids),
    purchase(merchant, { date: DECEMBER, amount: 100, country }),
    resolvePlace(catalog, merchant, null),
    { travelSites: true },
  )
const found = (typed: string) =>
  searchCards(catalog, typed, null, DECEMBER).cards.map((c) => c.id)

describe('Capital One cards that earn nothing', () => {
  goldenTest.each(NO_REWARDS)('%s has no rate or fee anywhere', (id) => {
    const card = catalog.cards.find((c) => c.id === id)
    expect(card).toMatchObject({
      base_rate: 0,
      rules: [],
      annual_fee: 0,
      foreign_transaction_fee: 0,
    })
    expect(card?.welcome_offer).toBeUndefined()
  })

  goldenTest.each(NO_REWARDS)('%s alone gets no pick at a store', (id) => {
    const answer = at([id], 'Safeway')
    expect(answer.ranked[0]?.effectiveReturnPct).toBe(0)
    expect(answer.decision).toBeNull()
    expect(answer.noneSpendable).toBe(NONE_EARN)
  })

  goldenTest('beside a card that earns, that card is the pick', () => {
    const answer = at(
      ['capital-one-platinum', 'capital-one-quicksilver'],
      'Shell',
    )
    expect(answer.ranked.map((r) => r.cardId)).toEqual([
      'capital-one-quicksilver',
      'capital-one-platinum',
    ])
  })

  goldenTest('abroad, beside a card whose fee is more than it earns', () => {
    const answer = at(
      ['capital-one-platinum', 'chase-freedom-unlimited'],
      'Uniqlo',
      'JP',
    )
    expect(answer.ranked[0]?.cardId).toBe('capital-one-platinum')
  })

  goldenTest('are never suggested as a next card', () => {
    const offered = compareOffers(
      catalog,
      wallet('chase-freedom-rise'),
      {
        kind: 'any',
        business: false,
        noAnnualFee: false,
        includeHeld: false,
      },
      DECEMBER,
    )
    expect(offered.offers.map((o) => o.cardId)).not.toContain(
      'capital-one-platinum',
    )
  })
})

describe('Capital One rates', () => {
  goldenTest.each([
    ['capital-one-quicksilver-secured', 'Shell', 1.5],
    ['capital-one-quicksilver-secured', 'Capital One Entertainment', 5],
    ['capital-one-quicksilver-secured', 'Capital One Travel', 5],
    [
      'capital-one-quicksilver-secured',
      'activities through Capital One Travel',
      5,
    ],
    [
      'capital-one-quicksilver-secured',
      'flights through Capital One Travel',
      1.5,
    ],
    ['capital-one-quicksilver-secured', 'DraftKings', 0],
    ['capital-one-quicksilver-secured', 'Florida Lottery', 0],
    ['capital-one-savor', 'Netflix', 3],
    ['capital-one-savor', 'Prime Video', 1],
  ])('%s at %s earns %d percent', (id, merchant, pct) => {
    expect(at([id], merchant).ranked[0]?.effectiveReturnPct).toBeCloseTo(pct)
  })
})

describe('a secured card', () => {
  goldenTest('is named after an ordinary card it ties with', () => {
    const { ranked } = exploreCards(
      catalog,
      {
        ...purchase('activities through Capital One Travel', {
          date: DECEMBER,
          amount: 100,
        }),
        category: null,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    expect(ranked[0]).toMatchObject({
      cardId: 'capital-one-ventureone',
      effectiveReturnPct: 5,
    })
  })

  goldenTest('has an id that says so', () => {
    for (const card of catalog.cards)
      expect(card.id.endsWith('-secured'), card.id).toBe(
        /\bsecured\b/i.test(card.name),
      )
  })
})

describe('finding them', () => {
  goldenTest('by the bank and the word on the card', () => {
    for (const typed of ['capital one platinum', 'platinum capital one'])
      expect(found(typed).slice(0, 2), typed).toEqual(NO_REWARDS)
    expect(found('platinum secured')).toEqual(['capital-one-platinum-secured'])
    expect(found('capital one')).toEqual(expect.arrayContaining(NO_REWARDS))
    expect(found('platinum')).toEqual(expect.arrayContaining(NO_REWARDS))
    expect(found('secured')).toEqual(
      expect.arrayContaining([
        'capital-one-platinum-secured',
        'capital-one-quicksilver-secured',
      ]),
    )
  })

  goldenTest('"platinum" alone still puts the Amex Platinum first', () => {
    expect(found('platinum')[0]).toBe('amex-platinum')
    expect(found('platinum card')[0]).toBe('amex-platinum')
  })
})
