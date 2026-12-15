import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import {
  allocationTotal,
  bestHeldMapping,
  easyPreview,
  fundedDefault,
  pooledProjection,
  type EasyBatch,
  type PreviewContext,
} from './easy-preview.ts'
import { supportsException, type EasyMapping } from './easy-groups.ts'
import {
  easyAllocations,
  easyProjection,
  type EasyProjection,
} from './easy-projection.ts'
import { openedOn } from './intro.ts'
import { cardValuation } from './valuation.ts'

type Options = Parameters<typeof easyProjection>[2] & PreviewContext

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
  if (!general) return { status: 'invalid', reason: 'missing-card' }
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
  if (!fundedDefault(p, funded))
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
      earned: allocationTotal(ordinary) + allocationTotal(extra),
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

function catalogPreview(
  catalog: Catalog,
  owner: Wallet,
  p: EasyProjection,
  options: Options,
  batch?: EasyBatch,
) {
  const result = easyPreview(
    p,
    { ...options, savedMemberships: owner.memberships },
    batch,
  )
  if (result.status !== 'complete') return result
  const { defaultId, exception } = result.mapping
  const cards = p.candidates.filter(
    ({ card }) => card.id === defaultId || card.id === exception?.cardId,
  )
  const wallet = { ...owner, cards: cards.map((c) => c.holding) }
  const pooled = new Set(
    cards
      .filter(({ card }) => cardValuation(catalog, wallet, card).pooledFrom)
      .map(({ card }) => card.id),
  )
  const selected = replay(
    catalog,
    wallet,
    pooledProjection(p, pooled),
    result.mapping,
  )
  const { fees, annualEstimate, total, unknownFees } = result
  if (selected.status !== 'valid')
    return {
      status: 'unavailable',
      reason: 'no-feasible-plan',
      total,
      unknownFees,
    } as const
  return {
    status: 'complete' as const,
    plan: selected.plan,
    fees,
    annualEstimate,
    total,
    unknownFees,
  }
}

export function easyMode(
  catalog: Catalog,
  owner: Wallet,
  options: Options,
  batch?: EasyBatch,
) {
  const p = easyProjection(catalog, owner, options)
  const unavailable = unavailableReason(p, options.ids)
  const accepted = !options.accepted
    ? null
    : p.scope === 'held'
      ? replay(catalog, owner, p, options.accepted)
      : ({ status: 'invalid', reason: 'missing-card' } as const)
  const mapping = unavailable ? null : bestHeldMapping(p)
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
    preview:
      p.scope === 'catalog'
        ? catalogPreview(catalog, owner, p, options, batch)
        : null,
  }
}
