import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { membershipUpgradeText } from '../../src/engine/memberships.ts'
import { recommend } from '../../src/engine/recommend.ts'
import {
  firstYearText,
  signedDollars,
  yearOneText,
  yearTwoText,
} from '../../src/engine/next-card-text.ts'
import { compareOffers } from '../../src/engine/offers.ts'
import {
  afterFeesText,
  bonusAloneText,
  currencyName,
  costsFigure,
  twoYearText,
  verdictDetail,
  withWelcomeBonusText,
} from '../../src/engine/text.ts'
import { EMPTY_WALLET } from '../../src/engine/transient.ts'
import { rankedOffers, worthAfterFee } from '../../src/engine/welcome-offers.ts'
import { formatExploration } from '../../src/format/explore.ts'
import { formatOffers } from '../../src/format/offers.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, withProfile } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-06'

describe('#54 a card that costs money says what it costs, never with a minus', () => {
  const wallet = (cards: string[]) =>
    withProfile(
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      'flat',
    )
  const abroad = (cards: string[], amount: number | null) =>
    recommend(
      catalog,
      wallet(cards),
      purchase('restaurants', { amount, date: DATE, country: 'FR' }),
      resolvePlace(catalog, 'restaurants', null),
    )

  goldenTest(
    '#54a abroad, the fee warning says what the card costs, or what it nets when that is still something',
    () => {
      const rec = abroad(['citi-double-cash', 'chase-sapphire-reserve'], 100)
      const dc = rec.ranked.find((r) => r.cardId === 'citi-double-cash')
      expect(dc?.warnings).toContain(
        'Charges a 3% foreign transaction fee here, so it costs 1%.',
      )
      const all = [...rec.ranked.flatMap((r) => r.warnings), ...rec.notes]
      expect(all.join(' ')).not.toMatch(/−/)
    },
  )

  goldenTest(
    '#54b a pick that costs money abroad leads with the cost, in the answer and on every row',
    () => {
      const rec = abroad(['citi-double-cash'], 100)
      expect(rec.decision?.cardId).toBe('citi-double-cash')
      const text = formatRecommendation(
        rec,
        purchase('restaurants', { amount: 100, date: DATE, country: 'FR' }),
        catalog,
      )
      expect(text).toContain(
        'Use Citi Double Cash Card: costs 1%, about $1.00.',
      )
      expect(text).toMatch(
        /1\. Citi Double Cash Card +Costs 1% {2}costs \$1\.00/,
      )
      expect(text).not.toMatch(/−/)
      expect(verdictDetail(-1, -1, null)).toBe('costs 1%, about $1.00')
      expect(verdictDetail(2, 2, null)).toBe('2% back, about $2.00')
    },
  )

  goldenTest('#54c every card ranked abroad has no minus', () => {
    const every = exploreCards(
      catalog,
      {
        merchant: 'restaurants',
        category: null,
        amount: 100,
        channel: null,
        date: DATE,
        country: 'FR',
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    const text = formatExploration(every, catalog, true)
    expect(text).toMatch(/Costs 1% {2}costs \$1\.00/)
    expect(text).not.toMatch(/−/)
    expect(
      membershipUpgradeText(catalog, [
        {
          membership: 'bofa-rewards-preferred-honors',
          effectiveReturnPct: -0.38,
        },
        { membership: 'bofa-rewards-member', effectiveReturnPct: -1 },
      ]),
    ).toMatch(/^Costs as little as 0\.38% with /)
  })

  goldenTest(
    '#54d a welcome offer worth less than its first-year fee says what it costs',
    () => {
      const { personal, business } = rankedOffers(catalog, DATE)
      const losing = [...personal, ...business].filter(
        (o) => Math.round(o.firstYearValue) < 0,
      )
      expect(losing.length).toBeGreaterThan(0)
      for (const o of losing) {
        const text = worthAfterFee(o)
        expect(text).not.toMatch(/−/)
        expect(text).toContain(
          `costs $${Math.round(-o.firstYearValue).toLocaleString('en-US')} after its $${(o.firstYearFee ?? 0).toLocaleString('en-US')} first-year fee`,
        )
      }
      expect(
        twoYearText({ yearOne: 800, yearTwo: -99, twoYears: 701 }, 95),
      ).toBe(
        'about $701 ahead over the first two years ($800 the first year, then costs $99 a year after its fee)',
      )
      expect(
        twoYearText({ yearOne: 580, yearTwo: 185, twoYears: 765 }, 95),
      ).toBe(
        'about $765 ahead over the first two years ($580 the first year, then $185 a year after its fee)',
      )
    },
  )

  goldenTest(
    '#54e two years that lose money lead with what they cost, whatever the sign of each year',
    () => {
      expect(
        twoYearText({ yearOne: -395, yearTwo: -394, twoYears: -789 }, 395),
      ).toBe(
        'costs about $789 over the first two years ($395 the first year, then $394 a year after its fee)',
      )
      expect(
        twoYearText({ yearOne: 107, yearTwo: -393, twoYears: -285 }, 395),
      ).toBe(
        'costs about $285 over the first two years ($107 ahead the first year, then costs $393 a year after its fee)',
      )
      expect(
        twoYearText({ yearOne: -100, yearTwo: 50, twoYears: -50 }, 395),
      ).toBe(
        'costs about $50 over the first two years ($100 the first year, then $50 a year ahead after its fee)',
      )
      expect(
        twoYearText({ yearOne: -100, yearTwo: 150, twoYears: 50 }, 395),
      ).toBe(
        'about $50 ahead over the first two years (costs $100 the first year, then $150 ahead each year after its fee)',
      )
      expect(
        withWelcomeBonusText(
          { yearOne: 105, yearTwo: -395, twoYears: -290, minimumSpend: null },
          { spend: 4000, months: 3 },
          true,
          395,
        ),
      ).toBe(
        'With its welcome bonus, it costs about $290 over the first two years ($105 ahead the first year, then costs $395 a year after its fee).',
      )
      expect(bonusAloneText(-150, 650)).toBe(
        "The bonus alone falls $150 short of the first year's fee.",
      )
      expect(bonusAloneText(355, 395)).toBe(
        "The bonus alone is worth about $355 after the first year's fee.",
      )
      expect(bonusAloneText(200, 0)).toBe(
        'The bonus alone is worth about $200.',
      )
    },
  )

  goldenTest(
    '#54h a year in the brackets says ahead or costs whenever its sign differs from the clause before it',
    () => {
      const cases: [number, number, number, string][] = [
        [
          600,
          -650,
          -50,
          'costs about $50 over the first two years ($600 ahead the first year, then costs $650 a year after its fee)',
        ],
        [
          -395,
          -394,
          -789,
          'costs about $789 over the first two years ($395 the first year, then $394 a year after its fee)',
        ],
        [
          -100,
          50,
          -50,
          'costs about $50 over the first two years ($100 the first year, then $50 a year ahead after its fee)',
        ],
        [
          800,
          -99,
          701,
          'about $701 ahead over the first two years ($800 the first year, then costs $99 a year after its fee)',
        ],
        [
          580,
          185,
          765,
          'about $765 ahead over the first two years ($580 the first year, then $185 a year after its fee)',
        ],
        [
          -100,
          150,
          50,
          'about $50 ahead over the first two years (costs $100 the first year, then $150 ahead each year after its fee)',
        ],
        [
          600,
          -600,
          0,
          'about even over the first two years ($600 ahead the first year, then costs $600 a year after its fee)',
        ],
        [
          -200,
          200,
          0,
          'about even over the first two years (costs $200 the first year, then $200 ahead each year after its fee)',
        ],
        [
          0,
          -95,
          -95,
          'costs about $95 over the first two years (about even the first year, then costs $95 a year after its fee)',
        ],
        [
          0,
          120,
          120,
          'about $120 ahead over the first two years (about even the first year, then $120 ahead each year after its fee)',
        ],
        [
          500,
          0,
          500,
          'about $500 ahead over the first two years ($500 the first year, then about even each year after its fee)',
        ],
        [
          -80,
          0,
          -80,
          'costs about $80 over the first two years ($80 the first year, then about even each year after its fee)',
        ],
      ]
      expect(
        twoYearText({ yearOne: 580, yearTwo: 185, twoYears: 765 }, 0),
      ).toBe(
        'about $765 ahead over the first two years ($580 the first year, then $185 a year)',
      )
      expect(twoYearText({ yearOne: 200, yearTwo: 0, twoYears: 200 }, 0)).toBe(
        'about $200 ahead over the first two years ($200 the first year, then about even each year)',
      )
      expect(
        twoYearText({ yearOne: 300, yearTwo: -40, twoYears: 260 }, 0),
      ).toBe(
        'about $260 ahead over the first two years ($300 the first year, then costs $40 a year)',
      )
      expect(
        twoYearText({ yearOne: -40, yearTwo: -40, twoYears: -80 }, 0),
      ).toBe('costs about $40 a year')
      for (const [yearOne, yearTwo, twoYears, text] of cases) {
        const said = twoYearText({ yearOne, yearTwo, twoYears }, 95)
        expect(said).toBe(text)
        expect(said).not.toMatch(/−|-\$|\$0\b/)
      }
    },
  )

  goldenTest(
    '#54f welcome offers on cards that lose money say what they cost, in the CLI and MCP text',
    () => {
      const offers = compareOffers(
        catalog,
        EMPTY_WALLET,
        {
          kind: 'any',
          business: false,
          noAnnualFee: false,
          includeHeld: false,
          only: [
            'amex-platinum',
            'chase-sapphire-reserve',
            'capital-one-venture-x',
            'amex-marriott-bonvoy-brilliant',
          ],
        },
        DATE,
      )
      const text = formatOffers(
        offers,
        (id) => currencyName(catalog, id),
        true,
        catalog,
      )
      expect(text).toContain(
        'Chase Sapphire Reserve                           costs about $395 a year after its fee',
      )
      expect(text).toContain(
        "The bonus alone falls $150 short of the first year's fee.",
      )
      expect(text).not.toMatch(/−/)
    },
  )

  goldenTest(
    "#54g a row's figure below zero says what the card costs, on Next card, Best setups and Keep or replace",
    () => {
      expect(signedDollars(-791)).toBe('Costs $791')
      expect(signedDollars(1050)).toBe('+$1,050')
      expect(costsFigure(-590)).toBe('Costs $590')
      expect(costsFigure(590)).toBe('$590')
      expect(yearOneText(-84)).toBe('costs $84 in year one')
      expect(yearTwoText(-7)).toBe('costs $7 in year two')
      expect(yearTwoText(262)).toBe('$262 ahead in year two')
      expect(firstYearText(-84)).toBe('costs $84 in year one')
      expect(firstYearText(800)).toBe('$800 ahead in year one')
      expect(yearOneText(0.3)).toBe('about even in year one')
      expect(yearOneText(-0.4)).toBe('about even in year one')
      expect(afterFeesText(-599)).toBe('it costs $599 after fees')
      expect(afterFeesText(420)).toBe('$420 after fees')
    },
  )
})
