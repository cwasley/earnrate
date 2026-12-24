import { z } from 'zod'
import { IsoDate, KebabId } from './common.ts'

// What a subscription costs a month, from the company's own page: Bills'
// default amount for that bill when the person gives none. Only a service
// whose page states one price goes here. It stays out of the catalog file
// the iPhone app downloads, as data/perks.yaml does, and is checked by the
// weekly source check like a card: each price has a quote from one of
// `source_urls` (`rule` is the merchant id) that states it.
export const BillPricesSchema = z.strictObject({
  last_verified: IsoDate,
  verified_by: z.string().min(1),
  source_urls: z.array(z.url()).min(1),
  prices: z
    .array(
      z.strictObject({
        merchant: KebabId,
        monthly: z.number().positive(), // dollars
      }),
    )
    .min(1),
  // A phone company's monthly discount for Auto Pay from a bank account,
  // which a card loses unless it's one of `cards`. `per_line` is the most it
  // takes off a line, in dollars, where its page says; `from` is what gets
  // the discount, in words, whether or not earnrate has the card.
  auto_pay: z
    .array(
      z.strictObject({
        merchant: KebabId,
        called: z.string().min(1),
        per_line: z.number().positive().optional(),
        from: z.string().min(1),
        cards: z.array(KebabId).default([]),
      }),
    )
    .optional(),
  evidence: z
    .array(
      z.strictObject({
        rule: KebabId,
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .min(1),
})

export type BillPrices = z.output<typeof BillPricesSchema>
