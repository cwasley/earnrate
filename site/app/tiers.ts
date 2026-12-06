import { tierGroups } from '../../src/engine/memberships.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// Tiers are listed lowest first (data/memberships.yaml), and the engine
// answers from the highest one held.
export function highestTier(
  tierIds: readonly string[],
  memberships: readonly string[],
): string | undefined {
  return [...tierIds].reverse().find((id) => memberships.includes(id))
}

// Memberships with only the highest tier of each group: an older wallet can
// hold several, and saving any membership keeps just that one.
export function oneTierEach(
  catalog: Catalog,
  memberships: readonly string[],
): string[] {
  const lower = new Set(
    tierGroups(catalog).flatMap(({ tiers }) => {
      const ids = tiers.map((t) => t.id)
      const top = highestTier(ids, memberships)
      return ids.filter((id) => id !== top)
    }),
  )
  return memberships.filter((m) => !lower.has(m))
}
