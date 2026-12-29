import {
  byAmount,
  categoryResolution,
  likelyName,
  resolveMerchantById,
  resolvePlace,
} from '../merchants/resolve.ts'
import type { Cap, Card, Credit, PaymentMethod, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { checkoutChannel, pickupUnsure } from './checkout-channel.ts'
import { creditCovers, creditPerYear, liveCredits } from './credits.ts'
import { notBackdatedNote } from './dated-actions.ts'
import { creditKind, perkOpen, perksAt } from './checkout.ts'
import {
  catalogProtections,
  protectionCategory,
  type ProtectionNote,
} from './protections.ts'
import {
  amountUpgrade,
  evaluateCard,
  acceptanceIn,
  paymentUpgrade,
  purchaseContext,
} from './evaluate.ts'
import { creditName } from './rule-text.ts'
import {
  ifMemberLines,
  membershipNeeded,
  missingMembership,
  membershipsAssumed,
  paidMemberships,
  pickRate,
  placedAmong,
  withYourText,
} from './memberships.ts'
import { choicePeriod, periodKey } from './periods.ts'
import {
  foreignFeeFor,
  isForeign,
  placedPurchase,
  noteOnlyAssumptions,
  recommend,
} from './recommend.ts'
import { membershipsUsed } from './setup.ts'
import { optionName } from './rule-text.ts'
import {
  activationAsOf,
  activationClosed,
  activationLine,
  amountUnknownText,
  capitalize,
  autoPayText,
  cashLikeNote,
  bookedAsText,
  bookedDirectText,
  capSentence,
  categoryNote,
  categoryAs,
  purchaseScope,
  categoryUnranked,
  codesAs,
  LIKELY_ANSWER,
  PICKUP_ASSUMPTION,
  likeAssumption,
  merchantCodeText,
  creditBack,
  creditThen,
  NETWORK_SHORT,
  perkCardsText,
  shortCardName,
  creditTerms,
  earnText,
  onlineAssumption,
  paidText,
  PAYMENT_PHRASES,
  paymentUnknownText,
  pct,
  pickCondition,
  pointValuesText,
  type CreditSetup,
  siteInsteadText,
  TRAVEL_SITES_ASSUMPTION,
  unknownStoreExploreWarning,
  placeAssumption,
  placeUnread,
  ACCEPTANCE_UNCHECKED,
  foreignFeeAssumption,
} from './text.ts'
import type {
  Channel,
  ExcludedCard,
  MerchantResolution,
  Purchase,
  RankedCard,
  Recommendation,
} from './types.ts'
import { cardValuation, pooledNotes, unpooledNotes } from './valuation.ts'
import { byAcceptance, EPSILON } from './compare.ts'
import { namedBy } from './named.ts'
import { namedElsewhere, namedOnlyText } from './named-companies.ts'
import {
  assumedBooking,
  bookedThroughAssumptions,
  otherBookingLines,
  siteCreditLines,
  travelSiteOf,
  type OtherBooking,
} from './travel-sites.ts'
import { termQuote } from './gift-cards.ts'
import { afterIrsFee } from './irs-fee.ts'
import { supportingQuote } from './quotes.ts'
import {
  isOtherTax,
  taxFeeLines,
  taxPaidAtHome,
  unknownFeeText,
  type TaxNet,
} from './tax-payments.ts'

export type CardFilters = {
  kind: 'any' | 'cash' | 'points'
  business: boolean // business cards instead of personal ones
  noAnnualFee: boolean
  // Only cards whose foreign transaction fee is on file as none.
  noForeignFee?: boolean
  issuer: string | null
  includeClosed: boolean // cards the bank no longer takes applications for
}

export const ALL_PERSONAL_CARDS: CardFilters = {
  kind: 'any',
  business: false,
  noAnnualFee: false,
  issuer: null,
  includeClosed: false,
}

// Whether the filters leave out some of the personal cards still taking
// applications, so a list from them isn't "from every card".
export const narrowsCards = (filters: CardFilters): boolean =>
  filters.kind !== 'any' ||
  filters.business ||
  filters.noAnnualFee ||
  filters.noForeignFee === true ||
  filters.issuer !== null

export function matchesFilters(card: Card, filters: CardFilters): boolean {
  if (card.business !== filters.business) return false
  if (!filters.includeClosed && card.applications_closed !== undefined)
    return false
  if (filters.noAnnualFee && card.annual_fee !== 0) return false
  if (filters.noForeignFee === true && card.foreign_transaction_fee !== 0)
    return false
  if (filters.issuer !== null && card.issuer !== filters.issuer) return false
  const isCash = card.currency === 'cash'
  if (filters.kind === 'cash' && !isCash) return false
  if (filters.kind === 'points' && isCash) return false
  return true
}

export type Picks = Record<string, string[]> // choice id → option ids

// A card as its holder would set it up for the best result: the given picks,
// every activation done, and no cap used yet. The anniversary is `date`, so a
// cardmember-year cap starts fresh.
export function idealHolding(
  card: Card,
  date: string,
  picks: Picks = {},
): WalletCard {
  const period = choicePeriod(card) ?? 'calendar_year'
  return {
    id: card.id,
    anniversary: date.slice(5),
    cap_usage: {},
    activated: card.rules
      .filter((r) => r.requires?.activation === true)
      .map((r) => r.id),
    ...(Object.keys(picks).length > 0
      ? { chosen: { period: periodKey(period, date, null) ?? '', picks } }
      : {}),
  }
}

export type ExploreEntry = RankedCard & {
  issuer: string
  network: Card['network']
  annualFee: number | null
  firstYearFee: number | null
  picks: Picks
  requirements: Requirements
  conditions: string[] // the requirements in words
  evidence: { quote: string; url: string } | null
  // Higher returns with a membership this card's rules ask for, best first.
  withMembership: { membership: string; effectiveReturnPct: number }[]
  // The membership the card itself needs, unless the person has it or the
  // purchase implies it (shopping at Costco).
  needsMembership: string | null
  // Its rate needs an activation whose deadline has passed: ranked after
  // every card anyone can still use.
  activationClosed: boolean
}

// What earning the ranked rate takes.
export type Requirements = {
  pick: {
    choice: string
    options: string[]
    period: Card['choices'][number]['period']
    automatic: boolean
  } | null
  activation: string | null // the rule id to activate
  membership: string | null
  cap: {
    amount: number
    period: Cap['period']
    thenRate: number
    currency: string
  } | null
}

// A card with a statement credit at this store, shown ahead of the ranking:
// "$75 back each quarter, then 1x Amex Membership Rewards". Only for a store
// itself, never for a kind of purchase.
export type CreditPick = {
  cardId: string
  cardName: string
  issuer: string
  network: Card['network']
  annualFee: number | null
  firstYearFee: number | null
  creditId: string
  name: string // what the credit is for: "Lululemon"
  called: string | null // the bank's name for it: "Uber Cash"
  checkout: boolean // taken off at checkout, not paid back later
  // Spent with any card on this network, not just this one (Uber Cash).
  anyCard: string | null
  amount: number // dollars each period
  period: Credit['period']
  enroll: boolean // the cardholder must enroll first
  setup: CreditSetup // in the bank's word: enroll, or activate
  note: string | null
  back: string // "$75 back each quarter"
  terms: string // " with a purchase of $500 or more", or ""

  earn: string // what the purchase earns too: "1x Amex Membership Rewards"
  text: string // the two together
  evidence: { quote: string; url: string } | null
}

export type Exploration = {
  filtered: boolean
  merchant: MerchantResolution
  categoryNote: string | null
  // A federal tax's headline for a pick and its note without the figure,
  // for a surface that shows the first card as a pick; `categoryNote` keeps
  // the figure for a ranking alone.
  taxNet: TaxNet | null
  credits: CreditPick[]
  // Perks at this store some cards include, worth no set dollars (DashPass):
  // never ranked, one line each naming the cards.
  perks: { perkId: string; name: string; cardIds: string[]; text: string }[]
  // For a phone bill or a car rental: the ranked cards with cell phone
  // protection or rental car coverage, in ranking order, one line per kind
  // of coverage. Never ranked.
  protections: ProtectionNote[]
  ranked: ExploreEntry[]
  // Cards that need a membership the person hasn't given (Verizon Visa),
  // ranked as for a member: out of `ranked`, and named after it.
  membersOnly: ExploreEntry[]
  excluded: ExcludedCard[]
  assumptions: string[]
  warnings: string[]
  // With the payment unknown: ways of paying that would put a card at the
  // top, the same ones the assumptions name.
  ifPaying: {
    cardId: string
    cardName: string
    payment: PaymentMethod
    earn: string
  }[]
  // Unchecked acceptance and, with `travelSites`, alternative bookings.
  notes?: string[]
}

export type ExploreQuery = {
  merchant: string | null
  category: string | null // used when merchant is null
  amount: number | null
  channel: Channel | null
  date: string
  country?: string // where the purchase is made; default US
  payment?: PaymentMethod | null // how it's paid; default unknown
}

export type ExploreOptions = {
  today?: string
  filters: CardFilters
  memberships: string[] // the ones the person has; none assumed otherwise
  valuations: Wallet['valuations']
  // Currencies valued at the person's own saved values: the point values
  // line marks them.
  savedValues?: readonly string[]
  // The cards the person holds: a card ranked here that combines its points
  // through one of them is valued as it would be in their wallet.
  heldCards?: readonly WalletCard[]
  // Count each card's own travel site for a kind of travel
  // (`RecommendOptions.travelSites`).
  travelSites?: boolean
}

function walletOf(
  held: WalletCard,
  options: Pick<ExploreOptions, 'memberships' | 'valuations'>,
): Wallet {
  return {
    valuations: options.valuations,
    memberships: options.memberships,
    cards: [held],
  }
}

// One option per choice is enough to cover a single purchase, so each choice
// is tried option by option, keeping a pick only when it raises the rate.
function bestPicksForPurchase(
  catalog: Catalog,
  card: Card,
  merchant: MerchantResolution,
  purchase: Purchase,
  options: ExploreOptions,
): Picks {
  const picks: Picks = {}
  const rateWith = (p: Picks) => {
    const held = idealHolding(card, purchase.date, p)
    const ctx = purchaseContext(
      catalog,
      walletOf(held, options),
      merchant,
      merchant.category,
      purchase,
    )
    return evaluateCard(card, held, ctx).best.rate
  }
  for (const choice of card.choices) {
    let best = rateWith(picks)
    for (const option of Object.keys(choice.options)) {
      const trial = { ...picks, [choice.id]: [option] }
      const rate = rateWith(trial)
      if (rate > best + EPSILON) {
        best = rate
        picks[choice.id] = [option]
      }
    }
  }
  return picks
}

const NO_REQUIREMENTS: Requirements = {
  pick: null,
  activation: null,
  membership: null,
  cap: null,
}

// The pick a rule on one kind of purchase needs, if any.
function pickBehind(card: Card, rule: Rule): Requirements['pick'] {
  const choice = card.choices.find((c) => c.id === rule.match.choice)
  if (!choice) return null
  return {
    choice: choice.id,
    options: Object.entries(choice.options).flatMap(([id, o]) =>
      o.categories.some((c) => rule.match.categories?.includes(c)) ? [id] : [],
    ),
    period: choice.period,
    automatic: choice.automatic === true,
  }
}

function requirementsFor(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  wallet: Wallet,
  merchant: MerchantResolution,
  purchase: Purchase,
  alsoHeld: readonly WalletCard[] = [],
): Requirements {
  const ctx = purchaseContext(
    catalog,
    wallet,
    merchant,
    merchant.category,
    purchase,
  )
  const { best } = evaluateCard(card, held, ctx)
  const rule = best.rule
  if (!rule) return NO_REQUIREMENTS
  const choiceId = rule.match.choice
  const choice = card.choices.find((c) => c.id === choiceId)
  const picked =
    choiceId === undefined ? undefined : held.chosen?.picks[choiceId]
  const cap = best.cap?.cap
  return {
    pick:
      choice && picked
        ? {
            choice: choice.id,
            options: picked,
            period: choice.period,
            automatic: choice.automatic === true,
          }
        : null,
    activation: rule.requires?.activation === true ? rule.id : null,
    membership: rule.requires?.membership ?? null,
    cap: cap
      ? {
          amount: cap.amount,
          period: cap.period,
          thenRate: best.afterCap ?? cap.then_rate,
          currency: cardValuation(catalog, wallet, card, alsoHeld).currency,
        }
      : null,
  }
}

function closedActivation(card: Card, r: Requirements, date: string): boolean {
  const rule = card.rules.find((x) => x.id === r.activation)
  return rule !== undefined && activationClosed(rule, date)
}

export function activationCondition(
  catalog: Catalog,
  card: Card,
  id: string,
  date: string,
): string {
  const issuer =
    catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer
  const rule = card.rules.find((r) => r.id === id)
  const line = activationLine(issuer, rule ?? {}, date)
  const note = rule && notBackdatedNote(catalog, card, rule.rate)
  return note ? `${line}. ${capitalize(note)}` : line
}

function conditionsText(
  catalog: Catalog,
  card: Card,
  r: Requirements,
  purchaseDate: string,
  activationDate: string,
): string[] {
  const conditions: string[] = []
  if (r.pick) {
    // The membership's own line below says the tier.
    const { rate } = pickRate(
      catalog,
      card,
      r.pick.choice,
      r.membership === null ? [] : [r.membership],
      purchaseDate,
    )
    conditions.push(
      `${pickCondition({ pick: card.choices.find((c) => c.id === r.pick?.choice)?.pick ?? 1, ...r.pick }, r.pick.options.map((o) => optionName(catalog, card, r.pick?.choice ?? '', o)).join(' or '), rate)}.`,
    )
  }
  if (r.activation !== null)
    conditions.push(
      `${activationCondition(catalog, card, r.activation, activationDate)}.`,
    )
  if (r.membership !== null)
    conditions.push(withYourText(catalog, r.membership))
  if (r.cap) {
    conditions.push(
      `${capSentence(r.cap, earnText(catalog, r.cap.thenRate, r.cap.currency))}.`,
    )
  }
  return conditions
}

function membershipUpgrades(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  merchant: MerchantResolution,
  purchase: Purchase,
  options: ExploreOptions,
  current: number,
): ExploreEntry['withMembership'] {
  const upgrades: ExploreEntry['withMembership'] = []
  for (const membership of membershipsUsed(card)) {
    if (options.memberships.includes(membership)) continue
    const wallet = walletOf(held, {
      ...options,
      memberships: [...options.memberships, membership],
    })
    const ctx = purchaseContext(
      catalog,
      wallet,
      merchant,
      merchant.category,
      purchase,
    )
    const fee = foreignFeeFor(catalog, card, purchase)
    const pct =
      evaluateCard(card, held, ctx).best.rate *
        cardValuation(catalog, wallet, card, options.heldCards).centsPerUnit -
      fee
    if (pct > current + EPSILON)
      upgrades.push({ membership, effectiveReturnPct: pct })
  }
  return upgrades.sort((a, b) => b.effectiveReturnPct - a.effectiveReturnPct)
}

// A secured card takes a deposit, so on a tie an ordinary card is named first.
// Every one's id ends this way; a test holds the catalog to it.
const isSecured = (cardId: string) => cardId.endsWith('-secured')

export function compareExplored(a: ExploreEntry, b: ExploreEntry): number {
  if (a.activationClosed !== b.activationClosed)
    return a.activationClosed ? 1 : -1
  const byReturn = b.effectiveReturnPct - a.effectiveReturnPct
  if (Math.abs(byReturn) > EPSILON) return byReturn
  const byFee = (a.annualFee ?? Infinity) - (b.annualFee ?? Infinity)
  if (byFee !== 0) return byFee
  const byConditions = a.conditions.length - b.conditions.length
  if (byConditions !== 0) return byConditions
  const bySecured = Number(isSecured(a.cardId)) - Number(isSecured(b.cardId))
  if (bySecured !== 0) return bySecured
  return byAcceptance(a.network, b.network) || a.cardId.localeCompare(b.cardId)
}

// Ranks every card in the catalog that passes the filters for one purchase,
// each set up at its best: the pick that covers it, activated, cap unused.
// The card as the person holds it, whose credits it then lists, or null.
type HeldAs = (cardId: string) => WalletCard | null

export function exploreCards(
  catalog: Catalog,
  query: ExploreQuery,
  asOptions: ExploreOptions,
  resolved?: MerchantResolution,
): Exploration {
  const given =
    resolved ??
    (query.merchant !== null
      ? resolvePlace(catalog, query.merchant, query.channel)
      : categoryResolution(catalog, query.category ?? 'other', query.channel))
  const options = given.giftCard
    ? { ...asOptions, travelSites: false }
    : asOptions
  const heldAs: HeldAs = (id) =>
    options.heldCards?.find((h) => h.id === id) ?? null
  const activationDate = activationAsOf(query.date, options.today)
  const checkout = checkoutChannel(catalog, query, given)
  const assumed = options.travelSites
    ? assumedBooking(catalog, checkout.merchant)
    : null
  const atAmount = byAmount(
    catalog,
    assumed?.booking ?? checkout.merchant,
    query.amount,
  )
  const purchase: Purchase = taxPaidAtHome(
    {
      merchant: atAmount.input,
      amount: query.amount,
      channel: checkout.channel,
      date: query.date,
      ...placedPurchase({ country: query.country ?? 'US' }, atAmount),
      payment: query.payment ?? null,
    },
    atAmount.category,
  )
  const { merchant, unchecked } = acceptanceIn(atAmount, purchase.country)
  if (categoryUnranked(catalog, merchant.category))
    return {
      merchant,
      filtered: narrowsCards(options.filters),
      categoryNote: categoryNote(catalog, merchant.category),
      taxNet: null,
      credits: [],
      perks: [],
      protections: [],
      ranked: [],
      membersOnly: [],
      excluded: [],
      assumptions: noteOnlyAssumptions(catalog, merchant),
      warnings: [],
      ifPaying: [],
    }
  const ranked: ExploreEntry[] = []
  const bookedAs: (NonNullable<Recommendation['bookedAs']>[number] & {
    cardName: string
  })[] = []
  const ifPaid = new Map<string, PaidUpgrade>()
  const ifLarger = new Map<string, LargerUpgrade>()
  const ifNamed: { returnPct: number; text: string }[] = []
  const excluded: ExcludedCard[] = []
  // A Costco purchase means a Costco member: no membership to point out.
  const members = paidMemberships(catalog, {
    memberships: options.memberships,
    merchantIds: [merchant.merchantId],
  })

  // Whether a pickup order changes anything is asked of the whole ranking,
  // not of each card.
  const ordinary = { ...merchant }
  delete ordinary.pickup

  for (const card of catalog.cards) {
    if (!matchesFilters(card, options.filters)) continue
    const picks = bestPicksForPurchase(
      catalog,
      card,
      merchant,
      purchase,
      options,
    )
    const held = idealHolding(card, query.date, picks)
    const wallet = walletOf(held, options)
    const rec = recommend(catalog, wallet, purchase, ordinary, {
      today: options.today ?? query.date,
      credits: false,
      ...(options.heldCards ? { poolWith: options.heldCards } : {}),
      ...(options.travelSites ? { travelSites: true } : {}),
    })
    const top = rec.ranked[0]
    if (!top) {
      excluded.push(...rec.excluded)
      continue
    }
    // Rewards spendable only at another brand never rank here.
    if (top.brandOnly) continue
    if (options.travelSites)
      for (const b of rec.bookedAs ?? [])
        bookedAs.push({ ...b, cardName: top.cardName })
    // A rate through the card's own travel site is that booking's.
    const at =
      (top.through &&
        resolveMerchantById(
          catalog,
          top.through.merchantId,
          purchase.channel,
        )) ||
      merchant
    const requirements = requirementsFor(
      catalog,
      card,
      held,
      wallet,
      at,
      purchase,
      options.heldCards,
    )
    const paid = paymentUpgrade(
      card,
      held,
      purchaseContext(catalog, wallet, at, at.category, purchase),
      top.rate,
    )
    const larger = amountUpgrade(
      card,
      held,
      purchaseContext(catalog, wallet, at, at.category, purchase),
      top.rate,
    )
    if (larger)
      ifLarger.set(card.id, {
        amount: larger.amount,
        earn: earnText(catalog, larger.nominalRate, top.currency),
        standard: earnText(catalog, top.rate, top.currency),
        returnPct: larger.rate * top.centsPerUnit - (top.foreignFee ?? 0),
      })
    const elsewhere = namedElsewhere(
      card,
      held,
      purchaseContext(catalog, wallet, at, at.category, purchase),
      top.rate,
    )
    if (elsewhere && missingMembership(card, members) === null)
      ifNamed.push({
        returnPct: elsewhere.rate * top.centsPerUnit - (top.foreignFee ?? 0),
        text: [
          namedOnlyText(
            catalog,
            card,
            shortCardName(card.name),
            elsewhere.rule,
          ),
          ...conditionsText(
            catalog,
            card,
            { ...NO_REQUIREMENTS, pick: pickBehind(card, elsewhere.rule) },
            query.date,
            query.date,
          ),
        ].join(' '),
      })
    // How it's paid doesn't make betting or crypto a purchase that earns.
    if (paid && merchant.cashLike === undefined)
      ifPaid.set(card.id, {
        payment: paid.payment,
        earn: earnText(catalog, paid.nominalRate, top.currency),
        standard: earnText(catalog, top.rate, top.currency),
        returnPct: paid.rate * top.centsPerUnit - (top.foreignFee ?? 0),
      })
    const payment = card.rules.find((r) => r.id === top.matchedRule)?.requires
      ?.payment
    // A credit at its travel site is said on its line, never ranked on.
    const siteCredit = top.through
      ? siteCreditLines(
          catalog,
          card,
          heldAs(card.id),
          shortCardName(card.name),
          top.through.merchantId,
          query.date,
          purchase.country,
        )
      : null
    const evidenceRule = top.matchedRule ?? 'base_rate'
    const evidence =
      termQuote(catalog, at, card.id, top.matchedRule) ??
      supportingQuote(catalog, card, evidenceRule, {
        merchantId: at.merchantId,
        category: at.category,
      })
    ranked.push({
      ...top,
      issuer: card.issuer,
      network: card.network,
      annualFee: card.annual_fee ?? null,
      firstYearFee: card.first_year_fee ?? null,
      picks,
      requirements,
      conditions: [
        ...(top.reminder === undefined ? [] : [top.reminder]),
        ...(siteCredit ? [siteCredit.note] : []),
        ...conditionsText(
          catalog,
          card,
          requirements,
          query.date,
          activationDate,
        ),
        ...(payment === undefined ? [] : [`Paid ${PAYMENT_PHRASES[payment]}.`]),
        ...membershipNeeded(catalog, card, members),
      ],
      evidence: evidence ? { quote: evidence.quote, url: evidence.url } : null,
      needsMembership: missingMembership(card, members),
      activationClosed: closedActivation(card, requirements, activationDate),
      withMembership: membershipUpgrades(
        catalog,
        card,
        held,
        at,
        purchase,
        options,
        top.effectiveReturnPct,
      ),
    })
  }
  const open = ranked
    .filter((e) => e.needsMembership === null)
    .sort(compareExplored)
  const others = (assumed?.others ?? []).map((other) => ({
    other,
    ranked: exploreCards(catalog, query, options, other.merchant).ranked,
  }))
  const leads = tieLeader(open, others)
  if (leads > 0) open.unshift(...open.splice(leads, 1))
  const membersOnly = ranked
    .filter((e) => e.needsMembership !== null)
    .sort(compareExplored)

  const notes = options.travelSites
    ? [
        ...travelSiteNotes(catalog, merchant, open, bookedAs),
        ...otherBookingNotes(catalog, open[0], others),
      ]
    : []
  if (unchecked) notes.push(ACCEPTANCE_UNCHECKED)
  // Cards that would be among the ones shown at a company their bank names.
  const last = topRanked(open, SHOWN).at(-1)?.effectiveReturnPct ?? 0
  notes.push(
    ...ifNamed.flatMap((n) => (n.returnPct > last + EPSILON ? [n.text] : [])),
  )
  const namesDecide =
    merchant.source === 'category' &&
    ifNamed.some(
      (n) => n.returnPct > (open[0]?.effectiveReturnPct ?? 0) + EPSILON,
    )
  const first = open[0]
  const taxFee = first
    ? taxFeeLines(
        catalog,
        merchant,
        {
          id: first.cardId,
          name: shortCardName(first.cardName),
          business:
            catalog.cards.find((c) => c.id === first.cardId)?.business === true,
          returnPct: first.effectiveReturnPct,
        },
        purchase.amount,
        first.earned,
      )
    : null

  return {
    merchant,
    filtered: narrowsCards(options.filters),
    categoryNote:
      taxFee?.note ??
      (isOtherTax(merchant)
        ? null
        : categoryNote(catalog, merchant.category, open)),
    taxNet: taxFee?.net ?? null,
    credits: creditPicks(
      catalog,
      merchant,
      open,
      heldAs,
      query.date,
      purchase.country,
    ),
    perks: storePerks(catalog, merchant, open, query.date),
    protections: catalogProtections(
      catalog,
      protectionCategory(catalog, merchant),
      open.map((e) => ({ cardId: e.cardId, name: shortCardName(e.cardName) })),
      purchase.country,
    ),
    ranked: open,
    membersOnly,
    excluded,
    assumptions: [
      ...exploreAssumptions(
        catalog,
        merchant,
        open,
        options,
        purchase,
        ifPaid,
        ifLarger,
        pickupUnsure(
          catalog,
          query,
          merchant,
          open[0],
          (online) =>
            exploreCards(
              catalog,
              { ...query, channel: 'online' },
              asOptions,
              online,
            ).ranked[0],
        ),
        namesDecide,
      ),
      ...(checkout.assumption ? [checkout.assumption] : []),
      ...siteCreditAssumptions(
        catalog,
        open,
        heldAs,
        query.date,
        purchase.country,
      ),
      ...(taxFee ? [taxFee.assumption] : []),
    ],
    warnings: exploreWarnings(catalog, merchant),
    ifPaying: paidAtTop(open, ifPaid).map(({ entry, paid }) => ({
      cardId: entry.cardId,
      cardName: entry.cardName,
      payment: paid.payment,
      earn: paid.earn,
    })),
    ...((options.travelSites || notes.length > 0) && { notes }),
  }
}

type OtherRanking = { other: OtherBooking; ranked: ExploreEntry[] }

// A bare site answered as one kind of its bookings: among cards that tie
// at the top there, the first in the site's order of bookings that's also
// the best card for another of them leads (Collin's call, 2026-12-12).
// Its place in `open`, or -1 to leave the order as it is.
function tieLeader(open: ExploreEntry[], others: OtherRanking[]): number {
  const top = open[0]
  if (!top) return -1
  for (const { ranked } of others) {
    const best = ranked[0]
    const at = open.findIndex((e) => e.cardId === best?.cardId)
    const tied = open[at]
    if (
      tied &&
      !tied.activationClosed &&
      Math.abs(tied.effectiveReturnPct - top.effectiveReturnPct) <= EPSILON
    )
      return at
  }
  return -1
}

// "If you book flights through Capital One Travel, Chase Sapphire Preferred
// earns 2%.": the other kinds of booking at the site where another card
// earns more than the pick, or the best card earns another rate than the
// headline's, so the lines never leave a kind to be read at the wrong rate.
function otherBookingNotes(
  catalog: Catalog,
  top: ExploreEntry | undefined,
  others: OtherRanking[],
): string[] {
  if (!top) return []
  return otherBookingLines(
    others.flatMap(({ other, ranked }) => {
      const best = ranked[0]
      if (!best) return []
      const picked = ranked.find((e) => e.cardId === top.cardId)
      const beats =
        best.effectiveReturnPct > (picked?.effectiveReturnPct ?? 0) + EPSILON
      if (
        !beats &&
        Math.abs(best.effectiveReturnPct - top.effectiveReturnPct) <= EPSILON
      )
        return []
      const lead = beats || !picked ? best : picked
      return [
        {
          other,
          card: shortCardName(lead.cardName),
          cardId: lead.cardId,
          rule: catalog.cards
            .find((c) => c.id === lead.cardId)
            ?.rules.find((r) => r.id === lead.matchedRule),
          pct: lead.effectiveReturnPct,
        },
      ]
    }),
  )
}

// The top pick's rate needs its travel site and a credit there pays part of
// a booking: its rate is counted on the whole of it.
function siteCreditAssumptions(
  catalog: Catalog,
  open: ExploreEntry[],
  heldAs: HeldAs,
  date: string,
  country: string,
): string[] {
  const top = open[0]
  const card = catalog.cards.find((c) => c.id === top?.cardId)
  if (!top?.through || !card) return []
  const lines = siteCreditLines(
    catalog,
    card,
    heldAs(card.id),
    shortCardName(card.name),
    top.through.merchantId,
    date,
    country,
  )
  return lines ? [lines.assumption] : []
}

// The lines `Exploration.notes` holds, from the ranking as it stands.
function travelSiteNotes(
  catalog: Catalog,
  merchant: MerchantResolution,
  open: ExploreEntry[],
  bookedAs: (NonNullable<Recommendation['bookedAs']>[number] & {
    cardName: string
  })[],
): string[] {
  const top = open[0]
  if (!top) return []
  const notes: string[] = []
  if (top.through) {
    const direct = (e: ExploreEntry) =>
      e.direct?.effectiveReturnPct ?? e.effectiveReturnPct
    const booked = [...open].sort(
      (a, b) =>
        direct(b) - direct(a) ||
        (a.annualFee ?? Infinity) - (b.annualFee ?? Infinity) ||
        a.cardId.localeCompare(b.cardId),
    )[0]
    if (booked)
      notes.push(
        bookedDirectText(
          merchant.category,
          shortCardName(booked.cardName),
          direct(booked),
        ),
      )
  }
  const instead = open
    .filter((e) => e.siteOption !== undefined)
    .sort(
      (a, b) =>
        (b.siteOption?.effectiveReturnPct ?? 0) -
          (a.siteOption?.effectiveReturnPct ?? 0) || compareExplored(a, b),
    )[0]
  if (
    instead?.siteOption &&
    instead.siteOption.effectiveReturnPct > top.effectiveReturnPct + EPSILON
  )
    notes.push(
      siteInsteadText(
        instead.siteOption.site,
        instead.siteOption.prepaid,
        shortCardName(instead.cardName),
        instead.siteOption.effectiveReturnPct,
      ),
    )
  // Each booking once, its best card in the ranking's own order.
  const place = (id: string) => {
    const i = open.findIndex((e) => e.cardId === id)
    return i === -1 ? Infinity : i
  }
  const best = new Map<string, (typeof bookedAs)[number]>()
  for (const b of bookedAs) {
    const was = best.get(b.merchantId)
    if (
      !was ||
      b.effectiveReturnPct > was.effectiveReturnPct + EPSILON ||
      (Math.abs(b.effectiveReturnPct - was.effectiveReturnPct) <= EPSILON &&
        place(b.cardId) < place(was.cardId))
    )
      best.set(b.merchantId, b)
  }
  for (const b of best.values())
    if (b.effectiveReturnPct > top.effectiveReturnPct + EPSILON)
      notes.push(
        bookedAsText(
          travelSiteOf(catalog, b.merchantId),
          b.name,
          shortCardName(b.cardName),
          b.effectiveReturnPct,
        ),
      )
  return notes
}

// A members-only card is named only when it earns more than the last card
// shown. A tie isn't: the ranking's tie-break would otherwise decide by fee
// or name which memberships an answer mentions, and differ between answers.
function placesBy(a: ExploreEntry, b: ExploreEntry): number {
  const byReturn = b.effectiveReturnPct - a.effectiveReturnPct
  return Math.abs(byReturn) > EPSILON ? byReturn : 1
}

// The first `n` of the ranking whose rate here isn't 0, or the first `n` when
// every one is.
export function topRanked(
  ranked: readonly ExploreEntry[],
  n: number,
): ExploreEntry[] {
  const top = ranked.slice(0, n)
  const earning = top.filter((e) => e.rate > EPSILON)
  return earning.length > 0 ? earning : top
}

// The first `n` of the ranking, with the members-only cards that would have
// placed among them; `beats`: only those ranked above the last one.
export function topOf(r: Exploration, n: number, beats = false): Exploration {
  return {
    ...r,
    ranked: topRanked(r.ranked, n),
    membersOnly: placedAmong(
      r.membersOnly,
      r.ranked,
      n,
      beats ? compareExplored : placesBy,
    ),
  }
}

export function shownCategoryNote(
  catalog: Catalog,
  result: Exploration,
  shown: readonly ExploreEntry[],
): string | null {
  return result.taxNet !== null || result.categoryNote === null
    ? result.categoryNote
    : categoryNote(catalog, result.merchant.category, shown)
}

// "With a Verizon wireless or Fios account, Verizon Visa Card earns 4%." A
// card that earns nothing here, or less, isn't worth joining for. `tax`: the
// purchase, where the rows beside the line show what the IRS fee leaves.
export function membersOnlyLines(
  catalog: Catalog,
  entries: ExploreEntry[],
  name: (e: ExploreEntry) => string = (e) => e.cardName,
  tax?: { payment: MerchantResolution; amount: number | null },
): string[] {
  return ifMemberLines(
    catalog,
    entries
      .map((e) => ({
        e,
        left: tax ? afterIrsFee(catalog, tax.payment, e, tax.amount) : e,
      }))
      .filter(({ left }) => left.effectiveReturnPct > 0)
      .map(({ e, left }) => ({
        membership: e.needsMembership ?? '',
        text: `${name(e)} ${left === e ? 'earns' : 'nets'} ${pct(left.effectiveReturnPct)}`,
      })),
  )
}

// The ranking a member of `membership` sees: the open cards and the ones it
// lets them get.
export function rankedForMember(
  r: Exploration,
  membership: string,
): ExploreEntry[] {
  return [
    ...r.ranked,
    ...r.membersOnly.filter((e) => e.needsMembership === membership),
  ].sort(compareExplored)
}

// Cards a way of paying would lift to the top (or that are already there).
function paidAtTop(ranked: ExploreEntry[], ifPaid: Map<string, PaidUpgrade>) {
  const top = ranked[0]
  if (!top) return []
  return ranked.flatMap((entry) => {
    const paid = ifPaid.get(entry.cardId)
    return paid &&
      (entry === top || paid.returnPct > top.effectiveReturnPct + EPSILON)
      ? [{ entry, paid }]
      : []
  })
}

function creditPicks(
  catalog: Catalog,
  merchant: MerchantResolution,
  ranked: ExploreEntry[],
  heldAs: HeldAs,
  date: string,
  country: string,
): CreditPick[] {
  const picks = ranked.flatMap((entry) => {
    const card = catalog.cards.find((c) => c.id === entry.cardId)
    return (
      (card ? liveCredits(catalog, card, heldAs(card.id), date) : [])
        // A credit for a whole category (every restaurant) isn't a store's.
        .filter(
          (c) =>
            entry.nothingOn === undefined &&
            c.match?.merchants !== undefined &&
            card !== undefined &&
            creditCovers(catalog, card, c, merchant, country),
        )
        .map((credit): CreditPick => {
          const earn = earnText(catalog, entry.rate, entry.currency)
          const evidence = card?.evidence.find((e) => e.rule === credit.id)
          const kind = creditKind(catalog, { id: entry.cardId }, credit)
          const anyCard =
            kind.anyCard === null ? null : (NETWORK_SHORT[kind.anyCard] ?? null)
          return {
            cardId: entry.cardId,
            cardName: entry.cardName,
            issuer: entry.issuer,
            network: entry.network,
            annualFee: entry.annualFee,
            firstYearFee: entry.firstYearFee,
            creditId: credit.id,
            name: creditName(catalog, credit),
            called: kind.called,
            checkout: kind.checkout,
            anyCard,
            amount: credit.amount,
            period: credit.period,
            enroll: credit.enroll === true,
            setup: kind.setup,
            note: credit.note ?? null,
            back: `${creditBack({ ...credit, ...kind })}${creditTerms(credit)}`,
            terms: creditTerms(credit),
            earn,
            text: creditThen({ ...credit, ...kind, anyCard }, earn),
            evidence: evidence
              ? { quote: evidence.quote, url: evidence.url }
              : null,
          }
        })
    )
  })
  return picks.sort(
    (a, b) =>
      creditPerYear(b) - creditPerYear(a) || a.cardId.localeCompare(b.cardId),
  )
}

// "DashPass (…) comes free for a time with Sapphire Preferred, …": the
// ranked cards that include a perk here, still open to activate.
function storePerks(
  catalog: Catalog,
  merchant: MerchantResolution,
  ranked: ExploreEntry[],
  date: string,
): Exploration['perks'] {
  if (merchant.source === 'category' || merchant.source === 'none') return []
  return perksAt(catalog, merchant.merchantId).flatMap((perk) => {
    const shown = new Set(ranked.map((e) => e.cardId))
    // In the data's order: the cards it's best known for come first.
    const cards = perk.cards
      .filter((c) => shown.has(c.card) && perkOpen(c, date))
      .flatMap((c) => catalog.cards.find((x) => x.id === c.card) ?? [])
    if (cards.length === 0) return []
    const issuers = new Set(cards.map((c) => c.issuer))
    const [issuer] = issuers
    return [
      {
        perkId: perk.id,
        name: perk.name,
        cardIds: cards.map((c) => c.id),
        text: perkCardsText(
          perk.name,
          perk.gives,
          cards.map((c) => shortCardName(c.name)),
          issuers.size === 1 && issuer !== undefined
            ? (catalog.issuers.find((i) => i.id === issuer)?.name ?? null)
            : null,
        ),
      },
    ]
  })
}

type PaidUpgrade = {
  payment: PaymentMethod
  earn: string
  standard: string
  returnPct: number
}

type LargerUpgrade = Omit<PaidUpgrade, 'payment'> & { amount: number }

// The cards an answer shows, which its assumptions speak for.
const SHOWN = 10

function exploreAssumptions(
  catalog: Catalog,
  merchant: MerchantResolution,
  ranked: ExploreEntry[],
  options: ExploreOptions,
  purchase: Purchase,
  ifPaid: Map<string, PaidUpgrade>,
  ifLarger: Map<string, LargerUpgrade>,
  pickup: boolean,
  namesDecide: boolean,
): string[] {
  const assumptions: string[] = []
  const shown = topRanked(ranked, SHOWN)
  if (
    pickup ||
    namesDecide ||
    likelyName(catalog, merchant) ||
    placeUnread(merchant, isForeign(purchase))
  )
    assumptions.push(LIKELY_ANSWER)
  if (merchant.source === 'category') {
    assumptions.push(purchaseScope(catalog, merchant))
    const like = likeAssumption(merchant)
    if (like !== null) assumptions.push(like)
  } else if (merchant.source !== 'none') {
    assumptions.push(
      codesAs(
        catalog,
        merchant,
        namedBy(
          catalog,
          merchant,
          shown.flatMap((e) => {
            const card = catalog.cards.find((c) => c.id === e.cardId)
            return card
              ? [
                  {
                    card,
                    rule: card.rules.find((r) => r.id === e.matchedRule),
                    name: e.cardName,
                  },
                ]
              : []
          }),
        ),
      ),
    )
  }
  const online = onlineAssumption(catalog, merchant, purchase.channel)
  if (online !== null) assumptions.push(online)
  if (pickup) assumptions.push(PICKUP_ASSUMPTION)
  assumptions.push(
    'Each card is counted at its best: bonus picked, activated, limit not used up. Yours may be set up differently.',
  )
  assumptions.push(membershipsAssumed(catalog, options.memberships))
  const values = pointValuesText(catalog, shown, options.savedValues)
  if (values !== null) assumptions.push(values)
  assumptions.push(
    ...pooledNotes(catalog, options.valuations, options.heldCards ?? [], shown),
    ...unpooledNotes(catalog, options.valuations, shown),
  )
  const place = placeAssumption(merchant, isForeign(purchase))
  if (place !== null) assumptions.push(place)
  assumptions.push(...bookedThroughAssumptions(catalog, merchant))
  if (isForeign(purchase))
    assumptions.push(foreignFeeAssumption(purchase.country))
  if (shown.some((e) => e.through !== undefined))
    assumptions.push(TRAVEL_SITES_ASSUMPTION)
  if (purchase.payment) assumptions.push(paidText(purchase.payment))
  const top = ranked[0]
  for (const { entry, paid } of paidAtTop(ranked, ifPaid)) {
    assumptions.push(
      paymentUnknownText(
        entry.cardName,
        paid.payment,
        paid.earn,
        paid.standard,
      ),
    )
  }
  for (const entry of ranked) {
    const larger = ifLarger.get(entry.cardId)
    if (!larger || !top) continue
    if (entry !== top && larger.returnPct <= top.effectiveReturnPct + EPSILON)
      continue
    assumptions.push(
      amountUnknownText(
        entry.cardName,
        larger.amount,
        larger.earn,
        larger.standard,
      ),
    )
  }
  const code = merchantCodeText(catalog, merchant)
  if (code !== null) assumptions.push(code)
  return assumptions
}

function exploreWarnings(
  catalog: Catalog,
  merchant: MerchantResolution,
): string[] {
  const warnings: string[] = []
  if (merchant.source === 'none') {
    warnings.push(unknownStoreExploreWarning(merchant.input))
  }
  const billerFee = unknownFeeText(catalog, merchant)
  if (billerFee !== null) warnings.push(billerFee)
  const cashNote = cashLikeNote(catalog, merchant)
  if (cashNote !== null) warnings.push(cashNote)
  const autoPay = autoPayText(catalog, merchant, null)
  if (autoPay !== null) warnings.push(autoPay)
  if (merchant.ambiguity) {
    const alternatives = merchant.ambiguity.mayCodeAs.map((c) =>
      categoryAs(catalog, c),
    )
    warnings.push(
      `${merchant.resolvedName} may count ${alternatives.join(' or ')} instead: ${merchant.ambiguity.note}`,
    )
  }
  const giftNote = catalog.perks?.purchase_words?.gift_cards.note
  if (merchant.giftCard && giftNote) warnings.push(giftNote)
  return warnings
}
