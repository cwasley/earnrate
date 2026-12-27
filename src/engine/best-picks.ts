import { EPSILON } from './compare.ts'

// The best categories for cards whose issuer picks them, without running a
// year for every combination. Spending on one line changes what another earns
// only where both use up the same cap, so a line with no such cap is worth
// its best rate, and lines that share one are run together, once for each
// way the picks change them.

type CapPeriod = { id: string; room: number } // one cap in one of its periods

// What a card earns on a line in one month, in dollars back per dollar spent:
// `top` until `cap` is used, then `rest`.
export type MonthRate = {
  top: number
  rest: number
  cap: CapPeriod | null
  booked: CapPeriod[] // every cap spending there could count against
}
// `key` is the same for two pick sets that treat the line alike all year.
export type LineRates = { months: MonthRate[]; key: string }

export const lineRates = (months: MonthRate[]): LineRates => ({
  months,
  key: JSON.stringify(months),
})

// The most these cards could earn on one line in a year, as if no other line
// used their caps.
function mostOn(cards: LineRates[], monthly: number): number {
  const taken = cards.filter((c) => c.months.length > 0)
  const alike = new Map<string, MonthRate[][]>()
  taken[0]?.months.forEach((_, m) => {
    const at = taken.flatMap((c) => c.months[m] ?? [])
    const key = at.map((r) => `${String(r.top)},${String(r.rest)}`).join('|')
    alike.set(key, [...(alike.get(key) ?? []), at])
  })
  let total = 0
  for (const months of alike.values()) {
    const offers = (months[0] ?? [])
      .flatMap(({ top, rest }, card) => {
        const left = new Map<string, number>()
        let room = 0
        for (const at of months) {
          const cap = at[card]?.cap ?? null
          const free = cap === null ? Infinity : (left.get(cap.id) ?? cap.room)
          const amount = Math.min(monthly, free)
          if (cap !== null) left.set(cap.id, free - amount)
          room += amount
        }
        return [
          { rate: top, room },
          { rate: rest, room: Infinity },
        ]
      })
      .sort((a, b) => b.rate - a.rate)
    let left = monthly * months.length
    for (const { rate, room } of offers) {
      if (left <= 0 || rate <= 0) break
      const amount = Math.min(left, room)
      total += amount * rate
      left -= amount
    }
  }
  return total
}

// The lines each cap of one card is short for, where they'd use it up.
function usedUp(monthly: number[], byLine: LineRates[]): Set<number>[] {
  const caps = new Map<string, { left: number; lines: Set<number> }>()
  byLine.forEach(({ months }, line) => {
    for (const { id, room } of months.flatMap((m) => m.booked)) {
      const cap = caps.get(id) ?? { left: room, lines: new Set() }
      cap.left -= monthly[line] ?? 0
      cap.lines.add(line)
      caps.set(id, cap)
    }
  })
  return [...caps.values()].flatMap((c) => (c.left < -EPSILON ? [c.lines] : []))
}

// Lines joined by the caps they use up together.
function joined(caps: Set<number>[]): number[][] {
  let groups: number[][] = []
  for (const lines of caps) {
    const met = groups.filter((g) => g.some((l) => lines.has(l)))
    groups = [
      ...groups.filter((g) => !met.includes(g)),
      [...new Set([...met.flat(), ...lines])].sort((a, b) => a - b),
    ]
  }
  return groups
}

const atLeast = (a: LineRates, b: LineRates) =>
  a.key === b.key ||
  b.months.every((m, i) => {
    const own = a.months[i]
    return own !== undefined && own.top >= m.top && own.rest >= m.rest
  })

// The pick sets worth trying: not one that earns no more on any line than
// another whose caps never run out.
function worthTrying(monthly: number[], sets: LineRates[][]): number[] {
  const free = sets.map((set) => usedUp(monthly, set).length === 0)
  const beats = (a: number, b: number) =>
    free[a] === true &&
    (sets[a] ?? []).every((own, line) => {
      const other = sets[b]?.[line]
      return other === undefined || atLeast(own, other)
    })
  return sets.flatMap((_, i) =>
    sets.some((_, j) => j !== i && beats(j, i) && (j < i || !beats(i, j)))
      ? []
      : [i],
  )
}

// Tries the pick sets of each open card, best first, until no combination
// left could earn more. `yearOn` is what some lines earn in a year with one
// set for each open card, `flat` the most the cards can earn that isn't by
// the dollar, and `run` the whole year. `uneven`
// when a dollar can be worth more on a card that earns less on it, toward a
// milestone: then every set is tried.
export function bestPicks<Year extends { rewards: number }>(
  monthly: number[], // by line
  fixed: LineRates[][], // card → line
  open: LineRates[][][], // card → pick set → line
  flat: number,
  uneven: boolean,
  yearOn: (lines: number[], sets: number[]) => number,
  run: (sets: number[]) => Year,
): Year | null {
  const tries = open.map((sets) =>
    uneven ? sets.map((_, i) => i) : worthTrying(monthly, sets),
  )
  const groups = joined(
    [
      ...fixed,
      ...open.flatMap((sets, c) =>
        (tries[c] ?? []).flatMap((i) => [sets[i] ?? []]),
      ),
    ].flatMap((byLine) => usedUp(monthly, byLine)),
  )
  const alone = monthly.flatMap((_, l) =>
    groups.some((g) => g.includes(l)) ? [] : [l],
  )
  const kept = new Map<string, number>()
  const once = (key: string, find: () => number) => {
    const found = kept.get(key) ?? find()
    kept.set(key, found)
    return found
  }
  const numbers = new Map<string, number>()
  const numbered = open.map((sets) =>
    sets.map((set) =>
      set.map(({ key }) => {
        const n = numbers.get(key) ?? numbers.size
        numbers.set(key, n)
        return n
      }),
    ),
  )
  // With a set for only the first cards, the rest count each set at once.
  const lineMost = (line: number, sets: number[]) =>
    once(
      `${String(line)}:${open.map((_, card) => numbered[card]?.[sets[card] ?? -1]?.[line] ?? '').join()}`,
      () => {
        const picked = open.flatMap((o, card) => {
          const set = sets[card]
          const rates = (
            set === undefined ? (tries[card] ?? []) : [set]
          ).flatMap((i) => o[i]?.[line] ?? [])
          return [...new Map(rates.map((r) => [r.key, r])).values()]
        })
        return mostOn(
          [...fixed.flatMap((f) => f[line] ?? []), ...picked],
          monthly[line] ?? 0,
        )
      },
    )
  // Float noise never rounds a sum below what a run gives.
  const inCents = (n: number) => Math.round((n + 1e-7) * 100) / 100
  const most = (sets: number[]) =>
    inCents(monthly.reduce((sum, _, l) => sum + lineMost(l, sets), flat))
  const exact = (sets: number[]) =>
    inCents(
      groups.reduce(
        (sum, group, g) =>
          sum +
          once(
            `g${String(g)}:${sets.map((set, card) => group.map((l) => numbered[card]?.[set]?.[l]).join()).join('/')}`,
            () => yearOn(group, sets),
          ),
        alone.reduce((sum, l) => sum + lineMost(l, sets), flat),
      ),
    )

  const waiting = [{ sets: [] as number[], most: most([]), run: false }]
  let best: Year | null = null
  for (;;) {
    let at = 0
    waiting.forEach((w, i) => {
      const lead = waiting[at]
      if (!lead || w.most < lead.most) return
      if (w.most > lead.most || w.sets.length > lead.sets.length) at = i
    })
    const [node] = waiting.splice(at, 1)
    if (!node || (best !== null && node.most <= best.rewards)) return best
    const { sets } = node
    const next = tries[sets.length]
    if (node.run) {
      const year = run(sets)
      if (best === null || year.rewards > best.rewards) best = year
    } else if (next === undefined)
      waiting.push({ sets, most: exact(sets), run: true })
    else
      next.forEach((i) => {
        const more = [...sets, i]
        waiting.push({ sets: more, most: most(more), run: false })
      })
  }
}
