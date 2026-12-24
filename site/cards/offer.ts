import { offerShortTerms, withOfferDays } from '../../src/engine/offers.ts'
import { inEffect } from '../../src/engine/periods.ts'
import { currencyName } from '../../src/engine/text.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// "$200 after $500 in 3 months", or null with no public offer today.
export function offerToday(
  catalog: Catalog,
  card: Card,
  today: string,
): string | null {
  const o = card.welcome_offer
  return o === undefined || !inEffect(o, today)
    ? null
    : offerShortTerms(
        withOfferDays(catalog, card.id, o),
        currencyName(catalog, card.currency),
      )
}
