import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { catalogCheatSheet } from '../src/engine/cheat-sheet.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  idealHolding,
  topOf,
  type ExploreOptions,
  type ExploreQuery,
} from '../src/engine/explore.ts'
import { VALUATION_PROFILES } from '../src/engine/profiles.ts'
import { ruleParts } from '../src/engine/rule-text.ts'
import { findCategory, splitPurchaseText } from '../src/merchants/resolve.ts'
import {
  resolveSpendLines,
  simulateAdditions,
  simulateCatalog,
  simulateWallet,
  TYPICAL_SPEND_NOTE,
  typicalSpendLines,
  type SimulateOptions,
} from '../src/engine/simulate.ts'
import { walletFromCards } from '../src/engine/transient.ts'
import { cardText } from '../src/format/card-text.ts'
import {
  formatCatalogSimulation,
  formatExploration,
} from '../src/format/explore.ts'
import { CardSchema } from '../src/schema/card.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()

const casual: ExploreOptions = {
  filters: ALL_PERSONAL_CARDS,
  memberships: [],
  valuations: {},
}

const query = (q: Partial<ExploreQuery>): ExploreQuery => ({
  merchant: null,
  category: null,
  amount: null,
  channel: null,
  date: TODAY,
  ...q,
})

const top = (q: Partial<ExploreQuery>, options = casual) =>
  exploreCards(catalog, query(q), options).ranked

const ids = (q: Partial<ExploreQuery>, options = casual) =>
  top(q, options).map((e) => e.cardId)

describe('best cards for a purchase', () => {
  test('supermarkets: Blue Cash Preferred at flat values, Gold when points are worth more', () => {
    const flat = top({ category: 'grocery.supermarket' })
    expect(flat[0]?.cardId).toBe('amex-blue-cash-preferred')
    expect(flat[0]?.effectiveReturnPct).toBe(6)
    expect(flat[0]?.conditions).toEqual([
      'Up to $6,000 of spending a calendar year, then 1% cash back.',
    ])
    expect(flat[0]?.evidence?.url).toMatch(/americanexpress\.com/)

    const heavy = top(
      { category: 'grocery.supermarket' },
      { ...casual, valuations: VALUATION_PROFILES['points-heavy'] },
    )
    expect(heavy[0]?.cardId).toBe('amex-gold')
    expect(heavy[0]?.effectiveReturnPct).toBeCloseTo(6.8)
  })

  test.each([
    ['Uber Eats', 7, 'q4-2026-dining'],
    ['Joe & The Juice', 7, 'q4-2026-dining'],
    ['Whole Foods', 5, 'q4-2026-grocery'],
  ] as const)(
    '%s keeps the conditional rate after activation closes, ranked after the cards anyone can use',
    (merchant, rate, rule) => {
      const id = 'chase-freedom-flex'
      for (const date of ['2026-12-14', '2026-12-15', '2026-12-31']) {
        const result = exploreCards(catalog, query({ merchant, date }), casual)
        const at = result.ranked.findIndex((e) => e.cardId === id)
        const flex = result.ranked[at]
        if (!flex) throw new Error(id)
        expect(flex.effectiveReturnPct).toBe(rate)
        expect(flex.requirements.activation).toBe(rule)
        const closed = date !== '2026-12-14'
        expect(flex.activationClosed).toBe(closed)
        const after = result.ranked.slice(at + 1)
        if (closed) expect(after.every((e) => e.activationClosed)).toBe(true)
        else
          expect(
            after.every(
              (e) => e.effectiveReturnPct <= rate || e.activationClosed,
            ),
          ).toBe(true)
        const line = closed
          ? 'Activation closed Dec 14, 2026. Only if you activated'
          : 'Requires activation with Chase by Dec 14, 2026'
        expect(flex.conditions[0]).toBe(`${line}.`)
        const text = formatExploration(result, catalog, false)
        if (closed) expect(text).not.toContain('Freedom Flex')
        else expect(text).toContain(`${line}.`)
        expect(
          cardText(catalog, () => date).requirementLines(
            id,
            flex.requirements,
          )[0],
        ).toBe(line)
      }
    },
  )

  test('a gift card is titled as one', () => {
    const titled = (merchant: string) =>
      formatExploration(
        exploreCards(catalog, query({ merchant }), casual),
        catalog,
        false,
      ).split('\n')[0]
    expect(titled('target gift card')).toBe('Best cards for a Target gift card')
    expect(titled('apple gift card')).toBe(
      'Best cards for an Apple Store gift card',
    )
    expect(titled('target')).toBe('Best cards for Target')
  })

  test('cards that earn nothing are listed only with every card', () => {
    const result = exploreCards(
      catalog,
      query({ merchant: 'draftkings' }),
      casual,
    )
    const rows = (all: boolean) =>
      formatExploration(result, catalog, all).match(/^ *\d+\. .*%/gm) ?? []
    expect(rows(false).length).toBeGreaterThan(3)
    expect(rows(false).join('\n')).not.toMatch(/ 0%/)
    expect(rows(true)).toHaveLength(result.ranked.length)
    const top = topOf(result, 10)
    expect(top.ranked).toHaveLength(rows(false).length)
    expect(result.assumptions.join(' ')).not.toContain('Norwegian')
    const none = { ...result, ranked: result.ranked.slice(-3) }
    expect(topOf(none, 10).ranked).toHaveLength(3)
  })

  test('a bonus with no activation deadline ranks where its rate puts it', () => {
    const entries = top({ merchant: 'Lyft' })
    const bilt = entries.find((e) => e.cardId === 'bilt-blue')
    expect(bilt?.requirements.activation).not.toBeNull()
    expect(bilt?.activationClosed).toBe(false)
  })

  test.each([
    ['past purchase before the deadline', '2026-12-10', '2026-12-17', false],
    ['past purchase after the deadline', '2026-12-16', '2026-12-17', true],
    [
      'future purchase while activation is open',
      '2026-12-20',
      '2026-12-10',
      false,
    ],
    [
      'future purchase after activation closes',
      '2026-12-20',
      '2026-12-17',
      true,
    ],
    ['same-day purchase after the deadline', '2026-12-17', '2026-12-17', true],
  ])('ranks activation for a %s', (_name, date, today, closed) => {
    const entries = top(
      { merchant: 'Joe & The Juice', date },
      { ...casual, today },
    )
    const flex = entries.find((e) => e.cardId === 'chase-freedom-flex')
    expect(flex).toMatchObject({
      activationClosed: closed,
      matchedRule: 'q4-2026-dining',
      requirements: { activation: 'q4-2026-dining' },
      effectiveReturnPct: 7,
    })
    expect(entries[0] === flex).toBe(!closed)
    expect(flex?.conditions[0]).toBe(
      closed
        ? 'Activation closed Dec 14, 2026. Only if you activated.'
        : 'Requires activation with Chase by Dec 14, 2026.',
    )
  })

  test('a future purchase names the whole activation window, even when asked before it opens', () => {
    const entries = top({ merchant: 'Whole Foods', date: '2027-01-01' })
    const flex = entries.find((e) => e.cardId === 'chase-freedom-flex')
    expect(flex?.requirements.activation).toBe('q1-2027-grocery')
    expect(flex?.conditions[0]).toBe(
      'Requires activation with Chase between Dec 15, 2026 and Mar 14, 2027.',
    )
    expect(
      entries.find((e) => e.cardId === 'discover-it-cash-back')?.conditions[0],
    ).toContain('The 5% counts only from the day you activate.')
    expect(
      top({ merchant: 'Lyft' }).find((e) => e.cardId === 'bilt-blue')
        ?.conditions[0],
    ).toBe('Activate its bonus with Bilt first (free).')
  })

  test('a choice card is ranked with the pick that covers the purchase', () => {
    const cashPlus = top({ category: 'dining.fast_food' }).find(
      (e) => e.cardId === 'usbank-cash-plus',
    )
    expect(cashPlus?.effectiveReturnPct).toBe(5)
    expect(cashPlus?.picks).toEqual({ 'five-percent': ['fast-food'] })
    expect(cashPlus?.conditions).toEqual([
      'Needs fast food as its 5% pick (picked each quarter).',
      'Up to $2,000 of spending a quarter, then 1% cash back.',
    ])
  })

  test('a pick that stays until changed says it is kept', () => {
    const bofa = top({ category: 'dining' }).find(
      (e) => e.cardId === 'bank-of-america-customized-cash-rewards',
    )
    expect(bofa?.conditions[0]).toBe(
      'Needs restaurants as its 3% pick (kept until you change it).',
    )
  })

  test("a BofA tier's pick names the tier's rate, and the tier on the next line", () => {
    const bofa = top(
      { category: 'dining' },
      { ...casual, memberships: ['bofa-rewards-preferred-plus'] },
    ).find((e) => e.cardId === 'bank-of-america-customized-cash-rewards')
    expect(bofa?.effectiveReturnPct).toBe(3.75)
    expect(bofa?.conditions.slice(0, 2)).toEqual([
      'Needs restaurants as its 3.75% pick (kept until you change it).',
      'With your BofA Rewards Preferred Plus tier.',
    ])
  })

  test('membership rates are listed separately unless the person has it', () => {
    const [prime] = top({ merchant: 'amazon' })
    expect(prime?.cardId).toBe('chase-prime-visa')
    expect(prime?.effectiveReturnPct).toBe(3)
    expect(prime?.withMembership).toEqual([
      { membership: 'amazon-prime', effectiveReturnPct: 5 },
    ])

    const [member] = top(
      { merchant: 'amazon' },
      { ...casual, memberships: ['amazon-prime'] },
    )
    expect(member?.effectiveReturnPct).toBe(5)
    expect(member?.withMembership).toEqual([])
    expect(member?.conditions).toEqual(['With your Amazon Prime.'])
  })

  test('filters: no annual fee, issuer, closed cards and business cards', () => {
    const noFee = ids(
      { category: 'grocery.supermarket' },
      { ...casual, filters: { ...ALL_PERSONAL_CARDS, noAnnualFee: true } },
    )
    expect(noFee).not.toContain('amex-blue-cash-preferred')
    expect(noFee[0]).toBe('chase-freedom-flex')

    const chase = ids(
      { category: 'dining' },
      { ...casual, filters: { ...ALL_PERSONAL_CARDS, issuer: 'chase' } },
    )
    expect(
      chase.every(
        (id) => catalog.cards.find((c) => c.id === id)?.issuer === 'chase',
      ),
    ).toBe(true)

    expect(ids({ category: 'dining' })).not.toContain('citi-custom-cash')
    expect(
      ids(
        { category: 'dining' },
        { ...casual, filters: { ...ALL_PERSONAL_CARDS, includeClosed: true } },
      ),
    ).toContain('citi-custom-cash')

    const noForeignFee = ids(
      { category: 'dining' },
      { ...casual, filters: { ...ALL_PERSONAL_CARDS, noForeignFee: true } },
    )
    expect(noForeignFee.length).toBeGreaterThan(0)
    expect(noForeignFee).toContain('amex-gold')
    expect(noForeignFee).not.toContain('chase-freedom-unlimited')
    expect(
      noForeignFee.every(
        (id) =>
          catalog.cards.find((c) => c.id === id)?.foreign_transaction_fee === 0,
      ),
    ).toBe(true)

    const business = ids(
      { category: 'dining' },
      { ...casual, filters: { ...ALL_PERSONAL_CARDS, business: true } },
    )
    expect(business.length).toBeGreaterThan(0)
    expect(
      business.every((id) => catalog.cards.find((c) => c.id === id)?.business),
    ).toBe(true)
  })

  test("cards a merchant doesn't take are excluded, and store cards appear only at their store", () => {
    const costco = exploreCards(catalog, query({ merchant: 'costco' }), casual)
    expect(costco.ranked.every((e) => e.network === 'visa')).toBe(true)
    expect(costco.excluded.some((e) => e.network === 'amex')).toBe(true)
    expect(ids({ category: 'dining' })).not.toContain(
      'td-bank-target-circle-card',
    )
    expect(ids({ merchant: 'target' })).toContain('td-bank-target-circle-card')
  })

  test('says what it assumed about the merchant and the cards', () => {
    const r = exploreCards(catalog, query({ merchant: 'whole foods' }), casual)
    expect(r.assumptions[0]).toMatch(
      /^Assumes Whole Foods Market counts as a supermarket/,
    )
    expect(r.assumptions).toContain(
      "No memberships like Amazon Prime. A card's rate with one is named under it, and cards that need one are listed on their own.",
    )
    const unknown = exploreCards(
      catalog,
      query({ merchant: 'zzz unknown shop' }),
      casual,
    )
    expect(unknown.warnings[0]).toMatch(
      /^earnrate doesn't know "zzz unknown shop" yet/,
    )
  })
})

const card = (id: string, extra: object) =>
  CardSchema.parse({
    id,
    name: `Test ${id}`,
    issuer: 'test',
    network: 'visa',
    currency: 'cash',
    last_verified: '2026-10-01',
    verified_by: 'test',
    source_urls: ['https://example.com/terms'],
    base_rate: 1,
    foreign_transaction_fee: 0,
    annual_fee: 0,
    ...extra,
  })

const testCatalog = (cards: ReturnType<typeof card>[]): Catalog => ({
  ...catalog,
  cards,
})

const options: SimulateOptions = {
  filters: ALL_PERSONAL_CARDS,
  memberships: [],
  valuations: {},
  start: TODAY,
}

describe('a year of spending', () => {
  test("a simulated pick says a BofA tier's rate, and the card's own without one", () => {
    const lines = resolveSpendLines(catalog, [
      { merchant: null, category: 'dining', monthly: 900 },
    ])
    const bofaLine = (memberships: string[]) =>
      formatCatalogSimulation(
        simulateCatalog(catalog, lines, { ...options, memberships }),
        catalog,
        true,
        { has: memberships, today: TODAY },
      )
        .split('\n')
        .find((l) =>
          /^ *\d+\. Bank of America Customized Cash Rewards Credit Card {2}/.test(
            l,
          ),
        )
    expect(bofaLine(['bofa-rewards-preferred-plus'])).toMatch(
      / \(with restaurants as its 3\.75% pick, with your BofA Rewards Preferred Plus tier\)$/,
    )
    expect(bofaLine([])).toMatch(/ \(with restaurants as its 3% pick\)$/)
  })

  test('a calendar-year cap counts once in a year that starts mid-year (Blue Cash Preferred, $700 a month at supermarkets)', () => {
    const lines = resolveSpendLines(catalog, [
      { merchant: null, category: 'grocery.supermarket', monthly: 700 },
    ])
    const bcp = catalog.cards.find((c) => c.id === 'amex-blue-cash-preferred')
    if (!bcp) throw new Error('missing card')
    const sim = simulateWallet(
      catalog,
      WalletSchema.parse({ cards: [idealHolding(bcp, TODAY)] }),
      lines,
      TODAY,
    )
    // $6,000 at 6% and $2,400 at 1%.
    expect(sim.rewards).toBe(384)
    expect(sim.annualFees).toBe(95)
    expect(sim.net).toBe(289)
    expect(sim.notes).toContain(
      "Amex Blue Cash Preferred's fee is $0 the first year; the yearly figure uses the $95 that follows.",
    )
  })

  test("rotating quarters that aren't in the data count at base rates, with a note for the card's holder", () => {
    const lines = resolveSpendLines(catalog, [
      { merchant: null, category: 'grocery.supermarket', monthly: 700 },
    ])
    const flex = catalog.cards.find((c) => c.id === 'chase-freedom-flex')
    if (!flex) throw new Error('missing card')
    const wallet = WalletSchema.parse({ cards: [idealHolding(flex, TODAY)] })
    const sim = simulateWallet(catalog, wallet, lines, TODAY, [flex.id])
    // Q4 2026 and Q1 2027: $1,500 at 5% and $600 at 1% each. Q2–Q3 2027: 1%.
    expect(sim.rewards).toBe(204)
    expect(sim.notes[0]).toMatch(/Q3 2027 aren't in earnrate's data yet/)
    const unheld = simulateWallet(catalog, wallet, lines, TODAY)
    expect(unheld.rewards).toBe(204)
    expect(unheld.notes.join(' ')).not.toMatch(/data yet/)
  })

  test("every-card answers leave out rotating quarters that aren't in the data", () => {
    const lines = typicalSpendLines(catalog)
    const all = simulateCatalog(catalog, lines, options)
    expect(
      all.singles.some((s) => s.cards[0]?.cardId === 'chase-freedom-flex'),
    ).toBe(true)
    const notes = [...all.singles, ...all.pairs, ...all.membersOnly].flatMap(
      (s) => s.notes,
    )
    expect(notes.join(' ')).not.toMatch(/data yet/)
    const explored = exploreCards(
      catalog,
      query({ category: 'grocery.supermarket', date: '2027-07-10' }),
      casual,
    )
    expect(explored.ranked.some((e) => e.cardId === 'chase-freedom-flex')).toBe(
      true,
    )
    expect(explored.ranked.flatMap((e) => e.warnings).join(' ')).not.toMatch(
      /data yet/,
    )
    const named = simulateAdditions(
      catalog,
      WalletSchema.parse({ cards: [{ id: 'chase-freedom-flex' }] }),
      lines,
      options,
    )
    expect(named.current.notes.join(' ')).toMatch(
      /Chase Freedom Flex's rotating categories for .+ aren't in earnrate's data yet/,
    )
  })

  test('spend moves to the next best card once a cap runs out', () => {
    const cat = testCatalog([
      card('capped-five', {
        rules: [
          {
            id: 'dining',
            match: { categories: ['dining'] },
            rate: 5,
            cap: { amount: 500, period: 'quarter', then_rate: 1 },
          },
        ],
      }),
      card('flat-two', { base_rate: 2 }),
    ])
    const lines = resolveSpendLines(cat, [
      { merchant: null, category: 'dining', monthly: 300 },
    ])
    const sim = simulateWallet(
      cat,
      WalletSchema.parse({
        cards: [{ id: 'capped-five' }, { id: 'flat-two' }],
      }),
      lines,
      '2026-01-10',
    )
    // Each quarter: $500 at 5%, then $400 at 2%.
    expect(sim.rewards).toBe(4 * (25 + 8))
    expect(sim.lines[0]?.cards).toEqual(['capped-five', 'flat-two'])
  })

  test('picks are chosen for the spending, up to the number allowed', () => {
    const cat = testCatalog([
      card('picker', {
        choices: [
          {
            id: 'bonus',
            pick: 1,
            period: 'quarter',
            options: { dining: ['dining'], gas: ['gas'], phone: ['phone'] },
          },
        ],
        rules: [{ id: 'bonus', match: { choice: 'bonus' }, rate: 4 }],
      }),
    ])
    const lines = resolveSpendLines(cat, [
      { merchant: null, category: 'dining', monthly: 100 },
      { merchant: null, category: 'gas', monthly: 300 },
    ])
    const { singles } = simulateCatalog(cat, lines, options)
    expect(singles[0]?.cards[0]?.picks).toEqual({ bonus: ['gas'] })
    expect(singles[0]?.rewards).toBe(12 * (300 * 0.04 + 100 * 0.01))
  })

  test('annual fees come off, and the best pair splits the spending', () => {
    const cat = testCatalog([
      card('dining-fee', {
        annual_fee: 50,
        rules: [{ id: 'dining', match: { categories: ['dining'] }, rate: 4 }],
      }),
      card('gas-free', {
        rules: [{ id: 'gas', match: { categories: ['gas'] }, rate: 3 }],
      }),
      card('flat', { base_rate: 1.5 }),
    ])
    const lines = resolveSpendLines(cat, [
      { merchant: null, category: 'dining', monthly: 200 },
      { merchant: null, category: 'gas', monthly: 100 },
    ])
    const { singles, pairs } = simulateCatalog(cat, lines, options)
    expect(singles.map((s) => [s.cards[0]?.cardId, s.net])).toEqual([
      ['gas-free', 24 + 36],
      ['dining-fee', 96 + 12 - 50],
      ['flat', 54],
    ])
    expect(pairs[0]?.cards.map((c) => c.cardId).sort()).toEqual([
      'dining-fee',
      'gas-free',
    ])
    expect(pairs[0]?.net).toBe(96 + 36 - 50)
  })

  test('pairs that differ only by an interchangeable card fold into one', () => {
    const cat = testCatalog([
      card('dining-five', {
        rules: [{ id: 'dining', match: { categories: ['dining'] }, rate: 5 }],
      }),
      card('flat-a', { base_rate: 2 }),
      card('flat-b', { base_rate: 2 }),
    ])
    const lines = resolveSpendLines(cat, [
      { merchant: null, category: 'dining', monthly: 100 },
      { merchant: null, category: 'other', monthly: 100 },
    ])
    const { pairs } = simulateCatalog(cat, lines, options)
    expect(pairs).toHaveLength(2)
    expect(pairs[0]?.cards.map((c) => c.cardId)).toEqual([
      'dining-five',
      'flat-a',
    ])
    expect(pairs[0]?.alternatives).toEqual(['flat-b'])
    expect(pairs[0]?.net).toBe(12 * (5 + 2))
  })

  test('a folded pair names each interchangeable card once', () => {
    const cat = testCatalog([
      card('flat-a', { base_rate: 2 }),
      card('flat-b', { base_rate: 2 }),
      card('flat-c', { base_rate: 2 }),
    ])
    const lines = resolveSpendLines(cat, [
      { merchant: null, category: 'other', monthly: 100 },
    ])
    const { pairs } = simulateCatalog(cat, lines, options)
    for (const p of pairs)
      expect(new Set(p.alternatives).size).toBe(p.alternatives.length)
  })

  test('what adding a card to a wallet would gain, after its fee', () => {
    const cat = testCatalog([
      card('held-flat', { base_rate: 1.5 }),
      card('dining-fee', {
        annual_fee: 50,
        rules: [{ id: 'dining', match: { categories: ['dining'] }, rate: 4 }],
      }),
      card('gas-free', {
        rules: [{ id: 'gas', match: { categories: ['gas'] }, rate: 3 }],
      }),
    ])
    const lines = resolveSpendLines(cat, [
      { merchant: null, category: 'dining', monthly: 200 },
      { merchant: null, category: 'gas', monthly: 100 },
    ])
    const wallet = WalletSchema.parse({ cards: [{ id: 'held-flat' }] })
    const r = simulateAdditions(cat, wallet, lines, options)
    expect(r.current.rewards).toBe(54)
    expect(r.additions.map((a) => [a.cardId, a.extraRewards, a.gain])).toEqual([
      ['gas-free', 18, 18],
      ['dining-fee', 60, 10],
    ])
  })
})

describe('nothing entered, or cards named for one answer', () => {
  test('everyday words find categories', () => {
    expect(findCategory(catalog, 'coffee shop')).toBe('dining.fast_food')
    expect(findCategory(catalog, 'dinner')).toBe('dining')
    expect(findCategory(catalog, 'corner store')).toBe('convenience_store')
    expect(findCategory(catalog, 'subway')).toBeNull()
  })

  test('named cards make a wallet for one answer, with the same rules', () => {
    const wallet = walletFromCards(
      catalog,
      {
        cards: [{ id: 'amex-gold' }, { id: 'chase-prime-visa' }],
        memberships: ['amazon-prime'],
      },
      TODAY,
    )
    expect(typeof wallet).not.toBe('string')
    if (typeof wallet === 'string') return
    expect(wallet.cards.map((c) => c.id)).toEqual([
      'amex-gold',
      'chase-prime-visa',
    ])
    expect(wallet.memberships).toEqual(['amazon-prime'])
    expect(
      walletFromCards(catalog, { cards: [{ id: 'nope' }] }, TODAY),
    ).toMatch(/No card 'nope'/)
    expect(walletFromCards(catalog, { cards: [] }, TODAY)).toMatch(
      /at least one card/,
    )
  })

  test('the all-cards cheat sheet picks the best card earnrate knows', () => {
    const sheet = catalogCheatSheet(catalog, TODAY, casual)
    expect(sheet.scope).toBe('all cards')
    const groceries = sheet.rows.find((r) => r.label === 'Groceries')
    expect(groceries?.cardId).toBe('amex-blue-cash-preferred')
    expect(groceries?.note).toMatch(
      /^\$95 annual fee \(waived the first year\)\. Up to \$6,000/,
    )
  })

  test('typical spending stands in when none is given, and says so', () => {
    const lines = typicalSpendLines(catalog)
    expect(lines.map((l) => [l.label, l.monthly])).toEqual([
      ['Supermarkets', 500],
      ['Restaurants', 250],
      ['Gas stations', 150],
      ['Amazon', 100],
      ['Streaming services', 40],
      ['Flights', 60],
      ['Hotels', 60],
      ['Other travel', 30],
      ['Cell phone service', 115],
      ['TV and internet service', 95],
      ['Transit', 25],
      ['Drugstores and pharmacies', 40],
      ['Everything else', 525],
    ])
    expect(TYPICAL_SPEND_NOTE).toMatch(/^No spending was given/)
  })
})

test('abroad: tier rates are net of the fee, and the answer says it was treated as foreign', () => {
  const abroad = exploreCards(
    catalog,
    query({ category: 'gas', country: 'GB' }),
    casual,
  )
  const cash = abroad.ranked.find(
    (e) => e.cardId === 'bank-of-america-customized-cash-rewards',
  )
  const premier = cash?.withMembership.find(
    (m) => m.membership === 'bofa-rewards-premier',
  )
  expect(premier?.effectiveReturnPct).toBeCloseTo(5.25 - 3)
  expect(abroad.assumptions.join(' ')).toMatch(/purchase outside the U\.S\./)
  expect(
    exploreCards(catalog, query({ category: 'gas' }), casual).assumptions.join(
      ' ',
    ),
  ).not.toMatch(/outside the U\.S\./)
})

describe('categories the issuer applies by spending', () => {
  test('never say the cardholder picks', () => {
    for (const id of ['citi-custom-cash', 'amex-business-gold']) {
      const card = catalog.cards.find((c) => c.id === id)
      const rule = card?.rules.find((r) => r.match.choice !== undefined)
      if (!card || !rule) throw new Error(`no choice rule on ${id}`)
      const what = ruleParts(catalog, rule, card).join(' ')
      expect(what).toMatch(/you spend the most in each month/)
      expect(what).not.toMatch(/you pick/)
    }
  })

  test('a ranking says the bonus follows spending', () => {
    const r = exploreCards(catalog, query({ category: 'dining' }), {
      ...casual,
      filters: { ...ALL_PERSONAL_CARDS, business: true },
    })
    const gold = r.ranked.find((e) => e.cardId === 'amex-business-gold')
    expect(gold?.requirements.pick?.automatic).toBe(true)
    expect(gold?.conditions.join(' ')).toMatch(
      /Counts when restaurants is one of the 2 categories you spend the most in that month/,
    )
  })
})

describe('ways of paying that change the answer', () => {
  test('are listed while payment is unknown, the same ones the assumptions name', () => {
    // The Gap Encore Mastercard's 3% at clothing stores ties both at Nike.
    const noGap = {
      ...catalog,
      cards: catalog.cards.filter(
        (c) => c.id !== 'barclays-gap-encore-mastercard',
      ),
    }
    const r = exploreCards(noGap, query({ merchant: 'Nike' }), casual)
    expect(r.ifPaying.map((p) => [p.cardId, p.payment])).toEqual(
      expect.arrayContaining([
        ['apple-card', 'apple-pay'],
        ['paypal-cashback-mastercard', 'paypal'],
      ]),
    )
    for (const p of r.ifPaying)
      expect(r.assumptions.join(' ')).toContain(p.cardName)
    const paid = exploreCards(
      noGap,
      query({ merchant: 'Nike', payment: 'apple-pay' }),
      casual,
    )
    expect(paid.ifPaying).toEqual([])
  })
})

describe('what someone types in one box', () => {
  test('an amount before or after the store, and accents, are understood', () => {
    expect(splitPurchaseText(catalog, '$50 at Starbucks')).toEqual({
      merchant: 'Starbucks',
      amount: 50,
    })
    expect(splitPurchaseText(catalog, 'whole foods 80')).toEqual({
      merchant: 'whole foods',
      amount: 80,
    })
    expect(splitPurchaseText(catalog, '$1,200.50 on delta.com')).toEqual({
      merchant: 'delta.com',
      amount: 1200.5,
    })
    expect(splitPurchaseText(catalog, '76')).toEqual({
      merchant: '76',
      amount: null,
    })
    expect(splitPurchaseText(catalog, 'at costco')).toEqual({
      merchant: 'costco',
      amount: null,
    })
    expect(
      exploreCards(catalog, query({ merchant: 'Café' }), casual).merchant
        .source,
    ).not.toBe('none')
  })
})

describe('ties between cards that earn the same', () => {
  const network = (id: string | undefined) =>
    catalog.cards.find((c) => c.id === id)?.network
  const narrow = (id: string | undefined) =>
    network(id) === 'amex' || network(id) === 'discover'

  test('every-card rankings put the cards more businesses take first among equal earners', () => {
    const ranked = top(
      { category: 'other' },
      {
        ...casual,
        filters: { ...ALL_PERSONAL_CARDS, noAnnualFee: true },
      },
    )
    const best = ranked[0]?.effectiveReturnPct ?? 0
    const tied = ranked.filter(
      (e) =>
        Math.abs(e.effectiveReturnPct - best) < 1e-9 &&
        e.conditions.length === ranked[0]?.conditions.length,
    )
    expect(tied.map((e) => e.cardId)).toContain('bread-cashback-amex')
    const firstNarrow = tied.findIndex((e) => narrow(e.cardId))
    expect(tied.slice(firstNarrow).every((e) => narrow(e.cardId))).toBe(true)
    expect(narrow(tied[0]?.cardId)).toBe(false)
  })

  test("simulate_spending's flat 2% ties lead with a card more businesses take", () => {
    const { singles, pairs } = simulateCatalog(
      catalog,
      typicalSpendLines(catalog),
      options,
    )
    const bread = singles.find(
      (s) => s.cards[0]?.cardId === 'bread-cashback-amex',
    )
    const tied = singles.filter(
      (s) => Math.abs(s.net - (bread?.net ?? 0)) < 0.005,
    )
    expect(tied.length).toBeGreaterThan(1)
    expect(narrow(tied[0]?.cards[0]?.cardId)).toBe(false)
    for (const pair of pairs)
      expect(
        pair.cards.map((c) => c.cardId),
        'a pair names Bread only when no card more places take does as well',
      ).not.toContain('bread-cashback-amex')
  })
})
