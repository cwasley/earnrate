import { describe, expect, test } from 'vitest'
import { cruiseLineProblems } from '../src/data/cruise-integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import {
  ITINERARIES,
  itineraryCurrency,
  onboardAccount,
  onboardBill,
} from '../src/engine/cruise-lines.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { CruiseLine } from '../src/schema/cruise-lines.ts'

const catalog = await loadCatalog()

const withLine = (change: (line: CruiseLine) => void): Catalog => {
  const copy = structuredClone(catalog)
  const line = copy.cruiseLines?.find((l) => l.line === 'holland-america')
  if (line === undefined) throw new Error('holland-america missing')
  change(line)
  return copy
}

describe("a cruise line's onboard account", () => {
  test('one currency, charged at the end, a hold per person per day', () => {
    expect(onboardAccount(catalog, 'holland-america')).toMatchObject({
      billing: { kind: 'one', currency: 'USD' },
      charged: 'at-end',
      hold: { amount: 30, currency: 'USD', per: 'person-day' },
    })
  })

  test('Royal Caribbean has two initial hold quotes and no agreed amount', () => {
    const account = onboardAccount(catalog, 'royal-caribbean')
    expect(account?.hold).toBeNull()
    expect(account?.holdSources).toEqual([
      {
        url: 'https://www.royalcaribbean.com/faq/questions/seapass-onboard-spending-account',
        quote:
          'an initial $100 pending charge or authorization on their credit card',
      },
      {
        url: 'https://www.royalcaribbean.com/faq/questions/will-holds-be-placed-on-my-credit-card',
        quote:
          'an initial $99.75 USD pending charge or authorization on their credit card',
      },
    ])
  })

  test('a maximum hold says so', () => {
    expect(onboardAccount(catalog, 'norwegian-cruise-line')?.hold).toEqual({
      amount: 300,
      currency: 'USD',
      up_to: true,
    })
  })

  test("by itinerary, in the line's own words", () => {
    const msc = onboardAccount(catalog, 'msc-cruises')?.billing
    expect(msc?.kind).toBe('by-itinerary')
    if (msc?.kind !== 'by-itinerary') return
    expect(msc.currencies.map((c) => c.currency)).toEqual(['EUR', 'USD', 'GBP'])
    expect(msc.currencies[2]?.where).toEqual([
      'cruises departing from Southampton',
    ])
  })

  test('a currency for some itineraries beside the usual one', () => {
    expect(onboardAccount(catalog, 'princess-cruises')?.billing).toEqual({
      kind: 'by-itinerary',
      currencies: [
        { currency: 'USD', where: null },
        { currency: 'AUD', where: ['select Australian-based itineraries'] },
      ],
    })
  })

  test("billed in the ship's own currency", () => {
    expect(onboardAccount(catalog, 'carnival')?.billing).toEqual({
      kind: 'ship',
    })
  })

  test("names where the bill's currency comes from", () => {
    expect(onboardAccount(catalog, 'royal-caribbean')?.billingSources).toEqual([
      {
        url: 'https://www.royalcaribbean.com/faq/questions/seapass-onboard-spending-account',
        quote: 'Please note all onboard prices are in USD.',
      },
    ])
  })

  test("what a line doesn't state is null", () => {
    expect(onboardAccount(catalog, 'cunard')).toEqual({
      line: 'cunard',
      billing: null,
      charged: null,
      hold: null,
      billingSources: [],
      chargedSources: [],
      holdSources: [],
    })
    expect(onboardAccount(catalog, 'disney-cruise-line')?.hold).toBeNull()
  })

  test('a line the file leaves out is null', () => {
    expect(onboardAccount(catalog, 'royal-caribbean-island')).toBeNull()
  })

  test('every cruise line in the merchant data is listed', () => {
    const listed = new Set(catalog.cruiseLines?.map((l) => l.line))
    const cruises = catalog.merchants.seed
      .filter((m) => m.category === 'travel.cruise')
      .map((m) => m.id)
    expect(cruises.filter((id) => !listed.has(id))).toEqual([])
  })
})

describe("the bill's currency for a trip", () => {
  const bill = (line: string, from: string, ports: string[]) =>
    onboardBill(catalog, line, from, ports)?.currency ?? null

  test('one currency on every sailing, with its quote', () => {
    expect(onboardBill(catalog, 'royal-caribbean', 'US', ['BS'])).toEqual({
      currency: 'USD',
      sources: [
        {
          url: 'https://www.royalcaribbean.com/faq/questions/seapass-onboard-spending-account',
          quote: 'Please note all onboard prices are in USD.',
        },
      ],
    })
    expect(onboardBill(catalog, 'carnival', 'US', ['BS'])?.currency).toBeNull()
    expect(
      onboardBill(catalog, 'carnival', 'US', ['BS'])?.sources,
    ).toHaveLength(1)
    expect(bill('cunard', 'GB', ['FR'])).toBeNull()
  })

  test.each([
    ['msc-cruises', 'IT', ['ES', 'FR'], 'EUR'],
    ['msc-cruises', 'DE', ['NO', 'DK'], 'EUR'],
    ['msc-cruises', 'US', ['BS', 'MX'], 'USD'],
    ['msc-cruises', 'US', ['BM'], 'USD'],
    // From Martinique it could be the Antilles' euros or the Caribbean's.
    ['msc-cruises', 'MQ', ['LC', 'BB'], null],
    // From the U.K. it may be Southampton's pounds.
    ['msc-cruises', 'GB', ['NO'], null],
    // Lisbon isn't clearly any itinerary MSC names.
    ['msc-cruises', 'IT', ['PT'], null],
    // A Caribbean port in the Antilles could be either.
    ['msc-cruises', 'US', ['BS', 'GP'], null],
    ['msc-cruises', 'IT', ['US'], null],
    ['explora-journeys', 'IT', ['GR'], 'EUR'],
    ['explora-journeys', 'US', ['BS', 'MX'], 'USD'],
    ['explora-journeys', 'US', ['CA'], 'USD'],
    ['explora-journeys', 'GR', ['BS'], null],
    // From Iberia or Western Europe it may be a crossing, in dollars.
    ['explora-journeys', 'PT', ['ES'], null],
    ['explora-journeys', 'GB', ['FR'], null],
    ['princess-cruises', 'US', ['MX'], 'USD'],
    ['princess-cruises', 'AU', ['NZ'], null],
    ['princess-cruises', 'US', ['AU'], null],
  ])('%s from %s to %j: %s', (line, from, ports, currency) => {
    expect(bill(line, from, ports)).toBe(currency)
  })

  test('words with no places on file settle nothing', () => {
    expect(
      itineraryCurrency(
        [
          { currency: 'EUR', where: ['Mediterranean'] },
          { currency: 'USD', where: ['Somewhere new'] },
        ],
        'IT',
        ['GR'],
      ),
    ).toBeNull()
  })

  test('every itinerary in the data has its places', () => {
    const words = (catalog.cruiseLines ?? []).flatMap((l) =>
      (l.billed_in ?? []).flatMap((b) => b.where ?? []),
    )
    expect(words.filter((w) => ITINERARIES[w] === undefined)).toEqual([])
  })
})

describe("data/cruise-lines.yaml's integrity", () => {
  test('passes as written', () => {
    expect(cruiseLineProblems(catalog)).toEqual([])
  })

  test('refuses a hold no quote states', () => {
    const c = withLine((l) => {
      if (l.hold) l.hold.amount = 40
    })
    expect(cruiseLineProblems(c)).toContain(
      'cruise-lines.yaml holland-america: no hold quote states $40',
    )
  })

  test('refuses a per-day hold no quote says is per day', () => {
    const c = withLine((l) => {
      l.evidence = l.evidence.map((e) =>
        e.rule === 'hold' ? { ...e, quote: 'a hold of $30 is placed' } : e,
      )
    })
    expect(cruiseLineProblems(c)).toContain(
      'cruise-lines.yaml holland-america: no hold quote says per person per day',
    )
  })

  test.each([
    'At the end of your cruise, you can retrieve a final statement from the Navigator app',
    'your account will be closed automatically at the end of the cruise',
    'may be settled in cash or with a major credit card before disembarking the ship',
    'the bill with your credit card receipt will be delivered to your accommodation the day before disembarkation',
    'If all purchases are correct, they will automatically be billed to the credit card.',
  ])('refuses an at-end charge no quote times: %s', (quote) => {
    const c = withLine((l) => {
      l.evidence = l.evidence.map((e) =>
        e.rule === 'charged' ? { ...e, quote } : e,
      )
    })
    expect(cruiseLineProblems(c)).toContain(
      'cruise-lines.yaml holland-america: no charged quote says at-end',
    )
  })

  test.each([
    'The credit card is not charged until the end of the cruise.',
    'Payment is not taken from your account until it is finally settled on the day of disembarkation.',
    'will be automatically charged to the card on file on disembarkation day',
  ])('takes an at-end charge a quote times: %s', (quote) => {
    const c = withLine((l) => {
      l.evidence = l.evidence.map((e) =>
        e.rule === 'charged' ? { ...e, quote } : e,
      )
    })
    expect(cruiseLineProblems(c)).toEqual([])
  })

  test('refuses a hold per account no quote says is per account', () => {
    const c = structuredClone(catalog)
    const ncl = c.cruiseLines?.find((l) => l.line === 'norwegian-cruise-line')
    if (ncl?.hold) ncl.hold.per = 'account'
    expect(cruiseLineProblems(c)).toContain(
      'cruise-lines.yaml norwegian-cruise-line: no hold quote says per account',
    )
    const quote = ncl?.evidence.find((e) => e.rule === 'hold')
    if (quote) quote.quote = 'a hold of up to $300 per stateroom'
    expect(cruiseLineProblems(c)).toEqual([])
  })

  test('refuses a currency without a quote', () => {
    const c = withLine((l) => {
      l.billed_in = [{ currency: 'EUR' }]
    })
    expect(cruiseLineProblems(c)).toEqual(
      expect.arrayContaining([
        'cruise-lines.yaml holland-america: no quote says it bills in EUR',
        "cruise-lines.yaml holland-america evidence: 'billed_in.USD' isn't a fact on file",
      ]),
    )
  })

  test("refuses an itinerary the line's quotes don't name", () => {
    const c = structuredClone(catalog)
    const msc = c.cruiseLines?.find((l) => l.line === 'msc-cruises')
    msc?.billed_in?.[0]?.where?.push('Baltic')
    expect(cruiseLineProblems(c)).toContain(
      "cruise-lines.yaml msc-cruises: no EUR quote names 'Baltic'",
    )
  })

  test('refuses a line with nothing on file and no todo', () => {
    const c = structuredClone(catalog)
    const cunard = c.cruiseLines?.find((l) => l.line === 'cunard')
    if (cunard) delete cunard.todo
    expect(cruiseLineProblems(c)).toContain(
      'cruise-lines.yaml cunard: no facts and no todo saying why',
    )
  })

  test('refuses a line that is not a cruise merchant', () => {
    const c = withLine((l) => {
      l.line = 'costco-travel'
    })
    expect(cruiseLineProblems(c)).toContain(
      'cruise-lines.yaml costco-travel: not a cruise line in the merchant data',
    )
  })
})
