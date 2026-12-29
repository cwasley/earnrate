// "Is this card worth it for me?": new cards grouped into worth keeping and
// just for the bonus (worthOffers), and one card's answer on its page
// (cardWorthBasis, cardWorthView). Rewards count at the spending's middle
// amount, a bonus only when the low amount reaches it and the bank is likely
// to give it to this person. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { catalogOn, sideLine } from './account-terms.ts'
import { addMonths, bonusDollars, offerDays } from './bonus.ts'
import { cardRefusal, type CardRefusal } from './card-refusal.ts'
import { paidMembershipFor } from './checkout.ts'
import { ABOUT_EVEN_DOLLARS } from './compare.ts'
import { creditChoices } from './credits.ts'
import { idealHolding } from './explore.ts'
import { creditWorth } from './held-text.ts'
import {
  membershipCosts,
  membershipText,
  missingMembership,
  paidMemberships,
} from './memberships.ts'
import { signedDollars } from './next-card-text.ts'
import {
  afterText,
  bestYearText,
  BONUS_LEAVES_OUT_TAXES,
  BONUS_NOT_COUNTED,
  BONUS_UNLIKELY,
  bonusAfterFeeText,
  bonusBelowFeeText,
  bonusTimeText,
  ANY_CREDITS_NOT_COUNTED,
  ANY_CREDITS_TICKED,
  CREDITS_NOT_COUNTED,
  CREDITS_TICKED,
  creditsNeededText,
  creditsSummary,
  fewFoodText,
  howWorthText,
  keepMeansText,
  membershipCounted,
  NO_NEW_CARD,
  NONE_KEEP,
  notWorthText,
  rangeEndText,
  thenText,
  FIRST_YEAR_TITLE,
  VERDICT_TITLES,
  worthSentence,
  yearEndText,
  type WorthAgainst,
  type WorthMerit,
  type WorthVerdict,
} from './offer-worth-text.ts'
import {
  bonusFee,
  bonusSpending,
  compareOffers,
  minimumSpend,
  offerEligibility,
  offerPlan,
  RANKED_LEAD,
  WEEKS_A_MONTH,
  type MinimumSpend,
  type OfferEligibility,
  type OfferFilters,
  type OfferPlan,
  type OfferSummary,
} from './offers.ts'
import { inEffect } from './periods.ts'
import {
  additionsRun,
  directBookingText,
  likeNotes,
  taxNotes,
  type AdditionsRun,
  type MembersOnly,
  type ResolvedLine,
} from './simulate.ts'
import {
  withFew,
  type FoodLine,
  type RangeLevel,
  type SpendingAmounts,
  type SpendingSummary,
} from './spending-range.ts'
import {
  activationClosed,
  CREDITS_APART,
  paidMembershipNeeds,
  roundCents,
  shortCardName,
  wholeDollars,
} from './text.ts'
import { cardValuation } from './valuation.ts'

const LEVELS: readonly RangeLevel[] = ['low', 'middle', 'top']

// Every card beside one wallet at a spending's three amounts (one run when
// they're the same). Pass it again to ask with other filters or about one
// card; a different wallet, spending, date or `startingOut` needs a new one.
export type WorthRuns = {
  against: WorthAgainst
  // The middle amount as every other answer counts it (`openBonuses`).
  asElsewhere: AdditionsRun
  // The middle amount with few groceries, few restaurants, or both. Null when
  // the person gave exact amounts, which already say how much goes on each.
  few: ((cut: readonly FoodLine[]) => AdditionsRun) | null
} & Record<RangeLevel, AdditionsRun>

const BASELINE_ID = 'no-fee-baseline'

// With no cards saved, the no-fee card at `fee_baseline`'s rate stands in for
// what the person pays with. It gets an id of its own, so the card on file it
// copies is still compared.
export function besideWallet(
  catalog: Catalog,
  wallet: Wallet,
  today: string,
  startingOut: boolean,
): { catalog: Catalog; wallet: Wallet; against: WorthAgainst } {
  if (wallet.cards.some((h) => catalog.cards.some((c) => c.id === h.id)))
    return { catalog, wallet, against: { kind: 'cards' } }
  const baseline = catalog.perks?.fee_baseline
  const listed = catalog.cards.find((c) => baseline?.cards.includes(c.id))
  if (startingOut || baseline === undefined || listed === undefined)
    return { catalog, wallet, against: { kind: 'nothing' } }
  const card: Card = { ...listed, id: BASELINE_ID }
  return {
    catalog: { ...catalog, cards: [...catalog.cards, card] },
    wallet: { ...wallet, cards: [idealHolding(card, today)] },
    against: { kind: 'baseline', rate: baseline.rate },
  }
}

// Someone who gets a card now can't earn a bonus whose activation has
// closed, so a card not held is tried without it. Only these answers do this:
// others rank a card as someone who activated in time earns with it.
export function openBonuses(catalog: Catalog, wallet: Wallet, today: string) {
  const held = new Set(wallet.cards.map((c) => c.id))
  const missed = new Set<string>()
  const cards = catalog.cards.map((card) => {
    const rules = card.rules.filter((r) => !activationClosed(r, today))
    if (held.has(card.id) || rules.length === card.rules.length) return card
    missed.add(card.id)
    return { ...card, rules }
  })
  return { catalog: { ...catalog, cards }, missed }
}

// Each card tried on one spending as someone who gets it now earns with it.
// `every`: the same run with every bonus counted, when it's been made.
export function openRun(
  catalog: Catalog,
  wallet: Wallet,
  lines: ResolvedLine[],
  start: string,
  open: ReturnType<typeof openBonuses>,
  every = additionsRun(catalog, wallet, lines, { start }),
): AdditionsRun {
  if (open.missed.size === 0) return every
  const now = additionsRun(open.catalog, wallet, lines, { start })
  return {
    current: every.current,
    tried: (card) => (open.missed.has(card.id) ? now : every).tried(card),
  }
}

export function worthRuns(
  catalog: Catalog,
  wallet: Wallet,
  spending: SpendingAmounts,
  today: string,
  startingOut = false,
): WorthRuns {
  const beside = besideWallet(catalog, wallet, today, startingOut)
  const open = openBonuses(beside.catalog, beside.wallet, today)
  const run = ({ lines }: SpendingAmounts['middle'], every?: AdditionsRun) =>
    openRun(beside.catalog, beside.wallet, lines, today, open, every)
  const asElsewhere = additionsRun(
    beside.catalog,
    beside.wallet,
    spending.middle.lines,
    { start: today },
  )
  const middle = run(spending.middle, asElsewhere)
  const other = (level: RangeLevel) =>
    spending[level] === spending.middle ? middle : run(spending[level])
  const fewRuns = new Map<string, AdditionsRun>()
  const few = (cut: readonly FoodLine[]) => {
    const key = cut.join()
    const found =
      fewRuns.get(key) ?? run(withFew(catalog, spending.middle, cut))
    fewRuns.set(key, found)
    return found
  }
  return {
    against: beside.against,
    asElsewhere,
    few: spending.kind === 'yours' ? null : few,
    low: other('low'),
    middle,
    top: other('top'),
  }
}

type Bonus = {
  value: number // dollars
  reached: boolean // the low amount reaches it
  // Dollars in IRS card fees at the middle amount (MinimumSpend.irsFee), taken
  // off `value` when it's counted, or why it isn't. Absent when unlikely.
  irsFee?: number
  // It isn't reached because its terms don't count taxes.
  taxesLeftOut?: true
  unlikely: boolean // the bank likely won't give it to this person
  counted: boolean // reached, and not unlikely
  // How long the minimum takes, from the top amount to the low one; null
  // with no minimum, when it isn't counted or where it has an `irsFee`.
  months: { from: number; to: number } | null
}

type Terms = {
  spend: number
  months: number
  days: number | null
  value: number // dollars
}

type MinimumAt = (level: RangeLevel) => MinimumSpend | null

// An offer's minimum spend at each amount, by the days where the bank gives
// days: 90 of them is less than three months of spending.
const minimumsOf =
  (
    catalog: Catalog,
    runs: WorthRuns,
    spending: SpendingAmounts,
    card: Card,
    offer: Terms | null,
  ): MinimumAt =>
  (level) => {
    if (offer === null) return null
    const { lines, monthly } = spending[level]
    return minimumSpend(
      offer.spend,
      offer.days === null ? offer.months : (offer.days * 12) / 365,
      bonusSpending(catalog, card, lines, monthly, runs[level].tried(card)),
      offer.value,
    )
  }

function bonusOf(
  value: number,
  minimumAt: MinimumAt,
  unlikely: boolean,
): Bonus {
  const low = minimumAt('low')
  const reached = low === null || low.reachable
  const irsFee = unlikely ? undefined : minimumAt('middle')?.irsFee
  const months = (minimum: MinimumSpend | null) =>
    Math.max(1, Math.round((minimum?.weeks ?? 0) / WEEKS_A_MONTH))
  return {
    value,
    reached,
    ...(irsFee === undefined ? {} : { irsFee }),
    ...(low?.taxesLeftOut ? { taxesLeftOut: true } : {}),
    unlikely,
    counted: reached && !unlikely,
    months:
      low === null || !reached || unlikely || irsFee !== undefined
        ? null
        : {
            from: months(minimumAt('top')),
            to: months(low),
          },
  }
}

const bonusLineOf = (bonus: Bonus | null): string | null =>
  bonus === null
    ? null
    : bonus.unlikely
      ? BONUS_UNLIKELY
      : !bonus.reached
        ? bonus.irsFee !== undefined
          ? bonusBelowFeeText(bonus.irsFee)
          : bonus.taxesLeftOut
            ? BONUS_LEAVES_OUT_TAXES
            : BONUS_NOT_COUNTED
        : bonus.irsFee !== undefined
          ? bonusAfterFeeText(bonus.irsFee)
          : bonus.months === null
            ? null
            : bonusTimeText(bonus.months)

// What a bonus counts for: nothing, or its value less its IRS card fees.
const countedValue = (bonus: Bonus | null) =>
  bonus?.counted === true ? bonus.value - (bonus.irsFee ?? 0) : 0

// As fee answers and simulations count them.
const paidBy = (catalog: Catalog, wallet: Wallet, spending: SpendingAmounts) =>
  paidMemberships(catalog, {
    memberships: wallet.memberships,
    heldCards: wallet.cards.map((c) => c.id),
    merchantIds: spending.middle.lines.map((l) => l.merchant.merchantId),
  })

// Dollars a year for a membership the card needs that isn't paid for already.
const membershipFeeOf = (catalog: Catalog, card: Card, paid: Set<string>) =>
  sum(membershipCosts(catalog, [card], paid).map((m) => m.annualFee))

const membershipLineOf = (
  catalog: Catalog,
  card: Card,
  paid: Set<string>,
  fee: number,
) => {
  const id = missingMembership(card, paid)
  if (id === null) return null
  const needs = membershipText(catalog, id)
  return fee > 0 ? membershipCounted(needs) : `Needs ${needs}.`
}

// A card's plan at each amount, its bonus counted by the low one's rule and
// a membership it needs (`membershipFee`) like a fee, both years.
const plansOf =
  (
    runs: WorthRuns,
    card: Card,
    minimumAt: MinimumAt,
    bonus: Bonus | null,
    membershipFee: number,
  ) =>
  (level: RangeLevel): OfferPlan => {
    const minimum = minimumAt(level)
    // No tax is paid for a bonus the bank likely won't give.
    const { irsFee, ...terms } = minimum ?? { reachable: true }
    const plan = offerPlan(
      card,
      bonus?.counted === true ? bonus.value : 0,
      minimum === null
        ? null
        : {
            ...terms,
            reachable: bonus?.reached === true,
            ...(irsFee === undefined || bonus?.unlikely === true
              ? {}
              : { irsFee }),
          },
      runs[level].tried(card),
    )
    return {
      ...plan,
      yearOne: roundCents(plan.yearOne - membershipFee),
      yearTwo: roundCents(plan.yearTwo - membershipFee),
      twoYears: roundCents(plan.twoYears - 2 * membershipFee),
    }
  }

const isAhead = (n: number) => Math.round(n) >= ABOUT_EVEN_DOLLARS

type Years = Pick<OfferPlan, 'yearOne' | 'yearTwo' | 'twoYears'>

// Null for a card left out of the list. One with no bonus counted is never
// "just for the bonus". `ends`: the low and top amounts, asked for only when
// the middle passes.
function groupOf(
  middle: Years,
  ends: () => Years[],
  bonus: number, // dollars counted
): 'keep' | 'bonus' | null {
  if (!isAhead(middle.twoYears)) return null
  const outer = ends()
  if (!outer.every((y) => isAhead(y.twoYears))) return null
  if (isAhead(middle.yearTwo) && outer.every((y) => y.yearTwo >= 0))
    return 'keep'
  return bonus > 0 ? 'bonus' : null
}

const FOOD: readonly FoodLine[] = ['Groceries', 'Dining']

// Which of groceries and restaurants a card's fee depends on, and its year
// two with few of them, no credits counted.
type FewFood = { kinds: FoodLine[]; yearTwo: number }

// Null where the line about them can't be true, whichever credits are ticked
// (`credits`, what all of them add to year two): no fee, or one never covered
// or always covered. A kind that moves the year by less than counts as about
// even isn't named, or left out of the total either.
function fewFood(
  runs: WorthRuns,
  card: Card,
  credits: number,
  membershipFee: number,
): FewFood | null {
  const { few } = runs
  if (few === null || (card.annual_fee ?? 0) <= 0) return null
  const gain = (run: AdditionsRun) =>
    run.tried(card).addition.gain - membershipFee
  if (LEVELS.some((l) => gain(runs[l]) + credits < 0)) return null
  const kinds = FOOD.filter((k) => isAhead(gain(runs.middle) - gain(few([k]))))
  if (kinds.length === 0) return null
  const yearTwo = gain(few(kinds))
  return yearTwo < 0 ? { kinds, yearTwo } : null
}

// `years`: the low, middle and top amounts. A fee not covered at one of them
// isn't down to groceries and restaurants, and the answer says so already.
const feeLineOf = (years: Years[], few: () => FewFood | null) => {
  if (years.some((y) => y.yearTwo < 0)) return null
  const food = few()
  return food !== null && Math.round(food.yearTwo) < 0
    ? fewFoodText(food.kinds)
    : null
}

export type WorthOffer = Omit<OfferSummary, 'plan'> & {
  // At the middle amount, with the bonus only if the low one reaches it.
  plan: OfferPlan
  // `unlikely` whenever `refused` is set on a card worth a group; null: left
  // out of the list.
  group: 'keep' | 'bonus' | 'unlikely' | null
  bonusCounted: boolean
  bonusMonths: { from: number; to: number } | null
  // Why its bonus isn't counted, or how long the bonus takes.
  bonusLine: string | null
  // "With few groceries and restaurants, it may not cover its fee." Show it in
  // place of a `bonusLine` that only says how long, never as well.
  feeLine: string | null
  // "$600 a year in Bilt Cash, not counted.": show it by the amount.
  sideLine?: string
  // Set when the bank likely won't open the card for this person. A bank
  // that would open it and only rules out the bonus is `ineligible` alone.
  refused: CardRefusal | null
  // Dollars a year counted for a membership the card needs that the person
  // doesn't already pay for; name it and this wherever the amount shows.
  membershipFee: number
  then: string // "Then about even"
}

export type WorthComparison = {
  against: WorthAgainst
  // Each in Next card's order: two years, first-year value, card id. A bonus
  // the bank likely won't give this person isn't counted in any of them.
  keep: WorthOffer[]
  bonus: WorthOffer[]
  // Worth a group, but the bank likely won't open the card for this person:
  // shown last, under VERDICT_TITLES.unlikely, each led by `refused`, and
  // never as the first pick.
  unlikely: WorthOffer[]
  leftOut: WorthOffer[]
  // Cards that need a membership the person hasn't given, valued for a
  // member, less what it costs a year (`membershipFee`).
  membersOnly: MembersOnly<WorthOffer>[]
  held: OfferSummary[] // only when the filters include cards held
  // In place of "Worth keeping" when nothing is; null when no offer matches.
  none: { title: string; line: string } | null
  how: string[] // "How this is worked out"
  notes: string[] // `how`, then what compareOffers says besides
  withoutOffer: string[] // card ids that match the filters but publish no offer
}

// First-year value, less a bonus the bank likely won't give.
const firstYear = (o: OfferSummary) =>
  o.ineligible === null ? o.firstYearValue : roundCents(-(o.firstYearFee ?? 0))

const worthOrder = (a: WorthOffer, b: WorthOffer) =>
  b.plan.twoYears - a.plan.twoYears ||
  firstYear(b) - firstYear(a) ||
  a.cardId.localeCompare(b.cardId)

export function worthOffers(
  catalog: Catalog,
  wallet: Wallet,
  filters: OfferFilters,
  today: string,
  spending: SpendingAmounts,
  options: {
    history?: Wallet | null // as compareOffers takes it
    startingOut?: boolean // with no cards saved: no card at all to compare with
    runs?: WorthRuns
  } = {},
): WorthComparison {
  const runs =
    options.runs ??
    worthRuns(catalog, wallet, spending, today, options.startingOut)
  const { against } = runs
  const comparison = compareOffers(
    catalog,
    wallet,
    filters,
    today,
    { lines: spending.middle.lines, typical: spending.kind !== 'yours' },
    options.history ?? null,
    runs.middle,
  )
  const cards = new Map(catalog.cards.map((c) => [c.id, c]))
  const who = options.history ?? wallet
  const paid = paidBy(catalog, wallet, spending)
  const plansFor = (o: OfferSummary) => {
    const card = cards.get(o.cardId)
    if (card?.annual_fee === undefined || o.plan === null) return null
    const value =
      bonusDollars(
        card,
        o.centsPerUnit,
        o.points ?? undefined,
        o.dollars ?? undefined,
      ) ?? 0
    const terms = { ...o, value }
    const minimumAt = minimumsOf(catalog, runs, spending, card, terms)
    const bonus = bonusOf(value, minimumAt, o.ineligible !== null)
    const membershipFee = membershipFeeOf(catalog, card, paid)
    const at = plansOf(runs, card, minimumAt, bonus, membershipFee)
    return { card, bonus, membershipFee, at }
  }
  const worthOf = <T extends OfferSummary>(o: T) => {
    const found = plansFor(o)
    if (found === null) return []
    const { card, bonus, membershipFee, at } = found
    const plan = at('middle')
    const worth = groupOf(
      plan,
      () => [at('low'), at('top')],
      countedValue(bonus),
    )
    // By the window's days, where compareOffers goes by months.
    const firstYearValue = roundCents(
      bonus.value - (o.firstYearFee ?? 0) - bonusFee(plan.minimumSpend),
    )
    const refused = cardRefusal(catalog, who, o.cardId, today)
    const side = sideLine(catalog, card, null, today)
    const group: WorthOffer['group'] =
      worth !== null && refused !== null ? 'unlikely' : worth
    return [
      {
        ...o,
        firstYearValue,
        firstYearValueIfCreditsUsed: roundCents(firstYearValue + o.credits),
        plan,
        group,
        bonusCounted: bonus.counted,
        bonusMonths: bonus.months,
        bonusLine: bonusLineOf(bonus),
        feeLine:
          group === null || refused !== null
            ? null
            : feeLineOf(LEVELS.map(at), () =>
                fewFood(runs, card, 0, membershipFee),
              ),
        ...(side === null ? {} : { sideLine: side }),
        refused,
        membershipFee,
        then: thenText(worth === 'keep', plan.yearTwo),
      },
    ]
  }
  const all: WorthOffer[] = comparison.offers.flatMap((o) => worthOf(o))
  all.sort(worthOrder)
  const pick = (group: WorthOffer['group']) =>
    all.filter((o) => o.group === group)
  const keep = pick('keep')
  const best = all
    .filter((o) => o.refused === null)
    .reduce<WorthOffer | null>(
      (a, b) => (a === null || b.plan.yearTwo > a.plan.yearTwo ? b : a),
      null,
    )
  // Whether its yearly amount stays at zero or above across the range.
  const holds = (o: WorthOffer) => {
    const at = plansFor(o)?.at
    return at === undefined || LEVELS.every((l) => at(l).yearTwo >= 0)
  }
  const narrowed =
    filters.kind !== 'any' ||
    filters.business ||
    filters.noAnnualFee ||
    filters.only !== undefined ||
    (wallet.skipped_issuers ?? []).length > 0
  const how = [...howWorthText(spending, against), CREDITS_NOT_COUNTED]
  return {
    against,
    keep,
    bonus: pick('bonus'),
    unlikely: pick('unlikely'),
    leftOut: pick(null),
    membersOnly: comparison.membersOnly
      .flatMap((o) => worthOf(o))
      .sort(worthOrder),
    held: comparison.offers.filter((o) => o.plan === null),
    none:
      keep.length > 0 || best === null
        ? null
        : {
            title:
              narrowed || against.kind === 'nothing' ? NONE_KEEP : NO_NEW_CARD,
            line: bestYearText(best.plan.yearTwo, holds(best), against),
          },
    how,
    notes: [
      ...how,
      ...comparison.notes.filter(
        (n) => !n.startsWith(RANKED_LEAD) && n !== CREDITS_APART,
      ),
    ],
    withoutOffer: comparison.withoutOffer,
  }
}

const sum = (ns: number[]) => ns.reduce((t, n) => t + n, 0)

type LevelYears = Record<RangeLevel, Years>

export type CardWorthBasis = {
  cardId: string
  name: string // "Amex Gold"
  against: WorthAgainst
  spending: SpendingSummary
  years: LevelYears // with no credits counted
  // Null where few groceries or restaurants never decide whether its fee is
  // covered.
  few: FewFood | null
  annualFee: number
  fees: number // both years', dollars, a membership it needs included
  bonus: Bonus | null // null with no public offer
  // The card's credits and free nights with a dollar value, none counted
  // until ticked. A night comes after each anniversary, so not in year one,
  // and a credit that ends counts in year two only until it does.
  credits: {
    id: string
    name: string
    worth: string | null // "$120/yr", "$130 over two years" for one that ends
    yearOne: number
    yearTwo: number
    yearly: number // the tile's figure
    membership: string | null // free for a trial, then paid for
  }[]
  // Names a membership the card needs that the person hasn't given, with its
  // yearly cost if it has one: valued for a member, less that cost.
  membershipLine: string | null
  sideLine?: string
  eligibility: OfferEligibility
  refused: CardRefusal | null // the bank likely won't open it for this person
  notes: string[] // without the one about credits: show CardWorthView's
}

// Null for a card the person holds, whose page asks about its yearly fee
// (fee-check.ts), and for one closed to applicants or with no fee on file.
// Plain JSON, so a tick only needs cardWorthView.
export function cardWorthBasis(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  today: string,
  spending: SpendingAmounts,
  options: {
    history?: Wallet | null // as worthOffers takes it
    startingOut?: boolean
    runs?: WorthRuns
  } = {},
): CardWorthBasis | null {
  const card = catalog.cards.find((c) => c.id === cardId)
  if (
    card?.annual_fee === undefined ||
    card.applications_closed !== undefined ||
    wallet.cards.some((c) => c.id === cardId)
  )
    return null
  const runs =
    options.runs ??
    worthRuns(catalog, wallet, spending, today, options.startingOut)
  const { against } = runs
  const open = card.welcome_offer
  const offer = open !== undefined && inEffect(open, today) ? open : null
  const history = options.history ?? null
  const eligibility = offerEligibility(
    catalog,
    history ?? wallet,
    cardId,
    today,
    history !== null,
  )
  const terms =
    offer === null
      ? null
      : {
          ...offer,
          days: offerDays(catalog, card.id, offer) ?? null,
          value:
            bonusDollars(
              card,
              cardValuation(catalog, wallet, card).centsPerUnit,
              offer.points,
              offer.dollars,
            ) ?? 0,
        }
  const minimumAt = minimumsOf(catalog, runs, spending, card, terms)
  const bonus =
    terms === null
      ? null
      : bonusOf(terms.value, minimumAt, eligibility.ineligible !== null)
  const paid = paidBy(catalog, wallet, spending)
  const membershipFee = membershipFeeOf(catalog, card, paid)
  const at = plansOf(runs, card, minimumAt, bonus, membershipFee)
  const years = (level: RangeLevel): Years => {
    const { yearOne, yearTwo, twoYears } = at(level)
    return { yearOne, yearTwo, twoYears }
  }
  const choices = (date: string) =>
    creditChoices(
      catalogOn(catalog, today),
      card,
      null,
      date,
      wallet.valuations,
    )
  const next = new Map(
    choices(addMonths(today, 12)).map((c) => [c.id, c.yearly ?? 0]),
  )
  const direct = runs.middle.tried(card).direct
  const side = sideLine(catalog, card, null, today)
  return {
    cardId,
    name: shortCardName(card.name),
    against,
    spending: {
      kind: spending.kind,
      range: spending.range,
      low: { monthly: spending.low.monthly },
      middle: { monthly: spending.middle.monthly },
      top: { monthly: spending.top.monthly },
    },
    years: { low: years('low'), middle: years('middle'), top: years('top') },
    few: fewFood(runs, card, sum([...next.values()]), membershipFee),
    annualFee: card.annual_fee,
    fees:
      (card.first_year_fee ?? card.annual_fee) +
      card.annual_fee +
      2 * membershipFee,
    bonus,
    credits: choices(today).flatMap((c) => {
      if (c.yearly === null || c.yearly <= 0) return []
      const yearOne = c.night ? 0 : c.yearly
      const yearTwo = next.get(c.id) ?? 0
      const ends = !c.night && Math.round(yearTwo) !== Math.round(yearOne)
      return [
        {
          id: c.id,
          name: c.name,
          worth: ends
            ? `${wholeDollars(yearOne + yearTwo)} over two years`
            : creditWorth(c),
          yearOne,
          yearTwo,
          yearly: c.yearly,
          membership: paidMembershipFor(catalog, card.id, c.id),
        },
      ]
    }),
    membershipLine: membershipLineOf(catalog, card, paid, membershipFee),
    ...(side === null ? {} : { sideLine: side }),
    eligibility,
    refused: cardRefusal(catalog, history ?? wallet, cardId, today),
    notes: [
      ...howWorthText(spending, against),
      ...likeNotes(spending.middle.lines),
      ...taxNotes(catalog, spending.middle.lines, [card]),
      ...(direct === null ? [] : [directBookingText(direct)]),
    ],
  }
}

export type CardWorthView = {
  verdict: WorthVerdict
  title: string // "Just for the bonus"
  amount: string | null // "+$409", null for `credits` and `not`
  // Under the title or amount: "You'd need about $1,771 of them over two
  // years.", less what the ticked ones are worth, or `feeLine`.
  detail: string | null
  twoYears: number // whole dollars, as the amount says
  yearOne: string // "+$402"
  yearAfter: string // "About even"
  earns: {
    kind: 'bonus' | 'earning' | 'credits'
    label: string
    value: number
  }[]
  fees: number // both years', whole dollars
  bonusLine: string | null // "That's 3 to 6 months of your spending."
  // "With few groceries and restaurants, it may not cover its fee." Already in
  // `detail` and `sentence`, in place of a note.
  feeLine: string | null
  // "Chase likely won't open this card again before March 2028." Set with the
  // `unlikely` verdict and no other: show it first, right under the title.
  refusedLine: string | null
  // "Needs a Robinhood Gold membership ($50 a year), counted as a fee.",
  // "Needs a USAA membership." Already in `sentence`.
  membershipLine: string | null
  // "$600 a year in Bilt Cash, not counted." Show it by the title or amount.
  // Already in `sentence`.
  sideLine?: string
  credits: {
    summary: string // "3 of 11 · $900/yr"
    tiles: {
      id: string
      name: string
      worth: string | null
      twoYears: number // whole dollars, what ticking it counts
      picked: boolean
      needs: string | null // "Needs paid Instacart+"
    }[]
  } | null
  sentence: string // the answer in words
  notes: string[] // "How this is worked out"
}

export function cardWorthView(
  b: CardWorthBasis,
  picked: readonly string[] = [],
): CardWorthView {
  const withCredits = (chosen: CardWorthBasis['credits']) => {
    const one = sum(chosen.map((c) => c.yearOne))
    const two = sum(chosen.map((c) => c.yearTwo))
    const add = (y: Years): Years => ({
      yearOne: roundCents(y.yearOne + one),
      yearTwo: roundCents(y.yearTwo + two),
      twoYears: roundCents(y.twoYears + one + two),
    })
    return {
      credits: Math.round(one + two),
      low: add(b.years.low),
      middle: add(b.years.middle),
      top: add(b.years.top),
    }
  }
  const chosen = b.credits.filter((c) => picked.includes(c.id))
  const now = withCredits(chosen)
  const { yearOne, yearTwo, twoYears } = now.middle
  const counted = countedValue(b.bonus)
  const merit: WorthMerit =
    groupOf(now.middle, () => [now.low, now.top], counted) ??
    (isAhead(twoYears)
      ? 'even'
      : b.annualFee > 0 && isAhead(withCredits(b.credits).middle.twoYears)
        ? 'credits'
        : 'not')
  const total = Math.round(twoYears)
  // What the fees come to beyond the rest, as `earns` and `fees` show it: two
  // years' worth, since a night or a credit that ends isn't the same both
  // years. Null when it's ahead already, by less than counts as worth it.
  const needed = merit === 'credits' && total < 0 ? -total : null
  // The end of the range, if any, where the amount shown doesn't hold.
  const end: RangeLevel = now.top.twoYears < now.low.twoYears ? 'top' : 'low'
  const after: RangeLevel = now.top.yearTwo < now.low.yearTwo ? 'top' : 'low'
  const evenDetail =
    merit !== 'even'
      ? null
      : !isAhead(now[end].twoYears)
        ? rangeEndText(b.spending[end].monthly, now[end].twoYears)
        : isAhead(yearTwo)
          ? yearEndText(b.spending[after].monthly, now[after].yearTwo)
          : null
  const { few } = b
  const feeLine =
    merit === 'credits' ||
    merit === 'not' ||
    evenDetail !== null ||
    b.refused !== null ||
    few === null
      ? null
      : feeLineOf(
          LEVELS.map((l) => now[l]),
          () => ({
            ...few,
            yearTwo: roundCents(
              few.yearTwo + sum(chosen.map((c) => c.yearTwo)),
            ),
          }),
        )
  const fees = Math.round(b.fees)
  const bonus = Math.round(counted)
  const every: CardWorthView['earns'] = [
    { kind: 'bonus', label: 'Bonus', value: bonus },
    {
      kind: 'earning',
      label: 'Extra earning',
      value: total + fees - bonus - now.credits,
    },
    { kind: 'credits', label: 'Credits', value: now.credits },
  ]
  const verdict = b.refused === null ? merit : 'unlikely'
  const title =
    merit === 'even' &&
    !isAhead(yearTwo) &&
    LEVELS.every((l) => isAhead(now[l].yearOne))
      ? FIRST_YEAR_TITLE
      : VERDICT_TITLES[merit]
  return {
    verdict,
    title: verdict === 'unlikely' ? VERDICT_TITLES.unlikely : title,
    amount:
      merit === 'credits' || merit === 'not' ? null : signedDollars(twoYears),
    detail:
      needed !== null
        ? creditsNeededText(needed, chosen.length > 0)
        : merit === 'credits' || merit === 'not'
          ? notWorthText(twoYears)
          : (evenDetail ?? feeLine),
    twoYears: total,
    yearOne: signedDollars(yearOne),
    yearAfter: afterText(yearTwo),
    earns: every.filter((p) => p.value > 0),
    fees,
    bonusLine: bonusLineOf(b.bonus),
    feeLine,
    refusedLine: b.refused?.text ?? null,
    membershipLine: b.membershipLine,
    ...(b.sideLine === undefined ? {} : { sideLine: b.sideLine }),
    credits:
      b.credits.length === 0
        ? null
        : {
            summary: creditsSummary(
              chosen.length,
              sum(chosen.map((c) => c.yearly)),
              now.credits,
              b.credits.length,
              sum(b.credits.map((c) => c.yearly)),
            ),
            tiles: b.credits.map((c) => ({
              id: c.id,
              name: c.name,
              worth: c.worth,
              twoYears: Math.round(c.yearOne + c.yearTwo),
              picked: picked.includes(c.id),
              needs:
                c.membership === null
                  ? null
                  : paidMembershipNeeds(c.membership),
            })),
          },
    sentence: worthSentence({
      merit,
      title,
      name: b.name,
      spending: b.spending,
      against: b.against,
      twoYears,
      yearOne,
      yearTwo,
      needed,
      ticked: chosen.length > 0,
      detail: evenDetail ?? feeLine,
      bonusUnlikely: b.bonus?.unlikely === true,
      refused: b.refused?.text ?? null,
      membership: b.membershipLine,
      side: b.sideLine,
    }),
    notes: [
      ...b.notes.filter(
        (n) => feeLine === null || n !== keepMeansText(b.spending),
      ),
      ...(b.credits.length === 0
        ? []
        : [
            b.sideLine === undefined
              ? chosen.length > 0
                ? CREDITS_TICKED
                : CREDITS_NOT_COUNTED
              : chosen.length > 0
                ? ANY_CREDITS_TICKED
                : ANY_CREDITS_NOT_COUNTED,
          ]),
    ],
  }
}
