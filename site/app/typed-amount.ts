import { splitPurchaseText } from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

const DOLLARS = String.raw`\$?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?`
// After other words only, as splitPurchaseText reads a trailing amount.
const NEGATIVE = new RegExp(String.raw`(?<=\S)\s+(-${DOLLARS})$`)
const ZERO = /(?:(?<=\S)\s+\$?0+(?:\.0{1,2})?$|^\$\s?0+(?:\.0{1,2})?\s)/

// The CLI's sentences for the same amounts (src/cli/args.ts), which can't be
// imported here: that module needs Node.
export const negativeAmountText = (typed: string) =>
  `An amount can't be negative (${typed}).`
export const ZERO_AMOUNT_TEXT = 'The amount must be more than $0.'

export function askedPurchase(
  catalog: Catalog,
  text: string,
): {
  merchant: string
  amount: number | null
  problem: string | null
} {
  const negative = NEGATIVE.exec(text.trim())
  if (negative) {
    const rest = text.trim().slice(0, negative.index)
    return {
      ...splitPurchaseText(catalog, rest),
      problem: negativeAmountText(negative[1] ?? ''),
    }
  }
  const asked = splitPurchaseText(catalog, text)
  return {
    ...asked,
    problem:
      asked.amount === null && ZERO.test(text.trim()) ? ZERO_AMOUNT_TEXT : null,
  }
}
