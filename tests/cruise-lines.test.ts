import { describe, expect, test } from 'vitest'
import { cruiseLineProblems } from '../src/data/cruise-integrity.ts'
import { loadCatalog } from '../src/data/load.ts'
import { onboardAccount } from '../src/engine/cruise-lines.ts'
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

  test('a maximum hold says so', () => {
    expect(onboardAccount(catalog, 'norwegian-cruise-line')?.hold).toEqual({
      amount: 300,
      currency: 'USD',
      per: 'account',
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
