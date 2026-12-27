import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { addMonths } from './bonus.ts'
import {
  canDefault,
  easyGroups,
  easySupports,
  supportsException,
} from './easy-groups.ts'
import { categoryMatches } from './evaluate.ts'
import { ALL_PERSONAL_CARDS, matchesFilters } from './explore.ts'
import {
  effectiveMemberships,
  missingMembership,
  paidMemberships,
} from './memberships.ts'
import { rotationGap } from './rotation.ts'
import { needsAnniversary } from './setup.ts'
import {
  simulateWallet,
  withCurrentPicks,
  type ResolvedLine,
  type SimulationAllocation,
} from './simulate.ts'
import { cardValuation } from './valuation.ts'
import { walletOn } from './wallet-on.ts'

type Options = { start: string; lines: ResolvedLine[]; ids?: readonly string[] }

export function easyProjection(
  source: Catalog,
  owner: Wallet,
  { start, lines: given, ids }: Options,
) {
  const groups = easyGroups(source, given)
  const lines = groups.lines.map((entry) => {
    const { line } = entry
    return line.merchant.source === 'category' &&
      categoryMatches('travel', line.merchant.category)
      ? { ...entry, line: { ...line, direct: true } }
      : entry
  })
  const held = new Map(
    walletOn(source, owner, start).cards.map((h) => [h.id, h]),
  )
  const scope: 'held' | 'catalog' = held.size ? 'held' : 'catalog'
  const memberships =
    scope === 'held'
      ? effectiveMemberships(source, owner.memberships, [...held.keys()])
      : [
          ...paidMemberships(source, {
            memberships: owner.memberships,
            merchantIds: lines.map((l) => l.line.merchant.merchantId),
          }),
        ]
  const paid = new Set(memberships)
  // simulateWallet resolves pooling from the simulated subset. A held card
  // still pools through the owner's other cards when run on its own.
  const catalog: Catalog = {
    ...source,
    cards: source.cards.map((card) => {
      if (!card.pools_into || !held.has(card.id)) return card
      const valuation = cardValuation(source, owner, card)
      return valuation.pooledFrom
        ? { ...card, currency: valuation.currency, pools_into: undefined }
        : card
    }),
  }
  const dates = Array.from({ length: 12 }, (_, i) =>
    addMonths(`${start.slice(0, 7)}-15`, i),
  )
  const candidates = catalog.cards
    .flatMap((card) => {
      if (ids && !ids.includes(card.id)) return []
      const original = held.get(card.id)
      if (scope === 'held' && !original) return []
      if (
        scope === 'catalog' &&
        (!matchesFilters(card, ALL_PERSONAL_CARDS) ||
          missingMembership(card, paid) !== null)
      )
        return []
      const holding: WalletCard = original
        ? { ...withCurrentPicks(card, original, start), cap_usage: {} }
        : { id: card.id, activated: [], cap_usage: {} }
      // Without a period key, the simulator never books cardmember-year spend.
      const assumedAnniversary =
        holding.anniversary === undefined && needsAnniversary(card)
      if (assumedAnniversary) holding.anniversary = start.slice(5)
      const rotationGaps = [
        ...new Set(
          dates
            .map((date) => rotationGap(card, date))
            .filter((g) => g !== null),
        ),
      ]
      return [
        {
          card,
          holding,
          assumedAnniversary,
          rotationGaps,
          canDefault: canDefault(catalog, card),
        },
      ]
    })
    .sort((a, b) => a.card.id.localeCompare(b.card.id))
  const wallet: Wallet = {
    ...owner,
    memberships,
    cards: scope === 'held' ? candidates.map((c) => c.holding) : [],
  }
  return { ...groups, lines, start, scope, catalog, wallet, candidates }
}

export type EasyProjection = ReturnType<typeof easyProjection>

export function easyAllocations(
  projection: EasyProjection,
  cardId: string,
  role: 'default' | 'exception',
  exceptionKeys: readonly string[] = [],
) {
  const { catalog, candidates, wallet, start } = projection
  const candidate = candidates.find((c) => c.card.id === cardId)
  if (!candidate || (role === 'default' && !candidate.canDefault)) return null
  if (
    exceptionKeys.length > 2 ||
    new Set(exceptionKeys).size !== exceptionKeys.length ||
    exceptionKeys.some(
      (key) => !projection.exceptions.some((g) => g.key === key),
    )
  )
    return null
  if (
    role === 'exception' &&
    !supportsException(catalog, candidate.card, exceptionKeys)
  )
    return null
  const lines = projection.lines.filter(({ key }) => {
    const special = key !== null && exceptionKeys.includes(key)
    return role === 'exception' ? special : !special
  })
  if (
    !lines.every((l) => easySupports(catalog, candidate.card, l.line.merchant))
  )
    return null
  const events: SimulationAllocation[] = []
  simulateWallet(
    catalog,
    { ...wallet, cards: [candidate.holding] },
    lines.map((l) => l.line),
    start,
    wallet.cards.map((h) => h.id),
    'you',
    false,
    (event) => events.push(event),
  )
  const allocated = []
  for (const event of events) {
    if (event.kind === 'not_worth_fee') continue
    const entry = lines[event.lineIndex]
    if (!entry || event.kind === 'unallocated') return null
    allocated.push({ ...event, lineIndex: entry.index })
  }
  return allocated
}
