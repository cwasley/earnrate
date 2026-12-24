import { offerAnswer, shownOffers } from '../src/engine/offer-answer.ts'
import type { OfferFilters } from '../src/engine/offers.ts'
import { spendingAmounts } from '../src/engine/spending-range.ts'
import { formatOffers } from '../src/format/offers.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import type { Wallet } from '../src/schema/wallet.ts'

export const ANY_OFFER: OfferFilters = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  includeHeld: false,
}

// A welcome-offer answer's text on typical spending, up to `each` cards from
// a group.
export function offersText(
  catalog: Catalog,
  wallet: Wallet,
  filters: Partial<OfferFilters>,
  today: string,
  each = Infinity,
): string {
  const answer = offerAnswer(
    catalog,
    wallet,
    { ...ANY_OFFER, ...filters },
    today,
    spendingAmounts(catalog),
  )
  return formatOffers(answer, shownOffers(answer, each), catalog)
}
