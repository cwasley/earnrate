import { describe, expect, test } from 'vitest'
import { loadCatalog, loadWallet } from '../../src/data/load.ts'
import { EXAMPLE_WALLET } from '../helpers.ts'
import { walletProblems } from '../../src/data/integrity.ts'
import { ABROAD, recommend } from '../../src/engine/recommend.ts'
import { cardInfo } from '../../src/engine/setup.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import {
  resolveMerchant,
  resolvePlace,
  withCallerCategory,
  withoutLike,
} from '../../src/merchants/resolve.ts'
import { catalogCheatSheet, cheatSheet } from '../../src/engine/cheat-sheet.ts'
import { bookPurchase } from '../../src/engine/record.ts'
import { checklist, checklistCalendar } from '../../src/engine/checklist.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  topOf,
} from '../../src/engine/explore.ts'
import { formatExploration } from '../../src/format/explore.ts'
import { formatCatalogSimulation } from '../../src/format/explore.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import {
  cardProtections,
  coverRanks,
  heldProtections,
} from '../../src/engine/protections.ts'
import { compareOffers } from '../../src/engine/offers.ts'
import {
  allChargeAbroadText,
  minimumSpendText,
  shortCardName,
  wholeDollars,
} from '../../src/engine/text.ts'
import {
  keepOrReplace,
  keepOrReplaceMath,
  keepOrReplaceText,
  keepOrReplaceUnsaid,
  keepOrReplaceVerdict,
  hiddenRatesText,
  PERKS_NOT_COUNTED,
  replacementExtras,
  replacementLine,
  samePointsText,
  transferText,
} from '../../src/engine/keep-or-replace.ts'
import { withSkippedIssuers } from '../../src/engine/wallet-change.ts'
import {
  countsTravelSites,
  resolveSpendLines,
  simulateAdditions,
  simulateCatalog,
  simulateSingles,
  simulateWallet,
  spendLineFor,
  typicalSpendLines,
} from '../../src/engine/simulate.ts'
import { feeWorthKit, feeWorthVerdict } from '../../src/engine/fee-worth.ts'
import { oneRate } from '../../src/engine/wallet-report.ts'
import type {
  Purchase,
  RankedCard,
  Recommendation,
} from '../../src/engine/types.ts'
import { CardSchema, type PaymentMethod } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import {
  PROFILES,
  TODAY,
  baseWallet,
  purchase,
  updateCard,
  withProfile,
  type Profile,
} from './fixtures.ts'

const goldenTest = test

const catalog = await loadCatalog()

type Expectation = { winner: string; returnPct: number }

type GoldenCase = {
  name: string
  purchase: Purchase
  wallet?: (w: Wallet) => Wallet
  catalog?: (c: Catalog) => Catalog
  flat: Expectation
  pointsHeavy: Expectation
  check?: (rec: Recommendation, profile: Profile) => void
}

function entry(rec: Recommendation, cardId: string): RankedCard {
  const found = rec.ranked.find((r) => r.cardId === cardId)
  if (!found) throw new Error(`${cardId} is not in the ranked list`)
  return found
}

function expectSome(texts: string[], pattern: RegExp) {
  expect(
    texts.some((t) => pattern.test(t)),
    `no line matches ${String(pattern)} in ${JSON.stringify(texts)}`,
  ).toBe(true)
}

const withoutPrime = (w: Wallet): Wallet => ({ ...w, memberships: [] })

const cases: GoldenCase[] = [
  {
    name: '#1 Whole Foods in-store: BCP at flat values, Gold when points are worth more',
    purchase: purchase('Whole Foods', { amount: 80, channel: 'in_store' }),
    flat: { winner: 'amex-blue-cash-preferred', returnPct: 6 },
    pointsHeavy: { winner: 'amex-gold', returnPct: 6.8 },
    check: (rec, profile) => {
      expectSome(rec.assumptions, /Whole Foods Market counts as a supermarket/)
      expectSome(rec.assumptions, /5411/)
      expect(entry(rec, 'chase-prime-visa').effectiveReturnPct).toBeCloseTo(5)
      expect(rec.sensitivity).toMatch(/Membership Rewards/)
      expect(rec.ranked[0]?.earned).toBeCloseTo(profile === 'flat' ? 4.8 : 5.44)
    },
  },
  {
    name: '#2 Whole Foods with the BCP supermarket cap used up',
    purchase: purchase('Whole Foods', { channel: 'in_store' }),
    wallet: (w) =>
      updateCard(w, 'amex-blue-cash-preferred', (c) => ({
        ...c,
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 6000 } },
      })),
    flat: { winner: 'chase-prime-visa', returnPct: 5 },
    pointsHeavy: { winner: 'amex-gold', returnPct: 6.8 },
    check: (rec) => {
      expect(
        entry(rec, 'amex-blue-cash-preferred').effectiveReturnPct,
      ).toBeCloseTo(1)
    },
  },
  {
    name: '#3a Amazon.com with Prime',
    purchase: purchase('Amazon.com', { channel: 'online' }),
    flat: { winner: 'chase-prime-visa', returnPct: 5 },
    pointsHeavy: { winner: 'chase-prime-visa', returnPct: 5 },
  },
  {
    name: '#3b Amazon.com without Prime: Prime Visa drops to 3%',
    purchase: purchase('Amazon.com', { channel: 'online' }),
    wallet: withoutPrime,
    flat: { winner: 'chase-prime-visa', returnPct: 3 },
    pointsHeavy: { winner: 'chase-prime-visa', returnPct: 3 },
    check: (rec) => {
      expect(entry(rec, 'chase-prime-visa').matchedRule).toBe(
        'amazon-without-prime',
      )
    },
  },
  {
    name: '#4 Costco with no channel: assumed in-store, Visa only',
    purchase: purchase('Costco'),
    flat: { winner: 'chase-freedom-unlimited', returnPct: 1.5 },
    pointsHeavy: { winner: 'chase-freedom-unlimited', returnPct: 2.55 },
    check: (rec) => {
      expectSome(rec.assumptions, /in-store/i)
      const excluded = rec.excluded.map((e) => e.cardId)
      for (const id of [
        'amex-gold',
        'amex-blue-cash-preferred',
        'amex-platinum',
        'sofi-unlimited-2',
      ]) {
        expect(excluded).toContain(id)
      }
      for (const r of rec.ranked) {
        expect(catalog.cards.find((c) => c.id === r.cardId)?.network).toBe(
          'visa',
        )
      }
    },
  },
  ...['Walmart', 'Target'].map((merchant): GoldenCase => ({
    name: `#5 ${merchant}: superstores don't earn supermarket rates`,
    purchase: purchase(merchant, { channel: 'in_store' }),
    flat: { winner: 'sofi-unlimited-2', returnPct: 2 },
    pointsHeavy: { winner: 'chase-freedom-unlimited', returnPct: 2.55 },
    check: (rec) => {
      expect(entry(rec, 'amex-blue-cash-preferred').matchedRule).toBeNull()
      expect(entry(rec, 'amex-gold').matchedRule).toBeNull()
    },
  })),
  {
    name: '#6 Restaurant: Gold, with a sensitivity note',
    purchase: purchase('Chipotle', { channel: 'in_store' }),
    flat: { winner: 'amex-gold', returnPct: 4 },
    pointsHeavy: { winner: 'amex-gold', returnPct: 6.8 },
    check: (rec, profile) => {
      expect(rec.sensitivity).toMatch(
        profile === 'flat' ? /Ultimate Rewards/ : /Membership Rewards/,
      )
    },
  },
  {
    name: '#7 Gas: three-way tie at flat values goes to the card with upside',
    purchase: purchase('Shell', { channel: 'in_store' }),
    flat: { winner: 'chase-sapphire-preferred', returnPct: 3 },
    pointsHeavy: { winner: 'chase-sapphire-preferred', returnPct: 5.1 },
    check: (rec, profile) => {
      const cashPlus = entry(rec, 'usbank-cash-plus')
      expect(cashPlus.matchedRule).toBe('two-percent')
      expect(cashPlus.effectiveReturnPct).toBeCloseTo(2)
      if (profile === 'flat') {
        expectSome(rec.notes, /Blue Cash Preferred/)
        expectSome(rec.notes, /Best Buy/)
      }
    },
  },
  {
    name: '#8 Netflix: BCP beats Cash+ 5% streaming',
    purchase: purchase('Netflix', { channel: 'online' }),
    flat: { winner: 'amex-blue-cash-preferred', returnPct: 6 },
    pointsHeavy: { winner: 'amex-blue-cash-preferred', returnPct: 6 },
    check: (rec) => {
      expect(entry(rec, 'usbank-cash-plus').effectiveReturnPct).toBeCloseTo(5)
    },
  },
  {
    name: '#9a Comcast with TV/internet/streaming picked on Cash+',
    purchase: purchase('Comcast', { channel: 'online' }),
    flat: { winner: 'usbank-cash-plus', returnPct: 5 },
    pointsHeavy: { winner: 'usbank-cash-plus', returnPct: 5 },
  },
  {
    name: '#9b Comcast with no Cash+ picks',
    purchase: purchase('Comcast', { channel: 'online' }),
    wallet: (w) =>
      updateCard(w, 'usbank-cash-plus', ({ chosen: _chosen, ...c }) => c),
    flat: { winner: 'sofi-unlimited-2', returnPct: 2 },
    pointsHeavy: { winner: 'chase-freedom-unlimited', returnPct: 2.55 },
    check: (rec) => {
      expect(entry(rec, 'usbank-cash-plus').effectiveReturnPct).toBeCloseTo(1)
    },
  },
  {
    name: "#9c Comcast with last quarter's Cash+ picks",
    purchase: purchase('Comcast', { channel: 'online' }),
    wallet: (w) =>
      updateCard(w, 'usbank-cash-plus', (c) =>
        c.chosen ? { ...c, chosen: { ...c.chosen, period: '2026-Q3' } } : c,
      ),
    flat: { winner: 'sofi-unlimited-2', returnPct: 2 },
    pointsHeavy: { winner: 'chase-freedom-unlimited', returnPct: 2.55 },
    check: (rec) => {
      const cashPlus = entry(rec, 'usbank-cash-plus')
      expect(cashPlus.effectiveReturnPct).toBeCloseTo(1)
      expectSome(cashPlus.warnings, /set for Q3 2026, not the current period/)
    },
  },
  {
    name: '#10 Unknown local business: best catch-all card, low confidence',
    purchase: purchase("Joe's Hardware Santa Monica", { channel: 'in_store' }),
    flat: { winner: 'sofi-unlimited-2', returnPct: 2 },
    pointsHeavy: { winner: 'chase-freedom-unlimited', returnPct: 2.55 },
    check: (rec) => {
      expect(rec.merchant.source).toBe('none')
      expect(rec.merchant.confidence).toBe('low')
      expect(rec.decision?.confidence).toBe('low')
      expectSome(
        rec.warnings,
        /doesn't know .* yet, so these are each card's everyday rates/,
      )
    },
  },
  {
    name: '#11 Stadium: warns it may not count as dining, and who wins if it does',
    purchase: purchase('Dodger Stadium', { channel: 'in_store' }),
    flat: { winner: 'sofi-unlimited-2', returnPct: 2 },
    pointsHeavy: { winner: 'chase-freedom-unlimited', returnPct: 2.55 },
    check: (rec, profile) => {
      expectSome(rec.warnings, /may count as a restaurant instead/)
      if (profile === 'flat') {
        expectSome(rec.warnings, /a restaurant, .*Freedom Unlimited/i)
      }
      expect(rec.warnings.join(' ')).not.toMatch(/Gold/)
    },
  },
  {
    name: "#12 Airline's own site: Platinum 5x",
    purchase: purchase('delta.com', { channel: 'online' }),
    flat: { winner: 'amex-platinum', returnPct: 5 },
    pointsHeavy: { winner: 'amex-platinum', returnPct: 8.5 },
    check: (rec, profile) => {
      const v = PROFILES[profile]
      expect(entry(rec, 'amex-gold').effectiveReturnPct).toBeCloseTo(3 * v.MR)
      expect(
        entry(rec, 'chase-sapphire-preferred').effectiveReturnPct,
      ).toBeCloseTo(2 * v.UR)
    },
  },
  {
    name: '#13 Purchase straddling the BCP cap earns a blended rate',
    purchase: purchase('Whole Foods', { amount: 100, channel: 'in_store' }),
    wallet: (w) =>
      updateCard(w, 'amex-blue-cash-preferred', (c) => ({
        ...c,
        cap_usage: { 'us-supermarkets': { period: '2026', spent: 5950 } },
      })),
    flat: { winner: 'chase-prime-visa', returnPct: 5 },
    pointsHeavy: { winner: 'amex-gold', returnPct: 6.8 },
    check: (rec) => {
      const bcp = entry(rec, 'amex-blue-cash-preferred')
      expect(bcp.effectiveReturnPct).toBeCloseTo(3.5)
      expect(bcp.earned).toBeCloseTo(3.5)
      expectSome(bcp.warnings, /cap/i)
    },
  },
  {
    name: '#14 Card data older than 180 days gets a warning',
    purchase: purchase('Whole Foods', { channel: 'in_store' }),
    catalog: (c) => ({
      ...c,
      cards: c.cards.map((card) =>
        card.id === 'amex-blue-cash-preferred'
          ? { ...card, last_verified: '2026-01-01' }
          : card,
      ),
    }),
    flat: { winner: 'amex-blue-cash-preferred', returnPct: 6 },
    pointsHeavy: { winner: 'amex-gold', returnPct: 6.8 },
    check: (rec) => {
      expectSome(
        entry(rec, 'amex-blue-cash-preferred').warnings,
        /last verified/i,
      )
    },
  },
  ...['Comcast', 'AMC'].map((merchant): GoldenCase => ({
    name: `#15 ${merchant}: the Cash+ combined cap is shared across both picks`,
    purchase: purchase(merchant, { amount: 100, channel: 'in_store' }),
    wallet: (w) =>
      updateCard(w, 'usbank-cash-plus', (c) => ({
        ...c,
        cap_usage: {
          'five-percent-combined': { period: '2026-Q4', spent: 1950 },
        },
      })),
    flat: { winner: 'usbank-cash-plus', returnPct: 3 },
    pointsHeavy: { winner: 'usbank-cash-plus', returnPct: 3 },
  })),
  {
    name: '#18a Freedom Unlimited pools into UR when Sapphire Preferred is held',
    purchase: purchase('Etsy', { channel: 'online' }),
    flat: { winner: 'sofi-unlimited-2', returnPct: 2 },
    pointsHeavy: { winner: 'chase-freedom-unlimited', returnPct: 2.55 },
    check: (rec) => {
      expect(entry(rec, 'chase-freedom-unlimited').currency).toBe('UR')
    },
  },
  {
    name: '#18b Without Sapphire Preferred, Freedom Unlimited is plain cash back',
    purchase: purchase('Etsy', { channel: 'online' }),
    wallet: (w) => ({
      ...w,
      cards: w.cards.filter((c) => c.id !== 'chase-sapphire-preferred'),
    }),
    flat: { winner: 'sofi-unlimited-2', returnPct: 2 },
    pointsHeavy: { winner: 'sofi-unlimited-2', returnPct: 2 },
    check: (rec) => {
      expect(entry(rec, 'chase-freedom-unlimited').currency).toBe('cash')
    },
  },
]

describe('golden cases', () => {
  for (const c of cases) {
    for (const profile of ['flat', 'pointsHeavy'] as const) {
      goldenTest(`${c.name} [${profile}]`, () => {
        const wallet = withProfile(
          (c.wallet ?? ((w) => w))(baseWallet()),
          profile,
        )
        const cat = (c.catalog ?? ((x) => x))(catalog)
        const rec = recommend(cat, wallet, c.purchase)
        const want = c[profile]

        expect(rec.decision?.cardId).toBe(want.winner)
        expect(rec.decision?.effectiveReturnPct).toBeCloseTo(want.returnPct)
        expect(rec.ranked[0]?.cardId).toBe(want.winner)
        c.check?.(rec, profile)
      })
    }
  }
})

describe('golden cases with state', () => {
  goldenTest(
    '#16 Recording $6,000 at Whole Foods on BCP flips the winner',
    () => {
      const wallet = withProfile(baseWallet(), 'flat')
      const wholeFoods = purchase('Whole Foods', { channel: 'in_store' })
      expect(recommend(catalog, wallet, wholeFoods).decision?.cardId).toBe(
        'amex-blue-cash-preferred',
      )

      const after = bookPurchase(catalog, wallet, {
        cardId: 'amex-blue-cash-preferred',
        merchant: 'Whole Foods',
        amount: 6000,
        date: TODAY,
        channel: 'in_store',
      }).wallet
      const bcp = after.cards.find((c) => c.id === 'amex-blue-cash-preferred')
      expect(bcp?.cap_usage['us-supermarkets']).toEqual({
        period: '2026',
        spent: 6000,
      })
      expect(recommend(catalog, after, wholeFoods).decision?.cardId).toBe(
        'chase-prime-visa',
      )
    },
  )

  goldenTest(
    '#15c Spend recorded at a movie theater drains the cap for TV/internet too',
    () => {
      const wallet = withProfile(baseWallet(), 'flat')
      const after = bookPurchase(catalog, wallet, {
        cardId: 'usbank-cash-plus',
        merchant: 'AMC',
        amount: 1950,
        date: TODAY,
        channel: 'in_store',
      }).wallet
      const rec = recommend(
        catalog,
        after,
        purchase('Comcast', { amount: 100, channel: 'online' }),
      )
      expect(entry(rec, 'usbank-cash-plus').effectiveReturnPct).toBeCloseTo(3)
    },
  )
})

describe('#19 rotating categories missing from the data', () => {
  const withFlex = (w: Wallet): Wallet => ({
    ...w,
    cards: [
      ...w.cards,
      {
        id: 'chase-freedom-flex',
        checkout_label: 'Freedom Flex',
        cap_usage: {},
        activated: ['q1-2027-grocery', 'q1-2027-streaming'],
      },
    ],
  })

  goldenTest(
    '#19a a quarter with no rotating categories on file gets a warning',
    () => {
      const wallet = withProfile(withFlex(baseWallet()), 'flat')
      const rec = recommend(
        catalog,
        wallet,
        purchase('Kroger', { channel: 'in_store', date: '2027-07-10' }),
      )
      expectSome(
        rec.warnings,
        /Freedom Flex's rotating categories for Q3 2027 aren't in earnrate's data yet, so it's ranked without them\. .* An earnrate update adds them once Chase announces them\.$/,
      )
      const todo = checklist(catalog, wallet, '2027-07-10')
      expect(todo.map((i) => i.text)).toContain(
        "Freedom Flex's Q3 2027 categories aren't out yet; earnrate adds them once Chase posts them.",
      )
    },
  )

  goldenTest(
    '#19b a quarter whose categories are on file has no warning',
    () => {
      const wallet = withProfile(withFlex(baseWallet()), 'flat')
      const rec = recommend(
        catalog,
        wallet,
        purchase('Kroger', { channel: 'in_store', date: '2027-02-10' }),
      )
      expect(entry(rec, 'chase-freedom-flex').rate).toBe(5)
      expect(rec.warnings.join('\n')).not.toMatch(/rotating/)
    },
  )

  goldenTest('#19c a wallet without a rotating card has no warning', () => {
    const rec = recommend(
      catalog,
      withProfile(baseWallet(), 'flat'),
      purchase('Kroger', { channel: 'in_store', date: '2027-07-10' }),
    )
    expect(rec.warnings.join('\n')).not.toMatch(/rotating/)
  })
})

describe('#17 every card has a known network', () => {
  test('a card file without a network is rejected', () => {
    const card = catalog.cards.find((c) => c.id === 'sofi-unlimited-2')
    const { network: _network, ...withoutNetwork } = card ?? {}
    expect(CardSchema.safeParse(withoutNetwork).success).toBe(false)
  })
})

describe('#20 periods roll over', () => {
  const bcpCapUsed = (period: string) => (w: Wallet) =>
    updateCard(w, 'amex-blue-cash-preferred', (c) => ({
      ...c,
      cap_usage: { 'us-supermarkets': { period, spent: 6000 } },
    }))
  const wholeFoodsOn = (date: string) =>
    purchase('Whole Foods', { channel: 'in_store', date })

  goldenTest("#20a last year's BCP supermarket spending doesn't count", () => {
    const wallet = withProfile(bcpCapUsed('2025')(baseWallet()), 'flat')
    const rec = recommend(catalog, wallet, wholeFoodsOn(TODAY))
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.decision?.effectiveReturnPct).toBeCloseTo(6)
  })

  goldenTest('#20b a full BCP cap still applies on December 31', () => {
    const wallet = withProfile(bcpCapUsed('2026')(baseWallet()), 'flat')
    const rec = recommend(catalog, wallet, wholeFoodsOn('2026-12-31'))
    expect(rec.decision?.cardId).toBe('chase-prime-visa')
    expect(entry(rec, 'amex-blue-cash-preferred').effectiveReturnPct).toBe(1)
  })

  goldenTest('#20c and resets on January 1', () => {
    const wallet = withProfile(bcpCapUsed('2026')(baseWallet()), 'flat')
    const rec = recommend(catalog, wallet, wholeFoodsOn('2027-01-01'))
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.decision?.effectiveReturnPct).toBeCloseTo(6)
  })

  const withCustomCash =
    (period: string, spent: number) =>
    (w: Wallet): Wallet => ({
      ...w,
      cards: [
        ...w.cards,
        {
          id: 'citi-custom-cash',
          activated: [],
          cap_usage: { 'top-category': { period, spent } },
          chosen: {
            period: '2026-10',
            picks: { 'top-category': ['gas-stations'] },
          },
        },
      ],
    })

  goldenTest(
    "#20d Custom Cash's monthly cap: last month's spend doesn't count",
    () => {
      const wallet = withProfile(
        withCustomCash('2026-09', 500)(baseWallet()),
        'flat',
      )
      const rec = recommend(
        catalog,
        wallet,
        purchase('Shell', { channel: 'in_store' }),
      )
      expect(rec.decision?.cardId).toBe('citi-custom-cash')
      expect(rec.decision?.effectiveReturnPct).toBeCloseTo(5)
    },
  )

  goldenTest(
    '#20e a purchase crossing the Custom Cash cap blends 5% and 1%',
    () => {
      const wallet = withProfile(
        withCustomCash('2026-10', 450)(baseWallet()),
        'flat',
      )
      const rec = recommend(
        catalog,
        wallet,
        purchase('Shell', { amount: 100, channel: 'in_store' }),
      )
      const customCash = entry(rec, 'citi-custom-cash')
      expect(customCash.effectiveReturnPct).toBeCloseTo(3)
      expect(customCash.earned).toBeCloseTo(3)
      expectSome(customCash.warnings, /only \$50 is left/)
      expect(rec.decision?.cardId).toBe('chase-sapphire-preferred')
    },
  )
})

describe('#21 Freedom Flex activation', () => {
  const withFlex =
    (activated: string[]) =>
    (w: Wallet): Wallet => ({
      ...w,
      cards: [
        ...w.cards,
        { id: 'chase-freedom-flex', cap_usage: {}, activated },
      ],
    })
  const krogerOn = (date: string) =>
    purchase('Kroger', { channel: 'in_store', date })

  goldenTest(
    '#21a not activated: earns 1x, with the activation deadline',
    () => {
      const wallet = withProfile(withFlex([])(baseWallet()), 'pointsHeavy')
      const rec = recommend(catalog, wallet, krogerOn(TODAY))
      expect(rec.decision?.cardId).toBe('amex-gold')
      const flex = entry(rec, 'chase-freedom-flex')
      expect(flex.matchedRule).toBeNull()
      expectSome(flex.warnings, /Activate this bonus .* by Dec 14, 2026/)
    },
  )

  goldenTest(
    '#21b activated: 5x UR beats Gold when points are worth more',
    () => {
      const wallet = withProfile(
        withFlex(['q4-2026-grocery'])(baseWallet()),
        'pointsHeavy',
      )
      const rec = recommend(catalog, wallet, krogerOn(TODAY))
      expect(rec.decision?.cardId).toBe('chase-freedom-flex')
      expect(rec.decision?.effectiveReturnPct).toBeCloseTo(
        5 * PROFILES.pointsHeavy.UR,
      )
    },
  )

  goldenTest(
    '#21c activated: Walmart is excluded from the grocery bonus',
    () => {
      const wallet = withProfile(
        withFlex(['q4-2026-grocery'])(baseWallet()),
        'pointsHeavy',
      )
      const rec = recommend(
        catalog,
        wallet,
        purchase('Walmart', { channel: 'in_store' }),
      )
      expect(entry(rec, 'chase-freedom-flex').matchedRule).toBeNull()
    },
  )

  goldenTest(
    '#21d activated before the deadline: earns 5x to the end of the quarter',
    () => {
      const wallet = withProfile(
        withFlex(['q4-2026-grocery'])(baseWallet()),
        'pointsHeavy',
      )
      for (const date of ['2026-12-20', '2026-12-31']) {
        const rec = recommend(catalog, wallet, krogerOn(date))
        expect(entry(rec, 'chase-freedom-flex').matchedRule).toBe(
          'q4-2026-grocery',
        )
      }
    },
  )

  goldenTest(
    '#21e past the deadline: no nudge to activate by a date that has passed',
    () => {
      const wallet = withProfile(withFlex([])(baseWallet()), 'pointsHeavy')
      const rec = recommend(catalog, wallet, krogerOn('2026-12-20'))
      const flex = entry(rec, 'chase-freedom-flex')
      expect(flex.matchedRule).toBeNull()
      expect(flex.warnings.join(' ')).not.toMatch(/Activate this bonus/)
      expectSome(flex.warnings, /needed activating by Dec 14, 2026/)
    },
  )

  goldenTest(
    "#21f next quarter's purchase, asked before activation opens: says when it opens",
    () => {
      const wallet = withFlex([])(baseWallet())
      const rec = recommend(
        catalog,
        wallet,
        krogerOn('2027-01-15'),
        undefined,
        {
          today: '2026-11-12',
        },
      )
      const flex = entry(rec, 'chase-freedom-flex')
      expect(flex.matchedRule).toBeNull()
      expectSome(
        flex.warnings,
        /^Activate this bonus with Chase \(it's free\) between Dec 15, 2026 and Mar 14, 2027 to earn 5x Chase Ultimate Rewards here through Mar 31, 2027\.$/,
      )
      const open = recommend(
        catalog,
        wallet,
        krogerOn('2027-01-15'),
        undefined,
        { today: '2026-12-16' },
      )
      expect(entry(open, 'chase-freedom-flex').warnings.join(' ')).not.toMatch(
        /between Dec 15, 2026/,
      )
    },
  )
})

describe('#21g to-do: next quarter opens for activation', () => {
  goldenTest(
    "#21g once next quarter's rules exist, the to-do says when activation opens, beside this quarter's deadline",
    () => {
      const wallet = WalletSchema.parse({
        cards: [{ id: 'chase-freedom-flex', checkout_label: 'Freedom Flex' }],
      })
      const texts = checklist(catalog, wallet, '2026-11-12')
        .filter((i) => i.kind === 'activate')
        .map((i) => i.text)
      expect(texts).toEqual([
        "Activate Freedom Flex's bonus at grocery stores, restaurants and American Red Cross by Dec 14, 2026.",
        "Freedom Flex's Q1 2027 bonus at grocery stores and on select streaming services opens for activation Dec 15, 2026; activate it by Mar 14, 2027.",
      ])
    },
  )
})

describe('#22 abroad', () => {
  goldenTest(
    "#22 U.S.-only Whole Foods and supermarket rates don't apply in London",
    () => {
      for (const profile of ['flat', 'pointsHeavy'] as const) {
        for (const wallet of [baseWallet(), withoutPrime(baseWallet())]) {
          const rec = recommend(
            catalog,
            withProfile(wallet, profile),
            purchase('Whole Foods', { channel: 'in_store', country: 'GB' }),
          )
          const bcp = entry(rec, 'amex-blue-cash-preferred')
          const gold = entry(rec, 'amex-gold')
          const prime = entry(rec, 'chase-prime-visa')
          expect(bcp.matchedRule).toBeNull()
          // 1% base, less Amex's 2.7% foreign transaction fee.
          expect(bcp.effectiveReturnPct).toBeCloseTo(1 - 2.7)
          expect(gold.matchedRule).toBeNull()
          expect(gold.effectiveReturnPct).toBeCloseTo(PROFILES[profile].MR)
          expect(prime.matchedRule).toBeNull()
          expect(prime.effectiveReturnPct).toBeCloseTo(1)
        }
      }
    },
  )
})

goldenTest(
  '#22b Whole Foods in the U.S. without Prime: Prime Visa earns 3%',
  () => {
    const rec = recommend(
      catalog,
      withProfile(withoutPrime(baseWallet()), 'flat'),
      purchase('Whole Foods', { channel: 'in_store' }),
    )
    const prime = entry(rec, 'chase-prime-visa')
    expect(prime.matchedRule).toBe('whole-foods-without-prime')
    expect(prime.effectiveReturnPct).toBeCloseTo(3)
  },
)

describe('#23 spend milestones', () => {
  // IHG One Rewards: "Earn 10,000 bonus points after you spend $15,000 on
  // purchases each calendar year." 3x at restaurants, 2x elsewhere, IHG
  // points at 0.5¢ by default.
  const IHG = 'chase-ihg-one-rewards'
  const withIhg =
    (milestoneUsage?: Record<string, { period: string; spent: number }>) =>
    (w: Wallet): Wallet => ({
      ...w,
      cards: [
        ...w.cards,
        {
          id: IHG,
          cap_usage: {},
          activated: [],
          ...(milestoneUsage ? { milestone_usage: milestoneUsage } : {}),
        },
      ],
    })
  const dinner = (overrides: Partial<Purchase> = {}) =>
    purchase('Chipotle', { amount: 100, channel: 'in_store', ...overrides })
  const flat = (w: Wallet) => withProfile(w, 'flat')

  goldenTest(
    '#23a a purchase that crosses $15,000 earns the 10,000 points on top of its rate',
    () => {
      const wallet = flat(
        withIhg({ 'spend-15k': { period: '2026', spent: 14950 } })(
          baseWallet(),
        ),
      )
      const rec = recommend(catalog, wallet, dinner())
      expect(rec.decision?.cardId).toBe(IHG)
      const ihg = entry(rec, IHG)
      expect(ihg.rate).toBe(3)
      expect(ihg.effectiveReturnPct).toBeCloseTo(1.5)
      expect(ihg.earned).toBeCloseTo(1.5)
      expect(ihg.milestoneBonus).toEqual({ points: 10000, dollars: 50 })
      expect(rec.decision?.effectiveReturnPct).toBeCloseTo(1.5)
      expectSome(
        ihg.reasoning,
        /This purchase reaches the \$15,000 calendar-year spend: 10,000 bonus points, worth about \$50/,
      )
      expectSome(rec.assumptions, /\$14,950.*2026/)
    },
  )

  goldenTest('#23b reaching the threshold exactly counts', () => {
    const wallet = flat(
      withIhg({ 'spend-15k': { period: '2026', spent: 14900 } })(baseWallet()),
    )
    const rec = recommend(catalog, wallet, dinner())
    expect(rec.decision?.cardId).toBe(IHG)
    expect(entry(rec, IHG).milestoneBonus?.points).toBe(10000)
  })

  goldenTest(
    "#23c a purchase that doesn't cross it earns only its rate",
    () => {
      for (const spent of [10000, 15000]) {
        const wallet = flat(
          withIhg({ 'spend-15k': { period: '2026', spent } })(baseWallet()),
        )
        const rec = recommend(catalog, wallet, dinner())
        expect(rec.decision?.cardId).toBe('amex-gold')
        const ihg = entry(rec, IHG)
        expect(ihg.effectiveReturnPct).toBeCloseTo(1.5)
        expect(ihg.earned).toBeCloseTo(1.5)
        expect(ihg.reasoning.join(' ')).not.toMatch(/bonus points/)
      }
    },
  )

  goldenTest("#23d last year's tracked spend doesn't count", () => {
    const wallet = flat(
      withIhg({ 'spend-15k': { period: '2025', spent: 14950 } })(baseWallet()),
    )
    const rec = recommend(catalog, wallet, dinner())
    expect(rec.decision?.cardId).toBe('amex-gold')
    expect(entry(rec, IHG).effectiveReturnPct).toBeCloseTo(1.5)
  })

  goldenTest(
    '#23e with no tracking, or no amount, the answer is unchanged',
    () => {
      const untracked = recommend(
        catalog,
        flat(withIhg()(baseWallet())),
        dinner(),
      )
      expect(untracked.decision?.cardId).toBe('amex-gold')
      expect(entry(untracked, IHG).effectiveReturnPct).toBeCloseTo(1.5)

      const tracked = flat(
        withIhg({ 'spend-15k': { period: '2026', spent: 14950 } })(
          baseWallet(),
        ),
      )
      const noAmount = recommend(catalog, tracked, dinner({ amount: null }))
      expect(noAmount.decision?.cardId).toBe('amex-gold')
      expect(entry(noAmount, IHG).effectiveReturnPct).toBeCloseTo(1.5)
    },
  )

  goldenTest('#23f recording a purchase adds to the milestone spend', () => {
    const wallet = flat(
      withIhg({ 'spend-15k': { period: '2026', spent: 14900 } })(baseWallet()),
    )
    const booked = bookPurchase(catalog, wallet, {
      cardId: IHG,
      merchant: 'Chipotle',
      amount: 200,
      date: TODAY,
      channel: 'in_store',
    })
    const held = booked.wallet.cards.find((c) => c.id === IHG)
    expect(held?.milestone_usage?.['spend-15k']).toEqual({
      period: '2026',
      spent: 15100,
    })
    const next = recommend(catalog, booked.wallet, dinner())
    expect(entry(next, IHG).effectiveReturnPct).toBeCloseTo(1.5)
  })

  goldenTest(
    '#23g simulate_spending counts the points at $20,000 a year, not at $10,000',
    () => {
      const ihgOnly = WalletSchema.parse({ cards: [{ id: IHG }] })
      const yearOf = (dollars: number) =>
        simulateWallet(
          catalog,
          ihgOnly,
          resolveSpendLines(catalog, [
            { merchant: null, category: 'other', monthly: dollars / 12 },
          ]),
          '2027-01-01',
        )
      const twenty = yearOf(20000)
      expect(twenty.rewards).toBeCloseTo(250)
      expectSome(
        twenty.notes,
        /\$15,000 calendar-year spend for 10,000 bonus points/,
      )
      const ten = yearOf(10000)
      expect(ten.rewards).toBeCloseTo(100)
      expect(ten.notes.join(' ')).not.toMatch(/bonus points/)
    },
  )
})

describe('#24 foreign transaction fees', () => {
  // From the issuers' fee tables: Freedom Unlimited and Double Cash charge
  // 3% abroad, Blue Cash Preferred 2.7%; SoFi, Sapphire Preferred, Gold,
  // Platinum and Atmos Summit charge none.
  const etsy = (country: string) =>
    purchase('Etsy', { amount: 100, channel: 'online', country })

  goldenTest(
    '#24a in London, Freedom Unlimited earns the most but loses to its 3% fee',
    () => {
      const rec = recommend(
        catalog,
        withProfile(baseWallet(), 'pointsHeavy'),
        etsy('GB'),
      )
      expect(rec.decision?.cardId).toBe('sofi-unlimited-2')
      expect(rec.decision?.effectiveReturnPct).toBeCloseTo(2)
      const cfu = entry(rec, 'chase-freedom-unlimited')
      expect(cfu.rate).toBe(1.5)
      expect(cfu.effectiveReturnPct).toBeCloseTo(1.5 * 1.7 - 3)
      expect(cfu.foreignFee).toBe(3)
      expectSome(rec.assumptions, /outside the U\.S\./)
    },
  )

  goldenTest(
    '#24b a card with a fee says what it nets; one without, nothing',
    () => {
      const rec = recommend(
        catalog,
        withProfile(baseWallet(), 'pointsHeavy'),
        etsy('GB'),
      )
      expect(entry(rec, 'chase-freedom-unlimited').warnings).toContain(
        'Charges a 3% foreign transaction fee here, so it costs 0.45%.',
      )
      expect(entry(rec, 'amex-blue-cash-preferred').warnings.join(' ')).toMatch(
        /Charges a 2\.7% foreign transaction fee here, so it costs 1\.7%\./,
      )
      expect(entry(rec, 'sofi-unlimited-2').warnings.join(' ')).not.toMatch(
        /foreign transaction/,
      )
      expect(entry(rec, 'sofi-unlimited-2').foreignFee).toBeNull()
    },
  )

  goldenTest('#24c the same purchase in the U.S. keeps its answer', () => {
    const rec = recommend(
      catalog,
      withProfile(baseWallet(), 'pointsHeavy'),
      etsy('US'),
    )
    expect(rec.decision?.cardId).toBe('chase-freedom-unlimited')
    expect(rec.decision?.effectiveReturnPct).toBeCloseTo(2.55)
    expect(rec.ranked.every((r) => r.foreignFee === null)).toBe(true)
    expect(rec.assumptions.join(' ')).not.toMatch(/outside the U\.S\./)
  })

  goldenTest(
    "#24d Atmos Summit's 3x on foreign purchases applies only abroad",
    () => {
      const summit = WalletSchema.parse({
        cards: [{ id: 'bank-of-america-atmos-rewards-summit' }],
      })
      const abroad = entry(
        recommend(catalog, summit, etsy('FR')),
        'bank-of-america-atmos-rewards-summit',
      )
      expect(abroad.matchedRule).toBe('foreign-purchases')
      expect(abroad.rate).toBe(3)
      expect(abroad.foreignFee).toBeNull()
      expect(abroad.reasoning[0]).toContain(
        'earnrate treats the U.S. and its territories as domestic.',
      )
      const home = entry(
        recommend(catalog, summit, etsy('US')),
        'bank-of-america-atmos-rewards-summit',
      )
      expect(home.matchedRule).toBeNull()
      expect(home.rate).toBe(1)
    },
  )

  goldenTest.each(['AS', 'GU', 'MP', 'PR', 'VI'])(
    'Atmos Summit uses everyday rates in %s and foreign rates in France',
    (country) => {
      const id = 'bank-of-america-atmos-rewards-summit'
      for (const memberships of [[], ['bank-of-america-account']]) {
        const member = memberships.length > 0
        const wallet = withProfile(
          WalletSchema.parse({ cards: [{ id }], memberships }),
          'flat',
        )
        const local = recommend(catalog, wallet, purchase('Gap', { country }))
        expect(entry(local, id).rate).toBeCloseTo(member ? 1.1 : 1)
        expect(entry(local, id).matchedRule).toBe(
          member ? 'everything-else-with-boa-account' : null,
        )
        const foreign = recommend(
          catalog,
          wallet,
          purchase('Gap', { country: 'FR' }),
        )
        expect(entry(foreign, id).rate).toBeCloseTo(member ? 3.3 : 3)
        expect(local.assumptions).toContain(
          "In U.S. territories, foreign fees count unless a bank's terms rule them out.",
        )
      }
    },
  )

  goldenTest('the Guam Gap ranking counts the Summit everyday rate', () => {
    const summit = 'bank-of-america-atmos-rewards-summit'
    const result = exploreCards(
      catalog,
      {
        merchant: 'Gap',
        category: null,
        amount: null,
        channel: null,
        date: TODAY,
        country: 'GU',
      },
      {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: withProfile(WalletSchema.parse({}), 'flat').valuations,
      },
    )
    expect(result.ranked[0]?.cardId).not.toBe(summit)
    expect(
      result.ranked.find((r) => r.cardId === summit)?.effectiveReturnPct,
    ).toBeCloseTo(1)
  })

  goldenTest('#24e the cheat sheet has an Abroad line, net of fees', () => {
    const sheet = cheatSheet(catalog, withProfile(baseWallet(), 'flat'), TODAY)
    expect(sheet.rows.find((r) => r.label === 'Abroad')).toMatchObject({
      cardId: 'sofi-unlimited-2',
      effectiveReturnPct: 2,
    })

    const allCharge = WalletSchema.parse({
      cards: [
        { id: 'chase-freedom-unlimited' },
        { id: 'amex-blue-cash-preferred' },
      ],
    })
    const abroad = cheatSheet(catalog, allCharge, TODAY).rows.find(
      (r) => r.label === 'Abroad',
    )
    expect(abroad?.cardId).toBe('chase-freedom-unlimited')
    expect(abroad?.effectiveReturnPct).toBeCloseTo(1.5 - 3)
    expect(abroad?.note).toBe(
      'Every card here charges a foreign transaction fee abroad. With its 3% fee, this one costs the least: 1.5% of what you spend.',
    )
    expect(abroad?.note?.match(/foreign transaction fee/g)).toHaveLength(1)
    expect(allChargeAbroadText(1, 0.5)).toBe(
      'Every card here charges a foreign transaction fee abroad. With its 1% fee, this one nets the most: 0.5% of what you spend.',
    )
    expect(allChargeAbroadText(3, 0)).toBe(
      'Every card here charges a foreign transaction fee abroad. With its 3% fee, this one about breaks even, and no other card here does better.',
    )
  })
})

describe('#25 streaming bonuses follow each issuer’s list', () => {
  const wallet = WalletSchema.parse({
    cards: [
      { id: 'amex-blue-cash-preferred' },
      { id: 'chase-united-quest' },
      { id: 'chase-ihg-one-rewards' },
    ],
  })
  const ruleAt = (merchant: string, cardId: string) =>
    entry(recommend(catalog, wallet, purchase(merchant)), cardId).matchedRule

  goldenTest('#25a Showtime: on Chase’s list, not on Amex’s', () => {
    expect(ruleAt('Showtime', 'amex-blue-cash-preferred')).toBeNull()
    expect(ruleAt('Showtime', 'chase-united-quest')).toBe('streaming')
    expect(ruleAt('Showtime', 'chase-ihg-one-rewards')).toBe(
      'streaming-through-2026',
    )
  })

  goldenTest('#25b Starz and Audible: on Amex’s list, not on Chase’s', () => {
    for (const merchant of ['Starz', 'Audible']) {
      expect(ruleAt(merchant, 'amex-blue-cash-preferred')).toBe('us-streaming')
      expect(ruleAt(merchant, 'chase-united-quest')).toBeNull()
      expect(ruleAt(merchant, 'chase-ihg-one-rewards')).toBeNull()
    }
  })

  goldenTest(
    '#25c IHG’s bills rate still covers internet and utilities',
    () => {
      expect(ruleAt('Comcast', 'chase-ihg-one-rewards')).toBe(
        'bills-through-2026',
      )
    },
  )
})

goldenTest(
  "#26 BJ's alone is the warehouse club; the restaurant keeps its names",
  () => {
    const id = (q: string) => resolveMerchant(catalog, q, null).merchantId
    for (const q of ['BJs', "BJ's", 'BJ’s', 'bjs'])
      expect(id(q)).toBe('bjs-wholesale-club')
    expect(id("BJ's Restaurant")).toBe('bjs-restaurant')
    expect(id('bjs brewhouse')).toBe('bjs-restaurant')
    expect(id('bjs gas')).toBe('bjs-gas')
  },
)

describe('#26 new cards', () => {
  const wallet = (cards: object[]) =>
    withProfile(WalletSchema.parse({ cards }), 'flat')

  goldenTest('#26a Hilton Surpass earns 12x at Hilton, 4.8% at 0.4¢', () => {
    const rec = recommend(
      catalog,
      wallet([{ id: 'amex-hilton-honors-surpass' }, { id: 'amex-gold' }]),
      purchase('Hilton', { amount: 200, channel: 'in_store' }),
    )
    expect(rec.decision?.cardId).toBe('amex-hilton-honors-surpass')
    const surpass = entry(rec, 'amex-hilton-honors-surpass')
    expect(surpass.rate).toBe(12)
    expect(surpass.effectiveReturnPct).toBeCloseTo(4.8)
    expect(entry(rec, 'amex-gold').effectiveReturnPct).toBeCloseTo(1)
  })

  goldenTest(
    "#26b Bonvoy Bevy's 4x stops at $15,000 of restaurants and supermarkets",
    () => {
      const rec = recommend(
        catalog,
        wallet([
          {
            id: 'amex-marriott-bonvoy-bevy',
            cap_usage: {
              'dining-and-supermarkets': { period: '2026', spent: 14950 },
            },
          },
        ]),
        purchase('Chipotle', { amount: 100, channel: 'in_store' }),
      )
      const bevy = entry(rec, 'amex-marriott-bonvoy-bevy')
      expect(bevy.rate).toBeCloseTo(3)
      expect(bevy.effectiveReturnPct).toBeCloseTo(1.5)
    },
  )

  goldenTest('#26c Delta SkyMiles Platinum earns 3x at Delta, Gold 2x', () => {
    const delta = purchase('Delta', { amount: 400, channel: 'online' })
    const platinum = recommend(
      catalog,
      wallet([{ id: 'amex-delta-skymiles-platinum' }]),
      delta,
    )
    expect(entry(platinum, 'amex-delta-skymiles-platinum').rate).toBe(3)
    expect(platinum.decision?.effectiveReturnPct).toBeCloseTo(3)
    const gold = recommend(
      catalog,
      wallet([{ id: 'amex-delta-skymiles-gold' }]),
      delta,
    )
    expect(entry(gold, 'amex-delta-skymiles-gold').rate).toBe(2)
  })

  goldenTest(
    "#26d Discover it: Q4 2026's 5% at restaurants once activated, 1% before",
    () => {
      const dinner = purchase('Chipotle', { channel: 'in_store' })
      const activated = recommend(
        catalog,
        wallet([
          { id: 'discover-it-cash-back', activated: ['q4-2026-restaurants'] },
        ]),
        dinner,
      )
      expect(activated.decision?.effectiveReturnPct).toBeCloseTo(5)
      const not = entry(
        recommend(catalog, wallet([{ id: 'discover-it-cash-back' }]), dinner),
        'discover-it-cash-back',
      )
      expect(not.effectiveReturnPct).toBeCloseTo(1)
      expectSome(not.warnings, /Activate this bonus/)
      const unposted = recommend(
        catalog,
        wallet([{ id: 'discover-it-cash-back' }]),
        purchase('Chipotle', { channel: 'in_store', date: '2027-04-15' }),
      )
      expectSome(unposted.warnings, /rotating categories for Q2 2027/)
    },
  )

  goldenTest(
    "#26d2 Discover it: Q1 2027's 5% at grocery, home improvement and department stores, not Walmart",
    () => {
      const held = wallet([
        {
          id: 'discover-it-cash-back',
          activated: [
            'q1-2027-grocery',
            'q1-2027-home-improvement',
            'q1-2027-department-stores',
          ],
        },
      ])
      const on = (store: string) =>
        recommend(
          catalog,
          held,
          purchase(store, { channel: 'in_store', date: '2027-01-15' }),
        ).decision?.effectiveReturnPct
      expect(on('Kroger')).toBeCloseTo(5)
      expect(on('Home Depot')).toBeCloseTo(5)
      expect(on("Macy's")).toBeCloseTo(5)
      expect(on('Walmart')).toBeCloseTo(1)
    },
  )

  goldenTest('#26e Quicksilver earns 1.5% everywhere else', () => {
    const rec = recommend(
      catalog,
      wallet([{ id: 'capital-one-quicksilver' }]),
      purchase("Joe's Hardware Santa Monica", { channel: 'in_store' }),
    )
    expect(rec.decision?.effectiveReturnPct).toBeCloseTo(1.5)
  })
})

describe('#27 new cards', () => {
  const wallet = (cards: object[], memberships: string[] = []) =>
    withProfile(WalletSchema.parse({ cards, memberships }), 'flat')

  goldenTest("#27a Altitude Go's 4x dining stops at $2,000 a quarter", () => {
    const dinner = purchase('Chipotle', { amount: 100, channel: 'in_store' })
    const fresh = entry(
      recommend(catalog, wallet([{ id: 'usbank-altitude-go' }]), dinner),
      'usbank-altitude-go',
    )
    expect(fresh.rate).toBe(4)
    expect(fresh.effectiveReturnPct).toBeCloseTo(4)
    const nearCap = entry(
      recommend(
        catalog,
        wallet([
          {
            id: 'usbank-altitude-go',
            cap_usage: { dining: { period: '2026-Q4', spent: 1950 } },
          },
        ]),
        dinner,
      ),
      'usbank-altitude-go',
    )
    expect(nearCap.effectiveReturnPct).toBeCloseTo(2.5)
  })

  goldenTest(
    '#27b Premium Rewards earns 2x on dining, 3x with Preferred Honors',
    () => {
      const dinner = purchase('Chipotle', { amount: 50, channel: 'in_store' })
      const plain = recommend(
        catalog,
        wallet([{ id: 'bank-of-america-premium-rewards' }]),
        dinner,
      )
      expect(plain.decision?.effectiveReturnPct).toBeCloseTo(2)
      const honors = recommend(
        catalog,
        wallet(
          [{ id: 'bank-of-america-premium-rewards' }],
          ['bofa-rewards-preferred-honors'],
        ),
        dinner,
      )
      expect(honors.decision?.effectiveReturnPct).toBeCloseTo(3)
    },
  )

  goldenTest(
    "#27c Business Gold's 4x needs restaurants in its top two categories",
    () => {
      const dinner = purchase('Chipotle', { amount: 60, channel: 'in_store' })
      const picked = recommend(
        catalog,
        wallet([
          {
            id: 'amex-business-gold',
            chosen: {
              period: '2026-10',
              picks: { 'top-two': ['us-restaurants', 'transit'] },
            },
          },
        ]),
        dinner,
      )
      expect(entry(picked, 'amex-business-gold').rate).toBe(4)
      const notPicked = recommend(
        catalog,
        wallet([
          {
            id: 'amex-business-gold',
            chosen: {
              period: '2026-10',
              picks: { 'top-two': ['us-advertising', 'transit'] },
            },
          },
        ]),
        dinner,
      )
      expect(entry(notPicked, 'amex-business-gold').rate).toBe(1)
    },
  )

  goldenTest(
    "#27d Citi Strata's Self-Select Category starts on streaming",
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'citi-strata' }]),
        purchase('Netflix', { amount: 20, channel: 'online' }),
      )
      expect(entry(rec, 'citi-strata').rate).toBe(3)
    },
  )
})

describe('#28 first-year rates', () => {
  const wallet = (cards: object[], memberships: string[] = []) =>
    withProfile(WalletSchema.parse({ cards, memberships }), 'flat')
  const discover = (extra: object = {}) => ({
    id: 'discover-it-cash-back',
    activated: ['q4-2026-restaurants'],
    ...extra,
  })
  const customized = (extra: object = {}) => ({
    id: 'bank-of-america-customized-cash-rewards',
    chosen: { period: '2026', picks: { 'three-percent': ['dining'] } },
    ...extra,
  })
  const dinner = purchase('Chipotle', { amount: 100, channel: 'in_store' })

  goldenTest(
    '#28a Discover it inside Cashback Match: every rate doubles, named with its end date',
    () => {
      const rec = recommend(
        catalog,
        wallet([discover({ opened: '2026-03-04' })]),
        dinner,
      )
      const it = entry(rec, 'discover-it-cash-back')
      expect(it.rate).toBeCloseTo(10)
      expect(it.earned).toBeCloseTo(10)
      expectSome(
        it.reasoning,
        /^10% cash back in your first year, through Mar 3, 2027; 5% cash back after that\./,
      )
      const hardware = entry(
        recommend(
          catalog,
          wallet([discover({ opened: '2026-03-04' })]),
          purchase("Joe's Hardware Santa Monica", { channel: 'in_store' }),
        ),
        'discover-it-cash-back',
      )
      expect(hardware.rate).toBeCloseTo(2)
      expectSome(
        hardware.reasoning,
        /^1% cash back, its everyday rate \(no bonus here\)\./,
      )
      expectSome(
        hardware.reasoning,
        /^2% cash back in your first year, through Mar 3, 2027; 1% cash back after that\.$/,
      )
      const unactivated = entry(
        recommend(
          catalog,
          wallet([discover({ opened: '2026-03-04', activated: [] })]),
          dinner,
        ),
        'discover-it-cash-back',
      )
      expectSome(
        unactivated.warnings,
        /^Activate this bonus with Discover \(it's free\) now to earn 10% cash back here through Dec 31, 2026: the 10% counts only from the day you activate\.$/,
      )
    },
  )

  goldenTest(
    '#28b Discover it: past the $1,500 quarterly cap the doubled 1% applies',
    () => {
      const rec = recommend(
        catalog,
        wallet([discover({ opened: '2026-03-04' })]),
        purchase('Chipotle', { amount: 2000, channel: 'in_store' }),
      )
      // $1,500 at 10%, $500 at 2%.
      expect(entry(rec, 'discover-it-cash-back').rate).toBeCloseTo(8)
    },
  )

  goldenTest(
    '#28c Discover it after its first 365 days, and on the last day of them',
    () => {
      const last = recommend(
        catalog,
        wallet([discover({ opened: '2025-12-31' })]),
        purchase('Chipotle', { channel: 'in_store', date: '2026-12-30' }),
      )
      expect(entry(last, 'discover-it-cash-back').rate).toBeCloseTo(10)
      const after = recommend(
        catalog,
        wallet([discover({ opened: '2025-12-31' })]),
        purchase('Chipotle', { channel: 'in_store', date: '2026-12-31' }),
      )
      const it = entry(after, 'discover-it-cash-back')
      expect(it.rate).toBeCloseTo(5)
      expect(it.reasoning.join(' ')).not.toMatch(/first year/)
      expect(after.assumptions.join(' ')).not.toMatch(/first-year rate/)
    },
  )

  goldenTest(
    '#28d Discover it with no opening date: standard rates, and the date is asked for',
    () => {
      const rec = recommend(catalog, wallet([discover()]), dinner)
      expect(entry(rec, 'discover-it-cash-back').rate).toBeCloseTo(5)
      expectSome(
        rec.assumptions,
        /^A first-year rate may apply on Discover it Cash Back: 10% cash back here in an account's first year, instead of the 5% cash back it's ranked at\. Give the card's opening date if it opened in the last year\.$/,
      )
    },
  )

  goldenTest("#28e a welcome bonus's opening date counts too", () => {
    const rec = recommend(
      catalog,
      wallet([discover({ bonus: { opened: '2026-09-01', spent: 100 } })]),
      dinner,
    )
    expect(entry(rec, 'discover-it-cash-back').rate).toBeCloseTo(10)
  })

  goldenTest(
    '#28f Customized Cash inside its first year: 6% in the choice category',
    () => {
      const rec = recommend(
        catalog,
        wallet([customized({ opened: '2026-03-04' })]),
        dinner,
      )
      const it = entry(rec, 'bank-of-america-customized-cash-rewards')
      expect(it.rate).toBeCloseTo(6)
      expectSome(
        it.reasoning,
        /^6% cash back in your first year, through Mar 3, 2027; 3% cash back after that\./,
      )
      const grocery = recommend(
        catalog,
        wallet([customized({ opened: '2026-03-04' })]),
        purchase('Safeway', { channel: 'in_store' }),
      )
      expect(
        entry(grocery, 'bank-of-america-customized-cash-rewards').rate,
      ).toBeCloseTo(2)
    },
  )

  goldenTest(
    '#28g Customized Cash: the extra 3% gets no BofA Rewards bonus',
    () => {
      const rec = recommend(
        catalog,
        wallet([customized({ opened: '2026-03-04' })], ['bofa-rewards-member']),
        dinner,
      )
      // 3% × 1.1 + 3%.
      expect(
        entry(rec, 'bank-of-america-customized-cash-rewards').rate,
      ).toBeCloseTo(6.3)
    },
  )

  goldenTest(
    '#28h Customized Cash: the extra 3% stays inside the $2,500 quarterly cap',
    () => {
      const rec = recommend(
        catalog,
        wallet([
          customized({
            opened: '2026-03-04',
            cap_usage: {
              'three-and-two-percent-combined': {
                period: '2026-Q4',
                spent: 2400,
              },
            },
          }),
        ]),
        purchase('Chipotle', { amount: 200, channel: 'in_store' }),
      )
      // $100 at 6%, $100 at 1%.
      expect(
        entry(rec, 'bank-of-america-customized-cash-rewards').rate,
      ).toBeCloseTo(3.5)
    },
  )

  goldenTest('#28i Customized Cash after its first year: 3%', () => {
    const rec = recommend(
      catalog,
      wallet([customized({ opened: '2025-10-01' })]),
      dinner,
    )
    const it = entry(rec, 'bank-of-america-customized-cash-rewards')
    expect(it.rate).toBeCloseTo(3)
    expect(rec.assumptions.join(' ')).not.toMatch(/first-year rate/)
  })

  goldenTest(
    '#28j Customized Cash with no opening date: 3%, and the date is asked for',
    () => {
      const rec = recommend(catalog, wallet([customized()]), dinner)
      expect(
        entry(rec, 'bank-of-america-customized-cash-rewards').rate,
      ).toBeCloseTo(3)
      expectSome(
        rec.assumptions,
        /^A first-year rate may apply on Bank of America Customized Cash Rewards: 6% cash back here/,
      )
    },
  )

  goldenTest(
    "#28k no date line for a first-year rate that wouldn't change the pick",
    () => {
      const rec = recommend(
        catalog,
        wallet([customized(), { id: 'citi-double-cash' }]),
        purchase('Safeway', { channel: 'in_store' }),
      )
      expect(rec.assumptions.join(' ')).not.toMatch(/first-year rate/)
    },
  )
})

describe('#29 new cards', () => {
  const wallet = (cards: object[]) =>
    withProfile(WalletSchema.parse({ cards }), 'flat')

  goldenTest(
    '#29a Hilton Honors Business: 12x at Hilton, 5x elsewhere to $100,000 a year, then 3x',
    () => {
      const hilton = entry(
        recommend(
          catalog,
          wallet([{ id: 'amex-hilton-honors-business' }]),
          purchase('Hilton', { amount: 300, channel: 'in_store' }),
        ),
        'amex-hilton-honors-business',
      )
      expect(hilton.rate).toBe(12)
      expect(hilton.effectiveReturnPct).toBeCloseTo(4.8)
      const hardware = purchase("Joe's Hardware Santa Monica", {
        amount: 100,
        channel: 'in_store',
      })
      const fresh = entry(
        recommend(
          catalog,
          wallet([{ id: 'amex-hilton-honors-business' }]),
          hardware,
        ),
        'amex-hilton-honors-business',
      )
      expect(fresh.rate).toBe(5)
      expect(fresh.effectiveReturnPct).toBeCloseTo(2)
      const straddling = entry(
        recommend(
          catalog,
          wallet([
            {
              id: 'amex-hilton-honors-business',
              cap_usage: {
                'everyday-purchases': { period: '2026', spent: 99950 },
              },
            },
          ]),
          hardware,
        ),
        'amex-hilton-honors-business',
      )
      expect(straddling.effectiveReturnPct).toBeCloseTo(1.6)
    },
  )

  goldenTest(
    '#29b JetBlue Plus: 6x at JetBlue, 2x at supermarkets, 1x at Walmart',
    () => {
      const card = (merchant: string) =>
        entry(
          recommend(
            catalog,
            wallet([{ id: 'barclays-jetblue-plus' }]),
            purchase(merchant, { amount: 100, channel: 'in_store' }),
          ),
          'barclays-jetblue-plus',
        )
      expect(card('JetBlue').rate).toBe(6)
      expect(card('Safeway').rate).toBe(2)
      expect(card('Walmart').rate).toBe(1)
    },
  )

  goldenTest(
    '#29c Spark Cash Plus: 5% on hotels through Capital One Business Travel, 2% elsewhere',
    () => {
      const card = (merchant: string) =>
        entry(
          recommend(
            catalog,
            wallet([{ id: 'capital-one-spark-cash-plus' }]),
            purchase(merchant, { amount: 500, channel: 'online' }),
          ),
          'capital-one-spark-cash-plus',
        ).effectiveReturnPct
      expect(card('Capital One Business Travel hotel')).toBeCloseTo(5)
      expect(card('Hilton')).toBeCloseTo(2)
    },
  )

  goldenTest(
    '#29d Delta SkyMiles Blue: 2x at restaurants, 1x at supermarkets',
    () => {
      const card = (merchant: string) =>
        entry(
          recommend(
            catalog,
            wallet([{ id: 'amex-delta-skymiles-blue' }]),
            purchase(merchant, { amount: 50, channel: 'in_store' }),
          ),
          'amex-delta-skymiles-blue',
        ).rate
      expect(card('Chipotle')).toBe(2)
      expect(card('Delta')).toBe(2)
      expect(card('Safeway')).toBe(1)
    },
  )

  goldenTest(
    '#29e Bilt Palladium earns 2x everywhere, 4x on Bilt Travel hotels',
    () => {
      const card = (merchant: string) =>
        entry(
          recommend(
            catalog,
            wallet([{ id: 'bilt-palladium' }]),
            purchase(merchant, { amount: 200, channel: 'online' }),
          ),
          'bilt-palladium',
        ).rate
      expect(card('Hotel through Bilt Travel')).toBe(4)
      expect(card("Joe's Hardware Santa Monica")).toBe(2)
    },
  )
})

describe('#30 how a purchase is paid', () => {
  const wallet = (cards: object[]) =>
    withProfile(WalletSchema.parse({ cards }), 'flat')
  const PAYPAL = 'paypal-cashback-mastercard'
  const APPLE = 'apple-card'
  const rateAt = (
    cardId: string,
    merchant: string,
    extra: Partial<Omit<Purchase, 'merchant'>> = {},
  ) =>
    entry(
      recommend(
        catalog,
        wallet([{ id: cardId }]),
        purchase(merchant, { amount: 100, ...extra }),
      ),
      cardId,
    )

  goldenTest(
    '#30a PayPal Cashback: 3% through PayPal checkout online, 1.5% otherwise',
    () => {
      const checkout = rateAt(PAYPAL, 'etsy.com', { payment: 'paypal' })
      expect(checkout.rate).toBe(3)
      expect(checkout.earned).toBeCloseTo(3)
      expect(checkout.matchedRule).toBe('paypal-checkout')
      expect(rateAt(PAYPAL, 'Etsy', { payment: 'paypal' }).rate).toBe(3)
      expect(rateAt(PAYPAL, 'etsy.com', { payment: 'card' }).rate).toBe(1.5)
      expect(
        rateAt(PAYPAL, 'Target', { payment: 'paypal', channel: 'in_store' })
          .rate,
      ).toBe(1.5)
    },
  )

  goldenTest(
    '#30b PayPal Cashback with the payment unknown: 1.5%, and the 3% is an assumption line',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: PAYPAL }, { id: 'citi-double-cash' }]),
        purchase('etsy.com', { amount: 100 }),
      )
      expect(rec.decision?.cardId).toBe('citi-double-cash')
      expect(entry(rec, PAYPAL).rate).toBe(1.5)
      expect(rec.assumptions).toContain(
        "Through PayPal checkout, PayPal Cashback Mastercard would earn 3% cash back here, instead of the 1.5% cash back it's ranked at. Say how you're paying to count it.",
      )
      const told = recommend(
        catalog,
        wallet([{ id: PAYPAL }, { id: 'citi-double-cash' }]),
        purchase('etsy.com', { amount: 100, payment: 'paypal' }),
      )
      expect(told.decision?.cardId).toBe(PAYPAL)
      expectSome(
        told.assumptions,
        /^Counts this as paid through PayPal checkout/,
      )
      expect(told.assumptions.join(' ')).not.toMatch(/would earn/)
    },
  )

  goldenTest(
    '#30c Apple Card: 2% with Apple Pay, 1% with the card, never Apple Pay by assumption',
    () => {
      const grocery = (payment?: Purchase['payment']) =>
        rateAt(APPLE, 'Safeway', {
          channel: 'in_store',
          ...(payment === undefined ? {} : { payment }),
        }).rate
      expect(grocery()).toBe(1)
      expect(grocery(null)).toBe(1)
      expect(grocery('card')).toBe(1)
      expect(grocery('google-pay')).toBe(1)
      expect(grocery('apple-pay')).toBe(2)
    },
  )

  goldenTest(
    '#30d Apple Card: 3% at Apple however it is paid, 3% at Nike and Walgreens only with Apple Pay',
    () => {
      expect(rateAt(APPLE, 'APPLE.COM/BILL', { payment: 'card' }).rate).toBe(3)
      expect(
        rateAt(APPLE, 'Apple App Store', { payment: 'apple-pay' }).rate,
      ).toBe(3)
      expect(rateAt(APPLE, 'Apple Store').rate).toBe(3)
      expect(rateAt(APPLE, 'Apple Store', { payment: 'card' }).rate).toBe(3)
      expect(rateAt(APPLE, 'Nike', { payment: 'apple-pay' }).rate).toBe(3)
      expect(rateAt(APPLE, 'Walgreens', { payment: 'apple-pay' }).rate).toBe(3)
      expect(rateAt(APPLE, 'Nike', { payment: 'card' }).rate).toBe(1)
      // The merchant 3% is U.S. only; abroad, Apple Pay earns 2% with no fee.
      const abroad = rateAt(APPLE, 'Nike', {
        payment: 'apple-pay',
        country: 'FR',
      })
      expect(abroad.rate).toBe(2)
      expect(abroad.effectiveReturnPct).toBe(2)
      expect(abroad.foreignFee).toBeNull()
    },
  )

  goldenTest(
    '#30e the Apple Pay line appears only where it would change the pick or raise the winner',
    () => {
      const cards = wallet([{ id: APPLE }, { id: 'citi-double-cash' }])
      const nike = recommend(catalog, cards, purchase('Nike'))
      expect(nike.decision?.cardId).toBe('citi-double-cash')
      expect(nike.assumptions).toContain(
        "With Apple Pay, Apple Card would earn 3% cash back here, instead of the 1% cash back it's ranked at. Say how you're paying to count it.",
      )
      // 2% with Apple Pay only ties Double Cash's 2%.
      const grocery = recommend(catalog, cards, purchase('Safeway'))
      expect(grocery.assumptions.join(' ')).not.toMatch(/Apple Pay/)
      const alone = recommend(
        catalog,
        wallet([{ id: APPLE }]),
        purchase('Safeway'),
      )
      expectSome(alone.assumptions, /^With Apple Pay, Apple Card would earn 2%/)
    },
  )

  goldenTest(
    '#30f a rule can exclude a way of paying: it still applies when the payment is unknown',
    () => {
      const card = CardSchema.parse({
        id: 'test-no-paypal',
        name: 'Test No PayPal',
        issuer: 'chase',
        network: 'visa',
        currency: 'cash',
        last_verified: TODAY,
        verified_by: 'test',
        source_urls: ['https://example.com/'],
        base_rate: 1,
        foreign_transaction_fee: 0,
        rules: [
          {
            id: 'dining',
            match: { categories: ['dining'] },
            exclude: { payment: ['paypal'] },
            rate: 4,
          },
        ],
      })
      const withCard = { ...catalog, cards: [...catalog.cards, card] }
      const rate = (payment: PaymentMethod | null) =>
        entry(
          recommend(
            withCard,
            wallet([{ id: card.id }]),
            purchase('Chipotle', { payment }),
          ),
          card.id,
        ).rate
      expect(rate(null)).toBe(4)
      expect(rate('apple-pay')).toBe(4)
      expect(rate('paypal')).toBe(1)
    },
  )

  goldenTest(
    '#30g the cheat sheet and simulations use rates without a way of paying, and say so',
    () => {
      const cards = wallet([{ id: APPLE }, { id: PAYPAL }])
      const sheet = cheatSheet(catalog, cards, TODAY)
      expect(sheet.notes).toContain(
        "Rates with Apple Pay or through PayPal checkout (Apple Card and PayPal Cashback Mastercard) aren't counted: this ranks each card by what it earns however you pay.",
      )
      expect(
        sheet.rows.find((r) => r.label === 'Groceries')?.effectiveReturnPct,
      ).toBe(1.5)
      const year = simulateWallet(
        catalog,
        wallet([{ id: APPLE }]),
        resolveSpendLines(catalog, [
          { merchant: null, category: 'grocery.supermarket', monthly: 100 },
        ]),
        '2027-01-01',
      )
      expect(year.rewards).toBeCloseTo(12)
      expectSome(
        year.notes,
        /^Rates with Apple Pay \(Apple Card\) aren't counted/,
      )
    },
  )
})

describe('#31 credit union and fintech cards', () => {
  const wallet = (cards: object[], memberships: string[] = []) =>
    withProfile(WalletSchema.parse({ cards, memberships }), 'flat')
  const rateAt = (cardId: string, merchant: string) =>
    entry(
      recommend(
        catalog,
        wallet([{ id: cardId }]),
        purchase(merchant, { amount: 100, channel: 'in_store' }),
      ),
      cardId,
    ).rate

  goldenTest(
    '#31a Caltech EFCU Platinum Mastercard earns nothing, but has no foreign transaction fee',
    () => {
      const cards = wallet([
        { id: 'caltech-efcu-platinum-mastercard' },
        { id: 'citi-double-cash' },
      ])
      const etsy = (country: string) =>
        purchase('Etsy', { amount: 100, channel: 'online', country })
      const home = recommend(catalog, cards, etsy('US'))
      expect(home.decision?.cardId).toBe('citi-double-cash')
      expect(home.decision?.effectiveReturnPct).toBeCloseTo(2)
      expect(entry(home, 'caltech-efcu-platinum-mastercard').rate).toBe(0)
      const abroad = recommend(catalog, cards, etsy('GB'))
      expect(abroad.decision?.cardId).toBe('caltech-efcu-platinum-mastercard')
      expect(abroad.decision?.effectiveReturnPct).toBeCloseTo(0)
      expect(entry(abroad, 'citi-double-cash').effectiveReturnPct).toBeCloseTo(
        2 - 3,
      )
    },
  )

  goldenTest(
    '#31b Smartly: 2% without a tier, 3% at the 50% tier on the first $10,000 a billing cycle',
    () => {
      const etsy = purchase('Etsy', { amount: 100, channel: 'online' })
      const smartly = (cards: object[], memberships: string[] = []) =>
        entry(
          recommend(catalog, wallet(cards, memberships), etsy),
          'usbank-smartly',
        ).effectiveReturnPct
      expect(smartly([{ id: 'usbank-smartly' }])).toBeCloseTo(2)
      expect(
        smartly([{ id: 'usbank-smartly' }], ['usbank-smartly-50']),
      ).toBeCloseTo(3)
      const nearCap = [
        {
          id: 'usbank-smartly',
          cap_usage: {
            'smartly-earning-bonus': { period: '2026-10', spent: 9950 },
          },
        },
      ]
      expect(smartly(nearCap, ['usbank-smartly-50'])).toBeCloseTo(
        (50 * 3 + 50 * 2) / 100,
      )
    },
  )

  goldenTest(
    '#31c Verizon Visa: 4% on gas, supermarkets, dining and Verizon devices; 1% on the Verizon bill',
    () => {
      expect(rateAt('verizon-visa-card', 'Shell')).toBe(4)
      expect(rateAt('verizon-visa-card', 'Safeway')).toBe(4)
      expect(rateAt('verizon-visa-card', 'Chipotle')).toBe(4)
      expect(rateAt('verizon-visa-card', 'Verizon store')).toBe(4)
      expect(rateAt('verizon-visa-card', 'Verizon')).toBe(1)
    },
  )

  goldenTest(
    '#31d Navy Federal More Rewards: 3X at supermarkets, gas and restaurants, 1X at Walmart',
    () => {
      expect(rateAt('navy-federal-more-rewards-amex', 'Safeway')).toBe(3)
      expect(rateAt('navy-federal-more-rewards-amex', 'Shell')).toBe(3)
      expect(rateAt('navy-federal-more-rewards-amex', 'Chipotle')).toBe(3)
      expect(rateAt('navy-federal-more-rewards-amex', 'Walmart')).toBe(1)
    },
  )

  goldenTest(
    '#31e Venmo: 3% on dining and at movie theaters, 1% at supermarkets',
    () => {
      expect(rateAt('venmo-credit-card', 'Chipotle')).toBe(3)
      expect(rateAt('venmo-credit-card', 'AMC Theatres')).toBe(3)
      expect(rateAt('venmo-credit-card', 'Safeway')).toBe(1)
    },
  )
})

describe('#32 merchant statement credits', () => {
  const lululemon = (amount: number | null = 100) =>
    purchase('Lululemon', { amount, channel: 'in_store' })
  const wallet = (platinum: object = {}) =>
    withProfile(
      WalletSchema.parse({
        cards: [
          { id: 'amex-platinum', ...platinum },
          { id: 'citi-double-cash' },
        ],
      }),
      'flat',
    )
  const enrolled = (used?: number) => ({
    enrolled: ['lululemon'],
    ...(used === undefined
      ? {}
      : { credit_usage: { lululemon: { period: '2026-Q4', used } } }),
  })

  goldenTest(
    '#32a Lululemon with no wallet: the credit group first, then the ranking by rate',
    () => {
      const r = exploreCards(
        catalog,
        {
          merchant: 'Lululemon',
          category: null,
          amount: null,
          channel: null,
          date: TODAY,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      expect(r.credits).toHaveLength(1)
      expect(r.credits[0]).toMatchObject({
        cardId: 'amex-platinum',
        creditId: 'lululemon',
        amount: 75,
        period: 'quarter',
        enroll: true,
        text: '$75 back each quarter, then 1x Amex Membership Rewards',
      })
      expect(r.credits[0]?.evidence?.quote).toMatch(/\$75 in statement credits/)
      expect(r.credits[0]?.text).not.toMatch(/%/)
      expect(r.ranked[0]?.cardId).not.toBe('amex-platinum')
      const platinum = r.ranked.find((e) => e.cardId === 'amex-platinum')
      expect(platinum?.effectiveReturnPct).toBeCloseTo(1)
      expect(platinum?.credit).toBeNull()
      const clothing = exploreCards(
        catalog,
        {
          merchant: null,
          category: 'clothing',
          amount: null,
          channel: null,
          date: TODAY,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      expect(clothing.credits).toEqual([])
    },
  )

  goldenTest(
    '#32b enrolled, with an amount: Platinum wins with the credit dollars counted',
    () => {
      const rec = recommend(catalog, wallet(enrolled()), lululemon())
      expect(rec.decision?.cardId).toBe('amex-platinum')
      const it = entry(rec, 'amex-platinum')
      expect(it.effectiveReturnPct).toBeCloseTo(1)
      expect(it.earned).toBeCloseTo(1)
      expect(it.credit).toMatchObject({ dollars: 75, left: 75, enrolled: true })
      expectSome(it.reasoning, /^\$75 back from its Lululemon credit/)
    },
  )

  goldenTest('#32c not enrolled: shown, says enroll first, never wins', () => {
    const rec = recommend(catalog, wallet(), lululemon())
    expect(rec.decision?.cardId).toBe('citi-double-cash')
    const it = entry(rec, 'amex-platinum')
    expect(it.credit).toMatchObject({ enrolled: false, dollars: 0 })
    expectSome(
      it.reasoning,
      /enroll with American Express, then mark it enrolled/,
    )
  })

  goldenTest('#32d used up this quarter: the rate decides again', () => {
    const rec = recommend(catalog, wallet(enrolled(75)), lululemon())
    expect(rec.decision?.cardId).toBe('citi-double-cash')
    const it = entry(rec, 'amex-platinum')
    expect(it.credit).toMatchObject({ left: 0, dollars: 0 })
    expectSome(
      it.reasoning,
      /used up this quarter; it renews after Dec 31, 2026/,
    )
    const nextQuarter = recommend(
      catalog,
      wallet(enrolled(75)),
      purchase('Lululemon', { amount: 100, date: '2027-01-02' }),
    )
    expect(entry(nextQuarter, 'amex-platinum').credit?.dollars).toBe(75)
  })

  goldenTest(
    '#32e a purchase that straddles what is left uses only the rest, and recording it uses it up',
    () => {
      const w = wallet(enrolled(40))
      const rec = recommend(catalog, w, lululemon())
      const it = entry(rec, 'amex-platinum')
      expect(rec.decision?.cardId).toBe('amex-platinum')
      expect(it.credit?.dollars).toBe(35)
      expectSome(it.reasoning, /^\$35 back .*all that's left this quarter/)
      const booked = bookPurchase(catalog, w, {
        cardId: 'amex-platinum',
        merchant: 'Lululemon',
        amount: 100,
        date: TODAY,
        channel: 'in_store',
      })
      expect(booked.credit).toMatchObject({
        creditId: 'lululemon',
        period: '2026-Q4',
        before: 40,
        after: 75,
      })
      const after = recommend(catalog, booked.wallet, lululemon())
      expect(after.decision?.cardId).toBe('citi-double-cash')
      const notEnrolled = bookPurchase(catalog, wallet(), {
        cardId: 'amex-platinum',
        merchant: 'Lululemon',
        amount: 100,
        date: TODAY,
        channel: 'in_store',
      })
      expect(notEnrolled.credit).toBeNull()
    },
  )

  goldenTest(
    '#32f with no amount the card leads on what is left of the credit',
    () => {
      const rec = recommend(catalog, wallet(enrolled(40)), lululemon(null))
      expect(rec.decision?.cardId).toBe('amex-platinum')
      expect(rec.creditLead).toMatchObject({
        left: 35,
        then: 'citi-double-cash',
      })
      const it = entry(rec, 'amex-platinum')
      expect(it.credit).toMatchObject({ left: 35, dollars: null })
      expectSome(it.reasoning, /\$35 left this quarter/)
    },
  )

  goldenTest(
    '#32g Gold at Dunkin: 4x at restaurants plus the monthly $7',
    () => {
      const rec = recommend(
        catalog,
        withProfile(
          WalletSchema.parse({
            cards: [
              { id: 'amex-gold', enrolled: ['dunkin'] },
              { id: 'citi-double-cash' },
            ],
          }),
          'flat',
        ),
        purchase("Dunkin'", { amount: 5, channel: 'in_store' }),
      )
      const it = entry(rec, 'amex-gold')
      expect(rec.decision?.cardId).toBe('amex-gold')
      expect(it.rate).toBe(4)
      expect(it.credit).toMatchObject({ dollars: 5, left: 7, period: 'month' })
    },
  )

  goldenTest(
    '#32i the to-do list: a credit with nothing used yet says its amount once',
    () => {
      const use = checklist(catalog, wallet(enrolled(0)), TODAY).find(
        (i) => i.kind === 'credit',
      )
      expect(use?.text).toBe(
        'Use your $75 Lululemon credit on The Platinum Card from American Express by Dec 31, 2026.',
      )
    },
  )

  goldenTest(
    '#32h the to-do list: use what is left by the period end, or enroll',
    () => {
      const items = checklist(catalog, wallet(enrolled(40)), TODAY)
      const use = items.find((i) => i.kind === 'credit')
      expect(use).toMatchObject({
        cardId: 'amex-platinum',
        ref: 'lululemon',
        due: '2026-12-31',
        text: 'Use your $75 Lululemon credit on The Platinum Card from American Express by Dec 31, 2026: $35 left.',
      })
      const ics = checklistCalendar(items, '20261024T000000Z')
      expect(ics).toContain('UID:credit-amex-platinum-lululemon-2026-12-31')
      const usedUp = checklist(catalog, wallet(enrolled(75)), TODAY)
      expect(usedUp.some((i) => i.kind === 'credit')).toBe(false)
      const todo = checklist(catalog, wallet(), TODAY)
      const enroll = todo.filter((i) => i.kind === 'enroll')
      expect(enroll).toHaveLength(3)
      expect(enroll.every((i) => i.due === null)).toBe(true)
      expect(enroll[0]?.text).toMatch(
        /^Do you use The Platinum Card from American Express' Uber, Uber One, Walmart\+ membership, CLEAR and hotel credits\? Each one you say you use counts against the annual fee\.$/,
      )
      expect(enroll[1]?.text).toMatch(
        /^Enroll in The Platinum Card from American Express' Lululemon, Resy, .* and YouTube TV credits with American Express, then mark them enrolled\.$/,
      )
      expect(enroll[1]?.text).not.toMatch(/airline/)
      expect(enroll[2]?.text).toBe(
        "Set up The Platinum Card from American Express' airline fee credit with American Express ($200 each calendar year on incidental fees charged by the one airline you select). Once you say you use it, it counts against the annual fee.",
      )
    },
  )

  goldenTest('#32i the cheat sheet leaves credits out and says so', () => {
    const sheet = cheatSheet(catalog, wallet(enrolled()), TODAY)
    expect(sheet.assumptions.join(' ')).toMatch(
      /Statement credits .* are left out/,
    )
  })
})

describe('#33 merchant credits across issuers', () => {
  const wallet = (cards: object[]) =>
    withProfile(WalletSchema.parse({ cards }), 'flat')
  const everyCard = (merchant: string) =>
    exploreCards(
      catalog,
      { merchant, category: null, amount: null, channel: null, date: TODAY },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )

  goldenTest(
    '#33a Hilton Surpass: $50 a quarter at any Hilton brand, Hampton Inn included, with no enrollment',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'amex-hilton-honors-surpass' }]),
        purchase('Hampton Inn', { amount: 180 }),
      )
      expect(entry(rec, 'amex-hilton-honors-surpass').credit).toMatchObject({
        id: 'hilton',
        amount: 50,
        period: 'quarter',
        enrolled: true,
        dollars: 50,
        until: '2026-12-31',
      })
    },
  )

  goldenTest(
    '#33b Sapphire Reserve: $300 of travel each cardmember year, and the rest of a $400 flight earns only points',
    () => {
      const reserve = { id: 'chase-sapphire-reserve', anniversary: '03-01' }
      const rec = recommend(
        catalog,
        wallet([reserve]),
        purchase('Delta', { amount: 400 }),
      )
      expect(entry(rec, 'chase-sapphire-reserve').credit).toMatchObject({
        id: 'travel',
        dollars: 300,
        left: 300,
        until: '2027-02-28',
      })
      const used = recommend(
        catalog,
        wallet([
          {
            ...reserve,
            credit_usage: { travel: { period: '2026', used: 300 } },
          },
        ]),
        purchase('Delta', { amount: 400 }),
      )
      expect(entry(used, 'chase-sapphire-reserve').credit?.dollars).toBe(0)
      const noAnniversary = recommend(
        catalog,
        wallet([{ id: 'chase-sapphire-reserve' }]),
        purchase('Delta', { amount: 400 }),
      )
      expect(
        entry(noAnniversary, 'chase-sapphire-reserve').credit,
      ).toMatchObject({ left: null, dollars: 0 })
    },
  )

  goldenTest(
    '#33c United Quest: $8 a month on rideshare once opted in, by category',
    () => {
      const ride = purchase('Uber', { amount: 25 })
      const opted = recommend(
        catalog,
        wallet([{ id: 'chase-united-quest', enrolled: ['rideshare'] }]),
        ride,
      )
      expect(entry(opted, 'chase-united-quest').credit).toMatchObject({
        id: 'rideshare',
        dollars: 8,
        period: 'month',
      })
      const not = recommend(
        catalog,
        wallet([{ id: 'chase-united-quest' }]),
        ride,
      )
      expect(entry(not, 'chase-united-quest').credit).toMatchObject({
        enrolled: false,
        dollars: 0,
      })
    },
  )

  goldenTest(
    '#33d Venture X: the $300 Capital One Travel credit on a hotel booked there',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'capital-one-venture-x', anniversary: '06-15' }]),
        purchase('Hotel through Capital One Travel', { amount: 500 }),
      )
      expect(entry(rec, 'capital-one-venture-x').credit).toMatchObject({
        id: 'capital-one-travel',
        dollars: 300,
        until: '2027-06-14',
      })
    },
  )

  goldenTest(
    '#33e Resy with no wallet: every card with a Resy credit, most per year first',
    () => {
      expect(everyCard('Resy').credits.map((c) => [c.cardId, c.back])).toEqual([
        ['amex-platinum', '$100 back each quarter'],
        ['amex-delta-skymiles-reserve', '$20 back each month'],
        ['amex-delta-skymiles-platinum', '$10 back each month'],
        ['amex-gold', '$50 back each half year'],
      ])
    },
  )

  goldenTest(
    '#33f Uber with no wallet: Uber Cash and the credits that name Uber, never as a percent',
    () => {
      const credits = everyCard('Uber').credits
      expect(credits[0]).toMatchObject({
        cardId: 'amex-platinum',
        creditId: 'uber-cash',
        enroll: false,
        called: 'Uber Cash',
        text: '$15 of Uber Cash each month ($35 in December), spent with any Amex card',
      })
      const cards = credits.map((c) => c.cardId)
      expect(cards).toEqual(
        expect.arrayContaining(['amex-gold', 'amex-delta-skymiles-gold']),
      )
      expect(cards).not.toContain('chase-united-explorer')
      for (const c of credits) expect(c.text).not.toMatch(/%/)
    },
  )
})

describe('#34 statement credits against the annual fee', () => {
  const gold = (fields: object = {}) =>
    WalletSchema.parse({ cards: [{ id: 'amex-gold', ...fields }] })
  const typical = typicalSpendLines(catalog)
  const options = {
    filters: ALL_PERSONAL_CARDS,
    memberships: [],
    valuations: {},
    start: TODAY,
  }

  goldenTest(
    '#34a a held card: the credits you use come off its fee, and it says which',
    () => {
      const { current } = simulateAdditions(
        catalog,
        gold({ enrolled: ['dunkin', 'uber-cash'] }),
        typical,
        options,
      )
      expect(current.heldCredits).toBe(204)
      expect(current.net).toBeCloseTo(current.rewards + 204 - 325)
      expect(current.otherCredits).toBe(0)
      expect(current.notes).toContain(
        "Amex Gold's credits you use (Dunkin' and Uber) count against its fee: $204 a year.",
      )
    },
  )

  goldenTest(
    '#34b a card you do not hold: ranked without its credits, with them shown apart',
    () => {
      const { singles } = simulateCatalog(catalog, typical, options)
      const it = singles.find((s) => s.cards[0]?.cardId === 'amex-gold')
      expect(it?.heldCredits).toBe(0)
      expect(it?.net).toBeCloseTo((it?.rewards ?? 0) - 325)
      expect(it?.otherCredits).toBe(424)
      expect(it?.netIfCreditsUsed).toBeCloseTo((it?.net ?? 0) + 424)
      expect(it?.credits).toEqual([
        {
          cardId: 'amex-gold',
          yearly: 424,
          creditIds: ['dunkin', 'uber-cash', 'dining', 'resy'],
          names: ["Dunkin'", 'Uber', 'Grubhub', 'Resy'],
          nights: 0,
          nightIds: [],
          ownNights: 0,
          ownNightIds: [],
          unvaluedNightIds: [],
          held: false,
        },
      ])
    },
  )

  goldenTest(
    '#34c a credit you do not use: off the to-do list, out of the pick and the fee',
    () => {
      const skipped = gold({
        enrolled: ['resy'],
        skipped_credits: ['dunkin', 'dining', 'resy'],
        credit_usage: { 'uber-cash': { period: '2026-10', used: 4 } },
      })
      const before = checklist(
        catalog,
        gold({
          enrolled: ['resy'],
          credit_usage: { 'uber-cash': { period: '2026-10', used: 4 } },
        }),
        TODAY,
      )
      expect(before.map((i) => i.kind)).toEqual(
        expect.arrayContaining(['enroll', 'credit']),
      )
      expect(before.filter((i) => i.kind === 'credit')).toHaveLength(2)
      const after = checklist(catalog, skipped, TODAY)
      expect(after.some((i) => i.kind === 'enroll')).toBe(false)
      expect(after.filter((i) => i.kind === 'credit')).toEqual([
        expect.objectContaining({ ref: 'uber-cash' }),
      ])
      const rec = recommend(
        catalog,
        skipped,
        purchase('Resy', { amount: 80, channel: 'in_store' }),
      )
      expect(entry(rec, 'amex-gold').credit).toBeNull()
      const sim = simulateWallet(catalog, skipped, typical, TODAY, [
        'amex-gold',
      ])
      expect(sim.heldCredits).toBe(120)
    },
  )

  goldenTest(
    '#34d welcome offers rank on the first two years and add the credits apart',
    () => {
      const { offers } = compareOffers(
        catalog,
        { valuations: {}, memberships: [], cards: [] },
        { kind: 'any', business: false, noAnnualFee: false, includeHeld: true },
        TODAY,
      )
      const it = offers.find((o) => o.cardId === 'amex-gold')
      expect(it?.credits).toBe(424)
      expect(it?.firstYearValueIfCreditsUsed).toBeCloseTo(
        (it?.firstYearValue ?? 0) + 424,
      )
      const values = offers
        .filter((o) => o.ineligible === null)
        .map((o) => o.plan?.twoYears ?? -Infinity)
      expect(values).toEqual([...values].sort((a, b) => b - a))
    },
  )
})

describe('#35 terms with a size or a date', () => {
  const cardById = (c: Catalog, id: string) => {
    const card = c.cards.find((x) => x.id === id)
    if (!card) throw new Error(`no ${id}`)
    return card
  }
  const only = (id: string) =>
    withProfile(WalletSchema.parse({ cards: [{ id }] }), 'flat')

  goldenTest(
    '#35a Amex Business Platinum: 2X on one purchase of $5,000 or more, and says so without an amount',
    () => {
      const at = (amount: number | null) =>
        entry(
          recommend(
            catalog,
            only('amex-business-platinum'),
            purchase('Staples', { amount, channel: 'in_store' }),
          ),
          'amex-business-platinum',
        )
      expect(at(6_000).rate).toBe(2)
      expect(at(5_000).rate).toBe(2)
      expect(at(4_999).rate).toBe(1)
      const unknown = recommend(
        catalog,
        only('amex-business-platinum'),
        purchase('Staples', { channel: 'in_store' }),
      )
      expect(entry(unknown, 'amex-business-platinum').rate).toBe(1)
      expectSome(
        unknown.assumptions,
        /^On a purchase of \$5,000 or more, Amex Business Platinum would earn 2x Amex Membership Rewards here, instead of the 1x Amex Membership Rewards it's ranked at\. Give the amount to count it\.$/,
      )
    },
  )

  goldenTest(
    "#35b Citi Strata Premier's hotel benefit pays only on a stay of $500 or more",
    () => {
      const stay = (amount: number) =>
        entry(
          recommend(
            catalog,
            only('citi-strata-premier'),
            purchase('citi travel hotel', { amount }),
          ),
          'citi-strata-premier',
        )
      expect(stay(600).credit).toMatchObject({ dollars: 100 })
      const small = stay(300)
      expect(small.credit).toMatchObject({ dollars: 0 })
      expectSome(
        small.reasoning,
        /needs a purchase of \$500 or more, so it doesn't count here\.$/,
      )
      const listed = exploreCards(
        catalog,
        {
          merchant: 'citi travel hotel',
          category: null,
          amount: null,
          channel: null,
          date: TODAY,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      ).credits.find((c) => c.cardId === 'citi-strata-premier')
      expect(listed?.text).toBe(
        '$100 off each calendar year with a purchase of $500 or more, then 10x Citi ThankYou points',
      )
    },
  )

  goldenTest(
    "#35c Sapphire Reserve's Lyft credit stops after Sep 30, 2027",
    () => {
      const ride = (date: string) =>
        entry(
          recommend(
            catalog,
            only('chase-sapphire-reserve'),
            purchase('Lyft', { amount: 20, date }),
          ),
          'chase-sapphire-reserve',
        )
      expect(ride('2027-09-15').credit).toMatchObject({ dollars: 10 })
      expect(ride('2027-10-05').credit).toBeNull()
    },
  )

  goldenTest(
    "#35d IHG's 2027 spend bonuses are listed with their start date",
    () => {
      const business = cardInfo(
        catalog,
        cardById(catalog, 'chase-ihg-one-rewards-business'),
        null,
        TODAY,
      )
      expect(business.milestones.map((m) => m.text)).toContain(
        '$50,000 calendar-year spend for Diamond Elite status starting Jan 1, 2027',
      )
      const personal = cardInfo(
        catalog,
        cardById(catalog, 'chase-ihg-one-rewards'),
        null,
        TODAY,
      )
      expect(personal.milestones.map((m) => m.text)).toContain(
        '$5,000 calendar-year spend for a 4th Reward Night free on four-night award stays starting Jan 1, 2027',
      )
    },
  )
})

describe('#36 the renewal check', () => {
  const wallet = (cards: object[]) =>
    withProfile(WalletSchema.parse({ cards }), 'flat')
  const renewals = (w: Wallet, today: string, spending?: Spending) =>
    checklist(catalog, w, today, undefined, undefined, spending).filter(
      (i) => i.kind === 'renewal',
    )
  const platinum = (fields: object = {}) =>
    wallet([
      { id: 'amex-platinum', anniversary: '12-01', ...fields },
      { id: 'citi-double-cash' },
    ])

  goldenTest(
    '#36a a card short of its fee says by how much, from the wallet without it',
    () => {
      const [item] = renewals(
        platinum({ enrolled: ['lululemon'] }),
        '2026-11-07',
      )
      expect(item).toMatchObject({ cardId: 'amex-platinum', due: '2026-12-01' })
      expect(item?.text).toMatch(
        /^The Platinum Card from American Express renews around Dec 1, 2026 \(\$895 fee\)\. At typical spending, it earns about .+ (than|as) your other cards would, plus \$300 in credits you use: about \$[\d,]+ a year short of the fee\. Check with American Express before the fee posts\.$/,
      )
    },
  )

  goldenTest('#36b a card well ahead of its fee gets one short line', () => {
    const [item] = renewals(
      wallet([
        { id: 'amex-blue-cash-preferred', anniversary: '11-25' },
        { id: 'citi-double-cash' },
      ]),
      '2026-11-07',
      {
        lines: resolveSpendLines(catalog, [
          spendLineFor(catalog, 'groceries', 1_000),
        ]),
        typical: false,
      },
    )
    expect(item?.text).toMatch(
      /^American Express Blue Cash Preferred Card renews around Nov 25, 2026 \(\$95 fee\): it's paying for itself, about \$[\d,]+ a year ahead after the fee\.$/,
    )
  })

  goldenTest(
    '#36c it shows from 30 days before the anniversary to 15 after',
    () => {
      const w = platinum()
      expect(renewals(w, '2026-10-31')).toHaveLength(0)
      expect(renewals(w, '2026-11-01')).toHaveLength(1)
      expect(renewals(w, '2026-12-16')).toHaveLength(1)
      expect(renewals(w, '2026-12-17')).toHaveLength(0)
    },
  )

  goldenTest(
    '#36d the opening date stands in for the anniversary, but not in the first months',
    () => {
      expect(
        renewals(wallet([{ id: 'amex-platinum' }]), '2026-11-07'),
      ).toHaveLength(0)
      expect(
        renewals(
          wallet([{ id: 'amex-platinum', opened: '2024-11-20' }]),
          '2026-11-07',
        )[0]?.due,
      ).toBe('2026-11-20')
      expect(
        renewals(
          wallet([{ id: 'amex-platinum', opened: '2026-11-01' }]),
          '2026-11-07',
        ),
      ).toHaveLength(0)
    },
  )

  goldenTest(
    '#36e the first renewal after a lower first-year fee says so',
    () => {
      const [item] = renewals(
        wallet([
          { id: 'amex-blue-cash-preferred', opened: '2025-11-20' },
          { id: 'citi-double-cash' },
        ]),
        '2026-11-07',
      )
      expect(item?.text).toContain('($95 fee, up from $0 the first year)')
    },
  )

  goldenTest(
    '#36f a card held alone is weighed against a no-fee 2% card, as the fee section weighs it, and your own spending says so',
    () => {
      const [item] = renewals(
        wallet([{ id: 'chase-sapphire-preferred', anniversary: '11-10' }]),
        '2026-11-07',
        {
          lines: resolveSpendLines(catalog, [
            spendLineFor(catalog, 'dining', 50),
          ]),
          typical: false,
        },
      )
      expect(item?.text).toMatch(
        /\. On your spending, it earns about \$[\d,]+ a year (more|less) than a no-fee 2% card would: about \$[\d,]+ a year short of the fee\. Check with Chase before the fee posts\.$/,
      )
      expect(item?.text).not.toMatch(/your other cards/)
    },
  )

  goldenTest(
    '#36h a saved card earnrate no longer lists is skipped, not an error',
    () => {
      const w = withProfile(
        {
          ...WalletSchema.parse({
            cards: [{ id: 'amex-platinum', anniversary: '12-01' }],
          }),
          cards: [
            ...WalletSchema.parse({
              cards: [{ id: 'amex-platinum', anniversary: '12-01' }],
            }).cards,
            { id: 'retired-card', cap_usage: {}, activated: [] },
          ],
        },
        'flat',
      )
      expect(renewals(w, '2026-11-07')).toHaveLength(1)
    },
  )

  goldenTest(
    '#36i a credit confirmed by recorded use counts, like one marked used',
    () => {
      const text = (fields: object) =>
        renewals(
          wallet([
            { id: 'capital-one-venture-x', anniversary: '11-20', ...fields },
            { id: 'citi-double-cash' },
          ]),
          '2026-11-07',
        )[0]?.text
      const used = text({
        credit_usage: { 'capital-one-travel': { period: '2026', used: 120 } },
      })
      const marked = text({ enrolled: ['capital-one-travel'] })
      expect(used).toContain('plus $300 in credits you use')
      expect(used).toBe(marked)
    },
  )

  goldenTest(
    "#36j an anniversary that isn't a date gets no renewal, and the wallet check flags it",
    () => {
      const w = wallet([{ id: 'amex-gold', anniversary: '13-45' }])
      expect(renewals(w, '2026-11-07')).toHaveLength(0)
      expect(walletProblems(w, catalog)).toContain(
        "wallet card amex-gold: anniversary '13-45' isn't a date",
      )
    },
  )

  goldenTest('#36g no-fee cards never get one', () => {
    expect(
      renewals(
        wallet([{ id: 'citi-double-cash', anniversary: '11-10' }]),
        '2026-11-07',
      ),
    ).toHaveLength(0)
  })
})

describe('#37 the next-card planner', () => {
  const ANY = {
    kind: 'any' as const,
    business: false,
    noAnnualFee: false,
    includeHeld: false,
  }
  const plan = (w: object, spending?: Spending) =>
    compareOffers(
      catalog,
      withProfile(WalletSchema.parse(w), 'flat'),
      ANY,
      TODAY,
      spending,
    )
  const find = (r: ReturnType<typeof plan>, id: string) => {
    const o = r.offers.find((x) => x.cardId === id)
    if (!o) throw new Error(`${id} isn't offered`)
    return o
  }

  goldenTest(
    '#37a each offer is ranked on its first two years: what it adds, plus the bonus in year one, less each year’s fee',
    () => {
      const r = plan({ cards: [{ id: 'citi-double-cash' }] })
      const eligible = r.offers.filter((o) => o.ineligible === null)
      const totals = eligible.map((o) => o.plan?.twoYears ?? -Infinity)
      expect(totals).toEqual([...totals].sort((a, b) => b - a))
      const csp = find(r, 'chase-sapphire-preferred')
      const p = csp.plan
      if (!p) throw new Error('no plan')
      expect(p.yearOne).toBeCloseTo(
        p.extraRewards + csp.bonusValue - (csp.firstYearFee ?? 0),
      )
      expect(p.yearTwo).toBeCloseTo(p.extraRewards - (csp.annualFee ?? 0))
      expect(p.twoYears).toBeCloseTo(p.yearOne + p.yearTwo)
      expectSome(
        r.notes,
        /^Ranked on the first two years together: what each card adds to your cards on typical U\.S\. spending/,
      )
    },
  )

  goldenTest(
    "#37b a minimum spend that doesn't fit leaves the bonus out of year one, and says so",
    () => {
      const small: Spending = {
        lines: resolveSpendLines(catalog, [
          spendLineFor(catalog, 'groceries', 200),
        ]),
        typical: false,
      }
      const r = plan({ cards: [] }, small)
      const csp = find(r, 'chase-sapphire-preferred')
      expect(csp.plan?.minimumSpend).toMatchObject({ reachable: false })
      expect(csp.plan?.yearOne).toBeCloseTo(
        (csp.plan?.extraRewards ?? 0) - (csp.firstYearFee ?? 0),
      )
      expect(
        minimumSpendText(
          csp.spend,
          csp.months,
          csp.plan?.minimumSpend ?? { reachable: true, weeks: 0 },
          false,
        ),
      ).toMatch(
        /^The \$[\d,]+ minimum in \d+ months is more than your spending, so the bonus isn't counted\.$/,
      )
      const reachable = find(plan({ cards: [] }), 'chase-sapphire-preferred')
      expect(reachable.plan?.minimumSpend?.reachable).toBe(true)
      expect(reachable.plan?.minimumSpend?.weeks).toBeGreaterThan(0)
    },
  )

  goldenTest(
    '#37c skipped issuers are left out, saved or for one answer, and the notes say so',
    () => {
      const saved = plan({ cards: [], skipped_issuers: ['chase'] })
      expect(saved.offers.some((o) => o.issuer === 'chase')).toBe(false)
      expectSome(saved.notes, /^Leaves out cards from Chase, as you asked\.$/)
      expect(plan({ cards: [] }).offers.some((o) => o.issuer === 'chase')).toBe(
        true,
      )
      const w = withSkippedIssuers(catalog, WalletSchema.parse({}), ['chse'])
      expect(w.ok || w.error).toMatch(
        /^No card earnrate knows is from 'chse'\./,
      )
    },
  )

  goldenTest(
    '#37d skipped issuers also leave "would another card help?"',
    () => {
      const w = withProfile(
        WalletSchema.parse({
          cards: [{ id: 'citi-double-cash' }],
          skipped_issuers: ['chase', 'amex'],
        }),
        'flat',
      )
      const { additions } = simulateAdditions(
        catalog,
        w,
        typicalSpendLines(catalog),
        {
          filters: ALL_PERSONAL_CARDS,
          memberships: [],
          valuations: w.valuations,
          start: TODAY,
        },
      )
      const issuers = new Set(
        additions.map(
          (a) => catalog.cards.find((c) => c.id === a.cardId)?.issuer,
        ),
      )
      expect(issuers.has('chase')).toBe(false)
      expect(issuers.has('amex')).toBe(false)
      expect(issuers.has('citi')).toBe(true)
    },
  )
})

describe('#38 yearly free nights', () => {
  const ihg = (fields: object = {}) =>
    withProfile(
      WalletSchema.parse({
        cards: [
          {
            id: 'chase-ihg-one-rewards-premier',
            anniversary: '11-15',
            ...fields,
          },
          { id: 'citi-double-cash' },
        ],
      }),
      'flat',
    )
  const renewal = (w: Wallet) =>
    checklist(catalog, w, TODAY).find((i) => i.kind === 'renewal')
  const both = ['chase-ihg-one-rewards-premier', 'citi-double-cash']

  goldenTest(
    "#38a until the cardholder says they use it, the night doesn't offset the fee, and the check says what it would",
    () => {
      expect(renewal(ihg())?.text).toMatch(
        /^IHG One Rewards Premier Credit Card renews around Nov 15, 2026 \(\$150 fee\)\. At typical spending and \$1,000 a year at IHG, it earns about \$\d+ a year more than your other cards would: about \$\d+ a year short of the fee\. Counts hotels booked direct, where the 5% Citi Double Cash earns through Citi Travel doesn't apply\. Its anniversary free night \(up to \$250\) isn't counted until you say you use it; with it, up to about \$\d+ a year ahead\. Check with Chase before the fee posts\.$/,
      )
    },
  )

  goldenTest(
    '#38b once used, the night counts at its cap times the point value, and the check names it when it tips the result',
    () => {
      const w = ihg({ enrolled: ['anniversary-night'] })
      expect(renewal(w)?.text).toMatch(
        /, plus up to \$250 for its anniversary free night: about \$\d+ a year ahead after the fee, but only with the free night at its full value\. Counts hotels booked direct, where the 5% Citi Double Cash earns through Citi Travel doesn't apply\.$/,
      )
      const lines = typicalSpendLines(catalog)
      expect(simulateWallet(catalog, w, lines, TODAY, both).heldCredits).toBe(
        250,
      )
      const valued = {
        ...w,
        valuations: { ...w.valuations, 'ihg-points': 0.7 },
      }
      expect(
        simulateWallet(catalog, valued, lines, TODAY, both).heldCredits,
      ).toBe(350)
    },
  )

  goldenTest(
    "#38c a night the cardholder doesn't use counts nowhere and isn't asked about",
    () => {
      const w = ihg({
        skipped_credits: [
          'anniversary-night',
          'food-and-beverage',
          'united-travelbank',
        ],
      })
      expect(renewal(w)?.text).not.toMatch(/free night/)
      expect(
        checklist(catalog, w, TODAY).some((i) =>
          i.text.startsWith('Do you use'),
        ),
      ).toBe(false)
    },
  )

  goldenTest(
    "#38d the planner shows a card's free night apart, from year two, never in the ranking",
    () => {
      const { offers } = compareOffers(
        catalog,
        withProfile(
          WalletSchema.parse({ cards: [{ id: 'citi-double-cash' }] }),
          'flat',
        ),
        {
          kind: 'any',
          business: false,
          noAnnualFee: false,
          includeHeld: false,
        },
        TODAY,
      )
      const it = offers.find(
        (o) => o.cardId === 'chase-ihg-one-rewards-premier',
      )
      expect(it?.freeNights).toBe(250)
      expect(it?.credits).toBe(270)
      expect(it?.firstYearValueIfCreditsUsed).toBeCloseTo(
        (it?.firstYearValue ?? 0) + 270,
      )
      expect(it?.plan?.yearTwo).toBeCloseTo((it?.plan?.extraRewards ?? 0) - 150)
    },
  )
})

describe('#39 cards that need a membership, when every card is ranked', () => {
  const GATED = new Set(
    catalog.cards.filter((c) => c.requires_membership).map((c) => c.id),
  )
  const options = (memberships: string[] = []) => ({
    filters: ALL_PERSONAL_CARDS,
    memberships,
    valuations: {},
  })
  const groceries = (memberships: string[] = []) =>
    exploreCards(
      catalog,
      {
        merchant: null,
        category: 'grocery.supermarket',
        amount: null,
        channel: null,
        date: TODAY,
      },
      options(memberships),
    )

  goldenTest(
    '#39a groceries with no wallet: Verizon Visa ranks apart, named after the ranking',
    () => {
      const r = groceries()
      expect(r.ranked.some((e) => GATED.has(e.cardId))).toBe(false)
      const verizon = r.membersOnly.find(
        (e) => e.cardId === 'verizon-visa-card',
      )
      expect(verizon?.effectiveReturnPct).toBe(4)
      expect(verizon?.needsMembership).toBe('verizon-account')
      const text = formatExploration(topOf(r, 10), catalog, true)
      expect(text).toContain(
        'With a Verizon wireless or Fios account, Verizon Visa Card earns 4%.',
      )
      expect(text).toContain(
        "No memberships like Amazon Prime. A card's rate with one is named under it, and cards that need one are listed on their own.",
      )
      expect(text.indexOf('With a Verizon')).toBeGreaterThan(
        text.indexOf(' 1. '),
      )
    },
  )

  goldenTest(
    '#39b a card that needs a membership is named only where it would have placed',
    () => {
      const top5 = topOf(groceries(), 5)
      expect(top5.membersOnly.map((e) => e.cardId)).toEqual([
        'verizon-visa-card',
      ])
      // 4%, the same as #4: a tie isn't named.
      expect(topOf(groceries(), 4).membersOnly).toEqual([])
      const top1 = topOf(groceries(), 1)
      expect(top1.membersOnly).toEqual([])
    },
  )

  goldenTest(
    '#39c with the membership given, Verizon Visa ranks normally and no line names it',
    () => {
      const r = groceries(['verizon-account'])
      const ids = r.ranked.map((e) => e.cardId)
      expect(ids.indexOf('verizon-visa-card')).toBe(3)
      expect(r.membersOnly.some((e) => e.cardId === 'verizon-visa-card')).toBe(
        false,
      )
      expect(formatExploration(topOf(r, 10), catalog, true)).not.toMatch(
        /With a Verizon/,
      )
    },
  )

  goldenTest(
    '#39d simulate_spending with no spending: no membership card in singles or pairs without the membership',
    () => {
      const sim = simulateCatalog(catalog, typicalSpendLines(catalog), {
        ...options(),
        start: TODAY,
      })
      const gated = (s: { cards: { cardId: string }[] }) =>
        s.cards.some((c) => GATED.has(c.cardId))
      expect(sim.singles.some(gated)).toBe(false)
      expect(sim.pairs.some(gated)).toBe(false)
      expect(sim.membersOnly.map((s) => s.cards[0]?.cardId)).toContain(
        'verizon-visa-card',
      )
      expect(
        formatCatalogSimulation(sim, catalog, false, { has: [], today: TODAY }),
      ).toMatch(
        /^With a Verizon wireless or Fios account, Verizon Visa Card earns \$\d+ a year\.$/m,
      )
      const member = simulateCatalog(catalog, typicalSpendLines(catalog), {
        ...options(['verizon-account']),
        start: TODAY,
      })
      expect(member.singles[0]?.cards[0]?.cardId).toBe('verizon-visa-card')
    },
  )

  goldenTest(
    "#39d2 simulated picks read as categories, not ids: Cash+'s 5% picks",
    () => {
      const sim = simulateCatalog(catalog, typicalSpendLines(catalog), {
        ...options(),
        start: TODAY,
      })
      const text = formatCatalogSimulation(sim, catalog, true, {
        has: [],
        today: TODAY,
      })
      const picks = [...text.matchAll(/\(with (.*? as its .*?)\)/g)].map(
        (m) => m[1] ?? '',
      )
      expect(picks.length).toBeGreaterThan(0)
      expect(text).toMatch(
        /cell phone service and TV, internet & streaming as its 5% picks/,
      )
      for (const p of picks)
        expect(p).not.toMatch(
          /tv internet streaming|gas ev charging|cell phone and/,
        )
    },
  )

  goldenTest(
    '#39e at Costco, buying there implies the membership: Costco Anywhere still ranks',
    () => {
      const r = exploreCards(
        catalog,
        {
          merchant: 'Costco',
          category: null,
          amount: null,
          channel: null,
          date: TODAY,
        },
        options(),
      )
      expect(r.ranked[0]?.cardId).toBe('citi-costco-anywhere-visa')
      expect(r.membersOnly.some((e) => e.needsMembership === 'costco')).toBe(
        false,
      )
      const sheet = catalogCheatSheet(catalog, TODAY, options())
      expect(sheet.rows.find((row) => row.label === 'Costco')?.cardId).toBe(
        'citi-costco-anywhere-visa',
      )
      const gas = sheet.rows.find((row) => row.label === 'Gas')
      expect(gas?.cardId).not.toBe('sams-club-mastercard')
      expect(sheet.membersOnly).toContain(
        "With a Sam's Club membership, Sam's Club Mastercard earns 5% for gas.",
      )
      const withCostco = simulateCatalog(
        catalog,
        [
          ...typicalSpendLines(catalog),
          ...resolveSpendLines(catalog, [spendLineFor(catalog, 'Costco', 300)]),
        ],
        { ...options(), start: TODAY },
      )
      expect(
        withCostco.singles.some(
          (s) => s.cards[0]?.cardId === 'citi-costco-anywhere-visa',
        ),
      ).toBe(true)
    },
  )

  goldenTest('#39f a card the user names, or holds, ranks normally', () => {
    const named = recommend(
      catalog,
      withProfile(
        WalletSchema.parse({
          cards: [{ id: 'verizon-visa-card' }, { id: 'citi-double-cash' }],
        }),
        'flat',
      ),
      purchase('Safeway', { amount: 100, channel: 'in_store' }),
    )
    expect(named.decision?.cardId).toBe('verizon-visa-card')
    expect(named.decision?.effectiveReturnPct).toBe(4)
    const holder = WalletSchema.parse({
      cards: [{ id: 'verizon-visa-card' }],
    })
    const additions = simulateAdditions(
      catalog,
      holder,
      typicalSpendLines(catalog),
      { ...options(), start: TODAY },
    )
    expect(additions.membersOnly.map((a) => a.cardId)).not.toContain(
      'verizon-visa-card',
    )
    expect(additions.current.cards[0]?.cardId).toBe('verizon-visa-card')
  })

  goldenTest('#39g the next-card planner names a membership card apart', () => {
    const r = compareOffers(
      catalog,
      withProfile(WalletSchema.parse({}), 'flat'),
      { kind: 'any', business: false, noAnnualFee: false, includeHeld: false },
      TODAY,
    )
    expect(r.offers.some((o) => GATED.has(o.cardId))).toBe(false)
    expect(r.membersOnly.map((o) => o.cardId)).toContain('verizon-visa-card')
    const member = compareOffers(
      catalog,
      withProfile(
        WalletSchema.parse({ memberships: ['verizon-account'] }),
        'flat',
      ),
      { kind: 'any', business: false, noAnnualFee: false, includeHeld: false },
      TODAY,
    )
    expect(member.offers.map((o) => o.cardId)).toContain('verizon-visa-card')
  })
})

describe('#40 keep or replace a fee card', () => {
  const wallet = (cards: object[], fields: object = {}) =>
    withProfile(WalletSchema.parse({ cards, ...fields }), 'flat')
  const RESERVE_CREDITS = [
    'travel',
    'stubhub',
    'lyft-credit',
    'peloton-credit',
    'doordash',
    'doordash-non-restaurant',
    'exclusive-tables',
  ]
  const PLATINUM_CREDITS = [
    'lululemon',
    'uber-cash',
    'resy',
    'digital-entertainment',
    'walmart-plus',
    'clear-plus',
  ]
  const HELD = [
    'chase-sapphire-reserve',
    'chase-freedom-unlimited',
    'citi-double-cash',
  ]
  const reserve = (fields: object = {}, walletFields: object = {}) =>
    wallet(
      [
        { id: 'chase-sapphire-reserve', ...fields },
        { id: 'chase-freedom-unlimited' },
        { id: 'citi-double-cash' },
      ],
      walletFields,
    )
  const ask = (
    w: Wallet,
    cardId = 'chase-sapphire-reserve',
    today = TODAY,
    spending?: Spending,
  ) => {
    const k = keepOrReplace(catalog, w, cardId, today, spending)
    if (!k) throw new Error(`no answer for ${cardId}`)
    return k
  }
  const everythingElse: Spending = {
    lines: resolveSpendLines(catalog, [
      spendLineFor(catalog, 'everything else', 800),
    ]),
    typical: false,
  }

  goldenTest(
    '#40a Sapphire Reserve with its credits in use, beside two no-fee cards: the cheaper cards that add the most in its place',
    () => {
      const k = ask(reserve({ enrolled: RESERVE_CREDITS }))
      expect(k.fee).toBe(795)
      expect(k.alone).toBe(false)
      expect(k.added).toBe(k.renewal.net)
      expect(k.renewal.credits).toBeGreaterThan(0)
      expect(k.replacements.length).toBeGreaterThan(0)
      expect(k.replacements.length).toBeLessThanOrEqual(3)
      for (const r of k.replacements) {
        expect(HELD).not.toContain(r.cardId)
        expect(r.annualFee).toBeLessThan(795)
        expect(r.feeSaved).toBe(795 - r.annualFee)
        expect(r.share).toBe(Math.round((r.net / k.added) * 100))
      }
      const nets = k.replacements.map((r) => r.net)
      expect(nets).toEqual([...nets].sort((a, b) => b - a))
      const text = keepOrReplaceText(catalog, k)
      expect(text).toMatch(/^In its place, the .+ would /)
      expect(text).toContain(PERKS_NOT_COUNTED)
      expect(text).toMatch(
        /Over the next 12 months at typical U\.S\. spending, the Chase Sapphire Reserve earns about .+, plus \$[\d,]+ in credits you use, against its \$795 fee\./,
      )
    },
  )

  goldenTest(
    '#40b points worth more make the Reserve add more, so the best cheaper card keeps a share of it',
    () => {
      const flat = ask(reserve({ enrolled: RESERVE_CREDITS }))
      const points = ask(
        withProfile(reserve({ enrolled: RESERVE_CREDITS }), 'pointsHeavy'),
      )
      expect(points.added).toBeGreaterThan(flat.added)
      expect(points.outcome).toBe('keeps')
      expect(points.replacements[0]?.share).toBeLessThan(100)
      expect(keepOrReplaceVerdict(catalog, points)).toMatch(
        /^In its place, the .+ would keep the most of what the Chase Sapphire Reserve adds to your wallet: about \$[\d,]+ of \$[\d,]+ a year after fees \(\d+%\)\. (It has no annual fee|Its annual fee is \$[\d,]+), \$[\d,]+ a year less than the Chase Sapphire Reserve's\.$/,
      )
    },
  )

  goldenTest(
    "#40c with nothing marked as used, the credits aren't counted and the other cards already cover what it earns",
    () => {
      const k = ask(reserve())
      expect(k.outcome).toBe('not-needed')
      expect(k.replacements).toEqual([])
      expect(keepOrReplaceVerdict(catalog, k)).toMatch(
        /^Your other cards already cover what the Chase Sapphire Reserve earns: it adds (nothing beyond them, against its \$795 fee|about \$[\d,]+ a year beyond them before fees, less than its \$795 fee), so earnrate has no card to suggest in its place\.$/,
      )
      const marked = ask(reserve({ enrolled: RESERVE_CREDITS }))
      expect(k.unsaid.yearly).toBe(marked.renewal.credits)
      expect(keepOrReplaceUnsaid(k)).toBe(
        `The Chase Sapphire Reserve's credits you haven't marked as used (${wholeDollars(k.unsaid.yearly)} a year: travel, StubHub, Lyft, Peloton membership, DoorDash, the DoorDash groceries credit and the dining credit) aren't counted; with them all, it would add about ${wholeDollars(marked.added)} a year after its fee.`,
      )
    },
  )

  goldenTest(
    '#40d a card whose value is mostly credits: Platinum counts the ones in use, and a cheaper card keeps only part',
    () => {
      const k = ask(
        wallet([
          { id: 'amex-platinum', enrolled: PLATINUM_CREDITS },
          { id: 'chase-freedom-unlimited' },
          { id: 'citi-double-cash' },
        ]),
        'amex-platinum',
      )
      expect(k.renewal.credits).toBeGreaterThan(k.renewal.rewardsAdded)
      expect(k.renewal.credits).toBeGreaterThan(k.fee)
      expect(k.outcome).toBe('keeps')
      for (const r of k.replacements) {
        expect(r.share).toBeLessThan(100)
        expect(r.netIfCreditsUsed).toBe(
          Math.round((r.net + (r.credits?.yearly ?? 0)) * 100) / 100,
        )
      }
      expect(keepOrReplaceUnsaid(k)).toMatch(
        /^The Amex Platinum's credits you haven't marked as used \(\$[\d,]+ a year: .+\) aren't counted; with them all, it would add about \$[\d,]+ a year after its fee\.$/,
      )
    },
  )

  goldenTest(
    "#40e a wallet that doesn't need a replacement: Gold beside Blue Cash Preferred and Savor, its credits not used",
    () => {
      const k = ask(
        wallet([
          {
            id: 'amex-gold',
            skipped_credits: ['dunkin', 'uber-cash', 'dining', 'resy'],
          },
          { id: 'amex-blue-cash-preferred' },
          { id: 'capital-one-savor' },
        ]),
        'amex-gold',
      )
      expect(k.outcome).toBe('not-needed')
      expect(k.replacements).toEqual([])
      expect(k.members).toEqual([])
      expect(keepOrReplaceUnsaid(k)).toBe('')
      expect(keepOrReplaceText(catalog, k)).toMatch(
        /^Your other cards already cover what the Amex Gold earns: .+, so earnrate has no card to suggest in its place\. (.+ )?Over the next 12 months at typical U\.S\. spending, the Amex Gold earns about .+ against its \$325 fee\. This counts only earning/,
      )
    },
  )

  goldenTest(
    '#40f nothing cheaper comes close: Platinum with its credits in use, beside a flat 2% card, on everyday spending',
    () => {
      const k = ask(
        wallet([
          { id: 'amex-platinum', enrolled: PLATINUM_CREDITS },
          { id: 'citi-double-cash' },
        ]),
        'amex-platinum',
        TODAY,
        everythingElse,
      )
      expect(k.added).toBeGreaterThan(0)
      expect(k.outcome).toBe('none-close')
      expect(k.replacements).toEqual([])
      expect(keepOrReplaceVerdict(catalog, k)).toBe(
        `Nothing with a lower fee comes close: in its place, no such card would add anything to your wallet after its fee, while the Amex Platinum adds about ${wholeDollars(k.added)} a year after its fee.`,
      )
      expect(keepOrReplaceMath(k)).toMatch(
        /^Over the next 12 months on your spending, /,
      )
    },
  )

  goldenTest(
    '#40g a welcome offer is its own line, never in the figures or the share kept',
    () => {
      const k = ask(reserve({ enrolled: RESERVE_CREDITS }))
      const withOffer = k.replacements.find((r) => r.offer !== null)
      if (!withOffer) throw new Error('no replacement with an offer')
      const stripped = keepOrReplace(
        {
          ...catalog,
          cards: catalog.cards.map((c) => {
            if (c.id !== withOffer.cardId) return c
            const { welcome_offer: _, ...rest } = c
            return rest
          }),
        },
        reserve({ enrolled: RESERVE_CREDITS }),
        'chase-sapphire-reserve',
        TODAY,
      )
      const same = stripped?.replacements.find(
        (r) => r.cardId === withOffer.cardId,
      )
      expect(same?.net).toBe(withOffer.net)
      expect(same?.share).toBe(withOffer.share)
      expect(same?.offer).toBeNull()
      expect(replacementExtras(catalog, withOffer).at(-1)).toMatch(
        /^Welcome offer, once and not in the figures: /,
      )
    },
  )

  goldenTest(
    '#40h it never calls a cheaper card as good, or suggests changing one card into another',
    () => {
      for (const w of [
        reserve(),
        reserve({ enrolled: RESERVE_CREDITS }),
        withProfile(reserve({ enrolled: RESERVE_CREDITS }), 'pointsHeavy'),
      ]) {
        const text = keepOrReplaceText(catalog, ask(w))
        expect(text).toContain(PERKS_NOT_COUNTED)
        expect(text).not.toMatch(
          /as good|downgrade|product change|switch to|convert/i,
        )
      }
    },
  )

  goldenTest(
    "#40i it leaves out issuers the wallet skips and cards that need a membership it doesn't have",
    () => {
      const k = ask(reserve({ enrolled: RESERVE_CREDITS }))
      expect(k.replacements.some((r) => r.cardId.startsWith('amex-'))).toBe(
        true,
      )
      const skipped = ask(
        reserve({ enrolled: RESERVE_CREDITS }, { skipped_issuers: ['amex'] }),
      )
      expect(
        skipped.replacements.some((r) => r.cardId.startsWith('amex-')),
      ).toBe(false)
      expect(k.replacements.map((r) => r.cardId)).not.toContain(
        'verizon-visa-card',
      )
      const robinhood: unknown = expect.stringMatching(
        /^With a Robinhood Gold membership, Robinhood Gold adds about \$[\d,]+ a year after its fee\.$/,
      )
      const usaa: unknown = expect.stringMatching(
        /^With a USAA membership, USAA Eagle Adapt Visa adds about \$[\d,]+ a year after its fee\.$/,
      )
      expect(k.members).toEqual([
        robinhood,
        expect.stringMatching(
          /^With a Verizon wireless or Fios account, Verizon Visa adds about \$[\d,]+ a year after its fee\.$/,
        ),
        usaa,
      ])
      const member = ask(
        reserve(
          { enrolled: RESERVE_CREDITS },
          { memberships: ['verizon-account'] },
        ),
      )
      expect(member.members).toEqual([robinhood])
    },
  )

  goldenTest(
    '#40j near its anniversary it counts the year after the renewal, with the same figures as the to-do',
    () => {
      const w = reserve({ enrolled: RESERVE_CREDITS, anniversary: '11-15' })
      const k = ask(w, 'chase-sapphire-reserve', '2026-11-07')
      expect(k.due).toBe('2026-11-15')
      expect(k.start).toBe('2026-11-15')
      const [item] = checklist(catalog, w, '2026-11-07').filter(
        (i) => i.kind === 'renewal',
      )
      expect(item?.text).toContain(`${wholeDollars(k.added)} a year ahead`)
      expect(keepOrReplaceMath(k)).toMatch(
        /^For the year after it renews around Nov 15, 2026 at typical U\.S\. spending, /,
      )
      expect(ask(w, 'chase-sapphire-reserve', '2026-06-01').due).toBeNull()
    },
  )

  goldenTest(
    '#40k held alone, it is weighed against having no card, so a no-fee card in its place keeps part or comes out ahead',
    () => {
      const k = ask(
        wallet([{ id: 'chase-sapphire-reserve', enrolled: RESERVE_CREDITS }]),
      )
      expect(k.alone).toBe(true)
      expect(k.added).toBe(
        Math.round(
          (k.renewal.walletRewards + k.renewal.credits - k.fee) * 100,
        ) / 100,
      )
      expect(k.replacements.some((r) => r.annualFee === 0)).toBe(true)
      expect(keepOrReplaceMath(k)).toMatch(
        /the Chase Sapphire Reserve earns about \$[\d,]+ a year, plus \$[\d,]+ in credits you use, against its \$795 fee\.$/,
      )
    },
  )

  goldenTest(
    '#40l a card with no annual fee, or not in the wallet, gets none',
    () => {
      expect(
        keepOrReplace(catalog, reserve(), 'citi-double-cash', TODAY),
      ).toBeNull()
      expect(keepOrReplace(catalog, reserve(), 'amex-gold', TODAY)).toBeNull()
    },
  )

  goldenTest(
    '#40m the cheaper card that earns the same points always gets its own line: Sapphire Preferred for the Reserve',
    () => {
      const k = ask(reserve({ enrolled: RESERVE_CREDITS }))
      expect(k.replacements.map((r) => r.cardId)).not.toContain(
        'chase-sapphire-preferred',
      )
      const same = k.samePoints
      expect(same?.cardId).toBe('chase-sapphire-preferred')
      expect(same?.samePoints).toBe(true)
      expect(same?.feeSaved).toBe(700)
      expect(same?.share).toBe(Math.round(((same?.net ?? 0) / k.added) * 100))
      const text = samePointsText(catalog, k)
      expect(text).toBe(
        `The Chase Sapphire Preferred earns Chase Ultimate Rewards too: in its place, it would add about ${wholeDollars((same?.net ?? 0) + 95)} a year before fees, less than its $95 fee, which is $700 less than the Chase Sapphire Reserve's.`,
      )
      expect(keepOrReplaceText(catalog, k)).toContain(text)
      expect(keepOrReplaceText(catalog, k)).not.toMatch(
        /switch|product change|downgrade|upgrade|convert/i,
      )
      const unmarked = ask(reserve())
      expect(unmarked.outcome).toBe('not-needed')
      expect(unmarked.samePoints?.cardId).toBe('chase-sapphire-preferred')
      expect(samePointsText(catalog, unmarked)).toMatch(
        /^The Chase Sapphire Preferred earns Chase Ultimate Rewards too: /,
      )
    },
  )

  goldenTest(
    '#40n among the best cheaper cards, the same-points card is marked there instead of repeated',
    () => {
      const k = ask(
        withProfile(reserve({ enrolled: RESERVE_CREDITS }), 'pointsHeavy'),
      )
      const listed = k.replacements.find(
        (r) => r.cardId === 'chase-sapphire-preferred',
      )
      if (!listed) throw new Error('Sapphire Preferred is not listed')
      expect(listed.samePoints).toBe(true)
      expect(k.samePoints?.cardId).toBe('chase-sapphire-preferred')
      expect(samePointsText(catalog, k)).toBe('')
      expect(replacementLine(catalog, k, listed)).toMatch(
        /^Chase Sapphire Preferred, which earns Chase Ultimate Rewards too: /,
      )
    },
  )

  goldenTest(
    '#40o a card with no cheaper card on the same points has no such line',
    () => {
      const k = ask(
        wallet([
          { id: 'chase-aeroplan' },
          { id: 'chase-freedom-unlimited' },
          { id: 'citi-double-cash' },
        ]),
        'chase-aeroplan',
      )
      expect(k.samePoints).toBeNull()
      expect(k.replacements.some((r) => r.samePoints)).toBe(false)
      expect(samePointsText(catalog, k)).toBe('')
      expect(keepOrReplaceText(catalog, k)).not.toMatch(/ too: /)
    },
  )

  goldenTest(
    '#40p without a saved point value, the answer at transfer value is said too, from the same math as points-heavy',
    () => {
      const plain = (fields: object = {}) =>
        WalletSchema.parse({
          cards: [
            { id: 'chase-sapphire-reserve', enrolled: RESERVE_CREDITS },
            { id: 'chase-freedom-unlimited' },
            { id: 'citi-double-cash' },
          ],
          ...fields,
        })
      const k = ask(plain())
      const heavy = ask(withProfile(plain(), 'pointsHeavy'))
      expect(k.transfer?.cents).toBe(1.7)
      expect(k.transfer?.result.added).toBe(heavy.added)
      expect(k.transfer?.result.replacements[0]?.cardId).toBe(
        heavy.replacements[0]?.cardId,
      )
      const lead = heavy.replacements[0]
      expect(transferText(catalog, k)).toBe(
        `If you transfer Chase Ultimate Rewards to airlines and hotels and count them at 1.7¢ each, the Chase Sapphire Reserve adds about ${wholeDollars(heavy.added)} a year after its fee, and the Chase Sapphire Preferred would keep about ${wholeDollars(lead?.net ?? 0)} of it (${String(lead?.share)}%).`,
      )
      expect(keepOrReplaceText(catalog, k)).toContain(transferText(catalog, k))
      expect(ask(plain({ valuations: { UR: 1.2 } })).transfer).toBeNull()
      expect(heavy.transfer).toBeNull()
      const unmarked = ask(
        WalletSchema.parse({
          cards: [
            { id: 'chase-sapphire-reserve' },
            { id: 'chase-freedom-unlimited' },
            { id: 'citi-double-cash' },
          ],
        }),
      )
      const below = unmarked.transfer?.result
      expect(below?.outcome).toBe('not-needed')
      expect(transferText(catalog, unmarked)).toBe(
        `If you transfer Chase Ultimate Rewards to airlines and hotels and count them at 1.7¢ each, the Chase Sapphire Reserve adds about ${wholeDollars((below?.added ?? 0) + 795)} a year before fees, less than its $795 fee.`,
      )
      expect(
        ask(
          WalletSchema.parse({
            cards: [
              { id: 'amex-blue-cash-preferred' },
              { id: 'citi-double-cash' },
            ],
          }),
          'amex-blue-cash-preferred',
        ).transfer,
      ).toBeNull()
    },
  )

  goldenTest(
    "#40q rates the spending lines can't reach: the Reserve's Chase Travel under the other-travel line, and its flights and hotels under a single travel line",
    () => {
      const k = ask(reserve({ enrolled: RESERVE_CREDITS }))
      expect(hiddenRatesText(k)).toBe(
        'Chase Travel earns more on the Chase Sapphire Reserve than the Other travel line counts; add it as its own line for a closer answer. Lyft earns more on the Chase Sapphire Reserve than the Transit line counts; add it as its own line for a closer answer.',
      )
      expect(hiddenRatesText(k, ' in Find a card')).toBe(
        'Chase Travel earns more on the Chase Sapphire Reserve than the Other travel line counts; add it as its own line in Find a card for a closer answer. Lyft earns more on the Chase Sapphire Reserve than the Transit line counts; add it as its own line in Find a card for a closer answer.',
      )
      expect(keepOrReplaceText(catalog, k)).toContain(hiddenRatesText(k))
      const own = (lines: [string, number][]) =>
        ask(reserve({ enrolled: RESERVE_CREDITS }), undefined, TODAY, {
          lines: resolveSpendLines(
            catalog,
            lines.map(([what, monthly]) =>
              spendLineFor(catalog, what, monthly),
            ),
          ),
          typical: false,
        })
      expect(hiddenRatesText(own([['travel', 150]]))).toBe(
        'Chase Travel, flights and hotels earn more on the Chase Sapphire Reserve than the Travel line counts; add them as their own lines for a closer answer.',
      )
      expect(
        hiddenRatesText(
          own([
            ['travel', 300],
            ['flights', 200],
          ]),
        ),
      ).toBe(
        'Chase Travel and hotels earn more on the Chase Sapphire Reserve than the Travel line counts; add them as their own lines for a closer answer.',
      )
      expect(hiddenRatesText(own([['everything else', 800]]))).toBe('')
      expect(hiddenRatesText(own([['dining', 800]]))).toBe('')
      const preferred = ask(
        wallet([
          { id: 'chase-sapphire-preferred' },
          { id: 'chase-freedom-unlimited' },
          { id: 'citi-double-cash' },
        ]),
        'chase-sapphire-preferred',
      )
      expect(hiddenRatesText(preferred, ' in Find a card')).toBe(
        'Chase Travel, Airbnb, Vrbo and 3 more earn more on the Chase Sapphire Preferred than the Other travel line counts; add them as their own lines in Find a card for a closer answer. Lyft earns more on the Chase Sapphire Preferred than the Transit line counts; add it as its own line in Find a card for a closer answer.',
      )
      const askStreaming = (as: typeof withoutLike) =>
        ask(
          wallet([
            { id: 'chase-sapphire-preferred' },
            { id: 'chase-freedom-unlimited' },
            { id: 'citi-double-cash' },
          ]),
          'chase-sapphire-preferred',
          TODAY,
          {
            lines: resolveSpendLines(catalog, [
              spendLineFor(catalog, 'Streaming', 40),
              spendLineFor(catalog, 'Other travel', 30),
            ]).map((l) => ({ ...l, merchant: as(l.merchant) })),
            typical: false,
          },
        )
      // Counted at Netflix, streaming already earns what these services do.
      expect(hiddenRatesText(askStreaming((m) => m))).not.toContain('streaming')
      const typedStreaming = askStreaming(withoutLike)
      expect(hiddenRatesText(typedStreaming, ' in Find a card')).toBe(
        'Apple Music, Apple TV, Disney+ and 15 more streaming services earn more on the Chase Sapphire Preferred than the Streaming services line counts; add them as their own lines in Find a card for a closer answer. Chase Travel, Airbnb, Vrbo and 3 more earn more on the Chase Sapphire Preferred than the Other travel line counts; add them as their own lines in Find a card for a closer answer.',
      )
      const many = {
        ...typedStreaming,
        hidden: [
          ...typedStreaming.hidden,
          { line: 'Gas stations', parts: ['Shell'], one: true, kind: null },
          { line: 'Hotels', parts: ['Hyatt'], one: true, kind: null },
        ],
      }
      expect(hiddenRatesText(many)).toMatch(
        /for a closer answer\. The same goes for 2 other spending lines\.$/,
      )
      expect(hiddenRatesText(many).split('. ').length).toBe(3)
      const platinum = ask(
        wallet([{ id: 'amex-platinum' }, { id: 'citi-double-cash' }]),
        'amex-platinum',
      )
      expect(hiddenRatesText(platinum)).toBe(
        'Bookings through Amex Travel earn more on the Amex Platinum than the Other travel line counts; add them as their own lines for a closer answer.',
      )
    },
  )
})

describe('#41 online stores', () => {
  const two = WalletSchema.parse({
    cards: [{ id: 'amex-blue-cash-everyday' }, { id: 'citi-double-cash' }],
  })
  const onlineSpend = (spent: number) =>
    WalletSchema.parse({
      cards: [
        {
          id: 'amex-blue-cash-everyday',
          cap_usage: {
            'us-online-retail': { period: TODAY.slice(0, 4), spent },
          },
        },
      ],
    })

  goldenTest.each([
    ['Target', 'target.com', 0, '3%'],
    ['Target', 'target.com', 5950, '2%'],
    ['Walmart', 'walmart.com', 0, '3%'],
  ])(
    '%s names a better rate on %s after $%d of online spend',
    (store, domain, spent, rate) => {
      const rec = recommend(
        catalog,
        onlineSpend(spent),
        purchase(store, { amount: 100 }),
      )
      expect(rec.ranked[0]?.rate).toBe(1)
      expect(rec.ranked[0]?.reasoning[0]).toBe(
        `1% cash back. 3% at supermarkets doesn't count ${store}; ${domain} earns ${rate}.`,
      )
    },
  )

  goldenTest('Target omits the online rate when it cannot earn more', () => {
    for (const rec of [
      recommend(catalog, onlineSpend(6000), purchase('Target')),
      recommend(catalog, two, purchase('Target', { country: 'CA' })),
    ]) {
      expect(entry(rec, 'amex-blue-cash-everyday').reasoning[0]).not.toContain(
        'target.com',
      )
    }
  })

  goldenTest.each(['Target', 'Walmart'])(
    '%s uses the same exclusion wording without an online rate in store',
    (store) => {
      const rec = recommend(
        catalog,
        onlineSpend(0),
        purchase(store, { channel: 'in_store' }),
      )
      expect(rec.ranked[0]?.reasoning[0]).toBe(
        `1% cash back. 3% at supermarkets doesn't count ${store}.`,
      )
    },
  )

  goldenTest.each(['Target', 'Walmart'])(
    '%s uses short in-store wording for Amex Gold without an online bonus',
    (store) => {
      const rec = recommend(
        catalog,
        WalletSchema.parse({ cards: [{ id: 'amex-gold' }] }),
        purchase(store, { channel: 'in_store' }),
      )
      expect(rec.ranked[0]?.reasoning[0]).toBe(
        `1x Amex Membership Rewards, 1% back at 1¢ a point. 4x at supermarkets doesn't count ${store}.`,
      )
    },
  )

  goldenTest(
    '#41a Amazon with no channel is an online purchase: Blue Cash Everyday 3%, capped',
    () => {
      const rec = recommend(catalog, two, purchase('Amazon', { amount: 100 }))
      expect(rec.merchant.channel).toBe('online')
      const top = rec.ranked[0]
      expect(top?.cardId).toBe('amex-blue-cash-everyday')
      expect(top?.matchedRule).toBe('us-online-retail')
      expect(top?.effectiveReturnPct).toBeCloseTo(3)
      expect(top?.capped).toBe(true)
      expectSome(
        rec.assumptions,
        /^Assumes an online purchase, since Amazon sells online\.$/,
      )
      const every = exploreCards(
        catalog,
        {
          merchant: 'Amazon',
          category: null,
          amount: null,
          channel: null,
          date: TODAY,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      const everyday = every.ranked.find(
        (e) => e.cardId === 'amex-blue-cash-everyday',
      )
      expect(everyday?.effectiveReturnPct).toBeCloseTo(3)
      expect(everyday?.requirements.cap).toMatchObject({
        amount: 6000,
        period: 'calendar_year',
        thenRate: 1,
      })
      expectSome(
        every.assumptions,
        /^Assumes an online purchase, since Amazon sells online\.$/,
      )
    },
  )

  goldenTest('#41b an in-store channel the caller gives is kept', () => {
    const rec = recommend(
      catalog,
      two,
      purchase('Amazon', { amount: 100, channel: 'in_store' }),
    )
    expect(rec.merchant.channel).toBe('in_store')
    expect(rec.ranked[0]?.cardId).toBe('citi-double-cash')
    expect(entry(rec, 'amex-blue-cash-everyday').matchedRule).toBeNull()
    expect(rec.assumptions.join(' ')).not.toMatch(/online purchase/)
  })

  goldenTest(
    '#41d an online store bought in store says so, not that it counts as online retail',
    () => {
      const rec = recommend(
        catalog,
        two,
        purchase('Chewy', { amount: 50, channel: 'in_store' }),
      )
      expect(rec.assumptions.join(' ')).not.toMatch(/online retail/)
      expectSome(
        rec.assumptions,
        /^Chewy sells online, but you said you're buying in store, so rates for online shopping don't apply\.$/,
      )
      const every = exploreCards(
        catalog,
        {
          merchant: 'Chewy',
          category: null,
          amount: null,
          channel: 'in_store',
          date: TODAY,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      expect(every.assumptions.join(' ')).not.toMatch(/online retail/)
      const online = recommend(catalog, two, purchase('Chewy', { amount: 50 }))
      expectSome(online.assumptions, /^Assumes Chewy counts as online retail/)
    },
  )

  goldenTest(
    '#41c online retail as a kind of purchase is online; a store whose website alone is online retail is not',
    () => {
      const kind = recommend(
        catalog,
        two,
        purchase('online shopping'),
        resolvePlace(catalog, 'online shopping', null),
      )
      expectSome(kind.assumptions, /^Assumes an online purchase\.$/)
      expect(kind.merchant.channel).toBe('online')
      expect(kind.ranked[0]?.cardId).toBe('amex-blue-cash-everyday')
      const petco = recommend(catalog, two, purchase('Petco'))
      expect(petco.merchant.channel).not.toBe('online')
      expect(entry(petco, 'amex-blue-cash-everyday').matchedRule).toBeNull()
    },
  )
})

describe('#42 merchant types with a code of their own', () => {
  const wallet = (cards: object[], memberships: string[] = []) =>
    withProfile(WalletSchema.parse({ cards, memberships }), 'flat')

  goldenTest(
    '#42a KOA on the Costco Anywhere Visa earns 1%: Citi leaves campgrounds out of travel',
    () => {
      const rec = recommend(
        catalog,
        wallet([
          { id: 'citi-costco-anywhere-visa' },
          { id: 'citi-strata-premier' },
        ]),
        purchase('KOA', { amount: 120, channel: 'in_store' }),
      )
      expect(rec.merchant.category).toBe('travel.campgrounds')
      const costco = entry(rec, 'citi-costco-anywhere-visa')
      expect(costco.matchedRule).toBeNull()
      expect(costco.effectiveReturnPct).toBeCloseTo(1)
      expect(entry(rec, 'citi-strata-premier').matchedRule).not.toBe(
        'travel-agencies',
      )
    },
  )

  goldenTest(
    '#42b Greyhound on Wells Fargo Autograph earns 1x: intercity buses are out of its transit',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'wells-fargo-autograph' }]),
        purchase('Greyhound', { amount: 60, channel: 'online' }),
      )
      const autograph = entry(rec, 'wells-fargo-autograph')
      expect(autograph.matchedRule).toBeNull()
      expect(autograph.rate).toBe(1)
    },
  )

  goldenTest('#42c a caterer on the Verizon Visa earns 4%', () => {
    const rec = recommend(
      catalog,
      wallet([{ id: 'verizon-visa-card' }], ['verizon-account']),
      purchase('caterer', { amount: 900 }),
      resolvePlace(catalog, 'caterer', null),
    )
    expect(rec.merchant.category).toBe('caterers')
    const verizon = entry(rec, 'verizon-visa-card')
    expect(verizon.matchedRule).toBe('caterers')
    expect(verizon.effectiveReturnPct).toBeCloseTo(4)
  })

  goldenTest(
    '#42d a bar on the Amex Gold earns 1x; a card whose dining counts bars earns its dining rate',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'amex-gold' }, { id: 'chase-sapphire-preferred' }]),
        purchase('bar', { amount: 40, channel: 'in_store' }),
        resolvePlace(catalog, 'bar', 'in_store'),
      )
      expect(rec.merchant.category).toBe('dining.bars')
      const gold = entry(rec, 'amex-gold')
      expect(gold.matchedRule).toBeNull()
      expect(gold.rate).toBe(1)
      expect(entry(rec, 'chase-sapphire-preferred').rate).toBe(3)
    },
  )

  goldenTest(
    "#42e an insurance premium paid online doesn't earn Customized Cash's 3% on online shopping",
    () => {
      const rec = recommend(
        catalog,
        wallet([
          {
            id: 'bank-of-america-customized-cash-rewards',
            chosen: {
              period: '2026',
              picks: { 'three-percent': ['online-shopping'] },
            },
          },
        ]),
        purchase('insurance', { amount: 600, channel: 'online' }),
        resolvePlace(catalog, 'insurance', 'online'),
      )
      expect(rec.merchant.category).toBe('insurance')
      const ccr = entry(rec, 'bank-of-america-customized-cash-rewards')
      expect(ccr.matchedRule).toBeNull()
      expect(ccr.effectiveReturnPct).toBeCloseTo(1)
    },
  )

  goldenTest('#42f a toy store on the Venmo card earns 3%', () => {
    const rec = recommend(
      catalog,
      wallet([{ id: 'venmo-credit-card' }]),
      purchase('LEGO Store', { amount: 80, channel: 'in_store' }),
    )
    expect(rec.merchant.category).toBe('toy_store')
    const venmo = entry(rec, 'venmo-credit-card')
    expect(venmo.matchedRule).toBe('entertainment-other')
    expect(venmo.effectiveReturnPct).toBeCloseTo(3)
  })

  goldenTest(
    '#42g Total Wine on the Nordstrom Visa earns 2x: Nordstrom counts liquor stores as grocery',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'td-bank-nordstrom-visa' }]),
        purchase('Total Wine', { amount: 70, channel: 'in_store' }),
      )
      const nordstrom = entry(rec, 'td-bank-nordstrom-visa')
      expect(nordstrom.matchedRule).toBe('specialty-food')
      expect(nordstrom.rate).toBe(2)
    },
  )
})

describe('#43 more merchant types with a code of their own', () => {
  const wallet = (cards: object[], memberships: string[] = []) =>
    withProfile(WalletSchema.parse({ cards, memberships }), 'flat')
  const place = (text: string, channel: 'online' | 'in_store' | null) =>
    resolvePlace(catalog, text, channel)
  const cashPlus = {
    id: 'usbank-cash-plus',
    chosen: {
      period: '2026-Q4',
      picks: {
        'five-percent': ['ground-transportation', 'fast-food'],
        'two-percent': ['restaurants'],
      },
    },
  }

  goldenTest(
    '#43a an amusement park on the Venmo card earns 3%, and on Capital One Savor',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'venmo-credit-card' }, { id: 'capital-one-savor' }]),
        purchase('amusement park', { amount: 200, channel: 'in_store' }),
        place('amusement park', 'in_store'),
      )
      expect(rec.merchant.category).toBe('entertainment.amusement_parks')
      expect(entry(rec, 'venmo-credit-card').effectiveReturnPct).toBeCloseTo(3)
      expect(entry(rec, 'capital-one-savor').effectiveReturnPct).toBeCloseTo(3)
    },
  )

  goldenTest(
    "#43b a tourist attraction earns 1x on Citi Strata's live entertainment pick, which leaves attractions out",
    () => {
      const rec = recommend(
        catalog,
        wallet([
          {
            id: 'citi-strata',
            chosen: {
              period: '2026',
              picks: { 'self-select': ['live-entertainment'] },
            },
          },
          { id: 'capital-one-savor' },
        ]),
        purchase('tourist attraction', { amount: 60, channel: 'in_store' }),
        place('tourist attraction', 'in_store'),
      )
      expect(rec.merchant.category).toBe('entertainment.attractions')
      const strata = entry(rec, 'citi-strata')
      expect(strata.matchedRule).toBeNull()
      expect(strata.rate).toBe(1)
      expect(entry(rec, 'capital-one-savor').effectiveReturnPct).toBeCloseTo(3)
    },
  )

  goldenTest(
    '#43c software on the Amex Business Gold earns 4x when electronics, software and cloud is a top category',
    () => {
      const rec = recommend(
        catalog,
        wallet([
          {
            id: 'amex-business-gold',
            chosen: {
              period: '2026-10',
              picks: {
                'top-two': ['us-electronics-software-cloud', 'us-restaurants'],
              },
            },
          },
          { id: 'amex-business-platinum' },
        ]),
        purchase('software', { amount: 300, channel: 'online' }),
        place('software', 'online'),
      )
      expect(rec.merchant.category).toBe('software')
      const gold = entry(rec, 'amex-business-gold')
      expect(gold.matchedRule).toBe('top-two-us')
      expect(gold.rate).toBe(4)
      const platinum = entry(rec, 'amex-business-platinum')
      expect(platinum.matchedRule).toBe('us-electronics-software-cloud')
      expect(platinum.rate).toBe(2)
    },
  )

  goldenTest(
    "#43d parking earns 1% on U.S. Bank Cash+'s ground transportation pick, and 1x on Atmos Ascent",
    () => {
      const rec = recommend(
        catalog,
        wallet([
          cashPlus,
          { id: 'bank-of-america-atmos-rewards-ascent' },
          { id: 'chase-sapphire-preferred' },
        ]),
        purchase('parking', { amount: 25 }),
        place('parking', null),
      )
      expect(rec.merchant.category).toBe('transit.parking')
      const plus = entry(rec, 'usbank-cash-plus')
      expect(plus.matchedRule).toBeNull()
      expect(plus.effectiveReturnPct).toBeCloseTo(1)
      const ascent = entry(rec, 'bank-of-america-atmos-rewards-ascent')
      expect(ascent.matchedRule).toBeNull()
      expect(ascent.rate).toBe(1)
      expect(entry(rec, 'chase-sapphire-preferred').rate).toBe(2)
    },
  )

  goldenTest(
    "#43e tolls earn 1% on Cash+'s ground transportation pick, and 2x on Atmos Ascent's local transit",
    () => {
      const rec = recommend(
        catalog,
        wallet([cashPlus, { id: 'bank-of-america-atmos-rewards-ascent' }]),
        purchase('tolls', { amount: 40 }),
        place('tolls', null),
      )
      expect(rec.merchant.category).toBe('transit.tolls')
      const plus = entry(rec, 'usbank-cash-plus')
      expect(plus.matchedRule).toBeNull()
      expect(plus.effectiveReturnPct).toBeCloseTo(1)
      const ascent = entry(rec, 'bank-of-america-atmos-rewards-ascent')
      expect(ascent.matchedRule).toBe('gas-ev-cable-streaming-transit')
      expect(ascent.rate).toBe(2)
    },
  )

  goldenTest(
    "#43f taxes paid online don't earn Customized Cash's 3% on online shopping",
    () => {
      const rec = recommend(
        catalog,
        wallet([
          {
            id: 'bank-of-america-customized-cash-rewards',
            chosen: {
              period: '2026',
              picks: { 'three-percent': ['online-shopping'] },
            },
          },
        ]),
        purchase('taxes', { amount: 2000, channel: 'online' }),
        place('taxes', 'online'),
      )
      expect(rec.merchant.category).toBe('government.taxes')
      const ccr = entry(rec, 'bank-of-america-customized-cash-rewards')
      expect(ccr.matchedRule).toBeNull()
      expect(ccr.effectiveReturnPct).toBeCloseTo(1)
    },
  )

  goldenTest(
    "#43g taxes and tuition earn U.S. Bank Smartly's 2% base, not its Earning Bonus; other government fees earn the bonus",
    () => {
      const smartly = (text: string) =>
        entry(
          recommend(
            catalog,
            wallet([{ id: 'usbank-smartly' }], ['usbank-smartly-50']),
            purchase(text, { amount: 500 }),
            place(text, null),
          ),
          'usbank-smartly',
        )
      expect(smartly('taxes').matchedRule).toBeNull()
      expect(smartly('taxes').effectiveReturnPct).toBeCloseTo(2)
      expect(smartly('tuition').matchedRule).toBeNull()
      expect(smartly('tuition').effectiveReturnPct).toBeCloseTo(2)
      expect(smartly('government services').matchedRule).toBe(
        'everything-smartly-50',
      )
    },
  )

  goldenTest(
    '#43h Home Chef earns 3x on Sapphire Preferred as online grocery, and 1x on the Amex Gold, whose supermarkets leave meal kits out',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'chase-sapphire-preferred' }, { id: 'amex-gold' }]),
        purchase('Home Chef', { amount: 90 }),
      )
      expect(rec.merchant.category).toBe('meal_kit')
      const csp = entry(rec, 'chase-sapphire-preferred')
      expect(csp.matchedRule).toBe('online-grocery')
      expect(csp.rate).toBe(3)
      const gold = entry(rec, 'amex-gold')
      expect(gold.matchedRule).toBeNull()
      expect(gold.rate).toBe(1)
    },
  )

  goldenTest(
    '#43i golf on the Venmo card earns 3%; Capital One Savor leaves golf courses out of entertainment',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'venmo-credit-card' }, { id: 'capital-one-savor' }]),
        purchase('golf course', { amount: 80, channel: 'in_store' }),
        place('golf course', 'in_store'),
      )
      expect(rec.merchant.category).toBe('golf')
      const venmo = entry(rec, 'venmo-credit-card')
      expect(venmo.matchedRule).toBe('entertainment-other')
      expect(venmo.effectiveReturnPct).toBeCloseTo(3)
      expect(entry(rec, 'capital-one-savor').matchedRule).toBeNull()
    },
  )

  goldenTest(
    "#43j a pet store earns 3x on Citi Strata's pet supply pick, and a salon or cosmetics store on its cosmetics, barbers and salons pick",
    () => {
      const strata = (pick: string, text: string) =>
        entry(
          recommend(
            catalog,
            wallet([
              {
                id: 'citi-strata',
                chosen: { period: '2026', picks: { 'self-select': [pick] } },
              },
            ]),
            purchase(text, { amount: 70, channel: 'in_store' }),
            place(text, 'in_store'),
          ),
          'citi-strata',
        )
      expect(strata('pet-supply-stores', 'Petco').rate).toBe(3)
      expect(strata('cosmetics-barbers-salons', 'hair salon').rate).toBe(3)
      expect(strata('cosmetics-barbers-salons', 'Sephora').rate).toBe(3)
      expect(strata('select-streaming', 'Petco').rate).toBe(1)
    },
  )

  goldenTest(
    '#43k a toy store paid online earns 3% on the Amex Blue Cash Everyday as U.S. online retail',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'amex-blue-cash-everyday' }]),
        purchase('toy store', { amount: 50, channel: 'online' }),
        place('toy store', 'online'),
      )
      expect(rec.merchant.category).toBe('toy_store')
      const bce = entry(rec, 'amex-blue-cash-everyday')
      expect(bce.matchedRule).toBe('us-online-retail')
      expect(bce.effectiveReturnPct).toBeCloseTo(3)
    },
  )
})

describe('#44 a held card leads on its credit when no amount is given', () => {
  const wallet = (cards: object[]) =>
    withProfile(WalletSchema.parse({ cards }), 'flat')
  const uberWallet = (gold: object = {}) =>
    wallet([
      { id: 'amex-platinum' },
      { id: 'amex-gold', ...gold },
      { id: 'amex-blue-cash-preferred' },
      { id: 'sofi-unlimited-2' },
    ])
  const uber = (overrides: Partial<Omit<Purchase, 'merchant'>> = {}) =>
    purchase('Uber', overrides)
  const order = (rec: Recommendation) => rec.ranked.map((r) => r.cardId)

  goldenTest(
    '#44a Uber with no amount: the Uber Cash leads once, paid with the best Amex here',
    () => {
      const rec = recommend(catalog, uberWallet(), uber())
      expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
      expect(order(rec)[0]).toBe('amex-blue-cash-preferred')
      expect(
        rec.ranked.filter((r) => r.leadsOnCredit).map((r) => r.cardId),
      ).toEqual(['amex-blue-cash-preferred'])
      expect(rec.creditLead).toMatchObject({
        cardId: 'amex-blue-cash-preferred',
        creditId: 'uber-cash',
        left: 25,
      })
      expect(rec.creditLead?.text).toBe(
        'Your Uber Cash covers up to $25 this month ($15 from Amex Platinum and $10 from Amex Gold). Pay with Amex Blue Cash Preferred, also an Amex, for 3% on anything over. Only on U.S. rides and orders paid with an Amex card; not for a card added through Apple Pay or PayPal.',
      )
      expect(rec.decision?.effectiveReturnPct).toBeCloseTo(3)
      expect(rec.sensitivity).toBeNull()
      expect(rec.ifEnrolled).toEqual([])
    },
  )

  goldenTest('#44b December pays $45, other months $25', () => {
    const december = recommend(
      catalog,
      uberWallet(),
      uber({ date: '2026-12-05' }),
    )
    expect(december.creditLead?.left).toBe(45)
    expect(december.creditLead?.text).toMatch(
      /covers up to \$45 this month \(\$35 from Amex Platinum and \$10 from Amex Gold\)/,
    )
    const november = recommend(
      catalog,
      uberWallet(),
      uber({ date: '2026-11-05' }),
    )
    expect(november.creditLead?.left).toBe(25)
  })

  goldenTest(
    '#44c with an amount, the Uber Cash pays first and any Amex spends it',
    () => {
      const rec = recommend(catalog, uberWallet(), uber({ amount: 25 }))
      expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
      expect(rec.creditLead).toBeNull()
      expect(rec.ranked.every((r) => !r.leadsOnCredit)).toBe(true)
      const bcp = entry(rec, 'amex-blue-cash-preferred')
      expect(bcp.credit?.dollars).toBe(25)
      expect(bcp.charged).toBe(0)
      expect(entry(rec, 'sofi-unlimited-2').credit).toBeNull()
      expect(entry(rec, 'sofi-unlimited-2').charged).toBe(25)
    },
  )

  goldenTest(
    '#44c2 a balance any Amex spends counts from a card that is not taken here',
    () => {
      const elsewhere = {
        ...catalog,
        cards: catalog.cards.map((c) =>
          c.id === 'amex-platinum' ? { ...c, only_at: ['costco'] } : c,
        ),
      }
      const cards = wallet([
        { id: 'amex-platinum' },
        { id: 'amex-blue-cash-everyday' },
        { id: 'chase-sapphire-reserve' },
      ])
      const rec = recommend(elsewhere, cards, uber({ amount: 15 }))
      expect(rec.decision?.cardId).toBe('amex-blue-cash-everyday')
      expect(entry(rec, 'amex-blue-cash-everyday').credit?.dollars).toBe(15)
      expect(order(rec)).not.toContain('amex-platinum')
    },
  )

  goldenTest(
    "#44d Gold's Uber Cash used up: Platinum's alone leads, and with none left the rates decide",
    () => {
      const used = {
        credit_usage: { 'uber-cash': { period: '2026-10', used: 10 } },
      }
      const rec = recommend(catalog, uberWallet(used), uber())
      expect(rec.creditLead).toMatchObject({
        cardId: 'amex-blue-cash-preferred',
        left: 15,
      })
      expect(rec.creditLead?.text).toMatch(/\(\$15 from Amex Platinum\)/)
      expect(entry(rec, 'amex-gold').leadsOnCredit).toBe(false)
      const alone = recommend(
        catalog,
        wallet([
          { id: 'amex-gold', ...used },
          { id: 'amex-blue-cash-preferred' },
        ]),
        uber(),
      )
      expect(alone.decision?.cardId).toBe('amex-blue-cash-preferred')
      expect(alone.creditLead).toBeNull()
      expect(alone.balance).toBeNull()
    },
  )

  const lululemonWallet = (platinum: object = {}) =>
    wallet([
      { id: 'amex-platinum', ...platinum },
      { id: 'amex-gold' },
      { id: 'chase-freedom-unlimited' },
      { id: 'citi-double-cash' },
    ])
  const lululemon = (amount: number | null = null) =>
    purchase('Lululemon', { amount, channel: 'in_store' })

  goldenTest(
    '#44e Lululemon, Platinum not enrolled: the rate pick, then Platinum with what enrolling would give',
    () => {
      const rec = recommend(catalog, lululemonWallet(), lululemon())
      expect(rec.decision?.cardId).toBe('citi-double-cash')
      expect(order(rec).slice(0, 3)).toEqual([
        'citi-double-cash',
        'amex-platinum',
        'chase-freedom-unlimited',
      ])
      expect(rec.creditLead).toBeNull()
      expect(rec.ifEnrolled).toEqual([
        {
          cardId: 'amex-platinum',
          creditId: 'lululemon',
          left: 75,
          text: "Or Amex Platinum, if you've enrolled its Lululemon credit: $75 left this quarter.",
        },
      ])
      const priced = recommend(catalog, lululemonWallet(), lululemon(100))
      expect(priced.decision?.cardId).toBe('citi-double-cash')
      expect(order(priced)[1]).toBe('amex-platinum')
      expect(priced.ifEnrolled.map((l) => l.cardId)).toEqual(['amex-platinum'])
    },
  )

  goldenTest('#44f enrolled, Platinum leads at Lululemon', () => {
    const rec = recommend(
      catalog,
      lululemonWallet({ enrolled: ['lululemon'] }),
      lululemon(),
    )
    expect(rec.decision?.cardId).toBe('amex-platinum')
    expect(rec.creditLead?.text).toBe(
      "Use Amex Platinum: its Lululemon credit is worth up to $75 this quarter. Once it's used up, Citi Double Cash earns 2%.",
    )
    expect(rec.ifEnrolled).toEqual([])
  })

  goldenTest('#44g every-card answers rank by rate alone', () => {
    const rec = recommend(catalog, uberWallet(), uber(), undefined, {
      credits: false,
    })
    expect(rec.creditLead).toBeNull()
    expect(rec.ifEnrolled).toEqual([])
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    const every = exploreCards(
      catalog,
      {
        merchant: 'Uber',
        category: null,
        amount: null,
        channel: null,
        date: TODAY,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    expect(every.ranked[0]?.cardId).not.toBe('amex-platinum')
  })

  goldenTest(
    '#44h a listed credit, or one that needs a minimum purchase, never leads',
    () => {
      const delta = recommend(
        catalog,
        wallet([
          { id: 'amex-platinum', enrolled: ['airline-fee'] },
          { id: 'citi-double-cash' },
        ]),
        purchase('Delta'),
      )
      expect(delta.creditLead).toBeNull()
      expect(delta.ranked.every((r) => !r.leadsOnCredit)).toBe(true)
      const vacation = recommend(
        catalog,
        wallet([{ id: 'barclays-jetblue-plus' }, { id: 'citi-double-cash' }]),
        purchase('JetBlue Vacations'),
      )
      expect(vacation.creditLead).toBeNull()
    },
  )
})

describe('#45 Uber Cash, DashPass and DoorDash promos', () => {
  const wallet = (cards: object[]) =>
    withProfile(WalletSchema.parse({ cards }), 'flat')
  const DECEMBER = '2026-12-02'
  const amexThree = () =>
    wallet([
      { id: 'amex-platinum' },
      { id: 'amex-gold' },
      { id: 'amex-blue-cash-preferred' },
    ])
  const at = (
    merchant: string,
    overrides: Partial<Omit<Purchase, 'merchant'>> = {},
  ) => purchase(merchant, { date: DECEMBER, ...overrides })
  const every = (merchant: string) =>
    exploreCards(
      catalog,
      { merchant, category: null, amount: null, channel: null, date: DECEMBER },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )

  goldenTest(
    '#45a Uber, no amount: $45 of Uber Cash leads, paid with Blue Cash Preferred',
    () => {
      const rec = recommend(catalog, amexThree(), at('Uber'))
      expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
      expect(rec.creditLead?.text).toBe(
        'Your Uber Cash covers up to $45 this month ($35 from Amex Platinum and $10 from Amex Gold). Pay with Amex Blue Cash Preferred, also an Amex, for 3% on anything over. Only on U.S. rides and orders paid with an Amex card; not for a card added through Apple Pay or PayPal.',
      )
      expect(rec.balance).toMatchObject({
        name: 'Uber Cash',
        network: 'amex',
        left: 45,
        cardId: 'amex-blue-cash-preferred',
        applied: null,
        charged: null,
        from: [
          { cardId: 'amex-platinum', left: 35 },
          { cardId: 'amex-gold', left: 10 },
        ],
      })
      // One balance, never two rival picks.
      expect(rec.ranked.filter((r) => r.leadsOnCredit)).toHaveLength(1)
      expect(entry(rec, 'amex-gold').credit).toMatchObject({
        called: 'Uber Cash',
        checkout: true,
        left: 45,
      })
      for (const r of rec.ranked)
        expect([...r.reasoning, ...rec.notes].join(' ')).not.toMatch(
          /statement credit/,
        )
      // The lead says how much and from which cards, and the caveat every
      // card's Uber Cash shares, once; the rows don't repeat them.
      const rows = rec.ranked.flatMap((r) => r.reasoning).join(' ')
      expect(rows).not.toMatch(/\$35 from Amex Platinum|Apple Pay/)
      expect(entry(rec, 'amex-gold').reasoning).toContain(
        '1x Amex Membership Rewards, its everyday rate (no bonus here), 1% back at 1¢ a point.',
      )
      expect(
        entry(rec, 'amex-blue-cash-preferred').reasoning.join(' '),
      ).toContain('Paying with it spends your Uber Cash first')
      expect(entry(rec, 'amex-platinum').reasoning.join(' ')).toContain(
        'Uber Cash is added to your Uber account each month once the card is in it, plus an extra $20 in December.',
      )
      for (const id of ['amex-gold', 'amex-platinum'])
        expect(entry(rec, id).reasoning.join(' ')).not.toMatch(
          /spends your Uber Cash/,
        )
    },
  )

  goldenTest('#45b Uber, $25: the Uber Cash covers it, charged $0', () => {
    const rec = recommend(catalog, amexThree(), at('Uber', { amount: 25 }))
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    const top = entry(rec, 'amex-blue-cash-preferred')
    expect(top.charged).toBe(0)
    expect(top.earned).toBe(0)
    expect(top.credit?.dollars).toBe(25)
    expect(rec.balance).toMatchObject({ applied: 25, charged: 0 })
    expect(rec.balance?.text).toBe(
      'Your Uber Cash covers all $25 of this ($35 from Amex Platinum and $10 from Amex Gold this month), so any Amex card costs you nothing here; Amex Blue Cash Preferred earns the most, 3%, if the total comes to more. Only on U.S. rides and orders paid with an Amex card; not for a card added through Apple Pay or PayPal.',
    )
    // Every Amex ties at the top, which isn't a tie worth a note.
    expect(rec.notes.some((n) => /also earn/.test(n))).toBe(false)
  })

  goldenTest(
    '#45c Uber, $60: $45 of Uber Cash, then 3% on the $15 Blue Cash Preferred is charged',
    () => {
      const rec = recommend(catalog, amexThree(), at('Uber', { amount: 60 }))
      expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
      const top = entry(rec, 'amex-blue-cash-preferred')
      expect(top.charged).toBe(15)
      expect(top.earned).toBe(0.45)
      expect(top.credit?.dollars).toBe(45)
      expect(rec.balance).toMatchObject({ applied: 45, charged: 15 })
      expect(rec.balance?.text).toBe(
        '$45 of your Uber Cash pays first ($35 from Amex Platinum and $10 from Amex Gold this month), so Amex Blue Cash Preferred is charged the other $15 and earns 3% on it. Only on U.S. rides and orders paid with an Amex card; not for a card added through Apple Pay or PayPal.',
      )
      expect(rec.notes).toContain(rec.balance?.text)
      // Platinum earns 1% on the same $15, not on all $60.
      expect(entry(rec, 'amex-platinum').earned).toBe(0.15)
      expect(top.reasoning).toContain(
        'Your Uber Cash pays $45 of it; the card earns only on the rest.',
      )
      for (const id of ['amex-gold', 'amex-platinum'])
        expect(entry(rec, id).reasoning.join(' ')).not.toMatch(/Uber Cash pays/)
    },
  )

  goldenTest(
    '#45d Uber Eats, $30, Gold and Platinum: the Uber Cash covers it, Gold for any remainder',
    () => {
      const both = wallet([{ id: 'amex-gold' }, { id: 'amex-platinum' }])
      const december = recommend(catalog, both, at('Uber Eats', { amount: 30 }))
      expect(december.decision?.cardId).toBe('amex-gold')
      expect(entry(december, 'amex-gold').charged).toBe(0)
      const november = recommend(
        catalog,
        both,
        at('Uber Eats', { amount: 30, date: '2026-11-10' }),
      )
      expect(november.decision?.cardId).toBe('amex-gold')
      expect(entry(november, 'amex-gold').charged).toBe(5)
      expect(entry(november, 'amex-gold').earned).toBe(0.2)
      expect(november.balance?.text).toMatch(
        /^\$25 of your Uber Cash pays first .* so Amex Gold is charged the other \$5 and earns 4% on it\. Only on U\.S\. rides/,
      )
    },
  )

  goldenTest('#45e no Amex in the wallet: no Uber Cash', () => {
    const rec = recommend(
      catalog,
      wallet([{ id: 'chase-sapphire-preferred' }, { id: 'citi-double-cash' }]),
      at('Uber', { amount: 30 }),
    )
    expect(rec.balance).toBeNull()
    expect(rec.ranked.every((r) => r.credit === null)).toBe(true)
    expect(rec.ranked.every((r) => r.charged === 30)).toBe(true)
  })

  goldenTest(
    '#45f a non-Amex card that earns more: selecting it gives up the Uber Cash',
    () => {
      const rec = recommend(
        catalog,
        wallet([{ id: 'amex-gold' }, { id: 'chase-sapphire-preferred' }]),
        at('Uber'),
      )
      expect(rec.decision?.cardId).toBe('amex-gold')
      expect(rec.creditLead?.text).toBe(
        'Your Uber Cash covers up to $10 this month ($10 from Amex Gold). Pay with Amex Gold for 1% on anything over. Only on U.S. rides and orders paid with an Amex card; not for a card added through Apple Pay or PayPal. Chase Sapphire Preferred earns 2% here, but selecting a non-Amex card means giving up the Uber Cash.',
      )
    },
  )

  goldenTest('#45g Postmates resolves and gets the Uber Cash', () => {
    const rec = recommend(catalog, amexThree(), at('Postmates'))
    expect(rec.merchant.merchantId).toBe('postmates')
    expect(rec.decision?.cardId).toBe('amex-gold')
    expect(rec.creditLead?.left).toBe(45)
    expect(rec.creditLead?.text).toMatch(/^Your Uber Cash covers up to \$45/)
  })

  const goldAndPreferred = () =>
    wallet([{ id: 'amex-gold' }, { id: 'chase-sapphire-preferred' }])

  goldenTest(
    "#45h DoorDash, $40, Gold and Sapphire Preferred: Gold, with Sapphire Preferred's DashPass said under it",
    () => {
      const rec = recommend(
        catalog,
        goldAndPreferred(),
        at('DoorDash', { amount: 40 }),
      )
      expect(rec.decision?.cardId).toBe('amex-gold')
      expect(rec.perks).toEqual([
        {
          cardId: 'chase-sapphire-preferred',
          perkId: 'dashpass',
          name: 'DashPass',
          more: 0.4,
          text: "Amex Gold earns $0.40 more on this $40 order. Chase Sapphire Preferred's DashPass ($0 delivery fees and reduced service fees on eligible orders) applies only when you pay with it, so if those fees would come to more than $0.40, pay with Chase Sapphire Preferred.",
        },
      ])
      const noAmount = recommend(catalog, goldAndPreferred(), at('DoorDash'))
      expect(noAmount.perks[0]?.text).toBe(
        "Amex Gold earns 4% here, Chase Sapphire Preferred 3%. Chase Sapphire Preferred's DashPass ($0 delivery fees and reduced service fees on eligible orders) applies only when you pay with it, so weigh the fees it saves against that difference.",
      )
      // The pick is the DashPass card itself: nothing to say.
      const alone = recommend(
        catalog,
        wallet([
          { id: 'chase-sapphire-preferred' },
          { id: 'citi-double-cash' },
        ]),
        at('DoorDash', { amount: 40 }),
      )
      expect(alone.decision?.cardId).toBe('chase-sapphire-preferred')
      expect(alone.perks).toEqual([])
      // Past the last day to activate, earnrate can't tell, so it says nothing.
      const late = recommend(
        catalog,
        wallet([{ id: 'amex-gold' }, { id: 'chase-ihg-one-rewards' }]),
        at('DoorDash', { date: '2028-02-01' }),
      )
      expect(late.perks).toEqual([])
    },
  )

  goldenTest(
    "#45i DoorDash with Sapphire Reserve: its $15 promo leads once it's activated",
    () => {
      const reserve = (enrolled: string[]) =>
        wallet([
          { id: 'chase-sapphire-reserve', enrolled },
          { id: 'amex-gold' },
        ])
      const ready = recommend(catalog, reserve(['doordash']), at('DoorDash'))
      expect(ready.decision?.cardId).toBe('chase-sapphire-reserve')
      expect(ready.creditLead?.text).toBe(
        "Use Chase Sapphire Reserve: its DoorDash credit is worth up to $15 this month. Once it's used up, Amex Gold earns 4%.",
      )
      expect(ready.perks).toEqual([])
      const notYet = recommend(catalog, reserve([]), at('DoorDash'))
      expect(notYet.decision?.cardId).toBe('amex-gold')
      expect(notYet.ifEnrolled.map((e) => e.cardId)).toEqual([
        'chase-sapphire-reserve',
      ])
      expect(notYet.perks.map((p) => p.cardId)).toEqual([
        'chase-sapphire-reserve',
      ])
      // Taken off at checkout: the card earns only on what it's charged.
      const priced = recommend(
        catalog,
        reserve(['doordash']),
        at('DoorDash', { amount: 40 }),
      )
      const sr = entry(priced, 'chase-sapphire-reserve')
      expect(sr.credit).toMatchObject({ checkout: true, dollars: 15 })
      expect(sr.charged).toBe(25)
      expect(sr.earned).toBe(0.75)
      expect(priced.decision?.cardId).toBe('chase-sapphire-reserve')
    },
  )

  goldenTest('#45j every-card DoorDash names the DashPass cards', () => {
    const r = every('DoorDash')
    expect(r.perks).toHaveLength(1)
    const [dashpass] = r.perks
    expect(dashpass?.cardIds.slice(0, 2)).toEqual([
      'chase-sapphire-preferred',
      'chase-sapphire-reserve',
    ])
    expect(dashpass?.cardIds).not.toContain('amex-gold')
    expect(dashpass?.text).toMatch(
      /^DashPass \(\$0 delivery fees and reduced service fees on eligible orders\) comes free for a time with Chase Sapphire Preferred, Chase Sapphire Reserve, .* and \d+ more Chase cards once you activate it, and applies only to orders paid with that card\.$/,
    )
    expect(r.credits.map((c) => c.cardId)).toEqual(['chase-sapphire-reserve'])
    expect(formatExploration(r, catalog, true)).toContain(dashpass?.text)
  })

  goldenTest(
    '#45k every-card Uber calls Uber Cash by its name, spent with any Amex',
    () => {
      const r = every('Uber')
      const gold = r.credits.find((c) => c.cardId === 'amex-gold')
      expect(gold).toMatchObject({
        called: 'Uber Cash',
        checkout: true,
        anyCard: 'Amex',
        text: '$10 of Uber Cash each month, spent with any Amex card',
      })
      const lines = formatExploration(r, catalog, true).split('\n')
      const uberCash = lines.filter((l) => /Uber Cash/.test(l))
      expect(uberCash.length).toBeGreaterThan(0)
      for (const line of uberCash) expect(line).not.toMatch(/statement credit/)
    },
  )

  test('recording Uber abroad leaves the full Uber Cash balance for a U.S. ride', () => {
    const gold = wallet([{ id: 'amex-gold' }])
    const ride = {
      cardId: 'amex-gold',
      merchant: 'Uber',
      amount: 10,
      date: DECEMBER,
      channel: null,
    }
    const abroad = bookPurchase(catalog, gold, ride, undefined, 'FR')
    expect(abroad.credits).toEqual([])
    const next = recommend(catalog, abroad.wallet, at('Uber'))
    expect(entry(next, ride.cardId).credit?.left).toBe(10)
    const home = bookPurchase(catalog, abroad.wallet, ride)
    expect(home.credits).toMatchObject([
      { creditId: 'uber-cash', before: 0, after: 10 },
    ])
  })

  goldenTest(
    '#45m recording an Uber ride on any Amex spends the Uber Cash, the most left first',
    () => {
      const ride = (amount: number) =>
        bookPurchase(catalog, amexThree(), {
          cardId: 'amex-blue-cash-preferred',
          merchant: 'Uber',
          amount,
          date: DECEMBER,
          channel: null,
        })
      expect(
        ride(40).credits.map((c) => [c.cardId, c.after - c.before]),
      ).toEqual([
        ['amex-platinum', 35],
        ['amex-gold', 5],
      ])
      const statement = bookPurchase(
        catalog,
        wallet([{ id: 'chase-sapphire-preferred' }, { id: 'amex-gold' }]),
        {
          cardId: 'chase-sapphire-preferred',
          merchant: 'Uber',
          amount: 40,
          date: DECEMBER,
          channel: null,
        },
      )
      expect(statement.credits).toEqual([])
    },
  )

  goldenTest('#45l card info lists DashPass with its activate-by date', () => {
    const sapphire = catalog.cards.find(
      (c) => c.id === 'chase-sapphire-preferred',
    )
    if (!sapphire) throw new Error('missing card')
    const info = cardInfo(catalog, sapphire, null, DECEMBER)
    expect(info.perks).toEqual([
      {
        id: 'dashpass',
        name: 'DashPass',
        at: ['doordash', 'caviar'],
        activateBy: '2029-12-31',
        text: "DashPass at DoorDash and Caviar ($0 delivery fees and reduced service fees on eligible orders), only when you pay with this card: free for 12 months from activation, or through Dec 31, 2029 if that's later; activate by Dec 31, 2029.",
      },
    ])
    const gold = catalog.cards.find((c) => c.id === 'amex-gold')
    if (!gold) throw new Error('missing card')
    expect(
      cardInfo(catalog, gold, null, DECEMBER).credits.find(
        (c) => c.id === 'uber-cash',
      ),
    ).toMatchObject({
      checkout: true,
      text: '$10 of Uber Cash each month at Uber, Uber Eats and Postmates, spent with any Amex card',
    })
  })
})

describe('#46 cell phone and rental car protections', () => {
  const wallet = (cards: string[]) =>
    withProfile(
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      'flat',
    )
  const DECEMBER = '2026-12-02'
  const at = (
    merchant: string,
    overrides: Partial<Omit<Purchase, 'merchant'>> = {},
  ) => purchase(merchant, { date: DECEMBER, ...overrides })
  const evidence = [{ url: 'https://example.com/', quote: 'a fixture quote' }]
  const fixture: Catalog = {
    ...catalog,
    protections: {
      cell_phone: [
        {
          card: 'amex-platinum',
          max: 800,
          deductible: 50,
          claims: 2,
          evidence,
        },
        { card: 'wells-fargo-active-cash', max: 600, evidence },
      ],
      car_rental: [
        { card: 'chase-sapphire-preferred', coverage: 'primary', evidence },
        { card: 'amex-gold', coverage: 'secondary', max: 50000, evidence },
        { card: 'citi-double-cash', evidence },
      ],
    },
  }
  const without: Catalog = {
    ...catalog,
    protections: { cell_phone: [], car_rental: [] },
  }
  const every = (c: Catalog, merchant: string) =>
    exploreCards(
      c,
      { merchant, category: null, amount: null, channel: null, date: DECEMBER },
      {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
      },
    )

  goldenTest(
    '#46a phone bill: the held card with cell phone protection is named with what it needs, and a card that earns more keeps the pick',
    () => {
      const cards = wallet(['citi-double-cash', 'amex-gold', 'amex-platinum'])
      const rec = recommend(fixture, cards, at('Verizon', { amount: 90 }))
      const plain = recommend(without, cards, at('Verizon', { amount: 90 }))
      expect(rec.decision?.cardId).toBe('citi-double-cash')
      expect(rec.decision).toEqual(plain.decision)
      expect(rec.ranked[0]?.cardId).toBe(plain.ranked[0]?.cardId)
      expect(rec.protections).toEqual([
        {
          kind: 'cell_phone',
          coverage: null,
          cards: [
            {
              cardId: 'amex-platinum',
              coverage: null,
              max: 800,
              deductible: 50,
              claims: 2,
            },
          ],
          trade: { cardId: 'amex-platinum', less: 0.9 },
          text: 'Paying with Amex Platinum instead earns $0.90 less and comes with cell phone protection, up to $800 a claim with a $50 deductible. Pay the monthly bill with it.',
          lead: 'Paying with Amex Platinum instead earns $0.90 less and comes with cell phone protection, up to $800 a claim with a $50 deductible.',
          how: 'Pay the monthly bill with it.',
        },
      ])
      expect(plain.protections).toEqual([])
      expect(formatRecommendation(rec, at('Verizon'), fixture)).toContain(
        rec.protections[0]?.text,
      )
    },
  )

  goldenTest(
    '#46b car rental: one line for the strongest coverage, primary before secondary, with every holder and its own coverage in cards; a covered pick keeps its own line over secondary',
    () => {
      const cards = wallet([
        'citi-double-cash',
        'amex-gold',
        'chase-sapphire-preferred',
      ])
      const rec = recommend(fixture, cards, at('Hertz'))
      const plain = recommend(without, cards, at('Hertz'))
      expect(rec.decision).toEqual(plain.decision)
      expect(rec.protections).toHaveLength(1)
      expect(rec.protections[0]).toMatchObject({ coverage: 'primary' })
      expect(
        rec.protections[0]?.cards.map((c) => [c.cardId, c.coverage]),
      ).toEqual([
        ['chase-sapphire-preferred', 'primary'],
        ['amex-gold', 'secondary'],
        ['citi-double-cash', null],
      ])
      expect(rec.protections[0]?.text).toBe(
        "Chase Sapphire Preferred comes with primary rental car coverage. It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver.",
      )
      const secondary = recommend(
        fixture,
        wallet(['citi-double-cash', 'amex-gold']),
        at('Hertz'),
      )
      expect(
        secondary.protections.map((p) => [
          p.coverage,
          p.cards.map((c) => [c.cardId, c.coverage]),
        ]),
      ).toEqual([
        [
          null,
          [
            ['citi-double-cash', null],
            ['amex-gold', 'secondary'],
          ],
        ],
      ])
      expect(secondary.decision?.cardId).toBe('citi-double-cash')
      expect(secondary.protections.map((p) => p.text)).toEqual([
        "Citi Double Cash comes with rental car coverage. Pay for the whole rental with it and decline the counter's collision waiver.",
      ])
    },
  )

  goldenTest(
    "#46c coverage the issuer doesn't call primary or secondary says neither",
    () => {
      const rec = recommend(fixture, wallet(['citi-double-cash']), at('Avis'))
      expect(rec.protections.map((p) => p.text)).toEqual([
        "Citi Double Cash comes with rental car coverage. Pay for the whole rental with it and decline the counter's collision waiver.",
      ])
    },
  )

  goldenTest(
    '#46d other purchases, and wallets without one, say nothing',
    () => {
      expect(
        recommend(fixture, wallet(['amex-platinum']), at('Kroger')).protections,
      ).toEqual([])
      expect(
        recommend(fixture, wallet(['amex-gold']), at('Verizon')).protections,
      ).toEqual([])
      expect(every(fixture, 'Kroger').protections).toEqual([])
    },
  )

  goldenTest(
    '#46e "phone bill" as a kind of purchase counts, not only a carrier',
    () => {
      const rec = recommend(
        fixture,
        wallet(['amex-platinum']),
        at('phone bill'),
        resolvePlace(fixture, 'phone bill', null),
      )
      expect(rec.merchant.source).toBe('category')
      expect(rec.protections.map((p) => p.cards[0]?.cardId)).toEqual([
        'amex-platinum',
      ])
    },
  )

  goldenTest(
    '#46f every card: one line per kind of coverage naming the cards in ranking order',
    () => {
      const phone = every(fixture, 'Verizon')
      expect(phone.protections).toHaveLength(1)
      const [line] = phone.protections
      const order = phone.ranked.map((e) => e.cardId)
      expect(line?.cards.map((c) => c.cardId)).toEqual(
        ['amex-platinum', 'wells-fargo-active-cash'].sort(
          (a, b) => order.indexOf(a) - order.indexOf(b),
        ),
      )
      expect(line?.text).toMatch(
        /^Cell phone protection comes with (Amex Platinum and Wells Fargo Active Cash|Wells Fargo Active Cash and Amex Platinum) when you pay the monthly phone bill with the card\.$/,
      )
      expect(formatExploration(phone, fixture, true)).toContain(line?.text)

      const rental = every(fixture, 'Hertz')
      expect(rental.protections.map((p) => [p.coverage, p.text])).toEqual([
        [
          'primary',
          "Primary rental car coverage (it pays before your own car insurance) comes with Chase Sapphire Preferred when you pay for the whole rental with the card and decline the rental company's collision waiver.",
        ],
        [
          'secondary',
          "Secondary rental car coverage (it pays after your own car insurance) comes with Amex Gold when you pay for the whole rental with the card and decline the rental company's collision waiver.",
        ],
        [
          null,
          "Rental car coverage comes with Citi Double Cash when you pay for the whole rental with the card and decline the rental company's collision waiver.",
        ],
      ])
      const plain = every(without, 'Hertz')
      expect(rental.ranked.map((e) => e.cardId)).toEqual(
        plain.ranked.map((e) => e.cardId),
      )
    },
  )

  goldenTest(
    "#46g the data: Sapphire Preferred's primary rental coverage and Amex Platinum's phone protection, in the issuers' terms",
    () => {
      const rental = recommend(
        catalog,
        wallet(['amex-gold', 'chase-sapphire-preferred']),
        at('Hertz', { amount: 300 }),
      )
      expect(rental.protections.map((p) => p.text)).toEqual([
        "Chase Sapphire Preferred comes with primary rental car coverage, up to $60,000. It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver. For New York residents it's secondary inside the U.S.",
      ])
      const amex = recommend(
        catalog,
        wallet(['amex-gold']),
        at('Hertz', { amount: 300 }),
      )
      expect(amex.protections.map((p) => p.text)).toEqual([
        "Amex Gold comes with secondary rental car coverage. Not for rentals in Australia, Italy or New Zealand. It pays after your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver.",
      ])
      const phone = recommend(
        catalog,
        wallet(['amex-gold', 'amex-platinum']),
        at('T-Mobile', { amount: 90 }),
      )
      expect(phone.decision?.cardId).toBe('amex-platinum')
      expect(phone.protections.map((p) => p.text)).toEqual([
        'Amex Platinum comes with cell phone protection, up to $800 a claim with a $50 deductible. Pay the monthly bill with it.',
      ])
      const sapphire = catalog.cards.find(
        (c) => c.id === 'chase-sapphire-preferred',
      )
      if (!sapphire) throw new Error('missing card')
      expect(
        cardProtections(catalog, sapphire.id, 'Sapphire Preferred').map(
          (p) => p.kind,
        ),
      ).toEqual(['car_rental'])
    },
  )

  goldenTest(
    "#46i a phone line under a pick offers the coverage as a trade for the pick's rate, or says the pick has it",
    () => {
      const line = (cards: string[]) =>
        recommend(catalog, wallet(cards), at('Verizon', { amount: 90 }))
          .protections[0]?.text
      expect(line(['citi-double-cash', 'amex-platinum'])).toBe(
        'Paying with Amex Platinum instead earns $0.90 less and comes with cell phone protection, up to $800 a claim with a $50 deductible. Pay the monthly bill with it.',
      )
      expect(line(['amex-platinum'])).toBe(
        'Amex Platinum comes with cell phone protection, up to $800 a claim with a $50 deductible. Pay the monthly bill with it.',
      )
      const own = recommend(
        catalog,
        wallet(['wells-fargo-active-cash', 'amex-platinum']),
        at('Verizon', { amount: 90 }),
      )
      expect(own.decision?.cardId).toBe('wells-fargo-active-cash')
      expect(own.protections[0]?.text).toBe(
        'Wells Fargo Active Cash comes with cell phone protection, up to $600 a claim with a $25 deductible. Pay the monthly bill with it.',
      )
      expect(own.protections[0]?.cards.map((c) => c.cardId)).toEqual([
        'wells-fargo-active-cash',
        'amex-platinum',
      ])
    },
  )

  goldenTest(
    '#46j protection lines name the United Club Card so it never reads as the lounge',
    () => {
      const rental = every(catalog, 'Hertz')
      const primary = rental.protections.find((p) => p.coverage === 'primary')
      expect(primary?.text).toContain('United Club Card')
      expect(primary?.text).not.toMatch(/United Club(?! Card)/)
      const held = recommend(
        catalog,
        wallet(['chase-united-club', 'citi-double-cash']),
        at('Hertz'),
      )
      expect(held.protections[0]?.text).toMatch(
        /^United Club Card comes with primary rental/,
      )
    },
  )

  goldenTest(
    '#46h a rental abroad names only coverage that holds there: never Amex in Italy, nor U.S.-only terms outside the U.S.',
    () => {
      const named = (cards: string[], country: string) =>
        recommend(catalog, wallet(cards), at('Hertz', { country })).protections
      expect(
        named(['amex-gold', 'capital-one-quicksilverone'], 'IT').map((p) => [
          p.cards,
          p.text,
        ]),
      ).toEqual([[[], "Amex Gold doesn't cover rental cars there."]])
      expect(
        named(['chase-freedom-flex', 'capital-one-quicksilverone'], 'IT'),
      ).toEqual([])
      expect(
        named(
          ['amex-gold', 'chase-freedom-flex', 'chase-sapphire-preferred'],
          'IT',
        ).map((p) => p.cards.map((c) => c.cardId)),
      ).toEqual([['chase-sapphire-preferred']])
      const france = named(['chase-freedom-flex', 'amex-gold'], 'FR')
      expect(france.map((p) => p.cards.map((c) => c.cardId))).toEqual([
        ['amex-gold'],
      ])
      expect(france[0]?.text).toContain(
        'Not for rentals in Australia, Italy or New Zealand.',
      )
      expect(named(['chase-freedom-flex'], ABROAD)).toEqual([])
      expect(named(['chase-freedom-flex'], 'US')).toHaveLength(1)

      const italy = exploreCards(
        catalog,
        {
          merchant: 'Hertz',
          category: null,
          amount: null,
          channel: null,
          date: DECEMBER,
          country: 'IT',
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      const listedIds = italy.protections.flatMap((p) =>
        p.cards.map((c) => c.cardId),
      )
      expect(listedIds).toContain('chase-sapphire-preferred')
      expect(listedIds.filter((id) => id.startsWith('amex-'))).toEqual([])
      expect(listedIds).not.toContain('chase-freedom-flex')
      expect(listedIds).not.toContain('chase-aeroplan')
      expect(italy.protections.map((p) => p.text).join(' ')).not.toMatch(
        /Amex|American Express/,
      )
    },
  )

  goldenTest(
    "#46k a note that holds only in the U.S. (Sapphire Preferred's New York line) is left out of a rental abroad",
    () => {
      const line = (country: string) =>
        recommend(
          catalog,
          wallet(['chase-sapphire-preferred']),
          at('Hertz', { country }),
        ).protections[0]?.text
      expect(line('IT')).toBe(
        "Chase Sapphire Preferred comes with primary rental car coverage, up to $60,000. It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver.",
      )
      expect(line('US')).toContain(
        "For New York residents it's secondary inside the U.S.",
      )
      expect(line(ABROAD)).not.toContain('New York')
      expect(
        cardProtections(
          catalog,
          'chase-sapphire-preferred',
          'Sapphire Preferred',
        )[0]?.text,
      ).toContain('New York residents')
    },
  )

  const CHECK =
    "Check the bank's guide before relying on Wells Fargo Active Cash for rental car coverage there."
  const heldAt = (cards: string[], country: string) =>
    recommend(catalog, wallet(cards), at('Hertz', { country, amount: 400 }))

  goldenTest(
    "#46l Wells Fargo's cards are never said to cover a rental in Ireland, Israel or Jamaica, which their guides leave out",
    () => {
      for (const [id, name] of [
        ['wells-fargo-active-cash', 'Wells Fargo Active Cash'],
        ['wells-fargo-autograph', 'Wells Fargo Autograph'],
        ['wells-fargo-autograph-journey', 'Wells Fargo Autograph Journey'],
      ] as const) {
        const text = `${name} doesn't cover rental cars there.`
        for (const country of ['IE', 'IL', 'JM'])
          expect(heldAt([id], country).protections, `${id} ${country}`).toEqual(
            [
              {
                kind: 'car_rental',
                coverage: null,
                cards: [],
                trade: null,
                text,
                lead: text,
              },
            ],
          )
        expect(heldAt([id], 'FR').protections[0]?.coverage, id).toBe(
          'secondary',
        )
      }
      expect(
        heldAt(['wells-fargo-active-cash'], 'US').protections.map(
          (p) => p.text,
        ),
      ).toEqual([
        "Wells Fargo Active Cash comes with secondary rental car coverage. Not for rentals in Ireland, Northern Ireland, Israel or Jamaica. It pays after your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver.",
      ])
    },
  )

  goldenTest(
    '#46m where only part of a country is left out (Northern Ireland), or the place abroad is unnamed, the answer says to check the guide',
    () => {
      for (const country of ['GB', ABROAD, 'UK', 'uk', 'XI', 'EL'])
        expect(
          heldAt(['wells-fargo-active-cash'], country).protections,
        ).toEqual([
          {
            kind: 'car_rental',
            coverage: null,
            cards: [],
            trade: null,
            check: 'wells-fargo-active-cash',
            text: CHECK,
            lead: CHECK,
          },
        ])
    },
  )

  goldenTest(
    '#46n a card with no places on file is never said to cover a rental outside the U.S., and is unchanged inside it',
    () => {
      const costco = ['citi-costco-anywhere-visa']
      for (const country of ['FR', 'IE', 'PR', ABROAD]) {
        const [note, ...rest] = heldAt(costco, country).protections
        expect(rest).toEqual([])
        expect(note?.check).toBe('citi-costco-anywhere-visa')
        expect(note?.cards).toEqual([])
        expect(note?.text).toMatch(/^Check the bank's guide before relying on /)
        expect(note?.text).not.toMatch(/declin|comes with/)
      }
      expect(heldAt(costco, 'US').protections[0]?.text).toMatch(
        /comes with rental car coverage\. Pay for the whole rental with it and decline/,
      )
      expect(
        heldAt([...costco, 'chase-sapphire-preferred'], 'FR').protections.map(
          (p) => p.cards.map((c) => c.cardId),
        ),
      ).toEqual([['chase-sapphire-preferred']])
      const listed = (country: string) =>
        exploreCards(
          catalog,
          {
            merchant: 'Hertz',
            category: null,
            amount: null,
            channel: null,
            date: DECEMBER,
            country,
          },
          {
            filters: ALL_PERSONAL_CARDS,
            memberships: ['costco'],
            valuations: {},
          },
        ).protections.flatMap((p) => p.cards.map((c) => c.cardId))
      expect(listed('US')).toContain('citi-costco-anywhere-visa')
      expect(listed('FR')).not.toContain('citi-costco-anywhere-visa')
      expect(listed('IE').filter((x) => x.startsWith('wells'))).toEqual([])
    },
  )

  goldenTest(
    "#46p where the bank leaves the country out, one line says the held cards don't cover it, and never for a card whose bank doesn't say so",
    () => {
      const said = (cards: string[], country: string) =>
        heldAt(cards, country).protections.map((p) => p.text)
      expect(said(['amex-gold', 'amex-platinum'], 'NZ')).toEqual([
        "Amex Gold and Amex Platinum don't cover rental cars there.",
      ])
      expect(said(['chase-freedom-flex', 'citi-double-cash'], 'IT')).toEqual([])
      expect(
        said(['wells-fargo-active-cash', 'citi-costco-anywhere-visa'], 'IE'),
      ).toEqual([
        "Check the bank's guide before relying on Costco Anywhere Visa by Citi for rental car coverage there.",
      ])
      const covered = said(['wells-fargo-active-cash', 'amex-gold'], 'IE')
      expect(covered).toHaveLength(1)
      expect(covered[0]).toMatch(/^Amex Gold comes with secondary/)
      expect(covered[0]).not.toContain("doesn't cover")
    },
  )

  goldenTest(
    '#46q a car rental abroad with no cards and no country lists only cards that leave no place out',
    () => {
      const listed = (country: string) =>
        exploreCards(
          catalog,
          {
            merchant: 'car rental abroad',
            category: null,
            amount: null,
            channel: null,
            date: DECEMBER,
            country,
          },
          { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
        ).protections.flatMap((p) => p.cards.map((c) => c.cardId))
      expect(listed('US')).toContain('chase-sapphire-preferred')
      expect(listed('US').filter((id) => !id.startsWith('chase-'))).toEqual([])
      expect(listed('FR')).toContain('amex-gold')
    },
  )

  goldenTest(
    "#46r Ink Business Preferred, whose page links a guide that doesn't name it, is covered in the U.S. and says to check the guide abroad",
    () => {
      const ink = ['chase-ink-business-preferred']
      expect(heldAt(ink, 'US').protections[0]?.coverage).toBe('primary')
      for (const country of ['FR', ABROAD])
        expect(heldAt(ink, country).protections[0]?.check).toBe(ink[0])
      expect(
        heldAt(['chase-ink-business-cash'], 'FR').protections[0]?.coverage,
      ).toBe('primary')
    },
  )

  goldenTest(
    '#46o phone protection has no places to check, so a phone bill abroad answers as before',
    () => {
      const phone = (country: string) =>
        recommend(
          catalog,
          wallet(['wells-fargo-active-cash']),
          at('Verizon', { country }),
        ).protections
      expect(phone('IE')).toEqual(phone('US'))
      expect(phone('IE')).toHaveLength(1)
    },
  )
})

describe('#47 a store that may count as another category', () => {
  const wallet = (cards: string[]) =>
    withProfile(
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      'flat',
    )
  const on = (merchant: string) => purchase(merchant, { date: '2026-12-04' })

  goldenTest(
    '#47a the same pick at the same rate either way: one line, no "if it counts"',
    () => {
      const rec = recommend(
        catalog,
        wallet(['citi-aadvantage-business', 'citi-double-cash']),
        on('AT&T'),
      )
      expect(rec.decision?.cardId).toBe('citi-aadvantage-business')
      expect(rec.warnings).toContain(
        'AT&T may count as TV and internet service instead, and the pick is the same either way.',
      )
      expect(rec.warnings.join(' ')).not.toMatch(/If it counts/)
    },
  )

  goldenTest('#47b the same pick at another rate: what it earns there', () => {
    const rec = recommend(
      catalog,
      wallet(['chase-freedom-flex']),
      on('Dodger Stadium'),
    )
    expectSome(
      rec.warnings,
      /^Dodger Stadium may count as a restaurant instead: /,
    )
    expect(rec.warnings).toContain(
      'If it counts as a restaurant, Chase Freedom Flex earns 3%.',
    )
  })

  goldenTest('#47c another card wins there: the note and who wins', () => {
    const rec = recommend(
      catalog,
      wallet(['amex-blue-cash-preferred', 'chase-sapphire-preferred']),
      on('Kroger gas'),
    )
    expectSome(rec.warnings, /^Kroger Gas may count as a supermarket instead: /)
    expectSome(
      rec.warnings,
      /^If it counts as a supermarket, Amex Blue Cash Preferred wins \(6%\)\.$/,
    )
  })
})

describe('#48 a kind of travel counts each card’s own travel site', () => {
  const DATE = '2026-12-05'
  const everyCard = {
    filters: ALL_PERSONAL_CARDS,
    memberships: [],
    valuations: {},
    travelSites: true,
  }
  const explore = (
    category: string | null,
    merchant: string | null = null,
    more: { country?: string; travelSites?: boolean } = {},
  ) =>
    exploreCards(
      catalog,
      {
        merchant,
        category,
        amount: null,
        channel: null,
        date: DATE,
        ...(more.country ? { country: more.country } : {}),
      },
      { ...everyCard, travelSites: more.travelSites ?? true },
    )
  const top = (r: ReturnType<typeof explore>) => {
    const first = r.ranked[0]
    if (!first) throw new Error('nothing ranked')
    return first
  }
  const wallet = (cards: string[]) =>
    withProfile(
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      'flat',
    )
  const on = (merchant: string, more: Partial<Purchase> = {}) =>
    purchase(merchant, { date: DATE, ...more })

  goldenTest(
    '#48a every card, hotels: Citi Strata Elite 12% through Citi Travel, and the best card booked direct',
    () => {
      const r = explore('travel.hotels')
      const t = top(r)
      expect([t.cardId, t.effectiveReturnPct, t.matchedRule]).toEqual([
        'citi-strata-elite',
        12,
        'citi-travel-hotels-cars-attractions',
      ])
      expect(t.through).toEqual({
        merchantId: 'citi-travel-hotels',
        site: 'Citi Travel',
        prepaid: false,
      })
      expect(t.reminder).toBe('Only for hotels booked through Citi Travel.')
      expect(t.conditions[0]).toBe(
        'Only for hotels booked through Citi Travel.',
      )
      expect(r.notes).toContain(
        'Booked direct or at the hotel: Credit One Bank Wander American Express, 5%.',
      )
      expectSome(r.assumptions, /own travel site/)
    },
  )

  goldenTest(
    '#48b every card, flights: Sapphire Reserve 8% on prepaid flights through Chase Travel',
    () => {
      const r = explore('travel.flights')
      const t = top(r)
      expect([t.cardId, t.effectiveReturnPct]).toEqual([
        'chase-sapphire-reserve',
        8,
      ])
      expect(t.reminder).toBe(
        'Only for prepaid flights booked through Chase Travel.',
      )
      expect(r.notes).toContain(
        'Booked direct: Credit One Bank Wander American Express, 5%.',
      )
    },
  )

  goldenTest(
    '#48c every card, car rentals, cruises and travel as a whole',
    () => {
      const cars = top(explore('travel.car_rental'))
      expect([cars.cardId, cars.effectiveReturnPct, cars.reminder]).toEqual([
        'citi-strata-elite',
        12,
        'Only for car rentals booked through Citi Travel.',
      ])
      const cruise = top(explore('travel.cruise'))
      expect([
        cruise.cardId,
        cruise.effectiveReturnPct,
        cruise.reminder,
      ]).toEqual([
        'chase-sapphire-reserve',
        8,
        'Only for prepaid cruises booked through Chase Travel.',
      ])
      const travel = top(explore('travel'))
      expect([
        travel.cardId,
        travel.effectiveReturnPct,
        travel.reminder,
      ]).toEqual([
        'chase-sapphire-reserve',
        8,
        'Only when prepaid through Chase Travel.',
      ])
    },
  )

  goldenTest(
    '#48d a named hotel brand ranks booked direct, with one line for the best travel site',
    () => {
      const r = explore(null, 'Marriott')
      const t = top(r)
      expect([t.cardId, t.effectiveReturnPct, t.through ?? null]).toEqual([
        'wells-fargo-autograph-journey',
        5,
        null,
      ])
      expect(r.ranked.every((e) => e.through === undefined)).toBe(true)
      expect(r.notes).toEqual([
        'Booked through Citi Travel instead, Citi Strata Elite earns 12%.',
      ])
    },
  )

  goldenTest(
    '#48e a hotel abroad and an answer that doesn’t ask for travel sites stay booked direct',
    () => {
      for (const r of [
        explore('travel.hotels', null, { country: ABROAD }),
        explore('travel.hotels', null, { travelSites: false }),
      ]) {
        expect(r.ranked.every((e) => e.through === undefined)).toBe(true)
        expect(r.notes ?? []).toEqual([])
        expect(top(r).cardId).toBe('wells-fargo-autograph-journey')
      }
    },
  )

  goldenTest(
    '#48f your cards, hotels: Venture X through Capital One Travel, Amex Platinum on prepaid hotels, and the card to use at the desk',
    () => {
      const rec = recommend(
        catalog,
        wallet(['amex-platinum', 'capital-one-venture-x']),
        on('hotels'),
        resolvePlace(catalog, 'hotels', null),
        { travelSites: true },
      )
      expect(rec.decision?.cardId).toBe('capital-one-venture-x')
      const vx = entry(rec, 'capital-one-venture-x')
      expect([vx.effectiveReturnPct, vx.through?.site, vx.reminder]).toEqual([
        10,
        'Capital One Travel',
        'Only for hotels booked through Capital One Travel.',
      ])
      expect(vx.reasoning).toContain(
        'Only for hotels booked through Capital One Travel.',
      )
      const plat = entry(rec, 'amex-platinum')
      expect([plat.effectiveReturnPct, plat.reminder]).toEqual([
        5,
        'Only for prepaid hotels booked through Amex Travel.',
      ])
      expect(rec.notes).toContain(
        'Booked direct or at the hotel: Capital One Venture X Rewards, 2%.',
      )
    },
  )

  goldenTest(
    '#48g at an equal rate, booking direct wins and needs no reminder',
    () => {
      const plat = recommend(
        catalog,
        wallet(['amex-platinum']),
        on('flights'),
        resolvePlace(catalog, 'flights', null),
        { travelSites: true },
      )
      const flights = entry(plat, 'amex-platinum')
      expect([
        flights.effectiveReturnPct,
        flights.through,
        flights.reminder,
      ]).toEqual([5, undefined, undefined])
      const rec = recommend(
        catalog,
        wallet(['chase-freedom-unlimited', 'wells-fargo-autograph-journey']),
        on('hotels'),
        resolvePlace(catalog, 'hotels', null),
        { travelSites: true },
      )
      expect(rec.decision?.cardId).toBe('wells-fargo-autograph-journey')
      expect(entry(rec, 'chase-freedom-unlimited').reminder).toBe(
        'Only for prepaid hotels booked through Chase Travel.',
      )
      expect(rec.notes).toContain(
        'Chase Freedom Unlimited also earns 5% here. Wells Fargo Autograph Journey wins the tie because it needs no travel site.',
      )
    },
  )

  goldenTest(
    '#48h Card for here, a recorded purchase and a named brand never earn a travel site’s rate',
    () => {
      const w = withProfile(
        WalletSchema.parse({
          cards: [
            { id: 'capital-one-venture-x' },
            { id: 'chase-sapphire-preferred', anniversary: '03-01' },
          ],
        }),
        'flat',
      )
      const here = recommend(
        catalog,
        w,
        on('hotels'),
        resolvePlace(catalog, 'hotels', null),
      )
      expect(here.decision?.effectiveReturnPct).toBe(2)
      expect(here.ranked.every((r) => r.through === undefined)).toBe(true)
      expect(entry(here, 'capital-one-venture-x').effectiveReturnPct).toBe(2)

      const marriott = recommend(catalog, w, on('Marriott'), undefined, {
        travelSites: true,
      })
      expect(marriott.ranked.every((r) => r.through === undefined)).toBe(true)
      expect(marriott.notes).toContain(
        'Booked through Capital One Travel instead, Capital One Venture X Rewards earns 10%.',
      )

      const record = (merchant: string) =>
        bookPurchase(
          catalog,
          w,
          {
            cardId: 'chase-sapphire-preferred',
            merchant,
            amount: 300,
            date: DATE,
            channel: null,
          },
          resolvePlace(catalog, merchant, null),
        ).credits.map((c) => c.creditId)
      expect(record('hotels')).toEqual([])
      expect(record('Flight through Chase Travel')).toEqual([])
      expect(record('Hotel through Chase Travel')).toEqual([
        'chase-travel-hotels',
      ])
    },
  )

  const cardOf = (id: string) => {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    return card
  }
  const alone = (id: string, lines = typicalSpendLines(catalog)) => {
    const [sim] = simulateSingles(catalog, [cardOf(id)], lines, {
      filters: ALL_PERSONAL_CARDS,
      memberships: [],
      valuations: {},
      start: DATE,
    })
    if (!sim) throw new Error(id)
    return sim
  }

  goldenTest(
    '#48i the typical month counts travel sites on Flights and Hotels, not on Other travel',
    () => {
      const lines = typicalSpendLines(catalog)
      expect(
        lines.filter((l) => countsTravelSites(catalog, l)).map((l) => l.label),
      ).toEqual(['Flights', 'Hotels'])
      const vx = alone('capital-one-venture-x')
      const line = (label: string) => vx.lines.find((l) => l.label === label)
      expect([line('Flights')?.earned, line('Hotels')?.earned]).toEqual([
        36, 72,
      ])
      expect(line('Hotels')?.through).toEqual([
        {
          cardId: 'capital-one-venture-x',
          merchantId: 'capital-one-travel-hotels',
          site: 'Capital One Travel',
          prepaid: false,
          what: 'hotels',
          reminder: 'Only for hotels booked through Capital One Travel.',
        },
      ])
      expect(line('Other travel')?.through).toBeUndefined()
      expect(line('Other travel')?.returnPct).toBeCloseTo(2)
      expect(vx.notes).toContain(
        'Hotels: counts the Capital One Venture X rate only for hotels booked through Capital One Travel.',
      )
      const reserve = alone('chase-sapphire-reserve')
      expect(
        reserve.lines.find((l) => l.label === 'Flights')?.through?.[0]
          ?.reminder,
      ).toBe('Only for prepaid flights booked through Chase Travel.')
      const given = resolveSpendLines(catalog, [
        spendLineFor(catalog, 'Hotels', 100),
        spendLineFor(catalog, 'Marriott', 100),
        { merchant: null, category: 'travel', monthly: 100 },
      ])
      expect(given.map((l) => countsTravelSites(catalog, l))).toEqual([
        true,
        false,
        false,
      ])
    },
  )

  goldenTest(
    '#48j a credit at the travel site never leads a kind of travel: the card’s line names it, and its rate counts on the whole booking',
    () => {
      const r = explore('travel.hotels')
      expect(r.credits).toEqual([])
      const t = top(r)
      expect(t.conditions.slice(0, 2)).toEqual([
        'Only for hotels booked through Citi Travel.',
        'Citi Strata Elite also gives $300 off each calendar year at hotels through Citi Travel.',
      ])
      expect(r.assumptions).toContain(
        "Counts Citi Strata Elite's rate on the whole booking; the part its $300 credit pays earns nothing.",
      )
      const rec = recommend(
        catalog,
        wallet(['amex-platinum', 'capital-one-venture-x']),
        on('hotels'),
        resolvePlace(catalog, 'hotels', null),
        { travelSites: true },
      )
      expect(rec.creditLead).toBeNull()
      expect(rec.notes).toContain(
        'Capital One Venture X Rewards also gives $300 off each cardmember year at Capital One Travel.',
      )
      expect(rec.assumptions).toContain(
        "Counts Capital One Venture X Rewards' rate on the whole booking; the part its $300 credit pays earns nothing.",
      )
    },
  )

  goldenTest(
    '#48k a card whose bonuses are travel-site bookings isn’t one rate on everything, and its fee math names the site',
    () => {
      expect(oneRate(catalog, cardOf('capital-one-venture-x'), DATE)).toBe(
        false,
      )
      expect(oneRate(catalog, cardOf('citi-double-cash'), DATE)).toBe(false)
      expect(oneRate(catalog, cardOf('wells-fargo-active-cash'), DATE)).toBe(
        true,
      )
      expect(
        oneRate(catalog, cardOf('bank-of-america-travel-rewards'), DATE),
      ).toBe(true)
      const { feeWorth } = feeWorthKit(catalog, DATE)
      const w = feeWorth(cardOf('capital-one-venture-x'))
      if (!w) throw new Error('no fee math')
      expect(w.lines.map((l) => l.label)).toEqual(['Flights', 'Hotels'])
      expect(
        feeWorthVerdict(w, 'Capital One Venture X', undefined, false),
      ).toContain(
        'Counts flights and hotels booked through Capital One Travel, where its rate is higher.',
      )
    },
  )

  goldenTest(
    '#48l keep or replace: a site booking the Flights and Hotels lines count isn’t a rate the Other travel line hides',
    () => {
      const ask = (id: string) => {
        const k = keepOrReplace(
          catalog,
          WalletSchema.parse({ cards: [{ id }] }),
          id,
          DATE,
        )
        if (!k) throw new Error(id)
        return k
      }
      expect(ask('bilt-palladium').hidden.map((h) => h.line)).not.toContain(
        'Other travel',
      )
      expect(hiddenRatesText(ask('capital-one-venture-x'))).toBe(
        'Bookings through Capital One Travel earn more on the Capital One Venture X Rewards than the Other travel line counts; add them as their own lines for a closer answer.',
      )
    },
  )

  goldenTest(
    '#48m no "Not every business takes" line without a card on another network, or on a travel-site pick',
    () => {
      const ask = (cards: string[], store: string) =>
        recommend(
          catalog,
          wallet(cards),
          on(store),
          resolvePlace(catalog, store, null),
          { travelSites: true },
        )
      const notEvery = (rec: Recommendation) =>
        rec.warnings.filter((w) => w.startsWith('Not every business'))
      expect(notEvery(ask(['amex-gold'], 'restaurants'))).toEqual([])
      expect(notEvery(ask(['amex-platinum'], 'flights'))).toEqual([])
      expect(
        notEvery(ask(['amex-gold', 'chase-freedom-flex'], 'restaurants')),
      ).toEqual([
        "Not every business takes American Express. If it's declined, Chase Freedom Flex is your best card on another network.",
      ])
      const hotels = ask(['amex-gold', 'chase-freedom-flex'], 'hotels')
      expect(hotels.decision?.cardId).toBe('amex-gold')
      expect(entry(hotels, 'amex-gold').through?.site).toBe('Amex Travel')
      expect(notEvery(hotels)).toEqual([])
    },
  )

  goldenTest(
    '#48n a rate reason leaves out what its reminder line says, and keeps it when there’s no reminder',
    () => {
      const hotels = recommend(
        catalog,
        wallet(['amex-gold', 'capital-one-venture-x']),
        on('hotels'),
        resolvePlace(catalog, 'hotels', null),
        { travelSites: true },
      )
      expect(
        entry(hotels, 'capital-one-venture-x').reasoning.slice(0, 2),
      ).toEqual([
        '10x Capital One miles on hotels and car rentals through Capital One Travel, 10% back at 1¢ a point. Purchases paid with the annual $300 Capital One Travel credit earn no miles, and hotel incidentals or upgrades paid outside Capital One Travel earn the base 2X.',
        'Only for hotels booked through Capital One Travel.',
      ])
      expect(entry(hotels, 'amex-gold').reasoning.slice(0, 2)).toEqual([
        '5x Amex Membership Rewards on hotels through Amex Travel, 5% back at 1¢ a point.',
        'Only for prepaid hotels booked through Amex Travel.',
      ])
      const site = 'Hotel through Capital One Travel'
      const direct = recommend(
        catalog,
        wallet(['capital-one-venture-x']),
        on(site),
        resolvePlace(catalog, site, null),
      )
      const vx = entry(direct, 'capital-one-venture-x')
      expect(vx.reminder).toBeUndefined()
      expect(vx.reasoning[0]).toContain(
        'Only when booked through Capital One Travel. Purchases paid with',
      )
    },
  )

  goldenTest(
    '#48o Sapphire Preferred’s hotel-credit sentence shows on hotels and Chase Travel itself, not on flights',
    () => {
      const reason = (store: string) =>
        entry(
          recommend(
            catalog,
            wallet(['chase-sapphire-preferred']),
            on(store),
            resolvePlace(catalog, store, null),
            { travelSites: true },
          ),
          'chase-sapphire-preferred',
        ).reasoning[0]
      const credit = 'The first $100 of Chase Travel hotel purchases'
      expect(reason('flights')).toBe(
        '5x Chase Ultimate Rewards on Chase Travel, 5% back at 1¢ a point. Bookings through FROSCH or Valerie Wilson Travel by Chase Travel earn 2x instead.',
      )
      expect(reason('car rentals')).not.toContain(credit)
      expect(reason('Chase Travel')).toContain(credit)
    },
  )

  goldenTest(
    '#48p a pick whose hotel credit has its own line says the credit once: its rate reason leaves the credit sentence out',
    () => {
      const ask = (cards: string[]) =>
        recommend(
          catalog,
          wallet(cards),
          on('hotels'),
          resolvePlace(catalog, 'hotels', null),
          { travelSites: true },
        )
      const credit = 'The first $100 of Chase Travel hotel purchases'
      const own = ask(['chase-sapphire-preferred'])
      expect(own.decision?.cardId).toBe('chase-sapphire-preferred')
      expect(entry(own, 'chase-sapphire-preferred').reasoning[0]).toBe(
        '5x Chase Ultimate Rewards on Chase Travel, 5% back at 1¢ a point. Bookings through FROSCH or Valerie Wilson Travel by Chase Travel earn 2x instead.',
      )
      expect(own.notes).toContain(
        'Chase Sapphire Preferred also gives $100 back each cardmember year at hotels through Chase Travel.',
      )
      expect(own.assumptions).toContain(
        "Counts Chase Sapphire Preferred's rate on the whole booking; the part its $100 credit pays earns nothing.",
      )
      const said = [
        ...own.ranked.flatMap((r) => r.reasoning),
        ...own.notes,
      ].filter((line) => /\$100/.test(line))
      expect(said).toHaveLength(1)

      const second = ask([
        'chase-sapphire-preferred',
        'chase-freedom-unlimited',
      ])
      expect(second.decision?.cardId).toBe('chase-freedom-unlimited')
      expect(second.notes.join(' ')).not.toContain('also gives')
      expect(entry(second, 'chase-sapphire-preferred').reasoning[0]).toContain(
        credit,
      )

      const vx = ask(['capital-one-venture-x'])
      expect(vx.notes.join(' ')).toContain(
        'Capital One Venture X Rewards also gives $300 off',
      )
      expect(entry(vx, 'capital-one-venture-x').reasoning[0]).toContain(
        'hotel incidentals or upgrades paid outside Capital One Travel earn the base 2X.',
      )

      const bilt = ask(['bilt-obsidian'])
      expect(bilt.notes.join(' ')).toContain(
        'Bilt Obsidian also gives $50 back',
      )
      expect(entry(bilt, 'bilt-obsidian').reasoning[0]).toContain(
        'No portal bonus if any part is paid with Bilt Points, Bilt Cash or travel credit.',
      )
    },
  )

  goldenTest.each([
    'hotel through U.S. Bank Travel Center',
    'U.S. Bank Travel Center hotel',
    'car rental through U.S. Bank Travel Center',
    'U.S. Bank Travel Center car rental',
    'flight through U.S. Bank Travel Center',
  ])(
    '#48q %s: Cash+ 5% on its prepaid air, hotel and car rule, over Sapphire Preferred',
    (merchant) => {
      const r = recommend(
        catalog,
        wallet(['usbank-cash-plus', 'chase-sapphire-preferred']),
        on(merchant, { amount: 100 }),
        resolvePlace(catalog, merchant, null),
      )
      expect(r.decision?.cardId).toBe('usbank-cash-plus')
      const cashPlus = entry(r, 'usbank-cash-plus')
      expect([cashPlus.effectiveReturnPct, cashPlus.matchedRule]).toEqual([
        5,
        'travel-center',
      ])
      expect(entry(r, 'chase-sapphire-preferred').effectiveReturnPct).toBe(2)
    },
  )
})

describe('#49 a kind of place typed with another category given', () => {
  const cards = withProfile(
    WalletSchema.parse({
      cards: [{ id: 'chase-sapphire-preferred' }, { id: 'citi-double-cash' }],
    }),
    'flat',
  )

  goldenTest(
    '#49a "cafe" with dining given is an answer about restaurants, titled by the word typed',
    () => {
      const asked = withCallerCategory(
        resolvePlace(catalog, 'cafe', null),
        'dining',
        catalog,
      )
      expect(asked).toMatchObject({
        input: 'cafe',
        resolvedName: 'Restaurants',
        category: 'dining',
        source: 'category',
        confidence: 'high',
      })
      const rec = recommend(catalog, cards, purchase('cafe'), asked)
      expect(rec.decision).toMatchObject({
        cardId: 'chase-sapphire-preferred',
        confidence: 'high',
      })
      expect(rec.warnings).toEqual([])
      expect(rec.assumptions[0]).toBe('Ranks purchases at restaurants.')
      expect(rec.assumptions.join(' ')).not.toMatch(/Fast food|counts as/)
      expect(formatRecommendation(rec, purchase('cafe'), catalog)).toMatch(
        /^Cafe\nRanks purchases at restaurants\.\n\nUse Chase Sapphire Preferred Card: 3% back\. This is a sure answer\.\n/,
      )
    },
  )

  goldenTest(
    '#49b the word’s own category, a known store and an unknown one read as before',
    () => {
      const cafe = resolvePlace(catalog, 'cafe', null)
      expect(withCallerCategory(cafe, 'dining.fast_food', catalog)).toEqual(
        cafe,
      )
      const costco = resolvePlace(catalog, 'costco', null)
      expect(withCallerCategory(costco, 'dining', catalog)).toEqual(costco)
      const unknown = withCallerCategory(
        resolvePlace(catalog, "Lucky's Market", null),
        'grocery.supermarket',
        catalog,
      )
      expect(unknown).toMatchObject({
        resolvedName: "Lucky's Market",
        source: 'caller',
        confidence: 'medium',
      })
    },
  )

  goldenTest(
    '#49c a word for something bought online, given a kind of store, is no longer taken as an online purchase',
    () => {
      const streaming = resolvePlace(catalog, 'streaming', null)
      expect(streaming.channel).toBe('online')
      expect(
        withCallerCategory(streaming, 'dining', catalog).channel,
      ).toBeNull()
      expect(
        withCallerCategory(
          resolvePlace(catalog, 'cafe', 'in_store'),
          'dining',
          catalog,
        ).channel,
      ).toBe('in_store')
    },
  )

  goldenTest(
    '#49d without the catalog it is still a kind of purchase, named by the word typed',
    () => {
      expect(
        withCallerCategory(resolvePlace(catalog, 'cafe', null), 'dining'),
      ).toMatchObject({
        resolvedName: 'cafe',
        category: 'dining',
        source: 'category',
        confidence: 'high',
      })
    },
  )
})

describe('#50 the card to fall back on when the pick may be declined', () => {
  const wallet = (cards: string[]) =>
    withProfile(
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      'flat',
    )
  const declined = (cards: string[], country: string) => {
    const rec = recommend(
      catalog,
      wallet(cards),
      purchase('restaurants', { amount: 100, country, date: '2026-12-05' }),
      resolvePlace(catalog, 'restaurants', null),
    )
    expect(rec.decision?.cardId).toBe('amex-gold')
    return rec.warnings.filter((w) => w.startsWith('Not every business'))
  }

  goldenTest(
    '#50a abroad, a card that nets less than nothing after its foreign fee says what it costs',
    () => {
      expect(declined(['amex-gold', 'citi-double-cash'], 'FR')).toEqual([
        "Not every business takes American Express. If it's declined, Citi Double Cash costs 1% here.",
      ])
    },
  )

  goldenTest(
    '#50b the fallback is the best card on another network that comes out ahead',
    () => {
      expect(
        declined(
          ['amex-gold', 'citi-double-cash', 'chase-freedom-unlimited'],
          'FR',
        ),
      ).toEqual([
        "Not every business takes American Express. If it's declined, Chase Freedom Unlimited earns nothing here.",
      ])
      expect(
        declined(
          ['amex-gold', 'citi-double-cash', 'capital-one-quicksilver'],
          'FR',
        ),
      ).toEqual([
        "Not every business takes American Express. If it's declined, Capital One Quicksilver Cash Rewards is your best card on another network.",
      ])
      expect(declined(['amex-gold', 'citi-double-cash'], 'US')).toEqual([
        "Not every business takes American Express. If it's declined, Citi Double Cash is your best card on another network.",
      ])
    },
  )

  goldenTest(
    '#50b a fallback whose foreign fee only may apply, or is not on file, is never said to cost it for certain',
    () => {
      expect(declined(['amex-gold', 'citi-double-cash'], 'PR')).toEqual([
        "Not every business takes American Express. If it's declined, Citi Double Cash may cost 1%.",
      ])
      expect(declined(['amex-gold', 'chase-freedom-unlimited'], 'PR')).toEqual([
        "Not every business takes American Express. If it's declined, Chase Freedom Unlimited may earn nothing.",
      ])
      expect(
        declined(['amex-gold', 'capital-one-kohls-rewards-visa'], 'FR'),
      ).toEqual([
        "Not every business takes American Express. If it's declined, Kohl's Rewards Visa may cost 3%.",
      ])
    },
  )

  goldenTest('#50c with no card on another network, nothing is said', () => {
    expect(declined(['amex-gold', 'amex-platinum'], 'FR')).toEqual([])
  })

  goldenTest(
    '#50d a card whose rewards are for its own stores is never said to earn nothing',
    () => {
      expect(
        declined(['amex-gold', 'barclays-gap-encore-mastercard'], 'US'),
      ).toEqual([
        "Not every business takes American Express. If it's declined, Gap Encore Mastercard is your best card on another network.",
      ])
    },
  )

  const forBonus = (bonusCard: string, other: string, store: string) =>
    recommend(
      catalog,
      withProfile(
        WalletSchema.parse({
          cards: [
            { id: other },
            { id: bonusCard, bonus: { opened: '2026-10-01', spent: 500 } },
          ],
        }),
        'flat',
      ),
      purchase(store, { amount: 100, date: '2026-12-05' }),
      resolvePlace(catalog, store, null),
    )

  goldenTest(
    '#50d a Visa picked for its welcome bonus over a top-earning Amex gets no Amex line',
    () => {
      const rec = forBonus(
        'chase-sapphire-preferred',
        'amex-gold',
        'restaurants',
      )
      expect(rec.ranked[0]?.cardId).toBe('amex-gold')
      expect(rec.bonus?.cardId).toBe('chase-sapphire-preferred')
      expect(rec.decision?.cardId).toBe('chase-sapphire-preferred')
      expect(
        rec.warnings.filter((w) => w.startsWith('Not every business')),
      ).toEqual([])
    },
  )

  goldenTest(
    '#50e an Amex picked for its welcome bonus names the top earner on another network as the fallback',
    () => {
      const rec = forBonus('amex-gold', 'citi-double-cash', 'gas')
      expect(rec.decision?.cardId).toBe('amex-gold')
      expect(
        rec.warnings.filter((w) => w.startsWith('Not every business')),
      ).toEqual([
        "Not every business takes American Express. If it's declined, Citi Double Cash is your best card on another network.",
      ])
    },
  )
})

describe('#51 billers that may charge a fee to pay by card', () => {
  const cards = withProfile(
    WalletSchema.parse({
      cards: [{ id: 'chase-sapphire-preferred' }, { id: 'citi-double-cash' }],
    }),
    'flat',
  )
  const DATE = '2026-12-05'
  const ask = (text: string, amount: number | null = null) =>
    recommend(
      catalog,
      cards,
      purchase(text, { amount, date: DATE }),
      resolvePlace(catalog, text, null),
    )
  const every = (text: string) =>
    exploreCards(
      catalog,
      {
        merchant: text,
        category: null,
        amount: null,
        channel: null,
        date: DATE,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
  const fee = (who: string) =>
    `${who} may charge a fee to pay by card, and it can be more than the card earns.`

  goldenTest(
    '#51a tuition, utilities and government fees get one sentence, and the pick stays',
    () => {
      const tuition = ask('tuition', 5000)
      expect(tuition.decision).toMatchObject({
        cardId: 'citi-double-cash',
        effectiveReturnPct: 2,
        confidence: 'high',
      })
      expect(tuition.warnings).toEqual([fee('Schools')])
      expect(tuition.categoryNote).toBeNull()
      expect(ask('utilities', 150).warnings).toEqual([fee('Utility companies')])
      expect(ask('ComEd', 150).warnings).toEqual([fee('Utility companies')])
      expect(ask('dmv').warnings).toEqual([fee('Government offices')])
    },
  )

  goldenTest('#51b every card ranked says the same sentence', () => {
    expect(every('tuition').warnings).toEqual([fee('Schools')])
    expect(every('utilities').warnings).toEqual([fee('Utility companies')])
    expect(formatExploration(every('tuition'), catalog, false)).toContain(
      `! ${fee('Schools')}`,
    )
  })

  goldenTest(
    '#51c other bills say nothing of a fee, and taxes keep their own line',
    () => {
      for (const text of [
        'insurance',
        'doctor',
        'phone bill',
        'internet',
        'restaurants',
        'Verizon',
      ]) {
        expect(ask(text, 100).warnings.join(' ')).not.toMatch(/fee to pay/)
        expect(every(text).warnings.join(' ')).not.toMatch(/fee to pay/)
      }
      expect(ask('taxes', 5000).warnings).toEqual([])
      expect(every('taxes').warnings).toEqual([])
    },
  )

  goldenTest(
    '#51d a store earnrate was told is a school says it after the line about the store',
    () => {
      const rec = recommend(
        catalog,
        cards,
        purchase('Maple Street Academy', { date: DATE }),
        withCallerCategory(
          resolvePlace(catalog, 'Maple Street Academy', null),
          'education',
          catalog,
        ),
      )
      expect(rec.warnings).toEqual([
        'earnrate doesn\'t know "Maple Street Academy", so it\'s treated as a school here; your statement shows how it really counts.',
        fee('Schools'),
      ])
    },
  )
})

describe('#52 a tax payment says what it nets after the processor fee', () => {
  const DATE = '2026-12-05'
  const wallet = (cards: (string | { id: string; bonus?: object })[]) =>
    withProfile(
      WalletSchema.parse({
        cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
      }),
      'flat',
    )
  const TYPICAL = [
    'chase-sapphire-preferred',
    'chase-freedom-unlimited',
    'citi-double-cash',
  ]
  const ask = (
    cards: Parameters<typeof wallet>[0],
    amount: number | null,
    c: Catalog = catalog,
  ) =>
    recommend(
      c,
      wallet(cards),
      purchase('taxes', { amount, date: DATE }),
      resolvePlace(c, 'taxes', null),
    )
  const every = (amount: number | null, c: Catalog = catalog) =>
    exploreCards(
      c,
      { merchant: 'taxes', category: null, amount, channel: null, date: DATE },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
  const { taxPayments: _, ...noFees } = catalog
  const DATA_NOTE =
    "The IRS and most tax offices take cards only through payment processors that charge a fee on each payment, which can outweigh what a card earns. Check the fee first; it can still make sense when it gets you to a welcome offer's minimum spend."
  const WELCOME = 'It can still make sense when it gets you to a welcome bonus.'

  goldenTest(
    "#52a a 2% card on $5,000 comes out ahead of Pay1040's 1.75%, and the ranking stays by what each card earns",
    () => {
      const rec = ask(TYPICAL, 5000)
      expect(rec.decision).toMatchObject({
        cardId: 'citi-double-cash',
        effectiveReturnPct: 2,
        confidence: 'high',
      })
      expect(rec.ranked.map((r) => [r.cardId, r.earned])).toEqual([
        ['citi-double-cash', 100],
        ['chase-freedom-unlimited', 75],
        ['chase-sapphire-preferred', 50],
      ])
      expect(rec.taxNet?.headline).toBe('Nets about $12.50 after the IRS fee')
      expect(rec.categoryNote).toBe(
        'After the lowest IRS card fee, 1.75% ($87.50), Citi Double Cash comes out ahead.',
      )
      expect(rec.assumptions).toContain(
        'Assumes a federal tax payment through Pay1040, the IRS processor that charges the least for this card. State and local tax offices set their own fees.',
      )
      const plain = ask(TYPICAL, 5000, noFees)
      expect(plain.categoryNote).toBe(DATA_NOTE)
      expect(plain.assumptions.join(' ')).not.toContain('Pay1040')
      expect(rec.decision).toEqual(plain.decision)
      expect(rec.ranked).toEqual(plain.ranked)
    },
  )

  goldenTest(
    '#52b a 1% card costs more than it earns, and the welcome bonus point stays',
    () => {
      const csp = ask(['chase-sapphire-preferred'], 5000)
      expect(csp.taxNet?.headline).toBe('Costs about $37.50 after the IRS fee')
      expect(csp.categoryNote).toBe(
        `After the lowest IRS card fee, 1.75% ($87.50), Chase Sapphire Preferred costs more than it earns. ${WELCOME}`,
      )
      const cfu = ask(['chase-freedom-unlimited'], 5000)
      expect(cfu.taxNet?.headline).toBe('Costs about $12.50 after the IRS fee')
      expect(cfu.categoryNote).toBe(
        `After the lowest IRS card fee, 1.75% ($87.50), Chase Freedom Unlimited costs more than it earns. ${WELCOME}`,
      )
    },
  )

  goldenTest('#52c with no amount, the same in percent', () => {
    const dc = ask(TYPICAL, null)
    expect(dc.taxNet?.headline).toBe('Nets about 0.25% after the IRS fee')
    expect(dc.categoryNote).toBe(
      'After the lowest IRS card fee, 1.75%, Citi Double Cash comes out ahead.',
    )
    const csp = ask(['chase-sapphire-preferred'], null)
    expect(csp.taxNet?.headline).toBe('Costs about 0.75% after the IRS fee')
    expect(csp.categoryNote).toBe(
      `After the lowest IRS card fee, 1.75%, Chase Sapphire Preferred costs more than it earns. ${WELCOME}`,
    )
  })

  goldenTest("#52d a small payment pays the processor's dollar minimum", () => {
    const small = ask(['citi-double-cash'], 100)
    expect(small.taxNet?.headline).toBe('Costs about $0.50 after the IRS fee')
    expect(small.categoryNote).toBe(
      `After the lowest IRS card fee, $2.50 on a payment this size, Citi Double Cash costs more than it earns. ${WELCOME}`,
    )
  })

  goldenTest(
    '#52e a business card is counted at the commercial card fee',
    () => {
      const ink = ask(['chase-ink-business-unlimited'], 5000)
      expect(ink.taxNet?.headline).toBe('Costs about $69.50 after the IRS fee')
      expect(ink.categoryNote).toBe(
        `After the lowest IRS fee for business cards, 2.89% ($144.50), Ink Business Unlimited costs more than it earns. ${WELCOME}`,
      )
    },
  )

  goldenTest(
    '#52f a pick already made for its welcome bonus says the cost without the welcome bonus sentence',
    () => {
      const rec = ask(
        [
          {
            id: 'chase-sapphire-preferred',
            bonus: { opened: '2026-10-01', spent: 500 },
          },
          { id: 'citi-double-cash' },
        ],
        5000,
      )
      expect(rec.bonus?.cardId).toBe('chase-sapphire-preferred')
      expect(rec.taxNet?.headline).toBe('Costs about $37.50 after the IRS fee')
      expect(rec.categoryNote).toBe(
        'After the lowest IRS card fee, 1.75% ($87.50), Chase Sapphire Preferred costs more than it earns.',
      )
    },
  )

  goldenTest(
    '#52g the answer leads with the pick, and the fee sentence is right under it',
    () => {
      const text = formatRecommendation(
        ask(TYPICAL, 5000),
        purchase('taxes', { amount: 5000, date: DATE }),
        catalog,
      )
      expect(text).toMatch(
        /^Taxes · \$5,000\nRanks purchases on taxes\.\n\nUse Citi Double Cash Card: nets about \$12\.50 after the IRS fee\. This is a sure answer\.\nAfter the lowest IRS card fee, 1\.75% \(\$87\.50\), Citi Double Cash comes out ahead\.\n\n {2}1\. /,
      )
      expect(text).not.toContain('Check the fee first')
    },
  )

  goldenTest(
    '#52h every card ranked: the sentence is about the top card, and the ranking is unchanged',
    () => {
      const all = every(5000)
      const top = all.ranked[0]
      expect(top).toMatchObject({ effectiveReturnPct: 2, earned: 100 })
      expect(all.categoryNote).toBe(
        `After the lowest IRS card fee, 1.75% ($87.50), ${shortCardName(top?.cardName ?? '')} comes out about $12.50 ahead.`,
      )
      expect(all.taxNet?.headline).toBe('Nets about $12.50 after the IRS fee')
      const plain = every(5000, noFees)
      expect(plain.categoryNote).toBe(DATA_NOTE)
      expect(all.ranked.map((e) => e.cardId)).toEqual(
        plain.ranked.map((e) => e.cardId),
      )
      expect(every(null).categoryNote).toMatch(
        /^After the lowest IRS card fee, 1\.75%, .+ comes out about 0\.25% ahead\.$/,
      )
    },
  )

  goldenTest('#52i a card that earns exactly the fee breaks even', () => {
    const tax = catalog.taxPayments
    if (!tax) throw new Error('no tax payments')
    const even: Catalog = {
      ...catalog,
      taxPayments: {
        ...tax,
        processors: tax.processors.map((p) => ({
          ...p,
          credit_card: { percent: 2, minimum: 2.5 },
        })),
      },
    }
    expect(ask(['citi-double-cash'], 5000, even).categoryNote).toBe(
      `After the lowest IRS card fee, 2% ($100.00), Citi Double Cash about breaks even. ${WELCOME}`,
    )
  })

  goldenTest('#52j other government payments and rent are untouched', () => {
    expect(ask(TYPICAL, 5000).warnings).toEqual([])
    const dmv = recommend(
      catalog,
      wallet(TYPICAL),
      purchase('dmv', { amount: 50, date: DATE }),
      resolvePlace(catalog, 'dmv', null),
    )
    expect(dmv.categoryNote).toBeNull()
    const rent = recommend(
      catalog,
      wallet(TYPICAL),
      purchase('rent', { amount: 2000, date: DATE }),
      resolvePlace(catalog, 'rent', null),
    )
    expect(rent.categoryNote).toMatch(/^Most landlords and lenders/)
    expect(rent.decision).toBeNull()
  })

  goldenTest('#52k "irs 5000" answers like "taxes 5000"', () => {
    const answer = (text: string) => {
      const rec = recommend(
        catalog,
        wallet(TYPICAL),
        purchase(text, { amount: 5000, date: DATE }),
        resolvePlace(catalog, text, null),
      )
      return {
        decision: rec.decision,
        ranked: rec.ranked,
        categoryNote: rec.categoryNote,
        assumptions: rec.assumptions,
        warnings: rec.warnings,
      }
    }
    const taxes = answer('taxes')
    expect(taxes.categoryNote).toMatch(/^After the lowest IRS card fee/)
    for (const text of ['irs', 'IRS', 'irs payment', 'federal taxes'])
      expect(answer(text)).toEqual(taxes)
    const title = (text: string) =>
      formatRecommendation(
        recommend(
          catalog,
          wallet(TYPICAL),
          purchase(text, { amount: 5000, date: DATE }),
          resolvePlace(catalog, text, null),
        ),
        purchase(text, { amount: 5000, date: DATE }),
        catalog,
      ).split('\n')[0]
    expect(title('irs')).toBe('IRS · $5,000')
    expect(title('irs payments')).toBe('IRS payments · $5,000')
  })
})

describe('#53 a protection says the trade in dollars, and settles an exact tie', () => {
  const DATE = '2026-12-05'
  const wallet = (cards: string[], valuations: object = {}) => {
    const w = WalletSchema.parse({ cards: cards.map((id) => ({ id })) })
    return Object.keys(valuations).length === 0
      ? withProfile(w, 'flat')
      : WalletSchema.parse({ ...w, valuations })
  }
  const ask = (
    cards: string[],
    store: string,
    more: Partial<Omit<Purchase, 'merchant'>> = {},
    c: Catalog = catalog,
    valuations: object = {},
  ) =>
    recommend(
      c,
      wallet(cards, valuations),
      purchase(store, { date: DATE, ...more }),
      resolvePlace(c, store, null),
    )
  const PREMIUM = [
    'amex-platinum',
    'amex-gold',
    'chase-sapphire-reserve',
    'citi-double-cash',
  ]
  const without: Catalog = {
    ...catalog,
    protections: { cell_phone: [], car_rental: [] },
  }
  const PHONE =
    'cell phone protection, up to $800 a claim with a $50 deductible. Pay the monthly bill with it.'
  const RENTAL_NEEDS =
    "Pay for the whole rental with it and decline the counter's collision waiver."

  goldenTest(
    '#53a a phone bill: what the covered card gives up in dollars, its cap and what it needs; the pick is still the card that earns the most',
    () => {
      const rec = ask(PREMIUM, 'Verizon', { amount: 90 })
      expect(rec.decision?.cardId).toBe('citi-double-cash')
      expect(rec.decision).toEqual(
        ask(PREMIUM, 'Verizon', { amount: 90 }, without).decision,
      )
      expect(rec.protections).toHaveLength(1)
      expect(rec.protections[0]).toMatchObject({
        kind: 'cell_phone',
        trade: { cardId: 'amex-platinum', less: 0.9 },
        text: `Paying with Amex Platinum instead earns $0.90 less and comes with ${PHONE}`,
      })
      expect(rec.protections[0]?.cards[0]).toEqual({
        cardId: 'amex-platinum',
        coverage: null,
        max: 800,
        deductible: 50,
        claims: 2,
      })
    },
  )

  goldenTest('#53b with no amount, the trade is in percent', () => {
    const rec = ask(PREMIUM, 'Verizon')
    expect(rec.protections[0]).toMatchObject({
      trade: { cardId: 'amex-platinum', less: null },
      text: `Paying with Amex Platinum instead earns 1% here, not 2%, and comes with ${PHONE}`,
    })
  })

  goldenTest(
    '#53c a rental has the same shape, with what primary means and the issuer’s own condition',
    () => {
      const rec = ask(PREMIUM, 'Hertz', { amount: 300 })
      expect(rec.decision?.cardId).toBe('citi-double-cash')
      expect(rec.protections.map((p) => [p.trade, p.text])).toEqual([
        [
          { cardId: 'chase-sapphire-reserve', less: 3 },
          `Paying with Chase Sapphire Reserve instead earns $3.00 less and comes with primary rental car coverage, up to $75,000. It pays before your own car insurance. ${RENTAL_NEEDS} For New York residents it's secondary inside the U.S.`,
        ],
      ])
      const secondary = ask(['citi-double-cash', 'amex-gold'], 'Hertz', {
        amount: 300,
      })
      expect(secondary.protections[0]?.text).toBe(
        `Paying with Amex Gold instead earns $3.00 less and comes with secondary rental car coverage. Not for rentals in Australia, Italy or New Zealand. It pays after your own car insurance. ${RENTAL_NEEDS}`,
      )
    },
  )

  goldenTest(
    '#53q a page gets the line in parts: the trade in one sentence, then what the cover means and needs, the text unchanged',
    () => {
      const [rental] = ask(PREMIUM, 'Hertz', { amount: 300 }).protections
      expect(rental).toMatchObject({
        lead: 'Paying with Chase Sapphire Reserve instead earns $3.00 less and comes with primary rental car coverage, up to $75,000.',
        how: `It pays before your own car insurance. ${RENTAL_NEEDS}`,
      })
      expect(rental?.text).toBe(
        `${rental?.lead ?? ''} ${rental?.how ?? ''} For New York residents it's secondary inside the U.S.`,
      )
      const [own] = ask(
        ['wells-fargo-autograph', 'chase-sapphire-preferred'],
        'Hertz',
        {
          amount: 300,
        },
      ).protections
      expect(own?.text).toBe(
        `Wells Fargo Autograph's own rental car coverage is secondary. ${own?.lead ?? ''} ${own?.how ?? ''} For New York residents it's secondary inside the U.S.`,
      )
      const [phone] = ask(PREMIUM, 'Verizon', { amount: 90 }).protections
      expect(phone?.text).toBe(`${phone?.lead ?? ''} ${phone?.how ?? ''}`)
      expect(phone?.how).toBe('Pay the monthly bill with it.')
    },
  )

  goldenTest(
    '#53d a pick that has the cover says so with no trade, and a wallet with none on file says nothing',
    () => {
      const phone = ask(['wells-fargo-autograph', 'amex-platinum'], 'Verizon', {
        amount: 90,
      })
      expect(phone.decision?.cardId).toBe('wells-fargo-autograph')
      expect(phone.protections[0]).toMatchObject({
        trade: null,
        text: 'Wells Fargo Autograph comes with cell phone protection, up to $600 a claim with a $25 deductible. Pay the monthly bill with it.',
      })
      const rental = ask(['chase-sapphire-preferred'], 'Hertz', { amount: 300 })
      expect(rental.protections[0]).toMatchObject({
        trade: null,
        text: `Chase Sapphire Preferred comes with primary rental car coverage, up to $60,000. It pays before your own car insurance. ${RENTAL_NEEDS} For New York residents it's secondary inside the U.S.`,
      })
      const none = ask(
        ['citi-double-cash', 'chase-freedom-unlimited'],
        'Verizon',
        { amount: 90 },
      )
      expect(none.protections).toEqual([])
      expect(
        [...none.notes, ...none.warnings, ...none.assumptions].join(' '),
      ).not.toMatch(/protection|coverage/i)
    },
  )

  goldenTest(
    '#53e a pick with weaker rental coverage says its own first, then the trade for primary',
    () => {
      const rec = ask(
        ['wells-fargo-autograph', 'chase-sapphire-preferred'],
        'Hertz',
        { amount: 300 },
      )
      expect(rec.decision?.cardId).toBe('wells-fargo-autograph')
      expect(rec.protections[0]?.text).toBe(
        `Wells Fargo Autograph's own rental car coverage is secondary. Paying with Chase Sapphire Preferred instead earns $3.00 less and comes with primary rental car coverage, up to $60,000. It pays before your own car insurance. ${RENTAL_NEEDS} For New York residents it's secondary inside the U.S.`,
      )
    },
  )

  goldenTest(
    '#53f phone bill, two cards that earn the same: the one with cell phone protection is the pick, and the tie line says why',
    () => {
      const cards = ['wells-fargo-active-cash', 'citi-double-cash']
      const rec = ask(cards, 'Verizon', { amount: 90 })
      expect(rec.ranked.map((r) => [r.cardId, r.earned])).toEqual([
        ['wells-fargo-active-cash', 1.8],
        ['citi-double-cash', 1.8],
      ])
      expect(rec.decision?.cardId).toBe('wells-fargo-active-cash')
      expect(rec.notes).toContain(
        'Citi Double Cash also earns 2% here. Wells Fargo Active Cash wins the tie because it comes with cell phone protection.',
      )
      expect(rec.protections[0]).toMatchObject({
        trade: null,
        text: 'Wells Fargo Active Cash comes with cell phone protection, up to $600 a claim with a $25 deductible. Pay the monthly bill with it.',
      })
      const plain = ask(cards, 'Verizon', { amount: 90 }, without)
      expect(plain.decision?.cardId).toBe('citi-double-cash')
    },
  )

  goldenTest(
    '#53g the cover outranks points upside, a cap and wider acceptance, but only in an exact tie',
    () => {
      const tied = ask(PREMIUM, 'Verizon', { amount: 90 }, catalog, {
        MR: { value: 2 },
      })
      expect(tied.decision?.cardId).toBe('amex-platinum')
      expect(tied.notes).toContain(
        'Citi Double Cash and Amex Gold also earn 2% here. Amex Platinum wins the tie because it comes with cell phone protection.',
      )
      const close = ask(PREMIUM, 'Verizon', { amount: 90 }, catalog, {
        MR: { value: 1.99 },
      })
      expect(close.decision?.cardId).toBe('citi-double-cash')
      expect(close.protections[0]?.trade).toEqual({
        cardId: 'amex-platinum',
        less: 0.01,
      })
    },
  )

  goldenTest(
    '#53h a rental tie goes to the covered card, primary before secondary',
    () => {
      const rec = ask(
        ['chase-sapphire-preferred', 'citi-double-cash'],
        'Hertz',
        {
          amount: 300,
        },
      )
      expect(rec.decision?.cardId).toBe('chase-sapphire-preferred')
      expect(rec.notes).toContain(
        'Citi Double Cash also earns 2% here. Chase Sapphire Preferred wins the tie because it comes with primary rental car coverage.',
      )
      const evidence = [{ url: 'https://example.com/', quote: 'a fixture' }]
      const both: Catalog = {
        ...catalog,
        protections: {
          cell_phone: [],
          car_rental: [
            { card: 'citi-double-cash', coverage: 'secondary', evidence },
            { card: 'wells-fargo-active-cash', coverage: 'primary', evidence },
          ],
        },
      }
      const pair = ask(
        ['citi-double-cash', 'wells-fargo-active-cash'],
        'Hertz',
        {},
        both,
      )
      expect(pair.decision?.cardId).toBe('wells-fargo-active-cash')
      expect(pair.notes).toContain(
        'Citi Double Cash also earns 2% here. Wells Fargo Active Cash wins the tie because its rental car coverage is primary.',
      )
    },
  )

  goldenTest(
    '#53i no other tie moves: the same wallets tie as before at a store no protection applies to',
    () => {
      for (const cards of [
        ['wells-fargo-active-cash', 'citi-double-cash'],
        ['chase-sapphire-preferred', 'citi-double-cash', 'amex-platinum'],
      ])
        for (const store of ['Target', 'Marriott', 'Delta', 'Best Buy']) {
          const rec = ask(cards, store, { amount: 100 })
          const plain = ask(cards, store, { amount: 100 }, without)
          expect(rec.decision).toEqual(plain.decision)
          expect(rec.ranked.map((r) => r.cardId)).toEqual(
            plain.ranked.map((r) => r.cardId),
          )
          expect(rec.notes).toEqual(plain.notes)
          expect(rec.protections).toEqual([])
        }
    },
  )

  goldenTest(
    '#53j abroad, only coverage that holds in that country settles a tie',
    () => {
      const evidence = [{ url: 'https://example.com/', quote: 'a fixture' }]
      const fixture: Catalog = {
        ...catalog,
        protections: {
          cell_phone: [],
          car_rental: [
            {
              card: 'wells-fargo-active-cash',
              coverage: 'secondary',
              not_in: ['IT'],
              note: 'A note for the U.S.',
              note_geography: 'us_only',
              evidence,
            },
            {
              card: 'citi-double-cash',
              coverage: 'secondary',
              geography: 'us_only',
              evidence,
            },
          ],
        },
      }
      const pick = (country: string) => {
        const rec = ask(
          ['citi-double-cash', 'wells-fargo-active-cash'],
          'Hertz',
          { country },
          fixture,
        )
        return [
          rec.decision?.cardId,
          rec.notes.find((n) => n.includes('wins the tie')) ?? null,
          rec.protections.map((p) => p.text).join(' '),
        ]
      }
      expect(pick('US').slice(0, 2)).toEqual(['citi-double-cash', null])
      const [card, why, text] = pick('FR')
      expect(card).toBe('wells-fargo-active-cash')
      expect(why).toContain(
        'Wells Fargo Active Cash wins the tie because it comes with secondary rental car coverage.',
      )
      expect(text).not.toContain('A note for the U.S.')
      expect(pick('IT')).toEqual([
        'citi-double-cash',
        null,
        "Wells Fargo Active Cash doesn't cover rental cars there.",
      ])
    },
  )

  goldenTest(
    "#53r a card whose places aren't on file doesn't win a tie outside the U.S.",
    () => {
      const evidence = [{ url: 'https://example.com/', quote: 'a fixture' }]
      const fixture: Catalog = {
        ...catalog,
        protections: {
          cell_phone: [],
          car_rental: [
            {
              card: 'wells-fargo-active-cash',
              coverage: 'secondary',
              evidence,
            },
          ],
        },
      }
      const pick = (country: string) =>
        ask(
          ['citi-double-cash', 'wells-fargo-active-cash'],
          'Hertz',
          { country, amount: null },
          fixture,
        )
      expect(pick('US').decision?.cardId).toBe('wells-fargo-active-cash')
      expect(pick('FR').notes.join(' ')).not.toMatch(/coverage/)
      expect(coverRanks(fixture, 'travel.car_rental', 'US').size).toBe(1)
      expect(coverRanks(fixture, 'travel.car_rental', 'FR').size).toBe(0)
      expect(coverRanks(fixture, 'travel.car_rental', ABROAD).size).toBe(0)
    },
  )

  goldenTest(
    '#53k a pick made for its welcome bonus keeps the pick, and the cover is offered at no cost',
    () => {
      const rec = recommend(
        catalog,
        withProfile(
          WalletSchema.parse({
            cards: [
              {
                id: 'citi-double-cash',
                bonus: { opened: '2026-11-20', spent: 0 },
              },
              { id: 'wells-fargo-active-cash' },
            ],
          }),
          'flat',
        ),
        purchase('Verizon', { amount: 90, date: DATE }),
      )
      expect(rec.bonus?.cardId).toBe('citi-double-cash')
      expect(rec.decision?.cardId).toBe('citi-double-cash')
      expect(rec.protections[0]).toMatchObject({
        trade: { cardId: 'wells-fargo-active-cash', less: 0 },
        text: 'Paying with Wells Fargo Active Cash instead earns the same and comes with cell phone protection, up to $600 a claim with a $25 deductible. Pay the monthly bill with it.',
      })
    },
  )

  goldenTest(
    '#53l every card ranked has no pick to settle: its order is the same with or without protections',
    () => {
      const every = (store: string, amount: number | null, c: Catalog) =>
        exploreCards(
          c,
          {
            merchant: store,
            category: null,
            amount,
            channel: null,
            date: DATE,
          },
          { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
        )
      for (const store of ['Hertz', 'Verizon', 'phone bill', 'car rental'])
        for (const amount of [null, 300]) {
          const all = every(store, amount, catalog)
          expect(all.ranked.map((e) => e.cardId)).toEqual(
            every(store, amount, without).ranked.map((e) => e.cardId),
          )
          expect(all.protections.length).toBeGreaterThan(0)
          expect(all.protections.every((p) => p.trade === null)).toBe(true)
        }
    },
  )

  goldenTest(
    '#53m a pick with rental coverage of a type not on file names its own coverage over secondary, and trades only for primary',
    () => {
      const gold = ask(['citi-costco-anywhere-visa', 'amex-gold'], 'Hertz', {
        amount: 300,
      })
      expect(gold.decision?.cardId).toBe('citi-costco-anywhere-visa')
      expect(gold.protections[0]).toMatchObject({
        trade: null,
        text: `Costco Anywhere Visa by Citi comes with rental car coverage. ${RENTAL_NEEDS}`,
      })
      expect(gold.protections[0]?.cards.map((c) => c.cardId)).toEqual([
        'citi-costco-anywhere-visa',
        'amex-gold',
      ])
      const csp = ask(
        ['citi-costco-anywhere-visa', 'chase-sapphire-preferred'],
        'Hertz',
        { amount: 300 },
      )
      expect(csp.decision?.cardId).toBe('citi-costco-anywhere-visa')
      expect(csp.protections[0]).toMatchObject({
        trade: { cardId: 'chase-sapphire-preferred', less: 3 },
        text: `Costco Anywhere Visa by Citi has rental car coverage of its own, but its terms on file don't say primary or secondary. Paying with Chase Sapphire Preferred instead earns $3.00 less and comes with primary rental car coverage, up to $60,000. It pays before your own car insurance. ${RENTAL_NEEDS} For New York residents it's secondary inside the U.S.`,
      })
    },
  )

  goldenTest(
    '#53n a rental tie names only what separates the tied cards: no reason when nothing on file does',
    () => {
      const unsaid = ask(
        ['citi-costco-anywhere-visa', 'wells-fargo-autograph'],
        'Hertz',
        { amount: 300 },
      )
      expect(unsaid.decision?.cardId).toBe('wells-fargo-autograph')
      expect(unsaid.notes).toContain(
        'Costco Anywhere Visa by Citi also earns 3% here.',
      )
      expect(unsaid.notes.join(' ')).not.toContain('wins the tie')
      const evidence = [{ url: 'https://example.com/', quote: 'a fixture' }]
      const fixture = (
        car_rental: Catalog['protections'] extends infer P
          ? P extends { car_rental: infer R }
            ? R
            : never
          : never,
      ): Catalog => ({
        ...catalog,
        protections: { cell_phone: [], car_rental },
      })
      const tie = (c: Catalog) =>
        ask(
          ['citi-double-cash', 'wells-fargo-active-cash'],
          'Hertz',
          {},
          c,
        ).notes.find((n) => n.includes('also earns')) ?? null
      expect(
        tie(
          fixture([
            { card: 'citi-double-cash', evidence },
            { card: 'wells-fargo-active-cash', coverage: 'primary', evidence },
          ]),
        ),
      ).toBe(
        'Citi Double Cash also earns 2% here. Wells Fargo Active Cash wins the tie because its rental car coverage is primary.',
      )
      expect(
        tie(fixture([{ card: 'wells-fargo-active-cash', evidence }])),
      ).toBe(
        'Citi Double Cash also earns 2% here. Wells Fargo Active Cash wins the tie because it comes with rental car coverage.',
      )
      expect(
        tie(
          fixture([
            { card: 'citi-double-cash', evidence },
            {
              card: 'wells-fargo-active-cash',
              coverage: 'secondary',
              evidence,
            },
          ]),
        ),
      ).toBe('Citi Double Cash also earns 2% here.')
    },
  )

  goldenTest(
    '#53p the trade with no amount reads with no minus for every sign of the two rates',
    () => {
      const trade = (pick: number, other: number) =>
        heldProtections(
          catalog,
          'phone',
          [
            { cardId: 'citi-double-cash', name: 'Citi Double Cash', pct: pick },
            { cardId: 'amex-platinum', name: 'Amex Platinum', pct: other },
          ],
          { pick: 'citi-double-cash' },
        )[0]?.text.split(' and comes with')[0]
      expect(trade(2, 1)).toBe(
        'Paying with Amex Platinum instead earns 1% here, not 2%,',
      )
      expect(trade(1, -1.7)).toBe(
        'Paying with Amex Platinum instead costs 1.7% here, not the 1% Citi Double Cash earns,',
      )
      expect(trade(-1, -1.7)).toBe(
        'Paying with Amex Platinum instead costs 1.7% here, not 1%,',
      )
      expect(trade(-1, 0.5)).toBe(
        'Paying with Amex Platinum instead earns 0.5% here, not the 1% Citi Double Cash costs,',
      )
    },
  )

  goldenTest(
    '#53o a phone tie between two covered cards never credits the protection',
    () => {
      const rec = ask(
        ['wells-fargo-active-cash', 'amex-platinum'],
        'Verizon',
        { amount: 90 },
        catalog,
        { MR: { value: 2 } },
      )
      const note = rec.notes.find((n) => n.includes('also earns')) ?? ''
      expect(note).not.toBe('')
      expect(note).not.toContain('cell phone protection')
      expect(rec.protections[0]?.trade).toBeNull()
    },
  )
})

const nine = await loadWallet(EXAMPLE_WALLET)

describe('#54 a brand or kind booked through a travel site, and a bare travel site', () => {
  const DATE = '2026-12-12'
  const held = (cards: string[]) =>
    WalletSchema.parse({ cards: cards.map((id) => ({ id })) })
  const vxac = held(['capital-one-venture-x', 'usbank-altitude-connect'])
  const answer = (wallet: Wallet, merchant: string, travelSites = true) => {
    const p = purchase(merchant, { date: DATE })
    return recommend(
      catalog,
      wallet,
      p,
      resolvePlace(catalog, merchant, null),
      {
        today: DATE,
        travelSites,
      },
    )
  }
  const pick = (r: ReturnType<typeof answer>) => {
    const t = r.ranked.find((x) => x.cardId === r.decision?.cardId)
    return [r.merchant.merchantId, t?.cardId, t?.effectiveReturnPct]
  }

  goldenTest(
    '#54a Hilton through Chase Travel with Aspire and Double Cash: Double Cash 2%',
    () => {
      const r = answer(
        held(['amex-hilton-honors-aspire', 'citi-double-cash']),
        'Hilton through Chase Travel',
      )
      expect(pick(r)).toEqual(['chase-travel-hotels', 'citi-double-cash', 2])
      expect(r.assumptions).toContain(
        'Booked through Chase Travel, not with Hilton, so a card that earns more at Hilton may earn only its everyday rate here.',
      )
    },
  )

  goldenTest(
    '#54b Marriott through Expedia, nine cards: Sapphire Preferred 2%',
    () => {
      expect(pick(answer(nine, 'Marriott through Expedia'))).toEqual([
        'expedia',
        'chase-sapphire-preferred',
        2,
      ])
    },
  )

  goldenTest.each([
    [
      'Hilton through Chase Travel',
      'chase-travel-hotels',
      'usbank-altitude-connect',
      4,
    ],
    ['Marriott through Expedia', 'expedia', 'usbank-altitude-connect', 4],
    ['hotel through Expedia', 'expedia', 'usbank-altitude-connect', 4],
    ['hotel through Hotels.com', 'hotels-com', 'usbank-altitude-connect', 4],
    ['Expedia hotel', 'expedia', 'usbank-altitude-connect', 4],
    [
      'Capital One Travel',
      'capital-one-travel-hotels',
      'capital-one-venture-x',
      10,
    ],
    ['Amex Travel', 'amex-travel-hotels', 'usbank-altitude-connect', 4],
    ['Citi Travel', 'citi-travel-hotels', 'usbank-altitude-connect', 4],
    ['Chase Travel', 'chase-travel', 'usbank-altitude-connect', 4],
    ['Expedia', 'expedia', 'usbank-altitude-connect', 4],
  ])(
    '#54c Venture X and Altitude Connect, %s: %s, %s %d percent',
    (merchant, id, card, pct) => {
      expect(pick(answer(vxac, merchant))).toEqual([id, card, pct])
    },
  )

  goldenTest.each([
    ['Capital One Travel', 'capital-one-travel-hotels', 'capital-one-savor', 5],
    ['Amex Travel', 'amex-travel-hotels', 'amex-gold', 5],
    ['Citi Travel', 'citi-travel-hotels', 'citi-double-cash', 5],
    ['Chase Travel', 'chase-travel', 'chase-freedom-flex', 5],
    ['Expedia', 'expedia', 'chase-sapphire-preferred', 2],
    ['hotel through Expedia', 'expedia', 'chase-sapphire-preferred', 2],
    ['hotel through Hotels.com', 'hotels-com', 'chase-sapphire-preferred', 2],
    ['Expedia hotel', 'expedia', 'chase-sapphire-preferred', 2],
  ])('#54d nine cards, %s: %s, %s %d percent', (merchant, id, card, pct) => {
    expect(pick(answer(nine, merchant))).toEqual([id, card, pct])
  })

  goldenTest(
    '#54e Capital One Travel, nine cards: assumes a hotel booking and names one card for the rest',
    () => {
      const r = answer(nine, 'Capital One Travel')
      expect(r.assumptions).toContain('Assumes a hotel booking.')
      expect(r.notes).toContain(
        "For flights, activities or anything else through Capital One Travel, Sapphire Preferred's general travel rate is worth 2% here if the site accepts the card and bills the purchase as travel.",
      )
      expect(r.notes.join(' ')).not.toMatch(/hotels through Capital One Travel/)
    },
  )

  goldenTest('#54f Chase Travel and Expedia assume no kind of booking', () => {
    for (const merchant of ['Chase Travel', 'Expedia'])
      for (const wallet of [nine, vxac])
        expect(answer(wallet, merchant).assumptions).not.toContain(
          'Assumes a hotel booking.',
        )
  })

  goldenTest(
    '#54g recorded or asked without travel sites, Capital One Travel stays the bare site',
    () => {
      const r = answer(vxac, 'Capital One Travel', false)
      expect(r.merchant.merchantId).toBe('capital-one-travel')
      expect(
        r.ranked.find((x) => x.cardId === 'capital-one-venture-x')?.rate,
      ).toBe(2)
      expect(r.assumptions).not.toContain('Assumes a hotel booking.')
      expect(
        resolveMerchant(catalog, 'Capital One Travel', null).merchantId,
      ).toBe('capital-one-travel')
    },
  )
})

describe('#55 names typed loosely, and a brand booked through a travel site', () => {
  goldenTest.each([
    ['uber eat', 'uber-eats', 'dining'],
    ['Uber Eat', 'uber-eats', 'dining'],
    ['uber eats', 'uber-eats', 'dining'],
    ['uber', 'uber', 'transit.rideshare'],
    ['wholefoods', 'whole-foods', 'grocery.supermarket'],
    ['AAdvantage car rentals', 'aadvantage-cars', 'travel'],
    ['AAdvantage car rental', 'aadvantage-cars', 'travel'],
  ])('#55a "%s" is %s', (typed, id, category) => {
    const r = resolveMerchant(catalog, typed, null)
    expect([r.merchantId, r.category, r.confidence]).toEqual([
      id,
      category,
      'high',
    ])
  })
})

describe('#56 Airbnb and Vrbo booked through a travel site', () => {
  const DATE = '2026-12-12'
  const answer = (merchant: string) =>
    recommend(
      catalog,
      nine,
      purchase(merchant, { date: DATE }),
      resolvePlace(catalog, merchant, null),
      { today: DATE, travelSites: true },
    )

  goldenTest.each([
    ['Airbnb through Chase Travel', 'Airbnb', 'Chase Travel'],
    ['Vrbo through Chase Travel', 'Vrbo', 'Chase Travel'],
    ['Chase Travel vrbo', 'Vrbo', 'Chase Travel'],
    ['Vrbo through Expedia', 'Vrbo', 'Expedia'],
    ['Airbnb through Expedia', 'Airbnb', 'Expedia'],
  ])(
    '#56a %s is booked through the site, which sells any travel',
    (typed, brand, site) => {
      const r = resolvePlace(catalog, typed, null)
      expect([r.resolvedName, r.bookedThrough, r.confidence]).toEqual([
        `${brand} through ${site}`,
        { brand, site },
        'high',
      ])
    },
  )

  goldenTest.each([
    'Airbnb through Capital One Travel',
    'Vrbo through Capital One Travel',
    'Capital One Travel airbnb',
    'Airbnb through Citi Travel',
    'Vrbo through Bilt Travel',
    'Airbnb through U.S. Bank Travel Center',
    'Vrbo through Amex Travel',
  ])(
    '#56b %s, a site whose data lists no such booking, is an unknown place, not Airbnb or Vrbo direct',
    (typed) => {
      const r = resolvePlace(catalog, typed, null)
      expect([r.merchantId, r.confidence]).toEqual([null, 'low'])
    },
  )

  goldenTest('#56c Airbnb through Amex Travel stays its own booking', () => {
    expect(
      resolvePlace(catalog, 'Airbnb through Amex Travel', null).merchantId,
    ).toBe('airbnb-amex-travel')
  })

  goldenTest(
    '#56d Airbnb through Chase Travel, nine cards: earns what Chase Travel earns, and says it',
    () => {
      const r = answer('Airbnb through Chase Travel')
      const top = r.ranked.find((x) => x.cardId === r.decision?.cardId)
      expect([r.merchant.merchantId, top?.cardId]).toEqual([
        'chase-travel',
        'chase-freedom-flex',
      ])
      expect(r.assumptions).toContain(
        'Booked through Chase Travel, not with Airbnb, so a card that earns more at Airbnb may earn only its everyday rate here.',
      )
    },
  )
})

describe('#57 a brand booked through a site its own card earns at', () => {
  const DATE = '2026-12-12'
  const answer = (cards: string[], merchant: string) =>
    recommend(
      catalog,
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      purchase(merchant, { date: DATE }),
      resolvePlace(catalog, merchant, null),
      { today: DATE, travelSites: true },
    )

  goldenTest(
    '#57a JetBlue through TrueBlue Travel: JetBlue Plus earns its 6% there, so no line says it may not',
    () => {
      const r = answer(
        ['barclays-jetblue-plus', 'citi-double-cash'],
        'JetBlue through TrueBlue Travel',
      )
      expect(r.decision?.cardId).toBe('barclays-jetblue-plus')
      expect(r.assumptions).toContain(
        'Booked through TrueBlue Travel, not with JetBlue.',
      )
      expect(r.assumptions.join(' ')).not.toMatch(
        /may earn only its everyday rate|bills the ticket itself/,
      )
    },
  )

  goldenTest(
    '#57b Hilton through Chase Travel still says what Hilton cards may lose',
    () => {
      expect(
        answer(['citi-double-cash'], 'Hilton through Chase Travel').assumptions,
      ).toContain(
        'Booked through Chase Travel, not with Hilton, so a card that earns more at Hilton may earn only its everyday rate here.',
      )
    },
  )
})

describe('#58 a kind of booking on a travel site, named mid-sentence', () => {
  goldenTest(
    '#58a hotel through Citi Travel: the credit group names it as the assumption does',
    () => {
      const r = exploreCards(
        catalog,
        {
          merchant: 'hotel through Citi Travel',
          category: null,
          amount: null,
          channel: null,
          date: TODAY,
        },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      )
      const out = formatExploration(r, catalog, false)
      expect(out).toContain('With a credit at hotel through Citi Travel:')
      expect(out).not.toContain('at Hotel through Citi Travel')
    },
  )
})

describe('#59 a place after a brand booked through a travel site', () => {
  goldenTest(
    '#59a Hilton through Chase Travel in Paris keeps the site, and the place',
    () => {
      const r = resolvePlace(
        catalog,
        'Hilton through Chase Travel in Paris',
        null,
      )
      expect([r.merchantId, r.bookedThrough, r.place?.words]).toEqual([
        'chase-travel-hotels',
        { brand: 'Hilton', site: 'Chase Travel' },
        'in Paris',
      ])
    },
  )

  goldenTest.each([
    ['Jack in the Box', 'jack-in-the-box'],
    ['Hilton in Paris', 'hilton'],
  ])('#59b %s is answered as before', (typed, id) => {
    expect(resolvePlace(catalog, typed, null).merchantId).toBe(id)
  })
})

describe('#60 the renewal to-do says when it booked a line direct', () => {
  goldenTest(
    '#60a Amex Platinum beside Freedom Flex: its renewal check names the Chase Travel rate it left out',
    () => {
      const w = WalletSchema.parse({
        cards: [
          { id: 'chase-freedom-flex' },
          { id: 'amex-platinum', anniversary: '11-10' },
        ],
      })
      const r = checklist(catalog, w, TODAY).find(
        (i) => i.kind === 'renewal' && i.cardId === 'amex-platinum',
      )
      expect(r?.text).toContain(
        "Counts flights booked direct, where the 5% Freedom Flex earns through Chase Travel doesn't apply.",
      )
    },
  )
})

describe('#61 a named card that comes out behind still says what it booked direct', () => {
  goldenTest(
    '#61a Amex Platinum alone beside Freedom Flex: the booked-direct line is in the notes',
    () => {
      const r = compareOffers(
        catalog,
        WalletSchema.parse({ cards: [{ id: 'chase-freedom-flex' }] }),
        {
          kind: 'any',
          business: false,
          noAnnualFee: false,
          includeHeld: false,
          only: ['amex-platinum'],
        },
        '2026-12-12',
      )
      expect(r.offers[0]?.plan?.twoYears ?? 0).toBeLessThan(0)
      expect(r.notes).toContain(
        'Where a card adds more with flights booked direct, its figure counts them that way, leaving out the 5% Freedom Flex earns through Chase Travel.',
      )
    },
  )
})

describe("#62 a credit's setup in the issuer's word, the mark included", () => {
  const todo = (cards: string[]) =>
    checklist(
      catalog,
      WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
      TODAY,
    ).map((i) => i.text)

  goldenTest(
    '#62a Sapphire Reserve: Chase says activate, so the to-do says mark them activated',
    () => {
      const texts = todo(['chase-sapphire-reserve'])
      expect(texts).toContain(
        "Activate Chase Sapphire Reserve's Peloton membership, StubHub and viagogo credits with Chase, then mark them activated.",
      )
      expect(texts).toContain(
        'Activate DashPass with Chase Sapphire Reserve for its DoorDash credit, then mark it activated.',
      )
      expect(texts.join(' ')).not.toMatch(/enroll/i)
    },
  )

  goldenTest('#62b United Explorer: opt in, then mark it opted in', () => {
    expect(todo(['chase-united-explorer'])).toContain(
      "Opt in to United Explorer Card's rideshare and taxis credit with Chase each year, then mark it opted in.",
    )
  })

  goldenTest('#62c Amex still says enroll', () => {
    expect(todo(['amex-gold']).join(' ')).toMatch(
      /^Enroll in |, then mark (it|them) enrolled\./,
    )
  })

  goldenTest(
    '#62d an answer at DoorDash: activate DashPass, then mark it activated',
    () => {
      const r = recommend(
        catalog,
        WalletSchema.parse({ cards: [{ id: 'chase-sapphire-reserve' }] }),
        purchase('DoorDash'),
      )
      expect(formatRecommendation(r, purchase('DoorDash'), catalog)).toContain(
        'activate DashPass with the card, then mark it activated in your wallet.',
      )
    },
  )
})

describe("#63 any travel brand that isn't a site, booked through a travel site", () => {
  const resolved = (typed: string) => {
    const r = resolvePlace(catalog, typed, null)
    return [r.merchantId, r.bookedThrough ?? null, r.confidence]
  }

  goldenTest(
    '#63a Expedia through Chase Travel is a Chase Travel booking',
    () => {
      expect(resolved('Expedia through Chase Travel')).toEqual([
        'chase-travel',
        { brand: 'Expedia', site: 'Chase Travel' },
        'high',
      ])
    },
  )

  goldenTest(
    '#63b Booking.com through Citi Travel is an unknown place, answered as a guess',
    () => {
      expect(resolved('Booking.com through Citi Travel')).toEqual([
        null,
        null,
        'low',
      ])
    },
  )

  goldenTest('#63c Airbnb through Expedia is Expedia', () => {
    expect(resolved('Airbnb through Expedia')).toEqual([
      'expedia',
      { brand: 'Airbnb', site: 'Expedia' },
      'high',
    ])
  })
})

describe('#64 USAA Cashback Rewards Plus pays its military base rate at exchanges and commissaries', () => {
  const CARD = 'usaa-cashback-rewards-plus'
  const holder = (spent?: number) =>
    WalletSchema.parse({
      memberships: ['usaa'],
      cards: [
        {
          id: CARD,
          ...(spent === undefined
            ? {}
            : { cap_usage: { 'military-base': { period: '2026', spent } } }),
        },
        { id: 'citi-double-cash' },
      ],
    })
  const rateAt = (wallet: Wallet, merchant: string, amount: number | null) =>
    entry(recommend(catalog, wallet, purchase(merchant, { amount })), CARD)
      .effectiveReturnPct

  goldenTest.each(['Navy Exchange', 'Commissary'])(
    '#64a %s earns 5 percent for a holder',
    (merchant) => {
      expect(rateAt(holder(), merchant, null)).toBeCloseTo(5)
    },
  )

  goldenTest.each(['Navy Exchange', 'Commissary'])(
    '#64b %s earns 1 percent once the 5,000 dollar military base cap is used up',
    (merchant) => {
      expect(rateAt(holder(5000), merchant, null)).toBeCloseTo(1)
    },
  )

  goldenTest(
    '#64c spending recorded at an exchange draws down the cap a commissary purchase uses',
    () => {
      const after = bookPurchase(catalog, withProfile(holder(), 'flat'), {
        cardId: CARD,
        merchant: 'Navy Exchange',
        amount: 4950,
        date: TODAY,
        channel: 'in_store',
      }).wallet
      expect(
        after.cards.find((c) => c.id === CARD)?.cap_usage['military-base'],
      ).toEqual({ period: '2026', spent: 4950 })
      expect(rateAt(after, 'Commissary', 100)).toBeCloseTo(3)
    },
  )
})

describe('#65 USAA live entertainment leaves out tourist attractions', () => {
  const wallet = WalletSchema.parse({
    memberships: ['usaa'],
    cards: [
      { id: 'usaa-eagle-adapt' },
      {
        id: 'usaa-eagle-ascend',
        chosen: {
          period: '2026-10',
          picks: { 'top-category': ['live-entertainment-and-streaming'] },
        },
      },
    ],
  })
  const rateAt = (merchant: string, cardId: string) =>
    entry(
      recommend(
        catalog,
        wallet,
        purchase(merchant),
        resolvePlace(catalog, merchant, null),
      ),
      cardId,
    ).effectiveReturnPct

  goldenTest.each([
    ['concert tickets', 'usaa-eagle-adapt', 3],
    ['amusement park', 'usaa-eagle-adapt', 3],
    ['tourist attraction', 'usaa-eagle-adapt', 1],
    ['concert tickets', 'usaa-eagle-ascend', 2],
    ['tourist attraction', 'usaa-eagle-ascend', 1],
  ])('#65a %s on %s earns %d percent', (merchant, cardId, pct) => {
    expect(rateAt(merchant, cardId)).toBeCloseTo(pct)
  })
})

describe('#66 Sapphire Peloton bonus needs a purchase over $150', () => {
  const wallet = WalletSchema.parse({
    cards: [
      { id: 'chase-sapphire-reserve' },
      { id: 'chase-sapphire-preferred' },
    ],
  })
  const at = (amount: number | null) =>
    recommend(
      catalog,
      wallet,
      purchase('Peloton', { amount }),
      resolvePlace(catalog, 'Peloton', null),
    )

  goldenTest.each([
    ['chase-sapphire-reserve', 10],
    ['chase-sapphire-preferred', 5],
  ])('#66a %s earns %dx on a $200 Peloton bike', (cardId, rate) => {
    const card = entry(at(200), cardId)
    expect(card.matchedRule).toBe('peloton')
    expect(card.rate).toBe(rate)
  })

  goldenTest.each([40, 150])(
    '#66b a $%d Peloton accessory earns no Peloton bonus',
    (amount) => {
      for (const cardId of [
        'chase-sapphire-reserve',
        'chase-sapphire-preferred',
      ]) {
        const card = entry(at(amount), cardId)
        expect(card.matchedRule).not.toBe('peloton')
        expect(card.rate).toBe(1)
      }
    },
  )

  goldenTest(
    '#66c with no amount, it says what a larger purchase earns',
    () => {
      const rec = at(null)
      expect(entry(rec, 'chase-sapphire-reserve').rate).toBe(1)
      expectSome(
        rec.assumptions,
        /\$150\.01 or more, Chase Sapphire Reserve would earn 10x/,
      )
    },
  )
})
