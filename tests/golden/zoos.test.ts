import { describe, expect, test } from 'vitest'
import { pageContext } from '../../scripts/pages/context.ts'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()

type Held = string | ({ id: string } & Record<string, unknown>)
const answer = (typed: string, cards: Held[], memberships: string[] = []) =>
  recommend(
    catalog,
    WalletSchema.parse({
      memberships,
      cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
    }),
    purchase(typed, { amount: 50 }),
    resolvePlace(catalog, typed, null),
    { today: TODAY },
  )
const pick = (typed: string, cards: Held[], memberships?: string[]) => {
  const { decision } = answer(typed, cards, memberships)
  return [
    decision?.cardId,
    decision?.effectiveReturnPct,
    decision?.confidence,
  ] as const
}

const SAVOR = 'capital-one-savor'
const DOUBLE = 'citi-double-cash'
const PLACES = ['zoo', 'aquarium', 'bowling alley', 'record store'] as const

describe('zoos, aquariums, bowling alleys and record stores', () => {
  goldenTest.each([
    ['zoo', 'entertainment.zoos'],
    ['the zoo', 'entertainment.zoos'],
    ['zoo tickets', 'entertainment.zoos'],
    ['aquariums', 'entertainment.aquariums'],
    ['bowling', 'entertainment.bowling'],
    ['a bowling alley near me', 'entertainment.bowling'],
    ['record shop', 'entertainment.record_store'],
  ])('%s is a kind of place', (typed, category) => {
    const found = resolvePlace(catalog, typed, null)
    expect([found.source, found.category]).toEqual(['category', category])
  })

  goldenTest.each(PLACES)('%s: Savor at 3% beats Double Cash', (typed) => {
    expect(pick(typed, [DOUBLE, SAVOR])).toEqual([SAVOR, 3, 'high'])
    expect(pick(typed, [DOUBLE, 'capital-one-savorone'])).toEqual([
      'capital-one-savorone',
      3,
      'high',
    ])
  })

  // [zoo, aquarium, bowling alley, record store]
  goldenTest.each<[string, Held, number[]]>([
    [
      'Discover it Cash Back, this quarter',
      { id: 'discover-it-cash-back', activated: ['q4-2026-entertainment'] },
      [5, 5, 5, 5],
    ],
    ['Venmo', 'venmo-credit-card', [1, 3, 3, 3]],
    [
      'BofA Premium Rewards',
      'bank-of-america-premium-rewards',
      [2, 2, 1.5, 1.5],
    ],
    [
      'BofA Customized Cash on travel',
      {
        id: 'bank-of-america-customized-cash-rewards',
        chosen: { period: '2026-10', picks: { 'three-percent': ['travel'] } },
      },
      [1, 3, 1, 1],
    ],
    [
      'Citi Custom Cash on live entertainment',
      {
        id: 'citi-custom-cash',
        chosen: {
          period: '2026-10',
          picks: { 'top-category': ['live-entertainment'] },
        },
      },
      [1, 1, 1, 1],
    ],
    ['USAA Eagle Adapt', 'usaa-eagle-adapt', [1, 1, 1, 1]],
  ])("%s pays only where its bank's terms name the place", (_, held, pays) => {
    expect(
      PLACES.map((typed) =>
        Number(answer(typed, [held]).ranked[0]?.effectiveReturnPct.toFixed(2)),
      ),
    ).toEqual(pays)
  })

  goldenTest('an answer a card’s silent terms could change isn’t sure', () => {
    const zoo = answer('zoo', [DOUBLE, 'venmo-credit-card'])
    expect([zoo.decision?.cardId, zoo.decision?.confidence]).toEqual([
      DOUBLE,
      'medium',
    ])
    expect(zoo.warnings).toContain(
      "Venmo's terms don't say whether zoos count. If they do, it earns 3% here.",
    )
  })

  goldenTest('nor is one they could change once a category is picked', () => {
    const zoo = answer('zoo', [DOUBLE, 'citi-custom-cash'])
    expect([zoo.decision?.cardId, zoo.decision?.confidence]).toEqual([
      DOUBLE,
      'medium',
    ])
    expect(zoo.warnings).toContain(
      "Citi Custom Cash's terms don't say whether zoos count. If they do, it earns 5% here when live entertainment and events is your 5% category.",
    )
    const onDining = {
      id: 'citi-custom-cash',
      chosen: { period: '2026-10', picks: { 'top-category': ['dining'] } },
    }
    expect(pick('zoo', [DOUBLE, onDining])).toEqual([DOUBLE, 2, 'high'])
  })

  goldenTest('and stays sure where they couldn’t', () => {
    expect(pick('zoo', [SAVOR, 'venmo-credit-card'])).toEqual([
      SAVOR,
      3,
      'high',
    ])
    expect(pick('bowling', [DOUBLE, 'usaa-eagle-adapt'])).toEqual([
      DOUBLE,
      2,
      'high',
    ])
  })

  goldenTest('every card: the ones whose terms name zoos lead', () => {
    const { ranked } = exploreCards(
      catalog,
      { ...purchase('zoo'), category: null },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    expect(
      ranked.filter((r) => r.effectiveReturnPct > 2.5).map((r) => r.cardId),
    ).toEqual(['discover-it-cash-back', SAVOR, 'capital-one-savorone'])
  })
})

describe('amusement parks', () => {
  goldenTest('earn BofA Customized Cash’s 3% on travel', () => {
    expect(
      pick('amusement park', [
        DOUBLE,
        {
          id: 'bank-of-america-customized-cash-rewards',
          chosen: { period: '2026-10', picks: { 'three-percent': ['travel'] } },
        },
      ]),
    ).toEqual(['bank-of-america-customized-cash-rewards', 3, 'high'])
  })
})

describe('what a card page says a rate leaves out', () => {
  const { exclusionLine } = pageContext(catalog, {
    today: TODAY,
    dataVersion: 'test',
  })
  const line = (id: string, ruleId: string) =>
    catalog.cards
      .filter((c) => c.id === id)
      .flatMap((c) =>
        c.rules.filter((r) => r.id === ruleId).map((r) => exclusionLine(c, r)),
      )[0]
  test('never a place the bank’s terms don’t settle', () => {
    expect(line('citi-strata', 'self-select')).toBe(
      'Not at tourist attractions, bowling alleys or record stores',
    )
    expect(line('usbank-amazon-business', 'top-three')).not.toMatch(/zoos/)
  })
  test('nor one another rule pays the same rate', () => {
    expect(line('venmo-credit-card', 'entertainment')).toBeNull()
  })
})
