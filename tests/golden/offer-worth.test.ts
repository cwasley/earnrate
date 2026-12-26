import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { idealHolding } from '../../src/engine/explore.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
} from '../../src/engine/offer-worth.ts'
import { compareOffers, type OfferFilters } from '../../src/engine/offers.ts'
import {
  resolveSpendLines,
  spendLineFor,
  typicalSpendLines,
} from '../../src/engine/simulate.ts'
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
const UNLIKELY =
  "The bank likely won't give you its bonus, so it isn't counted."

const pageOf = (
  from: Catalog,
  wallet: Wallet,
  id: string,
  picked: string[] = [],
  history: Wallet | null = null,
) => {
  const spending = spendingAmounts(from, { range: '500-to-1000' })
  const basis = cardWorthBasis(from, wallet, id, DATE, spending, { history })
  if (basis === null) throw new Error(`no answer for ${id}`)
  return cardWorthView(basis, picked)
}

describe('#67 is this card worth it for me', () => {
  goldenTest(
    '#67a a no-fee card that keeps adding is worth keeping: $500 to $1,000 a month beside a Quicksilver and a Discover it',
    () => {
      expect(page('chase-freedom-flex', '500-to-1000')).toMatchObject({
        verdict: 'keep',
        title: 'Worth keeping',
        amount: '+$271',
        yearOne: '+$235',
        yearAfter: '+$35',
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
        detail: "You'd need about $1,771 of them over two years.",
        bonusLine: "That may be more than you spend, so it isn't counted.",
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
    "#67g a bonus the bank likely won't give again isn't counted on the list or the page",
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
      expect(r.unlikely).toEqual([])
      expect(r.leftOut).toMatchObject([
        {
          cardId: 'had-it',
          bonusCounted: false,
          bonusLine: UNLIKELY,
          plan: { twoYears: 0 },
        },
      ])
      const view = pageOf(from, wallet, 'had-it')
      expect(view).toMatchObject({
        verdict: 'not',
        amount: null,
        bonusLine: UNLIKELY,
      })
      expect(view.sentence).toContain(UNLIKELY)
      expect(pageOf(from, quicksilver, 'had-it').amount).toBe('+$900')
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
        {
          cardId: 'members',
          membership: 'costco',
          membershipFee: 65,
          group: 'bonus',
          plan: { twoYears: 70 },
        },
      ])
      const member = { ...quicksilver, memberships: ['costco'] }
      const r = next(member, '500-to-1000', FILTERS, from)
      expect(r.membersOnly).toEqual([])
      expect(r.bonus).toMatchObject([
        { cardId: 'members', membershipFee: 0, plan: { twoYears: 200 } },
      ])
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

  goldenTest(
    "#67j with no card at all, the amounts are today's, but for a bonus that needs exactly $2,000 a month",
    () => {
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
      for (const { cardId, plan } of today.offers) {
        if (cardId === 'chase-freedom-flex') continue // #67w
        const bonus = cardId === 'amex-platinum' ? 1750 : 0
        expect(plans.get(cardId)).toMatchObject({
          yearTwo: plan?.yearTwo,
          twoYears: (plan?.twoYears ?? 0) + bonus,
        })
      }
      expect(r.keep[0]?.cardId).toBe('capital-one-venture')
    },
  )

  goldenTest(
    "#67k the credits needed are two years' worth, and ticking that much changes the answer",
    () => {
      const credit = (id: string, extra: object) => ({
        id,
        match: { merchants: ['instacart'] },
        amount: 10,
        period: 'month',
        ...extra,
      })
      const from = withCards([
        made('credits', {
          annual_fee: 150,
          first_year_fee: 0,
          credits: [
            credit('ends', { valid_to: '2027-12-31' }),
            credit('stays', { amount: 5 }),
          ],
        }),
      ])
      const none = pageOf(from, quicksilver, 'credits')
      expect(none).toMatchObject({
        verdict: 'credits',
        detail: "You'd need about $150 of them over two years.",
        credits: {
          summary: 'None of $180/yr',
          tiles: [
            { id: 'ends', worth: '$130 over two years', twoYears: 130 },
            { id: 'stays', worth: '$60/yr', twoYears: 120 },
          ],
        },
      })
      expect(none.sentence).toContain(
        "only if you'd use about $150 of its credits over two years.",
      )
      const one = pageOf(from, quicksilver, 'credits', ['ends'])
      expect(one).toMatchObject({
        verdict: 'credits',
        detail: "You'd need about $20 more over two years.",
        credits: { summary: '1 of 2 · $130 over two years' },
      })
      expect(one.sentence).toContain(
        "only if you'd use about $20 more of its credits over two years.",
      )
      expect(
        pageOf(from, quicksilver, 'credits', ['ends', 'stays']).verdict,
      ).toBe('even')
    },
  )

  goldenTest(
    '#67x the credits needed are what its fees come to beyond what it earns',
    () => {
      const basis = cardWorthBasis(
        catalog,
        none,
        'amex-blue-cash-preferred',
        DATE,
        spendingAmounts(catalog, { range: 'under-500' }),
      )
      if (basis === null) throw new Error('no answer')
      const view = cardWorthView(basis)
      const earned = view.earns.reduce((sum, e) => sum + e.value, 0)
      expect(view).toMatchObject({
        verdict: 'credits',
        twoYears: earned - view.fees,
        detail: `You'd need about $${String(view.fees - earned)} of them over two years.`,
      })
      expect(view.sentence).toContain(
        `only if you'd use about $${String(view.fees - earned)} of its credits over two years.`,
      )
    },
  )

  goldenTest(
    '#67y ahead by too little to count, it says how much and asks for no credits',
    () => {
      const from = withCards([
        made('near', {
          annual_fee: 50,
          first_year_fee: 0,
          credits: [
            {
              id: 'small',
              match: { merchants: ['instacart'] },
              amount: 30,
              period: 'calendar_year',
            },
            {
              id: 'big',
              match: { merchants: ['uber'] },
              amount: 50,
              period: 'calendar_year',
            },
          ],
        }),
      ])
      const short = pageOf(from, quicksilver, 'near')
      expect(short.detail).toBe("You'd need about $50 of them over two years.")
      const ahead = pageOf(from, quicksilver, 'near', ['small'])
      expect(ahead).toMatchObject({
        verdict: 'credits',
        title: 'Only if you use its credits',
        amount: null,
        detail: 'Adds about $10 over two years.',
      })
      expect(ahead.sentence).toMatch(
        /^Only if you use its credits\. .* adds only about \$10 next to your cards over two years\.$/,
      )
    },
  )

  goldenTest(
    "#67l a card worth keeping without its bonus ranks by that, so you're not told you don't need one",
    () => {
      const offer = { dollars: 900, spend: 500, months: 3, repeat: {} }
      const from = withCards([
        made('had-it', { base_rate: 2, welcome_offer: offer }),
        made('small', {
          base_rate: 1.8,
          welcome_offer: { dollars: 20, spend: 500, months: 3 },
        }),
      ])
      const wallet: Wallet = {
        ...quicksilver,
        past_cards: [{ id: 'had-it', opened: '2025-06', closed: '2026-06' }],
      }
      const r = next(wallet, '500-to-1000', FILTERS, from)
      expect(r.none).toBeNull()
      expect(r.keep).toMatchObject([
        { cardId: 'had-it', then: 'Then +$45 a year', plan: { twoYears: 90 } },
        { cardId: 'small', plan: { twoYears: 74 } },
      ])
      expect(pageOf(from, wallet, 'had-it')).toMatchObject({
        verdict: 'keep',
        amount: '+$90',
      })
    },
  )

  goldenTest(
    "#67m a card the bank won't open beside one you hold is apart, but not one that only loses its bonus",
    () => {
      const card = (
        id: string,
        note: string,
        repeat?: object,
        issuer = 'capital-one',
      ) =>
        made(id, {
          issuer,
          base_rate: 2,
          welcome_offer: {
            dollars: 900,
            spend: 500,
            months: 3,
            not_with: ['capital-one-quicksilver'],
            repeat,
            note,
          },
        })
      const from = withCards([
        card('not-available', 'This credit card is not available to you if', {
          after_months: 24,
          from: 'bonus',
        }),
        card('no-bonus', 'You may not be eligible for a welcome offer if', {
          may: true,
        }),
        card('no-offer', 'Cardmembers are not eligible for this offer.'),
        card(
          'other-bank',
          'This credit card is not available to you if',
          { after_months: 24, from: 'bonus' },
          'test',
        ),
      ])
      const r = next(quicksilver, '500-to-1000', FILTERS, from)
      expect(r.keep).toMatchObject([
        { cardId: 'no-bonus', bonusLine: UNLIKELY, plan: { twoYears: 90 } },
        { cardId: 'no-offer', bonusLine: UNLIKELY, refused: null },
        { cardId: 'other-bank', bonusLine: UNLIKELY, refused: null },
      ])
      expect(r.unlikely).toMatchObject([
        {
          cardId: 'not-available',
          group: 'unlikely',
          plan: { twoYears: 90 },
          refused: { cardIds: ['capital-one-quicksilver'], from: null },
        },
      ])
    },
  )

  goldenTest(
    '#67n starting from no cards, the cards someone has had decide the bonus on the list and the page alike',
    () => {
      const from = withCards([
        made('had-it', {
          base_rate: 3,
          welcome_offer: { dollars: 900, spend: 500, months: 3, repeat: {} },
        }),
      ])
      const history = WalletSchema.parse({
        cards: [],
        past_cards: [{ id: 'had-it', opened: '2025-06', closed: '2026-06' }],
      })
      const r = worthOffers(
        from,
        none,
        FILTERS,
        DATE,
        spendingAmounts(from, { range: '500-to-1000' }),
        { history },
      )
      const offer = r.keep.find((o) => o.cardId === 'had-it')
      expect(offer?.bonusLine).toBe(UNLIKELY)
      const view = pageOf(from, none, 'had-it', [], history)
      expect(view.bonusLine).toBe(UNLIKELY)
      expect(view.twoYears).toBe(Math.round(offer?.plan.twoYears ?? 0))
    },
  )

  goldenTest(
    '#67o a window in days counts by the day: 90 days at $500 a month is $1,479, not $1,500',
    () => {
      const url = 'https://example.com/terms'
      const quote = 'in the first 90 days'
      const offers = [1479, 1480].map((spend) => ({
        id: `spend-${String(spend)}`,
        offer: { dollars: 200, spend, months: 3 },
      }))
      const from = withCards(
        offers.map(({ id, offer }) =>
          made(id, {
            welcome_offer: offer,
            evidence: [{ rule: 'welcome_offer', url, quote }],
          }),
        ),
      )
      const { perks } = from
      if (perks === undefined) throw new Error('no perks')
      const inDays: Catalog = {
        ...from,
        perks: {
          ...perks,
          offer_days: offers.map(({ id, offer }) => ({
            card: id,
            days: 90,
            offer,
            evidence: [{ url, quote }],
          })),
        },
      }
      const listed = (c: Catalog) =>
        next(quicksilver, '500-to-1000', FILTERS, c).bonus.map((o) => o.cardId)
      expect(listed(from)).toEqual(['spend-1479', 'spend-1480'])
      expect(listed(inDays)).toEqual(['spend-1479'])
      expect(pageOf(inDays, quicksilver, 'spend-1480').bonusLine).toBe(
        "That may be more than you spend, so it isn't counted.",
      )
    },
  )

  goldenTest(
    "#67p a card that only covers its fee at higher spending isn't worth keeping, and says where it stops",
    () => {
      const fee = { base_rate: 3, annual_fee: 100 }
      const from = withCards([
        made('no-offer-yet', fee),
        made('small-offer', {
          ...fee,
          annual_fee: 80,
          welcome_offer: { dollars: 1, spend: 3000, months: 3 },
        }),
        made('offer', {
          ...fee,
          welcome_offer: { dollars: 200, spend: 500, months: 3 },
        }),
      ])
      const r = next(quicksilver, '500-to-1000', FILTERS, from)
      expect(r.keep).toEqual([])
      expect(r.bonus).toMatchObject([
        { cardId: 'offer', then: 'Then may not cover its fee' },
      ])
      expect(r.leftOut.map((o) => o.cardId)).toEqual(['small-offer'])
      const where = "Closer to $500 a month, it's about even."
      const view = pageOf(from, quicksilver, 'no-offer-yet')
      expect(view).toMatchObject({
        verdict: 'even',
        amount: '+$70',
        detail: where,
      })
      expect(view.sentence.endsWith(where)).toBe(true)
    },
  )

  goldenTest(
    "#67q a card closed after a recent bonus is apart when the bank won't open it again yet, with the month it could, and its page leads with that",
    () => {
      const card = (id: string, note: string) =>
        made(id, {
          base_rate: 2,
          welcome_offer: {
            dollars: 900,
            spend: 500,
            months: 3,
            repeat: { after_months: 24, from: 'bonus' },
            note,
          },
        })
      const from = withCards([
        card(
          'whole-card',
          'Test: "available to you if you do not have this card and have not received a new cardmember bonus for this card in the past 24 months."',
        ),
        card(
          'only-bonus',
          'Not eligible for this bonus if you received one in the past 24 months.',
        ),
      ])
      const wallet = (bonus_received: string): Wallet => ({
        ...quicksilver,
        past_cards: ['whole-card', 'only-bonus'].map((id) => ({
          id,
          closed: '2026-11',
          bonus_received,
        })),
      })
      const recent = next(wallet('2026-03'), '500-to-1000', FILTERS, from)
      expect(recent.keep.map((o) => o.cardId)).toEqual(['only-bonus'])
      expect(recent.unlikely).toMatchObject([
        {
          cardId: 'whole-card',
          group: 'unlikely',
          then: 'Then +$45 a year',
          refused: { cardIds: ['whole-card'], from: '2028-03' },
        },
      ])
      const line = "test likely won't open this card again before March 2028."
      const view = pageOf(from, wallet('2026-03'), 'whole-card')
      expect(view).toMatchObject({
        verdict: 'unlikely',
        title: 'Likely not eligible',
        refusedLine: line,
        amount: '+$90',
        bonusLine: UNLIKELY,
      })
      expect(view.sentence).toMatch(/^Likely not eligible\. test likely/)
      expect(view.sentence).toContain(`${line} If you spend`)
      expect(view.sentence).not.toContain('Worth keeping')
      const other = pageOf(from, wallet('2026-03'), 'only-bonus')
      expect(other).toMatchObject({ verdict: 'keep', refusedLine: null })
      expect(other.sentence.endsWith(UNLIKELY)).toBe(true)

      const over = next(wallet('2024-03'), '500-to-1000', FILTERS, from)
      expect(over.unlikely).toEqual([])
      expect(over.keep.map((o) => o.cardId)).toEqual([
        'only-bonus',
        'whole-card',
      ])
    },
  )

  goldenTest(
    '#67r a fee covered only by typical groceries and restaurants says so, in place of a note',
    () => {
      const line =
        'With few groceries and restaurants, it may not cover its fee.'
      const at = (id: string, wallet = quicksilver) => {
        const spending = spendingAmounts(catalog, { range: 'over-4000' })
        const basis = cardWorthBasis(catalog, wallet, id, DATE, spending)
        if (basis === null) throw new Error(`no answer for ${id}`)
        return { basis, view: cardWorthView(basis) }
      }
      const { basis, view } = at('amex-gold')
      expect(view).toMatchObject({
        verdict: 'keep',
        feeLine: line,
        detail: line,
      })
      expect(view.sentence.endsWith(` each year after. ${line}`)).toBe(true)
      expect(view.notes).not.toContain(line)
      expect(view.notes.some((n) => n.startsWith('Worth keeping'))).toBe(false)
      expect(view.notes).toHaveLength(basis.notes.length)
      const listed = next(quicksilver, 'over-4000').keep
      expect(listed.find((o) => o.cardId === 'amex-gold')?.feeLine).toBe(line)

      // A fee that few restaurants don't touch, and no fee at all.
      for (const id of ['amex-blue-cash-preferred', 'chase-freedom-flex']) {
        const other = at(id).view
        expect(other.feeLine).toBeNull()
        expect(other.sentence).not.toContain(line)
        expect(listed.find((o) => o.cardId === id)?.feeLine ?? null).toBeNull()
      }
    },
  )

  goldenTest(
    '#67s that line names only the kinds that matter, and goes when a ticked credit covers the fee or the amounts are exact',
    () => {
      const card = (id: string, categories: string[], extra: object = {}) =>
        made(id, {
          annual_fee: 30,
          rules: categories.map((c) => ({
            id: c,
            match: { categories: [c] },
            rate: c === 'dining' ? 6 : 4,
          })),
          credits: [
            {
              id: 'credit',
              match: { merchants: ['instacart'] },
              amount: 10,
              period: 'month',
            },
          ],
          ...extra,
        })
      const from = withCards([
        card('both', ['grocery', 'dining']),
        card('groceries', ['grocery'], { annual_fee: 22 }),
        // Restaurants add a few dollars of it.
        card('mostly-groceries', ['grocery'], {
          annual_fee: 26,
          rules: [
            { id: 'g', match: { categories: ['grocery'] }, rate: 4 },
            { id: 'd', match: { categories: ['dining'] }, rate: 1.9 },
          ],
        }),
        card('free', ['grocery', 'dining'], { annual_fee: 0 }),
      ])
      const line = (id: string, picked: string[] = []) =>
        pageOf(from, quicksilver, id, picked).feeLine
      const says = (kinds: string) =>
        `With few ${kinds}, it may not cover its fee.`
      expect(line('both')).toBe(says('groceries and restaurants'))
      expect(line('both', ['credit'])).toBeNull()
      expect(line('groceries')).toBe(says('groceries'))
      expect(line('mostly-groceries')).toBe(says('groceries'))
      expect(line('free')).toBeNull()
      const { lines } = spendingAmounts(from, { range: '500-to-1000' }).middle
      const exact = cardWorthBasis(
        from,
        quicksilver,
        'both',
        DATE,
        spendingAmounts(from, { lines }),
      )
      if (exact === null) throw new Error('no answer')
      expect(cardWorthView(exact).feeLine).toBeNull()
    },
  )

  goldenTest(
    '#67t with nothing tapped, a bonus is tested at the $2,000 a month the answer names',
    () => {
      const offer = (spend: number) => ({
        welcome_offer: { dollars: 200, spend, months: 3 },
      })
      const from = withCards([
        made('exact', offer(6000)),
        made('over', offer(6001)),
      ])
      const r = next(quicksilver, null, FILTERS, from)
      expect(r.bonus).toMatchObject([
        { cardId: 'exact', bonusCounted: true, plan: { twoYears: 200 } },
      ])
      expect(r.leftOut).toMatchObject([{ cardId: 'over', bonusCounted: false }])
      expect(r.how[0]).toContain('$2,000 a month')
      expect(r.how[2]).toContain('$2,000 a month')
    },
  )

  goldenTest(
    "#67u a card with no annual fee never says it's only worth it with its credits",
    () => {
      const credits = [
        {
          id: 'credit',
          match: { merchants: ['instacart'] },
          amount: 10,
          period: 'month',
        },
      ]
      const from = withCards([
        made('free', { credits }),
        made('waived', { credits, annual_fee: 30, first_year_fee: 0 }),
      ])
      expect(pageOf(from, quicksilver, 'free')).toMatchObject({
        verdict: 'not',
        detail: 'Adds nothing over two years.',
      })
      expect(pageOf(from, quicksilver, 'free', ['credit'])).toMatchObject({
        amount: '+$240',
      })
      expect(pageOf(from, quicksilver, 'waived').verdict).toBe('credits')
    },
  )

  goldenTest(
    '#67v a membership a card needs is named, and a paid one counted as a fee, unless the person has it already',
    () => {
      const needs = (id: string, membership: string) =>
        made(id, { base_rate: 3, requires_membership: membership })
      const from = withCards([
        needs('gold', 'robinhood-gold'),
        needs('warehouse', 'costco'),
        needs('warehouse-too', 'costco'),
        needs('union', 'navy-federal'),
      ])
      const line = (name: string, fee: string) =>
        `Needs a ${name} membership (${fee} a year), counted as a fee.`
      const gold = pageOf(from, quicksilver, 'gold')
      // 1.5% more of $750 a month is $135 a year.
      expect(gold).toMatchObject({
        twoYears: 2 * (135 - 50),
        yearOne: '+$85',
        yearAfter: '+$85',
        fees: 100,
        membershipLine: line('Robinhood Gold', '$50'),
      })
      expect(gold.sentence.endsWith(line('Robinhood Gold', '$50'))).toBe(true)
      expect(pageOf(from, quicksilver, 'warehouse')).toMatchObject({
        twoYears: 2 * (135 - 65),
        membershipLine: line('Costco', '$65'),
      })
      const counted = { twoYears: 270, fees: 0, membershipLine: null }
      const free = 'Needs a Navy Federal Credit Union membership.'
      const union = pageOf(from, quicksilver, 'union')
      expect(union).toMatchObject({ ...counted, membershipLine: free })
      expect(union.sentence.endsWith(` ${free}`)).toBe(true)
      const inUnion = { ...quicksilver, memberships: ['navy-federal'] }
      expect(pageOf(from, inUnion, 'union')).toMatchObject(counted)

      const saved = { ...quicksilver, memberships: ['robinhood-gold'] }
      expect(pageOf(from, saved, 'gold')).toMatchObject(counted)
      const holdsOne: Wallet = {
        ...quicksilver,
        cards: [
          ...quicksilver.cards,
          { id: 'warehouse-too', cap_usage: {}, activated: [] },
        ],
      }
      expect(pageOf(from, holdsOne, 'warehouse').membershipLine).toBeNull()
      const shopsThere = cardWorthBasis(
        from,
        quicksilver,
        'warehouse',
        DATE,
        spendingAmounts(from, {
          lines: resolveSpendLines(from, [spendLineFor(from, 'costco', 100)]),
        }),
      )
      expect(shopsThere).toMatchObject({ membershipLine: null, fees: 0 })
    },
  )

  goldenTest(
    '#67w a rotating bonus nobody can still activate counts only for someone who has the card',
    () => {
      const rotating = (deadline: string) =>
        withCards([
          made('rotating', {
            welcome_offer: { dollars: 200, spend: 500, months: 3 },
            caps: [
              {
                id: 'quarterly',
                amount: 1500,
                period: 'quarter',
                then_rate: 1,
                rotating: true,
              },
            ],
            rules: [
              {
                id: 'q4-grocery',
                match: { categories: ['grocery'] },
                rate: 5,
                cap: 'quarterly',
                requires: { activation: true },
                valid_from: '2026-10-01',
                valid_to: '2026-12-31',
                activate_by: deadline,
              },
            ],
          }),
          made('other', { base_rate: 3 }),
        ])
      const open = rotating('2026-12-31')
      const closed = rotating('2026-12-14')
      const listed = (from: Catalog) =>
        next(quicksilver, '500-to-1000', FILTERS, from).bonus[0]?.plan.yearTwo
      // December's $188 of groceries at 5% in place of 1.5%, both years.
      expect(pageOf(open, quicksilver, 'rotating').twoYears).toBe(213)
      expect(pageOf(closed, quicksilver, 'rotating').twoYears).toBe(200)
      expect(listed(closed)).toBe(0)
      expect(listed(open)).toBeCloseTo(6.6, 1)

      const offers = (from: Catalog) =>
        compareOffers(from, quicksilver, FILTERS, DATE).offers.map(
          (o) => o.plan?.twoYears,
        )
      expect(offers(closed)).toEqual(offers(open))
      const has: Wallet = {
        ...quicksilver,
        cards: [
          ...quicksilver.cards,
          { id: 'rotating', cap_usage: {}, activated: [] },
        ],
      }
      expect(pageOf(closed, has, 'other').twoYears).toBe(
        pageOf(open, has, 'other').twoYears,
      )
      expect(pageOf(closed, has, 'other').twoYears).toBeLessThan(
        pageOf(closed, quicksilver, 'other').twoYears,
      )
    },
  )
})
