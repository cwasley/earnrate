import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { cardChecked } from './checked.ts'
import { EPSILON } from './compare.ts'
import { easySupports } from './easy-groups.ts'
import { allocationTotal } from './easy-preview.ts'
import type { EasyProjection, easyAllocations } from './easy-projection.ts'
import { openedOn } from './intro.ts'
import { daysBetween } from './periods.ts'
import { STALE_AFTER_DAYS } from './recommend.ts'
import {
  simulateWallet,
  type ResolvedLine,
  type SimulationAllocation,
} from './simulate.ts'
import type { Confidence } from './types.ts'
import { cardValuation } from './valuation.ts'

type Allocations = NonNullable<ReturnType<typeof easyAllocations>>

function weakest(levels: Confidence[]): Confidence {
  if (levels.includes('low')) return 'low'
  return levels.includes('medium') ? 'medium' : 'high'
}

export function easyEarnings(
  source: Catalog,
  owner: Wallet,
  p: EasyProjection,
  allocations: Allocations,
  ids = new Set(allocations.map((a) => a.cardId)),
  earned = allocationTotal(allocations),
) {
  const assumptions = p.candidates
    .filter(({ card }) => ids.has(card.id))
    .map(({ card, holding, rotationGaps, assumedAnniversary }) => {
      const original = source.cards.find((c) => c.id === card.id) ?? card
      const checked = cardChecked(original, source)
      const rules = new Set(
        allocations
          .filter((a) => a.cardId === card.id)
          .flatMap(({ best }) => [
            best.rule?.id ?? 'base_rate',
            ...best.intro.map(({ intro }) => intro.id),
          ]),
      )
      return {
        cardId: card.id,
        valuation: cardValuation(source, owner, original),
        activated: holding.activated,
        chosen: holding.chosen,
        opened: openedOn(holding),
        anniversary: holding.anniversary ?? null,
        assumedAnniversary,
        rotationGaps,
        sourceUrls: original.source_urls,
        evidence: original.evidence.filter((e) => rules.has(e.rule)),
        checked,
        stale: daysBetween(checked.day, p.start) > STALE_AFTER_DAYS,
      }
    })
  const staleIds = new Set(
    assumptions.filter((a) => a.stale).map((a) => a.cardId),
  )
  const lines = p.lines.map(({ index, key, line }) => {
    const parts = allocations.filter((a) => a.lineIndex === index)
    const stale = parts.some((a) => staleIds.has(a.cardId))
    const unverified = parts.some((a) => a.best.rule?.unverified !== undefined)
    return {
      index,
      key,
      earned: allocationTotal(parts),
      stale,
      unverified,
      confidence: weakest([
        line.merchant.confidence,
        stale || unverified ? 'medium' : 'high',
      ]),
    }
  })
  return {
    allocations,
    assumptions,
    lines,
    confidence: weakest(lines.map((l) => l.confidence)),
    earned,
  }
}

type Run = ReturnType<typeof easyEarnings>

function flexibleRun(
  source: Catalog,
  owner: Wallet,
  p: EasyProjection,
  given: ResolvedLine[],
) {
  const { catalog, wallet, start, lines } = p
  const cards = new Map(p.candidates.map(({ card }) => [card.id, card]))
  const events: SimulationAllocation[] = []
  // Use the original booking constraints. The projection forces category
  // travel direct only for the fixed rules.
  simulateWallet(
    catalog,
    wallet,
    lines.map(({ index, line }) => ({
      ...line,
      direct: given[index]?.direct === true,
    })),
    start,
    [...cards.keys()],
    'you',
    false,
    (event) => events.push(event),
  )
  const allocations: Allocations = []
  for (const event of events) {
    if (event.kind === 'unallocated') return null
    if (event.kind === 'not_worth_fee') continue
    const entry = lines[event.lineIndex]
    const card = cards.get(event.cardId)
    if (!entry || !card || !easySupports(catalog, card, entry.line.merchant))
      return null
    allocations.push({ ...event, lineIndex: entry.index })
  }
  return easyEarnings(source, owner, p, allocations)
}

// Allocate the displayed gap by largest remainder, including negative offsets.
// Rounding the two sides independently per line can invent a gain on a tie.
function apportion(
  rows: { difference: number; dollars: number }[],
  total: number,
) {
  let left = total
  for (const row of rows) {
    row.dollars = Math.floor(row.difference + EPSILON)
    left -= row.dollars
  }
  const step = Math.sign(left)
  const remainder = (r: (typeof rows)[number]) =>
    (r.difference - r.dollars) * step
  for (const row of [...rows].sort((a, b) => remainder(b) - remainder(a))) {
    if (left === 0) break
    row.dollars += step
    left -= step
  }
}

const whole = (value: number) => Math.round(value + EPSILON)

function compare(plan: Run, reference: Run) {
  const parity = reference.earned - plan.earned <= EPSILON
  const dollars = whole(parity ? reference.earned : plan.earned)
  const gap = whole(reference.earned) - dollars
  const percent = parity
    ? 100
    : Math.min(99, whole((plan.earned / reference.earned) * 100))
  const totals = new Map(plan.lines.map((l) => [l.index, l.earned]))
  const groups = [...new Set(plan.lines.map((l) => l.key))].map((key) => {
    const lines = reference.lines
      .filter((l) => l.key === key)
      .map(({ index, earned }) => ({
        index,
        difference: earned - (totals.get(index) ?? 0),
        dollars: 0,
      }))
    return {
      key,
      lines,
      difference: lines.reduce((sum, l) => sum + l.difference, 0),
      dollars: 0,
    }
  })
  apportion(groups, gap)
  for (const group of groups) apportion(group.lines, group.dollars)
  groups.sort((a, b) => Number(a.dollars < 0) - Number(b.dollars < 0))
  return {
    dollars,
    percent,
    gap: gap || null,
    groups,
    confidence: weakest([plan.confidence, reference.confidence]),
  }
}

export function easyComparison(
  source: Catalog,
  owner: Wallet,
  p: EasyProjection,
  given: ResolvedLine[],
  best: Run,
  accepted: Run | null,
) {
  const flexible = flexibleRun(source, owner, p, given)
  if (!flexible) return null
  let method: 'flexible' | 'best' | 'accepted' = 'flexible'
  let reference = flexible
  if (best.earned > reference.earned + EPSILON) {
    method = 'best'
    reference = best
  }
  if (accepted && accepted.earned > reference.earned + EPSILON) {
    method = 'accepted'
    reference = accepted
  }
  if (reference.earned <= EPSILON) return null
  return {
    method,
    reference: { ...reference, dollars: whole(reference.earned) },
    best: compare(best, reference),
    accepted: accepted && compare(accepted, reference),
  }
}
