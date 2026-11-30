import { z } from 'zod'
import { CategoryId, KebabId, Mcc } from './common.ts'

// The form of every raw value MapKit gives a kind of place; tests/apple-poi
// checks each one used against the iOS SDK's list.
const AppleCategory = z.string().regex(/^MKPOICategory[A-Z][A-Za-z]+$/)

export const CategorySchema = z
  .strictObject({
    id: CategoryId,
    name: z.string().min(1),
    // Typical MCCs, as hints for explanations and the LLM fallback. Matching is
    // by category, not by these.
    mccs: z.array(Mcc).default([]),
    // Everyday words people search by ("groceries"), besides the name.
    aliases: z.array(z.string().min(1)).default([]),
    // Kinds of place this category covers that earnrate.dev offers by name
    // for a store it doesn't know, besides the category itself: "Coffee
    // shop" for fast food. Each is one of the aliases, so search finds it too.
    places: z.array(z.string().min(1)).optional(),
    // What a ranking here can't express, like whether the purchase can go on a
    // card at all. Answers lead with it.
    // Subcategories without one inherit it.
    note: z.string().min(1).optional(),
    // Cards the note names, linked beside it (the Bilt cards on rent): their
    // rules can't show what they earn here. Inherited with the note.
    cards: z.array(KebabId).min(1).optional(),
    // Answered by its note alone: no ranking or pick. Subcategories inherit it.
    unranked: z.literal(true).optional(),
    // Bought as a service, a category reads "on" (3x on flights); places read
    // "at". Subcategories inherit it.
    preposition: z.literal('on').optional(),
    // Bought only on a website or app (online retail): a purchase here is an
    // online one unless the person says otherwise. Subcategories inherit it.
    channel: z.literal('online').optional(),
    slug: z.string().optional(), // its search page, when not from its name
    // Answered by that category's search page instead of one of its own; its
    // own address redirects there.
    page: CategoryId.optional(),
    // Kinds of place people take for this one that it doesn't cover, by
    // category id: superstores and warehouse clubs for supermarkets. An
    // answer about the category says they don't count.
    excludes: z.array(CategoryId).min(1).optional(),
    // Apple Maps' kinds of place (MKPointOfInterestCategory raw values) that
    // are this category, for a place the iPhone app finds near the person
    // whose name earnrate doesn't know. Only kinds that plainly are it.
    apple_poi: z.array(AppleCategory).min(1).optional(),
  })
  .refine((c) => !c.unranked || c.note !== undefined, {
    message: 'an unranked category needs a note to answer with',
  })
  .refine((c) => c.cards === undefined || c.note !== undefined, {
    message: "a category's cards are the ones its note names",
  })
  .refine(
    (c) =>
      (c.places ?? []).every((p) =>
        c.aliases.some((a) => a.toLowerCase() === p.toLowerCase()),
      ),
    { message: "each of a category's places is one of its aliases" },
  )

export const CategoriesFileSchema = z
  .array(CategorySchema)
  .min(1)
  .refine(
    (cats) => {
      const kinds = cats.flatMap((c) => c.apple_poi ?? [])
      return new Set(kinds).size === kinds.length
    },
    { message: "an Apple Maps kind of place is one category's, not two" },
  )

export type Category = z.output<typeof CategorySchema>
