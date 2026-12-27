import { z } from 'zod'
import {
  CurrencyId,
  IsoDate,
  KebabId,
  PeriodKey,
  ValueRange,
  YearMonth,
} from './common.ts'
import {
  CARD_NUMBER_LABEL,
  CARD_NUMBER_PICK,
  CARD_NUMBER_REDEMPTION,
  hasCardNumber,
  labelHasCardNumber,
} from './card-number.ts'

const Valuation = z.union([
  z.number().positive(),
  z.strictObject({
    value: z.number().positive().optional(),
    range: ValueRange.optional(),
    redemption: z
      .string()
      .refine((t) => !hasCardNumber(t), CARD_NUMBER_REDEMPTION)
      .optional(),
  }),
])

const CapUsage = z.strictObject({
  period: PeriodKey,
  spent: z.number().nonnegative(), // dollars
})

const CreditUsage = z.strictObject({
  period: PeriodKey,
  used: z.number().nonnegative(), // dollars of credit
})

// Move links allow nine digits for points or seven for dollars plus cents.
// Older wallets may already contain rewards outside those limits.
export const WelcomePointsInput = z.number().int().positive().max(999_999_999)
export const WelcomeDollarsInput = z
  .number()
  .min(0.01)
  .max(9_999_999.99)
  .refine((n) => Number(n.toFixed(2)) === n, 'Give whole cents.')

// Far past any card's own list (at most 2 choices, 14 options and 32
// characters today), so a wallet stays small enough to move by link.
const PickId = KebabId.max(64)
const NextPicks = z
  .record(PickId, z.array(PickId).min(1).max(24))
  .refine((p) => Object.keys(p).length > 0, 'expected a pick')
  .refine((p) => Object.keys(p).length <= 8, 'expected at most 8 choices')
  .refine(
    (p) => !Object.entries(p).flat(2).some(hasCardNumber),
    CARD_NUMBER_PICK,
  )

export const WalletCardSchema = z.strictObject({
  id: KebabId,
  // The day the card was saved to this wallet: the to-do list's notes about
  // earnrate's corrections to a card skip those made before it. Wallets
  // saved before earnrate kept it have none, and hear about every one.
  added: IsoDate.optional(),
  checkout_label: z
    .string()
    .min(1)
    .refine((t) => !labelHasCardNumber(t), CARD_NUMBER_LABEL)
    .optional(),
  // MM-DD: for cardmember_year caps and a fee card's renewal check. The
  // opening date stands in for the renewal check when this isn't set.
  anniversary: z
    .string()
    .regex(/^\d{2}-\d{2}$/)
    .optional(),
  // The day the account opened, for rates that apply only for a stretch
  // after it (intro_rates). bonus.opened stands in when this isn't set.
  opened: IsoDate.optional(),
  // Keyed by shared cap id, or by rule id for an inline cap.
  cap_usage: z.record(KebabId, CapUsage).default({}),
  chosen: z
    .strictObject({
      period: PeriodKey,
      picks: z.record(KebabId, z.array(KebabId).min(1)),
    })
    .optional(),
  // Picks made before their period begins; no answer reads them. `starts` is
  // the day a choice's picks count from when it isn't the period's first. Ids
  // the card doesn't list aren't refused: the bank's list can change before
  // then, and a refusal costs the whole wallet.
  next_chosen: z
    .strictObject({
      period: PeriodKey,
      picks: NextPicks,
      starts: z
        .record(KebabId, IsoDate)
        .refine((s) => Object.keys(s).length > 0, 'expected a start day')
        .optional(),
    })
    .refine(
      (n) =>
        Object.keys(n.starts ?? {}).every((id) => Object.hasOwn(n.picks, id)),
      'expected start days only for choices with picks',
    )
    .optional(),
  activated: z.array(KebabId).default([]),
  // Keyed by milestone id: every purchase on the card this period.
  milestone_usage: z.record(KebabId, CapUsage).optional(),
  // Merchant credits (the card's `credits`) the cardholder has enrolled in
  // or, for ones that need no enrolling, says they use, by credit id, and
  // free nights (`free_nights`) they say they use; and the dollars of each
  // credit already received this period.
  enrolled: z.array(KebabId).optional(),
  credit_usage: z.record(KebabId, CreditUsage).optional(),
  // Credits and free nights the cardholder doesn't use: left out of the
  // pick, the to-do list and the fee math, even if enrolled.
  skipped_credits: z.array(KebabId).optional(),
  // Free night id → dollars a year the cardholder says it's worth to them:
  // counted at that instead of its point cap. A night with no cap counts
  // only this way.
  night_values: z.record(KebabId, z.number().positive()).optional(),
  // A welcome bonus in progress. Terms default to the card's published
  // offer; set spend, by, points or dollars when yours was different.
  bonus: z
    .strictObject({
      opened: IsoDate,
      spent: z.number().nonnegative().default(0), // dollars toward it so far
      spend: z.number().nonnegative().optional(),
      by: IsoDate.optional(),
      points: z.number().positive().optional(),
      dollars: z.number().positive().optional(),
      statement_credit: z.literal(true).optional(),
      // The month a recorded purchase reached the spend. The bonus posts
      // then or later.
      met: YearMonth.optional(),
    })
    .refine(
      (b) =>
        !b.statement_credit ||
        (b.dollars !== undefined && b.points === undefined),
      'A fixed statement credit needs a dollar reward.',
    )
    .optional(),
  // The month the welcome bonus posted, or false when the card never paid
  // one. Issuers count repeat-bonus waits from it, and a month on or after
  // the tracked bonus's opening ends that bonus (bonusPosted).
  bonus_received: z.union([YearMonth, z.literal(false)]).optional(),
})

// A card the person used to have, for issuers' repeat-bonus rules. Months
// only; a bare id is enough for once-per-card rules.
export const PastCardSchema = z.strictObject({
  id: KebabId,
  opened: YearMonth.optional(),
  closed: YearMonth.optional(),
  bonus_received: z.union([YearMonth, z.literal(false)]).optional(),
  // Carried over from a tracked bonus when the card left the wallet.
  bonus_met: YearMonth.optional(),
})

// The wallet file's format. A file without `version` is version 1; bump it
// when a change would make older earnrate misread newer files.
export const WALLET_VERSION = 1

export const WalletSchema = z.strictObject({
  version: z.number().int().positive().optional(),
  valuations: z.record(CurrencyId, Valuation).default({}),
  memberships: z.array(KebabId).default([]),
  // Issuers whose new cards the person can't or won't get (Chase over
  // 5/24): left out of next-card answers. Never assumed.
  skipped_issuers: z.array(KebabId).optional(),
  cards: z.array(WalletCardSchema).default([]),
  past_cards: z.array(PastCardSchema).optional(),
})

export type WalletCard = z.output<typeof WalletCardSchema>
export type PastCard = z.output<typeof PastCardSchema>
export type Wallet = z.output<typeof WalletSchema>

// Older tabs remove unknown bonus fields from both local storage and sync,
// then pool fixed dollars as points. Keep these wallets out of both paths.
export const hasFixedWelcomeCredit = (wallet: Wallet) =>
  wallet.cards.some((held) => held.bonus?.statement_credit)

export const FIXED_WELCOME_UNSUPPORTED =
  'Saving or syncing a welcome bonus as a fixed statement credit isn’t supported yet.'
