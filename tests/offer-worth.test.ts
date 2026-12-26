import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { idealHolding } from '../src/engine/explore.ts'
import * as words from '../src/engine/offer-worth-text.ts'
import {
  afterText,
  bestYearText,
  bonusTimeText,
  notWorthText,
  thenText,
  worthSentence,
  type WorthMerit,
} from '../src/engine/offer-worth-text.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthOffers,
  worthRuns,
} from '../src/engine/offer-worth.ts'
import { compareOffers, type OfferPlan } from '../src/engine/offers.ts'
import {
  resolveSpendLines,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
} from '../src/engine/simulate.ts'
import {
  rangeForMonthly,
  rangeSpend,
  SPENDING_RANGES,
  spendingAmounts,
  spendingLead,
  spendingLine,
} from '../src/engine/spending-range.ts'
import { activationClosed } from '../src/engine/text.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

const DATE = '2026-12-22'
const catalog = await loadCatalog()
const FILTERS = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  includeHeld: false,
} as const

const holding = (ids: string[]): Wallet =>
  WalletSchema.parse({
    cards: catalog.cards
      .filter((c) => ids.includes(c.id))
      .map((c) => idealHolding(c, DATE)),
  })
const WALLETS = [
  ['capital-one-quicksilver', 'discover-it-cash-back'],
  ['chase-freedom-flex', 'chase-sapphire-preferred', 'amex-gold'],
  ['citi-double-cash'],
].map(holding)
const ownLines = (of: (typical: number, i: number) => number) =>
  resolveSpendLines(
    catalog,
    TYPICAL_MONTHLY_SPEND.map((t, i) =>
      spendLineFor(catalog, t.what, of(t.monthly, i)),
    ),
  )

describe('the spending', () => {
  test('a range is the typical month scaled to its low, middle and top', () => {
    for (const range of SPENDING_RANGES) {
      const s = spendingAmounts(catalog, { range: range.id })
      for (const level of ['low', 'middle', 'top'] as const) {
        expect(s[level].monthly).toBe(range[level])
        const total = s[level].lines.reduce((t, l) => t + l.monthly, 0)
        expect(total).toBeCloseTo(range[level], 6)
        const [groceries] = rangeSpend(range, level)
        expect(groceries?.monthly).toBeCloseTo((500 / 1990) * range[level], 6)
      }
    }
  })

  test('exact amounts win over a range, and are the low, middle and top', () => {
    const lines = ownLines((n) => n / 2)
    const s = spendingAmounts(catalog, { range: 'over-4000', lines })
    expect(s).toMatchObject({ kind: 'yours', range: null })
    expect(s.low).toBe(s.middle)
    expect(s.top).toBe(s.middle)
    expect(s.middle.monthly).toBe(995)
  })

  test('with neither, the typical month', () => {
    const s = spendingAmounts(catalog, { range: null, lines: [] })
    expect(s.kind).toBe('typical')
    expect(s.middle.lines).toEqual(typicalSpendLines(catalog))
    expect(s.low.monthly).toBe(2000)
  })

  test('a monthly total falls in the range whose low amount it reaches', () => {
    expect(
      [0, 499, 500, 999, 1000, 2000, 4000, 4001, 20000].map(rangeForMonthly),
    ).toEqual([
      'under-500',
      'under-500',
      '500-to-1000',
      '500-to-1000',
      '1000-to-2000',
      '2000-to-4000',
      '2000-to-4000',
      'over-4000',
      'over-4000',
    ])
  })

  test('says which amounts are counted', () => {
    const range = spendingAmounts(catalog, { range: '500-to-1000' })
    expect(spendingLine(range)).toBe('$500 to $1,000 a month')
    expect(spendingLead(spendingAmounts(catalog, { range: 'under-500' }))).toBe(
      'If you spend under $500 a month',
    )
    expect(spendingLine(spendingAmounts(catalog))).toBe(
      'If about $2,000 a month goes on your cards',
    )
    const yours = spendingAmounts(catalog, { lines: ownLines((n) => n * 2) })
    expect(spendingLine(yours)).toBe('Your $3,980 a month')
    expect(spendingLead(yours)).toBe('On your $3,980 a month')
  })
})

const yearsOf = (plan: OfferPlan | null) =>
  plan && {
    extraRewards: plan.extraRewards,
    yearOne: plan.yearOne,
    yearTwo: plan.yearTwo,
    twoYears: plan.twoYears,
  }

describe('Next card', () => {
  test("someone with their own amounts, or none, sees today's amounts", () => {
    const own = ownLines((n, i) => (i % 4 === 0 ? n * 1.7 : n * 0.4))
    // Offers counted in days can differ: #67o.
    const { perks } = catalog
    const inMonths =
      perks === undefined
        ? catalog
        : { ...catalog, perks: { ...perks, offer_days: [] } }
    for (const wallet of WALLETS)
      for (const lines of [own, null]) {
        const r = worthOffers(
          inMonths,
          wallet,
          FILTERS,
          DATE,
          spendingAmounts(catalog, { lines }),
        )
        const today = compareOffers(
          inMonths,
          wallet,
          FILTERS,
          DATE,
          lines === null ? undefined : { lines, typical: false },
        )
        const now = new Map(
          [
            ...r.keep,
            ...r.bonus,
            ...r.unlikely,
            ...r.leftOut,
            ...r.membersOnly,
          ].map((o) => [o.cardId, o]),
        )
        const before = [...today.offers, ...today.membersOnly]
        // A bonus nobody can still activate isn't counted: #67w.
        const missed = catalog.cards
          .filter((c) => c.rules.some((r) => activationClosed(r, DATE)))
          .map((c) => c.id)
        expect(now.size).toBe(before.length)
        // The typical month's bonuses are tested at $2,000, not $1,990.
        const atTotal = (o: (typeof before)[number]) =>
          lines !== null || o.spend !== 2000 * o.months
        for (const o of before)
          if (o.ineligible === null && atTotal(o) && !missed.includes(o.cardId))
            expect(now.get(o.cardId)).toMatchObject({
              ...o,
              plan: lines === null ? yearsOf(o.plan) : o.plan,
            })
      }
  })

  describe("a card's page has the same amount and group as Next card", () => {
    const hadSome: Wallet = {
      ...holding(['chase-freedom-flex', 'chase-southwest-plus']),
      past_cards: ['usbank-cash-plus', 'capital-one-venture'].map((id) => ({
        id,
        opened: '2025-02',
        closed: '2026-10',
        bonus_received: '2025-05',
      })),
    }
    const wallets = { first: WALLETS[0], hadSome, none: holding([]) }
    const cases = Object.entries(wallets).flatMap(([name, wallet]) =>
      SPENDING_RANGES.map(({ id: range }) => ({ name, wallet, range })),
    )
    test.each(cases)('$name wallet, $range', ({ wallet, range }) => {
      if (wallet === undefined) throw new Error('no wallet')
      const spending = spendingAmounts(catalog, { range })
      const runs = worthRuns(catalog, wallet, spending, DATE)
      const r = worthOffers(catalog, wallet, FILTERS, DATE, spending, {
        runs,
      })
      for (const o of [
        ...r.keep,
        ...r.bonus,
        ...r.unlikely,
        ...r.leftOut,
        ...r.membersOnly,
      ]) {
        const basis = cardWorthBasis(
          catalog,
          wallet,
          o.cardId,
          DATE,
          spending,
          { runs },
        )
        if (basis === null) throw new Error(`no answer for ${o.cardId}`)
        const view = cardWorthView(basis)
        expect(basis.years.middle.twoYears).toBe(o.plan.twoYears)
        expect(view.verdict === 'keep' ? 'keep' : null).toBe(
          o.group === 'keep' ? 'keep' : null,
        )
        expect(view.verdict === 'bonus').toBe(o.group === 'bonus')
        if (o.group !== null) expect(view.feeLine).toBe(o.feeLine)
        const earned = view.earns.reduce((t, p) => t + p.value, 0)
        expect(Math.abs(earned - view.fees - view.twoYears)).toBeLessThan(2)
      }
    })
  })

  test("a known bonus month still rules a card out when another card's month is missing", () => {
    const fresh = holding(['citi-double-cash'])
    const had: Wallet = {
      ...fresh,
      past_cards: [
        { id: 'chase-southwest-plus', bonus_received: '2026-03' },
        { id: 'chase-southwest-premier' },
      ],
    }
    const id = 'chase-southwest-priority'
    const spending = spendingAmounts(catalog, { range: '2000-to-4000' })
    const answer = (wallet: Wallet) => {
      const r = worthOffers(catalog, wallet, FILTERS, DATE, spending)
      const basis = cardWorthBasis(catalog, wallet, id, DATE, spending)
      if (basis === null) throw new Error('no answer')
      return {
        offer: [...r.keep, ...r.bonus, ...r.unlikely, ...r.leftOut].find(
          (o) => o.cardId === id,
        ),
        basis,
        view: cardWorthView(basis),
      }
    }
    const { offer, basis, view } = answer(had)
    const wait =
      "Chase likely won't open this card before March 2028, because of your Southwest Plus bonus."
    expect(offer).toMatchObject({
      bonusCounted: false,
      eligibleFrom: '2028-03',
      refused: { text: wait, from: '2028-03' },
    })
    expect(offer?.ineligible).toMatch(/^Not before March 2028: /)
    expect(basis.eligibility.ineligible).toBe(offer?.ineligible)
    expect(view.refusedLine).toBe(wait)
    expect(view.earns.some((e) => e.kind === 'bonus')).toBe(false)
    const without = answer(fresh)
    expect(without.offer).toMatchObject({ bonusCounted: true, refused: null })
    expect(without.view.twoYears).toBeGreaterThan(view.twoYears)
  })

  test('a filter narrows the list without changing an amount', () => {
    const wallet = holding(['citi-double-cash'])
    const spending = spendingAmounts(catalog, { range: '1000-to-2000' })
    const runs = worthRuns(catalog, wallet, spending, DATE)
    const all = worthOffers(catalog, wallet, FILTERS, DATE, spending, { runs })
    const cash = worthOffers(
      catalog,
      wallet,
      { ...FILTERS, kind: 'cash' },
      DATE,
      spending,
      { runs },
    )
    expect(cash.keep.length).toBeGreaterThan(0)
    expect(cash.keep).toEqual(
      all.keep.filter((o) => cash.keep.some((c) => c.cardId === o.cardId)),
    )
  })

  test('"Worth keeping" covers its fee at the low and top amounts too', () => {
    for (const { id: range } of SPENDING_RANGES) {
      const spending = spendingAmounts(catalog, { range })
      const [wallet] = WALLETS
      if (wallet === undefined) continue
      const runs = worthRuns(catalog, wallet, spending, DATE)
      const { keep } = worthOffers(catalog, wallet, FILTERS, DATE, spending, {
        runs,
      })
      for (const o of keep) {
        const years = cardWorthBasis(
          catalog,
          wallet,
          o.cardId,
          DATE,
          spending,
          { runs },
        )?.years
        expect(years?.low.yearTwo).toBeGreaterThanOrEqual(0)
        expect(years?.top.yearTwo).toBeGreaterThanOrEqual(0)
        expect(o.then).toMatch(/^Then \+\$[\d,]+ a year$/)
      }
    }
  })
})

describe('a card page', () => {
  const spending = spendingAmounts(catalog, { range: '2000-to-4000' })
  const basisOf = (
    id: string,
    wallet = WALLETS[0] ?? holding([]),
    from = catalog,
  ) => cardWorthBasis(from, wallet, id, DATE, spending)

  test('a card held, or closed to applicants, has no such answer', () => {
    expect(basisOf('discover-it-cash-back')).toBeNull()
    const closed = catalog.cards.find(
      (c) => c.applications_closed !== undefined,
    )
    expect(basisOf(closed?.id ?? '')).toBeNull()
  })

  test('a card whose fee is not on file gets no verdict, here or in Next card', () => {
    const wallet = holding(['citi-double-cash'])
    const id = 'capital-one-quicksilver'
    const without = {
      ...catalog,
      cards: catalog.cards.map((c) =>
        c.id === id ? { ...c, annual_fee: undefined } : c,
      ),
    }
    expect(basisOf(id, wallet)).not.toBeNull()
    expect(basisOf(id, wallet, without)).toBeNull()
    const listed = (from: typeof catalog) => {
      const r = worthOffers(from, wallet, FILTERS, DATE, spending)
      return [...r.keep, ...r.bonus, ...r.leftOut].some((o) => o.cardId === id)
    }
    expect(listed(catalog)).toBe(true)
    expect(listed(without)).toBe(false)
  })

  test('a card with no public offer is answered without a bonus', () => {
    const card = catalog.cards.find(
      (c) =>
        c.annual_fee !== undefined &&
        c.welcome_offer === undefined &&
        c.applications_closed === undefined &&
        c.requires_membership === undefined,
    )
    const basis = basisOf(card?.id ?? '')
    if (basis === null) throw new Error('no answer')
    const view = cardWorthView(basis)
    expect(basis.bonus).toBeNull()
    expect(view.bonusLine).toBeNull()
    expect(view.verdict).not.toBe('bonus')
  })

  test('a free night counts from year two, and a credit that ends counts only until it does', () => {
    const ihg = basisOf('chase-ihg-one-rewards-premier')
    const night = ihg?.credits.find((c) => c.id === 'anniversary-night')
    expect(night?.yearOne).toBe(0)
    expect(night?.yearTwo).toBeGreaterThan(0)
    const instacart = ihg?.credits.find((c) => c.id === 'instacart')
    expect(instacart?.yearTwo).toBeLessThan(instacart?.yearOne ?? 0)
  })

  test('an amount that only holds at higher spending is about even, and says so', () => {
    const view = basisOf('amex-platinum', WALLETS[0], {
      ...catalog,
      cards: catalog.cards.map((c) =>
        c.id === 'amex-platinum'
          ? {
              ...c,
              welcome_offer: {
                points: 175000,
                spend: 12000,
                months: 6,
                varies: true,
              },
            }
          : c,
      ),
    })
    if (view === null) throw new Error('no answer')
    expect(cardWorthView(view)).toMatchObject({
      verdict: 'even',
      amount: '+$36',
      detail: "Closer to $2,000 a month, it's about even.",
    })
    const low = (years: object) =>
      cardWorthView({
        ...view,
        bonus: null,
        years: {
          low: { ...view.years.low, twoYears: 40, yearTwo: 10, ...years },
          middle: { yearOne: 60, yearTwo: 60, twoYears: 120 },
          top: { yearOne: 90, yearTwo: 90, twoYears: 180 },
        },
      })
    expect(low({ twoYears: -34 }).detail).toBe(
      "Closer to $2,000 a month, it's $34 short.",
    )
    expect(low({ yearTwo: -40 }).sentence).toMatch(
      /then \$60 each year after\. Closer to \$2,000 a month, each year after is \$40 short\.$/,
    )
  })

  test('ticking credits worth what it says is needed closes the gap, and $25 more changes the answer', () => {
    let short = 0
    for (const id of [
      'chase-sapphire-reserve',
      'chase-united-explorer',
      'chase-ihg-one-rewards-premier',
      'amex-marriott-bonvoy-brilliant',
      'amex-platinum',
    ])
      for (const range of ['under-500', '1000-to-2000'] as const) {
        const basis = cardWorthBasis(
          catalog,
          holding([]),
          id,
          DATE,
          spendingAmounts(catalog, { range }),
        )
        if (basis === null) throw new Error(`no answer for ${id}`)
        const tiles = cardWorthView(basis).credits?.tiles ?? []
        const needed = (picked: string[]) => {
          const { detail } = cardWorthView(basis, picked)
          const asked = /^You'd need about \$([\d,]+)/.exec(detail ?? '')?.[1]
          return asked === undefined ? null : Number(asked.replace(',', ''))
        }
        for (const first of [null, ...tiles]) {
          const ticked = first === null ? [] : [first]
          const need = needed(ticked.map((t) => t.id))
          if (need === null) continue
          short++
          const rest = tiles.filter((t) => t !== first)
          for (let set = 1; set < 1 << rest.length; set++) {
            const more = rest.filter((_, i) => (set >> i) & 1)
            const worth = more.reduce((t, c) => t + c.twoYears, 0)
            const all = [...ticked, ...more].map((t) => t.id)
            if (worth >= need) expect(needed(all)).toBeNull()
            if (worth >= need + 25)
              expect(cardWorthView(basis, all).verdict).not.toBe('credits')
          }
        }
      }
    expect(short).toBeGreaterThan(0)
  })

  test("the note about credits follows what's ticked", () => {
    const basis = basisOf('chase-ihg-one-rewards-premier')
    if (basis === null) throw new Error('no answer')
    const not = "Statement credits and free nights aren't counted."
    expect(cardWorthView(basis).notes).toContain(not)
    const ticked = cardWorthView(basis, ['anniversary-night']).notes
    expect(ticked).not.toContain(not)
    expect(ticked).toContain(
      'Counts only the statement credits and free nights you ticked.',
    )
  })
})

describe('a card that pays off only in year one', () => {
  const view = (
    id: string,
    range: 'over-4000' | 'under-500' | '500-to-1000',
    all = false,
  ) => {
    const basis = cardWorthBasis(
      catalog,
      holding(['capital-one-quicksilver', 'discover-it-cash-back']),
      id,
      DATE,
      spendingAmounts(catalog, { range }),
    )
    if (basis === null) throw new Error(`no answer for ${id}`)
    return cardWorthView(basis, all ? basis.credits.map((c) => c.id) : [])
  }

  test('says so, in the title and the sentence', () => {
    const club = view('chase-united-club-business', '500-to-1000', true)
    expect(club).toMatchObject({
      verdict: 'even',
      title: 'Good for the first year',
      yearAfter: '$75 short',
    })
    expect(club.sentence).toMatch(/^Good for the first year\. /)
  })

  test('one about even both years, or ahead both, still says about even', () => {
    expect(view('usbank-cash-plus', 'under-500')).toMatchObject({
      title: 'About even',
      yearAfter: 'About even',
    })
  })
})

describe('the words', () => {
  test('only the choice of having none says "credit card"', () => {
    expect(words.NO_CARD_YET).toBe("I don't have a credit card")
    const others = Object.entries(words).filter(([k]) => k !== 'NO_CARD_YET')
    expect(JSON.stringify(others)).not.toMatch(/credit card/i)
  })

  test('after the first year', () => {
    expect([93, 24, 0, -24, -136].map((n) => thenText(true, n))).toEqual([
      'Then +$93 a year',
      'Then about even',
      'Then about even',
      'Then about even',
      'Then $136 short a year',
    ])
    expect(thenText(false, 82)).toBe('Then may not cover its fee')
    expect([93, 3, -136].map(afterText)).toEqual([
      '+$93',
      'About even',
      '$136 short',
    ])
  })

  test('how long a bonus takes', () => {
    expect(bonusTimeText({ from: 3, to: 6 })).toBe(
      "That's 3 to 6 months of your spending.",
    )
    expect(bonusTimeText({ from: 1, to: 1 })).toBe(
      'About 1 month of your spending.',
    )
  })

  test('the best yearly amount when nothing is worth keeping', () => {
    const cards = { kind: 'cards' } as const
    const flat = { kind: 'baseline', rate: 2 } as const
    expect(bestYearText(22, true, cards)).toBe(
      'The best one would add about $22 a year to yours.',
    )
    expect(bestYearText(41, false, flat)).toBe(
      'The best one might add about $41 a year to a no-fee 2% card.',
    )
    expect(bestYearText(-5, true, cards)).toBe(
      'None would add anything to yours after its fee.',
    )
  })

  test('no answer has a minus', () => {
    const spending = spendingAmounts(catalog)
    const merits: WorthMerit[] = ['keep', 'bonus', 'even', 'credits', 'not']
    for (const merit of merits)
      for (const n of [-900, -30, 0, 30])
        for (const against of [
          { kind: 'cards' },
          { kind: 'baseline', rate: 2 },
          { kind: 'nothing' },
        ] as const)
          expect(
            worthSentence({
              merit,
              title: words.VERDICT_TITLES[merit],
              name: 'Test Card',
              spending,
              against,
              // Only these two titles come without an amount ahead.
              twoYears: merit === 'credits' || merit === 'not' ? n : 30,
              yearOne: n,
              yearTwo: n,
              needed: 40,
              ticked: false,
              detail: null,
              bonusUnlikely: true,
              refused: null,
              membership: null,
            }) + notWorthText(n),
          ).not.toMatch(/[-−–]\s?\$|undefined|NaN/)
  })
})
