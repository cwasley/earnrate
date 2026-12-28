// A fee card alone next to the no-fee card at `fee_baseline`'s rate: what each
// kind of spending adds where it earns more. The fee section and the renewal
// to-do both count it here, so a card held alone has one figure. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { EPSILON, HALF_CENT } from './compare.ts'
import type { FeeRate } from './fee-worth.ts'
import { irsFeePct } from './irs-fee.ts'
import { liveMilestones } from './milestones.ts'
import {
  countedLines,
  simulateSingles,
  type ResolvedLine,
  type Simulation,
} from './simulate.ts'
import {
  CAP_PERIODS,
  capitalize,
  currencyName,
  listed,
  pct,
  wholeDollars,
} from './text.ts'
import { currencyValuation } from './valuation.ts'
import { yearlyPointsText } from './yearly-points.ts'

// What the card earns alone on a level's spending, as points, so the same
// year can be read at another point value: each rate's points a dollar and
// dollars a year, and the points that don't come from a rate.
export type Curve = {
  // `over`: the percent this spending has to beat where it isn't the
  // baseline card's rate (taxes, after each card's IRS fee).
  parts: { rate: number; spend: number; over?: number }[]
  fixed: number // points every year whatever is spent
  percents: { percent: number; of: 'purchases' | 'points' }[]
  milestones: { spend: number; points: number }[]
}

export type BasisRow = {
  part: 'points' | 'earning'
  label: string
  detail: string
  added: number // dollars a year
}

export type Side = {
  points: number // dollars a year from the points it gives every year
  earning: number // dollars a year beyond the alternative, from spending
  rows: BasisRow[]
}

export const PART_LABELS = {
  credits: 'Credits',
  points: 'Points every year',
  earning: 'Extra earning',
  adds: 'Adds to your cards',
}
export const SPEND_BONUS = 'Spend bonus'

export const sum = (values: number[]) => values.reduce((s, n) => s + n, 0)

// A rate to a tenth: "6.8%", "3%"; "about 3.3%" for an average, so a blend
// never reads as one card's rate.
export const tenths = (r: number) => pct(Math.round(r * 10) / 10)
// After the IRS fee a tenth is much of what's left, so it's exact: "1.25%".
// Two ways of reaching 1.475 land on either side of it, so it's settled first.
export const rateWords = (r: FeeRate, afterIrsFee = false) => {
  const rate = afterIrsFee
    ? pct(Math.round(r.rate * 1e6) / 1e6)
    : tenths(r.rate)
  return r.split ? `about ${rate}` : rate
}

// The curve at `cents` a point: `slope * cents + start` dollars a year,
// straight until the next rate starts to beat `rate`. Spending counts toward
// a spend bonus or a percentage only where the card earns at least `rate`:
// the rest goes on the other card.
export function lineAt(c: Curve, cents: number, rate: number) {
  const overOf = (p: Curve['parts'][number]) => p.over ?? rate
  const kept = c.parts.filter((p) => p.rate * cents >= overOf(p) - EPSILON)
  const spend = sum(kept.map((p) => p.spend))
  const earned = sum(kept.map((p) => p.rate * p.spend))
  const yearly =
    c.fixed +
    sum(
      c.percents.map((y) =>
        Math.round((y.percent / 100) * (y.of === 'points' ? earned : spend)),
      ),
    )
  const reached = c.milestones.filter((m) => spend + EPSILON >= m.spend)
  const bonus = sum(reached.map((m) => m.points))
  return {
    slope: (earned + yearly + bonus) / 100,
    start: -sum(kept.map((p) => overOf(p) * p.spend)) / 100,
    spend,
    yearly: (yearly * cents) / 100,
  }
}

export type BaselineSide = Side & { curve: Curve }

// By line of a simulated year, each federal tax line's fees: `fee`, the
// percent an IRS processor charges this card, and `over`, what the card has to
// earn there to add anything next to the baseline card.
type TaxLines = Map<number, { fee: number; over: number }>

// The card alone on `lines`, next to the baseline card: what each line adds
// where it earns more than `rate`, its points every year and the spend
// bonuses its share of the spending reaches.
function baselineSide(
  catalog: Catalog,
  card: Card,
  sim: Simulation,
  rate: number,
  cents: number,
  today: string,
  taxes: TaxLines,
): BaselineSide {
  const unit = currencyName(catalog, card.currency)
  const partsOf = (l: Simulation['lines'][number]) =>
    l.parts ?? [{ cardId: card.id, spend: l.spend, returnPct: l.returnPct }]
  const curve: Curve = {
    parts: sim.lines.flatMap((l, i) => {
      const tax = taxes.get(i)
      return partsOf(l).map((p) => ({
        rate: p.returnPct / cents,
        spend: p.spend,
        ...(tax && { over: tax.over }),
      }))
    }),
    fixed: sum(card.yearly_points.map((y) => y.points ?? 0)),
    percents: card.yearly_points.flatMap((y) =>
      y.percent === undefined || y.of === undefined
        ? []
        : [{ percent: y.percent, of: y.of }],
    ),
    milestones: liveMilestones(card, today).flatMap((m) =>
      m.points === undefined ? [] : [{ spend: m.spend, points: m.points }],
    ),
  }
  const at = lineAt(curve, cents, rate)
  const rows: BasisRow[] = []
  if (at.yearly >= HALF_CENT)
    rows.push({
      part: 'points',
      label: PART_LABELS.points,
      detail: capitalize(
        listed(card.yearly_points.map((y) => yearlyPointsText(y, unit))),
      ),
      added: at.yearly,
    })
  const won: BasisRow[] = []
  let rest = false
  for (const [i, l] of sim.lines.entries()) {
    const { fee, over } = taxes.get(i) ?? { fee: 0, over: rate }
    const ahead = partsOf(l).filter((p) => p.returnPct > over + EPSILON)
    const spend = sum(ahead.map((p) => p.spend))
    const added = sum(ahead.map((p) => ((p.returnPct - over) * p.spend) / 100))
    if (added < HALF_CENT) {
      rest = true
      continue
    }
    if (spend < l.spend - HALF_CENT) rest = true
    const site = l.through?.find((t) => t.cardId === card.id)?.site
    const own: FeeRate = {
      rate: sum(ahead.map((p) => (p.returnPct - fee) * p.spend)) / spend,
      split: ahead.length > 1,
    }
    won.push({
      part: 'earning',
      label: site === undefined ? l.label : `${l.label} through ${site}`,
      detail: `${rateWords(own, fee > 0)} vs. ${pct(over - fee)}, on ${wholeDollars(spend)} a year`,
      added,
    })
  }
  rows.push(...won.sort((a, b) => b.added - a.added))
  for (const m of liveMilestones(card, today)) {
    if (m.points === undefined || at.spend + EPSILON < m.spend) continue
    rows.push({
      part: 'earning',
      label: SPEND_BONUS,
      detail: `${wholeDollars(m.spend)} in ${CAP_PERIODS[m.period]}`,
      added: (m.points * cents) / 100,
    })
  }
  if (rest)
    rows.push({
      part: 'earning',
      label: won.some((r) => r.label === 'Everything else')
        ? 'The rest'
        : 'Everything else',
      detail: `A no-fee ${pct(rate)} card earns as much or more`,
      added: 0,
    })
  return {
    points: at.yearly,
    earning: sum(rows.filter((r) => r.part === 'earning').map((r) => r.added)),
    rows,
    curve,
  }
}

export type BaselineYear = {
  rate: number // the no-fee card's, percent
  valuations: Wallet['valuations']
  today: string
}

export function aloneOn(
  catalog: Catalog,
  card: Card,
  lines: ResolvedLine[],
  { valuations, today }: BaselineYear,
): Simulation {
  const [sim] = simulateSingles(catalog, [card], lines, {
    filters: {
      kind: 'any',
      business: card.business,
      noAnnualFee: false,
      issuer: null,
      includeClosed: true,
    },
    memberships: [],
    valuations,
    start: today,
    parts: true,
  })
  if (!sim) throw new Error(`no simulation for ${card.id}`)
  return sim
}

// On federal taxes the card's own rate, since the point value it's read at
// can change after the IRS fee is known. `run`: its year on `lines`, when
// it's been worked out.
export function nextToBaseline(
  catalog: Catalog,
  card: Card,
  lines: ResolvedLine[],
  year: BaselineYear,
  run?: Simulation,
): BaselineSide {
  const { rate, valuations, today } = year
  const cents = currencyValuation(
    catalog,
    { valuations },
    card.currency,
  ).centsPerUnit
  const taxes: TaxLines = new Map()
  countedLines(catalog, lines).forEach((l, i) => {
    const feeOn = (business: boolean) =>
      irsFeePct(catalog, l.merchant, { business }, l.monthly)
    const own = feeOn(card.business)
    if (own > 0)
      taxes.set(i, {
        fee: own,
        over: own + Math.max(0, rate - feeOn(false)),
      })
  })
  return baselineSide(
    catalog,
    card,
    taxes.size === 0
      ? (run ?? aloneOn(catalog, card, lines, year))
      : aloneOn(
          catalog,
          card,
          lines.map((l) => ({ ...l, beforeIrsFee: true })),
          year,
        ),
    rate,
    cents,
    today,
    taxes,
  )
}
