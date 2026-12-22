// The engine as the iPhone app runs it, in JavaScriptCore. The app loads the
// catalog once, then calls these with JSON strings and reads JSON back, so
// the Swift side never depends on the engine's internal types. Every rule,
// number and sentence the app shows comes from here; Swift only lays it out.
// Node-free, like everything the site bundles.
import {
  reviewSpending,
  type ReviewRequest,
  type ApplyRequest,
} from './spending-review.ts'
import { backfillSpending, foldSpending } from './spending-log.ts'
import {
  DAY_ONE,
  DAY_ONE_OFFER,
  dayOneCreditEdit,
  dayOneOffer as dayOneOfferOf,
  dayOneOfferSave as offerSaveOf,
  dayOneScreen as dayOneScreenOf,
  type DayOneCreditEdit,
  type DayOneOffer,
  type DayOneScreen,
  type OfferDraft,
} from './day-one.ts'
import { enrollmentReview } from '../../src/engine/day-one.ts'
import {
  setupReviews,
  withSetup,
  type LocalAdd,
  type SetupMorning,
} from './day-one-reminders.ts'
import {
  purchaseTally,
  type PurchaseTally,
} from '../../src/engine/spend-tally.ts'
import {
  openedChange,
  spentChange,
  trackingChange,
} from '../../site/app/bonus-change.ts'
import { pastCardNote } from '../../site/app/card-history.ts'
import { enrollLine, usedSoFarShown } from '../../site/app/credit-enroll.ts'
import {
  passForm,
  PASS_NOTE_IN_APP,
  PASS_URL,
} from '../../site/app/pass-request.ts'
import { askAddText } from '../../site/app/add-from-link.ts'
import {
  kindCategory as kindCategoryOf,
  placeKinds as sitePlaceKinds,
  type PlaceKind,
} from '../../site/app/place-kinds.ts'
import { decodeSheet, RAN_OUT, ranOut } from '../../site/sheet/link.ts'
import { passDiffers } from '../../site/app/pass-values.ts'
import {
  ABROAD_LABEL,
  ABROAD_WORDS,
  PAYING_CHOICES,
  PAYING_WITH,
  payingHints,
  payingHintText,
  THIS_PURCHASE,
} from '../../site/app/purchase-options.ts'
import {
  protectionLabel,
  protectionNote,
  protectionTerms,
} from '../../site/protection-text.ts'
import {
  NO_CARD_OF_YOURS,
  SHEET_PICTURE_SITE,
  SHEET_PICTURE_TITLE,
  sheetPictureFile,
  sheetPictureFooter,
  sheetPictureSubtitle,
} from '../../site/app/sheet-picture-text.ts'
import {
  appCards,
  appOfferStatus,
  CATALOG_FILE_FORMAT,
  compareDataVersions,
  parseCatalogFile,
} from '../../src/data/catalog-file.ts'
import { offerChecked, offerSeenText } from '../../src/engine/checked.ts'
import { walletProblems } from '../../src/data/integrity.ts'
import {
  BONUS_RULES_COLUMN,
  BONUS_RULES_HAD,
  BONUS_RULES_SHORT,
  BONUS_RULES_TITLE,
  BONUS_RULES_UNPUBLISHED,
  bonusRules,
  bonusRulesLead,
} from '../../src/engine/bonus-rules.ts'
import {
  CARDS_INDEX,
  cardMatchesTyped,
  cardNames,
  cardsIndexLead,
  typedCloseness,
} from '../../src/engine/card-search.ts'
import { cardDetails } from '../../src/engine/card-details.ts'
import {
  additionText,
  additionTo,
  comparePartners,
  comparisonKit,
  PLAIN,
  transferText as compareTransferText,
  verdictText,
  walletInput,
  type CompareCell,
  type CompareRow,
} from '../../src/engine/card-vs-card.ts'
import {
  FEE_CHECK_COUNTED,
  FEE_CHECK_FEE,
  FEE_CHECK_FEWER,
  FEE_CHECK_EARNS,
  FEE_CHECK_NOT_COUNTED,
  FEE_CHECK_TITLE,
  feeCheckBasis,
  feeCheckView as engineFeeCheckView,
  type FeeCheckAgainst,
  type FeeCheckBasis,
  type FeeCheckLevelId,
  type FeeCheckPartKind,
  type FeeCheckView,
} from '../../src/engine/fee-check.ts'
import { feeLegend as legendOf, morePerks } from '../../src/format/fee-bar.ts'
import {
  TRIP_KINDS,
  tripPlan,
  tripDay,
  tripReminder,
  type TripBooking,
  type TripReminder,
  type TripCard,
  type TripCoverage,
  type TripCreditRow,
  type TripPlan,
} from '../../src/engine/trip.ts'
import {
  abroadRow,
  catalogCheatSheet,
  cheatSheet,
  EVERYDAY_PURCHASES,
  quickPickText,
  travelSources,
  type CheatSheetItem,
} from '../../src/engine/cheat-sheet.ts'
import {
  activationNotOpen,
  checklistRows,
  type ChecklistRowItem,
} from '../../src/engine/checklist.ts'
import { EPSILON, HALF_CENT } from '../../src/engine/compare.ts'
import {
  activationNotBackdated,
  chooseAskDays,
  countWord,
} from '../../src/engine/dated-actions.ts'
import {
  changedMarks,
  heldMarks,
  noneChange,
  settledMarks,
  tapChange,
  type MarksChange,
} from '../../src/engine/credit-marks.ts'
import { creditKind, creditSetup } from '../../src/engine/checkout.ts'
import {
  creditChoices,
  creditConfirmed,
  creditStates,
  creditTiles,
  type CreditState,
  nightStates,
  unsaidCreditsYear,
  walletCreditsAt,
  type CreditChoice,
} from '../../src/engine/credits.ts'
import { bonusStatus, firstPurchaseBonus } from '../../src/engine/bonus.ts'
import {
  activationGroup,
  categoryMatches,
  pickedCategories,
} from '../../src/engine/evaluate.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  type CardFilters,
  membersOnlyLines,
  shownCategoryNote,
  topOf,
  type ExploreEntry,
  type Exploration,
} from '../../src/engine/explore.ts'
import {
  activationLabel,
  anniversaryLabel,
  RENEWAL_DATE,
  bonusLine,
  bonusPace,
  cents,
  creditDetailText,
  creditWorth,
  milestoneLine,
  monthAskLabel,
  nightDetailText,
  offerLine,
  opensOn,
  PAST_CARDS_LEAD,
  PAST_MONTH_LABELS,
  pickedCount,
  pickLegend,
  POINT_VALUE_RANGE,
  RENEWAL_ASK,
  TRANSFER_POINTS_ASK,
} from '../../src/engine/held-text.ts'
import {
  askText,
  effectiveMemberships,
  ifMemberLines,
  membershipNeeded,
  paidMemberships,
  membershipName,
  membershipText,
  placedAmong,
  sameGroup,
  tierGroups,
} from '../../src/engine/memberships.ts'
import {
  codingRows,
  eventAnswer,
  eventGroups,
  LIFE_EVENTS,
  noCategoryNote,
  PLAIN_MARKS,
  storeCodingNotes,
  viaSite,
} from '../../src/engine/life-events.ts'
import { milestoneSummaries } from '../../src/engine/milestones.ts'
import {
  amountWords,
  EVEN_SPENDING,
  FROM_OPENING,
  leftOutText,
  monthsWords,
  PICKER_AMOUNTS,
  PICKER_MONTHS,
  PICKER_TEXT,
  rankedOffers,
  reachText,
  unlockedOffers,
  usualMonths,
  worthAfterFee,
} from '../../src/engine/welcome-offers.ts'
import { offerHistoryText } from '../../src/engine/offer-history.ts'
import {
  offerNews as watchedOfferNews,
  watchable,
  WATCH_OFFER,
  watchOffer as watchedOffer,
  type OfferNews,
  type WatchedOffer,
} from '../../src/engine/offer-watch.ts'
import {
  cardNews as cardNewsOf,
  recentCardChanges,
  type CardChange,
  type CardNews,
  type WatchedCard,
} from '../../src/engine/card-news.ts'
import { HOLDER_NEWS_DAYS } from '../../src/engine/changes.ts'
import {
  backBeforeFeesText,
  backBeforeFeeText,
  BEST_SETUPS,
  BEST_SETUPS_LEAD,
  BEST_SETUPS_LEAD_YOURS,
  BEST_SETUPS_WORKING,
  BONUS_OUT_OF_REACH,
  BONUS_UNLIKELY,
  BONUS_UNSURE,
  BUSINESS_FILTER,
  feesText,
  firstYearText,
  shortFeeText,
  HOW_CALCULATED,
  HOW_RANKED,
  HOW_SETUPS,
  NEXT_CARD_LEAD,
  NO_FEE_FILTER,
  NO_OFFER_AHEAD,
  noPairBeatsText,
  offerAsOfShortText,
  offerAsOfText,
  pairParts,
  pairSplitText,
  PER_YEAR,
  picksText,
  REWARD_KINDS,
  sameResultText,
  sameRuleText,
  showMoreText,
  signedDollars,
  SINGLE_CARD,
  SKIP_ISSUERS,
  spendingBasisText,
  splitParts,
  tiesText,
  TWO_CARDS,
  TWO_YEARS_LEAD,
  TWO_YEARS_PER,
  welcomeOfferText,
  withMembershipText,
  yearTexts,
} from '../../src/engine/next-card-text.ts'
import {
  APPLYING_AFFECTS_CREDIT,
  compareOffers,
  historyOf,
  offerEligibility,
  OFFERS_MAY_DIFFER,
  offerOrder,
  offerShortTerms,
  offerTerms,
  withOfferDays,
  type OfferSummary,
} from '../../src/engine/offers.ts'
import {
  addDays,
  currentPeriodEnd,
  daysBetween,
  inEffect,
  localToday,
} from '../../src/engine/periods.ts'
import { VALUATION_PROFILES } from '../../src/engine/profiles.ts'
import {
  ABROAD,
  answerWording,
  noCardText,
  noteOnly,
  placedPurchase,
  recommend,
} from '../../src/engine/recommend.ts'
import {
  purchaseUndo,
  undoPurchase,
  type PurchaseUndo,
} from '../../src/engine/purchase-undo.ts'
import { bookPurchase, type BookedPurchase } from '../../src/engine/record.ts'
import {
  anniversaryOf,
  RENEWAL_BEFORE,
  renewalFee,
  type Spending,
} from '../../src/engine/renewal.ts'
import {
  bonusEligibility,
  countsForRepeat,
  repeatMonthFields,
  repeatRuleText,
  type MonthAsk,
} from '../../src/engine/repeat-bonus.ts'
import {
  creditLabel,
  optionName,
  pickName,
} from '../../src/engine/rule-text.ts'
import {
  assumedBooking,
  bookedThroughAssumptions,
  siteCreditLines,
  siteCredits,
  siteReminder,
} from '../../src/engine/travel-sites.ts'
import {
  byNet,
  additionsRun,
  countedLines,
  nothingCounted,
  resolveSpendLines,
  simulateCatalog,
  spendLineFor,
  TYPICAL_MONTHLY_SPEND,
  typicalSpendLines,
  type AdditionsRun,
  type PairSimulation,
  type Simulation,
} from '../../src/engine/simulate.ts'
import {
  cardInfo,
  membershipsUsed,
  searchCards,
  setupNotes,
} from '../../src/engine/setup.ts'
import { QUICK_CARDS } from '../../src/engine/quick-cards.ts'
import { checkoutChannel } from '../../src/engine/checkout-channel.ts'
import { isTaxPayment } from '../../src/engine/tax-payments.ts'
import {
  BEST_CARD,
  cantUseLines,
  capitalize,
  hostname,
  lowerFirst,
  categoryCards,
  askedScope,
  bareRate,
  costsBelowZero,
  costsFigure,
  dollarsAndCents,
  earnsWords,
  rankedFigure,
  atBrandOnly,
  brandOnlyAbroadText,
  brandOnlyHeadline,
  returnWords,
  roundCents,
  categoryAs,
  categoryPhrase,
  categoryScope,
  categorySingular,
  categoryTitle,
  categoryTitleMid,
  callerCategoryWarning,
  CREDIT_GROUP,
  CREDIT_PERIODS,
  CREDIT_THIS_PERIOD,
  creditGroupTitle,
  creditAlsoHereText,
  creditLeadDetail,
  creditLeadLine,
  creditLeadText,
  creditLeftFigure,
  creditThenText,
  useBalanceText,
  creditPlus,
  creditShort,
  currencyLabel,
  currencyName,
  distanceText,
  earnText,
  ENROLL_FIRST,
  EVERY_CARD_NOTE,
  EVERY_CARD_TOO,
  FOR_WELCOME_BONUS,
  foreignFeeText,
  FREE_NIGHT_NAME,
  ifCreditsUsedText,
  listed,
  leftOutLines,
  minimumSpendText,
  midSentence,
  money,
  MONTH_NAMES,
  nearDate,
  NETWORK_NAMES,
  NETWORK_SHORT,
  NEWER_DATA_NEEDS_APP,
  NONE_OF_YOURS,
  num,
  onlineAssumption,
  pairCreditsUsedText,
  PAYMENT_PHRASES,
  paymentUnknownText,
  pct,
  perksNoun,
  placeKindAsk,
  possessive,
  quarterName,
  creditsYearText,
  renewalNoticeText,
  withArticle,
  shopperAssumptions,
  shortCardName,
  onlyNetworksText,
  shortDate,
  SOMETHING_ELSE,
  twoYearText,
  unknownStoreExploreWarning,
  unknownStoreTapText,
  unknownStoreWarning,
  USE_CARD,
  verdictDetail,
  wholeDollars,
  earnsYearlyText,
  groupedNotes,
  confidenceText,
  YOUR_SAVED_VALUE,
} from '../../src/engine/text.ts'
import type { MerchantResolution, RankedCard } from '../../src/engine/types.ts'
import { cardValuation, currencyValuation } from '../../src/engine/valuation.ts'
import {
  matchWalletCard,
  walletCardName,
} from '../../src/engine/wallet-card-name.ts'
import {
  oneRate,
  reportStart,
  type ReportCard,
} from '../../src/engine/wallet-report.ts'
import {
  CARD_TO_ADD_LINE,
  NOT_A_CREDIT_SCORE,
  OUT_OF_100,
  rankLabel,
  rankSpokenLabel,
  pointsText,
  SCORE_RANKS,
  scoreSentence,
  yardstickWith,
  scoreShareTitle,
  scratchBest,
  toNextRankText,
  walletScore as scoreOfWallet,
  walletScoreFirst,
  cardToAddPoints,
  withCardPoints,
  walletScoreInput,
  type FirstScore,
  type RaiseRow,
  type WalletScore as EngineScore,
  type ScoreRank,
  type ScratchBest,
} from '../../src/engine/wallet-score.ts'
import { walletReportInput } from '../../site/rate/own-report.ts'
import { activationsDue, wherePhrase } from '../../src/engine/wallet-summary.ts'
import { shortReason as shortReasonOf } from '../../src/engine/short-reason.ts'
import {
  addMoved,
  decodeMove,
  MOVE_DAMAGED,
  replaceWithMoved,
} from '../../src/engine/move-link.ts'
import { appRoute, type AppRoute } from '../../src/engine/site-paths.ts'
import {
  addToWallet,
  MAX_NIGHT_VALUE,
  pastCardInputOf,
  removeFromWallet,
  updateInWallet,
  withMemberships,
  withPastCards,
  withSkippedIssuers,
  withValuations,
  type CardInput,
  type WalletChange,
} from '../../src/engine/wallet-change.ts'
import {
  CARD_CHIP,
  cardArtTones,
  cardColor,
} from '../../src/format/card-art.ts'
import { cardText } from '../../src/format/card-text.ts'
import {
  COMMON_TRIPS,
  COUNTRIES,
  countryOf as tripCountry,
  flagOf,
  placeWords as tripPlaceWords,
  shortPlace,
  US_TERRITORIES,
  US_TRIP,
  type Country,
} from '../../src/engine/countries.ts'
import {
  CRUISE_TEXT,
  cruiseLines,
  cruisePlaces,
  cruisePlan,
  cruiseReminder,
  type CruiseAccount,
  type CruisePortGroup,
} from '../../src/engine/cruise.ts'
import {
  recordedText,
  subscriptionCredit,
  stalePicksText,
  subscriptionText,
} from '../../src/format/wallet.ts'
import {
  categoryResolution,
  merchantFamily,
  resolveMerchantById,
  resolvePlace,
  splitPurchaseText,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import { PaymentMethod, type Card, type Rule } from '../../src/schema/card.ts'
import { currentPicks } from '../../src/engine/link-codes.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { z } from 'zod'
import { IsoDate } from '../../src/schema/common.ts'
import {
  WALLET_VERSION,
  WalletSchema,
  type PastCard,
  type Wallet,
  type WalletCard,
} from '../../src/schema/wallet.ts'
import {
  comparePhonePurchase,
  whoPaysQuick,
  type PhonePurchaseRequest,
  type PhoneWhoPaysRequest,
} from './who-pays.ts'
import { decodeWhoPays, encodeWhoPays } from '../../src/engine/who-pays-link.ts'
import {
  otherName,
  personName,
  whoseCards,
} from '../../src/engine/who-pays-text.ts'
import { APP_STORE_URL } from '../../site/app-store.ts'
import {
  cardProtections,
  counterCoverage,
  coversIn,
  heldProtections,
  protectionFor,
  type ProtectionNote,
  rentalCompany,
  UNSAID_COVERAGE,
} from '../../src/engine/protections.ts'
import {
  billChoices,
  billsAudit,
  billsFeesText,
  type BillAssignment,
  type BillGroup,
  type BillsAudit,
} from '../../src/engine/bills.ts'
import { savedBills, type SavedBill } from '../../site/bills/saved.ts'
import { ratingDue } from './rating.ts'
import {
  answerDeals,
  dealsScreen as dealsScreenOf,
  dealNamed,
  dealStores,
  keepHeldDeals,
  savedDeals,
  saveShare,
  spokenDeals,
  type AnswerDeals,
  type DealCard,
  type DealsFilter,
  type DealsSaved,
  type DealsScreen,
  type SpokenDeals,
} from './deals.ts'
import {
  dealsFile,
  editDeal as editDealOf,
  type DealEdit,
  type DealsFile,
} from '../../src/engine/deals.ts'
import {
  lockPickFor,
  type LockCandidate,
  type LockPickResult,
} from './lock-pick.ts'
import {
  creditCatalog,
  onlineCreditAssumptions,
  paidChannel,
} from './pick-terms.ts'
import {
  namedExactly,
  watchCompact,
  watchPlaces,
  watchPlacesEach,
  watchTables,
  type WatchCompact,
  type WatchStore,
} from './watch-tables.ts'
import {
  countWatchHeld,
  settleWatchEstimate,
  watchPurchase as checkWatchPurchase,
  watchRoutes,
  watchWalletSaved,
  type WatchDelivery,
  type WatchPending,
  type WatchRoute,
  type WatchRouteDeps,
  type WatchSettle,
  type WatchToken,
  type WatchWalletState,
} from './watch-purchase.ts'
import { installURL } from './url.ts'

installURL()

let catalog: Catalog | null = null
let dataVersion = ''
let text: ReturnType<typeof cardText> | null = null
// The day earnrate.dev last checked each card's issuer pages, by card id,
// from the `checks` in its catalog-version.json.
let pageChecks: Record<string, string> = {}
// The `checks` object as stored, for its offer days (appOfferStatus).
let storedChecks: unknown = null
// The catalog as loaded, before withOfferChecks.
let ownCatalog: Catalog | null = null

// The catalog with the offer days of `checks` as its status file, so
// offerChecked dates an offer as the site does. Without them for this card
// data (an older version file, none yet, or days sent for a release not in
// use), offers keep their review dates.
function withOfferChecks(next: Catalog, version: string): Catalog {
  const checks = appOfferStatus(next.cards, storedChecks, version, localToday())
  return checks === null ? next : { ...next, checks }
}

// The `checks` object as the app stored it; anything else, or a day that
// isn't a string, is left out, so the page shows its review date as before.
// Its `offers` object (iPhone build 65 on) dates offers; older engines drop
// it with the other values that aren't strings.
export function useChecks(json: string): number {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    parsed = null
  }
  storedChecks = parsed
  if (ownCatalog !== null) {
    catalog = withOfferChecks(ownCatalog, dataVersion)
    text = null
  }
  pageChecks =
    typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).filter(
            (e): e is [string, string] => typeof e[1] === 'string',
          ),
        )
      : {}
  return Object.keys(pageChecks).length
}

// When a card was last checked against its issuer: the day its pages were
// last checked when that's a real day, not after today and not before its
// last full review (`last_verified`); otherwise that review.
export function cardChecked(
  card: Pick<Card, 'id' | 'last_verified'>,
  today: string,
): { day: string; pages: boolean } {
  const day = pageChecks[card.id]
  return day !== undefined &&
    IsoDate.safeParse(day).success &&
    day <= today &&
    day >= card.last_verified
    ? { day, pages: true }
    : { day: card.last_verified, pages: false }
}

// "Offer seen on American Express' page Dec 10, 2026." after a check, or
// "Per the bank's page as of Nov 4, 2026.", as earnrate.dev dates it.
function offerSeenLine(card: Card): string {
  const c = loaded()
  return `${capitalize(
    offerSeenText(
      offerChecked(card, c),
      card,
      c.issuers.find((i) => i.id === card.issuer),
    ),
  )}.`
}

// "Checked on American Express' pages Dec 1, 2026." (possessive(), as
// earnrate.dev writes it), or the review's "Checked against the bank's
// terms Nov 1, 2026."
function checkedText(card: Card, today: string): string {
  const { day, pages } = cardChecked(card, today)
  return pages
    ? `Checked on ${possessive(names().issuerName(card.issuer))} pages ${shortDate(day)}.`
    : `Checked against the bank's terms ${shortDate(day)}.`
}

function loaded(): Catalog {
  if (catalog === null) throw new Error('Load the catalog first.')
  return catalog
}

function names(): ReturnType<typeof cardText> {
  return (text ??= cardText(loaded()))
}

function cardOf(id: string): Card {
  const card = names().cards.get(id)
  if (!card) throw new Error(`Unknown card '${id}'.`)
  return card
}

// The wallet the app keeps on the phone, checked the same way the CLI and
// the site check theirs. One with nothing in it is no wallet; memberships
// and point values count, since they can be set before any card.
function walletOf(raw: unknown): Wallet | null {
  if (raw === null || raw === undefined) return null
  const wallet = WalletSchema.parse(raw)
  return wallet.cards.length === 0 &&
    (wallet.past_cards ?? []).length === 0 &&
    wallet.memberships.length === 0 &&
    Object.keys(wallet.valuations).length === 0 &&
    (wallet.skipped_issuers ?? []).length === 0
    ? null
    : wallet
}

const EMPTY: Wallet = {
  version: 1,
  valuations: {},
  memberships: [],
  cards: [],
}

const heldIds = (wallet: Wallet | null) =>
  new Set(wallet?.cards.map((c) => c.id) ?? [])

// How the app draws a card: its color, and whether it's light enough to need
// dark marks (src/format/card-art.ts decides both).
export type CardArt = { color: string; chip: string; light: boolean }

function artOf(id: string): CardArt {
  const color = cardColor(loaded(), id)
  return {
    color,
    chip: CARD_CHIP,
    light: cardArtTones(color).stripe === '#000',
  }
}

export type CardRow = {
  id: string
  name: string
  shortName: string
  // Where the short name can't fit without cutting a word: the cheat sheet
  // widgets' name ("AAdvantage Platinum" for the Citi / AAdvantage card).
  narrowName: string
  issuer: string
  fee: string
  art: CardArt
  held: boolean
}

function cardRow(id: string, held: Set<string>): CardRow {
  const { shortName, issuerName, feeLabel } = names()
  const card = cardOf(id)
  return {
    id,
    name: card.name,
    shortName: shortName(id),
    narrowName: narrowName(loaded(), id),
    issuer: issuerName(card.issuer),
    fee: feeLabel(id),
    art: artOf(id),
    held: held.has(id),
  }
}

const LINK_REFUSED = "Couldn't open this link"
const NO_CARDS_MATCH = 'No cards match these filters'
const CLEAR_FILTERS = 'Clear filters'
const PASS_FAILED = "Couldn't make the pass"

// The words the app's own screens need around the engine's answers.
export type Home = {
  quick: string[] // what each everyday pick searches, for Siri too
  // The Store tab's everyday picks: the cheat sheet row's label ("Flights
  // & travel") and what it searches ("Travel").
  everyday: { label: string; query: string }[]
  siriStores: SiriStore[]
  months: string[]
  welcome: {
    title: string
    lead: string
    privacy: string
    add: string
    skip: string
    art: CardArt[] // two of the common cards, drawn
  }
  nudge: { text: string; button: string }
  startNote: { yours: string; every: string }
  working: { setups: string } // while the slow answers are worked out
  // The titles of screens that work out their content as they open: a title
  // that comes with the content misses the push and pops in after it.
  titles: {
    travel: string
    phone: string
    rental: string
    whoPays: string
    bills: string
    bigPurchase: string
    changes: string
    spending: string
    dayOne: string
    dayOnePreview: string
  }
  held: string // a card in My wallet, marked in lists of every card
  noCards: string
  searchPrompt: string
  failed: Failed
  here: Here
  nudges: StoreNudges
  applePay: ApplePayText
  abroad: AbroadText
  outside: OutsideText
}

// Settings' row to earnrate outside the app: the widgets, the Card for
// Here control and Siri. The names are the widgets' and control's own
// (EarnrateWidgets.swift, BonusWidget.swift, CardForHereControl.swift) and
// each phrase is one of Intents.swift's with a store in it, which
// tests/ios-outside.test.ts checks.
export type OutsideText = {
  row: string
  title: string
  widgets: {
    title: string
    sheet: string
    bonus: string
    purchase: string
    lock: string // over the Lock Screen widget's picture
    how: string
  }
  control: { title: string; name: string; how: string }
  siri: { title: string; phrases: string[]; how: string }
}

const OUTSIDE_TEXT: OutsideText = {
  row: 'Widgets, Control Center and Siri',
  title: 'Outside the app',
  widgets: {
    title: 'Widgets',
    sheet: 'Cheat sheet',
    bonus: 'Welcome bonus',
    purchase: 'Card for a purchase',
    lock: 'Lock Screen',
    how: 'Touch and hold the Home Screen or Lock Screen, tap Edit or Customize, and search for earnrate.',
  },
  control: {
    title: 'Control Center',
    name: 'Card for here',
    how: 'In Control Center, tap +, then Add a Control, and search for earnrate.',
  },
  siri: {
    title: 'Siri',
    phrases: [
      'Which card at Costco in earnrate',
      'Best card at Target in earnrate',
      'Card for here in earnrate',
      'Start shopping in earnrate',
    ],
    how: 'Say one to Siri, with any store.',
  },
}

// Said above answers and Card for here while they rank for paying outside
// the U.S.: `named` once the phone has been found in another country (the
// app puts its name for {country}), `plain` when the person turned it on,
// which lasts 24 hours; `back` turns it off. A tap on the rest opens
// International travel.
export type AbroadText = {
  named: string
  plain: string
  // Under `plain`: when it turns itself off, the app's time for {time}.
  until: { today: string; tomorrow: string }
  back: string
  open: string
}

const ABROAD_TEXT: AbroadText = {
  named: 'Picks for {country}',
  plain: 'Picks for abroad',
  until: { today: 'Until {time}', tomorrow: 'Until {time} tomorrow' },
  back: "I'm in the U.S.",
  open: 'Opens the trip page',
}

// What a screen says when the engine couldn't answer it, with a button to
// ask again.
export type Failed = {
  retry: string
  answer: string
  change: string // a change to the saved wallet the engine refused
  notHeld: string
  link: string
  pastCards: string
  cards: string
  bonusRules: string
  compare: string
  settings: string
  about: string
  changes: string
  spending: string
  suggestion: string
  clear: string
  readOnly: string
}

const FAILED: Failed = {
  retry: 'Try again',
  answer: 'No answer',
  change: "Couldn't change My wallet",
  notHeld: 'Not in My wallet',
  link: LINK_REFUSED,
  pastCards: "Couldn't load your past cards",
  cards: "Couldn't load the cards",
  bonusRules: "Couldn't load the bonus rules",
  compare: "Couldn't compare these cards",
  settings: "Couldn't load your settings",
  about: "Couldn't load About earnrate",
  changes: "Couldn't load what changed",
  spending: "Couldn't save My spending",
  suggestion:
    "Couldn't save the suggestion. Review the amounts and tap Use again.",
  clear: "Couldn't clear logged totals. Please try again.",
  readOnly:
    "My spending is read only because the purchase log couldn't be opened.",
}

// Stores Siri learns by name for "Which card at <store> in earnrate": it
// matches only names the app hands it, never what was said. Each name is
// learned once per App Shortcut phrase and Apple caps an app near 1,000, so
// keep this near 40. Merchant ids only; none may say "apple" (ITMS-90626).
export const SIRI_STORE_IDS = [
  'target',
  'walmart',
  'costco',
  'amazon',
  'whole-foods',
  'trader-joes',
  'kroger',
  'safeway',
  'publix',
  'aldi',
  'sams-club',
  'starbucks',
  'mcdonalds',
  'chipotle',
  'chick-fil-a',
  'dunkin',
  'cvs',
  'walgreens',
  'home-depot',
  'lowes',
  'best-buy',
  'ikea',
  'tj-maxx',
  'macys',
  'sephora',
  'uber',
  'uber-eats',
  'lyft',
  'doordash',
  'instacart',
  'delta',
  'united',
  'american-airlines',
  'southwest',
  'marriott',
  'hilton',
  'hyatt',
  'airbnb',
  'shell',
  'chevron',
] as const

// A store's name as searched, and the shorter names people say for it
// ("Home Depot" for The Home Depot): an alias made of words from the name.
export type SiriStore = { name: string; also: string[] }

const spokenWord = (w: string) => w.toLowerCase().replace(/[^a-z0-9+&-]/g, '')

// A name as Siri may write down what was said, without the punctuation:
// "Sams Club" for Sam's Club, "Chick fil A" for Chick-fil-A.
const plainSpoken = (name: string) =>
  name.replace(/['’.]/g, '').replace(/-/g, ' ').replace(/\s+/g, ' ').trim()

function siriStores(): SiriStore[] {
  const { seed, overrides } = loaded().merchants
  const byId = new Map([...seed, ...overrides].map((m) => [m.id, m]))
  return SIRI_STORE_IDS.flatMap((id) => {
    const m = byId.get(id)
    if (!m) return []
    const words = m.name.split(/\s+/)
    const also = m.aliases.flatMap((alias) => {
      const said = alias.split(/\s+/).map(spokenWord)
      const kept = words.filter((w) => said.includes(spokenWord(w)))
      return kept.length === said.length && kept.length < words.length
        ? [kept.join(' ')]
        : []
    })
    const spoken = [...also, ...[m.name, ...also].map(plainSpoken)]
    return [
      {
        name: m.name,
        also: [...new Set(spoken)].filter((s) => s !== m.name),
      },
    ]
  })
}

// A row for a kind of purchase opens under its own label ("Flights &
// travel"), so the answer's title matches the row; a store row searches
// the store.
const rowQuery = (item: CheatSheetItem) =>
  'category' in item ? item.label : quickPickText(item)

// What the store tab shows before anything is typed: the everyday purchases
// as quick picks; and the first-launch welcome.
// `ios` is the phone's iOS version (its first number), for words that
// follow Apple's screens.
export function home(request: { ios?: number } = {}): Home {
  return {
    quick: EVERYDAY_PURCHASES.map(quickPickText),
    everyday: EVERYDAY_PURCHASES.map((item) => ({
      label: item.label,
      query: rowQuery(item),
    })),
    siriStores: siriStores(),
    months: MONTH_NAMES,
    welcome: {
      title: 'earnrate',
      lead: 'Know which card to use at every store, and why.',
      privacy:
        "Your cards stay on this phone, with a copy in your own iCloud if it's on. You don't need an account, and earnrate never asks for a card number.",
      add: 'Add my cards',
      skip: 'Check a store',
      art: ['chase-sapphire-preferred', 'amex-gold']
        .filter((id) => names().cards.has(id))
        .map(artOf),
    },
    nudge: {
      text: 'Add your cards for answers from your own wallet.',
      button: 'Add my cards',
    },
    startNote: {
      yours:
        'Answers rank the cards in My wallet. You can switch to every card on any answer.',
      every: 'Answers cover every card earnrate knows until you add yours.',
    },
    working: { setups: BEST_SETUPS_WORKING },
    titles: {
      travel: TRIP.title,
      phone: SITUATIONS.phone,
      rental: SITUATIONS.rental,
      whoPays: WHO_PAYS_TITLE,
      bills: BILLS.title,
      bigPurchase: BIG_PURCHASE.title,
      changes: WHAT_CHANGED.title,
      spending: MY_SPENDING.title,
      dayOne: DAY_ONE.title,
      dayOnePreview: DAY_ONE.previewTitle,
    },
    held: ANSWER_LABELS.held,
    noCards: 'No cards yet',
    searchPrompt: 'Store or category',
    failed: FAILED,
    here: here(),
    nudges: storeNudges(),
    applePay: applePayText(request.ios),
    abroad: ABROAD_TEXT,
    outside: OUTSIDE_TEXT,
  }
}

export type Suggestion = {
  text: string
  // 'search' is the row for text that matches nothing: a tap asks it as
  // typed, which answers a store earnrate doesn't know.
  kind: 'store' | 'place' | 'search'
  // With an amount typed ("Hertz 200"): what a tap asks, "Hertz $200",
  // and the row, "Hertz · $200".
  query: string
  label: string
  deal?: true // a store known only from a saved deal
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9+]+/g, ' ')
    .trim()

// Stores and kinds of places that match what's typed so far, as the site's
// search box suggests them. An exact store alias precedes a partial name;
// otherwise names come before aliases. Never inside a word ("irs" isn't First
// Watch).
// `deals`: the saved deals, whose stores go below the ones earnrate knows.
export function suggest(request: {
  query: string
  limit?: number
  deals?: unknown
  today?: string
}): {
  suggestions: Suggestion[]
} {
  const c = loaded()
  const typed = splitPurchaseText(c, request.query)
  const asked = fold(typed.amount === null ? request.query : typed.merchant)
  if (asked === '') return { suggestions: [] }
  const amount = typed.amount === null ? null : money(typed.amount)
  const candidates: {
    text: string
    kind: Suggestion['kind']
    terms: string[]
  }[] = [
    ...c.categories
      .filter((cat) => cat.id !== 'other')
      .map((cat) => ({
        text: cat.name,
        kind: 'place' as const,
        terms: [cat.name, ...cat.aliases],
      })),
    ...[...c.merchants.overrides, ...c.merchants.seed].map((m) => ({
      text: m.name,
      kind: 'store' as const,
      terms: [m.name, ...m.aliases],
    })),
  ]
  const atWord = (t: string) => t.startsWith(asked) || t.includes(` ${asked}`)
  const score = ({
    kind,
    terms,
  }: (typeof candidates)[number]): number | null => {
    const [name = '', ...aliases] = terms.map(fold)
    if (name === asked) return -2
    if (kind === 'store' && aliases.includes(asked)) return -1
    if (name.startsWith(asked)) return 0
    if (atWord(name)) return 1
    if (aliases.some((a) => a.startsWith(asked))) return 2
    if (aliases.some(atWord)) return 3
    return null
  }
  const seen = new Set<string>()
  const scored = candidates
    .flatMap((s) => {
      const n = score(s)
      return n === null ? [] : [{ ...s, n }]
    })
    .sort(
      (a, b) =>
        a.n - b.n ||
        a.text.length - b.text.length ||
        a.text.localeCompare(b.text),
    )
    .filter((s) => {
      const key = s.text.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  const limit = request.limit ?? 8
  const asSuggestion = (text: string, kind: Suggestion['kind']) => ({
    text,
    kind,
    query: amount === null ? text : `${text} ${amount}`,
    label: amount === null ? text : `${text}\u00a0·\u00a0${amount}`,
  })
  const withDeals =
    request.deals === undefined || scored.length >= limit
      ? []
      : dealStores(
          request.deals,
          amount === null ? request.query : typed.merchant,
          request.today ?? localToday(),
          limit - scored.length,
          (store) => namedStore(c, store) !== null,
        ).map((text) => ({
          ...asSuggestion(text, 'store'),
          deal: true as const,
        }))
  if (scored.length === 0) {
    const typed = request.query.trim()
    return {
      suggestions: [
        ...withDeals,
        {
          text: typed,
          kind: 'search',
          query: typed,
          label: `Search for “${typed}”`,
        },
      ],
    }
  }
  return {
    suggestions: [
      ...scored.map((s) => asSuggestion(s.text, s.kind)),
      ...withDeals,
    ].slice(0, limit),
  }
}

export type AnswerRow = {
  rank: number
  card: CardRow
  rate: string
  earned: string | null // "$8.00", with an amount
  // Why a card with a lower rate sits above a higher one: "$75 credit
  // left", for a credit that pays here once enrolled.
  tag: string | null
  reason: string // the matched rule, short: "4x Amex Membership Rewards at supermarkets"
  // "Only for hotels booked through Capital One Travel.": the rate holds
  // only there, so it stays in sight.
  site: string | null
  lines: string[] // what earning it takes, a credit to use, the fee
  warnings: string[]
  why: string[] // the engine's full reasoning
}

export type CreditRow = {
  card: CardRow
  credit: string // its id, for marking it enrolled
  amount: string // "$75 back"
  text: string
  // "I've enrolled", on a held card whose credit isn't marked set up.
  enroll: string | null
}

// "Or Amex Platinum, if you've enrolled its Lululemon credit", with a tap
// that marks it enrolled the way its card settings' tile does.
export type EnrollRow = {
  cardId: string
  credit: string
  text: string
  button: string // "I've enrolled"
}

// The tap under an "if you've enrolled" line, in the issuer's word.
const DONE_WORD = {
  enroll: 'enrolled',
  activate: 'activated',
  'opt in': 'opted in',
} as const

function enrolledButton(c: Catalog, cardId: string, creditId: string): string {
  const s = creditSetup(c, cardId, creditId)
  if (s.with !== null)
    return `I've ${s.verb === 'opt in' ? 'opted in to' : DONE_WORD[s.verb]} ${s.with}`
  return s.verb === 'activate'
    ? "I've activated it"
    : `I've ${DONE_WORD[s.verb]}`
}

// Cell phone protection or rental car coverage under an answer, as the
// site's Protections shows it: the kind and its cards in one line, the
// engine's sentence and each card's terms one tap away.
// When the row names a card other than the pick, the line is that card
// alone and `trade` what paying with it gives up; its cap is in the text.
export type ProtectionRow = {
  kind: ProtectionNote['kind']
  label: string // "Primary rental car coverage"
  line: string // "Chase Sapphire Preferred, up to $60,000", or "Gold, Platinum +3"
  trade: string | null // "Earns $3.00 less here", "Earns 1% here, not 2%"
  text: string
  cards: string[] // "Amex Gold · secondary · up to $50,000", with more than one
}

const PROTECTIONS_SHOWN = 2

// What paying with the covered card instead of the pick gives up, as a
// figure: dollars with an amount, else the two rates.
function protectionTrade(
  p: ProtectionNote,
  ranked: RankedCard[],
  pickId: string | null,
): string | null {
  if (p.trade === null) return null
  const { less } = p.trade
  if (less !== null)
    return Math.abs(less) < HALF_CENT
      ? 'Earns the same here'
      : `Earns ${dollarsAndCents(Math.abs(less))} ${less > 0 ? 'less' : 'more'} here`
  const covered = ranked.find((r) => r.cardId === p.trade?.cardId)
  const pick = ranked.find((r) => r.cardId === pickId)
  if (covered === undefined || pick === undefined) return null
  const a = covered.effectiveReturnPct
  const b = pick.effectiveReturnPct
  if (Math.abs(a - b) <= EPSILON) return 'Earns the same here'
  return capitalize(
    costsBelowZero(a) === costsBelowZero(b)
      ? `${earnsWords(a)} here, not ${returnWords(b).replace(/^costs /, '')}`
      : `${earnsWords(a)} here, ${names().shortName(pick.cardId)} ${earnsWords(b)}`,
  )
}

// "Active Cash also earns 2% here." says again what the tied card's own
// row under the pick says; why the pick wins the tie stays.
const TIED_RATE = /^.+ also (?:earns?|costs?) \S+ here\.(?: (.+))?$/
const withoutTiedRate = (note: string): string[] => {
  const tie = TIED_RATE.exec(note)
  if (tie === null) return [note]
  return tie[1] === undefined ? [] : [tie[1]]
}

function protectionRows(
  notes: ProtectionNote[],
  ranked: RankedCard[] = [],
  pickId: string | null = null,
): ProtectionRow[] {
  const { shortName } = names()
  return notes.map((p) => {
    const mixed = p.cards.some((x) => x.coverage !== p.coverage)
    const [first] = p.cards
    const trade = protectionTrade(p, ranked, pickId)
    const line =
      p.trade !== null && first
        ? shortName(first.cardId)
        : (p.cards.length === 1 || mixed) && first
          ? [shortName(first.cardId), protectionTerms(p.kind, first)]
              .filter((x) => x !== '')
              .join(', ')
          : `${p.cards
              .slice(0, PROTECTIONS_SHOWN)
              .map((x) => shortName(x.cardId))
              .join(
                ', ',
              )}${p.cards.length > PROTECTIONS_SHOWN ? ` +${String(p.cards.length - PROTECTIONS_SHOWN)}` : ''}`
    return {
      kind: p.kind,
      label: protectionLabel(p.kind, p.coverage),
      line,
      trade,
      text: p.text,
      cards: p.cards.length > 1 ? protectionList(p, mixed, pickId) : [],
    }
  })
}

// An opened row's cards under a lead-in, each "Name · secondary · up to
// $X. Its note." The card the text is about, under a pick, is left out
// when the text already says all there is about it.
function protectionList(
  p: ProtectionNote,
  mixed: boolean,
  pickId: string | null,
): string[] {
  const c = loaded()
  const { shortName } = names()
  const entries = p.cards.map((x, i) => {
    // The first card's note already ends the text above the list.
    const own = protectionNote(c, p.kind, x.cardId)
    const note = i === 0 && own !== null && p.text.includes(own) ? null : own
    const terms = protectionTerms(p.kind, x)
    const unsaid = mixed && x.coverage === null
    const said =
      i === 0 &&
      pickId !== null &&
      terms === '' &&
      note === null &&
      !unsaid &&
      p.text.includes(shortName(x.cardId))
    // A card whose coverage type isn't on file says so, never reading as
    // one with no coverage. The type goes before a note, which can lean on
    // it ("secondary. That's for rentals in the U.S.").
    const parts = [
      unsaid
        ? `${shortName(x.cardId)} has it, but ${UNSAID_COVERAGE}`
        : shortName(x.cardId),
      ...(x.coverage !== null && (mixed || note !== null) ? [x.coverage] : []),
      terms,
    ].filter((y) => y !== '')
    return {
      said,
      line: `${parts.join(' · ')}${note === null ? '' : `. ${note}`}`,
    }
  })
  const lines = entries.filter((e) => !e.said).map((e) => e.line)
  if (lines.length === 0) return []
  const lead = entries.some((e) => e.said)
    ? 'Your other cards with it:'
    : 'Cards with it:'
  return [lead, ...lines]
}

const ASSUMES_TITLE = 'How this is worked out'
const MEMBERS_TITLE = 'With a membership'

const AMOUNT_ASK = {
  label: 'Amount',
  title: 'How much?',
  done: 'Done',
  clear: 'No amount',
}

export type Answer = {
  title: string // the store or kind of place, once
  subtitle: string | null // "$80 · Ranks purchases at supermarkets."
  // The same on screen: the amount, and the category it ranks as a chip
  // with what doesn't count a tap away.
  amount: string | null
  // The amount chip: "Amount" with none, and its keypad sheet.
  amountAsk: typeof AMOUNT_ASK
  scopeChip: { category: string; label: string; info: string | null } | null
  scope: 'yours' | 'every'
  canChooseScope: boolean // only with cards saved
  scopeNote: string | null
  // The part of the note a tap acts on: with no cards saved, it opens
  // adding them.
  scopeAdd: string | null
  pick: {
    cardId: string
    label: string // "Use" for your card, "Best card" from every card
    name: string
    narrowName: string // where name can't fit on the drawn card
    detail: string
    reason: string
    compact: ReturnType<typeof compactPick>
    ends: string | null // "This rate runs through Dec 31", for a rotating or promotional rate
    // "Not with Apple Pay or PayPal": ways of paying that lose the rate,
    // while the person hasn't said how they're paying.
    notWith: string | null
    // The pick's travel site, as `AnswerRow.site`.
    site: string | null
    // "Booked direct or at the hotel: Chase Sapphire Preferred, 2%.", or
    // for a named hotel or airline, "Booked through Chase Travel instead,
    // …": what to use the other way of booking.
    siteLines: string[]
    // A credit at the pick's travel site, named on a tap that says what
    // it pays and that the rate is counted on the whole booking.
    siteCredit: { label: string; lines: string[] } | null
    // Why a welcome bonus puts this card over a better earner, shown with
    // the rate it explains rather than among the notes.
    because: string | null
    warnings: string[]
    art: CardArt
    // A saved card other than the everyday one (the cheat sheet's
    // Everything else) that earns more than it here: when the app may ask
    // for a rating.
    beatsEveryday: boolean
  } | null
  // "None of your cards work here.", in the pick's place.
  verdict: string | null
  // On a tax payment, what the pick nets after the IRS card fee, as the
  // callouts say it; Siri shows it in place of the category's scope.
  taxFee: string | null
  // The whole answer when a held card leads on its credit (no amount
  // given) or Uber Cash pays some of it, for Siri; the pick shows it in
  // parts.
  lead: string | null
  // What paying with the pick gives up at this store (DashPass), for Siri;
  // the callouts have them too.
  perks: string[]
  protections: ProtectionRow[]
  // "Pay this every month?" on a bill, opening Bills with it picked.
  bill: { key: string; label: string } | null
  enroll: EnrollRow[]
  callouts: string[]
  // The callouts on cards a store doesn't take ("Costco takes only Visa
  // in-store. Can't use: Amex Gold."), for Siri's shorter answer, and
  // their reasons alone ("Costco takes only Visa in-store.").
  accepts: string[]
  acceptsWhy: string[]
  creditsTitle: string
  credits: CreditRow[]
  rankingTitle: string | null
  rows: AnswerRow[] // the ranking after the pick
  more: number // ranked cards not shown until asked
  moreLabel: string | null
  footer: string[]
  // The footer on screen: cards that need a membership as rows, perks as
  // short lines, and the rest under `assumesTitle`, a tap away.
  memberRows: { membership: string; card: CardRow; rate: string }[]
  membersTitle: string
  perkLines: string[]
  assumes: string[]
  assumesTitle: string
  // What kind of place an unknown store is, to answer for that instead.
  kinds: {
    // For a store not known at all, or the kind the person said it is
    // ("You said this is a toy and hobby store."), or guessed from its name.
    lead: string | null
    confirm: string | null // only for a guess: keeps it as the person's pick
    prompt: string
    quick: { key: string; label: string }[]
    moreLabel: string
    more: { key: string; label: string }[]
    clear: string
  } | null
  kind: string | null
  // How the purchase is paid, one quiet menu: the site's This purchase.
  purchase: PurchaseOptions
  // "I used it" on the saved cards ranked here, with a saved wallet and a
  // store earnrate can tell the caps of.
  record: RecordAsk | null
  // Only when the request has saved deals and one is at this store. Every
  // other field is what it is without them.
  deals?: AnswerDeals<CardArt>
  labels: {
    yours: string
    every: string
    why: string
    cardPage: string
    held: string
  }
}

// A held card's credit that needs setting up and isn't marked done.
function unenrolled(
  wallet: Wallet | null,
  cardId: string,
  creditId: string,
): boolean {
  const h = wallet?.cards.find((x) => x.id === cardId)
  const credit = cardOf(cardId).credits.find((x) => x.id === creditId)
  return (
    h !== undefined &&
    credit !== undefined &&
    credit.enroll === true &&
    !creditConfirmed(credit, h)
  )
}

const reasonsOf = (excluded: { reason: string }[]) => [
  ...new Set(excluded.map((e) => e.reason)),
]

export type PurchaseOptions = {
  title: string
  summary: string // what the menu shows: "This purchase", or what's set
  active: boolean
  payingTitle: string
  paying: { id: PaymentMethod | null; label: string }[]
  payment: PaymentMethod | null
  abroadLabel: string
  abroad: boolean
  // "With Apple Pay? Amex Gold earns 4x here.": one tap sets it.
  hints: { payment: PaymentMethod; text: string }[]
}

export type RecordAsk = {
  label: string
  cards: string[] // card ids it's offered on
  title: string
  lead: string
  amountLabel: string
  amount: number | null // from the search ("Whole Foods $80")
  button: string
  undo: string
  undone: string
  details: string // opens the full sentence under the short line
}

// The menu's own word for paying with the card itself. The site keeps
// "Card": its segmented control has no room for more at phone width.
const CARD_ITSELF = 'Card (tap or swipe)'

function purchaseOptions(
  payment: PaymentMethod | null,
  abroad: boolean,
  hints: { cardId: string; payment: PaymentMethod; earn: string }[],
): PurchaseOptions {
  const { shortName } = names()
  const set = [
    ...(payment === null
      ? []
      : PAYING_CHOICES.filter((p) => p.value === payment).map((p) => p.label)),
    ...(abroad ? [capitalize(ABROAD_WORDS)] : []),
  ]
  return {
    title: THIS_PURCHASE,
    summary: set.length === 0 ? THIS_PURCHASE : set.join(' · '),
    active: set.length > 0,
    payingTitle: PAYING_WITH,
    paying: PAYING_CHOICES.map((p) => ({
      id: p.value,
      label: p.value === 'card' ? CARD_ITSELF : p.label,
    })),
    payment,
    abroadLabel: ABROAD_LABEL,
    abroad,
    hints: hints.map((h) => ({
      payment: h.payment,
      text: payingHintText(h.payment, shortName(h.cardId), h.earn),
    })),
  }
}

function recordAsk(
  wallet: Wallet | null,
  m: MerchantResolution,
  amount: number | null,
  problems: string[],
): RecordAsk | null {
  if (!wallet || wallet.cards.length === 0 || problems.length > 0) return null
  if (m.source === 'none') return null
  return {
    label: 'I used it',
    cards: wallet.cards.map((h) => h.id),
    title: 'I used it',
    lead: "Adds it to what you've spent on this card, so earnrate can keep track of its bonus limits, welcome bonus and credits.",
    amountLabel: 'Amount',
    amount,
    button: 'Record it',
    undo: 'Undo',
    undone: 'Taken back out of My wallet.',
    details: 'Details',
  }
}

const TOP = 8

// The engine's way-of-paying note ends by asking Claude's user to say how
// they're paying; in the app it's a pick.
const PAYING_ASK = (() => {
  const line = paymentUnknownText('', 'card', '', '')
  return line.slice(line.lastIndexOf('. ') + 2)
})()
const PAYING_PICK = `Pick it under ${THIS_PURCHASE} to count it.`

// "as a streaming service, bought online", for a place's detail line.
function countsAs(c: Catalog, m: MerchantResolution): string {
  const as = categoryAs(c, m.category)
  return onlineAssumption(c, m, null) !== null && !as.includes('online')
    ? `${as}, bought online`
    : as
}

function titleOf(c: Catalog, m: MerchantResolution): string {
  if (m.source === 'category') return categoryTitle(c, m)
  return m.source === 'none' ? `“${m.input}”` : m.resolvedName
}

const shortReason = (r: RankedCard, today: string): string =>
  shortReasonOf(loaded(), cardOf(r.cardId), r, today)

// A rotating or promotional rate says when it ends, as the site does.
function rateEnds(cardId: string, ruleId: string | null): string | null {
  const ends = cardOf(cardId).rules.find((x) => x.id === ruleId)?.valid_to
  return ends === undefined ? null : shortDate(ends)
}

function endsLine(cardId: string, ruleId: string | null): string | null {
  const ends = rateEnds(cardId, ruleId)
  return ends === null ? null : `This rate runs through ${ends}`
}

// The engine's travel-site notes that go with the pick: the card booked
// direct under a pick that needs its site, and for a named hotel, airline
// or rental company the site booking that earns more.
const isSiteLine = (note: string) =>
  note.startsWith('Booked direct') || / through .+ instead, /.test(note)

// A credit at the card's travel site (Venture X's $300 at Capital One
// Travel): what it pays and that the rate counts on the whole booking, as
// the engine says them, under its name and amount.
function siteCreditOf(
  c: Catalog,
  r: Pick<RankedCard, 'cardId' | 'cardName' | 'through'>,
  today: string,
  country: string,
): { label: string; lines: string[] } | null {
  if (!r.through) return null
  const card = cardOf(r.cardId)
  const [credit] = siteCredits(c, card, r.through.merchantId, today, country)
  const said = siteCreditLines(
    c,
    card,
    names().shortName(r.cardId),
    r.through.merchantId,
    today,
    country,
  )
  if (!credit || !said) return null
  return {
    label: `${money(credit.amount)} ${r.through.site} credit`,
    lines: [said.note, said.assumption],
  }
}

// Every way the engine may have said a card's site credit (its checkout
// label or its short name), to keep them out of the answer's notes.
function siteCreditSaid(
  c: Catalog,
  r: Pick<RankedCard, 'cardId' | 'cardName' | 'through'> | undefined,
  today: string,
  country: string,
): Set<string> {
  if (!r?.through) return new Set()
  const card = cardOf(r.cardId)
  return new Set(
    [r.cardName, shortCardName(card.name), names().shortName(r.cardId)].flatMap(
      (name) => {
        const said = r.through
          ? siteCreditLines(c, card, name, r.through.merchantId, today, country)
          : null
        return said ? [said.note, said.assumption] : []
      },
    ),
  )
}

// A card's return where it's the figure people read, never with a minus:
// abroad, a foreign transaction fee can outweigh what a card earns, and
// that reads "Costs 1%" ("costs 1%" inside a line).
function returnFigure(n: number, inLine = false): string {
  if (n >= -EPSILON) return pct(Math.max(n, 0))
  return `${inLine ? 'costs' : 'Costs'} ${pct(-n)}`
}

// A held card's figure in a row: its rewards spendable only at another
// brand read "1.5% · REI only" in place of "0%".
const rowFigure = (
  n: number,
  brandOnly: { short: string } | undefined,
  inLine = false,
): string => rankedFigure(n, brandOnly, (x) => returnFigure(x, inLine))

// What one purchase earns beside its return: a cost reads as a plain
// amount, since the return beside it already says "Costs".
const earnedFigure = (n: number | null) =>
  n === null ? null : dollarsAndCents(Math.abs(n))

// The answer's headline detail ("2% back, about $4.00"), or what the card
// costs when its foreign fee outweighs what it earns.
function answerDetail(
  n: number,
  earned: number | null,
  credit: Parameters<typeof verdictDetail>[2],
): string {
  if (n >= -EPSILON) return verdictDetail(n, earned, credit)
  return [
    returnFigure(n),
    ...(earned === null ? [] : [`about ${dollarsAndCents(Math.abs(earned))}`]),
    ...(credit?.dollars ? [`plus ${creditPlus(credit, credit.dollars)}`] : []),
  ].join(', ')
}

function everyRow(
  e: ExploreEntry,
  rank: number,
  held: Set<string>,
  today: string,
  country: string,
): AnswerRow {
  const { requirementLines, issuerName, feeLabel } = names()
  return {
    rank,
    card: cardRow(e.cardId, held),
    rate: returnFigure(e.effectiveReturnPct),
    earned: earnedFigure(e.earned),
    tag: null,
    reason: shortReason(e, today),
    site: e.reminder ?? null,
    lines: [
      ...requirementLines(
        e.cardId,
        e.requirements,
        rateEnds(e.cardId, e.matchedRule),
      ),
      ...(siteCreditOf(loaded(), e, today, country)?.lines.slice(0, 1) ?? []),
      `${issuerName(e.issuer)} · ${feeLabel(e.cardId, { membership: e.needsMembership !== null })}`,
    ],
    warnings: e.warnings,
    why: e.reasoning.filter((line) => line !== e.reminder),
  }
}

function yourRow(
  r: RankedCard,
  rank: number,
  held: Set<string>,
  today: string,
  country: string,
  enrollable: Set<string>,
): AnswerRow {
  const ends = endsLine(r.cardId, r.matchedRule)
  const leads = r.leadsOnCredit && r.credit?.left != null
  return {
    rank,
    card: cardRow(r.cardId, held),
    rate:
      leads && r.credit?.left != null
        ? creditLeftFigure(r.credit.left, r.credit.called)
        : rowFigure(r.effectiveReturnPct, r.brandOnly),
    earned: leads || r.brandOnly ? null : earnedFigure(r.earned),
    tag:
      enrollable.has(r.cardId) && r.credit?.left != null
        ? creditLeftFigure(r.credit.left, r.credit.called)
        : null,
    reason: shortReason(r, today),
    site: r.reminder ?? null,
    lines: [
      ...(r.credit
        ? [
            leads
              ? creditLeadLine(r.credit)
              : creditShort(r.credit, r.credit.dollars),
          ]
        : []),
      ...(ends === null ? [] : [ends]),
      ...(siteCreditOf(loaded(), r, today, country)?.lines.slice(0, 1) ?? []),
    ],
    warnings: r.warnings,
    why: r.reasoning.filter((line) => line !== r.reminder),
  }
}

// The saved card the cheat sheet puts on Everything else, and whether the
// pick earns more than it at this store.
function beatsEveryday(
  c: Catalog,
  wallet: Wallet,
  ranked: RankedCard[],
  pick: RankedCard,
  today: string,
): boolean {
  const other = categoryResolution(c, 'other', null)
  const rec = recommend(
    c,
    wallet,
    {
      merchant: other.input,
      amount: null,
      channel: null,
      date: today,
      country: 'US',
    },
    other,
    { credits: false },
  )
  const everyday = rec.decision ? rec.ranked[0]?.cardId : undefined
  if (everyday === undefined || everyday === pick.cardId) return false
  const own = ranked.find((r) => r.cardId === everyday)
  return (
    own !== undefined &&
    pick.effectiveReturnPct - own.effectiveReturnPct > EPSILON
  )
}

const ANSWER_LABELS = {
  yours: 'Your cards',
  every: 'Every card',
  why: 'Why',
  cardPage: 'Card page',
  held: 'Yours',
}

// Must stay a piece of EVERY_CARD_NOTE: the app finds it there to tint it.
const EVERY_CARD_ADD = 'Add yours in My wallet'

function compactPick(
  c: Catalog,
  result: Parameters<typeof answerWording>[1],
  winner: RankedCard | undefined,
  country: string,
) {
  const { merchant } = result
  if (
    !winner ||
    (winner.currency !== 'cash' && !('bonus' in result && result.bonus)) ||
    country !== 'US' ||
    merchant.category.split('.')[0] === 'travel' ||
    merchant.bookedVia.length ||
    merchant.bookedThrough ||
    merchant.source === 'none' ||
    merchant.source === 'llm' ||
    winner.milestoneBonus ||
    winner.credit ||
    winner.reminder ||
    winner.brandOnly ||
    result.taxNet ||
    result.categoryNote ||
    result.perks.length ||
    result.protections.length ||
    billFor(c, merchant) ||
    ('decision' in result &&
      (result.creditLead || result.balance || result.ifEnrolled.length))
  )
    return null

  const wording = answerWording(c, result)
  const conditions = visibleConditions(c, merchant, winner, wording)
  if (conditions.length > 1 || conditions.some((line) => line.length > 120))
    return null
  const { title, rule, evidence, confidence, bonus } = wording.details
  return {
    explanation: { title, rule, evidence, confidence, bonus },
    conditions,
    bonusLead: wording.welcomeBonus
      ? [wording.welcomeBonus.lead, wording.welcomeBonus.alternativeConditions]
          .filter(Boolean)
          .join(' ')
      : null,
  }
}

const payingName = (payment: PaymentMethod) => {
  const phrase = PAYMENT_PHRASES[payment]
  return phrase.startsWith('with ')
    ? phrase.slice('with '.length)
    : (PAYING_CHOICES.find((p) => p.value === payment)?.label ?? phrase)
}

// `paidWith`: the pick's card ranked again as paid that way, since another
// of its rules can earn the same however it's paid.
function notWithLine(
  c: Catalog,
  winner: RankedCard,
  payment: PaymentMethod | null,
  conditions: readonly string[],
  paidWith: (payment: PaymentMethod) => RankedCard | undefined,
): string | null {
  if (payment !== null) return null
  const rule = c.cards
    .find((card) => card.id === winner.cardId)
    ?.rules.find((x) => x.id === winner.matchedRule)
  const lost = PaymentMethod.options.filter(
    (p) =>
      rule?.exclude?.payment?.includes(p) &&
      (paidWith(p)?.effectiveReturnPct ?? 0) <
        winner.effectiveReturnPct - EPSILON,
  )
  if (lost.length === 0) return null
  const names = lost.map(payingName)
  const said = conditions.some(
    (line) =>
      rule?.note?.includes(line) && names.every((name) => line.includes(name)),
  )
  return said ? null : `Not with ${listed(names, 'or')}`
}

function visibleConditions(
  c: Catalog,
  merchant: MerchantResolution,
  winner: RankedCard,
  wording: ReturnType<typeof answerWording>,
) {
  const rule = c.cards
    .find((card) => card.id === winner.cardId)
    ?.rules.find((rule) => rule.id === winner.matchedRule)
  const storeNamed =
    merchant.merchantId !== null &&
    rule?.named?.earning?.includes(merchant.merchantId)
  const shown = new Set(winner.warnings)
  if (rule?.valid_to) shown.add(`Through ${shortDate(rule.valid_to)}.`)
  const note = rule?.note
  if (
    storeNamed &&
    rule?.named?.not_earning?.length &&
    rule.exclude?.categories?.length &&
    note &&
    wording.details.rule.some((line) => line.includes(note))
  )
    shown.add(note)
  return [
    ...new Set([
      ...wording.conditions,
      ...wording.details.assumptions.filter(
        (line) =>
          line.startsWith('Assumes an online') ||
          line.startsWith('Assumes an in-store'),
      ),
    ]),
  ].filter((line) => !shown.has(line))
}

type AnswerRequest = Omit<PhonePurchaseRequest, 'channel' | 'country'> & {
  wallet?: unknown
  scope?: 'yours' | 'every'
  all?: boolean
  // The deals file as `saveDeals` returned it.
  deals?: unknown
}

function preparePhonePurchase(
  c: Catalog,
  request: PhonePurchaseRequest,
  today: string,
) {
  const typed =
    request.whole === true
      ? { merchant: request.query.trim(), amount: null }
      : splitPurchaseText(c, request.query)
  const chosen = request.amount
  const asked =
    typeof chosen === 'number' && Number.isFinite(chosen)
      ? {
          ...typed,
          amount: chosen > 0 ? Math.round(chosen * 100) / 100 : null,
        }
      : typed
  const kinds = placeKinds(c)
  const kindKey = request.kind ?? null
  const kindCategory =
    kindKey === null
      ? null
      : ([...kinds.quick, ...kinds.more].find((k) => k.key === kindKey)
          ?.category ?? null)
  const channel = request.channel ?? null
  const appleKind = request.appleKind ?? null
  const byName = resolvePlace(
    c,
    asked.merchant,
    channel,
    kindCategory ?? applePlaceKind(appleKind, appleCategory(c, appleKind)),
  )
  const asKind = withCallerCategory(byName, kindCategory, c)
  // The kind took the place of how the name reads: an unknown name, or a
  // word for another kind of place ("Cafe" picked as a supermarket).
  const kindApplied = asKind !== byName
  const kindFrom = kindKey === null ? null : (request.kindFrom ?? null)
  const guess = kindFrom === 'guess' && kindApplied
  // The comparison engine resolves the bill again to validate its channel.
  const withChannel =
    asKind.source === 'category' &&
    channel !== null &&
    asKind.channel !== channel
      ? categoryResolution(c, asKind.category, channel)
      : asKind
  const resolved: MerchantResolution = guess
    ? { ...withChannel, confidence: 'low' }
    : withChannel
  const payment = request.payment ?? null
  const country = request.country ?? (request.abroad === true ? ABROAD : 'US')
  const abroad = country !== 'US'
  // A kind of travel counts each card's own travel site, and a named hotel
  // or airline says what its site would earn. Card for here (a place from
  // Maps) and a kind tapped for a store earnrate doesn't know are paid at
  // the desk, so they stay booked direct; the engine keeps abroad direct.
  const travelSites = request.whole !== true && kindKey === null
  const purchase = {
    merchant: asKind === withChannel ? asked.merchant : withChannel.input,
    amount: asked.amount,
    channel,
    date: today,
    country,
    payment,
  }
  return {
    asked,
    kinds,
    kindKey,
    kindFrom,
    kindApplied,
    guess,
    resolved,
    payment,
    abroad,
    travelSites,
    paid: paidChannel(
      c,
      purchase,
      resolved,
      request.counter ?? request.whole === true,
    ),
    countryAsAsked: placedPurchase({ country }, byName).country,
    purchase,
  }
}

// The ranking behind the answer's pick from the person's own cards; the
// Watch and the Lock Screen check theirs against it.
function personalRanking(
  c: Catalog,
  wallet: Wallet,
  prepared: ReturnType<typeof preparePhonePurchase>,
) {
  return recommend(
    creditCatalog(c, prepared.paid),
    wallet,
    prepared.purchase,
    prepared.resolved,
    {
      today: prepared.purchase.date,
      travelSites: prepared.travelSites,
      savedValues: Object.keys(wallet.valuations),
    },
  )
}

// One store or category, from the saved cards or from every card. With no
// cards saved, it's every card; that's a whole answer, never a prompt.
export function answer(request: AnswerRequest): Answer {
  const c = loaded()
  const prepared = preparePhonePurchase(
    c,
    request,
    request.today ?? localToday(),
  )
  return preparedAnswer(c, request, prepared)
}

function preparedAnswer(
  c: Catalog,
  request: AnswerRequest,
  prepared: ReturnType<typeof preparePhonePurchase>,
  every?: Exploration,
): Answer {
  const {
    asked,
    kinds,
    kindKey,
    kindFrom,
    kindApplied,
    guess,
    resolved,
    payment,
    abroad,
    travelSites,
    purchase,
  } = prepared
  const today = purchase.date
  const wallet = walletOf(request.wallet)
  const held = heldIds(wallet)
  const hasCards = held.size > 0
  const problems = wallet ? walletProblems(wallet, c) : []
  const scope =
    hasCards && problems.length === 0 && request.scope !== 'every'
      ? 'yours'
      : 'every'
  const subtitleOf = (m: MerchantResolution) => {
    const scope = askedScope(c, m)
    const parts = [
      ...(asked.amount === null ? [] : [money(asked.amount)]),
      ...(scope === null ? [] : [scope]),
    ]
    return parts.length === 0 ? null : parts.join(' · ')
  }
  const amountOf = () => (asked.amount === null ? null : money(asked.amount))
  const scopeChipOf = (m: MerchantResolution): Answer['scopeChip'] => {
    const scope = askedScope(c, m)
    const category = c.categories.find((x) => x.id === m.category)
    if (scope === null || category === undefined) return null
    return {
      category: category.id,
      label: category.name,
      info: (category.excludes ?? []).length === 0 ? null : scope,
    }
  }
  const footerOf = (m: MerchantResolution, assumptions: string[]) => {
    const scope = askedScope(c, m)
    return shopperAssumptions(assumptions)
      .filter((a) => a !== scope)
      .map((a) =>
        a.endsWith(PAYING_ASK)
          ? `${a.slice(0, -PAYING_ASK.length)}${PAYING_PICK}`
          : a,
      )
  }
  // On a phone the kinds of places are right there to tap, so the engine's
  // "give its category" warning gives way to one that says to tap.
  const asksKind = (m: MerchantResolution) => m.source === 'none' || kindApplied
  const kindLead = (m: MerchantResolution) =>
    m.source === 'none'
      ? unknownStoreTapText(m.input)
      : kindKey === null || !kindApplied
        ? null
        : kindFrom === 'picked'
          ? `${pickedText(c, kindKey)}.`
          : guess
            ? `${guessText(c, kindKey)}.`
            : null
  const kindsFor = (m: MerchantResolution): Answer['kinds'] =>
    asksKind(m)
      ? {
          lead: kindLead(m),
          confirm: guess ? GUESS_RIGHT : null,
          prompt: placeKindAsk(m.resolvedName),
          quick: kinds.quick.map((k) => ({ key: k.key, label: k.label })),
          moreLabel: SOMETHING_ELSE,
          more: kinds.more.map((k) => ({ key: k.key, label: k.label })),
          clear: 'Not sure',
        }
      : null
  // A guess says so where the engine says the kind came with the question.
  const tapInstead = (m: MerchantResolution, warnings: string[]) =>
    m.source === 'none'
      ? warnings.filter(
          (w) =>
            w !== unknownStoreWarning(m.input) &&
            w !== unknownStoreExploreWarning(m.input),
        )
      : guess
        ? [
            GUESS_LOW,
            ...warnings.filter(
              (w) =>
                w !== callerCategoryWarning(m.input, categoryAs(c, m.category)),
            ),
          ]
        : warnings
  const { shortName } = names()

  if (scope === 'yours' && wallet) {
    const rec = personalRanking(c, wallet, prepared)
    const assumptions = [
      ...rec.assumptions,
      ...onlineCreditAssumptions(
        c,
        prepared.paid,
        rec.ranked.flatMap((r) =>
          r.credit &&
          (r.credit.dollars ?? (r.credit.enrolled ? r.credit.left : 0) ?? 0) > 0
            ? [{ cardId: r.cardId, creditId: r.credit.id }]
            : [],
        ),
      ),
    ]
    const decided = rec.decision
    const top = rec.ranked.find((r) => r.cardId === decided?.cardId)
    const creditSaid = siteCreditSaid(c, top, today, purchase.country)
    const siteLines = rec.notes.filter(isSiteLine)
    const only = noteOnly(rec)
    const enrollable = new Set(rec.ifEnrolled.map((e) => e.cardId))
    const rows = rec.ranked.map((r, i) =>
      yourRow(r, i + 1, held, today, purchase.country, enrollable),
    )
    const lead = rec.creditLead
    // With an amount, what Uber Cash pays and what the card is charged.
    const balance = rec.balance && !lead ? rec.balance.text : null
    const because = lead
      ? [
          capitalize(lead.detail) + '.',
          ...(lead.after ? [lead.after] : []),
        ].join(' ')
      : rec.bonus
        ? (rec.notes[0] ?? null)
        : balance
    const none = !only && !decided
    const compact = compactPick(c, rec, top, purchase.country)
    const cantUse = cantUseLines(rec.excluded, shortName)
    const shown: Answer = {
      title: titleOf(c, rec.merchant),
      subtitle: subtitleOf(rec.merchant),
      amount: amountOf(),
      amountAsk: AMOUNT_ASK,
      scopeChip: scopeChipOf(rec.merchant),
      scope,
      canChooseScope: true,
      scopeNote: null,
      scopeAdd: null,
      pick:
        decided && top
          ? {
              cardId: decided.cardId,
              label: rec.bonus ? `${USE_CARD}, ${FOR_WELCOME_BONUS}` : USE_CARD,
              name: shortName(decided.cardId),
              narrowName: narrowName(c, decided.cardId),
              detail:
                lead && top.credit
                  ? creditLeftFigure(lead.left, top.credit.called)
                  : top.charged === 0 && top.credit?.dollars
                    ? `${creditPlus(top.credit, top.credit.dollars)} covers all of it`
                    : (rec.taxNet?.headline ??
                      brandOnlyHeadline(
                        decided.effectiveReturnPct,
                        top.brandOnly,
                      ) ??
                      answerDetail(
                        decided.effectiveReturnPct,
                        top.earned,
                        top.credit ?? null,
                      )),
              compact,
              reason:
                lead && top.credit
                  ? creditLeadLine(top.credit)
                  : shortReason(top, today),
              ends: endsLine(top.cardId, top.matchedRule),
              notWith:
                lead || top.charged === 0
                  ? null
                  : notWithLine(
                      c,
                      top,
                      payment,
                      compact?.conditions ?? [],
                      (paying) =>
                        personalRanking(c, wallet, {
                          ...prepared,
                          purchase: { ...purchase, payment: paying },
                        }).ranked.find((x) => x.cardId === top.cardId),
                    ),
              site: top.reminder ?? null,
              siteLines,
              siteCredit: siteCreditOf(c, top, today, purchase.country),
              because,
              warnings: top.warnings,
              art: artOf(decided.cardId),
              beatsEveryday: beatsEveryday(c, wallet, rec.ranked, top, today),
            }
          : null,
      verdict: none ? (rec.noneSpendable ?? NONE_OF_YOURS) : null,
      taxFee:
        decided && isTaxPayment(rec.merchant.category)
          ? rec.categoryNote
          : null,
      lead:
        lead?.text ??
        (balance && decided
          ? `${USE_CARD} ${shortName(decided.cardId)}. ${balance}`
          : null),
      perks: rec.perks.map((p) => p.text),
      protections: protectionRows(
        rec.protections,
        rec.ranked,
        decided?.cardId ?? null,
      ),
      bill: billFor(c, rec.merchant),
      enroll: rec.ifEnrolled.map((e) => ({
        cardId: e.cardId,
        credit: e.creditId,
        text: e.text,
        button: enrolledButton(c, e.cardId, e.creditId),
      })),
      // The engine's own "None of your cards work at…" says the verdict
      // again, so it goes.
      callouts: [
        ...rec.perks.map((p) => p.text),
        ...(rec.categoryNote ? [rec.categoryNote] : []),
        ...cantUse,
        ...tapInstead(rec.merchant, rec.warnings).filter(
          (w) => !none || w !== noCardText(rec.merchant.resolvedName),
        ),
        ...rec.notes
          .filter(
            (n) =>
              n !== because &&
              (decided === null || !isSiteLine(n)) &&
              !creditSaid.has(n),
          )
          .flatMap(withoutTiedRate),
      ],
      accepts: cantUse,
      acceptsWhy: reasonsOf(rec.excluded),
      creditsTitle: CREDIT_GROUP,
      credits: [],
      rankingTitle: rows.length > 1 ? 'Your other cards' : null,
      rows: rows.filter((r) => r.card.id !== decided?.cardId),
      more: 0,
      moreLabel: null,
      footer: [
        ...(rec.sensitivity ? [rec.sensitivity] : []),
        ...footerOf(
          rec.merchant,
          assumptions.filter((a) => !creditSaid.has(a)),
        ),
      ],
      memberRows: [],
      membersTitle: MEMBERS_TITLE,
      perkLines: [],
      assumes: [
        ...(rec.sensitivity ? [rec.sensitivity] : []),
        ...footerOf(
          rec.merchant,
          assumptions.filter((a) => !creditSaid.has(a)),
        ),
      ],
      assumesTitle: ASSUMES_TITLE,
      kinds: only ? null : kindsFor(rec.merchant),
      kind: kindKey,
      purchase: purchaseOptions(payment, abroad, payingHints(rec)),
      record: only
        ? null
        : recordAsk(wallet, rec.merchant, asked.amount, problems),
      labels: ANSWER_LABELS,
    }
    if (request.deals === undefined || request.deals === null) return shown
    const deals = answerDeals(c, request.deals, wallet, rec, {
      names: [asked.merchant, rec.merchant.input],
      whole: request.query,
      chosenAmount:
        typeof request.amount === 'number' && request.amount > 0
          ? asked.amount
          : null,
      amount: asked.amount,
      today,
      country: purchase.country,
      channel: prepared.paid,
      detail: shown.pick?.detail ?? null,
      card: dealCard,
    })
    return deals === null ? shown : { ...shown, deals }
  }

  const explore = (from: Catalog, paying: PaymentMethod | null) =>
    exploreCards(
      from,
      { ...purchase, payment: paying, category: null },
      {
        filters: ALL_PERSONAL_CARDS,
        memberships: effectiveMemberships(c, wallet?.memberships ?? [], [
          ...held,
        ]),
        valuations: wallet?.valuations ?? {},
        savedValues: Object.keys(wallet?.valuations ?? {}),
        travelSites,
      },
      resolved,
    )
  const ranking = creditCatalog(c, prepared.paid)
  const r = every ?? explore(ranking, payment)
  const only = noteOnly(r)
  const assumptions = [
    ...r.assumptions,
    ...onlineCreditAssumptions(c, prepared.paid, r.credits),
  ]
  const leftOut = leftOutLines(r.excluded)
  const shown = request.all === true ? r : topOf(r, TOP)
  const categoryNote = shownCategoryNote(c, r, shown.ranked)
  const first = r.ranked[0]
  const compact = compactPick(c, r, first, purchase.country)
  const creditSaid = siteCreditSaid(c, first, today, purchase.country)
  const notes = r.notes ?? []
  const more = r.ranked.length - shown.ranked.length
  return {
    title: titleOf(c, r.merchant),
    subtitle: subtitleOf(r.merchant),
    amount: amountOf(),
    amountAsk: AMOUNT_ASK,
    scopeChip: scopeChipOf(r.merchant),
    scope: 'every',
    canChooseScope: hasCards && problems.length === 0,
    scopeNote: only ? null : hasCards ? EVERY_CARD_TOO : EVERY_CARD_NOTE,
    scopeAdd: only || hasCards ? null : EVERY_CARD_ADD,
    pick:
      first === undefined
        ? null
        : {
            cardId: first.cardId,
            label: BEST_CARD,
            name: shortName(first.cardId),
            narrowName: narrowName(c, first.cardId),
            detail:
              r.taxNet?.headline ??
              answerDetail(first.effectiveReturnPct, first.earned, null),
            compact,
            reason: shortReason(first, today),
            ends: endsLine(first.cardId, first.matchedRule),
            notWith: notWithLine(
              c,
              first,
              payment,
              compact?.conditions ?? [],
              (paying) =>
                explore(
                  {
                    ...ranking,
                    cards: ranking.cards.filter((x) => x.id === first.cardId),
                  },
                  paying,
                ).ranked[0],
            ),
            site: first.reminder ?? null,
            siteLines: notes.filter(isSiteLine),
            siteCredit: siteCreditOf(c, first, today, purchase.country),
            because: null,
            warnings: first.warnings,
            art: artOf(first.cardId),
            beatsEveryday: false,
          },
    verdict: null,
    taxFee:
      first !== undefined && isTaxPayment(r.merchant.category)
        ? (r.taxNet?.note ?? r.categoryNote)
        : null,
    lead: null,
    perks: [],
    protections: protectionRows(r.protections),
    bill: billFor(c, r.merchant),
    enroll: [],
    callouts: [
      ...problems.map(
        (p) => `The wallet saved on this phone has a problem: ${p}`,
      ),
      ...leftOut,
      ...(first !== undefined && r.taxNet
        ? [r.taxNet.note]
        : categoryNote
          ? [categoryNote]
          : []),
      ...tapInstead(r.merchant, r.warnings),
      ...notes.filter(
        (n) => (first === undefined || !isSiteLine(n)) && !creditSaid.has(n),
      ),
    ],
    accepts: leftOut,
    acceptsWhy: reasonsOf(r.excluded),
    creditsTitle: creditGroupTitle(r.credits),
    credits: r.credits.map((p) => {
      const setUp =
        held.has(p.cardId) && !unenrolled(wallet, p.cardId, p.creditId)
      return {
        card: cardRow(p.cardId, held),
        credit: p.creditId,
        enroll: unenrolled(wallet, p.cardId, p.creditId)
          ? enrolledButton(c, p.cardId, p.creditId)
          : null,
        amount: `${money(p.amount)} ${p.called ?? (p.checkout ? 'off' : 'back')}`,
        text: `${capitalize(CREDIT_PERIODS[p.period])}${p.terms}${p.anyCard ? `, spent with any ${p.anyCard} card` : `, then ${p.earn}`}.${p.enroll && !setUp ? ` ${capitalize(ENROLL_FIRST)}.` : ''}`,
      }
    }),
    rankingTitle:
      shown.ranked.length > 1
        ? r.credits.length > 0
          ? 'Next, by rate'
          : 'Next best'
        : null,
    rows: shown.ranked
      .slice(1)
      .map((e, i) => everyRow(e, i + 2, held, today, purchase.country)),
    more,
    moreLabel: more > 0 ? `Show all ${String(r.ranked.length)} cards` : null,
    footer: [
      ...membersOnlyLines(c, shown.membersOnly, (e) => shortName(e.cardId)),
      ...r.perks.map((p) => p.text),
      ...footerOf(
        r.merchant,
        assumptions.filter((a) => !creditSaid.has(a)),
      ),
    ],
    memberRows: shown.membersOnly.map((e) => ({
      membership: membershipName(c, e.needsMembership ?? ''),
      card: cardRow(e.cardId, held),
      rate: returnFigure(e.effectiveReturnPct),
    })),
    membersTitle: MEMBERS_TITLE,
    perkLines: r.perks.map((p) => p.text),
    assumes: footerOf(
      r.merchant,
      assumptions.filter((a) => !creditSaid.has(a)),
    ),
    assumesTitle: ASSUMES_TITLE,
    kinds: only ? null : kindsFor(r.merchant),
    kind: kindKey,
    purchase: purchaseOptions(payment, abroad, payingHints(r)),
    record: only ? null : recordAsk(wallet, r.merchant, asked.amount, problems),
    labels: ANSWER_LABELS,
  }
}

const THEM = 'Them'

const WHO_PAYS_TITLE = 'Who pays?'

// The comparison sheet's own words: its title, the search, the quick
// purchases and the amount chip's keypad, with the kept partner's name and
// this sheet's friend's where they were given.
export function whoPaysScreen(
  request: { partner?: string | null; friend?: string | null } = {},
) {
  const partnerName = otherName('saved', request.partner)
  const partner = whoseCards(partnerName)
  const friendName = personName(request.friend)
  const friend = friendName ? whoseCards(friendName) : 'Their cards'
  return {
    title: WHO_PAYS_TITLE,
    back: 'Back',
    search: 'Find a store or category',
    quick: whoPaysQuick(),
    amountAsk: AMOUNT_ASK,
    every: ANSWER_LABELS.every,
    sides: {
      guest: friend,
      saved: partner,
      yours: 'Your cards',
    },
    names: { label: 'Name', guest: 'Friend', saved: 'Partner' },
    tiles: {
      you: 'You',
      them: friendName ?? THEM,
      partner: partnerName,
      add: 'Add their cards',
      addYours: 'Add your cards',
      card: 'card',
      cards: 'cards',
      pays: 'Pays',
      either: 'Either',
    },
    keep: {
      label: 'Keep for next time',
      placeholder: 'Name',
      button: 'Keep',
    },
    pickTheirs: 'Pick their cards here',
    changeTheirs: 'Pick their cards',
    someoneElse: 'Someone else',
    yourWallet: 'My wallet',
    privacy: 'Nothing is saved or sent.',
    privacyKept: `${partner} stay on this iPhone. Nothing is sent.`,
    picker: {
      search: 'Search cards',
      done: 'Done',
      clear: 'Clear',
    },
    share: {
      title: 'Share your cards',
      note: `Choose the cards ${personName(request.partner) ?? 'your friend'} can compare.`,
      cards: 'Cards to share',
      warning:
        'Anyone with the link or code can see these card names. No spending is shared. No account needed.',
      showCode: 'Show code',
      sendLink: 'Send link',
      scan: 'Scan with the Camera app',
      code: 'Code for the Camera app. It opens these card names in Who pays?',
    },
    partner: {
      keep: 'Keep as partner',
      keepNote:
        'Future store answers use both sets of cards on this iPhone. Nothing is sent back.',
      replaceTitle: `Replace ${partner}?`,
      now: 'Now',
      next: 'New',
      replace: 'Replace',
      cancel: 'Cancel',
      saved: "Saved on this iPhone. Updates aren't automatic.",
      forget: 'Forget',
      forgetAsk: `Forget ${partner}?`,
      forgetNote: 'Answers go back to your cards.',
      failed: `Couldn't save ${partner}`,
      locked: `Unlock this iPhone to use ${partner}.`,
      unread: `Couldn't open ${partner}`,
      outdated: `${partner} need an update. Update earnrate, scan a new code or forget them.`,
    },
    both: 'Both',
  }
}

// An unnamed friend on the sheet is Them, as their tile says: "They pay",
// "Add their cards", "Them — Savor". The engine words them as Friend.
type WhoPaysView = NonNullable<ReturnType<typeof comparePhonePurchase>['view']>

function asThem(view: WhoPaysView): WhoPaysView {
  const friend = otherName('guest')
  const as = (subject: string, start: string, rest: string) => (text: string) =>
    text
      .replace(
        new RegExp(`(^|[.!?] )${friend} ${subject}\\b`, 'g'),
        `$1${start}`,
      )
      .replace(new RegExp(`\\b${friend} ${subject}\\b`, 'g'), rest)
  const words = (text: string) =>
    [
      as('pays', 'They pay', 'they pay'),
      as('has', 'They have', 'they have'),
      (t: string) =>
        t
          .replace(new RegExp(`(^|[.!?] )${friend}’s\\b`, 'g'), '$1Their')
          .replace(new RegExp(`\\b${friend}’s\\b`, 'g'), 'their')
          .replace(
            new RegExp(`(^|[.!?] )${friend}(\\.| —)`, 'g'),
            `$1${THEM}$2`,
          ),
    ].reduce((t, f) => f(t), text)
  return {
    ...view,
    headline: words(view.headline),
    winner: view.winner === friend ? THEM : view.winner,
    rows: view.rows.map((row) => ({
      ...row,
      owner: row.owner === friend ? THEM : row.owner,
      notes: row.notes.map(words),
      spoken: words(row.spoken),
    })),
    conditions: view.conditions.map(words),
    protections: view.protections.map(words),
    spoken: words(view.spoken),
    disclosure: {
      ...view.disclosure,
      lines: view.disclosure.lines.map(words),
    },
  }
}

const WHO_PAYS_URL = 'https://earnrate.dev/who-pays#'

// The link and code for the cards picked to share: one URL for both, made
// of product codes only. Nothing about the person goes in it.
export function whoPaysShare(request: { ids: readonly string[] }) {
  const encoded = encodeWhoPays(loaded(), request.ids)
  if (encoded.ok) return { url: WHO_PAYS_URL + encoded.fragment, problem: null }
  return {
    url: null,
    problem: encoded.reason === 'too-many' ? 'Choose up to 40 cards.' : null,
  }
}

// A kept partner's products, checked again against this card data: every
// one known, or the whole list set aside until it's updated, replaced or
// forgotten. `saved` is the day it was kept.
export function whoPaysPartner(request: {
  ids: readonly string[]
  saved: string
  today?: string
}) {
  const c = loaded()
  const known = new Set(c.cards.map((card) => card.id))
  const ok =
    request.ids.length > 0 &&
    new Set(request.ids).size === request.ids.length &&
    request.ids.every((id) => known.has(id))
  if (!ok) return { ok: false as const, cards: null, saved: null }
  const today = request.today ?? localToday()
  return {
    ok: true as const,
    cards: request.ids.map((id) => cardRow(id, new Set())),
    saved:
      request.saved === today
        ? 'Saved today'
        : `Saved ${shortDate(request.saved)}`,
  }
}

// A Who pays? link someone sent: the products it names, shown before
// they're used, or why it can't be read, with picking their cards by hand
// in its place. A link is checked as a whole; one bad code refuses it.
export function whoPaysLink(request: { fragment: string }) {
  const decoded = decodeWhoPays(loaded(), request.fragment)
  if (!decoded.ok)
    return {
      ok: false as const,
      title: LINK_REFUSED,
      message:
        decoded.reason === 'unknown'
          ? "It names a card this app doesn't have yet. Update earnrate or ask for a new link."
          : decoded.reason === 'unsupported'
            ? 'It was made by a newer earnrate. Update the app or ask for a new link.'
            : "This link isn't complete. Ask for a new one.",
      pick: 'Pick their cards here',
      close: 'Close',
    }
  return {
    ok: true as const,
    title: 'Their cards',
    ids: decoded.ids,
    cards: decoded.ids.map((id) => cardRow(id, new Set())),
    use: 'Compare',
    cancel: 'Cancel',
  }
}

export function whoPaysForPurchase(request: PhoneWhoPaysRequest) {
  const c = loaded()
  const prepared = preparePhonePurchase(
    c,
    request,
    request.today ?? localToday(),
  )
  const amount = prepared.purchase.amount || null
  // A category correction can remove the original place qualifier.
  const country = prepared.countryAsAsked
  const bill = {
    purchase: { ...prepared.purchase, amount, country },
    merchant: prepared.resolved,
    travelSites: prepared.travelSites,
  }
  const { picks, ...result } = comparePhonePurchase(
    creditCatalog(c, prepared.paid),
    request,
    bill,
  )
  const view =
    result.view &&
    (request.role !== 'saved' && personName(request.name) === null
      ? asThem(result.view)
      : result.view)
  return {
    ...result,
    view: view && {
      ...view,
      rows: view.rows.map((row) => {
        const id = row.owner === 'You' ? picks.local : picks.other
        return {
          ...row,
          art: id === null ? null : artOf(id),
          tile: id === null ? null : narrowName(c, id),
        }
      }),
    },
    every: result.every
      ? preparedAnswer(
          c,
          { query: request.query, all: request.all === true },
          {
            ...prepared,
            asked: { ...prepared.asked, amount },
            abroad: country !== 'US',
            purchase: bill.purchase,
          },
          result.every,
        )
      : null,
  }
}

// ---------------------------------------------------------------------------
// "I used it": one purchase recorded into the saved wallet through the
// engine's record rules (caps, welcome bonus, spend bonuses, credits), as
// Claude's record_purchase does, with the same sentences.

// `short` heads the confirmation, `message` under it as details; with no
// `short`, `message` says it all.
export type Recorded =
  | {
      ok: true
      tally?: PurchaseTally | null
      merchantId: string | null
      channel: MerchantResolution['channel']
      abroad: boolean
      tapTally?: PurchaseTally | null
      kinds?: LoggedKinds
      store?: string
      routineNoCounter?: boolean
      categoryEvidence?: string | null
      undo?: PurchaseUndo | null
      recorded: boolean
      wallet: Wallet | null
      message: string
      short: string | null
    }
  | { ok: false; error: string }

export function recordPurchase(request: {
  wallet?: unknown
  cardId: string
  query: string // the store as asked, so it resolves as its answer did
  kind?: string | null
  kindFrom?: KindFrom | null
  amount: number
  abroad?: boolean
  merchantId?: string
  channel?: MerchantResolution['channel']
  today?: string
  capturedDay?: string
  amountKind?: 'gross' | 'net'
  payment?: PaymentMethod | null
  includeTapValuation?: boolean
  whole?: boolean // as the answer's
  // Paid at a counter, as first recorded; without it, as `whole`.
  counter?: boolean
}): Recorded {
  const done = recordInto(request)
  const quality =
    request.kindFrom === 'guess' && done.ok && done.kindApplied
      ? 'guess'
      : 'known'
  return done.ok
    ? {
        ok: true,
        merchantId: done.merchant.merchantId,
        channel: done.merchant.channel,
        abroad: done.country !== 'US',
        tally: bookingTally(
          done,
          request.cardId,
          request.capturedDay,
          quality,
          request.payment ?? null,
          request.amountKind ?? 'gross',
        ),
        ...(request.includeTapValuation === true
          ? {
              tapTally: bookingTally(
                done,
                request.cardId,
                request.capturedDay,
                quality,
                'apple-pay',
                'net',
              ),
            }
          : {}),
        ...(done.kindApplied ? { kinds: loggedKinds(loaded()) } : {}),
        routineNoCounter: done.routineNoCounter,
        categoryEvidence:
          !done.kindApplied || !request.kind || request.kind === EVERYTHING_ELSE
            ? null
            : request.kindFrom === 'guess'
              ? `${guessText(loaded(), request.kind)}.`
              : request.kindFrom === 'picked'
                ? `${pickedText(loaded(), request.kind)}.`
                : `Counted ${countsAs(loaded(), done.merchant)}.`,
        store:
          done.merchant.source === 'caller'
            ? done.merchant.input
            : titleOf(loaded(), done.merchant),
        undo: done.recorded
          ? purchaseUndo(request.cardId, done.booked, done.marked)
          : null,
        recorded: done.recorded,
        wallet: done.wallet,
        message: done.message,
        short: done.short,
      }
    : done
}

type RecordedInto =
  | {
      ok: true
      recorded: boolean
      wallet: Wallet | null
      message: string
      short: string | null
      before: Wallet
      kindApplied: boolean
      routineNoCounter: boolean
      merchant: MerchantResolution
      amount: number
      country: string
      today: string
      booked: BookedPurchase
      marked: string | null // a subscription credit marked as used
      credited: Catalog // `creditCatalog` for where it was paid
    }
  | { ok: false; error: string; unknownStore?: boolean }

function bookingTally(
  done: Extract<RecordedInto, { ok: true }>,
  cardId: string,
  day: string | undefined,
  quality: 'known' | 'guess' | 'unknown',
  payment: PaymentMethod | null,
  amountKind: 'gross' | 'net',
) {
  return purchaseTally(done.credited, {
    event: 'personal',
    before: done.before,
    booked: done.booked,
    merchant: done.merchant,
    channel: done.merchant.channel,
    amount: done.amount,
    date: done.today,
    day: day ?? done.today,
    country: done.country,
    cardId,
    quality,
    payment,
    amountKind,
  })
}

// `kind` may also be `other`: a store earnrate doesn't know that the person
// says is none of the kinds offered.
function recordInto(request: {
  wallet?: unknown
  cardId: string
  query: string
  kind?: string | null
  amount: number
  abroad?: boolean
  merchantId?: string
  channel?: MerchantResolution['channel']
  payment?: PaymentMethod | null
  today?: string
  whole?: boolean
  counter?: boolean // as PhonePurchaseRequest's
}): RecordedInto {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  if (!wallet || !wallet.cards.some((h) => h.id === request.cardId))
    return { ok: false, error: 'That card is no longer in My wallet.' }
  if (!(request.amount > 0) || !Number.isFinite(request.amount))
    return { ok: false, error: 'Enter the amount you paid.' }
  const cents = Math.round(request.amount * 100)
  if (!Number.isSafeInteger(cents) || cents < 1)
    return { ok: false, error: 'Enter the amount you paid.' }
  const amount = cents / 100
  const asked =
    request.whole === true
      ? { merchant: request.query.trim(), amount: null }
      : splitPurchaseText(c, request.query)
  const kinds = placeKinds(c)
  const kindCategory =
    request.kind === undefined || request.kind === null
      ? null
      : request.kind === EVERYTHING_ELSE
        ? EVERYTHING_ELSE
        : ([...kinds.quick, ...kinds.more].find((k) => k.key === request.kind)
            ?.category ?? null)
  const channel = request.channel ?? null
  const literal = resolvePlace(c, asked.merchant, channel, kindCategory)
  const byName =
    request.merchantId && literal.merchantId !== request.merchantId
      ? resolveMerchantById(c, request.merchantId, channel)
      : literal
  if (!byName) return { ok: false, error: "Couldn't save this purchase." }
  const asKind = withCallerCategory(byName, kindCategory, c)
  const { merchant } = checkoutChannel(
    c,
    { channel, payment: request.payment ?? null },
    asKind,
  )
  if (merchant.source === 'none')
    return {
      ok: false,
      error: placeKindAsk(merchant.resolvedName),
      unknownStore: true,
    }
  const purchase = {
    cardId: request.cardId,
    merchant: asked.merchant,
    amount,
    channel: merchant.channel,
    payment: request.payment ?? null,
    date: today,
  }
  const { country } = placedPurchase(
    { country: countryOf(request.abroad) },
    merchant,
  )
  const credited = creditCatalog(
    c,
    paidChannel(
      c,
      { channel, payment: purchase.payment },
      asKind,
      request.counter ?? request.whole === true,
    ),
  )
  const booked = bookPurchase(credited, wallet, purchase, merchant, country)
  const { paying, mark } = subscriptionCredit(
    credited,
    wallet,
    request.cardId,
    merchant,
    today,
    country,
  )
  let next = booked.wallet
  let marked: string | null = null
  if (paying && mark) {
    const held = next.cards.find((h) => h.id === request.cardId)
    const change = updateInWallet(
      c,
      next,
      {
        id: request.cardId,
        enrolled: [...(held?.enrolled ?? []), paying.credit.id],
      },
      today,
    )
    if (change.ok) {
      next = change.wallet
      marked = paying.credit.id
    }
  }
  const subscription = subscriptionText(
    names().shortName(request.cardId),
    paying,
    marked !== null,
  )
  const { recorded, text, short } = recordedText(
    c,
    wallet,
    purchase,
    booked,
    subscription,
    'Saved in My wallet.',
    "add the total so far in the card's settings",
  )
  const changed = recorded || marked !== null
  return {
    ok: true,
    recorded: changed,
    wallet: changed ? next : wallet,
    message: text,
    short: recorded ? short : null,
    kindApplied: asKind !== byName,
    routineNoCounter:
      !changed &&
      booked.stale.length === 0 &&
      subscription === null &&
      stalePicksText(c, wallet, request.cardId, purchase.date) === null,
    country,
    before: wallet,
    merchant,
    amount,
    today,
    booked,
    marked,
    credited,
  }
}

// ---------------------------------------------------------------------------
// Apple Pay purchases: Shortcuts' Transaction automation (the Wallet one
// from iOS 27) hands the app the store, the amount and the card's name in
// Apple Wallet each time the person pays, and the app records it here
// through the same rules as "I used it". Everything stays on the phone.

// A store earnrate doesn't know that's none of the kinds offered: counted
// as everything else, toward the welcome bonus and spend bonuses only.
const EVERYTHING_ELSE = 'other'

export type ApplePayText = {
  title: string
  lead: string
  privacy: string
  stepsTitle: string
  steps: string[]
  open: string
  // The ready-made shortcut: its button, what's left to do after it, and
  // the steps by hand folded under them. Null until there's a link to it,
  // and before iOS 27, where a shared shortcut arrives without its
  // automation.
  shortcut: {
    link: string
    add: string
    steps: string[]
    twice: string
    byHand: string
  } | null
  limitsTitle: string
  limits: string[]
  status: { waiting: string; working: string }
  better: { toggle: string; footer: string }
  list: {
    title: string
    empty: string
    needsCard: string // a section heading
    needsKind: string
    logged: string
    pick: string // the menu on a purchase that needs its card
    notMine: string
    countOn: string // the menu on one taken back out
    undo: string
    undone: string
    notCounted: string
    other: string // a store that's none of the kinds offered
    otherKind: string // the menu on a purchase whose kind was guessed
    names: string // the Apple Wallet names remembered
    namesFooter: string
    forget: string
    attention: string // on My wallet, when some need a tap
    attentionOne: string
  }
}

// The words in each step are Apple's own labels, as Shortcuts shows them.
// iOS 27 builds the automation inside the shortcut: its trigger is Wallet,
// it starts on every card, and the purchase is a variable named Transaction.
const WALLET_TRIGGER_IOS = 27

const SHORTCUT_STEPS = [
  'Open Shortcuts and go back to Library. Tap Automation.',
  'Tap +. If a “describe a shortcut” box appears, tap Edit.',
  'At the bottom, tap Automation. Scroll to Wallet and tap it. Leave it on Any Card.',
  'Search for earnrate and tap Log a Purchase.',
  'Tap Amount, then Select Variable, then Transaction. Tap that Transaction and choose Amount.',
  'Do the same for Store (choose Merchant) and Card (choose Card or Pass).',
  'Go back to Automation. It saves itself, switched on.',
]

const SHORTCUT_STEPS_BEFORE = [
  'Open Shortcuts and tap Automation.',
  'Tap +, then Transaction.',
  'Pick the cards you added to earnrate. Choose Run Immediately, then tap Next.',
  'Tap New Blank Automation, then Add Action. Search for earnrate and tap Log a Purchase.',
  'Tap Store, then Shortcut Input, then Merchant. Do the same for Amount (pick Amount) and Card (pick Card or Pass).',
  'Tap Done. The next time you tap to pay, it shows up here.',
]

// The ready-made shortcut's iCloud link, set here and nowhere else. With
// none ('') the setup screen shows only the steps by hand.
const LOG_SHORTCUT_LINK =
  'https://www.icloud.com/shortcuts/a1e2f6862ea541af94f51feba1421e59'

// What's left after the button, in Apple's words: a shared shortcut
// arrives with its automation switched off.
const SHORTCUT_ADDED_STEPS = [
  'In Shortcuts, tap Add Shortcut.',
  'Go back to Library and tap Automation.',
  'Turn on “When I tap a Wallet pass or payment card”.',
]

export function applePayText(
  ios?: number,
  link: string = LOG_SHORTCUT_LINK,
): ApplePayText {
  const before = ios !== undefined && ios < WALLET_TRIGGER_IOS
  return {
    title: 'Log Apple Pay purchases',
    lead: "Each time you tap to pay, the purchase counts toward that card's limits, welcome bonus and credits. No typing.",
    privacy: 'Store, amount and card name only. They stay on this phone.',
    stepsTitle: 'Set it up in Shortcuts',
    steps: before ? SHORTCUT_STEPS_BEFORE : SHORTCUT_STEPS,
    open: 'Open Shortcuts',
    shortcut:
      link === '' || before
        ? null
        : {
            link,
            add: 'Add the shortcut',
            steps: SHORTCUT_ADDED_STEPS,
            twice:
              'Set this up by hand before? Delete that automation first, or each purchase is logged twice.',
            byHand: 'Or set it up by hand',
          },
    limitsTitle: 'Good to know',
    limits: [
      "Only purchases you tap to pay with Apple Pay are logged. A swiped card or a card number typed online isn't seen.",
      "The amount is what Wallet shows when you pay, so a tip added later isn't counted.",
      'You can take any purchase back out above.',
    ],
    status: {
      waiting:
        'Waiting for your first Apple Pay purchase. Set it up above, then pay with Apple Pay and check back here.',
      working: 'Working. Last logged',
    },
    better: {
      toggle: 'Tell me when another card earns more',
      footer: `When another of your cards would have earned ${String(NUDGE_GAIN)}% more. At most once a week for each store.`,
    },
    list: {
      title: 'Purchases',
      empty: 'Nothing logged yet.',
      needsCard: 'Which card?',
      needsKind: 'What kind of place?',
      logged: 'Logged',
      pick: 'Pick the card',
      notMine: 'Not one of my cards',
      countOn: 'Count it on…',
      undo: 'Undo',
      undone: 'Taken back out of My wallet.',
      notCounted: 'Not counted',
      other: 'None of these',
      otherKind: 'Pick another kind',
      names: 'Card names in Apple Wallet',
      namesFooter:
        'earnrate remembers which card each name is. Forget one to be asked again.',
      forget: 'Forget',
      attention: 'Apple Pay purchases need a tap',
      attentionOne: 'An Apple Pay purchase needs a tap',
    },
  }
}

export type CardNameMatch = {
  name: string // as kept: never a card number or a last four
  cardId: string | null
  candidates: string[]
  ask: string // "Which card is “Gold Card”?"
}

// Which saved card a card's name in Apple Wallet means, only when exactly
// one fits.
export function matchCard(request: {
  wallet?: unknown
  name: string
}): CardNameMatch {
  const c = loaded()
  const wallet = walletOf(request.wallet) ?? EMPTY
  const name = walletCardName(request.name)
  return {
    name,
    ...matchWalletCard(c, wallet, name),
    ask: name === '' ? 'Which card did you use?' : `Which card is “${name}”?`,
  }
}

export type LoggedPurchase = {
  channel?: MerchantResolution['channel']
  abroad?: boolean
  merchantId?: string | null
  tally?: PurchaseTally | null
  routineNoCounter?: boolean
  categoryEvidence?: string | null
  // recorded: saved in the wallet; nothing: nothing to track on this card
  // here; store: earnrate doesn't know the store and asks its kind, having
  // counted what any purchase counts toward (`counted`); failed: not
  // counted, with why.
  status: 'recorded' | 'nothing' | 'store' | 'failed'
  message: string
  store: string
  // One store however Wallet spells it, for the better-card note's limit.
  storeKey: string | null
  wallet: Wallet | null
  undo: PurchaseUndo | null
  better: string | null
  // The kinds of place to pick from: for a store earnrate doesn't know, and
  // for one whose kind was guessed or picked before, to set it right.
  kinds: LoggedKinds | null
  // For a store earnrate doesn't know by name, the kind it was counted as
  // and where that came from: the person's own pick for a place by this
  // name, or a guess from the name, as Card for here makes them.
  kind: string | null
  kindFrom: KindFrom | null
  // While the kind is asked: what the purchase already counted toward
  // whatever the store (a welcome bonus, a spend bonus, a cap on every
  // purchase), with `wallet` and `undo` for it. Picking the kind takes this
  // back out and counts the whole purchase.
  counted: string | null
}

type LoggedKinds = {
  quick: { key: string; label: string }[]
  moreLabel: string
  more: { key: string; label: string }[]
  other: { key: string; label: string }
}

function loggedKinds(c: Catalog): LoggedKinds {
  const kinds = placeKinds(c)
  const row = (k: { key: string; label: string }) => ({
    key: k.key,
    label: k.label,
  })
  return {
    quick: kinds.quick.map(row),
    moreLabel: SOMETHING_ELSE,
    more: kinds.more.map(row),
    other: { key: EVERYTHING_ELSE, label: applePayText().list.other },
  }
}

// The kind an Apple Pay purchase at a store earnrate doesn't know counts
// as when the list hasn't said: the person's pick for a place by that name,
// else a guess from the name (data/place-words.yaml).
function loggedKind(
  c: Catalog,
  store: string,
  picked: string | null,
): { kind: string; from: KindFrom } | null {
  if (resolvePlace(c, store, null).source !== 'none') return null
  const kinds = placeKinds(c)
  const keys = new Set([...kinds.quick, ...kinds.more].map((k) => k.key))
  if (picked !== null && (keys.has(picked) || picked === EVERYTHING_ELSE))
    return { kind: picked, from: 'picked' }
  const guessed = guessedKind(c, store, keys)
  return guessed === null ? null : { kind: guessed, from: 'guess' }
}

// One Apple Pay purchase on a saved card, recorded as "I used it" records
// it, with what it added (for Undo later) and, when another saved card
// would have earned at least NUDGE_GAIN points more and the purchase didn't
// count toward a welcome bonus on this one, a note saying so.
export function logPurchase(request: {
  wallet?: unknown
  cardId: string
  merchant: string
  merchantId?: string
  channel?: MerchantResolution['channel']
  amount: number
  kind?: string | null // picked in the list
  // The kind of place the person said a place by this name is, from Card
  // for here's picks or the list's; the engine checks it's still a kind.
  picked?: string | null
  abroad?: boolean
  capturedDay?: string
  today?: string
}): LoggedPurchase {
  const c = loaded()
  const store = request.merchant.trim()
  const quiet = {
    store,
    storeKey: null,
    wallet: null,
    undo: null,
    better: null,
    kinds: null,
    kind: null,
    kindFrom: null,
    counted: null,
  }
  if (store === '')
    return {
      ...quiet,
      status: 'failed',
      message: "Wallet didn't say the store.",
    }
  const given = request.kind ?? null
  const found =
    given === null ? loggedKind(c, store, request.picked ?? null) : null
  const booking = {
    wallet: request.wallet,
    cardId: request.cardId,
    query: store,
    channel: request.channel ?? null,
    ...(request.merchantId ? { merchantId: request.merchantId } : {}),
    payment: 'apple-pay' as const,
    abroad: request.abroad === true,
    amount: request.amount,
    today: request.today ?? localToday(),
    whole: true,
    counter: false,
  }
  const done = recordInto({ ...booking, kind: given ?? found?.kind ?? null })
  if (!done.ok) {
    if (done.unknownStore !== true)
      return { ...quiet, status: 'failed', message: done.error }
    const asking = {
      ...quiet,
      status: 'store' as const,
      message: done.error,
      kinds: loggedKinds(c),
    }
    // Counted as none of the kinds, it reaches only what any purchase
    // reaches; the store's own rules wait for its kind.
    const now = recordInto({ ...booking, kind: EVERYTHING_ELSE })
    if (!now.ok) return asking
    const tally = bookingTally(
      now,
      request.cardId,
      request.capturedDay,
      'unknown',
      'apple-pay',
      'net',
    )
    if (!now.recorded || now.wallet === null) return { ...asking, tally }
    return {
      ...asking,
      tally,
      wallet: now.wallet,
      undo: purchaseUndo(request.cardId, now.booked, now.marked),
      counted: now.message,
    }
  }
  // Said first, as Card for here's answer says it.
  const from =
    found === null || found.kind === EVERYTHING_ELSE
      ? null
      : found.from === 'guess'
        ? `${guessText(c, found.kind)}.`
        : `${pickedText(c, found.kind)}.`
  const guess = found?.from === 'guess'
  const base = {
    ...quiet,
    tally: bookingTally(
      done,
      request.cardId,
      request.capturedDay,
      guess ? 'guess' : 'known',
      'apple-pay',
      'net',
    ),
    message: from === null ? done.message : `${from} ${done.message}`,
    routineNoCounter: done.routineNoCounter && found === null && given === null,
    categoryEvidence:
      done.kindApplied && given !== null && given !== EVERYTHING_ELSE
        ? `${pickedText(c, given)}.`
        : null,
    store:
      done.merchant.source === 'caller' ? store : titleOf(c, done.merchant),
    merchantId: done.merchant.merchantId,
    channel: done.merchant.channel,
    abroad: done.country !== 'US',
    storeKey: done.merchant.merchantId ?? fold(store),
    kinds: found === null ? null : loggedKinds(c),
    kind: given ?? found?.kind ?? null,
    kindFrom: found?.from ?? null,
    // A credit paid some of it back, which the rates alone don't show, or
    // it counted toward the card's welcome bonus, worth more than a rate.
    // A guessed kind is too unsure to say another card was better.
    better:
      done.booked.credits.length > 0 || done.booked.bonus !== null || guess
        ? null
        : betterCard(
            c,
            done.before,
            request.cardId,
            done.merchant,
            done.amount,
            done.today,
            countryOf(request.abroad),
          ),
  }
  if (!done.recorded || done.wallet === null)
    return { ...base, status: 'nothing' }
  return {
    ...base,
    status: 'recorded',
    wallet: done.wallet,
    undo: purchaseUndo(request.cardId, done.booked, done.marked),
  }
}

// "Amex Gold would have earned 4x here: about $1.20 more.", ranked on the
// wallet as it was before the purchase, by the cards' own rates (no credits
// or welcome bonus), paying with Apple Pay.
function betterCard(
  c: Catalog,
  wallet: Wallet,
  used: string,
  merchant: MerchantResolution,
  amount: number,
  today: string,
  country: string,
): string | null {
  const rec = recommend(
    c,
    wallet,
    {
      merchant: merchant.input,
      amount,
      channel: null,
      date: today,
      country,
      payment: 'apple-pay',
    },
    merchant,
    { credits: false, today },
  )
  const own = rec.ranked.find((r) => r.cardId === used)
  if (own === undefined) return null
  const best = rec.ranked.reduce<RankedCard | null>(
    (top, r) =>
      top === null || r.effectiveReturnPct > top.effectiveReturnPct + EPSILON
        ? r
        : top,
    null,
  )
  if (
    best === null ||
    best.cardId === used ||
    best.effectiveReturnPct < own.effectiveReturnPct + NUDGE_GAIN - EPSILON
  )
    return null
  const more = roundCents((best.earned ?? 0) - (own.earned ?? 0))
  if (more < 0.01) return null
  const card = cardOf(best.cardId)
  const rule = card.rules.find((x) => x.id === best.matchedRule)
  const rate =
    best.currency === 'cash'
      ? `${pct(best.effectiveReturnPct)} back`
      : bareRate(rule?.rate ?? card.base_rate, best.currency)
  return `${narrowName(c, best.cardId)} would have earned ${rate} here: about ${dollarsAndCents(more)} more.`
}

// Takes a logged purchase back out of the wallet as it is now.
export function undoLogged(request: { wallet?: unknown; undo: PurchaseUndo }): {
  ok: true
  wallet: Wallet | null
} {
  const wallet = walletOf(request.wallet)
  return {
    ok: true,
    wallet:
      wallet === null ? null : undoPurchase(loaded(), wallet, request.undo),
  }
}

// Every card for adding cards: the common ones first (an editorial pick,
// the site's), then personal cards by issuer, then business cards by
// issuer. With a search, the engine's card search (names, short names,
// issuers and what they earn on).
export function cards(request: {
  wallet?: unknown
  query?: string
  today?: string
}): {
  quickTitle: string
  quick: CardRow[]
  groups: { id: string; title: string; index: string; cards: CardRow[] }[]
  searchPrompt: string
} {
  const c = loaded()
  const wallet = walletOf(request.wallet)
  const held = heldIds(wallet)
  const query = request.query?.trim() ?? ''
  const base = {
    quickTitle: 'Common cards',
    searchPrompt: 'Card name or bank',
  }
  if (query.length >= 2) {
    const found = searchCards(c, query, wallet, request.today ?? localToday())
    return {
      ...base,
      quick: [],
      groups:
        found.cards.length === 0
          ? []
          : [
              {
                id: 'found',
                title: '',
                index: '',
                cards: found.cards.map((k) => cardRow(k.id, held)),
              },
            ],
    }
  }
  const byIssuer = (business: boolean) => {
    const groups = new Map<string, CardRow[]>()
    for (const card of c.cards.filter((k) => k.business === business)) {
      const row = cardRow(card.id, held)
      groups.set(row.issuer, [...(groups.get(row.issuer) ?? []), row])
    }
    return [...groups]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([issuer, list]) => ({
        id: `${business ? 'business' : 'personal'}:${issuer}`,
        title: business ? `${issuer} business` : issuer,
        index: business ? '' : issuer.slice(0, 1).toUpperCase(),
        cards: list.sort((a, b) => a.shortName.localeCompare(b.shortName)),
      }))
  }
  const personal = byIssuer(false)
  const business = byIssuer(true)
  // One index letter per letter, on its first issuer; business cards share
  // one entry at the end.
  const seen = new Set<string>()
  for (const g of personal) {
    if (seen.has(g.index)) g.index = ''
    else seen.add(g.index)
  }
  const [firstBusiness] = business
  if (firstBusiness) firstBusiness.index = 'Biz'
  return {
    ...base,
    quick: QUICK_CARDS.filter((id) => names().cards.has(id)).map((id) =>
      cardRow(id, held),
    ),
    groups: [...personal, ...business],
  }
}

// The saved cards, in the order they were added, and anything wrong with
// the saved file.
export function walletCards(request: { wallet?: unknown }): {
  cards: CardRow[]
  problems: string[]
  // Next card's reward chip until the person taps one: Cash back when every
  // saved card earns cash back, otherwise All.
  kind: CardFilters['kind']
} {
  const c = loaded()
  const wallet = walletOf(request.wallet)
  if (!wallet) return { cards: [], problems: [], kind: 'any' }
  const held = heldIds(wallet)
  const known = wallet.cards.filter((k) => names().cards.has(k.id))
  return {
    cards: known.map((k) => cardRow(k.id, held)),
    problems: walletProblems(wallet, c),
    kind:
      known.length > 0 && known.every((k) => cardOf(k.id).currency === 'cash')
        ? 'cash'
        : 'any',
  }
}

// The short names of cards that may no longer be in My wallet, like one an
// Apple Pay purchase was logged on; an id not in the catalog is left out.
export function shortNames(request: { ids: string[] }): Record<string, string> {
  const { cards, shortName } = names()
  return Object.fromEntries(
    request.ids.filter((id) => cards.has(id)).map((id) => [id, shortName(id)]),
  )
}

export type Change =
  | { ok: true; wallet: Wallet | null; notes: string[] }
  | { ok: false; error: string }

const changed = (result: WalletChange): Change =>
  result.ok
    ? {
        ok: true,
        wallet: walletOf(result.wallet),
        notes: result.notes.map((n) => n.text),
      }
    : { ok: false, error: result.error }

// Adding and removing go through the same rules as the CLI, Claude and the
// site, so what's refused and why reads the same everywhere.
export function addCard(request: {
  wallet?: unknown
  id: string
  today?: string
}): Change {
  return changed(
    addToWallet(
      loaded(),
      walletOf(request.wallet),
      { id: request.id },
      request.today ?? localToday(),
    ),
  )
}

// With `keep`, the card stays under Cards you've had, closed this month.
export function removeCard(request: {
  wallet?: unknown
  id: string
  keep?: boolean
  today?: string
}): Change {
  const wallet = walletOf(request.wallet)
  if (!wallet) return { ok: false, error: `${request.id} isn't in the wallet.` }
  return changed(
    removeFromWallet(
      wallet,
      request.id,
      request.keep === true ? { today: request.today ?? localToday() } : null,
    ),
  )
}

// What removing a card asks: whether to keep it under Cards you've had,
// offered only for a card an issuer's repeat-bonus rule can count.
export function removal(request: { id: string }): {
  title: string
  remove: string
  keep: string | null
} {
  const name = names().shortName(request.id)
  return {
    title: `Remove ${name}?`,
    remove: 'Remove',
    keep: countsForRepeat(loaded(), request.id)
      ? "Remove, and keep it under Cards you've had"
      : null,
  }
}

// ---------------------------------------------------------------------------
// After adding cards: only what changes their answers, every part skippable.

export type Toggle = { id: string; label: string; on: boolean }
export type Menu = {
  id: string
  label: string
  none: string
  options: { id: string; label: string }[]
  selected: string | null
}

export type PickGroup = {
  choice: string
  legend: string
  count: string
  single: boolean
  options: { id: string; label: string; on: boolean; enabled: boolean }[]
  info: { question: string; answer: string }[] // which stores a pick covers
}

export type ActivationRow = {
  rule: string
  label: string
  on: boolean
  opens: string | null // "Opens Dec 15", when the bank hasn't opened it
}

function pickGroups(
  c: Catalog,
  card: Card,
  wallet: Wallet,
  held: WalletCard,
  today: string,
) {
  const info = cardInfo(c, card, null, today)
  const picks = held.chosen?.picks ?? {}
  return info.choices.map((choice): PickGroup => {
    const chosen = picks[choice.id] ?? []
    const one = choice.pick === 1
    return {
      choice: choice.id,
      legend: pickLegend(c, card, wallet, choice, today),
      count: pickedCount(chosen.length, choice.pick),
      single: one,
      options: choice.options.map((o) => ({
        id: o,
        label: capitalize(pickName(c, card, choice.id, o)),
        on: chosen.includes(o),
        enabled: one || chosen.includes(o) || chosen.length < choice.pick,
      })),
      info: choice.options
        .filter(
          (o) =>
            pickName(c, card, choice.id, o) !==
            optionName(c, card, choice.id, o),
        )
        .map((o) => ({
          question: `Which stores are ${pickName(c, card, choice.id, o)}?`,
          answer: `${capitalize(optionName(c, card, choice.id, o))}.`,
        })),
    }
  })
}

function activationRows(
  c: Catalog,
  card: Card,
  held: WalletCard,
  today: string,
): ActivationRow[] {
  const info = cardInfo(c, card, null, today)
  return info.activation
    .filter(
      (rule, i) =>
        info.activation.findIndex((r) =>
          activationGroup(card, r).includes(rule),
        ) === i,
    )
    .map((rule) => {
      const group = activationGroup(card, rule)
      const on = group.some((r) => held.activated.includes(r))
      const opens = on
        ? undefined
        : group.map((r) => info.activationOpens[r]).find((d) => d !== undefined)
      return {
        rule,
        label: activationLabel(c, card, rule),
        on,
        opens: opens === undefined ? null : `Opens ${opensOn(opens)}`,
      }
    })
}

// The memberships asked about: a toggle each, and a menu per group of tiers
// (BofA Preferred Rewards). `only` limits them to these memberships' own.
function membershipQuestions(
  c: Catalog,
  memberships: string[],
  only: Set<string> | null,
): { toggles: Toggle[]; menus: Menu[] } {
  const groups = tierGroups(c)
  const inGroup = new Set(groups.flatMap((g) => g.tiers.map((t) => t.id)))
  const toggles = c.memberships.flatMap((m) => {
    if (inGroup.has(m.id) || (only !== null && !only.has(m.id))) return []
    const label =
      askText(c, m) ?? (only === null ? null : membershipName(c, m.id))
    return label === null
      ? []
      : [{ id: m.id, label, on: memberships.includes(m.id) }]
  })
  const menus = groups
    .filter((g) => only === null || g.tiers.some((t) => only.has(t.id)))
    .map((g) => ({
      id: g.group,
      label: g.label,
      none: 'None',
      options: g.tiers.map((t) => ({ id: t.id, label: t.name })),
      selected: g.tiers.find((t) => memberships.includes(t.id))?.id ?? null,
    }))
  return { toggles, menus }
}

export type SetupCard = {
  card: CardRow
  picks: PickGroup[]
  activations: ActivationRow[]
  activationsTitle: string
  notes: string[] // a quarter the bank hasn't posted
  // A card with an annual fee and no date for it yet: when the fee posts,
  // for the heads-up a month before. Optional, like the rest.
  renewal: {
    label: string
    why: string
    month: number
    day: number
    clearable: boolean
  } | null
}

export type Setup = {
  title: string
  // Only when something asked changes which card earns the most: a fee
  // date alone doesn't.
  lead: string | null
  cards: SetupCard[]
  memberships: { title: string; toggles: Toggle[]; menus: Menu[] } | null
  skip: string
  done: string
}

// What the cards just added need for their answers to be right: picks,
// memberships and activations, as the engine's setup notes find them. A card
// with none of those isn't listed; with none at all, there's nothing to ask.
// What was asked comes back as `asked`, and passing it in again keeps the
// same questions on screen once they're answered.
export type SetupAsked = {
  picks: string[] // card ids
  activations: string[]
  memberships: string[] // membership ids
  renewals?: string[] // card ids asked for their fee date
}

export function setup(request: {
  wallet?: unknown
  ids: string[]
  asked?: SetupAsked
  today?: string
}): Setup & { asked: SetupAsked } {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet) ?? EMPTY
  const held = heldIds(wallet)
  const added = wallet.cards.filter((h) => request.ids.includes(h.id))
  const notesOf = (h: WalletCard) => setupNotes(c, wallet, h, today)
  const asked: SetupAsked = request.asked ?? {
    picks: added
      .filter((h) => notesOf(h).some((n) => n.kind === 'pick'))
      .map((h) => h.id),
    activations: added
      .filter((h) => notesOf(h).some((n) => n.kind === 'activation'))
      .map((h) => h.id),
    renewals: added
      .filter(
        (h) =>
          (names().cards.get(h.id)?.annual_fee ?? 0) > 0 &&
          anniversaryOf(h) === null,
      )
      .map((h) => h.id),
    memberships: (() => {
      const used = new Set(
        added.flatMap((h) => {
          const card = names().cards.get(h.id)
          return card ? membershipsUsed(card) : []
        }),
      )
      const has = effectiveMemberships(c, wallet.memberships, [...held])
      return [...used].filter(
        (m) => !has.some((x) => x === m || sameGroup(c, x, m)),
      )
    })(),
  }
  const cards = added.flatMap((h): SetupCard[] => {
    const card = names().cards.get(h.id)
    if (!card) return []
    const picks = asked.picks.includes(h.id)
      ? pickGroups(c, card, wallet, h, today)
      : []
    const activations = asked.activations.includes(h.id)
      ? activationRows(c, card, h, today)
      : []
    const rotation = notesOf(h).filter((n) => n.kind === 'rotation')
    const date = anniversaryOf(h)
    const renewal = (asked.renewals ?? []).includes(h.id)
      ? {
          label: RENEWAL_DATE,
          why: `${anniversaryLabel(false, true)}.`,
          month: Number(date?.slice(0, 2) ?? 0),
          day: Number(date?.slice(3, 5) ?? 0),
          clearable: h.anniversary !== undefined,
        }
      : null
    if (
      picks.length === 0 &&
      activations.length === 0 &&
      rotation.length === 0 &&
      renewal === null
    )
      return []
    return [
      {
        card: cardRow(h.id, held),
        picks,
        activations,
        activationsTitle: `Bonuses you've activated with ${names().issuerName(card.issuer)}`,
        notes: rotation.map((n) => n.text),
        renewal,
      },
    ]
  })
  const questions = membershipQuestions(
    c,
    wallet.memberships,
    new Set(asked.memberships),
  )
  const memberships =
    questions.toggles.length + questions.menus.length === 0
      ? null
      : { title: 'Memberships', ...questions }
  const changesPicks =
    memberships !== null ||
    cards.some(
      (k) =>
        k.picks.length > 0 || k.activations.length > 0 || k.notes.length > 0,
    )
  return {
    title: 'A few details',
    lead: changesPicks
      ? 'These change which card earns the most. Skip any you’re not sure of.'
      : null,
    cards,
    memberships,
    skip: 'Skip',
    done: 'Done',
    asked,
  }
}

// ---------------------------------------------------------------------------
// My wallet

export type TodoRow = {
  id: string
  reminderEligible: boolean
  cardId: string
  art: CardArt
  title: string
  detail: string // "Amex Gold · $7 left"
  when: string | null
  button: string | null
  url: string | null // the bank's page, or one of earnrate.dev's
  focus: 'picks' | 'activations' | 'credits' | 'bonus' | 'anniversary' | null
  // A welcome bonus's spending to finish it, and whether it's on pace.
  pace: { text: string; behind: boolean } | null
  // What a tap opens when there's no `url`, as for a reminder; Day one for
  // a picker-added card's setup while its review is ahead, `url` or not.
  opens: 'settings' | 'keep' | 'day-one'
  // The same thing to do on several cards, as one row: the cards to pick
  // from on a tap. Empty for one card.
  cards: { cardId: string; name: string; art: CardArt }[]
}

// Rows alike but for the card ("Set up DoorDash groceries credit" on
// three Chase cards) as one row, where the first of them was.
function groupTodo(rows: (TodoRow & { name: string })[]): TodoRow[] {
  const key = (r: TodoRow & { name: string }) =>
    r.pace === null && r.url === null
      ? JSON.stringify([
          r.title,
          r.when,
          r.button,
          r.focus,
          r.opens,
          r.detail.slice(r.name.length),
        ])
      : r.id
  const groups = new Map<string, (TodoRow & { name: string })[]>()
  for (const r of rows) groups.set(key(r), [...(groups.get(key(r)) ?? []), r])
  return [...groups.values()].map((same) => {
    const [first, ...rest] = same
    if (first === undefined) throw new Error('empty to-do group')
    const { name: _, ...row } = first
    if (rest.length === 0) return row
    return {
      ...row,
      id: same.map((r) => r.id).join('+'),
      reminderEligible: same.some((r) => r.reminderEligible),
      detail: `${cardCount(same.length)}${first.detail.slice(first.name.length)}`,
      cards: same.map((r) => ({ cardId: r.cardId, name: r.name, art: r.art })),
    }
  })
}

// The pace of a saved card's open welcome bonus, if it has one.
function paceOf(
  c: Catalog,
  wallet: Wallet,
  cardId: string,
  today: string,
): ReturnType<typeof bonusPace> {
  const h = wallet.cards.find((k) => k.id === cardId)
  const status = h ? bonusStatus(c, wallet, h, today) : null
  return status ? bonusPace(status, today) : null
}

export type WalletHome = {
  // Right under the card stack, with cards or none: a tile for each plan's
  // page. A trip saved on this phone shows on its tile, never in the to-do.
  plans: { title: string; tiles: PlanTile[] }
  todoTitle: string
  todoShown: number // rows shown before "N more"
  todoMore: string | null
  todoFewer: string
  todo: TodoRow[]
  notes: { text: string; button: string | null; url: string | null }[]
  sheet: {
    title: string
    subtitle: string
    // Rows shown before "Show all"; a tap on the cheat sheet widget opens
    // them all.
    shown: number
    more: string
    fewer: string
    rows: {
      label: string
      query: string | null // the search a row opens; null for Abroad
      cardId: string | null
      name: string
      narrowName: string // where name can't fit on one line
      rate: string
      // The shared cheat sheet's note: "Visa only in-store." at a store
      // that turns a saved card away, a travel site's reminder, or a cap.
      note: string | null
      // The note's condition on the rate alone ("Visa only in-store.", the
      // travel site's reminder), for the share picture.
      condition: string | null
      // The travel site the rate needs ("Chase Travel"); the note says so in full.
      via: string | null
      art: CardArt | null
      // Abroad: the card's foreign fee as a badge ("3% fee"), and a tap
      // opens International travel, which says the rest.
      fee: string | null
      travel: boolean
    }[]
    // Once below the rows: "REI Co-op Mastercard rewards can be spent only
    // at REI."
    brandOnly: string[]
    previewBrandOnly: string[]
    // The sheet as a picture to share: what the site's image says, and
    // nothing else about the person (no notes, amounts or stores asked).
    share: {
      label: string
      accessibility: string
      title: string
      subtitle: string
      footer: string[]
      site: string
      filename: string
    }
    // The site's cheat-sheet pass (walletPass says what's sent).
    pass: {
      label: string
      note: string
      failed: string
      // Only when the wallet's point values change a row:
      // the pass counts points at earnrate's usual values.
      values: string | null
    }
  } | null
  cardsTitle: string
  // Under the front card: its bonus progress (`note`) or the picks it's
  // waiting for (`ask`), and beside either the ask for a fee card's renewal
  // date, which can wait, so it's never the screen's main button.
  cards: {
    card: CardRow
    note: string | null
    ask: boolean
    renewal: string | null
    action: string
  }[]
  cardPage: string // the front card's page
  addCards: string
  // Past `deckShown` cards the deck stacks the front one and the next few,
  // with "4 more cards" to show the rest.
  deckShown: number
  deckMore: string | null
  deckFewer: string
  // Hidden while there are no cards and no past cards: Bonus rules links
  // to the list for someone who wants to add those first.
  past: { title: string; count: string; shown: boolean }
  settings: string
  problems: string[]
  // The What changed list's row, while there are saved cards.
  changes: { title: string; count: string } | null
  // The earnrate score's link, shown before the slow score arrives; null
  // with no cards.
  score: { open: string } | null
}

// A fee coming up opens the card's page at whether its fee is worth it once
// its date is known; without one, the card's settings, where the date is
// set.
const opensOf = (item: {
  kind: string
  due: string | null
}): TodoRow['opens'] =>
  item.kind === 'renewal' && item.due !== null ? 'keep' : 'settings'

const focusOf = (kind: string): TodoRow['focus'] => {
  switch (kind) {
    case 'pick':
      return 'picks'
    case 'activate':
      return 'activations'
    case 'credit':
    case 'enroll':
      return 'credits'
    case 'bonus':
    case 'milestone':
    case 'intro':
      return 'bonus'
    case 'renewal':
    case 'cap':
      return 'anniversary'
    default:
      return null
  }
}

// An activation the issuer hasn't opened yet waits off the to-do until the
// day it opens; its reminder is set for that morning.
const notOpenYet = activationNotOpen

// Rows past these wait behind "N more"; the list is
// soonest first.
const TODO_SHOWN = 2

// My wallet's cheat sheet shows this many rows before "Show all", so the
// Plans, the score and the sheet start on the first screen.
const SHEET_SHOWN = 3

// Keep Plans above the tab bar on the 17e at default text size.
const DECK_SHOWN = 4

const cardCount = (n: number) => `${String(n)} card${n === 1 ? '' : 's'}`

// The cheat sheet's rows, as My wallet and a sent sheet show them.
// The part of a row's note that's a condition on its rate (the cards a
// store takes, the travel site to book through), without the wallet's own
// reminders: the share picture says it as the sheet does.
function rowCondition(
  c: Catalog,
  item: (typeof EVERYDAY_PURCHASES)[number],
  row: ReturnType<typeof cheatSheet>['rows'][number],
): string | null {
  if (row.note === null) return null
  const m =
    'merchant' in item ? resolveMerchantById(c, item.merchant, null) : null
  const sites =
    'category' in item && item.travel !== undefined && row.via !== undefined
      ? travelSources(c, item.travel, null).flatMap((s) =>
          s.kind === 'site' && s.site.site === row.via
            ? [siteReminder(s.site, null)]
            : [],
        )
      : []
  const conditions = [
    ...(m?.accepts ? [`${onlyNetworksText(m.accepts, m.channel)}.`] : []),
    ...sites,
  ]
  let rest = row.note
  const said: string[] = []
  for (const text of conditions)
    if (rest.startsWith(text)) {
      said.push(text)
      rest = rest.slice(text.length).trimStart()
    }
  return said.length === 0 ? null : said.join(' ')
}

function sheetRows(
  c: Catalog,
  sheet: ReturnType<typeof cheatSheet>,
): NonNullable<WalletHome['sheet']>['rows'] {
  const { shortName } = names()
  return sheet.rows.map((row, i) => {
    const item = EVERYDAY_PURCHASES[i]
    const fee =
      item || row.cardId === null
        ? null
        : (cardOf(row.cardId).foreign_transaction_fee ?? null)
    return {
      label: row.label,
      query: item ? rowQuery(item) : null,
      cardId: row.cardId,
      name: row.cardId === null ? NO_CARD_OF_YOURS : shortName(row.cardId),
      narrowName:
        row.cardId === null ? NO_CARD_OF_YOURS : narrowName(c, row.cardId),
      rate:
        row.effectiveReturnPct === null
          ? ''
          : rowFigure(row.effectiveReturnPct, row.brandOnly),
      note: item || row.brandOnly ? row.note : null,
      condition: item ? rowCondition(c, item, row) : null,
      fee: fee === null || fee === 0 ? null : travelFee(fee).fee,
      travel: item === undefined,
      via: row.via ?? null,
      art: row.cardId === null ? null : artOf(row.cardId),
    }
  })
}

// My wallet, top to bottom: the cheat sheet, the to-do, the cards and what
// each needs, and how many cards the person used to have.
export function walletHome(request: {
  wallet?: unknown
  today?: string
  spending?: unknown
  trip?: unknown // the trip saved on this phone (`TripInput`)
  adds?: unknown // Day one's picker adds on this phone (`LocalAdd`)
}): WalletHome {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  const held = heldIds(wallet)
  const { shortName } = names()
  const problems = wallet ? walletProblems(wallet, c) : []
  const past = wallet?.past_cards ?? []
  const base = {
    todoTitle: 'To do',
    todoFewer: 'Show fewer',
    cardsTitle: 'Your cards',
    deckShown: DECK_SHOWN,
    deckMore: (() => {
      const hidden = (wallet?.cards.length ?? 0) - DECK_SHOWN
      return hidden > 0
        ? `${String(hidden)} more card${hidden === 1 ? '' : 's'}`
        : null
    })(),
    deckFewer: 'Fewer cards',
    cardPage: ANSWER_LABELS.cardPage,
    addCards: 'Add cards',
    past: {
      title: "Cards you've had",
      count: past.length === 0 ? 'None' : cardCount(past.length),
      shown: past.length > 0 || (wallet?.cards.length ?? 0) > 0,
    },
    settings: 'Settings',
    problems,
    plans: planTiles(
      c,
      wallet && problems.length === 0 ? wallet : null,
      request.trip,
      today,
    ),
    changes:
      wallet && wallet.cards.length > 0
        ? {
            title: WHAT_CHANGED.title,
            count: changeCount(
              recentCardChanges(
                c,
                wallet.cards.map((h) => h.id),
                today,
                names().shortName,
              ).length,
            ),
          }
        : null,
    score:
      wallet && wallet.cards.length > 0 && problems.length === 0
        ? { open: SCORE_OPEN }
        : null,
  }
  if (!wallet || wallet.cards.length === 0 || problems.length > 0)
    return {
      ...base,
      todo: [],
      todoShown: TODO_SHOWN,
      todoMore: null,
      notes: [],
      sheet: null,
      cards: [],
    }
  const items = checklistRows(
    c,
    wallet,
    today,
    undefined,
    shortName,
    spendingOf(request.spending),
  ).filter((i) => !notOpenYet(i, today))
  const reviews = setupRowReviews(c, wallet, request.adds, today)
  const review = (i: (typeof items)[number]) => {
    const ids = i.row.setupIds
    const r = reviews.get(i.cardId)
    return ids && r?.ids.some((id) => ids.includes(id)) ? r : null
  }
  const todo = groupTodo(
    items
      .filter((i) => i.row.note !== true)
      .map((i): TodoRow & { name: string } => ({
        id: `${i.kind}-${i.cardId}-${i.ref ?? i.text}`,
        reminderEligible:
          reminderLead(i) !== null && (reminderDue(i) ?? '') >= today,
        cardId: i.cardId,
        art: artOf(i.cardId),
        title: i.row.title,
        // The card's name, and the amount with its dot ("· $7 left"), each
        // stay on one line; a wrap falls before the dot.
        detail:
          i.row.amount === null
            ? i.row.card.replace(/ /g, '\u00a0')
            : `${i.row.card.replace(/ /g, '\u00a0')} ·\u00a0${i.row.amount.replace(/ /g, '\u00a0')}`,
        when: (() => {
          const r = review(i)
          return r ? `Review ${nearDate(r.date, today)}` : i.row.when
        })(),
        button: i.row.button,
        url: i.row.url ?? null,
        // A pick row without a button is made at the issuer: Settings opened
        // at the picks would save them for this period.
        focus:
          i.kind === 'pick' && i.row.button === null ? null : focusOf(i.kind),
        pace: (() => {
          const pace =
            i.kind === 'bonus' ? paceOf(c, wallet, i.cardId, today) : null
          return pace ? { text: pace.short, behind: pace.behind } : null
        })(),
        opens: review(i) ? 'day-one' : opensOf(i),
        cards: [],
        name: i.row.card,
      })),
  )
  const notes = items
    .filter((i) => i.row.note === true)
    .map((i) => ({
      text: i.row.title,
      button: i.row.url === undefined ? null : i.row.button,
      url: i.row.url ?? null,
    }))
  const sheet = cheatSheet(c, wallet, today, EVERYDAY_PURCHASES, {
    previewRows: SHEET_SHOWN,
  })
  return {
    ...base,
    todo,
    todoShown: TODO_SHOWN,
    todoMore:
      todo.length > TODO_SHOWN
        ? `${String(todo.length - TODO_SHOWN)} more`
        : null,
    notes,
    sheet: {
      title: 'Cheat sheet',
      subtitle: sheetPictureSubtitle(sheet.quarter),
      shown: SHEET_SHOWN,
      more: 'Show all',
      fewer: 'Show less',
      share: {
        label: 'Share',
        accessibility: 'Share as an image',
        title: SHEET_PICTURE_TITLE,
        subtitle: sheetPictureSubtitle(sheet.quarter),
        footer: sheetPictureFooter(sheet.date),
        site: SHEET_PICTURE_SITE,
        filename: sheetPictureFile(sheet.quarter),
      },
      pass: {
        label: 'Add to Apple Wallet',
        note: PASS_NOTE_IN_APP,
        failed: PASS_FAILED,
        values: passDiffers(c, wallet, today)
          ? "The pass uses earnrate's default point values, so results may differ."
          : null,
      },
      rows: sheetRows(c, sheet),
      brandOnly: sheet.brandOnly,
      previewBrandOnly: sheet.previewBrandOnly ?? [],
    },
    cards: wallet.cards
      .filter((h) => names().cards.has(h.id))
      .map((h) => {
        const card = cardOf(h.id)
        const info = cardInfo(c, card, wallet, today)
        const needsPick = info.choices.some(
          (x) => x.default === null && !h.chosen?.picks[x.id],
        )
        const note =
          bonusLine(c, wallet, h, today) ?? milestoneLine(card, h, today)
        // Unset picks change answers; a renewal date only times a
        // reminder, so picks are asked first.
        const renewal =
          (card.annual_fee ?? 0) > 0 && anniversaryOf(h) === null && !needsPick
        return {
          card: cardRow(h.id, held),
          note,
          ask: note === null && needsPick,
          renewal: renewal ? RENEWAL_ASK : null,
          action: needsPick ? 'Set picks' : 'Settings',
        }
      }),
  }
}

// My wallet's number tile: what the cards net in a year on the person's
// spending (typical amounts until they set theirs), counting only the credits marked as used, as /rate's figure
// does, with what that assumes a tap away. Null with no cards.
export type WalletWorth = {
  value: string
  label: string
  title: string
  assumes: string[]
} | null

// This quarter's to-dos the year's figure counts as done, as the score
// names them: "Counts activating Chase Freedom Flex this quarter as done."
function countedAsDone(
  c: Catalog,
  wallet: Wallet,
  report: ReportCard[],
  today: string,
): string[] {
  const { shortName } = names()
  const parts = new Set<string>()
  for (const held of wallet.cards) {
    const card = c.cards.find((x) => x.id === held.id)
    if (!card) continue
    for (const a of activationsDue(c, card, held, today)) {
      if (a.from === null || a.from > today || (a.to !== null && a.to < today))
        continue
      parts.add(
        a.to !== null && quarterName(a.from, a.to) !== null
          ? `activating ${shortName(card.id)} this quarter`
          : `activating ${possessive(shortName(card.id))} bonus`,
      )
    }
    const given = report.find((x) => x.cardId === held.id)
    if (!given?.assumed) continue
    const taken = card.choices.filter(
      (x) => !x.automatic && (given.picks[x.id] ?? []).length > 0,
    )
    if (taken.length === 0) continue
    const many = taken.reduce((n, x) => n + x.pick, 0) > 1
    parts.add(
      `picking your ${shortName(card.id)} ${many ? 'categories' : 'category'}`,
    )
  }
  return parts.size === 0 ? [] : [`Counts ${listed([...parts])} as done.`]
}

export function walletWorth(request: {
  wallet?: unknown
  today?: string
  spending?: unknown
}): WalletWorth {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  if (!wallet) return null
  const input = walletReportInput(c, wallet)
  if (input.cards.length === 0) return null
  const spending = spendingOf(request.spending)
  const r = reportStart(c, input, today, spending)
  // In whole dollars that add up to the (low) figure: the credits marked
  // as used are what's left once rewards and fees are rounded.
  const earned = Math.round(r.simulation.rewards)
  const fees = Math.round(r.simulation.annualFees + r.simulation.membershipFees)
  const credits = Math.round(r.net) - earned + fees
  const rewards = `${wholeDollars(earned)} in rewards${r.counted.length > 0 && credits > 0 ? ` and ${wholeDollars(credits)} in credits you use` : ''}`
  const currencies = [
    ...new Set(
      input.cards
        .map((h) => c.cards.find((k) => k.id === h.id)?.currency)
        .filter((x): x is string => x !== undefined && x !== 'cash'),
    ),
  ]
  const net = wholeDollars(r.net)
  const high =
    r.range === null
      ? null
      : `${r.range.low < 0 && r.range.high > 0 ? '+' : ''}${wholeDollars(r.range.high)}`
  const points =
    currencies.length === 0
      ? []
      : [
          `Points count at ${listed(
            currencies.map((id) => {
              const v = currencyValuation(c, wallet, id)
              return `${num(v.centsPerUnit)}¢ for ${currencyName(c, id)}${wallet.valuations[id] === undefined ? '' : ` (${YOUR_SAVED_VALUE})`}`
            }),
          )}.`,
        ]
  const basis = spendingBasisText(spending.typical, r.monthly)
  const done = countedAsDone(c, wallet, r.cards, today)
  // The range counts only the credits not yet answered.
  const answered = input.cards.some(
    (h) => (h.used?.length ?? 0) + (h.skipped?.length ?? 0) > 0,
  )
  const rest = answered ? 'the rest of your credits' : 'every credit'
  if (Math.round(r.net) >= 0)
    return {
      value: net,
      label: 'Your cards, a year after fees',
      title: 'How this is worked out',
      assumes: [
        basis,
        fees > 0
          ? `${rewards}, less ${wholeDollars(fees)} in fees.`
          : `${rewards}, no annual fees.`,
        ...done,
        ...(high === null || high === net
          ? []
          : [`Up to ${high} if you use ${rest}.`]),
        ...points,
      ],
    }
  // Fees above what the cards earn: the headline never shows a minus. It's
  // the figure with the credits used, or else the rewards with the fees
  // named beside them; the (i) has the rest.
  const breakdown = `${rewards}, less ${wholeDollars(fees)} in fees: ${wholeDollars(-Math.round(r.net))} short ${r.counted.length > 0 && credits > 0 ? 'before your other credits' : 'before credits'}.`
  const mark =
    r.range === null
      ? []
      : ['Mark the credits you use on each card to see your own number.']
  const upTo = r.range === null ? 0 : Math.round(r.range.high)
  if (upTo > 0)
    return {
      value: `Up to ${wholeDollars(upTo)}`,
      label: answered
        ? 'A year if you use the rest of your credits'
        : "A year if you use your cards' credits",
      title: 'How this is worked out',
      assumes: [
        basis,
        `${rewards}, less ${wholeDollars(fees)} in fees.`,
        ...done,
        answered
          ? `Plus ${wholeDollars(upTo - Math.round(r.net))} if you use the rest of your credits: ${wholeDollars(upTo)}.`
          : `Plus ${wholeDollars(upTo - Math.round(r.net))} in credits if you use every one: ${wholeDollars(upTo)}.`,
        ...mark,
        ...points,
      ],
    }
  return {
    value: wholeDollars(earned),
    label: `A year in rewards, before ${wholeDollars(fees)} in fees`,
    title: 'How this is worked out',
    assumes: [
      basis,
      breakdown,
      ...done,
      ...(r.range === null
        ? []
        : [
            upTo < 0
              ? `Still ${wholeDollars(-upTo)} short if you use ${rest}.`
              : `Up to ${wholeDollars(upTo)} if you use ${rest}.`,
          ]),
      ...mark,
      ...points,
    ],
  }
}

// ---------------------------------------------------------------------------
// The earnrate score (`src/engine/wallet-score.ts`), as the score screens,
// My wallet's badge, Moving up, the stamps and the share picture read it.

export type ScoreRankRow = {
  id: ScoreRank
  from: number
  to: number
  spoken: string
  moveUp: { title: string; text: string }
}

export type ScoreOpens =
  | {
      kind: 'settings'
      cardId: string
      focus:
        'picks' | 'activations' | 'credits' | 'bonus' | 'anniversary' | null
    }
  | { kind: 'credits' }
  | { kind: 'next' }
  | { kind: 'todo' }
  | { kind: 'card'; cardId: string }

type ScoreRow = {
  label: string
  value: string
  detail: string
  opens: ScoreOpens | null // null with nothing to do there: no tap
}

export type WalletScoreScreen = {
  version: string
  // The credits step's words while any held credit is unanswered; the
  // score shows all the same, counting them as not used.
  credits: {
    title: string
    lead: string
    cardIds: string[]
    unanswered: number
    button: string
  } | null
  score: number
  outOf: string
  label: string
  notCredit: string
  rank: ScoreRankRow
  next: { rank: ScoreRank; points: number; text: string } | null
  sentence: string
  rows: { setUp: ScoreRow; credits: ScoreRow; cards: ScoreRow }
  raise: {
    title: string
    rows: {
      id: string
      kind: RaiseRow['kind']
      title: string
      detail: string // under the title: "They don't count until you do"
      tag: string | null // a to-do due this quarter: "This quarter · by Dec 14"
      points: string | null
      label: string
      opens: ScoreOpens
    }[]
  }
  how: { title: string; lines: string[] }
  ranks: ScoreRankRow[]
  // The raise-it list's card to add, with the same points, when it adds at
  // least a point: one entry at most.
  cardPoints: { cardId: string; points: string; label: string }[]
  // `part: 'first'` left out the card to add's points: its raise-it row has
  // none and `cardPoints` is empty until `part: 'card'` gives the whole
  // score.
  cardPending?: true
  share: {
    title: string
    untitled: string
    cardsSwitch: string
    scoreSwitch: string
    footer: string
    url: string
    cards: { cardId: string; name: string; art: CardArt }[]
  }
  dataChanged: string
} | null

type ScoreRaiseRow = (EngineScore | FirstScore)['raise'][number]

const SCORE_OPEN = 'See your earnrate score'

const SCORE_WORDS = {
  creditsTitle: 'Answer your credits',
  creditsLead: 'Tap the credits you use. The rest count as not used.',
  creditsDetail: "They don't count until you do",
  label: 'earnrate score',
  setUp: 'Set up',
  credits: 'Credits',
  cards: 'Cards',
  raise: 'Raise your score',
  how: 'How this is worked out',
  quarter: 'This quarter',
  untitled: 'My earnrate rank',
  cardsSwitch: 'Show my cards',
  scoreSwitch: 'Show my score',
  footer: 'earnrate.dev/rate',
  url: 'https://earnrate.dev/rate',
  dataChanged: 'Card terms changed since your last score.',
} as const

const MOVE_UP: Record<ScoreRank, string> = {
  '1x': 'under half of what',
  '2x': 'half or more of what',
  '3x': '70% or more of what',
  '4x': '80% or more of what',
  '5x': '90% or more of what',
  '10x': 'about all',
}

// Each rank, with Moving up's line for one card or several: "Your card
// earns 80% or more of what it could for your spending."
const scoreRankRows = (one: boolean): ScoreRankRow[] =>
  SCORE_RANKS.map((r, i) => ({
    id: r.rank,
    from: r.from,
    to: (SCORE_RANKS[i + 1]?.from ?? 101) - 1,
    spoken: rankSpokenLabel(r.rank),
    moveUp: {
      title: `You're ${rankLabel(r.rank)} now`,
      text: one
        ? `Your card earns ${MOVE_UP[r.rank]} it could for your spending.`
        : `Your cards earn ${MOVE_UP[r.rank]} they could for your spending.`,
    },
  }))

const pointsWord = (n: number) => `${String(n)} ${n === 1 ? 'point' : 'points'}`

// The from-scratch best for this spending, memberships and point values:
// the slow half of a score, which the app keeps for the day and hands back.
export function scoreScratch(request: {
  wallet?: unknown
  today?: string
  spending?: unknown
}): ScratchBest | null {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  if (!wallet) return null
  return scratchBest(
    c,
    walletScoreInput(c, wallet, today),
    today,
    spendingOf(request.spending),
  )
}

const scratchOf = (raw: unknown): ScratchBest | undefined => {
  if (raw === null || typeof raw !== 'object') return undefined
  const { cardIds, net } = raw as Record<string, unknown>
  return Array.isArray(cardIds) &&
    cardIds.every((id) => typeof id === 'string') &&
    typeof net === 'number' &&
    Number.isFinite(net)
    ? { cardIds, net }
    : undefined
}

// A card's name in the score's share picture, whose columns are narrow:
// the data's short name where it has one ("BofA Customized Cash").
export function scorePictureName(id: string): string {
  return cardOf(id).short_name ?? names().shortName(id)
}

// The score screen's JSON; null with no cards (or none earnrate knows).
// Pass `scratch` from `scoreScratch` to skip the slow half. `part: 'first'`
// leaves out the card to add's points (`cardPending`) unless its search is
// kept already; `part: 'card'` then gives the whole score, as no `part` does.
export function walletScore(request: {
  wallet?: unknown
  today?: string
  spending?: unknown
  scratch?: unknown
  part?: unknown
}): WalletScoreScreen {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  if (!wallet) return null
  const { shortName } = names()
  const input = walletScoreInput(c, wallet, today)
  const scratch = scratchOf(request.scratch)
  const spending = spendingOf(request.spending)
  const options = {
    ...(scratch === undefined ? {} : { scratch }),
    cardName: shortName,
  }
  let s: EngineScore | FirstScore | null
  if (request.part === 'first' || request.part === 'card') {
    const first = walletScoreFirst(c, input, today, spending, options)
    const card =
      first === null
        ? null
        : cardToAddPoints(c, input, today, spending, first, {
            kept: request.part === 'first',
          })
    s =
      first === null
        ? null
        : card === undefined
          ? first
          : withCardPoints(first, card)
  } else s = scoreOfWallet(c, input, today, spending, options)
  if (s === null) return null
  const pending = s.cardPoints === null
  const unanswered = s.creditsUnanswered > 0
  const held = input.cards.map((h) => h.id)
  const openCredits = s.raise.find((r) => r.kind === 'credits')
  const opensOf = (r: ScoreRaiseRow): ScoreOpens =>
    r.kind === 'todo'
      ? {
          kind: 'settings',
          cardId: r.cardId,
          focus: r.action === 'activate' ? 'activations' : 'picks',
        }
      : r.kind === 'credits'
        ? { kind: 'credits' }
        : { kind: 'card', cardId: r.cardId }
  const raiseRow = (r: ScoreRaiseRow) => {
    const due = r.kind === 'todo' ? r.due : null
    const by = due === null ? null : `by ${nearDate(due, today)}`
    const tag = by === null ? null : `${SCORE_WORDS.quarter} · ${by}`
    // The tag says the quarter, so the title doesn't say it again
    // ("Activate Freedom Flex", tagged "This quarter · by Dec 14"); /rate's
    // rows have no tag and keep it.
    const quarter = SCORE_WORDS.quarter.toLowerCase()
    const named =
      r.kind === 'card' ? `${r.title} · ${shortName(r.cardId)}` : r.title
    const title =
      tag !== null && named.endsWith(` ${quarter}`)
        ? named.slice(0, -` ${quarter}`.length)
        : named
    const points = r.kind === 'credits' || r.points === 0 ? null : r.points
    const detail = r.kind === 'credits' ? SCORE_WORDS.creditsDetail : ''
    // The tag read once and lowercase: "Activate Freedom Flex this
    // quarter, by Dec 14, 3 points".
    const spoken = [
      by === null ? title.replace(' · ', ', ') : `${title} ${quarter}`,
      ...(by === null ? [] : [by]),
      ...(points === null ? [] : [pointsWord(points)]),
    ].join(', ')
    return {
      id:
        r.kind === 'todo'
          ? r.id
          : r.kind === 'credits'
            ? 'credits'
            : `card:${r.cardId}`,
      kind: r.kind,
      title,
      detail,
      tag,
      points: points === null ? null : pointsText(points),
      label: detail === '' ? spoken : `${spoken}. ${detail}`,
      opens: opensOf(r),
    }
  }
  const { setUp, credits } = s.rows
  const answeredCredits = credits.used + credits.skipped
  const rows = {
    setUp: {
      label: SCORE_WORDS.setUp,
      value:
        setUp.todos === 0
          ? 'All set'
          : `${String(setUp.todos)} to-do${setUp.todos === 1 ? '' : 's'}`,
      // A tap opens My wallet's to-do, which lists every one.
      detail: '',
      opens: setUp.todos === 0 ? null : ({ kind: 'todo' } as const),
    },
    credits: {
      label: SCORE_WORDS.credits,
      value: unanswered
        ? `${String(credits.unanswered)} to answer`
        : answeredCredits === 0
          ? 'None on your cards'
          : `${String(credits.used)} of ${String(answeredCredits)} used`,
      detail:
        Math.round(credits.dollars) > 0
          ? `${wholeDollars(credits.dollars)} a year${unanswered ? ' so far' : ''}`
          : '',
      opens:
        !unanswered && answeredCredits === 0
          ? null
          : ({ kind: 'credits' } as const),
    },
    cards: {
      label: SCORE_WORDS.cards,
      value: s.rows.cards.cardId === null ? 'None to add' : 'One worth adding',
      // The card it names, opened as the raise-it row opens it; Next card's
      // list ranks on two years with welcome bonuses, so its top card may
      // be another.
      ...(s.rows.cards.cardId === null
        ? { detail: '', opens: { kind: 'next' } as const }
        : {
            detail: shortName(s.rows.cards.cardId),
            opens: { kind: 'card', cardId: s.rows.cards.cardId } as const,
          }),
    },
  }
  const rankRows = scoreRankRows(s.cards === 1)
  const base = {
    version: dataVersion,
    outOf: OUT_OF_100,
    notCredit: NOT_A_CREDIT_SCORE,
    rows,
    ranks: rankRows,
    dataChanged: SCORE_WORDS.dataChanged,
  }
  const share = (score: number) => ({
    title: scoreShareTitle(score),
    untitled: SCORE_WORDS.untitled,
    cardsSwitch: SCORE_WORDS.cardsSwitch,
    scoreSwitch: SCORE_WORDS.scoreSwitch,
    footer: SCORE_WORDS.footer,
    url: SCORE_WORDS.url,
    cards: held.map((id) => ({
      cardId: id,
      name: scorePictureName(id),
      art: artOf(id),
    })),
  })
  const net = Math.round(s.net)
  const yardstick = wholeDollars(s.yardstick)
  const addsCard = s.yardstickKind === 'add' && s.rows.cards.cardId !== null
  const nextText = toNextRankText(s)
  const rank = rankRows.find((r) => r.id === s.rank)
  if (rank === undefined) return null
  return {
    ...base,
    credits:
      openCredits?.kind === 'credits'
        ? {
            title: SCORE_WORDS.creditsTitle,
            lead: SCORE_WORDS.creditsLead,
            cardIds: openCredits.cardIds,
            unanswered: s.creditsUnanswered,
            button: SCORE_OPEN,
          }
        : null,
    score: s.score,
    label: `${SCORE_WORDS.label} ${String(s.score)} ${OUT_OF_100}`,
    rank,
    next:
      s.next === null || nextText === null
        ? null
        : { rank: s.next.rank, points: s.next.points, text: nextText },
    sentence: scoreSentence(s),
    // The engine's raise rows, the set /rate lists and the sentence counts,
    // with the credits to answer first.
    raise: {
      title: SCORE_WORDS.raise,
      rows: [
        ...(openCredits ? [openCredits] : []),
        ...s.raise.filter((r) => r.kind !== 'credits'),
      ].map(raiseRow),
    },
    how: {
      title: SCORE_WORDS.how,
      lines: [
        net >= 0
          ? // "= 71 out of 100" stays on one line.
            `${wholeDollars(net)} ÷ ${yardstick} =\u00a0${String(s.score)}\u00a0${OUT_OF_100.replace(/ /g, '\u00a0')}`
          : s.cards === 1
            ? 'Your card earns less than its fee, so it scores 0'
            : 'Your cards earn less than their fees, so they score 0',
        s.yardstickKind === 'scratch'
          ? s.scratchWithYours
            ? '100 means your card with the best card to add next to it, counted without any credits'
            : `100 means ${s.scratch.cardIds.length === 2 ? 'the best two cards' : 'the best card'} for this spending, counted without any credits`
          : `100 means your ${s.cards === 1 ? 'card' : 'cards'} ${yardstickWith(s) ?? 'as set up today'}`,
        ...(addsCard
          ? [
              `A card to add counts once it adds ${wholeDollars(CARD_TO_ADD_LINE)} a year or more`,
            ]
          : []),
        ...(answeredCredits === 0 && credits.unanswered === 0
          ? []
          : credits.used === 0
            ? ['No credits count, since none are marked used']
            : s.yardstickKind === 'scratch'
              ? [
                  `Your ${s.cards === 1 ? 'card counts' : 'cards count'} only the credits you've marked used`,
                ]
              : ["Both figures count only the credits you've marked used"]),
      ],
    },
    cardPoints: (s.cardPoints ?? [])
      .filter((p) => p.points > 0)
      .map((p) => ({
        cardId: p.cardId,
        points: pointsText(p.points),
        label: `Adds ${String(p.points)} to your earnrate score`,
      })),
    share: share(s.score),
    ...(pending ? { cardPending: true as const } : {}),
  }
}

// ---------------------------------------------------------------------------
// A saved card's settings: only what that card needs.

// A held card's credits as tiles to mark used or not, as card settings and
// the card page's fee section both show them; "2 of 4 · $240/yr" (or "None")
// says what's marked used.
export type CreditMarks = {
  title: string
  summary: string
  tiles: {
    id: string
    name: string
    worth: string | null
    answer: 'used' | 'skipped' | null
    state: string // "Used", "Not used", "Not answered", for VoiceOver
    // Under the amount: what a credit of a card not held needs ("Needs paid
    // Instacart+").
    note?: string | null
  }[]
  enroll: string | null
}

export type CardSettings = {
  card: CardRow
  note: string | null
  picks: PickGroup[]
  activationsTitle: string
  activations: ActivationRow[]
  credits:
    | (CreditMarks & {
        all: string
        none: string
        detailsTitle: string
        details: {
          id: string
          name: string
          text: string
          used: { label: string; value: number; max: number } | null
          night: {
            label: string
            value: number | null
            placeholder: string
          } | null
        }[]
      })
    | null
  // "Fee date" or "Anniversary" by the month and day, and why earnrate
  // asks, a tap away. Only a hand-set date is `clearable`: one from the
  // account's opening day comes straight back.
  anniversary: {
    label: string
    why: string
    month: number
    day: number
    clearable: boolean
  } | null
  intro: {
    title: string
    lines: string[]
    label: string
    opened: string | null
  } | null
  bonus: {
    title: string
    offer: string
    label: string
    tracking: boolean
    openedLabel: string
    opened: string | null
    // Beside the calendar that turning tracking on opens when the account
    // has no date: tracking is saved only with one.
    needsDate: string
    spentLabel: string
    spent: number
    // What's left by when, a month, and whether it's on pace.
    pace: { text: string; behind: boolean } | null
    // Opens Day one's offer editor, the same one as Confirm my offer.
    edit: string
  } | null
  milestone: {
    title: string
    lines: string[]
    label: string
    spent: number | null
  } | null
  remove: string
  cardPage: string
}

const STATE_WORDS = { used: 'Used', skipped: 'Not used' }

function creditMarks(
  c: Catalog,
  cardId: string,
  choices: CreditChoice[],
): CreditMarks {
  const used = choices.filter((x) => x.answer === 'used')
  const yearly = used.reduce((sum, x) => sum + (x.yearly ?? 0), 0)
  return {
    title: 'Credits you use',
    summary:
      used.length === 0
        ? 'None'
        : `${String(used.length)} of ${String(choices.length)} · ${wholeDollars(yearly)}/yr`,
    tiles: choices.map((x) => ({
      id: x.id,
      name: x.name,
      worth: creditWorth(x),
      answer: x.answer,
      state: x.answer === null ? 'Not answered' : STATE_WORDS[x.answer],
    })),
    enroll: enrollLine(c, cardId, choices),
  }
}

export function cardSettings(request: {
  wallet?: unknown
  id: string
  today?: string
}): CardSettings {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet) ?? EMPTY
  const card = cardOf(request.id)
  const h = wallet.cards.find((k) => k.id === card.id)
  if (!h) throw new Error(`${names().shortName(card.id)} isn't in My wallet.`)
  const info = cardInfo(c, card, wallet, today)
  const choices = creditChoices(c, card, h, today, wallet.valuations)
  const credits = creditStates(c, card, h, today)
  const nights = nightStates(c, wallet.valuations, card, h)
  const milestones = milestoneSummaries(card, h, today)
  const tracked = milestones.find((m) => m.tracked)
  const fee = (card.annual_fee ?? 0) > 0
  const anniversary = anniversaryOf(h)
  const cents = currencyValuation(c, wallet, card.currency).centsPerUnit
  return {
    card: cardRow(card.id, heldIds(wallet)),
    note: bonusLine(c, wallet, h, today) ?? milestoneLine(card, h, today),
    picks: pickGroups(c, card, wallet, h, today),
    activationsTitle: `Bonuses you've activated with ${names().issuerName(card.issuer)}`,
    activations: activationRows(c, card, h, today),
    credits:
      choices.length === 0
        ? null
        : {
            ...creditMarks(c, card.id, choices),
            all: 'All',
            none: 'None',
            detailsTitle: 'Credit details',
            details: [
              ...credits.map((x) => ({
                id: x.credit.id,
                name: capitalize(x.name),
                text: creditDetailText(x),
                used: usedSoFarShown(x)
                  ? {
                      label: `Used so far ${CREDIT_THIS_PERIOD[x.period]}`,
                      value: x.used,
                      max: x.periodAmount,
                    }
                  : null,
                night: null,
              })),
              ...nights.map((n) => ({
                id: n.night.id,
                name: capitalize(FREE_NIGHT_NAME),
                text: nightDetailText(c, card, n, cents),
                used: null,
                night: {
                  label: `Worth to you${n.value === null ? '' : ' (optional)'}, in dollars`,
                  value: n.own,
                  placeholder:
                    n.value === null ? '' : String(Math.round(n.value)),
                },
              })),
            ],
          },
    anniversary:
      info.needsAnniversary || fee
        ? {
            label: RENEWAL_DATE,
            why: `${anniversaryLabel(info.needsAnniversary, fee)}.`,
            month: Number(anniversary?.slice(0, 2) ?? 0),
            day: Number(anniversary?.slice(3, 5) ?? 0),
            clearable: h.anniversary !== undefined,
          }
        : null,
    intro:
      info.introRates.length === 0
        ? null
        : {
            title: 'First-year rate',
            lines: info.introRates.map((i) => `${capitalize(i.text)}.`),
            label: 'Account opened',
            opened: h.opened ?? h.bonus?.opened ?? null,
          },
    bonus:
      card.welcome_offer || h.bonus
        ? {
            title: 'Welcome bonus',
            offer: offerLine(c, card, today),
            label: "I'm working on this card's welcome bonus",
            tracking: h.bonus !== undefined,
            openedLabel: 'Account opened',
            opened: h.bonus?.opened ?? h.opened ?? null,
            needsDate:
              'The bonus deadline counts from the day you opened the account. Nothing is tracked until you save that day.',
            spentLabel: 'Spent toward it so far',
            spent: h.bonus?.spent ?? 0,
            edit: DAY_ONE_OFFER.editorTitle,
            pace: (() => {
              const status = bonusStatus(c, wallet, h, today)
              if (status?.state === 'met' && status.spend !== null)
                return {
                  text: firstPurchaseBonus(status)
                    ? 'Qualifying purchase recorded.'
                    : `You've spent the ${money(status.spend)} this bonus needs.`,
                  behind: false,
                }
              const pace = paceOf(c, wallet, card.id, today)
              return pace ? { text: pace.text, behind: pace.behind } : null
            })(),
          }
        : null,
    milestone:
      milestones.length === 0
        ? null
        : {
            title: 'Spend bonus',
            lines: info.milestones.map((m) => m.text),
            label: 'Spent on this card so far this year',
            spent: tracked ? tracked.spent : null,
          },
    remove: 'Remove from My wallet',
    cardPage: 'Card page',
  }
}

// One change from a card's settings, made by the same rules the site's
// controls follow, then saved through the wallet's update rules.
export type CardEdit =
  | { pick: { choice: string; option: string } }
  | { activate: { rule: string; on: boolean } }
  | { credit: { tap: string; before: 'used' | 'skipped' | null } }
  // 'rest': every credit still unanswered marked not used.
  | { credits: 'all' | 'none' | 'rest' }
  | { creditUsed: { id: string; dollars: number } }
  | { nightValue: { id: string; dollars: number | null } }
  // Month 0 takes the saved date away.
  | { anniversary: { month: number; day: number } }
  | { tracking: { on: boolean; opened: string | null } }
  | { opened: { date: string | null; tracking: boolean } }
  | { spent: { dollars: number; opened: string | null } }
  | { milestoneSpent: number }

const two = (n: number) => String(n).padStart(2, '0')

function cardInputFor(
  c: Catalog,
  wallet: Wallet,
  card: Card,
  h: WalletCard,
  edit: CardEdit,
  today: string,
): Omit<CardInput, 'id'> | null {
  if ('pick' in edit) {
    const choice = card.choices.find((x) => x.id === edit.pick.choice)
    if (!choice) return null
    const chosen = h.chosen?.picks[choice.id] ?? []
    const option = edit.pick.option
    const on = chosen.includes(option)
    const next =
      choice.pick === 1
        ? [option]
        : on
          ? chosen.filter((o) => o !== option)
          : chosen.length < choice.pick
            ? [...chosen, option]
            : chosen
    return { picks: { [choice.id]: next } }
  }
  if ('activate' in edit) {
    const group = activationGroup(card, edit.activate.rule)
    return {
      activated: edit.activate.on
        ? [...new Set([...h.activated, edit.activate.rule])]
        : h.activated.filter((r) => !group.includes(r)),
    }
  }
  if ('credit' in edit || 'credits' in edit) {
    const choices = creditChoices(c, card, h, today, wallet.valuations)
    let change: MarksChange
    if ('credit' in edit) {
      const tile = choices.find((x) => x.id === edit.credit.tap)
      if (!tile) return null
      change = tapChange(tile, edit.credit.before)
    } else if (edit.credits === 'rest') {
      const open = choices.filter((x) => x.answer === null).map((x) => x.id)
      if (open.length === 0) return null
      change = { skip: open }
    } else {
      change =
        edit.credits === 'all'
          ? { use: choices.map((x) => x.id) }
          : noneChange(choices)
    }
    const marks = settledMarks(
      card,
      h,
      changedMarks(heldMarks(card, h), change),
    )
    return { enrolled: marks.used, skippedCredits: marks.skipped }
  }
  if ('creditUsed' in edit)
    return {
      creditUsed: {
        [edit.creditUsed.id]: Math.max(0, edit.creditUsed.dollars),
      },
    }
  if ('nightValue' in edit) {
    const d = edit.nightValue.dollars
    return {
      nightValues: {
        [edit.nightValue.id]:
          d === null || d <= 0 ? null : Math.min(d, MAX_NIGHT_VALUE),
      },
    }
  }
  if ('anniversary' in edit) {
    const { month, day } = edit.anniversary
    return month > 0 && day > 0
      ? { anniversary: `${two(month)}-${two(day)}` }
      : null
  }
  if ('tracking' in edit)
    return trackingChange(h, edit.tracking.on, edit.tracking.opened ?? '', '')
  if ('opened' in edit)
    return openedChange(h, edit.opened.date ?? '', {
      tracking: edit.opened.tracking,
      introRates: cardInfo(c, card, null, today).introRates.length > 0,
      unsaved: '',
    })
  if ('spent' in edit)
    return spentChange(h, edit.spent.opened ?? '', String(edit.spent.dollars))
  const dollars = Math.max(0, edit.milestoneSpent)
  return {
    milestoneSpent: Object.fromEntries(
      milestoneSummaries(card, h, today).map((m) => [m.id, dollars]),
    ),
  }
}

// The wallet's update rules set an anniversary but never take one away, so
// the card is rewritten without it here. Totals kept by cardmember year stay
// in the file and count again once a date is back.
function withoutAnniversary(wallet: Wallet, id: string): Wallet {
  return {
    ...wallet,
    cards: wallet.cards.map((k) => {
      if (k.id !== id) return k
      const { anniversary, ...rest } = k
      return rest
    }),
  }
}

export function editCard(request: {
  wallet?: unknown
  id: string
  edit: CardEdit
  today?: string
}): Change {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  const h = wallet?.cards.find((k) => k.id === request.id)
  if (!wallet || !h)
    return { ok: false, error: "That card isn't in your wallet anymore." }
  if ('anniversary' in request.edit && request.edit.anniversary.month === 0)
    return { ok: true, wallet: withoutAnniversary(wallet, h.id), notes: [] }
  const card = cardOf(h.id)
  const input = cardInputFor(c, wallet, card, h, request.edit, today)
  if (input === null) return { ok: true, wallet, notes: [] }
  const result = changed(
    updateInWallet(c, wallet, { id: h.id, ...input }, today),
  )
  return result.ok
    ? result
    : { ok: false, error: namedRefusal(c, card, h, today, result.error) }
}

// The wallet's rules name a credit or spend bonus by its id, which MCP
// callers need; card settings say the credit's name instead, as they show
// it, and "the spend bonus".
function namedRefusal(
  c: Catalog,
  card: Card,
  h: WalletCard,
  today: string,
  error: string,
): string {
  const named: [string, string][] = [
    ...creditStates(c, card, h, today).map((x): [string, string] => [
      `'${x.credit.id}' credit`,
      `${capitalize(x.name)} credit`,
    ]),
    ...creditStates(c, card, h, today).map((x): [string, string] => [
      `'${x.credit.id}' is a credit on ${card.id}, not a rule: mark it with enrolled.`,
      `The ${x.name} credit on ${card.name} isn't activated here: mark it used under Credits you use.`,
    ]),
    ...card.milestones.map((m): [string, string] => [
      `'${m.id}' spend bonus`,
      'spend bonus',
    ]),
  ]
  const lines = error
    .split('\n')
    .map((line) =>
      named.reduce((text, [id, name]) => text.split(id).join(name), line),
    )
  return [...new Set(lines)].join('\n')
}

// ---------------------------------------------------------------------------
// Reminders, memberships and point values

export type WalletSettings = {
  membershipsTitle: string
  membershipsLead: string
  // The ones the saved cards use, or already on; the rest folded away.
  toggles: Toggle[]
  menus: Menu[]
  othersTitle: string
  otherToggles: Toggle[]
  otherMenus: Menu[]
  // The three notification switches share one group and one footnote; each
  // `footer` is behind the footnote's (i).
  notify: { title: string; privacy: string }
  reminders: {
    label: string
    short: string
    footer: string
    denied: string // when the phone has notifications off for earnrate
    openSettings: string
  }
  cardChanges: {
    label: string
    short: string
    footer: string
  }
  // Off unless turned on (`newsMornings` in news.ts).
  announcements: {
    label: string
    short: string
    footer: string
  }
  // On unless turned off: the wallet's copy in the person's own iCloud.
  icloud: { label: string; short: string; footer: string }
  points: {
    title: string
    transfer: Toggle | null
    values: {
      id: string
      name: string
      cents: number
      text: string // "1.7¢"
      own: boolean
      reset: string
    }[]
    range: string
    min: number
    max: number
    step: number
  } | null
  // The row that opens My spending: "Typical", or "$2,340/mo".
  spending: { title: string; value: string }
}

const HEAVY: Record<string, number> = VALUATION_PROFILES['points-heavy']

export function walletSettings(request: {
  wallet?: unknown
  spending?: unknown
}): WalletSettings {
  const c = loaded()
  const wallet = walletOf(request.wallet) ?? EMPTY
  const { toggles, menus } = membershipQuestions(c, wallet.memberships, null)
  const used = new Set(
    wallet.cards.flatMap((h) => {
      const card = names().cards.get(h.id)
      return card ? membershipsUsed(card) : []
    }),
  )
  const relevant = (id: string) =>
    used.has(id) || wallet.memberships.includes(id)
  const tiersUsed = (m: Menu) =>
    m.selected !== null || m.options.some((o) => used.has(o.id))
  const ids = [
    ...new Set(
      wallet.cards.flatMap((h) => {
        const card = names().cards.get(h.id)
        return card ? [cardValuation(c, wallet, card).currency] : []
      }),
    ),
  ].filter((id) => id !== 'cash')
  const valueOf = (id: string) => {
    const own = wallet.valuations[id]
    return typeof own === 'number'
      ? own
      : (c.currencies.find((x) => x.id === id)?.value_cents ?? 1)
  }
  const transferable = ids.filter((id) => HEAVY[id] !== undefined)
  const shown = {
    toggles: toggles.filter((t) => relevant(t.id)),
    menus: menus.filter(tiersUsed),
  }
  return {
    membershipsTitle: 'Memberships',
    membershipsLead: 'Some cards earn more with these.',
    ...shown,
    othersTitle:
      shown.toggles.length + shown.menus.length === 0
        ? 'All memberships'
        : 'Other memberships',
    otherToggles: toggles.filter((t) => !relevant(t.id)),
    otherMenus: menus.filter((m) => !tiersUsed(m)),
    spending: mySpendingRow(request.spending),
    notify: NOTIFY_SETTINGS,
    reminders: REMINDER_SETTING,
    cardChanges: CARD_CHANGES_SETTING,
    announcements: ANNOUNCEMENTS_SETTING,
    icloud: ICLOUD_SETTING,
    points:
      ids.length === 0
        ? null
        : {
            title: 'Point values',
            transfer:
              transferable.length === 0
                ? null
                : {
                    id: 'transfer',
                    label: TRANSFER_POINTS_ASK,
                    on: transferable.every(
                      (id) => wallet.valuations[id] === HEAVY[id],
                    ),
                  },
            values: ids.map((id) => ({
              id,
              name: currencyLabel(c, id),
              cents: valueOf(id),
              text: cents(valueOf(id)),
              own: typeof wallet.valuations[id] === 'number',
              reset: 'Reset',
            })),
            range: POINT_VALUE_RANGE,
            min: 0.1,
            max: 5,
            step: 0.1,
          },
  }
}

export type SettingsEdit =
  | { membership: { id: string; on: boolean } }
  | { tier: { group: string; id: string | null } }
  | { transfer: boolean }
  | { pointValue: { id: string; cents: number | null } }
  | { skippedIssuers: string[] } // the whole list, as the site's checkboxes

export function editSettings(request: {
  wallet?: unknown
  edit: SettingsEdit
}): Change {
  const c = loaded()
  const wallet = walletOf(request.wallet) ?? EMPTY
  const { edit } = request
  const has = wallet.memberships
  if ('membership' in edit) {
    const { id, on } = edit.membership
    return changed(
      withMemberships(
        c,
        wallet,
        on ? [...has, id] : has.filter((m) => m !== id),
      ),
    )
  }
  if ('tier' in edit) {
    const tiers = tierGroups(c).find((g) => g.group === edit.tier.group)?.tiers
    const ids = tiers?.map((t) => t.id) ?? []
    return changed(
      withMemberships(c, wallet, [
        ...has.filter((m) => !ids.includes(m)),
        ...(edit.tier.id === null ? [] : [edit.tier.id]),
      ]),
    )
  }
  if ('skippedIssuers' in edit)
    return changed(withSkippedIssuers(c, wallet, edit.skippedIssuers))
  if ('transfer' in edit) {
    const ids =
      walletSettings({ wallet })
        .points?.values.map((v) => v.id)
        .filter((id) => HEAVY[id] !== undefined) ?? []
    return changed(
      withValuations(
        c,
        wallet,
        Object.fromEntries(
          ids.map((id) => [id, edit.transfer ? (HEAVY[id] ?? null) : null]),
        ),
      ),
    )
  }
  const value = edit.pointValue.cents
  return changed(
    withValuations(c, wallet, {
      [edit.pointValue.id]:
        value === null
          ? null
          : Math.min(5, Math.max(0.1, Math.round(value * 10) / 10)),
    }),
  )
}

// ---------------------------------------------------------------------------
// Cards you've had

export type PastRow = {
  index: number
  card: CardRow
  months: {
    field: MonthAsk['field']
    label: string
    month: string | null // YYYY-MM
    never: boolean // a bonus that was never paid
    neverLabel: string | null
  }[]
  text: string | null
  ask: { label: string; ask: MonthAsk } | null
}

export type PastCards = {
  title: string
  lead: string
  rows: PastRow[]
  addTitle: string
  add: { issuer: string; cards: CardRow[] }[]
  remove: string
}

export function pastCards(request: {
  wallet?: unknown
  today?: string
}): PastCards {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet) ?? EMPTY
  const held = heldIds(wallet)
  const past = wallet.past_cards ?? []
  const { shortName } = names()
  const rows = past.flatMap((p, i): PastRow[] => {
    if (!names().cards.has(p.id)) return []
    const fields = repeatMonthFields(c, p.id)
    const again = pastCardNote(c, wallet, p.id, today)
    const ask =
      again.ask !== null &&
      !(
        !again.ask.held &&
        again.ask.pastIndex === i &&
        fields.includes(again.ask.field)
      )
        ? again.ask
        : null
    return [
      {
        index: i,
        card: cardRow(p.id, held),
        months: fields.map((field) => {
          const month = p[field]
          return {
            field,
            label: PAST_MONTH_LABELS[field],
            month: typeof month === 'string' ? month : null,
            never: month === false,
            neverLabel: field === 'bonus_received' ? 'It never paid one' : null,
          }
        }),
        text: again.text,
        ask:
          ask === null
            ? null
            : {
                label: `${shortName(ask.cardId)}: ${PAST_MONTH_LABELS[ask.field].toLowerCase()}`,
                ask,
              },
      },
    ]
  })
  const byIssuer = new Map<string, CardRow[]>()
  for (const card of c.cards) {
    if (!countsForRepeat(c, card.id) || past.some((p) => p.id === card.id))
      continue
    const row = cardRow(card.id, held)
    byIssuer.set(row.issuer, [...(byIssuer.get(row.issuer) ?? []), row])
  }
  return {
    title: "Cards you've had",
    lead: PAST_CARDS_LEAD,
    rows,
    addTitle: "Add a card you've had",
    add: [...byIssuer]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([issuer, list]) => ({
        issuer,
        cards: list.sort((a, b) => a.shortName.localeCompare(b.shortName)),
      })),
    remove: 'Remove',
  }
}

export type PastEdit =
  | { add: string }
  | { remove: number }
  | {
      month: {
        index: number
        field: MonthAsk['field']
        month: string | null
        never?: boolean
      }
    }
  | { ask: { ask: MonthAsk; month: string } }

export function editPastCards(request: {
  wallet?: unknown
  edit: PastEdit
  today?: string
}): Change {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet) ?? EMPTY
  const past = wallet.past_cards ?? []
  const { edit } = request
  const save = (list: PastCard[]) =>
    changed(withPastCards(c, wallet, list.map(pastCardInputOf), today))
  if ('add' in edit) return save([...past, { id: edit.add }])
  if ('remove' in edit) return save(past.filter((_, i) => i !== edit.remove))
  if ('month' in edit) {
    const { index, field, month, never } = edit.month
    return save(
      past.map((p, i) => {
        if (i !== index) return p
        const { [field]: _, ...rest } = p
        const value: string | false | null =
          never === true && field === 'bonus_received' ? false : month
        return value === null ? rest : { ...rest, [field]: value }
      }),
    )
  }
  const { ask, month } = edit.ask
  if (ask.held)
    return ask.field === 'bonus_received' &&
      wallet.cards.some((k) => k.id === ask.cardId)
      ? changed(
          updateInWallet(
            c,
            wallet,
            { id: ask.cardId, bonusReceived: month },
            today,
          ),
        )
      : { ok: false, error: 'That card is no longer in My wallet.' }
  if (ask.pastIndex === null || past[ask.pastIndex]?.id !== ask.cardId)
    return {
      ok: false,
      error: "That card is no longer under Cards you've had.",
    }
  return save(
    past.map((p, i) =>
      i === ask.pastIndex ? { ...p, [ask.field]: month } : p,
    ),
  )
}

// ---------------------------------------------------------------------------
// A card's page

export type CardPage = {
  id: string
  name: string
  shortName: string
  // Where the short name can't fit on one line: the cheat sheet widgets'
  // name ("Marriott Bonvoy Business" for its American Express card).
  narrowName: string
  issuer: string
  network: string
  fee: string
  foreignFee: string
  art: CardArt
  held: boolean
  earning: string[]
  // The same lines with the points named once, in earningCurrency ("5x on
  // hotels through Amex Travel"), when every line names the same ones.
  earningCurrency: string | null
  earningShort: string[]
  ratesNote: string | null
  offer: {
    terms: string
    asOf: string
    again: string
    note: string | null
    mayDiffer: string
  } | null
  offerHistory: string | null
  // Tiles, "$300/yr" over "Lululemon", with what each pays and how a tap
  // away.
  credits: { id: string; name: string; worth: string | null; text: string }[]
  perks: string[] // free nights, yearly points, spend bonuses, intro rates
  // As the static card pages show them: "Cell phone protection", "Up to
  // $800 a claim · $50 deductible"; the engine's sentence one tap away.
  protections: ProtectionRow[]
  feeWorth: string | null
  // Left out with `feeWorth: false` for a card that may have one, which
  // the app then asks cardFeeCheck for.
  feeWorthLater: boolean
  // A held fee card's credits to mark used, folded away in its fee section.
  creditUse: CreditMarks | null
  changes: string[]
  checked: string
  sources: string[]
  compare: string // the button that opens the picker for a second card
  // The row that opens Day one: a held card's setup, or a preview of any
  // card with credits or an offer, which saves nothing.
  dayOne: string | null
  // "Tell me when this offer goes up", for a card with a public offer
  // that isn't held; which cards are watched is kept by the app.
  watch: {
    label: string
    note: string
    denied: string
    openSettings: string
  } | null
}

// "4x Amex Membership Rewards at restaurants" as "4x at restaurants", with
// the points said once over the lines; left as they are unless every line
// names the same points after its rate.
function earningShort(
  lines: string[],
  currency: string,
): { earningCurrency: string | null; earningShort: string[] } {
  const short = lines.map((line) => {
    const space = line.indexOf(' ')
    return space > 0 && line.startsWith(`${currency} `, space + 1)
      ? `${line.slice(0, space)} ${line.slice(space + currency.length + 2)}`
      : null
  })
  return lines.length > 0 && short.every((l) => l !== null)
    ? { earningCurrency: currency, earningShort: short }
    : { earningCurrency: null, earningShort: lines }
}

// What a rate is paid in, as the rates say it: "cash back", "Amex
// Membership Rewards".
const earnUnit = (c: Catalog, currency: string) =>
  earnText(c, 1, currency).replace(/^\S+ /, '')

function creditUse(
  c: Catalog,
  card: Card,
  wallet: Wallet | null,
  today: string,
): CreditMarks | null {
  const h = wallet?.cards.find((k) => k.id === card.id)
  if (!wallet || !h || (card.annual_fee ?? 0) <= 0) return null
  const choices = creditChoices(c, card, h, today, wallet.valuations)
  return choices.length === 0 ? null : creditMarks(c, card.id, choices)
}

// A card's page: what the site's card page and search_cards say about it.
// Whether its fee is worth it takes seconds without a JIT, so the app asks
// for the page without it and fills it in from cardFeeCheck.
export function cardPage(request: {
  id: string
  wallet?: unknown
  today?: string
  feeWorth?: boolean
}): CardPage {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  const card = cardOf(request.id)
  const row = cardRow(card.id, heldIds(wallet))
  const info = cardInfo(c, card, wallet, today)
  const later = request.feeWorth === false
  const [details] =
    cardDetails(c, [card.id], wallet, today, {
      feeWorth: !later,
      sourceAddresses: false,
    }) ?? []
  const earning = details?.earning ?? []
  const o = card.welcome_offer
  const offer =
    o && inEffect(o, today)
      ? {
          terms: `${offerTerms(withOfferDays(c, card.id, o), currencyName(c, card.currency))}${o.valid_to ? `, through ${shortDate(o.valid_to)}` : ''}.`,
          asOf: offerSeenLine(card),
          again: repeatRuleText(c, card),
          note: o.note ?? null,
          mayDiffer: OFFERS_MAY_DIFFER,
        }
      : null
  return {
    id: card.id,
    name: card.name,
    shortName: row.shortName,
    narrowName: narrowName(c, card.id),
    issuer: row.issuer,
    network: NETWORK_NAMES[card.network] ?? card.network,
    fee: row.fee,
    foreignFee: foreignFeeText(card.foreign_transaction_fee),
    art: row.art,
    held: row.held,
    earning,
    ...earningShort(earning, earnUnit(c, card.currency)),
    ratesNote: info.ratesNote,
    offer,
    offerHistory: offerHistoryText(c, card, today)?.lead ?? null,
    credits: creditTiles(c, card, today).map((t) => ({
      id: t.id,
      name: t.name,
      worth: creditWorth({ yearly: t.yearly, night: false }),
      text: capitalize(info.credits.find((k) => k.id === t.id)?.text ?? ''),
    })),
    perks: [
      ...info.perks.map((p) => capitalize(p.text)),
      ...info.freeNights.map((n) => capitalize(n.text)),
      ...info.yearlyPoints.map((y) => capitalize(y.text)),
      ...info.milestones.map((m) => capitalize(m.text)),
      ...info.introRates.map((i) => `New accounts: ${i.text}`),
    ],
    protections: cardProtections(c, card.id, row.shortName).map((p) => {
      const e =
        p.kind === 'cell_phone'
          ? c.protections?.cell_phone.find((x) => x.card === card.id)
          : c.protections?.car_rental.find((x) => x.card === card.id)
      const coverage =
        p.kind === 'car_rental'
          ? (c.protections?.car_rental.find((x) => x.card === card.id)
              ?.coverage ?? null)
          : null
      const terms = protectionTerms(p.kind, {
        max: e?.max ?? null,
        deductible: e?.deductible ?? null,
        claims: e?.claims ?? null,
      })
      const value = [
        ...(coverage === null ? [] : [capitalize(coverage)]),
        ...(terms === ''
          ? []
          : [coverage === null ? capitalize(terms) : terms]),
      ].join(' · ')
      const [said] = heldProtections(
        c,
        PROTECTION_CATEGORY[p.kind === 'cell_phone' ? 'phone' : 'rental'],
        [{ cardId: card.id, name: row.shortName }],
      )
      return {
        kind: p.kind,
        label: protectionLabel(p.kind, null),
        line: value === '' ? 'Included' : value,
        trade: null,
        text: said?.text ?? p.text,
        cards: [],
      }
    }),
    feeWorth: details?.feeWorth?.text ?? null,
    feeWorthLater:
      later &&
      (card.annual_fee ?? 0) > 0 &&
      card.applications_closed === undefined,
    creditUse: creditUse(c, card, wallet, today),
    changes: details?.changes ?? [],
    checked: checkedText(card, today),
    sources: card.source_urls,
    compare: COMPARE.button,
    dayOne: row.held
      ? DAY_ONE.title
      : card.credits.length > 0 || offer !== null
        ? DAY_ONE.previewTitle
        : null,
    watch:
      !row.held && watchable(card, today)
        ? {
            ...WATCH_OFFER,
            denied: REMINDER_SETTING.denied,
            openSettings: REMINDER_SETTING.openSettings,
          }
        : null,
  }
}

// What the app keeps for a watched offer, from the card data now.
export function watchOffer(request: {
  id: string
  today?: string
}): WatchedOffer {
  return watchedOffer(
    loaded(),
    cardOf(request.id),
    request.today ?? localToday(),
  )
}

// Run after the app takes new card data: the notifications to post, and
// the watches to keep in place of those sent.
export function offerNews(request: {
  watched: WatchedOffer[]
  today?: string
}): { news: OfferNews[]; watched: WatchedOffer[] } {
  return watchedOfferNews(
    loaded(),
    request.watched,
    request.today ?? localToday(),
  )
}

// ---------------------------------------------------------------------------
// "Your cards changed": what an issuer changed on the saved cards, from the
// change record in the card data. The app keeps which cards to tell about
// and since when, readable while the phone is locked, so a background
// refresh needs no wallet.

const WHAT_CHANGED = {
  title: 'What changed',
  lead: `What banks changed on your cards in the last ${String(HOLDER_NEWS_DAYS)} days, from their own pages.`,
  empty: `Nothing in the last ${String(HOLDER_NEWS_DAYS)} days.`,
}

const CARD_CHANGES_SETTING = {
  label: 'When my cards change',
  short: 'A rate, fee or credit',
  footer:
    "earnrate checks each time it gets new card data, and tells you only about changes to cards you've saved, made since you saved them.",
}

const ANNOUNCEMENTS_SETTING = {
  label: 'Big card news',
  short: 'A new card or a short-lived offer, a few times a year',
  footer:
    'earnrate sends every phone the same short list with its card data. Your phone picks what fits your cards on its own.',
}

const changeCount = (n: number) =>
  n === 0 ? 'None lately' : `${String(n)} ${n === 1 ? 'change' : 'changes'}`

export type WhatChanged = {
  title: string
  lead: string
  empty: string
  changes: (CardChange & { art: CardArt })[]
}

export function whatChanged(request: {
  wallet?: unknown
  today?: string
}): WhatChanged {
  const ids = walletOf(request.wallet)?.cards.map((h) => h.id) ?? []
  return {
    ...WHAT_CHANGED,
    changes: recentCardChanges(
      loaded(),
      ids.filter((id) => names().cards.has(id)),
      request.today ?? localToday(),
      names().shortName,
    ).map((change) => ({ ...change, art: artOf(change.cardId) })),
  }
}

// Run after the app takes new card data, with the version it had before:
// the one notification to post, if any.
export function cardNews(request: { cards: WatchedCard[]; after: string }): {
  news: CardNews | null
} {
  return {
    news: cardNewsOf(
      loaded(),
      request.cards.filter((h) => names().cards.has(h.id)),
      request.after,
      names().shortName,
    ),
  }
}

// ---------------------------------------------------------------------------
// Card vs card: the site's /compare pages, with the saved wallet's point
// values, memberships and its own setup of either card.

const COMPARE = {
  button: 'Compare',
  title: 'Compare two cards',
  text: 'Where each earns more, and what each nets in a year',
  pickFirst: 'Pick the first card to compare.',
  prompt: 'Search cards',
  none: 'No cards match',
  yours: 'Your cards',
  often: 'Often compared',
  every: 'Every card',
  swap: 'Swap the cards',
  wins: 'Where each wins',
  earnsMore: 'Earns more',
  together: 'Together',
  offers: 'Welcome offers',
  small: 'Fine print',
}

export type ComparePicker = {
  title: string
  narrowTitle: string // the title with the narrow name, where it can't fit
  lead: string | null
  prompt: string
  none: string
  groups: { id: string; title: string; cards: CardRow[] }[]
}

// The cards to compare a card with: the person's own, then the ones it's
// usually weighed against (its closest sibling and the site's matchups),
// then every card, narrowed by what's typed. With no first card, every
// card to start from.
export function comparePicker(request: {
  id?: string | null
  query?: string
  wallet?: unknown
}): ComparePicker {
  const c = loaded()
  const wallet = walletOf(request.wallet)
  const held = heldIds(wallet)
  const { shortName } = names()
  const first = request.id ? cardOf(request.id) : null
  const query = request.query?.trim() ?? ''
  const shown = new Set(first ? [first.id] : [])
  const take = (list: Card[]) =>
    list
      .filter((card) => {
        if (shown.has(card.id)) return false
        if (!cardMatchesTyped(c, card, shortName, query)) return false
        shown.add(card.id)
        return true
      })
      .map((card) => cardRow(card.id, held))
  const yours = take(
    (wallet?.cards ?? []).flatMap((h) => names().cards.get(h.id) ?? []),
  )
  const often = first ? take(comparePartners(c, first)) : []
  const closeness = (card: Card) => {
    const { spoken, abbreviated } = cardNames(card, shortName)
    return query === ''
      ? 0
      : typedCloseness([...spoken, ...abbreviated, shortName(card.id)], query)
  }
  const every = take(
    c.cards
      .map((card) => ({ card, close: closeness(card) }))
      .sort(
        (x, y) =>
          x.close - y.close ||
          Number(x.card.business) - Number(y.card.business) ||
          shortName(x.card.id).localeCompare(shortName(y.card.id)),
      )
      .map((x) => x.card),
  )
  return {
    title: first ? `Compare ${shortName(first.id)} with` : COMPARE.title,
    narrowTitle: first
      ? `Compare ${narrowName(c, first.id)} with`
      : COMPARE.title,
    lead: first ? null : COMPARE.pickFirst,
    prompt: COMPARE.prompt,
    none: COMPARE.none,
    groups: [
      { id: 'yours', title: COMPARE.yours, cards: yours },
      { id: 'often', title: COMPARE.often, cards: often },
      { id: 'every', title: COMPARE.every, cards: every },
    ].filter((g) => g.cards.length > 0),
  }
}

export type CompareCellText = {
  rate: string // "4%", or why the card can't be used there
  note: string | null // what earning it takes
  usable: boolean
}

export type CompareRateRow = {
  id: string
  label: string
  a: CompareCellText
  b: CompareCellText
  winner: 'a' | 'b' | null
  spoken: string // the row for VoiceOver
}

export type CompareLine = {
  id: string
  label: string
  a: string
  b: string
  winner: 'a' | 'b' | null
  total: boolean // the line the others add up to
}

export type CompareOffer = {
  card: CardRow
  terms: string
  asOf: string | null
  firstYear: string | null
  again: string | null // the bank's repeat-bonus rule
  yours: string | null // what the rule means for this person
  warn: boolean // they likely can't get it
  ask: Ask
}

export type CompareScreen = {
  title: string
  titleSwapped: string // after the swap button
  // Both with the narrow names, where the short ones can't fit.
  narrowTitle: string
  narrowTitleSwapped: string
  a: CardRow
  b: CardRow
  swap: string
  verdict: string
  transfer: string | null
  basis: string
  earnsMore: string
  wins: {
    title: string
    rows: CompareRateRow[]
    more: { label: string; rows: CompareRateRow[] } | null
    notes: string[]
  }
  year: { title: string; rows: CompareLine[]; notes: string[] }
  together: { title: string; card: CardRow; lines: string[] } | null
  offers: { title: string; cards: CompareOffer[]; mayDiffer: string }
  small: { title: string; rows: CompareLine[] }
  cardPage: string
}

const plural = (n: number, one: string, many: string) =>
  `${String(n)} ${n === 1 ? one : many}`

// Two cards side by side, as the site's /compare page has them, on the
// person's spending (typical amounts until they set theirs) and the saved
// wallet: its point values and memberships, and for a card it holds, its
// picks and the credits marked used. Slow-ish, like whether a fee is worth
// it.
export function compareCards(request: {
  a: string
  b: string
  wallet?: unknown
  today?: string
  spending?: unknown
}): CompareScreen {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  const { shortName, feeLabel, requirementLines, membershipName } = names()
  const a = cardOf(request.a)
  const b = cardOf(request.b)
  if (a.id === b.id) throw new Error('Pick two different cards.')
  const held = heldIds(wallet)
  const spending = spendingOf(request.spending)
  const input = { ...walletInput(c, wallet), ...spending }
  const r = comparisonKit(c, today, input)(a, b)
  const yours =
    !spending.typical ||
    held.has(a.id) ||
    held.has(b.id) ||
    input.memberships.length > 0 ||
    Object.keys(input.valuations).length > 0
  const side = { a, b }
  const name = (id: string) => shortName(id)

  const cellText = (cell: CompareCell): CompareCellText => {
    const e = cell.entry
    if (!e)
      return {
        rate: cell.excluded ? 'Not accepted' : 'Not usable',
        note: null,
        usable: false,
      }
    const lines = [
      // A reminder already says what the rate is for.
      ...(e.reminder
        ? [e.reminder.replace(/\.$/, '')]
        : cell.where
          ? [capitalize(cell.where)]
          : []),
      ...requirementLines(
        e.cardId,
        e.requirements,
        rateEnds(e.cardId, e.matchedRule),
      ),
    ]
    if (cardOf(e.cardId).rules.find((x) => x.id === e.matchedRule)?.unverified)
      lines.push('Not yet confirmed')
    return {
      rate: pct(e.effectiveReturnPct),
      note: lines.length === 0 ? null : `${lines.join('. ')}.`,
      usable: true,
    }
  }
  const rateRow = (row: CompareRow, i: number): CompareRateRow => {
    const [ta, tb] = [cellText(row.a), cellText(row.b)]
    const win = row.winner === null ? null : side[row.winner]
    return {
      id: `${String(i)}|${row.label}`,
      label: row.label,
      a: ta,
      b: tb,
      winner: row.winner,
      spoken: `${row.label}: ${name(a.id)} ${ta.rate}, ${name(b.id)} ${tb.rate}.${win ? ` The ${name(win.id)} earns more.` : ''}`,
    }
  }
  const rows = r.rows.map(rateRow)
  const last = r.rows.length - 1
  const everyday = rows.filter((_, i) => r.rows[i]?.weight === 2 || i === last)
  const more = rows.filter((row) => !everyday.includes(row))
  const refused = [
    ...new Set(
      r.rows.flatMap((row) =>
        [row.a.excluded, row.b.excluded].filter((x) => x !== null),
      ),
    ),
  ]
  // Said once, not in every row the membership raises.
  const members = (['a', 'b'] as const).flatMap((s) => {
    const best = r.rows
      .flatMap((row) => row[s].entry?.withMembership.slice(0, 1) ?? [])
      .sort((x, y) => y.effectiveReturnPct - x.effectiveReturnPct)[0]
    return best
      ? [
          `With ${membershipName(best.membership)}, the ${name(side[s].id)} earns more, up to ${pct(best.effectiveReturnPct)}.`,
        ]
      : []
  })

  const sims = { a: r.year.a, b: r.year.b }
  const winnerOf = (x: number, y: number): 'a' | 'b' | null =>
    Math.round(x) > Math.round(y)
      ? 'a'
      : Math.round(y) > Math.round(x)
        ? 'b'
        : null
  const feeText = (card: Card) => {
    const fee = card.annual_fee ?? 0
    const first = card.first_year_fee
    if (fee === 0) return 'None'
    return !held.has(card.id) && first !== undefined && first !== fee
      ? `${wholeDollars(fee)} (${first === 0 ? '$0' : wholeDollars(first)} the first year)`
      : wholeDollars(fee)
  }
  const creditText = (s: 'a' | 'b') => {
    const sim = sims[s]
    if (held.has(side[s].id))
      return sim.heldCredits > 0 ? `+${wholeDollars(sim.heldCredits)}` : '$0'
    return sim.otherCredits > 0 ? 'Not counted' : 'None'
  }
  const anyCredits = (['a', 'b'] as const).some(
    (s) => sims[s].credits.length > 0,
  )
  const anyMembership = (['a', 'b'] as const).some(
    (s) => sims[s].membershipFees > 0,
  )
  const yearRows: CompareLine[] = [
    {
      id: 'rewards',
      label: 'Rewards',
      a: wholeDollars(sims.a.rewards),
      b: wholeDollars(sims.b.rewards),
      winner: winnerOf(sims.a.rewards, sims.b.rewards),
      total: false,
    },
    {
      id: 'fee',
      label: 'Annual fee',
      a: feeText(a),
      b: feeText(b),
      winner: null,
      total: false,
    },
    ...(anyMembership
      ? [
          {
            id: 'membership',
            label: 'Membership it needs',
            a:
              sims.a.membershipFees > 0
                ? wholeDollars(sims.a.membershipFees)
                : 'None',
            b:
              sims.b.membershipFees > 0
                ? wholeDollars(sims.b.membershipFees)
                : 'None',
            winner: null,
            total: false,
          },
        ]
      : []),
    ...(anyCredits
      ? [
          {
            id: 'credits',
            label: 'Credits you use',
            a: creditText('a'),
            b: creditText('b'),
            winner: null,
            total: false,
          },
        ]
      : []),
    {
      id: 'net',
      label: 'Net a year',
      a: costsFigure(sims.a.net),
      b: costsFigure(sims.b.net),
      winner: winnerOf(sims.a.net, sims.b.net),
      total: true,
    },
  ]
  const yearNotes = (['a', 'b'] as const).flatMap((s) => {
    const card = side[s]
    const sim = sims[s]
    const owner = `the ${possessive(name(card.id))}`
    const holding = wallet?.cards.find((h) => h.id === card.id)
    if (holding) {
      const u = unsaidCreditsYear(c, card, holding, today, input.valuations)
      if (u.yearly <= 0) return []
      const one = u.names.length === 1
      return [
        `${capitalize(owner)} ${perksNoun(u, false, true)} you haven't marked as used (${creditsYearText(u)}) ${one ? "isn't" : "aren't"} counted.`,
      ]
    }
    return sim.credits
      .filter((k) => !k.held)
      .map((k) => ifCreditsUsedText(k, sim.netIfCreditsUsed, 'nets', owner))
  })
  const simNotes = [
    ...new Set(
      [...sims.a.notes, ...sims.b.notes].filter(
        (n) => !n.startsWith('Statement credits'),
      ),
    ),
  ]
  const programs = [
    ...new Map(
      [r.value.a, r.value.b]
        .filter((v) => v.currency !== 'cash')
        .map((v) => [v.currency, v]),
    ).values(),
  ]
  const valueText =
    programs.length === 0
      ? 'Both earn cash back.'
      : `Points count at ${listed(
          programs.map(
            (v) =>
              `${num(v.centsPerUnit)}¢ for ${currencyName(c, v.currency)}${input.valuations[v.currency] === undefined ? '' : ` (${YOUR_SAVED_VALUE})`}`,
          ),
        )}.`
  const ownSetup = [a, b]
    .filter((k) => held.has(k.id) && k.choices.length > 0)
    .map((k) => `Your ${name(k.id)} runs with your picks.`)
  const monthly = monthlyOf(c, input.lines)

  const heldOne = [a, b].filter((k) => held.has(k.id))
  const other =
    heldOne.length === 1 ? [a, b].find((k) => !held.has(k.id)) : undefined
  const add =
    wallet && other ? additionTo(c, wallet, other, input.lines, today) : null
  const besideWords =
    wallet?.cards.length === 1
      ? `your ${name(heldOne[0]?.id ?? '')}`
      : `your ${plural(wallet?.cards.length ?? 0, 'card', 'cards')}`
  const together =
    add && other
      ? {
          title: COMPARE.together,
          card: cardRow(other.id, held),
          lines: [
            ...additionText(add, besideWords, name(other.id)),
            ...(add.membership === null
              ? []
              : [
                  `Counted as if you had ${withArticle(membershipName(add.membership))}, which it needs.`,
                ]),
          ],
        }
      : null

  const offerOf = (card: Card): CompareOffer => {
    const o = card.welcome_offer
    const live = o !== undefined && inEffect(o, today) ? o : null
    const fee = card.annual_fee
    const first = card.first_year_fee
    const e = wallet
      ? offerEligibility(c, wallet, card.id, today, held.has(card.id))
      : null
    return {
      card: cardRow(card.id, held),
      terms: live
        ? `${offerTerms(withOfferDays(c, card.id, live), currencyName(c, card.currency))}${live.valid_to ? `, through ${shortDate(live.valid_to)}` : ''}.`
        : "No public welcome offer on its bank's page.",
      asOf: live ? offerSeenLine(card) : null,
      firstYear:
        fee !== undefined && first !== undefined && first !== fee
          ? `Annual fee ${first === 0 ? 'waived' : wholeDollars(first)} the first year, then ${wholeDollars(fee)}.`
          : null,
      // A note on when this person can get it ("Citi counts 48 months
      // from your last bonus…") says the rule already.
      again:
        live && (e?.ineligible != null || e?.eligibilityNote == null)
          ? repeatRuleText(c, card)
          : null,
      yours: live ? (e?.ineligible ?? e?.eligibilityNote ?? null) : null,
      warn: live !== null && e?.ineligible != null,
      ask: live ? askOf(e?.monthAsk ?? null) : null,
    }
  }

  const fx = (k: Card) => {
    const f = k.foreign_transaction_fee
    return f === null ? 'Not on file' : f === 0 ? 'None' : pct(f)
  }
  const line = (
    id: string,
    label: string,
    f: (k: Card) => string,
  ): CompareLine => ({
    id,
    label,
    a: f(a),
    b: f(b),
    winner: null,
    total: false,
  })
  const small = [
    line('fee', 'Annual fee', (k) => feeLabel(k.id, { membership: false })),
    line('fx', 'Foreign transaction fee', fx),
    line('network', 'Network', (k) => NETWORK_NAMES[k.network] ?? k.network),
    line('earns', 'Earns', (k) => {
      const own = capitalize(earnUnit(c, k.currency))
      const pool = wallet ? cardValuation(c, wallet, k) : null
      return pool?.pooledFrom
        ? `${own} that pools into ${currencyName(c, pool.currency)}`
        : own
    }),
    ...(a.requires_membership !== undefined ||
    b.requires_membership !== undefined
      ? [
          line('needs', 'Membership needed', (k) =>
            k.requires_membership === undefined
              ? 'None'
              : capitalize(membershipText(c, k.requires_membership)),
          ),
        ]
      : []),
    line('checked', 'Checked against the bank', (k) =>
      shortDate(cardChecked(k, today).day),
    ),
  ]

  const transfer = compareTransferText(c, r, { ...PLAIN, name }).trim()
  return {
    title: `${name(a.id)} vs ${name(b.id)}`,
    titleSwapped: `${name(b.id)} vs ${name(a.id)}`,
    narrowTitle: `${narrowName(c, a.id)} vs ${narrowName(c, b.id)}`,
    narrowTitleSwapped: `${narrowName(c, b.id)} vs ${narrowName(c, a.id)}`,
    a: cardRow(a.id, held),
    b: cardRow(b.id, held),
    swap: COMPARE.swap,
    verdict: verdictText(r, name, yours),
    transfer: transfer === '' ? null : transfer,
    basis: [
      spendingBasisText(spending.typical, monthly),
      'Each card is used alone for everything, with its best bonus picks.',
      ...ownSetup,
      valueText,
    ].join(' '),
    earnsMore: COMPARE.earnsMore,
    wins: {
      title: COMPARE.wins,
      rows: everyday,
      more:
        more.length === 0
          ? null
          : {
              label: plural(more.length, 'more purchase', 'more purchases'),
              rows: more,
            },
      notes: [
        'What each purchase earns back, with each card set up at its best for it: the right bonus pick, any activation done, no cap used up yet.',
        ...refused,
        ...members,
      ],
    },
    year: {
      title: yours ? 'Your year' : 'A typical year',
      rows: yearRows,
      notes: [...yearNotes, ...simNotes],
    },
    together,
    offers: {
      title: COMPARE.offers,
      cards: [offerOf(a), offerOf(b)],
      mayDiffer: OFFERS_MAY_DIFFER,
    },
    small: { title: COMPARE.small, rows: small },
    cardPage: ANSWER_LABELS.cardPage,
  }
}

// ---------------------------------------------------------------------------
// Next card: the welcome-offer ranking for the saved cards (or none), and
// Best setups.

// "Is the fee worth it?" on a card page: what it earns in four colors
// over its fee, two bars on one scale, then how far ahead or short. The
// slow part (`cardFeeCheck`) works out every level once; each tap after that
// (a level, the brand tap, "Compared with", a credit) is `feeCheckView`,
// arithmetic on what it worked out. Every word is the engine's
// (`src/engine/fee-check.ts`).

// The bar's legend: what covers the fee, then a held card's credits not
// marked used, with their dollars written out.
export type FeeCheckLegend = {
  kind: FeeCheckPartKind | 'potential'
  label: string
  value: string // "$75"
}

export type FeeCheckScreen = FeeCheckView & {
  display: {
    scenario: string | null
    basis: string | null
    warnings: string[]
  }
  legend: FeeCheckLegend[]
  // Over the two bars: "Earns", "$459", then "Fee", "$229".
  earns: { label: string; value: string }
  feeLegend: { label: string; value: string }
  spoken: string // what it earns, the legend and the fee, for VoiceOver
  // "and 4 more" opens the perks not shown; "Show fewer" ends them.
  more: string | null
  fewer: string
  // A card not held: its credits as tiles to try, none of it saved. A held
  // card's are the page's `creditUse`, which marks them in the wallet.
  marks: CreditMarks | null
}

export type FeeCheckSection = {
  title: string
  basis: FeeCheckBasis | null // null: the card has no fee section
  view: FeeCheckScreen | null
  countedTitle: string
  notCountedTitle: string
}

const WOULD_USE = { used: 'Would use', not: "Wouldn't use" }

function feeCheckScreen(
  v: FeeCheckView,
  basis: FeeCheckBasis,
  level = basis.tap.level,
): FeeCheckScreen {
  const held = basis.held
  const spending = basis.levels.find((l) => l.id === level)
  const base = v.counted.find((line) => line.startsWith('The spending is '))
  const picked = v.credits?.tiles.filter((tile) => tile.picked) ?? []
  const warnings = basis.credits.flatMap((credit) => {
    if (!credit.membership) return []
    const included = picked.some((tile) => tile.id === credit.id)
    return [
      `${credit.name} credit ${included ? 'included' : 'excluded'}. ${credit.membership} costs extra after the trial.`,
    ]
  })
  if (!held && picked.length)
    warnings.unshift('Assumes you use the selected credits.')
  const scenario =
    v.ifMarkedLine?.replace(
      /^Counting its (other )?(.+ in credits), it would be (.+)\.$/,
      (_line, other: string | undefined, amount: string, result: string) =>
        `${capitalize(result)} if you use ${other ? 'the other ' : ''}${amount}.`,
    ) ?? null
  const legend: FeeCheckLegend[] = legendOf(v).map((l) => ({
    ...l,
    value: wholeDollars(l.value),
  }))
  const earns = { label: FEE_CHECK_EARNS, value: wholeDollars(v.covered) }
  const feeLegend = { label: FEE_CHECK_FEE, value: wholeDollars(v.fee) }
  const more = v.notCounted?.more.length ?? 0
  return {
    ...v,
    display: {
      scenario,
      basis:
        v.tap?.kind === 'spending'
          ? null
          : basis.tap.kind === 'spending' && spending
            ? `${spending.lead} · ${spending.short}`
            : (base?.replace(', the same every month.', '.') ?? null),
      warnings,
    },
    legend,
    earns,
    feeLegend,
    spoken: [earns, ...legend, feeLegend]
      .map((x) => `${x.label} ${x.value}`)
      .join(', '),
    more: more === 0 ? null : morePerks(v.notCounted?.shown.length ?? 0, more),
    fewer: FEE_CHECK_FEWER,
    marks:
      v.credits === null || held
        ? null
        : {
            title: v.credits.title,
            summary: v.credits.summary,
            tiles: v.credits.tiles.map((t) => ({
              id: t.id,
              name: t.name,
              worth: t.worth,
              answer: t.picked ? 'used' : null,
              state: t.picked ? WOULD_USE.used : WOULD_USE.not,
              note: t.needs,
            })),
            enroll: null,
          },
  }
}

// Whether a card's annual fee is worth it, the slow part of its page: every
// level worked out, from the phone's wallet and own spending, and the
// section as it opens. A wallet with problems keeps only this card: held,
// it counts as held alone; not held, as with no cards. Either way nothing is
// compared with cards it can't read, so there's no "Compared with" switch.
export function cardFeeCheck(request: {
  id: string
  wallet?: unknown
  today?: string
  spending?: unknown
}): FeeCheckSection {
  const c = loaded()
  const today = request.today ?? localToday()
  const card = cardOf(request.id)
  const saved = walletOf(request.wallet)
  const wallet =
    saved === null || walletProblems(saved, c).length === 0
      ? saved
      : { ...saved, cards: saved.cards.filter((h) => h.id === card.id) }
  const basis = feeCheckBasis(c, card, today, {
    wallet,
    spending: spendingOf(request.spending),
  })
  return {
    title: FEE_CHECK_TITLE,
    basis,
    view:
      basis === null ? null : feeCheckScreen(engineFeeCheckView(basis), basis),
    countedTitle: FEE_CHECK_COUNTED,
    notCountedTitle: FEE_CHECK_NOT_COUNTED,
  }
}

// The section after a tap: a level, the credits picked (a held card's as
// marked in the wallet, a card not held's as tried here) and what it's
// compared with. Left out, each is as the section opens.
export function feeCheckView(request: {
  basis: FeeCheckBasis
  level?: FeeCheckLevelId | undefined
  picked?: string[] | undefined
  against?: FeeCheckAgainst | undefined
}): FeeCheckScreen {
  return feeCheckScreen(
    engineFeeCheckView(request.basis, {
      level: request.level,
      picked: request.picked,
      against: request.against,
    }),
    request.basis,
    request.level,
  )
}

// ---------------------------------------------------------------------------
// About, and the card data the app runs on.

export type About = {
  title: string
  lead: string
  data: { label: string; detail: string; refused: string | null }
  app: string
  privacy: string
  links: { id: string; title: string; detail: string | null; url: string }[]
  notes: string[]
}

const SITE = 'https://earnrate.dev'

// The data version's day: "2026.11.17.2" is Nov 17, 2026.
const versionDay = (version: string) =>
  version.slice(0, 10).replaceAll('.', '-')

export function about(request: {
  appVersion: string
  downloaded: boolean
  refused?: string | null // a release this engine couldn't read
}): About {
  const refused = request.refused ?? null
  return {
    title: 'About earnrate',
    lead: "earnrate picks the card that earns the most at a store, from each bank's own terms, and says why. It's information, not financial advice.",
    data: {
      label: `Card data ${dataVersion}`,
      detail: `${shortDate(versionDay(dataVersion))} · ${request.downloaded ? 'Updated from earnrate.dev' : 'Came with the app'}`,
      refused:
        refused !== null && compareDataVersions(refused, dataVersion) > 0
          ? NEWER_DATA_NEEDS_APP
          : null,
    },
    app: `Version ${request.appVersion}`,
    privacy:
      "Your searches stay on this phone. Your cards do too, with a copy in your own iCloud if it's on. The app downloads card data from earnrate.dev and sends earnrate nothing else, except what Add to Apple Wallet needs when you tap it.",
    links: [
      {
        id: 'wrong-rate',
        title: 'Wrong rate?',
        detail: "Tell us the card, the store and the bank's page.",
        url: `${SITE}/support#wrong-rate`,
      },
      { id: 'support', title: 'Support', detail: null, url: `${SITE}/support` },
      { id: 'privacy', title: 'Privacy', detail: null, url: `${SITE}/privacy` },
      { id: 'terms', title: 'Terms', detail: null, url: `${SITE}/terms` },
      {
        id: 'rate',
        title: 'Rate earnrate',
        detail: null,
        url: `${APP_STORE_URL}?action=write-review`,
      },
      {
        id: 'source',
        title: 'Source code',
        detail: 'On GitHub. Code MIT; card data CC BY-NC 4.0.',
        url: 'https://github.com/cwasley/earnrate',
      },
    ],
    notes: ['No affiliate links, apply links or sponsored placements.'],
  }
}

// Whether the app may ask iOS for its rating prompt now, from what the
// phone keeps (the day it was first opened, how many different days it's
// been opened on, when it last asked). Never while the phone has refused
// newer card data.
export function ratingMoment(request: {
  firstOpened?: string | null
  daysOpened?: number
  lastAsked?: string | null
  refused?: string | null
  today?: string
}): { ask: boolean } {
  const refused = request.refused ?? null
  if (refused !== null && compareDataVersions(refused, dataVersion) > 0)
    return { ask: false }
  return {
    ask: ratingDue(
      {
        firstOpened: request.firstOpened ?? null,
        daysOpened: request.daysOpened ?? 0,
        lastAsked: request.lastAsked ?? null,
      },
      request.today ?? localToday(),
    ),
  }
}

export type NextFilters = {
  kind: CardFilters['kind']
  noAnnualFee: boolean
  business: boolean
}

const NO_FILTERS: NextFilters = {
  kind: 'any',
  noAnnualFee: false,
  business: false,
}

export type FilterMenu = {
  title: string
  kindLabel: string
  kinds: { id: CardFilters['kind']; label: string }[]
  kind: CardFilters['kind']
  noFee: Toggle
  business: Toggle
  // Next card only, as on the site. Saved with the wallet, not in
  // NextFilters: a tap sends editSettings the whole new list.
  issuers: { title: string; rows: Toggle[] } | null
  active: number // how many are on, for the menu's badge
}

// Issuers with a card a new-card answer can suggest, by name (the site's
// SKIPPABLE).
function skippableIssuers(c: Catalog): string[] {
  const { issuerName } = names()
  return [
    ...new Set(
      c.cards
        .filter((card) => !card.business && card.network !== 'store')
        .map((card) => card.issuer),
    ),
  ].sort((a, b) => issuerName(a).localeCompare(issuerName(b)))
}

function filterMenu(f: NextFilters, skipped: string[] | null): FilterMenu {
  const { issuerName } = names()
  return {
    title: 'Filters',
    kindLabel: 'Rewards',
    kinds: REWARD_KINDS,
    kind: f.kind,
    noFee: { id: 'noAnnualFee', label: NO_FEE_FILTER, on: f.noAnnualFee },
    business: { id: 'business', label: BUSINESS_FILTER, on: f.business },
    issuers:
      skipped === null
        ? null
        : {
            title: SKIP_ISSUERS,
            rows: skippableIssuers(loaded()).map((id) => ({
              id,
              label: issuerName(id),
              on: skipped.includes(id),
            })),
          },
    active:
      Number(f.kind !== 'any') +
      Number(f.noAnnualFee) +
      Number(f.business) +
      (skipped?.length ?? 0),
  }
}

// The month a repeat-bonus note asks for, as the site's field beside it.
type Ask = { label: string; ask: MonthAsk } | null

const askOf = (ask: MonthAsk | null): Ask =>
  ask === null
    ? null
    : { label: monthAskLabel(names().shortName(ask.cardId), ask.field), ask }

export type OfferRow = {
  rank: number
  card: CardRow
  total: string // "+$1,050"
  per: string // "/2 yrs"
  totalLabel: string // the same, for VoiceOver
  years: string[] // "$850 year one", "$200 year two", or one "a year"
  offer: string // when it ends and the day it was read: offerShort has the terms
  offerShort: string // the terms in a row's one line
  fee: string // "$95/yr", "No annual fee"
  asOf: string // "Offer as of Nov 1, 2026"
  flag: string | null // why the bonus may not count, in two or three words
  history: string | null // the highest public offer earnrate has recorded
  minimum: { text: string; reachable: boolean } | null
  ineligible: string | null // likely not eligible, and until when
  eligibility: string | null // a month it needs, or an approximate date
  ask: Ask
}

export type NextCard = {
  lead: string
  basis: string
  rows: OfferRow[] // every one; the tab shows the first `shown`
  shown: number
  moreLabel: string | null // the rest, on their own page
  allTitle: string // that page, with every row
  empty: string | null
  // The members-only cards that would place among the rows shown, and among
  // every one.
  members: string[]
  allMembers: string[]
  howTitle: string
  how: string[]
  mayDiffer: string
  filters: FilterMenu
  // When the filters leave nothing to show, in the list's place.
  noMatch: { title: string; clear: string } | null
  rules: { title: string; text: string }
  tools: NextTool[]
  // The reward kinds and No annual fee as chips over the offers; the menu
  // keeps business cards and issuers.
  chips: { kinds: { id: CardFilters['kind']; label: string }[]; noFee: string }
  // What the figures are, said for the (i) beside the first one, which
  // shows `lead` and `basis`.
  about: string
}

// A tile under the offers; `hint` is VoiceOver's.
export type NextTool = {
  id: 'setups' | 'compare' | 'big' | 'abroad' | 'phone' | 'rental'
  title: string
  text: string | null
  hint: string | null
}

const OFFERS_SHOWN = 3

const typicalLines = (c: Catalog) =>
  typicalSpendLines(c).filter((l) => l.merchant.source !== 'none')

const monthlyOf = (c: Catalog, lines: ReturnType<typeof typicalLines>) =>
  countedLines(c, lines).reduce((sum, l) => sum + l.monthly, 0)

// My spending's amounts a month, by the typical month's rows: only the rows
// the person changed are kept, so a row they never touched follows the
// typical month when it changes. Anything else is left out.
function ownAmounts(raw: unknown): Map<string, number> {
  const own = new Map<string, number>()
  if (raw === null || typeof raw !== 'object') return own
  for (const t of TYPICAL_MONTHLY_SPEND) {
    const v = (raw as Record<string, unknown>)[t.what]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0)
      own.set(t.what, Math.round(v))
  }
  return own
}

const monthlyAmounts = (raw: unknown) => {
  const own = ownAmounts(raw)
  return TYPICAL_MONTHLY_SPEND.map((t) => ({
    what: t.what,
    typical: t.monthly,
    monthly: own.get(t.what) ?? t.monthly,
  }))
}

// The spending yearly figures use: typical, until a row differs from it
// (every row at $0 counts as typical).
function spendingOf(raw: unknown): Spending {
  const c = loaded()
  const amounts = monthlyAmounts(raw)
  if (
    amounts.every((a) => a.monthly === a.typical) ||
    amounts.every((a) => a.monthly === 0)
  )
    return { lines: typicalLines(c), typical: true }
  return {
    lines: resolveSpendLines(
      c,
      amounts.map((a) => spendLineFor(c, a.what, a.monthly)),
    ).filter((l) => l.merchant.source !== 'none'),
    typical: false,
  }
}

// ---------------------------------------------------------------------------
// My spending: what the person spends a month on each line of the typical
// month, set with taps. The amounts are kept in the app's storage, never in
// the wallet, and only the rows changed.

export type MySpending = {
  title: string
  total: string // "$2,340"
  per: string // "/mo"
  tag: string // "Typical" or "Yours"
  rows: {
    key: string // what the app keeps the row's amount under
    label: string
    value: string // "$500"
    monthly: number
    typical: number // the app keeps no amount equal to this one
    changed: boolean
    up: number | null
    down: number | null // null at $0, or where every row would be $0
    choices: { value: number; label: string; on: boolean }[]
  }[]
  reset: string | null // once a row differs from typical
  privacy: string
  infoTitle: string
  info: string[]
}

const MY_SPENDING = {
  title: 'My spending',
  per: '/mo',
  typical: 'Typical',
  yours: 'Yours',
  reset: 'Back to typical',
  privacy: 'On this phone',
  infoTitle: 'About these amounts',
  info: [
    "Next card, Best setups, Compare, whether a fee is worth it and your cards' yearly figure use these amounts.",
    "What you set in My spending is saved on your phone, and in your own iCloud if it's on.",
  ],
} as const

const MONTHLY_MAX = 20000
const CHOICE_TIMES = [0, 0.5, 1, 1.5, 2, 3, 4]

const stepOf = (typical: number) =>
  typical >= 300 ? 50 : typical >= 100 ? 25 : 10

const mySpendingTotal = (raw: unknown) =>
  monthlyAmounts(raw).reduce((s, a) => s + a.monthly, 0)

function mySpendingRow(raw: unknown): WalletSettings['spending'] {
  return {
    title: MY_SPENDING.title,
    value: spendingOf(raw).typical
      ? MY_SPENDING.typical
      : `${wholeDollars(mySpendingTotal(raw))}${MY_SPENDING.per}`,
  }
}

function spendingReview(request: ReviewRequest) {
  const c = loaded()
  const amounts = monthlyAmounts(request.spending)
  const labels = resolveSpendLines(
    c,
    amounts.map((a) => spendLineFor(c, a.what, 1)),
  )
  const saved = ownAmounts(request.spending)
  return reviewSpending(
    c,
    request,
    amounts.map((r, i) => ({
      ...r,
      saved: saved.has(r.what),
      label: labels[i]?.label ?? r.what,
    })),
    MONTHLY_MAX,
    !!walletOf(request.wallet)?.cards.length,
  )
}

export const preview = (request: ReviewRequest) =>
  spendingReview(request).preview
export const applyLogged = (request: ApplyRequest) =>
  spendingReview(request).apply(request)
export const spendingBasis = (request: ReviewRequest & { keys?: string[] }) =>
  spendingReview(request).basis(request.keys)

export function mySpending(request: {
  spending?: unknown
  review?: ReviewRequest
}): MySpending & { preview?: ReturnType<typeof preview> } {
  const c = loaded()
  const amounts = monthlyAmounts(request.spending)
  const labels = resolveSpendLines(
    c,
    amounts.map((a) => spendLineFor(c, a.what, 1)),
  )
  const total = amounts.reduce((s, a) => s + a.monthly, 0)
  const typical = spendingOf(request.spending).typical
  return {
    ...(request.review
      ? { preview: preview({ ...request.review, spending: request.spending }) }
      : {}),
    title: MY_SPENDING.title,
    total: wholeDollars(total),
    per: MY_SPENDING.per,
    tag: typical ? MY_SPENDING.typical : MY_SPENDING.yours,
    rows: amounts.map((a, i) => {
      const step = stepOf(a.typical)
      // Every row at $0 would be typical again: the last one keeps a step.
      const floor = total - a.monthly > 0 ? 0 : step
      const values = [
        ...new Set([
          ...CHOICE_TIMES.map((x) => Math.round((a.typical * x) / step) * step),
          a.monthly,
        ]),
      ]
        .filter((v) => v >= floor && v <= MONTHLY_MAX)
        .sort((x, y) => x - y)
      return {
        key: a.what,
        label: labels[i]?.label ?? a.what,
        value: wholeDollars(a.monthly),
        monthly: a.monthly,
        typical: a.typical,
        changed: !typical && a.monthly !== a.typical,
        up: a.monthly + step <= MONTHLY_MAX ? a.monthly + step : null,
        down: a.monthly - step >= floor ? a.monthly - step : null,
        choices: values.map((v) => ({
          value: v,
          label: wholeDollars(v),
          on: v === a.monthly,
        })),
      }
    }),
    reset: typical ? null : MY_SPENDING.reset,
    privacy: MY_SPENDING.privacy,
    infoTitle: MY_SPENDING.infoTitle,
    info: [...MY_SPENDING.info],
  }
}

// The saved wallet when it's sound, for answers that rank around it.
function usableWallet(raw: unknown): Wallet | null {
  const wallet = walletOf(raw)
  return wallet && walletProblems(wallet, loaded()).length === 0 ? wallet : null
}

function offerRow(o: OfferSummary, rank: number, held: Set<string>): OfferRow {
  const c = loaded()
  const plan = o.plan
  const twoYears = plan?.twoYears ?? o.firstYearValue
  return {
    rank,
    card: cardRow(o.cardId, held),
    total: signedDollars(twoYears),
    per: plan ? TWO_YEARS_PER : '',
    totalLabel: plan
      ? capitalize(twoYearText(plan, o.annualFee))
      : signedDollars(twoYears),
    years: plan ? yearTexts(plan.yearOne, plan.yearTwo) : [],
    offer: offerAsOfText(o),
    offerShort: atBrandOnly(
      offerShortTerms(o, currencyName(c, o.currency)),
      o.brandOnly,
    ),
    fee: shortFeeText(cardOf(o.cardId)),
    asOf: offerAsOfShortText(o),
    flag:
      o.ineligible !== null
        ? capitalize(BONUS_UNLIKELY)
        : plan?.minimumSpend && !plan.minimumSpend.reachable
          ? capitalize(BONUS_OUT_OF_REACH)
          : o.eligibilityNote !== null
            ? capitalize(BONUS_UNSURE)
            : null,
    history: o.offerHigh?.text ?? null,
    minimum: plan?.minimumSpend
      ? {
          text: minimumSpendText(o.spend, o.months, plan.minimumSpend, true),
          reachable: plan.minimumSpend.reachable,
        }
      : null,
    ineligible: o.ineligible,
    eligibility: o.eligibilityNote,
    ask: askOf(o.monthAsk),
  }
}

// Cards an issuer counts together for its repeat-bonus rule (Southwest's
// three) would each repeat the same note: the first says it once, naming
// every card, and asks for the month; the others point to it.
function sharedRules(
  c: Catalog,
  wallet: Wallet,
  offers: OfferSummary[],
  rows: OfferRow[],
  today: string,
): OfferRow[] {
  const shared = rows.map((row, i) => {
    const o = offers[i]
    const family = cardOf(row.card.id).welcome_offer?.repeat?.also ?? []
    const own = o && bonusEligibility(c, wallet, o.cardId, today)
    const note = row.ineligible ?? row.eligibility
    if (family.length === 0 || !own?.text || note !== own.text) return null
    const named = bonusEligibility(c, wallet, row.card.id, today, true)?.text
    return named
      ? { named, key: `${[row.card.id, ...family].sort().join()}|${named}` }
      : null
  })
  const lead = new Map<string, OfferRow>()
  return rows.map((row, i) => {
    const s = shared[i]
    if (!s || shared.filter((x) => x?.key === s.key).length < 2) return row
    const field = row.ineligible !== null ? 'ineligible' : 'eligibility'
    const first = lead.get(s.key)
    if (!first) {
      lead.set(s.key, row)
      return { ...row, [field]: s.named }
    }
    return { ...row, [field]: sameRuleText(first.card.shortName), ask: null }
  })
}

// Each card tried beside the wallet, kept for the next filter: trying them
// is nearly all of Next card's work, and a filter or an issuer left out only
// changes which are asked about. The latest wallet, spending, day and card
// data only.
let triedCache: { catalog: Catalog; key: string; run: AdditionsRun } | null =
  null

function triedBeside(
  c: Catalog,
  wallet: Wallet,
  spending: Spending,
  today: string,
): AdditionsRun {
  const key = JSON.stringify([
    today,
    { ...wallet, skipped_issuers: [] },
    spending.lines,
  ])
  if (triedCache?.catalog !== c || triedCache.key !== key)
    triedCache = {
      catalog: c,
      key,
      run: additionsRun(c, wallet, spending.lines, { start: today }),
    }
  return triedCache.run
}

// Every card the saved wallet doesn't hold (or every card, with none), by
// what it adds over its first two years with its welcome offer, on typical
// spending. The same ranking as compare_welcome_offers and the site's "A new
// card" view.
export function nextCard(request: {
  wallet?: unknown
  filters?: NextFilters
  today?: string
  spending?: unknown
}): NextCard {
  const c = loaded()
  const today = request.today ?? localToday()
  const filters = request.filters ?? NO_FILTERS
  const saved = usableWallet(request.wallet)
  const wallet = saved ?? EMPTY
  const held = heldIds(saved)
  const hasCards = held.size > 0
  const spending = spendingOf(request.spending)
  const monthly = monthlyOf(c, spending.lines)
  const comparison = compareOffers(
    c,
    wallet,
    { ...filters, includeHeld: false },
    today,
    spending,
    null,
    triedBeside(c, wallet, spending, today),
  )
  const ahead = comparison.offers.filter((o) => (o.plan?.twoYears ?? 0) > 0)
  const shown = Math.min(ahead.length, OFFERS_SHOWN)
  const { shortName } = names()
  const membersAmong = (n: number): string[] => {
    const members = placedAmong(
      comparison.membersOnly.filter(
        (o) => (o.plan?.twoYears ?? 0) > 0 && o.ineligible === null,
      ),
      ahead,
      n,
      offerOrder,
    ).map(
      (o) => `${shortName(o.cardId)} ${signedDollars(o.plan?.twoYears ?? 0)}`,
    )
    return members.length === 0
      ? []
      : [withMembershipText(members, 'over two years')]
  }
  const left = ahead.length - shown
  const menu = filterMenu(filters, saved?.skipped_issuers ?? [])
  const matched =
    comparison.offers.length +
      comparison.membersOnly.length +
      comparison.withoutOffer.length >
    0
  const noMatch =
    ahead.length === 0 && menu.active > 0
      ? {
          title: matched ? NO_OFFER_AHEAD : NO_CARDS_MATCH,
          clear: CLEAR_FILTERS,
        }
      : null
  return {
    lead: hasCards ? NEXT_CARD_LEAD.yours : NEXT_CARD_LEAD.every,
    basis: `${spendingBasisText(spending.typical, monthly)} ${TWO_YEARS_LEAD}`,
    rows: sharedRules(
      c,
      wallet,
      ahead,
      ahead.map((o, i) => offerRow(o, i + 1, held)),
      today,
    ),
    shown,
    moreLabel: left > 0 ? showMoreText(left) : null,
    allTitle: ALL_OFFERS,
    empty: ahead.length === 0 && noMatch === null ? NO_OFFER_AHEAD : null,
    members: membersAmong(shown),
    allMembers: membersAmong(ahead.length),
    howTitle: HOW_RANKED,
    how: comparison.notes,
    mayDiffer: `${OFFERS_MAY_DIFFER} ${APPLYING_AFFECTS_CREDIT}`,
    filters: menu,
    noMatch,
    rules: { title: BONUS_RULES_SHORT, text: BONUS_RULES_TITLE },
    tools: nextTools(spending.typical),
    chips: {
      kinds: REWARD_KINDS.map((k) => ({ id: k.id, label: KIND_CHIPS[k.id] })),
      noFee: NO_FEE_CHIP,
    },
    about: spending.typical
      ? TWO_YEAR_CHIP
      : `2-year value · your ${wholeDollars(monthly)}/mo`,
  }
}

// ---------------------------------------------------------------------------
// Next card's quick filters and its tools: Best setups, Compare, Big
// purchase, then a trip, a phone and a rental car, whose screens My wallet's
// Plans open too. International travel is also where the abroad banner and
// the cheat sheet's Abroad row go.

const KIND_CHIPS: Record<CardFilters['kind'], string> = {
  any: 'All',
  cash: 'Cash back',
  points: 'Points',
}
const NO_FEE_CHIP = 'No fee'
const TWO_YEAR_CHIP = '2-year value · typical spending'
const ALL_OFFERS = 'Welcome offers'

const SITUATIONS = {
  abroad: 'Trip planner',
  phone: 'Phone protection',
  rental: 'Rental car coverage',
  noneYours: 'None of yours',
} as const

const nextTools = (typical: boolean): NextTool[] => [
  {
    id: 'setups',
    title: BEST_SETUPS,
    text: 'Top cards and pairs',
    hint: typical ? BEST_SETUPS_LEAD : BEST_SETUPS_LEAD_YOURS,
  },
  {
    id: 'compare',
    title: COMPARE.button,
    text: 'Any two cards',
    hint: COMPARE.text,
  },
  {
    id: 'big',
    title: BIG_PURCHASE.title,
    text: 'Offers it unlocks',
    hint: BIG_PURCHASE.text,
  },
  ...(['abroad', 'phone', 'rental'] as const).map((id) => ({
    id,
    title: SITUATIONS[id],
    text: null,
    hint: null,
  })),
]

type ProtectionSituation = 'phone' | 'rental'

const PROTECTION_CATEGORY: Record<ProtectionSituation, string> = {
  phone: 'phone',
  rental: 'travel.car_rental',
}

// The best card abroad by name, with what it costs where its fee outweighs
// what it earns ("Double Cash · costs 1%").
function abroadName(
  c: Catalog,
  abroad: { cardId: string; effectiveReturnPct: number },
): string {
  return costsBelowZero(abroad.effectiveReturnPct)
    ? `${narrowName(c, abroad.cardId)} · ${returnWords(abroad.effectiveReturnPct)}`
    : narrowName(c, abroad.cardId)
}

// ---------------------------------------------------------------------------
// My wallet's Plans: a tile for each page that answers which of the
// person's cards to use for a plan. The trip's tile shows a trip saved on
// this phone, which has no To do row.

export type PlanTile = {
  id: 'who-pays' | 'trip' | 'phone' | 'rental' | 'bills'
  title: string
  // A saved trip ("Japan · in 10 days"), else the person's own card for it
  // ("None of yours" for a protection none of them has). Null with no
  // cards: the pages answer from every card.
  value: string | null
  // A saved trip's flag, in the tile's icon's place.
  flag: string | null
}

const PLANS = {
  title: 'Plans',
  whoPays: WHO_PAYS_TITLE,
  trip: SITUATIONS.abroad,
  phone: SITUATIONS.phone,
  rental: SITUATIONS.rental,
  bills: 'Bills',
  soon: (days: number) => (days === 1 ? 'tomorrow' : `in ${String(days)} days`),
} as const

// The longest place name the trip tile shows ("Caribbean Netherlands"):
// a cruise line's name longer than that says "Cruise".
const TILE_NAME_ROOM = 21

// "Japan · in 10 days" before it leaves, "Japan · through Mar 22" during
// it: the place's short name (a cruise's line), and the when kept on one
// line.
function tripTileValue(c: Catalog, trip: SavedTrip, today: string): string {
  const when =
    trip.from > today
      ? PLANS.soon(daysBetween(today, trip.from))
      : TRIP.through(monthDay(trip.to))
  const cruise = trip.cruise
  const line =
    cruise === null
      ? null
      : (cruiseLines(c).find((l) => l.id === cruise.line)?.name ?? null)
  const name =
    cruise === null
      ? shortPlace(trip.country).name
      : line !== null && line.length <= TILE_NAME_ROOM
        ? line
        : CRUISE.cruise
  return `${name} ·\u00a0${when.replace(/ /g, '\u00a0')}`
}

function planTiles(
  c: Catalog,
  wallet: Wallet | null,
  rawTrip: unknown,
  today: string,
): WalletHome['plans'] {
  const trip = savedTrip(rawTrip, today)
  const own = wallet !== null && wallet.cards.length > 0
  const protection = (id: ProtectionSituation): string | null => {
    if (!own) return null
    const [best] = heldProtection(c, wallet, id, today).covered
    return best ? narrowName(c, best.cardId) : SITUATIONS.noneYours
  }
  const tripValue = (): string | null => {
    if (trip !== null) return tripTileValue(c, trip, today)
    if (!own) return null
    const [abroad] = heldAbroad(c, wallet, today)
    return abroad ? abroadName(c, abroad) : null
  }
  return {
    title: PLANS.title,
    tiles: [
      { id: 'who-pays', title: PLANS.whoPays, value: null, flag: null },
      {
        id: 'trip',
        title: PLANS.trip,
        value: tripValue(),
        flag: trip === null ? null : flagOf(trip.country.code),
      },
      {
        id: 'phone',
        title: PLANS.phone,
        value: protection('phone'),
        flag: null,
      },
      {
        id: 'rental',
        title: PLANS.rental,
        value: protection('rental'),
        flag: null,
      },
      { id: 'bills', title: PLANS.bills, value: null, flag: null },
    ],
  }
}

// Everything else outside the U.S., after each card's foreign transaction
// fee: the cheat sheet's Abroad row, for the saved cards. `date` is a
// trip's first day when it's ahead.
function abroadAt(
  c: Catalog,
  wallet: Wallet,
  date: string,
  category = 'other',
  today = date,
) {
  const merchant = categoryResolution(c, category, null)
  return recommend(
    c,
    wallet,
    {
      merchant: merchant.input,
      amount: null,
      channel: null,
      date,
      country: ABROAD,
    },
    merchant,
    { credits: false, today },
  )
}

const heldAbroad = (c: Catalog, wallet: Wallet, today: string) =>
  abroadAt(c, wallet, today).ranked

// Every personal card with no foreign transaction fee, as the site's
// /abroad ranks them.
function exploreAbroad(
  c: Catalog,
  today: string,
  category = 'other',
  noAnnualFee = false,
) {
  return exploreCards(
    c,
    {
      merchant: null,
      category,
      amount: null,
      channel: null,
      date: today,
      country: ABROAD,
    },
    {
      filters: {
        ...ALL_PERSONAL_CARDS,
        noForeignFee: true,
        ...(noAnnualFee ? { noAnnualFee } : {}),
      },
      memberships: [],
      valuations: {},
    },
  )
}

const noFeeAbroad = (c: Catalog, today: string) =>
  exploreAbroad(c, today).ranked

export type TravelRow = {
  card: CardRow
  rate: string // what it nets abroad: "2%", or "Costs 1%"
  fee: string // "No fee", "3% fee"
  charges: boolean
  kinds: string[] // "Dining 4%": where it earns more than on everything else abroad
  why: string // the rule it earns by, one tap away; the fee shows beside the figure
  conditions: string[]
}

export type Travel = {
  title: string
  modeLabel: string // the switch that ranks answers for paying abroad
  modeLine: string
  modeLineOn: string // modeLine while the switch is on
  bestTitle: string
  best: TravelRow | null // the person's best card abroad
  allCharge: string | null // every saved card charges a fee
  // In place of the best card, when every saved card is a store card.
  noneAbroad: string | null
  yoursTitle: string
  yours: TravelRow[] // the rest of the saved cards, best first
  picksTitle: string
  picks: TravelRow[]
  more: TravelRow[] // behind moreLabel
  moreLabel: string | null
  howTitle: string
  how: string[]
  // The trip page this grows into: its two ways ("Abroad", "In the U.S.")
  // and, with the switch on, the abroad way in its "you're there" order.
  trip: TripScreen
}

const TRAVEL = {
  modeLabel: "I'm abroad now",
  modeLine: 'Then every answer in the app counts foreign fees.',
  modeLineOn: 'Every answer in the app counts foreign fees.',
  bestTitle: 'Your best card abroad',
  allCharge: 'All of your cards charge a foreign fee',
  noneAbroad: 'None of your cards work abroad.',
  yoursTitle: 'Your other cards abroad',
  picksTitle: 'Every card with no foreign fee',
  noFee: 'No foreign fee',
  unknownFee: 'Fee not on file',
  howTitle: HOW_CALCULATED,
  how: [
    "On a purchase outside the U.S. that isn't in a bonus category, after each card's foreign transaction fee.",
    'Each card shows its network; earnrate has no data on where each network is taken abroad.',
  ],
  values:
    "Points count at earnrate's default values in the every-card list, and at yours for your cards.",
} as const

const TRAVEL_PICKS = 5
const TRAVEL_MORE = 10

// "… outside the U.S." already ends its sentence.
const closed = (s: string) => (s.endsWith('.') ? s : `${s}.`)

function travelFee(fee: number | undefined | null): {
  fee: string
  charges: boolean
} {
  if (fee === undefined || fee === null)
    return { fee: TRAVEL.unknownFee, charges: true }
  return fee === 0
    ? { fee: TRAVEL.noFee, charges: false }
    : { fee: `${pct(fee)} fee`, charges: true }
}

function travelRow(
  r: RankedCard & { conditions?: string[] },
  held: Set<string>,
  kinds: { label: string; ranked: RankedCard[] }[],
  today: string,
  comparison: string | null = null,
): TravelRow {
  const card = cardOf(r.cardId)
  const fee = travelFee(card.foreign_transaction_fee)
  return {
    card: cardRow(r.cardId, held),
    rate: rowFigure(r.effectiveReturnPct, r.brandOnly),
    ...fee,
    kinds: kinds.flatMap(({ label, ranked }) => {
      const k = ranked.find((x) => x.cardId === r.cardId)
      return k &&
        k.effectiveReturnPct > EPSILON &&
        k.effectiveReturnPct > r.effectiveReturnPct + EPSILON
        ? [`${label} ${pct(k.effectiveReturnPct)}`]
        : []
    }),
    why: `${closed(capitalize(shortReason(r, today)))}${comparison ? ` ${comparison}` : ''}`,
    conditions: [
      ...(r.conditions ?? []),
      ...r.warnings.filter(
        (w) => !fee.charges || !/foreign transaction fee/.test(w),
      ),
    ],
  }
}

// International travel: the person's best card abroad, which of theirs
// charge a foreign fee, and every card with none.
export function travel(request: {
  wallet?: unknown
  today?: string
  // The trip saved on this phone, if any (`TripInput`).
  trip?: unknown
  // The country the phone is in, while abroad mode has one from location.
  here?: unknown
}): Travel {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  const held = heldIds(wallet)
  const trip = savedTrip(request.trip, today)
  const here =
    typeof request.here === 'string' ? tripCountry(request.here) : null
  // Ranked as the trip's plan abroad is, so a quarter's bonus is the one in
  // effect on the trip's first day.
  const day = tripDay(abroadDates(trip, here), today)
  const mine =
    wallet && held.size > 0 ? abroadAt(c, wallet, day, 'other', today) : null
  const myKinds =
    mine && wallet
      ? TRIP_KINDS.map((k) => ({
          label: k.label,
          ranked: abroadAt(c, wallet, day, k.category, today).ranked,
        }))
      : []
  const everyKinds = TRIP_KINDS.map((k) => ({
    label: k.label,
    ranked: exploreAbroad(c, day, k.category).ranked,
  }))
  const ranked = mine?.ranked ?? []
  const rows = ranked.map((r, i) =>
    travelRow(
      r,
      held,
      myKinds,
      day,
      i === 0 ? brandOnlyAbroadText(c, r, ranked) : null,
    ),
  )
  const [best, ...yours] = rows
  const picks = noFeeAbroad(c, day).map((r) =>
    travelRow(r, held, everyKinds, day),
  )
  const more = picks.slice(TRAVEL_PICKS, TRAVEL_MORE)
  return {
    title: TRIP.title,
    modeLabel: TRAVEL.modeLabel,
    modeLine: TRAVEL.modeLine,
    modeLineOn: TRAVEL.modeLineOn,
    bestTitle: TRAVEL.bestTitle,
    best: best ?? null,
    allCharge:
      rows.length > 0 && rows.every((r) => r.charges) ? TRAVEL.allCharge : null,
    noneAbroad:
      wallet &&
      rows.length === 0 &&
      wallet.cards.length > 0 &&
      wallet.cards.every((h) => {
        const card = c.cards.find((x) => x.id === h.id)
        return card !== undefined && (card.only_at || card.network === 'store')
      })
        ? TRAVEL.noneAbroad
        : null,
    yoursTitle: TRAVEL.yoursTitle,
    yours,
    picksTitle: TRAVEL.picksTitle,
    picks: picks.slice(0, TRAVEL_PICKS),
    more,
    moreLabel: more.length > 0 ? showMoreText(more.length) : null,
    howTitle: TRAVEL.howTitle,
    how: [...TRAVEL.how, TRAVEL.values, ...(mine?.assumptions ?? [])],
    trip: tripScreen(c, wallet, held, today, trip, here),
  }
}

// ---------------------------------------------------------------------------
// The trip page (`src/engine/trip.ts`), as the app lays it out: the sections
// below the best card abroad and the switch, for a trip abroad and one in
// the U.S. The app has no trip dates or country yet, so abroad is ranked
// for anywhere outside the U.S.

export type TripSectionId =
  'pack' | 'book' | 'coverage' | 'credits' | 'whileThere' | 'addCards'

// A card to pack: its one best kind of purchase abroad ("Dining", 4%), and
// whether it's the backup on another network.
export type TripPackView = {
  card: CardRow
  rate: string
  kind: string | null // "Dining"
  backup: string | null // "Backup"
  network: string | null // "Visa", beside the backup
}

// The card to book one kind of travel with.
export type TripBookView = {
  key: string // the kind of booking, for its icon
  label: string // "Flights"
  card: CardRow | null
  rate: string | null
  via: string | null // "via Chase Travel"
  credit: string | null // "+ $100 credit"
  creditTerms: string | null // "with a purchase of $500 or more"
}

export type TripCoverView = {
  id: 'rental' | 'phone' // the protection screen a tap opens
  title: string // "Rental car abroad"
  tag: string | null // "Primary"
  line: string // "Chase Sapphire Preferred · up to $60,000"
}

export type TripCreditView = {
  cardId: string
  creditId: string
  figure: string // "$100"
  name: string // "Hotel credit"
  detail: string // "Chase Sapphire Preferred, through Chase Travel"
}

export type TripState = {
  // With no cards saved, abroad: every card's best pair, no annual fee.
  pair: {
    title: string
    note: string // "Every card"
    cards: { card: CardRow; rate: string; network: string }[]
    line: string | null
  } | null
  localCurrency: string | null
  packTitle: string
  pack: TripPackView[]
  noBackup: string | null
  bookTitle: string
  bookNote: string | null // "No annual fee", with no cards saved
  tiles: TripBookView[]
  rental: TripBookView | null // in the U.S.
  // Under the tiles, and under the rental row: at most one line each, only
  // where a credit moved the card named (`tripNote`).
  notes: { key: string; text: string; why: string | null }[]
  whyLabel: string
  fee: { title: string; text: string; picks: TripBookView[] } | null
  coverageTitle: string
  coverage: TripCoverView[]
  creditsTitle: string
  credits: TripCreditView[]
  whileThereTitle: string
  whileThere: { label: string; card: CardRow; rate: string; query: string }[]
  addCards: string | null
  order: TripSectionId[]
  // With the switch on (abroad only): booking is done, so it goes last.
  thereOrder: TripSectionId[]
  how: string[]
}

export type TripScreen = {
  title: string
  abroadLabel: string
  usLabel: string
  // Over the page while the switch is on: the app puts the country's name
  // for {country}, or shows `plain` when it has none. `line` and `through`,
  // when set, say it already: where the phone or the trip is, and the trip's
  // last day while it's on.
  there: {
    named: string
    plain: string
    bestTitle: string
    packTitle: string
    line: string | null
    through: string | null
  }
  // The trip saved on this phone, shown in its own way ('abroad' or 'us');
  // with none, `addDates` opens the sheet.
  saved: TripSavedView | null
  addDates: string
  edit: string
  // Under the switch while a trip abroad is saved and the switch is off.
  modeAuto: string | null
  sheet: TripSheet
  abroad: TripState
  us: TripState
  // A saved cruise: the page in cruise mode, in place of the two ways.
  cruise: TripCruiseView | null
}

export type CruiseSectionId =
  'cruise' | 'onboard' | 'port' | 'excursions' | TripSectionId

// A chip under a card: plain, the accent's tint, or the positive green.
export type TripChipView = {
  text: string
  tone: 'plain' | 'accent' | 'positive'
}

export type CruiseCardView = {
  card: CardRow
  rate: string
  chips: TripChipView[]
}

export type TripCruiseView = {
  line: string // "Royal Caribbean", or "Cruise" for another line
  flags: string
  places: string // "Bahamas and Mexico"
  when: string | null // "Feb 1 to 8"
  modeAuto: string | null
  modeOn: string | null
  order: CruiseSectionId[]
  book: { title: string; tiles: TripBookView[]; note: string | null }
  onboard: {
    title: string
    note: string | null // the line's name
    label: string // "Put on the account"
    pick: CruiseCardView | null
    // The line's own facts, a tile each, only those on file: Billed in,
    // Charged and Hold. `currency` is the bill's code, for its symbol.
    facts: {
      id: 'billed' | 'charged' | 'hold'
      label: string
      value: string
      currency: string | null
    }[]
    howTitle: string
    rule: { title: string; text: string } | null
    assumes: { title: string; lines: string[] }
    // Each fact's words from the line's own page, with its site.
    sources: { title: string; lines: string[] }[]
    confidence: { title: string; text: string } | null
  }
  port: {
    title: string
    flags: string
    // Nights on land where it sails from: "And in Italy before you sail."
    stay: string | null
    groups: {
      id: string
      title: string | null // "Canada", "U.S. ports"; null when one
      flags: string
      note: string | null // "No foreign fee", "Your usual cards"
      rows: CruiseCardView[]
      noBackup: string | null
      allCharge: string | null
      local: { line: string; dollars: string; local: string } | null
    }[]
  }
  excursions: {
    title: string
    rows: {
      id: 'line' | 'port'
      title: string
      line: string
      card: CardRow | null
      rate: string | null
    }[]
  }
  // Getting to the ship: flights and hotels, coverage and credits.
  state: TripState
  how: string[]
}

export type TripSavedView = {
  way: 'abroad' | 'us'
  country: string
  flag: string
  line: string // "Japan · Mar 12 to 22"
  from: string
  to: string
  remind: boolean
  now: boolean // today is one of its days
}

export type TripCountryView = { code: string; name: string; flag: string }

export type TripSheet = {
  title: string
  done: string
  where: string
  more: string
  moreTitle: string
  find: string // the search field's hint over every place
  when: string
  leave: string
  back: string
  remind: string
  remindLine: string
  remindOff: string
  openSettings: string
  kept: string
  remove: string
  removeAsk: string
  common: TripCountryView[] // the U.S. first
  all: TripCountryView[] // every other place, by name
  cruise: {
    label: string
    line: string
    lineTitle: string
    findLine: string
    another: string
    from: string
    ports: string
    portsNote: string
    leave: string
    // Nights on land where it sails from, a tap row each: None, 1, 2, 3, 4+.
    nightsFirst: string
    nightsAfter: string
    nightsNone: string
    nightsMore: string
    lines: { id: string; name: string }[]
    fromCommon: TripCountryView[]
    portCommon: TripCountryView[]
    portAll: TripCountryView[] // the U.S. and its territories too
  }
}

const TRIP = {
  title: SITUATIONS.abroad,
  abroadLabel: 'Abroad',
  usLabel: 'In the U.S.',
  there: {
    named: "You're in {country}",
    plain: "You're abroad",
    bestTitle: 'Your best card here',
    packTitle: 'Also in your pocket',
  },
  in: (place: string) => `You're in ${place}`,
  through: (day: string) => `through ${day}`,
  addDates: 'Add dates',
  edit: 'Edit',
  modeAuto: (where: string) => closed(`Comes on by itself ${where}`),
  sheet: {
    title: 'Trip dates',
    done: 'Save trip',
    where: 'Where',
    more: 'More',
    moreTitle: 'Where to?',
    find: 'Find a country',
    when: 'When',
    leave: 'Leave',
    back: 'Back',
    remind: 'Remind me the day before',
    remindLine: 'One line in the 9 am digest',
    remindOff: 'Notifications for earnrate are off in the Settings app.',
    openSettings: 'Open Settings',
    kept: 'Kept on this phone.',
    remove: 'Remove trip',
    removeAsk: 'Remove this trip?',
  },
  pairTitle: 'Best cards abroad',
  pairNote: 'Every card',
  packTitle: 'Also pack',
  backup: 'Backup',
  via: (site: string) => `via ${site}`,
  credit: (figure: string) => `+ ${figure} credit`,
  whyLabel: 'Why',
  feeTitle: 'Highest rates, with an annual fee',
  coverageTitle: 'Coverage',
  creditsTitle: 'Credits to use',
  whileThereTitle: "While you're there",
  addCards: 'Add cards for your own plan',
  rental: 'Rental car',
  phone: 'Phone',
  primary: 'Primary',
  secondary: 'Secondary',
} as const

const nightsText = (n: number) => (n === 1 ? '1 night' : `${String(n)} nights`)

const CRUISE = {
  cruise: 'Cruise',
  bookTitle: 'Book the cruise',
  site: 'Cruise',
  withLine: (line: string) => `With ${line}`,
  withAnyLine: 'With the line',
  onboardTitle: 'Onboard account',
  putOn: 'Put on the account',
  billedIn: 'Billed in',
  charged: 'Charged',
  hold: 'Hold',
  firstHold: 'First hold',
  holdWarning: 'An initial hold may reduce your available credit.',
  atEnd: 'At the end',
  asYouGo: 'As you go',
  holdUpTo: (amount: string) => `Up to ${amount}`,
  holdPerDay: (amount: string) => `${amount} a person a day`,
  billFrom: "Where the bill's currency comes from",
  chargeFrom: (charged: boolean, hold: boolean) =>
    charged && hold
      ? 'Where the charge and hold come from'
      : charged
        ? 'Where the charge comes from'
        : 'Where the hold comes from',
  source: (quote: string, url: string) => `“${quote}” ${hostname(url)}`,
  rule: 'The rule',
  assumes: 'Assumes',
  confidence: 'Confidence',
  portTitle: 'In port',
  usPorts: 'U.S. ports',
  usual: 'Your usual cards',
  noFee: 'No foreign fee',
  dollars: 'U.S. dollars',
  localCurrency: 'Local currency',
  excursionsTitle: 'Excursions',
  bookedWith: (line: string) => `Booked with ${line}`,
  bookedWithAny: 'Booked with the line',
  onAccount: 'Goes on the onboard account',
  bookedInPort: 'Booked in port',
  payThere: 'Pay like anything else there',
  bookWith: 'Book with',
  toShip: 'Getting to the ship',
  modeAuto: (when: string) => `Comes on by itself for the cruise, ${when}.`,
  modeMixed: (places: string) =>
    `Comes on by itself when your phone is in ${places}.`,
  modeOn: (day: string) => `On for the cruise, through ${day}.`,
  modeTrip: (when: string) => `Comes on by itself for the trip, ${when}.`,
  modeOnTrip: (day: string) => `On for the trip, through ${day}.`,
  nights: nightsText,
  stay: (before: number, after: number, place: string) =>
    before > 0 && after > 0
      ? `${nightsText(before)} in ${place} first, ${String(after)} after`
      : before > 0
        ? `${nightsText(before)} in ${place} first`
        : `${nightsText(after)} in ${place} after`,
  portStay: (before: number, after: number, place: string) =>
    before > 0 && after > 0
      ? `And in ${place} before and after the cruise.`
      : before > 0
        ? `And in ${place} before you sail.`
        : `And in ${place} after the cruise.`,
  sheet: {
    label: 'Cruise',
    line: "Adds the ship's bill and the ports",
    lineTitle: 'Cruise line',
    findLine: 'Find a line',
    another: 'Another line',
    from: 'Sails from',
    ports: 'Port stops',
    portsNote: 'Tap each country',
    leave: 'Sails',
    nightsFirst: 'Nights there first',
    nightsAfter: 'Nights there after',
    nightsNone: 'None',
    nightsMore: '4+',
  },
} as const

const CRUISE_FROM = ['US', 'CA', 'GB', 'IT'] as const
const PORT_CHIPS = 6

function tripBook(b: TripBooking, held: Set<string>): TripBookView {
  const p = b.pick
  return {
    key: b.category,
    label: b.label,
    card: p ? cardRow(p.cardId, held) : null,
    rate: p?.rate ?? null,
    via: p?.via ? TRIP.via(p.via) : null,
    credit: b.credit ? TRIP.credit(b.credit.figure) : null,
    creditTerms: b.credit?.terms ?? null,
  }
}

function tripCover(t: TripCoverage, abroad: boolean): TripCoverView {
  const rental = t.kind === 'car_rental'
  const line =
    t.cardId !== null
      ? [cardName(t.cardId), t.terms].filter((x) => x !== null).join(' · ')
      : t.text
  return {
    id: rental ? 'rental' : 'phone',
    title:
      rental && abroad && t.where !== null
        ? `${TRIP.rental} ${t.where}`
        : rental
          ? TRIP.rental
          : TRIP.phone,
    // With no cards saved the line counts cards with primary coverage.
    tag:
      t.count !== null
        ? null
        : t.coverage === 'primary'
          ? TRIP.primary
          : t.coverage === 'secondary'
            ? TRIP.secondary
            : null,
    line,
  }
}

const tripCredit = (t: TripCreditRow): TripCreditView => ({
  cardId: t.cardId,
  creditId: t.creditId,
  figure: t.figure,
  name: t.name,
  detail: t.detail,
})

// A card packed for its single best kind abroad; the backup with no kind of
// its own shows what it nets on everything else.
function tripPack(
  row: TripPlan['alsoPack'][number],
  held: Set<string>,
): TripPackView {
  const [best] = [...row.kinds].sort(
    (a, b) => b.effectiveReturnPct - a.effectiveReturnPct,
  )
  return {
    card: cardRow(row.card.cardId, held),
    rate: best ? pct(best.effectiveReturnPct) : row.card.rate,
    kind: best?.label ?? null,
    backup: row.backup ? TRIP.backup : null,
    network: row.backup
      ? (NETWORK_SHORT[row.card.network] ?? row.card.network)
      : null,
  }
}

const cardName = (cardId: string) => names().shortName(cardId)

// At most one line under a group of bookings, for a credit deciding a tie.
export function tripNote(books: TripBooking[]): TripState['notes'] {
  const note = books.find(
    (b) => b.tie === 'credit' && b.why !== null && b.also !== null,
  )
  if (note === undefined || note.also === null) return []
  return [{ key: note.category, text: note.also, why: note.why }]
}

function tripState(p: TripPlan, held: Set<string>, how: string[]): TripState {
  const shown = (b: TripBooking) =>
    !p.abroad || b.category !== 'travel.car_rental'
  const books = p.book.filter(shown)
  const tiles = books
    .filter((b) => b.category !== 'travel.car_rental')
    .map((b) => tripBook(b, held))
  const rental = books.find((b) => b.category === 'travel.car_rental')
  const feePicks = (p.feeBook?.picks ?? []).filter(shown)
  const every = p.scope === 'every card'
  const pairCards = [p.best, p.second].filter((x): x is TripCard => x !== null)
  const order: TripSectionId[] = p.abroad
    ? ['pack', 'book', 'coverage', 'credits']
    : ['book', 'coverage', 'credits', 'whileThere']
  if (every) order.push('addCards')
  const rest = order.filter((x) => x !== 'book' && x !== 'addCards')
  const thereOrder: TripSectionId[] = [
    ...rest,
    'book',
    ...(every ? (['addCards'] as const) : []),
  ]
  return {
    pair:
      every && p.abroad && pairCards.length > 0
        ? {
            title: TRIP.pairTitle,
            note: TRIP.pairNote,
            cards: pairCards.map((x) => ({
              card: cardRow(x.cardId, held),
              rate: x.rate,
              network: NETWORK_SHORT[x.network] ?? x.network,
            })),
            line: p.bestLine,
          }
        : null,
    localCurrency: p.localCurrency,
    packTitle: TRIP.packTitle,
    pack: p.alsoPack.map((r) => tripPack(r, held)),
    noBackup: p.noBackup,
    bookTitle: p.bookTitle,
    bookNote: p.bookNote,
    tiles,
    rental: rental ? tripBook(rental, held) : null,
    notes: [
      ...books
        .filter((b) => b.category !== 'travel.car_rental')
        .flatMap((b) =>
          b.noneSpendable === null
            ? []
            : [{ key: 'none', text: b.noneSpendable, why: null }],
        )
        .slice(0, 1),
      ...tripNote(books.filter((b) => b.category !== 'travel.car_rental')),
      ...tripNote(books.filter((b) => b.category === 'travel.car_rental')),
    ],
    whyLabel: TRIP.whyLabel,
    fee:
      feePicks.length > 0
        ? {
            title: TRIP.feeTitle,
            text: feePicks
              .map((b) => `${b.label} ${b.pick?.rate ?? ''}`.trim())
              .join(' · '),
            picks: feePicks.map((b) => tripBook(b, held)),
          }
        : null,
    coverageTitle: TRIP.coverageTitle,
    coverage: p.coverage.map((t) => tripCover(t, p.abroad)),
    creditsTitle: TRIP.creditsTitle,
    credits: p.credits.map(tripCredit),
    whileThereTitle: TRIP.whileThereTitle,
    whileThere: p.whileThere.map((w) => {
      const item = EVERYDAY_PURCHASES.find(
        (x) => 'category' in x && x.category === w.category,
      )
      return {
        label: w.label,
        card: cardRow(w.card.cardId, held),
        rate: w.card.rate,
        query: item ? rowQuery(item) : w.label,
      }
    }),
    addCards: every ? TRIP.addCards : null,
    order,
    thereOrder: p.abroad ? thereOrder : order,
    how: [...how, ...p.assumptions],
  }
}

// The dates the trip page's abroad way is planned with: a saved trip
// abroad's, unless location places the phone in another country.
function abroadDates(
  trip: SavedTrip | null,
  here: Country | null,
): { from: string; to: string } | null {
  if (trip === null || trip.country.code === US_TRIP.code) return null
  if (
    here !== null &&
    here.code !== US_TRIP.code &&
    here.code !== trip.country.code
  )
    return null
  return { from: trip.from, to: trip.to }
}

function tripScreen(
  c: Catalog,
  wallet: Wallet | null,
  held: Set<string>,
  today: string,
  trip: SavedTrip | null,
  here: Country | null,
): TripScreen {
  const plan = (
    country: string,
    place: Country | null = null,
    dates: { from: string; to: string } | null = null,
  ) =>
    tripPlan(c, {
      wallet,
      country,
      today,
      dates,
      place: place === null ? null : { name: place.name, the: place.the },
      nameOf: (id) => narrowName(c, id),
    })
  const away = trip !== null && trip.country.code !== US_TRIP.code
  const dates = trip === null ? null : { from: trip.from, to: trip.to }
  // Abroad: the phone's own country when location knows it, for rental
  // coverage there; else the trip's, with its dates.
  const abroadPlan =
    here !== null && here.code !== US_TRIP.code
      ? plan(here.code, here, abroadDates(trip, here))
      : away
        ? plan(trip.country.code, trip.country, dates)
        : plan(ABROAD)
  const usPlan = trip !== null && !away ? plan('US', null, dates) : plan('US')
  const now = trip !== null && trip.from <= today && today <= trip.to
  const thereAt =
    here !== null && here.code !== US_TRIP.code
      ? here
      : away && now
        ? trip.country
        : null
  return {
    title: TRIP.title,
    abroadLabel: TRIP.abroadLabel,
    usLabel: TRIP.usLabel,
    there: {
      ...TRIP.there,
      line: thereAt === null ? null : TRIP.in(tripPlaceWords(thereAt)),
      through: away && now ? TRIP.through(monthDay(trip.to)) : null,
    },
    saved:
      trip === null
        ? null
        : {
            way: away ? 'abroad' : 'us',
            country: trip.country.code,
            flag: flagOf(trip.country.code),
            line: `${trip.country.name} · ${tripWhen(trip.from, trip.to, today)}`,
            from: trip.from,
            to: trip.to,
            remind: trip.remind,
            now,
          },
    addDates: TRIP.addDates,
    edit: TRIP.edit,
    // Only ahead of the trip: during it the switch shows what it is, and
    // one turned off by hand stays off.
    modeAuto:
      away && !now ? TRIP.modeAuto(`in ${tripPlaceWords(trip.country)}`) : null,
    sheet: tripSheet(c),
    abroad: tripState(abroadPlan, held, []),
    us: tripState(usPlan, held, [TRAVEL.values]),
    cruise:
      trip?.cruise == null
        ? null
        : tripCruise(c, wallet, held, today, trip, trip.cruise),
  }
}

const flagsOf = (codes: string[]) => codes.map(flagOf).join('')

const placesText = (codes: string[]) =>
  listed(
    codes.map((code) => {
      const place = cruiseCountry(code)
      return place === null ? code : shortPlace(place).name
    }),
  )

const feeChip = (card: TripCard): TripChipView[] =>
  card.foreignFee === 0 ? [{ text: CRUISE.noFee, tone: 'positive' }] : []

function cruiseCard(
  card: TripCard,
  held: Set<string>,
  chips: TripChipView[],
): CruiseCardView {
  return { card: cardRow(card.cardId, held), rate: card.rate, chips }
}

function cruiseGroupRows(
  g: CruisePortGroup,
  held: Set<string>,
): CruiseCardView[] {
  if (g.home) {
    // Rows merge only where the card earns the same: the row shows one rate.
    const byCard = new Map<string, { card: TripCard; labels: string[] }>()
    for (const u of g.usual) {
      const key = `${u.card.cardId} ${u.card.rate}`
      const row = byCard.get(key) ?? { card: u.card, labels: [] }
      row.labels.push(u.label)
      byCard.set(key, row)
    }
    return [...byCard.values()].map((r) =>
      cruiseCard(
        r.card,
        held,
        r.labels.map((text) => ({ text, tone: 'plain' as const })),
      ),
    )
  }
  const { best, second, alsoPack } = g.picks
  if (best === null) return []
  const network = (card: TripCard): TripChipView => ({
    text: NETWORK_SHORT[card.network] ?? card.network,
    tone: 'plain',
  })
  return [
    cruiseCard(best, held, [
      ...feeChip(best),
      ...(second ? [network(best)] : []),
    ]),
    ...(second
      ? [cruiseCard(second, held, [...feeChip(second), network(second)])]
      : []),
    ...alsoPack.map((row) => {
      const view = tripPack(row, held)
      return {
        card: view.card,
        rate: view.rate,
        chips: [
          ...(view.kind ? [{ text: view.kind, tone: 'plain' as const }] : []),
          ...(view.backup
            ? [{ text: view.backup, tone: 'accent' as const }]
            : []),
          ...(view.network
            ? [{ text: view.network, tone: 'plain' as const }]
            : []),
        ],
      }
    }),
  ]
}

function tripCruise(
  c: Catalog,
  wallet: Wallet | null,
  held: Set<string>,
  today: string,
  trip: SavedTrip,
  cruise: SavedCruise,
): TripCruiseView {
  const ports = cruise.ports.map((p) => p.code)
  const places = cruisePlaces(cruise.from.code, ports)
  const away = places.find((code) => code !== 'US')
  const awayPlace = away === undefined ? null : cruiseCountry(away)
  const p = cruisePlan(c, {
    wallet,
    line: cruise.line,
    from: cruise.from.code,
    ports,
    dates: { from: trip.from, to: trip.to },
    place:
      awayPlace === null ? null : { name: awayPlace.name, the: awayPlace.the },
    stay: { before: cruise.before, after: cruise.after },
    today,
    nameOf: (id) => narrowName(c, id),
  })
  const lineName = p.line?.name ?? null
  const now = trip.from <= today && today <= trip.to
  const stay = p.stay
  // On land where it sails from, before it sails or after it's back.
  const ashore =
    stay !== null &&
    now &&
    (today < addDays(trip.from, stay.before) ||
      today > addDays(trip.to, -stay.after))
  const site = p.site?.pick ?? null
  const tiles: TripBookView[] = [
    ...(p.site && site
      ? [{ ...tripBook(p.site, held), label: CRUISE.site }]
      : []),
    {
      key: 'travel.cruise.line',
      label: lineName ? CRUISE.withLine(lineName) : CRUISE.withAnyLine,
      card: p.direct ? cardRow(p.direct.cardId, held) : null,
      rate: p.direct?.rate ?? null,
      via: null,
      credit: null,
      creditTerms: null,
    },
  ]
  const onboard = p.onboard
  const every = p.scope === 'every card'
  const groups = p.inPort.map((g, i) => {
    const one = p.inPort.length === 1
    const best = g.picks.best
    const [only] = g.currencies
    return {
      id: `${String(i)}-${g.countries.join('-')}`,
      title: one ? null : g.home ? CRUISE.usPorts : placesText(g.countries),
      flags: flagsOf(g.countries),
      note: g.home
        ? one || every
          ? null
          : CRUISE.usual
        : !one && best?.foreignFee === 0
          ? CRUISE.noFee
          : null,
      rows: cruiseGroupRows(g, held),
      noBackup: g.picks.noBackup,
      allCharge: g.picks.allCharge,
      local:
        g.localCurrency === null
          ? null
          : {
              line: g.localCurrency,
              dollars: CRUISE.dollars,
              local:
                g.currencies.length === 1 && only
                  ? capitalize(only.plural)
                  : CRUISE.localCurrency,
            },
    }
  })
  const state = tripState(p.plan, held, [])
  const getting = state.tiles
    .filter((b) => b.key === 'travel.flights' || b.key === 'travel.hotels')
    .map((b) =>
      b.key === 'travel.hotels' && stay !== null
        ? {
            ...b,
            label: `${b.label} · ${nightsText(stay.before + stay.after)}`,
          }
        : b,
    )
  // With nights on land, the flight and the hotel come first.
  const sections: CruiseSectionId[] =
    stay === null
      ? [
          'cruise',
          'onboard',
          'port',
          'excursions',
          'book',
          'coverage',
          'credits',
        ]
      : [
          'book',
          'cruise',
          'onboard',
          'port',
          'excursions',
          'coverage',
          'credits',
        ]
  const during: CruiseSectionId[] = ashore
    ? ['port', 'onboard', 'excursions', 'coverage', 'credits', 'cruise', 'book']
    : ['onboard', 'port', 'excursions', 'coverage', 'credits', 'cruise', 'book']
  const awayWords = p.inPort.filter((g) => !g.home).flatMap((g) => g.countries)
  return {
    line: lineName ?? CRUISE.cruise,
    flags: flagsOf(p.places),
    places: placesText(p.places),
    when:
      stay === null
        ? tripWhen(trip.from, trip.to, today)
        : // The count stays with "nights" when the line wraps.
          `${tripWhen(trip.from, trip.to, today)}\u00a0· ${CRUISE.stay(stay.before, stay.after, stay.place).replace(/^(\d+) /, '$1\u00a0')}`,
    modeAuto: now
      ? null
      : p.mixed
        ? CRUISE.modeMixed(placesText(awayWords))
        : p.abroad
          ? (stay === null ? CRUISE.modeAuto : CRUISE.modeTrip)(
              tripWhen(trip.from, trip.to, today),
            )
          : null,
    modeOn:
      now && p.abroad && !p.mixed
        ? (stay === null ? CRUISE.modeOn : CRUISE.modeOnTrip)(monthDay(trip.to))
        : null,
    order: [
      ...(now ? during : sections),
      ...(every ? (['addCards'] as const) : []),
    ],
    book: {
      title: CRUISE.bookTitle,
      tiles,
      note: site?.reminder ?? null,
    },
    onboard: {
      title: CRUISE.onboardTitle,
      note: lineName,
      label: CRUISE.putOn,
      pick: onboard
        ? cruiseCard(onboard, held, [
            ...feeChip(onboard),
            {
              text: NETWORK_SHORT[onboard.network] ?? onboard.network,
              tone: 'plain',
            },
          ])
        : null,
      ...accountView(c, p.account),
      howTitle: HOW_CALCULATED,
      rule: onboard
        ? { title: CRUISE.rule, text: closed(capitalize(onboard.reason)) }
        : null,
      assumes: {
        title: CRUISE.assumes,
        lines: [CRUISE_TEXT.onboardAbroad],
      },
      confidence: onboard
        ? { title: CRUISE.confidence, text: capitalize(onboard.confidence) }
        : null,
    },
    port: {
      title: CRUISE.portTitle,
      flags: p.inPort.length === 1 ? flagsOf(p.inPort[0]?.countries ?? []) : '',
      stay:
        stay === null
          ? null
          : CRUISE.portStay(stay.before, stay.after, stay.place),
      groups,
    },
    excursions: {
      title: CRUISE.excursionsTitle,
      rows: [
        {
          id: 'line',
          title: lineName ? CRUISE.bookedWith(lineName) : CRUISE.bookedWithAny,
          line: CRUISE.onAccount,
          card: p.excursions.line
            ? cardRow(p.excursions.line.cardId, held)
            : null,
          rate: p.excursions.line?.rate ?? null,
        },
        {
          id: 'port',
          title: CRUISE.bookedInPort,
          line: CRUISE.payThere,
          card: p.excursions.port
            ? cardRow(p.excursions.port.cardId, held)
            : null,
          rate: p.excursions.port?.rate ?? null,
        },
      ],
    },
    state: {
      ...state,
      bookTitle: CRUISE.bookWith,
      bookNote: CRUISE.toShip,
      tiles: getting,
      rental: null,
      fee: null,
      notes: state.notes.filter(
        (n) => n.key === 'travel.flights' || n.key === 'travel.hotels',
      ),
    },
    how: [...TRAVEL.how, TRAVEL.values, ...p.assumptions],
  }
}

const HOLD_SYMBOLS: Record<string, string> = { EUR: '€', GBP: '£', AUD: 'A$' }

// "$100", "£50"; another currency in words: "50 krónur".
function holdAmount(c: Catalog, amount: number, currency: string): string {
  if (currency === 'USD') return money(amount)
  const symbol = HOLD_SYMBOLS[currency]
  if (symbol !== undefined) return `${symbol}${num(amount)}`
  const plural = c.countryCurrencies?.names[currency]?.plural ?? currency
  return `${num(amount)} ${plural}`
}

// The onboard account's tiles and where each fact comes from: only what
// the line's pages state for this trip.
function accountView(
  c: Catalog,
  account: CruiseAccount | null,
): Pick<TripCruiseView['onboard'], 'facts' | 'sources'> {
  if (account === null) return { facts: [], sources: [] }
  const facts: TripCruiseView['onboard']['facts'] = []
  const bill = account.bill
  const plural =
    bill?.currency == null
      ? null
      : (c.countryCurrencies?.names[bill.currency]?.plural ?? null)
  if (bill !== null && bill.currency !== null && plural !== null)
    facts.push({
      id: 'billed',
      label: CRUISE.billedIn,
      value: capitalize(plural),
      currency: bill.currency,
    })
  if (account.charged !== null)
    facts.push({
      id: 'charged',
      label: CRUISE.charged,
      value: account.charged === 'at-end' ? CRUISE.atEnd : CRUISE.asYouGo,
      currency: null,
    })
  const hold = account.hold
  if (hold !== null) {
    const amount = holdAmount(c, hold.amount, hold.currency)
    // "First" only where the line's own words call the hold initial.
    const initial = account.holdSources.some((s) =>
      /\binitial\b/i.test(s.quote),
    )
    facts.push({
      id: 'hold',
      label: initial ? CRUISE.firstHold : CRUISE.hold,
      value:
        hold.per === 'person-day'
          ? CRUISE.holdPerDay(amount)
          : hold.up_to
            ? CRUISE.holdUpTo(amount)
            : amount,
      currency: null,
    })
  } else if (account.holdSources.length > 0) {
    facts.push({
      id: 'hold',
      label: CRUISE.hold,
      value: CRUISE.holdWarning,
      currency: null,
    })
  }
  const shown = (id: string) => facts.some((f) => f.id === id)
  const charge = shown('charged') ? account.chargedSources : []
  const held = hold === null ? [] : account.holdSources
  const lines = (list: { quote: string; url: string }[]) =>
    list.map((x) => CRUISE.source(x.quote, x.url))
  return {
    facts,
    sources: [
      ...(bill !== null &&
      bill.sources.length > 0 &&
      (shown('billed') || bill.currency === null)
        ? [{ title: CRUISE.billFrom, lines: lines(bill.sources) }]
        : []),
      ...(charge.length + held.length > 0
        ? [
            {
              title: CRUISE.chargeFrom(charge.length > 0, held.length > 0),
              lines: lines([...charge, ...held]),
            },
          ]
        : []),
    ],
  }
}

// ---------------------------------------------------------------------------
// The trip saved on this phone (Swift's `TripStore`): a place, its leave and
// back days and whether to remind the morning before. Never in the wallet.

export type TripInput = {
  country: string
  from: string // YYYY-MM-DD, the day it leaves
  to: string // YYYY-MM-DD, the day it's back
  remind: boolean
  // A cruise: its line (a merchant id, or null for another), where it sails
  // from and the countries it stops in, and from 1.8 the nights on land
  // there before and after it (a trip saved without them has none).
  cruise?: {
    line: string | null
    from: string
    ports: string[]
    nightsBefore?: number
    nightsAfter?: number
  } | null
}

type SavedCruise = {
  line: string | null
  from: Country
  ports: Country[]
  // Nights on land where it sails from; 0 when it sails from the U.S.
  before: number
  after: number
}

type SavedTrip = {
  country: Country
  from: string
  to: string
  remind: boolean
  cruise: SavedCruise | null
}

// A place a cruise sails from or stops in: a trip's place, or a U.S.
// territory a cruise calls at.
function cruiseCountry(code: string): Country | null {
  const upper = code.toUpperCase()
  const territory = US_TERRITORIES[upper]
  if (territory !== undefined)
    return { code: upper, name: territory, the: /Islands$/.test(territory) }
  return tripCountry(upper)
}

// A cruise as saved, or null when it names no port or a place earnrate
// doesn't know; a line no longer listed reads as another line.
function savedCruise(c: Catalog, raw: unknown): SavedCruise | null {
  if (typeof raw !== 'object' || raw === null) return null
  const t = raw as Partial<NonNullable<TripInput['cruise']>>
  if (typeof t.from !== 'string' || !Array.isArray(t.ports)) return null
  const from = cruiseCountry(t.from)
  const ports = t.ports.map((p) =>
    typeof p === 'string' ? cruiseCountry(p) : null,
  )
  if (from === null || ports.length === 0 || ports.some((p) => p === null))
    return null
  const unique = [
    ...new Map(
      ports.flatMap((p) => (p === null ? [] : [[p.code, p] as const])),
    ).values(),
  ]
  const line =
    typeof t.line === 'string' && cruiseLines(c).some((l) => l.id === t.line)
      ? t.line
      : null
  const nights = (n: unknown) =>
    typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0
  const away = from.code !== US_TRIP.code
  return {
    line,
    from,
    ports: unique,
    before: away ? nights(t.nightsBefore) : 0,
    after: away ? nights(t.nightsAfter) : 0,
  }
}

// Nights on land that leave the cruise no night of its own read as none.
function fitStay(cruise: SavedCruise, from: string, to: string): SavedCruise {
  return cruise.before + cruise.after < daysBetween(from, to)
    ? cruise
    : { ...cruise, before: 0, after: 0 }
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

// A YYYY-MM-DD that is a day on the calendar: "2027-02-31" and
// "2027-13-01" aren't.
function realDay(text: string): boolean {
  if (!DAY.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text
  )
}

// The saved trip, while it's still ahead or under way. One that's over (the
// day after its back day), names no place earnrate knows, has a day that
// isn't on the calendar or ends before it starts reads as none: the sheet
// never saves such dates, and the page never throws over them. The phone
// keeps the trip, so its sheet opens on the place to set new dates.
export function savedTrip(raw: unknown, today: string): SavedTrip | null {
  if (typeof raw !== 'object' || raw === null) return null
  const t = raw as Partial<TripInput>
  if (
    typeof t.country !== 'string' ||
    typeof t.from !== 'string' ||
    typeof t.to !== 'string' ||
    !realDay(t.from) ||
    !realDay(t.to) ||
    t.to < t.from ||
    t.to < today
  )
    return null
  const read = catalog === null ? null : savedCruise(catalog, t.cruise)
  const cruise = read === null ? null : fitStay(read, t.from, t.to)
  // A U.S. territory is a place only a cruise stops in.
  const country =
    tripCountry(t.country) ??
    (cruise === null ? null : cruiseCountry(t.country))
  if (country === null) return null
  return { country, from: t.from, to: t.to, remind: t.remind === true, cruise }
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

// "Mar 22".
const monthDay = (date: string) =>
  `${MONTHS[Number(date.slice(5, 7)) - 1] ?? ''} ${String(Number(date.slice(8, 10)))}`

// "Mar 12 to 22", "Mar 28 to Apr 3", "Dec 28 to Jan 3, 2028": a year only
// where it isn't today's, said once at the end when both share it.
export function tripWhen(from: string, to: string, today: string): string {
  const year = today.slice(0, 4)
  const fromYear = from.slice(0, 4)
  const toYear = to.slice(0, 4)
  const tail = (y: string) => (y === year ? '' : `, ${y}`)
  if (from === to) return `${monthDay(from)}${tail(toYear)}`
  const start = `${monthDay(from)}${fromYear === toYear ? '' : tail(fromYear)}`
  const end =
    from.slice(0, 7) === to.slice(0, 7)
      ? String(Number(to.slice(8, 10)))
      : monthDay(to)
  return `${start} to ${end}${tail(toYear)}`
}

const countryView = (c: Country): TripCountryView => ({
  code: c.code,
  name: c.name,
  flag: flagOf(c.code),
})

function tripSheet(c: Catalog): TripSheet {
  const portCountries = [
    ...new Set((c.ports ?? []).map((p) => p.country)),
  ].filter((code) => code !== 'US')
  return {
    ...TRIP.sheet,
    common: [
      US_TRIP,
      ...COMMON_TRIPS.flatMap((code) => tripCountry(code) ?? []),
    ].map(countryView),
    all: COUNTRIES.map(countryView),
    cruise: {
      ...CRUISE.sheet,
      lines: cruiseLines(c),
      fromCommon: CRUISE_FROM.flatMap((code) => tripCountry(code) ?? []).map(
        countryView,
      ),
      portCommon: [
        ...portCountries
          .slice(0, PORT_CHIPS)
          .flatMap((code) => cruiseCountry(code) ?? []),
        US_TRIP,
      ].map(countryView),
      portAll: [
        US_TRIP,
        ...Object.keys(US_TERRITORIES).flatMap(
          (code) => cruiseCountry(code) ?? [],
        ),
        ...COUNTRIES,
      ]
        .sort((a, b) => a.name.localeCompare(b.name, 'en'))
        .map(countryView),
    },
  }
}

// The one reminder, the morning before the trip leaves: what the trip
// page says to pack or rent with, from the saved cards. Its id ends with
// the leave day, as every reminder's must (the app forgets arrived ids by
// it); new dates or a new place are a new reminder.
function tripMorning(
  c: Catalog,
  wallet: Wallet,
  raw: unknown,
  today: string,
): (ReminderMorning & { line: string }) | null {
  const trip = savedTrip(raw, today)
  if (trip === null || !trip.remind) return null
  const on = addDays(trip.from, -1)
  if (on < today) return null
  const words =
    trip.cruise === null
      ? tripWords(c, wallet, trip, today)
      : cruiseWords(c, wallet, trip, trip.cruise, today)
  if (words === null) return null
  const id = `trip-${trip.country.code}-${trip.from}`
  return {
    id,
    on,
    items: [id],
    title: words.title,
    card: null,
    body: words.body,
    cardId: null,
    focus: null,
    opens: 'trip',
    line: words.line,
  }
}

function cruiseWords(
  c: Catalog,
  wallet: Wallet,
  trip: SavedTrip,
  cruise: SavedCruise,
  today: string,
): TripReminder | null {
  const away = cruise.from.code === US_TRIP.code ? null : cruise.from
  const plan = cruisePlan(c, {
    wallet,
    line: cruise.line,
    from: cruise.from.code,
    ports: cruise.ports.map((p) => p.code),
    dates: { from: trip.from, to: trip.to },
    place: away === null ? null : { name: away.name, the: away.the },
    stay: { before: cruise.before, after: cruise.after },
    today,
    nameOf: (id) => narrowName(c, id),
  })
  const full = cruiseReminder(plan)
  if (full === null || full.title.length <= REMINDER_TITLE_ROOM) return full
  // A name too long for the title: the place's shorter name, or the cruise.
  const short = away === null ? null : shortPlace(away)
  const placed =
    plan.stay !== null && plan.stay.before > 0 && short !== null
      ? CRUISE_TEXT.placeTomorrow(tripPlaceWords(short))
      : null
  return cruiseReminder(
    plan,
    placed !== null && placed.length <= REMINDER_TITLE_ROOM
      ? placed
      : plan.stay !== null && plan.stay.before > 0
        ? CRUISE_TEXT.tripTomorrow
        : CRUISE_TEXT.cruiseTomorrow,
  )
}

function tripWords(
  c: Catalog,
  wallet: Wallet,
  trip: SavedTrip,
  today: string,
): TripReminder | null {
  const plan = tripPlan(c, {
    wallet,
    country: trip.country.code,
    dates: { from: trip.from, to: trip.to },
    place: { name: trip.country.name, the: trip.country.the },
    today,
    nameOf: (id) => narrowName(c, id),
  })
  const full = tripReminder(plan)
  // A place too long for the title goes by its shorter name there.
  return full !== null && full.title.length > REMINDER_TITLE_ROOM
    ? tripReminder({
        ...plan,
        where: `in ${tripPlaceWords(shortPlace(trip.country))}`,
      })
    : full
}

function withTrip(
  mornings: ReminderMorning[],
  trip: (ReminderMorning & { line: string }) | null,
): ReminderMorning[] {
  if (trip === null) return mornings
  const { line: _, ...alone } = trip
  const same = mornings.find((m) => m.on === trip.on)
  if (same === undefined)
    return [...mornings, alone].sort((a, b) => a.on.localeCompare(b.on))
  const also = `${same.title.charAt(0).toLowerCase()}${same.title.slice(1)}${same.card === null ? '' : ` (${same.card})`}`
  return mornings.map((m) =>
    m === same
      ? {
          ...m,
          items: [...m.items, trip.id],
          title: trip.title,
          card: null,
          body: `${trip.body}\n${TRIP_ALSO(also)}`,
          cardId: null,
          focus: null,
          opens: 'trip' as const,
        }
      : m,
  )
}

const TRIP_ALSO = (what: string) => `Also: ${what}.`

export type ProtectionCard = {
  card: CardRow
  coverage: string | null // "Primary", "Secondary"; rental cars only
  terms: string // "Up to $800 a claim · $50 deductible · 2 claims in 12 months"
  rate: string | null // what it earns on the bill or the rental
  business: boolean
  note: string | null // the bank's own condition
}

export type ProtectionScreen = {
  title: string
  yoursTitle: string
  yours: ProtectionCard[]
  none: string | null // with cards saved and none of them covering it
  everyTitle: string
  every: ProtectionCard[]
  // Every card's list starts open when none of the person's has it.
  everyOpen: boolean
  conditionsTitle: string
  conditions: string[]
  answer: { title: string; query: string }
  rateLabel: string
  businessLabel: string
}

const PROTECTION_TEXT = {
  phone: {
    every: 'Cards with phone protection',
    answer: { title: 'Card for the phone bill', query: 'Phone bill' },
    rate: 'on the bill',
  },
  rental: {
    every: 'Cards with rental coverage',
    answer: { title: 'Card for a car rental', query: 'Car rental' },
    rate: 'on the rental',
  },
  yours: 'Yours',
  none: 'None of your cards has it',
  conditions: 'What it needs',
  business: 'Business',
} as const

type Covered = {
  cardId: string
  coverage: string | null
  max: number | null
  deductible: number | null
  claims: number | null
  pct: number | null
}

const protectionKind = (id: ProtectionSituation) =>
  id === 'phone' ? 'cell_phone' : 'car_rental'

function coveredCards(
  notes: ProtectionNote[],
  ranked: RankedCard[],
): Covered[] {
  return notes.flatMap((n) =>
    n.cards.map((x) => ({
      cardId: x.cardId,
      coverage: x.coverage === null ? null : capitalize(x.coverage),
      max: x.max,
      deductible: x.deductible,
      claims: x.claims,
      pct:
        ranked.find((r) => r.cardId === x.cardId)?.effectiveReturnPct ?? null,
    })),
  )
}

type Protected = { covered: Covered[]; notes: ProtectionNote[] }

function protectionAt(c: Catalog, id: ProtectionSituation, today: string) {
  const merchant = categoryResolution(c, PROTECTION_CATEGORY[id], null)
  return {
    merchant,
    purchase: {
      merchant: merchant.input,
      amount: null,
      channel: null,
      date: today,
      country: 'US',
    },
  }
}

// The saved cards that carry it, strongest first.
function heldProtection(
  c: Catalog,
  wallet: Wallet,
  id: ProtectionSituation,
  today: string,
): Protected {
  const { merchant, purchase } = protectionAt(c, id, today)
  const rec = recommend(c, wallet, purchase, merchant, { credits: false })
  // No purchase is being paid here, so nothing is traded against a pick.
  const notes = heldProtections(
    c,
    merchant.category,
    rec.ranked.map((r) => ({
      cardId: r.cardId,
      name: shortCardName(r.cardName),
      pct: r.effectiveReturnPct,
    })),
  )
  return { covered: coveredCards(notes, rec.ranked), notes }
}

// Every card that carries it, personal cards before business ones, and
// rental cars' primary coverage before secondary.
function everyProtection(
  c: Catalog,
  id: ProtectionSituation,
  today: string,
): Protected {
  const { merchant, purchase } = protectionAt(c, id, today)
  const explored = [false, true].map((business) =>
    exploreCards(
      c,
      { ...purchase, category: null },
      {
        filters: { ...ALL_PERSONAL_CARDS, business },
        memberships: [],
        valuations: {},
      },
      merchant,
    ),
  )
  const covered = explored.flatMap((r) => coveredCards(r.protections, r.ranked))
  const rank = (x: Covered) =>
    x.coverage === 'Primary' ? 0 : x.coverage === 'Secondary' ? 1 : 2
  return {
    covered:
      id === 'rental'
        ? covered
            .map((x, i) => ({ x, i }))
            .sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i)
            .map(({ x }) => x)
        : covered,
    notes: explored.flatMap((r) => r.protections),
  }
}

function protectionCard(
  c: Catalog,
  id: ProtectionSituation,
  x: Covered,
  held: Set<string>,
): ProtectionCard {
  const kind = protectionKind(id)
  const terms = protectionTerms(kind, x)
  return {
    card: cardRow(x.cardId, held),
    coverage: x.coverage,
    terms: terms === '' ? '' : capitalize(terms),
    rate: x.pct === null ? null : pct(x.pct),
    business: cardOf(x.cardId).business,
    note: protectionNote(c, kind, x.cardId),
  }
}

// Phone protection or rental car coverage: which saved cards carry it and
// how, and every card that does.
export function protection(request: {
  id: ProtectionSituation
  wallet?: unknown
  today?: string
}): ProtectionScreen {
  const c = loaded()
  const today = request.today ?? localToday()
  const id = request.id
  const wallet = usableWallet(request.wallet)
  const held = heldIds(wallet)
  const mine =
    wallet && held.size > 0 ? heldProtection(c, wallet, id, today) : null
  const every = everyProtection(c, id, today)
  const text = PROTECTION_TEXT[id]
  const yours = (mine?.covered ?? []).map((x) => protectionCard(c, id, x, held))
  return {
    title: SITUATIONS[id],
    yoursTitle: PROTECTION_TEXT.yours,
    yours,
    none: mine !== null && yours.length === 0 ? PROTECTION_TEXT.none : null,
    everyTitle: text.every,
    every: every.covered.map((x) => protectionCard(c, id, x, held)),
    everyOpen: yours.length === 0,
    conditionsTitle: PROTECTION_TEXT.conditions,
    conditions: [
      ...new Set(
        (yours.length > 0 && mine ? mine.notes : every.notes).map(
          (n) => n.text,
        ),
      ),
    ],
    answer: text.answer,
    rateLabel: text.rate,
    businessLabel: PROTECTION_TEXT.business,
  }
}

// ---------------------------------------------------------------------------
// Bills: the site's /bills on the phone. The bills tapped and any amounts
// stay in the app's own storage and come here with each call; billsAudit()
// puts each on a card, from the saved cards or from every card. From the
// saved cards, a bill also names the card to get where every card's pick
// earns more than any of theirs.

const BILLS = {
  title: 'Bills',
  lead: 'Tap the bills you pay.',
  privacy:
    "What you pick stays on this phone, and in your own iCloud if it's on.",
  pickTitle: 'Your bills',
  picked: (n: number) => `${String(n)} picked`,
  single: 'One card for all of them',
  each: 'Or a card for each bill',
  where: 'Where each bill goes',
  perYear: 'a year',
  back: 'a year back',
  afterFee: 'after the fee',
  everyday: 'Your everyday card',
  ask: 'Amount?',
  typical: (monthly: number) => `Typical, ${money(monthly)}`,
  month: (monthly: number) => `${money(monthly)} a month`,
  pickAmount: 'Pick an amount',
  payers: 'Cards that pay it',
  why: 'Why this card',
  whyNone: 'Why',
  toGet: 'Card to get',
  remove: 'Remove',
  assumes: 'How this is worked out',
  answer: 'Pay this every month?',
} as const

// Tapped, not typed: what most monthly bills come to, as /bills offers.
const BILL_AMOUNTS = [
  5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500,
  750, 1000, 1500, 2000, 2500, 3000,
]

// The gain /bills shows as "+$N" rather than "about the same".
const BILL_GAIN = 0.5

let billChoicesCache: { catalog: Catalog; groups: BillGroup[] } | null = null

function billGroups(c: Catalog): BillGroup[] {
  if (billChoicesCache?.catalog !== c)
    billChoicesCache = { catalog: c, groups: billChoices(c) }
  return billChoicesCache.groups
}

const billItems = (c: Catalog) =>
  new Map(billGroups(c).flatMap((g) => g.items.map((i) => [i.key, i])))

// The bill an answer is about, for its "Pay this every month?" row: a
// biller the picker lists, or a bill category asked about as a kind.
function billFor(
  c: Catalog,
  m: MerchantResolution,
): { key: string; label: string } | null {
  const items = billItems(c)
  const key =
    m.merchantId !== null
      ? items.has(m.merchantId)
        ? m.merchantId
        : null
      : m.source === 'category' && items.has(`category:${m.category}`)
        ? `category:${m.category}`
        : null
  return key === null ? null : { key, label: BILLS.answer }
}

export type BillChip = { key: string; label: string; on: boolean }

export type BillsScreen = {
  title: string
  lead: string
  privacy: string
  pickTitle: string
  groups: { name: string; count: string | null; items: BillChip[] }[]
  // The picks as kept: only bills the picker still offers, once each.
  picked: SavedBill[]
  scope: 'yours' | 'every'
  canChooseScope: boolean
  labels: {
    yours: string
    every: string
    perYear: string
    toGet: string
    remove: string
    payers: string
    pickAmount: string
  }
  single: {
    title: string
    card: CardRow
    yearly: string // "$137", after the fee
    afterFee: string | null
  } | null
  listTitle: string | null
  total: {
    yearly: string
    per: string
    versus: string | null
    // "Before the Blue Cash Preferred's $95 annual fee.": a card for each bill
    // counts what the bills earn, not what a card it names costs to hold.
    fees: string | null
  } | null
  rows: BillRowScreen[]
  uncounted: string | null
  assumesTitle: string
  assumes: string[]
  amounts: { value: number; label: string }[]
}

export type BillRowScreen = {
  key: string
  name: string
  // The amount menu's label: the one given, the typical one, or "Amount?"
  // where the bill needs one (a streaming service); null with no card.
  amount: {
    label: string
    given: number | null
    ask: boolean
    reset: string // the menu's first choice: no amount given
  } | null
  card: CardRow | null
  rate: string | null // "5%"
  credit: string | null // "plus $120 a year in credits"
  yearly: string | null // "$69", null without an amount
  versus: string | null // "+$41 vs. Double Cash", or "Your everyday card"
  none: string | null // no card earns on it, or none of the person's
  payers: CardRow[] // a bill no card is ranked for (rent): the cards its note names
  protections: ProtectionRow[]
  whyTitle: string
  why: string[]
  toGet: {
    card: CardRow
    rate: string
    gain: string | null // "+$41 a year"
    fee: string | null // "$95 fee"; the yearly figures are before it
  } | null
}

// A bill's card by the name that fits a row ("Venture X").
const billCard = (c: Catalog, id: string, held: Set<string>): CardRow => ({
  ...cardRow(id, held),
  shortName: narrowName(c, id),
})

const billLine = (n: number | null) => (n === null ? null : wholeDollars(n))

function billRow(
  c: Catalog,
  key: string,
  bill: BillAssignment,
  given: number | null,
  everyday: BillsAudit['everyday'],
  own: boolean,
  held: Set<string>,
  toGet: BillRowScreen['toGet'],
): BillRowScreen {
  const gained = bill.gain !== null && bill.gain >= BILL_GAIN
  const versus =
    everyday === null
      ? null
      : bill.cardId === everyday.cardId
        ? own
          ? BILLS.everyday
          : null
        : gained
          ? `+${wholeDollars(bill.gain ?? 0)} vs. ${narrowName(c, everyday.cardId)}`
          : null
  const against =
    everyday === null || bill.cardId === everyday.cardId || bill.yearly === null
      ? []
      : [
          gained
            ? `${wholeDollars(bill.gain ?? 0)} a year more than ${everyday.cardName}.`
            : `About the same as ${everyday.cardName}.`,
        ]
  const payers =
    bill.cardId === null ? categoryCards(c, bill.merchant.category) : []
  const why = [
    ...against,
    ...bill.reasoning,
    ...bill.notes.slice(bill.cardId === null && payers.length === 0 ? 1 : 0),
    ...bill.warnings,
    ...bill.assumptions,
    ...(bill.cardId === null || bill.confidence === null
      ? []
      : [confidenceText(bill.confidence, bill.merchant)]),
  ]
  return {
    key,
    name: bill.label,
    amount:
      bill.cardId === null
        ? null
        : {
            label:
              given !== null
                ? BILLS.month(given)
                : bill.typical && bill.monthly !== null
                  ? BILLS.typical(bill.monthly)
                  : BILLS.ask,
            given,
            ask: given === null && !bill.typical,
            reset:
              given === null && bill.typical && bill.monthly !== null
                ? BILLS.typical(bill.monthly)
                : BILLS.ask,
          },
    card: bill.cardId === null ? null : billCard(c, bill.cardId, held),
    rate: bill.returnPct === null ? null : pct(bill.returnPct),
    credit:
      bill.credit !== null && bill.credit > 0
        ? `plus ${wholeDollars(bill.credit)} a year in credits`
        : null,
    yearly: billLine(bill.yearly),
    versus,
    none:
      bill.cardId === null && payers.length === 0
        ? [bill.notes[0], ...(bill.brandOnlyRows ?? [])].join('\n') || null
        : null,
    payers: payers.map((id) => billCard(c, id, held)),
    protections: protectionRows(bill.protections),
    whyTitle: bill.cardId === null ? BILLS.whyNone : BILLS.why,
    why,
    toGet,
  }
}

// Every card's pick for a bill, where it earns more than the person's own
// pick and isn't one of their cards: by the year with an amount, by the
// rate without one.
function cardToGet(
  mine: BillAssignment,
  every: BillAssignment | undefined,
  held: Set<string>,
): BillRowScreen['toGet'] {
  if (every?.cardId == null || held.has(every.cardId)) return null
  if (every.returnPct === null) return null
  const gain =
    mine.cardId === null
      ? every.yearly
      : mine.yearly !== null && every.yearly !== null
        ? roundCents(every.yearly - mine.yearly)
        : null
  const more =
    mine.cardId === null ||
    (gain !== null
      ? gain >= BILL_GAIN
      : every.returnPct - (mine.returnPct ?? 0) > EPSILON)
  if (!more) return null
  const fee = cardOf(every.cardId).annual_fee ?? 0
  return {
    card: billCard(loaded(), every.cardId, held),
    fee: fee > 0 ? `${wholeDollars(fee)} fee` : null,
    rate: pct(every.returnPct),
    gain:
      gain === null || gain < BILL_GAIN
        ? null
        : `+${wholeDollars(gain)} ${BILLS.perYear}`,
  }
}

export function bills(request: {
  wallet?: unknown
  picked?: unknown[]
  scope?: 'yours' | 'every'
  today?: string
}): BillsScreen {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  const held = heldIds(wallet)
  const hasCards = wallet !== null && held.size > 0
  const scope = hasCards && request.scope !== 'every' ? 'yours' : 'every'
  const items = billItems(c)
  const picked = savedBills(request.picked ?? [], items)
  const given = picked.flatMap((p) => {
    const item = items.get(p.key)
    return item ? [{ ...item.bill, monthly: p.monthly }] : []
  })
  const options = {
    date: today,
    memberships: wallet?.memberships ?? [],
    valuations: wallet?.valuations ?? {},
  }
  const audit =
    given.length === 0
      ? null
      : billsAudit(c, scope === 'yours' ? wallet : null, given, options)
  const every =
    audit !== null && scope === 'yours'
      ? billsAudit(c, null, given, options)
      : null
  const own = audit?.scope === 'wallet'
  const counted = audit?.bills.filter((b) => b.yearly !== null).length ?? 0
  const uncounted = audit?.total.uncounted ?? 0
  const everyday = audit?.everyday ?? null
  return {
    title: BILLS.title,
    lead: BILLS.lead,
    privacy: BILLS.privacy,
    pickTitle: BILLS.pickTitle,
    groups: billGroups(c).map((g) => {
      const on = g.items.filter((i) => picked.some((p) => p.key === i.key))
      return {
        name: g.name,
        count: on.length === 0 ? null : BILLS.picked(on.length),
        items: g.items.map((i) => ({
          key: i.key,
          label:
            i.bill.merchant === null && g.items.length > 1
              ? SOMETHING_ELSE
              : i.label,
          on: on.includes(i),
        })),
      }
    }),
    picked,
    scope,
    canChooseScope: hasCards,
    labels: {
      yours: ANSWER_LABELS.yours,
      every: ANSWER_LABELS.every,
      perYear: BILLS.perYear,
      toGet: BILLS.toGet,
      remove: BILLS.remove,
      payers: BILLS.payers,
      pickAmount: BILLS.pickAmount,
    },
    single:
      audit?.single == null
        ? null
        : {
            title: BILLS.single,
            card: billCard(c, audit.single.cardId, held),
            yearly: wholeDollars(audit.single.net),
            afterFee: audit.single.annualFee > 0 ? BILLS.afterFee : null,
          },
    listTitle: audit === null ? null : audit.single ? BILLS.each : BILLS.where,
    total:
      audit === null || counted === 0
        ? null
        : {
            yearly: wholeDollars(audit.total.yearly),
            per: BILLS.back,
            versus:
              everyday === null
                ? null
                : audit.total.gain >= BILL_GAIN
                  ? `+${wholeDollars(audit.total.gain)} vs. all on ${narrowName(c, everyday.cardId)} (${pct(everyday.effectiveReturnPct)})`
                  : `About the same as all on ${narrowName(c, everyday.cardId)}`,
            fees: billsFeesText(c, audit, [...held]),
          },
    rows:
      audit?.bills.map((b, i) =>
        billRow(
          c,
          picked[i]?.key ?? '',
          b,
          picked[i]?.monthly ?? null,
          everyday,
          own,
          held,
          every === null ? null : cardToGet(b, every.bills[i], held),
        ),
      ) ?? [],
    uncounted:
      uncounted === 0
        ? null
        : uncounted === 1
          ? 'One bill has no amount, so it isn’t counted.'
          : `${String(uncounted)} bills have no amount, so they aren’t counted.`,
    assumesTitle: BILLS.assumes,
    assumes: audit?.assumptions ?? [],
    amounts: BILL_AMOUNTS.map((value) => ({
      value,
      label: BILLS.month(value),
    })),
  }
}

// ---------------------------------------------------------------------------
// A big purchase coming up: which welcome offers a planned amount unlocks,
// as the site's /welcome-offers picker ranks them (the bonus less the first
// year's fee), for someone with these cards and this card history. An event
// also says where its purchases code, as its /welcome-offers/<event> page
// does. The taxes event is left out: its page counts the IRS processors'
// fees, which aren't in the app's card data.

export type BigPurchaseRow = {
  rank: number
  card: CardRow
  value: string // "$1,655": the bonus less the first year's fee
  terms: string
  worth: string // "Worth $1,750 at 1¢ each, less the $95 first-year fee."
  membership: string | null // "Needs a Costco membership ($65 a year)."
  note: string | null // a repeat-bonus rule that needs a month
  ask: Ask
}

export type BigPurchase = {
  title: string
  lead: string
  eventsLabel: string
  events: { id: string; label: string; on: boolean }[]
  amountLabel: string
  amounts: { value: number; label: string; on: boolean }[]
  monthsLabel: string
  months: { value: number; label: string; on: boolean }[]
  kinds: { id: 'personal' | 'business'; label: string; on: boolean }[]
  event: {
    name: string
    answer: string
    codesTitle: string
    rows: {
      id: string
      label: string
      codes: string // what it counts as
      card: string | null // the card that earns the most there
      rate: string | null // "2%", "5% through Mar 31, 2027"
    }[]
    notes: string[]
  } | null
  prompt: string | null // before an amount is tapped
  count: string | null
  empty: string | null
  rows: BigPurchaseRow[]
  moreLabel: string | null
  leftOutTitle: string | null // "4 offers left out", opening leftOut
  leftOut: string | null
  assumesTitle: string
  assumes: string
  mayDiffer: string
}

const BIG_PURCHASE = {
  title: 'Big purchase',
  text: 'Which welcome offers it unlocks',
  lead: "Tap what it's for, or just how much will go on a new card and over how many months.",
  eventsLabel: "What it's for",
  codesTitle: 'What each purchase counts as',
}

const BIG_PURCHASE_SHOWN = 10

const APP_EVENTS = LIFE_EVENTS.filter((e) => e.taxes !== true)

// Every offer ranked from no cards, worked out once a day and card data.
let rankedCache: {
  catalog: Catalog
  today: string
  offers: ReturnType<typeof rankedOffers>
} | null = null

function rankedFor(c: Catalog, today: string) {
  if (rankedCache?.catalog !== c || rankedCache.today !== today)
    rankedCache = { catalog: c, today, offers: rankedOffers(c, today) }
  return rankedCache.offers
}

export function bigPurchase(request: {
  wallet?: unknown
  event?: string | null
  amount?: number | null
  months?: number | null
  business?: boolean
  all?: boolean
  today?: string
}): BigPurchase {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  const held = heldIds(wallet)
  const ranked = rankedFor(c, today)
  const kind = request.business === true ? 'business' : 'personal'
  const list = ranked[kind]
  const amount =
    request.amount !== undefined &&
    request.amount !== null &&
    PICKER_AMOUNTS.includes(request.amount)
      ? request.amount
      : null
  const months =
    request.months !== undefined &&
    request.months !== null &&
    PICKER_MONTHS.includes(request.months)
      ? request.months
      : usualMonths(ranked.personal)
  const event = APP_EVENTS.find((e) => e.slug === request.event) ?? null
  const { shortName } = names()

  const coding = (() => {
    if (event === null) return null
    const { resolved, groups } = eventGroups(c, today, event)
    return {
      name: event.name,
      answer: eventAnswer(c, resolved, groups, PLAIN_MARKS),
      codesTitle: BIG_PURCHASE.codesTitle,
      rows: codingRows(c, resolved, groups).map((r, i) => ({
        id: `${String(i)}-${r.resolved.line.label}`,
        label: r.resolved.line.label,
        codes: r.category,
        card: r.top === null ? null : shortName(r.top.cardId),
        rate:
          r.top === null
            ? null
            : `${pct(r.top.effectiveReturnPct)}${viaSite(r.top)}${r.ends === null ? '' : ` through ${r.ends}`}`,
      })),
      notes: [
        ...storeCodingNotes(c, resolved, {
          ...PLAIN_MARKS,
          store: (m) => m.name,
        }),
        ...[noCategoryNote(c, resolved, PLAIN_MARKS)].filter((n) => n !== null),
      ],
    }
  })()

  const unlocked =
    amount === null
      ? null
      : unlockedOffers(c, list, wallet, today, amount, months)
  const paid = paidMemberships(c, {
    memberships: wallet?.memberships ?? [],
    heldCards: [...held],
    merchantIds: [],
  })
  const offers = unlocked?.offers ?? []
  const shown =
    request.all === true ? offers : offers.slice(0, BIG_PURCHASE_SHOWN)
  const reached =
    unlocked === null
      ? 0
      : offers.length + unlocked.held.length + unlocked.ruledOut.length
  // The count says of how many offers the person could get, so it matches
  // the list: offers left out at any amount aren't among them.
  const gettable = list.filter(
    (o) =>
      !held.has(o.cardId) &&
      (wallet === null ||
        offerEligibility(c, wallet, o.cardId, today).ineligible === null),
  ).length
  const left =
    unlocked === null ? 0 : unlocked.held.length + unlocked.ruledOut.length
  return {
    title: BIG_PURCHASE.title,
    lead: BIG_PURCHASE.lead,
    eventsLabel: BIG_PURCHASE.eventsLabel,
    events: APP_EVENTS.map((e) => ({
      id: e.slug,
      label: e.name,
      on: e === event,
    })),
    amountLabel: PICKER_TEXT.amount,
    amounts: PICKER_AMOUNTS.map((a) => ({
      value: a,
      label: amountWords(a),
      on: a === amount,
    })),
    monthsLabel: PICKER_TEXT.months,
    months: PICKER_MONTHS.map((m) => ({
      value: m,
      label: monthsWords(m),
      on: m === months,
    })),
    kinds: (['personal', 'business'] as const).map((k) => ({
      id: k,
      label: PICKER_TEXT[k],
      on: k === kind,
    })),
    event: coding,
    prompt: amount === null ? PICKER_TEXT.none : null,
    count:
      unlocked === null || offers.length === 0
        ? null
        : reachText(offers.length, gettable),
    empty: unlocked !== null && reached === 0 ? PICKER_TEXT.empty : null,
    rows: shown.map((o, i) => {
      const card = cardOf(o.cardId)
      return {
        rank: i + 1,
        card: cardRow(o.cardId, held),
        value: wholeDollars(o.firstYearValue),
        terms: offerShortTerms(o, currencyName(c, o.currency)),
        worth: `${atBrandOnly(worthAfterFee(o), o.brandOnly)}.`,
        membership: membershipNeeded(c, card, paid)[0] ?? null,
        note: o.eligibilityNote,
        ask: askOf(o.monthAsk),
      }
    }),
    moreLabel:
      offers.length > shown.length
        ? showMoreText(offers.length - shown.length)
        : null,
    leftOutTitle:
      left === 0
        ? null
        : `${left === 1 ? 'One offer' : `${String(left)} offers`} left out`,
    leftOut: unlocked === null ? null : leftOutText(c, unlocked),
    assumesTitle: ASSUMES_TITLE,
    assumes: `${EVEN_SPENDING} ${FROM_OPENING}`,
    mayDiffer: OFFERS_MAY_DIFFER,
  }
}

export type SetupRow = {
  rank: number
  key: string
  cards: CardRow[]
  name: string // "Amex Gold + Double Cash"
  fee: string
  net: string
  per: string
  first: string | null // "$1,200 first year", or why the bonus isn't in it
  split: string | null // the best pair: which card takes what
  // The lines a card counts through its own travel site, short: "Flights
  // and hotels → Capital One Travel"; the How it's calculated notes say
  // the rest.
  sites: string | null
  lines: string[]
  warnings: string[]
  eligibility: string | null
  ask: Ask
}

export type BestSetups = {
  title: string
  basis: string
  singlesTitle: string
  singles: SetupRow[]
  pairsTitle: string
  pairsNote: string | null
  pairs: SetupRow[]
  members: string[]
  // The same as rows: the card, what it nets a year, and the membership
  // it needs as a tag.
  memberRows: { membership: string; card: CardRow; net: string; per: string }[]
  membersTitle: string
  about: string // the basis as a chip, with `basis` a tap away
  howTitle: string
  how: string[]
  filters: FilterMenu
  callout: string | null // nothing in the spending earns on these cards
  held: string // "Yours"
}

const SETUPS_SHOWN = 5

// Every card alone and in pairs on typical spending, as the site's Best
// setups works it out from scratch: the slowest answer the app asks for, so
// the app calls it off the main thread and shows progress.
// As earnrate.dev's Best setups: each card and site once, with the lines it
// takes there; a pair names the card ("Hotels → Venture X · Capital One
// Travel").
function setupSites(sim: Simulation, named: boolean): string | null {
  const { shortName } = names()
  const groups: { key: string; labels: string[]; text: string }[] = []
  for (const line of sim.lines)
    for (const t of line.through ?? []) {
      const key = `${t.cardId} ${t.site} ${String(t.prepaid)}`
      const text = `${named ? `${shortName(t.cardId)} · ` : ''}${t.site}${t.prepaid ? ', prepaid' : ''}`
      const group = groups.find((g) => g.key === key)
      if (group) group.labels.push(line.label)
      else groups.push({ key, labels: [line.label], text })
    }
  return groups.length === 0
    ? null
    : groups
        .map(
          (g) =>
            `${listed(g.labels.map((l, j) => (j === 0 ? l : midSentence(l))))} → ${g.text}`,
        )
        .join('; ')
}

// A setup's yearly figure: "+$510" when it nets something, else as it is.
const setupNet = (net: number) =>
  Math.round(net) > 0 ? `+${wholeDollars(net)}` : wholeDollars(net)

export function bestSetups(request: {
  wallet?: unknown
  filters?: NextFilters
  today?: string
  spending?: unknown
}): BestSetups {
  const c = loaded()
  const today = request.today ?? localToday()
  const f = request.filters ?? NO_FILTERS
  const saved = usableWallet(request.wallet)
  const held = heldIds(saved)
  const { shortName, feeLabel } = names()
  const spending = spendingOf(request.spending)
  const { lines } = spending
  const monthly = monthlyOf(c, lines)
  const memberships = effectiveMemberships(c, saved?.memberships ?? [], [
    ...held,
  ])
  const valuations = saved?.valuations ?? {}
  const base = {
    title: BEST_SETUPS,
    basis: spendingBasisText(spending.typical, monthly),
    about: spending.typical
      ? `A year · about ${wholeDollars(monthly)}/mo typical`
      : `A year · your ${wholeDollars(monthly)}/mo`,
    membersTitle: MEMBERS_TITLE,
    singlesTitle: SINGLE_CARD,
    pairsTitle: TWO_CARDS,
    howTitle: HOW_CALCULATED,
    filters: filterMenu(f, null),
    held: ANSWER_LABELS.held,
  }
  const nothing = nothingCounted(c, lines)
  if (nothing !== null)
    return {
      ...base,
      singles: [],
      pairs: [],
      pairsNote: null,
      members: [],
      memberRows: [],
      how: HOW_SETUPS,
      callout: nothing,
    }
  const result = simulateCatalog(c, lines, {
    filters: { ...ALL_PERSONAL_CARDS, ...f, issuer: null },
    memberships,
    valuations,
    start: today,
  })
  const comparison = compareOffers(
    c,
    { ...EMPTY, valuations, memberships },
    { ...f, includeHeld: true },
    today,
    spending,
    historyOf(saved),
  )
  const offers = new Map(
    [...comparison.offers, ...comparison.membersOnly].map((o) => [o.cardId, o]),
  )
  const [single] = result.singles
  const [pair] = result.pairs
  const pairBetter =
    pair !== undefined && single !== undefined && pair.net - single.net >= 0.5
  const ties = single
    ? result.singles.filter(
        (s) => s !== single && Math.abs(s.net - single.net) < HALF_CENT,
      ).length
    : 0

  const singleRow = (s: Simulation, rank: number): SetupRow | null => {
    const card = s.cards[0]
    if (!card) return null
    const id = card.cardId
    // A card already held gets no welcome bonus here: its row is what the
    // card earns, never an offer for opening it.
    const offer = held.has(id) ? undefined : offers.get(id)
    const minimum = offer?.plan?.minimumSpend
    const yearOne = offer?.plan?.yearOne
    const first =
      yearOne !== undefined &&
      offer?.ineligible == null &&
      Math.round(yearOne) !== Math.round(s.net)
        ? firstYearText(yearOne)
        : offer?.ineligible
          ? BONUS_UNLIKELY
          : minimum && !minimum.reachable
            ? BONUS_OUT_OF_REACH
            : null
    const picks = picksText(c, id, card.picks)
    return {
      rank,
      key: id,
      cards: [cardRow(id, held)],
      name: shortName(id),
      fee:
        rank === 1 && ties > 0
          ? `${feeLabel(id)} · ${tiesText(ties)}`
          : feeLabel(id),
      net: setupNet(s.net),
      per: PER_YEAR,
      first,
      split: null,
      sites: setupSites(s, false),
      lines: [
        backBeforeFeeText(s.rewards),
        ...(offer
          ? [
              `${welcomeOfferText(offerTerms(offer, currencyName(c, offer.currency)))}${minimum && minimum.reachable ? ` ${minimumSpendText(offer.spend, offer.months, minimum, true)}` : ''}`,
            ]
          : []),
        ...(picks ? [picks] : []),
        ...s.credits
          .filter((x) => !x.held)
          .map((x) => ifCreditsUsedText(x, s.netIfCreditsUsed)),
        ...(offer
          ? [`${offerAsOfText(offer)}${offer.note ? ` ${offer.note}` : ''}`]
          : []),
      ],
      warnings: [
        ...(offer && minimum && !minimum.reachable
          ? [minimumSpendText(offer.spend, offer.months, minimum, true)]
          : []),
        ...(offer?.ineligible ? [offer.ineligible] : []),
      ],
      eligibility: offer?.eligibilityNote ?? null,
      ask: saved ? askOf(offer?.monthAsk ?? null) : null,
    }
  }

  const pairRow = (p: PairSimulation, rank: number): SetupRow => {
    const parts = pairParts(c, p)
    return {
      rank,
      key: p.cards.map((x) => x.cardId).join('+'),
      cards: p.cards.map((x) => cardRow(x.cardId, held)),
      name: p.cards.map((x) => shortName(x.cardId)).join(' + '),
      fee: feesText(p.annualFees),
      net: setupNet(p.net),
      per: PER_YEAR,
      first: null,
      split:
        rank === 1 && parts.length === 2
          ? pairSplitText(parts, shortName)
          : null,
      sites: setupSites(p, true),
      lines: [
        backBeforeFeesText(p.rewards),
        ...(rank === 1 ? [] : [pairSplitText(splitParts(c, p), shortName)]),
        ...(p.otherCredits > 0
          ? [
              pairCreditsUsedText(
                p.credits
                  .filter((x) => !x.held)
                  .map((x) => shortName(x.cardId)),
                p.otherCredits,
                p.netIfCreditsUsed,
                p.credits.some((x) => !x.held && x.nights > 0),
              ),
            ]
          : []),
        ...(p.alternatives.length > 0
          ? [sameResultText(p.alternatives.map(shortName))]
          : []),
      ],
      warnings: [],
      eligibility: null,
      ask: null,
    }
  }

  const singles = result.singles
    .slice(0, SETUPS_SHOWN)
    .flatMap((s, i) => singleRow(s, i + 1) ?? [])
  const notes = groupedNotes([
    ...result.singles.slice(0, 3).flatMap((s) => s.notes),
    ...result.pairs.slice(0, 3).flatMap((s) => s.notes),
  ])
  const placedMembers = placedAmong(
    result.membersOnly,
    result.singles,
    singles.length,
    byNet,
  )
  return {
    ...base,
    singles,
    pairsNote:
      !pairBetter && single
        ? noPairBeatsText(shortName(single.cards[0]?.cardId ?? ''))
        : null,
    pairs: pairBetter
      ? result.pairs.slice(0, SETUPS_SHOWN).map((p, i) => pairRow(p, i + 1))
      : [],
    members: ifMemberLines(
      c,
      placedMembers.map((s) => ({
        membership: s.membership,
        text: `${shortName(s.cards[0]?.cardId ?? '')} ${earnsYearlyText(s.net)}`,
      })),
    ),
    memberRows: placedMembers.map((s) => ({
      membership: membershipName(c, s.membership),
      card: cardRow(s.cards[0]?.cardId ?? '', held),
      net: setupNet(s.net),
      per: PER_YEAR,
    })),
    how: [...HOW_SETUPS, ...notes],
    callout: null,
  }
}

// ---------------------------------------------------------------------------
// Cards: every card earnrate knows, and whether each bonus comes again.

export type CardIndex = {
  title: string
  searchPrompt: string
  lead: string
  art: string
  none: string
  rules: { title: string; text: string }
  groups: { id: string; title: string; index: string; cards: CardRow[] }[]
}

// Every card by issuer, with the names Add cards uses, business cards in
// their own issuer groups after. A search of two letters or more finds and
// orders cards as Add cards' does (the common cards first); a single
// letter narrows the list the way the site's /cards/ box does.
export function cardIndex(request: {
  wallet?: unknown
  query?: string
  today?: string
}): CardIndex {
  const c = loaded()
  const wallet = walletOf(request.wallet)
  const held = heldIds(wallet)
  const { shortName, issuerName } = names()
  const query = request.query?.trim() ?? ''
  const screen = {
    title: 'All cards',
    searchPrompt: CARDS_INDEX.filterLabel,
    lead: `${cardsIndexLead(c.cards.length)}.`,
    art: CARDS_INDEX.art,
    none: CARDS_INDEX.none,
    rules: { title: BONUS_RULES_SHORT, text: BONUS_RULES_TITLE },
  }
  if (query.length >= 2) {
    const found = cards({
      wallet: request.wallet,
      query,
      ...(request.today === undefined ? {} : { today: request.today }),
    })
    return {
      ...screen,
      groups: found.groups.map((g) => ({ ...g, title: '', index: '' })),
    }
  }
  type Ranked = { row: CardRow; closeness: number }
  const byIssuer = new Map<string, Ranked[]>()
  for (const card of c.cards) {
    if (!cardMatchesTyped(c, card, shortName, query)) continue
    const row = cardRow(card.id, held)
    const { spoken, abbreviated } = cardNames(card, shortName)
    const closeness =
      query === ''
        ? 0
        : typedCloseness([...spoken, ...abbreviated, row.shortName], query)
    const key = `${card.business ? 'business:' : ''}${card.issuer}`
    byIssuer.set(key, [...(byIssuer.get(key) ?? []), { row, closeness }])
  }
  const closest = (list: Ranked[]) => Math.min(...list.map((r) => r.closeness))
  const groups = [...byIssuer]
    .map(([id, list]) => ({
      id,
      business: id.startsWith('business:'),
      issuer: issuerName(id.replace(/^business:/, '')),
      list,
    }))
    .sort(
      (a, b) =>
        Number(a.business) - Number(b.business) ||
        closest(a.list) - closest(b.list) ||
        a.issuer.localeCompare(b.issuer),
    )
    .map((g) => ({
      id: g.id,
      title: g.business ? `${g.issuer} business` : g.issuer,
      index: g.business ? 'Biz' : g.issuer.slice(0, 1).toUpperCase(),
      cards: g.list
        .sort(
          (a, b) =>
            a.closeness - b.closeness ||
            a.row.shortName.localeCompare(b.row.shortName),
        )
        .map((r) => r.row),
    }))
  // One index letter per letter, on its first issuer; business cards share
  // one entry at the end.
  const seen = new Set<string>()
  for (const g of groups) {
    if (seen.has(g.index)) g.index = ''
    else seen.add(g.index)
  }
  return { ...screen, groups }
}

export type BonusRulesScreen = {
  title: string
  lead: string[]
  had: { link: string; rest: string }
  column: string
  searchPrompt: string
  none: string
  groups: {
    id: string
    title: string
    rows: {
      card: CardRow
      label: string
      detail: string
      quote: string | null
      yours: string | null // for a card held or had: when it can come again
      ask: Ask
    }[]
  }[]
}

// /bonus-rules: each card's rule for earning its welcome bonus again, quoted.
// For a card the person holds or has had, what the rule means for them.
export function bonusRulesScreen(request: {
  wallet?: unknown
  query?: string
  today?: string
}): BonusRulesScreen {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  const held = heldIds(wallet)
  const { shortName, issuerName } = names()
  const query = request.query ?? ''
  const rules = bonusRules(c, issuerName, shortName)
  return {
    title: BONUS_RULES_SHORT,
    lead: [
      bonusRulesLead(rules.offered, rules.stated, rules.once),
      BONUS_RULES_UNPUBLISHED,
    ],
    had: BONUS_RULES_HAD,
    column: BONUS_RULES_COLUMN,
    searchPrompt: 'Find a card or bank',
    none: CARDS_INDEX.none,
    groups: rules.groups.flatMap(({ issuer, rules: list }) => {
      const rows = list
        .filter((r) => cardMatchesTyped(c, r.card, shortName, query))
        .map((r) => {
          const yours = wallet
            ? bonusEligibility(c, wallet, r.card.id, today)
            : null
          return {
            card: cardRow(r.card.id, held),
            label: r.label,
            detail: r.detail,
            quote: r.quote,
            yours: yours?.text ?? null,
            ask: askOf(yours?.ask ?? null),
          }
        })
      return rows.length === 0
        ? []
        : [{ id: issuer, title: issuerName(issuer), rows }]
    }),
  }
}

// ---------------------------------------------------------------------------
// Outside the app's screens: widgets, Siri and Shortcuts, Spotlight and
// reminders. Each is worked out here, in the app, and handed over as words
// and dates; the widget only reads what the app last wrote.

export type WidgetRow = {
  label: string // "Groceries"
  query: string | null // the answer a tap opens; null for Abroad
  name: string // "Amex Gold"
  rate: string // "4%"
  line: string // "Groceries · Amex Gold 4%", for one line on the Lock Screen
  // The same with the name the cheat sheet widgets use (narrowName):
  // "Sapphire Preferred" for Chase Sapphire Preferred.
  short: string
  shortLine: string
  // The travel site the rate needs, for "5% · Chase Travel"; null when none.
  via: string | null
  // The site without its issuer's name ("Travel"), for where the card's
  // name and the whole site don't fit on one line; null when no shorter.
  viaShort: string | null
  art: CardArt | null
}

export type WidgetSheet = {
  from: string // YYYY-MM-DD: shown from this day…
  until: string // …through this one, the quarter's last day
  title: string
  quarter: string // "Q4 2026"
  scope: string // whose cards: "Your cards" or "Every card"
  rows: WidgetRow[]
}

// A card's name in the cheat sheet widgets, one rule for every row: the
// short name without its issuer ("Sapphire Preferred", "Double Cash",
// "Venture X"), unless that leaves one word besides a rate ("Amex Gold",
// "SoFi Unlimited 2%") or a lowercase one ("Discover it Cash Back").
function narrowName(c: Catalog, cardId: string): string {
  const card = cardOf(cardId)
  const name = card.short_name ?? names().shortName(cardId)
  const rest = withoutIssuer(c, cardId, name)
  if (rest === null) return name
  const first = rest.split(' ')[0] ?? ''
  return withoutRate(rest).includes(' ') && first !== first.toLowerCase()
    ? rest
    : name
}

const withoutRate = (name: string) => name.replace(/ [\d.]+%$/, '')

// A widget's card name and its rate, said once when the name ends with it:
// "SoFi Unlimited 2%", not "SoFi Unlimited 2% 2%".
const withRate = (name: string, said: string) =>
  said === '' || name.endsWith(` ${said}`) ? name : `${name} ${said}`

// `name` after the card's issuer's name or a word people search it by
// ("Chase Travel" is "Travel" for a Chase card); null when it doesn't
// start with one.
function withoutIssuer(
  c: Catalog,
  cardId: string,
  name: string,
): string | null {
  const issuer = c.issuers.find((i) => i.id === cardOf(cardId).issuer)
  return issuer === undefined ? null : afterIssuer(issuer, name)
}

function afterIssuer(issuer: Catalog['issuers'][number], name: string) {
  const lower = name.toLowerCase()
  for (const word of [issuer.name, ...issuer.search])
    if (word !== '' && lower.startsWith(`${word.toLowerCase()} `))
      return name.slice(word.length + 1)
  return null
}

// A travel site without the name of the bank whose site it is, the card's
// own or another's ("Capital One Travel" is "Travel" for a Discover card
// too); null when no bank's name starts it.
function withoutBank(c: Catalog, cardId: string, site: string): string | null {
  return (
    withoutIssuer(c, cardId, site) ??
    c.issuers.reduce<string | null>(
      (found, i) => found ?? afterIssuer(i, site),
      null,
    )
  )
}

// A travel site's short name beside `shown`, the card's name on a widget,
// without a word that name ends with: "Venture X Business · Travel", not
// "· Business Travel".
function siteBeside(shown: string, site: string | null): string | null {
  if (site === null) return null
  const last = shown.split(' ').at(-1)?.toLowerCase()
  const [first = '', ...rest] = site.split(' ')
  return rest.length > 0 && first.toLowerCase() === last ? rest.join(' ') : site
}

// What the widgets say with no cards saved, in full and for the Lock Screen.
export type WidgetEmpty = { text: string; short: string }
const WIDGET_EMPTY: WidgetEmpty = {
  text: 'Add your cards in earnrate to see your cheat sheet here.',
  short: 'Add your cards in earnrate',
}

// The cheat sheet for this quarter and, ready for when it turns over, the
// next one, from the saved cards. With none saved there's no sheet, so the
// widgets don't pass every card off as the person's own; `purchases` still
// names the rows a Lock Screen widget can be set to.
export function widgets(request: { wallet?: unknown; today?: string }): {
  sheets: WidgetSheet[]
  empty: WidgetEmpty | null
  purchases: string[]
} {
  const c = loaded()
  const today = request.today ?? localToday()
  const raw = walletOf(request.wallet)
  if (raw === null || raw.cards.length === 0)
    return {
      sheets: [],
      empty: WIDGET_EMPTY,
      purchases: catalogCheatSheet(c, today, {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
      }).rows.map((r) => r.label),
    }
  const wallet = walletProblems(raw, c).length === 0 ? raw : null
  const { shortName } = names()
  const sheetFor = (from: string): WidgetSheet => {
    const sheet = wallet
      ? cheatSheet(c, wallet, from)
      : catalogCheatSheet(c, from, {
          filters: ALL_PERSONAL_CARDS,
          memberships: effectiveMemberships(c, raw.memberships, [
            ...heldIds(raw),
          ]),
          valuations: raw.valuations,
        })
    return {
      from,
      until: currentPeriodEnd('quarter', from, null) ?? from,
      title: 'Cheat sheet',
      quarter: sheet.quarter,
      scope: wallet ? ANSWER_LABELS.yours : ANSWER_LABELS.every,
      rows: sheet.rows.map((row, i) => {
        const item = EVERYDAY_PURCHASES[i]
        const name =
          row.cardId === null ? 'None of your cards' : shortName(row.cardId)
        const short = row.cardId === null ? name : narrowName(c, row.cardId)
        const [rate, said] =
          row.effectiveReturnPct === null
            ? ['', '']
            : [
                rowFigure(row.effectiveReturnPct, row.brandOnly),
                rowFigure(row.effectiveReturnPct, row.brandOnly, true),
              ]
        return {
          label: row.label,
          query: item ? rowQuery(item) : null,
          name,
          rate,
          line: `${row.label} · ${withRate(name, said)}`,
          short,
          shortLine: `${row.label} · ${withRate(short, said)}`,
          via: row.via ?? null,
          viaShort:
            row.via === undefined || row.cardId === null
              ? null
              : siteBeside(short, withoutBank(c, row.cardId, row.via)),
          art: row.cardId === null ? null : artOf(row.cardId),
        }
      }),
    }
  }
  const now = sheetFor(today)
  return {
    sheets: [now, sheetFor(addDays(now.until, 1))],
    empty: null,
    purchases: now.rows.map((r) => r.label),
  }
}

export type Brief = {
  query: string // what was asked, to open its answer in the app
  title: string // the store or kind of place
  subtitle: string | null
  label: string | null // "Use", "Best card"
  name: string | null
  detail: string | null // "4% back"
  reason: string | null
  site: string | null // the travel site the rate needs
  art: CardArt | null
  // Why a better card isn't the pick: a store that takes only some networks.
  accepts: string | null
  note: string | null // whose cards, or what's missing
  spoken: string // the answer in a sentence or two, for Siri to say
}

// A credit's lead as Siri says it: the rule, the card and the rate, without
// each card's share of a pooled balance or the credit's fine print (Uber
// Cash's terms), which the snippet and the answer still show.
function toSay(c: Catalog, lead: string): string {
  const fine = new Set(
    (c.perks?.checkout ?? []).flatMap(
      (e) =>
        c.cards
          .find((x) => x.id === e.card)
          ?.credits.find((x) => x.id === e.credit)
          ?.note?.split(/(?<=[.!?])\s+/) ?? [],
    ),
  )
  return lead
    .replace(/ \([^()]* from [^()]*\)/g, '')
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !fine.has(sentence))
    .join(' ')
}

// One store's answer, short enough for Siri to say and a snippet to show:
// the pick, its rate and the rule behind it.
export function brief(request: {
  query: string
  wallet?: unknown
  today?: string
}): Brief {
  const c = loaded()
  const a = answer({ ...request, all: false })
  const m = resolvePlace(c, splitPurchaseText(c, request.query).merchant, null)
  const assumed = assumedBooking(c, m)
  const place =
    m.source === 'category'
      ? `for ${categoryTitleMid(c, m)}`
      : `at ${assumed === null ? a.title : m.resolvedName}`
  const assumes =
    assumed === null ? [] : bookedThroughAssumptions(c, assumed.booking)
  const pick = a.pick
  const spoken = (): string => {
    if (pick === null)
      return [a.verdict ?? NONE_OF_YOURS, ...a.callouts.slice(0, 1)].join(' ')
    if (m.source === 'none')
      return `earnrate doesn't know “${m.input}” yet, so these are everyday rates. ${pick.name} earns the most on those, ${pick.detail}.`
    if (a.lead !== null) return [toSay(c, a.lead), ...a.accepts].join(' ')
    // A rate through a travel site is said with the site, then the card
    // for booking direct: "At the hotel, Chase Sapphire Preferred, 2%."
    const direct = pick.site
      ? pick.siteLines
          .filter((l) => l.startsWith('Booked direct'))
          .map((l) =>
            l
              .replace(/^Booked direct or at the hotel: /, 'At the hotel, ')
              .replace(/^Booked direct: /, 'Booked direct, '),
          )
      : []
    const earns = [
      pick.site
        ? `It earns ${pick.detail}, ${pick.site.charAt(0).toLowerCase()}${pick.site.slice(1)}`
        : a.taxFee === null
          ? `It earns ${pick.detail}, ${pick.reason}.`
          : `It ${lowerFirst(pick.detail)}, earning ${pick.reason}.`,
      ...assumes,
      ...direct,
      ...(pick.ends === null ? [] : [`${pick.ends}.`]),
      ...(a.taxFee === null ? [] : [a.taxFee]),
      ...a.perks,
      ...a.accepts,
    ].join(' ')
    if (a.scope === 'every')
      return `The best card ${place} is ${pick.name}. ${earns}`
    return pick.label === USE_CARD
      ? `Use ${pick.name} ${place}. ${earns}`
      : `Use ${pick.name} ${place} ${FOR_WELCOME_BONUS}. ${earns}`
  }
  return {
    query: request.query.trim(),
    title: a.title,
    subtitle:
      a.taxFee === null
        ? a.subtitle
        : [a.amount, a.taxFee].filter((x) => x !== null).join(' · '),
    label: pick?.label ?? null,
    name: pick?.name ?? null,
    detail: pick?.detail ?? null,
    reason: pick?.reason ?? null,
    site: pick?.site ?? null,
    art: pick?.art ?? null,
    accepts:
      pick === null || a.acceptsWhy.length === 0
        ? null
        : a.acceptsWhy.join(' '),
    note:
      m.source === 'none'
        ? unknownStoreTapText(m.input)
        : a.scope === 'every'
          ? a.canChooseScope
            ? EVERY_CARD_TOO
            : EVERY_CARD_NOTE
          : null,
    spoken: spoken(),
  }
}

export type Place = {
  text: string // what a search for it says: "Whole Foods Market", "Groceries"
  kind: 'store' | 'place'
  detail: string | null // "Counts as a supermarket"
  keywords: string[]
}

// Every store and kind of place earnrate knows, the everyday ones first,
// for Spotlight and Siri.
export function places(): { places: Place[] } {
  const c = loaded()
  const seen = new Set<string>()
  const out: Place[] = []
  const add = (p: Place) => {
    const key = p.text.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    out.push(p)
  }
  // Spotlight shows the detail under the name: "Counts as a warehouse
  // club", or what a kind of purchase ranks.
  const storeDetail = (id: string) => {
    const m = resolveMerchantById(c, id, null)
    return m === null ? null : capitalize(`counts ${countsAs(c, m)}`)
  }
  for (const item of EVERYDAY_PURCHASES)
    if (!('category' in item && item.category === 'other'))
      add({
        text: quickPickText(item),
        kind: 'merchant' in item ? 'store' : 'place',
        detail:
          'merchant' in item
            ? storeDetail(item.merchant)
            : categoryScope(c, item.category),
        keywords: [],
      })
  for (const cat of c.categories)
    if (cat.id !== 'other')
      add({
        text: cat.name,
        kind: 'place',
        detail: categoryScope(c, cat.id),
        keywords: cat.aliases,
      })
  for (const merchant of [...c.merchants.overrides, ...c.merchants.seed])
    add({
      text: merchant.name,
      kind: 'store',
      detail: storeDetail(merchant.id),
      keywords: merchant.aliases,
    })
  return { places: out }
}

// ---------------------------------------------------------------------------
// Card for here: the places Apple Maps finds near the phone, each matched to
// a store earnrate knows by its name, else to a category by Apple's kind of
// place (data/apple-poi.yaml). The location goes only to Apple Maps; the
// engine sees names, kinds and distances.

// Apple's kind of place → category id. Kept out of the catalog, so the card
// data the app downloads never carries it: scripts/build-ios-engine.ts puts
// the file in front of the bundle as this global, and tests pass it with
// useApplePoi.
declare const EARNRATE_APPLE_POI: Record<string, string> | undefined
let applePoi: Record<string, string> =
  typeof EARNRATE_APPLE_POI === 'undefined' ? {} : EARNRATE_APPLE_POI

export function useApplePoi(map: Record<string, string>): void {
  applePoi = map
}

// Words in a place's name → category id, or null for words that name no
// kind (data/place-words.yaml), for guessing a store earnrate doesn't know.
// Bundled like EARNRATE_APPLE_POI; tests pass it with usePlaceWords.
declare const EARNRATE_PLACE_WORDS: Record<string, string | null> | undefined
type PlaceWord = { words: string[]; category: string | null }
let placeWords: PlaceWord[] = placeWordsOf(
  typeof EARNRATE_PLACE_WORDS === 'undefined' ? {} : EARNRATE_PLACE_WORDS,
)

function placeWordsOf(map: Record<string, string | null>): PlaceWord[] {
  return Object.entries(map).map(([words, category]) => ({
    words: words.split(' '),
    category,
  }))
}

export function usePlaceWords(map: Record<string, string | null>): void {
  placeWords = placeWordsOf(map)
  shoppingRows = null
}

// "Joe’s Bar & Grill" → joes, bar, and, grill: the form the word list is
// written in.
const nameWords = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w !== '')

// The kind a name's words suggest, or null. Words inside a longer key found
// in the name don't count; a key that names no kind stops the guess, and so
// do words pointing at different kinds, unless one is the others' parent.
function guessedKind(c: Catalog, name: string, keys: Set<string>) {
  const words = nameWords(name)
  const found: { from: number; to: number; category: string | null }[] = []
  for (const entry of placeWords) {
    const n = entry.words.length
    for (let i = 0; i + n <= words.length; i += 1)
      if (entry.words.every((w, j) => words[i + j] === w))
        found.push({ from: i, to: i + n, category: entry.category })
  }
  const kept = found.filter(
    (f) =>
      !found.some(
        (g) =>
          g.to - g.from > f.to - f.from && g.from <= f.from && f.to <= g.to,
      ),
  )
  if (kept.length === 0) return null
  const ids = new Set<string>()
  for (const f of kept) {
    if (f.category === null) return null
    ids.add(f.category)
  }
  const parent = [...ids].find((id) => [...ids].every((x) => within(x, id)))
  return parent !== undefined &&
    keys.has(parent) &&
    c.categories.some((cat) => cat.id === parent)
    ? parent
    : null
}

export type Here = {
  button: string
  title: string
  finding: string
  empty: { title: string; text: string }
  denied: { title: string; text: string; button: string }
  failed: { title: string; text: string; button: string }
  footer: string
  // Apple Maps' kinds of place to ask for, one search each: the dining kinds
  // apart, so a block of restaurants can't use up the other search's
  // results; then every other kind a category names, and stores of any kind.
  searches: string[][]
}

// Apple Maps files convenience stores as food markets, which earnrate reads
// as supermarkets, so on the phone a Convenience store chip sits beside
// Supermarket to put it right.
const QUICK_AFTER: [string, string] = [
  'grocery.supermarket',
  'convenience_store',
]

function placeKinds(c: Catalog): { quick: PlaceKind[]; more: PlaceKind[] } {
  const kinds = sitePlaceKinds(c)
  const [after, key] = QUICK_AFTER
  const moved = kinds.more.find((k) => k.key === key)
  const at = kinds.quick.findIndex((k) => k.key === after)
  if (moved === undefined || at === -1) return kinds
  return {
    quick: [
      ...kinds.quick.slice(0, at + 1),
      { ...moved, label: categorySingular(c, key) ?? moved.label },
      ...kinds.quick.slice(at + 1),
    ],
    more: kinds.more.filter((k) => k !== moved),
  }
}

const APPLE_STORE = 'MKPOICategoryStore'
const APPLE_FOOD_MARKET = 'MKPOICategoryFoodMarket'
const APPLE_MARINA = 'MKPOICategoryMarina'
const DINING = 'dining'

const within = (id: string, parent: string) =>
  id === parent || id.startsWith(`${parent}.`)

function here(): Here {
  const kinds = Object.entries(applePoi)
  const dining = kinds.filter(([, id]) => within(id, DINING)).map(([k]) => k)
  const rest = kinds.filter(([, id]) => !within(id, DINING)).map(([k]) => k)
  return {
    button: 'Card for here',
    title: 'Near you',
    finding: 'Finding places near you',
    empty: {
      title: 'Nothing nearby',
      text: 'Apple Maps found no stores close by. Search for the store instead.',
    },
    denied: {
      title: 'Location is off',
      text: 'Location for earnrate is off in the Settings app. Turn it on to see places near you, or search for the store.',
      button: 'Open Settings',
    },
    failed: {
      title: "Couldn't find where you are",
      text: 'Try again, or search for the store.',
      button: 'Try again',
    },
    footer:
      'Your location goes only to Apple Maps, to find these places. earnrate never gets it.',
    searches: [[...rest, APPLE_STORE], dining].filter((s) => s.length > 0),
  }
}

export type NearbyPlace = {
  name: string
  category: string | null // Apple's MKPointOfInterestCategory raw value
  meters: number
  // The kind of place the person said this one is (a kind's key), which
  // the app keeps on the phone and matches to the place itself.
  picked?: string | null
}

// Where a place's kind came from: Apple Maps' kind of place, the person's
// own pick, or a guess from its name (data/place-words.yaml).
export type KindFrom = NonNullable<PhonePurchaseRequest['kindFrom']>

export type NearbyRow = {
  id: string
  // The store's own name for a store earnrate knows ("Costco", however many
  // of its places are near), else the place's name as Apple Maps gives it.
  title: string
  // Only for a place earnrate doesn't know by name: the kind of place it's
  // taken for ("Supermarket", "You said this is a toy and hobby store",
  // "Guessed from the name: a drugstore"), or "Pick what kind of place".
  subtitle: string | null
  distance: string // "150 ft", to the nearest of its places
  // What the answer opens with: the query (read whole, never for an
  // amount) and, for a place known only by its kind, that kind picked.
  query: string
  kind: string | null
  kindFrom: KindFrom | null // what the answer is told, with the kind
  // Which of the places passed it is (a store's nearest), so the app can
  // watch that one for store nudges.
  place: number
  // That place's Apple Maps name is its store's own (exactPlace), which a
  // watched place keeps for the Lock Screen.
  exact: boolean
  // The best of the saved cards here, at a glance.
  card: { name: string; rate: string; art: CardArt } | null
  // In its place when none of the saved cards can be used here: why.
  note: string | null
}

const NEARBY_MAX = 20
// So one kind of place can't fill the list (a block of restaurants, a gym
// building of personal trainers): places known only by their kind count
// toward these, stores known by name don't.
const NEARBY_PER_CATEGORY = 3
const NEARBY_DINING_MAX = 6
const PICK_KIND = 'Pick what kind of place'

// A kind of place as a noun in a sentence: "a toy and hobby store", "a
// coffee shop", "a home improvement store", "fast food".
function kindNoun(c: Catalog, key: string): string {
  const { quick, more } = placeKinds(c)
  const kind = [...quick, ...more].find((k) => k.key === key)
  const id = kind?.category ?? kindCategoryOf(key)
  const one =
    kind !== undefined && kind.key !== kind.category
      ? kind.label
      : categorySingular(c, id)
  if (one !== null && !one.includes(' at '))
    return withArticle(midSentence(one))
  const cat = c.categories.find((x) => x.id === id)
  const name = midSentence(cat?.name ?? id)
  if (name.endsWith(' stores') && !name.includes(' at '))
    return withArticle(name.slice(0, -1))
  return cat?.aliases.includes(`${name} store`) === true
    ? withArticle(`${name} store`)
    : name
}

const pickedText = (c: Catalog, key: string) =>
  `You said this is ${kindNoun(c, key)}`
const guessText = (c: Catalog, key: string) =>
  `Guessed from the name: ${kindNoun(c, key)}`
const GUESS_LOW = 'Check your statement to confirm.'
const GUESS_RIGHT = 'That’s right'

// The category Apple's kind of place is, if the card data still has it.
function appleCategory(c: Catalog, kind: string | null): string | null {
  const id = kind === null ? undefined : applePoi[kind]
  return id !== undefined && c.categories.some((cat) => cat.id === id)
    ? id
    : null
}

const applePlaceKind = (kind: string | null, mapped: string | null) =>
  mapped ?? (kind === APPLE_MARINA ? 'marina' : null)

// A place by its name first, with the query its answer opens with. A store's
// place of another kind is that store ("Costco Pharmacy" is Costco: how its
// counter rings up isn't known), unless earnrate's merchant data has that
// part of the store apart, as "Costco Gasoline" is Costco gas.
function placeByName(
  c: Catalog,
  name: string,
  mapped: string | null,
  placeKind: string | null,
): { resolved: MerchantResolution; query: string } {
  const byName = resolvePlace(c, name, null, placeKind)
  if (byName.source === 'none' || byName.source === 'category')
    return { resolved: byName, query: name }
  const asStore = { resolved: byName, query: byName.resolvedName }
  const cat = c.categories.find((x) => x.id === mapped)
  if (cat === undefined || within(byName.category, cat.id)) return asStore
  const [word] = cat.aliases
  if (word === undefined) return asStore
  const part = resolvePlace(
    c,
    `${byName.resolvedName} ${word}`,
    null,
    placeKind,
  )
  return part.source !== 'none' && within(part.category, cat.id)
    ? { resolved: part, query: part.resolvedName }
    : asStore
}

// A place Apple Maps found, as earnrate takes it: a store it knows by name,
// a place of a kind a category names, or a store it doesn't know, which
// asks what kind of place it is. Other places (a park, an ATM) are left out.
type MatchedPlace = {
  name: string
  query: string
  kind: string | null
  from: KindFrom | null
  resolved: MerchantResolution
  store: boolean // one of earnrate's stores, known by its name
  apple: string | null // the category Apple's kind of place is
  appleKind: string | null // Apple's kind of place itself
  // Its kind is Apple's food market, which is often a convenience store.
  market: boolean
  index: number // among the places the app passed
  meters: number
}

// Only Card for here guesses from a name: a guess never makes a nudge.
function matchedPlaces(
  c: Catalog,
  places: NearbyPlace[],
  guesses = false,
): MatchedPlace[] {
  const kinds = placeKinds(c)
  const kindKeys = new Set([...kinds.quick, ...kinds.more].map((k) => k.key))
  const out: MatchedPlace[] = []
  const sorted = places
    .map((place, index) => ({ place, index }))
    .filter(
      ({ place }) => place.name.trim() !== '' && Number.isFinite(place.meters),
    )
    .sort((a, b) => a.place.meters - b.place.meters)
  for (const { place, index } of sorted) {
    const name = place.name.trim()
    const mapped = appleCategory(c, place.category)
    const storeKind = place.category === null || place.category === APPLE_STORE
    const picked =
      place.picked !== undefined &&
      place.picked !== null &&
      kindKeys.has(place.picked)
        ? place.picked
        : null
    const placeKind =
      picked === null
        ? applePlaceKind(place.category, mapped)
        : kindCategoryOf(picked)
    const { resolved: byName, query } = placeByName(c, name, mapped, placeKind)
    const known = byName.source !== 'none'
    const apple = mapped !== null && kindKeys.has(mapped) ? mapped : null
    const foodMarket = place.category === APPLE_FOOD_MARKET
    const nameKind =
      !known && picked === null && (storeKind || foodMarket)
        ? guessedKind(c, name, kindKeys)
        : null
    // Apple files some shops as food markets (a wine shop); a name that says
    // otherwise wins, but only as a guess, so the place never nudges. Dining
    // words don't: a pizza or taqueria market is usually still a market.
    const overruled =
      foodMarket &&
      nameKind !== null &&
      nameKind !== apple &&
      !within(kindCategoryOf(nameKind), DINING)
    if (overruled && !guesses) continue
    const guessed =
      guesses && (overruled || (storeKind && apple === null)) ? nameKind : null
    const [kind, from]: [string | null, KindFrom | null] = known
      ? [null, null]
      : picked !== null
        ? [picked, 'picked']
        : apple !== null && !overruled
          ? [apple, 'apple']
          : guessed !== null
            ? [guessed, 'guess']
            : [null, null]
    if (!known && kind === null && !storeKind) continue
    const asKind = withCallerCategory(
      byName,
      kind === null ? mapped : kindCategoryOf(kind),
      c,
    )
    out.push({
      name,
      query,
      kind,
      from,
      resolved: known
        ? byName
        : from === 'guess'
          ? { ...asKind, confidence: 'low' }
          : asKind,
      store: byName.source === 'seed' || byName.source === 'override',
      apple: mapped,
      appleKind: place.category,
      market: foodMarket && from === 'apple',
      index,
      meters: place.meters,
    })
  }
  return out
}

// The rows Card for here lists, nearest first: stores earnrate knows by
// name (one row a store and answer, however many of its places are near),
// places of a kind a category names, and stores it doesn't know, which ask
// what kind of place they are. Other places (a park, an ATM) aren't listed,
// and only a few places of each kind are.
export function nearby(request: {
  places: NearbyPlace[]
  wallet?: unknown
  today?: string
  abroad?: boolean // the phone is outside the U.S.
}): { rows: NearbyRow[] } {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  const usable =
    wallet !== null &&
    wallet.cards.length > 0 &&
    walletProblems(wallet, c).length === 0
  const kinds = placeKinds(c)
  const kindLabels = new Map(
    [...kinds.quick, ...kinds.more].map((k) => [k.key, k.label]),
  )
  const { shortName } = names()
  const seen = new Set<string>()
  const rows: NearbyRow[] = []
  let dining = 0
  const perCategory = new Map<string, number>()
  for (const place of matchedPlaces(c, request.places, true)) {
    if (rows.length === NEARBY_MAX) break
    const { name, query, kind, from, resolved, store } = place
    const key = store
      ? `store|${query.toLowerCase()}`
      : `${name.toLowerCase()}|${query.toLowerCase()}|${kind ?? ''}`
    if (seen.has(key)) continue
    const capped = !store && resolved.source !== 'none'
    const isDining = capped && within(resolved.category, DINING)
    const ofKind = capped ? (perCategory.get(resolved.category) ?? 0) : 0
    if (ofKind === NEARBY_PER_CATEGORY) continue
    if (isDining && dining === NEARBY_DINING_MAX) continue
    seen.add(key)
    if (capped) perCategory.set(resolved.category, ofKind + 1)
    if (isDining) dining += 1
    let card: NearbyRow['card'] = null
    let note: string | null = null
    if (usable && resolved.source !== 'none') {
      const rec = recommend(
        c,
        wallet,
        {
          merchant: store ? query : name,
          amount: null,
          channel: null,
          date: today,
          country: countryOf(request.abroad),
          payment: null,
        },
        resolved,
        // A credit pays only on U.S. purchases.
        { today, credits: request.abroad !== true },
      )
      const pick = rec.decision
      const why = reasonsOf(rec.excluded).join(' ')
      if (pick)
        card = {
          name: shortName(pick.cardId),
          rate: rowFigure(
            pick.effectiveReturnPct,
            rec.ranked.find((r) => r.cardId === pick.cardId)?.brandOnly,
            true,
          ),
          art: artOf(pick.cardId),
        }
      else if (why !== '') note = `${NONE_OF_YOURS} ${why}`
      else if (rec.noneSpendable) note = rec.noneSpendable
    }
    rows.push({
      id: String(rows.length),
      title: store ? query : name,
      subtitle:
        resolved.source === 'none'
          ? PICK_KIND
          : kind === null
            ? null
            : from === 'picked'
              ? pickedText(c, kind)
              : from === 'guess'
                ? guessText(c, kind)
                : place.market
                  ? `Probably ${kindNoun(c, kind)}`
                  : (categorySingular(c, kind) ?? kindLabels.get(kind) ?? null),
      distance: distanceText(place.meters),
      query,
      kind,
      kindFrom: from,
      place: place.index,
      exact: exactPlace(c, place),
      card,
      note,
    })
  }
  return { rows }
}

// ---------------------------------------------------------------------------
// Store nudges: the phone watches stores near it where the usual card isn't
// the best (automatic, `nudgeTargets`) and any the person picks (CLMonitor,
// in the app), and on arriving at one the app shows what `arrival` says, or
// nothing. The places and the watching stay on the phone; the engine sees a
// store's name and kind, never where it is.

export type StoreNudges = {
  title: string
  toggle: string
  footer: string // under the stores picked, with Only stores I pick
  autoFooter: string // …in automatic mode
  privacy: string // the footers in a line, with them a tap away
  modes: { title: string; auto: string; picked: string }
  picked: string // the stores picked, as a heading
  nearNow: string // the stores watched automatically, as a heading
  notYet: string // automatic, before its first look
  nothing: string // automatic, with nothing to watch for these cards
  // How automatic mode looks: within this many meters, at most once in
  // this many seconds, and again only once the phone is this far from the
  // last look. A stop (iOS's visits) looks at once, and nudges for a store
  // within `visit` meters of it.
  auto: { radius: number; every: number; moved: number; visit: number }
  // The card on My wallet that offers nudges once.
  needsCards: string
  none: string // no stores picked yet
  add: string
  watch: string // the button on a place's answer
  watching: string // …once it's watched
  stop: string
  remove: string
  muted: string
  unmute: string
  mute: string // the notification's action
  used: string // …and its other, beside Mute here
  full: string
  max: number
  denied: {
    location: string
    whileUsing: string
    // Location not asked yet, or reset in the Settings app: asked only on a tap.
    unasked: string
    ask: string
    notifications: string
    // Nudges on but blocked: said in place of what they'd watch.
    notificationsOff: string
    bothOff: string
    open: string
  }
  explainer: {
    title: string
    lead: string
    quiet: string
    quietMore: string
    privacy: string
    pickedPrivacy: string // …when the saved choice is Only stores I pick
    always: string
    on: string
    later: string
  }
  near: {
    title: string
    finding: string
    everyday: string
    other: string
    empty: { title: string; text: string }
    denied: { title: string; text: string; button: string }
    failed: { title: string; text: string; button: string }
    footer: string
    added: string
  }
  // Apple Maps' kinds of place to ask for when adding stores near you, one
  // search each, and how far around, in meters.
  searches: string[][]
  radius: number
}

// iOS watches at most 20 places for an app; one is kept spare.
const NUDGE_MAX = 19
const NUDGE_SEARCH_RADIUS = 1600
const NUDGE_AUTO_RADIUS = 1000
const NUDGE_AUTO_EVERY = 2 * 60
const NUDGE_AUTO_MOVED = 500
// A visit's spot is rough; farther than this, a neighbor's store could be
// taken for the one you're in.
const NUDGE_VISIT_NEAR = 150
// At most one nudge a place every four hours, so a flicker at the door or
// a walk to the car and back doesn't nudge twice.
const NUDGE_AGAIN_MS = 4 * 60 * 60 * 1000
// One nudge a stop: places this close share a building or a lot (two
// circles that can hold the phone at once are at most 200 m apart, and a
// visit nudges up to 150 m from its spot), so after one nudges, the others
// stay quiet for an hour, whatever they'd say.
const NUDGE_STOP_METERS = 250
const NUDGE_STOP_MS = 60 * 60 * 1000
const NUDGES_A_DAY = 3
// After the same nudge twice at a place, it's taken as known there until
// the nudge changes (a new quarter, a new card, a cap used up).
const NUDGE_REPEATS = 2
const NUDGE_LOG_KEPT_MS = 180 * 24 * 60 * 60 * 1000
const NUDGE_EVERYDAY = ['grocery', 'gas', 'warehouse_club', 'drugstore']
const everydayKind = (category: string) =>
  NUDGE_EVERYDAY.some((id) => within(category, id))

function storeNudges(): StoreNudges {
  const near = here()
  const everyday = Object.entries(applePoi)
    .filter(([, id]) => everydayKind(id))
    .map(([k]) => k)
  return {
    title: 'Store alerts',
    toggle: 'Store alerts',
    footer:
      'Your iPhone watches the stores you pick, with no searches in the background. Your location goes to Apple Maps only when you look up stores near you.',
    autoFooter:
      "When you've moved or stopped somewhere, your location goes to Apple Maps to find the stores within about a kilometer.",
    privacy: 'earnrate never gets your location',
    modes: {
      title: 'Stores',
      auto: 'Automatic',
      picked: 'Only stores I pick',
    },
    picked: 'Stores you picked',
    nearNow: 'Near you now',
    notYet: 'Stores near you show here once you’ve moved.',
    nothing:
      'Nothing to watch for these cards: your usual card is already the best at the stores earnrate watches.',
    auto: {
      radius: NUDGE_AUTO_RADIUS,
      every: NUDGE_AUTO_EVERY,
      moved: NUDGE_AUTO_MOVED,
      visit: NUDGE_VISIT_NEAR,
    },
    needsCards: 'Add your cards to use store alerts.',
    none: 'No stores yet. Add stores near you or tap Alert me here on a store answer.',
    add: 'Add stores near me',
    watch: 'Alert me here',
    watching: 'Alerts on here',
    stop: 'Stop alerts here',
    remove: 'Remove',
    muted: 'Muted',
    unmute: 'Unmute',
    mute: 'Mute here',
    used: 'I used it',
    full: `You can pick up to ${String(NUDGE_MAX)} stores. Remove one to add another.`,
    max: NUDGE_MAX,
    denied: {
      location: 'Not watching: location for earnrate is off.',
      whileUsing:
        'Not watching: location for earnrate is set to While Using, not Always.',
      unasked: 'Store alerts need location set to Always.',
      ask: 'Turn on location',
      notifications: 'Notifications for earnrate are off in the Settings app.',
      notificationsOff: 'Not watching: notifications for earnrate are off.',
      bothOff: 'Not watching: location and notifications for earnrate are off.',
      open: 'Open Settings',
    },
    explainer: {
      title: 'Store alerts',
      lead: 'Which card to use, as you walk into a store where another card earns more.',
      quiet: `Only when another card earns ${String(NUDGE_GAIN)}% more, a credit is left or a card has primary rental car coverage. At most ${String(NUDGES_A_DAY)} times a day.`,
      quietMore: `The same alert comes at most twice at a store, and each credit once until it renews.`,
      privacy:
        'Apple Maps finds the stores near you. earnrate never gets your location.',
      pickedPrivacy:
        'You pick the stores, with no searches in the background. earnrate never gets your location.',
      always: 'Needs location set to Always, and notifications.',
      on: 'Turn on store alerts',
      later: 'Not now',
    },
    near: {
      title: 'Stores near you',
      finding: 'Finding stores near you',
      everyday: 'Everyday',
      other: 'Other stores',
      empty: {
        title: 'No stores nearby',
        text: 'Apple Maps found no stores earnrate knows close by. Try again near the store.',
      },
      denied: near.denied,
      failed: near.failed,
      footer:
        'Your location goes only to Apple Maps, to find these stores. earnrate never gets it.',
      added: 'Added',
    },
    searches: [everyday, [APPLE_STORE]].filter((s) => s.length > 0),
    radius: NUDGE_SEARCH_RADIUS,
  }
}

export type NudgeStoreRow = {
  id: string
  title: string
  subtitle: string | null // the kind of store: "Gas station"
  distance: string
  query: string
  kind: string | null
  exact: boolean // Apple Maps' name for it is its store's own (exactPlace)
  place: number // which of the places passed it is
}

// A few of each store's places, so the one you go to is there, and a few
// places known only by their kind (a corner market), which can crowd out
// the stores people mean.
const NUDGE_STORE_PLACES = 3
const NUDGE_KIND_PLACES = 8
const NUDGE_STORES_MAX = 30

// Whether Apple Maps' own name for a place is its store's name, not a part
// of it the query stands for ("Whole Foods Market Pharmacy"), where the
// store's rate may not hold.
const exactPlace = (c: Catalog, place: MatchedPlace) =>
  place.store &&
  place.kind === null &&
  place.resolved.merchantId !== null &&
  namedExactly(c, place.name, place.resolved.merchantId)

// A store you walk into: not an airline's office or a store bought only
// online.
const walkIn = (c: Catalog, m: MerchantResolution) =>
  !within(m.category, 'travel.flights') && onlineAssumption(c, m, null) === null

// The stores to offer when adding stores near you, nearest first: the
// everyday kinds (groceries, gas, warehouse clubs, drugstores), stores
// earnrate knows by name before places known only by their kind, then
// other stores earnrate knows by name. Each place is its own row, since
// each is watched on its own.
export function nudgeStores(request: { places: NearbyPlace[] }): {
  everyday: NudgeStoreRow[]
  other: NudgeStoreRow[]
} {
  const c = loaded()
  const named: NudgeStoreRow[] = []
  const byKind: NudgeStoreRow[] = []
  const other: NudgeStoreRow[] = []
  const perStore = new Map<string, number>()
  for (const place of matchedPlaces(c, request.places)) {
    const { name, query, kind, resolved, store } = place
    if (resolved.source === 'none' || !walkIn(c, resolved)) continue
    const isEveryday = everydayKind(resolved.category)
    if (!isEveryday && !store) continue
    const list = !isEveryday ? other : store ? named : byKind
    if (list === byKind && byKind.length === NUDGE_KIND_PLACES) continue
    if (named.length + other.length === NUDGE_STORES_MAX) continue
    const key = `${query.toLowerCase()}|${kind ?? ''}`
    const count = perStore.get(key) ?? 0
    if (count === NUDGE_STORE_PLACES) continue
    perStore.set(key, count + 1)
    list.push({
      id: String(place.index),
      title: store ? query : name,
      subtitle: categorySingular(c, resolved.category),
      distance: distanceText(place.meters),
      query,
      kind,
      exact: exactPlace(c, place),
      place: place.index,
    })
  }
  return { everyday: [...named, ...byKind], other }
}

// `card` is the card it says to use, by its short name; none when none of
// the cards work there. `credit`: it leads with a saved card's credit that
// pays there.
export type Arrival = {
  title: string
  body: string
  card?: string
  credit?: ArrivalCredit
  // The store it's about, when earnrate knows it by name, and the card it
  // says to pay with, by earnrate's ids: never a rental counter's coverage
  // card. Missing from nudges worked out before 1.8. A place tagged with a
  // kind still has one when its name is a known store's: check the kind
  // and `exact` first.
  merchantId?: string
  cardId?: string
}

export type ArrivalCredit = {
  key: string // the card, the credit and its period: said once a period
  until: string // YYYY-MM-DD: the period's last day
  also: string // named after another store's nudge at the same stop
  // What the place says once the credit's been said this period or its
  // period is over; null: nothing.
  without: { body: string; card?: string; cardId?: string } | null
}

// The wallet's everyday card: its best for everything else, or abroad its
// best for paying outside the U.S. (the cheat sheet's last row).
function everydayCard(
  c: Catalog,
  wallet: Wallet,
  today: string,
  country = 'US',
) {
  const at =
    country === 'US'
      ? EVERYDAY_PURCHASES.findIndex(
          (item) => 'category' in item && item.category === 'other',
        )
      : EVERYDAY_PURCHASES.length
  return cheatSheet(c, wallet, today).rows[at]?.cardId ?? null
}

// Where nudges are worked out for: the U.S., or anywhere else.
const countryOf = (abroad: boolean | undefined) =>
  abroad === true ? ABROAD : 'US'

// Where a rental counter's coverage is worked out for: the U.S., or abroad
// the country abroad mode found (its ISO code). Abroad with no country,
// null: coverage differs by country, so the nudge doesn't name any.
const coverageIn = (
  abroad: boolean | undefined,
  country: string | null | undefined,
): string | null =>
  abroad !== true
    ? 'US'
    : typeof country === 'string' &&
        /^[A-Z]{2}$/.test(country) &&
        country !== 'US'
      ? country
      : null

// "4% back, 4x at supermarkets", or "3% back at gas stations" for cash.
function arrivalRate(
  c: Catalog,
  r: RankedCard,
  today: string,
  wallet: Wallet,
  place: MerchantResolution,
): string {
  const n = r.effectiveReturnPct
  if (r.brandOnly && n >= -EPSILON) return r.brandOnly.short
  const back =
    n >= -EPSILON ? `${pct(Math.max(n, 0))} back` : returnFigure(n, true)
  const card = cardOf(r.cardId)
  const rule = card.rules.find((x) => x.id === r.matchedRule)
  const picked =
    rule === undefined ? null : pickedHere(c, card, wallet, rule, place, today)
  const where =
    picked !== null
      ? picked
      : rule !== undefined
        ? wherePhrase(c, card, [rule])
        : oneRate(c, card, today)
          ? 'on everything'
          : 'on everything else'
  return r.currency === 'cash'
    ? `${back} ${where}`
    : `${back}, ${bareRate(rule?.rate ?? card.base_rate, r.currency)} ${where}`
}

// A pick rule's saved pick that covers the place, said by name: "on
// ground transportation, one of your 2 picks this quarter". Null without a
// saved pick for this period that covers it.
function pickedHere(
  c: Catalog,
  card: Card,
  wallet: Wallet,
  rule: Rule,
  place: MerchantResolution,
  today: string,
): string | null {
  const choiceId = rule.match.choice
  const held = wallet.cards.find((h) => h.id === card.id)
  const choice = card.choices.find((x) => x.id === choiceId)
  if (choiceId === undefined || !held || !choice) return null
  if (currentPicks(card, held, today)[choiceId] === undefined) return null
  const option = pickedCategories(card, held, today)
    .picked.get(choiceId)
    ?.options.find(
      ({ coverage }) =>
        (place.merchantId !== null &&
          coverage.merchants.includes(place.merchantId)) ||
        coverage.categories.some((k) => categoryMatches(k, place.category)),
    )
  if (option === undefined) return null
  const when = {
    month: ' this month',
    quarter: ' this quarter',
    calendar_year: ' this year',
    until_changed: '',
  }[choice.period]
  const yours =
    choice.pick === 1
      ? `your pick${when}`
      : `one of your ${String(choice.pick)} picks${when}`
  return `on ${pickName(c, card, choiceId, option.id)}, ${yours}`
}

function arrivalFor(
  c: Catalog,
  wallet: Wallet,
  everyday: string | null,
  query: string,
  kind: string | null,
  today: string,
  country = 'US',
  cover: string | null = country === 'US' ? 'US' : null,
): { arrival: Arrival | null; quiet: string | null } {
  const kinds = placeKinds(c)
  const kindCategory =
    kind === null
      ? null
      : ([...kinds.quick, ...kinds.more].find((k) => k.key === kind)
          ?.category ?? null)
  const merchant = query.trim()
  const resolved = withCallerCategory(
    resolvePlace(c, merchant, null, kindCategory),
    kindCategory,
    c,
  )
  return arrivalAt(
    c,
    wallet,
    everyday,
    merchant,
    resolved,
    today,
    country,
    cover,
  )
}

// Percentage points a card must beat the everyday card by to be worth a
// nudge (Collin's call): 3% against a 2% card nudges. A nudge never says to
// use the everyday card; checking a store in the app still shows it.
const NUDGE_GAIN = 1

// Why a watched store stays quiet, for the setting's list.
const USUAL_IS_BEST = 'Your usual card is the best here.'
const USUAL_IS_CLOSE = 'Your usual card is close to the best here.'

// The nudge for a place earnrate has resolved, whether a saved card is
// turned away there (a store that takes only some networks), and when
// there's no nudge, why, if it's because of the usual card. A saved card's
// credit that pays there leads it, whatever the usual card, in the
// answer's own words; the rest of the nudge is by rates alone. Abroad
// (`country` other than US), cards rank after their foreign transaction
// fees, against the wallet's best card abroad, and credits stay out:
// they're for U.S. purchases. At a rental counter where a saved card's
// rental car coverage holds in `cover` (the country, or null when unsure),
// the nudge names that card instead, whatever the usual card.
function arrivalAt(
  c: Catalog,
  wallet: Wallet,
  everyday: string | null,
  merchant: string,
  resolved: MerchantResolution,
  today: string,
  country = 'US',
  cover: string | null = country === 'US' ? 'US' : null,
): {
  arrival: Arrival | null
  refused: boolean
  quiet: string | null
  coverage: boolean // it leads with a rental counter's coverage, or will
} {
  const quiet = (why: string | null = null) => ({
    arrival: null,
    refused: false,
    quiet: why,
    coverage: false,
  })
  if (resolved.source === 'none') return quiet()
  const rec = recommend(
    c,
    wallet,
    {
      merchant,
      amount: null,
      channel: null,
      date: today,
      country,
      payment: null,
    },
    resolved,
    { today, credits: false },
  )
  const title = titleOf(c, rec.merchant)
  const byRates = ratesArrival(
    c,
    rec,
    everyday,
    title,
    today,
    country !== 'US',
    wallet,
  )
  const rental =
    byRates.refused || cover === null
      ? null
      : counterArrival(c, rec, resolved, title, cover, country !== 'US')
  const rates = rental ?? byRates
  const coverage = rental !== null
  const held =
    country === 'US'
      ? walletCreditsAt(
          creditCatalog(c, 'in_store'),
          wallet,
          resolved,
          today,
          country,
        )[0]
      : undefined
  const { left, until, key } = held?.state ?? {}
  const store =
    resolved.merchantId !== null &&
    (resolved.source === 'seed' || resolved.source === 'override')
      ? { merchantId: resolved.merchantId }
      : {}
  if (
    held === undefined ||
    left === undefined ||
    left === null ||
    until === undefined ||
    until === null ||
    key === undefined ||
    key === null
  )
    return {
      ...rates,
      arrival: rates.arrival === null ? null : { ...rates.arrival, ...store },
      coverage,
    }
  const name = narrowName(c, held.cardId)
  const other = rates.arrival
  const otherCard = other?.card
  const after = rates.refused
    ? reasonsOf(rec.excluded).join(' ')
    : other !== null && otherCard !== undefined && otherCard !== name
      ? creditThenText(otherCard, rates.pct ?? 0)
      : null
  return {
    arrival: {
      title,
      body: creditLeadText(
        name,
        creditLeadDetail(held.state, left, false),
        after === '' ? null : after,
      ),
      card: name,
      cardId: held.cardId,
      credit: {
        key: `${held.cardId}|${held.state.credit.id}|${key}`,
        until,
        also: creditAlsoHereText(title, name, held.state, left),
        without:
          other === null
            ? null
            : {
                body: other.body,
                ...(other.card === undefined ? {} : { card: other.card }),
                ...(other.cardId === undefined ? {} : { cardId: other.cardId }),
              },
      },
      ...store,
    },
    refused: rates.refused,
    quiet: null,
    coverage,
  }
}

// At a rental counter, the card whose primary rental car coverage holds in
// `cover`, with what it needs and what it trades against the pick. Only
// primary coverage nudges or puts rental counters on the watch list:
// secondary or unsaid coverage stays on the answer's protection row.
function counterArrival(
  c: Catalog,
  rec: ReturnType<typeof recommend>,
  resolved: MerchantResolution,
  title: string,
  cover: string,
  abroad: boolean,
): { arrival: Arrival; refused: false; quiet: null; pct: number } | null {
  if (protectionFor(resolved.category) !== 'car_rental') return null
  if (!rentalCompany(c, resolved)) return null
  const named = rec.ranked.map((r) => ({
    cardId: r.cardId,
    name: narrowName(c, r.cardId),
    pct: r.effectiveReturnPct,
  }))
  const primary = named.filter((r) =>
    (c.protections?.car_rental ?? []).some(
      (e) =>
        e.card === r.cardId && e.coverage === 'primary' && coversIn(e, cover),
    ),
  )
  const pick = named.find((r) => r.cardId === rec.decision?.cardId) ?? null
  const found = counterCoverage(c, primary, cover, null)
  const card = named.find((r) => r.cardId === found?.cardId)
  if (found === null || card === undefined) return null
  // A rate a foreign fee outweighs is said as a cost, never with a minus.
  const trade =
    pick !== null &&
    pick.cardId !== card.cardId &&
    pick.pct > card.pct + EPSILON
      ? ` It ${earnsWords(card.pct)} here, ${pick.name} ${returnWords(pick.pct)}.`
      : ''
  const fee = abroad
    ? ` ${foreignFeeText(cardOf(card.cardId).foreign_transaction_fee ?? null)}.`
    : ''
  // A notification shows about four lines, so an exception for some
  // people in the U.S. ("For New York residents…") would be cut off: the
  // answer the nudge opens has it on its coverage row. A condition on the
  // coverage itself ("That's when you rent for business.") stays.
  const entry = c.protections?.car_rental.find((e) => e.card === found.cardId)
  const text =
    entry?.note !== undefined && entry.note_geography === 'us_only'
      ? found.text.replace(` ${entry.note}`, '')
      : found.text
  return {
    arrival: { title, body: `${text}${trade}${fee}`, card: card.name },
    refused: false,
    quiet: null,
    pct: card.pct,
  }
}

// The nudge by rates alone: the best card when it beats the usual one by
// NUDGE_GAIN points, or a card the store turns away. `pct` is what the
// card it names earns there.
function ratesArrival(
  c: Catalog,
  rec: ReturnType<typeof recommend>,
  everyday: string | null,
  title: string,
  today: string,
  abroad: boolean,
  wallet: Wallet,
): {
  arrival: Arrival | null
  refused: boolean
  quiet: string | null
  pct?: number
} {
  const quiet = (why: string | null = null) => ({
    arrival: null,
    refused: false,
    quiet: why,
  })
  const pick = rec.decision
  const why = reasonsOf(rec.excluded).join(' ')
  const everydayRefused = rec.excluded.some((e) => e.cardId === everyday)
  const top =
    pick === null ? undefined : rec.ranked.find((r) => r.cardId === pick.cardId)
  if (why !== '' && (pick === null || everydayRefused))
    return {
      arrival: {
        title,
        body:
          pick === null
            ? `${NONE_OF_YOURS} ${why}`
            : `${USE_CARD} ${narrowName(c, pick.cardId)}. ${why}`,
        ...(pick === null
          ? {}
          : { card: narrowName(c, pick.cardId), cardId: pick.cardId }),
      },
      refused: true,
      quiet: null,
      ...(top === undefined ? {} : { pct: top.effectiveReturnPct }),
    }
  if (pick === null) return quiet()
  if (pick.cardId === everyday) return quiet(USUAL_IS_BEST)
  if (top === undefined) return quiet()
  const base = rec.ranked.find((r) => r.cardId === everyday)
  if (
    rec.bonus === null &&
    base !== undefined &&
    top.effectiveReturnPct < base.effectiveReturnPct + NUDGE_GAIN - EPSILON
  )
    return quiet(USUAL_IS_CLOSE)
  const name = narrowName(c, pick.cardId)
  const rate = arrivalRate(c, top, today, wallet, rec.merchant)
  const fee = abroad
    ? ` ${foreignFeeText(cardOf(pick.cardId).foreign_transaction_fee ?? null)}.`
    : ''
  return {
    arrival: {
      title,
      body:
        rec.bonus === null
          ? `${USE_CARD} ${name}: ${rate}.${fee}`
          : `${USE_CARD} ${name} ${FOR_WELCOME_BONUS}: ${rate}.${fee}`,
      card: name,
      cardId: pick.cardId,
    },
    refused: false,
    quiet: null,
    pct: top.effectiveReturnPct,
  }
}

// What to say on arriving at a store, or null to stay quiet: a nudge only
// when the saved cards' best there beats the wallet's everyday card by
// NUDGE_GAIN points, or one of them can't be used there. No saved cards,
// no nudge.
export function arrival(request: {
  query: string
  kind?: string | null
  wallet?: unknown
  today?: string
  abroad?: boolean // the phone is outside the U.S.
  country?: string | null // …and in this country, when abroad mode knows
}): Arrival | null {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  if (
    wallet === null ||
    wallet.cards.length === 0 ||
    walletProblems(wallet, c).length > 0
  )
    return null
  const country = countryOf(request.abroad)
  return arrivalFor(
    c,
    wallet,
    everydayCard(c, wallet, today, country),
    request.query,
    request.kind ?? null,
    today,
    country,
    coverageIn(request.abroad, request.country),
  ).arrival
}

export type ArrivalPeriod = {
  from: string // YYYY-MM-DD: these hold from this day…
  until: string // …through this one, the quarter's last day
  nudges: Record<string, Arrival | null> // by the watched place's id
  // Why a place with no nudge stays quiet, when the usual card is why.
  quiet: Record<string, string>
}

// Every watched place's nudge for this quarter and, ready for when it turns
// over, the next, as the widgets' cheat sheet is: an arrival can come while
// the phone is locked and the wallet can't be read, so the app works these
// out ahead and keeps them with the watched places.
export function arrivals(request: {
  places: { id: string; query: string; kind?: string | null }[]
  wallet?: unknown
  today?: string
  abroad?: boolean // the phone is outside the U.S.
  country?: string | null // …and in this country, when abroad mode knows
}): { periods: ArrivalPeriod[] } {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  if (
    wallet === null ||
    wallet.cards.length === 0 ||
    walletProblems(wallet, c).length > 0
  )
    return { periods: [] }
  const country = countryOf(request.abroad)
  const cover = coverageIn(request.abroad, request.country)
  const periodFrom = (from: string): ArrivalPeriod => {
    const everyday = everydayCard(c, wallet, from, country)
    const found = request.places.map(
      (p) =>
        [
          p.id,
          arrivalFor(
            c,
            wallet,
            everyday,
            p.query,
            p.kind ?? null,
            from,
            country,
            cover,
          ),
        ] as const,
    )
    return {
      from,
      until: currentPeriodEnd('quarter', from, null) ?? from,
      nudges: Object.fromEntries(found.map(([id, f]) => [id, f.arrival])),
      quiet: Object.fromEntries(
        found.flatMap(([id, f]) => (f.quiet === null ? [] : [[id, f.quiet]])),
      ),
    }
  }
  const now = periodFrom(today)
  return { periods: [now, periodFrom(addDays(now.until, 1))] }
}

// ---------------------------------------------------------------------------
// Automatic nudges: besides the stores the person picks, the app watches
// the stores near the phone where their usual card isn't the best. What
// that means for a wallet is worked out here ahead of time, since the app
// looks near the phone in the background, often while it's locked and the
// wallet can't be read: the kinds of place to ask Apple Maps for, the one
// store to search for by name, and what each would say.

export type NudgeTargetPeriod = {
  from: string // YYYY-MM-DD: these hold from this day…
  until: string // …through this one, the quarter's last day
  // A place known only by its kind: the nudge's text, by category id (its
  // title is the place's own name).
  kinds: Record<string, string>
  // …and the card it says to use, by category id.
  cards?: Record<string, string>
  // A store earnrate knows by name: its nudge, by merchant id.
  stores: Record<string, Arrival | null>
}

export type NudgeTargets = {
  kinds: string[] // Apple Maps' kinds of place to look up
  shoppingKinds?: string[]
  search: string | null // the one store to search for by name
  // Stores where a saved card's credit runs out this month, to search for
  // by name too, most left first. Missing in targets saved before 1.4.
  credits?: string[]
  watching: string | null // what the setting says is watched; null: nothing
  periods: NudgeTargetPeriod[]
  // Of the kinds the person said places are, those that would nudge: the
  // app watches its places of these kinds near the phone too.
  picks: string[]
}

// Stores searched for by name for a credit, at most: each is its own
// search to Apple Maps on every look.
const NUDGE_CREDIT_SEARCHES = 4

// The merchants the saved cards' credits name, and their brands.
function creditMerchants(c: Catalog, wallet: Wallet, date: string) {
  const named = new Set<string>()
  for (const held of wallet.cards) {
    const card = c.cards.find((k) => k.id === held.id)
    for (const credit of card?.credits ?? [])
      if (inEffect(credit, date))
        for (const id of credit.match?.merchants ?? []) named.add(id)
  }
  return named
}

// The dining group is left out: restaurants line every street, and the
// nudges would never stop. EV charging too: most people don't drive one,
// and chargers would take watch slots from stores they do visit.
const EV_CHARGING = 'ev_charging'
const autoCategory = (id: string, shopping = false) =>
  (shopping || !within(id, DINING)) && !within(id, EV_CHARGING)

// The category's own words, cut to a stem, so "Charger" and "Chargers" read
// as its "charging".
const stem = (word: string) =>
  word.length > 3 ? word.replace(/(?:ing|ers|er|s)$/, '') : word
const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '')
    .map(stem)

// A charger can reach automatic nudges as something else: a store's name
// ("Whole Foods Market EV Charging"), or a name earnrate doesn't know under
// a kind it watches, as when Apple Maps files a charger with gas stations,
// which a card paying on gas and EV charging watches. Apple's kind or the
// category's words in its name keep it out.
// A store with a credit to use is watched whatever its kind, but never a
// charger.
function autoPlace(
  c: Catalog,
  place: MatchedPlace,
  credit: boolean = false,
  shopping = false,
): boolean {
  const { category } = place.resolved
  if (
    !autoCategory(category, shopping) &&
    !(credit && !within(category, EV_CHARGING))
  )
    return false
  if (place.apple !== null && within(place.apple, EV_CHARGING)) return false
  const ev = c.categories.find((cat) => cat.id === EV_CHARGING)
  if (ev === undefined) return true
  const charging = new Set(wordsOf([ev.name, ...ev.aliases].join(' ')))
  return !wordsOf(place.name).some((w) => charging.has(w))
}

const categoryOf = (c: Catalog, id: string) => {
  const found = c.categories.find((cat) => cat.id === id)
  if (found === undefined) throw new Error(`unknown category '${id}'`)
  return found
}

// The kinds of place where the wallet's best card beats its usual one (its
// best for everything else) this quarter or the next, and the stores of
// those kinds or that turn a saved card away (Costco takes only Visa), with
// what each would say then. `picked` are the kinds the person said places
// are (kept on the phone, with the places), so those places can nudge too.
export function nudgeTargets(request: {
  wallet?: unknown
  today?: string
  picked?: string[]
  // The phone is outside the U.S.: cards compare after their foreign
  // transaction fees, and no store is watched for a U.S. credit or for
  // the networks it takes here.
  abroad?: boolean
  // …and the country abroad mode found, for rental counters' coverage.
  country?: string | null
}): NudgeTargets {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = usableWallet(request.wallet)
  const country = countryOf(request.abroad)
  const cover = coverageIn(request.abroad, request.country)
  const home = country === 'US'
  const none: NudgeTargets = {
    kinds: [],
    search: null,
    credits: [],
    watching: null,
    periods: [],
    picks: [],
  }
  if (wallet === null || wallet.cards.length === 0) return none
  const { quick, more } = placeKinds(c)
  const kindKeys = new Set([...quick, ...more].map((k) => k.key))
  const usable = (id: string) =>
    autoCategory(id) &&
    kindKeys.has(id) &&
    c.categories.some((cat) => cat.id === id)
  const categories = [...new Set(Object.values(applePoi))].filter(usable)
  const picked = [...new Set(request.picked ?? [])].filter((key) =>
    kindKeys.has(key),
  )
  const pickedCategories = [
    ...new Set(picked.map((key) => kindCategoryOf(key))),
  ].filter(
    (id) =>
      !categories.includes(id) &&
      autoCategory(id) &&
      c.categories.some((cat) => cat.id === id),
  )
  const watched = new Set<string>()
  const said = new Set<string>()
  const periodFrom = (from: string): NudgeTargetPeriod => {
    const everyday = everydayCard(c, wallet, from, country)
    const kinds: Record<string, string> = {}
    const cards: Record<string, string> = {}
    for (const id of pickedCategories) {
      const { arrival } = arrivalAt(
        c,
        wallet,
        everyday,
        categoryOf(c, id).name,
        categoryResolution(c, id, null),
        from,
        country,
        cover,
      )
      if (arrival === null) continue
      kinds[id] = arrival.body
      if (arrival.card !== undefined) cards[id] = arrival.card
      said.add(id)
    }
    for (const id of categories) {
      const { arrival } = arrivalAt(
        c,
        wallet,
        everyday,
        categoryOf(c, id).name,
        categoryResolution(c, id, null),
        from,
        country,
        cover,
      )
      if (arrival === null) continue
      kinds[id] = arrival.body
      if (arrival.card !== undefined) cards[id] = arrival.card
      watched.add(id)
    }
    return {
      from,
      until: currentPeriodEnd('quarter', from, null) ?? from,
      kinds,
      cards,
      stores: {},
    }
  }
  const now = periodFrom(today)
  const periods = [now, periodFrom(addDays(now.until, 1))]
  const everydays = periods.map((p) => everydayCard(c, wallet, p.from, country))
  const refusing = new Set<string>()
  const credited: { name: string; credit: string; left: number }[] = []
  const creditsEnd = currentPeriodEnd('month', today, null) ?? today
  const creditNamed = creditMerchants(c, wallet, today)
  const merchants = [...c.merchants.overrides, ...c.merchants.seed]
  const seen = new Set<string>()
  for (const m of merchants) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    const limited = home && (m.in_store?.accepts ?? m.accepts) !== undefined
    const resolved = resolvePlace(c, m.name, null)
    if (resolved.merchantId !== m.id || !walkIn(c, resolved)) continue
    // A credit takes a place to watch only in the month it runs out.
    const ending =
      home && merchantFamily(c, m.id).some((id) => creditNamed.has(id))
        ? walletCreditsAt(
            creditCatalog(c, 'in_store'),
            wallet,
            resolved,
            today,
            country,
          ).filter(
            (h) =>
              h.state.credit.match?.merchants !== undefined &&
              h.state.until !== null &&
              h.state.until <= creditsEnd,
          )[0]
        : undefined
    const credit =
      ending !== undefined && !within(resolved.category, EV_CHARGING)
    if (!autoCategory(resolved.category) && !credit) continue
    const ofKind =
      autoCategory(resolved.category) &&
      [...watched].some((id) => within(resolved.category, id))
    if (!ofKind && !limited && !credit) continue
    const found = periods.map((p, i) =>
      arrivalAt(
        c,
        wallet,
        everydays[i] ?? null,
        m.name,
        resolved,
        p.from,
        country,
        cover,
      ),
    )
    const refused = found.some((f) => f.refused)
    if (!ofKind && !refused && !credit) continue
    if (found.every((f) => f.arrival === null)) continue
    if (refused) refusing.add(m.name)
    if (credit && !ofKind && !refused)
      credited.push({
        name: m.name,
        credit: `${ending.cardId}|${ending.state.credit.id}`,
        left: ending.state.left ?? 0,
      })
    periods.forEach((p, i) => {
      p.stores[m.id] = found[i]?.arrival ?? null
    })
  }
  // One search by name: the shortest, so "Costco" finds Costco Gas too.
  const search =
    [...refusing].sort(
      (a, b) => a.length - b.length || a.localeCompare(b),
    )[0] ?? null
  // Each credit's first store before any credit's second, most left first.
  const turn = new Map<string, number>()
  const credits = credited
    .sort((a, b) => b.left - a.left || a.name.localeCompare(b.name))
    .map((s) => {
      const n = turn.get(s.credit) ?? 0
      turn.set(s.credit, n + 1)
      return { ...s, turn: n }
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, NUDGE_CREDIT_SEARCHES)
    .map((s) => s.name)
  const names = [
    ...categories
      .filter((id) => watched.has(id))
      .map((id) => categoryPhrase(c, id)),
    ...(search === null ? [] : [search]),
    ...credits,
  ]
  const picks = picked.filter((key) => {
    const id = kindCategoryOf(key)
    return watched.has(id) || said.has(id)
  })
  const saidNames = pickedCategories
    .filter((id) => said.has(id))
    .map((id) => categoryPhrase(c, id))
  const shoppingKinds = Object.entries(applePoi)
    .filter(([, id]) => !watched.has(id) && (within(id, DINING) || usable(id)))
    .map(([kind]) => kind)
  if (names.length === 0 && picks.length === 0)
    return { ...none, shoppingKinds }
  const places =
    saidNames.length === 0 ? null : `places you said are ${listed(saidNames)}`
  return {
    kinds: Object.entries(applePoi)
      .filter(([, id]) => watched.has(id))
      .map(([kind]) => kind),
    shoppingKinds,
    search,
    credits,
    watching:
      names.length === 0
        ? places === null
          ? null
          : `Watching ${places} near you.`
        : places === null
          ? `Watching ${listed(names)} near you.`
          : `Watching ${listed(names)} near you, and ${places}.`,
    periods,
    picks,
  }
}

export type NudgeWatchRow = {
  place: number // which of the places passed it is
  title: string
  query: string // what its answer opens with
  kind: string | null
  exact: boolean // as NudgeStoreRow's
  nudges: (Arrival | null)[] // one for each of the targets' periods
  shoppingOnly?: true
}

// Of each store, its nearest two places. Places known only by Apple's kind
// come after the stores and are fewer: Apple's kind is a guess (a wine
// shop can be a "food market"), and a wrong nudge is worse than none. A
// food market earnrate doesn't know by name is too often a convenience
// store, so it never nudges on its own. A place the person said the kind
// of counts as a store.
const AUTO_STORE_PLACES = 2
const AUTO_KIND_PLACES = 2

// Which of the places Apple Maps found to watch: those whose nudge says
// something this quarter or the next, stores earnrate knows by name and
// places the person said the kind of first, each nearest first. Never a
// guess from a name. Needs no wallet, only what `nudgeTargets` worked out
// from it. The app keeps as many as there's room for beside the stores the
// person picked.
export function nudgeWatch(request: {
  places: NearbyPlace[]
  targets: NudgeTargets
  shopping?: boolean
}): { rows: NudgeWatchRow[] } {
  const c = loaded()
  const { periods } = request.targets
  const credited = new Set(
    (request.targets.credits ?? []).map(
      (n) => resolvePlace(c, n, null).merchantId,
    ),
  )
  const rows: NudgeWatchRow[] = []
  const byKind: NudgeWatchRow[] = []
  const hour: NudgeWatchRow[] = []
  const perStore = new Map<string, number>()
  for (const place of matchedPlaces(c, request.places)) {
    const { name, query, kind, from, resolved, store } = place
    const id = resolved.merchantId
    const credit = store && kind === null && id !== null && credited.has(id)
    if (place.market) continue
    const exact = exactPlace(c, place)
    const shopping = request.shopping === true && exact && walkIn(c, resolved)
    if (resolved.source === 'none' || !autoPlace(c, place, credit, shopping))
      continue
    // A kind's nudge at a rental counter is about its coverage.
    if (
      protectionFor(resolved.category) === 'car_rental' &&
      !rentalCompany(c, resolved)
    )
      continue
    const nudges: (Arrival | null)[] =
      kind !== null
        ? periods.map((p) => {
            const body = p.kinds[resolved.category]
            const card = p.cards?.[resolved.category]
            return body === undefined
              ? null
              : { title: name, body, ...(card === undefined ? {} : { card }) }
          })
        : store && id !== null
          ? periods.map((p) => p.stores[id] ?? null)
          : []
    const shoppingOnly = nudges.every((n) => n === null)
    if (shoppingOnly && !shopping) continue
    const byApple = from === 'apple'
    const key = byApple
      ? `kind|${kind ?? ''}`
      : `store|${query.toLowerCase()}|${kind ?? ''}`
    const count = perStore.get(key) ?? 0
    if (count === (byApple ? AUTO_KIND_PLACES : AUTO_STORE_PLACES)) continue
    perStore.set(key, count + 1)
    const list = shoppingOnly ? hour : byApple ? byKind : rows
    list.push({
      place: place.index,
      title: store ? query : name,
      query,
      kind,
      exact,
      nudges,
      ...(shoppingOnly ? { shoppingOnly: true as const } : {}),
    })
  }
  return {
    rows: [
      ...rows,
      ...byKind,
      ...hour.slice(0, Math.floor(NUDGE_MAX / 2)),
    ].slice(0, NUDGE_MAX),
  }
}

// What the app remembers of the nudges it showed, kept on the phone with
// the watched places: by place, the last nudge's text, how many times in a
// row that text was shown there, and when it last was; and how many were
// shown on the day.
export type NudgeLog = {
  places: Record<string, { text: string; times: number; at: number }>
  day: string
  shown: number
  // The last nudge shown, and where its place is.
  last?: { at: number; latitude: number; longitude: number }
  // Credits said, by ArrivalCredit's key, until their period's last day.
  credits?: Record<string, string>
}

type Spot = { latitude: number; longitude: number }

function metersBetween(a: Spot, b: Spot): number {
  const rad = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * rad
  const dLon = (b.longitude - a.longitude) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(dLon / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h))
}

export type NudgeQuiet =
  | 'muted'
  | 'nothing' // the usual card is the best there
  | 'recent' // nudged there in the last few hours
  | 'daily' // enough nudges today
  | 'known' // the same nudge shown there twice already
  | 'stop' // another place at the same stop nudged just now
  | 'several' // a Lock Screen stop at more than one place
  | 'withheld' // a Lock Screen stop its trip's pick doesn't agree with

// The main store at a stop, when several places are arrived at together:
// one the person picked, then a store earnrate knows by name (or the one
// automatic nudges searched for), then a whole store (a supermarket,
// pharmacy, warehouse club or big box, department store or gas station)
// over a counter, café or bakery inside or beside it, then the closest.
// Apple Maps' point for a charger or a counter is often nearer the parking
// spot than the store's own, so closest comes last.
const NUDGE_WHOLE_STORES = [...NUDGE_EVERYDAY, 'superstore', 'department_store']
// Other places named after the main store's nudge, and how many at most.
const NUDGE_ALSO_HERE = 2

export type NudgeStopPlace = {
  id: string
  nudge: Arrival | null
  muted?: boolean
  picked?: boolean
  query?: string
  kind?: string | null
  at?: Spot | null // where the place is
  meters?: number | null // how far the phone is from it
  exact?: boolean // Apple Maps named the store itself (WatchedPlace.exact)
}

function stopRank(
  c: Catalog,
  place: NudgeStopPlace,
  search: string | null,
): number[] {
  const kind = place.kind ?? null
  const byName =
    kind === null && place.query !== undefined
      ? resolvePlace(c, place.query, null)
      : null
  const known =
    byName !== null &&
    (byName.source === 'seed' || byName.source === 'override')
  const searched =
    known &&
    search !== null &&
    byName.merchantId === resolvePlace(c, search, null).merchantId
  const category = kind ?? byName?.category ?? null
  const whole =
    category !== null && NUDGE_WHOLE_STORES.some((id) => within(category, id))
  return [
    place.picked === true ? 0 : 1,
    known || searched ? 0 : 1,
    whole ? 0 : 1,
    place.meters ?? Number.POSITIVE_INFINITY,
  ]
}

function byRank(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

// "Cocina, use Sapphire Preferred", or where none of the cards work, or
// a credit there.
const alsoHere = (n: Arrival) =>
  n.credit !== undefined
    ? n.credit.also
    : n.card === undefined
      ? `${n.title}, where none of your cards work`
      : `${n.title}, ${USE_CARD.toLowerCase()} ${n.card}`

// A place's nudge without its credit once that's been said this period or
// the period is over.
function creditStill(
  n: Arrival | null,
  said: Record<string, string>,
  day: string,
): Arrival | null {
  const credit = n?.credit
  if (n === null || credit === undefined) return n
  if (day <= credit.until && said[credit.key] === undefined) return n
  if (credit.without === null) return null
  const store = n.merchantId === undefined ? {} : { merchantId: n.merchantId }
  return { title: n.title, ...credit.without, ...store }
}

// What to show on arriving at a stop: the places arrived at together (the
// circles of one building or lot, or the watched places a stop is at) make
// one notification, titled with the main store and saying its nudge, then
// "Also here:" and up to two others that take a different card or have a
// credit to use. A credit is said once a period, wherever it pays. Quiet
// unless the engine's log says to show it: each place counts only if it
// isn't muted, has something to say, hasn't nudged in four hours and hasn't
// said the same thing twice; then the main store's spot mustn't be within
// a stop that just nudged, and there mustn't have been three today. The
// stop counts once toward the day, and every place it covers as nudged.
// `again` is for the app's debug hook: it skips the four hours and the
// stop's hour.
export function nudgeStop(request: {
  places: NudgeStopPlace[]
  search?: string | null // the store automatic nudges search for by name
  log?: NudgeLog | null
  now: number // milliseconds since 1970
  day: string // YYYY-MM-DD, on the phone's clock
  again?: boolean
}): {
  show: boolean
  quiet: NudgeQuiet | null
  id: string | null // the main store's place, which a tap opens
  nudge: Arrival | null // the notification's title and body
  identity: StopIdentity | null
  log: NudgeLog
} {
  const c = loaded()
  const { now, day } = request
  const again = request.again === true
  const old = request.log ?? { places: {}, day, shown: 0 }
  const places = Object.fromEntries(
    Object.entries(old.places).filter(
      ([, p]) => now - p.at < NUDGE_LOG_KEPT_MS,
    ),
  )
  const said = Object.fromEntries(
    Object.entries(old.credits ?? {}).filter(([, until]) => until >= day),
  )
  const log: NudgeLog = {
    places,
    day,
    shown: old.day === day ? old.shown : 0,
    ...(old.last === undefined ? {} : { last: old.last }),
    ...(Object.keys(said).length === 0 ? {} : { credits: said }),
  }
  const textOf = (n: Arrival) => `${n.title}\n${n.body}`
  const quietWhy = (p: NudgeStopPlace): NudgeQuiet | null => {
    if (p.muted === true) return 'muted'
    if (p.nudge === null) return 'nothing'
    const last = places[p.id]
    if (last === undefined) return null
    if (!again && now - last.at < NUDGE_AGAIN_MS) return 'recent'
    return last.text === textOf(p.nudge) && last.times >= NUDGE_REPEATS
      ? 'known'
      : null
  }
  const search = request.search ?? null
  const ranked = request.places
    .map((place) => ({
      place: { ...place, nudge: creditStill(place.nudge, said, day) },
      rank: stopRank(c, place, search),
    }))
    .sort((a, b) => byRank(a.rank, b.rank))
    .map(({ place }) => place)
  const quiet = (why: NudgeQuiet) => ({
    show: false,
    quiet: why,
    id: null,
    nudge: null,
    identity: null,
    log,
  })
  const ready = ranked.filter((p) => quietWhy(p) === null)
  const lead = ready[0]
  if (lead === undefined || lead.nudge === null) {
    const first = ranked[0]
    return quiet(
      first === undefined ? 'nothing' : (quietWhy(first) ?? 'nothing'),
    )
  }
  const main = lead.nudge
  const at = lead.at ?? null
  if (
    at !== null &&
    log.last !== undefined &&
    !again &&
    now - log.last.at < NUDGE_STOP_MS &&
    metersBetween(at, log.last) <= NUDGE_STOP_METERS
  )
    return quiet('stop')
  if (log.shown >= NUDGES_A_DAY) return quiet('daily')
  const shownLog = (covers: NudgeStopPlace[], told: Arrival[]): NudgeLog => {
    const covered = { ...places }
    for (const p of covers) {
      if (p.nudge === null) continue
      const text = textOf(p.nudge)
      const last = places[p.id]
      covered[p.id] = {
        text,
        times: last?.text === text ? last.times + 1 : 1,
        at: now,
      }
    }
    const credits = { ...said }
    for (const n of told)
      if (n.credit !== undefined) credits[n.credit.key] = n.credit.until
    return {
      places: covered,
      day,
      shown: log.shown + 1,
      ...(Object.keys(credits).length === 0 ? {} : { credits }),
      ...(at === null
        ? log.last === undefined
          ? {}
          : { last: log.last }
        : {
            last: { at: now, latitude: at.latitude, longitude: at.longitude },
          }),
    }
  }
  const others: Arrival[] = []
  const credits = new Set(main.credit ? [main.credit.key] : [])
  for (const p of ready.slice(1)) {
    const n = p.nudge
    if (n === null || n.title === main.title) continue
    if (n.credit !== undefined) {
      if (credits.has(n.credit.key)) continue
      credits.add(n.credit.key)
    } else if (n.card === main.card) continue
    if (others.some((o) => o.title === n.title && o.card === n.card)) continue
    others.push(n)
  }
  const named = others.slice(0, NUDGE_ALSO_HERE).map(alsoHere)
  const more = others.length - named.length
  const also =
    named.length === 0
      ? ''
      : `\nAlso here: ${named.join('; ')}${more > 0 ? `; and ${String(more)} more` : ''}.`
  return {
    show: true,
    quiet: null,
    id: lead.id,
    nudge: { title: main.title, body: `${main.body}${also}` },
    identity:
      others.length === 0
        ? stopIdentity(
            request.places,
            lead,
            request.places.find((p) => p.id === lead.id)?.nudge ?? null,
            day,
          )
        : null,
    log: shownLog(ready, [main, ...others.slice(0, NUDGE_ALSO_HERE)]),
  }
}

// The one store a stop is at and the card its nudge names, by ids, which
// an action on the stop may book against; null when that isn't safe.
export type StopIdentity = { merchantId: string; cardId: string }

// Null at a place known only by its kind or not named exactly, beside
// another store or a place the nudge can't say is the same one, for a
// nudge naming no card or only a rental counter's coverage, and for what
// it says once its credit's been said while that credit still runs: the
// credit may still be the better card.
function stopIdentity(
  places: NudgeStopPlace[],
  lead: NudgeStopPlace,
  was: Arrival | null,
  day: string,
): StopIdentity | null {
  const shown = lead.nudge
  const merchantId = shown?.merchantId
  const cardId = shown?.cardId
  if (merchantId === undefined || cardId === undefined) return null
  if ((lead.kind ?? null) !== null || lead.exact !== true) return null
  if (was?.credit !== undefined && was !== shown && day <= was.credit.until)
    return null
  const alone = places.every(
    (p) =>
      p.id === lead.id ||
      (p.muted !== true && p.nudge?.merchantId === merchantId),
  )
  return alone ? { merchantId, cardId } : null
}

export type Reminder = {
  id: string // the same item keeps its id, so a reschedule replaces it
  cardId: string
  focus: TodoRow['focus']
  title: string // "Use Resy credit"
  card: string // "Amex Platinum"
  body: string // the to-do's own sentence
  due: string // YYYY-MM-DD
  remindOn: string // YYYY-MM-DD: the morning to remind
  // What a tap opens: the card's settings at `focus`, or for a fee coming
  // up, the card's page at whether its fee is worth it.
  opens: TodoRow['opens']
}

const NOTIFY_SETTINGS = {
  title: 'Notify me',
  privacy: 'Set on this phone, nothing sent',
}

const REMINDER_SETTING = {
  label: 'Deadlines and credit setup',
  short: 'Activations, credits, bonuses and fees',
  footer:
    "earnrate reminds you a few days before you need to activate a bonus, choose categories at your bank or use a credit, two weeks before a welcome bonus's spending deadline, and a month before a card's annual fee. After you add a card, it checks the next morning that its credits are set up, and once a year for yearly ones you haven't answered.",
  denied: 'Notifications for earnrate are off in the Settings app.',
  openSettings: 'Open Settings',
}

const ICLOUD_SETTING = {
  label: 'Keep a copy in iCloud',
  short: 'Brings your cards back if you delete the app',
  footer:
    "Your cards and their settings, My spending and your bills, kept in your own iCloud, where earnrate can't see them. The copy is the last one saved from any of your iPhones. Turning this off deletes the copy.",
}

// The date an item is reminded ahead of: its deadline, or the day a bonus
// that counts only from activation starts.
const reminderDue = (item: ChecklistRowItem) => item.row.starts ?? item.due

// How many days ahead of its date each kind of item is reminded, or null
// for kinds with no deadline to miss. An activation that hasn't opened yet
// is reminded the day it opens.
function reminderLead(item: ChecklistRowItem): number | null {
  if (item.due === null) return null
  switch (item.kind) {
    case 'activate':
      // At its deadline most of such a bonus is already lost.
      if (activationNotBackdated(loaded(), item.cardId))
        return item.row.starts === undefined ? null : 3
      return item.row.when?.startsWith('from ') === true ? 0 : 3
    case 'credit':
      return 3
    // Only the bank's last day to choose next period's picks: this
    // period's may already be chosen there, and a late row has no day left.
    case 'pick':
      return item.row.when?.startsWith('by ') === true ? 3 : null
    case 'bonus':
      return 14
    // The day it joins the to-do: time to call the issuer or switch
    // cards before the fee posts.
    case 'renewal':
      return RENEWAL_BEFORE
    default:
      return null
  }
}

function renewalNotice(
  c: Catalog,
  wallet: Wallet,
  cardId: string,
  name: string,
  due: string,
): string {
  const card = c.cards.find((k) => k.id === cardId)
  const held = wallet.cards.find((k) => k.id === cardId) ?? null
  const fee = card
    ? renewalFee(card, held, due)
    : { fee: 0, firstYearFee: null }
  return renewalNoticeText(name, { due, ...fee })
}

// How many months ahead reminders are worked out, and the most kept: iOS
// keeps 64 pending notifications an app, and the app works these out again
// whenever the wallet changes or it's opened on a new day.
const REMINDER_MONTHS = 2
const REMINDERS_KEPT = 24

// An activation's id keeps only its first place: the title's quarter and
// the rest of its list ("and 1 more" in earlier builds, commas when a place
// has "and" in its name) change, but the list always starts with it. Ids
// saved as arrived by earlier builds go through this too, or a reminder
// that arrived would be sent again. The id must still end with the due
// date: the app forgets arrived ids by it.
const stableReminderId = (id: string) => {
  const kept = id.replace(/-Activate .*?bonus: /, '-')
  if (!kept.startsWith('activate-')) return kept
  const due = kept.slice(-11)
  const first = kept.slice(0, -11).split(', ')[0]?.split(' and ')[0] ?? ''
  return `${first}${due}`
}

// The dated to-do items worth a reminder: this month's, and those the next
// months bring (next month's credits, next quarter's activation), soonest
// reminder first.
export function reminders(request: {
  wallet?: unknown
  today?: string
  spending?: unknown
  sent?: unknown // ids of reminders that already arrived
  // The trip saved on this phone (`TripInput`): its one reminder joins the
  // mornings when it asks for one.
  trip?: unknown
  // False when only the trip's reminder is on, not the deadlines'.
  deadlines?: boolean
  // Cards saved from the Add cards picker on this phone (`LocalAdd`), for
  // Day one's setup reviews, and the notice log, so a setup morning alone
  // never takes a day that's full.
  adds?: unknown
  log?: unknown
}): {
  reminders: Reminder[]
  mornings: ReminderMorning[]
} {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = walletOf(request.wallet)
  if (
    !wallet ||
    wallet.cards.length === 0 ||
    walletProblems(wallet, c).length > 0
  )
    return { reminders: [], mornings: [] }
  const sent = new Set(
    Array.isArray(request.sent)
      ? request.sent
          .filter((x): x is string => typeof x === 'string')
          .map(stableReminderId)
      : [],
  )
  const trip = tripMorning(c, wallet, request.trip, today)
  const tripDue = trip !== null && !sent.has(trip.id) ? trip : null
  if (request.deadlines === false)
    return { reminders: [], mornings: withTrip([], tripDue) }
  const { shortName } = names()
  const labels = new Map<string, string>()
  const oneBalance = new Map<string, CreditState>()
  const [year = 0, month = 1] = today.split('-').map(Number)
  const days: { day: string; picksOf?: string }[] = [
    { day: today },
    ...Array.from({ length: REMINDER_MONTHS }, (_, i) => ({
      day: new Date(Date.UTC(year, month + i, 1)).toISOString().slice(0, 10),
    })),
  ]
  // A row asking to choose picks at the bank shows only in the weeks before
  // its last day, which the days above can step over.
  const last = new Date(Date.UTC(year, month + REMINDER_MONTHS, 0))
    .toISOString()
    .slice(0, 10)
  for (const card of wallet.cards)
    for (const day of chooseAskDays(c, card.id, today, last))
      days.push({ day, picksOf: card.id })
  const found = new Map<string, Reminder>()
  const spending = spendingOf(request.spending)
  const rows = (day: string) =>
    checklistRows(c, wallet, day, undefined, shortName, spending)
  const idOf = (item: ChecklistRowItem, due: string) =>
    stableReminderId(
      `${item.kind}-${item.cardId}-${item.ref ?? item.row.title}-${due}`,
    )
  // An activation that opens later has two reminders, each its own id: the
  // morning it opens, and three days before its deadline while it's still
  // not activated. Don't change how ids are made: phones keep the ids that
  // arrived under earlier versions, and a changed one would arrive again.
  // Worked out on the morning it opens, before 9, its row already counts to
  // the deadline, so the day before's row keeps that morning's reminder.
  const yesterday = addDays(today, -1)
  const opensToday = wallet.cards.some((held) =>
    c.cards
      .find((k) => k.id === held.id)
      ?.rules.some((r) => r.activate_from === today),
  )
  const opening = opensToday
    ? rows(yesterday).filter(
        (i) =>
          activationNotOpen(i, yesterday) &&
          i.due === today &&
          reminderLead(i) === 0,
      )
    : []
  const passes: {
    day: string
    picksOf?: string
    items?: ChecklistRowItem[]
  }[] = [{ day: yesterday, items: opening }, ...days]
  for (const { day, picksOf, items } of passes)
    for (const item of items ?? rows(day)) {
      if (
        picksOf !== undefined &&
        (item.kind !== 'pick' || item.cardId !== picksOf)
      )
        continue
      const lead = reminderLead(item)
      const due = reminderDue(item)
      if (lead === null || due === null || due < today) continue
      const id = idOf(item, due)
      if (found.has(id) || sent.has(id)) continue
      labels.set(id, reminderLabel(c, item))
      const card = c.cards.find((k) => k.id === item.cardId)
      const held = wallet.cards.find((k) => k.id === item.cardId)
      const pooled =
        item.kind === 'credit' && card && held
          ? creditStates(c, card, held, day).find(
              (s) => s.credit.id === item.ref && s.anyCard !== null,
            )
          : undefined
      if (pooled) oneBalance.set(id, pooled)
      const on = addDays(due, -lead)
      // A bonus's pace is said as it will stand that morning, if nothing
      // more is recorded; recording more works the reminders out again.
      // A fee coming says only the fee and the day: whether to keep the
      // card is worked out on its page, with what it counts.
      const body =
        item.kind === 'renewal'
          ? renewalNotice(c, wallet, item.cardId, item.row.card, due)
          : item.kind === 'bonus' && on > today
            ? (rows(on).find(
                (i) => i.kind === 'bonus' && i.cardId === item.cardId,
              )?.text ?? item.text)
            : item.text
      found.set(id, {
        id,
        cardId: item.cardId,
        // As the to-do's row: a pick made at the bank isn't saved here yet.
        focus:
          item.kind === 'pick' && item.row.button === null
            ? null
            : focusOf(item.kind),
        title: reminderTitle(item),
        card: item.row.card,
        body,
        due,
        remindOn: on < today ? today : on,
        opens: opensOf(item),
      })
    }
  const list = [...found.values()]
    .sort(
      (a, b) =>
        a.remindOn.localeCompare(b.remindOn) || a.id.localeCompare(b.id),
    )
    .slice(0, REMINDERS_KEPT)
  const setup = setupReviews(c, wallet, {
    adds: localAddsOf(request.adds),
    today,
    through: last,
    sent: [...sent],
    cardName: shortName,
  })
  return {
    reminders: list,
    mornings: withSetup(
      withTrip(reminderMornings(list, labels, oneBalance), tripDue),
      setup,
      {
        room: REMINDERS_KEPT - list.length,
        perDay: NOTICES_A_DAY,
        log: noticeLogOf(request.log, today),
      },
    ),
  }
}

// Each picker-added card's next setup review within a month, for its
// to-do rows: dated only while the review is ahead.
function setupRowReviews(
  c: Catalog,
  wallet: Wallet,
  adds: unknown,
  today: string,
): Map<string, { date: string; ids: string[] }> {
  const found = new Map<string, { date: string; ids: string[] }>()
  for (const add of localAddsOf(adds)) {
    if (found.has(add.cardId)) continue
    const r = enrollmentReview(c, wallet, add.cardId, {
      pickerAdded: add.added,
      today,
      through: addDays(today, 31),
    })
    if (r) found.set(add.cardId, { date: r.date, ids: r.ids })
  }
  return found
}

function localAddsOf(raw: unknown): LocalAdd[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((a: unknown) => {
    const add = a as Partial<LocalAdd> | null
    return add &&
      typeof add.cardId === 'string' &&
      IsoDate.safeParse(add.added).success
      ? [{ cardId: add.cardId, added: add.added as string }]
      : []
  })
}

// One notification a morning: a lone reminder as it is, several as a
// digest that opens the to-do.
export type ReminderMorning = {
  id: string // "day-2026-11-27": a reschedule replaces that morning's
  on: string // YYYY-MM-DD
  items: string[] // the reminders it tells of
  title: string
  card: string | null
  body: string
  cardId: string | null
  focus: TodoRow['focus'] | null
  opens: TodoRow['opens'] | 'todo' | 'trip' | SetupMorning['opens']
}

// Past about this many characters a notification's title is cut on the
// smallest iPhone at the default text size.
export const REMINDER_TITLE_ROOM = 30

// A lone reminder's title says only what to do: the card is on the line
// under it and the stores or categories in its body. The to-do keeps its
// longer line.
function reminderTitle(item: ChecklistRowItem): string {
  const title = item.row.title
  if (item.kind === 'activate')
    return title.replace(/^Activate (.*?)bonus: .*$/, 'Activate your $1bonus')
  if (item.kind === 'pick') return 'Choose your categories'
  if (
    item.kind === 'credit' &&
    (title.length > REMINDER_TITLE_ROOM || title.includes(','))
  )
    return 'Use your credit'
  return title
}

// What a digest calls each item: "Uber Cash", "Freedom Flex activation".
function reminderLabel(c: Catalog, item: ChecklistRowItem): string {
  switch (item.kind) {
    case 'credit': {
      // A credit named for a list of stores goes by the bank's name for it
      // or the first store alone ("Uber Cash", "Grubhub"): a tile's "and 4
      // more" would read as more credits than the digest counts.
      const name = item.row.title.replace(/^Use /, '').replace(/ credit$/, '')
      if (!/,| and /.test(name) || item.ref === undefined) return name
      const card = c.cards.find((k) => k.id === item.cardId)
      const credit = card?.credits.find((k) => k.id === item.ref)
      if (card === undefined || credit === undefined) return name
      const short = capitalize(
        creditKind(c, card, credit).called ?? creditLabel(c, credit),
      )
      // "rideshare and taxis" stays lower mid-list.
      return name[0] === name[0]?.toLowerCase()
        ? short.charAt(0).toLowerCase() + short.slice(1)
        : short
    }
    case 'activate':
      return `${item.row.card} activation`
    case 'pick':
      return `${item.row.card} categories`
    case 'bonus':
      return `${item.row.card} welcome bonus`
    case 'renewal':
      return `${item.row.card} fee`
    default:
      return item.row.title
  }
}

// "today", "tomorrow", "Monday" within the week, else "Jan 14".
function dueWord(due: string, on: string): string {
  const days = daysBetween(on, due)
  if (days <= 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days < 7)
    return new Date(`${due}T12:00:00Z`).toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: 'UTC',
    })
  return nearDate(due, on)
}

function reminderMornings(
  list: Reminder[],
  labels: Map<string, string>,
  oneBalance: Map<string, CreditState>,
): ReminderMorning[] {
  const days = [...new Set(list.map((r) => r.remindOn))]
  return days.flatMap((on): ReminderMorning[] => {
    const due = list.filter((r) => r.remindOn === on)
    const [only] = due
    if (only === undefined) return []
    const dates = [...new Set(due.map((r) => r.due))].sort()
    const last = dates.at(-1) ?? on
    const when =
      dates.length === 1 ? dueWord(last, on) : `by ${dueWord(last, on)}`
    const credits = due.every((r) => r.id.startsWith('credit-'))
    // Uber Cash on two Amex cards is one balance: told once. A credit of
    // the same name on two other cards is two credits, one on each.
    const things = new Map<string, { label: string; card: string | null }>()
    for (const r of due) {
      const name = labels.get(r.id) ?? r.title
      const label =
        credits || !r.id.startsWith('credit-') ? name : `${name} credit`
      const shared = oneBalance.has(r.id)
      const key = shared ? label : `${r.cardId} ${label}`
      if (!things.has(key))
        things.set(key, { label, card: shared ? null : r.card })
    }
    const pooled = due.flatMap((r) => {
      const s = oneBalance.get(r.id)
      return s?.left ? [{ r, s, left: s.left }] : []
    })
    const [pool] = pooled
    // A balance two cards add to belongs to neither: its morning names it
    // whole and opens the to-do, where each card's share is.
    if (things.size === 1 && pool && pooled.length > 1)
      return [
        {
          id: `day-${on}`,
          on,
          items: due.map((r) => r.id),
          title: only.title,
          card: null,
          body: useBalanceText(
            pool.s,
            pooled
              .sort((a, b) => b.left - a.left)
              .map(({ r, left }) => ({
                cardId: r.cardId,
                label: r.card,
                left,
              })),
          ),
          cardId: null,
          focus: null,
          opens: 'todo',
        },
      ]
    if (things.size === 1)
      return [
        {
          id: `day-${on}`,
          on,
          items: due.map((r) => r.id),
          title: only.title,
          card: only.card,
          body: only.body,
          cardId: only.cardId,
          focus: only.focus,
          opens: only.opens,
        },
      ]
    const cardsOf = new Map<string, string[]>()
    for (const { label, card } of things.values())
      cardsOf.set(label, [
        ...(cardsOf.get(label) ?? []),
        ...(card === null ? [] : [card]),
      ])
    // The cards are named when they're all the digest tells of; in a longer
    // list only counted, or it runs past the lock screen.
    const named = [...cardsOf].map(([label, cards]) =>
      cards.length < 2
        ? label
        : cardsOf.size === 1
          ? `${label} on ${listed(cards)}`
          : `${label} on ${countWord(cards.length)} cards`,
    )
    const count = String(things.size)
    return [
      {
        id: `day-${on}`,
        on,
        items: due.map((r) => r.id),
        title: credits
          ? `${count} credits run out ${when}`
          : `${count} things due ${when}`,
        card: null,
        body: capitalize(listed(named)),
        cardId: null,
        focus: null,
        opens: 'todo',
      },
    ]
  })
}

// ---------------------------------------------------------------------------
// Notification limits: at most NOTICES_A_DAY from earnrate a day, kept in a
// log the app stores on the phone. Reminders are booked ahead, one morning
// at a time; a card change or offer watch past the limit waits for a later
// day; a store nudge or a better-card note past it is dropped (it's about
// where the person is now); an Apple Pay question about their own purchase
// always goes, and counts.

export const NOTICES_A_DAY = 4
// A waiting notice leaves a day room for that morning's reminders.
const WAITING_A_DAY = NOTICES_A_DAY - 1
const WAIT_DAYS = 30

export type NoticeLog = {
  day: string | null // the day `sent` counts
  sent: number // posted at once that day
  // Set ahead to arrive on `day`: reminder mornings and waiting notices,
  // by their notification ids.
  booked: { id: string; day: string; reminder?: true }[]
}

export type NoticeKind =
  'nudge' | 'change' | 'offer' | 'question' | 'note' | 'news'

export function noticeLogOf(raw: unknown, today: string): NoticeLog {
  const log = (raw ?? {}) as Partial<NoticeLog>
  const day = typeof log.day === 'string' ? log.day : null
  const booked = Array.isArray(log.booked)
    ? log.booked.filter(
        (b): b is NoticeLog['booked'][number] =>
          typeof b === 'object' &&
          typeof b.id === 'string' &&
          typeof b.day === 'string' &&
          b.day >= today,
      )
    : []
  return {
    day: today,
    sent: day === today && typeof log.sent === 'number' ? log.sent : 0,
    booked,
  }
}

export const noticesOn = (log: NoticeLog, day: string) =>
  log.booked.filter((b) => b.day === day).length +
  (log.day === day ? log.sent : 0)

// Whether a notification goes now, waits for `on` (booked under `id`), or
// is dropped, and the log after it.
export function notice(request: {
  log?: unknown
  today: string
  kind: NoticeKind
  id?: string
}): { send: 'now' | 'wait' | 'drop'; on: string | null; log: NoticeLog } {
  const { today, kind } = request
  const id = request.id ?? null
  const before = noticeLogOf(request.log, today)
  const log = {
    ...before,
    booked: before.booked.filter((b) => b.id !== id || b.reminder === true),
  }
  const now = {
    send: 'now' as const,
    on: null,
    log: { ...log, sent: log.sent + 1 },
  }
  if (kind === 'question' || noticesOn(log, today) < NOTICES_A_DAY) return now
  if (kind === 'nudge' || kind === 'note' || id === null)
    return { send: 'drop', on: null, log: before }
  for (let i = 1; i <= WAIT_DAYS; i++) {
    const day = addDays(today, i)
    if (log.booked.filter((b) => b.day === day).length < WAITING_A_DAY)
      return {
        send: 'wait',
        on: day,
        log: { ...log, booked: [...log.booked, { id, day }] },
      }
  }
  return { send: 'drop', on: null, log: before }
}

// The reminder mornings now set on the phone, in place of those booked
// before. Today's stays booked once set, since it may have arrived already.
export function noticeMornings(request: {
  log?: unknown
  today: string
  mornings: { id: string; day: string }[]
}): { log: NoticeLog } {
  const { today } = request
  const log = noticeLogOf(request.log, today)
  const kept = log.booked.filter((b) => b.reminder !== true || b.day === today)
  const ids = new Set(kept.map((b) => b.id))
  return {
    log: {
      ...log,
      booked: [
        ...kept,
        ...request.mornings
          .filter((m) => m.day >= today && !ids.has(m.id))
          .map((m) => ({ id: m.id, day: m.day, reminder: true as const })),
      ],
    },
  }
}

import { newsMornings } from './news.ts'
import { dealsReminder } from './deals-reminder.ts'

// ---------------------------------------------------------------------------
// Add to Apple Wallet: exactly the form the site's button posts to
// pass.earnrate.dev (site/app/pass-request.ts), made only when tapped. The
// app sends these two fields and nothing else; the signer keeps nothing.

export type WalletPass = {
  url: string
  fields: { name: string; value: string }[] // in order, form-encoded
  failed: string // the alert's title when no pass comes back
  offline: string
}

export function walletPass(request: {
  wallet?: unknown
  today?: string
}): WalletPass | null {
  const wallet = walletOf(request.wallet)
  if (!wallet || wallet.cards.length === 0) return null
  const form = passForm(wallet, request.today ?? localToday())
  return {
    url: PASS_URL,
    fields: [
      { name: 'wallet', value: form.wallet },
      { name: 'date', value: form.date },
    ],
    failed: PASS_FAILED,
    offline:
      "earnrate's server didn't answer. Check the connection and try again.",
  }
}

// ---------------------------------------------------------------------------
// earnrate.dev links the app opens (src/engine/site-paths.ts): a store's or
// card's page, a cheat sheet someone sent, and cards moved from the site.
// Any link can name any cards, so nothing is added until the person taps.

export function openLink(request: { url: string }): AppRoute {
  return appRoute(loaded(), request.url)
}

export type MoveOffer =
  | {
      ok: true
      title: string
      cards: CardRow[]
      // Cards the link names that this app's card data doesn't have yet.
      unknown: string | null
      // Null when every card is already in My wallet.
      add: string | null
      // Only when the app already has cards.
      replace: string | null
      // Asked before Replace, which has no undo. Null with replace.
      confirmReplace: { title: string; message: string; replace: string } | null
      cancel: string
      // Marks the rows already in My wallet.
      held: string
    }
  | { ok: false; title: string; message: string; close: string }

const refusedLink = (message: string) => ({
  ok: false as const,
  title: LINK_REFUSED,
  message,
  close: 'OK',
})

export function moveOffer(request: {
  wallet?: unknown
  fragment: string
}): MoveOffer {
  const c = loaded()
  const decoded = decodeMove(c, request.fragment)
  if (!decoded.ok) return refusedLink(decoded.message)
  if (walletProblems(decoded.link.wallet, c).length > 0)
    return refusedLink(MOVE_DAMAGED)
  const wallet = walletOf(request.wallet)
  const held = heldIds(wallet)
  const { cards } = decoded.link.wallet
  const { unknown } = decoded.link
  const fresh = cards.filter((h) => !held.has(h.id))
  const kept = cards.filter((h) => held.has(h.id))
  return {
    ok: true,
    title: moveTitle(cards.length, fresh.length),
    cards: [...fresh, ...kept].map((h) => cardRow(h.id, held)),
    unknown:
      unknown === 0
        ? null
        : `${cardCount(unknown)} ${unknown === 1 ? "isn't" : "aren't"} in the app yet. Update the app to add ${unknown === 1 ? 'it' : 'them'}.`,
    add: moveAdd(cards.length, fresh.length),
    replace: held.size > 0 ? 'Replace my wallet' : null,
    confirmReplace:
      held.size > 0
        ? {
            title: 'Replace your wallet?',
            message: replaceMessage(held.size, cards.length),
            replace: 'Replace',
          }
        : null,
    cancel: 'Cancel',
    held: 'In your wallet',
  }
}

const replaceMessage = (current: number, moving: number) => {
  const yours =
    current === 1
      ? 'Your card and its settings'
      : `Your ${String(current)} cards and their settings`
  const theirs =
    moving === 1
      ? 'the card from earnrate.dev'
      : `the ${String(moving)} cards from earnrate.dev`
  return `${yours} will be replaced by ${theirs}.`
}

const moveTitle = (total: number, adding: number) => {
  if (adding === total) return askAddText(total)
  if (adding === 0)
    return total === 1
      ? 'This card is already in your wallet.'
      : 'These cards are already in your wallet.'
  return `Add ${String(adding)} new ${adding === 1 ? 'card' : 'cards'} to your wallet?`
}

const moveAdd = (total: number, adding: number) => {
  if (adding === 0) return null
  if (adding < total) return `Add ${cardCount(adding)}`
  return adding === 1 ? 'Add this card' : 'Add these cards'
}

// "Add these cards" or "Replace my wallet", from the same link.
export function applyMove(request: {
  wallet?: unknown
  fragment: string
  mode: 'add' | 'replace'
  today?: string
}): Change {
  const c = loaded()
  const today = request.today ?? localToday()
  const decoded = decodeMove(c, request.fragment)
  if (!decoded.ok) return { ok: false, error: decoded.message }
  const moved = decoded.link.wallet
  const next =
    request.mode === 'replace'
      ? replaceWithMoved(moved, today)
      : addMoved(c, walletOf(request.wallet), moved, today)
  if (walletProblems(next, c).length > 0)
    return { ok: false, error: MOVE_DAMAGED }
  return { ok: true, wallet: walletOf(next), notes: [] }
}

// ---------------------------------------------------------------------------
// The wallet's copy in the person's own iCloud key-value store: written after
// every save, offered back after a reinstall. It holds the wallet, My
// spending, Bills' picks and "Compared with", never the Apple Pay purchase
// log, permissions, switches, searches or scores. Nothing in it reaches
// earnrate: iCloud keeps it for the person's Apple ID.

// Raise it when an older app would misread a newer copy: no app writes over
// a copy it can't read, and none offers one back.
export const WALLET_COPY_FORMAT = 1
// iCloud's key-value store holds 1 MB in all and 1 MB a key. A copy past
// this isn't written, and the phone keeps its wallet as it is.
export const WALLET_COPY_MAX_BYTES = 900_000

const AGAINST = ['cards', 'baseline'] as const
type Against = (typeof AGAINST)[number]
type BillPick = { key: string; monthly: number | null }

type WalletCopyFile = {
  format: number
  saved: string
  wallet: Wallet | null
  spending: Record<string, number>
  bills: BillPick[]
  against: Against | null
}

const CopyFileSchema = z.object({
  format: z.number().int().positive(),
  saved: IsoDate,
  wallet: z.unknown(),
  spending: z.record(z.string(), z.number().nonnegative()).default({}),
  bills: z
    .array(
      z.object({
        key: z.string().min(1),
        monthly: z.number().nonnegative().nullable(),
      }),
    )
    .default([]),
  against: z.enum(AGAINST).nullable().default(null),
})

// null: there is no copy. Not ok: one this app can't read (a newer app's,
// or damaged), which it leaves as it is.
function readCopy(
  text: unknown,
): { ok: true; copy: WalletCopyFile } | { ok: false } | null {
  if (typeof text !== 'string' || text === '') return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false }
  }
  const file = CopyFileSchema.safeParse(raw)
  if (!file.success || file.data.format > WALLET_COPY_FORMAT)
    return { ok: false }
  const { wallet, ...rest } = file.data
  if (wallet === null || wallet === undefined)
    return { ok: true, copy: { ...rest, wallet: null } }
  const parsed = WalletSchema.safeParse(wallet)
  if (!parsed.success) return { ok: false }
  return { ok: true, copy: { ...rest, wallet: walletOf(parsed.data) } }
}

const spendingAmounts = (raw: unknown): Record<string, number> =>
  raw !== null && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(
        Object.entries(raw).filter(
          (e): e is [string, number] =>
            typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0,
        ),
      )
    : {}

const billPicks = (raw: unknown): BillPick[] =>
  Array.isArray(raw)
    ? raw.flatMap((b: unknown) => {
        if (b === null || typeof b !== 'object') return []
        const { key, monthly } = b as { key?: unknown; monthly?: unknown }
        if (typeof key !== 'string' || key === '') return []
        return [
          {
            key,
            monthly:
              typeof monthly === 'number' &&
              Number.isFinite(monthly) &&
              monthly >= 0
                ? monthly
                : null,
          },
        ]
      })
    : []

const againstOf = (raw: unknown): Against | null =>
  AGAINST.find((a) => a === raw) ?? null

// Bytes once written as UTF-8, which is what the store counts.
function utf8Bytes(text: string): number {
  let bytes = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

// Key order isn't kept between the phone and the engine (Swift dictionaries
// have none), so objects are compared with their keys sorted.
const sortedKeys = (_: string, value: unknown): unknown =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      )
    : value

const copyContent = (c: Omit<WalletCopyFile, 'saved'>) =>
  JSON.stringify(
    [c.format, c.wallet, c.spending, c.bills, c.against],
    sortedKeys,
  )

// FNV-1a twice with different starting points: JavaScriptCore has no
// `crypto`, and the key only has to tell this phone's own contents apart.
function contentKey(c: Omit<WalletCopyFile, 'saved'>): string {
  const text = copyContent(c)
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x811c9dc5)
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0')
  return `${hex(a)}${hex(b)}`
}

// The copy to write, or null to leave iCloud's as it is: when it can't be
// read here (a newer app wrote it), when nothing in it would change, or when
// it wouldn't fit. At launch (`launch`) it's written only when this phone's
// own contents changed since it last wrote (`last`, the `key` it stored
// then), so a phone that's only opened never writes over another's saves.
// `same`: iCloud's copy already holds this phone's contents.
export function walletCopy(request: {
  wallet?: unknown
  spending?: unknown
  bills?: unknown
  against?: unknown
  current?: unknown
  launch?: boolean
  last?: unknown
  today?: string
}): { write: string | null; bytes: number; key: string | null; same: boolean } {
  let wallet: Wallet | null
  try {
    wallet = walletOf(request.wallet)
  } catch {
    return { write: null, bytes: 0, key: null, same: false }
  }
  const file: WalletCopyFile = {
    format: WALLET_COPY_FORMAT,
    saved: request.today ?? localToday(),
    wallet,
    spending: spendingAmounts(request.spending),
    bills: billPicks(request.bills),
    against: againstOf(request.against),
  }
  const key = contentKey(file)
  const now = readCopy(request.current)
  if (now !== null && !now.ok)
    return { write: null, bytes: 0, key, same: false }
  const same = now !== null && copyContent(now.copy) === copyContent(file)
  const unchanged =
    request.launch === true &&
    now !== null &&
    typeof request.last === 'string' &&
    request.last === key
  if (same || unchanged) return { write: null, bytes: 0, key, same }
  const text = JSON.stringify(file)
  const bytes = utf8Bytes(text)
  return bytes > WALLET_COPY_MAX_BYTES
    ? { write: null, bytes, key, same }
    : { write: text, bytes, key, same }
}

export type RestoreOffer =
  // No copy, or one this app can't read yet: ask again later.
  | { kind: 'none' }
  // A copy with nothing in it, or the phone's own.
  | { kind: 'settle' }
  | {
      kind: 'offer'
      title: string
      message: string
      cards: CardRow[]
      // Cards the copy has that this app's card data doesn't have yet.
      unknown: string | null
      // Under the cards: what else comes back. None when the copy has no
      // cards: the message says what it holds.
      also: string | null
      // A phone with no cards: Restore or Start fresh.
      restore: string | null
      // A phone with cards: add the copy's others (none when it has them
      // all), or replace them. A copy with no cards: Restore, which adds
      // what's in it and keeps what the phone has.
      add: string | null
      replace: string | null
      confirmReplace: { title: string; message: string; replace: string } | null
      fresh: string
      confirmFresh: { title: string; message: string; fresh: string } | null
      cancel: string
      held: string
    }

const RESTORE_TITLE = 'Welcome back'
const RESTORE_ALSO =
  'Their settings, My spending and your bills come back with them.'
const FRESH_ASK = {
  title: 'Start fresh?',
  message: 'Your wallet in iCloud will be replaced once you change anything.',
  fresh: 'Start fresh',
}
const KEEP_ASK = {
  title: 'Keep these cards?',
  message: 'Your wallet in iCloud will be replaced once you change anything.',
  fresh: 'Keep',
}

// A copy with no cards, in one line: "Your saved settings, My spending and
// your bills are in your iCloud."
function copyHolds(copy: WalletCopyFile): string {
  const parts = [
    ...(copy.wallet !== null || copy.against !== null
      ? ['your saved settings']
      : []),
    ...(Object.keys(copy.spending).length > 0 ? ['My spending'] : []),
    ...(copy.bills.length > 0 ? ['your bills'] : []),
  ]
  const line = listed(parts)
  const verb = parts.length === 1 && parts[0] === 'My spending' ? 'is' : 'are'
  return `${line.charAt(0).toUpperCase()}${line.slice(1)} ${verb} in your iCloud.`
}

const copyCards = (copy: WalletCopyFile) =>
  (copy.wallet?.cards ?? []).filter((h) => names().cards.has(h.id))

// After a reinstall, what the copy in iCloud brings back.
export function restoreOffer(request: {
  wallet?: unknown
  spending?: unknown
  bills?: unknown
  against?: unknown
  copy?: unknown
}): RestoreOffer {
  const read = readCopy(request.copy)
  if (read === null || !read.ok) return { kind: 'none' }
  const { copy } = read
  const all = copy.wallet?.cards ?? []
  const known = copyCards(copy)
  const wallet = walletOf(request.wallet)
  const phone = {
    format: copy.format,
    wallet,
    spending: spendingAmounts(request.spending),
    bills: billPicks(request.bills),
    against: againstOf(request.against),
  }
  const empty =
    copy.wallet === null &&
    Object.keys(copy.spending).length === 0 &&
    copy.bills.length === 0 &&
    copy.against === null
  if (empty || copyContent(copy) === copyContent(phone))
    return { kind: 'settle' }
  const held = heldIds(wallet)
  if (all.length === 0)
    return {
      kind: 'offer',
      title: RESTORE_TITLE,
      message: copyHolds(copy),
      cards: [],
      unknown: null,
      also: null,
      restore: null,
      add: 'Restore',
      replace: null,
      confirmReplace: null,
      fresh: held.size === 0 ? 'Start fresh' : "Keep this phone's cards",
      confirmFresh: held.size === 0 ? FRESH_ASK : KEEP_ASK,
      cancel: 'Cancel',
      held: 'On this phone',
    }
  const fresh = all.filter((h) => !held.has(h.id))
  const unknown = all.length - known.length
  const from = `Your wallet from ${shortDate(copy.saved)} is saved in your iCloud.`
  const base = {
    kind: 'offer' as const,
    title: RESTORE_TITLE,
    cards: [
      ...known.filter((h) => !held.has(h.id)),
      ...known.filter((h) => held.has(h.id)),
    ].map((h) => cardRow(h.id, held)),
    unknown:
      unknown === 0
        ? null
        : `${cardCount(unknown)} ${unknown === 1 ? "isn't" : "aren't"} in the app's card data yet. ${unknown === 1 ? 'It shows' : 'They show'} once the app has newer card data.`,
    also: RESTORE_ALSO,
    cancel: 'Cancel',
    held: 'On this phone',
  }
  if (held.size === 0)
    return {
      ...base,
      message: from,
      restore: 'Restore my wallet',
      add: null,
      replace: null,
      confirmReplace: null,
      fresh: 'Start fresh',
      confirmFresh: FRESH_ASK,
    }
  return {
    ...base,
    message: `${from} This phone has ${cardCount(held.size)} now.`,
    restore: null,
    add: fresh.length === 0 ? null : `Add ${cardCount(fresh.length)}`,
    replace: 'Replace my wallet',
    confirmReplace: {
      title: 'Replace your wallet?',
      message: `${held.size === 1 ? 'The card on this phone and its settings' : `The ${String(held.size)} cards on this phone and their settings`} will be replaced by the ${cardCount(all.length)} from iCloud.`,
      replace: 'Replace',
    },
    fresh: "Keep this phone's cards",
    confirmFresh: KEEP_ASK,
  }
}

export type Restored =
  | {
      ok: true
      wallet: Wallet | null
      spending: Record<string, number>
      bills: BillPick[]
      against: Against | null
    }
  | { ok: false; error: string }

// "Restore my wallet" and "Replace my wallet" put the copy back as it was
// saved; "Add N cards" adds the cards this phone doesn't have, with their
// settings, and keeps what the phone already has wherever both have some.
export function applyRestore(request: {
  wallet?: unknown
  spending?: unknown
  bills?: unknown
  against?: unknown
  copy?: unknown
  mode: 'restore' | 'add' | 'replace'
  today?: string
}): Restored {
  const read = readCopy(request.copy)
  if (read === null || !read.ok)
    return {
      ok: false,
      error:
        "This copy of your wallet can't be read by this version of earnrate.",
    }
  const { copy } = read
  const wallet = walletOf(request.wallet)
  if (request.mode !== 'add' || wallet === null)
    return {
      ok: true,
      wallet: copy.wallet,
      spending: copy.spending,
      bills: copy.bills,
      against: copy.against,
    }
  const c = loaded()
  const held = heldIds(wallet)
  const moved = copy.wallet ?? EMPTY
  const merged = addMoved(c, wallet, moved, request.today ?? localToday())
  const spending = spendingAmounts(request.spending)
  const bills = billPicks(request.bills)
  return {
    ok: true,
    wallet: walletOf({
      ...merged,
      cards: [...wallet.cards, ...moved.cards.filter((h) => !held.has(h.id))],
    }),
    spending: { ...copy.spending, ...spending },
    bills: bills.length > 0 ? bills : copy.bills,
    against: againstOf(request.against) ?? copy.against,
  }
}

export type SentSheet =
  | {
      ok: true
      title: string
      subtitle: string
      // When picks or activations in it have run out since it was sent.
      old: string | null
      rows: NonNullable<WalletHome['sheet']>['rows']
      brandOnly: string[]
      cards: CardRow[]
      // Null when every card is already in My wallet.
      add: string | null
      ask: string
      confirm: string
      cancel: string
    }
  | { ok: false; title: string; message: string; close: string }

// A cheat sheet someone sent (/sheet#s=…), worked out from the link alone.
export function sentSheet(request: {
  wallet?: unknown
  fragment: string
  today?: string
}): SentSheet {
  const c = loaded()
  const today = request.today ?? localToday()
  const decoded = decodeSheet(c, request.fragment)
  if (!decoded.ok) return refusedLink(decoded.message)
  const { link } = decoded
  const held = heldIds(walletOf(request.wallet))
  const sheet = cheatSheet(c, link.wallet, today)
  const adding = link.wallet.cards.filter((h) => !held.has(h.id)).length
  return {
    ok: true,
    title: 'Card cheat sheet',
    subtitle: sheetPictureSubtitle(sheet.quarter),
    old: ranOut(c, link, today) ? RAN_OUT : null,
    // The sender's sheet: its rows don't open answers from this wallet.
    rows: sheetRows(c, sheet).map((r) => ({
      ...r,
      query: null,
      travel: false,
      name: r.cardId === null ? 'None of these cards' : r.name,
      narrowName: r.cardId === null ? 'None of these cards' : r.narrowName,
    })),
    brandOnly: sheet.brandOnly,
    cards: link.wallet.cards.map((h) => cardRow(h.id, held)),
    add:
      adding === 0 ? null : adding === 1 ? 'Add this card' : 'Add these cards',
    ask: askAddText(adding),
    confirm: 'Add',
    cancel: 'Cancel',
  }
}

// The cards a sent sheet names, added by the wallet's usual rules; ones
// already in it stay as they are.
export function addCards(request: {
  wallet?: unknown
  ids: string[]
  today?: string
}): Change {
  const c = loaded()
  const today = request.today ?? localToday()
  let wallet = walletOf(request.wallet)
  for (const id of request.ids) {
    if (heldIds(wallet).has(id) || !names().cards.has(id)) continue
    const result = addToWallet(c, wallet, { id }, today)
    if (!result.ok) return { ok: false, error: result.error }
    wallet = result.wallet
  }
  return { ok: true, wallet, notes: [] }
}

// Tests hand the catalog over directly; the app parses it from the bundle.
export function useCatalog(next: Catalog, version = ''): number {
  ownCatalog = next
  catalog = withOfferChecks(next, version)
  dataVersion = version
  text = null
  shoppingRows = null
  return next.cards.length
}

// The app's stored card data: the catalog as parsed, with its version.
export type StoredCatalog = { version: string; catalog: Catalog }

export function catalogInfo(): { version: string; format: number } {
  return { version: dataVersion, format: CATALOG_FILE_FORMAT }
}

// A downloaded file never has data/perks.yaml's, data/protections.yaml's,
// data/travel-sites.yaml's, data/tax-payments.yaml's, data/bill-prices.yaml's,
// data/country-currencies.yaml's, data/ports.yaml's, data/costco-travel.yaml's
// or data/cruise-lines.yaml's facts. A named bundle wins over a
// stored copy, which wins over the loaded data.
function withBundleFacts(next: Catalog, bundle?: string): Catalog {
  const from =
    bundle === undefined ? null : (JSON.parse(bundle) as StoredCatalog).catalog
  const perks = from?.perks ?? next.perks ?? catalog?.perks
  const protections =
    from?.protections ?? next.protections ?? catalog?.protections
  const travelSites =
    from?.travelSites ?? next.travelSites ?? catalog?.travelSites
  const taxPayments =
    from?.taxPayments ?? next.taxPayments ?? catalog?.taxPayments
  const billPrices = from?.billPrices ?? next.billPrices ?? catalog?.billPrices
  const countryCurrencies =
    from?.countryCurrencies ??
    next.countryCurrencies ??
    catalog?.countryCurrencies
  const ports = from?.ports ?? next.ports ?? catalog?.ports
  const costcoTravel =
    from?.costcoTravel ?? next.costcoTravel ?? catalog?.costcoTravel
  const cruiseLines =
    from?.cruiseLines ?? next.cruiseLines ?? catalog?.cruiseLines
  return {
    ...next,
    cards: appCards(next.cards, perks),
    ...(perks === undefined ? {} : { perks }),
    ...(protections === undefined ? {} : { protections }),
    ...(travelSites === undefined ? {} : { travelSites }),
    ...(taxPayments === undefined ? {} : { taxPayments }),
    ...(billPrices === undefined ? {} : { billPrices }),
    ...(countryCurrencies === undefined ? {} : { countryCurrencies }),
    ...(ports === undefined ? {} : { ports }),
    ...(costcoTravel === undefined ? {} : { costcoTravel }),
    ...(cruiseLines === undefined ? {} : { cruiseLines }),
  }
}

// The app's stored card data, loaded: its bundle's, or a download with the
// bundle's beside it.
export function loadStored(json: string, bundle?: string): number {
  const stored = JSON.parse(json) as StoredCatalog
  return useCatalog(withBundleFacts(stored.catalog, bundle), stored.version)
}

// A catalog file downloaded from earnrate.dev, checked by this engine's own
// schemas and integrity rules. One it can't read, or no newer than the data
// it runs on, throws; one it can is used from then on, and comes back in
// the form the app stores.
export function checkCatalog(json: string, bundle?: string): string {
  const { version, catalog: next } = parseCatalogFile(JSON.parse(json))
  if (dataVersion !== '' && compareDataVersions(version, dataVersion) <= 0) {
    throw new Error(`Card data ${version} is not newer than ${dataVersion}.`)
  }
  const kept = withBundleFacts(next, bundle)
  useCatalog(kept, version)
  return JSON.stringify({ version, catalog: kept } satisfies StoredCatalog)
}

// ---------------------------------------------------------------------------
// Easy mode: two cards and one rule to tell them apart, worked out from the
// same wallet, spending and day as the score. Read-only: the app keeps the
// choice on the phone and hands it back as `accepted`.

import {
  easyModeScreen as easyScreen,
  Mapping as EasyMappingSchema,
  rules as easyRules,
  type EasyModeScreen,
} from './easy-mode.ts'
import { easyWidget as easyWidgetRows, type EasyWidget } from './easy-widget.ts'
import { easyRulesHold } from '../../src/engine/easy-groups.ts'

export type EasyRule = { purchase: string; card: string; art: CardArt }
export type EasyLine = { label: string; value: string }
export type EasyRuleDetail = {
  purchase: string
  card: string
  how: string
  earned: string
  lines: string[]
}
export type EasyDetails = {
  title: string
  totals: EasyLine[]
  gap: { title: string; rows: (EasyLine & { note: string })[] } | null
  rules: EasyRuleDetail[]
  assumptions: EasyLine[]
  notes: string[]
}
type EasyMapping = {
  defaultId: string
  exception?: { cardId: string; keys: readonly string[] }
}
type EasyShown = {
  title: string
  mapping: EasyMapping
  rules: EasyRule[]
  headline: { value: string; label: string }
  amounts: string[]
  scope: string
  spoken: string
  details: EasyDetails
  detailsTitle: string
  spendingTitle: string
}
export type EasyModeText =
  | (EasyShown & {
      kind: 'held'
      action: string | null
      privacy: string
      alternative: { mapping: EasyMapping; text: string; action: string } | null
    })
  | (EasyShown & { kind: 'catalog'; action: string; privacy: string })
  | { kind: 'partial'; prior: string; done: number; total: number }
  | { kind: 'unavailable'; code: string; message: string; savedChoice: boolean }

const EASY = {
  title: 'Easy mode',
  scope: 'U.S. purchases where accepted',
  turnOn: 'Turn on Easy mode',
  privacy:
    'Your choice stays on this iPhone. Card names can appear on your Lock Screen widget.',
  addCards: 'Add my cards',
  preview:
    'Preview only. Nothing is added to your wallet or shown on your Lock Screen.',
  oneCard: 'Preview only. Add another card to turn it on.',
  details: ASSUMES_TITLE,
  spending: 'My spending',
  share: 'of estimated purchase rewards',
  year: 'a year',
  everyRule: 'with every rule',
  newRules: 'Other rules earn more now.',
  useNew: 'Use new rules',
  heldNote:
    'U.S. purchases where accepted, booked direct. Leaves out annual fees, credits and welcome bonuses.',
  heldSitesNote:
    'U.S. purchases where accepted. Leaves out annual fees, credits and welcome bonuses.',
  sites: (sites: string) =>
    `Easy mode books travel direct. Every rule uses ${sites} where it earns more.`,
  catalogNote:
    'U.S. purchases where accepted, booked direct, after annual fees. Leaves out credits and welcome bonuses.',
  storeNote:
    'An answer for one store can pick another card: it counts that store, your credits and caps.',
  methods: {
    flexible: 'Every rule: your best card for each purchase.',
    best: 'Every rule: the best two cards, which beat switching for each purchase.',
    accepted:
      'Every rule: your saved rules, which beat switching for each purchase.',
  },
} as const

const SAVED_CHOICE = new Set([
  'invalid-mapping',
  'missing-card',
  'duplicate-card',
  'invalid-default',
  'unfunded-default',
  'unsupported-exception',
  'uncovered',
])

// A batch's progress goes to the app and back as text, so its checksum
// sees the same JSON whatever order the app keeps keys in.
function priorOf(
  raw: unknown,
): Parameters<typeof easyScreen>[1]['prior'] | undefined {
  if (typeof raw !== 'string') return undefined
  try {
    return JSON.parse(raw) as Parameters<typeof easyScreen>[1]['prior']
  } catch {
    return undefined
  }
}

const wholeNumber = (v: unknown) =>
  typeof v === 'number' && Number.isSafeInteger(v) ? v : undefined

type ShownScreen = Exclude<
  EasyModeScreen,
  { kind: 'unavailable' } | { kind: 'catalog-partial' }
>

function easyRuleDetails(
  plan: ShownScreen['details']['plan'],
  rules: ShownScreen['plan']['rules'],
): EasyRuleDetail[] {
  const { defaultId, exception } = plan.mapping
  const ids = exception ? [exception.cardId, defaultId] : [defaultId]
  return ids.map((id, i) => {
    const parts = plan.allocations.filter((a) => a.cardId === id)
    const bonus = parts.some((a) => a.best.rule !== null)
    const base = parts.some((a) => a.best.rule === null)
    const notes = new Set<string>()
    for (const a of parts) {
      if (a.best.rule?.note) notes.add(a.best.rule.note)
      for (const { intro } of a.best.intro)
        if (intro.note) notes.add(intro.note)
    }
    return {
      purchase: rules[i]?.purchase ?? '',
      card: rules[i]?.cardName ?? '',
      how:
        bonus && base
          ? 'Bonus and base rates'
          : bonus
            ? 'Bonus rate'
            : 'Base rate',
      earned: `${rules[i]?.earned.display ?? ''} ${EASY.year}`,
      lines: [...(rules[i]?.rates ?? []), ...notes],
    }
  })
}

function easyNotes(c: Catalog, screen: ShownScreen): string[] {
  const { details } = screen
  const memberships = details.memberships.map((id) => membershipName(c, id))
  const skipped = [...new Set(details.skipped.map((s) => s.line.label))]
  const comparison = screen.kind === 'held' ? screen.details.comparison : null
  const method = comparison ? EASY.methods[comparison.method] : null
  const sites = comparison?.sites ?? []
  const unknownFees =
    screen.kind === 'catalog' ? screen.details.unknownFeesCount : 0
  return [
    screen.kind === 'catalog'
      ? EASY.catalogNote
      : sites.length
        ? EASY.heldSitesNote
        : EASY.heldNote,
    ...(sites.length ? [EASY.sites(listed(sites))] : []),
    ...(method ? [method] : []),
    ...(memberships.length
      ? [
          `Counts your ${listed(memberships)} ${memberships.length === 1 ? 'membership' : 'memberships'}.`,
        ]
      : []),
    ...(skipped.length ? [`Not counted here: ${listed(skipped)}.`] : []),
    ...(unknownFees
      ? [
          `Leaves out ${String(unknownFees)} ${unknownFees === 1 ? 'card' : 'cards'} whose annual fee isn't on file.`,
        ]
      : []),
    EASY.storeNote,
  ]
}

function easyPointValues(
  c: Catalog,
  plan: ShownScreen['details']['plan'],
): EasyLine[] {
  const values = new Map(
    plan.assumptions
      .map((a) => a.valuation)
      .filter((v) => v.currency !== 'cash')
      .map((v) => [v.currency, v.centsPerUnit]),
  )
  return [...values].map(([id, cents]) => ({
    label: currencyName(c, id),
    value: `${num(cents)}¢ a point`,
  }))
}

function easyShown(
  c: Catalog,
  screen: ShownScreen,
  spending: Spending,
): EasyShown {
  const { mapping } = screen.plan
  const ids = mapping.exception
    ? [mapping.exception.cardId, mapping.defaultId]
    : [mapping.defaultId]
  const rules = screen.plan.rules.map((r, i) => ({
    purchase: r.purchase,
    card: r.cardName,
    art: artOf(ids[i] ?? mapping.defaultId),
  }))
  const rewards = screen.plan.rewards
  const held = screen.kind === 'held' ? screen : null
  const compared = held?.comparison ?? null
  const gapGroups =
    held?.details.comparison?.groups.filter((g) => g.amount !== null) ?? []
  const headline =
    screen.kind === 'catalog'
      ? {
          value: screen.annual.display,
          label:
            screen.annual.kind === 'before-fees'
              ? 'estimated a year before fees'
              : `estimated a year after ${screen.details.fees.display} in fees`,
        }
      : compared
        ? { value: compared.share.display, label: EASY.share }
        : { value: rewards.display, label: `${EASY.year} in purchase rewards` }
  const amounts =
    screen.kind === 'catalog' || !compared
      ? []
      : [
          `${rewards.display} ${EASY.year}`,
          `${compared.reference.display} ${EASY.everyRule}`,
        ]
  const spoken =
    screen.kind === 'catalog'
      ? `${screen.annual.spoken} ${screen.annual.kind === 'before-fees' ? headline.label : `estimated a year after ${screen.details.fees.spoken} in fees`}.`
      : compared
        ? `${compared.share.spoken} ${EASY.share}: ${rewards.spoken} ${EASY.year}, ${compared.reference.spoken} ${EASY.everyRule}.`
        : `${rewards.spoken} ${EASY.year}.`
  const confidence =
    held?.details.comparison?.confidence ?? screen.details.plan.confidence
  const monthly = countedLines(c, spending.lines).reduce(
    (sum, l) => sum + l.monthly,
    0,
  )
  return {
    title: EASY.title,
    mapping,
    rules,
    headline,
    amounts,
    scope: EASY.scope,
    spoken,
    detailsTitle: EASY.details,
    spendingTitle: EASY.spending,
    details: {
      title: EASY.details,
      totals:
        screen.kind === 'catalog'
          ? [
              { label: 'Purchase rewards', value: rewards.display },
              { label: 'Annual fees', value: screen.details.fees.display },
              { label: EASY.title, value: screen.annual.display },
            ]
          : compared
            ? [
                { label: EASY.title, value: rewards.display },
                { label: 'Every rule', value: compared.reference.display },
              ]
            : [{ label: EASY.title, value: rewards.display }],
      gap:
        compared?.gap && gapGroups.length
          ? {
              title: `Where the ${compared.gap.display} comes from`,
              rows: gapGroups.map((g) => ({
                label: g.label,
                value: g.amount?.display ?? '',
                note:
                  g.direction === 'less'
                    ? 'More with Easy mode'
                    : 'More with every rule',
              })),
            }
          : null,
      rules: easyRuleDetails(screen.details.plan, screen.plan.rules),
      assumptions: [
        {
          label: 'Spending',
          value: `${spending.typical ? 'Typical' : 'Yours'}, ${wholeDollars(monthly)} a month`,
        },
        { label: 'Year from', value: shortDate(screen.details.start) },
        { label: 'Confidence', value: capitalize(confidence) },
        ...easyPointValues(c, screen.details.plan),
      ],
      notes: easyNotes(c, screen),
    },
  }
}

// The Easy mode preview, or the saved choice checked against today's wallet.
// With no saved cards it searches every eligible card a batch at a time:
// a `partial` answer goes back as `prior` for the next batch.
export function easyModeScreen(request: {
  wallet?: unknown
  today?: string
  spending?: unknown
  accepted?: unknown
  prior?: unknown
  walletRevision?: unknown
  selectionGeneration?: unknown
}): EasyModeText {
  const c = loaded()
  const today = request.today ?? localToday()
  const spending = spendingOf(request.spending)
  const prior = priorOf(request.prior)
  const walletRevision = wholeNumber(request.walletRevision)
  const selectionGeneration = wholeNumber(request.selectionGeneration)
  const screen = easyScreen(c, {
    wallet: request.wallet ?? null,
    today,
    spending,
    ...(request.accepted == null ? {} : { accepted: request.accepted }),
    ...(prior === undefined ? {} : { prior }),
    catalogVersion: dataVersion,
    ...(walletRevision === undefined ? {} : { walletRevision }),
    ...(selectionGeneration === undefined ? {} : { selectionGeneration }),
  })
  switch (screen.kind) {
    case 'unavailable':
      return {
        kind: 'unavailable',
        code: screen.reason,
        message: screen.message,
        savedChoice: SAVED_CHOICE.has(screen.reason),
      }
    case 'catalog-partial':
      return {
        kind: 'partial',
        prior: JSON.stringify(screen.prior),
        done: screen.prior.next,
        total: screen.prior.total,
      }
    case 'catalog':
      return {
        kind: 'catalog',
        ...easyShown(c, screen, spending),
        action: EASY.addCards,
        privacy: EASY.preview,
      }
    case 'held':
      return {
        kind: 'held',
        ...easyShown(c, screen, spending),
        action: screen.readOnly ? null : EASY.turnOn,
        privacy: screen.readOnly ? EASY.oneCard : EASY.privacy,
        alternative: screen.alternative
          ? {
              mapping: screen.alternative,
              text: EASY.newRules,
              action: EASY.useNew,
            }
          : null,
      }
  }
}

// My wallet's Easy mode row and, with rules on, the sheet's two rules in
// place of its rows. Rules on a card no longer held read as off here at
// once; a wallet that fails its checks keeps Turn off but shows no rules.
// The rest of the check against the wallet is `easyModeScreen`'s.
export type EasyWallet = {
  row: {
    title: string
    subtitle: string
    on: boolean
    turnOff: string | null
    spoken: string
  }
  sheet: {
    title: string
    tag: string
    scope: string
    rules: EasyRule[]
    // `cost` and `fee` only when the best card abroad still costs more in
    // fees than it earns, as the full sheet's row shows it.
    abroad: (EasyRule & { cost: string | null; fee: string | null }) | null
    full: string
    spoken: string
  } | null
}

const EASY_WALLET = {
  title: 'Easy mode',
  on: 'Easy mode · On',
  pair: 'Carry two cards. Remember two rules.',
  one: 'See what one card earns.',
  none: 'See a pair without adding cards.',
  review: (n: number) =>
    n === 1 ? 'Review your rule' : 'Review your two rules',
  turnOff: 'Turn off',
  sheet: 'Cheat sheet',
  full: 'Full cheat sheet',
} as const

export function easyWallet(request: {
  wallet?: unknown
  accepted?: unknown
  today?: string
}): EasyWallet {
  const c = loaded()
  const raw = request.wallet as { cards?: unknown } | null | undefined
  const cards: unknown[] = Array.isArray(raw?.cards) ? raw.cards : []
  const held = cards.length
  const holding = new Set(
    cards.map((card) => (card as { id?: unknown } | null)?.id),
  )
  const parsed = easyMappingOf(request.accepted)
  const mapping =
    parsed &&
    easyRulesHold(c, parsed) &&
    holding.has(parsed.defaultId) &&
    (!parsed.exception || holding.has(parsed.exception.cardId))
      ? parsed
      : null
  if (mapping === null) {
    const subtitle =
      held === 0
        ? EASY_WALLET.none
        : held === 1
          ? EASY_WALLET.one
          : EASY_WALLET.pair
    return {
      row: {
        title: EASY_WALLET.title,
        subtitle,
        on: false,
        turnOff: null,
        spoken: `${EASY_WALLET.title}. ${subtitle}`,
      },
      sheet: null,
    }
  }
  const ids = mapping.exception
    ? [mapping.exception.cardId, mapping.defaultId]
    : [mapping.defaultId]
  const rules = easyRules(c, mapping).map((r, i) => ({
    purchase: r.purchase,
    card: r.cardName,
    art: artOf(ids[i] ?? mapping.defaultId),
  }))
  const review = EASY_WALLET.review(rules.length)
  const row = {
    title: EASY_WALLET.on,
    subtitle: review,
    on: true,
    turnOff: EASY_WALLET.turnOff,
    spoken: `${EASY_WALLET.on}. ${review}`,
  }
  const wallet = WalletSchema.safeParse(request.wallet ?? {})
  if (!wallet.success || walletProblems(wallet.data, c).length > 0)
    return { row, sheet: null }
  const today = request.today ?? localToday()
  const { cardId, label, effectiveReturnPct } = abroadRow(
    c,
    wallet.data,
    today,
    today,
  ).row
  const costs =
    cardId !== null &&
    effectiveReturnPct !== null &&
    costsBelowZero(effectiveReturnPct)
  const fee = cardId === null ? null : cardOf(cardId).foreign_transaction_fee
  const abroad =
    cardId === null
      ? null
      : {
          purchase: label,
          card: names().shortName(cardId),
          art: artOf(cardId),
          cost: costs ? rowFigure(effectiveReturnPct, undefined) : null,
          fee: costs && fee !== 0 ? travelFee(fee).fee : null,
        }
  const shown = abroad ? [...rules, abroad] : rules
  return {
    row,
    sheet: {
      title: EASY_WALLET.sheet,
      tag: EASY_WALLET.title,
      scope: EASY.scope,
      rules,
      abroad,
      full: EASY_WALLET.full,
      spoken: `${EASY_WALLET.sheet}, ${EASY_WALLET.title}. ${EASY.scope}. ${shown.map((r) => `${r.purchase}: ${r.card}`).join('. ')}.${abroad?.cost ? ` ${[abroad.cost, abroad.fee].filter((t) => t !== null).join(', ')}.` : ''}`,
    },
  }
}

function easyMappingOf(raw: unknown): EasyMapping | null {
  const parsed = EasyMappingSchema.safeParse(raw)
  if (!parsed.success) return null
  const { defaultId, exception } = parsed.data
  return exception ? { defaultId, exception } : { defaultId }
}

// Easy mode's part of one widget sheet, for the rows `labels` names,
// through `until`. Not yet written to the widgets' file: the app's debug
// screens and the tests draw it from fixtures.
export type EasyWidgetField = EasyWidget<CardArt>

export function easyWidget(request: {
  accepted?: unknown
  labels?: unknown
  until?: unknown
}): EasyWidgetField | null {
  const mapping = easyMappingOf(request.accepted)
  const labels = z.array(z.string()).safeParse(request.labels)
  const until = IsoDate.safeParse(request.until)
  if (!mapping || !labels.success || !until.success) return null
  const c = loaded()
  const { shortName } = names()
  return easyWidgetRows(c, mapping, labels.data, until.data, (id) => ({
    name: shortName(id),
    short: narrowName(c, id),
    art: artOf(id),
  }))
}

// ---------------------------------------------------------------------------
// Day one: a new card's credits and welcome bonus, set up one tap at a
// time (`day-one.ts`). A preview names any catalog card and saves nothing.

export function dayOneScreen(request: {
  wallet?: unknown
  id: string
  today?: string
  preview?: boolean
  icloud?: boolean
  adds?: unknown
}): DayOneScreen<CardRow> & { reminderCredit: string | null } {
  const wallet = walletOf(request.wallet)
  const today = request.today ?? localToday()
  const screen = dayOneScreenOf(
    loaded(),
    wallet,
    {
      id: request.id,
      today,
      ...(request.preview === undefined ? {} : { preview: request.preview }),
      ...(request.icloud === undefined ? {} : { icloud: request.icloud }),
    },
    (id) => cardRow(id, heldIds(wallet)),
  )
  const scheduled =
    wallet !== null && screen.state === 'held' && screen.pending.length > 0
      ? setupRowReviews(loaded(), wallet, request.adds, today).get(request.id)
      : undefined
  const reminderCredit =
    screen.pending.find((credit) => scheduled?.ids.includes(credit.id))?.id ??
    null
  return { ...screen, reminderCredit }
}

// The one offer after an Add cards batch: each card just added with credits
// to review or a bonus to check, with its own figure (never a sum across
// cards). Null when none of them has anything to set up.
export type DayOneInvitation = {
  title: string
  cards: {
    card: CardRow
    headline: string | null
    line: string
    spoken: string
  }[]
  setUp: string
}

const INVITE = {
  setUp: 'Set it up',
}

const reviewLine = (credits: number, bonus: boolean) => {
  const what = [
    ...(credits > 0
      ? [`${String(credits)} credit${credits === 1 ? '' : 's'}`]
      : []),
    ...(bonus ? ['your welcome bonus'] : []),
  ]
  return `Review ${listed(what)}.`
}

export function dayOneInvitation(request: {
  wallet?: unknown
  ids?: unknown
  today?: string
}): DayOneInvitation | null {
  const wallet = walletOf(request.wallet)
  if (!wallet || !Array.isArray(request.ids)) return null
  const today = request.today ?? localToday()
  const ids = [
    ...new Set(
      request.ids.filter((id): id is string => typeof id === 'string'),
    ),
  ]
  const cards = ids.flatMap((id) => {
    const screen = dayOneScreen({ wallet, id, today })
    if (screen.state !== 'held' || screen.card === null) return []
    const progress = screen.progress
    if (progress === null || progress.done >= progress.total) return []
    const bonus = screen.pending.length < progress.total - progress.done
    const line = reviewLine(screen.pending.length, bonus)
    return [
      {
        card: screen.card,
        headline: screen.headline,
        line,
        spoken: [screen.card.shortName, screen.headline, line]
          .filter((t) => t !== null)
          .join('. '),
      },
    ]
  })
  const [first] = cards
  if (!first) return null
  return {
    title:
      ids.length === 1 && cards.length === 1
        ? `${first.card.shortName} added`
        : `${String(cards.length)} to set up`,
    cards,
    ...INVITE,
  }
}

export function dayOneCredit(request: {
  wallet?: unknown
  edit: DayOneCreditEdit
  today?: string
}): Change {
  return changed(
    dayOneCreditEdit(
      loaded(),
      walletOf(request.wallet),
      request.edit,
      request.today ?? localToday(),
    ),
  )
}

// What the plan's spending says it is: rows the person changed beside
// typical ones are "mixed".
function offerSource(raw: unknown): 'edited' | 'mixed' {
  const rows = monthlyAmounts(raw)
  return rows.some((r) => r.monthly === r.typical) ? 'mixed' : 'edited'
}

export function dayOneOffer(request: {
  wallet?: unknown
  id: string
  today?: string
  preview?: boolean
  opened?: string | null
  draft?: OfferDraft | null
  icloud?: boolean
  spending?: unknown
}): DayOneOffer<CardRow> {
  const wallet = walletOf(request.wallet)
  return dayOneOfferOf(
    loaded(),
    wallet,
    {
      id: request.id,
      today: request.today ?? localToday(),
      ...(request.preview === undefined ? {} : { preview: request.preview }),
      ...(request.opened === undefined ? {} : { opened: request.opened }),
      ...(request.draft === undefined ? {} : { draft: request.draft }),
      ...(request.icloud === undefined ? {} : { icloud: request.icloud }),
      spending: {
        ...spendingOf(request.spending),
        source: offerSource(request.spending),
      },
    },
    (id) => cardRow(id, heldIds(wallet)),
  )
}

export function dayOneOfferSave(request: {
  wallet?: unknown
  id: string
  today?: string
  draft: OfferDraft
  savedBonus?: WalletCard['bonus'] | null
  moveDeadline?: boolean
  preview?: boolean
}): Change | { ok: false; error: string; confirm: true } {
  const result = offerSaveOf(loaded(), walletOf(request.wallet), {
    id: request.id,
    today: request.today ?? localToday(),
    draft: request.draft,
    savedBonus: request.savedBonus ?? null,
    ...(request.moveDeadline === undefined
      ? {}
      : { moveDeadline: request.moveDeadline }),
    ...(request.preview === undefined ? {} : { preview: request.preview }),
  })
  return !result.ok && 'confirm' in result ? result : changed(result)
}

// Each call takes one JSON request and answers with JSON.
const call =
  (f: (request: never) => unknown) =>
  (request: string): string =>
    JSON.stringify(f(JSON.parse(request) as never))

// ---------------------------------------------------------------------------
// Deals

const dealCard = (id: string): DealCard<CardArt> => ({
  id,
  name: names().shortName(id),
  narrowName: narrowName(loaded(), id),
  art: artOf(id),
})

// One share of a bank's page, for the card the person said it's for. `readOn`
// is the day the page was read, which can be before `today`. The app writes
// `deals` over its file only when `ok`.
export function saveDeals(request: {
  deals?: unknown
  share: unknown
  cardId: string
  readOn: string
  wallet?: unknown
  today?: string
}): DealsSaved {
  return saveShare(loaded(), walletOf(request.wallet), {
    deals: request.deals,
    share: request.share,
    cardId: request.cardId,
    readOn: request.readOn,
    today: request.today ?? localToday(),
  })
}

type DealsChanged = { ok: true; deals: DealsFile } | { ok: false }

// "I added it" and Hide deal, and taking either back.
export function editDeal(request: {
  deals?: unknown
  key: string
  edit: DealEdit
}): DealsChanged {
  const file = dealsFile(request.deals)
  return file === null
    ? { ok: false }
    : { ok: true, deals: editDealOf(file, request.key, request.edit) }
}

// After a wallet change: the deals of cards still in it. Only a wallet that
// can be read may remove any, one with no cards included; none given isn't
// an empty one.
export function keepDeals(request: {
  deals?: unknown
  wallet?: unknown
}): DealsChanged {
  const { wallet } = request
  // The schema fills in a missing list as an empty one.
  const listed = (wallet as { cards?: unknown } | null | undefined)?.cards
  const read = WalletSchema.safeParse(wallet)
  const deals =
    read.success &&
    listed !== undefined &&
    (read.data.version ?? 1) <= WALLET_VERSION
      ? keepHeldDeals(read.data, request.deals)
      : null
  return deals === null ? { ok: false } : { ok: true, deals }
}

// The Deals page, My wallet's block and the update sheet's banks. Null when
// the file can't be read.
export function dealsScreen(request: {
  deals?: unknown
  wallet?: unknown
  today?: string
  filter?: DealsFilter
  query?: string
}): DealsScreen<CardArt> | null {
  const file = savedDeals(request.deals)
  if (file === null) return null
  return dealsScreenOf(loaded(), walletOf(request.wallet), file, {
    today: request.today ?? localToday(),
    filter: request.filter ?? 'all',
    query: request.query ?? '',
    card: dealCard,
  })
}

// True when an answer's store has a saved deal, whichever cards it's asked
// for: the app then never keeps the store's name outside the deals file.
export function dealNamedAt(request: {
  query: string
  whole?: boolean
  deals?: unknown
  today?: string
}): boolean {
  const c = loaded()
  const today = request.today ?? localToday()
  const { resolved, asked } = preparePhonePurchase(
    c,
    { query: request.query, whole: request.whole ?? false },
    today,
  )
  return dealNamed(c, request.deals, {
    names: [asked.merchant, resolved.input, request.query],
    merchant: resolved,
    today,
  })
}

// Siri's "Any deals at …". Null when the file can't be read.
export function dealsAtStore(request: {
  query: string
  deals?: unknown
  wallet?: unknown
  today?: string
}): SpokenDeals<CardArt> | null {
  const c = loaded()
  const file = savedDeals(request.deals)
  if (file === null) return null
  const today = request.today ?? localToday()
  const { resolved, asked } = preparePhonePurchase(
    c,
    { query: request.query, whole: true },
    today,
  )
  return spokenDeals(c, walletOf(request.wallet), file, {
    title:
      resolved.source === 'category'
        ? titleOf(c, resolved)
        : resolved.resolvedName,
    names: [asked.merchant, resolved.input],
    merchant: resolved,
    today,
    card: dealCard,
  })
}

const engine = {
  load: loadStored,
  checkCatalog,
  useChecks,
  catalogInfo: () => JSON.stringify(catalogInfo()),
  about: call(about),
  ratingMoment: call(ratingMoment),
  cardFeeCheck: call(cardFeeCheck),
  feeCheckView: call(feeCheckView),
  home: call(home),
  suggest: call(suggest),
  answer: call(answer),
  whoPays: call(whoPaysForPurchase),
  whoPaysQuick: call(whoPaysQuick),
  whoPaysScreen: call(whoPaysScreen),
  whoPaysLink: call(whoPaysLink),
  whoPaysShare: call(whoPaysShare),
  whoPaysPartner: call(whoPaysPartner),
  recordPurchase: call(recordPurchase),
  logPurchase: call(logPurchase),
  foldSpending: call(foldSpending),
  backfillSpending: call((request: Parameters<typeof backfillSpending>[1]) => {
    const c = loaded()
    const kinds = placeKinds(c)
    const categories = new Map(
      [...kinds.quick, ...kinds.more].map((k) => [k.key, k.category]),
    )
    categories.set(EVERYTHING_ELSE, EVERYTHING_ELSE)
    return backfillSpending(c, request, (key) => categories.get(key) ?? null)
  }),
  undoLogged: call(undoLogged),
  matchCard: call(matchCard),
  walletPass: call(walletPass),
  cards: call(cards),
  walletCards: call(walletCards),
  shortNames: call(shortNames),
  addCard: call(addCard),
  removeCard: call(removeCard),
  removal: call(removal),
  setup: call(setup),
  walletHome: call(walletHome),
  walletWorth: call(walletWorth),
  cardSettings: call(cardSettings),
  editCard: call(editCard),
  walletSettings: call(walletSettings),
  mySpending: call(mySpending),
  preview: call(preview),
  applyLogged: call(applyLogged),
  spendingBasis: call(spendingBasis),
  editSettings: call(editSettings),
  pastCards: call(pastCards),
  editPastCards: call(editPastCards),
  cardPage: call(cardPage),
  comparePicker: call(comparePicker),
  compareCards: call(compareCards),
  nextCard: call(nextCard),
  bigPurchase: call(bigPurchase),
  travel: call(travel),
  protection: call(protection),
  bills: call(bills),
  bestSetups: call(bestSetups),
  cardIndex: call(cardIndex),
  bonusRules: call(bonusRulesScreen),
  widgets: call(widgets),
  bonusWidget: call(bonusWidget),
  watch: call(watch),
  watchPrepared: call(watchPrepared),
  watchPurchase: call(watchPurchase),
  watchSettle: call(watchSettle),
  watchCount: call(watchCount),
  watchSaved: call(watchSaved),
  lockPick: call(lockPick),
  shoppingStore: call(shoppingStore),
  shoppingTable: call(shoppingTable),
  brief: call(brief),
  places: () => JSON.stringify(places()),
  nearby: call(nearby),
  nudgeStores: call(nudgeStores),
  arrival: call(arrival),
  arrivals: call(arrivals),
  nudgeTargets: call(nudgeTargets),
  nudgeWatch: call(nudgeWatch),
  nudgeStop: call(nudgeStop),
  reminders: call(reminders),
  notice: call(notice),
  noticeMornings: call(noticeMornings),
  newsMornings: call(newsMornings),
  dealsReminder: call(dealsReminder),
  watchOffer: call(watchOffer),
  offerNews: call(offerNews),
  cardNews: call(cardNews),
  whatChanged: call(whatChanged),
  openLink: call(openLink),
  moveOffer: call(moveOffer),
  applyMove: call(applyMove),
  walletCopy: call(walletCopy),
  restoreOffer: call(restoreOffer),
  applyRestore: call(applyRestore),
  sentSheet: call(sentSheet),
  addCards: call(addCards),
  scoreScratch: call(scoreScratch),
  walletScore: call(walletScore),
  dayOneScreen: call(dayOneScreen),
  dayOneCredit: call(dayOneCredit),
  dayOneInvitation: call(dayOneInvitation),
  dayOneOffer: call(dayOneOffer),
  dayOneOfferSave: call(dayOneOfferSave),
  easyModeScreen: call(easyModeScreen),
  easyWallet: call(easyWallet),
  easyWidget: call(easyWidget),
  saveDeals: call(saveDeals),
  editDeal: call(editDeal),
  keepDeals: call(keepDeals),
  dealsScreen: call(dealsScreen),
  dealsAtStore: call(dealsAtStore),
  dealNamedAt: call(dealNamedAt),
}

;(globalThis as { earnrate?: typeof engine }).earnrate = engine

// ---------------------------------------------------------------------------
// Apple Watch

// What the paired Watch shows from the person's own cards: never a catalog
// answer, and nothing yet sends it. The phone keeps the whole table; the
// Watch gets `compact`.
export function watch(request: {
  wallet?: unknown
  today?: string
  now?: number // ms
  abroad?: boolean
  kinds?: string[]
  store?: WatchStore | null
}) {
  const c = loaded()
  const day = request.today ?? localToday()
  const now = request.now ?? Date.now()
  const abroad = request.abroad === true
  const kinds = placeKinds(c)
  const table = watchTables(c, request.wallet ?? null, day)
  const places = watchPlaces(
    c,
    request.wallet ?? null,
    day,
    { kinds: request.kinds, store: request.store, now, abroad },
    watchPlaceDeps(c, day),
  )
  const compact = watchCompact(table, places, abroad, now, (id) =>
    cardColor(c, id),
  )
  return {
    ...table,
    ...places,
    compact,
    routes: watchRoutes(
      c,
      request.wallet ?? null,
      { ...table, ...places, abroad, compact },
      request.store,
      [...kinds.quick, ...kinds.more],
      { version: dataVersion, now },
    ),
  }
}

function watchPlaceDeps(c: Catalog, day: string) {
  const kinds = placeKinds(c)
  return {
    kinds: [...kinds.quick, ...kinds.more],
    poi: applePoi,
    personal: (wallet: Wallet, asked: PhonePurchaseRequest) =>
      personalRanking(
        c,
        wallet,
        preparePhonePurchase(c, { ...asked, counter: true }, day),
      ),
  }
}

// The most places `watchPrepared` works out: iOS watches at most 20 for an
// app, and store nudges keep one spare.
export const WATCH_PREPARED_MAX = 20

// What `watch` gives for each watched place, worked out in one run while
// the wallet can be read, so an arrival while the phone is locked still
// reaches the Watch: `compact` and `routes` with no Here, and for each
// place the compact and Here's route as if the phone had got there at
// `now` (the app moves `expires` to the real stop's). A place whose Here
// would be empty has a null compact: the one with no Here stands. The app
// keeps it all in memory only, dropped with any wallet or card data change.
export function watchPrepared(request: {
  wallet?: unknown
  today?: string
  now?: number // ms
  abroad?: boolean
  kinds?: string[]
  places?: {
    id: string
    query: string
    kind?: string | null
    exact?: boolean
    merchantId?: string | null // the store its nudge is about
  }[]
}) {
  const c = loaded()
  const day = request.today ?? localToday()
  const now = request.now ?? Date.now()
  const abroad = request.abroad === true
  const wallet = request.wallet ?? null
  const deps = watchPlaceDeps(c, day)
  const asked = [
    ...new Map((request.places ?? []).map((p) => [p.id, p])).values(),
  ].slice(0, WATCH_PREPARED_MAX)
  const stores = asked.map((p): WatchStore => ({
    query: p.query,
    kind: p.kind ?? null,
    exact: p.exact,
    ...(typeof p.merchantId === 'string' ? { merchantId: p.merchantId } : {}),
    seen: now,
  }))
  const table = watchTables(c, wallet, day)
  const { kinds, heres } = watchPlacesEach(
    c,
    wallet,
    day,
    { kinds: request.kinds, stores, now, abroad },
    deps,
  )
  const color = (id: string) => cardColor(c, id)
  const issue = { version: dataVersion, now }
  const compact = watchCompact(table, { kinds, here: null }, abroad, now, color)
  const places: Record<
    string,
    { compact: WatchCompact | null; route: WatchRoute | null }
  > = {}
  asked.forEach((place, i) => {
    const here = heres[i] ?? null
    const shown = watchCompact(table, { kinds, here }, abroad, now, color)
    if (here === null || shown.here === null) {
      places[place.id] = { compact: null, route: null }
      return
    }
    const route =
      watchRoutes(
        c,
        wallet,
        { ...table, everyday: [], kinds: [], here, abroad, compact: shown },
        stores[i],
        deps.kinds,
        issue,
      ).find((r) => r.rowId === 'here') ?? null
    places[place.id] = { compact: shown, route }
  })
  return {
    compact,
    routes: watchRoutes(
      c,
      wallet,
      { ...table, kinds, here: null, abroad, compact },
      null,
      deps.kinds,
      issue,
    ),
    places,
  }
}

// ---------------------------------------------------------------------------
// Apple Watch purchases

// A purchase the Watch sent, checked against the route the phone kept
// under its row's token: a booking request, a pending estimate, review, a
// duplicate or a refusal. Records nothing.
export function watchPurchase(request: {
  event: unknown
  token?: WatchToken | null
  // `generation`: the wallet's, from the last watchSaved
  session: { pairing: string; generation: number }
  wallet?: unknown
  today?: string
  now?: number // ms
  seen?: string[]
  delivery?: WatchDelivery | 'used' | null
}) {
  const c = loaded()
  return checkWatchPurchase(
    c,
    {
      event: request.event,
      token: request.token ?? null,
      session: request.session,
      version: dataVersion,
      wallet: request.wallet ?? null,
      today: request.today ?? localToday(),
      now: request.now ?? Date.now(),
      seen: request.seen ?? [],
      delivery: request.delivery ?? null,
    },
    watchRouteDeps(c),
  )
}

// A pending estimate confirmed on the phone or matched to an exact
// purchase: the one booking it becomes.
export function watchSettle(request: {
  pending: WatchPending
  settle: WatchSettle
  generation: number // the wallet's, from the last watchSaved
  wallet?: unknown
  today?: string
}) {
  const c = loaded()
  return settleWatchEstimate(
    c,
    {
      pending: request.pending,
      settle: request.settle,
      generation: request.generation,
      version: dataVersion,
      wallet: request.wallet ?? null,
      today: request.today ?? localToday(),
    },
    watchRouteDeps(c),
  )
}

// A purchase held for review, confirmed on the phone: the route kept for
// it, checked again now. The booking it becomes, or why it still can't be.
export function watchCount(request: {
  route: WatchRoute
  cents: number
  day: string
  wallet?: unknown
  today?: string
}) {
  const c = loaded()
  return countWatchHeld(
    c,
    {
      route: request.route,
      cents: request.cents,
      day: request.day,
      wallet: request.wallet ?? null,
      today: request.today ?? localToday(),
    },
    watchRouteDeps(c),
  )
}

// After every wallet save: the wallet generation, the Watch tokens issued
// under it and the pending estimates, those from an older one marked stale.
// `replaced`: the save was a move or restore that replaced the wallet, sent
// once its write committed.
export function watchSaved(request: {
  wallet?: unknown
  state?: WatchWalletState | null // the last call's
  tokens?: WatchToken[]
  pending?: WatchPending[]
  replaced?: boolean
}) {
  return watchWalletSaved({
    wallet: request.wallet ?? null,
    state: request.state ?? null,
    tokens: request.tokens ?? [],
    pending: request.pending ?? [],
    replaced: request.replaced === true,
  })
}

function watchRouteDeps(c: Catalog): WatchRouteDeps {
  return {
    route: (wallet, route, day, amount) => {
      const prepared = preparePhonePurchase(
        c,
        {
          query: route.query,
          kind: route.kind,
          kindFrom: route.kindFrom,
          whole: route.whole,
          counter: true,
          today: day,
          amount,
        },
        day,
      )
      return {
        rec: personalRanking(c, wallet, prepared),
        paid: prepared.paid,
      }
    },
  }
}

// ---------------------------------------------------------------------------
// Lock Screen pick

// What an arrival at a store would name, by ids, from what the store nudge
// works out: the saved card's credit there that's ready, else the best card
// by rate.
function arrivalCandidate(
  c: Catalog,
  wallet: Wallet,
  merchant: string,
  resolved: MerchantResolution,
  today: string,
): LockCandidate | null {
  if (resolved.merchantId === null) return null
  const held = walletCreditsAt(
    creditCatalog(c, 'in_store'),
    wallet,
    resolved,
    today,
    'US',
  )[0]
  const { key, until, left } = held?.state ?? {}
  if (held && key && until && left)
    return {
      merchantId: resolved.merchantId,
      cardId: held.cardId,
      credit: { creditId: held.state.credit.id, period: key },
      pct: null,
    }
  const rec = recommend(
    c,
    wallet,
    {
      merchant,
      amount: null,
      channel: null,
      date: today,
      country: 'US',
      payment: null,
    },
    resolved,
    { today, credits: false },
  )
  const top = rec.decision
  return top
    ? {
        merchantId: resolved.merchantId,
        cardId: top.cardId,
        credit: null,
        pct: top.effectiveReturnPct,
      }
    : null
}

// The pick a running shopping trip shows on the Lock Screen at one named
// U.S. store, checked against the person's own answer there; nothing yet
// shows it.
type LockPickRequest = {
  query: string
  merchantId?: string | null // the store the phone matched, when it knows
  kind?: string | null
  kindFrom?: PhonePurchaseRequest['kindFrom']
  creditSaid?: boolean
}

export function lockPick(
  request: LockPickRequest & {
    wallet?: unknown
    today?: string
    abroad?: boolean
  },
): LockPickResult {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = lockWallet(c, request.wallet)
  if (wallet === null) return { pick: null, withheld: 'wallet' }
  if (request.abroad === true) return { pick: null, withheld: 'abroad' }
  return lockPickIn(c, wallet, today, request)
}

// A readable wallet with cards, without checkout labels: a pick names the
// card's product.
function lockWallet(c: Catalog, raw: unknown): Wallet | null {
  const parsed = raw == null ? null : WalletSchema.safeParse(raw)
  const own = parsed?.success ? parsed.data : null
  if (
    own === null ||
    own.cards.length === 0 ||
    walletProblems(own, c).length > 0
  )
    return null
  return {
    ...own,
    cards: own.cards.map(({ checkout_label: _label, ...held }) => held),
  }
}

function lockPickIn(
  c: Catalog,
  wallet: Wallet,
  today: string,
  request: LockPickRequest,
): LockPickResult {
  const prepared = preparePhonePurchase(
    c,
    {
      query: request.query,
      kind: request.kind ?? null,
      kindFrom: request.kindFrom ?? null,
      whole: true,
      counter: true,
    },
    today,
  )
  const id = prepared.resolved.merchantId
  if (
    id === null ||
    (request.merchantId ?? id) !== id ||
    (request.merchantId == null && !namedExactly(c, request.query, id))
  )
    return { pick: null, withheld: 'not-named' }
  const candidate = arrivalCandidate(
    c,
    wallet,
    request.query.trim(),
    prepared.resolved,
    today,
  )
  if (candidate === null) return { pick: null, withheld: 'no-pick' }
  return lockPickFor({
    catalog: c,
    wallet,
    day: today,
    country: prepared.purchase.country,
    candidate,
    rec: personalRanking(c, wallet, prepared),
    shortName: names().shortName,
    ...(request.creditSaid === undefined
      ? {}
      : { creditSaid: request.creditSaid }),
  })
}

// ---------------------------------------------------------------------------
// Lock Screen session table

import { findMerchant } from '../../src/merchants/resolve.ts'
import {
  shoppingKindsOf,
  shoppingTableFor,
  targetStores,
  type ShoppingRow,
  type ShoppingTable,
} from './lock-pick.ts'

let shoppingRows: {
  catalog: Catalog
  key: string
  rows: Map<string, ShoppingRow<CardArt> | null>
} | null = null

// The store a watched place's name is, exactly, or null: no wallet, so it
// works while the phone is locked. A place known by its kind is no store.
const namedStore = (c: Catalog, query: string): string | null => {
  const id = resolvePlace(c, query.trim(), null).merchantId
  return id !== null && namedExactly(c, query, id) ? id : null
}

export function shoppingStore(request: {
  query: string
  kind?: string | null
}): { merchantId: string | null } {
  return {
    merchantId:
      request.kind == null ? namedStore(loaded(), request.query) : null,
  }
}

// Prepare named stores before the wallet locks, including walk-in stores
// that Maps may find only after the shopping hour begins.
export function shoppingTable(request: {
  places?: unknown // { id, query, kind?, muted?, exact? }[]
  targets?: unknown // NudgeTargets as the app saved them
  wallet?: unknown
  today?: string
  zone?: string
  abroad?: boolean
}): ShoppingTable<CardArt> {
  const c = loaded()
  const today = request.today ?? localToday()
  const wallet = lockWallet(c, request.wallet)
  if (wallet === null || request.abroad === true) {
    shoppingRows = null
    return { day: today, places: [], stores: {} }
  }
  const key = JSON.stringify([wallet, today, request.zone], sortedKeys)
  if (shoppingRows?.catalog !== c || shoppingRows.key !== key)
    shoppingRows = { catalog: c, key, rows: new Map() }
  const { rows } = shoppingRows
  const targetIds = new Set(targetStores(request.targets, today))
  const categories = shoppingKindsOf(request.targets)
    .map((kind) => applePoi[kind])
    .filter((id) => id !== undefined)
  const added = (category: string) =>
    categories.some((id) => within(category, id))
  const hourIds = [...c.merchants.overrides, ...c.merchants.seed]
    .filter((merchant) =>
      added(merchant.in_store?.category ?? merchant.category),
    )
    .map((merchant) => merchant.id)
  return shoppingTableFor({
    day: today,
    places: request.places,
    stores: [...targetIds, ...hourIds],
    named: (query) => namedStore(c, query),
    row: (id, watched) => {
      const name = findMerchant(c, id)?.name
      if (name === undefined) return null
      const resolved = resolvePlace(c, name, null)
      if (resolved.merchantId !== id) return null
      const hourOnly = !watched && !targetIds.has(id)
      if (hourOnly && (!added(resolved.category) || !walkIn(c, resolved)))
        return null
      // Table eligibility depends on today's places and targets, so only
      // cache the result after the eligibility checks.
      let row = rows.get(id)
      if (row === undefined) {
        row = shoppingRow(c, wallet, today, id, name, resolved)
        rows.set(id, row)
      }
      return row && { ...row, art: { ...row.art }, keys: { ...row.keys } }
    },
  })
}

function shoppingRow(
  c: Catalog,
  wallet: Wallet,
  today: string,
  id: string,
  name: string,
  resolved: MerchantResolution,
): ShoppingRow<CardArt> | null {
  if (
    protectionFor(resolved.category) === 'car_rental' &&
    arrivalAt(c, wallet, null, name, resolved, today).coverage
  )
    return null
  const { pick } = lockPickIn(c, wallet, today, { query: name, merchantId: id })
  if (pick === null) return null
  const { keys, store, line, limit } = pick
  return { store, name: pick.name, art: artOf(keys.cardId), line, limit, keys }
}

// ---------------------------------------------------------------------------
// Welcome-bonus widget

import {
  bonusWidgetDays,
  type BonusWidgetDay,
  type BonusWidgetRow,
} from './bonus-widget.ts'

export type BonusWidgetEntry = BonusWidgetRow<CardArt>
export type BonusWidget = {
  title: string
  // Each morning's bonuses, today first; none when nothing is tracked.
  days: BonusWidgetDay<CardArt>[]
  empty: WidgetEmpty
}

// Progress toward each tracked welcome bonus, for the Home Screen and Lock
// Screen: the soonest deadline first, then a met one until it posts.
export function bonusWidget(request: {
  wallet?: unknown
  today?: string
}): BonusWidget {
  const c = loaded()
  return {
    title: 'Welcome bonus',
    days: bonusWidgetDays(
      c,
      walletOf(request.wallet),
      request.today ?? localToday(),
      (id) => ({
        name: narrowName(c, id),
        fullName: names().shortName(id),
        art: artOf(id),
      }),
    ),
    empty: {
      text: 'Track a welcome bonus in earnrate',
      short: 'No bonus tracked',
    },
  }
}
