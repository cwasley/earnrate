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

type Step = { today: string; prior?: Purchase[]; replacement?: Purchase[] }
type History = { live: Purchase[]; high: number }

function endOf(period: string) {
  return monthIndex(period.length === 4 ? period + '-12' : period)
}

function sameAllowance(a: Purchase, b: Purchase) {
  return (
    a.cardId === b.cardId &&
    a.subscription?.creditId === b.subscription?.creditId &&
    a.subscription?.period === b.subscription?.period
  )
}

function referenced(live: Purchase[], high: number, purchase: Purchase) {
  return live.some(
    (c) => monthIndex(c.day) > high - 24 && sameAllowance(c, purchase),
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
    const claim = sub && {
      ...sub,
      day,
      order: c.capturedAtMs,
      sequence: c.sequence,
      spentCents: c.spentCents,
      earnedCents: earned,
      claimedCents,
      ...(Object.keys(credits).length > 1 && {
        otherCredits: Object.fromEntries(
          Object.entries(credits).filter(([id]) => id !== cardId),
        ),
      }),
    }
    if (sub && claim) {
      const key = [cardId, sub.creditId, sub.period].join('/')
      const room = remaining.get(key) ?? sub.limitCents
      credits[cardId] = Math.min(room, claimedCents)
      remaining.set(key, room - credits[cardId])
      if (
        age >= 24 &&
        (endOf(sub.period) >= high - 24 || referenced(live, high, c))
      ) {
        result.prunedSubscriptions ??= []
        const prior = result.prunedSubscriptions.find(
          (usage) =>
            usage.cardId === cardId &&
            usage.creditId === sub.creditId &&
            usage.period === sub.period,
        )
        if (prior) prior.usedCents += credits[cardId]
        else
          result.prunedSubscriptions.push({
            ...sub,
            cardId,
            usedCents: credits[cardId],
          })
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
    if (claim)
      m.subscriptions.push({
        ...claim,
        creditedCents: credits[cardId] ?? 0,
      })
  }
  result.prunedSubscriptions?.sort(
    (a, b) =>
      a.cardId.localeCompare(b.cardId) ||
      a.creditId.localeCompare(b.creditId) ||
      a.period.localeCompare(b.period),
  )
  result.daily.sort(
    (a, b) => a.day.localeCompare(b.day) || a.cardId.localeCompare(b.cardId),
  )
  result.monthly.sort(
    (a, b) =>
      a.month.localeCompare(b.month) ||
      a.cardId.localeCompare(b.cardId) ||
      a.kind.localeCompare(b.kind),
  )
  return result
}

function sameIntake(a: Purchase, b: Purchase) {
  return a.capturedAtMs === b.capturedAtMs && a.sequence === b.sequence
}

function samePurchase(a: Purchase, b: Purchase) {
  return a === b || (sameIntake(a, b) && isDeepStrictEqual(a, b))
}

function repeatsIntake(batch: Purchase[]) {
  return batch.some(
    (c, i) => batch.findIndex((other) => sameIntake(c, other)) !== i,
  )
}

function advance(
  { live, high }: History,
  { today, prior = [], replacement = [] }: Step,
) {
  if (repeatsIntake(prior)) return 'underflow'
  const updated = live.slice()
  for (const purchase of prior) {
    const index = updated.findIndex((c) => samePurchase(c, purchase))
    if (
      index < 0 ||
      (monthIndex(purchase.day) <= high - 24 &&
        (purchase.subscription || replacement.length))
    )
      return 'underflow'
    updated.splice(index, 1)
  }
  const current = monthIndex(today)
  const latest = Math.max(high, current)
  if (repeatsIntake(replacement)) return 'invalid'
  for (const next of replacement) {
    if (
      updated.some(
        (c) =>
          c.subscription &&
          monthIndex(c.day) > high - 24 &&
          sameIntake(c, next),
      ) ||
      (monthIndex(next.day) > current &&
        !prior.some((c) => sameIntake(c, next) && c.day === next.day)) ||
      (next.subscription &&
        monthIndex(next.day) > latest - 24 &&
        endOf(next.subscription.period) < high - 24 &&
        !referenced(live, high, next))
    )
      return 'invalid'
    updated.push(next)
  }
  return { live: updated, high: latest }
}

function compare(steps: Step[]) {
  let history: History = { live: [], high: -Infinity }
  let stored = empty
  for (const step of steps) {
    const result = advance(history, step)
    const actual = foldTotals(stored, step)
    if (typeof result === 'string') {
      if (actual.ok || actual.problem !== result)
        return { actual, expected: { ok: false, problem: result } }
      continue
    }
    history = result
    const expected = replay(history.live, history.high)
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
    const added = steps[i]?.replacement
    if (
      added?.some((c) =>
        steps.slice(i + 1).some((step) => step.prior?.includes(c)),
      )
    )
      continue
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
  const removed: Purchase[] = []
  let history: History = { live: [], high: -Infinity }
  let month = roll(12)
  let today = date(month)
  let instant = 100
  let sequence = 0

  function add(step: Step) {
    steps.push(step)
    const result = advance(history, step)
    if (typeof result === 'string') return
    history = result
    for (const prior of step.prior ?? [])
      if (prior.subscription) removed.push(prior)
  }

  function probe() {
    const { live } = history
    const stale = removed.filter(
      (c) => !live.some((current) => samePurchase(c, current)),
    )
    const claims = live.filter((c) => c.subscription)
    if (stale.length) {
      const prior = pick(...stale)
      add({ today, prior: [prior] })
      add({ today, prior: [prior], replacement: [{ ...prior, day: today }] })
      const next = { ...prior, day: today, credits: {} }
      delete next.subscription
      add({ today, prior: [prior], replacement: [next] })
      add({ today, prior: [prior], replacement: [next] })
    }
    if (claims.length) {
      const claim = pick(...claims)
      if (monthIndex(claim.day) > history.high - 24) {
        const retry = { ...claim, day: today, credits: {} }
        delete retry.subscription
        add({ today, replacement: [retry] })
      }
      const missing = { ...claim, sequence: claim.sequence + 1000 }
      add({ today, prior: [missing] })
    }
  }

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
    add({ today, replacement: [buy(day)] })
  }
  function change() {
    if (!history.live.length || roll(5) < 2) {
      capture(date(month - pick(0, 0, 1, 12, 23, 24), pick(1, 1, 12, 28)))
      return
    }
    const prior = pick(...history.live)
    if (!roll(4)) {
      add({ today, prior: [prior] })
      return
    }
    const day = pick(
      prior.day,
      date(month),
      date(month - 23),
      date(month - 24),
      date(monthIndex(prior.day) + pick(-1, 1)),
    )
    if (prior.subscription && !roll(6)) {
      add({
        today,
        prior: [prior],
        replacement: [{ ...prior, spentCents: prior.spentCents + 1 }],
      })
      return
    }
    const next = roll(3)
      ? buy(day, prior)
      : { ...prior, day, kind: pick('other', 'streaming') }
    add({ today, prior: [prior], replacement: [next] })
  }
  if (!roll(4)) {
    const original = buy(today)
    const first = {
      ...original,
      subscription: {
        creditId: 'monthly',
        period: monthOf(today),
        limitCents: 2500,
      },
      skip: 'credit' as const,
      bestCardId: null,
      earnedCents: 0,
      bestCents: 0,
      credits: { [original.cardId]: Math.min(original.spentCents, 2500) },
    }
    add({ today, replacement: [first] })
    month += 2
    today = date(month)
    const moved = {
      ...first,
      day: today,
      subscription: { ...first.subscription, period: monthOf(today) },
    }
    add({ today, prior: [first], replacement: [moved] })
    const ordinary: Purchase = {
      ...moved,
      spentCents: 1 + roll(moved.spentCents),
      sequence: sequence++,
      credits: {},
    }
    delete ordinary.subscription
    add({ today, replacement: [ordinary] })
    const less = { ...ordinary, spentCents: ordinary.spentCents - 1 }
    if (less.spentCents > 0) {
      add({ today, prior: [ordinary], replacement: [less] })
      add({ today, prior: [ordinary] })
    }
    month += 23
    today = date(month)
    const corrected = { ...ordinary, sequence: first.sequence }
    const retry = { today, prior: [first], replacement: [corrected] }
    add(retry)
    add({ today })
    add(retry)
    add(retry)
    add({ today, prior: [moved], replacement: [corrected] })
    add({ today, prior: [moved] })
    add({ today, prior: [corrected], replacement: [moved] })
    add({ today, replacement: [{ ...ordinary, sequence: sequence++ }] })
    add({ today, prior: [corrected] })
  }
  for (let i = 0; i < 3; i++) capture(today)
  const claims = history.live.filter((c) => c.subscription)
  if (claims.length) {
    const claim = pick(...claims)
    add({ today, prior: [{ ...claim, capturedAtMs: instant + 1 }] })
    add({ today, prior: [{ ...claim, sequence: steps.length }] })
    add({ today, prior: [claim, claim], replacement: [claim] })
  }
  change()
  probe()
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
  add({ today })
  probe()
  for (let i = 0; i < 4; i++) {
    change()
    if (!roll(2)) probe()
  }
  const pruned = history.live.filter((c) => monthIndex(c.day) <= month - 24)
  for (const c of history.live) {
    if (!c.subscription) continue
    if (pruned.includes(c)) {
      add({ today, prior: [c, c], replacement: [c] })
    } else if (
      endOf(c.subscription.period) < month - 24 &&
      !pruned.some((other) => sameAllowance(c, other))
    ) {
      const missing = { ...c, day: date(month - 25), capturedAtMs: instant + 1 }
      add({ today, prior: [missing] })
    }
  }
  today = pick(date(month, 0), date(month - 1))
  add({ today })
  probe()
  change()
  month += 14 + roll(14)
  today = date(month)
  add({ today })
  change()
  change()
  probe()
  if (seed % 4 === 0) {
    today = date(++month, 14)
    const day = date(month, 10)
    const base = buy(day)
    const claim: Purchase = {
      ...base,
      skip: 'credit',
      bestCardId: null,
      earnedCents: 10,
      bestCents: 10,
      credits: { [base.cardId]: 100 },
      subscription: {
        creditId: 'monthly',
        period: monthOf(day),
        limitCents: 2500,
      },
    }
    const other = {
      ...claim,
      day: date(month, 9),
      sequence: sequence++,
      credits: {},
    }
    delete other.subscription
    const original = { ...other, sequence: sequence++, day: date(month, 7) }
    const moved = { ...original, day }
    const earnedCents = pick(-3, 0, 7, 20)
    const corrected = { ...moved, earnedCents, bestCents: earnedCents }
    add({ today, replacement: [claim] })
    add({ today, replacement: [other] })
    add({ today, replacement: [original] })
    add({ today, prior: [original], replacement: [moved] })
    add({ today, prior: [moved], replacement: [corrected] })
    if (!roll(2))
      add({
        today,
        replacement: [
          {
            ...other,
            day,
            sequence: sequence++,
            skip: 'unknown',
            earnedCents: null,
            bestCents: null,
          },
        ],
      })
    add({ today, prior: [moved] })
    add({ today, prior: [moved], replacement: [corrected] })
    month += pick(13, 14, 23, 24)
    today = date(month)
    const next = { ...original, day: today }
    add({ today, prior: [original], replacement: [next] })
    add({ today, prior: [corrected], replacement: [next] })
  }
  if (!roll(2)) {
    const purchases = Array.from({ length: 2 + roll(3) }, () =>
      buy(date(month - pick(0, 1, 12, 13, 23))),
    )
    const original = pick(...purchases)
    if (!original.subscription) {
      purchases.push({
        ...original,
        capturedAtMs: instant,
        sequence: sequence++,
      })
    }
    add({ today, replacement: purchases })
    add({ today, prior: [original, { ...original }] })
    const duplicate = roll(2) ? { ...original } : buy(today, original)
    const malformed = roll(2)
      ? [duplicate, ...purchases]
      : [...purchases, duplicate]
    add({ today, prior: malformed })
    add({ today, prior: purchases, replacement: malformed })
    const edited = purchases.toReversed().map((c) => buy(pick(c.day, today), c))
    add({ today, prior: purchases, replacement: edited })
    add({ today, prior: edited })
  }
  return steps
}

const count = Number(process.env.EARNRATE_REPLAY_COUNT ?? 2000)
if (!Number.isSafeInteger(count) || count <= 0)
  throw new Error('EARNRATE_REPLAY_COUNT must be a positive integer')

const batch = 250
for (let first = 1; first <= count; first += batch) {
  const last = Math.min(first + batch - 1, count)
  test(`spending totals match full replay for sequences ${String(first)}–${String(last)}`, () => {
    for (let i = first; i <= last; i++) {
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
  })
}
