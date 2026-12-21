import { z } from 'zod'
import { KebabId } from './common.ts'

// A cruise port: its name, the words people search it by, and the country
// it's in (ISO code; a U.S. territory by its own code), and how purchases
// there are paid where a source says. What a stop pays in comes from
// data/country-currencies.yaml. Bundled like
// data/perks.yaml, never in the catalog file the iPhone app downloads.
export const PortSchema = z.strictObject({
  id: KebabId,
  name: z.string().min(1), // "Cozumel"
  country: z.string().regex(/^[A-Z]{2}$/),
  aliases: z.array(z.string().min(1)).default([]),
  // cruise-account: purchases there go on the cruise account, as `evidence`
  // quotes the cruise line saying. maybe-cruise-account: a cruise line's
  // island with no page on file saying how purchases there are paid.
  paid_on: z.enum(['cruise-account', 'maybe-cruise-account']).optional(),
  evidence: z
    .array(z.strictObject({ url: z.url(), quote: z.string().min(1) }))
    .optional(),
  // An exception to how purchases there are paid, in the line's own terms,
  // shown with the stop's answer; every figure in `text` is in `quote`.
  note: z
    .strictObject({
      text: z.string().min(1),
      url: z.url(),
      quote: z.string().min(1),
    })
    .optional(),
})

export const PortsFileSchema = z.array(PortSchema).min(1)

export type Port = z.output<typeof PortSchema>
