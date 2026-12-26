import { z } from 'zod'
import { IsoDate, KebabId } from './common.ts'
import { PerkEvidence } from './perks.ts'

// How banks treat a purchase in a U.S. territory, only where their own words
// settle it. Kept out of the catalog file the iPhone app downloads, as
// data/perks.yaml is, and a file of its own so older engines still read the
// rest of data/. The source check reads its quotes as `territories`.
const Territory = z.enum(['AS', 'GU', 'MP', 'PR', 'VI'])

export const TerritoriesSchema = z.strictObject({
  // Rates limited to U.S. purchases that also pay in `territories`: on every
  // card of an `issuer`, or on the `cards` whose own terms say so.
  us_purchases: z.array(
    z
      .strictObject({
        issuer: KebabId.optional(),
        cards: z.array(KebabId).min(1).optional(),
        territories: z.array(Territory).min(1),
        last_verified: IsoDate,
        evidence: z.array(PerkEvidence).min(1),
      })
      .refine((e) => (e.issuer === undefined) !== (e.cards === undefined), {
        message: 'needs an issuer or cards, not both',
      }),
  ),
  // Cards whose agreement charges the foreign transaction fee only on charges
  // in a foreign currency, so never in a territory, which uses U.S. dollars.
  fee_only_in_foreign_currency: z.array(
    z.strictObject({
      cards: z.array(KebabId).min(1),
      last_verified: IsoDate,
      evidence: z.array(PerkEvidence).min(1),
    }),
  ),
})

export type Territories = z.output<typeof TerritoriesSchema>
