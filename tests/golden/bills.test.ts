import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  BILL_CATEGORIES,
  billChoices,
  billsAudit,
  billsFeesText,
  type Bill,
} from '../../src/engine/bills.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { TYPICAL_MONTHLY_SPEND } from '../../src/engine/simulate.ts'
import { money } from '../../src/engine/text.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { savedBills } from '../../site/bills/saved.ts'
import { TODAY, baseWallet, purchase } from './fixtures.ts'

const catalog = await loadCatalog()

const store = (merchant: string, monthly: number | null = null): Bill => ({
  merchant,
  category: null,
  monthly,
})
const kind = (category: string, monthly: number | null = null): Bill => ({
  merchant: null,
  category,
  monthly,
})

const wallet = (cards: unknown[], extra: object = {}): Wallet =>
  WalletSchema.parse({ cards, ...extra })

const typical = (what: string) =>
  TYPICAL_MONTHLY_SPEND.find((t) => t.what === what)?.monthly

const cashPlus = (picks: string[]) => ({
  id: 'usbank-cash-plus',
  chosen: { period: '2026-Q4', picks: { 'five-percent': picks } },
})

describe('the bills picker', () => {
  const groups = billChoices(catalog)
  const merchants = [...catalog.merchants.seed, ...catalog.merchants.overrides]

  test('offers only stores and categories in the data, each once', () => {
    const ids = groups.flatMap((g) => g.items.map((i) => i.key))
    expect(new Set(ids).size).toBe(ids.length)
    for (const g of groups)
      for (const item of g.items) {
        if (item.bill.merchant !== null)
          expect(merchants.some((m) => m.id === item.bill.merchant)).toBe(true)
        else
          expect(
            catalog.categories.some((c) => c.id === item.bill.category),
          ).toBe(true)
      }
  })

  test("groups bill categories by the data's names, stores in order", () => {
    const streaming = groups.find((g) => g.category === 'streaming')
    expect(streaming?.name).toBe(
      catalog.categories.find((c) => c.id === 'streaming')?.name,
    )
    const names =
      streaming?.items
        .filter((i) => i.bill.merchant !== null)
        .map((i) => i.label) ?? []
    expect(names).toContain('Netflix')
    expect(names).toEqual(
      [...names].sort((a, b) =>
        a.localeCompare(b, 'en', { sensitivity: 'base' }),
      ),
    )
    for (const g of groups.filter((g) => g.category !== null))
      expect(BILL_CATEGORIES).toContain(g.category)
  })

  test('a store goes under its own category, never another', () => {
    for (const g of groups.filter((g) => g.category !== null))
      for (const item of g.items.filter((i) => i.bill.merchant !== null)) {
        const m = merchants.find((x) => x.id === item.bill.merchant)
        expect(
          m?.category === g.category ||
            m?.category.startsWith(`${g.category ?? ''}.`),
        ).toBe(true)
      }
  })

  test('a kind of bill with no stores in the data is offered as the kind', () => {
    const housing = groups.find((g) => g.category === 'housing')
    expect(housing?.items.map((i) => i.bill)).toEqual([kind('housing')])
    const insurance = groups.find((g) => g.category === 'insurance')
    expect(insurance?.items.at(-1)?.bill).toEqual(kind('insurance'))
  })

  test('memberships billed like subscriptions come from the data', () => {
    const memberships = groups.find((g) => g.category === null)
    const ids = memberships?.items.map((i) => i.bill.merchant) ?? []
    expect(ids).toContain('walmart-plus')
    for (const id of ids)
      expect(merchants.find((m) => m.id === id)?.preposition).toBe('on')
  })
})

describe('bills on your own cards', () => {
  test('one bill goes on the card a purchase there would', () => {
    const w = baseWallet()
    const audit = billsAudit(catalog, w, [store('verizon', 115)], {
      date: TODAY,
    })
    const rec = recommend(
      catalog,
      w,
      purchase('Verizon', { amount: 115 }),
      undefined,
      { credits: false },
    )
    const [bill] = audit.bills
    expect(audit.scope).toBe('wallet')
    expect(bill?.cardId).toBe(rec.ranked[0]?.cardId)
    expect(bill?.matchedRule).toBe(rec.ranked[0]?.matchedRule)
    expect(bill?.reasoning.length).toBeGreaterThan(0)
    expect(bill?.confidence).toBe(rec.decision?.confidence)
  })

  test('the everyday card is the best of yours for everything else', () => {
    const w = wallet([
      cashPlus(['tv-internet-streaming']),
      { id: 'citi-double-cash' },
    ])
    const audit = billsAudit(catalog, w, [store('comcast', 95)], {
      date: TODAY,
    })
    expect(audit.everyday?.cardId).toBe('citi-double-cash')
    const [bill] = audit.bills
    expect(bill?.cardId).toBe('usbank-cash-plus')
    expect(bill?.yearly).toBe(57) // $95 × 12 at 5%
    expect(bill?.everyday).toBe(22.8) // at 2%
    expect(bill?.gain).toBe(34.2)
    expect(audit.total).toMatchObject({
      yearly: 57,
      everyday: 22.8,
      gain: 34.2,
    })
  })

  test('two bills on one capped pick share the cap', () => {
    // Cash+'s 5% picks share $2,000 a quarter: $1,500 and $285 fit.
    const w = wallet([
      cashPlus(['tv-internet-streaming', 'home-utilities']),
      { id: 'citi-double-cash' },
    ])
    const fits = billsAudit(
      catalog,
      w,
      [store('comcast', 95), store('pge', 500)],
      { date: TODAY },
    )
    expect(fits.bills.map((b) => b.cardId)).toEqual([
      'usbank-cash-plus',
      'usbank-cash-plus',
    ])
    expect(fits.bills.map((b) => b.yearly)).toEqual([57, 300])
  })

  test('once the bigger bill fills the shared cap, the next moves to another card', () => {
    // $660 a month of power is $1,980 a quarter: $20 of the cap is left.
    const w = wallet([
      cashPlus(['tv-internet-streaming', 'home-utilities']),
      { id: 'citi-double-cash' },
    ])
    const audit = billsAudit(
      catalog,
      w,
      [store('comcast', 95), store('pge', 660)],
      { date: TODAY },
    )
    const [comcast, power] = audit.bills
    expect(power?.cardId).toBe('usbank-cash-plus')
    expect(power?.yearly).toBe(396)
    expect(comcast?.cardId).toBe('citi-double-cash')
    expect(comcast?.yearly).toBe(22.8)
    expect(comcast?.notes.join(' ')).toMatch(/PG&E/)
  })

  test('a bill over the cap on its own earns the rate after it on the rest', () => {
    const w = wallet([cashPlus(['home-utilities']), { id: 'citi-double-cash' }])
    const audit = billsAudit(catalog, w, [store('pge', 1000)], { date: TODAY })
    const [bill] = audit.bills
    // $3,000 a quarter: $2,000 at 5% and $1,000 at 1% beats 2% on all of it.
    expect(bill?.cardId).toBe('usbank-cash-plus')
    expect(bill?.yearly).toBe(440)
    expect(bill?.notes.join(' ')).toMatch(/cap/)
  })

  test("a held card's credit for the bill counts once, shared by the bills it pays", () => {
    const w = wallet([
      { id: 'amex-blue-cash-preferred', enrolled: ['disney-streaming'] },
      { id: 'citi-double-cash' },
    ])
    const audit = billsAudit(
      catalog,
      w,
      [store('disney-plus', 15), store('hulu', 10)],
      { date: TODAY },
    )
    expect(audit.bills.map((b) => b.cardId)).toEqual([
      'amex-blue-cash-preferred',
      'amex-blue-cash-preferred',
    ])
    const credits = audit.bills.reduce((sum, b) => sum + (b.credit ?? 0), 0)
    expect(credits).toBe(120)
    // The bigger bill takes the $10 each month; the other says where it went.
    expect(audit.bills[0]?.credit).toBe(120)
    expect(audit.bills[1]?.notes.join(' ')).toMatch(/used up by Disney\+/)
  })

  test("a credit that isn't marked enrolled doesn't count, and the bill says so", () => {
    const w = wallet([
      { id: 'amex-blue-cash-preferred' },
      { id: 'citi-double-cash' },
    ])
    const audit = billsAudit(catalog, w, [store('disney-plus', 15)], {
      date: TODAY,
    })
    const [bill] = audit.bills
    expect(bill?.credit).toBe(0)
    expect(
      [...(bill?.reasoning ?? []), ...(bill?.notes ?? [])].join(' '),
    ).toMatch(/enroll/)
  })

  test('a card the biller does not take is never the pick', () => {
    const merchants = [
      ...catalog.merchants.seed,
      ...catalog.merchants.overrides,
    ]
    const picky = billChoices(catalog)
      .flatMap((g) => g.items)
      .find((i) => {
        const m = merchants.find((x) => x.id === i.bill.merchant)
        return m?.accepts !== undefined && !m.accepts.includes('amex')
      })
    if (!picky) return
    const w = wallet([{ id: 'amex-gold' }, { id: 'citi-double-cash' }])
    const audit = billsAudit(catalog, w, [picky.bill], { date: TODAY })
    expect(audit.bills[0]?.cardId).not.toBe('amex-gold')
  })
})

describe('amounts', () => {
  test("a bill with no amount uses earnrate's typical one and says so", () => {
    const audit = billsAudit(catalog, null, [store('verizon')], { date: TODAY })
    const [bill] = audit.bills
    expect(bill?.monthly).toBe(typical('Cell phone (Verizon)'))
    expect(bill?.typical).toBe(true)
    expect(audit.assumptions.join(' ')).toMatch(/typical/)
  })

  test("one kind's typical amount is split across its bills", () => {
    const audit = billsAudit(
      catalog,
      null,
      [store('verizon'), store('t-mobile')],
      { date: TODAY },
    )
    const phone = typical('Cell phone (Verizon)') ?? 0
    expect(audit.bills.map((b) => b.monthly)).toEqual([phone / 2, phone / 2])
  })

  test("a bill's share of its kind's typical amount doesn't grow when another has its own", () => {
    const audit = billsAudit(
      catalog,
      null,
      [store('verizon', 60), store('t-mobile')],
      { date: TODAY },
    )
    expect(audit.bills[1]?.monthly).toBe(
      (typical('Cell phone (Verizon)') ?? 0) / 2,
    )
  })

  test("one streaming service gets no share of all streaming's typical amount", () => {
    const audit = billsAudit(catalog, null, [store('netflix')], {
      date: TODAY,
    })
    expect(audit.bills[0]).toMatchObject({
      monthly: null,
      typical: false,
      yearly: null,
    })
    expect(audit.bills[0]?.cardId).not.toBeNull()
    expect(audit.assumptions.join(' ')).toContain(
      `typical $${String(typical('Streaming (Netflix)'))} a month is for all of them together`,
    )
  })

  test('a bill given its own amount keeps it', () => {
    const audit = billsAudit(catalog, null, [store('verizon', 80)], {
      date: TODAY,
    })
    expect(audit.bills[0]).toMatchObject({ monthly: 80, typical: false })
    expect(audit.assumptions.join(' ')).not.toMatch(/typical/)
  })

  test("a subscription with no amount is its monthly price, and the Platinum's Uber One credit takes it", () => {
    const w = wallet([{ id: 'amex-platinum' }, { id: 'citi-double-cash' }])
    const audit = billsAudit(catalog, w, [store('uber-one')], { date: TODAY })
    expect(audit.bills[0]).toMatchObject({
      cardId: 'amex-platinum',
      monthly: 9.99,
      typical: true,
      credit: 119.88,
    })
    expect(audit.bills[0]?.notes).toContain(
      "Includes $119.88 a year from Amex Platinum's Uber One credit.",
    )
    expect(audit.assumptions).toContain('Uber One at its monthly price, $9.99.')
    expect(audit.assumptions.join(' ')).not.toMatch(/typical/)
  })

  test('a subscription at its monthly price on a 2% card earns 2% of it', () => {
    const w = wallet([{ id: 'citi-double-cash' }])
    const audit = billsAudit(catalog, w, [store('uber-one')], { date: TODAY })
    expect(audit.bills[0]).toMatchObject({
      cardId: 'citi-double-cash',
      monthly: 9.99,
      yearly: 2.4,
      credit: 0,
    })
  })

  test("a membership with no price on file asks for an amount, never everything else's typical one", () => {
    const audit = billsAudit(catalog, null, [store('walmart-plus')], {
      date: TODAY,
    })
    expect(audit.bills[0]).toMatchObject({
      monthly: null,
      typical: false,
      yearly: null,
    })
    expect(audit.bills[0]?.cardId).not.toBeNull()
  })

  test("a subscription's price leaves a kind's typical amount to that kind's bills", () => {
    const audit = billsAudit(
      catalog,
      null,
      [store('uber-one'), store('verizon')],
      { date: TODAY },
    )
    expect(audit.bills.map((b) => b.monthly)).toEqual([
      9.99,
      typical('Cell phone (Verizon)'),
    ])
  })

  test('every price on file is for a store in the data and quoted from its page', () => {
    const prices = catalog.billPrices
    const merchants = [
      ...catalog.merchants.seed,
      ...catalog.merchants.overrides,
    ]
    expect(prices?.prices.length).toBeGreaterThan(0)
    for (const p of prices?.prices ?? []) {
      expect(merchants.some((m) => m.id === p.merchant)).toBe(true)
      const quotes = (prices?.evidence ?? []).filter(
        (e) => e.rule === p.merchant,
      )
      expect(quotes.some((q) => q.quote.includes(money(p.monthly)))).toBe(true)
      for (const q of quotes) expect(prices?.source_urls).toContain(q.url)
    }
  })

  test('with no amount and no typical one, the card is still named but not totaled', () => {
    const audit = billsAudit(
      catalog,
      null,
      [store('pge'), store('verizon', 80)],
      { date: TODAY },
    )
    const [power, phone] = audit.bills
    expect(power?.cardId).not.toBeNull()
    expect(power?.monthly).toBeNull()
    expect(power?.yearly).toBeNull()
    expect(power?.returnPct).toBeGreaterThan(0)
    expect(audit.total.yearly).toBe(phone?.yearly)
    expect(audit.total.uncounted).toBe(1)
  })
})

describe('bills from every card', () => {
  test('with no cards, a bill goes on the best card earnrate knows', () => {
    const audit = billsAudit(catalog, null, [store('netflix', 20)], {
      date: TODAY,
    })
    const top = exploreCards(
      catalog,
      {
        merchant: 'netflix',
        category: null,
        amount: 20,
        channel: null,
        date: TODAY,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    ).ranked[0]
    expect(audit.scope).toBe('all cards')
    expect(audit.bills[0]?.cardId).toBe(top?.cardId)
    expect(audit.bills[0]?.assumptions.length).toBeGreaterThan(0)
  })

  test('the everyday card is the best one for everything else', () => {
    const audit = billsAudit(catalog, null, [store('netflix', 20)], {
      date: TODAY,
    })
    const top = exploreCards(
      catalog,
      {
        merchant: null,
        category: 'other',
        amount: null,
        channel: null,
        date: TODAY,
      },
      { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
    ).ranked[0]
    expect(audit.everyday?.cardId).toBe(top?.cardId)
  })

  test('an empty wallet answers from every card', () => {
    const audit = billsAudit(catalog, wallet([]), [store('netflix', 20)], {
      date: TODAY,
    })
    expect(audit.scope).toBe('all cards')
  })

  test('a card that needs a membership the person lacks is named, not picked', () => {
    const audit = billsAudit(catalog, null, [store('verizon', 115)], {
      date: TODAY,
    })
    const [bill] = audit.bills
    const card = catalog.cards.find((c) => c.id === bill?.cardId)
    expect(card?.requires_membership).toBeUndefined()
  })

  test('one card for all the bills leads, after its annual fee', () => {
    const bills = [
      store('verizon', 115),
      store('netflix', 20),
      kind('insurance', 150),
    ]
    const audit = billsAudit(catalog, null, bills, { date: TODAY })
    const one = audit.single
    expect(one).not.toBeNull()
    expect(one?.net).toBeCloseTo((one?.yearly ?? 0) - (one?.annualFee ?? 0), 2)
    const everyday = catalog.cards.find((c) => c.id === audit.everyday?.cardId)
    expect(one?.net ?? 0).toBeGreaterThanOrEqual(
      audit.total.everyday - (everyday?.annual_fee ?? 0) - 0.01,
    )
    expect(one?.yearly ?? 0).toBeLessThanOrEqual(audit.total.yearly + 0.01)
  })

  test('the one card holds the picks each bill wants, joined', () => {
    const audit = billsAudit(
      catalog,
      null,
      [store('verizon', 115), store('netflix', 40), store('pge')],
      { date: TODAY },
    )
    // Cash+ picks cell phone and streaming: 5% on both, $1,860 a year.
    expect(audit.single?.cardId).toBe('usbank-cash-plus')
    expect(audit.single?.yearly).toBe(93)
  })

  test('your own cards get no single-card lead', () => {
    const audit = billsAudit(catalog, baseWallet(), [store('netflix', 20)], {
      date: TODAY,
    })
    expect(audit.single).toBeNull()
  })

  test('a phone bill names the cards with cell phone protection', () => {
    const every = billsAudit(catalog, null, [store('verizon', 115)], {
      date: TODAY,
    })
    const covered = new Set(catalog.protections?.cell_phone.map((e) => e.card))
    const [note] = every.bills[0]?.protections ?? []
    expect(note?.kind).toBe('cell_phone')
    expect(note?.cards.every((c) => covered.has(c.cardId))).toBe(true)
    const own = billsAudit(
      catalog,
      wallet([{ id: 'wells-fargo-active-cash' }, { id: 'chase-freedom-flex' }]),
      [store('verizon', 115), store('netflix', 20)],
      { date: TODAY },
    )
    expect(own.bills[0]?.protections[0]?.cards[0]?.cardId).toBe(
      'wells-fargo-active-cash',
    )
    expect(own.bills[1]?.protections).toEqual([])
  })

  test("a phone bill on a card without protection offers another card's as a trade for the rate, a year of it as the row counts", () => {
    const own = billsAudit(
      catalog,
      wallet([{ id: 'citi-double-cash' }, { id: 'amex-platinum' }]),
      [store('verizon', 115)],
      { date: TODAY },
    )
    expect(own.bills[0]?.cardId).toBe('citi-double-cash')
    expect(own.bills[0]?.protections[0]).toMatchObject({
      trade: { cardId: 'amex-platinum', less: 13.8 },
      text: 'Paying with Amex Platinum instead earns $13.80 less a year and comes with cell phone protection, up to $800 a claim with a $50 deductible. Pay the monthly bill with it.',
      lead: 'Paying with Amex Platinum instead earns $13.80 less a year and comes with cell phone protection, up to $800 a claim with a $50 deductible.',
    })
    expect(own.bills[0]?.yearly).toBeCloseTo(27.6)
  })
})

describe('every answer', () => {
  const audit = billsAudit(
    catalog,
    baseWallet(),
    [
      store('netflix', 20),
      store('comcast', 95),
      store('pge'),
      kind('insurance', 150),
    ],
    { date: TODAY },
  )

  test('states its rule, assumptions and confidence', () => {
    for (const bill of audit.bills) {
      expect(bill.cardId).not.toBeNull()
      expect(bill.reasoning.length).toBeGreaterThan(0)
      expect(['high', 'medium', 'low']).toContain(bill.confidence)
      expect(Array.isArray(bill.assumptions)).toBe(true)
    }
    expect(audit.assumptions.length).toBeGreaterThan(0)
  })

  test('keeps the order the bills were given', () => {
    expect(audit.bills.map((b) => b.label)).toEqual([
      'Netflix',
      'Comcast Xfinity',
      'PG&E',
      'Insurance',
    ])
  })

  test('the total adds up the bills with amounts', () => {
    const counted = audit.bills.filter((b) => b.yearly !== null)
    const sum = counted.reduce((s, b) => s + (b.yearly ?? 0), 0)
    expect(audit.total.yearly).toBeCloseTo(sum, 2)
    expect(audit.total.gain).toBeCloseTo(
      audit.total.yearly - audit.total.everyday,
      2,
    )
  })

  test('rent gets its note and no card', () => {
    const rent = billsAudit(catalog, baseWallet(), [kind('housing', 2000)], {
      date: TODAY,
    })
    const [bill] = rent.bills
    expect(bill?.cardId).toBeNull()
    expect(bill?.yearly).toBeNull()
    expect(bill?.notes[0]).toBe(
      catalog.categories.find((c) => c.id === 'housing')?.note,
    )
    expect(rent.total.uncounted).toBe(0)
  })

  test('phone and internet bills are not assumed to be online', () => {
    const phone = billsAudit(catalog, null, [store('verizon', 115)], {
      date: TODAY,
    })
    expect(phone.bills[0]?.merchant.channel).toBeNull()
  })
})

describe('the annual fees a card for each bill leaves out', () => {
  const bills = [
    store('netflix', 20),
    store('verizon', 115),
    kind('insurance', 150),
  ]
  const fee = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.annual_fee ?? 0
  const naming = (cardIds: string[], from: Wallet | null = null) => {
    const audit = billsAudit(catalog, from, bills, { date: TODAY })
    return {
      ...audit,
      bills: audit.bills.map((b, i) => ({
        ...b,
        cardId: cardIds[i] ?? b.cardId,
      })),
    }
  }

  test('one fee card is named with its fee', () => {
    expect(
      billsFeesText(
        catalog,
        naming([
          'amex-blue-cash-preferred',
          'citi-double-cash',
          'citi-double-cash',
        ]),
      ),
    ).toBe(
      `Before the Amex Blue Cash Preferred's ${money(fee('amex-blue-cash-preferred'))} annual fee.`,
    )
  })

  test('a fee card that takes several bills counts once', () => {
    expect(
      billsFeesText(
        catalog,
        naming([
          'amex-blue-cash-preferred',
          'amex-blue-cash-preferred',
          'citi-double-cash',
        ]),
      ),
    ).toBe(
      `Before the Amex Blue Cash Preferred's ${money(fee('amex-blue-cash-preferred'))} annual fee.`,
    )
  })

  test('several fee cards are added up and named in the order of their bills', () => {
    const total =
      fee('chase-sapphire-preferred') + fee('amex-blue-cash-preferred')
    expect(
      billsFeesText(
        catalog,
        naming([
          'chase-sapphire-preferred',
          'citi-double-cash',
          'amex-blue-cash-preferred',
        ]),
      ),
    ).toBe(
      `Before ${money(total)} in annual fees (Chase Sapphire Preferred and Amex Blue Cash Preferred).`,
    )
  })

  test('says nothing when no card named has a fee', () => {
    expect(
      billsFeesText(
        catalog,
        naming(['citi-double-cash', 'citi-double-cash', 'citi-double-cash']),
      ),
    ).toBeNull()
  })

  test('leaves out a card the person already holds', () => {
    const audit = naming([
      'chase-sapphire-preferred',
      'citi-double-cash',
      'amex-blue-cash-preferred',
    ])
    expect(billsFeesText(catalog, audit, ['chase-sapphire-preferred'])).toBe(
      `Before the Amex Blue Cash Preferred's ${money(fee('amex-blue-cash-preferred'))} annual fee.`,
    )
    expect(
      billsFeesText(catalog, audit, [
        'chase-sapphire-preferred',
        'amex-blue-cash-preferred',
      ]),
    ).toBeNull()
  })

  test("leaves out a card whose bill has no amount, as the total doesn't count it", () => {
    const audit = naming([
      'chase-sapphire-preferred',
      'citi-double-cash',
      'amex-blue-cash-preferred',
    ])
    expect(
      billsFeesText(catalog, {
        ...audit,
        bills: audit.bills.map((b, i) =>
          i === 0 ? { ...b, yearly: null } : b,
        ),
      }),
    ).toBe(
      `Before the Amex Blue Cash Preferred's ${money(fee('amex-blue-cash-preferred'))} annual fee.`,
    )
  })

  test("answers from the person's own cards never say it", () => {
    const own = wallet([
      { id: 'amex-blue-cash-preferred' },
      { id: 'chase-sapphire-preferred' },
    ])
    const audit = billsAudit(catalog, own, bills, { date: TODAY })
    expect(audit.scope).toBe('wallet')
    expect(
      audit.bills.some((b) => b.cardId !== null && fee(b.cardId) > 0),
    ).toBe(true)
    expect(billsFeesText(catalog, audit)).toBeNull()
  })
})

describe("the page's saved bills", () => {
  const known = new Map(
    billChoices(catalog).flatMap((g) => g.items.map((i) => [i.key, i])),
  )

  test('keep only bills still offered, once each, with a usable amount', () => {
    expect(
      savedBills(
        [
          { key: 'netflix', monthly: 20 },
          { key: 'netflix', monthly: 30 },
          { key: 'gone-store', monthly: 10 },
          { key: 'verizon', monthly: -5 },
          { key: 'category:insurance', monthly: 'lots' },
          'junk',
        ],
        known,
      ),
    ).toEqual([
      { key: 'netflix', monthly: 20 },
      { key: 'verizon', monthly: null },
      { key: 'category:insurance', monthly: null },
    ])
  })
})
