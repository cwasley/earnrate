import { z } from 'zod'
import { ALL_PERSONAL_CARDS } from '../engine/explore.ts'
import { profileText, VALUATION_PROFILES } from '../engine/profiles.ts'
import { knownMemberships } from '../engine/setup.ts'
import { SPENDING_RANGES } from '../engine/spending-range.ts'
import { listed, lowerFirst } from '../engine/text.ts'
import type { CardInput, PastCardInput } from '../engine/wallet-change.ts'
import { PaymentMethod } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { IsoDate, YearMonth } from '../schema/common.ts'
import { COUNTRY_CODE } from '../schema/common.ts'
import { countryCode } from '../schema/country-code.ts'
import {
  WelcomeDollarsInput,
  WelcomePointsInput,
  type Wallet,
  type WalletCard,
} from '../schema/wallet.ts'

// "compare_welcome_offers doesn't take `only`. It takes: cards, compare, …"
export const unknownParamsText = (
  what: string,
  unknown: string[],
  takes: string[],
) =>
  `${what} doesn't take ${listed(unknown.map((k) => `\`${k}\``))}. It takes: ${takes.join(', ')}.`

// An object that refuses keys it doesn't take: a misspelled one would
// otherwise be dropped and quietly change the answer.
const strictShape = <S extends z.ZodRawShape>(what: string, shape: S) =>
  z.strictObject(shape, {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? unknownParamsText(what, issue.keys, Object.keys(shape))
        : undefined,
  })

// A tool's parameters, refusing any it doesn't take.
export const strictInput = <S extends z.ZodRawShape>(
  tool: string,
  schema: z.ZodObject<S>,
) => strictShape(tool, schema.shape)

export const Merchant = z
  .string()
  .min(1)
  .describe(
    'Merchant name or web address as the user would name it or see it, e.g. "Whole Foods" or "delta.com", or a kind of place, e.g. "restaurants" or "gas station".',
  )

export const ChannelInput = z
  .enum(['online', 'in_store'])
  .optional()
  .describe(
    'How the purchase is made. Optional: without it, the answer says what it assumed.',
  )

export const DateInput = IsoDate.optional().describe(
  'Purchase date, YYYY-MM-DD. Defaults to today.',
)

const NO_COUNTRY = 'Use a two-letter country code, like US or FR.'
export const CountryInput = z
  .string()
  .regex(COUNTRY_CODE, NO_COUNTRY)
  .refine((code) => countryCode(code) !== null, NO_COUNTRY)
  .optional()
  .describe(
    'Where the purchase is made, as a two-letter country code (FR, GB, JP), for a purchase abroad or in another currency: abroad, cards are ranked after their foreign transaction fees. Default US, or the country a store’s web address ends in (amazon.co.uk). A cruise line’s onboard account is usually billed in U.S. dollars. For purchases in port, the country is the port’s. For onboard charges, it’s where the line processes the charge, when known. Even a dollar charge processed abroad can incur a foreign transaction fee.',
  )

export const PaymentInput = PaymentMethod.optional().describe(
  "How the user says the purchase is paid: card (the card itself or its number), apple-pay, google-pay or paypal (PayPal checkout). Optional: without it, no way of paying is assumed, so a rate that needs one isn't counted (Apple Card's 2% with Apple Pay, PayPal Cashback's 3% through PayPal checkout), and the answer's assumptions say when paying another way would change the pick.",
)

// A CountryInput as the engine takes it.
export const countryOf = (given: string | undefined): string =>
  countryCode(given ?? 'US') ?? 'US'

const MonthInput = YearMonth.describe('A month, YYYY-MM.')

export const CardId = z
  .string()
  .min(1)
  .describe("A card's product id, e.g. chase-sapphire-preferred.")

const RANGE_NAMES = SPENDING_RANGES.map((r) => lowerFirst(r.name))
export const MonthlySpending = z
  .number()
  .positive()
  .optional()
  .describe(
    `About how much the user says goes on their cards a month, in total, in US dollars. Optional: without it, typical U.S. spending is used. It counts as one of five ranges (${RANGE_NAMES.join(', ')}), split like a typical household's, and isn't saved.`,
  )

// The filters every catalog-wide answer takes.
const OfferFilters = {
  kind: z
    .enum(['any', 'cash', 'points'])
    .optional()
    .describe(
      'cash: cash back cards only. points: points and miles cards only.',
    ),
  noAnnualFee: z
    .boolean()
    .optional()
    .describe('Only cards with no annual fee.'),
  business: z
    .boolean()
    .optional()
    .describe('Business cards instead of personal ones.'),
}

const NamedCard = strictShape('A card in cards', {
  cardId: z.string().min(1).describe("A card's product id, e.g. amex-gold."),
  picks: z
    .record(z.string(), z.array(z.string()).min(1))
    .optional()
    .describe(
      "Bonus categories the user picked, for cards that have them: choice id → option ids, as the card's search result lists them.",
    ),
  activated: z
    .array(z.string())
    .optional()
    .describe(
      "Bonuses the user has activated with the bank, as rule ids from the card's search result.",
    ),
  enrolled: z
    .array(z.string())
    .optional()
    .describe(
      "Statement credits the user says they have enrolled in with the bank (also where a credit the bank calls activated or opted in is marked), and free nights the user says they use, as ids from the card's search result. A credit that needs enrolling counts only when it's here.",
    ),
  skippedCredits: z
    .array(z.string())
    .optional()
    .describe(
      "Statement credit and free night ids the user says they don't use. They don't count toward a pick or against the card's annual fee.",
    ),
  opened: z
    .string()
    .optional()
    .describe(
      'The day the account opened (YYYY-MM-DD), for a card with a first-year rate. Optional; without it the card is ranked at its standard rates.',
    ),
})
export type NamedCard = z.infer<typeof NamedCard>

const cardFields = {
  checkoutLabel: z
    .string()
    .min(1)
    .nullable()
    .optional()
    .describe(
      'How the card appears at checkout or in a browser wallet, e.g. "Amex Gold". Optional; null goes back to the card\'s own name.',
    ),
  picks: z
    .record(z.string(), z.array(z.string()))
    .optional()
    .describe(
      'For cards where the cardholder picks bonus categories, the user\'s picks: choice id → option ids, as the card\'s search result lists them, e.g. {"five-percent": ["tv-internet-streaming", "fast-food"]}. Saved for the current period; [] clears a choice\'s picks.',
    ),
  nextPicks: z
    .record(z.string(), z.array(z.string()))
    .optional()
    .describe(
      "The same for next quarter, for a card whose bank takes those picks ahead (U.S. Bank Cash+): what the user has already chosen at the bank. They take over when that quarter starts, or a few days later when chosen after the bank's last day. Refused until the bank's window opens.",
    ),
  anniversary: z
    .string()
    .regex(
      /^\d{2}-\d{2}$/,
      'Give the anniversary as the month and day only, like 03-15.',
    )
    .optional()
    .describe(
      "The account's anniversary as MM-DD, as the user gives it: for cards whose cap resets on it, and for a fee card's renewal check (whether it still pays for itself before the fee comes due). Optional; the opening date stands in.",
    ),
  opened: IsoDate.nullable()
    .optional()
    .describe(
      "Optional: the day the account opened, YYYY-MM-DD, as the user gives it. Only for cards with a first-year rate (the card's search result lists it), which applies only while a purchase falls in the window; without a date the card is ranked at its standard rates and isn't treated as new. null removes it.",
    ),
  activated: z
    .array(z.string())
    .optional()
    .describe(
      'Rule ids the user has activated with the bank, such as rotating categories. Replaces the current list.',
    ),
  capSpent: z
    .record(z.string(), z.number().nonnegative())
    .optional()
    .describe(
      'Dollars the user says are already spent this period on a capped bonus, for a card they start tracking partway through: cap key (as the wallet listing shows it) → dollars, e.g. {"five-percent-quarterly": 400}. Recorded purchases add to it from then on.',
    ),
  milestoneSpent: z
    .record(z.string(), z.number().nonnegative())
    .optional()
    .describe(
      'Dollars the user says are already spent on the card this year, for its spend bonuses (bonuses after a yearly spending total, as the card\'s search result lists them): milestone id → dollars, e.g. {"spend-15k": 9000}. Every purchase on the card counts, so each milestone takes the same total. Recorded purchases add to it from then on.',
    ),
  enrolled: z
    .array(z.string())
    .optional()
    .describe(
      'Statement credit ids the user says they have enrolled in with the bank (also where a credit the bank calls activated or opted in is marked), or, for a credit that needs no enrolling, the user says they use, and free night ids the user says they use (the card\'s search result and the wallet listing give each card\'s credit and free night ids, e.g. "lululemon" on Amex Platinum, "anniversary-night" on IHG Premier). A credit that needs enrolling counts in answers only once it\'s here, and any credit or free night counts against the annual fee only once it\'s here (or, for a credit, has been used). Replaces the current list.',
    ),
  creditUsed: z
    .record(z.string(), z.number().nonnegative())
    .optional()
    .describe(
      'Dollars of a statement credit the user says they already received this period: credit id → dollars, e.g. {"lululemon": 40}. Recorded purchases add to it from then on.',
    ),
  skippedCredits: z
    .array(z.string())
    .optional()
    .describe(
      "Statement credit and free night ids the user doesn't use, e.g. [\"dunkin\"] on Amex Gold. They're left out of picks, the to-do list and the annual-fee math; every other credit or free night on the card counts against its fee once it's in enrolled (or, for a credit that needs no enrolling, has been used). Replaces the current list; [] counts them all again.",
    ),
  nightValues: z
    .record(z.string(), z.number().positive().nullable())
    .optional()
    .describe(
      'What the user says a yearly free night is worth to them, in dollars: free night id → dollars, e.g. {"anniversary-night": 300}. The night then counts at that instead of its point cap, and a night with no point cap counts only this way. Setting one marks the night used, even when enrolled in the same request leaves it out (only skippedCredits naming it says otherwise). null clears it; other nights keep theirs.',
    ),
  bonus: strictShape('bonus', {
    opened: IsoDate.describe('The day the account opened, YYYY-MM-DD.'),
    spent: z
      .number()
      .nonnegative()
      .optional()
      .describe(
        'Dollars already spent toward the bonus. Defaults to saved progress or 0.',
      ),
    spend: z
      .number()
      .positive()
      .optional()
      .describe(
        'Dollars of spending the bonus needs, for an offer that differs from the published one (the published one is used otherwise).',
      ),
    by: IsoDate.optional().describe(
      'The deadline, YYYY-MM-DD, for an offer that differs from the published one (the published one is used otherwise).',
    ),
    points: WelcomePointsInput.optional().describe(
      "The user's welcome reward in whole points or miles.",
    ),
    dollars: WelcomeDollarsInput.optional().describe(
      'Cash back in dollars to the nearest cent. It can pool into points. Fixed statement credits are unsupported. Mutually exclusive with points.',
    ),
    met: MonthInput.optional().describe(
      'The month the spending was reached, YYYY-MM, as the user gives it; recorded purchases set it.',
    ),
  })
    .nullable()
    .optional()
    .describe(
      "A welcome bonus the user is working toward, so purchases recorded on this card count toward it and answers can favor it. It needs the day the user opened the account; spending needed and the deadline stay as the user set them, or default to the card's published offer. null stops tracking it.",
    ),
  bonusReceived: z
    .union([MonthInput, z.literal('none')])
    .nullable()
    .optional()
    .describe(
      'The month the welcome bonus posted, YYYY-MM, or "none" if the card paid no bonus, as the user gives it. Issuers count repeat-bonus waits from it. null forgets it.',
    ),
  added: IsoDate.optional().describe(
    "The day the card was added. Not needed: adding a card saves today's date. Only earnrate.dev gives it, when putting back a card it removed.",
  ),
}
export const CardChange = z.object({ cardId: CardId, ...cardFields })

export const PastCardsInput = z
  .array(
    strictShape('pastCards', {
      cardId: CardId,
      opened: MonthInput.optional().describe('YYYY-MM the account opened.'),
      closed: MonthInput.optional().describe('YYYY-MM the user closed it.'),
      bonusReceived: z
        .union([MonthInput, z.literal('none')])
        .optional()
        .describe(
          'YYYY-MM its welcome bonus posted, or "none" if it paid no bonus.',
        ),
      bonusMet: MonthInput.optional().describe(
        "YYYY-MM a tracked bonus's spending was reached: the value the wallet listing gives (bonusMet), unchanged. Recorded purchases set it; it isn't something the user is asked for.",
      ),
    }),
  )
  .describe(
    'Cards the user used to have and no longer holds, with the months they know. Only the card is needed; months make the dates exact. Replaces the saved list: a card left out of it is dropped from the history, and [] clears it.',
  )

export const pastCardInput = (
  p: z.infer<typeof PastCardsInput>[number],
): PastCardInput => ({
  id: p.cardId,
  ...(p.opened === undefined ? {} : { opened: p.opened }),
  ...(p.closed === undefined ? {} : { closed: p.closed }),
  ...(p.bonusReceived === undefined ? {} : { bonusReceived: p.bonusReceived }),
  ...(p.bonusMet === undefined ? {} : { bonusMet: p.bonusMet }),
})

// Drops keys whose value is undefined, which optional zod fields produce and
// exactOptionalPropertyTypes won't accept.
export function defined<T extends object>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as { [K in keyof T]: Exclude<T[K], undefined> }
}

export function cardInput({
  cardId,
  bonus,
  bonusReceived,
  ...rest
}: z.infer<typeof CardChange>): CardInput {
  return {
    id: cardId,
    ...defined(rest),
    ...(bonus === undefined ? {} : { bonus: bonus && defined(bonus) }),
    ...(bonusReceived === undefined ? {} : { bonusReceived }),
  }
}

// Inputs that list the catalog's categories, issuers and memberships.
export function makeInputs(catalog: Catalog) {
  // Redirected categories and parents without their own merchant codes
  // aren't spending choices.
  const categories = catalog.categories.filter(
    (c) =>
      c.page === undefined &&
      (c.mccs.length > 0 ||
        !catalog.categories.some((k) => k.id.startsWith(`${c.id}.`))),
  )
  const categoryIds = categories.map((c) => c.id) as [string, ...string[]]
  const categoryList = categories.map((c) => `${c.id} (${c.name})`).join(', ')
  const membershipIds = knownMemberships(catalog) as [string, ...string[]]
  const issuers = [...new Set(catalog.cards.map((c) => c.issuer))].sort() as [
    string,
    ...string[],
  ]

  const CategoryInput = z
    .enum(categoryIds)
    .optional()
    .describe(
      `The spending category of a merchant earnrate may not know, for when the kind of business is certain: e.g. grocery.supermarket for a supermarket, dining for a restaurant, gas for a gas station. Optional, and ignored when earnrate knows the merchant. Categories: ${categoryList}.`,
    )
  // record_purchase can't skip an unknown merchant's caps, so it asks.
  const RecordCategoryInput = CategoryInput.describe(
    `For a merchant earnrate doesn't know, its spending category, e.g. dining for a restaurant: without one the purchase isn't recorded, since its caps can't be told. If nobody knows, other records it toward a welcome bonus without touching any cap. Ignored when earnrate knows the merchant. Categories: ${categoryList}.`,
  )
  const CatalogCategory = z
    .enum(categoryIds)
    .describe(`A spending category: ${categoryList}.`)
  const Memberships = z.array(z.enum(membershipIds))
  const NamedCards = z
    .array(NamedCard)
    .optional()
    .describe(
      "Cards the user named in this conversation, to answer for just those cards without saving anything. Without it, the answer uses the user's saved wallet if they have one; with neither, it covers every card earnrate knows.",
    )
  const NamedMemberships = Memberships.optional().describe(
    "Memberships the user has, such as amazon-prime or costco, when they're named in the conversation rather than saved.",
  )
  const CatalogFilters = {
    ...OfferFilters,
    issuer: z.enum(issuers).optional().describe("Only this bank's cards."),
    memberships: Memberships.optional().describe(
      "Memberships the user has, such as amazon-prime or costco. Cards and rates that need one they don't have are listed separately: a card that needs one (Verizon Visa, Costco Anywhere) is named after the ranking, not in it.",
    ),
    valuation: z
      .enum(['flat', 'points-heavy'])
      .optional()
      .describe(
        `Instead of the user's saved point values (or earnrate's defaults): flat, points at their cash-out value, ${profileText('flat')}; or points-heavy, ${profileText('points-heavy')}, for people who transfer points to airlines and hotels.`,
      ),
  }
  const SkippedIssuers = z.array(z.enum(issuers))
  const AllMemberships = Memberships.describe(
    `Every membership the user has. Known: ${membershipIds.join(', ')}.`,
  )

  return {
    CategoryInput,
    RecordCategoryInput,
    CatalogCategory,
    NamedCards,
    NamedMemberships,
    OfferFilters,
    CatalogFilters,
    AllMemberships,
    SkippedIssuers,
  }
}

type FilterArgs = {
  kind?: 'any' | 'cash' | 'points' | undefined
  noAnnualFee?: boolean | undefined
  business?: boolean | undefined
  issuer?: string | undefined
  memberships?: string[] | undefined
  valuation?: 'flat' | 'points-heavy' | undefined
}

// The catalog filters as exploreCards and simulate take them. Memberships or
// a valuation profile asked for win over the user's saved ones.
export const settings = (
  args: FilterArgs,
  saved: Pick<Wallet, 'valuations' | 'memberships'> & {
    heldCards?: WalletCard[]
  } = {
    valuations: {},
    memberships: [],
  },
) => ({
  filters: {
    ...ALL_PERSONAL_CARDS,
    kind: args.kind ?? 'any',
    noAnnualFee: args.noAnnualFee ?? false,
    business: args.business ?? false,
    issuer: args.issuer ?? null,
  },
  memberships: args.memberships ?? saved.memberships,
  valuations: args.valuation
    ? VALUATION_PROFILES[args.valuation]
    : saved.valuations,
  savedValues: args.valuation ? [] : Object.keys(saved.valuations),
  heldCards: saved.heldCards ?? [],
})
