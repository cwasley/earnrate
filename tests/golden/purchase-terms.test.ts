import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { cheatSheet } from '../../src/engine/cheat-sheet.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  membersOnlyLines,
  shownCategoryNote,
} from '../../src/engine/explore.ts'
import { termQuote } from '../../src/engine/gift-cards.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { bookPurchase } from '../../src/engine/record.ts'
import { NONE_EARN } from '../../src/engine/text.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { analyzeStatement } from '../../src/import/analyze.ts'
import {
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const catalog = await loadCatalog()

type Held = string | ({ id: string } & Record<string, unknown>)
const wallet = (cards: Held[]) =>
  WalletSchema.parse({
    cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
  })

const answer = (
  typed: string,
  cards: Held[],
  amount: number | null = 100,
  date = TODAY,
) =>
  recommend(
    catalog,
    wallet(cards),
    { ...purchase(typed, { amount }), date },
    resolvePlace(catalog, typed, null),
    { today: date },
  )

const said = (typed: string, cards: Held[], amount?: number | null) => {
  const a = answer(typed, cards, amount)
  return [
    a.categoryNote ?? '',
    ...a.warnings,
    ...a.notes,
    ...a.ranked.flatMap((r) => r.reasoning),
  ].join('\n')
}

const DOUBLE = 'citi-double-cash'
const ACTIVE = 'wells-fargo-active-cash'
const QUICKSILVER = 'capital-one-quicksilver'
const UNLIMITED = 'chase-freedom-unlimited'
const UNSURE = 'sofi-unlimited-2'
const EXPLORER = 'chase-united-explorer'
const PALLADIUM = 'bilt-palladium'
const GOLD = 'amex-gold'
const SUMMIT = 'bank-of-america-atmos-rewards-summit'
const CARNIVAL = 'barclays-carnival-rewards-mastercard'

describe('a gift card takes no credit for something else', () => {
  test.each([
    ['uber gift card', EXPLORER, 'rideshare'],
    ['lyft gift card', 'chase-united-quest', 'rideshare'],
    ['jsx gift card', EXPLORER, 'jsx'],
    ['stubhub gift card', 'chase-sapphire-reserve', 'stubhub'],
    ['air canada gift card', 'chase-aeroplan', 'air-canada-credit'],
    ['verizon gift card', 'amex-business-platinum', 'wireless'],
  ])('%s with %s', (typed, id, credit) => {
    const held = { id, enrolled: [credit] }
    const store = typed.replace(' gift card', '')
    expect(answer(store, [held], null).ranked[0]?.credit?.id).toBe(credit)
    const gift = answer(typed, [held, ACTIVE], null)
    expect(gift.ranked.map((r) => r.credit)).toEqual([null, null])
    expect(gift.creditLead).toBeNull()
  })

  test('without being opted in, it is not offered either', () => {
    expect(answer('uber', [EXPLORER, DOUBLE], null).ifEnrolled).toHaveLength(1)
    expect(
      answer('uber gift card', [EXPLORER, DOUBLE], null).ifEnrolled,
    ).toEqual([])
  })
})

describe('taxes and a welcome bonus that leaves them out', () => {
  const HELPS = 'It can still make sense when it gets you to a welcome bonus.'
  const behind = { opened: '2026-11-20', spent: 0 }

  test('no bonus is promised on Bilt Palladium', () => {
    expect(said('irs', [PALLADIUM])).toContain('costs more than it earns.')
    expect(said('irs', [PALLADIUM])).not.toContain('welcome bonus')
    expect(said('irs', [UNLIMITED])).toContain(HELPS)
  })

  test('nor does its bonus take the pick, or count the payment', () => {
    const cards = [{ id: PALLADIUM, bonus: behind }, DOUBLE]
    const date = '2026-12-24'
    const taxes = answer('irs', cards, 1000, date)
    expect(taxes.bonus).toBeNull()
    expect(taxes.decision?.cardId).toBe(DOUBLE)
    expect(answer('best buy', cards, 1000, date).bonus?.cardId).toBe(PALLADIUM)
    const paid = (merchant: string) =>
      bookPurchase(
        catalog,
        wallet(cards),
        { merchant, cardId: PALLADIUM, amount: 1000, date, channel: null },
        resolvePlace(catalog, merchant, null),
      ).bonus
    expect(paid('irs')).toBeNull()
    expect(paid('best buy')?.after).toBe(1000)
  })
})

const USAA = [
  'usaa-cashback-rewards-plus',
  'usaa-eagle-adapt',
  'usaa-eagle-ascend',
  'usaa-eagle-ascend-secured',
  'usaa-eagle-navigator',
  'usaa-preferred-cash-rewards',
]

describe('taxes where the bank leaves them out', () => {
  test.each(USAA)("%s's bonus doesn't take the pick", (id) => {
    const cards = [
      {
        id,
        bonus: {
          opened: '2026-11-20',
          spent: 0,
          spend: 3000,
          by: '2027-02-20',
          points: 25000,
        },
      },
      DOUBLE,
    ]
    for (const typed of ['irs', 'property tax']) {
      const taxes = answer(typed, cards, 1000, '2026-12-24')
      expect(taxes.bonus).toBeNull()
      expect(taxes.decision?.cardId).toBe(DOUBLE)
    }
    const store = answer('best buy', cards, 1000, '2026-12-24')
    expect(store.bonus?.cardId).toBe(id)
  })

  test.each(['dmv', 'court fees', 'government services'])(
    'Robinhood earns nothing on %s',
    (typed) => {
      const a = answer(typed, ['robinhood-gold-card', DOUBLE], 100)
      expect(a.decision?.cardId).toBe(DOUBLE)
      expect(a.ranked.at(-1)).toMatchObject({
        cardId: 'robinhood-gold-card',
        earned: 0,
      })
    },
  )

  test('nor is joining suggested for a card that earns nothing', () => {
    const place = resolvePlace(catalog, 'irs', null)
    const all = exploreCards(
      catalog,
      { ...purchase('irs', { amount: 1000 }), category: null, payment: null },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      place,
    )
    const lines = membersOnlyLines(catalog, all.membersOnly).join(' ')
    expect(all.membersOnly.map((e) => e.cardId)).toContain(
      'robinhood-gold-card',
    )
    expect(lines).not.toMatch(/Robinhood|USAA| 0%/)
  })

  test.each([
    'estimated taxes',
    'state taxes',
    'real estate taxes',
    'state income tax',
    'federal income tax',
    'income taxes',
    'quarterly taxes',
    'back taxes',
    'property tax bill',
    'city tax',
  ])('%s are taxes', (typed) => {
    const a = answer(typed, ['robinhood-gold-card', DOUBLE], 1000)
    expect(a.decision?.cardId).toBe(DOUBLE)
  })

  test('Double Cash takes the IRS from Robinhood', () => {
    const a = answer('irs', ['robinhood-gold-card', DOUBLE], 1000)
    expect(a.decision?.cardId).toBe(DOUBLE)
    expect(a.taxNet?.headline).toBe('Nets about $2.50 after the IRS fee')
  })

  const TAX_OFFICES =
    'Tax offices may charge a fee to pay by card, and it can be more than the card earns.'

  test.each([
    'state income tax',
    'State taxes',
    'property tax',
    'real estate taxes',
    'city tax',
    'county taxes',
    'local taxes',
    'pay my local taxes',
    'local income tax',
    'income tax in new york city',
    'taxes in washington state',
    'franchise tax board',
    'California Franchise Tax Board',
    'ftb.ca.gov',
    'department of revenue',
    'colorado department of revenue',
    'PA Department of Revenue',
    'virginia department of taxation',
    'new york state department of taxation and finance',
    'taxes 2025',
    '2025 taxes',
  ])('%s gives the rate and a fee warning, never a net figure', (typed) => {
    for (const [card, pct] of [
      [DOUBLE, 2],
      ['chase-sapphire-preferred', 1],
      ['chase-ink-business-unlimited', 1.5],
    ] as const)
      for (const amount of [null, 100, 1000]) {
        const a = answer(typed, [card], amount)
        expect(a.decision).toMatchObject({
          cardId: card,
          effectiveReturnPct: pct,
        })
        expect(a.taxNet).toBeNull()
        expect(a.categoryNote).toBeNull()
        expect(a.warnings).toEqual([TAX_OFFICES])
        expect(a.assumptions.join(' ')).not.toMatch(/IRS|federal|1\.75|2\.89/)
      }
    const all = exploreCards(
      catalog,
      { ...purchase(typed, { amount: 1000 }), category: null, payment: null },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      resolvePlace(catalog, typed, null),
    )
    expect(all.taxNet).toBeNull()
    expect(shownCategoryNote(catalog, all, all.ranked)).toBeNull()
    expect(all.warnings).toEqual([TAX_OFFICES])
    expect(all.assumptions.join(' ')).not.toMatch(/IRS|federal/)
  })

  test("a state's tax no card earns on has no pick, as at the DMV", () => {
    for (const typed of ['state income tax', 'California DMV']) {
      const a = answer(typed, ['robinhood-gold-card'], 1000)
      expect(a.decision).toBeNull()
      expect(a.noneSpendable).toBe(NONE_EARN)
      expect(a.warnings).toHaveLength(1)
    }
    expect(answer('irs', ['robinhood-gold-card'], 1000).taxNet?.headline).toBe(
      'Costs about $17.50 after the IRS fee',
    )
  })

  test.each([
    ['Franchise Tax Board', false],
    ['dmv', false],
    ['California estimated taxes', false],
    ['IRS Form 1040', true],
    ['my quarterly estimated tax payment', true],
    ['federal tax in new york', true],
    ['irs payment in texas', true],
  ])('%s said to be a tax has the IRS fee: %s', (typed, federal) => {
    const a = recommend(
      catalog,
      WalletSchema.parse({ cards: [{ id: DOUBLE }] }),
      purchase(typed, { amount: 1000 }),
      withCallerCategory(
        resolvePlace(catalog, typed, null),
        'government.taxes',
        catalog,
      ),
    )
    expect(a.taxNet?.headline ?? null).toBe(
      federal ? 'Nets about $2.50 after the IRS fee' : null,
    )
    expect(a.warnings.includes(TAX_OFFICES)).toBe(!federal)
  })

  test.each([
    'irs',
    'taxes',
    'federal taxes',
    'income tax',
    'estimated tax',
    'irs.gov',
    'www.irs.gov',
    'www.irs.gov/payments',
    'irs taxes',
    'pay irs taxes',
    'irs estimated taxes',
  ])('%s says the IRS fee', (typed) => {
    expect(answer(typed, [DOUBLE], 1000).taxNet?.headline).toBe(
      'Nets about $2.50 after the IRS fee',
    )
  })

  test.each([
    'robinhood-gold-card',
    'usaa-cashback-rewards-plus',
    'usaa-eagle-adapt',
    'usaa-eagle-ascend',
    'usaa-eagle-ascend-secured',
    'usaa-eagle-navigator',
    'usaa-preferred-cash-rewards',
  ])('%s earns nothing', (id) => {
    for (const typed of ['irs', 'property tax', 'property taxes'])
      expect(answer(typed, [id]).ranked[0]).toMatchObject({
        matchedRule: 'taxes',
        earned: 0,
      })
    expect(said('irs', [id])).not.toContain('welcome bonus')
  })
})

describe('gift cards where the bank leaves them out', () => {
  const book = (typed: string, id: string) =>
    bookPurchase(
      catalog,
      wallet([{ id }]),
      { merchant: typed, cardId: id, amount: 500, date: TODAY, channel: null },
      resolvePlace(catalog, typed, null),
    ).milestones.map((m) => m.after)

  test.each(['amex-delta-skymiles-gold', 'amex-delta-skymiles-reserve'])(
    'they add nothing to the yearly spend on %s',
    (id) => {
      expect(book('best buy gift card', id)).toEqual([])
      expect(book('best buy', id)).toEqual([500])
    },
  )

  test('they still count on a card whose bank says nothing of them', () => {
    expect(book('best buy gift card', 'chase-united-explorer')).toEqual([
      500, 500,
    ])
  })

  test.each([
    ['amex-marriott-bonvoy-bevy', 'free-night-15k', 14_900],
    ['amex-marriott-bonvoy-brilliant', 'earned-choice-60k', 59_900],
  ])('nor does one reach the reward on %s', (id, milestone, spent) => {
    const held = {
      id,
      milestone_usage: { [milestone]: { period: '2026', spent } },
    }
    const reached = (typed: string) =>
      answer(typed, [held], 200, '2026-12-24').ranked[0]?.milestoneBonus
    expect(reached('best buy')).not.toBeNull()
    expect(reached('best buy gift card')).toBeNull()
  })

  test.each([
    'usaa-cashback-rewards-plus',
    'usaa-eagle-adapt',
    'usaa-eagle-ascend',
    'usaa-eagle-ascend-secured',
    'usaa-eagle-navigator',
    'usaa-preferred-cash-rewards',
    'navy-federal-cash-rewards',
    'navy-federal-cash-rewards-plus',
    'navy-federal-more-rewards-amex',
  ])('they earn nothing on %s', (id) => {
    const a = answer('target gift card', [id, QUICKSILVER])
    expect(a.decision?.cardId).toBe(QUICKSILVER)
    expect(a.ranked.at(-1)).toMatchObject({ cardId: id, earned: 0 })
    expect(answer('target', [id]).ranked[0]?.earned).toBeGreaterThan(0)
  })

  const line = (cardId: string, description: string) => ({
    cardId,
    line: {
      date: '2026-11-02',
      amount: 100,
      description,
      category: null,
      issuerCategory: null,
    },
  })
  const statement = (id: string, description: string) =>
    analyzeStatement(
      catalog,
      wallet([id]),
      [line(id, description)],
      '2026-11-30',
    )

  test("a statement's earned total leaves them out", () => {
    expect(statement(GOLD, 'WHOLE FOODS').earned).toBe(4)
    const gift = statement(GOLD, 'WHOLE FOODS GIFT CARD')
    expect([gift.spend, gift.earned, gift.best]).toEqual([100, 0, 0])
    expect(gift.bookings).toEqual([])
    expect(statement(ACTIVE, 'WHOLE FOODS GIFT CARD').earned).toBe(2)
  })

  test('and so do its yearly spend totals', () => {
    const id = 'amex-delta-skymiles-gold'
    expect(statement(id, 'BEST BUY').milestones).toHaveLength(1)
    expect(statement(id, 'BEST BUY GIFT CARD').milestones).toEqual([])
  })
})

describe('sending money, betting, money orders and crypto', () => {
  const NOTE =
    'Many cards pay nothing on this, and some treat it as a cash advance with a fee. Check with your bank first.'

  test.each([
    'venmo',
    'Venmo',
    'venmo.com',
    'cash app',
    'zelle',
    'venmo to my landlord',
    'coinbase',
    'money order',
    'casino',
    'lottery',
    'lottery tickets',
    'florida lottery',
    'TX Lottery',
    'new york lotto',
    'NC Education Lottery',
    'Hoosier Lottery',
    "Washington's Lottery",
    'D.C. Lottery',
    'floridalottery.com',
    'draftkings',
    'fanduel',
    'fanatics sportsbook',
    'apple cash',
    'applecash',
    'Apple Pay Cash',
    'hard rock casino',
    'Live! Casino',
    'hollywood casino at greektown',
    'cashapp',
    'cash.app',
    'cashapp to mom',
    'draft kings',
    'fan duel',
    'fan duel sportsbook',
    'bet mgm',
    'bet 365',
    'espnbet',
    'bet rivers',
    'casinos',
    'casinos in las vegas',
    'online casino',
    'online gambling',
    'sports bet',
    'scratch off',
    'scratchers',
    'power ball',
    'coin base',
    'casino chips at the hotel',
    'sportsbook at the hotel',
    'casino in the hotel',
    'sports betting at a restaurant',
  ])(
    '%s earns nothing on Freedom Unlimited, and the pick is a guess',
    (typed) => {
      const a = answer(typed, [UNLIMITED, UNSURE])
      expect(a.decision).toMatchObject({
        cardId: UNSURE,
        effectiveReturnPct: 2,
        confidence: 'low',
      })
      expect(a.ranked.at(-1)).toMatchObject({
        cardId: UNLIMITED,
        effectiveReturnPct: 0,
        earned: 0,
      })
      expect(a.warnings).toEqual([NOTE])
    },
  )

  const SAID = {
    'sending-money': 'venmo',
    betting: 'draftkings',
    lottery: 'lottery tickets',
    'money-orders': 'money order',
    crypto: 'coinbase',
  }
  const BOFA = ['sending-money', 'betting', 'money-orders', 'crypto']
  const NOT_MONEY_OR_CRYPTO = ['betting', 'lottery', 'money-orders']
  const SYNCHRONY = ['sending-money', ...NOT_MONEY_OR_CRYPTO]

  test.each([
    ['bank-of-america-customized-cash-rewards', BOFA],
    ['bank-of-america-unlimited-cash-rewards', BOFA],
    ['bank-of-america-travel-rewards', BOFA],
    ['bank-of-america-premium-rewards', BOFA],
    ['bank-of-america-atmos-rewards-ascent', BOFA],
    ['pnc-cash-rewards-visa', [...NOT_MONEY_OR_CRYPTO, 'crypto']],
    ['paypal-cashback-mastercard', SYNCHRONY],
    ['sams-club-mastercard', SYNCHRONY],
    ['tjx-rewards-platinum-mastercard', SYNCHRONY],
    ['verizon-visa-card', [...SYNCHRONY, 'crypto']],
    ['venmo-credit-card', [...NOT_MONEY_OR_CRYPTO, 'crypto']],
    ['discover-it-cash-back', [...SYNCHRONY, 'crypto']],
    ['capital-one-kohls-rewards-visa', SYNCHRONY],
    ['capital-one-venture', NOT_MONEY_OR_CRYPTO],
    ['capital-one-quicksilver', NOT_MONEY_OR_CRYPTO],
    ['capital-one-rei-co-op-mastercard', NOT_MONEY_OR_CRYPTO],
    ['citi-costco-anywhere-visa', NOT_MONEY_OR_CRYPTO],
    ['citi-aadvantage-mileup', NOT_MONEY_OR_CRYPTO],
    ['amex-gold', BOFA],
    ['amex-marriott-bonvoy-brilliant', BOFA],
    [
      'amex-marriott-bonvoy-business',
      ['sending-money', 'betting', 'money-orders'],
    ],
    ['amex-business-platinum', ['sending-money']],
    ['bank-of-america-atmos-rewards-business', []],
    ['capital-one-spark-cash', []],
    ['citi-my-best-buy-visa', []],
    [UNSURE, []],
  ])('%s earns nothing on just what its terms name', (id, kinds) => {
    const nothing = Object.entries(SAID)
      .filter(([, typed]) => answer(typed, [id]).ranked[0]?.rate === 0)
      .map(([kind]) => kind)
    expect(nothing.sort()).toEqual([...kinds].sort())
  })

  test('money sent through PayPal itself earns 3% on PayPal Cashback', () => {
    const asked = (typed: string, ids: string[]) =>
      recommend(
        catalog,
        wallet(ids),
        { ...purchase(typed, { amount: 100 }), date: TODAY, payment: 'paypal' },
        resolvePlace(catalog, typed, null),
        { today: TODAY },
      )
    const paid = (typed: string, id = 'paypal-cashback-mastercard') =>
      asked(typed, [id]).ranked[0]
    const both = ['citi-double-cash', 'paypal-cashback-mastercard']
    expect(asked('send money', both).decision).toMatchObject({
      cardId: 'paypal-cashback-mastercard',
      effectiveReturnPct: 3,
    })
    expect(asked('zelle', both).decision).toBeNull()
    const sent = paid('send money')
    expect(sent).toMatchObject({ rate: 3, effectiveReturnPct: 3 })
    expect(sent?.nothingOn).toBeUndefined()
    const place = resolvePlace(catalog, 'send money', null)
    const quoted = (rule: string | null) =>
      termQuote(catalog, place, 'paypal-cashback-mastercard', rule)
    expect(quoted(sent?.matchedRule ?? null)).toBeNull()
    expect(quoted(null)?.quote).toContain('cash advances')
    for (const typed of [
      'send money to a friend',
      'send money to mom',
      'send money to mom via paypal',
    ])
      expect(paid(typed)?.rate, typed).toBe(3)
    for (const typed of [
      'send money to mom via zelle',
      'send money to western union',
      'Sending money to mom with CashApp',
      'send money to coinbase',
      'send money to mom by wire transfer',
    ])
      expect(paid(typed)?.rate, typed).toBe(0)
    for (const typed of [
      'zelle',
      'venmo',
      'cash app',
      'apple cash',
      'western union',
      'wire transfer',
      'draftkings',
      'lottery tickets',
      'money order',
    ])
      expect(paid(typed)?.rate, typed).toBe(0)
    expect(paid('send money', UNLIMITED)?.rate).toBe(0)
  })

  test('with no way of paying given, its 3% through PayPal is still said', () => {
    const ids = ['paypal-cashback-mastercard']
    for (const typed of ['send money', 'send money to mom']) {
      const a = answer(typed, ids)
      expect(a.decision, typed).toBeNull()
      expect(a.assumptions, typed).toContain(
        "Sent through PayPal, PayPal Cashback Mastercard would earn 3% cash back here, instead of the 0% cash back it's ranked at. Say how you're paying to count it.",
      )
    }
    for (const typed of ['zelle', 'venmo', 'send money to mom via zelle'])
      expect(answer(typed, ids).assumptions.join(' '), typed).not.toContain(
        '3%',
      )
  })

  test("a rate the card's terms state for sending money isn't a guess", () => {
    const asked = (ids: string[]) =>
      recommend(
        catalog,
        wallet(ids),
        {
          ...purchase('send money', { amount: 100 }),
          date: TODAY,
          payment: 'paypal',
        },
        resolvePlace(catalog, 'send money', null),
        { today: TODAY },
      )
    const stated = asked(['paypal-cashback-mastercard', UNSURE])
    expect(stated.decision).toMatchObject({
      cardId: 'paypal-cashback-mastercard',
      confidence: 'high',
    })
    expect(stated.warnings).not.toContain(NOTE)
    expect(
      formatRecommendation(
        stated,
        purchase('send money', { amount: 100 }),
        catalog,
      ),
    ).toContain('about $3.00. This is a sure answer.')
    const unstated = asked([UNSURE])
    expect(unstated.decision?.confidence).toBe('low')
    expect(unstated.warnings).toContain(NOTE)
  })

  test("money sent through Venmo earns 1% on Venmo's own card", () => {
    expect(
      answer('venmo', ['venmo-credit-card', 'paypal-cashback-mastercard'])
        .decision,
    ).toMatchObject({ cardId: 'venmo-credit-card', effectiveReturnPct: 1 })
  })

  test.each(['apple', 'Apple Store', 'Apple Card', 'apple pay', 'apple.com'])(
    '%s is still the Apple Store',
    (typed) => {
      const place = resolvePlace(catalog, typed, null)
      expect(place.merchantId).toBe('apple-store')
      expect(place.cashLike).toBeUndefined()
    },
  )

  test.each([
    ['apple cash to mom', 'Apple Cash'],
    ['Apple Cash payment to my landlord', 'Apple Cash'],
    ['walmart money transfer to mom', 'Money transfer'],
    ['venmo to mom', 'Venmo'],
    ['zelle to mom', 'Zelle'],
    ['cash app to mom', 'Cash App'],
    ['apple cash for rent', 'Apple Cash'],
    ['apple pay to mom', 'Apple Cash'],
    ['Apple Pay to my landlord', 'Apple Cash'],
    ['paypal to mom', 'PayPal'],
    ['PayPal to a friend', 'PayPal'],
  ])('%s is sending money', (typed, name) => {
    const a = answer(typed, [ACTIVE, UNSURE])
    expect(a.merchant).toMatchObject({
      resolvedName: name,
      cashLike: { kind: 'sending-money' },
    })
    expect(a.ranked.find((r) => r.cardId === ACTIVE)?.earned).toBe(0)
  })

  test.each([
    ['apple pay at target', 'apple-store'],
    ['apple cash card', 'apple-store'],
    ['apple cash at target', 'apple-store'],
    ['apple pay to target', 'target'],
    ['apple pay to the whole foods', 'whole-foods'],
    ['paypal to target', 'target'],
  ])('%s is still the store', (typed, id) => {
    const place = resolvePlace(catalog, typed, null)
    expect(place.merchantId).toBe(id)
    expect(place.cashLike).toBeUndefined()
  })

  test('money typed as sent through PayPal earns 3% on PayPal Cashback, with its conditions', () => {
    const PAYPAL = 'paypal-cashback-mastercard'
    const a = answer('paypal to mom', [DOUBLE, ACTIVE, PAYPAL])
    expect(a.decision).toMatchObject({ cardId: PAYPAL, confidence: 'high' })
    expect(a.ranked.map((r) => [r.cardId, r.rate])).toEqual([
      [PAYPAL, 3],
      [DOUBLE, 0],
      [ACTIVE, 0],
    ])
    expect(a.ranked[0]?.reasoning.join(' ')).toContain(
      'Authorized users earn 1.5% on everything.',
    )
    expect(answer('apple pay to mom', [PAYPAL]).ranked[0]?.rate).toBe(0)
  })

  test.each([
    ['paypal to coinbase', 'crypto'],
    ['paypal to draftkings', 'betting'],
    ['paypal to venmo', 'sending-money'],
  ])('%s is what it pays for', (typed, kind) => {
    const a = answer(typed, ['paypal-cashback-mastercard'])
    expect(a.merchant.cashLike?.kind).toBe(kind)
    expect(a.ranked[0]?.rate).toBeLessThan(3)
  })

  test.each(['paypal', 'paypal to pay a bill', 'apple pay to go'])(
    '%s names nobody to send money to',
    (typed) => {
      expect(resolvePlace(catalog, typed, null).cashLike).toBeUndefined()
    },
  )

  test.each([
    'hard rock cafe',
    'hard rock hotel',
    'caesars palace',
    'wynn',
    'casino hotel',
    'casino hotel stay',
    'casino restaurant',
    'casinos hotel',
    'dinner at the casino',
    'casino for dinner',
    'casinos for a hotel stay',
    'casino in las vegas for dinner',
    'casino for parking',
    'mgm grand',
    'hard rock casino hotel',
  ])('%s is not a bet', (typed) => {
    expect(resolvePlace(catalog, typed, null).cashLike).toBeUndefined()
  })

  test('no fallback is named that earns nothing on it', () => {
    const declined = (typed: string, ids: string[]) =>
      answer(typed, ids).warnings.filter((w) => w.startsWith('Not every'))
    const csp = 'chase-sapphire-preferred'
    expect(answer('lottery ticket', [GOLD, csp]).decision?.cardId).toBe(GOLD)
    expect(declined('lottery ticket', [GOLD, csp])).toEqual([])
    expect(declined('restaurants', [GOLD, csp])).toEqual([
      "Not every business takes American Express. If it's declined, Chase Sapphire Preferred is your best card on another network.",
    ])
  })

  test('the row says why', () => {
    const why = (typed: string, id: string) =>
      answer(typed, [id]).ranked[0]?.reasoning[0]
    expect(why('draftkings', UNLIMITED)).toBe(
      'Betting earns nothing: Chase leaves it out.',
    )
    expect(why('venmo', GOLD)).toBe(
      'Sending money earns nothing: American Express leaves it out.',
    )
    expect(why('money order', DOUBLE)).toBe(
      'Money orders earn nothing: Citi leaves them out.',
    )
  })

  test('the usual-categories line is left out only when no card earns on a purchase like cash', () => {
    const usual = (typed: string, cards: Held[]) =>
      answer(typed, cards).assumptions.filter((a) => a.startsWith('Assumes'))
    expect(usual('draftkings', [DOUBLE, GOLD])).toEqual([])
    expect(usual('venmo', [DOUBLE, GOLD])).toEqual([])
    expect(usual('draftkings', [DOUBLE, UNSURE])).toEqual([
      'Assumes DraftKings falls outside the usual bonus categories.',
    ])
    expect(usual('michaels', ['capital-one-platinum'])).toContain(
      'Assumes Michaels falls outside the usual bonus categories.',
    )
  })

  test('with nothing but 0% there is no pick', () => {
    const a = answer('venmo', [UNLIMITED, GOLD, ACTIVE])
    expect(a.decision).toBeNull()
    expect(a.noneSpendable).toBe('None of your cards earn on this.')
    expect(a.notes).toEqual([])
  })

  test('nor beside a card whose rewards are spendable only at its brand', () => {
    const a = answer('draftkings', [CARNIVAL, DOUBLE])
    expect(a.decision).toBeNull()
    expect(a.noneSpendable).toBe('None of your cards earn on this.')
  })

  test("a card whose bank's words don't name it keeps its rate", () => {
    expect(answer('draftkings', ['amex-business-gold']).decision).toMatchObject(
      {
        effectiveReturnPct: 1,
        confidence: 'low',
      },
    )
  })

  test.each(['draftkings', 'casino', 'coinbase'])(
    "%s earns nothing on Bank of America's Summit card",
    (typed) => {
      expect(answer(typed, [SUMMIT, UNLIMITED]).decision).toBeNull()
    },
  )

  test('a card whose terms name only lottery tickets leaves out only those', () => {
    expect(answer('lottery tickets', [CARNIVAL]).ranked[0]?.reasoning[0]).toBe(
      'Lottery tickets earn nothing: Barclays leaves them out.',
    )
    const bet = answer('draftkings', [CARNIVAL]).ranked[0]
    expect(bet?.rate).toBe(1)
    expect(bet?.nothingOn).toBeUndefined()
    expect(answer('draftkings', ['barclays-jetblue-plus']).decision).toBeNull()
    // Bank of America's leave out only those bought abroad.
    expect(answer('lottery', [SUMMIT]).ranked[0]?.earned).toBeGreaterThan(0)
  })

  test.each([
    ['espn bet', 'betting', 'ESPN Bet'],
    ['espn bet app', 'betting', 'ESPN Bet'],
    ['usps money order', 'money-orders', 'Money order'],
    ['money order at usps', 'money-orders', 'Money order'],
    ['walmart money order', 'money-orders', 'Money order'],
    ['7-eleven lottery tickets', 'lottery', 'Lottery'],
    ['walmart moneygram', 'sending-money', 'MoneyGram'],
  ])('%s is read before the store', (typed, kind, name) => {
    expect(resolvePlace(catalog, typed, null)).toMatchObject({
      merchantId: null,
      resolvedName: name,
      category: 'other',
      channel: null,
      confidence: 'low',
      cashLike: { kind },
    })
  })

  test('so it earns no rate of the store', () => {
    expect(
      answer('espn bet', ['amex-blue-cash-preferred']).ranked[0],
    ).toMatchObject({ rate: 0 })
    expect(
      answer('usps money order', ['chase-ink-business-preferred']).decision,
    ).toBeNull()
  })

  test('every card is ranked the same way', () => {
    const ranked = exploreCards(
      catalog,
      {
        merchant: 'venmo',
        category: null,
        amount: 100,
        channel: null,
        date: TODAY,
      },
      {
        valuations: {},
        memberships: [],
        filters: ALL_PERSONAL_CARDS,
        today: TODAY,
      },
    )
    expect(ranked.warnings).toEqual([NOTE])
    const row = ranked.ranked.find((r) => r.cardId === UNLIMITED)
    expect(row?.effectiveReturnPct).toBe(0)
    expect(row?.evidence?.quote).toContain('person-to-person money transfers')
  })

  test.each([
    'casino royale steakhouse',
    'venmo card',
    'bet on it boutique',
    'money mart',
    'aria resort & casino',
    'espn',
    'espn bet shop tee',
    'usps',
    'target',
    'caesars palace casino',
  ])('%s is something else', (typed) => {
    expect(resolvePlace(catalog, typed, null).cashLike).toBeUndefined()
  })
})

describe('a rate for paying another way', () => {
  const paying = (typed: string) =>
    exploreCards(
      catalog,
      {
        merchant: typed,
        category: null,
        amount: 100,
        channel: null,
        date: TODAY,
      },
      {
        valuations: {},
        memberships: [],
        filters: ALL_PERSONAL_CARDS,
        today: TODAY,
      },
      resolvePlace(catalog, typed, null),
    )

  test.each(['coinbase', 'crypto', 'venmo', 'draftkings', 'lottery', 'zelle'])(
    '%s never names one',
    (typed) => {
      const a = paying(typed)
      expect(a.ifPaying).toEqual([])
      expect(a.assumptions.join(' ')).not.toContain('PayPal Cashback')
    },
  )

  test('a store still does', () => {
    expect(paying('ebay').ifPaying.map((p) => p.cardId)).toContain(
      'paypal-cashback-mastercard',
    )
  })
})

describe('a phone company that takes money off for paying another way', () => {
  test.each([
    [
      'verizon',
      'Verizon takes up to $10 a line off eligible plans each month for Auto Pay from a bank account or its own Visa. Another card can lose you more than it earns.',
    ],
    [
      'verizon bill',
      'Verizon takes up to $10 a line off eligible plans each month for Auto Pay from a bank account or its own Visa. Another card can lose you more than it earns.',
    ],
    [
      't-mobile',
      'T-Mobile takes money off each line on eligible plans each month for AutoPay from a bank account, a debit card or its own Visa. Another card can lose you more than it earns.',
    ],
    [
      'at&t',
      'AT&T takes up to $10 a line off eligible plans each month for AutoPay from a bank account, a debit card or its own card. Another card can lose you more than it earns.',
    ],
  ])('%s', (typed, line) => {
    const a = answer(typed, [ACTIVE, UNLIMITED])
    expect(a.decision).toMatchObject({
      cardId: ACTIVE,
      effectiveReturnPct: 2,
      confidence: 'medium',
    })
    expect(a.warnings).toContain(line)
    expect(a.protections).not.toEqual([])
  })

  test("Verizon's own Visa gets the discount, so the line isn't said", () => {
    const a = answer('verizon', ['verizon-visa-card'])
    expect(a.decision?.confidence).toBe('high')
    expect(a.warnings).toEqual([])
  })

  test('a carrier with no such discount on file, or its store, is as before', () => {
    expect(answer('mint mobile', [ACTIVE]).decision?.confidence).toBe('high')
    expect(answer('verizon store', [ACTIVE]).warnings).toEqual([])
    expect(said('t-mobile gift card', [ACTIVE])).not.toContain('AutoPay')
    expect(said('at&t internet', [ACTIVE])).not.toContain('AutoPay')
  })
})

describe('no pick where none of the cards earns anything', () => {
  const NONE = 'None of your cards earn on this.'
  const ROBINHOOD = 'robinhood-gold-card'
  const EAGLE = 'usaa-eagle-ascend'
  const CALTECH = 'caltech-efcu-platinum-mastercard'
  const SECURED = 'credit-one-secured'
  const REI = 'capital-one-rei-co-op-mastercard'
  const text = (typed: string, cards: Held[], amount: number | null = 100) =>
    formatRecommendation(
      answer(typed, cards, amount),
      purchase(typed, { amount }),
      catalog,
    )

  test.each([
    ['gift cards', [GOLD]],
    ['target gift card', [GOLD, EAGLE]],
    ['draftkings', [UNLIMITED, DOUBLE]],
    ['venmo', [UNLIMITED, GOLD]],
    ['california dmv', [ROBINHOOD]],
    ['starbucks', [CALTECH, SECURED]],
  ])('%s: one plain sentence, then every card', (typed, cards) => {
    for (const amount of [100, null]) {
      const a = answer(typed, cards, amount)
      expect(a.decision).toBeNull()
      expect(a.noneSpendable).toBe(NONE)
      expect(a.ranked).toHaveLength(cards.length)
      const said = text(typed, cards, amount)
      expect(said).toContain(NONE)
      expect(said).not.toMatch(/Use |nothing back|also earns 0%|the pick/)
      for (const w of a.warnings) expect(said).toContain(w)
    }
  })

  test("where the cards' terms leave gift cards out, no kind of place would change it", () => {
    for (const zeroPick of [false, true]) {
      const a = recommend(
        catalog,
        wallet([GOLD]),
        purchase('gift cards', { amount: 100 }),
        resolvePlace(catalog, 'gift cards', null),
        { today: TODAY, zeroPick },
      )
      expect(a.noneSpendable).toBe(NONE)
      expect(a.warnings.join()).not.toMatch(/everyday rates|kind of place/)
    }
    expect(answer('gift cards', [GOLD, DOUBLE]).warnings.join()).toContain(
      "each card's everyday rates",
    )
  })

  test('a card that earns 1% beside one that earns nothing is the pick', () => {
    const a = answer('draftkings', [UNLIMITED, 'amex-business-gold'])
    expect(a.decision).toMatchObject({
      cardId: 'amex-business-gold',
      effectiveReturnPct: 1,
    })
    expect(a.noneSpendable).toBeUndefined()
  })

  test('where a foreign fee makes one card cost less, that card is still named', () => {
    const abroad = (typed: string, cards: string[]) =>
      recommend(
        catalog,
        wallet(cards),
        { ...purchase(typed, { amount: 100 }), country: 'FR' },
        resolvePlace(catalog, typed, null),
        { today: TODAY },
      )
    expect(abroad('restaurants', [ACTIVE]).decision?.effectiveReturnPct).toBe(
      -1,
    )
    const two = abroad('government services', [ROBINHOOD, SECURED])
    expect(two.ranked.map((r) => [r.cardId, r.effectiveReturnPct])).toEqual([
      [SECURED, 0],
      [ROBINHOOD, -3],
    ])
    expect(two.decision?.cardId).toBe(SECURED)
  })

  test('a card whose rewards are spendable only at its brand still earns', () => {
    const a = answer('target gift card', [GOLD, REI])
    expect(a.decision?.cardId).toBe(REI)
    expect(a.noneSpendable).toBeUndefined()
    expect(a.ranked[0]?.brandOnly?.short).toBe('1.5% · REI only')
    expect(text('target gift card', [GOLD, REI])).toContain(
      'Use REI Co-op Mastercard: 1.5% · REI only.',
    )
  })

  test('nor does a foreign fee that takes back all a card earns make it nothing', () => {
    const at = { ...purchase('restaurants', { amount: 100 }), country: 'FR' }
    const a = recommend(
      catalog,
      wallet([UNLIMITED]),
      at,
      resolvePlace(catalog, 'restaurants', null),
      { today: TODAY },
    )
    expect(a.decision).toMatchObject({
      cardId: UNLIMITED,
      effectiveReturnPct: 0,
    })
    expect(a.noneSpendable).toBeUndefined()
    const row = cheatSheet(catalog, wallet([ROBINHOOD]), TODAY).rows.find(
      (r) => r.label === 'Abroad',
    )
    expect(row).toMatchObject({ cardId: ROBINHOOD, effectiveReturnPct: 0 })
    expect(row?.note).toContain('With its 3% fee, this one about breaks even')
  })

  test('a tax payment still says what the card costs after the fee', () => {
    expect(text('taxes', [EAGLE])).toContain('costs about $2.50 after the IRS')
  })

  test("a store earnrate doesn't know keeps its answer", () => {
    const a = answer('Zorbly Quux', [CALTECH])
    expect(a.merchant.source).toBe('none')
    expect(a.decision?.cardId).toBe(CALTECH)
    expect(a.noneSpendable).toBeUndefined()
  })

  test('a card whose open welcome bonus counts the purchase stays the pick', () => {
    const bonus = { opened: TODAY, spend: 500, by: '2027-03-01', dollars: 100 }
    const a = answer('starbucks', [CALTECH, { id: SECURED, bonus }])
    expect(a.decision?.cardId).toBe(SECURED)
  })
})
