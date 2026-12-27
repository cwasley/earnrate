// What paying federal taxes by card costs, from the IRS's processors
// (data/tax-payments.yaml): the cheapest processor's fee on a payment, what
// a card nets after it (tax answers), and what a welcome offer is worth
// once that fee is paid on its minimum (the site's taxes page). Node-free.
import type { Catalog } from '../schema/catalog.ts'
import type { TaxPayments } from '../schema/tax-payments.ts'
import { bonusMerchantQualifies } from './bonus.ts'
import { isFederalTax, type Payment } from './federal-tax.ts'
import {
  billerFeeText,
  cardFeeWarning,
  roundCents,
  taxFeeAssumption,
  taxFeeText,
  taxNetText,
  taxYearText,
} from './text.ts'

export type CardKind = 'credit_card' | 'commercial_card'
type Processor = TaxPayments['processors'][number]

export const percentFee = (
  fee: { percent: number; minimum: number },
  amount: number,
) => roundCents(Math.max((fee.percent / 100) * amount, fee.minimum))

// The processor charging the least on `amount`, and its fee. Ties go to the
// processor listed first.
export function cheapestFee(
  tax: TaxPayments,
  amount: number,
  kind: CardKind = 'credit_card',
): { processor: Processor; fee: number } {
  const [first, ...rest] = tax.processors.map((processor) => ({
    processor,
    fee: percentFee(processor[kind], amount),
  }))
  if (first === undefined) throw new Error('no tax payment processors')
  return rest.reduce((best, p) => (p.fee < best.fee ? p : best), first)
}

// The lowest percent any processor charges for a kind of card.
export const lowestPercent = (tax: TaxPayments, kind: CardKind) =>
  Math.min(...tax.processors.map((p) => p[kind].percent))

// A welcome offer with its whole minimum paid as tax: the fee on the
// minimum, and the first-year value less it. An offer with no minimum
// needs no tax payment, so no fee.
export function offerAfterTaxFee(
  tax: TaxPayments,
  offer: { spend: number; firstYearValue: number },
  kind: CardKind,
): { fee: number; net: number } {
  const fee = offer.spend > 0 ? cheapestFee(tax, offer.spend, kind).fee : 0
  return { fee, net: roundCents(offer.firstYearValue - fee) }
}

const TAXES = 'government.taxes'

export const isTaxPayment = (category: string) =>
  category === TAXES || category.startsWith(`${TAXES}.`)

export const isOtherTax = (payment: Payment) =>
  isTaxPayment(payment.category) && !isFederalTax(payment)

// The warning where a biller may add a card fee that isn't on file.
export const unknownFeeText = (
  catalog: Catalog,
  payment: Payment,
): string | null =>
  isOtherTax(payment)
    ? cardFeeWarning('Tax offices')
    : billerFeeText(catalog, payment.category)

// The IRS processors are in the U.S., so a tax payment made from abroad
// charges no foreign transaction fee.
export const taxPaidAtHome = <P extends { country: string }>(
  purchase: P,
  category: string,
): P =>
  isTaxPayment(category) && purchase.country !== 'US'
    ? { ...purchase, country: 'US' }
    : purchase

// The note says the net; under a headline that says it (`net.headline`),
// `net.note` is the same note without the figure.
export type TaxFeeLines = {
  note: string
  net: TaxNet
  assumption: string
}
export type TaxNet = { headline: string; note: string }

// For a federal tax payment: the line that says what the answer's card nets
// after the lowest fee an IRS processor charges it, and the assumption behind
// it. A business card is counted at the commercial card fee, as the taxes
// page counts business offers. `gain` is what the card brings in on `amount`;
// without both, the line is in percent. Null for any other purchase, and
// where the fees aren't bundled.
export function taxFeeLines(
  catalog: Catalog,
  payment: Payment,
  card: { id: string; name: string; business: boolean; returnPct: number },
  amount: number | null,
  gain: number | null,
  forBonus = false,
): TaxFeeLines | null {
  const tax = catalog.taxPayments
  if (!tax || !isFederalTax(payment)) return null
  const kind: CardKind = card.business ? 'commercial_card' : 'credit_card'
  const paid =
    amount === null || gain === null ? null : cheapestFee(tax, amount, kind)
  const processor =
    paid?.processor ??
    tax.processors.reduce((low, p) =>
      p[kind].percent < low[kind].percent ? p : low,
    )
  const { percent, minimum } = processor[kind]
  const net =
    paid !== null && gain !== null
      ? roundCents(gain - paid.fee)
      : card.returnPct - percent
  const text = (figure: boolean) =>
    taxFeeText({
      card: card.name,
      business: card.business,
      percent,
      fee: paid?.fee ?? null,
      minimum: paid !== null && paid.fee <= minimum,
      net,
      // Nothing to say of a bonus the payment is already for, or on a card
      // whose terms leave taxes out.
      helpsBonus:
        !forBonus &&
        card.returnPct > 0 &&
        bonusMerchantQualifies(catalog, card.id, {
          merchantId: null,
          category: payment.category,
        }),
      figure,
    })
  return {
    note: text(true),
    net: { headline: taxNetText(net, paid !== null), note: text(false) },
    assumption: taxFeeAssumption(processor.name),
  }
}

// The note on a year of paying `monthly` toward a tax with these cards: what
// its rewards count, or the store answer's warning where no fee is on file.
// Null for any other spending, and where the fees aren't bundled.
export function taxYearNote(
  catalog: Catalog,
  payment: Payment,
  cards: readonly { business: boolean }[],
  monthly: number,
): string | null {
  if (isOtherTax(payment)) return unknownFeeText(catalog, payment)
  const tax = catalog.taxPayments
  if (!tax || !isFederalTax(payment)) return null
  const feeOn = (kind: CardKind) => {
    const { processor, fee } = cheapestFee(tax, monthly, kind)
    const { percent, minimum } = processor[kind]
    return { percent, fee: fee <= minimum ? fee : null }
  }
  const business = cards.some((c) => c.business)
  return taxYearText({
    personal:
      !business || cards.some((c) => !c.business) ? feeOn('credit_card') : null,
    business: business ? feeOn('commercial_card') : null,
  })
}

const dollars = (n: number) => `$${n.toFixed(2)}`

// Each processor, limit and the e-file note needs a quote from one of the
// file's pages, 3 to 20 words, that states its values as the file has them.
export function taxPaymentProblems(tax: TaxPayments): string[] {
  const problems: string[] = []
  const pages = new Set(tax.source_urls.map((u) => u.split('#')[0]))
  const quotes = (rule: string) =>
    tax.evidence.filter((e) => e.rule === rule).map((e) => e.quote)
  const needs = (rule: string, values: string[]) => {
    const found = quotes(rule)
    if (found.length === 0)
      problems.push(`tax payments: no evidence for ${rule}`)
    for (const v of values)
      if (found.length > 0 && !found.some((q) => q.includes(v)))
        problems.push(`tax payments ${rule}: no quote states ${v}`)
  }
  for (const p of tax.processors)
    needs(p.id, [
      p.name,
      `${String(p.credit_card.percent)}%`,
      `${dollars(p.credit_card.minimum)} minimum`,
      dollars(p.debit_card),
      `${String(p.commercial_card.percent)}%`,
      `${dollars(p.commercial_card.minimum)} minimum`,
    ])
  for (const l of tax.limits)
    needs(l.id, [l.form, `${String(l.count)} per ${l.per}`])
  needs('e_file', ['e-file'])
  const ids = new Set([
    ...tax.processors.map((p) => p.id),
    ...tax.limits.map((l) => l.id),
    'e_file',
  ])
  for (const e of tax.evidence) {
    if (!ids.has(e.rule))
      problems.push(`tax payments evidence: unknown rule '${e.rule}'`)
    if (!pages.has(e.url.split('#')[0]))
      problems.push(
        `tax payments evidence for ${e.rule}: ${e.url} isn't in source_urls`,
      )
    const words = e.quote.trim().split(/\s+/).length
    if (words < 3 || words > 20)
      problems.push(
        `tax payments evidence for ${e.rule}: quote should be 3-20 words, not ${String(words)}`,
      )
  }
  return problems
}
