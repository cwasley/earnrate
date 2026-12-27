import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { resolveSpendLines, spendLineFor } from '../../src/engine/simulate.ts'
import {
  gapText,
  walletReport,
  type ReportInput,
} from '../../src/engine/wallet-report.ts'
import { decodeReport, encodeReport } from '../../site/rate/link.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-27'
const EVERYDAY = 'amex-blue-cash-everyday'

describe('#73 one kind of spending typed twice is one line', () => {
  type Spend = [string, number][]
  const linesOf = (spend: Spend) =>
    resolveSpendLines(
      catalog,
      spend.map(([what, n]) => spendLineFor(catalog, what, n)),
    )
  const shown = (spend: Spend) =>
    linesOf(spend).map((l) => [l.label, l.monthly])
  const card: ReportInput = {
    cards: [{ id: EVERYDAY, picks: {} }],
    memberships: [],
    valuations: {},
  }
  const gaps = (spend: Spend) =>
    walletReport(
      catalog,
      card,
      DATE,
      { lines: linesOf(spend), typical: false },
      'test',
    ).gaps

  goldenTest('#73a the gap counts all of it, once', () => {
    const once = gaps([['restaurants', 1000]])
    expect(once).toHaveLength(1)
    expect(once[0]?.spend).toBe(12000)
    for (const spend of [
      [
        ['dining', 100],
        ['restaurants', 900],
      ],
      [
        ['restaurants', 900],
        ['eating out', 100],
      ],
      [
        ['dining', 100],
        ['restaurants in chicago', 900],
      ],
    ] satisfies Spend[])
      expect(gaps(spend).map((g) => gapText(catalog, g))).toEqual(
        once.map((g) => gapText(catalog, g)),
      )
  })

  goldenTest('#73b the first place and other lines are kept', () => {
    expect(
      shown([
        ['dining', 100],
        ['groceries', 300],
        ['restaurants', 900],
        ['supermarkets', 50],
        ['netflix', 20],
        ['netflix.com', 10],
      ]),
    ).toEqual([
      ['Restaurants', 1000],
      ['Supermarkets', 350],
      ['Netflix', 30],
    ])
  })

  goldenTest('#73c streaming with and without its store is one line', () => {
    expect(
      shown([
        ['Streaming (Netflix)', 40],
        ['streaming', 20],
      ]),
    ).toEqual([['Streaming services', 60]])
  })

  goldenTest('#73d purchases that only share a name keep their own', () => {
    const spend: Spend = [
      ['target.com', 100],
      ['target', 900],
    ]
    expect(shown(spend)).toEqual([
      ['target.com', 100],
      ['Target', 900],
    ])
    expect(shown([...spend].reverse())).toEqual([
      ['Target', 900],
      ['target.com', 100],
    ])
    expect(
      shown([
        ['travel', 100],
        ['other travel', 200],
      ]),
    ).toEqual([
      ['Travel', 100],
      ['Other travel', 200],
    ])
  })

  goldenTest('#73e a report link made with both opens with one', () => {
    const [line] = linesOf([['dining', 100]])
    if (!line) throw new Error('no line')
    const opened = decodeReport(
      catalog,
      encodeReport(catalog, {
        input: card,
        lines: [line, { ...line, monthly: 900 }],
      }),
    )
    if (!opened.ok) throw new Error(opened.message)
    expect(opened.link.lines?.map((l) => [l.label, l.monthly])).toEqual([
      ['Restaurants', 1000],
    ])
  })
})
