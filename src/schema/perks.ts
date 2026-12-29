import { z } from 'zod'
import {
  CardNetwork,
  CategoryId,
  CurrencyId,
  IsoDate,
  KebabId,
} from './common.ts'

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
// done again every year. `paid_after_trial` when the card gives that
// membership free only for a trial and it must then be paid for while the
// credits last (Instacart+ after 3 months), unlike one free as long as the
// credits are (DashPass on Sapphire). A `verb`, `each` or
// `paid_after_trial` is backed by a quote among the card's evidence for each
// credit that says it.
export const ActivatedCreditsSchema = z.strictObject({
  card: KebabId,
  credits: z.array(KebabId).min(1),
  with: z.string().min(1).optional(),
  verb: z.literal('opt in').optional(),
  each: z.literal('year').optional(),
  paid_after_trial: z.literal(true).optional(),
})

const MonthDay = z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)

// A card whose quarterly picks are made at the issuer in a window before the
// quarter (U.S. Bank Cash+): for each quarter of the year, the day the window
// opens and the last day to choose (MM-DD, as the issuer's table gives them,
// both before the quarter starts). Picks made after the last day start
// `late_business_days` business days after they're made and aren't
// backdated.
export const ChooseAheadSchema = z.strictObject({
  card: KebabId,
  windows: z
    .array(
      z.strictObject({
        quarter: z.number().int().min(1).max(4),
        from: MonthDay,
        by: MonthDay,
      }),
    )
    .length(4),
  late_business_days: z.number().int().positive(),
  evidence: z.array(Evidence).min(1),
})

// A card whose activated bonuses pay only from the day they're activated,
// not back to the period's first day (Discover's rotating 5%), unlike
// Chase's, where activating by the deadline counts the whole quarter.
export const NotBackdatedSchema = z.strictObject({
  card: KebabId,
  evidence: z.array(Evidence).min(1),
})

// A pick that stays until it's changed but that the issuer lets the
// cardholder change only in some months (Bilt Obsidian's 3X category, in
// January), by month number.
export const ChangeMonthsSchema = z.strictObject({
  card: KebabId,
  choice: KebabId,
  months: z.array(z.number().int().min(1).max(12)).min(1),
  evidence: z.array(Evidence).min(1),
})

// The no-fee card a fee card is weighed against: it earns `rate` percent on
// everything. Each card listed is one on file that earns exactly that.
export const FeeBaselineSchema = z.strictObject({
  rate: z.number().positive(),
  cards: z.array(KebabId).min(1),
})

// What a card's fee buys besides credits and points, as a person would say
// it, one fixed label per kind. Insurance, purchase protection and account
// features have no kind on purpose, so they can't be entered.
export const PERK_LABELS = {
  lounge: 'Airport lounge access',
  'checked-bag': 'Free first checked bag',
  companion: 'Companion fare or pass',
  'elite-status': 'Elite status',
  'seat-upgrade': 'Seat upgrades',
  'priority-boarding': 'Priority boarding',
  'transfer-partners': 'Points transfer to partners',
  'trusted-traveler-credit': 'Global Entry fee credit',
  'hotel-collection': 'Extras at luxury hotels',
  'rental-car-status': 'Rental car status',
  'inflight-discount': 'Money off inflight purchases',
  'award-discount': 'Discount on award travel',
  subscription: 'Free membership or trial',
} as const

export type NamedPerkKind = keyof typeof PERK_LABELS
const NAMED_PERK_KINDS = Object.keys(PERK_LABELS) as [
  NamedPerkKind,
  ...NamedPerkKind[],
]

export const PERK_LABEL_MAX = 28
export const PERK_WITH_MAX = 24
// A card's `special` perks, outside the kinds above, each with its own label.
export const SPECIAL_PERKS_MAX = 2

// The kinds a fee section may show among its first three. The rest are
// only behind "and N more".
export const TOP_PERK_KINDS: ReadonlySet<PerkKind> = new Set<PerkKind>([
  'lounge',
  'checked-bag',
  'companion',
  'elite-status',
  'seat-upgrade',
  'priority-boarding',
  'transfer-partners',
  'trusted-traveler-credit',
  'special',
])

// The kinds a fee section may count in dollars, each only through a brand
// with a `brand_prices` row for it (`perkPrice`). Every other perk is named.
export const COUNTED_PERK_KINDS = ['checked-bag'] as const
export type CountedPerkKind = (typeof COUNTED_PERK_KINDS)[number]

export const PerkEvidence = z.strictObject({
  url: z.url(),
  quote: z.string().min(1),
  in_popup: z.literal(true).optional(),
})

// Shown in `order` (1..n per card). `with` names the program ("Extra
// Legroom"), every word of it in one quote. `brand` (a `brands` merchant with
// a `brand_prices` row for the kind) makes a counted kind counted; without
// it the perk is named only.
const PerkFields = {
  order: z.number().int().positive(),
  with: z.string().min(1).max(PERK_WITH_MAX).optional(),
  brand: KebabId.optional(),
  evidence: z.array(PerkEvidence).min(1),
}

// What a perk pays every year in a currency of `side_currencies`.
const PaysSchema = z.strictObject({
  in: z.string().min(1),
  amount: z.number().positive(),
})

export const CardPerkSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(NAMED_PERK_KINDS), ...PerkFields }),
  // Every figure in its label is in a quote.
  z.strictObject({
    kind: z.literal('special'),
    label: z.string().min(1).max(PERK_LABEL_MAX),
    pays: PaysSchema.optional(),
    ...PerkFields,
  }),
])

// Every fee card has an entry, `perks: []` when nothing is worth naming.
export const CardPerksSchema = z.strictObject({
  card: KebabId,
  perks: z.array(CardPerkSchema),
})

// A merchant whose co-brand cards get a tap for how much the person uses
// it, in place of Less/More. `short_name` is what people call it when the
// merchant's name reads long in the tap's question ("Fly Southwest?"):
// shorter than that name, and made only of its words.
export const BrandSchema = z.strictObject({
  merchant: KebabId,
  kind: z.enum(['airline', 'hotel', 'store']),
  short_name: z.string().min(1).optional(),
  cards: z.array(KebabId).min(1),
})

// The same bank's cheaper versions of a fee card, dearest first. A bank
// decides each switch itself, so an answer only says to ask.
export const CheaperVersionsSchema = z.strictObject({
  card: KebabId,
  versions: z.array(KebabId).min(1),
})

// What a brand charges for what a counted perk replaces, from its own page,
// shaped like data/bill-prices.yaml: each price has a quote stating it,
// `rule: <merchant>.<kind>`, from one of `source_urls`.
export const BrandPricesSchema = z.strictObject({
  last_verified: IsoDate,
  verified_by: z.string().min(1),
  source_urls: z.array(z.url()).min(1),
  prices: z
    .array(
      z.strictObject({
        merchant: KebabId,
        kind: z.enum(COUNTED_PERK_KINDS),
        each_way: z.number().positive(), // dollars
      }),
    )
    .min(1),
  evidence: z
    .array(
      z.strictObject({
        rule: z.string().regex(/^[a-z0-9-]+\.[a-z0-9-]+$/),
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .min(1),
})

// A travel credit the trip page names, by the kinds of booking it pays on:
// category ids, `travel` for anything the credit's own `match` covers. Where
// it's booked (a travel site, or direct) comes from that `match`. `us_only`
// when it pays only in the U.S. Each kind, and the U.S., is named in one of
// the card's quotes for the credit, and the credit's `match` covers each
// kind (integrity check), so a tag adds no fact of its own.
export const TripCreditSchema = z.strictObject({
  card: KebabId,
  credit: KebabId,
  books: z.array(CategoryId).min(1),
  us_only: z.literal(true).optional(),
})

// Rewards that can be spent only at one brand's stores (Nordstrom Notes,
// REI rewards): `at` names the brand's merchants. They count only on a
// purchase there; anywhere else the card is ranked as earning nothing.
// Every card earning the currency quotes where its rewards can be used.
export const BrandOnlySchema = z.strictObject({
  currency: CurrencyId,
  at: z.array(KebabId).min(1), // merchant ids
  // The brand's name where a row has room for its rate only ("Nordstrom"),
  // when its stores' names are too long for that.
  name: z.string().min(1).optional(),
  evidence: z
    .array(
      z.strictObject({
        card: KebabId,
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .min(1),
})

// A card's credit (its `credits` id) its issuer limits to purchases in the
// U.S.: abroad it covers nothing, so it's never counted, led on or offered.
// Each quote says so in the issuer's words.
export const UsOnlyCreditSchema = z.strictObject({
  card: KebabId,
  credit: KebabId,
  evidence: z.array(Evidence).min(1),
})

// A card's matched credit that pays only on purchases made online (a
// rental prepaid on the company's own site): a purchase in person never
// gets it. Each quote says so in the issuer's words.
export const OnlineOnlyCreditSchema = UsOnlyCreditSchema

// A card's matched credit paid back later whose issuer says the part of a
// purchase it covers earns nothing: the card is charged all of it but earns
// only on the rest. Each quote says so in the issuer's words. One taken off
// at checkout goes in `checkout`, which already means this.
export const UnrewardedCreditSchema = UsOnlyCreditSchema

// A card rule whose note says only which places count, or a caveat true of
// every card (a restaurant inside a hotel codes as the hotel), not
// something the shopper must do: a pick under it needn't wait for the
// phone's answer. `note_hash` is `noteHash` (src/schema/checks.ts) of the
// note that was reviewed: the iPhone app bundles this list but downloads
// card rules, so a note changed since doesn't count as plain.
export const PlainRuleNoteSchema = z.strictObject({
  card: KebabId,
  rule: KebabId,
  note_hash: z.string().regex(/^[0-9a-f]{16}$/),
})

export const PaymentRuleNoteSchema = PlainRuleNoteSchema.extend({
  quote: z.string().min(1),
})

// A welcome offer whose issuer states its window in days ("within the
// first 90 days"): its deadline counts those days from opening and its
// terms say them, while the card's `months` stays the window everywhere
// else. Each quote is one of the card's own welcome_offer quotes.
// `offer` is the welcome offer the days belong to: the app keeps this file
// from its bundle but downloads offers, so a different offer ignores them.
// `outside` names the stores (merchant ids) the qualifying purchase must be
// outside of, which a quote names ("outside of REI"). `ended` keeps the entry
// of an offer that waited for one purchase once the card no longer has it,
// for bonuses tracked at it; its quotes stay as they were read.
export const OfferDaysSchema = z.strictObject({
  card: KebabId,
  days: z.number().int().positive(),
  outside: z.array(KebabId).min(1).optional(),
  ended: z.literal(true).optional(),
  offer: z
    .strictObject({
      points: z.number().positive().optional(),
      dollars: z.number().positive().optional(),
      spend: z.number().nonnegative(),
      months: z.number().int().positive(),
    })
    .refine(
      (o) => (o.points === undefined) !== (o.dollars === undefined),
      'an offer needs points or dollars, not both',
    ),
  evidence: z.array(Evidence).min(1),
})

// What a card's own terms say about gift cards: the `rule` or `credit` that
// isn't paid on them, or with neither, that the card earns nothing. What narrows it: `stores`,
// where it's bought; `where`, how (`online` in a browser or the store's app,
// `web` in a browser only); and `of`, whose it is (the store's own, and those
// named: "visa"). `note` says what to know when the words typed leave that
// open.
export const GiftCardTermSchema = z
  .strictObject({
    card: KebabId,
    rule: KebabId.optional(),
    credit: KebabId.optional(),
    stores: z.array(KebabId).min(1).optional(),
    where: z.enum(['online', 'web']).optional(),
    of: z.array(z.string().min(1)).min(1).optional(),
    note: z.string().min(1).optional(),
    evidence: z.array(PerkEvidence).min(1),
  })
  .refine(
    (t) =>
      t.note !== undefined || (t.where === undefined && t.of === undefined),
    'a term the words may leave open needs a note',
  )
  .refine(
    (t) =>
      t.credit === undefined ||
      (t.rule === undefined && t.where === undefined && t.of === undefined),
    "a credit's term names no rule and leaves nothing open",
  )

// A currency a program pays beside its points (Bilt Cash). `worth` is what a
// dollar of it counts for in dollars: with it, what a perk `pays` is a
// credit wherever the card's credits are (src/engine/account-terms.ts), on
// and after `from`; without it, the perk is named and never counted. `on` is
// what it buys, `note` its limits, said beside what the card is worth.
export const SideCurrencySchema = z.strictObject({
  name: z.string().min(1),
  worth: z.number().positive().optional(),
  from: IsoDate.optional(),
  note: z.string().min(1).optional(),
  on: z.string().min(1),
  evidence: z.array(Evidence).min(1),
})

// Cards whose issuer gives accounts opened on or after `from` other terms.
// Older accounts keep theirs until their first anniversary on or after it,
// or for good where the issuer lets them opt out (`opt_out`). With
// `anniversary: next_statement` the issuer counts it from the first billing
// cycle after the opening day, up to a month later. The new terms
// drop the credits in `ends`; each perk in `perks` takes the place of the
// card's `card_perks` one with that order, or comes after them. The card
// file holds the older terms, which installed iPhone apps show to everyone.
// Quoted under `<card>.from`, `<card>.earlier`, `<card>.opt-out`,
// `<card>.anniversary`, `<card>.<credit>` and `<card>.perk.<order>`.
export const AccountTermsSchema = z.strictObject({
  last_verified: IsoDate,
  verified_by: z.string().min(1),
  source_urls: z.array(z.url()).min(1),
  cards: z
    .array(
      z.strictObject({
        card: KebabId,
        from: IsoDate,
        opt_out: z.literal(true).optional(),
        anniversary: z.literal('next_statement').optional(),
        ends: z.array(KebabId).min(1),
        perks: z
          .array(
            z.strictObject({
              order: z.number().int().positive(),
              label: z.string().min(1).max(PERK_LABEL_MAX),
              pays: PaysSchema.optional(),
            }),
          )
          .default([]),
      }),
    )
    .min(1),
  evidence: z
    .array(
      z.strictObject({
        rule: z.string().regex(/^[a-z0-9-]+\.[a-z0-9.-]+$/),
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .min(1),
})

const NameWords = z.string().regex(/^[a-z0-9]+( [a-z0-9]+)*$/)

// Written as one string so data/perks.yaml stays short; a list already split
// is taken as it is.
const listOf = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.split(/,\s*/) : v),
    z.array(item).min(1),
  )
const WordList = listOf(NameWords)
const CategoryList = listOf(CategoryId)

// Words after a store's name that leave the answer sure; any other makes it
// likely. The comment in data/perks.yaml says what each list does.
export const ExtraWordsSchema = z.strictObject({
  plain: WordList,
  departments: WordList,
  goods: WordList,
  goods_stores: CategoryList,
  kinds: z.array(
    z.strictObject({
      words: WordList,
      stores: CategoryList.optional(),
      counter: z.literal(true).optional(),
    }),
  ),
  counters: CategoryList,
  located: CategoryList,
  sellers: listOf(KebabId),
  stops: WordList,
  streets: WordList,
  place_starts: WordList,
  place_ends: WordList,
  cities: WordList,
})

// Words typed with a store that change what's bought or where, read by
// src/merchants/said.ts. `gift_cards.note` is what an answer says when a
// card's terms changed it. `sold_in`: "groceries at Target" is Target, not a
// grocery store. `inside`: a store where a card's terms pay its own store's
// rate because it's inside that one ("starbucks in target").
// `extra_words`: the words after a store's name that leave the answer sure,
// read by src/merchants/longer-name.ts.
export const PurchaseWordsSchema = z.strictObject({
  gift_cards: z.strictObject({
    words: z.array(z.string().regex(/^[a-z0-9]+( [a-z0-9]+)*$/)).min(1),
    note: z.string().min(1),
    terms: z.array(GiftCardTermSchema),
  }),
  sold_in: z.array(
    z.strictObject({
      things: z.array(CategoryId).min(1),
      stores: z.array(CategoryId).min(1),
    }),
  ),
  inside: z.array(
    z.strictObject({
      card: KebabId,
      store: KebabId,
      at: KebabId,
      evidence: z.array(PerkEvidence).min(1),
    }),
  ),
  // Optional: a bundle stored before it existed has none.
  extra_words: ExtraWordsSchema.optional(),
})

// A name with the issuer's or program's own words for the change. `picture`
// is for a page that is an image of text, which the source check can't read:
// what it said on the day someone read it.
const FormerNameSchema = z.union([
  z.strictObject({
    name: z.string().min(1),
    evidence: z.array(Evidence).min(1),
  }),
  z.strictObject({
    name: z.string().min(1),
    picture: z.strictObject({
      source_url: z.url(),
      read: IsoDate,
      text: z.string().min(1),
    }),
  }),
])

// What people call a card besides its own name, for finding it only
// (`src/engine/other-names.ts`). The brand of a card in `brands`,
// `brand_only` or `only_at`, and its points program, are worked out from
// those, so an entry holds only what they don't say.
export const CardNamesSchema = z.strictObject({
  cards: z
    .array(
      z.strictObject({
        id: KebabId,
        // The one name to show beside the card's own, only when its own
        // doesn't say what people call it.
        shown: z.string().min(1).optional(),
        former: z.array(FormerNameSchema).min(1).optional(),
        of: z.array(KebabId).min(1).optional(), // merchant ids
        also: z.array(z.string().min(1)).min(1).optional(),
      }),
    )
    .min(1),
  // Names a points program had before.
  programs: z
    .array(
      z.strictObject({
        currency: CurrencyId,
        former: z.array(FormerNameSchema).min(1),
      }),
    )
    .default([]),
})

// Words for the pills under a card's name (`src/engine/card-pills.ts`) where
// the data's own names don't give them: `rewards`, a brand's rewards that are
// neither one kind of store's nor plain points; `members`,
// who can have a card with that `requires_membership`, when "<its name>
// members" doesn't say it.
const PillText = z.string().min(1).max(28)
export const CardPillsSchema = z.strictObject({
  rewards: z.array(z.strictObject({ currency: CurrencyId, text: PillText })),
  members: z.array(z.strictObject({ membership: KebabId, text: PillText })),
})

export const PerksFileSchema = z.strictObject({
  checkout: z.array(CheckoutCreditSchema).default([]),
  perks: z.array(StorePerkSchema).default([]),
  activate: z.array(ActivatedCreditsSchema).default([]),
  // Optional, not defaulted: an iPhone app's stored bundle from before a
  // section existed has no key for it.
  choose_ahead: z.array(ChooseAheadSchema).optional(),
  activation_not_backdated: z.array(NotBackdatedSchema).optional(),
  change_months: z.array(ChangeMonthsSchema).optional(),
  fee_baseline: FeeBaselineSchema.optional(),
  card_perks: z.array(CardPerksSchema).optional(),
  cheaper_versions: z.array(CheaperVersionsSchema).optional(),
  brands: z.array(BrandSchema).optional(),
  brand_prices: BrandPricesSchema.optional(),
  local_currency: Evidence.optional(),
  trip_credits: z.array(TripCreditSchema).optional(),
  brand_only: z.array(BrandOnlySchema).optional(),
  us_only_credits: z.array(UsOnlyCreditSchema).optional(),
  online_only_credits: z.array(OnlineOnlyCreditSchema).optional(),
  unrewarded_credits: z.array(UnrewardedCreditSchema).optional(),
  plain_rule_notes: z.array(PlainRuleNoteSchema).optional(),
  payment_rule_notes: z.array(PaymentRuleNoteSchema).optional(),
  offer_days: z.array(OfferDaysSchema).optional(),
  purchase_words: PurchaseWordsSchema.optional(),
  card_names: CardNamesSchema.optional(),
  card_pills: CardPillsSchema.optional(),
  side_currencies: z.array(SideCurrencySchema).optional(),
  account_terms: AccountTermsSchema.optional(),
})

export type CheckoutCredit = z.output<typeof CheckoutCreditSchema>
export type StorePerk = z.output<typeof StorePerkSchema>
export type PerkCard = z.output<typeof PerkCardSchema>
export type ChooseAhead = z.output<typeof ChooseAheadSchema>
export type FeeBaseline = z.output<typeof FeeBaselineSchema>
export type CardPerk = z.output<typeof CardPerkSchema>
export type PerkKind = CardPerk['kind']
export type CardPerks = z.output<typeof CardPerksSchema>
export type Brand = z.output<typeof BrandSchema>
export type CheaperVersions = z.output<typeof CheaperVersionsSchema>
export type BrandPrices = z.output<typeof BrandPricesSchema>
export type BrandPrice = BrandPrices['prices'][number]
export type TripCredit = z.output<typeof TripCreditSchema>
export type BrandOnly = z.output<typeof BrandOnlySchema>
export type UsOnlyCredit = z.output<typeof UsOnlyCreditSchema>
export type PlainRuleNote = z.output<typeof PlainRuleNoteSchema>
export type GiftCardTerm = z.output<typeof GiftCardTermSchema>
export type PurchaseWords = z.output<typeof PurchaseWordsSchema>
export type ExtraWords = z.output<typeof ExtraWordsSchema>
export type OfferDays = z.output<typeof OfferDaysSchema>
export type CardNames = z.output<typeof CardNamesSchema>
export type AccountTerms = z.output<typeof AccountTermsSchema>['cards'][number]
export type Perks = z.output<typeof PerksFileSchema>

export const perkLabel = (perk: CardPerk): string =>
  perk.kind === 'special' ? perk.label : PERK_LABELS[perk.kind]

// The brand's price for what a counted perk replaces, each way, or undefined
// for a perk that's named only.
export function perkPrice(
  perks: Pick<Perks, 'brand_prices'>,
  perk: CardPerk,
): BrandPrice | undefined {
  if (perk.brand === undefined) return undefined
  return perks.brand_prices?.prices.find(
    (p) => p.merchant === perk.brand && p.kind === perk.kind,
  )
}
