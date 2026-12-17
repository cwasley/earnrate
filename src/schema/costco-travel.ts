import { z } from 'zod'
import { IsoDate, KebabId } from './common.ts'

// What Costco itself adds to a Costco Travel booking, from costco.com and
// costcotravel.com: the Executive membership's reward and when a booking's
// Digital Costco Shop Card comes. Bundled like data/perks.yaml, never in
// the catalog file the iPhone app downloads, and checked by the source
// check like a card: every value has a quote from one of `source_urls`.
export const CostcoTravelSchema = z.strictObject({
  last_verified: IsoDate,
  verified_by: z.string().min(1),
  source_urls: z.array(z.url()).min(1),
  merchant: KebabId,
  executive_reward: z.strictObject({
    membership: KebabId,
    rate: z.number().positive(), // percent
    cap: z.number().positive(), // dollars of reward in any 12 months
    not_on: z.array(z.string().min(1)).min(1), // "taxes", "port charges"
  }),
  shop_card_days: z.number().int().positive(), // about, after the trip starts
  // `rule`: executive.rate, executive.cap, executive.not_on, executive.after
  // or shop_card.
  evidence: z
    .array(
      z.strictObject({
        rule: z.enum([
          'executive.rate',
          'executive.cap',
          'executive.not_on',
          'executive.after',
          'shop_card',
        ]),
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .min(1),
})

export type CostcoTravel = z.output<typeof CostcoTravelSchema>
