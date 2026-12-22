import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { resolvePlace, resolveTyped } from '../../src/merchants/resolve.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { purchase, TODAY } from './fixtures.ts'

const goldenTest = test
const catalog = await loadCatalog()

const answer = (typed: string, cards: string[], wallet: object = {}) =>
  recommend(
    catalog,
    WalletSchema.parse({ cards: cards.map((id) => ({ id })), ...wallet }),
    purchase(typed, { amount: 100 }),
    resolveTyped(catalog, typed, null),
    { today: TODAY },
  )

const rates = (typed: string, cards: string[]) =>
  Object.fromEntries(
    answer(typed, cards).ranked.map((r) => [r.cardId, r.effectiveReturnPct]),
  )

describe('gift cards', () => {
  const DELTA = 'amex-delta-skymiles-gold'
  const FLAT = 'capital-one-quicksilver'

  goldenTest.each([
    'delta gift card',
    'Delta e-gift card',
    'gift card for delta',
    'delta.com/gift-cards',
  ])('%s earns nothing on the Delta card and is never sure', (typed) => {
    const rec = answer(typed, [DELTA, FLAT])
    expect(rec.merchant.merchantId).toBe('delta')
    expect(rec.decision).toMatchObject({ cardId: FLAT, confidence: 'medium' })
    expect(rec.ranked[1]).toMatchObject({
      cardId: DELTA,
      effectiveReturnPct: 0,
      reasoning: ['Gift cards earn nothing: American Express leaves them out.'],
    })
  })

  goldenTest('Delta itself is still 2% and sure', () => {
    expect(answer('delta', [DELTA, FLAT]).decision).toMatchObject({
      cardId: DELTA,
      effectiveReturnPct: 2,
      confidence: 'high',
    })
  })

  goldenTest('a gift card sold at a supermarket is bought there', () => {
    const rec = answer('visa gift card at kroger', [
      'amex-blue-cash-preferred',
      'citi-double-cash',
    ])
    expect(rec.merchant.merchantId).toBe('kroger')
    expect(rec.decision).toMatchObject({
      cardId: 'citi-double-cash',
      confidence: 'medium',
    })
  })

  goldenTest.each([
    ['target gift card', 0],
    ['visa gift card at target', 0],
    ['starbucks gift card at target', 5],
  ])("%s: the Target card's terms name whose gift cards", (typed, pct) => {
    expect(rates(typed, ['td-bank-target-circle-card'])).toEqual({
      'td-bank-target-circle-card': pct,
    })
  })

  goldenTest.each([
    ['walgreens gift card', 'apple-card', 1],
    ['kohls gift card', 'capital-one-kohls-card', 0],
    ['lyft gift card', 'chase-sapphire-preferred', 2],
  ])('%s gets none of the bonus rate of %s', (typed, card, pct) => {
    expect(rates(typed, [card])).toEqual({ [card]: pct })
  })

  goldenTest("Sam's Club gift cards and prescriptions earn nothing", () => {
    const wallet = {
      memberships: ['sams-club', 'sams-club-plus'],
      cards: [{ id: 'sams-club-mastercard' }],
    }
    const pct = (typed: string) =>
      answer(typed, [], wallet).ranked[0]?.effectiveReturnPct
    expect(pct('sams club')).toBe(3)
    expect(pct('sams club gift card')).toBe(0)
    expect(pct('sams club pharmacy')).toBe(0)
    expect(pct('kroger gift card')).toBe(1)
  })

  goldenTest('a store the issuer says does count stays sure', () => {
    expect(
      answer('rei gift card', ['capital-one-rei-co-op-mastercard']).decision,
    ).toMatchObject({ effectiveReturnPct: 5, confidence: 'high' })
  })

  goldenTest('a card whose terms say nothing keeps its rate, unsure', () => {
    expect(
      answer('marriott gift card', ['amex-marriott-bonvoy-bevy']).decision
        ?.confidence,
    ).toBe('medium')
  })

  goldenTest("a welcome bonus doesn't pick a card that earns nothing", () => {
    const wallet = {
      cards: [
        {
          id: 'amex-blue-cash-preferred',
          bonus: { opened: '2026-05-01' },
        },
        { id: 'citi-double-cash' },
      ],
    }
    expect(answer('best buy', [], wallet).decision?.cardId).toBe(
      'amex-blue-cash-preferred',
    )
    expect(answer('best buy gift card', [], wallet).decision?.cardId).toBe(
      'citi-double-cash',
    )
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
    expect(ranked.find((r) => r.cardId === DELTA)?.effectiveReturnPct).toBe(0)
  })
})

describe('a counter or a store inside another', () => {
  const TARGET = 'td-bank-target-circle-card'

  goldenTest.each(['target pharmacy', 'prescription at target'])(
    "%s gets none of the Target card's 5%%",
    (typed) => {
      expect(rates(typed, [TARGET, 'citi-double-cash'])).toEqual({
        [TARGET]: 0,
        'citi-double-cash': 2,
      })
    },
  )

  goldenTest('Starbucks in Target gets the 5%, sure', () => {
    expect(
      answer('starbucks in target', ['amex-gold', TARGET]).decision,
    ).toMatchObject({
      cardId: TARGET,
      effectiveReturnPct: 5,
      confidence: 'high',
    })
  })

  goldenTest('the Target card still works nowhere else', () => {
    expect(rates('starbucks', ['amex-gold', TARGET])).toEqual({
      'amex-gold': 4,
    })
    expect(rates('chipotle in target', ['amex-gold', TARGET])).toEqual({
      'amex-gold': 4,
    })
  })

  goldenTest.each(['starbucks at marriott', 'starbucks in a hotel'])(
    '%s: Citi leaves it out, Amex says it may not count',
    (typed) => {
      const rec = answer(typed, [
        'amex-gold',
        'citi-strata-premier',
        'citi-double-cash',
      ])
      expect(rec.decision).toMatchObject({
        cardId: 'amex-gold',
        confidence: 'medium',
      })
      expect(
        rec.ranked.find((r) => r.cardId === 'citi-strata-premier'),
      ).toMatchObject({ matchedRule: null, rate: 1 })
    },
  )

  goldenTest('the card that wins if it codes as the hotel is named', () => {
    expect(
      answer('starbucks at marriott', ['amex-gold', 'citi-double-cash'])
        .warnings,
    ).toContain('If it counts as a hotel, Citi Double Cash wins (2%).')
  })

  goldenTest('a restaurant in a hotel is not booked on a travel site', () => {
    const typed = 'restaurant in a hotel'
    const rec = recommend(
      catalog,
      WalletSchema.parse({ cards: [{ id: 'amex-gold' }] }),
      purchase(typed),
      resolvePlace(catalog, typed, null),
      { today: TODAY, travelSites: true },
    )
    expect(rec.decision?.confidence).toBe('medium')
    expect(rec.warnings.join(' ')).toContain('Amex Gold earns 1%')
  })

  goldenTest('IKEA restaurant may count as a restaurant', () => {
    const rec = answer('ikea restaurant', ['amex-gold', 'citi-double-cash'])
    expect(rec.decision?.confidence).toBe('medium')
    expect(rec.merchant.ambiguity?.mayCodeAs).toEqual(['dining'])
  })

  goldenTest('gas at Costco is Costco Gas', () => {
    expect(resolvePlace(catalog, 'gas at costco', null).merchantId).toBe(
      'costco-gas',
    )
  })
})

describe('billed by another company', () => {
  goldenTest('Netflix through Apple is unsure, with what Apple pays', () => {
    const rec = answer('netflix through apple', [
      'amex-blue-cash-preferred',
      'apple-card',
    ])
    expect(rec.decision).toMatchObject({
      cardId: 'amex-blue-cash-preferred',
      confidence: 'medium',
    })
    expect(rec.warnings).toContain(
      'If it counts as Apple Services, Apple Card wins (3%).',
    )
  })

  goldenTest("Chase's Disney rate isn't paid on it", () => {
    expect(
      answer('disney plus through apple', ['chase-disney-inspire-visa'])
        .ranked[0]?.matchedRule,
    ).not.toBe('disney-streaming')
  })

  goldenTest("Citi's streaming pick isn't paid on it", () => {
    const pct = (typed: string) => rates(typed, ['citi-strata'])['citi-strata']
    expect(pct('netflix')).toBe(3)
    expect(pct('netflix through apple')).toBe(1)
  })

  goldenTest("Whole Foods on Instacart gets none of Prime Visa's 5%", () => {
    const rec = answer('whole foods through instacart', ['chase-prime-visa'], {
      memberships: ['amazon-prime'],
      cards: [{ id: 'chase-prime-visa' }],
    })
    expect(rec.ranked[0]?.matchedRule).not.toBe('whole-foods')
  })
})

describe('other words', () => {
  goldenTest.each([
    ['whole foods market santa monica', 'santa monica'],
    ['costco tires', 'tires'],
    ['netflix through apple pay', 'through apple pay'],
    ['delta dental', 'dental'],
    ['united healthcare', 'healthcare'],
    ['instacart costco', 'costco'],
  ])('%s: never sure, and says what it did not use', (typed, words) => {
    const rec = answer(typed, ['chase-freedom-unlimited'])
    expect(rec.assumptions).toContain(`Didn't use "${words}".`)
    expect(rec.decision?.confidence).toBe('medium')
  })

  goldenTest.each([
    'whole foods',
    'CVS pharmacy',
    'shell gas',
    'marriott hotel',
    'verizon bill',
    'target store 1234',
    'gas at grocery stores',
    'jack in the box',
    'best buy in store',
    'the home depot',
  ])('%s has no words left over', (typed) => {
    expect(resolvePlace(catalog, typed, null).said).toBeUndefined()
  })

  goldenTest("a map's name for a store it matched stays sure", () => {
    expect(resolvePlace(catalog, 'Target Optical', null)).toMatchObject({
      merchantId: 'target',
      confidence: 'high',
    })
  })

  goldenTest("a map's name for a place isn't read for them", () => {
    expect(
      resolvePlace(catalog, 'Target Pharmacy', null, 'drugstore').said,
    ).toBeUndefined()
  })
})
