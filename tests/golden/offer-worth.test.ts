import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { idealHolding } from '../../src/engine/explore.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
} from '../../src/engine/offer-worth.ts'
import { compareOffers, type OfferFilters } from '../../src/engine/offers.ts'
import { typicalSpendLines } from '../../src/engine/simulate.ts'
import {
  spendingAmounts,
  type SpendingRangeId,
} from '../../src/engine/spending-range.ts'
import { CardSchema, type Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const goldenTest = test
const loaded = await loadCatalog()
// A few cards with their offers set here, so a bank's new offer, or a new
// card, changes no answer below.
const OFFERS: Record<string, Card['welcome_offer']> = {
  'capital-one-quicksilver': { dollars: 200, spend: 500, months: 3 },
  'discover-it-cash-back': { dollars: 200, spend: 500, months: 3 },
  'chase-freedom-flex': { dollars: 200, spend: 500, months: 3 },
  'wells-fargo-active-cash': { dollars: 100, spend: 500, months: 3 },
  'amex-blue-cash-preferred': { dollars: 300, spend: 3000, months: 6 },
  'amex-gold': { points: 100000, spend: 8000, months: 6 },
  'amex-platinum': { points: 175000, spend: 12000, months: 6 },
  'capital-one-venture': { points: 75000, spend: 4000, months: 3 },
  'usbank-cash-plus': { dollars: 200, spend: 1000, months: 3 },
}
const catalog: Catalog = {
  ...loaded,
  cards: loaded.cards.flatMap((c) =>
    OFFERS[c.id] === undefined ? [] : [{ ...c, welcome_offer: OFFERS[c.id] }],
  ),
}
const DATE = '2026-12-22'
const FILTERS: OfferFilters = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  includeHeld: false,
}

const holding = (ids: string[]): Wallet =>
  WalletSchema.parse({
    cards: catalog.cards
      .filter((c) => ids.includes(c.id))
      .map((c) => idealHolding(c, DATE)),
  })
const twoCards = holding(['capital-one-quicksilver', 'discover-it-cash-back'])
const none = holding([])

const next = (
  wallet: Wallet,
  range: SpendingRangeId | null,
  filters = FILTERS,
  from: Catalog = catalog,
) => worthOffers(from, wallet, filters, DATE, spendingAmounts(from, { range }))

const page = (id: string, range: SpendingRangeId, picked: string[] = []) => {
  const basis = cardWorthBasis(
    catalog,
    twoCards,
    id,
    DATE,
    spendingAmounts(catalog, { range }),
  )
  if (basis === null) throw new Error(`no answer for ${id}`)
  return cardWorthView(basis, picked)
}

const made = (id: string, extra: object) =>
  CardSchema.parse({
    id,
    name: `Test ${id}`,
    issuer: 'test',
    network: 'visa',
    currency: 'cash',
    last_verified: '2026-12-01',
    verified_by: 'test',
    source_urls: ['https://example.com/terms'],
    base_rate: 1,
    foreign_transaction_fee: 0,
    annual_fee: 0,
    ...extra,
  })
const withCards = (cards: ReturnType<typeof made>[]): Catalog => ({
  ...catalog,
  cards: [
    ...catalog.cards.filter((c) => c.id === 'capital-one-quicksilver'),
    ...cards,
  ],
})
const quicksilver = holding(['capital-one-quicksilver'])

describe('#67 is this card worth it for me', () => {
  goldenTest(
    '#67a a no-fee card that keeps adding is worth keeping: $500 to $1,000 a month beside a Quicksilver and a Discover it',
    () => {
      expect(page('chase-freedom-flex', '500-to-1000')).toMatchObject({
        verdict: 'keep',
        title: 'Worth keeping',
        amount: '+$288',
        yearOne: '+$244',
        yearAfter: '+$44',
        fees: 0,
      })
    },
  )

  goldenTest(
    '#67b a fee card that only breaks even after its bonus is just for the bonus',
    () => {
      expect(page('amex-blue-cash-preferred', '500-to-1000')).toMatchObject({
        verdict: 'bonus',
        title: 'Just for the bonus',
        amount: '+$409',
        yearOne: '+$402',
        yearAfter: 'About even',
        earns: [
          { kind: 'bonus', value: 300 },
          { kind: 'earning', value: 204 },
        ],
        fees: 95,
        bonusLine: "That's 3 to 6 months of your spending.",
        credits: { summary: 'None of $120/yr' },
      })
    },
  )

  goldenTest(
    '#67c a big fee with its bonus out of reach needs its credits, and ticking $900 of them gets it to about even',
    () => {
      const view = page('amex-platinum', '500-to-1000')
      expect(view).toMatchObject({
        verdict: 'credits',
        title: 'Only if you use its credits',
        amount: null,
        detail: "You'd need about $898 of them a year.",
        bonusLine: "That's more than you spend, so it isn't counted.",
        fees: 1790,
      })
      const three = (view.credits?.tiles ?? [])
        .filter((t) => ['Resy', 'Disney+', 'Uber'].includes(t.name))
        .map((t) => t.id)
      expect(page('amex-platinum', '500-to-1000', three)).toMatchObject({
        verdict: 'even',
        title: 'About even',
        amount: '+$29',
        yearAfter: 'About even',
        credits: { summary: '3 of 11 · $900/yr' },
      })
    },
  )

  goldenTest(
    "#67d under $500 a month you don't need a new card, and the bonuses still show",
    () => {
      const r = next(twoCards, 'under-500')
      expect(r.keep).toEqual([])
      expect(r.none).toEqual({
        title: "You don't need a new card",
        line: 'The best one would add about $22 a year to yours.',
      })
      expect(r.bonus[0]).toMatchObject({
        cardId: 'chase-freedom-flex',
        then: 'Then about even',
      })
      expect(
        next(twoCards, 'under-500', { ...FILTERS, kind: 'cash' }).none?.title,
      ).toBe('None of these is worth keeping')
    },
  )

  goldenTest(
    '#67e equal two-year amounts go by first-year value, then card id',
    () => {
      const bonus = (dollars: number) => ({
        welcome_offer: { dollars, spend: 500, months: 3 },
      })
      const from = withCards([
        made('b-same', bonus(200)),
        made('a-same', bonus(200)),
        // The same two years, with $20 of it in year two's fee.
        made('z-more-first', {
          ...bonus(220),
          annual_fee: 20,
          first_year_fee: 0,
        }),
      ])
      const { bonus: list } = next(quicksilver, '500-to-1000', FILTERS, from)
      expect(list.map((o) => o.plan.twoYears)).toEqual([200, 200, 200])
      expect(list.map((o) => o.cardId)).toEqual([
        'z-more-first',
        'a-same',
        'b-same',
      ])
    },
  )

  goldenTest(
    '#67f a bonus reached exactly at the low amount counts, and a dollar more does not',
    () => {
      const from = withCards([
        made('exact', {
          welcome_offer: { dollars: 200, spend: 1500, months: 3 },
        }),
        made('over', {
          welcome_offer: { dollars: 200, spend: 1501, months: 3 },
        }),
      ])
      const r = next(quicksilver, '500-to-1000', FILTERS, from)
      expect(r.bonus).toMatchObject([
        {
          cardId: 'exact',
          bonusCounted: true,
          bonusMonths: { from: 2, to: 3 },
          plan: { twoYears: 200 },
        },
      ])
      expect(r.leftOut).toMatchObject([
        { cardId: 'over', bonusCounted: false, plan: { twoYears: 0 } },
      ])
    },
  )

  goldenTest(
    "#67g a card whose bank likely won't give its bonus again is listed last, never first",
    () => {
      const offer = { dollars: 900, spend: 500, months: 3 }
      const from = withCards([
        made('had-it', {
          welcome_offer: {
            ...offer,
            repeat: { after_months: 48, from: 'opened' },
          },
        }),
        made('new-one', { welcome_offer: { ...offer, dollars: 200 } }),
      ])
      const wallet: Wallet = {
        ...quicksilver,
        past_cards: [{ id: 'had-it', opened: '2025-06', closed: '2026-06' }],
      }
      const r = next(wallet, '500-to-1000', FILTERS, from)
      expect(r.bonus.map((o) => o.cardId)).toEqual(['new-one'])
      expect(r.unlikely.map((o) => o.cardId)).toEqual(['had-it'])
      expect(r.unlikely[0]?.ineligible).not.toBeNull()
    },
  )

  goldenTest(
    '#67h a card that needs a membership is out of the groups until the person has it',
    () => {
      const from = withCards([
        made('members', {
          requires_membership: 'costco',
          welcome_offer: { dollars: 200, spend: 500, months: 3 },
        }),
      ])
      const without = next(quicksilver, '500-to-1000', FILTERS, from)
      expect([...without.keep, ...without.bonus]).toEqual([])
      expect(without.membersOnly).toMatchObject([
        { cardId: 'members', membership: 'costco', group: 'bonus' },
      ])
      const member = { ...quicksilver, memberships: ['costco'] }
      const r = next(member, '500-to-1000', FILTERS, from)
      expect(r.membersOnly).toEqual([])
      expect(r.bonus.map((o) => o.cardId)).toEqual(['members'])
    },
  )

  goldenTest(
    '#67i with no cards saved, cards are counted next to a no-fee 2% card',
    () => {
      const r = next(none, null)
      expect(r.against).toEqual({ kind: 'baseline', rate: 2 })
      expect(r.bonus[0]).toMatchObject({
        cardId: 'amex-gold',
        then: 'Then $116 short a year',
      })
      expect(Math.round(r.bonus[0]?.plan.twoYears ?? 0)).toBe(768)
      expect(r.keep[0]?.cardId).toBe('amex-blue-cash-preferred')
      expect(Math.round(r.keep[0]?.plan.twoYears ?? 0)).toBe(765)
    },
  )

  goldenTest("#67j with no card at all, the amounts are today's", () => {
    const r = worthOffers(
      catalog,
      none,
      FILTERS,
      DATE,
      spendingAmounts(catalog),
      { startingOut: true },
    )
    expect(r.against).toEqual({ kind: 'nothing' })
    const today = compareOffers(catalog, none, FILTERS, DATE, {
      lines: typicalSpendLines(catalog),
      typical: true,
    })
    const plans = new Map(
      [...r.keep, ...r.bonus, ...r.unlikely, ...r.leftOut].map((o) => [
        o.cardId,
        o.plan,
      ]),
    )
    expect(plans.size).toBe(today.offers.length)
    for (const o of today.offers) expect(plans.get(o.cardId)).toEqual(o.plan)
    expect(r.keep[0]?.cardId).toBe('capital-one-venture')
  })
})
