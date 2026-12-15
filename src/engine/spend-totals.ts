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
      sequence: nonnegative,
      claimedCents: positive,
      creditedCents: nonnegative,
    }),
  ),
})

const prunedSubscription = subscription.extend({
  cardId: KebabId,
  consumedCents: positive,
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
type Usage = Map<string, Pruned>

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

const captureKey = (day: string, order: number) => [day, order].join('/')
const byDay = byKey<Claim>((c) => c.day)
function compareClaims(a: Claim, b: Claim) {
  return byDay(a, b) || a.order - b.order || a.sequence - b.sequence
}

// The intake instant stays with the purchase through edits. Break ties in
// intake order and reuse the vacated positions for same-instant corrections.
function claimOrder(months: Month[]) {
  const next = new Map<string, number>()
  const removed = new Map<string, number[]>()
  for (const row of months)
    for (const { day, order, sequence } of row.subscriptions) {
      const key = captureKey(day, order)
      next.set(key, Math.max(next.get(key) ?? 0, sequence + 1))
    }
  return {
    release({ day, order, sequence }: Claim) {
      const key = captureKey(day, order)
      const slots = removed.get(key) ?? []
      slots.push(sequence)
      removed.set(key, slots)
    },
    take(day: string, order: number) {
      const key = captureKey(day, order)
      const slot = removed.get(key)?.shift()
      if (slot !== undefined) return slot
      const sequence = next.get(key) ?? 0
      next.set(key, sequence + 1)
      return sequence
    },
  }
}

function consume(
  usage: Usage,
  cardId: string,
  sub: z.infer<typeof subscription>,
  cents: number,
) {
  const { creditId, period, limitCents, endMonth } = sub
  const key = creditKey(cardId, sub)
  const entry = usage.get(key) ?? {
    cardId,
    creditId,
    period,
    limitCents,
    endMonth,
    consumedCents: 0,
  }
  if (entry.limitCents !== limitCents || entry.endMonth !== endMonth)
    return null
  const credited = Math.min(cents, limitCents - entry.consumedCents)
  entry.consumedCents += credited
  usage.set(key, entry)
  return credited
}

// Check and remove the old allocation before applying changes. Only expired
// usage survives into the next allocation, even when no live claim remains.
function allocateClaims(
  months: Month[],
  expired: Usage,
  mode: 'remove' | 'add',
) {
  const usage: Usage = new Map()
  for (const [key, entry] of expired) usage.set(key, { ...entry })
  const claims = months.flatMap((row) =>
    row.subscriptions.map((claim) => ({ row, claim })),
  )
  claims.sort((a, b) => compareClaims(a.claim, b.claim))
  const seen = new Set<string>()
  for (const { row, claim } of claims) {
    const position = [claim.day, claim.order, claim.sequence].join('/')
    if (
      seen.has(position) ||
      monthOf(claim.day) !== row.month ||
      claim.claimedCents > claim.limitCents
    )
      return false
    seen.add(position)
    const credited = consume(usage, row.cardId, claim, claim.claimedCents)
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

function unpackClaims(totals: SpendTotals, firstMonth: string) {
  const expired: Usage = new Map()
  for (const entry of totals.prunedSubscriptions ?? []) {
    const key = creditKey(entry.cardId, entry)
    if (expired.has(key) || entry.consumedCents > entry.limitCents) return null
    expired.set(key, entry)
  }
  if (!allocateClaims(totals.monthly, expired, 'remove')) return null
  for (const row of totals.monthly) {
    if (row.month >= firstMonth) continue
    for (const claim of row.subscriptions)
      consume(expired, row.cardId, claim, claim.claimedCents)
  }
  return expired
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
  positions: ReturnType<typeof claimOrder>,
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
    const order = c.capturedAtMs
    if (sign > 0) {
      row.subscriptions.push({
        ...sub,
        day: c.day,
        order,
        sequence: positions.take(c.day, order),
        claimedCents: amount,
        creditedCents: 0,
      })
    } else {
      const index = row.subscriptions.findLastIndex(
        (s) =>
          s.day === c.day &&
          s.order === order &&
          s.creditId === sub.creditId &&
          s.period === sub.period &&
          s.limitCents === sub.limitCents &&
          s.endMonth === sub.endMonth &&
          s.claimedCents === amount,
      )
      if (index < 0) return false
      const [removed] = row.subscriptions.splice(index, 1)
      if (removed) positions.release(removed)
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
  totals.retentionMonth = retentionMonth
  const firstMonth = addMonthsTo(retentionMonth, -23)
  const firstDaily = addMonthsTo(retentionMonth, -12)
  totals.monthly.sort(byKey(monthKey))
  const expired = unpackClaims(totals, firstMonth)
  if (!expired || !consistent(totals, firstDaily))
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
  const positions = claimOrder([...months.values()])
  const outsideWindow = new Map<string, number>()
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
      if (month > current || month < firstMonth) {
        // A matching prior permits exactly one edit after rollback. An expired
        // edit cannot refund or consume the same allowance twice.
        const capture = captureKey(day, c.capturedAtMs)
        const count = outsideWindow.get(capture) ?? 0
        if (sign < 0 || count > 0) outsideWindow.set(capture, count - sign)
        else if (month > current) return { ok: false, problem: 'invalid' }
        else if (
          c.subscription &&
          lastMonth(c.subscription) >= firstMonth &&
          consume(expired, cardId, c.subscription, c.credits[cardId] ?? 0) ===
            null
        )
          return { ok: false, problem: 'invalid' }
        if (month < firstMonth) continue
      }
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
      if (!applyMonth(row, c, sign, positions)) return { ok: false, problem }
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
  for (const [key, entry] of expired)
    if (lastMonth(entry) < firstMonth) expired.delete(key)
  const retained = [...expired.values()].sort(
    byKey((entry) => creditKey(entry.cardId, entry)),
  )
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
