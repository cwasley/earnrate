import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { purchaseTally } from '../src/engine/spend-tally.ts'
import {
  foldTotals,
  type SpendContribution,
  type SpendTotals,
} from '../src/engine/spend-totals.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const today = '2026-12-14'
const capturedAtMs = Date.parse('2026-12-14T01:00:00Z')
const gold = 'amex-gold'
const platinum = 'amex-platinum'
const empty: SpendTotals = {
  version: 2,
  coverageStart: null,
  migrationComplete: true,
  generation: 0,
  clearedAtMs: null,
  monthly: [],
  daily: [],
}
const emptyAt = (retentionMonth: string): SpendTotals => ({
  ...empty,
  retentionMonth,
})
const item = (
  overrides: Partial<SpendContribution> = {},
): SpendContribution => ({
  generation: 0,
  capturedAtMs,
  sequence: 0,
  day: '2026-12-13',
  cardId: gold,
  kind: 'dining',
  spentCents: 1234,
  earnedCents: 12,
  bestCents: 25,
  bestCardId: 'citi-double-cash',
  skip: null,
  credits: {},
  ...overrides,
})

function fold(
  totals = empty,
  replacement: SpendContribution[] = [],
  prior: SpendContribution[] = [],
  date = today,
) {
  const result = foldTotals(totals, { today: date, prior, replacement })
  if (!result.ok) throw new Error(result.problem)
  return result.totals
}

describe('calendar retention', () => {
  test('uses the captured local day and prunes each window independently', () => {
    const entries = [
      '2024-12-31',
      '2025-01-01',
      '2025-11-30',
      '2025-12-01',
      '2026-12-13',
    ].map((day, sequence) => item({ day, sequence }))
    const dec = fold(empty, entries)
    expect(dec.monthly.map((row) => row.month)).toEqual([
      '2025-01',
      '2025-11',
      '2025-12',
      '2026-12',
    ])
    expect(dec.daily.map((row) => row.day)).toEqual([
      '2025-12-01',
      '2026-12-13',
    ])
    const jan = fold(dec, [], [], '2027-01-01')
    expect(jan.monthly.map((row) => row.month)).toEqual([
      '2025-11',
      '2025-12',
      '2026-12',
    ])
    expect(jan.daily.map((row) => row.day)).toEqual(['2026-12-13'])
    expect(fold(jan, [], entries, '2027-01-01')).toEqual(emptyAt('2027-01'))
  })

  test('a month rollback allows Clear and corrections without recreating pruned days', () => {
    const old = item({ day: '2025-12-31' })
    const december = '2026-12-31'
    const january = '2027-01-01'
    const saved = fold(empty, [old], [], december)
    const pruned = fold(saved, [], [], january)
    expect(pruned.daily).toEqual([])
    const clear = { today: december, clearAtMs: capturedAtMs }
    expect(foldTotals(pruned, clear)).toEqual(
      foldTotals(emptyAt('2027-01'), clear),
    )
    expect(fold(pruned, [], [], december)).toEqual(pruned)
    const corrected = fold(pruned, [{ ...old, kind: 'other' }], [old], december)
    expect(corrected.monthly[0]?.kind).toBe('other')
    expect(corrected.daily).toEqual([])
    const recent = fold(
      pruned,
      [item({ day: january, sequence: 1 })],
      [],
      january,
    )
    expect(fold(recent, [], [], december)).toEqual(recent)
    expect(foldTotals({ ...recent, daily: [] }, clear)).toEqual({
      ok: false,
      problem: 'corrupt',
    })
  })

  test('a rollback permits a January correction and Undo but no new future purchase', () => {
    const january = item({ day: '2027-01-01' })
    const december = '2026-12-31'
    const saved = fold(empty, [january], [], january.day)
    const edited = { ...january, kind: 'other' }
    const corrected = fold(saved, [edited], [january], december)
    expect(corrected).toEqual(fold(empty, [edited], [], january.day))
    expect(fold(corrected, [], [edited], december).monthly).toEqual([])
    const fresh = { ...edited, capturedAtMs: capturedAtMs + 1 }
    for (const [prior, replacement] of [
      [[], [fresh]],
      [[january], [fresh]],
      [[january], [edited, edited]],
      [[january], [{ ...edited, day: '2027-01-02' }]],
    ] as const) {
      expect(
        foldTotals(saved, { today: december, prior, replacement }),
      ).toEqual({
        ok: false,
        problem: 'invalid',
      })
    }
  })

  test('expiring the last January row keeps the pruning boundary through rollback', () => {
    const old = item({ day: '2025-01-31' })
    const pruned = fold(fold(empty, [old]), [], [], '2027-01-01')
    expect(pruned.monthly).toEqual([])
    expect(fold(pruned, [old], [], today)).toEqual(pruned)
    expect(fold(pruned, [], [old], today)).toEqual(pruned)
    expect(pruned.retentionMonth).toBe('2027-01')
  })

  test('keeps leap day for its whole final calendar month', () => {
    const leap = item({ day: '2024-02-29' })
    const feb = fold(empty, [leap], [], '2025-02-28')
    expect(feb.daily[0]?.day).toBe(leap.day)
    const mar = fold(feb, [], [], '2025-03-01')
    expect(mar.daily).toEqual([])
    expect(mar.monthly).toEqual(feb.monthly)
    expect(fold(mar, [], [], '2026-02-01')).toEqual(emptyAt('2026-02'))
  })

  test('a fold crossing the daily cutoff still verifies the original purchase day', () => {
    const original = item({ day: '2026-12-07', spentCents: 1000 })
    const moved = { ...original, day: '2026-12-09' }
    const saved = fold(fold(empty, [original]), [moved], [original])
    const next = { ...moved, spentCents: 3000, day: '2027-12-31' }
    for (const today of ['2027-12-31', '2028-01-01', '2028-12-01']) {
      expect(
        foldTotals(saved, { today, prior: [original], replacement: [next] }),
      ).toEqual({
        ok: false,
        problem: 'underflow',
      })
      expect(fold(saved, [next], [moved], today)).toEqual(
        fold(empty, [next], [], today),
      )
    }
  })

  test('corrects surviving monthly values without recreating expired days', () => {
    const prior = item({ day: '2025-11-30' })
    const next = item({ day: '2025-10-02', kind: 'other' })
    const saved = fold(empty, [prior], [], '2026-11-30')
    expect(fold(saved, [next], [prior])).toEqual(fold(empty, [next]))
    const gone = item({ day: '2024-12-31' })
    expect(
      foldTotals(empty, { today, prior: [gone], replacement: [next] }),
    ).toEqual({ ok: false, problem: 'underflow' })
    expect(fold(fold(empty, [gone], [], '2026-11-30'), [next], [gone])).toEqual(
      fold(empty, [next]),
    )
    expect(fold(saved, [gone], [prior])).toEqual(emptyAt('2026-12'))
  })
})

describe('subscription order and retention', () => {
  const entertainment = (kind: string, cents: number, offset: number) =>
    item({
      cardId: platinum,
      kind,
      capturedAtMs: capturedAtMs + offset,
      spentCents: cents,
      skip: 'credit',
      bestCents: 12,
      bestCardId: null,
      credits: { [platinum]: cents },
      subscription: {
        creditId: 'digital-entertainment',
        period: '2026-12',
        limitCents: 2500,
      },
    })
  const credits = (totals: SpendTotals) =>
    Object.fromEntries(totals.monthly.map((r) => [r.kind, r.credits[platinum]]))
  const disney = entertainment('streaming', 1000, 1)
  const times = entertainment('other', 1500, 2)
  const hulu = entertainment('streaming', 1000, 3)

  test('keeps Disney+, The New York Times and Hulu in interleaved purchase order', () => {
    const saved = fold(empty, [disney, times, hulu])
    expect(credits(saved)).toEqual({ streaming: 1000, other: 1500 })
    expect(credits(fold(saved, [], [times]))).toEqual({ streaming: 2000 })
    expect(fold(saved, [], [disney])).toEqual(fold(empty, [times, hulu]))
  })

  test('keeps intake order for claims captured in the same millisecond', () => {
    const tied = [disney, times, hulu].map((c, sequence) => ({
      ...c,
      capturedAtMs,
      sequence,
    }))
    const saved = fold(empty, tied)
    expect(credits(saved)).toEqual({ streaming: 1000, other: 1500 })
    expect(fold(fold(empty, tied.slice(0, 1)), tied.slice(1))).toEqual(saved)
    expect(fold(saved, tied.slice(1, 2), tied.slice(1, 2))).toEqual(saved)
  })

  test('Undo distinguishes same-millisecond purchases capped to identical claims', () => {
    const first = { ...entertainment('streaming', 2500, 0), spentCents: 2600 }
    const middle = { ...entertainment('other', 2000, 0), sequence: 1 }
    const last = { ...first, spentCents: 3000, sequence: 2 }
    const saved = fold(empty, [first, middle, last])
    const undone = fold(saved, [], [first])
    expect(credits(undone)).toEqual({ other: 2000, streaming: 500 })
    expect(undone).toEqual(fold(empty, [middle, last]))
    const moved = { ...last, day: '2026-12-12' }
    expect(fold(fold(saved, [moved], [last]), [last], [moved])).toEqual(saved)
  })

  test('replacing the first same-day claim preserves its priority', () => {
    const first = entertainment('streaming', 2000, 1)
    const second = entertainment('other', 2000, 2)
    const saved = fold(empty, [first, second])
    expect(credits(saved)).toEqual({ streaming: 2000, other: 500 })
    expect(fold(saved, [first], [first])).toEqual(saved)
    const corrected = { ...first, kind: 'dining' }
    expect(fold(saved, [corrected], [first])).toEqual(
      fold(empty, [corrected, second]),
    )
  })

  const january = {
    ...disney,
    day: '2025-01-31',
    capturedAtMs: capturedAtMs - 2,
    subscription: { creditId: 'annual', period: '2025', limitCents: 2500 },
  }
  const february = {
    ...january,
    day: '2025-02-01',
    capturedAtMs: capturedAtMs - 1,
    spentCents: 2000,
    credits: { [platinum]: 2000 },
  }
  const afterPruning = '2027-01-01'

  test('a retired January prior cannot repeatedly turn a live March claim into ordinary spend', () => {
    const prior = {
      ...january,
      day: '2024-01-01',
      subscription: { ...january.subscription, period: '2024-01' },
    }
    const march = {
      ...prior,
      day: '2024-03-01',
      subscription: { ...prior.subscription, period: '2024-03' },
    }
    const ordinary = item({
      day: march.day,
      kind: march.kind,
      cardId: march.cardId,
      spentCents: march.spentCents,
      capturedAtMs: march.capturedAtMs,
    })
    const saved = fold(empty, [prior], [], prior.day)
    const corrected = fold(saved, [march], [prior], march.day)
    const today = '2026-02-01'
    const retained = fold(corrected, [], [], today)
    for (const totals of [corrected, retained, fold(retained, [], [], today)]) {
      expect(
        foldTotals(totals, { today, prior: [prior], replacement: [ordinary] }),
      ).toEqual({ ok: false, problem: 'underflow' })
      expect(fold(totals, [ordinary], [march], today)).toEqual(
        fold(empty, [ordinary], [], today),
      )
    }
  })

  test('an ordinary prior with a live subscription intake cannot deduct unrelated spending', () => {
    const ordinary = item({
      cardId: platinum,
      kind: disney.kind,
      capturedAtMs: disney.capturedAtMs,
    })
    const other = { ...ordinary, sequence: 1 }
    const saved = fold(fold(empty, [ordinary, other]), [disney], [ordinary])
    expect(foldTotals(saved, { today, prior: [ordinary] })).toEqual({
      ok: false,
      problem: 'underflow',
    })
    expect(fold(saved, [], [other])).toEqual(fold(empty, [disney]))
  })

  test('a subscription cannot be corrected into the same ordinary purchase twice', () => {
    const ordinary = item({
      capturedAtMs: disney.capturedAtMs,
      spentCents: 1000,
    })
    const saved = fold(empty, [disney])
    expect(
      foldTotals(saved, {
        today,
        prior: [disney],
        replacement: [ordinary, { ...ordinary }],
      }),
    ).toEqual({ ok: false, problem: 'invalid' })
    expect(fold(saved, [ordinary], [disney])).toEqual(fold(empty, [ordinary]))
  })

  test('mixed Undo batches distinguish sequences even when the card and day change', () => {
    const ordinary = item({ capturedAtMs: disney.capturedAtMs, day: today })
    const other = { ...ordinary, sequence: 1 }
    const saved = fold(empty, [disney, other])
    for (const prior of [
      [disney, ordinary],
      [ordinary, disney],
    ])
      expect(foldTotals(saved, { today, prior })).toEqual({
        ok: false,
        problem: 'underflow',
      })
    expect(fold(saved, [], [other, disney])).toEqual(emptyAt('2026-12'))
  })

  test('an ordinary retry cannot duplicate a subscription in storage or either batch order', () => {
    const ordinary = item({
      cardId: platinum,
      kind: disney.kind,
      spentCents: disney.spentCents,
      capturedAtMs: disney.capturedAtMs,
    })
    const saved = fold(empty, [ordinary])
    const corrected = fold(saved, [disney], [ordinary])
    for (const today of ['2026-12-14', '2028-12-01']) {
      expect(foldTotals(corrected, { today, replacement: [ordinary] })).toEqual(
        {
          ok: false,
          problem: 'invalid',
        },
      )
    }
    for (const replacement of [
      [ordinary, disney],
      [disney, ordinary],
    ])
      expect(foldTotals(empty, { today, replacement })).toEqual({
        ok: false,
        problem: 'invalid',
      })
    expect(fold(corrected, [ordinary], [disney])).toEqual(saved)
    expect(fold(corrected, [], [disney])).toEqual(emptyAt('2026-12'))
  })

  test('a stale ordinary Undo cannot spend down a retained subscription', () => {
    const claim = entertainment('streaming', 2000, 1)
    const prior = item({ cardId: platinum, kind: claim.kind, spentCents: 1500 })
    const corrected = { ...prior, spentCents: 1000 }
    const saved = fold(fold(empty, [claim, prior]), [corrected], [prior])
    expect(foldTotals(saved, { today, prior: [prior] })).toEqual({
      ok: false,
      problem: 'underflow',
    })
    expect(fold(saved, [], [corrected])).toEqual(fold(empty, [claim]))
    const monthly = saved.monthly.map((row) => ({ ...row, spentCents: 1500 }))
    expect(foldTotals({ ...saved, monthly }, { today })).toEqual({
      ok: false,
      problem: 'corrupt',
    })
  })

  test('a stale Undo cannot change earnings reserved for a day’s only known claim', () => {
    const day = '2026-12-10'
    const claim = { ...disney, day, earnedCents: 10, bestCents: 10 }
    const other = item({
      day: '2026-12-09',
      cardId: platinum,
      kind: claim.kind,
      spentCents: 1000,
      earnedCents: 10,
      bestCents: 10,
    })
    const prior = {
      ...other,
      sequence: 1,
      day,
      spentCents: 700,
      earnedCents: 7,
      bestCents: 7,
    }
    const corrected = {
      ...prior,
      spentCents: 500,
      earnedCents: 5,
      bestCents: 5,
    }
    const unavailable = item({
      day,
      sequence: 2,
      cardId: platinum,
      kind: claim.kind,
      earnedCents: null,
      bestCents: null,
      bestCardId: null,
      skip: 'unknown',
    })
    for (const rest of [[other], [other, unavailable]]) {
      const original = fold(empty, [...rest, claim, prior])
      const saved = fold(original, [corrected], [prior])
      for (const replacement of [[], [prior]])
        expect(
          foldTotals(saved, { today, prior: [prior], replacement }),
        ).toEqual({
          ok: false,
          problem: 'underflow',
        })
      const undone = fold(saved, [], [corrected])
      expect(undone).toEqual(fold(empty, [...rest, claim]))
      const daily = undone.daily.map((r) => ({
        ...r,
        earnedCents: r.day === day ? 8 : 12,
      }))
      expect(foldTotals({ ...undone, daily }, { today })).toEqual({
        ok: false,
        problem: 'corrupt',
      })
    }
  })

  test('unavailable purchases cannot absorb a monthly claim’s missing earnings', () => {
    const unavailable = item({
      sequence: 1,
      cardId: platinum,
      kind: disney.kind,
      earnedCents: null,
      bestCents: null,
      bestCardId: null,
      skip: 'unknown',
    })
    const today = '2028-01-01'
    const saved = fold(empty, [disney, unavailable], [], today)
    const monthly = saved.monthly.map((r) => ({
      ...r,
      earnedCents: 8,
      bestCents: 8,
    }))
    expect(foldTotals({ ...saved, monthly }, { today })).toEqual({
      ok: false,
      problem: 'corrupt',
    })
    const original = item({ cardId: platinum, kind: disney.kind })
    const stale = { ...original, earnedCents: 16, bestCents: 29 }
    const current = fold(saved, [original], [], today)
    expect(
      foldTotals(current, { today, prior: [stale], replacement: [stale] }),
    ).toEqual({
      ok: false,
      problem: 'underflow',
    })
  })

  test('a stale Undo cannot spend another product’s share of a subscription credit', () => {
    const claim = { ...disney, credits: { ...disney.credits, [gold]: 50 } }
    const ordinary = item({ cardId: platinum, kind: claim.kind })
    const stale = { ...ordinary, credits: { [gold]: 50 } }
    const saved = fold(empty, [claim, ordinary])
    expect(
      foldTotals(saved, { today, prior: [stale], replacement: [stale] }),
    ).toEqual({
      ok: false,
      problem: 'underflow',
    })
    const monthly = saved.monthly.map((r) => ({
      ...r,
      credits: disney.credits,
    }))
    expect(foldTotals({ ...saved, monthly }, { today })).toEqual({
      ok: false,
      problem: 'corrupt',
    })
    expect(fold(saved, [], [claim])).toEqual(fold(empty, [ordinary]))
  })

  test('a February claim keeps January usage even when it arrives after pruning', () => {
    const subscription = {
      creditId: 'monthly',
      period: '2025-01',
      limitCents: 2500,
    }
    const first = { ...february, day: january.day, sequence: 1, subscription }
    const second = { ...february, subscription }
    const saved = fold(empty, [first])
    const pruned = fold(fold(saved, [second]), [], [], afterPruning)
    expect(credits(pruned)).toEqual({ streaming: 500 })
    const late = fold(
      fold(saved, [], [], afterPruning),
      [second],
      [],
      afterPruning,
    )
    expect(late).toEqual(pruned)
    const march = { ...second, day: '2025-03-01' }
    const moved = fold(
      fold(late, [march], [second], afterPruning),
      [],
      [],
      '2027-02-01',
    )
    expect(credits(moved)).toEqual({ streaming: 500 })
    expect(fold(moved, [], [], '2027-02-01')).toEqual(moved)
  })

  test('cannot deduct a pruned claim twice while a later edit still references its period', () => {
    const subscription = {
      creditId: 'monthly',
      period: '2025-01',
      limitCents: 2500,
    }
    const first = { ...january, subscription }
    const march = { ...february, day: '2025-03-01', sequence: 1, subscription }
    const today = '2027-02-01'
    const saved = fold(fold(empty, [first, march]), [], [], today)
    expect(credits(saved)).toEqual({ streaming: 1500 })
    expect(
      foldTotals(saved, { today, prior: [first, first], replacement: [first] }),
    ).toEqual({ ok: false, problem: 'underflow' })
    expect(foldTotals(saved, { today, prior: [first] })).toEqual({
      ok: false,
      problem: 'underflow',
    })
  })

  test('a second Undo across folds cannot refund a different pruned claim', () => {
    const second = { ...january, sequence: 1 }
    const later = { ...february, sequence: 2 }
    const saved = fold(empty, [january, second, later])
    const pruned = fold(saved, [], [], afterPruning)
    expect(credits(pruned)).toEqual({ streaming: 500 })
    expect(
      foldTotals(pruned, { today: afterPruning, prior: [january] }),
    ).toEqual({
      ok: false,
      problem: 'underflow',
    })
    const undone = fold(saved, [], [january], afterPruning)
    const reopened = fold(undone, [], [], afterPruning)
    expect(credits(reopened)).toEqual({ streaming: 1500 })
    expect(
      foldTotals(reopened, { today: afterPruning, prior: [january] }),
    ).toEqual({
      ok: false,
      problem: 'underflow',
    })
    expect(
      foldTotals(reopened, { today: afterPruning, prior: [second] }),
    ).toEqual({
      ok: false,
      problem: 'underflow',
    })
    expect(credits(fold(saved, [], [january, second], afterPruning))).toEqual({
      streaming: 2000,
    })
  })

  test('rejects stale corrections even when the intake and claimed amount match', () => {
    const prior = { ...january, credits: { [platinum]: 1000, [gold]: 200 } }
    const current = { ...prior, spentCents: 1200 }
    const saved = fold(fold(empty, [prior]), [current], [prior])
    const pruned = fold(saved, [], [], afterPruning)
    for (const totals of [saved, pruned]) {
      for (const stale of [
        prior,
        { ...current, credits: { [platinum]: 1000, [gold]: 100 } },
        { ...current, earnedCents: 20, bestCents: 20 },
      ])
        expect(
          foldTotals(totals, {
            today: afterPruning,
            prior: [stale],
            replacement: [current],
          }),
        ).toEqual({ ok: false, problem: 'underflow' })
    }
    expect(fold(saved, [], [current], afterPruning)).toEqual(emptyAt('2027-01'))
    expect(
      foldTotals(pruned, { today: afterPruning, prior: [current] }),
    ).toEqual({
      ok: false,
      problem: 'underflow',
    })
  })

  test('retains only capped allowance usage when all purchases expire', () => {
    const prior = {
      ...january,
      day: '2024-01-17',
      subscription: { ...january.subscription, period: '2024' },
      credits: { [platinum]: 1000, [gold]: 200 },
    }
    const saved = fold(empty, [prior], [], prior.day)
    const pruned = fold(saved, [], [], '2026-11-01')
    const usage = { ...prior.subscription, cardId: platinum, usedCents: 1000 }
    expect(pruned).toStrictEqual({
      ...emptyAt('2026-11'),
      prunedSubscriptions: [usage],
    })
    const more = { ...prior, sequence: 1, credits: { [platinum]: 2000 } }
    expect(fold(pruned, [more], [], '2026-11-01')).toStrictEqual({
      ...emptyAt('2026-11'),
      prunedSubscriptions: [{ ...usage, usedCents: 2500 }],
    })
    expect(fold(pruned, [], [], '2027-01-01')).toStrictEqual(emptyAt('2027-01'))
  })

  test('refuses purchase details, over-limit or duplicate pruned usage on decode', () => {
    const saved = fold(empty, [january, february], [], afterPruning)
    const claims = saved.prunedSubscriptions ?? []
    const anonymous = {
      ...january.subscription,
      cardId: platinum,
      claimedCents: 1000,
    }
    for (const prunedSubscriptions of [
      [anonymous],
      claims.map((c) => ({ ...c, usedCents: c.limitCents + 1 })),
      [...claims, ...claims],
      claims.map((c) => ({ ...c, order: february.capturedAtMs })),
    ])
      expect(
        foldTotals({ ...saved, prunedSubscriptions }, { today: afterPruning }),
      ).toEqual({
        ok: false,
        problem: 'corrupt',
      })
  })

  test('moving a January purchase into February is verified only before pruning', () => {
    const subscription = {
      creditId: 'monthly',
      period: '2025-02',
      limitCents: 2500,
    }
    const prior = { ...february, day: january.day, subscription }
    const corrected = { ...february, subscription }
    const saved = fold(empty, [prior])
    const pruned = fold(saved, [], [], afterPruning)
    expect(
      foldTotals(pruned, {
        today: afterPruning,
        prior: [prior],
        replacement: [corrected],
      }),
    ).toEqual({
      ok: false,
      problem: 'underflow',
    })
    expect(fold(saved, [corrected], [prior], afterPruning)).toEqual(
      fold(empty, [corrected], [], afterPruning),
    )
  })

  test('Undo at pruning releases only the room left by other pruned claims', () => {
    const second = {
      ...january,
      sequence: 1,
      spentCents: 2000,
      credits: { [platinum]: 2000 },
    }
    const saved = fold(empty, [january, second, february])
    const undone = fold(saved, [], [second], afterPruning)
    expect(credits(undone)).toEqual({ streaming: 1500 })
    expect(undone).toEqual(fold(empty, [january, february], [], afterPruning))
    const reduced = { ...second, credits: { [platinum]: 500 } }
    expect(fold(saved, [reduced], [second], afterPruning)).toEqual(
      fold(empty, [january, reduced, february], [], afterPruning),
    )
    expect(
      foldTotals(fold(saved, [], [], afterPruning), {
        today: afterPruning,
        prior: [second],
        replacement: [reduced],
      }),
    ).toEqual({ ok: false, problem: 'underflow' })
  })

  test('refuses to reopen a fully discarded allowance with a new purchase date', () => {
    const saved = fold(empty, [january, february])
    const today = '2028-07-01'
    const moved = { ...february, day: '2026-08-01' }
    const pruned = fold(saved, [], [], today)
    expect(
      foldTotals(pruned, { today, prior: [february], replacement: [moved] }),
    ).toEqual({ ok: false, problem: 'underflow' })
    expect(credits(fold(saved, [moved], [february], today))).toEqual({
      streaming: 1500,
    })
    const rebooked = {
      ...moved,
      subscription: { ...moved.subscription, period: '2026' },
    }
    expect(
      foldTotals(pruned, { today, prior: [february], replacement: [rebooked] }),
    ).toEqual({ ok: false, problem: 'underflow' })
    expect(fold(saved, [rebooked], [february], today)).toEqual(
      fold(empty, [rebooked], [], today),
    )
  })

  test('an already expired January claim still consumes the shared annual allowance', () => {
    const purchases = [january, february]
    const late = fold(empty, purchases, [], afterPruning)
    expect(late.monthly.map((r) => [r.month, r.credits[platinum]])).toEqual([
      ['2025-02', 1500],
    ])
    expect(late).toEqual(fold(fold(empty, purchases), [], [], afterPruning))
    expect(fold(late, [], [], afterPruning)).toEqual(late)
    expect(
      foldTotals(late, {
        today: afterPruning,
        prior: [january],
        replacement: [january],
      }),
    ).toEqual({ ok: false, problem: 'underflow' })
  })

  test('all batch partitions give identical totals even with out-of-order delivery', () => {
    const entries = [january, february, disney, times, hulu]
    const expected = fold(fold(empty, entries), [], [], afterPruning)
    for (const order of [
      entries,
      entries.toReversed(),
      [times, february, hulu, january, disney],
    ]) {
      for (let cuts = 0; cuts < 2 ** (order.length - 1); cuts++) {
        let totals = empty
        let start = 0
        for (let end = 1; end <= order.length; end++) {
          if (end === order.length || cuts & (1 << (end - 1))) {
            totals = fold(totals, order.slice(start, end), [], afterPruning)
            start = end
          }
        }
        expect(totals).toEqual(expected)
      }
    }
  })
})

describe('reversible contributions', () => {
  test('repeating a $10 Undo cannot erase the next $10 purchase in the same millisecond', () => {
    const first = item({ spentCents: 1000 })
    const second = { ...first, sequence: 1 }
    const saved = fold(empty, [first, second])
    expect(foldTotals(saved, { today, prior: [first, { ...first }] })).toEqual({
      ok: false,
      problem: 'underflow',
    })
    expect(fold(saved, [], [first])).toEqual(fold(empty, [second]))
    expect(fold(saved, [], [first, second])).toEqual(emptyAt('2026-12'))
  })

  test('preserves signed earnings, known zero and unavailable counts separately', () => {
    const entries = [
      item(),
      item({ sequence: 1, earnedCents: -34, bestCents: -12 }),
      item({
        sequence: 2,
        spentCents: 0,
        earnedCents: 0,
        bestCents: 0,
        bestCardId: null,
        skip: 'credit',
        credits: { [gold]: 501, [platinum]: 49 },
      }),
      item({
        sequence: 3,
        earnedCents: null,
        bestCents: null,
        bestCardId: null,
        skip: 'unknown',
      }),
    ]
    const saved = fold(empty, entries)
    expect(saved.monthly).toEqual([
      {
        month: '2026-12',
        cardId: gold,
        kind: 'dining',
        count: 4,
        spentCents: 3702,
        earnedCents: -22,
        bestCents: 13,
        unavailable: 1,
        skipped: { credit: 1, unknown: 1 },
        credits: { [gold]: 501, [platinum]: 49 },
        subscriptions: [],
      },
    ])
    expect(saved.daily).toEqual([
      {
        day: '2026-12-13',
        cardId: gold,
        count: 4,
        earnedCents: -22,
        unavailable: 1,
      },
    ])
    expect(fold(saved, [], entries)).toEqual(emptyAt('2026-12'))
    expect(fold(saved, [], entries.slice(1))).toEqual(fold(empty, [item()]))
  })

  test('replaces days, products, kinds and credit owners together', () => {
    const first = item({
      sequence: 1,
      skip: 'credit',
      bestCents: 12,
      bestCardId: null,
      credits: { [platinum]: 800 },
    })
    const next = {
      ...first,
      day: '2026-11-30',
      cardId: platinum,
      kind: 'transit.rideshare',
      credits: { [gold]: 375 },
    }
    const saved = fold(empty, [first, item()])
    const original = structuredClone(saved)
    expect(fold(saved, [next], [first])).toEqual(fold(empty, [item(), next]))
    expect(saved).toEqual(original)
  })

  test('keeps provisional spending out of classified rows until a batch resolves', () => {
    const pending = item({
      kind: 'unknown',
      skip: 'unknown',
      bestCardId: null,
      bestCents: 12,
    })
    const other = item({ kind: 'other', sequence: 1 })
    const second = { ...pending, sequence: 2 }
    const saved = fold(empty, [pending, other, second])
    expect(saved.monthly.find((r) => r.kind === 'unknown')?.count).toBe(2)
    expect(saved.monthly.find((r) => r.kind === 'other')?.count).toBe(1)
    const guess = {
      ...second,
      kind: 'row:online-store',
      skip: 'guess' as const,
    }
    expect(fold(saved, [item(), guess], [pending, second])).toEqual(
      fold(empty, [other, item(), guess]),
    )
  })

  test('raw eviction and removing the last card need no change to the aggregate', () => {
    const saved = fold(
      empty,
      Array.from({ length: 201 }, (_, sequence) => item({ sequence })),
    )
    expect(fold(saved)).toEqual(saved)
    expect(saved.monthly[0]).toMatchObject({ count: 201, spentCents: 248034 })
    expect(saved.daily[0]?.count).toBe(201)
  })

  test('caps Disney+ and Hulu together, releases room on Undo and resets next period', async () => {
    const catalog = await loadCatalog()
    const wallet = WalletSchema.parse({
      cards: [{ id: platinum, enrolled: ['digital-entertainment'] }],
    })
    const buy = (store: string, date: string, day = date) => {
      const merchant = resolvePlace(catalog, store, null)
      const purchase = {
        cardId: platinum,
        amount: 20,
        date,
        channel: null,
        merchant: store,
      }
      const tally = purchaseTally(catalog, {
        ...purchase,
        event: 'personal',
        before: wallet,
        merchant,
        quality: 'known',
        day,
        amountKind: 'gross',
        country: 'US',
        payment: null,
        booked: bookPurchase(catalog, wallet, purchase, merchant),
      })
      if (!tally) throw new Error('Missing tally')
      return item({ ...tally, capturedAtMs: Date.parse(day) })
    }
    const disney = buy('Disney+', '2026-11-18')
    const hulu = buy('Hulu', '2026-11-19')
    const dec = buy('Hulu', '2026-12-01')
    const saved = fold(fold(empty, [disney]), [hulu, dec])
    expect(saved.monthly.map((r) => r.credits[platinum])).toEqual([2500, 2000])
    expect(fold(saved, [], [disney])).toEqual(fold(empty, [hulu, dec]))
    const delayed = buy('Disney+', '2026-11-01', '2026-10-31')
    expect(
      fold(empty, [hulu, delayed]).monthly.map((r) => r.credits[platinum]),
    ).toEqual([2000, 500])
    expect(JSON.stringify(saved)).not.toMatch(
      /disney|hulu|capturedAt|bestCardId/i,
    )
  })

  test('shares credit in purchase order across kinds, including late arrivals and Undo', () => {
    const early = item({
      cardId: platinum,
      kind: 'streaming',
      day: '2026-12-01',
      skip: 'credit',
      bestCents: 12,
      bestCardId: null,
      credits: { [platinum]: 2000 },
      subscription: {
        creditId: 'digital-entertainment',
        period: '2026-12',
        limitCents: 2500,
      },
    })
    const middle = { ...early, day: '2026-12-10', kind: 'other', sequence: 1 }
    const late = { ...early, day: '2026-12-12', sequence: 2 }
    const saved = fold(fold(empty, [early]), [middle, late])
    const credits = (totals: SpendTotals) =>
      totals.monthly.map((row) => [row.kind, row.credits[platinum]])
    expect(credits(saved)).toEqual([
      ['other', 500],
      ['streaming', 2000],
    ])
    expect(fold(fold(empty, [late, middle]), [early])).toEqual(saved)
    const undone = fold(saved, [], [early])
    expect(credits(undone)).toEqual([
      ['other', 2000],
      ['streaming', 500],
    ])
    expect(fold(undone, [early])).toEqual(saved)
    const sameDay = {
      ...middle,
      day: early.day,
      capturedAtMs: capturedAtMs + 1,
    }
    const together = fold(empty, [sameDay, early])
    expect(credits(together)).toEqual(credits(saved))
    expect(together).toEqual(fold(fold(empty, [early]), [sameDay]))
    expect(fold(together, [], [early])).toEqual(fold(empty, [sameDay]))
  })

  test('retains used allowance between folds until the whole period expires or is cleared', () => {
    const january = item({
      day: '2025-01-01',
      skip: 'credit',
      bestCents: 12,
      bestCardId: null,
      credits: { [gold]: 10000 },
      subscription: { creditId: 'annual', period: '2025', limitCents: 12000 },
    })
    const february = { ...january, day: '2025-02-01', sequence: 1 }
    const date = '2027-01-01'
    const saved = fold(empty, [january])
    const pruned = fold(saved, [], [], date)
    const later = fold(pruned, [february], [], date)
    expect(later.monthly[0]?.credits).toEqual({ [gold]: 2000 })
    expect(later).toEqual(fold(saved, [february], [], date))
    expect(fold(later, [], [february], date)).toEqual(pruned)
    expect(fold(pruned, [], [], '2028-01-01')).toEqual(emptyAt('2028-01'))
    const clear = { today: date, clearAtMs: capturedAtMs }
    expect(foldTotals(pruned, clear)).toEqual(foldTotals(empty, clear))
    for (const [period, endMonth, expires] of [
      ['2025-01', undefined, '2027-02-01'],
      ['2025-Q1', undefined, '2027-04-01'],
      ['2025-H1', undefined, '2027-07-01'],
      ['2024', '2025-04', '2027-05-01'],
    ] as const) {
      const subscription = {
        creditId: 'shared',
        period,
        limitCents: 12000,
        ...(endMonth && { endMonth }),
      }
      const initial = fold(empty, [{ ...january, subscription }])
      const next = fold(initial, [], [], date)
      expect(
        fold(next, [{ ...february, subscription }], [], date).monthly[0]
          ?.credits,
      ).toEqual({ [gold]: 2000 })
      expect(fold(next, [], [], expires)).toEqual(emptyAt(expires.slice(0, 7)))
    }
  })

  test('pruning a month or moving a claim cannot refund a yearly credit', () => {
    const yearly = item({
      day: '2025-01-01',
      skip: 'credit',
      bestCents: 12,
      bestCardId: null,
      credits: { [gold]: 1000 },
      subscription: { creditId: 'annual', period: '2025', limitCents: 1200 },
    })
    const february = { ...yearly, day: '2025-02-01', sequence: 1 }
    const moved = { ...february, kind: 'other' }
    const saved = fold(empty, [yearly, february])
    const pruned = fold(saved, [], [], '2027-01-01')
    expect(pruned.monthly[0]?.credits).toEqual({ [gold]: 200 })
    const corrected = fold(pruned, [moved], [february], '2027-01-01')
    expect(corrected.monthly[0]?.credits).toEqual({ [gold]: 200 })
    expect(fold(corrected, [], [], '2027-01-01')).toEqual(corrected)
  })
})

describe('recovery', () => {
  test('a missing retention month cannot hide a wrong December day at the daily cutoff', () => {
    const purchase = item({ day: today, spentCents: 1000 })
    const saved = fold(empty, [purchase])
    delete saved.retentionMonth
    const date = '2028-01-01'
    const wrong = { ...purchase, day: '2026-12-01' }
    for (const change of [{ today: date, prior: [wrong] }, { today: date }])
      expect(foldTotals(saved, change)).toEqual({
        ok: false,
        problem: 'corrupt',
      })
  })

  test('only initial totals can omit the retention month', () => {
    for (const migrationComplete of [false, true]) {
      const initial = { ...empty, migrationComplete }
      expect(fold(initial)).toEqual({ ...initial, retentionMonth: '2026-12' })
    }
    const covered = { ...emptyAt('2026-12'), coverageStart: '2024-02-12' }
    expect(fold(covered)).toEqual(covered)
    const { monthly, daily } = fold(empty, [item()])
    for (const state of [
      { coverageStart: covered.coverageStart },
      { generation: 1, clearedAtMs: capturedAtMs },
      { monthly },
      { daily },
      {
        prunedSubscriptions: [
          {
            cardId: platinum,
            creditId: 'annual',
            period: '2026',
            limitCents: 2500,
            usedCents: 1000,
          },
        ],
      },
    ]) {
      const today = '2028-01-01'
      for (const change of [{ today }, { today, clearAtMs: capturedAtMs + 1 }])
        expect(foldTotals({ ...empty, ...state }, change)).toEqual({
          ok: false,
          problem: 'corrupt',
        })
    }
  })

  test('rejects orphaned daily claims across categories on decode and after subtraction', () => {
    const claim = item({
      skip: 'credit',
      bestCardId: null,
      bestCents: 12,
      credits: { [gold]: 1000 },
      subscription: { creditId: 'annual', period: '2026', limitCents: 2500 },
    })
    const other = { ...claim, kind: 'other', sequence: 1 }
    const purchase = item({ day: '2026-12-12', sequence: 2 })
    const saved = fold(empty, [claim, other, purchase])
    const wrong = { ...purchase, day: claim.day }
    expect(
      foldTotals(saved, { today, prior: [wrong], replacement: [wrong] }),
    ).toEqual({ ok: false, problem: 'underflow' })
    const corrupt = {
      ...saved,
      daily: saved.daily.map((row) =>
        row.day === claim.day
          ? { ...row, count: 1, earnedCents: 12 }
          : { ...row, count: 2, earnedCents: 24 },
      ),
    }
    for (const date of [today, '2028-01-01'])
      expect(foldTotals(corrupt, { today: date })).toEqual({
        ok: false,
        problem: 'corrupt',
      })
  })

  test('rejects claims needing more purchases than remain after Undo or in storage', () => {
    const claim = item({
      skip: 'credit',
      bestCents: 12,
      bestCardId: null,
      credits: { [gold]: 10000 },
      subscription: { creditId: 'annual', period: '2026', limitCents: 12000 },
    })
    const second = { ...claim, sequence: 1 }
    const saved = fold(empty, [claim, second])
    const wrong = { ...claim, credits: { [gold]: 2000 } }
    expect(
      foldTotals(saved, { today, prior: [wrong], replacement: [claim] }),
    ).toEqual({ ok: false, problem: 'underflow' })
    const corrupt = {
      ...saved,
      monthly: saved.monthly.map((row) => ({ ...row, skipped: { credit: 1 } })),
    }
    expect(foldTotals(corrupt, { today })).toEqual({
      ok: false,
      problem: 'corrupt',
    })
    expect(fold(saved, [], [claim])).toEqual(fold(empty, [second]))
  })

  test('preserves incomplete migration and unknown coverage without reconstructing history', () => {
    const partial = { ...empty, migrationComplete: false, coverageStart: null }
    const saved = fold(partial, [item()])
    expect(fold(saved, [], [item()])).toEqual({
      ...partial,
      retentionMonth: '2026-12',
    })
    expect(foldTotals(saved, { today, clearAtMs: capturedAtMs })).toMatchObject(
      {
        ok: true,
        totals: { migrationComplete: false, coverageStart: null },
      },
    )
  })

  test('rejects private entry fields and months beyond the local calendar window', () => {
    for (const rejected of [
      { ...item(), merchantId: 'private' },
      { ...item(), alias: 'Private label' },
      { ...item(), entryId: 'private' },
      { ...item(), partner: true },
      item({ day: '2027-01-01' }),
    ])
      expect(foldTotals(empty, { today, replacement: [rejected] })).toEqual({
        ok: false,
        problem: 'invalid',
      })
  })

  test('rejects an impossible subtraction before any additions or partial changes', () => {
    const original = fold(empty, [item()])
    for (const prior of [
      [item(), item()],
      [item(), item({ sequence: 1 })],
      [item({ spentCents: 1 })],
      [item({ earnedCents: 13 })],
      [item({ day: '2026-12-12' })],
      [item({ skip: 'bonus', bestCents: 12, bestCardId: null })],
      [item({ credits: { [gold]: 1 } })],
    ]) {
      expect(
        foldTotals(original, { today, prior, replacement: [item()] }),
      ).toEqual({ ok: false, problem: 'underflow' })
      expect(original).toEqual(fold(empty, [item()]))
    }
  })

  test('never resets unreadable, inconsistent or unsupported storage', () => {
    const saved = fold(empty, [item()])
    for (const data of [
      null,
      {},
      { ...saved, daily: [] },
      { ...saved, monthly: [] },
      { ...saved, monthly: [...saved.monthly, ...saved.monthly] },
      ...[
        { count: -1 },
        { unavailable: 2 },
        { spentCents: 0.1 },
        { merchantId: 'private' },
        { bestCents: 5 },
        { skipped: { bonus: 2 } },
        { credits: { [gold]: -1 } },
      ].map((fields) => ({
        ...saved,
        monthly: [{ ...saved.monthly[0], ...fields }],
      })),
    ])
      expect(foldTotals(data, { today })).toEqual({
        ok: false,
        problem: 'corrupt',
      })
  })

  test.each([1, 3])('refuses stored v%i totals even on Clear', (version) => {
    const stored = { ...fold(empty, [item()]), version }
    for (const change of [{ today }, { today, clearAtMs: capturedAtMs }])
      expect(foldTotals(stored, change)).toEqual({
        ok: false,
        problem: 'unsupported-version',
      })
  })

  test('rejects invalid dates, fractional cents and unsafe sums', () => {
    for (const bad of [
      item({ day: '2025-02-29' }),
      item({ spentCents: 0.1 }),
      item({ bestCents: 1 }),
    ])
      expect(foldTotals(empty, { today, replacement: [bad] }).ok).toBe(false)
    expect(foldTotals(empty, { today: 'local' }).ok).toBe(false)
    expect(
      foldTotals(empty, {
        today,
        replacement: [
          item({ spentCents: Number.MAX_SAFE_INTEGER }),
          item({ sequence: 1 }),
        ],
      }).ok,
    ).toBe(false)
  })

  test('clear retires coverage, delayed taps, old Undo and stale replacements even on the same day', () => {
    const old = item({ day: today })
    const clearAtMs = capturedAtMs + 100
    const result = foldTotals(fold(empty, [old]), { today, clearAtMs })
    if (!result.ok) throw new Error(result.problem)
    const cleared = result.totals
    expect(cleared).toEqual({
      ...emptyAt('2026-12'),
      coverageStart: null,
      generation: 1,
      clearedAtMs: clearAtMs,
    })
    const fresh = { ...old, generation: 1, capturedAtMs: clearAtMs + 1 }
    const saved = fold(cleared, [fresh])
    expect(saved.coverageStart).toBe(today)
    for (const change of [
      { replacement: [old] },
      { prior: [old] },
      { prior: [old], replacement: [fresh] },
      { replacement: [{ ...fresh, capturedAtMs }] },
      { replacement: [{ ...fresh, capturedAtMs: clearAtMs }] },
      { clearAtMs },
    ])
      expect(foldTotals(saved, { today, ...change })).toEqual({
        ok: false,
        problem: 'stale',
      })
    expect(fold(saved, [], [fresh])).toEqual({
      ...cleared,
      coverageStart: today,
    })
  })
})
