import { z } from 'zod'
import { IsoDate, KebabId } from './common.ts'

const CurrencyCode = z.string().regex(/^[A-Z]{3}$/)

// A cruise line's onboard account, as the line's own pages state it: the
// currency it bills in (by itinerary, in the line's words, where it
// differs), whether the card is charged once at the end or each time the
// account reaches a limit, and the hold on the card. Bundled like
// data/perks.yaml, never in the catalog file the iPhone app downloads, and
// checked by the source check: every fact has a quote from `source_urls`.
export const CruiseLineSchema = z.strictObject({
  line: KebabId, // the cruise line's merchant id
  last_verified: IsoDate,
  verified_by: z.string().min(1),
  source_urls: z.array(z.url()).default([]),
  billed_in: z
    .array(
      z.strictObject({
        currency: CurrencyCode,
        // The itineraries this currency is for, in the line's own words; an
        // entry without `where` is the currency otherwise.
        where: z.array(z.string().min(1)).min(1).optional(),
      }),
    )
    .min(1)
    .optional(),
  // Billed in each ship's own currency, which the line doesn't list.
  ship_currency: z.literal(true).optional(),
  charged: z.enum(['at-end', 'as-you-go']).optional(),
  hold: z
    .strictObject({
      amount: z.number().positive(),
      currency: CurrencyCode,
      // Left out when the line's quote doesn't say what the hold is per.
      per: z.enum(['account', 'person-day']).optional(),
      up_to: z.literal(true).optional(), // the line states a maximum
    })
    .optional(),
  // What the line's pages don't state, or state two ways.
  todo: z.array(z.string().min(1)).optional(),
  // `rule`: billed_in.<currency>, ship_currency, charged or hold.
  evidence: z
    .array(
      z.strictObject({
        rule: z
          .string()
          .regex(/^(?:billed_in\.[A-Z]{3}|ship_currency|charged|hold)$/),
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .default([]),
})

export const CruiseLinesFileSchema = z.array(CruiseLineSchema).min(1)

export type CruiseLine = z.output<typeof CruiseLineSchema>
