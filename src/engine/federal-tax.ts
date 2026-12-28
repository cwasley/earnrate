import { isTaxPayment } from './tax-payments.ts'
import type { MerchantResolution } from './types.ts'

export type Payment = Pick<MerchantResolution, 'category' | 'input' | 'place'>

const NOT_FEDERAL = /\b(?:state|city|county|local|property|real estate)\b/i
const FEDERAL =
  /\b(?:irs|internal revenue services?|federal|(?:pay)?1040(?:es)?|payusatax|usataxpymt|self[- ]employ(?:ment|ed))\b/i
const ANY_TAX =
  /^(?:\W*\b(?:my|the|government|income|estimated|quarterly|back|tax(?:e?s)?|payments?|bills?)\b)+\W*$/i

// A tax the IRS's processors collect, the only kind whose card fees are on
// file. Plain "taxes" are taken as federal, which the answer says, unless a
// place comes with them ("taxes in washington state"). Any other name is a
// tax office of its own ("Franchise Tax Board", said to be taxes).
export const isFederalTax = ({ category, input, place }: Payment) =>
  isTaxPayment(category) &&
  !NOT_FEDERAL.test(input) &&
  (FEDERAL.test(input) || (place === undefined && ANY_TAX.test(input)))
