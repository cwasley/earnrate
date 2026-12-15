import { z } from 'zod'
import {
  CategoryId,
  IsoDate,
  KebabId,
  PeriodKey,
  YearMonth,
} from '../schema/common.ts'
import { periodEnd } from './periods.ts'
import { addMonthsTo } from './repeat-bonus.ts'
import type { PurchaseTally } from './spend-tally.ts'

const nonnegative = z.int().nonnegative()
const positive = z.int().positive()
const kind = z.union([CategoryId, z.literal('row:online-store')])
const skip = z.enum(['bonus', 'guess', 'credit', 'unknown'])
const owners = z.record(KebabId, positive)
const subscription = z.strictObject({
  creditId: KebabId,
  period: z.string().refine((value) => PeriodKey.safeParse(value).success),
  limitCents: positive,
  endMonth: YearMonth.optional(),
})

export type SpendContribution = PurchaseTally & {
  generation: number
  capturedAtMs: number
}

const contribution = z
  .strictObject({
    generation: nonnegative,
    capturedAtMs: nonnegative,
    day: IsoDate,
    cardId: KebabId,
    kind,
    spentCents: nonnegative,
    earnedCents: z.int().nullable(),
    bestCents: z.int().nullable(),
    bestCardId: KebabId.nullable(),
    skip: skip.nullable(),
    credits: owners,
    subscription: subscription.optional(),
  })
  .refine(
    (c) =>
      (c.earnedCents === null
        ? c.bestCents === null && c.skip === 'unknown'
        : c.bestCents !== null &&
          c.bestCents >= c.earnedCents &&
          (c.skip === null || c.bestCents === c.earnedCents)) &&
      (c.skip === null) === (c.bestCardId !== null) &&
      (c.spentCents > 0 || Object.keys(c.credits).length > 0) &&
      (!c.subscription ||
        (c.skip === 'credit' &&
          Object.hasOwn(c.credits, c.cardId) &&
          (c.credits[c.cardId] ?? 0) <= c.subscription.limitCents)),
  )

const rewards = {
  cardId: KebabId,
  count: positive,
  earnedCents: z.int(),
  unavailable: nonnegative,
}
const daily = z.strictObject({ ...rewards, day: IsoDate })
const monthly = z.strictObject({
  ...rewards,
  month: YearMonth,
  kind,
  spentCents: nonnegative,
  bestCents: z.int(),
  skipped: z.partialRecord(skip, positive),
  credits: owners,
  subscriptions: z.array(
    subscription.extend({
      day: IsoDate,
      order: nonnegative,
      claimedCents: positive,
      creditedCents: nonnegative,
      availableCents: nonnegative,
    }),
  ),
})

const prunedSubscription = subscription.extend({
  cardId: KebabId,
  availableCents: nonnegative,
})
const aggregate = z.strictObject({
  version: z.literal(1),
  generation: nonnegative,
  coverageStart: IsoDate.nullable(),
  migrationComplete: z.boolean(),
  clearedAtMs: nonnegative.nullable(),
  monthly: z.array(monthly),
  daily: z.array(daily),
  retentionMonth: YearMonth.optional(),
  prunedSubscriptions: z.array(prunedSubscription).optional(),
})

export type SpendTotals = z.infer<typeof aggregate>
type Month = SpendTotals['monthly'][number]
type Day = SpendTotals['daily'][number]
type Claim = Month['subscriptions'][number]
type Change = {
  today: string
  prior?: readonly SpendContribution[]
  replacement?: readonly SpendContribution[]
  clearAtMs?: number
}
type Result =
  | { ok: true; totals: SpendTotals }
  | {
      ok: false
      problem:
        | 'unsupported-version'
        | 'corrupt'
        | 'invalid'
        | 'stale'
        | 'underflow'
        | 'overflow'
    }

const monthOf = (day: string) => day.slice(0, 7)
const monthKey = (r: Pick<Month, 'month' | 'cardId' | 'kind'>) =>
  [r.month, r.cardId, r.kind].join('/')
const dayKey = (r: Pick<Day, 'day' | 'cardId'>) => [r.day, r.cardId].join('/')
const creditKey = (cardId: string, c: Pick<Claim, 'creditId' | 'period'>) =>
  [cardId, c.creditId, c.period].join('/')

function adjust(values: Record<string, number>, key: string, delta: number) {
  const total = (Object.hasOwn(values, key) ? (values[key] ?? 0) : 0) + delta
  if (total === 0) Reflect.deleteProperty(values, key)
  else values[key] = total
}

function validRewards(r: Day | Month) {
  return (
    r.unavailable <= r.count && (r.unavailable < r.count || r.earnedCents === 0)
  )
}

function consistent(totals: SpendTotals, firstDaily: string) {
  if ((totals.generation === 0) !== (totals.clearedAtMs === null)) return false
  const balance = new Map<
    string,
    { count: number; earned: number; unavailable: number }
  >()
  function account(month: string, row: Day | Month, sign: number) {
    if (month < firstDaily) return
    const key = month + '/' + row.cardId
    const net = balance.get(key) ?? { count: 0, earned: 0, unavailable: 0 }
    net.count += sign * row.count
    net.earned += sign * row.earnedCents
    net.unavailable += sign * row.unavailable
    balance.set(key, net)
  }
  const seen = new Set<string>()
  for (const r of totals.daily) {
    if (!validRewards(r) || seen.has(dayKey(r))) return false
    seen.add(dayKey(r))
    account(monthOf(r.day), r, -1)
  }
  for (const r of totals.monthly) {
    const skips = Object.values(r.skipped).reduce((a, b) => a + b, 0)
    const minimumClaims = r.subscriptions.reduce(
      (sum, c) => sum + Math.ceil(c.claimedCents / c.limitCents),
      0,
    )
    if (
      !validRewards(r) ||
      seen.has(monthKey(r)) ||
      skips > r.count ||
      minimumClaims > (r.skipped.credit ?? 0) ||
      (r.spentCents === 0 &&
        !Object.keys(r.credits).length &&
        !r.subscriptions.length) ||
      (r.skipped.unknown ?? 0) < r.unavailable ||
      r.bestCents < r.earnedCents ||
      (skips === r.count && r.bestCents !== r.earnedCents)
    )
      return false
    seen.add(monthKey(r))
    account(r.month, r, 1)
  }
  return [...balance.values()].every(
    (net) => net.count === 0 && net.earned === 0 && net.unavailable === 0,
  )
}

const byKey =
  <T>(key: (row: T) => string) =>
  (a: T, b: T) =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0

type Allowance = { limit: number; available: number; left: number }

function lastMonth({ period, endMonth }: z.infer<typeof subscription>) {
  if (endMonth) return endMonth
  if (period.length === 4) return period + '-12'
  if (period.includes('Q') || period.includes('H'))
    return (
      periodEnd(
        period.includes('Q') ? 'quarter' : 'half_year',
        period,
        null,
      )?.slice(0, 7) ?? period
    )
  return period
}

function orderedClaims(months: Month[]) {
  const byDay = byKey<Claim>((c) => c.day)
  return months
    .flatMap((row) => row.subscriptions.map((claim) => ({ row, claim })))
    .sort((a, b) => byDay(a.claim, b.claim) || a.claim.order - b.claim.order)
}

// A delayed booking can share a credit period with a different local month.
// Remove its allocation before corrections, but never refund a pruned month.
function unpackClaims(totals: SpendTotals, firstMonth: string) {
  const allowances = new Map<string, Allowance>()
  const pruned = new Map<string, z.infer<typeof prunedSubscription>>()
  for (const entry of totals.prunedSubscriptions ?? []) {
    const key = creditKey(entry.cardId, entry)
    const { limitCents: limit, availableCents: available } = entry
    if (pruned.has(key) || available >= limit) return null
    pruned.set(key, entry)
    allowances.set(key, { limit, available, left: available })
  }
  const counts = new Map<string, number>()
  for (const { row, claim } of orderedClaims(totals.monthly)) {
    const key = creditKey(row.cardId, claim)
    const day = key + '/' + claim.day
    const { availableCents, limitCents, creditedCents } = claim
    const budget = allowances.get(key) ?? {
      limit: limitCents,
      available: availableCents,
      left: availableCents,
    }
    if (
      monthOf(claim.day) !== row.month ||
      claim.order !== (counts.get(day) ?? 0) ||
      availableCents > limitCents ||
      budget.limit !== limitCents ||
      budget.available !== availableCents ||
      creditedCents !== Math.min(budget.left, claim.claimedCents)
    )
      return null
    counts.set(day, claim.order + 1)
    budget.left -= creditedCents
    if (row.month < firstMonth && creditedCents)
      pruned.set(key, {
        cardId: row.cardId,
        creditId: claim.creditId,
        period: claim.period,
        limitCents,
        endMonth: claim.endMonth,
        availableCents: budget.left,
      })
    allowances.set(key, budget)
    adjust(row.credits, row.cardId, -creditedCents)
    if ((row.credits[row.cardId] ?? 0) < 0) return null
  }
  for (const [key, budget] of allowances) {
    budget.available = pruned.get(key)?.availableCents ?? budget.available
    budget.left = budget.available
  }
  const retained = [...pruned.values()]
    .filter((entry) => lastMonth(entry) >= firstMonth)
    .sort(byKey((entry) => creditKey(entry.cardId, entry)))
  if (retained.length) totals.prunedSubscriptions = retained
  else delete totals.prunedSubscriptions
  return allowances
}

function allocateClaims(months: Month[], allowances: Map<string, Allowance>) {
  const counts = new Map<string, number>()
  for (const { row, claim } of orderedClaims(months)) {
    const key = creditKey(row.cardId, claim)
    const day = key + '/' + claim.day
    claim.order = counts.get(day) ?? 0
    counts.set(day, claim.order + 1)
    const limit = claim.limitCents
    const budget = allowances.get(key) ?? {
      limit,
      available: limit,
      left: limit,
    }
    if (budget.limit !== limit) return false
    claim.availableCents = budget.available
    claim.creditedCents = Math.min(budget.left, claim.claimedCents)
    budget.left -= claim.creditedCents
    allowances.set(key, budget)
    adjust(row.credits, row.cardId, claim.creditedCents)
  }
  for (const row of months)
    row.subscriptions.sort(byKey((c) => c.day + '/' + creditKey(row.cardId, c)))
  return true
}

function applyRewards(row: Day | Month, c: SpendContribution, sign: number) {
  row.count += sign
  if (c.earnedCents === null) row.unavailable += sign
  else row.earnedCents += sign * c.earnedCents
  return (
    Number.isSafeInteger(row.earnedCents) &&
    row.count >= 0 &&
    row.unavailable >= 0 &&
    validRewards(row)
  )
}

function applyMonth(
  row: Month,
  c: SpendContribution,
  sign: number,
  order: number,
) {
  if (!applyRewards(row, c, sign)) return false
  row.spentCents += sign * c.spentCents
  row.bestCents += sign * (c.bestCents ?? 0)
  if (c.skip) adjust(row.skipped, c.skip, sign)
  for (const [id, amount] of Object.entries(c.credits)) {
    const sub = c.subscription
    if (id !== c.cardId || !sub) {
      adjust(row.credits, id, sign * amount)
      continue
    }
    let claim = row.subscriptions.find(
      (s) =>
        s.day === c.day &&
        s.creditId === sub.creditId &&
        s.period === sub.period,
    )
    if (!claim) {
      claim = {
        ...sub,
        day: c.day,
        order,
        claimedCents: 0,
        creditedCents: 0,
        availableCents: sub.limitCents,
      }
      row.subscriptions.push(claim)
    }
    if (claim.limitCents !== sub.limitCents) return false
    claim.claimedCents += sign * amount
    if (claim.claimedCents < 0) return false
    if (!claim.claimedCents)
      row.subscriptions.splice(row.subscriptions.indexOf(claim), 1)
  }
  return (
    Number.isSafeInteger(row.bestCents) &&
    (row.count > 0 ||
      (row.spentCents === 0 &&
        row.bestCents === 0 &&
        !Object.keys(row.skipped).length &&
        !Object.keys(row.credits).length &&
        !row.subscriptions.length))
  )
}

export function foldTotals(stored: unknown, change: Change): Result {
  const { today, prior = [], replacement = [], clearAtMs } = change
  if (
    !IsoDate.safeParse(today).success ||
    ![prior, replacement].every(Array.isArray)
  )
    return { ok: false, problem: 'invalid' }
  const current = monthOf(today)
  if (
    stored &&
    typeof stored === 'object' &&
    'version' in stored &&
    typeof stored.version === 'number' &&
    stored.version !== 1
  )
    return { ok: false, problem: 'unsupported-version' }

  const decoded = aggregate.safeParse(stored)
  if (!decoded.success) return { ok: false, problem: 'corrupt' }
  const totals = decoded.data
  // A local calendar rollback cannot restore rows that already expired.
  const retentionMonth =
    totals.retentionMonth && totals.retentionMonth > current
      ? totals.retentionMonth
      : current
  const firstMonth = addMonthsTo(retentionMonth, -23)
  const firstDaily = addMonthsTo(retentionMonth, -12)
  totals.monthly.sort(byKey(monthKey))
  const allowances = unpackClaims(totals, firstMonth)
  if (!allowances || !consistent(totals, firstDaily))
    return { ok: false, problem: 'corrupt' }

  const boundary = totals.clearedAtMs ?? -1
  if (clearAtMs !== undefined) {
    if (
      !nonnegative.safeParse(clearAtMs).success ||
      prior.length ||
      replacement.length
    )
      return { ok: false, problem: 'invalid' }
    if (clearAtMs <= boundary) return { ok: false, problem: 'stale' }
    if (!Number.isSafeInteger(totals.generation + 1))
      return { ok: false, problem: 'overflow' }
    delete totals.prunedSubscriptions
    delete totals.retentionMonth
    return {
      ok: true,
      totals: {
        ...totals,
        generation: totals.generation + 1,
        coverageStart: null,
        clearedAtMs: clearAtMs,
        monthly: [],
        daily: [],
      },
    }
  }

  if (totals.monthly.some((row) => row.month > retentionMonth))
    return { ok: false, problem: 'invalid' }
  const months = new Map(
    totals.monthly
      .filter((r) => r.month >= firstMonth)
      .map((r) => [monthKey(r), r]),
  )
  const days = new Map(
    totals.daily
      .filter((r) => monthOf(r.day) >= firstDaily)
      .map((r) => [dayKey(r), r]),
  )
  // Keep only relative order for same-day claims, never capture timestamps.
  let order = totals.monthly.reduce((n, row) => n + row.subscriptions.length, 0)
  for (const [batch, sign] of [
    [prior, -1],
    [replacement, 1],
  ] as const) {
    const problem = sign < 0 ? 'underflow' : 'overflow'
    if (!batch.every((c) => contribution.safeParse(c).success))
      return { ok: false, problem: 'invalid' }
    for (const c of batch.toSorted((a, b) => a.capturedAtMs - b.capturedAtMs)) {
      if (c.generation !== totals.generation || c.capturedAtMs <= boundary)
        return { ok: false, problem: 'stale' }
      const { day, cardId, kind } = c
      const month = monthOf(day)
      if (month > (sign < 0 ? retentionMonth : current))
        return { ok: false, problem: 'invalid' }
      if (month < firstMonth) continue
      const base = { cardId, count: 0, earnedCents: 0, unavailable: 0 }
      const key = monthKey({ month, cardId, kind })
      const row = months.get(key) ?? {
        ...base,
        month,
        kind,
        spentCents: 0,
        bestCents: 0,
        skipped: {},
        credits: {},
        subscriptions: [],
      }
      if (!applyMonth(row, c, sign, order++)) return { ok: false, problem }
      if (row.count) months.set(key, row)
      else months.delete(key)
      if (month < firstDaily) continue
      const d = dayKey(c)
      const dailyRow = days.get(d) ?? { ...base, day }
      if (!applyRewards(dailyRow, c, sign)) return { ok: false, problem }
      if (dailyRow.count) days.set(d, dailyRow)
      else days.delete(d)
    }
    if (batch.length && sign < 0) {
      const reduced = {
        ...totals,
        monthly: [...months.values()],
        daily: [...days.values()],
      }
      if (
        !aggregate.safeParse(reduced).success ||
        !consistent(reduced, firstDaily)
      )
        return { ok: false, problem }
    }
  }
  totals.monthly = [...months.values()].sort(byKey(monthKey))
  totals.daily = [...days.values()].sort(byKey(dayKey))
  if (totals.monthly.length || totals.prunedSubscriptions)
    totals.retentionMonth = retentionMonth
  else delete totals.retentionMonth
  if (!allocateClaims(totals.monthly, allowances))
    return { ok: false, problem: 'invalid' }
  if (!aggregate.safeParse(totals).success || !consistent(totals, firstDaily))
    return { ok: false, problem: 'overflow' }
  if (
    totals.clearedAtMs !== null &&
    replacement.length &&
    totals.monthly.length
  )
    totals.coverageStart ??= today
  return { ok: true, totals }
}
