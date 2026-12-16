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

const prunedSubscription = subscription.extend({
  cardId: KebabId,
  usedCents: positive,
})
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

type Rewards = Pick<Day, 'count' | 'unavailable' | 'earnedCents'>

function validRewards(r: Rewards) {
  return (
    r.unavailable <= r.count && (r.unavailable < r.count || r.earnedCents === 0)
  )
}

// All subscription credits must be stripped before ordinary balances can be checked.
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
  const ordinary = new Map<string, Rewards>()
  const seen = new Set<string>()
  for (const r of totals.daily) {
    if (!validRewards(r) || seen.has(dayKey(r))) return false
    seen.add(dayKey(r))
    ordinary.set(dayKey(r), { ...r })
    account(monthOf(r.day), r, -1)
  }
  for (const r of totals.monthly) {
    const skips = Object.values(r.skipped).reduce((a, b) => a + b, 0)
    if (
      !validRewards(r) ||
      seen.has(monthKey(r)) ||
      skips > r.count ||
      r.subscriptions.length > (r.skipped.credit ?? 0) ||
      (r.skipped.unknown ?? 0) < r.unavailable ||
      r.bestCents < r.earnedCents ||
      (skips === r.count && r.bestCents !== r.earnedCents)
    )
      return false
    // Signed earnings can belong to any known purchase. Once only
    // subscriptions and unavailable purchases remain, they must match exactly.
    const residual = { ...r }
    for (const claim of r.subscriptions) {
      residual.count--
      residual.spentCents -= claim.spentCents
      residual.earnedCents -= claim.earnedCents
      if (r.month < firstDaily) continue
      const day = ordinary.get(dayKey({ day: claim.day, cardId: r.cardId }))
      if (!day) return false
      day.count--
      day.earnedCents -= claim.earnedCents
      if (!validRewards(day)) return false
    }
    const credits = Object.values(residual.credits).reduce((a, b) => a + b, 0)
    if (
      !validRewards(residual) ||
      residual.spentCents < 0 ||
      residual.spentCents + credits < residual.count ||
      (residual.count === 0 && residual.spentCents + credits !== 0)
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

type Pruned = z.infer<typeof prunedSubscription>
type Expired = Map<string, Pruned>
type Details = z.infer<typeof claimDetails>
const usageKey = (entry: Pruned) => creditKey(entry.cardId, entry)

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

const intake = (order: number, sequence: number) => [order, sequence].join('/')

const byDay = byKey<Details>((c) => c.day)
function compareClaims(a: Details, b: Details) {
  return byDay(a, b) || a.order - b.order || a.sequence - b.sequence
}

function allocateClaims(
  months: Month[],
  expired: Expired,
  mode: 'remove' | { firstMonth: string },
) {
  const usage = new Map(expired)
  const seen = new Set<string>()
  function allocate(cardId: string, claim: Details) {
    const id = intake(claim.order, claim.sequence)
    const key = creditKey(cardId, claim)
    const { limitCents, endMonth, claimedCents } = claim
    const previous = usage.get(key)
    const used = previous?.usedCents ?? 0
    if (
      seen.has(id) ||
      claimedCents > limitCents ||
      Object.hasOwn(claim.otherCredits ?? {}, cardId) ||
      (previous &&
        (previous.limitCents !== limitCents || previous.endMonth !== endMonth))
    )
      return null
    seen.add(id)
    const credited = Math.min(claimedCents, limitCents - used)
    const entry = {
      cardId,
      creditId: claim.creditId,
      period: claim.period,
      limitCents,
      ...(endMonth && { endMonth }),
      usedCents: used + credited,
    }
    usage.set(key, entry)
    if (mode !== 'remove' && monthOf(claim.day) < mode.firstMonth)
      expired.set(key, entry)
    return credited
  }

  const claims = months.flatMap((row) =>
    row.subscriptions.map((claim) => ({ row, claim })),
  )
  claims.sort((a, b) => compareClaims(a.claim, b.claim))
  for (const { row, claim } of claims) {
    if (monthOf(claim.day) !== row.month) return null
    const credited = allocate(row.cardId, claim)
    if (credited === null) return null
    if (claim.otherCredits) {
      for (const [id, amount] of Object.entries(claim.otherCredits)) {
        adjust(row.credits, id, mode === 'remove' ? -amount : amount)
        if ((row.credits[id] ?? 0) < 0) return null
      }
    }
    if (mode === 'remove') {
      if (claim.creditedCents !== credited) return null
      adjust(row.credits, row.cardId, -credited)
      if ((row.credits[row.cardId] ?? 0) < 0) return null
    } else {
      claim.creditedCents = credited
      adjust(row.credits, row.cardId, credited)
    }
  }
  return seen
}

function referencedPeriods(months: Month[]) {
  const referenced = new Set<string>()
  for (const row of months)
    for (const sub of row.subscriptions)
      referenced.add(creditKey(row.cardId, sub))
  return referenced
}

function unpackClaims(totals: SpendTotals) {
  const expired: Expired = new Map()
  for (const entry of totals.prunedSubscriptions ?? []) {
    const key = usageKey(entry)
    if (expired.has(key) || entry.usedCents > entry.limitCents) return null
    expired.set(key, entry)
  }
  const intakes = allocateClaims(totals.monthly, expired, 'remove')
  return intakes && { expired, intakes }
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
  if (c.subscription) {
    const claim = claimFor(c, c.subscription)
    if (sign > 0) {
      row.subscriptions.push({ ...claim, creditedCents: 0 })
    } else {
      const index = row.subscriptions.findIndex((s) => sameClaim(s, claim))
      if (index < 0) return false
      row.subscriptions.splice(index, 1)
    }
  } else {
    for (const [id, amount] of Object.entries(c.credits))
      adjust(row.credits, id, sign * amount)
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
  if (
    totals.retentionMonth === undefined &&
    (totals.coverageStart !== null ||
      totals.clearedAtMs !== null ||
      totals.monthly.length ||
      totals.daily.length ||
      totals.prunedSubscriptions?.length)
  )
    return { ok: false, problem: 'corrupt' }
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
  const claims = unpackClaims(totals)
  const storedDaily = totals.retentionMonth
    ? addMonthsTo(totals.retentionMonth, -12)
    : firstDaily
  if (!claims || !consistent(totals, storedDaily))
    return { ok: false, problem: 'corrupt' }
  const { expired, intakes } = claims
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
  // Verify deductions before pruning. Once a row is gone, period usage
  // cannot establish which individual purchases contributed to it.
  const months = new Map(totals.monthly.map((r) => [monthKey(r), r]))
  const days = new Map(totals.daily.map((r) => [dayKey(r), r]))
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
    const seen = new Set<string>()
    for (const c of batch) {
      const id = intake(c.capturedAtMs, c.sequence)
      if (seen.has(id))
        return { ok: false, problem: sign < 0 ? 'underflow' : 'invalid' }
      seen.add(id)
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
      if (sign < 0 && !c.subscription && intakes.has(id))
        return { ok: false, problem: 'underflow' }
      if (month < firstMonth && !c.subscription) {
        if (sign > 0) continue
        if (!replacement.length && previousPeriod && month <= previousPeriod)
          continue
      }
      if (
        sign > 0 &&
        month >= firstMonth &&
        c.subscription &&
        retired(cardId, c.subscription)
      )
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
      if (month < storedDaily) continue
      const d = dayKey(c)
      const dailyRow = days.get(d) ?? { ...base, day }
      if (!applyRewards(dailyRow, c, sign)) return { ok: false, problem }
      if (dailyRow.count) days.set(d, dailyRow)
      else days.delete(d)
    }
    if (batch.length) {
      totals.monthly = [...months.values()]
      totals.daily = [...days.values()]
      if (
        (sign < 0 && !aggregate.safeParse(totals).success) ||
        !consistent(totals, storedDaily)
      )
        return { ok: false, problem }
    }
  }
  const remaining = allocateClaims(totals.monthly, expired, { firstMonth })
  if (
    !remaining ||
    replacement.some(
      (c) =>
        !c.subscription && remaining.has(intake(c.capturedAtMs, c.sequence)),
    )
  )
    return { ok: false, problem: 'invalid' }
  totals.monthly = totals.monthly
    .filter((r) => r.month >= firstMonth)
    .sort(byKey(monthKey))
  totals.daily = totals.daily
    .filter((r) => monthOf(r.day) >= firstDaily)
    .sort(byKey(dayKey))
  for (const row of totals.monthly) row.subscriptions.sort(compareClaims)
  // A captured day can fall in the month after booking. Keep room for
  // late arrivals across that boundary and for any surviving dated edits.
  const firstPeriod = addMonthsTo(retentionMonth, -24)
  const referenced = referencedPeriods(totals.monthly)
  for (const [key, entry] of expired)
    if (lastMonth(entry) < firstPeriod && !referenced.has(key))
      expired.delete(key)
  const retained = [...expired.values()].sort(byKey(usageKey))
  if (retained.length) totals.prunedSubscriptions = retained
  else delete totals.prunedSubscriptions
  if (!aggregate.safeParse(totals).success)
    return { ok: false, problem: 'overflow' }
  if (
    totals.clearedAtMs !== null &&
    replacement.length &&
    totals.monthly.length
  )
    totals.coverageStart ??= today
  return { ok: true, totals }
}
