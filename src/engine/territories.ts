import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { isUsTerritory } from './countries.ts'

// The cards whose bank counts a purchase in this U.S. territory as made in
// the U.S. (data/territories.yaml); none anywhere else.
export function countsAsUs(
  catalog: Catalog,
  country: string,
): ReadonlySet<string> {
  if (!isUsTerritory(country)) return new Set()
  const code = country.toUpperCase()
  const entries = (catalog.territories?.us_purchases ?? []).filter((e) =>
    e.territories.some((t) => t === code),
  )
  return new Set(
    catalog.cards
      .filter((c) =>
        entries.some((e) => e.issuer === c.issuer || e.cards?.includes(c.id)),
      )
      .map((c) => c.id),
  )
}

// A card's foreign transaction fee on a purchase outside the 50 states: 0 in
// a territory when its agreement charges it only in a foreign currency, null
// when it isn't on file.
export const foreignFeeIn = (
  catalog: Catalog,
  card: Pick<Card, 'id' | 'foreign_transaction_fee'>,
  country: string,
): number | null =>
  isUsTerritory(country) &&
  catalog.territories?.fee_only_in_foreign_currency.some((e) =>
    e.cards.includes(card.id),
  )
    ? 0
    : card.foreign_transaction_fee
