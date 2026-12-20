import { walletProblems } from '../data/integrity.ts'
import { IsoDate } from '../schema/common.ts'
import { WalletSchema } from '../schema/wallet.ts'
import { EPSILON, takenFewerPlaces } from './compare.ts'
import {
  canDefault,
  supportsException,
  type EasyMapping,
} from './easy-groups.ts'
import { easyAllocations, type EasyProjection } from './easy-projection.ts'

export type PreviewContext = {
  basis: 'typical' | 'edited'
  ids?: readonly string[]
  accepted?: EasyMapping
  walletRevision?: number
  catalogVersion?: string
  selectionGeneration?: number
}

type Value = { earned: number; fees: number; narrow: number }
type Side = Value & { id: string; pooled?: true }
type Score = Value & { mapping: EasyMapping }
type Group = { keys: string[]; defaults: Side[]; exceptions: Side[] }

type PartialPreview = {
  status: 'partial'
  next: number
  total: number
  groups: Group[]
  checksum: string
}

// Half-open offsets into the sorted eligible products. Only a contiguous
// prefix can be resumed, so each ID is evaluated in just one batch.
export type EasyBatch = { from: number; to: number; prior?: PartialPreview }

const net = (v: Value) => v.earned - v.fees

export function allocationTotal(
  events: NonNullable<ReturnType<typeof easyAllocations>>,
) {
  return events.reduce((sum, event) => sum + event.earned, 0)
}

export function fundedDefault(p: EasyProjection, keys: readonly string[]) {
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
    a.fees - b.fees ||
    Number(!!x) - Number(!!y) ||
    (x?.keys.length ?? 0) - (y?.keys.length ?? 0) ||
    a.narrow - b.narrow ||
    a.mapping.defaultId.localeCompare(b.mapping.defaultId) ||
    (x?.cardId ?? '').localeCompare(y?.cardId ?? '') ||
    (x?.keys.join() ?? '').localeCompare(y?.keys.join() ?? '')
  )
}

type Pools = Map<string, string[]>

function catalogPools(candidates: EasyProjection['candidates']) {
  const ids = new Set(
    candidates
      .filter(({ card }) => card.annual_fee !== undefined)
      .map(({ card }) => card.id),
  )
  const pools: Pools = new Map()
  for (const { card } of candidates) {
    if (!card.pools_into || !ids.has(card.id)) continue
    const partners = card.pools_into.when_wallet_has.filter(
      (id) => ids.has(id) && id !== card.id,
    )
    if (partners.length) pools.set(card.id, partners)
  }
  return pools
}

// A side is simulated on its own. Freeze the currency the partner unlocks
// without adding that partner to the cards that can take the spending.
export function pooledProjection(
  p: EasyProjection,
  ids: ReadonlySet<string>,
): EasyProjection {
  if (!ids.size) return p
  const cards = p.catalog.cards.map((card) =>
    ids.has(card.id) && card.pools_into
      ? { ...card, currency: card.pools_into.currency, pools_into: undefined }
      : card,
  )
  const catalog = { ...p.catalog, cards }
  const candidates = p.candidates.map((c) => {
    if (!ids.has(c.card.id)) return c
    const card = cards.find((card) => card.id === c.card.id) ?? c.card
    return { ...c, card, canDefault: canDefault(catalog, card) }
  })
  return { ...p, catalog, candidates }
}

function leaders(sides: Side[]) {
  // The other side can exclude only one ID. Two per exact value suffice,
  // but keep near ties because EPSILON applies to the combined value.
  sides.sort(
    (a, b) =>
      net(b) - net(a) ||
      a.fees - b.fees ||
      a.narrow - b.narrow ||
      a.id.localeCompare(b.id),
  )
  const second = sides[1]
  if (!second) return sides
  return sides.filter((s, i) => {
    const earlier = sides[i - 2]
    return (
      net(second) - net(s) <= EPSILON && (!earlier || net(earlier) !== net(s))
    )
  })
}

function scoreGroups(
  p: EasyProjection,
  candidates: EasyProjection['candidates'],
  pools: Pools = new Map(),
  prior?: Group[],
) {
  const dependent = new Set([...pools.keys(), ...[...pools.values()].flat()])
  const variants = candidates.map((candidate) => ({
    ...candidate,
    projection: p,
  }))
  const poolIds = new Set(
    candidates.map(({ card }) => card.id).filter((id) => pools.has(id)),
  )
  if (poolIds.size) {
    const projection = pooledProjection(p, poolIds)
    for (const candidate of projection.candidates) {
      if (poolIds.has(candidate.card.id))
        variants.push({ ...candidate, projection })
    }
  }
  // Complementary partitions can put exactly the same lines on a card in
  // either role. Eligibility is role-specific, the earnings are not.
  const cache = new Map<string, number | null>()
  function scores(
    role: 'default' | 'exception',
    keys: string[],
    previous: Side[] = [],
  ) {
    const indexes = p.lines
      .filter(
        ({ key }) =>
          (key !== null && keys.includes(key)) === (role === 'exception'),
      )
      .map((l) => l.index)
      .join()
    const sides = [...previous]
    for (const { card, canDefault, projection } of variants) {
      if (projection !== p && !keys.length) continue
      const fees = p.scope === 'held' ? 0 : card.annual_fee
      if (fees === undefined) continue
      if (
        role === 'default'
          ? !canDefault
          : !supportsException(projection.catalog, card, keys)
      )
        continue
      const key = card.id + ':' + card.currency + ':' + indexes
      let earned = cache.get(key)
      if (earned === undefined) {
        const events = easyAllocations(projection, card.id, role, keys)
        earned = events ? allocationTotal(events) : null
        cache.set(key, earned)
      }
      if (earned !== null)
        sides.push({
          id: card.id,
          ...(projection !== p && { pooled: true as const }),
          earned,
          fees,
          narrow: Number(takenFewerPlaces(card.network)),
        })
    }
    if (!keys.length || !dependent.size) return leaders(sides)
    // Only independent cards are interchangeable across every partner.
    return [
      ...sides.filter((s) => dependent.has(s.id)),
      ...leaders(sides.filter((s) => !dependent.has(s.id))),
    ]
  }

  return partitions(p).map((keys, i) => ({
    keys,
    defaults: scores('default', keys, prior?.[i]?.defaults),
    exceptions: keys.length
      ? scores('exception', keys, prior?.[i]?.exceptions)
      : [],
  }))
}

function winner(groups: Group[], pools: Pools = new Map()) {
  const matches = (side: Side, partner: Side) =>
    !!side.pooled === !!pools.get(side.id)?.includes(partner.id)
  const plans: Score[] = []
  for (const { keys, defaults, exceptions } of groups) {
    for (const general of defaults) {
      const defaultId = general.id
      if (!keys.length)
        plans.push({
          mapping: { defaultId },
          earned: general.earned,
          fees: general.fees,
          narrow: general.narrow,
        })
      for (const special of exceptions) {
        if (
          special.id === defaultId ||
          !matches(general, special) ||
          !matches(special, general)
        )
          continue
        plans.push({
          mapping: { defaultId, exception: { cardId: special.id, keys } },
          earned: general.earned + special.earned,
          fees: general.fees + special.fees,
          narrow: general.narrow + special.narrow,
        })
      }
    }
  }
  const peak = plans.reduce((max, plan) => Math.max(max, net(plan)), -Infinity)
  return plans
    .filter((plan) => peak - net(plan) <= EPSILON)
    .sort(compareTies)[0]
}

export function bestHeldMapping(p: EasyProjection) {
  return winner(scoreGroups(p, p.candidates))?.mapping
}

// This detects stale or truncated local batches, not untrusted input.
// Keep the catalog and spending out of the returned continuation.
function checksum(value: unknown) {
  const text = JSON.stringify(value)
  let a = 0x811c9dc5
  let b = 5381
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 16777619)
    b = Math.imul(b, 33) ^ code
  }
  return a.toString(36) + ':' + b.toString(36)
}

function valid(p: EasyProjection) {
  const { catalog, wallet } = p
  const currencies = new Set(catalog.currencies.map((c) => c.id))
  return (
    p.scope === 'catalog' &&
    !wallet.cards.length &&
    IsoDate.safeParse(p.start).success &&
    WalletSchema.safeParse(wallet).success &&
    !walletProblems(wallet, catalog).length &&
    wallet.memberships.every((id) =>
      catalog.memberships.some((m) => m.id === id),
    ) &&
    new Set(catalog.cards.map((c) => c.id)).size === catalog.cards.length &&
    currencies.size === catalog.currencies.length &&
    p.candidates.every(
      ({ card }) =>
        currencies.has(card.currency) &&
        (!card.pools_into || currencies.has(card.pools_into.currency)) &&
        (card.annual_fee === undefined ||
          (Number.isFinite(card.annual_fee) && card.annual_fee >= 0)),
    )
  )
}

export function easyPreview(
  p: EasyProjection,
  context: PreviewContext & { savedMemberships: readonly string[] },
  batch?: EasyBatch,
) {
  const { ids } = context
  const candidates = ids
    ? p.candidates.filter(({ card }) => ids.includes(card.id))
    : p.candidates
  const total = candidates.length
  const unknownFees = candidates
    .filter(({ card }) => card.annual_fee === undefined)
    .map(({ card }) => card.id)
  const unavailable = (
    reason:
      | 'invalid-data'
      | 'empty-restriction'
      | 'missing-products'
      | 'no-counted-spend'
      | 'invalid-batch'
      | 'unknown-fees'
      | 'no-feasible-plan',
  ) => ({ status: 'unavailable' as const, reason, total, unknownFees })
  if (!Array.isArray(context.savedMemberships) || !valid(p))
    return unavailable('invalid-data')
  if (ids?.length === 0) return unavailable('empty-restriction')
  if (!total) return unavailable('missing-products')
  if (!p.lines.length) return unavailable('no-counted-spend')
  const { from, to, prior } = batch ?? { from: 0, to: total }
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    from >= total ||
    to <= from ||
    (prior ? prior.next !== from || prior.total !== total : from !== 0)
  )
    return unavailable('invalid-batch')
  // Source-check dates can refresh between batches without changing rates.
  const { checks: _checks, ...catalogRules } = p.catalog
  const input =
    prior || to < total
      ? checksum([
          catalogRules,
          p.wallet,
          context.savedMemberships,
          p.start,
          p.lines,
          p.skipped,
          candidates.map(({ card }) => card.id),
          ids,
          context.basis,
          context.accepted,
          context.catalogVersion,
          context.walletRevision,
          context.selectionGeneration,
        ])
      : ''
  const stamp = ({ status, next, groups }: Omit<PartialPreview, 'checksum'>) =>
    checksum([input, status, next, groups])
  if (prior && prior.checksum !== stamp(prior))
    return unavailable('invalid-batch')
  const pools = catalogPools(candidates)
  const groups = scoreGroups(
    p,
    candidates.slice(from, to),
    pools,
    prior?.groups,
  )
  if (to < total) {
    const prefix = { status: 'partial' as const, next: to, total, groups }
    return { ...prefix, checksum: stamp(prefix) }
  }
  const best = winner(groups, pools)
  if (!best)
    return unavailable(
      unknownFees.length === total ? 'unknown-fees' : 'no-feasible-plan',
    )
  return {
    status: 'complete' as const,
    total,
    unknownFees,
    mapping: best.mapping,
    earned: best.earned,
    fees: best.fees,
    annualEstimate: net(best) > EPSILON ? net(best) : null,
  }
}
