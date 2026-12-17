import { z } from 'zod'
import { CategoryId, KebabId } from './common.ts'

// What each card issuer's travel site (and an airline-run one like
// AAdvantage Hotels) books, from the issuer's own pages: kept out of the
// merchant files and the catalog file the iPhone app downloads, as
// data/perks.yaml is (src/schema/CLAUDE.md). Each quote comes from one of
// its card's `source_urls`, and the weekly source check reads it with that
// card's.
const Evidence = z.strictObject({
  card: KebabId,
  url: z.url(),
  quote: z.string().min(1),
  in_popup: z.literal(true).optional(),
})

export const TravelSiteSchema = z.strictObject({
  // The site itself (`kind: portal`) or one kind of booking on it
  // (`kind: booking`), as a merchant id.
  merchant: KebabId,
  // The site's name in a reminder: "Only for hotels booked through Capital
  // One Travel."
  site: z.string().min(1),
  // What's booked, mid-sentence ("hotels", "Airbnb stays"); left out for a
  // rate on the whole site.
  what: z.string().min(1).optional(),
  // The kinds of travel an answer about that kind counts this booking for:
  // `travel` only for a rate on anything the site books. Empty for a
  // booking with no category of its own (vacation rentals, activities).
  books: z.array(CategoryId),
  // The issuer pays its bonus here only on bookings paid when made.
  prepaid: z.literal(true).optional(),
  cruises_unlisted: z.literal(true).optional(),
  evidence: z.array(Evidence).min(1),
})

export const TravelSitesFileSchema = z.array(TravelSiteSchema)

export type TravelSite = z.output<typeof TravelSiteSchema>
