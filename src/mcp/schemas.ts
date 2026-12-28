import { z } from 'zod'
import { CapPeriod, CreditPeriod, MilestoneSchema } from '../schema/card.ts'

const MilestonePeriod = MilestoneSchema.shape.period
import { CardNetwork, Network } from '../schema/common.ts'

// Mirrors the engine's result types. The SDK validates every structured
// result against these, so a drift between the two fails loudly in tests.

const Confidence = z.enum(['high', 'medium', 'low'])
const Channel = z.enum(['online', 'in_store'])

// The issuer's word for turning a credit on (enroll, or activate), and the
// membership activated with the card that it comes with (DashPass), if any.
const CreditSetupSchema = z.object({
  verb: z.enum(['enroll', 'activate', 'opt in']),
  with: z.string().nullable(),
  yearly: z.boolean().optional(),
})
export const MerchantResolutionSchema = z.object({
  input: z.string(),
  merchantId: z.string().nullable(),
  resolvedName: z.string(),
  category: z.string(),
  likelyMcc: z.number().nullable(),
  accepts: z.array(Network).nullable(),
  ambiguity: z
    .object({ mayCodeAs: z.array(z.string()), note: z.string() })
    .nullable(),
  channel: Channel.nullable(),
  confidence: Confidence,
  source: z.enum(['override', 'seed', 'llm', 'caller', 'category', 'none']),
  bookedVia: z.array(z.string()),
  inference: z
    .object({
      model: z.string(),
      rationale: z.string(),
      classifiedOn: z.string(),
      cached: z.boolean(),
    })
    .nullable(),
  like: z.object({ merchantId: z.string(), name: z.string() }).optional(),
  place: z
    .object({
      words: z.string(),
      abroad: z.boolean(),
      country: z.string().optional(),
    })
    .optional(),
  channelWords: z.string().optional(),
  pickup: z.string().optional(),
  giftCard: z
    .object({
      words: z.string(),
      of: z.string(),
      own: z.boolean(),
      how: z.enum(['app', 'web']).optional(),
    })
    .optional(),
  cashLike: z
    .object({
      kind: z.string(),
      what: z.string(),
      plural: z.literal(true).optional(),
      through: z.literal('paypal').optional(),
    })
    .optional(),
  inside: z.object({ at: z.string(), cards: z.array(z.string()) }).optional(),
  bookedThrough: z
    .object({
      brand: z.string().nullable(),
      site: z.string(),
      assumed: z.literal(true).optional(),
    })
    .optional(),
})

const CreditBookingSchema = z.object({
  cardId: z.string(),
  creditId: z.string(),
  name: z.string(),
  called: z.string().nullable(), // "Uber Cash"
  checkout: z.boolean(), // taken off at checkout: the card was charged the rest
  label: z.string(),
  period: z.string(),
  periodKind: CreditPeriod,
  amount: z.number(),
  before: z.number(),
  after: z.number(),
})

// A card's own travel site booking ("Capital One Travel"), and whether the
// issuer pays its rate only on bookings prepaid when made.
const TravelSiteBookingSchema = z.object({
  merchantId: z.string(),
  site: z.string(),
  prepaid: z.boolean(),
})

const RankedCardSchema = z.object({
  cardId: z.string(),
  cardName: z.string(),
  checkoutLabel: z.string().nullable(),
  matchedRule: z.string().nullable(),
  rate: z.number(),
  currency: z.string(),
  centsPerUnit: z.number(),
  effectiveReturnPct: z
    .number()
    .describe(
      'Below zero when a foreign fee outweighs the rate. `returnText` is the same figure in words, with no minus sign ("Costs 1%").',
    ),
  // What the answer's text shows for it: "4%", "Costs 1%".
  returnText: z.string().optional(),
  earned: z
    .number()
    .nullable()
    .describe(
      'Below zero when the card costs more than it earns. The answer\'s text gives these dollars with no minus sign, after `returnText` ("Costs 1.7% ($1.36)").',
    ),
  // What the card is charged, with an amount: less a credit taken off at
  // checkout (credit.checkout), which earns nothing.
  charged: z.number().nullable(),
  foreignFee: z.number().nullable(),
  milestoneBonus: z
    .object({ points: z.number(), dollars: z.number() })
    .nullable(),
  credit: z
    .object({
      id: z.string(),
      name: z.string(),
      // The issuer's name for it ("Uber Cash"): say it, not "<name> credit".
      called: z.string().nullable(),
      checkout: z.boolean(), // taken off at checkout, not a statement credit
      // Paid back later, but the part it covers earns nothing: `earned` is on
      // `charged` less `dollars`.
      earnsOnRest: z.literal(true).optional(),
      // A balance any card on this network spends (Uber Cash): what each
      // held card adds. Every such row has all of it in left and dollars.
      from: z
        .array(
          z.object({ cardId: z.string(), label: z.string(), left: z.number() }),
        )
        .nullable(),
      amount: z.number(),
      month_amounts: z.record(z.string(), z.number()).optional(),
      periodAmount: z.number(),
      period: CreditPeriod,
      enrolled: z.boolean(),
      left: z.number().nullable(),
      until: z.string().nullable(),
      dollars: z.number().nullable(),
      setup: CreditSetupSchema,
      // A travel site's credit that can't be tracked: the rate assumes it's
      // already used this period, as the answer's headline says.
      assumedUsed: z.literal(true).optional(),
    })
    .nullable(),
  leadsOnCredit: z.boolean(),
  capped: z.boolean(),
  reasoning: z.array(z.string()),
  warnings: z.array(z.string()),
  // For a kind of travel: the card's rate needs its own travel site. Always
  // say the reminder ("Only for hotels booked through Citi Travel.") with
  // the card, and `direct` is what it earns booked direct.
  through: TravelSiteBookingSchema.optional(),
  reminder: z.string().optional(),
  direct: z.object({ effectiveReturnPct: z.number() }).optional(),
  // For a named hotel, airline or rental company: what booking it through
  // the card's own travel site earns instead, when that's more.
  siteOption: TravelSiteBookingSchema.extend({
    effectiveReturnPct: z.number(),
  }).optional(),
  // Rewards spendable only at one brand, on a purchase elsewhere: they count
  // nothing toward the ranking. Say `short` in place of the 0% return.
  brandOnly: z
    .object({ where: z.string(), place: z.string(), short: z.string() })
    .optional(),
  // What was bought, when the card earns nothing on it ("gift cards").
  nothingOn: z.string().optional(),
})

const IfPayingSchema = z.array(
  z.object({
    cardId: z.string(),
    cardName: z.string(),
    payment: z.string(),
    earn: z.string(),
  }),
)

// Cell phone protection or rental car coverage, for a phone bill or a car
// rental. Say each line after the pick: it says what the covered card
// costs against it. A protection settles only an exact tie for the pick.
const ProtectionsSchema = z.array(
  z.object({
    kind: z.enum(['cell_phone', 'car_rental']),
    coverage: z.enum(['primary', 'secondary']).nullable(), // the strongest
    cards: z.array(
      z.object({
        cardId: z.string(),
        coverage: z.enum(['primary', 'secondary']).nullable(), // this card's
        max: z.number().nullable(), // dollars per claim
        deductible: z.number().nullable(),
        claims: z.number().nullable(), // per 12 months
      }),
    ),
    // The covered card when it isn't the pick, and the dollars it earns
    // less than the pick on this purchase (negative when more, null with no
    // amount).
    trade: z
      .object({ cardId: z.string(), less: z.number().nullable() })
      .nullable()
      .optional(),
    // The card whose places earnrate can't settle for this rental abroad:
    // `text` says to check the bank's guide. Never say it's covered.
    check: z.string().optional(),
    text: z.string(),
    // An answer's `text` in parts a page places apart: the sentence naming
    // the covered card, any trade and its cap; what the coverage means and
    // needs.
    lead: z.string().optional(),
    how: z.string().optional(),
  }),
)

const RecommendationSchema = z.object({
  decision: z
    .object({
      cardId: z.string(),
      checkoutLabel: z.string().nullable(),
      effectiveReturnPct: z
        .number()
        .describe(
          'Below zero when a foreign fee outweighs the rate. `returnText` is the same figure in words, with no minus sign ("Costs 1%").',
        ),
      // The headline's figure: "4% back", "Costs 1%".
      returnText: z.string().optional(),
      confidence: Confidence,
    })
    .nullable(),
  merchant: MerchantResolutionSchema,
  categoryNote: z.string().nullable(),
  taxNet: z
    .object({ headline: z.string(), note: z.string() })
    .nullable()
    .optional(),
  ranked: z.array(RankedCardSchema),
  // In the pick's place, with no decision, when every ranked card earns
  // rewards spendable only at another brand.
  noneSpendable: z.string().optional(),
  excluded: z.array(
    z.object({
      cardId: z.string(),
      cardName: z.string(),
      checkoutLabel: z.string().nullable(),
      network: Network,
      reason: z.string(),
    }),
  ),
  assumptions: z.array(z.string()),
  warnings: z.array(z.string()),
  notes: z.array(z.string()),
  sensitivity: z.string().nullable(),
  bonus: z
    .object({
      cardId: z.string(),
      checkoutLabel: z.string().nullable(),
      remaining: z.number(),
      deadline: z.string(),
      daysLeft: z.number(),
      value: z.number().nullable(),
      costHere: z.number().nullable(),
      // On a federal tax, when paying by card loses more than the bonus is
      // worth: say this, not that the bonus is a reason to pay.
      stillCosts: z.string().optional(),
    })
    .nullable(),
  // No amount given: a held card leads on a credit here that's ready to use.
  creditLead: z
    .object({
      cardId: z.string(),
      creditId: z.string(),
      left: z.number(),
      then: z.string().nullable(),
      detail: z.string(),
      after: z.string().nullable(),
      text: z.string(),
    })
    .nullable(),
  // Uber Cash and the like: one balance from the user's cards that any card
  // on `network` spends. `cardId` is the card to pay with; `text` says it.
  balance: z
    .object({
      name: z.string(),
      network: z.string(),
      left: z.number(),
      period: CreditPeriod,
      from: z.array(z.object({ cardId: z.string(), left: z.number() })),
      cardId: z.string(),
      applied: z.number().nullable(),
      charged: z.number().nullable(),
      text: z.string(),
    })
    .nullable(),
  // A perk at this store a held card gives only when it pays (DashPass),
  // when the pick is another card: say each line right under the pick.
  perks: z.array(
    z.object({
      cardId: z.string(),
      perkId: z.string(),
      name: z.string(),
      more: z.number().nullable(),
      text: z.string(),
    }),
  ),
  protections: ProtectionsSchema,
  // Cards whose credit here pays once enrolled, ranked right after the pick.
  ifEnrolled: z.array(
    z.object({
      cardId: z.string(),
      creditId: z.string(),
      left: z.number(),
      text: z.string(),
    }),
  ),
  // Ways of paying that would put a card at the top, when payment is unknown.
  ifPaying: IfPayingSchema,
  // For a travel site: its bookings that earn more than the site does, the
  // best card for each, as the notes say them.
  bookedAs: z
    .array(
      z.object({
        merchantId: z.string(),
        name: z.string(),
        cardId: z.string(),
        effectiveReturnPct: z.number(),
      }),
    )
    .optional(),
  // A card whose bonus here, open for activation now, would beat the pick
  // once activated; `text` is in `notes` too. Say it right after the pick.
  activateFirst: z
    .object({
      cardId: z.string(),
      ruleId: z.string(),
      text: z.string(),
    })
    .optional(),
  // A card whose category choice has nothing picked, when the option that
  // covers this purchase would beat the pick; `text` is in `notes` too.
  pickFirst: z
    .object({
      cardId: z.string(),
      choiceId: z.string(),
      option: z.string(),
      text: z.string(),
    })
    .optional(),
})

// The month that would settle a repeat-bonus note: a held card's
// bonusReceived (update_card), or an entry of the card history
// (set_card_history; pastIndex is its place in the list).
const MonthAskSchema = z.object({
  cardId: z.string(),
  held: z.boolean(),
  pastIndex: z.number().nullable(),
  field: z.enum(['bonus_received', 'opened', 'closed']),
})

export const WalletSummarySchema = z.object({
  memberships: z.array(z.string()),
  membershipNames: z.array(z.string()),
  skippedIssuers: z.array(z.object({ id: z.string(), name: z.string() })),
  pastCards: z.array(
    z.object({
      cardId: z.string(),
      cardName: z.string(),
      issuerName: z.string(),
      opened: z.string().nullable(),
      closed: z.string().nullable(),
      bonusReceived: z.string().nullable(),
      bonusMet: z.string().nullable(),
      bonusAgain: z
        .object({
          state: z.enum([
            'eligible',
            'likely',
            'once-used',
            'not-yet',
            'needs-date',
            'unstated',
          ]),
          from: z.string().nullable(),
          // `from` is only the earliest the wait can end.
          earliest: z.boolean(),
          text: z.string().nullable(),
          ask: MonthAskSchema.nullable(),
        })
        .nullable(),
    }),
  ),
  pointValues: z.array(
    z.object({
      currency: z.string(),
      name: z.string(),
      centsPerUnit: z.number(),
      redemption: z.string().nullable(),
    }),
  ),
  started: z.string().nullable(),
  codeChanged: z.string().optional(),
  checklist: z
    .array(
      z.object({
        kind: z.enum([
          'activate',
          'pick',
          'cap',
          'bonus',
          'milestone',
          'rotation',
          'intro',
          'credit',
          'enroll',
          'renewal',
          'change',
          'bonus-again',
        ]),
        cardId: z.string(),
        ref: z.string().optional(),
        text: z.string(),
        due: z.string().nullable(),
        url: z.string().optional(),
      }),
    )
    .optional(),
  cards: z.array(
    z.object({
      cardId: z.string(),
      cardName: z.string(),
      checkoutLabel: z.string().nullable(),
      issuer: z.string(),
      issuerName: z.string(),
      network: CardNetwork,
      onlyAt: z.array(z.string()).nullable(),
      bonus: z
        .object({
          cardId: z.string(),
          opened: z.string(),
          spent: z.number(),
          spend: z.number().nullable(),
          deadline: z.string().nullable(),
          remaining: z.number().nullable(),
          daysLeft: z.number().nullable(),
          value: z.number().nullable(),
          state: z.enum(['open', 'met', 'expired', 'incomplete']),
        })
        .nullable(),
      currency: z.string(),
      currencyName: z.string(),
      centsPerUnit: z.number(),
      lastVerified: z.string(),
      // The hosted server only: the day to show (a source-check pass later
      // than the review, or the review) and how it was checked.
      checked: z.string().optional(),
      checkedBy: z.enum(['automatic', 'browser', 'hand', 'review']).optional(),
      verifiedBy: z.string(),
      dataIsStale: z.boolean(),
      rotationGap: z.string().nullable(),
      caps: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          rules: z.array(z.string()),
          amount: z.number(),
          period: CapPeriod,
          currentPeriod: z.string().nullable(),
          until: z.string().nullable(),
          spent: z.number(),
          remaining: z.number().nullable(),
          afterCap: z.string(),
        }),
      ),
      milestones: z.array(
        z.object({
          id: z.string(),
          spend: z.number(),
          period: MilestonePeriod,
          currentPeriod: z.string().nullable(),
          until: z.string().nullable(),
          spent: z.number(),
          tracked: z.boolean(),
          points: z.number().nullable(),
          rewards: z.array(z.string()),
          text: z.string(),
        }),
      ),
      credits: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          called: z.string().nullable(), // "Uber Cash": say it, not "<name> credit"
          checkout: z.boolean(), // taken off at checkout, not a statement credit
          amount: z.number(),
          periodAmount: z.number(), // this period's: a month can pay more
          period: CreditPeriod,
          enroll: z.boolean(),
          setup: CreditSetupSchema,
          enrolled: z.boolean(),
          skipped: z.boolean(), // the user doesn't use it: not counted anywhere
          confirmed: z.boolean(), // said in use: counts against the annual fee
          currentPeriod: z.string().nullable(),
          until: z.string().nullable(),
          // When to use it by, for a credit `until` can't date: say this.
          by: z.string().optional(),
          used: z.number(),
          left: z.number().nullable(),
          tracked: z.boolean(),
          // earnrate can't tell which purchases it pays on: never counted
          // toward one, used only as the user marks it (creditUsed).
          listed: z.boolean(),
          // It pays a subscription billed to the card: counted in full each
          // period once marked used; creditUsed is ignored for it.
          subscription: z.boolean(),
          text: z.string(),
        }),
      ),
      // One a year each, after the anniversary; marked used (in enrolled)
      // or not used (skippedCredits) by id, like a credit.
      freeNights: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          points: z.number().nullable(), // the most a night can cost; null without a cap
          value: z.number().nullable(), // dollars at the user's point value: "up to"
          ownValue: z.number().nullable(), // what the user says it's worth, counted instead
          confirmed: z.boolean(), // said in use: counts against the annual fee
          skipped: z.boolean(),
          text: z.string(),
        }),
      ),
      endedCredits: z.string().optional(), // ended with the terms it opened on
      usedCredits: z.number(), // a year, counted against the annual fee
      usedCreditsText: z.string().nullable(),
      chosen: z
        .object({
          period: z.string(),
          periodName: z.string(),
          automatic: z.boolean(),
          current: z.boolean(),
          until: z.string().nullable(),
          picks: z.record(z.string(), z.array(z.string())),
          pickNames: z.record(z.string(), z.array(z.string())),
        })
        .nullable(),
      nextChosen: z
        .object({
          period: z.string(),
          now: z.boolean(),
          picks: z.record(z.string(), z.array(z.string())),
          pickNames: z.record(z.string(), z.array(z.string())),
          from: z.record(z.string(), z.string()),
          text: z.string(),
        })
        .optional(),
      rates: z.array(z.string()),
      activated: z.array(z.string()),
      toActivate: z.array(z.string()),
      toActivateIds: z.array(z.string()),
      activatedNow: z.array(z.string()),
      anniversary: z.string().nullable(),
      opened: z.string().nullable(),
      intro: z
        .object({
          state: z.enum(['active', 'ended', 'no-date']),
          until: z.string().nullable(),
          days: z.number(),
        })
        .nullable(),
    }),
  ),
})

export const RecordResultSchema = z.object({
  recorded: z.boolean(),
  booking: z
    .object({
      cardId: z.string(),
      capKey: z.string(),
      ruleId: z.string(),
      period: z.string(),
      periodKind: z.enum([
        'month',
        'quarter',
        'calendar_year',
        'cardmember_year',
      ]),
      capAmount: z.number(),
      before: z.number(),
      after: z.number(),
    })
    .nullable(),
  bonus: z
    .object({
      cardId: z.string(),
      before: z.number(),
      after: z.number(),
      spend: z.number(),
      deadline: z.string().nullable(),
      met: z.string().nullable().optional(), // YYYY-MM it reaches the spend
    })
    .nullable(),
  milestones: z.array(
    z.object({
      cardId: z.string(),
      milestoneId: z.string(),
      period: z.string(),
      periodKind: z.enum(['calendar_year', 'cardmember_year']),
      spend: z.number(),
      before: z.number(),
      after: z.number(),
      started: z.boolean(),
    }),
  ),
  credit: CreditBookingSchema.nullable(), // the first of credits
  // Uber Cash spent with any Amex comes from each card that adds to it.
  credits: z.array(CreditBookingSchema),
  message: z.string(),
})

// The highest public welcome offer earnrate has recorded for a card, by
// value at earnrate's default point values. `text` says it in one line:
// pass it on with the caveat that offers vary by person and visit.
const OfferHighSchema = z.object({
  text: z.string(),
  since: z.string(), // when earnrate started recording the card's offer
  only: z.boolean(), // no other offer recorded
  isCurrent: z.boolean(), // the current offer is the highest recorded
  points: z.number().nullable(),
  dollars: z.number().nullable(),
  spend: z.number(),
  months: z.number(),
  varies: z.boolean(), // "up to"
  value: z.number(),
  seen: z.array(z.object({ from: z.string(), to: z.string() })),
})

export const OfferComparisonSchema = z.object({
  offers: z.array(
    z.object({
      cardId: z.string(),
      cardName: z.string(),
      issuer: z.string(),
      business: z.boolean(),
      currency: z.string(),
      brandOnly: z.string().optional(),
      centsPerUnit: z.number(),
      points: z.number().nullable(),
      dollars: z.number().nullable(),
      spend: z.number(),
      months: z.number(),
      // The window in days when the bank states it that way ("within the
      // first 90 days"): say it rather than months.
      days: z.number().nullable().optional(),
      // The stores the qualifying purchase must be outside of ("REI").
      outside: z.string().nullable().optional(),
      validTo: z.string().nullable(),
      varies: z.boolean(), // the amount is the most the bank shows
      note: z.string().nullable(),
      annualFee: z.number().nullable(),
      firstYearFee: z.number().nullable(),
      ineligible: z.string().nullable(),
      // YYYY-MM when a repeat-bonus wait ends.
      eligibleFrom: z.string().nullable(),
      // The repeat-bonus rule's note when it doesn't rule the offer out: a
      // month it needs, or a date that's only approximate. Pass it on.
      eligibilityNote: z.string().nullable(),
      monthAsk: MonthAskSchema.nullable(),
      bonusValue: z.number(),
      firstYearValue: z.number(),
      // Statement credits, a year at face value, and the first-year value
      // if all were used. Not ranked on.
      credits: z.number(),
      firstYearValueIfCreditsUsed: z.number(),
      // Its free nights a year from the first anniversary, "up to": not
      // ranked on, and not in the first year.
      freeNights: z.number(),
      // On the user's spending beside their cards; null for a card they hold.
      plan: z
        .object({
          extraRewards: z.number(),
          minimumSpend: z
            .object({
              reachable: z.boolean(),
              // Absent with an irsFee: how long isn't known then.
              weeks: z.number().optional(),
              // Dollars in IRS card fees on the taxes the minimum takes, taken
              // off the bonus. Not reachable with one: the fees are more than
              // the bonus is worth.
              irsFee: z.number().optional(),
              // Not reachable because the bonus's terms don't count taxes.
              taxesLeftOut: z.literal(true).optional(),
            })
            .nullable(),
          yearOne: z
            .number()
            .describe(
              'Below zero when it costs. `yearText` gives these figures in words, with no minus sign.',
            ),
          yearTwo: z
            .number()
            .describe(
              'Below zero when it costs. `yearText` gives these figures in words, with no minus sign.',
            ),
          twoYears: z
            .number()
            .describe(
              'Below zero when it costs. `yearText` gives these figures in words, with no minus sign.',
            ),
          // As the answer's text says them: "+$409 over two years. Then
          // about even.", or a named card's whole answer.
          yearText: z.string().optional(),
        })
        .nullable(),
      // Worth keeping, just for the bonus, likely not eligible (`refused`), or
      // none of them (null). Absent on a card they hold, as the rest of these
      // are.
      group: z.enum(['keep', 'bonus', 'unlikely']).nullable().optional(),
      then: z.string().optional(), // "Then about even"
      bonusCounted: z.boolean().optional(),
      // Months of spending the minimum takes; null when it isn't counted or
      // takes taxes that cost a fee.
      bonusMonths: z
        .object({ from: z.number(), to: z.number() })
        .nullable()
        .optional(),
      bonusLine: z.string().nullable().optional(),
      feeLine: z.string().nullable().optional(),
      // What it pays that no figure here counts: say it with the amount.
      sideLine: z.string().optional(),
      // The bank likely won't open the card for this person.
      refused: z
        .object({
          text: z.string(),
          cardIds: z.array(z.string()),
          from: z.string().nullable(), // YYYY-MM its wait ends
        })
        .nullable()
        .optional(),
      // Dollars a year counted for a paid membership the card needs.
      membershipFee: z.number().optional(),
      held: z.boolean(),
      lastVerified: z.string(),
      // The hosted server only: the day to show (a source-check pass later
      // than the review, or the review) and how it was checked.
      checked: z.string().optional(),
      checkedBy: z.enum(['automatic', 'browser', 'hand', 'review']).optional(),
      verifiedBy: z.string(),
      offerHigh: OfferHighSchema.nullable(),
    }),
  ),
  // Offers on cards that need a membership the user hasn't given, valued for
  // a member, that would have placed among those shown.
  membersOnly: z.array(
    z.object({
      cardId: z.string(),
      cardName: z.string(),
      membership: z.string(),
      membershipFee: z.number().optional(), // a year, counted in twoYears
      twoYears: z.number().nullable(),
      firstYearValue: z.number(),
    }),
  ),
  withoutOffer: z.array(z.string()),
  // Each card in `compare`, one with no public offer included. No verdict for
  // a card held, closed to applicants, or with no fee on file.
  named: z
    .array(
      z.object({
        cardId: z.string(),
        cardName: z.string(),
        verdict: z
          .enum(['keep', 'bonus', 'even', 'credits', 'not', 'unlikely'])
          .nullable(),
        twoYears: z
          .number()
          .nullable()
          .describe(
            'Below zero when it costs. `text` says it in words, with no minus sign.',
          ),
        text: z.string().nullable(),
      }),
    )
    .optional(),
  typical: z.boolean(),
  // Dollars a month: rewards count at `middle`, a bonus only if `low`
  // reaches it.
  spending: z
    .object({
      kind: z.enum(['yours', 'range', 'typical']),
      range: z.string().nullable(), // "$500 to $1,000"
      low: z.number(),
      middle: z.number(),
      top: z.number(),
    })
    .optional(),
  // What each card is compared with: the user's cards, a no-fee card at
  // `rate` percent, or no card.
  against: z
    .object({
      kind: z.enum(['cards', 'baseline', 'nothing']),
      rate: z.number().optional(),
    })
    .optional(),
  // Said in place of the first group when nothing is worth keeping.
  none: z.object({ title: z.string(), line: z.string() }).nullable().optional(),
  notes: z.array(z.string()),
})

export const CardSearchSchema = z.object({
  exact: z.boolean(),
  named: z.boolean(), // the first card is the one the query names exactly
  cards: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      matched: z.string().optional(), // the other name that found it
      issuer: z.string(),
      network: CardNetwork,
      currency: z.string(),
      annualFee: z.number().nullable(),
      firstYearFee: z.number().nullable(),
      foreignTransactionFee: z.number().nullable(),
      business: z.boolean(),
      onlyAt: z.array(z.string()).nullable(),
      ratesNote: z.string().nullable(),
      held: z.boolean(),
      choices: z.array(
        z.object({
          id: z.string(),
          pick: z.number(),
          period: z.enum([
            'month',
            'quarter',
            'calendar_year',
            'until_changed',
          ]),
          automatic: z.boolean(),
          options: z.array(z.string()),
          default: z.array(z.string()).nullable(),
        }),
      ),
      memberships: z.array(z.string()),
      requiresMembership: z
        .object({ id: z.string(), name: z.string(), annualFee: z.number() })
        .nullable(),
      activation: z.array(z.string()),
      activationOpens: z.record(z.string(), z.string()), // rule id: the day activation opens
      needsAnniversary: z.boolean(),
      milestones: z.array(
        z.object({
          id: z.string(),
          spend: z.number(),
          period: MilestonePeriod,
          points: z.number().nullable(),
          rewards: z.array(z.string()),
          text: z.string(),
        }),
      ),
      introRates: z.array(
        z.object({ id: z.string(), days: z.number(), text: z.string() }),
      ),
      credits: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          amount: z.number(),
          period: CreditPeriod,
          enroll: z.boolean(),
          listed: z.boolean(), // never counted toward a purchase
          checkout: z.boolean(), // taken off at checkout, like Uber Cash
          // Paid in a program's second currency (Bilt Cash): call it that,
          // never a statement credit.
          currency: z.string().optional(),
          text: z.string(),
        }),
      ),
      // What accounts opened before its terms changed still have, or for a
      // card the user holds, what it no longer does: say it with the credits.
      accountTerms: z.string().optional(),
      // Memberships it includes at a store (DashPass), worth no set dollars.
      perks: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          at: z.array(z.string()),
          activateBy: z.string(),
          text: z.string(),
        }),
      ),
      freeNights: z.array(
        z.object({
          id: z.string(),
          points: z.number().nullable(), // null without a cap
          value: z.number().nullable(), // dollars, "up to"
          ownValue: z.number().nullable(), // on a card the user holds
          text: z.string(),
        }),
      ),
      // Every cardmember year with nothing to enroll in: counted in yearly
      // figures (simulate_spending, the fee math), never in one purchase's.
      yearlyPoints: z.array(
        z.object({
          id: z.string(),
          points: z.number().nullable(), // a fixed amount a year
          percent: z.number().nullable(), // or a percent of the year's purchases or points
          of: z.enum(['purchases', 'points']).nullable(),
          value: z.number().nullable(), // the fixed amount in dollars
          text: z.string(),
        }),
      ),
      // Null when the search found more cards than it details.
      earning: z.array(z.string()).nullable(),
      // For a card the user doesn't have: whether it's worth it over its
      // first two years, as the card page answers it (`text`), with the
      // credits counted. Null for a card they hold, which `feeWorth` answers.
      worth: z
        .object({
          verdict: z.enum([
            'keep',
            'bonus',
            'even',
            'credits',
            'not',
            'unlikely',
          ]),
          title: z.string(),
          amount: z.string().nullable(), // "+$409"
          twoYears: z
            .number()
            .describe(
              'Below zero when it costs. `text` gives it in words, with no minus sign.',
            ),
          yearOne: z.string(),
          yearAfter: z.string(),
          bonusLine: z.string().nullable(),
          feeLine: z.string().nullable(),
          refusedLine: z.string().nullable(),
          membershipLine: z.string().nullable(),
          sideLine: z.string().optional(),
          credits: z.array(
            z.object({
              id: z.string(),
              name: z.string(),
              twoYears: z.number(), // dollars
              counted: z.boolean(),
            }),
          ),
          notes: z.array(z.string()),
          text: z.string(),
        })
        .nullable()
        .optional(),
      // Null without an annual fee, or when `worth` answers. "Is the fee
      // worth it?" as the card
      // page answers it: what covers the fee (`headline`), how far ahead or
      // short that leaves it (`result`), the perks named but not counted,
      // and the whole answer with what it counts (`text`). Show these
      // rather than working out a figure.
      feeWorth: z
        .object({
          annualFee: z.number(),
          headline: z.string(),
          result: z.string(),
          kind: z.enum(['worth', 'even', 'not']),
          // Cents a point would have to be worth to cover the fee.
          pointValueToCover: z.number().nullable(),
          notCounted: z
            .object({ shown: z.array(z.string()), more: z.array(z.string()) })
            .nullable(),
          text: z.string(),
        })
        .nullable(),
      // Null when the search found more cards than it details.
      changes: z.array(z.string()).nullable(),
      welcomeOffer: z.string().nullable(),
      // Null when the search found more cards than it details.
      offerHigh: OfferHighSchema.nullable(),
    }),
  ),
  detailed: z.boolean(), // earning and feeWorth were worked out
})

export const WalletChangeSchema = z.object({
  message: z.string(),
  created: z.boolean(),
  cardIds: z.array(z.string()),
  memberships: z.array(z.string()),
  notes: z.array(
    z.object({
      kind: z.enum([
        'pick',
        'membership',
        'activation',
        'anniversary',
        'rotation',
      ]),
      text: z.string(),
      ids: z.array(z.tuple([z.string(), z.array(z.string())])).optional(),
    }),
  ),
})

const ExcludedCardSchema = z.object({
  cardId: z.string(),
  cardName: z.string(),
  checkoutLabel: z.string().nullable(),
  network: Network,
  reason: z.string(),
})

const Picks = z.record(z.string(), z.array(z.string()))

const ExploreEntrySchema = RankedCardSchema.extend({
  issuer: z.string(),
  network: CardNetwork,
  annualFee: z.number().nullable(),
  firstYearFee: z.number().nullable(),
  picks: Picks,
  requirements: z.object({
    pick: z
      .object({
        choice: z.string(),
        options: z.array(z.string()),
        period: z.string(),
        automatic: z.boolean(),
      })
      .nullable(),
    activation: z.string().nullable(),
    membership: z.string().nullable(),
    cap: z
      .object({
        amount: z.number(),
        period: z.string(),
        thenRate: z.number(),
        currency: z.string(),
      })
      .nullable(),
  }),
  conditions: z.array(z.string()),
  evidence: z.object({ quote: z.string(), url: z.string() }).nullable(),
  withMembership: z.array(
    z.object({
      membership: z.string(),
      effectiveReturnPct: z
        .number()
        .describe(
          'Below zero when a foreign fee outweighs the rate. `returnText` is the same figure in words, with no minus sign ("Costs 1%").',
        ),
      returnText: z.string().optional(),
    }),
  ),
  needsMembership: z.string().nullable(),
  activationClosed: z
    .boolean()
    .optional()
    .describe(
      'Its rate needs an activation whose deadline has passed, so it ranks after every card anyone can still use.',
    ),
})

export const ExplorationSchema = z.object({
  filtered: z.boolean().optional(),
  merchant: MerchantResolutionSchema,
  // About this kind of purchase; shown before the ranking.
  categoryNote: z.string().nullable(),
  taxNet: z
    .object({ headline: z.string(), note: z.string() })
    .nullable()
    .optional(),
  // Cards with a credit at this store (a statement credit, or Uber Cash at
  // checkout), shown before the ranking.
  credits: z.array(
    z.object({
      cardId: z.string(),
      cardName: z.string(),
      issuer: z.string(),
      network: CardNetwork,
      annualFee: z.number().nullable(),
      firstYearFee: z.number().nullable(),
      creditId: z.string(),
      name: z.string(),
      called: z.string().nullable(), // "Uber Cash"
      checkout: z.boolean(), // taken off at checkout, not a statement credit
      anyCard: z.string().nullable(), // spent with any card on this network
      amount: z.number(),
      period: CreditPeriod,
      enroll: z.boolean(),
      setup: CreditSetupSchema,
      note: z.string().nullable(),
      back: z.string(),
      terms: z.string(),
      earn: z.string(),
      text: z.string(),
      evidence: z.object({ quote: z.string(), url: z.string() }).nullable(),
    }),
  ),
  // Perks some cards include at this store (DashPass), never ranked: say
  // each line after the ranking.
  perks: z.array(
    z.object({
      perkId: z.string(),
      name: z.string(),
      cardIds: z.array(z.string()),
      text: z.string(),
    }),
  ),
  protections: ProtectionsSchema,
  ranked: z.array(ExploreEntrySchema),
  // Cards that need a membership the user hasn't given, for a member, that
  // would have placed in the ranking shown: name them after it, one line per
  // membership ("With a Verizon wireless or Fios account, ...").
  membersOnly: z.array(ExploreEntrySchema),
  excluded: z.array(ExcludedCardSchema),
  assumptions: z.array(z.string()),
  warnings: z.array(z.string()),
  // Ways of paying that would put a card at the top, when payment is unknown.
  ifPaying: IfPayingSchema,
  // About booking travel: the best card booked direct under a pick that
  // needs its travel site, a named brand booked through a card's site
  // instead, and a site's bookings that earn more. Say them after the
  // ranking.
  notes: z.array(z.string()).optional(),
})

const SimulationSchema = z.object({
  cards: z.array(z.object({ cardId: z.string(), picks: Picks })),
  spend: z.number(),
  rewards: z.number(),
  annualFees: z.number(),
  memberships: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      annualFee: z.number(),
      cardIds: z.array(z.string()),
    }),
  ),
  membershipFees: z.number(),
  // Credits and free nights the user uses on cards they hold, a year:
  // counted in net.
  heldCredits: z.number(),
  net: z
    .number()
    .describe(
      'Below zero when the fees outweigh the rewards. `netText` is the same figure in words, with no minus sign.',
    ),
  // What the answer's text shows for `net`: "$590", "Costs $590", or for
  // the wallet "It costs $599 after fees".
  netText: z.string().optional(),
  // Credits and free nights on cards not held, a year: not in net.
  otherCredits: z.number(),
  netIfCreditsUsed: z.number(),
  credits: z.array(
    z.object({
      cardId: z.string(),
      yearly: z.number(), // free nights included, at their "up to" value
      creditIds: z.array(z.string()), // credit ids, then free night ids
      names: z.array(z.string()),
      nights: z.number(), // the dollars of yearly from free nights at their cap
      nightIds: z.array(z.string()),
      ownNights: z.number(), // the dollars from nights at the user's own value
      ownNightIds: z.array(z.string()),
      unvaluedNightIds: z.array(z.string()), // no cap and no value given: not counted
      mixed: z.literal(true).optional(), // not all statement credits: "credits"
      held: z.boolean(),
    }),
  ),
  lines: z.array(
    z.object({
      label: z.string(),
      spend: z.number(),
      earned: z.number(),
      returnPct: z.number(),
      cards: z.array(z.string()),
      // Dollars a year of federal taxes each card took, by card id, when more
      // than one did or the rest would have earned less than the IRS fee.
      taxesOnCards: z.record(z.string(), z.number()).optional(),
      // Cards that took some of this line through their own travel site:
      // say the reminder with the card.
      through: z
        .array(
          z.object({
            cardId: z.string(),
            merchantId: z.string(),
            site: z.string(),
            prepaid: z.boolean(),
            what: z.string(),
            reminder: z.string(),
          }),
        )
        .optional(),
    }),
  ),
  milestones: z.array(
    z.object({
      cardId: z.string(),
      milestoneId: z.string(),
      points: z.number().nullable(),
      value: z.number(),
    }),
  ),
  // Points each card gives every year with no enrolling: in rewards.
  yearlyPoints: z.array(
    z.object({
      cardId: z.string(),
      yearlyPointsId: z.string(),
      points: z.number(),
      value: z.number(),
    }),
  ),
  // What each card took and earned a year, its milestones and yearly points
  // included.
  byCard: z.array(
    z.object({ cardId: z.string(), spend: z.number(), rewards: z.number() }),
  ),
  notes: z.array(z.string()),
  // The categories counted for cards whose issuer picks them, where the
  // person saved none.
  assumed: z.string().optional(),
})

export const SpendingSimulationSchema = z.object({
  notes: z.array(z.string()),
  singles: z.array(SimulationSchema),
  pairs: z.array(
    SimulationSchema.extend({ alternatives: z.array(z.string()) }),
  ),
  current: SimulationSchema.nullable(),
  additions: z.array(
    z.object({
      cardId: z.string(),
      picks: Picks,
      extraRewards: z.number(),
      annualFee: z.number(),
      gain: z
        .number()
        .describe(
          'What it adds a year after its fee. `gainText` is the same figure in words.',
        ),
      // What the answer's text shows: "+$120 a year".
      gainText: z.string().optional(),
      credits: z.number(), // its statement credits and free nights, a year: not in gain
      gainIfCreditsUsed: z.number(),
    }),
  ),
  // Cards that need a membership the user hasn't given, for a member, that
  // would have placed among the singles (or additions) shown: net a year, or
  // the gain for an addition.
  membersOnly: z.array(
    z.object({
      cardId: z.string(),
      membership: z.string(),
      net: z.number(),
    }),
  ),
})

export const CheatSheetSchema = z.object({
  scope: z.enum(['wallet', 'all cards']),
  quarter: z.string(),
  date: z.string(),
  rows: z.array(
    z.object({
      label: z.string(),
      cardId: z.string().nullable(),
      cardName: z.string().nullable(),
      effectiveReturnPct: z
        .number()
        .nullable()
        .describe(
          'Below zero when a foreign fee outweighs the rate. `returnText` is the same figure in words, with no minus sign ("Costs 1%").',
        ),
      // What the sheet's text shows: "4%", "Costs 1%".
      returnText: z.string().nullable().optional(),
      matchedRule: z.string().nullable(),
      membership: z.string().nullable(),
      note: z.string().nullable(),
      // The travel site the rate needs ("Chase Travel"), when it's site-only.
      via: z.string().optional(),
      // Its card's rewards can be spent only at another brand: `short` is
      // the row's figure ("1.5% · REI only"), as `returnText` says it.
      brandOnly: z.object({ short: z.string() }).optional(),
    }),
  ),
  notes: z.array(z.string()),
  // From every card: one line per membership the user hasn't given, naming
  // the cards that need it where they'd beat a row's card.
  membersOnly: z.array(z.string()),
  // Said once below the rows: "REI Co-op Mastercard rewards can be spent
  // only at REI."
  brandOnly: z.array(z.string()).optional(),
  assumptions: z.array(z.string()),
})

export const PurchaseAnswerSchema = RecommendationSchema.extend({
  // Every card earnrate knows, ranked: set when no cards were given.
  allCards: ExplorationSchema.nullable(),
})
