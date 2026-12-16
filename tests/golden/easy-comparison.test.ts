import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import { easyMode } from '../../src/engine/easy-mode.ts'
import type { ResolvedLine } from '../../src/engine/simulate.ts'
import {
  categoryResolution,
  resolvePlace,
} from '../../src/merchants/resolve.ts'
import { RuleSchema, type Card } from '../../src/schema/card.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const catalog = await loadCatalog()
const start = '2026-07-12'
const basis = 'edited' as const
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })

function category(id: string, monthly = 100): ResolvedLine {
  return { label: id, monthly, merchant: categoryResolution(catalog, id, null) }
}

function product(id: string) {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

function flat(id: string, rate: number, overrides: Partial<Card> = {}): Card {
  return {
    ...product('wells-fargo-active-cash'),
    id,
    base_rate: rate,
    rules: [],
    last_verified: start,
    ...overrides,
  }
}

function bonus(id: string, rate: number) {
  return RuleSchema.parse({ id, match: { categories: [id] }, rate })
}

const limited = flat('limited', 1, {
  caps: [{ id: 'shared', amount: 100, period: 'month', then_rate: 1 }],
  rules: ['gas', 'dining'].map((id) => ({ ...bonus(id, 5), cap: 'shared' })),
})
const dining = flat('dining', 1, { rules: [bonus('dining', 4)] })
const accepted = {
  defaultId: dining.id,
  exception: { cardId: limited.id, keys: ['category:gas'] },
}

describe('Easy purchase comparisons', () => {
  test('uses the better fixed run when greedy spending exhausts a shared cap early', () => {
    const result = easyMode(
      { ...catalog, cards: [limited, dining] },
      wallet('dining', 'limited'),
      {
        start,
        basis,
        lines: [category('dining'), category('gas')],
        accepted: { defaultId: 'dining' },
      },
    )
    expect(result.comparison).toMatchObject({
      method: 'best',
      reference: { earned: 108, dollars: 108 },
      best: { dollars: 108, percent: 100, gap: null },
      accepted: { dollars: 60, percent: 56, gap: 48 },
    })
    expect(result.comparison?.reference.allocations).toEqual(
      result.best?.allocations,
    )
  })

  test('reconciles repeated keys, skipped indexes and signed offsets against one common reference', () => {
    const extra = flat('extra', 1, {
      annual_fee: 1000,
      yearly_points: [{ id: 'grant', points: 50000 }],
      milestones: [
        { id: 'bonus', period: 'calendar_year', points: 50000, spend: 100 },
      ],
      rules: [bonus('other', 7)],
    })
    const source = { ...catalog, cards: [extra, limited, dining] }
    const owner = wallet('dining', 'extra', 'limited')
    const lines = [
      category('dining', 37),
      category('gas', 0),
      category('dining', 63),
      category('gas', 99),
      category('other', 101),
    ]
    const options = { start, basis, lines, accepted }
    const { comparison } = easyMode(source, owner, options)
    if (!comparison?.accepted) throw new Error('Missing accepted plan')
    expect(comparison.method).toBe('flexible')
    expect(comparison.reference.earned).toBeCloseTo(156.72)
    expect(comparison.reference.dollars).toBe(157)
    expect(comparison.accepted).toMatchObject({
      dollars: 120,
      percent: 76,
      gap: 37,
      groups: [
        {
          key: 'category:dining',
          dollars: 12,
          lines: [{ index: 0 }, { index: 2 }],
        },
        { key: 'category:other', dollars: 73, lines: [{ index: 4 }] },
        { key: 'category:gas', dollars: -48, lines: [{ index: 3 }] },
      ],
    })
    for (const choice of [comparison.best, comparison.accepted]) {
      expect(choice.dollars + (choice.gap ?? 0)).toBe(
        comparison.reference.dollars,
      )
      expect(choice.groups.reduce((s, g) => s + g.dollars, 0)).toBe(
        choice.gap ?? 0,
      )
      for (const group of choice.groups) {
        expect(group.lines.reduce((s, l) => s + l.dollars, 0)).toBe(
          group.dollars,
        )
      }
    }
    expect(comparison.accepted.groups[2]?.lines[0]?.difference).toBeCloseTo(
      -47.52,
    )
    expect(
      easyMode(source, { ...owner, cards: [...owner.cards].reverse() }, options)
        .comparison,
    ).toEqual(comparison)
  })

  test('compares direct travel with eligible site bookings only on unrestricted category lines', () => {
    const card = product('chase-sapphire-preferred')
    const owner = wallet(card.id)
    owner.valuations.UR = 1.25
    const flights = category('travel.flights')
    const named = {
      label: 'Delta',
      monthly: 100,
      merchant: resolvePlace(catalog, 'Delta Air Lines', null),
    }
    const lines = [flights, { ...flights, direct: true }, named]
    const options = { start, basis, lines }
    const before = structuredClone({ owner, options })
    const { best, comparison } = easyMode(catalog, owner, options)
    expect(best?.allocations.every((a) => a.through === null)).toBe(true)
    expect(comparison?.reference.allocations.slice(0, 3)).toMatchObject([
      {
        through: { merchant: { id: 'chase-travel-flights' } },
        best: { rule: { id: 'chase-travel' } },
      },
      { through: null },
      { through: null },
    ])
    expect(comparison?.reference.assumptions[0]).toMatchObject({
      valuation: { centsPerUnit: 1.25 },
      sourceUrls: card.source_urls,
    })
    expect(
      comparison?.reference.assumptions[0]?.evidence.map((e) => e.rule),
    ).toContain('chase-travel')
    expect(comparison?.best.gap).toBe(45)
    expect({ owner, options }).toEqual(before)
  })

  test('includes evidence for an active introductory match alongside the base rate', () => {
    const card = product('discover-it-miles')
    const owner = WalletSchema.parse({
      cards: [{ id: card.id, opened: '2026-12-01' }],
    })
    const { best, comparison } = easyMode(catalog, owner, {
      start: '2026-12-15',
      basis,
      lines: [category('other')],
    })
    for (const run of [best, comparison?.reference]) {
      const evidence = run?.assumptions[0]?.evidence.map((e) => e.rule)
      expect(evidence).toContain('base_rate')
      expect(evidence).toContain('discover-match')
    }
    const expired = easyMode(catalog, owner, {
      start: '2028-01-15',
      basis,
      lines: [category('other')],
    })
    expect(
      expired.best?.assumptions[0]?.evidence.map((e) => e.rule),
    ).not.toContain('discover-match')
  })

  test.each([
    [1.999, 10, 2, 99, null],
    [2, 10, 2, 100, null],
    [1.24, 10, 2, 62, 1],
    [1.25, 66, 16, 63, 6],
  ] as const)(
    'uses raw rewards at %d, reserving 100 for parity and dropping a zero gap',
    (rate, monthly, dollars, percent, gap) => {
      const cards = [flat('held', rate), flat('other', 2), flat('outside', 20)]
      const { comparison } = easyMode(
        { ...catalog, cards },
        wallet('outside', 'other', 'held'),
        {
          start,
          basis,
          lines: [category('other', monthly)],
          ids: ['held', 'other'],
          accepted: { defaultId: 'held' },
        },
      )
      expect(comparison).toMatchObject({
        reference: { dollars },
        accepted: { percent, gap },
      })
    },
  )

  test('allocates the difference of the displayed totals even when every individual gain rounds to zero', () => {
    const cards = [flat('one', 1), flat('two', 2)]
    const { comparison } = easyMode(
      { ...catalog, cards },
      wallet('one', 'two'),
      {
        start,
        basis,
        lines: [category('gas', 1), category('gas', 2)],
        accepted: { defaultId: 'one' },
      },
    )
    expect(comparison).toMatchObject({
      reference: { dollars: 1 },
      accepted: {
        dollars: 0,
        percent: 50,
        gap: 1,
        groups: [{ dollars: 1, lines: [{ dollars: 0 }, { dollars: 1 }] }],
      },
    })
  })

  test('suppresses a missing, zero or incomplete denominator without discarding a valid fixed run', () => {
    const options = { start, basis, lines: [category('other')] }
    const source = { ...catalog, cards: [flat('zero', 0)] }
    expect(easyMode(source, wallet('zero'), options)).toMatchObject({
      best: { earned: 0 },
      comparison: null,
    })
    expect(easyMode(source, wallet(), options).comparison).toBeNull()
    expect(
      easyMode(source, wallet('zero'), { ...options, lines: [] }).comparison,
    ).toBeNull()
    const blue = product('amex-blue-cash-preferred')
    const rule = blue.rules.find((r) => r.id === 'us-supermarkets')
    if (!rule) throw new Error(blue.id)
    const cards = [
      flat('fallback', 1),
      { ...blue, rules: [...blue.rules, { ...rule, id: 'second-cap' }] },
    ]
    const result = easyMode(
      { ...catalog, cards },
      wallet('fallback', blue.id),
      { ...options, lines: [category('grocery.supermarket', 200000)] },
    )
    expect(result.best?.mapping.defaultId).toBe('fallback')
    expect(result.comparison).toBeNull()
  })

  test('uses only contributing matches, checks freshness at the start, and keeps spending provenance separate', () => {
    const fresh = flat('fresh', 1)
    const stale = flat('stale', 2, { last_verified: '2025-01-01' })
    const pending = flat('pending', 1, {
      rules: [{ ...bonus('gas', 3), unverified: 'Pending confirmation' }],
    })
    const source = { ...catalog, cards: [fresh, pending, stale] }
    const owner = wallet('fresh', 'pending', 'stale')
    const options = {
      start,
      basis,
      lines: [category('gas'), category('other')],
      accepted: { defaultId: 'fresh' },
    }
    const { comparison, accepted } = easyMode(source, owner, options)
    if (accepted?.status !== 'valid') throw new Error('Missing accepted plan')
    expect(accepted.plan.confidence).toBe('high')
    expect(comparison?.accepted?.confidence).toBe('medium')
    expect(comparison?.reference.lines).toMatchObject([
      { index: 0, confidence: 'medium', stale: false, unverified: true },
      { index: 1, confidence: 'medium', stale: true, unverified: false },
    ])
    const uncertain = category('other')
    uncertain.merchant.confidence = 'low'
    const low = easyMode(source, owner, {
      ...options,
      basis: 'typical',
      lines: [uncertain],
    })
    expect(low.best?.confidence).toBe('low')
    expect(low.comparison?.best.confidence).toBe('low')
    uncertain.monthly = 0
    const preview = easyMode(source, wallet(), {
      ...options,
      lines: [category('other'), uncertain],
      ids: ['fresh'],
    })
    expect(preview.preview).toMatchObject({
      status: 'complete',
      plan: { confidence: 'high' },
    })
    expect(preview.comparison).toBeNull()
  })
})
