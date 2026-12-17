import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { purchaseTally } from '../src/engine/spend-tally.ts'
import type { Channel } from '../src/engine/types.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

let catalog: Catalog
beforeAll(async () => {
  catalog = await loadCatalog()
})

const date = '2026-11-19'
const gold = 'amex-gold'
const platinum = 'amex-platinum'
const blue = 'amex-blue-cash-everyday'
const double = 'citi-double-cash'
const freedom = 'chase-freedom-unlimited'
const apple = 'apple-card'
const wallet = (...cards: unknown[]) =>
  WalletSchema.parse({
    cards: cards.map((card) =>
      typeof card === 'string' ? { id: card } : card,
    ),
  })

function purchase(
  before: Wallet,
  cardId: string,
  store: string,
  amount: number,
  country = 'US',
  channel: Channel | null = null,
) {
  const merchant = resolvePlace(catalog, store, channel)
  const booked = bookPurchase(
    catalog,
    before,
    { cardId, merchant: store, amount, date, channel },
    merchant,
    country,
  )
  return {
    event: 'personal' as const,
    before,
    cardId,
    merchant,
    amount,
    amountKind: 'gross' as const,
    booked,
    country,
    payment: null,
    date,
    day: date,
    quality: 'known' as const,
  }
}

describe('the charge and the cards that funded it', () => {
  test('a checkout balance can cover the entire purchase', () => {
    const input = purchase(wallet(gold), gold, 'Uber', 8.35)
    expect(purchaseTally(catalog, input)).toEqual({
      cardId: gold,
      day: date,
      kind: 'transit.rideshare',
      spentCents: 0,
      earnedCents: 0,
      bestCents: 0,
      bestCardId: null,
      skip: 'credit',
      credits: { [gold]: 835 },
    })
  })

  test('the restaurant cap applies to the charge after Uber Cash', () => {
    const before = wallet({
      id: gold,
      cap_usage: { restaurants: { period: '2026', spent: 49990 } },
    })
    const input = purchase(before, gold, 'Uber Eats', 20)
    expect(input.booked.cap).toMatchObject({ before: 49990, after: 50000 })
    expect(purchaseTally(catalog, input)).toMatchObject({
      spentCents: 1000,
      earnedCents: 40,
      bestCents: 40,
      skip: 'credit',
      credits: { [gold]: 1000 },
    })
  })

  test('only the unused amounts come off, once, on a third card', () => {
    const before = wallet(blue, platinum, {
      id: gold,
      credit_usage: { 'uber-cash': { period: '2026-11', used: 3.25 } },
    })
    const input = purchase(before, blue, 'Uber', 31.75)
    const expected = {
      spentCents: 1000,
      earnedCents: 10,
      bestCents: 10,
      skip: 'credit',
      credits: { [gold]: 675, [platinum]: 1500 },
    }
    expect(purchaseTally(catalog, input)).toMatchObject(expected)
    expect(
      purchaseTally(catalog, { ...input, amount: 10, amountKind: 'net' }),
    ).toMatchObject(expected)
  })

  test('a stale credit still reduces the charge alongside a current one', () => {
    const before = wallet(blue, gold, {
      id: platinum,
      credit_usage: { 'uber-cash': { period: '2026-12', used: 2 } },
    })
    const input = purchase(before, blue, 'Uber', 32)
    expect(input.booked.credits.map((c) => c.cardId)).toEqual([gold])
    expect(input.booked.stale).toMatchObject([{ kind: 'credit' }])
    expect(
      purchaseTally(catalog, { ...input, day: '2026-10-31' }),
    ).toMatchObject({
      day: '2026-10-31',
      spentCents: 700,
      earnedCents: 7,
      credits: { [platinum]: 1500, [gold]: 1000 },
      skip: 'credit',
    })
  })

  test('a statement credit leaves the full charge earning rewards', () => {
    const before = wallet({ id: platinum, enrolled: ['lululemon'] }, double)
    expect(
      purchaseTally(catalog, purchase(before, platinum, 'lululemon', 80)),
    ).toMatchObject({
      spentCents: 8000,
      earnedCents: 80,
      bestCents: 80,
      bestCardId: null,
      skip: 'credit',
      credits: { [platinum]: 7500 },
    })
  })

  test('Disney+ abroad excludes the US reimbursement and compares net rewards', () => {
    const before = wallet({ id: blue, enrolled: ['disney-streaming'] }, gold)
    const input = purchase(before, blue, 'Disney+ abroad', 20)
    expect(purchaseTally(catalog, input)).toMatchObject({
      earnedCents: -34,
      bestCardId: gold,
      skip: null,
      credits: {},
    })
  })

  test.each([false, true])(
    'Uber abroad excludes US checkout cash (stale %s)',
    (stale) => {
      const before = wallet({
        id: gold,
        credit_usage: {
          'uber-cash': { period: stale ? '2026-12' : '2026-11', used: 2 },
        },
      })
      const input = purchase(before, gold, 'Uber abroad', 20)
      expect(purchaseTally(catalog, input)).toMatchObject({
        spentCents: 2000,
        skip: null,
        credits: {},
      })
    },
  )

  test.each([0, 2000])(
    'Uber abroad skips the comparison like GB with $%i toward the Gold welcome bonus',
    (spent) => {
      const before = wallet(
        { id: gold, bonus: { opened: '2026-11-01', spent } },
        'capital-one-venture-x',
      )
      const abroad = purchase(before, gold, 'Uber abroad', 8)
      const gb = purchase(before, gold, 'Uber', 8, 'GB')
      const tally = purchaseTally(catalog, abroad)
      expect(tally).toEqual(purchaseTally(catalog, gb))
      expect(tally).toMatchObject({
        spentCents: 800,
        earnedCents: 8,
        bestCents: 8,
        bestCardId: null,
        skip: 'bonus',
        credits: {},
      })
    },
  )

  test('a subscription reimbursement counts without a usage booking', () => {
    const input = purchase(
      wallet(platinum, double),
      platinum,
      'Walmart+',
      12.95,
    )
    expect(input.booked.credits).toEqual([])
    expect(purchaseTally(catalog, input)).toMatchObject({
      spentCents: 1295,
      earnedCents: 13,
      bestCents: 13,
      bestCardId: null,
      skip: 'credit',
      credits: { [platinum]: 1295 },
    })
  })

  test('Disney+ and Hulu share one subscription allowance for the booking month', () => {
    const before = wallet({ id: platinum, enrolled: ['digital-entertainment'] })
    const disney = purchase(before, platinum, 'Disney+', 20)
    const hulu = purchase(disney.booked.wallet, platinum, 'Hulu', 20)
    for (const input of [disney, hulu]) {
      expect(
        purchaseTally(catalog, { ...input, day: '2026-10-31' }),
      ).toMatchObject({
        skip: 'credit',
        credits: { [platinum]: 2000 },
        subscription: {
          creditId: 'digital-entertainment',
          period: '2026-11',
          limitCents: 2500,
        },
      })
    }
  })

  test('a skipped subscription credit leaves the comparison available', () => {
    const before = wallet(
      { id: platinum, skipped_credits: ['walmart-plus'] },
      double,
    )
    expect(
      purchaseTally(catalog, purchase(before, platinum, 'Walmart+', 12.95)),
    ).toMatchObject({ skip: null, bestCardId: double, credits: {} })
  })

  test('a stale statement credit is still known on a net charge', () => {
    const before = wallet({
      id: platinum,
      enrolled: ['lululemon'],
      credit_usage: { lululemon: { period: '2027-Q1', used: 2 } },
    })
    const input = purchase(before, platinum, 'lululemon', 80)
    expect(input.booked.stale).toMatchObject([{ kind: 'credit' }])
    expect(
      purchaseTally(catalog, { ...input, amountKind: 'net' }),
    ).toMatchObject({
      spentCents: 8000,
      earnedCents: 80,
      skip: 'credit',
      credits: { [platinum]: 7500 },
    })
  })

  test('a net tap never recreates a stale checkout balance', () => {
    const before = wallet({
      id: gold,
      credit_usage: { 'uber-cash': { period: '2026-12', used: 2 } },
    })
    const input = purchase(before, gold, 'Uber', 7)
    expect(input.booked.stale).toMatchObject([{ kind: 'credit' }])
    expect(
      purchaseTally(catalog, { ...input, amountKind: 'net' }),
    ).toMatchObject({
      spentCents: 700,
      earnedCents: 7,
      bestCents: 7,
      skip: 'credit',
      credits: {},
    })
  })
})

describe('ordinary earnings at booking', () => {
  test('a valid purchase with no counter change retains a sub-nudge gain', () => {
    const input = purchase(wallet(freedom, double), freedom, 'Target', 10)
    expect(input.booked.wallet).toEqual(input.before)
    expect(purchaseTally(catalog, input)).toEqual({
      day: date,
      cardId: freedom,
      kind: 'superstore',
      spentCents: 1000,
      earnedCents: 15,
      bestCents: 20,
      bestCardId: double,
      skip: null,
      credits: {},
    })
  })

  test.each([
    [0.24, 0, 0],
    [0.25, 0, 1],
    [0.5, 1, 1],
    [0.75, 1, 2],
  ])(
    'rounds each eligible reward at the half cent on $%s',
    (amount, earnedCents, bestCents) => {
      const input = purchase(wallet(blue, double), blue, 'Target', amount)
      expect(purchaseTally(catalog, input)).toMatchObject({
        earnedCents,
        bestCents,
      })
    },
  )

  test('PayPal evaluates a logged Costco charge at the online rate unless paid in store', () => {
    const paypal = 'paypal-cashback-mastercard'
    const before = wallet(paypal, double)
    const input = purchase(before, paypal, 'Costco', 80)
    expect(
      purchaseTally(catalog, { ...input, payment: 'paypal' }),
    ).toMatchObject({
      earnedCents: 240,
      bestCents: 240,
      bestCardId: paypal,
    })
    expect(
      purchaseTally(catalog, {
        ...input,
        payment: 'paypal',
        channel: 'in_store',
      }),
    ).toMatchObject({ earnedCents: null })
    const typed = purchase(before, paypal, 'Costco in store', 80)
    expect(
      purchaseTally(catalog, { ...typed, payment: 'paypal' }),
    ).toMatchObject({
      earnedCents: null,
    })
  })

  test('only a known tap gets Apple Pay', () => {
    const input = purchase(wallet(apple, freedom), apple, 'Target', 100)
    expect(purchaseTally(catalog, input)).toMatchObject({
      earnedCents: 100,
      bestCents: 150,
      bestCardId: freedom,
    })
    expect(
      purchaseTally(catalog, { ...input, payment: 'apple-pay' }),
    ).toMatchObject({
      earnedCents: 200,
      bestCents: 200,
      bestCardId: apple,
    })
  })

  test.each(['US', 'GB'])(
    'matches eligible pre-booking ranks and point values in %s',
    (country) => {
      const before = { ...wallet(double, gold), valuations: { MR: 1.25 } }
      const input = purchase(before, double, 'Whole Foods', 100, country)
      const { ranked } = recommend(
        catalog,
        before,
        {
          merchant: input.merchant.input,
          amount: input.amount,
          date,
          country,
          channel: null,
        },
        input.merchant,
        { credits: false, today: date },
      )
      expect(purchaseTally(catalog, input)).toMatchObject({
        earnedCents: country === 'US' ? 200 : -100,
        bestCents: country === 'US' ? 500 : 125,
        bestCardId: gold,
      })
      for (const row of ranked) {
        const tally = purchaseTally(
          catalog,
          purchase(before, row.cardId, 'Whole Foods', 100, country),
        )
        expect(row.earned).toBe(
          tally?.earnedCents == null ? null : tally.earnedCents / 100,
        )
      }
    },
  )

  test('uses the cap before the purchase, without mutating inputs', () => {
    const id = 'amex-blue-cash-preferred'
    const before = wallet(
      { id, cap_usage: { 'us-supermarkets': { period: '2026', spent: 5990 } } },
      double,
    )
    const input = purchase(before, id, 'Whole Foods', 20)
    const original = structuredClone({ input, catalog })
    expect(purchaseTally(catalog, input)).toMatchObject({
      earnedCents: 70,
      bestCents: 70,
      bestCardId: id,
    })
    expect({ input, catalog }).toEqual(original)
  })

  test('honors channel and network acceptance', () => {
    const before = wallet(blue, double, freedom)
    const at = (store: string, channel: Channel) =>
      purchaseTally(
        catalog,
        purchase(before, freedom, store, 100, 'US', channel),
      )
    expect(at('Walmart', 'online')?.bestCardId).toBe(blue)
    expect(at('Walmart', 'in_store')?.bestCardId).toBe(double)
    expect(at('Costco', 'in_store')?.bestCardId).toBe(freedom)
  })
})

describe('classification and eligibility', () => {
  test('no card is best when every reward is spendable only at another brand', () => {
    const gap = 'barclays-gap-encore-mastercard'
    const before = wallet(gap, 'tjx-rewards-platinum-mastercard')
    expect(
      purchaseTally(catalog, purchase(before, gap, 'Chipotle', 100)),
    ).toMatchObject({
      earnedCents: 0,
      bestCents: 0,
      bestCardId: null,
      skip: 'unknown',
    })
  })

  test('a behind-pace TJX welcome bonus leaves no best card for Gap at Chipotle', () => {
    const gap = 'barclays-gap-encore-mastercard'
    const before = wallet(gap, {
      id: 'tjx-rewards-platinum-mastercard',
      bonus: { opened: '2026-11-01', by: '2026-12-01', spend: 500, spent: 0 },
    })
    expect(
      purchaseTally(catalog, purchase(before, gap, 'Chipotle', 100)),
    ).toMatchObject({
      earnedCents: 0,
      bestCents: 0,
      bestCardId: null,
      skip: 'bonus',
    })
  })

  test('a subscription credit on another card skips comparison without counting as received', () => {
    const input = purchase(wallet(platinum, double), double, 'Walmart+', 12.95)
    expect(purchaseTally(catalog, input)).toMatchObject({
      earnedCents: 26,
      bestCents: 26,
      bestCardId: null,
      skip: 'credit',
      credits: {},
    })
  })

  test('only crossing a tracked milestone skips the ordinary reward comparison', () => {
    const id = 'chase-ihg-one-rewards'
    const before = wallet(
      {
        id,
        milestone_usage: { 'spend-15k': { period: '2026', spent: 14950 } },
      },
      double,
    )
    const tally = (amount: number) =>
      purchaseTally(catalog, purchase(before, id, 'Chipotle', amount))
    expect(tally(20)).toMatchObject({ skip: null, bestCardId: double })
    expect(tally(100)).toMatchObject({
      earnedCents: 150,
      bestCents: 150,
      bestCardId: null,
      skip: 'bonus',
    })
    expect(
      purchaseTally(catalog, purchase(before, double, 'Chipotle', 100)),
    ).toMatchObject({ bestCardId: null, skip: 'bonus' })
  })

  test('a welcome bonus or guess skips the comparison but keeps earnings', () => {
    const before = wallet(
      { id: double, bonus: { opened: '2026-11-01', spent: 100 } },
      gold,
    )
    const input = purchase(before, double, 'Whole Foods', 20)
    const guess = purchase(wallet(double, gold), double, 'Groceries', 20)
    const kept = { earnedCents: 40, bestCents: 40, bestCardId: null }
    expect(purchaseTally(catalog, input)).toMatchObject({
      ...kept,
      skip: 'bonus',
    })
    expect(
      purchaseTally(catalog, { ...guess, quality: 'guess' }),
    ).toMatchObject({
      ...kept,
      skip: 'guess',
      kind: 'grocery.supermarket',
    })
  })

  test('provisional Everything else stays distinct from a classified purchase', () => {
    const input = purchase(wallet(blue, double), blue, 'Everything else', 20)
    expect(purchaseTally(catalog, input)).toMatchObject({
      kind: 'other',
      skip: null,
    })
    expect(
      purchaseTally(catalog, { ...input, quality: 'unknown' }),
    ).toMatchObject({
      kind: 'unknown',
      earnedCents: 20,
      bestCents: 20,
      skip: 'unknown',
    })
  })

  test('a large phone purchase follows the ranked category unless specified as a bill', () => {
    const device = purchase(wallet(double), double, 'phone', 1200)
    const bill = purchase(wallet(double), double, 'phone bill', 1200)
    expect(purchaseTally(catalog, device)?.kind).toBe('electronics')
    expect(purchaseTally(catalog, bill)?.kind).toBe('phone')
    expect(
      purchaseTally(catalog, { ...device, event: 'history', amountKind: 'net' })
        ?.kind,
    ).toBe('electronics')
  })

  test('only the dedicated store maps to the separate retail row', () => {
    const at = (store: string) =>
      purchaseTally(catalog, purchase(wallet(blue), blue, store, 20))
    expect(at('Amazon')?.kind).toBe('row:online-store')
    expect(at('Online retail')?.kind).toBe('online_retail')
  })

  test('only stable keys survive a private label or unrecognized category', () => {
    const input = purchase(
      wallet({ id: blue, checkout_label: 'Private alias' }),
      blue,
      'A private place',
      7,
    )
    const merchant = {
      ...input.merchant,
      source: 'caller' as const,
      category: 'Free text',
    }
    expect(purchaseTally(catalog, { ...input, merchant })).toEqual({
      cardId: blue,
      day: date,
      kind: 'unknown',
      spentCents: 700,
      earnedCents: 7,
      bestCents: 7,
      bestCardId: null,
      skip: 'unknown',
      credits: {},
    })
  })

  test('unranked and historical amounts have no invented reward', () => {
    const input = purchase(wallet(double), double, 'Rent', 800)
    const missing = {
      earnedCents: null,
      bestCents: null,
      bestCardId: null,
      skip: 'unknown',
    }
    expect(purchaseTally(catalog, input)).toMatchObject({
      ...missing,
      kind: 'housing',
    })
    expect(
      purchaseTally(catalog, {
        event: 'history',
        cardId: double,
        merchant: resolvePlace(catalog, 'Target', null),
        amount: 20,
        amountKind: 'net',
        day: date,
        quality: 'known',
      }),
    ).toMatchObject({ ...missing, spentCents: 2000, credits: {} })
  })

  test('only active personal purchases with a positive amount and assigned card count', () => {
    const input = purchase(wallet(double), double, 'Target', 10)
    for (const event of [
      'failed',
      'unassigned',
      'undone',
      'hypothetical',
      'partner',
      'unconfirmed-watch',
    ] as const)
      expect(purchaseTally(catalog, { ...input, event })).toBeNull()
    for (const amount of [0, -1, NaN, Infinity])
      expect(purchaseTally(catalog, { ...input, amount })).toBeNull()
    expect(purchaseTally(catalog, { ...input, cardId: blue })).toBeNull()
    expect(purchaseTally(catalog, { ...input, day: 'Free text' })).toBeNull()
    expect(
      purchaseTally(catalog, {
        ...input,
        merchant: resolvePlace(catalog, ' ', null),
      }),
    ).toBeNull()
  })
})
