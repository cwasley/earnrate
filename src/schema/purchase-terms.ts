import { z } from 'zod'
import { CategoryId, KebabId } from './common.ts'
import { PerkEvidence } from './perks.ts'

// What cards' own terms leave out that the card schema can't hold without
// breaking installed iPhone apps: kept out of the catalog file they
// download, as data/perks.yaml is. The source check reads its quotes as
// `purchase-terms`, not as the cards' own, so a new one never changes a
// card's checked date.

// Payments many banks don't count as a purchase. `names` are what people
// type, `at_stores` those a store also sells ("usps money order"; "target
// venmo" can be paying with it), and `stores` merchants in the data that sell
// only this. `what` starts a sentence, and `plural` picks its verb.
const CashLikeKind = z.strictObject({
  id: KebabId,
  what: z.string().min(1),
  plural: z.literal(true).optional(),
  names: z.array(z.string().min(1)).min(1),
  at_stores: z.array(z.string().min(1)).default([]),
  stores: z.array(KebabId).default([]),
})

export const PurchaseTermsSchema = z.strictObject({
  cash_like: z.strictObject({
    note: z.string().min(1),
    kinds: z.array(CashLikeKind).min(1),
    // Words that can follow a name and still mean it ("venmo payment").
    after: z.array(z.string().regex(/^[a-z]+$/)),
    // A card covers a kind only by a quote that names it.
    terms: z.array(
      z.strictObject({
        card: KebabId,
        evidence: z
          .array(PerkEvidence.extend({ kinds: z.array(KebabId).min(1) }))
          .min(1),
      }),
    ),
  }),
  // Kinds of purchase a card's welcome offer doesn't count.
  bonus_leaves_out: z.array(
    z.strictObject({
      card: KebabId,
      categories: z.array(CategoryId).min(1),
      evidence: z.array(PerkEvidence).min(1),
    }),
  ),
  // Matched credits limited to something a gift card isn't, such as rides.
  // Beside data/perks.yaml's `gift_cards` terms, which name credits too.
  credits_without_gift_cards: z.array(
    z.strictObject({
      card: KebabId,
      credits: z.array(KebabId).min(1),
      evidence: z.array(PerkEvidence).min(1),
    }),
  ),
  // Spend milestones that don't count gift cards.
  milestones_without_gift_cards: z.array(
    z.strictObject({
      card: KebabId,
      milestones: z.array(KebabId).min(1),
      evidence: z.array(PerkEvidence).min(1),
    }),
  ),
  // Kinds of place a card's bonus might cover, where its terms list others
  // and don't say. It earns its everyday rate there, and an answer that `as`
  // (the kind the bonus does cover) would change isn't a sure one.
  unclear: z
    .array(
      z.strictObject({
        card: KebabId,
        categories: z.array(CategoryId).min(1),
        as: CategoryId,
        evidence: z.array(PerkEvidence).min(1),
      }),
    )
    .default([]),
})

export type PurchaseTerms = z.output<typeof PurchaseTermsSchema>
