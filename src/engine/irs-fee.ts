import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { EPSILON } from './compare.ts'
import { isFederalTax, type Payment } from './federal-tax.ts'
import { cheapestFee, lowestPercent } from './tax-payments.ts'
import { roundCents } from './text.ts'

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

// A ranked row's figures less that fee, for a ranking whose line above says
// what the first card nets. Any other purchase's row comes back as it is.
export function afterIrsFee<
  T extends {
    cardId: string
    effectiveReturnPct: number
    earned: number | null
    withMembership?: { membership: string; effectiveReturnPct: number }[]
  },
>(catalog: Catalog, payment: Payment, row: T, amount: number | null): T {
  const card = catalog.cards.find((c) => c.id === row.cardId)
  const fee = irsFeePct(catalog, payment, card, amount)
  if (fee === 0) return row
  // Exact, so 2.625% less 1.75% reads as 0.88%, not 0.87%.
  const less = (pct: number) => Math.round((pct - fee) * 1e6) / 1e6
  return {
    ...row,
    effectiveReturnPct: less(row.effectiveReturnPct),
    earned:
      row.earned === null || amount === null
        ? row.earned
        : roundCents(row.earned - (amount * fee) / 100),
    ...(row.withMembership && {
      withMembership: row.withMembership.map((m) => ({
        ...m,
        effectiveReturnPct: less(m.effectiveReturnPct),
      })),
    }),
  }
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
