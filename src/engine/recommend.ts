import {
  assessSettlement,
  type AssessedRecommendation,
  type Alternative,
} from './settled.ts'
import {
  checkoutChannel,
  PAYPAL_ONLINE_ASSUMPTION,
  pickupUnsure,
} from './checkout-channel.ts'
import type { Exploration, ExploreEntry } from './explore.ts'
import { milestoneCounts, saidTerms, termKey, termQuote } from './gift-cards.ts'
import { supportingQuote } from './quotes.ts'
import {
  byAmount,
  findMerchant,
  likelyName,
  merchantFamily,
  resolveMerchant,
  resolveMerchantById,
  resolvePlace,
} from '../merchants/resolve.ts'
import type { Card, Choice, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import {
  behindPace,
  bonusMerchantQualifies,
  bonusStatus,
  type BonusStatus,
} from './bonus.ts'
import { cardChecked } from './checked.ts'
import { afterFeeNote, irsFeePct } from './irs-fee.ts'
import { isUsTerritory } from './countries.ts'
import {
  capByKey,
  activationGroup,
  amountUpgrade,
  categoryMatches,
  evaluateCard,
  acceptanceIn,
  paymentUpgrade,
  startingUpgrade,
  unpickedUpgrade,
  purchaseContext,
  usableAt,
  usesUsAcceptance,
  type CardEvaluation,
} from './evaluate.ts'
import { introWindows, openedOn, withIntro } from './intro.ts'
import { notBackdatedNote } from './dated-actions.ts'
import {
  effectiveMemberships,
  membershipName,
  withYour,
} from './memberships.ts'
import {
  milestonePoints,
  milestonesReached,
  reachedText,
  type MilestoneHit,
} from './milestones.ts'
import { daysBetween } from './periods.ts'
import {
  counts,
  creditAt,
  endedCreditAt,
  creditDollars,
  type CreditState,
} from './credits.ts'
import { perkOpen, perksAt } from './checkout.ts'
import {
  coverRanks,
  coverReason,
  heldProtections,
  protectionCategory,
} from './protections.ts'
import { pickName, rulePreposition, ruleWhat } from './rule-text.ts'
import { heldRotationGap } from './rotation.ts'
import { leftOutBy, namedBy, namesAsItsCategory } from './named.ts'
import {
  namedCompanies,
  namedElsewhere,
  namedOnlyText,
  type NamedElsewhere,
} from './named-companies.ts'
import {
  byEarning,
  EPSILON,
  isClose,
  takenFewerPlaces,
  type Earning,
} from './compare.ts'
import {
  cantUseLines,
  leftOutLines,
  rankedFigure,
  PAYMENT_PHRASES,
  confidenceText,
  LIKELY_ANSWER,
  likeAssumption,
  shopperAssumptions,
  amountUnknownText,
  balanceAmountText,
  balanceLeadDetail,
  balancePayText,
  balanceTradeText,
  bareRate,
  autoPayText,
  cashLikeNote,
  earnsNothingText,
  lowerFirst,
  NONE_EARN,
  bookedAsText,
  bookedDirectText,
  CAP_PERIODS,
  CAP_ADJECTIVES,
  capSentence,
  categoryNote,
  categoryPhrase,
  categoryUnranked,
  channelWhere,
  codesAs,
  creditAnswerText,
  categoryAs,
  purchaseScope,
  creditFirstText,
  creditLeadDetail,
  creditLeadText,
  creditOwnRateText,
  creditThenText,
  currencyName,
  brandOnlyAbroadText,
  brandOnlyBrand,
  brandOnlyPlace,
  NONE_SPENDABLE,
  brandOnlyShort,
  figureAside,
  brandOnlyWhere,
  earnText,
  excludedRateText,
  foreignFeesText,
  ENROLLED,
  ifEnrolledText,
  introRateText,
  activateWhen,
  activationAsOf,
  activationClosed,
  nearDate,
  introUnknownText,
  listed,
  merchantCodeText,
  money,
  onlineAssumption,
  PICKUP_ASSUMPTION,
  NETWORK_NAMES,
  NETWORK_SHORT,
  notEverywhereText,
  num,
  perkTradeText,
  paidText,
  paymentUnknownText,
  bonusRatesText,
  choiceName,
  costsBelowZero,
  earnsWords,
  unclearTermsText,
  returnWords,
  pct,
  percentagePoints,
  pointValuesText,
  possessive,
  taxStillCostsText,
  roundCents,
  periodKeyWords,
  periodPhrase,
  pickCalled,
  shortCardName,
  shortDate,
  siteInsteadText,
  TRAVEL_SITES_ASSUMPTION,
  wholeDollars,
  unknownStoreWarning,
  callerCategoryWarning,
  welcomeCatchUpText,
  welcomeFeeAbroadText,
  widerTakenText,
  addAnniversaryText,
  placeAssumption,
  placeUnread,
  ACCEPTANCE_UNCHECKED,
  foreignFeeAssumption,
} from './text.ts'
import type {
  Channel,
  Confidence,
  ExcludedCard,
  MerchantResolution,
  Purchase,
  RankedCard,
  Recommendation,
} from './types.ts'
import {
  brandOnlyAt,
  purchaseValuation,
  unpooledNotes,
  type PurchaseValuation,
} from './valuation.ts'
import { isFederalTax } from './federal-tax.ts'
import {
  isOtherTax,
  isTaxPayment,
  taxFeeLines,
  taxPaidAtHome,
  unknownFeeText,
} from './tax-payments.ts'
import { foreignFeeIn } from './territories.ts'
import {
  assumedBooking,
  bookedThroughAssumptions,
  creditOnlyAtSite,
  otherBookingLines,
  linesCountSites,
  isTravelSite,
  namedByRule,
  noteAtBooking,
  siteBookings,
  siteCreditLines,
  siteReminder,
  travelSiteOf,
  type SiteBooking,
} from './travel-sites.ts'
import { lateWaiting, walletOn } from './wallet-on.ts'

export const STALE_AFTER_DAYS = 180

export const isForeign = (purchase: Pick<Purchase, 'country'>) =>
  purchase.country !== 'US'

// A fee that isn't on file counts as the usual 3%, so a card can't win
// abroad on a guess that it charges none.
const ASSUMED_FOREIGN_FEE = 3

export const foreignFeeFor = (
  catalog: Catalog,
  card: Pick<Card, 'id' | 'foreign_transaction_fee'>,
  purchase: Pick<Purchase, 'country'>,
) =>
  isForeign(purchase)
    ? (foreignFeeIn(catalog, card, purchase.country) ?? ASSUMED_FOREIGN_FEE)
    : 0

// Any purchase outside the U.S., when no country is named: ZZ is a code ISO
// leaves unassigned, and nothing prints it.
export const ABROAD = 'ZZ'

// A purchase asked "abroad" (a word, not a place name) or at another
// country's web address with no country given, or "in store" with no channel
// given: as if the person had said so.
export const placedPurchase = <
  P extends { country: string; channel?: Channel | null },
>(
  purchase: P,
  merchant: MerchantResolution,
): P => {
  const { place } = merchant
  const placed =
    place?.abroad === true &&
    (purchase.country === 'US' || purchase.country === ABROAD)
      ? { ...purchase, country: place.country ?? ABROAD }
      : purchase
  return merchant.channelWords !== undefined && placed.channel === null
    ? { ...placed, channel: merchant.channel }
    : placed
}

// The warning when no card works; the CLI shows it as the answer instead.
export const noCardText = (merchant: string) =>
  `None of your cards work at ${merchant}.`
const NEAR_CAP_SHARE = 0.2

type Entry = {
  card: Card
  held: WalletCard
  valuation: PurchaseValuation
  // The held cards it combines its points through.
  poolsWith: WalletCard[]
  evaluation: CardEvaluation
  // Spend milestones this purchase reaches, whose points count toward it.
  milestones: MilestoneHit[]
  perDollar: number // currency units per dollar, milestone points included
  // The card's own rate on this purchase, net of `fee`: what's shown as "% back".
  // A milestone's points count toward the ranking but are shown on their own.
  rateReturnPct: number
  fee: number // foreign transaction fee percent on this purchase, else 0
  // On a federal tax, the IRS processor's fee as a percent of it, else 0. The
  // ranking counts it; no figure shown for the card does.
  irsFee: number
  // The card's merchant credit here, and what it adds to this purchase's
  // return: its dollars as a percent of the amount (0 without one).
  credit: CreditState | null
  creditDollars: number | null
  creditPct: number
  // Said where a credit that ended with the account's older terms would have
  // paid (`endedCreditAt`).
  ended: string | null
  // What the card is charged: the amount less a credit taken off at
  // checkout, which earns nothing. Null without an amount.
  charged: number | null
  // The share of the purchase that earns points: all of it but what a credit
  // covers when the issuer pays nothing on that part.
  earningShare: number
  effectiveReturnPct: number // net of `fee`, with `creditPct`
  upside: number // return at the top of the currency's value range
  // With no opening date on file: what an intro rate would make this
  // purchase earn on a new account.
  ifNew: { rate: number; returnPct: number; days: number } | null
  // With the purchase's payment unknown: a way of paying that a rule on the
  // card asks for, and what this purchase would earn paid that way.
  ifPaid: {
    payment: NonNullable<Purchase['payment']>
    rate: number
    returnPct: number
  } | null
  // With no amount: the smallest one a rule on the card asks for, and what
  // the purchase would earn at that size.
  ifLarger: { amount: number; rate: number; returnPct: number } | null
  // A bonus here that's running and open for activation today but not
  // activated: what the purchase would earn once it is.
  ifActivated: {
    rule: Rule
    returnPct: number
    rateReturnPct: number
  } | null
  // A choice with nothing picked for this period (and no default): the
  // option that would earn the most here, and what the purchase would earn.
  ifPicked: {
    choice: Choice
    option: string
    returnPct: number
    rateReturnPct: number
    // The picked option's own rate, before caps and fees.
    categoryPct: number
  } | null
  // What it would earn on this kind of purchase at a company its bank names.
  ifNamed: (NamedElsewhere & { returnPct: number }) | null
  // Picks made late that would earn more here from their own day on.
  starting: { from: string; choice: string | null } | null
  // Counted for a kind of travel: the card's own travel site booking that
  // earns it more than booking direct, the reminder its rate needs, and
  // what it earns booked direct.
  through: SiteBooking | null
  reminder: string | null
  directPct: number | null
  // For a named hotel, airline or rental company, ranked booked direct:
  // the card's own travel site booking that would earn it more.
  siteOption: { booking: SiteBooking; returnPct: number } | null
  // On a phone bill or a car rental: how well the card is covered there
  // (`coverRanks`), which settles an exact tie. Null with none on file.
  cover: number | null
}

// A card in a sentence: its checkout label, or its short name ("Amex
// Gold"), as the rows above the sentence show it.
const displayName = (e: Entry) =>
  e.held.checkout_label ?? shortCardName(e.card.name)
// The lines under the headline name a card as the membership notes do.
const firstLineName = (e: Entry) =>
  e.held.checkout_label ?? e.card.short_name ?? shortCardName(e.card.name)

// "Worth X or more" must hold at X itself, so round up; "less than X" rounds down.
const roundUp = (n: number) => String(Math.ceil(n * 100 - EPSILON) / 100)
// At exactly the break-even value the two cards tie, so only an exact
// threshold reads "more than".
const worthAbove = (n: number) =>
  Math.abs(n * 100 - Math.round(n * 100)) < EPSILON
    ? `more than ${num(n)}¢`
    : `${roundUp(n)}¢ or more`
const roundDown = (n: number) => String(Math.floor(n * 100 + EPSILON) / 100)

// What the ranking goes by: a card's return, less the IRS fee on a federal tax.
const kept = (e: Entry) => e.effectiveReturnPct - e.irsFee

const earning = (e: Entry): Earning => ({
  returnPct: kept(e),
  upside: e.upside - e.irsFee,
  rateReturnPct: e.rateReturnPct,
  capped: e.evaluation.best.cap !== null,
  network: e.card.network,
  site: e.through !== null,
  ...(e.cover === null ? {} : { cover: e.cover }),
})

// What rewards spendable only at another brand are worth there, as a
// percent: 0 for any other card.
const brandPct = (e: Entry) =>
  e.valuation.onlyAt === null
    ? 0
    : e.evaluation.best.rate * (e.valuation.brandCents ?? 0)

// Cards that earn the same here go by `byEarning`, except that rewards
// spendable only at another brand go by what they're worth there first, so
// "2% · TJX only" comes before "1% · Gap only".
function compareEarning(a: Entry, b: Entry): number {
  if (Math.abs(kept(a) - kept(b)) <= EPSILON) {
    const byBrand = brandPct(b) - brandPct(a)
    if (Math.abs(byBrand) > EPSILON) return byBrand
  }
  return byEarning(earning(a), earning(b))
}

const compareEntries = (a: Entry, b: Entry): number =>
  compareEarning(a, b) || a.card.id.localeCompare(b.card.id)

export type { Entry as RecommendationEntry }

export type RecommendOptions = {
  checkSettled?: boolean
  // Simulations and the cheat sheet rank by rates alone.
  credits?: boolean
  // Activation is checked through the purchase date or this day, whichever comes first.
  today?: string
  // Currencies valued at the person's own saved values: the point values
  // line marks them.
  savedValues?: readonly string[]
  // Cards the person holds outside this wallet (every-card rankings): a
  // card combines its points through them as it would in their wallet.
  poolWith?: readonly WalletCard[]
  // For a kind of travel (hotels, flights, travel), count each card's rate
  // through its own travel site where that earns more; for a named hotel,
  // airline or rental company, say what booking it there would earn. Only
  // answers to a question about booking travel ask for this: recording,
  // statements and Card for here never do, so they stay on the rate the
  // purchase itself earns. Never abroad.
  travelSites?: boolean
  // Where a rental is driven when that isn't where it's paid for: a trip's
  // car is booked from the U.S., but its coverage has to hold there.
  coverCountry?: string
  // Keeps the top card as `decision` beside `noneSpendable` when no card
  // earns anything, for callers that compare figures or name a card anyway.
  zeroPick?: boolean
}

// Neither earns nor costs anything. A card whose rewards are spendable only at
// its own stores still earns, and where a foreign fee applies, which card
// costs least still matters.
const earnsNothing = (e: Entry) =>
  e.evaluation.best.rate <= EPSILON &&
  e.fee <= EPSILON &&
  Math.abs(e.effectiveReturnPct) <= EPSILON

// How an answer counts travel sites: as the ranking (a kind of travel) or
// as an option beside it (a named hotel, airline or rental company).
function siteMode(
  catalog: Catalog,
  merchant: MerchantResolution,
  category: string,
  purchase: Purchase,
  options: RecommendOptions,
): { mode: 'count' | 'offer'; sites: SiteBooking[] } | null {
  if (options.travelSites !== true || isForeign(purchase)) return null
  const sites = siteBookings(catalog, category)
  if (sites.length === 0) return null
  if (merchant.source === 'category') return { mode: 'count', sites }
  // A travel site or agency itself, or another category than its own, is
  // answered as it is.
  if (
    category !== merchant.category ||
    category === 'travel' ||
    merchant.merchantId === null ||
    isTravelSite(catalog, merchant.merchantId) ||
    findMerchant(catalog, merchant.merchantId)?.kind !== undefined
  )
    return null
  return { mode: 'offer', sites }
}

// The kind of travel a reminder names: "hotels", or null for travel as a
// whole.
const kindPhrase = (catalog: Catalog, category: string) =>
  category === 'travel' ? null : categoryPhrase(catalog, category)

// One balance a wallet's credits here go into, which any card on its
// network spends (Uber Cash): the held cards' credits added up as one.
type Balance = { network: string; state: CreditState }

function balancesAt(
  catalog: Catalog,
  wallet: Wallet,
  merchant: MerchantResolution,
  date: string,
  country: string,
): Balance[] {
  const found = new Map<
    string,
    {
      network: string
      parts: { card: Card; held: WalletCard; state: CreditState }[]
    }
  >()
  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (!card) continue
    const state = creditAt(catalog, card, held, merchant, date, country)
    if (!state?.anyCard || !state.enrolled) continue
    const key = `${state.anyCard} ${state.called ?? state.credit.id}`
    const group = found.get(key) ?? { network: state.anyCard, parts: [] }
    group.parts.push({ card, held, state })
    found.set(key, group)
  }
  return [...found.values()].flatMap(({ network, parts }) => {
    const [first] = parts
    if (!first) return []
    const sum = (f: (s: CreditState) => number) =>
      roundCents(parts.reduce((t, p) => t + f(p.state), 0))
    const months = [
      ...new Set(
        parts.flatMap((p) => Object.keys(p.state.month_amounts ?? {})),
      ),
    ]
    const monthAmounts =
      months.length === 0
        ? undefined
        : Object.fromEntries(
            months.map((m) => [
              m,
              sum((s) => s.month_amounts?.[m] ?? s.amount),
            ]),
          )
    return [
      {
        network,
        state: {
          ...first.state,
          amount: sum((s) => s.amount),
          month_amounts: monthAmounts,
          periodAmount: sum((s) => s.periodAmount),
          confirmed: parts.some((p) => p.state.confirmed),
          used: sum((s) => s.used),
          left: sum((s) => s.left ?? 0),
          from: parts
            .filter((p) => (p.state.left ?? 0) > 0)
            .sort((a, b) => (b.state.left ?? 0) - (a.state.left ?? 0))
            .map((p) => ({
              cardId: p.card.id,
              label: p.held.checkout_label ?? shortCardName(p.card.name),
              left: p.state.left ?? 0,
            })),
        },
      },
    ]
  })
}

// Where an entry's rewards can be spent when only at one brand, said short
// ("Gap brands"), else null.
const onlyAtWhere = (catalog: Catalog, entry: Entry) =>
  entry.valuation.onlyAt === null
    ? null
    : (brandOnlyPlace(catalog, entry.valuation.currency) ??
      brandOnlyWhere(catalog, entry.valuation.onlyAt))

function rankEntries(
  catalog: Catalog,
  wallet: Wallet,
  purchase: Purchase,
  merchant: MerchantResolution,
  category: string,
  options: RecommendOptions = {},
): { entries: Entry[]; excluded: ExcludedCard[] } {
  const ctx = purchaseContext(catalog, wallet, merchant, category, purchase)
  const activationDate = activationAsOf(purchase.date, options.today)
  const entries: Entry[] = []
  const excluded: ExcludedCard[] = []
  const sites = siteMode(catalog, merchant, category, purchase, options)
  const siteContexts = (sites?.sites ?? []).flatMap((booking) => {
    const at = resolveMerchantById(
      catalog,
      booking.merchant.id,
      purchase.channel,
    )
    return at
      ? [
          {
            booking,
            ctx: purchaseContext(catalog, wallet, at, at.category, purchase),
          },
        ]
      : []
  })
  const balances =
    options.credits === false
      ? []
      : balancesAt(
          catalog,
          wallet,
          { ...merchant, category },
          purchase.date,
          purchase.country,
        )
  const covers = coverRanks(
    catalog,
    protectionCategory(catalog, { ...merchant, category }),
    options.coverCountry ?? purchase.country,
  )

  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (!card) continue
    if (!usableAt(card, merchant, purchase.country)) {
      // A store card elsewhere isn't worth mentioning; a network the merchant
      // doesn't take is.
      if (card.only_at || card.network === 'store' || !merchant.accepts)
        continue
      const takes = merchant.accepts
        .map((n) => NETWORK_NAMES[n] ?? n)
        .join(' or ')
      const where = channelWhere(merchant.channel)
      excluded.push({
        cardId: card.id,
        cardName: card.name,
        checkoutLabel: held.checkout_label ?? null,
        network: card.network,
        reason: `${merchant.resolvedName} takes only ${takes}${where}.`,
      })
      continue
    }
    const valuation = purchaseValuation(
      catalog,
      wallet,
      card,
      ctx.merchantIds,
      options.poolWith,
    )
    const direct = evaluateCard(card, held, ctx, activationDate)
    // The card's own travel site bookings, where one of its rules pays.
    const named = card.rules.flatMap((r) => r.match.merchants ?? [])
    let evaluation = direct
    let used = ctx
    let through: SiteBooking | null = null
    let option: { booking: SiteBooking; rate: number } | null = null
    for (const site of siteContexts) {
      if (!namedByRule(catalog, named, site.booking)) continue
      const there = evaluateCard(card, held, site.ctx, activationDate)
      const rule = there.best.rule
      if (
        !rule ||
        !namedByRule(catalog, rule.match.merchants ?? [], site.booking)
      )
        continue
      if (sites?.mode === 'count') {
        if (there.best.rate > evaluation.best.rate + EPSILON) {
          evaluation = there
          used = site.ctx
          through = site.booking
        }
      } else if (there.best.rate > (option?.rate ?? direct.best.rate) + EPSILON)
        option = { booking: site.booking, rate: there.best.rate }
    }
    // The issuer pays nothing on it, its credits and milestones included.
    const unpaid =
      ctx.terms?.nothing.has(card.id) === true && direct.best.rate <= EPSILON
    const own =
      options.credits === false || unpaid
        ? null
        : creditAt(
            catalog,
            card,
            held,
            { ...merchant, category },
            purchase.date,
            purchase.country,
          )
    // A credit of its own that counts here and isn't the balance stays the
    // card's; otherwise a card on the balance's network spends the balance.
    const balance = unpaid
      ? undefined
      : balances.find((b) => b.network === card.network)
    const credit =
      balance && !(own && counts(own) && !own.anyCard) ? balance.state : own
    const back = credit ? creditDollars(credit, purchase.amount) : null
    const charged =
      purchase.amount === null
        ? null
        : credit?.checkout
          ? roundCents(Math.max(0, purchase.amount - (back ?? 0)))
          : purchase.amount
    // The share of the purchase the card is charged, and its fee is on, and
    // the share it earns on.
    const share =
      purchase.amount && charged !== null ? charged / purchase.amount : 1
    const earningShare =
      purchase.amount && back !== null && credit?.earnsOnRest
        ? Math.max(0, purchase.amount - back) / purchase.amount
        : 1
    const fee = foreignFeeFor(catalog, card, purchase)
    const net = (rate: number, cents = valuation.centsPerUnit) =>
      rate * cents * earningShare - fee * share
    const milestones = unpaid
      ? []
      : milestonesReached(card, held, purchase.date, charged).filter((m) =>
          milestoneCounts(catalog, merchant, card.id, m.id),
        )
    const bonusPoints = milestonePoints(milestones)
    const perDollar =
      evaluation.best.rate +
      (bonusPoints > 0 && purchase.amount ? bonusPoints / purchase.amount : 0)
    const fresh =
      card.intro_rates.length > 0 && openedOn(held) === null
        ? evaluateCard(card, { ...held, opened: purchase.date }, used).best
        : null
    const ifNew =
      fresh && fresh.rate > evaluation.best.rate + EPSILON
        ? {
            rate: fresh.nominalRate,
            returnPct:
              (perDollar - evaluation.best.rate + fresh.rate) *
                valuation.centsPerUnit -
              fee,
            days: (fresh.intro[0]?.intro ?? card.intro_rates[0])?.days ?? 365,
          }
        : null
    const open = evaluation.needsActivation.filter(
      (r) =>
        (r.activate_from === undefined || r.activate_from <= activationDate) &&
        !activationClosed(r, activationDate),
    )
    const activated =
      open.length === 0
        ? null
        : evaluateCard(
            card,
            {
              ...held,
              activated: [
                ...held.activated,
                ...open.flatMap((r) => activationGroup(card, r.id)),
              ],
            },
            used,
          ).best
    const picked = unpickedUpgrade(card, held, used, evaluation.best.rate)
    const elsewhere = namedElsewhere(card, held, used, evaluation.best.rate)
    const paid = paymentUpgrade(card, held, used, evaluation.best.rate)
    const larger = amountUpgrade(card, held, used, evaluation.best.rate)
    const creditPct =
      back !== null && back > 0 && purchase.amount
        ? (back / purchase.amount) * 100
        : 0
    entries.push({
      card,
      held,
      valuation,
      poolsWith:
        valuation.pooledFrom === null
          ? []
          : [...wallet.cards, ...(options.poolWith ?? [])].filter((h) =>
              card.pools_into?.when_wallet_has.includes(h.id),
            ),
      evaluation,
      milestones,
      perDollar,
      fee,
      irsFee: irsFeePct(catalog, merchant, card, purchase.amount),
      credit,
      creditDollars: back,
      creditPct,
      ended:
        options.credits === false || unpaid
          ? null
          : endedCreditAt(
              catalog,
              card,
              held,
              { ...merchant, category },
              purchase.date,
              purchase.country,
            ),
      charged,
      earningShare,
      effectiveReturnPct:
        net(evaluation.best.rate) +
        (perDollar - evaluation.best.rate) * valuation.centsPerUnit +
        creditPct,
      rateReturnPct: evaluation.best.rate * valuation.centsPerUnit - fee,
      upside:
        net(
          evaluation.best.rate,
          valuation.range?.[1] ?? valuation.centsPerUnit,
        ) +
        (perDollar - evaluation.best.rate) *
          (valuation.range?.[1] ?? valuation.centsPerUnit) +
        creditPct,
      ifNew: ifNew && { ...ifNew, returnPct: ifNew.returnPct + creditPct },
      ifPaid: paid
        ? {
            payment: paid.payment,
            rate: paid.nominalRate,
            returnPct:
              (perDollar - evaluation.best.rate + paid.rate) *
                valuation.centsPerUnit -
              fee +
              creditPct,
          }
        : null,
      ifLarger: larger
        ? {
            amount: larger.amount,
            rate: larger.nominalRate,
            returnPct:
              (perDollar - evaluation.best.rate + larger.rate) *
                valuation.centsPerUnit -
              fee,
          }
        : null,
      ifActivated:
        activated && activated.rule && activated.rate > evaluation.best.rate
          ? {
              rule: activated.rule,
              returnPct:
                net(activated.rate) +
                (perDollar - evaluation.best.rate) * valuation.centsPerUnit +
                creditPct,
              rateReturnPct: activated.rate * valuation.centsPerUnit - fee,
            }
          : null,
      ifPicked: picked && {
        choice: picked.choice,
        option: picked.option,
        returnPct:
          net(picked.rate) +
          (perDollar - evaluation.best.rate) * valuation.centsPerUnit +
          creditPct,
        rateReturnPct: picked.rate * valuation.centsPerUnit - fee,
        categoryPct: picked.nominal * valuation.centsPerUnit,
      },
      starting: startingUpgrade(card, held, used, evaluation.best.rate),
      ifNamed: elsewhere && {
        ...elsewhere,
        returnPct: elsewhere.rate * valuation.centsPerUnit - fee,
      },
      through,
      reminder: through
        ? siteReminder(through.site, kindPhrase(catalog, category))
        : null,
      directPct: through
        ? direct.best.rate * valuation.centsPerUnit - fee
        : null,
      siteOption: option && {
        booking: option.booking,
        returnPct: option.rate * valuation.centsPerUnit - fee,
      },
      cover: covers.get(card.id) ?? null,
    })
  }

  entries.sort(compareEntries)
  creditsBeforeSpendBonuses(entries)
  return { entries, excluded }
}

// What the card earns here without a spend bonus the purchase reaches.
const withoutSpendBonus = (e: Entry) =>
  kept(e) - (e.perDollar - e.evaluation.best.rate) * e.valuation.centsPerUnit

// A spend bonus the purchase reaches comes with a later purchase too, but a
// credit's dollars end with its period: a card whose credit pays here moves
// above any card that leads it only on a spend bonus. A pass after the sort,
// not a comparator, so the order stays consistent.
function creditsBeforeSpendBonuses(entries: Entry[]) {
  for (let i = 1; i < entries.length; i++) {
    const e = entries[i]
    if (!e || e.creditPct <= 0) continue
    let j = i
    for (; j > 0; j--) {
      const above = entries[j - 1]
      if (
        !above ||
        above.milestones.length === 0 ||
        above.creditPct > 0 ||
        withoutSpendBonus(above) >= withoutSpendBonus(e) - EPSILON
      )
        break
      entries[j] = above
    }
    entries[j] = e
  }
}

// The card a credit-paying winner moved above for this, if any.
const passedOnSpendBonus = (entries: Entry[]) => {
  const [first, second] = entries
  return first && second && first.creditPct > 0 && second.milestones.length > 0
    ? compareEntries(first, second) > 0
      ? second
      : null
    : null
}

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/)

// What the notes of every card whose credit goes into this balance say
// alike ("Only on U.S. rides and orders paid with an Amex card; …"), said
// once with the balance; null when they share nothing.
function balanceCaveat(catalog: Catalog, c: CreditState): string | null {
  const notes = (catalog.perks?.checkout ?? []).flatMap((e) => {
    if (e.any_card !== c.anyCard || (e.name ?? null) !== c.called) return []
    const note = catalog.cards
      .find((x) => x.id === e.card)
      ?.credits.find((x) => x.id === e.credit)?.note
    return note === undefined ? [] : [sentencesOf(note)]
  })
  const [first, ...rest] = notes
  if (first === undefined || rest.length === 0) return null
  const shared = first.filter((s) => rest.every((r) => r.includes(s)))
  return shared.length === 0 ? null : shared.join(' ')
}

// A card's own note on a balance's credit, less what the balance says.
function ownNote(
  card: Card,
  creditId: string,
  caveat: string | null,
): string | undefined {
  const note = card.credits.find((c) => c.id === creditId)?.note
  if (note === undefined || caveat === null) return note
  const said = sentencesOf(caveat)
  const left = sentencesOf(note).filter((s) => !said.includes(s))
  return left.length === 0 ? undefined : left.join(' ')
}

// "Chase's 3x at restaurants doesn't count caterers." The pick a store is
// left out of, when the issuer says which, stands for the rule's picks.
function leftOutText(
  catalog: Catalog,
  card: Card,
  rule: Rule,
  merchant: MerchantResolution,
  online: { rate: string; domain: string } | null,
  compact: boolean,
): string {
  const store =
    merchant.merchantId !== null &&
    rule.named?.not_earning?.includes(merchant.merchantId) === true
  const pick = store
    ? rule.named?.picks?.[merchant.merchantId ?? '']
    : undefined
  const what =
    pick !== undefined && rule.match.choice !== undefined
      ? `on ${pickName(catalog, card, rule.match.choice, pick)}`
      : `${rulePreposition(catalog, [rule])} ${ruleWhat(catalog, rule, card)}`
  const bonus = `${bareRate(rule.rate, card.currency)} ${what}`
  return excludedRateText(
    compact ? bonus : `${possessive(issuerName(catalog, card))} ${bonus}`,
    store ? merchant.resolvedName : categoryPhrase(catalog, merchant.category),
    online,
  )
}

const issuerName = (catalog: Catalog, card: Card) =>
  catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer

function onlineRetailAlternative(
  catalog: Catalog,
  wallet: Wallet,
  entry: Entry,
  purchase: Purchase,
  merchant: MerchantResolution,
): { rate: string; domain: string } | null {
  if (
    purchase.payment != null ||
    merchant.channel === 'online' ||
    merchant.merchantId === null
  )
    return null
  const domain = findMerchant(catalog, merchant.merchantId)?.domains[0]
  if (domain === undefined) return null
  const online = resolveMerchantById(catalog, merchant.merchantId, 'online')
  if (online === null || !usableAt(entry.card, online, purchase.country))
    return null
  const at = byAmount(catalog, online, purchase.amount)
  const context = purchaseContext(catalog, wallet, at, at.category, purchase)
  const { best } = evaluateCard(entry.card, entry.held, context)
  return best.rule?.channel === 'online' &&
    best.rule.match.categories?.includes('online_retail') &&
    best.rate > entry.evaluation.best.rate + EPSILON
    ? { rate: bareRate(best.rate, entry.valuation.currency), domain }
    : null
}

// A bonus rule on this store's category that leaves the store out by name
// (Wells Fargo's 3x at restaurants and DoorDash): its note says why, in the
// issuer's words.
function excludedBy(
  catalog: Catalog,
  card: Card,
  merchant: MerchantResolution,
): Rule | null {
  const family = merchantFamily(catalog, merchant.merchantId)
  if (family.length === 0) return null
  return (
    card.rules.find(
      (r) =>
        r.rate > card.base_rate &&
        (r.match.categories ?? []).some((c) =>
          categoryMatches(c, merchant.category),
        ) &&
        (r.exclude?.merchants ?? []).some((m) => family.includes(m)),
    ) ?? null
  )
}

// Outside the U.S., the bonus rule that would pay on this purchase at home.
function usOnlyRule(
  catalog: Catalog,
  wallet: Wallet,
  entry: Entry,
  merchant: MerchantResolution,
  purchase: Purchase,
): Rule | null {
  if (!isForeign(purchase)) return null
  const home = purchaseContext(catalog, wallet, merchant, merchant.category, {
    ...purchase,
    country: 'US',
  })
  const { rule } = evaluateCard(entry.card, entry.held, home).best
  return rule?.geography === 'us_only' ? rule : null
}

// Whether a card's own reason says its rate for this kind of store leaves this
// one out.
const leavesStoreOut = (
  catalog: Catalog,
  entry: Entry,
  merchant: MerchantResolution,
  purchase: Purchase,
): boolean =>
  !entry.evaluation.best.rule &&
  excludedBy(catalog, entry.card, merchant) !== null &&
  leftOutBy(
    catalog,
    entry.card,
    merchant,
    purchase.date,
    purchase.channel ?? merchant.channel,
    entry.held,
  ) === null

// Why a card earns its everyday rate, or nothing, on a gift card: its own
// terms. `rule` is the rate it would have earned.
function leftOutByTerms(
  catalog: Catalog,
  wallet: Wallet,
  entry: Entry,
  merchant: MerchantResolution,
  purchase: Purchase,
): { nothing: boolean; rule: Rule | null } | null {
  const { best } = entry.evaluation
  const nothing = best.rate <= EPSILON
  if (!(merchant.giftCard ?? merchant.cashLike) || (best.rule && !nothing))
    return null
  const { terms, ...plain } = purchaseContext(
    catalog,
    wallet,
    merchant,
    merchant.category,
    purchase,
  )
  if (terms?.nothing.has(entry.card.id)) return { nothing, rule: null }
  const { rule } = evaluateCard(entry.card, entry.held, plain).best
  return rule && terms?.unpaid.has(termKey(entry.card.id, rule.id))
    ? { nothing, rule }
    : null
}

// What to know before trusting a pick for a gift card, or null when it's as
// sure as the store's: the bank's terms leave its rate open, or some card's
// terms changed the answer.
function giftCardDoubt(
  catalog: Catalog,
  wallet: Wallet,
  purchase: Purchase,
  merchant: MerchantResolution,
  options: RecommendOptions,
  winner: Entry,
  chosen: Entry,
): string | null {
  const { giftCard, ...plain } = merchant
  if (!giftCard) return null
  const { terms } = purchaseContext(
    catalog,
    wallet,
    merchant,
    merchant.category,
    purchase,
  )
  const { rule } = chosen.evaluation.best
  const open = terms?.open.get(termKey(chosen.card.id, rule?.id ?? null))
  if (open !== undefined) return open
  const alt = rankEntries(
    catalog,
    wallet,
    purchase,
    plain,
    plain.category,
    options,
  ).entries[0]
  return alt?.card.id === winner.card.id &&
    Math.abs(alt.effectiveReturnPct - winner.effectiveReturnPct) <= EPSILON
    ? null
    : (catalog.perks?.purchase_words?.gift_cards.note ?? null)
}

// A card whose terms don't say whether this kind of place gets its bonus,
// where the bonus would beat the pick, or would once a category is picked.
function unclearTermsDoubt(
  catalog: Catalog,
  wallet: Wallet,
  purchase: Purchase,
  merchant: MerchantResolution,
  options: RecommendOptions,
  chosen: Entry,
): string | null {
  const could = (catalog.purchaseTerms?.unclear ?? [])
    .filter((u) => u.categories.includes(merchant.category))
    .flatMap((u) =>
      rankEntries(catalog, wallet, purchase, merchant, u.as, options)
        .entries.filter((e) => e.card.id === u.card)
        .map((e) => ({
          card: displayName(e),
          returnPct: e.ifPicked?.returnPct ?? e.effectiveReturnPct,
          ratePct: e.ifPicked?.rateReturnPct ?? e.rateReturnPct,
          picked: e.ifPicked && pickedText(catalog, e.card, e.ifPicked),
        })),
    )
    .filter((e) => e.returnPct > chosen.effectiveReturnPct + EPSILON)
    .sort((a, b) => b.returnPct - a.returnPct)[0]
  return could
    ? unclearTermsText(
        could.card,
        categoryPhrase(catalog, merchant.category),
        could.ratePct,
        could.picked,
      )
    : null
}

function reasoningFor(
  catalog: Catalog,
  wallet: Wallet,
  entry: Entry,
  purchase: Purchase,
  merchant: MerchantResolution,
  leadsOnCredit: boolean,
  isPick: boolean,
  // The answer has a line for this card's credit at its travel site.
  creditSaid: boolean,
): string[] {
  const { amount } = purchase
  const { card, valuation, evaluation } = entry
  const { best } = evaluation
  const lines: string[] = []
  const currency = valuation.currency

  // The standard rate first; a first-year rate on top of it is its own line.
  // The intro's terms stay in search_cards, not in every answer.
  const [intro] = best.intro
  const standard = earnText(
    catalog,
    intro ? best.standardRate : best.nominalRate,
    currency,
  )
  const valued =
    valuation.onlyAt !== null
      ? `, spendable only at ${brandOnlyPlace(catalog, currency) ?? brandOnlyWhere(catalog, valuation.onlyAt)}`
      : currency === 'cash'
        ? ''
        : `, ${pct(best.rate * valuation.centsPerUnit)} back at ${num(valuation.centsPerUnit)}¢ a point`
  const leftOut = leftOutByTerms(catalog, wallet, entry, merchant, purchase)
  if (leftOut) {
    lines.push(
      leftOut.nothing || leftOut.rule === null
        ? earnsNothingText(
            merchant.cashLike?.what ?? 'Gift cards',
            !merchant.cashLike || merchant.cashLike.plural === true,
            issuerName(catalog, card),
          )
        : `${standard}, its everyday rate${valued}. ${issuerName(catalog, card)} doesn't count gift cards for its ${bareRate(leftOut.rule.rate, card.currency)} ${rulePreposition(catalog, [leftOut.rule])} ${ruleWhat(catalog, leftOut.rule, card)}.`,
    )
  } else if (best.rule) {
    const rule = best.rule
    const needed = rule.requires?.membership
    const membership =
      needed === undefined
        ? ''
        : effectiveMemberships(
              catalog,
              wallet.memberships,
              wallet.cards.map((c) => c.id),
            ).includes(needed)
          ? `, ${withYour(catalog, needed)}`
          : `, with ${membershipName(catalog, needed)}`
    const choice = card.choices.find((c) => c.id === rule.match.choice)
    const picks = choice === undefined ? [] : (best.picks ?? [])
    const ruleNote =
      rule.note === undefined
        ? ''
        : noteAtBooking(
            catalog,
            rule.note,
            entry.through?.site ??
              (merchant.merchantId === null
                ? null
                : travelSiteOf(catalog, merchant.merchantId)),
            entry.reminder !== null,
            creditSaid,
          )
    if (choice && picks.length > 0) {
      // The pick that pays here, with only its own fine print when the
      // choice has it, since the rule's note covers every option.
      const own = choice.notes
        ? [
            ...picks.flatMap((p) => choice.notes?.[p] ?? []),
            ...(best.cap
              ? [
                  `${capSentence(best.cap.cap, earnText(catalog, best.afterCap ?? best.cap.cap.then_rate, currency))}.`,
                ]
              : []),
          ]
        : ruleNote
          ? [ruleNote]
          : []
      lines.push(
        [
          `${standard} on ${listed(picks.map((p) => pickName(catalog, card, choice.id, p)))}, ${choice.automatic ? 'when it has the most spending' : `your ${picks.length > 1 ? 'picks' : 'pick'}`}${membership}${valued}.`,
          ...own,
        ].join(' '),
      )
    } else {
      const note = ruleNote ? ` ${ruleNote}` : ''
      lines.push(
        best.nominalRate === 0
          ? `Earns nothing ${rulePreposition(catalog, [rule])} ${ruleWhat(catalog, rule, card)}.${note}`
          : `${standard} on ${ruleWhat(catalog, rule, card)}${membership}${valued}.${note}`,
      )
    }
    if (entry.reminder !== null) lines.push(entry.reminder)
  } else {
    const atHome = usOnlyRule(catalog, wallet, entry, merchant, purchase)
    const out =
      atHome === null
        ? leftOutBy(
            catalog,
            card,
            merchant,
            purchase.date,
            purchase.channel ?? merchant.channel,
            entry.held,
          )
        : null
    const skips =
      atHome === null && out === null
        ? excludedBy(catalog, card, merchant)
        : null
    // Whether a bank counts a U.S. territory as the U.S. can be unsettled.
    const noBonus = entry.ifNamed
      ? `${bareRate(entry.ifNamed.rule.rate, card.currency)} only at companies ${issuerName(catalog, card)} names`
      : atHome === null || isUsTerritory(purchase.country)
        ? 'no bonus here'
        : `${bareRate(atHome.rate, card.currency)} U.S. only`
    const namedStore =
      merchant.merchantId !== null &&
      out?.named?.not_earning?.includes(merchant.merchantId) === true
    const online = namedStore
      ? onlineRetailAlternative(catalog, wallet, entry, purchase, merchant)
      : null
    const compact =
      online !== null || (namedStore && purchase.channel === 'in_store')
    const alternative = purchase.channel === 'in_store' ? null : online
    lines.push(
      out !== null
        ? `${standard}${compact ? '' : ', its everyday rate'}${valued}. ${leftOutText(catalog, card, out, merchant, alternative, compact)}`
        : skips
          ? `${standard}, its everyday rate${valued}: earnrate leaves ${merchant.resolvedName} out of ${possessive(issuerName(catalog, card))} ${bareRate(skips.rate, card.currency)} ${rulePreposition(catalog, [skips])} ${ruleWhat(catalog, skips, card)}.${skips.note ? ` ${skips.note}` : ''}`
          : `${standard}, its everyday rate (${noBonus})${valued}.`,
    )
  }
  if (intro)
    lines.push(
      introRateText(
        earnText(catalog, best.nominalRate, currency),
        standard,
        intro.intro.days,
        intro.until,
      ),
    )

  const cap = best.cap
  if (cap && amount !== null && amount > cap.remaining) {
    const over = amount - cap.remaining
    lines.push(
      `${money(cap.remaining)} earns ${earnText(catalog, best.nominalRate, currency)} before the cap, then ${money(over)} earns ${earnText(catalog, best.afterCap ?? cap.cap.then_rate, currency)}: ${num(best.rate)} per dollar overall.`,
    )
  }

  for (const hit of entry.milestones)
    lines.push(reachedText(card, hit, valuation.centsPerUnit))
  if (entry.credit) {
    const { left, credit, from } = entry.credit
    // A balance's note is about the card it comes from, so it's said only
    // on that card's row, less what every such card's note says, which the
    // answer's lead says once.
    const note =
      from === null || from === undefined
        ? [credit.note, entry.credit.depends].filter(Boolean).join(' ') ||
          undefined
        : from.some((f) => f.cardId === card.id)
          ? ownNote(card, credit.id, balanceCaveat(catalog, entry.credit))
          : undefined
    const pays =
      note !== undefined &&
      (left === null || left > 0) &&
      (entry.creditDollars === null || entry.creditDollars > 0)
    // The answer's lead says how a shared balance pays, so only the pick's
    // row repeats it.
    const said =
      from !== null && from !== undefined && !isPick && (left ?? 0) > 0
        ? ''
        : creditAnswerText(
            entry.credit,
            entry.creditDollars,
            leadsOnCredit,
            issuerName(catalog, card),
            entry.earningShare === 0,
          )
    // Once the row says to activate the membership a credit comes with, a
    // note's sentence saying it's needed or to activate it is left out.
    const setup = entry.credit.setup
    const shown =
      note === undefined || entry.credit.enrolled || !setup?.with
        ? note
        : sentencesOf(note)
            .filter(
              (t) =>
                !(
                  /\b(activate|needs?)\b/i.test(t) &&
                  t.includes(setup.with ?? '')
                ),
            )
            .join(' ')
    const line = [said, pays ? (shown ?? '') : '']
      .filter((t) => t !== '')
      .join(' ')
    if (line !== '') lines.push(line)
  }

  if (entry.ended !== null) lines.push(entry.ended)

  if (valuation.pooledFrom !== null) {
    const heldPartners = entry.poolsWith.map(
      (h) =>
        h.checkout_label ??
        shortCardName(catalog.cards.find((c) => c.id === h.id)?.name ?? h.id),
    )
    lines.push(
      `Its points combine with your ${listed(heldPartners.map(possessive))}.`,
    )
  }
  return lines
}

// "Your picks start Apr 5." With others already counting: "Your 5% picks".
function picksStartText(
  card: Card,
  { from, choice }: NonNullable<Entry['starting']>,
  today: string,
): string {
  const many = card.choices.find((c) => c.id === choice)?.pick !== 1
  const picks =
    choice === null ? 'picks' : pickCalled(choiceName(choice), many ? 2 : 1)
  return `Your ${picks} ${many ? 'start' : 'starts'} ${nearDate(from, today)}.`
}

// "nets 1%", or "costs 1%" once the fee outweighs what the card earns.
const netsWords = (n: number) =>
  costsBelowZero(n) ? returnWords(n) : `nets ${pct(n)}`

function warningsFor(
  catalog: Catalog,
  entry: Entry,
  purchase: Purchase,
  activationDate: string,
): string[] {
  const { card, valuation, evaluation } = entry
  const { best, nominal } = evaluation
  const warnings: string[] = []
  if (isForeign(purchase) && card.foreign_transaction_fee === null)
    warnings.push(
      `Its foreign transaction fee isn't on file, so earnrate assumes the usual ${pct(entry.fee)} and it ${netsWords(entry.rateReturnPct)}. Check the bank's terms before using it abroad.`,
    )
  else if (entry.fee > 0 && isUsTerritory(purchase.country))
    warnings.push(
      `Its ${pct(entry.fee)} foreign transaction fee may apply here. Counted, it ${netsWords(entry.rateReturnPct)}.`,
    )
  else if (entry.fee > 0)
    warnings.push(
      `Charges a ${pct(entry.fee)} foreign transaction fee here, so it ${netsWords(entry.rateReturnPct)}.`,
    )
  const capLabel = (e: typeof best) =>
    e.cap
      ? `${money(e.cap.cap.amount)} ${CAP_ADJECTIVES[e.cap.cap.period]} cap`
      : ''

  if (best.cap && best.rule) {
    const { remaining, cap, period } = best.cap
    if (period === null) {
      warnings.push(addAnniversaryText(`its ${capLabel(best)}`))
    } else if (purchase.amount !== null && purchase.amount > remaining) {
      warnings.push(
        `This purchase crosses the ${capLabel(best)} on ${ruleWhat(catalog, best.rule, card)}: only ${money(remaining)} is left ${periodPhrase(cap.period, period)}.`,
      )
    } else if (remaining < cap.amount * NEAR_CAP_SHARE) {
      warnings.push(
        `Only ${money(remaining)} left of the ${capLabel(best)} on ${ruleWhat(catalog, best.rule, card)} ${periodPhrase(cap.period, period)}.`,
      )
    }
  }
  if (
    nominal.rule &&
    nominal.cap &&
    nominal !== best &&
    nominal.cap.remaining === 0
  ) {
    warnings.push(
      `The ${capLabel(nominal)} on ${ruleWhat(catalog, nominal.rule, card)} is used up ${nominal.cap.period === null ? 'for this period' : periodPhrase(nominal.cap.cap.period, nominal.cap.period)}, so it earns ${earnText(catalog, nominal.afterCap ?? nominal.cap.cap.then_rate, valuation.currency)} until it resets.`,
    )
  }
  if (best.rule?.unverified !== undefined) {
    warnings.push(
      `This rate isn't confirmed against the bank's terms yet: ${best.rule.unverified}`,
    )
  }
  const checked = cardChecked(card, catalog).day
  const age = daysBetween(checked, purchase.date)
  if (age > STALE_AFTER_DAYS) {
    warnings.push(
      `Card data last verified ${shortDate(checked)} (${String(age)} days ago). Check the bank's terms before relying on it.`,
    )
  }
  if (entry.starting !== null)
    warnings.push(picksStartText(card, entry.starting, purchase.date))
  else if (
    evaluation.staleChoice !== null &&
    lateWaiting(card, entry.held, purchase.date) === null
  ) {
    warnings.push(
      `Your chosen categories are set for ${periodKeyWords(evaluation.staleChoice)}, not the current period, so chosen-category bonuses don't apply until you update them.`,
    )
  }
  const windows = introWindows(card, entry.held, purchase.date)
  for (const rule of evaluation.needsActivation) {
    const rate = earnText(
      catalog,
      withIntro(rule.rate, rule.id, windows),
      valuation.currency,
    )
    if (
      rule.activate_by !== undefined &&
      activationClosed(rule, activationDate)
    ) {
      warnings.push(
        `The bonus here (${rate}) needed activating by ${shortDate(rule.activate_by)}.`,
      )
      continue
    }
    const later =
      rule.activate_from !== undefined && rule.activate_from > activationDate
        ? rule.activate_from
        : undefined
    const fromDay = notBackdatedNote(
      catalog,
      card,
      withIntro(rule.rate, rule.id, windows),
    )
    const by = fromDay === null ? (rule.activate_by ?? null) : null
    const when = activateWhen(later ?? null, by)
    warnings.push(
      `Activate this bonus with ${issuerName(catalog, card)} (it's free)${fromDay !== null && when === '' ? ' now' : when} to earn ${rate} here${rule.valid_to === undefined ? '' : ` through ${shortDate(rule.valid_to)}`}${fromDay === null ? '' : `: ${fromDay}`}.`,
    )
  }
  for (const rule of evaluation.activateNext) {
    const rate = earnText(catalog, rule.rate, valuation.currency)
    warnings.push(
      `Activate its next bonus here with ${issuerName(catalog, card)} (it's free)${rule.activate_by === undefined ? '' : ` by ${shortDate(rule.activate_by)}`} to earn ${rate} from ${shortDate(rule.valid_from ?? '')}${rule.valid_to === undefined ? '' : ` through ${shortDate(rule.valid_to)}`}.`,
    )
  }
  return warnings
}

// `rate` is net of the foreign fee, which is on all the card is charged.
const earnedHere = (entry: Entry, rate = entry.rateReturnPct) => {
  const { charged, credit, creditDollars, fee } = entry
  if (charged === null) return null
  const unpaid = paidBackUnrewarded(credit) ? (creditDollars ?? 0) : 0
  return Math.round(charged * rate - unpaid * (rate + fee)) / 100
}

// A credit paid back later whose part earns nothing. One taken off at
// checkout was never charged.
const paidBackUnrewarded = (c: CreditState | null) =>
  c?.earnsOnRest === true && c.checkout !== true

// A spend milestone can move to a later purchase. Only ordinary earnings
// and credits are lost by putting this purchase on another card. `irsFee` is
// the card's on a federal tax.
function ordinaryDollars(
  card: Entry | RankedCard,
  irsFee: number,
  rate?: number,
) {
  const earned = 'earned' in card ? card.earned : earnedHere(card, rate)
  const credit =
    'creditDollars' in card ? card.creditDollars : card.credit?.dollars
  return earned === null
    ? null
    : roundCents(earned + (credit ?? 0) - ((card.charged ?? 0) * irsFee) / 100)
}

function bestOrdinary<T extends Entry | RankedCard>(
  cards: T[],
  irsFee: (card: T) => number,
) {
  let best = cards[0]
  let most = -Infinity
  for (const card of cards) {
    const earned = ordinaryDollars(card, irsFee(card))
    if (earned === null) break
    if (earned > most) {
      best = card
      most = earned
    }
  }
  return best
}

function toRanked(
  catalog: Catalog,
  wallet: Wallet,
  entry: Entry,
  purchase: Purchase,
  activationDate: string,
  merchant: MerchantResolution,
  leadsOnCredit: boolean,
  isPick: boolean,
  creditSaid: boolean,
): RankedCard {
  const { card, held, valuation, evaluation } = entry
  const leftOut = leftOutByTerms(catalog, wallet, entry, merchant, purchase)
  return {
    cardId: card.id,
    cardName: card.name,
    checkoutLabel: held.checkout_label ?? null,
    matchedRule: evaluation.best.rule?.id ?? null,
    rate: evaluation.best.rate,
    currency: valuation.currency,
    centsPerUnit: valuation.centsPerUnit,
    effectiveReturnPct: entry.rateReturnPct,
    foreignFee: entry.fee > 0 ? entry.fee : null,
    earned: earnedHere(entry),
    charged: entry.charged,
    milestoneBonus:
      entry.milestones.length === 0
        ? null
        : {
            points: milestonePoints(entry.milestones),
            dollars: roundCents(
              (milestonePoints(entry.milestones) *
                entry.valuation.centsPerUnit) /
                100,
            ),
          },
    credit: entry.credit && {
      id: entry.credit.credit.id,
      name: entry.credit.name,
      called: entry.credit.called ?? null,
      checkout: entry.credit.checkout === true,
      ...(paidBackUnrewarded(entry.credit) ? { earnsOnRest: true } : {}),
      from: entry.credit.from ?? null,
      amount: entry.credit.amount,
      month_amounts: entry.credit.month_amounts,
      periodAmount: entry.credit.periodAmount,
      period: entry.credit.period,
      enrolled: entry.credit.enrolled,
      left: entry.credit.left,
      until: entry.credit.until,
      dollars: entry.creditDollars,
      setup: entry.credit.setup ?? ENROLLED,
      ...(entry.credit.enrolled &&
      entry.credit.left === null &&
      creditOnlyAtSite(catalog, entry.credit.credit)
        ? { assumedUsed: true }
        : {}),
    },
    leadsOnCredit,
    capped: evaluation.best.cap !== null,
    reasoning: reasoningFor(
      catalog,
      wallet,
      entry,
      purchase,
      merchant,
      leadsOnCredit,
      isPick,
      creditSaid,
    ),
    warnings: warningsFor(catalog, entry, purchase, activationDate),
    ...(leftOut?.nothing && {
      nothingOn: lowerFirst(merchant.cashLike?.what ?? 'gift cards'),
    }),
    ...(valuation.onlyAt === null
      ? {}
      : {
          brandOnly: {
            where: brandOnlyWhere(catalog, valuation.onlyAt),
            place:
              brandOnlyPlace(catalog, valuation.currency) ??
              brandOnlyWhere(catalog, valuation.onlyAt),
            short: brandOnlyShort(
              evaluation.best.rate,
              valuation.brandCents ?? 0,
              brandOnlyBrand(catalog, valuation.currency) ??
                brandOnlyWhere(catalog, valuation.onlyAt),
            ),
          },
        }),
    ...(entry.through
      ? {
          through: siteBooking(entry.through),
          ...(entry.reminder === null ? {} : { reminder: entry.reminder }),
          ...(entry.directPct === null
            ? {}
            : { direct: { effectiveReturnPct: entry.directPct } }),
        }
      : {}),
    ...(entry.siteOption
      ? {
          siteOption: {
            ...siteBooking(entry.siteOption.booking),
            effectiveReturnPct: entry.siteOption.returnPct,
          },
        }
      : {}),
  }
}

const siteBooking = (b: SiteBooking) => ({
  merchantId: b.merchant.id,
  site: b.site.site,
  prepaid: b.site.prepaid === true,
})

function tieNote(
  entries: Entry[],
  // Why the winner's protection settles a tie with these cards, when what's
  // on file says so.
  covered: (tiedIds: string[]) => string | null,
): string | null {
  const [winner, ...rest] = entries
  // Brand-only rewards away from their brand count nothing: "also earns 0%"
  // would say nothing the rows don't.
  if (!winner || winner.valuation.onlyAt !== null) return null
  const tied = rest.filter(
    (e) =>
      Math.abs(kept(e) - kept(winner)) <= EPSILON &&
      Math.abs(e.irsFee - winner.irsFee) <= EPSILON,
  )
  const first = tied[0]
  if (!first) return null
  const names = listed(tied.map(displayName))
  const costs = costsBelowZero(winner.rateReturnPct)
  const verb = `${costs ? 'cost' : 'earn'}${tied.length === 1 ? 's' : ''}`
  const why =
    winner.through === null && tied.every((e) => e.through !== null)
      ? 'because it needs no travel site'
      : winner.cover !== null &&
          tied.every((e) => e.cover === null || e.cover > (winner.cover ?? 0))
        ? covered(tied.map((e) => e.card.id))
        : winner.upside - first.upside > EPSILON
          ? 'because its points can be worth more'
          : winner.evaluation.best.cap === null &&
              tied.some((e) => e.evaluation.best.cap !== null)
            ? 'because its rate has no cap'
            : !takenFewerPlaces(winner.card.network) &&
                tied.every((e) => takenFewerPlaces(e.card.network))
              ? widerTakenText(
                  winner.card.network,
                  tied.map((e) => e.card.network),
                )
              : null
  const same = `${names} also ${verb} ${pct(Math.abs(winner.rateReturnPct))} here.`
  // A tie settled only by the fixed order has no reason worth saying
  // (Collin's call, 2026-12-04).
  return why === null
    ? same
    : `${same} ${displayName(winner)} wins the tie ${why}.`
}

// "Chase Ultimate Rewards points", but not "IHG One Rewards points points".
const pointsName = (label: string) =>
  /\b(points|miles)$/i.test(label) ? label : `${label} points`

function brandValueComparison(
  catalog: Catalog,
  fixed: PurchaseValuation,
  text: string,
): string | null {
  if (fixed.onlyAt !== null || brandOnlyAt(catalog, fixed.currency) === null)
    return null
  const unit = pointsName(currencyName(catalog, fixed.currency)).slice(0, -1)
  return `At ${num(fixed.centsPerUnit)}¢ per ${unit}, ${text}.`
}

// What a dollar of the purchase earns and costs once its credit has paid.
const pointsPerDollar = (e: Entry) =>
  e.perDollar - e.evaluation.best.rate * (1 - e.earningShare)
const feeOn = (e: Entry) =>
  e.credit?.checkout ? e.fee * e.earningShare : e.fee

// Finds the closest point inside a currency's value range where the winner
// stops winning, varying one currency at a time. Returns are linear in the
// cents-per-point value, so each pair of cards flips at most once.
function sensitivity(catalog: Catalog, entries: Entry[]): string | null {
  const [winner, ...rest] = entries
  if (!winner) return null
  let closest: { shift: number; text: string } | null = null

  const consider = (shift: number, text: string) => {
    if (!closest || shift < closest.shift) closest = { shift, text }
  }

  for (const other of rest) {
    const w = winner.valuation
    const o = other.valuation
    if (w.currency === o.currency) continue
    const wRate = pointsPerDollar(winner)
    const oRate = pointsPerDollar(other)

    // Net return is rate × value − fees + credit, so each flip point adds the
    // fees back and takes the credit off.
    if (w.range && wRate > 0) {
      const threshold =
        (kept(other) + feeOn(winner) + winner.irsFee - winner.creditPct) / wRate
      if (threshold < w.centsPerUnit && threshold >= w.range[0]) {
        const worth = `${pointsName(currencyName(catalog, w.currency))} are worth less than ${roundDown(threshold)}¢`
        consider(
          (w.centsPerUnit - threshold) / w.centsPerUnit,
          brandValueComparison(
            catalog,
            o,
            `${displayName(other)} wins if ${worth}`,
          ) ??
            `If ${worth} to you, ${displayName(other)} earns more here. This answer counts them at ${num(w.centsPerUnit)}¢.`,
        )
      }
    }
    if (o.range && oRate > 0) {
      const threshold =
        (kept(winner) + feeOn(other) + other.irsFee - other.creditPct) / oRate
      if (threshold > o.centsPerUnit && threshold <= o.range[1]) {
        const worth = `${pointsName(currencyName(catalog, o.currency))} are worth ${worthAbove(threshold)}`
        consider(
          (threshold - o.centsPerUnit) / o.centsPerUnit,
          brandValueComparison(
            catalog,
            w,
            `${displayName(other)} wins if ${worth}`,
          ) ??
            `If ${worth} to you, ${displayName(other)} earns more here. This answer counts them at ${num(o.centsPerUnit)}¢.`,
        )
      }
    }
  }
  return (closest as { text: string } | null)?.text ?? null
}

// A line that offers a card as better says only what earns something here:
// never a card that costs, or nets nothing, after a foreign fee.
const earnsSomething = (n: number) => !costsBelowZero(n) && pct(n) !== '0%'

// The other card whose bonus here, open for activation, would earn
// more than the pick once activated: the most first.
function activateFirstLine(
  entries: Entry[],
  pick: Entry,
  today: string,
): NonNullable<Recommendation['activateFirst']> | null {
  const best = entries
    .filter(
      (e) =>
        e !== pick &&
        e.ifActivated !== null &&
        earnsSomething(e.ifActivated.rateReturnPct) &&
        e.ifActivated.returnPct - e.irsFee > kept(pick) + EPSILON,
    )
    .sort(
      (a, b) =>
        (b.ifActivated?.returnPct ?? 0) - (a.ifActivated?.returnPct ?? 0),
    )[0]
  const upgrade = best?.ifActivated
  if (!best || !upgrade) return null
  const by = upgrade.rule.activate_by
  const when = by === undefined ? '' : ` by ${nearDate(by, today)}`
  return {
    cardId: best.card.id,
    ruleId: upgrade.rule.id,
    text: `Activate ${possessive(firstLineName(best))} bonus${when} to earn ${returnWords(upgrade.rateReturnPct)} here.`,
  }
}

// "Live entertainment is your 5% category". "is" reads for a list name too:
// "TV, internet & streaming is one of your 5% picks".
function pickedText(
  catalog: Catalog,
  card: Card,
  {
    choice,
    option,
    categoryPct,
  }: Pick<NonNullable<Entry['ifPicked']>, 'choice' | 'option' | 'categoryPct'>,
): string {
  // A category the bank assigns (Custom Cash's top one) isn't a pick.
  const kind = choice.automatic ? 'category' : 'pick'
  const as =
    choice.pick === 1
      ? `your ${returnWords(categoryPct)} ${kind}`
      : `one of your ${returnWords(categoryPct)} ${kind === 'pick' ? 'picks' : 'categories'}`
  return `${pickName(catalog, card, choice.id, option)} is ${as}`
}

// The card whose category choice, with nothing picked, would earn more than
// the pick here once the option that covers it is picked: the pick too.
function pickFirstLine(
  catalog: Catalog,
  entries: Entry[],
  pick: Entry,
): NonNullable<Recommendation['pickFirst']> | null {
  const best = entries
    .filter(
      (e) =>
        e.ifPicked !== null &&
        earnsSomething(e.ifPicked.rateReturnPct) &&
        e.ifPicked.returnPct - e.irsFee > kept(pick) + EPSILON,
    )
    .sort(
      (a, b) => (b.ifPicked?.returnPct ?? 0) - (a.ifPicked?.returnPct ?? 0),
    )[0]
  const upgrade = best?.ifPicked
  if (!best || !upgrade) return null
  const { choice, option } = upgrade
  return {
    cardId: best.card.id,
    choiceId: choice.id,
    option,
    text: `${firstLineName(best)} ${earnsWords(upgrade.rateReturnPct)} here if ${pickedText(catalog, best.card, upgrade)}.`,
  }
}

// Ways of paying that would put a card at the top, or raise the winner.
function ifPaying(
  catalog: Catalog,
  entries: Entry[],
): (Recommendation['ifPaying'][number] & { standard: string })[] {
  const winner = entries[0]
  if (!winner) return []
  return entries.flatMap((e) => {
    if (
      !e.ifPaid ||
      (e !== winner && e.ifPaid.returnPct - e.irsFee <= kept(winner) + EPSILON)
    )
      return []
    const currency = e.valuation.currency
    return [
      {
        cardId: e.card.id,
        cardName: e.held.checkout_label ?? e.card.name,
        payment: e.ifPaid.payment,
        earn: earnText(catalog, e.ifPaid.rate, currency),
        standard: earnText(catalog, e.evaluation.best.nominalRate, currency),
      },
    ]
  })
}

function assumptionsFor(
  catalog: Catalog,
  merchant: MerchantResolution,
  purchase: Purchase,
  entries: Entry[],
  valuations: Wallet['valuations'],
  savedValues: readonly string[] = [],
  pickup = false,
): string[] {
  const assumptions: string[] = []
  if (merchant.source === 'none') {
    // The unknown-store warning already says it.
  } else if (merchant.source === 'category') {
    assumptions.push(purchaseScope(catalog, merchant))
    const like = likeAssumption(merchant)
    if (like !== null) assumptions.push(like)
  } else if (
    merchant.category === 'other' &&
    merchant.cashLike &&
    entries.every((e) => e.evaluation.best.rate <= EPSILON)
  ) {
    // Nothing earns on this, and the answer already says so.
  } else if (merchant.category === 'other') {
    // A card whose rule names this store by name (Audible on Amex's
    // streaming list) earns its bonus there anyway.
    const naming = entries.flatMap((e) => {
      const rule = e.evaluation.best.rule
      return rule &&
        merchantFamily(catalog, merchant.merchantId).some((id) =>
          (rule.match.merchants ?? []).includes(id),
        )
        ? [`${displayName(e)} (${ruleWhat(catalog, rule, e.card)})`]
        : []
    })
    assumptions.push(
      naming.length === 0
        ? `Assumes ${merchant.resolvedName} falls outside the usual bonus categories.`
        : `Assumes ${merchant.resolvedName} falls outside the usual bonus categories, except on cards that name it: ${listed(naming)}.`,
    )
  } else {
    assumptions.push(
      codesAs(
        catalog,
        merchant,
        namedBy(
          catalog,
          merchant,
          entries.map((e) => ({
            card: e.card,
            rule: e.evaluation.best.rule,
            name: displayName(e),
          })),
        ),
        entries.some((e) => leavesStoreOut(catalog, e, merchant, purchase)),
      ),
    )
  }
  if (merchant.inference) {
    assumptions.push(`Claude's reasoning: ${merchant.inference.rationale}`)
  }
  if (
    purchase.channel === null &&
    merchant.channel === 'in_store' &&
    merchant.merchantId !== null
  ) {
    assumptions.push(
      usesUsAcceptance(purchase.country)
        ? `Assumes an in-store purchase. ${merchant.resolvedName} takes cards differently online.`
        : 'Assumes an in-store purchase.',
    )
  } else if (pickup) {
    assumptions.push(PICKUP_ASSUMPTION)
  }
  const online = onlineAssumption(catalog, merchant, purchase.channel)
  if (online !== null) {
    assumptions.push(online)
  } else if (merchant.channel === null && purchase.payment === 'paypal') {
    assumptions.push(PAYPAL_ONLINE_ASSUMPTION)
  }
  if (
    online === null &&
    purchase.channel === null &&
    merchant.channel === 'online'
  ) {
    assumptions.push(
      'Assumes an online purchase, since you gave a web address.',
    )
  }
  const values = pointValuesText(
    catalog,
    entries.map((e) => e.valuation),
    savedValues,
  )
  if (values !== null) assumptions.push(values)
  assumptions.push(
    ...unpooledNotes(
      catalog,
      valuations,
      entries.map((e) => ({
        cardId: e.card.id,
        currency: e.valuation.currency,
      })),
    ),
  )
  const place = placeAssumption(merchant, isForeign(purchase))
  if (place !== null) assumptions.push(place)
  assumptions.push(...bookedThroughAssumptions(catalog, merchant))
  if (isForeign(purchase))
    assumptions.push(foreignFeeAssumption(purchase.country))
  if (entries.some((e) => e.through !== null))
    assumptions.push(TRAVEL_SITES_ASSUMPTION)
  if (purchase.payment) assumptions.push(paidText(purchase.payment))
  const winner = entries[0]
  for (const p of ifPaying(catalog, entries))
    assumptions.push(
      paymentUnknownText(
        p.cardName,
        p.payment,
        p.earn,
        p.standard,
        p.payment === 'paypal' && merchant.cashLike?.kind === 'sending-money',
      ),
    )
  for (const e of entries) {
    if (!e.ifLarger || !winner) continue
    if (
      e !== winner &&
      e.ifLarger.returnPct - e.irsFee <= kept(winner) + EPSILON
    )
      continue
    const currency = e.valuation.currency
    assumptions.push(
      amountUnknownText(
        displayName(e),
        e.ifLarger.amount,
        earnText(catalog, e.ifLarger.rate, currency),
        earnText(catalog, e.evaluation.best.nominalRate, currency),
      ),
    )
  }
  for (const e of entries) {
    if (!e.ifNew || !winner) continue
    if (e !== winner && e.ifNew.returnPct - e.irsFee <= kept(winner) + EPSILON)
      continue
    const currency = e.valuation.currency
    assumptions.push(
      introUnknownText(
        displayName(e),
        earnText(catalog, e.ifNew.rate, currency),
        earnText(catalog, e.evaluation.best.nominalRate, currency),
        e.ifNew.days,
      ),
    )
  }
  for (const e of entries)
    for (const hit of e.milestones)
      assumptions.push(
        `Counts the ${money(hit.before)} tracked on ${displayName(e)} in ${hit.period} toward its ${wholeDollars(hit.spend)} spend bonus; spending earnrate wasn't told about isn't counted.`,
      )
  const code = merchantCodeText(catalog, merchant)
  if (code !== null) assumptions.push(code)
  return assumptions
}

// With no amount, nobody counts a credit's dollars, so a held card whose
// credit here is ready leads on it: the most left first. A credit that needs
// a minimum purchase can't be counted on without the amount.
function creditLeads(
  entries: Entry[],
  purchase: Purchase,
  options: RecommendOptions,
): Entry[] {
  if (purchase.amount !== null || options.credits === false) return []
  // A balance every card on a network spends leads once, on the network's
  // best earner here: the first of them by rate.
  const balances = new Set<CreditState>()
  return entries
    .filter((e) => {
      if (
        e.credit === null ||
        !counts(e.credit) ||
        e.credit.credit.min_amount !== undefined
      )
        return false
      if (!e.credit.from) return true
      if (balances.has(e.credit)) return false
      balances.add(e.credit)
      return true
    })
    .sort((a, b) => (b.credit?.left ?? 0) - (a.credit?.left ?? 0))
}

// A credit here that would pay on this purchase once enrolled.
function paysIfEnrolled(e: Entry, amount: number | null): boolean {
  const c = e.credit
  if (!c || c.enrolled || c.left === null || c.left <= 0) return false
  if (amount === null) return true
  return amount > 0 && amount >= (c.credit.min_amount ?? 0)
}

// An unranked category's answer (rent): its note, and no cards at all.
export const noteOnly = (r: {
  categoryNote: string | null
  ranked: unknown[]
  excluded: unknown[]
}): boolean =>
  r.categoryNote !== null && r.ranked.length === 0 && r.excluded.length === 0

// Where an unranked category's note is the whole answer, only how a named
// store codes is left to assume.
export function noteOnlyAssumptions(
  catalog: Catalog,
  merchant: MerchantResolution,
): string[] {
  if (merchant.source === 'category' || merchant.source === 'none') return []
  const code = merchantCodeText(catalog, merchant)
  return [codesAs(catalog, merchant), ...(code === null ? [] : [code])]
}

export function recommend(
  catalog: Catalog,
  wallet: Wallet,
  asked: Purchase,
  given: MerchantResolution | undefined,
  options: RecommendOptions & { checkSettled: true },
): AssessedRecommendation
export function recommend(
  catalog: Catalog,
  wallet: Wallet,
  asked: Purchase,
  given?: MerchantResolution,
  options?: RecommendOptions,
): Recommendation
export function recommend(
  catalog: Catalog,
  saved: Wallet,
  asked: Purchase,
  given: MerchantResolution = (asked.payment === 'paypal'
    ? resolvePlace
    : resolveMerchant)(catalog, asked.merchant, asked.channel),
  asOptions: RecommendOptions = {},
): Recommendation {
  const wallet = walletOn(catalog, saved, asked.date)
  // A gift card isn't booked on a travel site.
  const options = given.giftCard
    ? { ...asOptions, travelSites: false }
    : asOptions
  const checkout = checkoutChannel(catalog, asked, given)
  const assumedKind =
    options.travelSites === true
      ? assumedBooking(catalog, checkout.merchant)
      : null
  const resolved = byAmount(
    catalog,
    assumedKind?.booking ?? checkout.merchant,
    asked.amount,
  )
  const purchase = taxPaidAtHome(
    placedPurchase({ ...asked, channel: checkout.channel }, resolved),
    resolved.category,
  )
  const { merchant, unchecked } = acceptanceIn(resolved, purchase.country)
  if (categoryUnranked(catalog, merchant.category))
    return {
      ...(options.checkSettled && { settled: false, conditions: [] }),
      decision: null,
      merchant,
      categoryNote: categoryNote(catalog, merchant.category),
      taxNet: null,
      ranked: [],
      excluded: [],
      assumptions: noteOnlyAssumptions(catalog, merchant),
      warnings: [],
      notes: [],
      sensitivity: null,
      bonus: null,
      creditLead: null,
      balance: null,
      ifEnrolled: [],
      perks: [],
      protections: [],
      ifPaying: [],
    }
  const { entries, excluded } = rankEntries(
    catalog,
    wallet,
    purchase,
    merchant,
    merchant.category,
    options,
  )
  const scenarios: Alternative[] | undefined = options.checkSettled
    ? []
    : undefined
  const winner = entries[0]
  const leads = creditLeads(entries, purchase, options)
  const leader = leads[0]
  const first = leader ?? winner
  const enrollable = entries.filter(
    (e) =>
      e !== first && !leads.includes(e) && paysIfEnrolled(e, purchase.amount),
  )
  const head = leads.length > 0 ? leads : first ? [first] : []
  const order = [
    ...head,
    ...enrollable,
    ...entries.filter((e) => !head.includes(e) && !enrollable.includes(e)),
  ]
  const warnings: string[] = []
  const notes: string[] = []
  if (unchecked) notes.push(ACCEPTANCE_UNCHECKED)
  const charging = entries.filter(
    (e) => e.fee > 0 && e.card.foreign_transaction_fee !== null,
  )
  const assumed = entries.filter(
    (e) => e.fee > 0 && e.card.foreign_transaction_fee === null,
  )
  const chargingText = (cards: Entry[]) =>
    `${foreignFeesText(
      cards.map((e) => ({ name: displayName(e), fee: e.fee })),
      isUsTerritory(purchase.country),
    )}, already subtracted in the ranking.`
  const chargingAt =
    charging.length > 0 && entries.length > 1
      ? notes.push(chargingText(charging)) - 1
      : -1
  if (assumed.length > 0 && entries.length > 1)
    notes.push(
      `${listed(assumed.map(displayName))} ${assumed.length === 1 ? 'has' : 'have'} no foreign transaction fee on file, so the usual ${pct(ASSUMED_FOREIGN_FEE)} is subtracted.`,
    )

  if (merchant.source === 'none') {
    warnings.push(unknownStoreWarning(merchant.input))
  }
  if (merchant.source === 'caller') {
    warnings.push(
      callerCategoryWarning(
        merchant.input,
        categoryAs(catalog, merchant.category),
      ),
    )
  }
  if (merchant.inference) {
    const saved = merchant.inference.cached
      ? `, saved ${merchant.inference.classifiedOn}`
      : ''
    warnings.push(
      `"${merchant.input}" isn't in earnrate's store list, so its category is Claude's guess (${merchant.inference.model}${saved}). Check how it codes on your statement.`,
    )
  }
  const billerFee = unknownFeeText(catalog, merchant)
  if (billerFee !== null) warnings.push(billerFee)
  const cashNote = cashLikeNote(catalog, merchant)
  if (cashNote !== null) warnings.push(cashNote)

  if (merchant.ambiguity) {
    const alternatives = merchant.ambiguity.mayCodeAs.map((c) =>
      categoryAs(catalog, c),
    )
    const ifCounts: string[] = []
    for (const category of merchant.ambiguity.mayCodeAs) {
      const alts = rankEntries(
        catalog,
        wallet,
        purchase,
        merchant,
        category,
        options,
      ).entries
      const alt = alts[0]
      if (!alt || !winner) continue
      const as = `If it counts ${categoryAs(catalog, category)}`
      if (alt.card.id !== winner.card.id) {
        ifCounts.push(
          `${as}, ${displayName(alt)} wins${figureAside(alt.rateReturnPct, onlyAtWhere(catalog, alt))}.`,
        )
        continue
      }
      // The same pick at the same rate changes nothing, whoever ties it.
      if (
        Math.abs(alt.effectiveReturnPct - winner.effectiveReturnPct) <= EPSILON
      )
        continue
      // The same pick there may share the top with another card.
      const twin = alts.find(
        (e) =>
          e.card.id !== winner.card.id &&
          alt.effectiveReturnPct - e.effectiveReturnPct <= EPSILON,
      )
      ifCounts.push(
        `${as}, ${displayName(alt)} ${earnsWords(alt.rateReturnPct)}${twin ? `, and so does ${displayName(twin)}` : ''}.`,
      )
    }
    // A card worth nothing here isn't a pick to call the same.
    const picked =
      winner &&
      !entries.every(earnsNothing) &&
      !(
        winner.valuation.onlyAt !== null && winner.effectiveReturnPct <= EPSILON
      )
    warnings.push(
      picked && ifCounts.length === 0
        ? `${merchant.resolvedName} may count ${alternatives.join(' or ')} instead, and the pick is the same either way.`
        : `${merchant.resolvedName} may count ${alternatives.join(' or ')} instead: ${merchant.ambiguity.note}`,
      ...ifCounts,
    )
  }

  if (!winner) {
    warnings.push(noCardText(merchant.resolvedName))
    // Only where the merchant's data says what its website takes: without
    // that, every network is assumed, and a gas pump has no website.
    const record =
      merchant.merchantId === null
        ? undefined
        : findMerchant(catalog, merchant.merchantId)
    const online =
      merchant.channel === 'in_store' &&
      merchant.merchantId !== null &&
      usesUsAcceptance(purchase.country) &&
      record?.online?.accepts !== undefined
        ? resolveMerchantById(catalog, merchant.merchantId, 'online')
        : null
    const alt = online
      ? rankEntries(
          catalog,
          wallet,
          { ...purchase, channel: 'online' },
          online,
          online.category,
          options,
        ).entries[0]
      : undefined
    if (alt)
      warnings.push(
        `Ordering online instead? ${displayName(alt)} works there${figureAside(alt.rateReturnPct, onlyAtWhere(catalog, alt))}.`,
      )
  }
  // Filled in once the pick is known, which a welcome bonus or a credit can
  // move off the top earner.
  const notEverywhereAt = warnings.length

  const heldIds = wallet.cards.map((c) => c.id)
  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    const gap = card ? heldRotationGap(card, purchase.date, heldIds) : null
    if (card && gap !== null) {
      const name = held.checkout_label ?? card.name
      warnings.push(
        `${possessive(name)} rotating categories for ${periodKeyWords(gap)} aren't in earnrate's data yet, so it's ranked without them. If this purchase is in that period's categories, ${name} may earn more. An earnrate update adds them once ${issuerName(catalog, card)} announces them.`,
      )
    }
  }

  const bookedAs: NonNullable<Recommendation['bookedAs']> = []
  for (const id of merchant.bookedVia) {
    const via = resolveMerchantById(catalog, id, purchase.channel)
    if (!via || !winner) continue
    const alt = rankEntries(
      catalog,
      wallet,
      purchase,
      via,
      via.category,
      options,
    ).entries[0]
    scenarios?.push({ merchant: via, assumed: false })
    if (alt && alt.effectiveReturnPct > winner.effectiveReturnPct + EPSILON) {
      notes.push(
        bookedAsText(
          travelSiteOf(catalog, id),
          via.resolvedName,
          displayName(alt),
          alt.rateReturnPct,
        ),
      )
      bookedAs.push({
        merchantId: id,
        name: via.resolvedName,
        cardId: alt.card.id,
        effectiveReturnPct: alt.rateReturnPct,
      })
    }
  }
  // A bare site answered as one kind of its bookings: each other kind (and
  // anything else there) where another card earns more than the pick, or
  // where the best card earns another rate than the headline's.
  const otherBest: Parameters<typeof otherBookingLines>[0] = []
  for (const other of assumedKind?.others ?? []) {
    if (!winner) break
    const there = rankEntries(
      catalog,
      wallet,
      purchase,
      other.merchant,
      other.merchant.category,
      options,
    ).entries
    const best = there[0]
    scenarios?.push({ merchant: other.merchant, assumed: true })
    const picked = there.find((e) => e.card.id === winner.card.id)
    const beats =
      best !== undefined &&
      best.effectiveReturnPct > (picked?.effectiveReturnPct ?? 0) + EPSILON
    const lead = beats || !picked ? best : picked
    if (
      lead &&
      (beats || Math.abs(lead.rateReturnPct - winner.rateReturnPct) > EPSILON)
    )
      otherBest.push({
        other,
        card: displayName(lead),
        cardId: lead.card.id,
        rule: lead.evaluation.best.rule,
        pct: lead.rateReturnPct,
      })
    if (best && beats) {
      bookedAs.push({
        merchantId: other.merchant.merchantId ?? '',
        name: other.merchant.resolvedName,
        cardId: best.card.id,
        effectiveReturnPct: best.rateReturnPct,
      })
    }
  }
  notes.push(...otherBookingLines(otherBest))
  const sites = siteMode(
    catalog,
    merchant,
    merchant.category,
    purchase,
    options,
  )
  // A brand ranked booked direct: the one site booking that would earn more.
  const instead = entries
    .filter((e) => e.siteOption !== null)
    .sort(
      (a, b) =>
        (b.siteOption?.returnPct ?? 0) - (a.siteOption?.returnPct ?? 0) ||
        compareEntries(a, b),
    )[0]
  if (
    sites?.mode === 'offer' &&
    winner &&
    instead?.siteOption &&
    instead.siteOption.returnPct > winner.effectiveReturnPct + EPSILON
  )
    notes.push(
      siteInsteadText(
        instead.siteOption.booking.site.site,
        instead.siteOption.booking.site.prepaid === true,
        displayName(instead),
        instead.siteOption.returnPct,
      ),
    )

  // Abroad, a card with a foreign transaction fee takes the pick for its
  // welcome bonus only where it earns the most anyway or the best card
  // charges a fee too (the fee can't be avoided); otherwise the answer says
  // why it wasn't picked (`welcomeFeeAbroadText`).
  const feeFreeBest = first !== undefined && first.fee <= 0
  const feeHeld = (e: Entry) =>
    feeFreeBest && e.fee > 0 && e !== first && e !== winner
  // Nor does a bonus that wouldn't count this purchase.
  const counted = entries.filter((e) =>
    bonusMerchantQualifies(catalog, e.card.id, merchant),
  )
  const regular = bestOrdinary(entries, (e) => e.irsFee)
  const bestDollars = regular ? ordinaryDollars(regular, regular.irsFee) : null
  const bonusCost = (entry: Entry, rate?: number) => {
    const earned = ordinaryDollars(entry, entry.irsFee, rate)
    return bestDollars === null || earned === null
      ? null
      : roundCents(bestDollars - earned)
  }
  // What a business card's IRS fee, or a personal one's beside it, costs on
  // the rest of its bonus's spending. With an amount, bonusCost has it.
  const feeGapCost = (entry: Entry, remaining: number) =>
    purchase.amount === null &&
    regular &&
    Math.abs(entry.irsFee - regular.irsFee) > EPSILON
      ? roundCents((remaining * (kept(regular) - kept(entry))) / 100)
      : null
  const open = bonusPick(
    catalog,
    wallet,
    counted.filter((e) => !feeHeld(e)),
    purchase.date,
    bonusCost,
    feeGapCost,
  )
  const passedAbroad = bonusPick(
    catalog,
    wallet,
    counted.filter(feeHeld),
    purchase.date,
    (e) => bonusCost(e, e.rateReturnPct + e.fee),
    feeGapCost,
  )
  // What a federal tax on this card comes to with its open bonus: below zero,
  // the bonus doesn't make up for the fee.
  const taxAfterBonus = (e: Entry, remaining: number, value: number) =>
    roundCents(((e.charged ?? remaining) * kept(e)) / 100 + value)
  const inProgress = isFederalTax(merchant)
    ? counted.flatMap((e) => {
        const status = openBonus(catalog, wallet, e, purchase.date)
        return status === null ? [] : [{ e, ...status }]
      })
    : []
  const bonusesFallShort =
    inProgress.length > 0 &&
    inProgress.every(
      (b) => b.value !== null && taxAfterBonus(b.e, b.remaining, b.value) < 0,
    )
  const gap = open && winner ? kept(winner) - kept(open.entry) : Infinity
  // Already the best card, it's the pick anyway: a tie needs no note.
  const isBest = open !== null && open.entry === first
  const ties = !isBest && gap <= EPSILON && (open?.cost ?? 0) === 0
  // Unused credit ends with its period; the bonus's spending can move to
  // other purchases. Any card ranked above the bonus card counts: a spend
  // bonus can put another card first.
  const creditAmong = (cards: Entry[]) =>
    cards.find(
      (e) =>
        e.credit !== null &&
        counts(e.credit) &&
        (e.creditDollars ?? e.credit.left ?? 0) > 0,
    )
  const creditEntry =
    !leader && open?.behind && !isBest && !ties
      ? creditAmong(entries.slice(0, entries.indexOf(open.entry)))
      : undefined
  const costHere = open && !ties ? open.cost : null
  const bonus =
    open && !leader && !creditEntry && (ties || open.behind) ? open : null
  // The held card's sentence only where, without its fee, the same rule would
  // have picked it.
  const heldWouldTake = (() => {
    if (!passedAbroad || leader || !winner) return false
    const gross = passedAbroad.entry.effectiveReturnPct + passedAbroad.entry.fee
    if (winner.effectiveReturnPct - gross <= EPSILON) return true
    return (
      passedAbroad.behind &&
      !creditAmong(
        entries.filter(
          (e) =>
            e !== passedAbroad.entry && e.effectiveReturnPct > gross + EPSILON,
        ),
      )
    )
  })()
  const passed = leader ? null : passedOnSpendBonus(entries)
  const firstCredit = creditEntry ?? (passed ? winner : undefined)
  if (firstCredit?.credit)
    notes.push(
      creditFirstText(
        displayName(firstCredit),
        firstCredit.credit,
        passed && firstCredit === winner ? displayName(passed) : null,
        open && creditEntry
          ? {
              card: displayName(open.entry),
              remaining: open.status.remaining ?? 0,
              deadline: open.status.deadline ?? purchase.date,
            }
          : null,
      ),
    )
  if (leader && open?.behind && !isBest)
    notes.push(
      welcomeCatchUpText(
        displayName(open.entry),
        open.status.remaining ?? 0,
        open.status.deadline ?? purchase.date,
      ),
    )
  const best = winner?.effectiveReturnPct ?? 0
  const toGo = open
    ? `${money(open.status.remaining ?? 0)} more by ${shortDate(open.status.deadline ?? purchase.date)}`
    : ''
  if (open && isBest && !bonus && !bonusesFallShort)
    notes.push(
      `${displayName(open.entry)} is the best card here anyway, and this counts toward its welcome bonus (${toGo}).`,
    )
  else if (
    open &&
    !open.behind &&
    !leader &&
    !bonus &&
    !creditEntry &&
    // A bill with a card fee already has its note; one is enough there.
    billerFee === null &&
    !isTaxPayment(merchant.category) &&
    isClose(open.entry.effectiveReturnPct, best)
  )
    notes.push(
      `${displayName(open.entry)} earns ${pct(open.entry.rateReturnPct)} here, ${percentagePoints(gap)} less than ${pct(best)}, and would help its welcome bonus (${toGo}). There's time to reach it with your usual spending, so this uses the higher rate.`,
    )
  // Every card earns rewards spendable only at another brand: none is the
  // pick, however the ranking orders them.
  const noneSpendable =
    !leader &&
    !bonus &&
    !creditEntry &&
    entries.length > 0 &&
    entries.every(
      (e) => e.valuation.onlyAt !== null && e.effectiveReturnPct <= EPSILON,
    )
  // Terms leave this kind of payment out, and any other card's rewards can't
  // be spent here.
  const cashLikeOut =
    merchant.cashLike !== undefined &&
    entries.every(
      (e) =>
        (!counted.includes(e) && e.evaluation.best.rate <= EPSILON) ||
        (e.valuation.onlyAt !== null && e.effectiveReturnPct <= EPSILON),
    )
  const termsOut = saidTerms(catalog, merchant)
  // No card earns anything: none is the pick. A federal tax's answer is its
  // fee, an unknown store's kind may yet earn (unless the cards' terms leave
  // the gift card itself out), and a purchase that counts toward an open
  // welcome bonus is worth making on that card.
  const noneEarn =
    !bonus &&
    !noneSpendable &&
    entries.length > 0 &&
    (cashLikeOut ||
      (!leader &&
        !open &&
        !creditEntry &&
        !isFederalTax(merchant) &&
        (merchant.source !== 'none' ||
          entries.every((e) => termsOut?.nothing.has(e.card.id))) &&
        entries.every(earnsNothing)))
  const noPick =
    noneSpendable || (noneEarn && (cashLikeOut || options.zeroPick !== true))
  const chosen = noPick
    ? undefined
    : (leader ?? bonus?.entry ?? creditEntry ?? winner)
  // The ranking with every card booked direct, no travel site counted.
  const directEntries = () =>
    rankEntries(catalog, wallet, purchase, merchant, merchant.category, {
      ...options,
      travelSites: false,
    }).entries
  // The card's terms leave this kind of payment out but name this one way of
  // making it, so its rate is no guess.
  const termsPay =
    merchant.cashLike !== undefined &&
    chosen !== undefined &&
    Boolean(chosen.evaluation.best.rule) &&
    termsOut?.nothing.has(chosen.card.id) === true
  const doubt =
    winner &&
    chosen &&
    giftCardDoubt(catalog, wallet, purchase, merchant, options, winner, chosen)
  if (doubt) warnings.push(doubt)
  const unclear = chosen
    ? unclearTermsDoubt(catalog, wallet, purchase, merchant, options, chosen)
    : null
  if (unclear) warnings.push(unclear)
  // A card that would beat the pick, or the pick itself, at a company its
  // bank names. With no store named, the pick depends on which one it is.
  const named = chosen
    ? entries.flatMap((e) =>
        e.ifNamed && e.ifNamed.returnPct - e.irsFee > kept(chosen) + EPSILON
          ? [
              e.ifNamed.pick
                ? `${displayName(e)} ${earnsWords(e.ifNamed.returnPct)} if ${pickedText(catalog, e.card, { ...e.ifNamed.pick, categoryPct: e.ifNamed.pick.nominal * e.valuation.centsPerUnit })}, but only at ${namedCompanies(catalog, e.ifNamed.rule)}.`
                : namedOnlyText(
                    catalog,
                    e.card,
                    displayName(e),
                    e.ifNamed.rule,
                  ),
            ]
          : [],
      )
    : []
  notes.push(...named)
  const namesDecide = named.length > 0 && merchant.source === 'category'
  const autoPay = chosen ? autoPayText(catalog, merchant, chosen.card.id) : null
  if (autoPay) warnings.push(autoPay)
  if (
    chosen &&
    resolved.accepts === null &&
    // A card's own travel site takes it.
    chosen.through === null &&
    takenFewerPlaces(chosen.card.network)
  ) {
    // Paid where the pick is, not through a backup's own travel site.
    const backup = (
      entries.some((e) => e.through !== null) ? directEntries() : entries
    ).find((e) => e.card.network !== chosen.card.network)
    if (backup && !earnsNothing(backup))
      warnings.splice(
        notEverywhereAt,
        0,
        notEverywhereText(
          NETWORK_NAMES[chosen.card.network] ?? chosen.card.network,
          {
            card: displayName(backup),
            returnPct: backup.effectiveReturnPct,
            brandOnly: backup.valuation.onlyAt !== null,
            feeUnsure:
              backup.fee > 0 &&
              (isUsTerritory(purchase.country) ||
                backup.card.foreign_transaction_fee === null),
          },
        ),
      )
  }
  if (passedAbroad && heldWouldTake && passedAbroad.entry !== chosen) {
    const e = passedAbroad.entry
    const said = welcomeFeeAbroadText(
      displayName(e),
      passedAbroad.status.remaining,
      e.card.foreign_transaction_fee,
      isUsTerritory(purchase.country),
    )
    const others = charging.filter((c) => c !== e)
    if (chargingAt < 0) notes.push(said)
    else
      notes.splice(
        chargingAt,
        1,
        said,
        ...(others.length > 0 ? [chargingText(others)] : []),
      )
  }
  // A pick that needs its travel site: the best card booked direct, for the
  // desk or the hotel's own site.
  if (chosen?.through) {
    const [booked] = directEntries()
    if (booked)
      notes.push(
        bookedDirectText(
          merchant.category,
          displayName(booked),
          booked.rateReturnPct,
        ),
      )
  }
  // Its credit at the site is said, never ranked on.
  const siteCredit = chosen?.through
    ? siteCreditLines(
        catalog,
        chosen.card,
        chosen.held,
        displayName(chosen),
        chosen.through.merchant.id,
        purchase.date,
        purchase.country,
      )
    : null
  if (siteCredit) notes.push(siteCredit.note)
  const activationDate = activationAsOf(purchase.date, options.today)
  const ranked = order.map((e, i) =>
    toRanked(
      catalog,
      wallet,
      e,
      purchase,
      activationDate,
      merchant,
      leads.includes(e),
      i === 0,
      siteCredit !== null && e === chosen,
    ),
  )
  // A credit or balance that leaves nothing to earn on ties every card with
  // one, which says nothing about their rates.
  const covered = winner?.earningShare === 0
  // A tie among the top cards doesn't matter when a welcome bonus or a
  // credit decides.
  const tie =
    leader || bonus || creditEntry || covered || noneEarn
      ? null
      : tieNote(entries, (tiedIds) =>
          winner
            ? coverReason(
                catalog,
                protectionCategory(catalog, merchant),
                winner.card.id,
                tiedIds,
                options.coverCountry ?? purchase.country,
              )
            : null,
        )
  if (tie) notes.push(tie)
  const afterFee = afterFeeNote(entries)
  if (afterFee) notes.push(afterFee)
  const top = ranked.find((r) => r.cardId === chosen?.card.id)
  if (
    chargingAt >= 0 &&
    charging.length === 1 &&
    !heldWouldTake &&
    !isUsTerritory(purchase.country)
  ) {
    const comparison = brandOnlyAbroadText(catalog, top, ranked)
    if (comparison) notes[chargingAt] = comparison
  }
  const taxFee =
    chosen && top
      ? taxFeeLines(
          catalog,
          merchant,
          {
            id: chosen.card.id,
            name: displayName(chosen),
            business: chosen.card.business,
            returnPct: top.effectiveReturnPct,
          },
          purchase.amount,
          top.earned === null
            ? null
            : top.earned +
                (top.milestoneBonus?.dollars ?? 0) +
                (top.credit?.dollars ?? 0),
          bonus !== null || bonusesFallShort,
        )
      : null
  let bonusResult: Recommendation['bonus'] = null
  if (bonus && top && regular) {
    const { status } = bonus
    const remaining = status.remaining ?? 0
    const deadline = status.deadline ?? purchase.date
    const daysLeft = status.daysLeft ?? 0
    const after =
      status.value === null || !isFederalTax(merchant)
        ? 0
        : taxAfterBonus(bonus.entry, remaining, status.value)
    const stillCosts =
      status.value !== null && after < 0
        ? taxStillCostsText(
            status.value,
            purchase.amount === null ? { remaining } : { short: -after },
          )
        : null
    bonusResult = {
      cardId: top.cardId,
      checkoutLabel: top.checkoutLabel,
      remaining,
      deadline,
      daysLeft,
      value: status.value,
      costHere,
      ...(stillCosts === null ? {} : { stillCosts }),
    }
    const pace =
      daysLeft >= 7
        ? ` (about ${wholeDollars(remaining / (daysLeft / 7))} a week)`
        : ''
    const worth =
      status.value === null ? '' : `, worth about ${money(status.value)}`
    const feesDiffer = Math.abs(bonus.entry.irsFee - regular.irsFee) > EPSILON
    notes.unshift(
      stillCosts ??
        (ties
          ? `${displayName(bonus.entry)} earns as much here as any of your cards, so it's the pick: it helps its welcome bonus, ${money(remaining)} more to spend by ${shortDate(deadline)}${worth}.`
          : `You're behind pace on ${possessive(displayName(bonus.entry))} welcome bonus: ${money(remaining)} more to spend by ${shortDate(deadline)}${pace}${worth}.${
              costHere === 0 || (isBest && costHere === null)
                ? ''
                : costHere === null
                  ? feesDiffer
                    ? ` After the IRS fee, it ${earnsWords(kept(bonus.entry))} here and ${displayName(regular)} ${earnsWords(kept(regular))}.`
                    : ` ${bonusRatesText(top.effectiveReturnPct, regular.rateReturnPct, displayName(regular))}`
                  : ` ${feesDiffer ? 'After the IRS fee, using' : 'Using'} it here earns ${money(costHere)} less than ${displayName(regular)}${status.value === null ? '' : ', which the bonus outweighs'}.`
            }`),
    )
  }

  // Only a pick that leads on its rate could be taken by a higher one: not
  // one that leads on a credit, a welcome bonus or a credit paying here.
  const rateLed = chosen !== undefined && chosen === winner && !leader
  const activateFirst = rateLed
    ? activateFirstLine(entries, chosen, options.today ?? purchase.date)
    : null
  const pickFirst = rateLed ? pickFirstLine(catalog, entries, chosen) : null
  notes.splice(
    bonusResult ? 1 : 0,
    0,
    ...[activateFirst, pickFirst].flatMap((l) => (l ? [l.text] : [])),
  )

  const note = isOtherTax(merchant)
    ? null
    : categoryNote(
        catalog,
        merchant.category,
        entries.map((entry) => entry.card),
      )
  const leadCredit = leader?.credit
  const then = entries.find((e) => !leads.includes(e))
  let creditLead: Recommendation['creditLead'] = null
  // The balance's network, its best earner here and the best card off it.
  const spender = chosen?.credit?.from ? chosen : undefined
  const network = spender ? (NETWORK_SHORT[spender.card.network] ?? '') : ''
  const offNetwork = spender
    ? entries.find(
        (e) =>
          e.card.network !== spender.card.network &&
          e.rateReturnPct > spender.rateReturnPct + EPSILON,
      )
    : undefined
  const tradeLine =
    spender?.credit && offNetwork
      ? balanceTradeText(
          displayName(offNetwork),
          offNetwork.rateReturnPct,
          network,
          spender.credit,
        )
      : null
  let balance: Recommendation['balance'] = null
  if (spender?.credit?.from) {
    const c = spender.credit
    const from = c.from ?? []
    const left = c.left ?? 0
    const carries = from.some((f) => f.cardId === spender.card.id)
    const pay = balancePayText(
      displayName(spender),
      network,
      carries,
      spender.rateReturnPct,
    )
    const applied = spender.creditDollars
    const caveat = balanceCaveat(catalog, c)
    const text =
      purchase.amount === null || applied === null
        ? [
            `${balanceLeadDetail({ ...c, from }, left)}.`,
            pay,
            ...(caveat ? [caveat] : []),
            ...(tradeLine ? [tradeLine] : []),
          ].join(' ')
        : [
            balanceAmountText(
              { ...c, from },
              displayName(spender),
              network,
              applied,
              spender.charged ?? 0,
              spender.rateReturnPct,
            ),
            ...(caveat ? [caveat] : []),
            ...(tradeLine ? [tradeLine] : []),
          ].join(' ')
    if (left > 0)
      balance = {
        name: c.called ?? c.name,
        network: spender.card.network,
        left,
        period: c.period,
        from: from.map((f) => ({ cardId: f.cardId, left: f.left })),
        cardId: spender.card.id,
        applied,
        charged: spender.charged,
        text,
      }
    if (balance && purchase.amount !== null && applied !== null && applied > 0)
      notes.push(text)
  }
  if (leader && leadCredit?.from && leadCredit.left !== null && balance) {
    const detail = balanceLeadDetail(
      { ...leadCredit, from: leadCredit.from },
      leadCredit.left,
    )
    const caveat = balanceCaveat(catalog, leadCredit)
    const after = [
      balancePayText(
        displayName(leader),
        network,
        leadCredit.from.some((f) => f.cardId === leader.card.id),
        leader.rateReturnPct,
      ),
      ...(caveat ? [caveat] : []),
      ...(tradeLine ? [tradeLine] : []),
    ].join(' ')
    creditLead = {
      cardId: leader.card.id,
      creditId: leadCredit.credit.id,
      left: leadCredit.left,
      then: offNetwork?.card.id ?? null,
      detail,
      after,
      text: `${detail}. ${after}`,
    }
  } else if (leader && leadCredit && leadCredit.left !== null) {
    const detail = creditLeadDetail(
      leadCredit,
      leadCredit.left,
      leadCredit.credit.subscription === true,
    )
    const after =
      then === undefined
        ? null
        : leader.rateReturnPct >= then.rateReturnPct - EPSILON
          ? creditOwnRateText(
              leader.rateReturnPct,
              leadCredit.earnsOnRest === true,
            )
          : creditThenText(displayName(then), then.rateReturnPct)
    creditLead = {
      cardId: leader.card.id,
      creditId: leadCredit.credit.id,
      left: leadCredit.left,
      then: then?.card.id ?? null,
      detail,
      after,
      text: creditLeadText(displayName(leader), detail, after),
    }
  }
  const ifEnrolled = enrollable.flatMap((e) =>
    e !== chosen && e.credit && e.credit.left !== null
      ? [
          {
            cardId: e.card.id,
            creditId: e.credit.credit.id,
            left: e.credit.left,
            text: ifEnrolledText(displayName(e), e.credit, e.credit.left),
          },
        ]
      : [],
  )

  const perks = perkLines(catalog, entries, chosen, merchant, purchase)
  const protections = heldProtections(
    catalog,
    protectionCategory(catalog, merchant),
    [...(chosen ? [chosen] : []), ...order.filter((e) => e !== chosen)].map(
      (e) => ({
        cardId: e.card.id,
        name: displayName(e),
        pct: e.effectiveReturnPct,
      }),
    ),
    {
      country: purchase.country,
      pick: chosen?.card.id ?? null,
      amount: purchase.amount,
    },
  )

  const pickup = pickupUnsure(
    catalog,
    asked,
    merchant,
    top,
    (online) =>
      recommend(catalog, saved, { ...asked, channel: 'online' }, online, {
        ...asOptions,
        checkSettled: false,
      }).decision,
  )

  const result: Recommendation = {
    decision:
      chosen && top
        ? {
            cardId: top.cardId,
            checkoutLabel: top.checkoutLabel,
            effectiveReturnPct: top.effectiveReturnPct,
            confidence: pickConfidence(
              purchase,
              unchecked || pickup || placeUnread(merchant, isForeign(purchase)),
              entries,
              chosen,
              heldWouldTake ? (passedAbroad?.entry ?? null) : null,
              ruleConfidence(
                catalog,
                termsPay
                  ? { ...merchant, confidence: 'high' }
                  : (doubt || unclear || autoPay || namesDecide) &&
                      merchant.confidence === 'high'
                    ? { ...merchant, confidence: 'medium' }
                    : merchant,
                purchase.date,
                chosen.card,
                chosen.evaluation.best.rule,
              ),
            ),
          }
        : null,
    merchant,
    categoryNote: taxFee?.net.note ?? note,
    taxNet: taxFee?.net ?? null,
    ranked,
    ...(noneSpendable || noneEarn
      ? { noneSpendable: noneEarn ? NONE_EARN : NONE_SPENDABLE }
      : {}),
    excluded,
    assumptions: [
      ...assumptionsFor(
        catalog,
        merchant,
        purchase,
        entries,
        wallet.valuations,
        options.savedValues,
        pickup,
      ),
      ...(checkout.assumption ? [checkout.assumption] : []),
      ...(siteCredit ? [siteCredit.assumption] : []),
      ...(taxFee ? [taxFee.assumption] : []),
    ],
    // Naming a kind of place changes nothing where the cards' terms leave the
    // gift card itself out.
    warnings: noneEarn
      ? warnings.filter((w) => w !== unknownStoreWarning(merchant.input))
      : termsPay
        ? warnings.filter((w) => w !== cashNote)
        : warnings,
    notes,
    sensitivity:
      leader ||
      bonusResult ||
      balance ||
      (creditEntry && creditEntry !== winner)
        ? null
        : sensitivity(catalog, entries),
    bonus: bonusResult,
    creditLead,
    balance,
    ifEnrolled,
    perks,
    protections,
    ifPaying: ifPaying(catalog, entries).map((p) => ({
      cardId: p.cardId,
      cardName: p.cardName,
      payment: p.payment,
      earn: p.earn,
    })),
    ...(options.travelSites && bookedAs.length > 0 ? { bookedAs } : {}),
    ...(activateFirst ? { activateFirst } : {}),
    ...(pickFirst ? { pickFirst } : {}),
  }
  return scenarios
    ? assessSettlement(result, {
        catalog,
        wallet,
        purchase,
        options,
        entries,
        given,
        alternatives: scenarios,
        namesDecide,
        recommend,
        staleAfterDays: STALE_AFTER_DAYS,
      })
    : result
}

// A perk at this store (DashPass) that a held card gives only when it pays,
// when the pick is another card: what the pick earns over it, and what the
// perk does. No dollar value for the perk: the store publishes none.
function perkLines(
  catalog: Catalog,
  entries: Entry[],
  chosen: Entry | undefined,
  merchant: MerchantResolution,
  purchase: Purchase,
): Recommendation['perks'] {
  if (!chosen || merchant.source === 'category' || merchant.source === 'none')
    return []
  return perksAt(catalog, merchant.merchantId).flatMap((perk) => {
    const holders = entries.filter((e) =>
      perk.cards.some(
        (c) => c.card === e.card.id && perkOpen(c, purchase.date),
      ),
    )
    const holder = holders[0]
    if (!holder || holders.includes(chosen) || perk.pay_with_card !== true)
      return []
    const amount = purchase.amount
    const more =
      amount === null
        ? null
        : roundCents(
            (amount * (chosen.effectiveReturnPct - holder.effectiveReturnPct)) /
              100,
          )
    return [
      {
        cardId: holder.card.id,
        perkId: perk.id,
        name: perk.name,
        more: more !== null && more > 0 ? more : null,
        text: perkTradeText({
          pick: displayName(chosen),
          holder: displayName(holder),
          perk: perk.name,
          gives: perk.gives,
          amount,
          more: more !== null && more > 0 ? more : null,
          pickPct: chosen.rateReturnPct,
          holderPct: holder.rateReturnPct,
        }),
      },
    ]
  })
}

function openBonus(
  catalog: Catalog,
  wallet: Wallet,
  entry: Entry,
  date: string,
): (BonusStatus & { remaining: number }) | null {
  const status = bonusStatus(catalog, wallet, entry.held, date)
  return status?.state === 'open' &&
    status.remaining !== null &&
    date >= status.opened
    ? { ...status, remaining: status.remaining }
    : null
}

// The open welcome bonus that most needs this purchase: the one with the most
// spend still needed per day left. Only a bonus behind pace takes the pick
// (`behind`); one on pace is only mentioned.
function bonusPick(
  catalog: Catalog,
  wallet: Wallet,
  entries: Entry[],
  date: string,
  costOf: (entry: Entry) => number | null,
  feeGapCost: (entry: Entry, remaining: number) => number | null,
) {
  let pick: {
    entry: Entry
    status: BonusStatus
    behind: boolean
    pace: number
    cost: number | null
  } | null = null
  for (const entry of entries) {
    const status = openBonus(catalog, wallet, entry, date)
    if (status === null) continue
    const cost = costOf(entry)
    const given = cost ?? feeGapCost(entry, status.remaining)
    if (status.value !== null && given !== null && status.value <= given)
      continue
    const behind = behindPace(status, date)
    const pace = status.remaining / Math.max(1, status.daysLeft ?? 1)
    if (
      !pick ||
      (behind && !pick.behind) ||
      (behind === pick.behind && pace > pick.pace)
    )
      pick = { entry, status, behind, pace, cost }
  }
  return pick
}

// Unchecked networks, and a place the answer didn't use, cap confidence at
// medium even when fees are certain.
// A possible fee matters if the pick pays it or dropping it would change
// the winner, including ties and welcome bonuses.
function pickConfidence(
  purchase: Purchase,
  unchecked: boolean,
  entries: readonly Entry[],
  chosen: Entry,
  bonusCard: Entry | null,
  confidence: Confidence,
): Confidence {
  if (unchecked && confidence === 'high') return 'medium'
  const unsure = (e: Entry) =>
    e.fee > 0 &&
    (e.card.foreign_transaction_fee === null || isUsTerritory(purchase.country))
  const feeFree = (e: Entry): Entry => ({
    ...e,
    fee: 0,
    effectiveReturnPct: e.effectiveReturnPct + e.fee,
    rateReturnPct: e.rateReturnPct + e.fee,
    upside: e.upside + e.fee,
  })
  return confidence === 'high' &&
    entries.some(
      (e) =>
        unsure(e) &&
        (e === chosen ||
          e === bonusCard ||
          compareEarning(feeFree(e), chosen) < 0),
    )
    ? 'medium'
    : confidence
}

export function ruleConfidence(
  catalog: Catalog,
  merchant: MerchantResolution,
  date: string,
  card: Card,
  rule: Rule | null | undefined,
): Confidence {
  // The note leads the answer; the pick is as sure as the category's read,
  // as resolve_merchant says it.
  let confidence: Confidence = merchant.confidence
  // A store that may code another way is settled for a card whose issuer
  // names it as its usual category.
  if (
    confidence === 'medium' &&
    merchant.ambiguity !== null &&
    namesAsItsCategory(rule, merchant, card) &&
    !likelyName(catalog, merchant)
  )
    confidence = 'high'
  if (confidence === 'high') {
    const unverified = rule?.unverified !== undefined
    const stale =
      daysBetween(cardChecked(card, catalog).day, date) > STALE_AFTER_DAYS
    if (unverified || stale) confidence = 'medium'
  }

  return confidence
}

export function rowWording(
  catalog: Catalog,
  merchant: MerchantResolution,
  row: RankedCard | ExploreEntry,
) {
  const card = catalog.cards.find((c) => c.id === row.cardId)
  const quote =
    'evidence' in row
      ? row.evidence
      : card &&
        (termQuote(catalog, merchant, card.id, row.matchedRule) ??
          supportingQuote(catalog, card, row.matchedRule ?? 'base_rate', {
            merchantId: row.through?.merchantId ?? merchant.merchantId,
            category: merchant.category,
          }))
  const rule = card?.rules.find((r) => r.id === row.matchedRule)
  const cap =
    card && typeof rule?.cap === 'string' ? capByKey(card, rule.cap) : rule?.cap
  const needs = rule?.requires
  const member = needs?.membership ?? card?.requires_membership
  const setup =
    'conditions' in row
      ? row.conditions
      : [
          needs?.activation ? 'Requires activation.' : null,
          needs?.payment && `Pay ${PAYMENT_PHRASES[needs.payment]}.`,
          member && `Requires ${membershipName(catalog, member)}.`,
          cap &&
            typeof cap !== 'string' &&
            `Up to ${money(cap.amount)} of spending ${CAP_PERIODS[cap.period]}.`,
          rule?.match.choice && row.reasoning[0],
        ]
  const site = row.through
    ? travelSiteOf(catalog, row.through.merchantId)
    : merchant.merchantId && travelSiteOf(catalog, merchant.merchantId)
  const conditions = [
    ...setup,
    row.reminder,
    !row.through &&
      !merchant.bookedThrough &&
      !isTravelSite(catalog, merchant.merchantId) &&
      linesCountSites(catalog, merchant.category) &&
      (merchant.source === 'category' || row.siteOption) &&
      'Booked direct.',
    rule?.channel &&
      rule.channel !== 'any' &&
      `Only${channelWhere(rule.channel)}.`,
    rule?.min_amount && `Spend at least ${money(rule.min_amount)}.`,
    rule?.valid_to && `Through ${shortDate(rule.valid_to)}.`,
    rule?.note &&
      !rule.match.choice &&
      noteAtBooking(catalog, rule.note, site || null, !!row.reminder),
    row.brandOnly && `Rewards spendable only at ${row.brandOnly.place}.`,
    ...row.warnings,
    ...(row.credit || card?.intro_rates.length || row.milestoneBonus
      ? row.reasoning.slice(1)
      : []),
  ]
  return {
    rule: row.reasoning,
    evidence: quote ? { quote: quote.quote, url: quote.url } : null,
    conditions: [...new Set(conditions.filter((s): s is string => !!s))],
  }
}

function bonusWording(
  b: NonNullable<Recommendation['bonus']>,
  pick: RankedCard,
  regular: RankedCard,
  first: RankedCard,
  irsFee: (row: RankedCard) => number,
) {
  const value = b.value === null ? '' : `, worth about ${money(b.value)}`
  const goal = `Spend ${money(b.remaining)} more by ${shortDate(b.deadline)} for the welcome bonus${value}.`
  const name = regular.checkoutLabel ?? shortCardName(regular.cardName)
  const feesDiffer = Math.abs(irsFee(pick) - irsFee(regular)) > EPSILON
  const figure = (row: RankedCard) =>
    rankedFigure(
      row.effectiveReturnPct - (feesDiffer ? irsFee(row) : 0),
      row.brandOnly,
    )
  const rates = `${name} at ${figure(regular)} vs. ${figure(pick)} here${feesDiffer ? ', after the IRS fee' : ''}`
  const same = pick.cardId === regular.cardId
  const tied =
    !feesDiffer &&
    Math.abs(pick.effectiveReturnPct - regular.effectiveReturnPct) <= EPSILON
  const milestone =
    first.milestoneBonus && first !== regular
      ? first === pick
        ? 'This purchase also reaches this card’s spending bonus.'
        : `Without the welcome bonus, ${first.checkoutLabel ?? shortCardName(first.cardName)} leads because this purchase reaches its spending bonus.`
      : null
  const alternative =
    b.costHere !== null && b.costHere > 0
      ? `With ${name} you’d earn ${money(b.costHere)} more here.`
      : (milestone ??
        (same
          ? 'This is also the regular pick.'
          : tied
            ? `${name} earns the same here.`
            : `Regular pick: ${rates}.`))
  const pace =
    b.daysLeft >= 7
      ? `About ${wholeDollars(b.remaining / (b.daysLeft / 7))} a week to reach the bonus.`
      : ''
  return {
    lead: b.stillCosts ?? `${goal} ${alternative}`,
    detail: [
      b.stillCosts === undefined ? pace : '',
      milestone ??
        (same || tied ? alternative : `Without the bonus, ${rates}.`),
    ]
      .filter(Boolean)
      .join(' '),
  }
}

export function answerWording(
  catalog: Catalog,
  answer: Recommendation | Exploration,
) {
  const { merchant, ranked } = answer
  const rec = 'decision' in answer ? answer : null
  const excludedNames =
    rec &&
    new Map(
      rec.excluded.map((e) => [
        e.cardId,
        e.checkoutLabel ?? shortCardName(e.cardName),
      ]),
    )
  const winner = rec
    ? ranked.find((row) => row.cardId === rec.decision?.cardId)
    : ranked[0]
  const row = winner && rowWording(catalog, merchant, winner)
  const conditions = row?.conditions ?? []
  const irsFee = (r: RankedCard) =>
    irsFeePct(
      catalog,
      merchant,
      catalog.cards.find((c) => c.id === r.cardId),
      r.charged,
    )
  const regular = rec?.bonus && bestOrdinary(ranked, irsFee)
  const bonus =
    rec?.bonus && winner && regular
      ? bonusWording(rec.bonus, winner, regular, ranked[0] ?? regular, irsFee)
      : null
  const alternative = bonus && regular && regular !== winner ? regular : null
  const fallback = alternative && rowWording(catalog, merchant, alternative)
  const bonusAlternative =
    alternative && fallback?.conditions.length
      ? `${alternative.checkoutLabel ?? shortCardName(alternative.cardName)}: ${fallback.conditions.join(' ')}`
      : null
  const figure =
    answer.taxNet?.headline ??
    (winner && !rec?.creditLead && !rec?.balance
      ? rankedFigure(winner.effectiveReturnPct, winner.brandOnly)
      : null)
  return {
    scope:
      'decision' in answer
        ? 'Your cards'
        : answer.filtered
          ? 'Filtered cards'
          : 'Every card',
    figure,
    conditions,
    welcomeBonus: bonus
      ? { lead: bonus.lead, alternativeConditions: bonusAlternative }
      : null,
    compact: [
      ...new Set(
        [
          rec?.creditLead?.text ?? rec?.balance?.text,
          bonus?.lead,
          bonusAlternative,
          answer.taxNet?.headline,
          rec?.noneSpendable,
          merchant.source === 'llm' &&
            `Guess: ${categoryPhrase(catalog, merchant.category)}. Check your statement to confirm.`,
          ...bookedThroughAssumptions(catalog, merchant),
          ...answer.assumptions.filter(
            (line) =>
              line.startsWith('Assumes an online') ||
              line.startsWith('Assumes an in-store'),
          ),
          ...(excludedNames
            ? cantUseLines(answer.excluded, (id) => excludedNames.get(id) ?? id)
            : leftOutLines(answer.excluded)),
          ...answer.protections.map((p) => p.lead ?? p.text),
          ...(rec?.ifEnrolled.map((e) => e.text) ?? []),
          answer.taxNet?.note ?? answer.categoryNote,
          ...conditions,
          ...answer.warnings,
          ...(answer.notes ?? []).slice(bonus ? 1 : 0),
        ].filter((line): line is string => !!line),
      ),
    ],
    details: {
      title: 'How this is worked out',
      open: false,
      rule: row?.rule ?? [],
      evidence: row?.evidence ?? null,
      assumptions: shopperAssumptions(answer.assumptions).filter(
        (a) => a !== LIKELY_ANSWER,
      ),
      bonus: bonus?.detail ?? null,
      protections: answer.protections.map((p) => p.text),
      threshold: rec?.sensitivity ?? null,
      confidence: rec
        ? rec.decision &&
          confidenceText(rec.decision.confidence, merchant, catalog)
        : answer.assumptions.includes(LIKELY_ANSWER)
          ? LIKELY_ANSWER
          : `Merchant match: ${merchant.confidence} confidence.`,
    },
  }
}
