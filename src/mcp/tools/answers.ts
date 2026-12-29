import type { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  cardDetails,
  DETAILED_UP_TO,
  DETAILS_LEFT_OUT,
  searchDetailIds,
  wouldUseProblem,
  type CardDetails,
} from '../../engine/card-details.ts'
import { acceptanceIn } from '../../engine/evaluate.ts'
import { catalogCheatSheet, cheatSheet } from '../../engine/cheat-sheet.ts'
import {
  exploreCards,
  narrowsCards,
  shownCategoryNote,
  topOf,
} from '../../engine/explore.ts'
import { effectiveMemberships, placedAmong } from '../../engine/memberships.ts'
import {
  offerAnswer,
  offerData,
  shownIds,
  shownOffers,
} from '../../engine/offer-answer.ts'
import { withValuationProfile } from '../../engine/profiles.ts'
import { noteOnly, placedPurchase, recommend } from '../../engine/recommend.ts'
import { searchCards } from '../../engine/setup.ts'
import { savedBonusNote } from '../../engine/saved-bonus.ts'
import {
  byNet,
  gainOrder,
  nothingCounted,
  resolveSpendLines,
  simulateAdditions,
  simulateCatalog,
  unknownSpending,
  type ResolvedLine,
} from '../../engine/simulate.ts'
import {
  rangeForMonthly,
  spendingAmounts,
  type SpendingAmounts,
} from '../../engine/spending-range.ts'
import {
  ACCEPTANCE_UNCHECKED,
  categoryPhrase,
  likeAssumption,
  takesNetworks,
  fromEveryCardText,
} from '../../engine/text.ts'
import { EMPTY_WALLET } from '../../engine/transient.ts'
import { spendingNote } from '../../engine/offer-worth-text.ts'
import { findCatalogCard } from '../../engine/wallet-change.ts'
import type { MerchantResolution } from '../../engine/types.ts'
import type { Catalog } from '../../schema/catalog.ts'
import { formatCardInfo, termsBeside } from '../../format/cards.ts'
import { formatCheatSheet } from '../../format/cheat-sheet.ts'
import {
  formatAdditions,
  TOP_SIMULATED,
  formatCatalogSimulation,
  formatExploration,
} from '../../format/explore.ts'
import { formatOffers } from '../../format/offers.ts'
import { formatRecommendation } from '../../format/recommendation.ts'
import {
  atCountryGiven,
  findMerchant,
  namesUsState,
  resolvePlace,
  withCallerCategory,
} from '../../merchants/resolve.ts'
import { ALL_CARDS_NOTE, fail, type Context } from '../context.ts'
import {
  explorationPhrases,
  OFFER_ANSWER_NOTES,
  PROTECTIONS_ON_FILE_NOTE,
  recommendationPhrases,
  sheetPhrases,
  walletNetText,
  withGainText,
  withNetText,
} from '../phrases.ts'
import {
  CardId,
  ChannelInput,
  CountryInput,
  countryOf,
  PaymentInput,
  DateInput,
  Merchant,
  MonthlySpending,
  settings,
  strictInput,
  type makeInputs,
} from '../inputs.ts'
import {
  CardSearchSchema,
  CheatSheetSchema,
  ExplorationSchema,
  MerchantResolutionSchema,
  OfferComparisonSchema,
  PurchaseAnswerSchema,
  SpendingSimulationSchema,
} from '../schemas.ts'
import type { ServerDeps } from '../server.ts'

const SOURCES: Record<MerchantResolution['source'], string> = {
  override: "from earnrate's store list",
  seed: "from earnrate's store list",
  llm: 'classified by Claude',
  caller: 'from the category given with the request',
  category: 'a kind of purchase, not a store',
  none: 'not recognized',
}

// The channel a store's network list belongs to, when its data gives one
// for how it's bought (Costco's registers, not Costco.com).
const limitedChannel = (catalog: Catalog, m: MerchantResolution) => {
  if (m.merchantId === null || m.channel === null) return null
  const found = findMerchant(catalog, m.merchantId)
  const view = m.channel === 'in_store' ? found?.in_store : found?.online
  return view?.accepts === undefined ? null : m.channel
}

// Says only the saved settings that were used: memberships or a valuation
// profile asked for replace the saved ones. Without `how`, only that.
const everyCardNote = (
  args: { memberships?: string[] | undefined; valuation?: string | undefined },
  saved: Awaited<ReturnType<Context['saved']>>,
  how: 'Picked' | 'Ranked' | null = 'Picked',
) => {
  const applied = [
    ...(args.memberships === undefined && saved.memberships.length > 0
      ? ['memberships']
      : []),
    ...(args.valuation === undefined && Object.keys(saved.valuations).length > 0
      ? ['point values']
      : []),
  ]
  return [
    ...(how === null
      ? []
      : [fromEveryCardText(how, saved.heldCards.length > 0)]),
    ...(applied.length > 0
      ? [`Your saved ${applied.join(' and ')} still apply.`]
      : []),
  ].join(' ')
}

const withNote = <T extends { notes: string[] }>(
  sheet: T,
  note: string,
): T => ({
  ...sheet,
  notes: [...sheet.notes, note],
})

const TOP = 10
const EACH_GROUP = 5 // welcome offers shown from each group

// earnrate never reads a country from a place name; the model can.
const placeRetry = (m: MerchantResolution, country: string, tool: string) =>
  m.place === undefined ||
  m.place.abroad ||
  country !== 'US' ||
  namesUsState(m.place.words)
    ? ''
    : `For you, not the user: earnrate didn't use "${m.place.words}" and ranked this as a U.S. purchase. Only if those words name a place outside the U.S., call ${tool} again with country (its two-letter code) so foreign fees are counted.\n\n`

// The point value is said in the text; the output keeps its own shape.
const withoutPointValue = (d: CardDetails | undefined) => {
  if (d === undefined) return undefined
  const { pointValue: _, ...rest } = d
  return rest
}

// The tools that answer without a saved wallet: from every card, the cards
// named in the conversation, or a saved wallet if there is one.
export function registerAnswerTools(
  server: McpServer,
  deps: ServerDeps,
  ctx: Context,
  inputs: ReturnType<typeof makeInputs>,
) {
  const { catalog } = deps
  const {
    CategoryInput,
    CatalogCategory,
    NamedCards,
    NamedMemberships,
    OfferFilters,
    CatalogFilters,
    SkippedIssuers,
  } = inputs

  server.registerTool(
    'best_card_for_purchase',
    {
      title: 'Best card for a purchase',
      description:
        "Answers which credit card earns the most rewards for one purchase, and why. With no cards given and no saved wallet, it ranks every card earnrate knows (in `allCards`): a complete answer for anyone. With cards named in the conversation (`cards`) or a saved wallet, it picks the best of the user's own: `decision.cardId` is the pick and `decision.checkoutLabel` is how the card appears at checkout, with every usable card ranked with reasons, cards the merchant won't take, assumptions, warnings, and when a different point valuation would change the pick. It doesn't take or return card numbers. The answer is information about card terms, not financial, credit or other professional advice. `category` is the kind of business, for one earnrate may not know, like a local restaurant. `country` is where the purchase is made: abroad or in another currency, each card is ranked after its foreign transaction fee. `payment` is how the user said they're paying, like Apple Pay or PayPal checkout. For a phone bill or a car rental, `protections` names the user's card with cell phone protection or rental car coverage and what it needs; earnrate has these on file for only some cards, so a card it doesn't name may still have coverage. A protection changes the pick only among cards that earn exactly the same, where the covered one is the pick; a line naming another card says the trade, which is the user's to choose. For a kind of travel (hotels, flights, car rentals), each card's rate through its own travel site counts and `through` names the site: its `reminder` goes with the card, and `notes` has the booked-direct line. A named hotel, airline or rental company is ranked booked direct, with a `notes` line for booking it through a card's travel site instead when that earns more. A statement credit (a card's `credit`, like Amex Platinum's lululemon credit) counts toward the pick only once it's enrolled in the wallet (or needs no enrolling) and has dollars left this period. With the amount given, its dollars count in the ranking and are stated apart from the % back. Without it, a card whose credit here is ready leads on it: `creditLead.text` is the answer, and rows with `leadsOnCredit` give `credit.left` in dollars, not as a percentage. Each `ifEnrolled` line, for a card that would lead once its credit is enrolled, comes right after the pick. Uber Cash isn't a statement credit: it comes off at checkout and any Amex card spends it, so it is one balance across the user's cards, not a pick for each card, and `balance.text` says how much they have and which card to pay with. With an amount, `earned` is on `charged`, what the card is charged after it. Each `perks` line (DashPass, which works only when paying with the card that has it) comes right under the pick. With no cards, `allCards.credits` lists cards with a credit at the store, ahead of the ranking, `allCards.perks` follows it, and `allCards.protections` lists the cards that have a protection. `protections[].trade` names the other card and `less`, the dollars it earns below the pick on this purchase (negative when it earns more, null with no amount).",
      inputSchema: strictInput(
        'best_card_for_purchase',
        z.object({
          merchant: Merchant,
          amount: z
            .number()
            .positive()
            .optional()
            .describe('Purchase amount in US dollars. Improves cap math.'),
          channel: ChannelInput,
          date: DateInput,
          country: CountryInput,
          payment: PaymentInput,
          category: CategoryInput,
          cards: NamedCards,
          memberships: NamedMemberships,
          valuation: CatalogFilters.valuation,
        }),
      ),
      outputSchema: PurchaseAnswerSchema,
      annotations: {
        title: 'Best card for a purchase',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: deps.llm !== null,
      },
    },
    async ({
      merchant,
      amount,
      channel,
      date,
      country,
      payment,
      category,
      cards,
      memberships,
      valuation,
    }) => {
      const held = await ctx.cardsFor(cards, memberships)
      if (typeof held === 'string') return fail(held)
      const wallet =
        held !== null && valuation
          ? withValuationProfile(held, valuation)
          : held
      const today = deps.today()
      const purchase = {
        merchant,
        amount: amount ?? null,
        channel: channel ?? null,
        date: date ?? today,
        country: countryOf(country),
        payment: payment ?? null,
      }
      const resolved = await ctx.resolve(
        merchant,
        purchase.channel,
        category ?? null,
        country,
      )
      const retry =
        resolved.merchant.source === 'none'
          ? `For you, not the user: earnrate doesn't recognize "${merchant}". If you can tell what kind of business it is (a restaurant, a grocery store, a gas station), call best_card_for_purchase again with category; otherwise ask the user.\n\n`
          : placeRetry(
              resolved.merchant,
              purchase.country,
              'best_card_for_purchase',
            )
      if (wallet === null) {
        const explored = exploreCards(
          catalog,
          {
            merchant,
            category: null,
            amount: purchase.amount,
            channel: purchase.channel,
            date: purchase.date,
            country: purchase.country,
            payment: purchase.payment,
          },
          {
            ...settings({ memberships, valuation }, await ctx.saved()),
            today,
            travelSites: true,
          },
          resolved.merchant,
        )
        const top = topOf(explored, TOP)
        const allCards = {
          ...top,
          categoryNote: shownCategoryNote(catalog, top, top.ranked),
        }
        const empty = recommend(
          catalog,
          EMPTY_WALLET,
          purchase,
          resolved.merchant,
        )
        const everyCard = noteOnly(explored) ? [] : [ALL_CARDS_NOTE]
        return {
          content: [
            {
              type: 'text',
              text: [
                `${retry}${await ctx.savedSettingsLine({ memberships, valuation })}${formatExploration(allCards, catalog, true, PROTECTIONS_ON_FILE_NOTE)}`,
                ...everyCard,
              ].join('\n'),
            },
          ],
          structuredContent: {
            ...empty,
            categoryNote: allCards.categoryNote,
            warnings: [...everyCard, ...resolved.notices],
            allCards: explorationPhrases(allCards),
          },
        }
      }
      const given = { memberships, valuation }
      const stated = await ctx.savedStated(cards, given)
      const rec = recommend(catalog, wallet, purchase, resolved.merchant, {
        today,
        savedValues: stated.values,
        travelSites: true,
      })
      const savedBonus =
        cards && cards.length > 0
          ? savedBonusNote(
              catalog,
              await ctx.saved(),
              rec,
              purchase,
              resolved.merchant,
              today,
            )
          : null
      const output = {
        ...recommendationPhrases(rec),
        notes: savedBonus === null ? rec.notes : [...rec.notes, savedBonus],
        warnings: [...rec.warnings, ...resolved.notices],
        allCards: null,
      }
      const leaned = ctx.leanedOn(
        wallet,
        rec.ranked.map((r) => r.cardId),
        rec.ranked,
      )
      return {
        content: [
          {
            type: 'text',
            text: `${retry}${noteOnly(rec) ? '' : await ctx.fromCards(cards, given, leaned)}${formatRecommendation(output, purchase, catalog, { all: true, protectionsNote: PROTECTIONS_ON_FILE_NOTE })}`,
          },
        ],
        structuredContent: output,
      }
    },
  )

  server.registerTool(
    'resolve_merchant',
    {
      title: 'Look up a store',
      description:
        'Shows how earnrate identifies a merchant: its spend category, likely MCC, which card networks it takes, confidence, and whether that came from curated data, Claude, or nowhere. It explains or double-checks the store behind a card answer.',
      inputSchema: strictInput(
        'resolve_merchant',
        z.object({
          merchant: Merchant,
          channel: ChannelInput,
          country: CountryInput.describe(
            'Two-letter country code for card acceptance. Default US, or the country a store’s web address ends in (amazon.co.uk).',
          ),
          category: CategoryInput,
        }),
      ),
      outputSchema: MerchantResolutionSchema,
      annotations: {
        title: 'Look up a store',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: deps.llm !== null,
      },
    },
    async ({ merchant, channel, category, country }) => {
      const resolved = await ctx.resolve(
        merchant,
        channel ?? null,
        category ?? null,
        country,
      )
      const placed = placedPurchase(
        { country: countryOf(country) },
        resolved.merchant,
      )
      const { merchant: m, unchecked } = acceptanceIn(
        resolved.merchant,
        placed.country,
      )
      const like = likeAssumption(m)
      const text = [
        `${m.resolvedName}: ${categoryPhrase(catalog, m.category)}${m.likelyMcc === null ? '' : ` (category code ${String(m.likelyMcc)})`}, ${m.confidence} confidence, ${SOURCES[m.source]}.`,
        unchecked
          ? ACCEPTANCE_UNCHECKED
          : m.accepts === null
            ? m.source === 'none'
              ? 'Which card networks it takes is unknown.'
              : 'Takes all major card networks.'
            : takesNetworks(m.accepts, limitedChannel(catalog, m)),
        ...(m.ambiguity ? [m.ambiguity.note] : []),
        ...(like === null ? [] : [like]),
        ...(m.inference
          ? [`Claude's reasoning: ${m.inference.rationale}`]
          : []),
        ...resolved.notices,
      ].join('\n')
      return {
        content: [{ type: 'text', text }],
        structuredContent: m,
      }
    },
  )

  const SpendingLines = z
    .array(
      z.object({
        merchant: Merchant.optional(),
        category: CatalogCategory.optional(),
        monthly: z.number().positive().describe('US dollars a month.'),
      }),
    )
    .optional()
    .describe(
      'Monthly spending lines the user gave, each a category (grocery.supermarket, dining, gas, other) or a merchant (Amazon, Costco). Optional: they count exactly, in place of `monthlySpending`, and without either, typical amounts are used.',
    )
  type GivenLine = NonNullable<z.infer<typeof SpendingLines>>[number]

  // Spending lines as given, else the range a monthly total falls in, else
  // the typical month; a string is why the lines can't be used.
  const spendingFrom = (
    given: GivenLine[],
    monthly: number | undefined,
    unknownIn = (lines: ResolvedLine[]) =>
      lines.filter((l) => l.merchant.source === 'none'),
  ): SpendingAmounts | string => {
    if (given.length === 0)
      return spendingAmounts(catalog, {
        range: monthly === undefined ? null : rangeForMonthly(monthly),
      })
    if (given.some((l) => l.merchant === undefined && l.category === undefined))
      return 'Each spending line needs a merchant or a category.'
    const lines = resolveSpendLines(
      catalog,
      given.map((l) => ({
        merchant: l.merchant ?? null,
        category: l.merchant === undefined ? (l.category ?? null) : null,
        monthly: l.monthly,
      })),
    )
    const unknown = unknownIn(lines)
    if (unknown.length > 0)
      return `earnrate doesn't know ${unknown.map((l) => `"${l.merchant.input}"`).join(', ')}. Give a category for those lines instead.`
    const none = nothingCounted(catalog, lines)
    if (none !== null) return none
    return spendingAmounts(catalog, { lines })
  }

  server.registerTool(
    'compare_welcome_offers',
    {
      title: 'Compare welcome offers',
      description:
        "Answers which card to get next, whether a new card is worth it, or which has the best sign-up bonus. Cards the user doesn't have are in two groups, each ranked on its first two years: Worth keeping, and Just for the bonus (it stops paying off after that). When none is worth keeping, the answer says so. A card's two years are what it adds to the user's cards (with none given or saved, to a no-fee 2% card), plus its public welcome (sign-up) bonus, less its fees and any paid membership it needs. A bonus counts when the user's spending reaches its minimum and the bank is likely to give it to them, and not otherwise. Statement credits and free nights aren't counted. The answer is information about card terms, not financial, credit or other professional advice.\n\nEvery input is optional. `monthlySpending` is a rough monthly total, `spending` exact amounts; with neither, the answer uses typical U.S. amounts and says so. `noCardYet` compares with no card at all. With `compare`, it answers for just the cards the user names (\"Sapphire Preferred or Venture X?\"), held or not, whatever the other filters, each with its own verdict.\n\nEach offer gives its group, `then` (the years after the first), `bonusLine` (how long the minimum spend takes, or why the bonus isn't counted) and `feeLine` (when its fee depends on groceries and restaurants). A card the bank likely won't open for the user (`refused`) is listed last as likely not eligible, whatever it's worth. One whose bonus is ruled out by a card they hold or by the bank's repeat-bonus rule (`ineligible`, from the wallet and its saved card history) keeps its group if it's worth it without, and is otherwise listed as likely no bonus. Both give the month the wait ends when known. When the rule needs a month the user hasn't given, eligibilityNote says so and monthAsk names it. Issuers the user can't get cards from (skippedIssuers, or the wallet's saved list) are left out, and a card that needs a membership the user hasn't given (Verizon Visa) is named after the groups, in `membersOnly`. offerHigh is the highest public offer earnrate has recorded for the card; it can miss offers that came and went between checks, so it doesn't show whether an offer is a good deal. It covers only the cards earnrate knows, offers vary by person, and the notes carry these caveats. It gives no application links.",
      inputSchema: strictInput(
        'compare_welcome_offers',
        z.object({
          ...OfferFilters,
          valuation: CatalogFilters.valuation,
          includeHeld: z
            .boolean()
            .optional()
            .describe('true includes cards already in the wallet.'),
          compare: z
            .array(CardId)
            .min(1)
            .optional()
            .describe(
              "Product ids of the cards to compare, for when the user names the cards they're choosing between. Only these are ranked; without it, every card is.",
            ),
          cards: NamedCards,
          memberships: NamedMemberships,
          monthlySpending: MonthlySpending,
          spending: SpendingLines,
          noCardYet: z
            .boolean()
            .optional()
            .describe(
              'true when the user says they have no credit card yet: new cards are then compared with having none, in place of a no-fee 2% card. It changes nothing when cards are named or saved.',
            ),
          skippedIssuers: SkippedIssuers.optional().describe(
            "Issuers the user says they can't or won't get a new card from (for example Chase, over its 5/24 rule), for this answer. Replaces the saved list.",
          ),
        }),
      ),
      outputSchema: OfferComparisonSchema,
      annotations: {
        title: 'Compare welcome offers',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const wallet = await ctx.cardsFor(args.cards, args.memberships)
      if (typeof wallet === 'string') return fail(wallet)
      const { heldCards: _, ...kept } = await ctx.saved()
      const found = wallet ?? { ...EMPTY_WALLET, ...kept }
      const spending = spendingFrom(args.spending ?? [], args.monthlySpending)
      if (typeof spending === 'string') return fail(spending)
      for (const id of args.compare ?? []) {
        const card = findCatalogCard(catalog, id, deps.today())
        if (typeof card === 'string') return fail(card)
      }
      const withMembers = args.memberships
        ? { ...found, memberships: args.memberships }
        : found
      const base = args.skippedIssuers
        ? { ...withMembers, skipped_issuers: args.skippedIssuers }
        : withMembers
      const answer = offerAnswer(
        catalog,
        args.valuation ? withValuationProfile(base, args.valuation) : base,
        {
          kind: args.kind ?? 'any',
          noAnnualFee: args.noAnnualFee ?? false,
          business: args.business ?? false,
          includeHeld: args.includeHeld ?? false,
          ...(args.compare ? { only: [...new Set(args.compare)] } : {}),
        },
        deps.today(),
        spending,
        args.noCardYet ?? false,
      )
      const { worth } = answer
      const noted = {
        ...answer,
        worth: { ...worth, notes: [...worth.notes, ...OFFER_ANSWER_NOTES] },
      }
      const shown = shownOffers(answer, EACH_GROUP)
      const leaned = ctx.leanedOn(found, [
        ...found.cards.map((c) => c.id),
        ...shownIds(shown),
        ...shown.membersOnly.map((o) => o.cardId),
      ])
      return {
        content: [
          {
            type: 'text',
            text:
              (wallet === null
                ? await ctx.savedSettingsLine(args, {
                    history: true,
                    skipped: true,
                  })
                : await ctx.fromCards(args.cards, args, leaned, {
                    history: true,
                  })) +
              formatOffers(noted, shown, catalog, {
                cardsNamed: (args.cards?.length ?? 0) > 0,
              }) +
              (shown.more.keep + shown.more.bonus > 0
                ? '\nNarrow them by kind of card, to cards with no annual fee, or to business cards.\n'
                : '') +
              (await ctx.countedValuesLine(args, leaned)),
          },
        ],
        structuredContent: offerData(noted, shown),
      }
    },
  )

  server.registerTool(
    'best_cards_for',
    {
      title: 'Best cards for a purchase',
      description:
        'Ranks every card earnrate knows that takes new applicants, not only the user\'s, for one purchase or category, each set up at its best (the right category pick, activated, cap unused), with its annual fee and what earning the rate takes. It answers questions like "what\'s the best card for groceries?" or "which card should I get for Amazon?". It needs no wallet, and doesn\'t pick among the user\'s own cards. Cards that need a membership the user hasn\'t given (Verizon Visa) are in `membersOnly`, not the ranking: the text names them after it. For a store, cards with a statement credit there come first in `credits` ("$75 back each quarter, then 1x Amex Membership Rewards"), ahead of the ranking by rate, each in dollars, not as a percentage, with whether it needs enrolling. A credit with `called` (Uber Cash) is no statement credit: it comes off at checkout, and with `anyCard` any card on that network spends it. Each `perks` line (DashPass) follows the ranking, then each `protections` line (cell phone protection or rental car coverage, for a phone bill or a car rental). For a kind of travel (hotels, flights, car rentals), each card\'s rate through its own travel site counts: its `conditions` carry the reminder ("Only for hotels booked through Citi Travel."), which applies to that card\'s rate, and each `notes` line (the best card booked direct) follows the ranking. A named hotel, airline or rental company is ranked booked direct, with a `notes` line for booking it through a card\'s travel site instead. The answer is information about card terms, not financial, credit or other professional advice.',
      inputSchema: strictInput(
        'best_cards_for',
        z.object({
          merchant: Merchant.optional(),
          category: CatalogCategory.optional(),
          amount: z
            .number()
            .positive()
            .optional()
            .describe('Purchase amount in US dollars, if known.'),
          channel: ChannelInput,
          country: CountryInput,
          payment: PaymentInput,
          ...CatalogFilters,
        }),
      ),
      outputSchema: ExplorationSchema,
      annotations: {
        title: 'Best cards for a purchase',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      if (args.merchant === undefined && args.category === undefined)
        return fail('Give a merchant or a category.')
      const channel = args.channel ?? null
      const country = countryOf(args.country)
      const saved = await ctx.saved()
      const chosen = settings(args, saved)
      const result = exploreCards(
        catalog,
        {
          merchant: args.merchant ?? null,
          category: args.category ?? null,
          amount: args.amount ?? null,
          channel,
          date: deps.today(),
          country,
          payment: args.payment ?? null,
        },
        { ...chosen, travelSites: true },
        args.merchant === undefined
          ? undefined
          : withCallerCategory(
              atCountryGiven(
                resolvePlace(catalog, args.merchant, channel),
                args.country,
              ),
              args.category ?? null,
              catalog,
            ),
      )
      const top = topOf(result, TOP)
      const trimmed = {
        ...top,
        categoryNote: shownCategoryNote(catalog, top, top.ranked),
        notes: [
          ...(top.notes ?? []),
          everyCardNote(
            args,
            saved,
            narrowsCards(chosen.filters) ? null : 'Ranked',
          ),
        ].filter((n) => n !== ''),
      }
      return {
        content: [
          {
            type: 'text',
            text: `${placeRetry(result.merchant, country, 'best_cards_for')}${formatExploration(trimmed, catalog, true)}`,
          },
        ],
        structuredContent: explorationPhrases(trimmed),
      }
    },
  )

  server.registerTool(
    'simulate_spending',
    {
      title: 'Simulate a year of spending',
      description:
        'Spends monthly amounts for a year across every card earnrate knows, and ranks single cards and two-card pairs by rewards minus annual fees. A card that needs a membership the user hasn\'t given (Verizon Visa; spending at Costco counts as Costco\'s) is left out of singles and pairs and named after them, in `membersOnly`. Spending is optional: `spending` takes exact amounts and `monthlySpending` a rough total, and without either, typical U.S. household amounts are used and the answer says so. With `cards` (named in the conversation) or compareToWallet (the saved wallet), it ranks the cards that would add the most to those cards instead. It answers "which card fits my spending?" or "is it worth adding a card?". Flights and hotels count each card\'s rate through its own travel site where that earns more; each such line\'s `through` and a note name the site. It leaves out welcome bonuses. The answer is information about card terms, not financial, credit or other professional advice.',
      inputSchema: strictInput(
        'simulate_spending',
        z.object({
          monthlySpending: MonthlySpending,
          spending: SpendingLines,
          cards: NamedCards,
          compareToWallet: z
            .boolean()
            .optional()
            .describe(
              "true ranks the cards that would add the most to the user's saved wallet.",
            ),
          ...CatalogFilters,
        }),
      ),
      outputSchema: SpendingSimulationSchema,
      annotations: {
        title: 'Simulate a year of spending',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const spending = spendingFrom(
        args.spending ?? [],
        args.monthlySpending,
        unknownSpending,
      )
      if (typeof spending === 'string') return fail(spending)
      const { lines } = spending.middle
      const assumed = spendingNote(spending)
      const notes = assumed === null ? [] : [assumed]
      const options = {
        ...settings(args, await ctx.saved()),
        start: deps.today(),
      }
      const wantsTheirs =
        (args.cards !== undefined && args.cards.length > 0) ||
        args.compareToWallet === true
      const wallet = wantsTheirs
        ? await ctx.cardsFor(args.cards, args.memberships)
        : null
      if (typeof wallet === 'string') return fail(wallet)
      if (wallet !== null) {
        const valued = args.valuation
          ? withValuationProfile(wallet, args.valuation)
          : wallet
        const result = simulateAdditions(catalog, valued, lines, options)
        const leaned = ctx.leanedOn(valued, [
          ...valued.cards.map((c) => c.id),
          ...result.additions
            .filter((a) => a.gain > 0)
            .slice(0, TOP_SIMULATED)
            .map((a) => a.cardId),
        ])
        const text = `${await ctx.fromCards(args.cards, args, leaned)}${formatAdditions(
          result,
          catalog,
          false,
          {
            has: effectiveMemberships(
              catalog,
              valued.memberships,
              valued.cards.map((c) => c.id),
            ),
            today: options.start,
          },
          (args.cards?.length ?? 0) > 0,
        )}${await ctx.countedValuesLine(args, leaned)}`
        return {
          content: [{ type: 'text', text: [...notes, text].join('\n\n') }],
          structuredContent: {
            notes,
            singles: [],
            pairs: [],
            current: walletNetText(result.current),
            // What the text lists: the cards that add something, top first.
            additions: result.additions
              .filter((a) => a.gain > 0)
              .slice(0, TOP_SIMULATED)
              .map(({ simulation: _, ...a }) => withGainText(a)),
            membersOnly: placedAmong(
              result.membersOnly.filter((a) => a.gain > 0),
              result.additions.filter((a) => a.gain > 0),
              TOP,
              gainOrder,
            ).map((a) => ({
              cardId: a.cardId,
              membership: a.membership,
              net: a.gain,
            })),
          },
        }
      }
      if (wantsTheirs) notes.push(ALL_CARDS_NOTE)
      const result = simulateCatalog(catalog, lines, options)
      const leaned = ctx.leanedOn(
        { ...EMPTY_WALLET, valuations: options.valuations },
        [
          ...result.singles.slice(0, TOP_SIMULATED),
          ...result.pairs.slice(0, TOP_SIMULATED),
          ...placedAmong(
            result.membersOnly,
            result.singles,
            TOP_SIMULATED,
            byNet,
          ),
        ].flatMap((s) => s.cards.map((c) => c.cardId)),
      )
      const text = `${formatCatalogSimulation(result, catalog, false, { has: effectiveMemberships(catalog, options.memberships, []), today: options.start })}${await ctx.countedValuesLine(args, leaned)}`
      return {
        content: [
          {
            type: 'text',
            text: `${await ctx.savedSettingsLine(args)}${[...notes, text].join('\n\n')}`,
          },
        ],
        structuredContent: {
          notes,
          singles: result.singles.slice(0, TOP).map(withNetText),
          pairs: result.pairs.slice(0, 5).map(withNetText),
          current: null,
          additions: [],
          membersOnly: placedAmong(
            result.membersOnly,
            result.singles,
            TOP,
            byNet,
          ).map((s) => ({
            cardId: s.cards[0]?.cardId ?? '',
            membership: s.membership,
            net: s.net,
          })),
        },
      }
    },
  )

  server.registerTool(
    'cheat_sheet',
    {
      title: 'Cheat sheet',
      description:
        "The card to use for each everyday kind of purchase right now: groceries, dining, gas, Amazon, Costco, flights and travel, hotels, streaming, drugstores and everything else. With no cards given and no saved wallet, it picks from every card earnrate knows (`scope: all cards`, each row noting the card's fee and conditions). With cards named in the conversation or a saved wallet, it picks from the user's own cards, with caps, picks and activations as they are. The kind, noAnnualFee, business and issuer filters apply only when it picks from every card. It covers kinds of purchase, not one specific store. Its `notes` are part of the answer. The answer is information about card terms, not financial, credit or other professional advice.",
      inputSchema: strictInput(
        'cheat_sheet',
        z.object({
          date: DateInput,
          cards: NamedCards,
          everyCard: z
            .boolean()
            .optional()
            .describe(
              'true to pick from every card earnrate knows even when the user has a saved wallet ("which cards should I get?"); the filters then apply.',
            ),
          memberships: NamedMemberships,
          kind: CatalogFilters.kind,
          noAnnualFee: CatalogFilters.noAnnualFee,
          business: CatalogFilters.business,
          issuer: CatalogFilters.issuer,
          valuation: CatalogFilters.valuation,
        }),
      ),
      outputSchema: CheatSheetSchema,
      annotations: {
        title: 'Cheat sheet',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const wallet =
        args.everyCard === true
          ? null
          : await ctx.cardsFor(args.cards, args.memberships)
      if (typeof wallet === 'string') return fail(wallet)
      const today = deps.today()
      const date = args.date ?? today
      const valued =
        wallet !== null && args.valuation
          ? withValuationProfile(wallet, args.valuation)
          : wallet
      const saved = await ctx.saved()
      const scopeNote =
        args.everyCard === true ? everyCardNote(args, saved) : ALL_CARDS_NOTE
      const sheet =
        valued === null
          ? withNote(
              catalogCheatSheet(catalog, date, {
                ...settings(args, saved),
                today,
              }),
              scopeNote,
            )
          : cheatSheet(catalog, valued, date, undefined, {
              ...(await ctx.savedStated(args.cards, args)),
              today,
            })
      const first =
        valued === null
          ? args.everyCard === true
            ? ''
            : await ctx.savedSettingsLine(args)
          : await ctx.fromCards(
              args.cards,
              args,
              ctx.leanedOn(
                valued,
                sheet.rows.flatMap((r) =>
                  r.cardId === null ? [] : [r.cardId],
                ),
                sheet.rows,
              ),
            )
      return {
        content: [
          {
            type: 'text',
            text: `${first}${formatCheatSheet(sheet, catalog)}`,
          },
        ],
        structuredContent: sheetPhrases(sheet),
      }
    },
  )

  server.registerTool(
    'search_cards',
    {
      title: 'Search cards',
      description: `Finds credit cards in earnrate's catalog by name (an old or everyday one too) or issuer, e.g. "sapphire", "alaska card" or "bofa". Returns each card's id (the product id a wallet saves it under), network, annual fee (and any first-year waiver), foreign transaction fee, whether it's already in the wallet, what it needs set up (category picks and their options, memberships, activations and when they open), its yearly spend bonuses, first-year rates, credits (statement credits, and Uber Cash and other credits taken off at checkout) and yearly free nights (valued at their point cap, "up to"), each with the id a saved card's settings use, perks it includes at a store (DashPass: listed with its activate-by date, not given a dollar value), and the points it gives every year with nothing to enroll in. When it finds ${String(DETAILED_UP_TO)} cards or fewer (or more, for the card named exactly, which comes first), also each card's earning rates (with a note on how they're counted where they'd read oddly), its published welcome offer and the highest public offer earnrate has recorded for it (offerHigh), its recent changes and the answer to "is the <card> worth it?" or "is its annual fee worth it?". For a card the user doesn't have, that is \`worth\`: its first two years beside their saved cards, or beside a no-fee 2% card, with its bonus when their spending reaches it, less its fees, and none of its credits unless \`wouldUse\` names them. For a card they hold, it is \`feeWorth\`: a year of what covers the fee, how far ahead or short that leaves it ("$136 ahead", "$134 short" or about even), and up to three perks it names but doesn't count. Either line stands as written. \`monthlySpending\` is optional; without it, the answer uses typical U.S. spending and says so. With no query, it lists every card. US cards only. The answer is information about card terms, not financial, credit or other professional advice.`,
      inputSchema: strictInput(
        'search_cards',
        z.object({
          query: z
            .string()
            .optional()
            .describe('Card name or issuer, as the user said it.'),
          monthlySpending: MonthlySpending,
          wouldUse: z
            .array(z.string().min(1))
            .optional()
            .describe(
              "Statement credits and free nights the user says they'd use on a card they don't have, as ids from the card's search result. Only these count toward whether it's worth it. Nothing is saved.",
            ),
        }),
      ),
      outputSchema: CardSearchSchema,
      annotations: {
        title: 'Search cards',
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ query, monthlySpending, wouldUse }) => {
      const held = await deps.store.load().catch(() => null)
      const today = deps.today()
      const result = searchCards(catalog, query ?? '', held, today)
      const detailed = searchDetailIds(result)
      const problem = wouldUseProblem(result.cards, detailed, wouldUse ?? [])
      if (problem !== null) return fail(problem)
      const details = cardDetails(catalog, detailed, held, today, {
        valued: true,
        worth: {
          spending: spendingAmounts(catalog, {
            range:
              monthlySpending === undefined
                ? null
                : rangeForMonthly(monthlySpending),
          }),
          credits: wouldUse ?? [],
        },
      })
      const header = result.exact
        ? ''
        : result.cards.length > 0
          ? 'No card matched every word. Closest:\n'
          : `No card matched "${query ?? ''}". earnrate covers ${String(catalog.cards.length)} US cards; list them all by leaving the query out.`
      const cards = result.cards.map((c, i) => ({
        ...c,
        accountTerms: termsBeside(c, details?.[i]),
        ...(withoutPointValue(details?.[i]) ?? {
          earning: null,
          feeWorth: null,
          worth: null,
          changes: null,
          welcomeOffer: null,
          offerHigh: null,
        }),
      }))
      return {
        content: [
          {
            type: 'text',
            text:
              header +
              result.cards
                .map((c, i) =>
                  formatCardInfo(catalog, c, details?.[i], {
                    memberships: held?.memberships ?? [],
                    today,
                  }),
                )
                .join('\n') +
              (details === null || details.length < result.cards.length
                ? `\n\n${DETAILS_LEFT_OUT}`
                : ''),
          },
        ],
        structuredContent: {
          ...result,
          cards,
          detailed: details?.length === result.cards.length,
        },
      }
    },
  )
}
