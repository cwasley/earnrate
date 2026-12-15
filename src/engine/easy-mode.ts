import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { EPSILON, takenFewerPlaces } from './compare.ts'
import { supportsException, type EasyMapping } from './easy-groups.ts'
import {
  easyAllocations,
  easyProjection,
  type EasyProjection,
} from './easy-projection.ts'
import { openedOn } from './intro.ts'
import { cardValuation } from './valuation.ts'

type Options = Parameters<typeof easyProjection>[2] & {
  basis: 'typical' | 'edited'
  accepted?: EasyMapping
}

type Side = { id: string; earned: number; narrow: number }
type Score = { mapping: EasyMapping; earned: number; narrow: number }

function total(events: NonNullable<ReturnType<typeof easyAllocations>>) {
  return events.reduce((sum, event) => sum + event.earned, 0)
}

function fundedDefault(p: EasyProjection, keys: readonly string[]) {
  return p.lines.some((l) => !l.key || !keys.includes(l.key))
}

function partitions(p: EasyProjection) {
  const keys = p.exceptions.map((g) => g.key).sort()
  const sets: string[][] = [[]]
  for (const [i, key] of keys.entries()) {
    sets.push([key])
    for (const next of keys.slice(i + 1)) sets.push([key, next])
  }
  return sets.filter((set) => fundedDefault(p, set))
}

function compareTies(a: Score, b: Score) {
  const x = a.mapping.exception
  const y = b.mapping.exception
  return (
    Number(!!x) - Number(!!y) ||
    (x?.keys.length ?? 0) - (y?.keys.length ?? 0) ||
    a.narrow - b.narrow ||
    a.mapping.defaultId.localeCompare(b.mapping.defaultId) ||
    (x?.cardId ?? '').localeCompare(y?.cardId ?? '') ||
    (x?.keys.join() ?? '').localeCompare(y?.keys.join() ?? '')
  )
}

function bestMapping(p: EasyProjection) {
  // Complementary partitions can put exactly the same lines on a card in
  // either role. Eligibility is role-specific, the earnings are not.
  const cache = new Map<string, number | null>()
  function scores(role: 'default' | 'exception', keys: string[]) {
    const indexes = p.lines
      .filter(
        ({ key }) =>
          (key !== null && keys.includes(key)) === (role === 'exception'),
      )
      .map((l) => l.index)
      .join()
    const sides: Side[] = []
    for (const { card, canDefault } of p.candidates) {
      if (
        role === 'default'
          ? !canDefault
          : !supportsException(p.catalog, card, keys)
      )
        continue
      const key = card.id + ':' + indexes
      let earned = cache.get(key)
      if (earned === undefined) {
        const events = easyAllocations(p, card.id, role, keys)
        earned = events ? total(events) : null
        cache.set(key, earned)
      }
      if (earned !== null)
        sides.push({
          id: card.id,
          earned,
          narrow: Number(takenFewerPlaces(card.network)),
        })
    }
    // The other side can exclude only one ID. Keep ties around the
    // runner-up too, since EPSILON applies to the combined value.
    sides.sort((a, b) => b.earned - a.earned)
    const second = sides[1]
    return second
      ? sides.filter((s) => second.earned - s.earned <= EPSILON)
      : sides
  }

  const plans: Score[] = []
  for (const keys of partitions(p)) {
    const defaults = scores('default', keys)
    if (!defaults.length) continue
    const exceptions = keys.length ? scores('exception', keys) : []
    for (const general of defaults) {
      const defaultId = general.id
      if (!keys.length)
        plans.push({
          mapping: { defaultId },
          earned: general.earned,
          narrow: general.narrow,
        })
      for (const special of exceptions) {
        if (special.id === defaultId) continue
        plans.push({
          mapping: { defaultId, exception: { cardId: special.id, keys } },
          earned: general.earned + special.earned,
          narrow: general.narrow + special.narrow,
        })
      }
    }
  }
  const peak = plans.reduce(
    (max, plan) => Math.max(max, plan.earned),
    -Infinity,
  )
  return plans
    .filter((plan) => peak - plan.earned <= EPSILON)
    .sort(compareTies)[0]?.mapping
}

function assumptions(
  source: Catalog,
  owner: Wallet,
  p: EasyProjection,
  mapping: EasyMapping,
) {
  return p.candidates
    .filter(
      ({ card }) =>
        card.id === mapping.defaultId || card.id === mapping.exception?.cardId,
    )
    .map(({ card, holding, rotationGaps, assumedAnniversary }) => ({
      cardId: card.id,
      valuation: cardValuation(
        source,
        owner,
        source.cards.find((c) => c.id === card.id) ?? card,
      ),
      activated: holding.activated,
      chosen: holding.chosen,
      opened: openedOn(holding),
      anniversary: holding.anniversary ?? null,
      assumedAnniversary,
      rotationGaps,
    }))
}

export type EasyPlan = {
  mapping: EasyMapping
  earned: number
  allocations: NonNullable<ReturnType<typeof easyAllocations>>
  assumptions: ReturnType<typeof assumptions>
}

type Replay =
  | { status: 'valid'; plan: EasyPlan }
  | {
      status: 'invalid'
      reason:
        | 'missing-card'
        | 'duplicate-card'
        | 'invalid-default'
        | 'unfunded-default'
        | 'unsupported-exception'
        | 'uncovered'
    }

function replay(
  source: Catalog,
  owner: Wallet,
  p: EasyProjection,
  mapping: EasyMapping,
): Replay {
  const { defaultId, exception } = mapping
  const general = p.candidates.find((c) => c.card.id === defaultId)
  if (p.scope !== 'held' || !general)
    return { status: 'invalid', reason: 'missing-card' }
  if (!general.canDefault)
    return { status: 'invalid', reason: 'invalid-default' }
  if (exception) {
    if (exception.cardId === defaultId)
      return { status: 'invalid', reason: 'duplicate-card' }
    const special = p.candidates.find((c) => c.card.id === exception.cardId)
    if (!special) return { status: 'invalid', reason: 'missing-card' }
    if (!supportsException(p.catalog, special.card, exception.keys))
      return { status: 'invalid', reason: 'unsupported-exception' }
  }
  const funded = p.exceptions
    .map((g) => g.key)
    .filter((key) => exception?.keys.includes(key))
  if (funded.length && !fundedDefault(p, funded))
    return { status: 'invalid', reason: 'unfunded-default' }
  const ordinary = easyAllocations(p, defaultId, 'default', funded)
  const extra =
    exception && funded.length
      ? easyAllocations(p, exception.cardId, 'exception', funded)
      : []
  if (!ordinary || !extra) return { status: 'invalid', reason: 'uncovered' }
  const allocations = [...ordinary, ...extra].sort(
    (a, b) => a.date.localeCompare(b.date) || a.lineIndex - b.lineIndex,
  )
  return {
    status: 'valid',
    plan: {
      mapping,
      allocations,
      earned: total(ordinary) + total(extra),
      assumptions: assumptions(source, owner, p, mapping),
    },
  }
}

function unavailableReason(p: EasyProjection, ids: Options['ids']) {
  if (p.scope !== 'held') return 'empty-wallet'
  if (ids?.length === 0) return 'empty-restriction'
  if (!p.candidates.length) return 'missing-products'
  if (!p.lines.length) return 'no-counted-spend'
  return null
}

export function easyMode(catalog: Catalog, owner: Wallet, options: Options) {
  const p = easyProjection(
    catalog,
    owner,
    owner.cards.length ? options : { ...options, ids: [] },
  )
  const unavailable = unavailableReason(p, options.ids)
  const accepted = options.accepted
    ? replay(catalog, owner, p, options.accepted)
    : null
  const mapping = unavailable ? null : bestMapping(p)
  const winner = mapping ? replay(catalog, owner, p, mapping) : null
  const best = winner?.status === 'valid' ? winner.plan : null
  return {
    start: p.start,
    basis: options.basis,
    lines: p.lines,
    exceptions: p.exceptions,
    skipped: p.skipped,
    memberships: p.wallet.memberships,
    best,
    accepted,
    unavailable: best ? null : (unavailable ?? 'no-feasible-plan'),
  }
}
