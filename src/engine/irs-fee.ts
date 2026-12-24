import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { EPSILON } from './compare.ts'
import { isFederalTax, type Payment } from './federal-tax.ts'
import { cheapestFee, lowestPercent } from './tax-payments.ts'

// The lowest fee an IRS processor charges this card on a federal tax, as a
// percent of the payment. 0 for any other purchase, and where the fees
// aren't bundled.
export function irsFeePct(
  catalog: Catalog,
  payment: Payment,
  card: Pick<Card, 'business'> | undefined,
  amount: number | null,
): number {
  const tax = catalog.taxPayments
  if (!tax || !isFederalTax(payment)) return 0
  const kind = card?.business ? 'commercial_card' : 'credit_card'
  return amount
    ? (cheapestFee(tax, amount, kind).fee / amount) * 100
    : lowestPercent(tax, kind)
}

const RANKED_AFTER_FEE =
  "Ranked by what's left after the IRS fee, which is higher for business cards."

// Said when the fee puts a card below one that earns no more than it does.
export function afterFeeNote(
  ranked: readonly { effectiveReturnPct: number; irsFee: number }[],
): string | null {
  return ranked.some((e, i) =>
    ranked
      .slice(0, i)
      .some(
        (above) =>
          e.irsFee > above.irsFee + EPSILON &&
          e.effectiveReturnPct >= above.effectiveReturnPct - EPSILON,
      ),
  )
    ? RANKED_AFTER_FEE
    : null
}
