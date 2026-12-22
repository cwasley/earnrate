import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { shortReason } from '../../src/engine/short-reason.ts'
import type { Channel } from '../../src/engine/types.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()
const plain = await loadCatalog()
delete plain.perks?.purchase_words

const answer = (
  typed: string,
  cards: string[],
  {
    channel = null,
    ...wallet
  }: { channel?: Channel | null; memberships?: string[] } = {},
) =>
  recommend(
    catalog,
    WalletSchema.parse({ cards: cards.map((id) => ({ id })), ...wallet }),
    purchase(typed, { amount: 100, channel }),
    resolvePlace(catalog, typed, channel),
    { today: TODAY },
  )

const pick = (typed: string, cards: string[], options = {}) => {
  const { decision } = answer(typed, cards, options)
  return (
    decision && [
      decision.cardId,
      decision.effectiveReturnPct,
      decision.confidence,
    ]
  )
}

const CIRCLE = 'td-bank-target-circle-card'
const DOUBLE = 'citi-double-cash'
const GOLD = 'amex-gold'
const PREFERRED = 'amex-blue-cash-preferred'
const COSTCO = 'citi-costco-anywhere-visa'
const PRIME = { memberships: ['amazon-prime'] }

describe('words that change nothing leave the answer as it was', () => {
  goldenTest.each([
    'whole foods santa monica',
    'target brooklyn',
    'costco in san diego',
    'walmart supercenter dallas tx',
    'cvs times square',
    'walgreens on broadway',
    'mcdonalds drive thru',
    'starbucks reserve',
    'walmart grocery pickup',
    'whole foods delivery',
    'costco same day delivery',
    'target drive up',
    'amazon returns',
    'amazon subscribe and save',
    'target optical',
    'costco optical',
    'cvs minute clinic',
    'walgreens photo',
    'costco tires',
    'walmart auto center',
    'costco food court',
    'ikea restaurant',
    'nordstrom cafe',
    'nike outlet',
    'delta business class',
    'delta sky club',
    'delta baggage fee',
    'united club',
    'southwest tickets',
    'southwest early bird',
    'verizon business',
    'marriott restaurant',
    'marriott parking',
    'hilton spa',
    'disney world hotel',
    'hulu live tv',
    'netflix on roku',
    'spotify family plan',
    'spotify through paypal',
    'uber ride',
    'lyft ride',
    'doordash chipotle',
    'instacart costco',
    'uber eats mcdonalds',
    'chipotle catering',
    'whole foods hot bar',
    'costco membership',
    'planet fitness membership',
    'target and walmart',
    'walmart money order',
    'home depot tool rental',
    'home depot garden center',
    'best buy geek squad',
    'petsmart grooming',
    'kroger wine',
    'walmart bakery',
    'target for groceries',
    'target groceries',
    'walmart clothes',
    'costco groceries',
    'amazon grocery',
    'jack in the box',
    'at home',
    'cvs pharmacy',
    'starbucks in hilton head',
    'restaurant in hilton head',
    'groceries in marathon',
    'lunch in burlington',
    'clothes in burlington',
    'food in hollister',
    'netflix on apple tv',
    'hotel in disneyland',
    'hotel in marriott',
    'hotels at disney world',
    'flights at costco',
    'parking at target',
    'parking at marriott',
    'spa at marriott',
    'haircut at walmart',
    'atm at walmart',
    'restaurant in a casino',
    'restaurant in an airport',
    'pharmacy in a hospital',
    'food at disneyland',
  ])('%s', (typed) => {
    expect(resolvePlace(catalog, typed, null)).toEqual(
      resolvePlace(plain, typed, null),
    )
  })
})

describe('gift cards', () => {
  goldenTest.each([
    'target gift card',
    'target giftcard',
    'target e-gift card',
    'target gift card online',
    'target gift card in store',
    'target gift card near me',
    'target gift card balance',
    'target gift card for mom',
    'target gift card for my mom',
    'target $50 gift card',
    '$50 target gift card',
    'buying a target gift card',
    'gift card target',
    'gift card at target store',
    'gift card in target',
    'target store gift card',
    'target visa gift card',
    'target visa gift card for mom',
    'target $500 visa gift card',
    'target vanilla visa gift card',
    'target prepaid visa',
    'target draftkings gift card',
    'visa gift card at target',
    'target.com gift card',
    'target.com/c/gift-cards/-/N-5xsxu',
    'target.com/s?searchTerm=visa+gift+card',
  ])("%s gets none of the Target card's rate", (typed) => {
    expect(pick(typed, [CIRCLE, DOUBLE])).toEqual([DOUBLE, 2, 'medium'])
  })

  goldenTest.each([
    'starbucks gift card at target',
    'target starbucks gift card',
    'apple gift card at target',
    'target.com/p/starbucks-gift-card',
  ])("%s gets the Target card's rate: another brand's does", (typed) => {
    expect(pick(typed, [CIRCLE, DOUBLE])).toEqual([CIRCLE, 5, 'high'])
  })

  goldenTest.each(['target roblox gift card', 'target birthday gift card'])(
    "%s keeps the Target card's rate, unsure whose it is",
    (typed) => {
      expect(pick(typed, [CIRCLE, DOUBLE])).toEqual([CIRCLE, 5, 'medium'])
      expect(answer(typed, [CIRCLE, DOUBLE]).warnings).toContain(
        "Target GiftCards and Visa, Mastercard and American Express gift cards don't get the 5%. Other brands' do.",
      )
    },
  )

  goldenTest.each([
    'delta gift card',
    'Delta e-gift card',
    'gift card for delta',
    'delta gift card for mom',
    'delta gift card online',
    'delta.com/gift-cards',
  ])('%s earns nothing on the Delta card', (typed) => {
    const cards = ['amex-delta-skymiles-gold', 'capital-one-quicksilver']
    expect(pick(typed, cards)).toEqual([
      'capital-one-quicksilver',
      1.5,
      'medium',
    ])
    const none = answer(typed, cards).ranked[1]
    expect(none).toMatchObject({
      effectiveReturnPct: 0,
      nothingOn: 'gift cards',
      reasoning: ['Gift cards earn nothing: American Express leaves them out.'],
    })
  })

  goldenTest(
    'a row at 0% says nothing is earned, not the everyday rate',
    () => {
      const row = answer('kroger gift card', [PREFERRED]).ranked[0]
      const card = catalog.cards.find((c) => c.id === PREFERRED)
      if (!row || !card) throw new Error('no row')
      expect(shortReason(catalog, card, row, TODAY)).toBe(
        'Nothing on gift cards',
      )
    },
  )

  goldenTest.each([
    ['visa gift card at kroger', 'kroger'],
    ['amazon gift card at kroger', 'kroger'],
    ['target gift card at costco', 'costco'],
    ['starbucks gift card from amazon', 'amazon'],
    ['gift cards from costco', 'costco'],
    ['gift card through amazon', 'amazon'],
    ['buying a gift card for starbucks', 'starbucks'],
    ['netflix gift card at cvs', 'cvs'],
  ])('%s is bought at %s', (typed, id) => {
    expect(resolvePlace(catalog, typed, null).merchantId).toBe(id)
  })

  goldenTest.each([
    ['southwest gift card', 'chase-southwest-plus'],
    ['marriott gift card', 'amex-marriott-bonvoy-bevy'],
    ['amazon gift card', 'chase-prime-visa'],
    ['rei gift card', 'capital-one-rei-co-op-mastercard'],
  ])('%s stays sure on %s, whose bank says it counts', (typed, card) => {
    const store = typed.replace(' gift card', '')
    expect(pick(typed, [card, GOLD], PRIME)).toEqual([
      card,
      answer(store, [card], PRIME).decision?.effectiveReturnPct,
      'high',
    ])
  })

  goldenTest('no term changes the pick: as sure as the store', () => {
    expect(pick('best buy gift card', [DOUBLE, GOLD])).toEqual([
      DOUBLE,
      2,
      'high',
    ])
    expect(pick('kroger gift card', [DOUBLE, PREFERRED])).toEqual([
      DOUBLE,
      2,
      'medium',
    ])
  })

  goldenTest(
    "Prime Visa's Whole Foods rate leaves out only online ones",
    () => {
      const at = (channel: Channel | null, memberships: string[]) =>
        pick('whole foods gift card', ['chase-prime-visa'], {
          channel,
          memberships,
        })?.slice(1)
      expect(at('online', ['amazon-prime'])).toEqual([1, 'medium'])
      expect(at('online', [])).toEqual([1, 'medium'])
      expect(at('in_store', ['amazon-prime'])).toEqual([5, 'high'])
      expect(at(null, ['amazon-prime'])).toEqual([5, 'medium'])
    },
  )

  goldenTest(
    'Apple Card leaves out only online ones, at the stores named',
    () => {
      const rate = (typed: string, channel: Channel | null) =>
        recommend(
          catalog,
          WalletSchema.parse({ cards: [{ id: 'apple-card' }] }),
          purchase(typed, { amount: 100, channel, payment: 'apple-pay' }),
          resolvePlace(catalog, typed, channel),
          { today: TODAY },
        ).decision?.effectiveReturnPct
      expect(rate('walgreens gift card', 'online')).toBe(2)
      expect(rate('walgreens gift card', 'in_store')).toBe(3)
      expect(rate('walgreens gift card', null)).toBe(3)
      expect(rate('nike gift card', 'online')).toBe(3)
      expect(rate('apple gift card', 'online')).toBe(3)
    },
  )

  goldenTest("Sam's Club gift cards and prescriptions earn nothing", () => {
    const rate = (typed: string) =>
      answer(typed, ['sams-club-mastercard'], {
        memberships: ['sams-club', 'sams-club-plus'],
      }).ranked[0]?.effectiveReturnPct
    expect(rate('sams club')).toBe(3)
    expect(rate('sams club gift card')).toBe(0)
    expect(rate('sams club gift card online')).toBe(0)
    expect(rate('sams club pharmacy')).toBe(0)
    expect(rate('prescription at sams club')).toBe(0)
    expect(rate('kroger gift card')).toBe(1)
  })

  goldenTest("a welcome bonus doesn't pick a card that earns nothing", () => {
    const wallet = WalletSchema.parse({
      cards: [
        { id: PREFERRED, bonus: { opened: '2026-05-01' } },
        { id: DOUBLE },
      ],
    })
    const at = (typed: string) =>
      recommend(
        catalog,
        wallet,
        purchase(typed, { amount: 100 }),
        resolvePlace(catalog, typed, null),
        { today: TODAY },
      ).decision?.cardId
    expect(at('best buy')).toBe(PREFERRED)
    expect(at('best buy gift card')).toBe(DOUBLE)
  })

  goldenTest('no card earning nothing leads an every-card answer', () => {
    const { ranked } = exploreCards(
      catalog,
      {
        merchant: 'delta gift card',
        category: null,
        channel: null,
        amount: null,
        date: TODAY,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    )
    expect(ranked[0]?.effectiveReturnPct).toBeGreaterThan(0)
    expect(
      ranked.find((r) => r.cardId === 'amex-delta-skymiles-gold'),
    ).toMatchObject({ effectiveReturnPct: 0, nothingOn: 'gift cards' })
  })
})

describe('a pharmacy counter', () => {
  goldenTest.each([
    'target pharmacy',
    'pharmacy at target',
    'prescription at target',
    'target.com/pharmacy',
  ])("%s gets none of the Target card's rate", (typed) => {
    expect(pick(typed, [CIRCLE, 'wells-fargo-active-cash'])).toEqual([
      'wells-fargo-active-cash',
      2,
      'medium',
    ])
  })

  goldenTest.each(['costco pharmacy', 'safeway pharmacy', 'cvs prescriptions'])(
    '%s: no term leaves it out, so it stays sure',
    (typed) => {
      expect(answer(typed, [COSTCO, DOUBLE]).decision?.confidence).toBe('high')
    },
  )

  goldenTest('pharmacy in Kroger is Kroger Pharmacy', () => {
    expect(resolvePlace(catalog, 'pharmacy in kroger', null).merchantId).toBe(
      'kroger-pharmacy',
    )
  })
})

describe('a store inside another', () => {
  goldenTest.each([
    'starbucks in target',
    'starbucks at target',
    'starbucks inside a target',
    'starbucks located in target',
    'the starbucks in target',
    'starbucks at a target store',
    'starbucks in target near me',
    'starbucks at target brooklyn',
    'starbucks target',
  ])("%s gets the Target card's rate, sure", (typed) => {
    expect(pick(typed, [GOLD, CIRCLE])).toEqual([CIRCLE, 5, 'high'])
  })

  goldenTest('the Target card still works nowhere else', () => {
    const cards = (typed: string) =>
      answer(typed, [GOLD, CIRCLE]).ranked.map((r) => r.cardId)
    expect(cards('starbucks')).toEqual([GOLD])
    expect(cards('chipotle in target')).toEqual([GOLD])
  })

  goldenTest.each([
    'starbucks at marriott',
    'starbucks in a hotel',
    'restaurant in a hotel',
    'restaurant at marriott',
    'dinner at hilton',
  ])('%s: Citi leaves it out, Amex says it may not count', (typed) => {
    const rec = answer(typed, [GOLD, 'citi-strata-premier', DOUBLE])
    expect(rec.decision).toMatchObject({ cardId: GOLD, confidence: 'medium' })
    expect(
      rec.ranked.find((r) => r.cardId === 'citi-strata-premier'),
    ).toMatchObject({ matchedRule: null, rate: 1 })
  })

  goldenTest('what it counts as instead is said with who wins then', () => {
    expect(answer('starbucks at marriott', [GOLD, DOUBLE]).warnings).toContain(
      'If it counts as Marriott, Citi Double Cash wins (2%).',
    )
    expect(answer('restaurant in a hotel', [GOLD, DOUBLE]).warnings).toContain(
      'If it counts as a hotel, Citi Double Cash wins (2%).',
    )
  })

  goldenTest('the same pick either way stays sure', () => {
    expect(pick('starbucks in kroger', [DOUBLE])).toEqual([DOUBLE, 2, 'high'])
  })

  goldenTest('a store a card leaves out is left out inside it too', () => {
    expect(pick('starbucks at dodger stadium', [GOLD, DOUBLE])).toEqual([
      DOUBLE,
      2,
      'high',
    ])
  })

  goldenTest.each([
    [COSTCO, 'starbucks in kroger'],
    [COSTCO, 'restaurant in costco'],
    ['citi-costco-anywhere-visa-business', 'restaurant in a grocery store'],
    ['citi-aadvantage-platinum-select', 'mcdonalds in walmart'],
    ['citi-aadvantage-globe', 'restaurant in walmart'],
  ])('%s earns no restaurant rate at %s', (card, typed) => {
    expect(answer(typed, [card]).ranked[0]?.matchedRule).not.toBe('restaurants')
    expect(answer('chipotle', [card]).ranked[0]?.matchedRule).toBe(
      'restaurants',
    )
  })
})

describe('a kind of thing bought at a store is bought there', () => {
  goldenTest.each([
    ['groceries at target', 'target'],
    ['groceries in walmart', 'walmart'],
    ['buying groceries at target', 'target'],
    ['groceries from costco', 'costco'],
    ['lunch at costco', 'costco'],
    ['lunch in costco', 'costco'],
    ['coffee at target', 'target'],
    ['clothes in target', 'target'],
    ['electronics at best buy', 'best-buy'],
    ['groceries at trader joes', 'trader-joes'],
    ['coffee at starbucks', 'starbucks'],
    ['gas at costco', 'costco-gas'],
    ['gas in walmart', 'walmart-gas'],
    ['gas inside costco', 'costco-gas'],
  ])('%s -> %s', (typed, id) => {
    const found = resolvePlace(catalog, typed, null)
    expect(found.merchantId).toBe(id)
    expect(found.said).toBeUndefined()
  })

  goldenTest(
    "no supermarket rate at Walmart, and no card Costco won't take",
    () => {
      expect(pick('groceries in walmart', [PREFERRED, DOUBLE])).toEqual([
        DOUBLE,
        2,
        'high',
      ])
      for (const typed of [
        'lunch at costco',
        'groceries at costco',
        'restaurant at costco',
        'gift cards from costco',
        'pharmacy at costco',
      ])
        expect(pick(typed, [GOLD, DOUBLE, COSTCO])?.[0]).toBe(COSTCO)
    },
  )
})

describe('billed by another company', () => {
  goldenTest('Netflix through Apple is unsure, with what Apple pays', () => {
    const rec = answer('netflix through apple', [PREFERRED, 'apple-card'])
    expect(rec.decision).toMatchObject({
      cardId: PREFERRED,
      confidence: 'medium',
    })
    expect(rec.warnings).toContain(
      'If it counts as Apple Services, Apple Card wins (3%).',
    )
  })

  goldenTest('a store billed by its own company stays sure', () => {
    expect(pick('prime video through amazon', [PREFERRED])).toEqual([
      PREFERRED,
      6,
      'high',
    ])
  })

  goldenTest("Amazon isn't a third party to Prime Visa", () => {
    const cards = ['chase-prime-visa', 'citi-strata-premier']
    expect(pick('whole foods on amazon', cards, PRIME)).toEqual([
      'chase-prime-visa',
      5,
      'high',
    ])
  })

  goldenTest('the rates whose terms leave it out are not paid', () => {
    const rule = (typed: string, card: string) =>
      answer(typed, [card], PRIME).ranked[0]?.matchedRule
    expect(
      rule('disney plus through apple', 'chase-disney-inspire-visa'),
    ).not.toBe('disney-streaming')
    expect(rule('netflix', 'citi-strata')).toBe('self-select')
    expect(rule('netflix through apple', 'citi-strata')).not.toBe('self-select')
    expect(rule('whole foods through instacart', 'chase-prime-visa')).toBeNull()
  })
})
