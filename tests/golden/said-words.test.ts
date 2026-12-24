import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { shortReason } from '../../src/engine/short-reason.ts'
import type { Channel } from '../../src/engine/types.ts'
import {
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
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
    'netflix through apple',
    'netflix via t-mobile',
    'hulu by verizon',
    'whole foods through instacart',
    'whole foods on amazon',
    'target pharmacy',
    'pharmacy at target',
    'drugstore in target',
    'prescription at target',
    'pharmacy in kroger',
    'pharmacy at costco',
    'sams club pharmacy',
    'cvs in target',
    'ulta at target',
    'starbucks in kroger',
    'starbucks at marriott',
    'starbucks near target',
    'starbucks at target field',
    'mcdonalds in walmart',
    'chipotle in target',
    'restaurant in walmart',
    'cafe in target',
    'restaurant in a hotel',
    'restaurant at marriott',
    'dinner at marriott',
    'lunch at nordstrom',
    'lunch at target field',
    'gift card holder at target',
    'pay with gift card at target',
    'target with a gift card',
    'groceries at target on instacart',
    'groceries at target through instacart',
    'groceries from costco via instacart',
    'food at walmart on doordash',
    'dinner at shaws crab house',
    'dinner at vons chicken',
    'dinner at vallarta mexican restaurant',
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
    'apple gift card target',
    'target.com/p/starbucks-gift-card',
    'target roblox gift card',
    'target birthday gift card',
  ])("%s likely gets the Target card's rate", (typed) => {
    expect(pick(typed, [CIRCLE, DOUBLE])).toEqual([CIRCLE, 5, 'medium'])
    expect(answer(typed, [CIRCLE, DOUBLE]).warnings).toEqual([
      "Target's 5% leaves out Target GiftCards, Visa, Mastercard and American Express gift cards, and Starbucks gift cards bought at Target's Starbucks.",
    ])
  })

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

  goldenTest.each(['amex-platinum', 'amex-business-gold'])(
    '%s earns nothing on gift cards, an airline one or any other',
    (id) => {
      for (const typed of ['delta gift card', 'visa gift card at kroger'])
        expect(answer(typed, [id]).ranked[0]).toMatchObject({
          effectiveReturnPct: 0,
          nothingOn: 'gift cards',
        })
    },
  )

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
    [CIRCLE, 'target gift card'],
    ['capital-one-kohls-card', 'kohls gift card'],
    ['mylowes-rewards-credit-card', 'lowes gift card'],
    ['td-bank-nordstrom-credit-card', 'nordstrom rack gift card'],
  ])('%s earns nothing on a %s, and says so', (id, typed) => {
    expect(answer(typed, [id]).ranked[0]).toMatchObject({
      effectiveReturnPct: 0,
      nothingOn: 'gift cards',
    })
  })

  goldenTest('an answer changed by a term has one note, which says how', () => {
    expect(answer('target gift card', [CIRCLE, DOUBLE]).warnings).toEqual([
      'Some cards earn nothing on gift cards.',
    ])
  })

  goldenTest.each([
    'chase-freedom-flex',
    'chase-freedom-unlimited',
    'chase-ink-business-unlimited',
    'chase-ink-business-preferred',
    'chase-ink-business-cash',
    'chase-sapphire-preferred',
  ])("%s's Lyft rate leaves out Lyft gift cards", (card) => {
    const rule = (typed: string) => answer(typed, [card]).ranked[0]?.matchedRule
    expect(rule('lyft')).toBe('lyft')
    expect(rule('lyft gift card')).not.toBe('lyft')
  })

  goldenTest.each(['bilt-blue', 'bilt-obsidian', 'bilt-palladium'])(
    '%s earns nothing on a gift card',
    (card) => {
      const rate = (typed: string) =>
        answer(typed, [card]).ranked[0]?.effectiveReturnPct
      expect(rate('best buy')).toBeGreaterThan(0)
      expect(rate('best buy gift card')).toBe(0)
      expect(rate('visa gift card at kroger')).toBe(0)
    },
  )

  goldenTest("Smartly's rate stays at a store's own gift card", () => {
    const rate = (typed: string) =>
      answer(typed, ['usbank-smartly']).ranked[0]?.effectiveReturnPct
    expect(rate('best buy gift card')).toBe(rate('best buy'))
  })

  goldenTest("a credit that leaves out gift cards isn't shown for one", () => {
    const credits = (merchant: string) =>
      exploreCards(
        catalog,
        { merchant, category: null, channel: null, amount: null, date: TODAY },
        { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
      ).credits.map((c) => c.cardId)
    for (const [store, card] of [
      ['lululemon', 'amex-platinum'],
      ['dunkin', 'amex-gold'],
    ] as const) {
      expect(credits(store)).toContain(card)
      expect(credits(`${store} gift card`)).not.toContain(card)
    }
    expect(
      answer('lululemon gift card', ['amex-platinum', DOUBLE]).decision?.cardId,
    ).toBe(DOUBLE)
  })

  goldenTest.each([
    ['lyft', 'chase-sapphire-reserve'],
    ['doordash', 'chase-sapphire-reserve'],
    ['uber', 'amex-platinum'],
    ['hulu', 'chase-disney-inspire-visa'],
    ['avis', 'citi-aadvantage-executive'],
    ['jetblue vacations', 'barclays-jetblue-plus'],
  ])("%s's credit on %s doesn't count on its gift card", (store, id) => {
    const wallet = WalletSchema.parse({
      cards: [
        { id, enrolled: ['lyft-credit', 'doordash', 'streaming-credit'] },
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
      )
    expect(at(store).ranked.find((r) => r.cardId === id)?.credit).toBeTruthy()
    const gift = at(`${store} gift card`)
    if (store === 'lyft' || store === 'uber')
      expect(gift.decision?.cardId).toBe(DOUBLE)
    expect(gift.ranked.find((r) => r.cardId === id)?.credit).toBeFalsy()
  })

  goldenTest('a credit on any purchase there still counts on one', () => {
    expect(
      answer('air canada gift card', ['chase-sapphire-reserve', DOUBLE])
        .ranked[0]?.cardId,
    ).toBe('chase-sapphire-reserve')
  })

  goldenTest.each([
    ['visa gift card at kroger', 'kroger'],
    ['amazon gift card at kroger', 'kroger'],
    ['target gift card at costco', 'costco'],
    ['starbucks gift card from amazon', 'amazon'],
    ['gift cards from costco', 'costco'],
    ['gift card through amazon', 'amazon'],
    ['buying a gift card for starbucks', 'starbucks'],
    ['netflix gift card at cvs', 'cvs'],
    ['target gift card costco', 'costco'],
    ['25 dollar starbucks gift card', 'starbucks'],
    ['visa gift card at the gas station in walmart', 'walmart'],
  ])('%s is bought at %s', (typed, id) => {
    expect(resolvePlace(catalog, typed, null).merchantId).toBe(id)
  })

  goldenTest.each([
    ['southwest gift card', 'chase-southwest-plus'],
    ['marriott gift card', 'amex-marriott-bonvoy-bevy'],
    ['amazon gift card', 'chase-prime-visa'],
    ['rei gift card', 'capital-one-rei-co-op-mastercard'],
  ])('%s stays sure on %s, whose terms leave none out', (typed, card) => {
    const store = typed.replace(' gift card', '')
    expect(pick(typed, [card], PRIME)).toEqual([
      card,
      answer(store, [card], PRIME).decision?.effectiveReturnPct,
      'high',
    ])
  })

  goldenTest.each([
    'starbucks gift card at target starbucks',
    'starbucks gift card at starbucks in target',
    'starbucks gift card at the starbucks inside target',
    'visa gift card at target starbucks',
    'target gift card at target starbucks',
  ])("%s gets none of the Target card's rate", (typed) => {
    const { decision, ranked } = answer(typed, [CIRCLE, DOUBLE])
    expect(decision?.cardId).toBe(DOUBLE)
    expect(ranked[1]).toMatchObject({
      cardId: CIRCLE,
      effectiveReturnPct: 0,
      nothingOn: 'gift cards',
    })
  })

  goldenTest.each([
    ['gift card at a grocery store', 'grocery.supermarket'],
    ['visa gift card at the grocery store', 'grocery.supermarket'],
    ['visa gift card at a gas station', 'gas'],
    ['gift card at a restaurant', 'dining'],
    ['amex gift card from a drugstore', 'drugstore'],
  ])('%s is no store, and earns nothing where terms say so', (typed, kind) => {
    const found = resolvePlace(catalog, typed, null)
    const { giftCard, ...rest } = found
    expect(giftCard?.words).toBe('gift card')
    expect(rest).toEqual(resolvePlace(plain, typed, null))
    for (const merchant of [found, withCallerCategory(found, kind, catalog)])
      expect(
        recommend(
          catalog,
          WalletSchema.parse({ cards: [{ id: GOLD }, { id: DOUBLE }] }),
          purchase(typed, { amount: 100 }),
          merchant,
          { today: TODAY },
        ).ranked.map((r) => [r.cardId, r.effectiveReturnPct]),
      ).toEqual([
        [DOUBLE, 2],
        [GOLD, 0],
      ])
  })

  goldenTest.each([
    'visa gift card to use at costco',
    'gift card chase travel',
  ])("%s isn't bought there", (typed) => {
    expect(resolvePlace(catalog, typed, null).merchantId).toBeNull()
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
      const at = (typed: string, channel: Channel | null = null) =>
        pick(typed, ['chase-prime-visa'], { channel, ...PRIME })?.slice(1)
      expect(at('whole foods gift card', 'online')).toEqual([1, 'medium'])
      expect(at('whole foods gift card online')).toEqual([1, 'medium'])
      expect(at('wholefoodsmarket.com/gift-cards')).toEqual([1, 'medium'])
      expect(at('whole foods gift card', 'in_store')).toEqual([5, 'high'])
      expect(at('whole foods gift card')).toEqual([5, 'medium'])
    },
  )

  goldenTest.each([
    ['walgreens gift card online', 2, 'medium'],
    ['walgreens gift card in app', 2, 'medium'],
    ['walgreens gift card in store', 3, 'high'],
    ['walgreens.com gift card', 2, 'medium'],
    ['hotels.com gift card at walgreens', 3, 'medium'],
    ['walgreens gift card', 3, 'medium'],
    ['ace hardware gift card in app', 2, 'medium'],
    ['exxon gift card online', 2, 'medium'],
    ['exxon gift card in app', 3, 'high'],
    ['uber gift card online', 2, 'medium'],
    ['uber.com/gift-cards', 2, 'medium'],
    ['uber gift card in app', 3, 'high'],
    ['uber gift card', 3, 'medium'],
    ['nike gift card online', 3, 'high'],
    ['apple gift card online', 3, 'high'],
  ])("Apple Card's terms: %s earns %s%, %s", (typed, rate, confidence) => {
    const { decision } = recommend(
      catalog,
      WalletSchema.parse({ cards: [{ id: 'apple-card' }] }),
      purchase(typed, { amount: 100, payment: 'apple-pay' }),
      resolvePlace(catalog, typed, null),
      { today: TODAY },
    )
    expect(decision).toMatchObject({ effectiveReturnPct: rate, confidence })
  })

  goldenTest("Sam's Club Mastercard earns nothing on gift cards there", () => {
    const rate = (typed: string) =>
      answer(typed, ['sams-club-mastercard'], {
        memberships: ['sams-club', 'sams-club-plus'],
      }).ranked[0]?.effectiveReturnPct
    expect(rate('sams club')).toBe(3)
    expect(rate('sams club gift card')).toBe(0)
    expect(rate('sams club gift card online')).toBe(0)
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

describe('Starbucks in Target', () => {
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
    'coffee at target starbucks',
    'coffee at the target starbucks near me',
    'coffee at starbucks in target',
  ])("%s gets the Target card's rate, sure", (typed) => {
    expect(pick(typed, [GOLD, CIRCLE])).toEqual([CIRCLE, 5, 'high'])
  })

  goldenTest('the Target card still works nowhere else', () => {
    const cards = (typed: string) =>
      answer(typed, [GOLD, CIRCLE]).ranked.map((r) => r.cardId)
    expect(cards('starbucks')).toEqual([GOLD])
    expect(cards('chipotle in target')).toEqual([GOLD])
  })

  goldenTest("only the Target card's answer changes", () => {
    const { decision, warnings } = answer('starbucks in target', [GOLD, DOUBLE])
    expect(decision).toMatchObject({ cardId: GOLD, confidence: 'high' })
    expect(warnings).toEqual([])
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
    ['lunch at costco near me', 'costco'],
    ['lunch at costco in san diego', 'costco'],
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
      ])
        expect(pick(typed, [GOLD, DOUBLE, COSTCO])?.[0]).toBe(COSTCO)
    },
  )
})

describe('words after the store keep their meaning', () => {
  goldenTest.each([
    ['groceries at walmart in mexico', 'walmart', 'in mexico'],
    ['groceries at walmart abroad', 'walmart', 'abroad'],
    ['gas at costco in mexico', 'costco-gas', 'in mexico'],
    ['visa gift card at walmart in mexico', 'walmart', 'in mexico'],
    ['visa gift card at walmart abroad', 'walmart', 'abroad'],
    ['$50 starbucks gift card in mexico', 'starbucks', 'in mexico'],
  ])('%s is %s, %s', (typed, id, words) => {
    expect(resolvePlace(catalog, typed, null)).toMatchObject({
      merchantId: id,
      place: { words, abroad: words === 'abroad' },
    })
  })

  goldenTest('the note for a place survives', () => {
    const note = answer('walmart in mexico', [DOUBLE]).assumptions.find((a) =>
      a.includes('"in mexico"'),
    )
    expect(note).toBeDefined()
    expect(
      answer('groceries at walmart in mexico', [DOUBLE]).assumptions,
    ).toContain(note)
  })

  goldenTest.each(['groceries at target', 'visa gift card at target'])(
    '%s in store is bought in store',
    (typed) => {
      expect(resolvePlace(catalog, `${typed} in store`, null)).toMatchObject({
        merchantId: 'target',
        channel: 'in_store',
      })
    },
  )
})
