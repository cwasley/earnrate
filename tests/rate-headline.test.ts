import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import type { Spending } from '../src/engine/renewal.ts'
import { typicalSpendLines } from '../src/engine/simulate.ts'
import {
  reportBest,
  reportStart,
  type ReportInput,
} from '../src/engine/wallet-report.ts'
import {
  amountText,
  comparisonRows,
  rateHeadline,
} from '../site/rate/picture-text.ts'
import { TODAY } from './golden/fixtures.ts'

const catalog = await loadCatalog()
const typical: Spending = { lines: typicalSpendLines(catalog), typical: true }
const fees = { annualFees: 1690, membershipFees: 0 }
const MINUS = /[−-]\$/

describe("/rate's headline figure, never below zero", () => {
  test('cards that earn more than their fees lead with what they net', () => {
    const h = rateHeadline({
      net: 412,
      range: null,
      counted: [],
      simulation: fees,
    })
    expect(h.figure).toBe('$412')
    expect(h.per).toBe(' a year in rewards, after fees')
    expect(h.upTo).toBeNull()
  })

  test('below zero, it leads with what every credit used would make', () => {
    const h = rateHeadline({
      net: -708,
      range: { low: -708, high: 3124 },
      counted: [],
      simulation: fees,
    })
    expect(h.figure).toBe('Up to $3,124')
    expect(h.per).toBe(' a year if you use every credit, after fees')
    expect(h.upTo).toBeNull()
    expect(
      rateHeadline(
        {
          net: -708,
          range: { low: -708, high: 3124 },
          counted: [],
          simulation: fees,
        },
        'neutral',
      ).per,
    ).toBe(' a year if every credit is used, after fees')
  })

  test('when even that is below zero, or there are no credits, the year’s rewards with the fees named', () => {
    for (const range of [null, { low: -900, high: -100 }]) {
      const h = rateHeadline({
        net: -900,
        range,
        counted: [],
        simulation: fees,
      })
      expect(h.figure).toBe('$790')
      expect(h.per).toBe(' a year in rewards, before $1,690 in fees')
    }
    expect(
      rateHeadline({
        net: -900,
        range: null,
        counted: [null],
        simulation: fees,
      }).per,
    ).toBe(' a year in rewards and credits you use, before $1,690 in fees')
  })

  test('a row below zero says what the cards cost', () => {
    expect(amountText(-1290.4)).toBe('Costs $1,290')
    expect(amountText(698)).toBe('$698')
    expect(amountText(-0.3)).toBe('$0')
  })

  test('a real report never shows a minus figure, in its headline or its rows', () => {
    const inputs: ReportInput[] = [
      {
        cards: [
          { id: 'amex-platinum', picks: {} },
          { id: 'chase-sapphire-reserve', picks: {} },
        ],
        memberships: [],
        valuations: {},
      },
      {
        cards: [{ id: 'citi-double-cash', picks: {} }],
        memberships: [],
        valuations: {},
      },
    ]
    for (const given of inputs) {
      const start = reportStart(catalog, given, TODAY, typical)
      expect(rateHeadline(start).figure).not.toMatch(MINUS)
      const best = reportBest(catalog, given, TODAY, typical)
      for (const voice of ['you', 'neutral'] as const)
        for (const r of comparisonRows(start, best, (id) => id, voice))
          expect(amountText(r.value ?? 0)).not.toMatch(MINUS)
    }
  })
})
