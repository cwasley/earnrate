import { z } from 'zod'
import { KebabId } from './common.ts'

// Purchase protections from each issuer's own pages: kept out of the card
// files and the catalog file the iPhone app downloads, as data/perks.yaml
// is (src/schema/CLAUDE.md). Each quote comes from one of its card's
// `source_urls`, and the weekly source check reads it with that card's.
const Evidence = z.strictObject({
  url: z.url(),
  quote: z.string().min(1),
  // As on a card's evidence: set only after seeing the quote in a popup or
  // drawer the page builds on click from its embedded data.
  in_popup: z.literal(true).optional(),
})

// Dollar terms the issuer states. Each one is in a quote, so a number
// can't drift from the page (integrity check).
const Terms = {
  max: z.number().positive().optional(), // per claim
  deductible: z.number().nonnegative().optional(), // per claim
  claims: z.number().int().positive().optional(), // per 12 months
}

// Covers the phones on a monthly cell phone bill paid with the card.
export const CellPhoneProtectionSchema = z.strictObject({
  card: KebabId,
  ...Terms,
  evidence: z.array(Evidence).min(1),
})

// Collision damage coverage on a rental paid for with the card, once the
// rental company's own collision waiver is declined. `primary` pays before
// the renter's own car insurance, `secondary` after it; left out when the
// issuer's readable pages don't say which.
export const CarRentalCoverageSchema = z.strictObject({
  card: KebabId,
  coverage: z.enum(['primary', 'secondary']).optional(),
  ...Terms,
  // Where the coverage as recorded holds: `us_only` when the issuer states
  // its terms only for rentals in the U.S., `worldwide` when it says so and
  // leaves nowhere out, else `not_in` for the countries it leaves out
  // (two-letter codes) and `not_in_part` for a country it leaves out only a
  // part of that has no code (GB for Northern Ireland). Each is in a quote
  // (integrity check). With none of them, where it holds isn't on file, and
  // answers outside the U.S. say to check the bank's guide.
  geography: z.enum(['us_only', 'worldwide']).optional(),
  not_in: z.array(z.string().regex(/^[A-Z]{2}$/)).optional(),
  not_in_part: z.array(z.string().regex(/^[A-Z]{2}$/)).optional(),
  // A condition the issuer adds in its own words ("Primary when renting for
  // business purposes"), said after the coverage.
  note: z.string().min(1).optional(),
  // `us_only` when the note holds only for rentals in the U.S. ("For New
  // York residents it's secondary inside the U.S."): answers for a rental
  // abroad leave it out. Needs a note and a quote naming the U.S.
  note_geography: z.enum(['us_only']).optional(),
  evidence: z.array(Evidence).min(1),
})

export const ProtectionsFileSchema = z.strictObject({
  cell_phone: z.array(CellPhoneProtectionSchema).default([]),
  car_rental: z.array(CarRentalCoverageSchema).default([]),
})

export type CellPhoneProtection = z.output<typeof CellPhoneProtectionSchema>
export type CarRentalCoverage = z.output<typeof CarRentalCoverageSchema>
export type Protections = z.output<typeof ProtectionsFileSchema>
