import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { feeCheckBasis, feeCheckView } from '../../src/engine/fee-check.ts'
import {
  simulateSingles,
  typicalSpendLines,
} from '../../src/engine/simulate.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

const goldenTest = test
const X5 = 'credit-one-platinum-x5'
const STARTS = ['2026-12-14', '2027-01-01', '2027-06-15']
const FIRSTS = Array.from(
  { length: 12 },
  (_, i) => `2027-${String(i + 1).padStart(2, '0')}-01`,
)

let catalog: Catalog
beforeAll(async () => {
  catalog = await loadCatalog()
})

const cardOf = (id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(`${id} isn't in the catalog`)
  return card
}

const typicalYear = (id: string, start: string) => {
  const [sim] = simulateSingles(
    catalog,
    [cardOf(id)],
    typicalSpendLines(catalog),
    {
      filters: {
        kind: 'any',
        business: false,
        noAnnualFee: false,
        issuer: null,
        includeClosed: false,
      },
      memberships: [],
      valuations: {},
      start,
      parts: true,
    },
  )
  if (!sim) throw new Error(`no simulation for ${id}`)
  return sim
}

const atFive = (id: string, start: string) =>
  typicalYear(id, start)
    .lines.flatMap((l) => l.parts ?? [])
    .filter((p) => Math.abs(p.returnPct - 5) < 1e-6)
    .reduce((sum, p) => sum + p.spend, 0)

const feeFigure = (id: string, start: string) => {
  const basis = feeCheckBasis(catalog, cardOf(id), start)
  if (basis === null) throw new Error(`${id} has no fee section`)
  const v = feeCheckView(basis)
  return { headline: v.headline, result: v.result, covered: v.covered }
}

describe('a yearly cap counts once in a typical year', () => {
  goldenTest.each(STARTS)(
    'the Platinum X5 earns 5% on at most $5,000 a year combined (start %s)',
    (start) => {
      expect(atFive(X5, start)).toBeLessThanOrEqual(5000 + 0.01)
      expect(atFive(X5, start)).toBeCloseTo(5000, 2)
    },
  )

  goldenTest(
    "the Platinum X5's fee figure doesn't depend on the start date",
    () => {
      const figures = STARTS.map((s) => feeFigure(X5, s))
      expect(figures[0]).toEqual({
        headline: 'Covers its $95 fee',
        result: '$55 ahead',
        covered: 150,
      })
      for (const f of figures) expect(f).toEqual(figures[0])
    },
  )

  goldenTest(
    "the Platinum X5's typical year is the same from the 1st of any month",
    () => {
      const nets = FIRSTS.map((s) => typicalYear(X5, s).net)
      for (const n of nets) expect(n).toBeCloseTo(nets[0] ?? 0, 2)
    },
  )
})
