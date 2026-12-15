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
  // Intake order within the millisecond, fixed across all corrections.
  sequence: number
}

const contribution = z
  .strictObject({
    generation: nonnegative,
    capturedAtMs: nonnegative,
    sequence: nonnegative,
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
const claimDetails = subscription.extend({
  day: IsoDate,
  order: nonnegative,
  sequence: nonnegative,
  spentCents: nonnegative,
  earnedCents: z.int(),
  claimedCents: positive,
  otherCredits: owners.optional(),
})
const monthly = z.strictObject({
  ...rewards,
  month: YearMonth,
  kind,
  spentCents: nonnegative,
  bestCents: z.int(),
  skipped: z.partialRecord(skip, positive),
  credits: owners,
  subscriptions: z.array(claimDetails.extend({ creditedCents: nonnegative })),
})

const prunedSubscription = claimDetails.extend({ cardId: KebabId, kind })
const aggregate = z.strictObject({
  version: z.literal(2),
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
  const available = new Map<string, number>()
  const seen = new Set<string>()
  for (const r of totals.daily) {
    if (!validRewards(r) || seen.has(dayKey(r))) return false
    seen.add(dayKey(r))
    available.set(dayKey(r), r.count - r.unavailable)
    account(monthOf(r.day), r, -1)
  }
  for (const r of totals.monthly) {
    const skips = Object.values(r.skipped).reduce((a, b) => a + b, 0)
    if (
      !validRewards(r) ||
      seen.has(monthKey(r)) ||
      skips > r.count ||
      r.subscriptions.length > (r.skipped.credit ?? 0) ||
      (r.spentCents === 0 &&
        !Object.keys(r.credits).length &&
        !r.subscriptions.length) ||
      (r.skipped.unknown ?? 0) < r.unavailable ||
      r.bestCents < r.earnedCents ||
      (skips === r.count && r.bestCents !== r.earnedCents)
    )
      return false
    const claimedSpend = r.subscriptions.reduce(
      (sum, c) => sum + c.spentCents,
      0,
    )
    if (
      claimedSpend > r.spentCents ||
      (r.subscriptions.length === r.count &&
        (claimedSpend !== r.spentCents ||
          r.subscriptions.reduce((sum, c) => sum + c.earnedCents, 0) !==
            r.earnedCents))
    )
      return false
    if (r.month >= firstDaily) {
      for (const { day } of r.subscriptions) {
        const key = dayKey({ day, cardId: r.cardId })
        const count = available.get(key)
        if (!count) return false
        available.set(key, count - 1)
      }
    }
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

type Pruned = z.infer<typeof prunedSubscription>
type Expired = Map<string, Pruned>
type Details = z.infer<typeof claimDetails>
type Usage = Pick<Details, 'limitCents' | 'endMonth' | 'claimedCents'>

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

const claimPosition = (day: string, order: number, sequence: number) =>
  [day, order, sequence].join('/')

const intake = (c: Details) => [c.order, c.sequence].join('/')

const byDay = byKey<Details>((c) => c.day)
function compareClaims(a: Details, b: Details) {
  return byDay(a, b) || a.order - b.order || a.sequence - b.sequence
}

function allocateClaims(
  months: Month[],
  expired: Expired,
  mode: 'remove' | 'add',
) {
  const usage = new Map<string, Usage>()
  const seen = new Set<string>()
  function allocate(cardId: string, claim: Details) {
    const id = intake(claim)
    const key = creditKey(cardId, claim)
    const { limitCents, endMonth, claimedCents } = claim
    const previous = usage.get(key)
    const used = previous?.claimedCents ?? 0
    if (
      seen.has(id) ||
      claimedCents > limitCents ||
      Object.hasOwn(claim.otherCredits ?? {}, cardId) ||
      (previous &&
        (previous.limitCents !== limitCents ||
          previous.endMonth !== endMonth)) ||
      !Number.isSafeInteger(used + claimedCents)
    )
      return null
    seen.add(id)
    usage.set(key, { limitCents, endMonth, claimedCents: used + claimedCents })
    return Math.min(claimedCents, Math.max(0, limitCents - used))
  }

  for (const claim of expired.values())
    if (allocate(claim.cardId, claim) === null) return false
  const claims = months.flatMap((row) =>
    row.subscriptions.map((claim) => ({ row, claim })),
  )
  claims.sort((a, b) => compareClaims(a.claim, b.claim))
  for (const { row, claim } of claims) {
    if (monthOf(claim.day) !== row.month) return false
    const credited = allocate(row.cardId, claim)
    if (credited === null) return false
    if (mode === 'remove') {
      if (claim.creditedCents !== credited) return false
      adjust(row.credits, row.cardId, -credited)
      if ((row.credits[row.cardId] ?? 0) < 0) return false
    } else {
      claim.creditedCents = credited
      adjust(row.credits, row.cardId, credited)
    }
  }
  return true
}

function referencedPeriods(months: Month[]) {
  const referenced = new Set<string>()
  for (const row of months)
    for (const sub of row.subscriptions)
      referenced.add(creditKey(row.cardId, sub))
  return referenced
}

function unpackClaims(totals: SpendTotals, firstMonth: string) {
  const expired: Expired = new Map()
  for (const entry of totals.prunedSubscriptions ?? []) {
    const id = intake(entry)
    if (expired.has(id) || monthOf(entry.day) >= firstMonth) return null
    expired.set(id, entry)
  }
  if (!allocateClaims(totals.monthly, expired, 'remove')) return null
  for (const row of totals.monthly) {
    if (row.month >= firstMonth) continue
    for (const { creditedCents: _, ...claim } of row.subscriptions)
      expired.set(intake(claim), {
        ...claim,
        cardId: row.cardId,
        kind: row.kind,
      })
  }
  return expired
}

function claimFor(
  c: SpendContribution,
  sub: NonNullable<SpendContribution['subscription']>,
): Details {
  const { [c.cardId]: claimedCents, ...otherCredits } = c.credits
  return {
    ...sub,
    day: c.day,
    order: c.capturedAtMs,
    sequence: c.sequence,
    spentCents: c.spentCents,
    earnedCents: c.earnedCents ?? 0,
    claimedCents: claimedCents ?? 0,
    ...(Object.keys(otherCredits).length && { otherCredits }),
  }
}

function sameClaim(a: Details, b: Details) {
  return (
    a.order === b.order &&
    a.sequence === b.sequence &&
    a.day === b.day &&
    a.creditId === b.creditId &&
    a.period === b.period &&
    a.limitCents === b.limitCents &&
    a.endMonth === b.endMonth &&
    a.claimedCents === b.claimedCents &&
    a.spentCents === b.spentCents &&
    a.earnedCents === b.earnedCents &&
    Object.keys(a.otherCredits ?? {}).length ===
      Object.keys(b.otherCredits ?? {}).length &&
    Object.entries(a.otherCredits ?? {}).every(
      ([id, cents]) => b.otherCredits?.[id] === cents,
    )
  )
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

function applyMonth(row: Month, c: SpendContribution, sign: number) {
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
    const claim = claimFor(c, sub)
    if (sign > 0) {
      row.subscriptions.push({ ...claim, creditedCents: 0 })
    } else {
      const index = row.subscriptions.findIndex((s) => sameClaim(s, claim))
      if (index < 0) return false
      row.subscriptions.splice(index, 1)
    }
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
    stored.version !== 2
  )
    return { ok: false, problem: 'unsupported-version' }

  const decoded = aggregate.safeParse(stored)
  if (!decoded.success) return { ok: false, problem: 'corrupt' }
  const totals = decoded.data
  const previousPeriod =
    totals.retentionMonth && addMonthsTo(totals.retentionMonth, -24)
  // A local calendar rollback cannot restore rows that already expired.
  const retentionMonth =
    totals.retentionMonth && totals.retentionMonth > current
      ? totals.retentionMonth
      : current
  const firstMonth = addMonthsTo(retentionMonth, -23)
  const firstDaily = addMonthsTo(retentionMonth, -12)
  totals.monthly.sort(byKey(monthKey))
  const expired = unpackClaims(totals, firstMonth)
  const storedDaily = totals.retentionMonth
    ? addMonthsTo(totals.retentionMonth, -12)
    : firstDaily
  if (!expired || !consistent(totals, storedDaily))
    return { ok: false, problem: 'corrupt' }
  totals.retentionMonth = retentionMonth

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
  // A fully retired period has no evidence of earlier use. A date edit
  // can only carry it forward while a retained claim still links to it.
  const previousClaims = referencedPeriods(totals.monthly)
  function retired(cardId: string, sub: z.infer<typeof subscription>) {
    return (
      previousPeriod !== undefined &&
      lastMonth(sub) < previousPeriod &&
      !previousClaims.has(creditKey(cardId, sub))
    )
  }
  const future = new Map<string, number>()
  for (const [batch, sign] of [
    [prior, -1],
    [replacement, 1],
  ] as const) {
    const problem = sign < 0 ? 'underflow' : 'overflow'
    if (!batch.every((c) => contribution.safeParse(c).success))
      return { ok: false, problem: 'invalid' }
    for (const c of batch) {
      if (c.generation !== totals.generation || c.capturedAtMs <= boundary)
        return { ok: false, problem: 'stale' }
      const { day, cardId, kind } = c
      const month = monthOf(day)
      if (month > retentionMonth) return { ok: false, problem: 'invalid' }
      const position = claimPosition(day, c.capturedAtMs, c.sequence)
      if (month > current) {
        const count = future.get(position) ?? 0
        if (sign > 0 && !count) return { ok: false, problem: 'invalid' }
        future.set(position, count - sign)
      }
      if (month < firstMonth) {
        const sub = c.subscription
        if (!sub) continue
        const claim = claimFor(c, sub)
        const id = intake(claim)
        const existing = expired.get(id)
        if (sign < 0) {
          if (
            !existing ||
            existing.cardId !== cardId ||
            existing.kind !== kind ||
            !sameClaim(existing, claim)
          )
            return { ok: false, problem }
          expired.delete(id)
        } else {
          if (existing) return { ok: false, problem: 'invalid' }
          expired.set(id, { ...claim, cardId, kind })
        }
        continue
      }
      if (sign > 0 && c.subscription && retired(cardId, c.subscription))
        return { ok: false, problem: 'invalid' }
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
      if (!applyMonth(row, c, sign)) return { ok: false, problem }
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
  for (const row of totals.monthly) row.subscriptions.sort(compareClaims)
  // A captured day can fall in the month after booking. Keep room for
  // late arrivals across that boundary and for any surviving dated edits.
  const firstPeriod = addMonthsTo(retentionMonth, -24)
  const referenced = referencedPeriods(totals.monthly)
  for (const [key, entry] of expired)
    if (
      lastMonth(entry) < firstPeriod &&
      !referenced.has(creditKey(entry.cardId, entry))
    )
      expired.delete(key)
  const retained = [...expired.values()].sort(compareClaims)
  if (retained.length) totals.prunedSubscriptions = retained
  else delete totals.prunedSubscriptions
  if (!allocateClaims(totals.monthly, expired, 'add'))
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
