import { isDeepStrictEqual } from 'node:util'
import { expect, test } from 'vitest'
import {
  foldTotals,
  type SpendContribution as Purchase,
  type SpendTotals,
} from '../src/engine/spend-totals.ts'

const empty: SpendTotals = {
  version: 2,
  generation: 0,
  coverageStart: null,
  migrationComplete: true,
  clearedAtMs: null,
  monthly: [],
  daily: [],
}

const date = (month: number, day = 1) =>
  new Date(Date.UTC(2024, month, day)).toISOString().slice(0, 10)
const monthOf = (day: string) => day.slice(0, 7)
const monthIndex = (day: string) =>
  (Number(day.slice(0, 4)) - 2024) * 12 + Number(day.slice(5, 7)) - 1

type Step = { today: string; id?: number; capture?: boolean; next?: Purchase }

function endOf(period: string) {
  return monthIndex(period.length === 4 ? period + '-12' : period)
}

function referenced(live: Purchase[], high: number, purchase: Purchase) {
  return live.some(
    (c) =>
      monthIndex(c.day) > high - 24 &&
      c.cardId === purchase.cardId &&
      c.subscription?.creditId === purchase.subscription?.creditId &&
      c.subscription?.period === purchase.subscription?.period,
  )
}

function replay(live: Purchase[], high: number): SpendTotals {
  const result: SpendTotals = {
    ...empty,
    daily: [],
    monthly: [],
    retentionMonth: monthOf(date(high)),
  }
  const remaining = new Map<string, number>()
  const expired = new Map<
    string,
    NonNullable<SpendTotals['prunedSubscriptions']>[number]
  >()
  const ordered = live.toSorted(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.capturedAtMs - b.capturedAtMs ||
      a.sequence - b.sequence,
  )
  for (const c of ordered) {
    const { cardId, kind, day, subscription: sub } = c
    const month = monthOf(day)
    const age = high - monthIndex(day)
    const earned = c.earnedCents ?? 0
    if (age <= 12) {
      let d = result.daily.find((r) => r.day === day && r.cardId === cardId)
      if (!d) {
        d = { day, cardId, count: 0, unavailable: 0, earnedCents: 0 }
        result.daily.push(d)
      }
      d.count++
      d.earnedCents += earned
      if (c.earnedCents === null) d.unavailable++
    }

    const credits = { ...c.credits }
    const claimedCents = credits[cardId] ?? 0
    if (sub) {
      const key = [cardId, sub.creditId, sub.period].join('/')
      const room = remaining.get(key) ?? sub.limitCents
      credits[cardId] = Math.min(room, claimedCents)
      remaining.set(key, room - credits[cardId])
      if (
        age >= 24 &&
        (endOf(sub.period) >= high - 24 || referenced(live, high, c))
      ) {
        const usage = expired.get(key) ?? {
          ...sub,
          cardId,
          claimedCents: 0,
        }
        usage.claimedCents += claimedCents
        expired.set(key, usage)
      }
    }
    if (age >= 24) continue
    let m = result.monthly.find(
      (r) => r.month === month && r.cardId === cardId && r.kind === kind,
    )
    if (!m) {
      m = {
        month,
        cardId,
        kind,
        count: 0,
        spentCents: 0,
        earnedCents: 0,
        bestCents: 0,
        unavailable: 0,
        skipped: {},
        credits: {},
        subscriptions: [],
      }
      result.monthly.push(m)
    }
    m.count++
    m.spentCents += c.spentCents
    m.earnedCents += earned
    m.bestCents += c.bestCents ?? 0
    if (c.earnedCents === null) m.unavailable++
    if (c.skip) m.skipped[c.skip] = (m.skipped[c.skip] ?? 0) + 1
    for (const [owner, amount] of Object.entries(credits))
      if (amount) m.credits[owner] = (m.credits[owner] ?? 0) + amount
    if (sub)
      m.subscriptions.push({
        ...sub,
        day,
        order: c.capturedAtMs,
        sequence: c.sequence,
        claimedCents,
        creditedCents: credits[cardId] ?? 0,
      })
  }
  result.daily.sort(
    (a, b) => a.day.localeCompare(b.day) || a.cardId.localeCompare(b.cardId),
  )
  result.monthly.sort(
    (a, b) =>
      a.month.localeCompare(b.month) ||
      a.cardId.localeCompare(b.cardId) ||
      a.kind.localeCompare(b.kind),
  )
  if (expired.size)
    result.prunedSubscriptions = [...expired.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, usage]) => usage)
  return result
}

function compare(steps: Step[]) {
  const live = new Map<number, Purchase>()
  let stored = empty
  let high = -Infinity
  for (const { today, id, capture, next } of steps) {
    const prior = id === undefined ? undefined : live.get(id)
    if (id !== undefined && !capture && !prior) continue
    const current = monthIndex(today)
    const refused =
      next &&
      ((monthIndex(next.day) > current && next.day !== prior?.day) ||
        (next.subscription &&
          monthIndex(next.day) > Math.max(high, current) - 24 &&
          endOf(next.subscription.period) < high - 24 &&
          !referenced([...live.values()], high, next)))
    const actual = foldTotals(stored, {
      today,
      prior: prior ? [prior] : [],
      replacement: next ? [next] : [],
    })
    if (refused) {
      if (actual.ok || actual.problem !== 'invalid')
        return { actual, expected: { ok: false, problem: 'invalid' } }
      continue
    }
    high = Math.max(high, current)
    if (id !== undefined) {
      if (next) live.set(id, next)
      else live.delete(id)
    }
    const expected = replay([...live.values()], high)
    if (!actual.ok || !isDeepStrictEqual(actual.totals, expected))
      return { actual, expected: { ok: true, totals: expected } }
    stored = actual.totals
  }
}

function run(steps: Step[]) {
  try {
    return compare(steps)
  } catch (error) {
    return { actual: error, expected: 'no exception' }
  }
}

function shrink(steps: Step[]) {
  for (let i = steps.length - 1; i >= 0; i--) {
    const shorter = steps.toSpliced(i, 1)
    if (run(shorter)) steps = shorter
  }
  return steps
}

function generate(seed: number) {
  let state = seed
  const roll = (n: number) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return Math.floor(((state >>> 0) / 2 ** 32) * n)
  }
  const pick = <T>(...choices: T[]) => {
    const chosen = choices[roll(choices.length)]
    if (chosen === undefined) throw new Error('Empty sample')
    return chosen
  }
  const steps: Step[] = []
  const live = new Map<number, Purchase>()
  let month = roll(12)
  let today = date(month)
  let instant = 100
  let sequence = 0

  function buy(day: string, original?: Purchase) {
    if (!original && roll(3) === 0) {
      instant++
      sequence = 0
    }
    const cardId = pick('platinum', 'platinum', 'platinum', 'gold', 'blue')
    const spentCents = pick(500, 1000, 2000, 2600, 3000, 1 + roll(5000))
    const earnedCents = roll(80) - 10
    const c: Purchase = {
      day,
      cardId,
      spentCents,
      earnedCents,
      generation: 0,
      capturedAtMs: original?.capturedAtMs ?? instant,
      sequence: original?.sequence ?? sequence++,
      kind: pick('streaming', 'other', 'dining'),
      bestCents: earnedCents,
      bestCardId: null,
      skip: 'credit',
      credits: {},
    }
    if (!roll(4)) {
      c.skip = pick(null, 'guess', 'bonus', 'unknown', 'credit')
      if (!c.skip) {
        c.bestCardId = 'gold'
        c.bestCents = earnedCents + roll(50)
      } else if (c.skip === 'unknown') c.bestCents = c.earnedCents = null
      else if (c.skip === 'credit') c.credits = { gold: 120, blue: 50 }
    } else {
      const annual = !roll(2)
      const booking = date(monthIndex(day), pick(0, 1, 1, 1, 1))
      c.subscription = {
        creditId: annual ? 'annual' : 'monthly',
        period: booking.slice(0, annual ? 4 : 7),
        limitCents: annual ? 4000 : 2500,
      }
      c.credits[cardId] = Math.min(spentCents, c.subscription.limitCents)
    }
    return c
  }
  function capture(day: string) {
    const id = steps.length
    const next = buy(day)
    steps.push({ today, id, capture: true, next })
    live.set(id, next)
  }
  function change() {
    if (!live.size || roll(5) < 2) {
      capture(date(month - pick(0, 0, 1, 12, 23, 24), pick(1, 1, 12, 28)))
      return
    }
    const [id, prior] = pick(...live.entries())
    if (!roll(4)) {
      steps.push({ today, id })
      live.delete(id)
      return
    }
    const day = pick(
      prior.day,
      date(month),
      date(month - 23),
      date(month - 24),
      date(monthIndex(prior.day) + pick(-1, 1)),
    )
    const next = roll(3)
      ? buy(day, prior)
      : { ...prior, day, kind: pick('other', 'streaming') }
    steps.push({ today, id, next })
    if (next.day === prior.day || monthOf(next.day) <= monthOf(today))
      live.set(id, next)
  }
  for (let i = 0; i < 3; i++) capture(today)
  change()
  month++
  today = date(month)
  capture(today)
  change()
  month += pick(22, 22, 22, 11, 12, 23, 24)
  today = date(month)
  change()
  change()
  month++
  today = date(month)
  steps.push({ today })
  for (let i = 0; i < 4; i++) change()
  today = pick(date(month, 0), date(month - 1))
  steps.push({ today })
  change()
  month += 14 + roll(14)
  today = date(month)
  steps.push({ today })
  change()
  change()
  return steps
}

const count = Number(process.env.EARNRATE_REPLAY_COUNT ?? 2000)
test(
  `spending totals match full replay for ${String(count)} seeded sequences`,
  () => {
    expect(Number.isSafeInteger(count) && count > 0).toBe(true)
    for (let i = 1; i <= count; i++) {
      const seed = Math.imul(i, 0x9e3779b1) >>> 0
      const steps = generate(seed)
      if (!run(steps)) continue
      const minimal = shrink(steps)
      const failure = run(minimal)
      expect(
        failure?.actual,
        `seed ${String(seed)}\n${JSON.stringify(minimal)}`,
      ).toStrictEqual(failure?.expected)
    }
  },
  Math.max(10000, count * 5),
)
