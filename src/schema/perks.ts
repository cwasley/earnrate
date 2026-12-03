import { z } from 'zod'
import { CardNetwork, IsoDate, KebabId } from './common.ts'

// Card facts the card files' strict schema has no field for. Kept out of the
// catalog file the iPhone app downloads, whose schemas refuse a field they
// don't know: the engine gets them bundled when it's built instead. Each
// quote comes from one of its card's `source_urls`, and the weekly source
// check reads it with that card's.
const Evidence = z.strictObject({
  url: z.url(),
  quote: z.string().min(1),
})

// A card's credit (its `credits` id) taken off at checkout, not paid back
// later: the card is charged only the rest and earns only on that. With
// `any_card`, the credit goes into one balance any card on that network can
// spend (Uber Cash), so a wallet's credits there add up to one.
export const CheckoutCreditSchema = z.strictObject({
  card: KebabId,
  credit: KebabId,
  // The issuer's name for it, said in place of "<store> credit".
  name: z.string().min(1).optional(),
  any_card: CardNetwork.optional(),
  evidence: z.array(Evidence).min(1),
})

// One card's part of a store perk: when to activate it by and how long it's
// free from then, the later of `months` and `until` when both are given.
export const PerkCardSchema = z.strictObject({
  card: KebabId,
  activate_by: IsoDate,
  months: z.number().int().positive(),
  until: IsoDate.optional(),
  note: z.string().min(1).optional(),
  evidence: z.array(Evidence).min(1),
})

// A membership some cards include at a store (DashPass at DoorDash). The
// store publishes no dollar value for it, so it's shown, never counted.
export const StorePerkSchema = z.strictObject({
  id: KebabId,
  name: z.string().min(1),
  at: z.array(KebabId).min(1), // merchant ids
  // What it does, in the store's own terms, with no amount.
  gives: z.string().min(1),
  // It applies only to orders paid with the card that activated it.
  pay_with_card: z.literal(true).optional(),
  cards: z.array(PerkCardSchema).min(1),
})

// A card's credits its issuer says to activate, not enroll in (Chase), so
// answers use that word, or `verb` when it says another ("opt in"). With
// `with`, what's activated is a membership the credits come with, activated
// with the card (DashPass, Instacart+). `each: year` when the issuer wants it
// done again every year. A `verb` or `each` is backed by a quote among the
// card's evidence for each credit that says it.
export const ActivatedCreditsSchema = z.strictObject({
  card: KebabId,
  credits: z.array(KebabId).min(1),
  with: z.string().min(1).optional(),
  verb: z.literal('opt in').optional(),
  each: z.literal('year').optional(),
})

export const PerksFileSchema = z.strictObject({
  checkout: z.array(CheckoutCreditSchema).default([]),
  perks: z.array(StorePerkSchema).default([]),
  activate: z.array(ActivatedCreditsSchema).default([]),
})

export type CheckoutCredit = z.output<typeof CheckoutCreditSchema>
export type StorePerk = z.output<typeof StorePerkSchema>
export type PerkCard = z.output<typeof PerkCardSchema>
export type Perks = z.output<typeof PerksFileSchema>
