import { z } from 'zod'
import { IsoDate, KebabId } from './common.ts'

// A processor's fee: a percent of the payment with a dollar minimum, or a
// flat dollar amount.
const PercentFee = z.strictObject({
  percent: z.number().positive(),
  minimum: z.number().nonnegative(),
})

// The processors the IRS approves for paying federal taxes by card, and
// how often a card can pay each kind of tax, from irs.gov. Tax answers and
// the site's taxes page read it; it stays out of the catalog file the iPhone
// app downloads, as data/perks.yaml does. Checked by the weekly source check
// like a card: every value has a quote from one of `source_urls`.
export const TaxPaymentsSchema = z.strictObject({
  last_verified: IsoDate,
  verified_by: z.string().min(1),
  source_urls: z.array(z.url()).min(1),
  processors: z
    .array(
      z.strictObject({
        id: KebabId,
        name: z.string().min(1),
        credit_card: PercentFee,
        debit_card: z.number().positive(), // dollars per payment
        commercial_card: PercentFee,
      }),
    )
    .min(1),
  // The most card payments the IRS takes for one kind of payment.
  limits: z
    .array(
      z.strictObject({
        id: KebabId,
        form: z.string().min(1), // "Form 1040-ES"
        payment: z.string().min(1), // "estimated tax"
        count: z.number().int().positive(),
        per: z.enum(['month', 'quarter', 'year']),
      }),
    )
    .default([]),
  // The IRS page listing the higher fees when paying while e-filing.
  e_file_url: z.url(),
  // `rule` is a processor's or limit's id, or `e_file`.
  evidence: z
    .array(
      z.strictObject({
        rule: z.string().min(1),
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .min(1),
})

export type TaxPayments = z.output<typeof TaxPaymentsSchema>
