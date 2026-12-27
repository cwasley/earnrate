import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { CheckedBy } from '../schema/checks.ts'
import { offerChecked, offerCheckedOn } from './checked.ts'
import type { Wallet } from '../schema/wallet.ts'
import {
  bonusDollars,
  bonusMerchantQualifies,
  offerDays,
  offerOutside,
} from './bonus.ts'
import { EPSILON, HALF_CENT } from './compare.ts'
import { allCreditsYear } from './credits.ts'
import { matchesFilters } from './explore.ts'
import { irsFeePct } from './irs-fee.ts'
import type { Spending } from './renewal.ts'
import {
  countedLines,
  countsTravelSites,
  directBookingListText,
  likeNotes,
  taxNotes,
  simulateAdditions,
  typicalSpendLines,
  type Addition,
  type AdditionsRun,
  type MembersOnly,
  type ResolvedLine,
  type WalletWhatIf,
} from './simulate.ts'
import { isTaxPayment } from './tax-payments.ts'
import { missingMembership, paidMemberships } from './memberships.ts'
import { bonusEligibility, type MonthAsk } from './repeat-bonus.ts'
import { offerHigh, type OfferHigh } from './offer-history.ts'
import { inEffect } from './periods.ts'
import { merchantName } from './rule-text.ts'
import {
  CREDITS_APART,
  brandOnlyBrand,
  heldName,
  linesCountSitesText,
  listed,
  money,
  possessive,
  roundCents,
  skippedIssuersText,
} from './text.ts'
import { cardValuation } from './valuation.ts'

export type OfferFilters = {
  kind: 'any' | 'cash' | 'points'
  business: boolean // business cards instead of personal ones
  noAnnualFee: boolean
  includeHeld: boolean
  // Just these card ids, held or not, in place of the filters above and the
  // issuers left out.
  only?: string[]
}

export type OfferSummary = {
  cardId: string
  cardName: string
  issuer: string
  business: boolean
  currency: string // after pooling with the cards in the wallet
  brandOnly?: string
  centsPerUnit: number
  points: number | null
  dollars: number | null
  spend: number
  months: number
  // The window in days, where the issuer states it that way (offer_days).
  days: number | null
  // The stores the qualifying purchase must be outside of ("REI"), by name.
  outside: string | null
  validTo: string | null
  varies: boolean // the amount is the most it can be ("up to")
  note: string | null
  annualFee: number | null
  firstYearFee: number | null // what the first year costs
  bonusValue: number // dollars, at the wallet's point values
  // Why the issuer may not give this offer to this wallet's holder, if so.
  ineligible: string | null
  eligibleFrom: string | null // YYYY-MM a repeat-bonus wait ends
  // What the repeat-bonus rule says when it doesn't rule the offer out: a
  // month it needs, or a date that's only approximate.
  eligibilityNote: string | null
  // The month that would settle eligibilityNote, and where it goes.
  monthAsk: MonthAsk | null
  // Bonus value minus the first year's fee, and minus the IRS card fees its
  // minimum takes (`plan.minimumSpend.irsFee`) where the bonus is counted.
  firstYearValue: number
  // Its statement credits, a year at face value, and firstYearValue with
  // them all used: shown apart, never ranked on.
  credits: number
  firstYearValueIfCreditsUsed: number
  // Its free nights a year, from the first anniversary on, at their "up to"
  // value: shown apart too.
  freeNights: number
  // On the person's spending (or typical amounts), beside the cards they
  // hold; null for a card they hold.
  plan: OfferPlan | null
  held: boolean
  // The day to show: the last check's, or the review with no check on file.
  lastVerified: string
  // With the source check's dates (Catalog.checks): the day to show beside
  // the offer and how it was checked (offerChecked).
  checked?: string
  checkedBy?: CheckedBy | 'review'
  verifiedBy: string
  // The highest public offer earnrate has recorded for the card, and how
  // this one compares; null before earnrate has a record of its offers.
  offerHigh: OfferHigh | null
}

export type MinimumSpend = {
  reachable: boolean
  weeks?: number // absent with an `irsFee`
  // Dollars in IRS card fees on the federal taxes it takes (bonusSpending),
  // absent when it takes none. Not reachable with one: the fee is more than
  // the bonus is worth.
  irsFee?: number
  // Not reachable, and would be if its terms counted taxes.
  taxesLeftOut?: true
}

export type OfferPlan = {
  extraRewards: number // a year, beyond the wallet without it
  // Whether the minimum spend fits in the window with all spending on the
  // card, and how many weeks of it that takes, unless it takes taxes that
  // cost a fee; null with no minimum.
  minimumSpend: MinimumSpend | null
  // extraRewards, plus the bonus less its IRS card fees if reachable, less
  // first-year fees
  yearOne: number
  yearTwo: number // extraRewards less the full fee
  twoYears: number // what it's ranked on
}

export type OfferComparison = {
  offers: OfferSummary[]
  // Offers on cards that need a membership the person hasn't given, valued
  // for a member: out of offers.
  membersOnly: MembersOnly<OfferSummary>[]
  typical: boolean // the spending is typical U.S. amounts
  withoutOffer: string[] // card ids that match the filters but publish no offer
  notes: string[]
}

export type OfferEligibility = {
  // Why the issuer may not give this offer to this wallet's holder, if so.
  ineligible: string | null
  // The month a repeat-bonus wait ends, when one applies.
  eligibleFrom: string | null
  // The repeat-bonus rule's note when it doesn't rule the offer out (a
  // month it needs, an approximate date), with the month to ask for.
  eligibilityNote: string | null
  monthAsk: MonthAsk | null
}

// A card held now is the wallet's own business; only the cards it rules out
// (`not_with`) and the issuer's repeat rule speak to someone getting it new.
// `asNew` asks about a held card too, as if applying for it again (the best
// cards from scratch).
export function offerEligibility(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  today: string,
  asNew = false,
): OfferEligibility {
  const card = catalog.cards.find((c) => c.id === cardId)
  const offer = card?.welcome_offer
  const issuer =
    catalog.issuers.find((i) => i.id === card?.issuer)?.name ?? 'the bank'
  const notWith = offer?.not_with ?? []
  const held = wallet.cards
    .filter((c) => notWith.includes(c.id))
    .map((c) => heldName(catalog, c))
  const none = { eligibleFrom: null, eligibilityNote: null, monthAsk: null }
  if (held.length > 0)
    return {
      ...none,
      ineligible: `Likely not eligible: you hold ${listed(held)}, and ${possessive(issuer)} terms rule out its cardholders.`,
    }
  if (!asNew && wallet.cards.some((c) => c.id === cardId))
    return { ...none, ineligible: null }
  const repeat = bonusEligibility(catalog, wallet, cardId, today)
  if (
    repeat === null ||
    repeat.state === 'eligible' ||
    repeat.state === 'unstated'
  )
    return { ...none, ineligible: null }
  // A missing or approximate month never rules the offer out.
  if (repeat.state === 'needs-date' || repeat.state === 'likely')
    return {
      ineligible: null,
      eligibleFrom: repeat.from,
      eligibilityNote: repeat.text,
      monthAsk: repeat.ask,
    }
  return {
    ineligible: repeat.text,
    eligibleFrom: repeat.from,
    eligibilityNote: null,
    monthAsk: null,
  }
}

// What of a wallet decides who can get a welcome bonus: the cards held and
// their opening and bonus dates, and the card history. Null with neither.
export function historyOf(wallet: Wallet | null): Wallet | null {
  if (!wallet) return null
  const past = wallet.past_cards ?? []
  if (wallet.cards.length === 0 && past.length === 0) return null
  return {
    valuations: {},
    memberships: [],
    cards: wallet.cards.map((c) => ({
      id: c.id,
      cap_usage: {},
      activated: [],
      ...(c.checkout_label === undefined
        ? {}
        : { checkout_label: c.checkout_label }),
      ...(c.opened === undefined ? {} : { opened: c.opened }),
      ...(c.bonus === undefined ? {} : { bonus: c.bonus }),
      ...(c.bonus_received === undefined
        ? {}
        : { bonus_received: c.bonus_received }),
    })),
    ...(past.length > 0 ? { past_cards: past } : {}),
  }
}

export const OFFERS_MAY_DIFFER =
  'A mailed, referral or pre-approved offer can be higher or lower than the public one.'

export const APPLYING_AFFECTS_CREDIT =
  'Applying can affect your credit score, and approval is up to the bank.'

export const RANKED_LEAD = 'Ranked on the first two years together'

// The one line about paying a big bill by card that no issuer's terms give.
export const CARD_SURCHARGE_NOTE =
  "Some vendors add a surcharge for paying by card, or don't take every card, so ask before you pay: a 3% surcharge can cancel much of a bonus."

export { offerCheckedOn }

type OfferTerms = {
  points?: number | null | undefined
  dollars?: number | null | undefined
  spend: number
  months: number
  // Said in place of `months` when the issuer gives the window in days.
  days?: number | null | undefined
  // The stores the qualifying purchases must be outside of, by name.
  outside?: string | null | undefined
  varies?: boolean | undefined
}

// "Up to 60,000 Chase Ultimate Rewards after $4,000 in purchases within 3
// months": one wording for the site, the search pages and the CLI.
export function offerTerms(o: OfferTerms, currencyName: string): string {
  const spend =
    o.spend > 0
      ? `after ${money(o.spend)} in purchases${outsideText(o)} within ${windowText(o)}`
      : noMinimumText(o)
  return `${offerAmount(o, currencyName)} ${spend}`
}

// The same, short enough for a row beside the card's name: "75,000 miles
// after $4,000 in 3 months" (a program named by its points or miles says
// just that).
export function offerShortTerms(o: OfferTerms, currencyName: string): string {
  const spend =
    o.spend > 0
      ? `after ${money(o.spend)}${outsideText(o)} in ${windowText(o)}`
      : noMinimumText(o)
  const unit = /\b(points|miles)$/.exec(currencyName)?.[1] ?? currencyName
  return `${offerAmount(o, unit)} ${spend}`
}

const offerAmount = (o: OfferTerms, currencyName: string) =>
  `${o.varies ? 'Up to ' : ''}${
    o.points !== null && o.points !== undefined
      ? `${o.points.toLocaleString('en-US')} ${currencyName}`
      : money(o.dollars ?? 0)
  }`

const windowText = (o: Pick<OfferTerms, 'months' | 'days'>) =>
  o.days === null || o.days === undefined
    ? `${String(o.months)} month${o.months === 1 ? '' : 's'}`
    : `${String(o.days)} days`

// An issuer that gives days for an offer with no minimum spend wants a
// purchase within them (REI Co-op, Verizon).
export const noMinimumText = (o: Pick<OfferTerms, 'days' | 'outside'>) =>
  `with no minimum spend${
    o.days === null || o.days === undefined
      ? ''
      : `, a purchase${outsideText(o)} within ${String(o.days)} days`
  }`

const outsideText = (o: Pick<OfferTerms, 'outside'>) =>
  o.outside === null || o.outside === undefined ? '' : ` outside ${o.outside}`

// The stores an offer's qualifying purchase must be outside of, by name.
const outsideNames = (
  catalog: Catalog,
  cardId: string,
  o: Parameters<typeof offerOutside>[2],
) => {
  const ids = offerOutside(catalog, cardId, o)
  return ids === undefined
    ? undefined
    : listed(ids.map((id) => merchantName(catalog, id)))
}

// A card's current offer with its window in days, where the issuer states
// one, and the stores its purchase must be outside of, for offerTerms.
export const withOfferDays = <T extends OfferTerms>(
  catalog: Catalog,
  cardId: string,
  o: T,
): T => {
  const days = offerDays(catalog, cardId, o)
  const outside = outsideNames(catalog, cardId, o)
  return days === undefined
    ? o
    : { ...o, days, ...(outside === undefined ? {} : { outside }) }
}

export const offerOrder = (a: OfferSummary, b: OfferSummary) =>
  Number(a.ineligible !== null) - Number(b.ineligible !== null) ||
  (b.plan?.twoYears ?? -Infinity) - (a.plan?.twoYears ?? -Infinity) ||
  b.firstYearValue - a.firstYearValue ||
  a.cardId.localeCompare(b.cardId)

export const WEEKS_A_MONTH = 52 / 12

const sum = (ns: number[]) => ns.reduce((t, n) => t + n, 0)

// A month's spending as it goes toward a card's welcome bonus. `taxes`:
// federal taxes that cost more in IRS fees on this card than the year with it
// (`simulation`) counts, by how much more (`feePct`), least first: the whole
// fee where no card earns it back, so none takes them, and on a business card
// the difference from the personal card they go on. `free`: all the rest.
// `leftOut`: taxes the bank won't count toward the bonus, in neither.
export type BonusSpending = {
  free: number
  taxes: { monthly: number; feePct: number }[]
  leftOut: number
}

export function bonusSpending(
  catalog: Catalog,
  card: Card,
  lines: ResolvedLine[],
  monthly: number, // what the lines add up to
  tried: Pick<Parameters<typeof offerPlan>[3], 'direct'> & {
    addition: Pick<Addition, 'simulation'>
  },
): BonusSpending {
  const { lines: year } = tried.direct?.simulation ?? tried.addition.simulation
  const taxes: BonusSpending['taxes'] = []
  let free = monthly
  let leftOut = 0
  for (const [i, line] of countedLines(catalog, lines).entries()) {
    const { merchant } = line
    if (!isTaxPayment(merchant.category)) continue
    if (!bonusMerchantQualifies(catalog, card.id, merchant)) {
      free -= line.monthly
      leftOut += line.monthly
      continue
    }
    const feeOn = (id: string) =>
      irsFeePct(
        catalog,
        merchant,
        // The no-fee card of `fee_baseline` isn't in the catalog: personal.
        catalog.cards.find((c) => c.id === id),
        line.monthly,
      )
    const feePct = feeOn(card.id)
    const paid = year[i]
    if (feePct === 0 || paid === undefined) continue
    const [only] = paid.cards
    const onCards = Object.entries(
      paid.taxesOnCards ?? (only === undefined ? {} : { [only]: paid.spend }),
    ).map(([id, yearly]) => ({
      monthly: yearly / 12,
      feePct: feePct - feeOn(id),
    }))
    const unpaid = line.monthly - sum(onCards.map((t) => t.monthly))
    for (const t of [...onCards, { monthly: unpaid, feePct }]) {
      if (t.feePct <= EPSILON || t.monthly < HALF_CENT) continue
      free -= t.monthly
      taxes.push(t)
    }
  }
  return {
    // To the cent, so float noise never leaves a minimum a hair short.
    free: free === monthly ? monthly : roundCents(free),
    taxes: taxes.sort((a, b) => a.feePct - b.feePct),
    leftOut,
  }
}

// Whether spending meets an offer's minimum in its window, with everything on
// the card. Taxes that cost a fee go toward it only for what the free
// spending leaves short by the end of the window, and never for a bonus
// (`value`, dollars) worth no more than that fee.
export function minimumSpend(
  spend: number,
  months: number,
  { free, taxes, leftOut }: BonusSpending,
  value: number,
): MinimumSpend | null {
  if (spend <= 0) return null
  const short = spend - free * months
  const taxed = roundCents(sum(taxes.map((t) => t.monthly)))
  if (taxes.length > 0 && short > 0 && (free + taxed) * months >= spend) {
    let left = short
    let fees = 0
    for (const t of taxes) {
      const used = Math.min(left, t.monthly * months)
      fees += (used * t.feePct) / 100
      left -= used
    }
    const irsFee = roundCents(fees)
    return { reachable: value > irsFee, irsFee }
  }
  const weeks = free > 0 ? Math.ceil(spend / (free / WEEKS_A_MONTH)) : Infinity
  const reachable = free * months >= spend
  return {
    reachable,
    weeks: Number.isFinite(weeks) ? weeks : 0,
    ...(!reachable && (free + taxed + leftOut) * months >= spend
      ? { taxesLeftOut: true }
      : {}),
  }
}

// The IRS card fees a counted bonus costs.
export const bonusFee = (minimum: MinimumSpend | null): number =>
  minimum?.reachable === true ? (minimum.irsFee ?? 0) : 0

// A card's two years from what it adds a year (AdditionsRun.tried): its bonus
// counts when `minimum` is null or reachable.
export function offerPlan(
  card: Card,
  bonusValue: number, // dollars
  minimum: MinimumSpend | null,
  tried: {
    addition: Pick<Addition, 'extraRewards' | 'annualFee' | 'simulation'>
    direct: Pick<WalletWhatIf['direct'][number], 'simulation'> | null
  },
): OfferPlan {
  const { addition, direct } = tried
  const reached = minimum === null || minimum.reachable
  // Yearly points come after each anniversary, so not in year one.
  const anniversary = (direct?.simulation ?? addition.simulation).yearlyPoints
    .filter((y) => y.cardId === card.id)
    .reduce((sum, y) => sum + y.value, 0)
  const yearOne = roundCents(
    addition.extraRewards -
      anniversary +
      (reached ? bonusValue - bonusFee(minimum) : 0) -
      (card.first_year_fee ?? card.annual_fee ?? 0),
  )
  const yearTwo = roundCents(addition.extraRewards - addition.annualFee)
  return {
    extraRewards: addition.extraRewards,
    minimumSpend: minimum,
    yearOne,
    yearTwo,
    twoYears: roundCents(yearOne + yearTwo),
  }
}

// `history`, for offers ranked from no cards (`wallet` holds none): the
// cards the person holds and has had, which decide only who can get each
// bonus (historyOf). `run`, for a caller asking again with other filters:
// the cards already tried beside this wallet on this spending today.
export function compareOffers(
  catalog: Catalog,
  wallet: Wallet,
  filters: OfferFilters,
  today: string,
  spending: Spending = { lines: typicalSpendLines(catalog), typical: true },
  history: Wallet | null = null,
  run?: AdditionsRun,
): OfferComparison {
  const held = new Set(wallet.cards.map((c) => c.id))
  const skipped = new Set(wallet.skipped_issuers ?? [])
  const monthly = countedLines(catalog, spending.lines).reduce(
    (sum, l) => sum + l.monthly,
    0,
  )
  const only = filters.only ?? null
  const tried = (business: boolean) => {
    const { current, additions, membersOnly, direct } = simulateAdditions(
      catalog,
      only === null ? wallet : { ...wallet, skipped_issuers: [] },
      spending.lines,
      {
        filters:
          only === null
            ? { ...filters, issuer: null, includeClosed: true }
            : {
                kind: 'any',
                noAnnualFee: false,
                business,
                issuer: null,
                includeClosed: true,
              },
        memberships: wallet.memberships,
        valuations: wallet.valuations,
        start: today,
      },
      // Of every card, only those the loop below lists: trying one is slow.
      only === null
        ? (card) =>
            card.network !== 'store' &&
            card.welcome_offer !== undefined &&
            inEffect(card.welcome_offer, today)
        : (card) => only.includes(card.id),
      run,
    )
    return {
      all: [...additions, ...membersOnly],
      direct,
      assumed: current.assumed,
    }
  }
  const runs = [
    tried(filters.business),
    ...(only === null ? [] : [tried(!filters.business)]),
  ]
  const added = new Map(runs.flatMap((r) => r.all).map((a) => [a.cardId, a]))
  const bookedDirect = new Map(
    runs.flatMap((r) => r.direct).map((d) => [d.cardId, d]),
  )
  const paid = paidMemberships(catalog, {
    memberships: wallet.memberships,
    heldCards: [...held],
    merchantIds: spending.lines.map((l) => l.merchant.merchantId),
  })
  const offers: OfferSummary[] = []
  const membersOnly: MembersOnly<OfferSummary>[] = []
  const withoutOffer: string[] = []
  for (const card of catalog.cards) {
    if (only !== null) {
      if (!only.includes(card.id)) continue
    } else {
      if (card.network === 'store') continue
      if (!filters.includeHeld && held.has(card.id)) continue
      if (skipped.has(card.issuer)) continue
      if (
        !matchesFilters(card, { ...filters, issuer: null, includeClosed: true })
      )
        continue
    }

    const offer = card.welcome_offer
    if (!offer || !inEffect(offer, today)) {
      withoutOffer.push(card.id)
      continue
    }
    const valuation = cardValuation(catalog, wallet, card)
    const value =
      bonusDollars(card, valuation.centsPerUnit, offer.points, offer.dollars) ??
      0
    const firstYearFee = card.first_year_fee ?? card.annual_fee ?? null
    const membership = missingMembership(card, paid)
    // A free night comes after each anniversary, so not in year one.
    const year = allCreditsYear(catalog, card, today, wallet.valuations)
    const credits = roundCents(year.yearly - year.nights)
    const addition = added.get(card.id)
    const tried = addition && {
      addition,
      direct: bookedDirect.get(card.id) ?? null,
    }
    const minimum = tried
      ? minimumSpend(
          offer.spend,
          offer.months,
          bonusSpending(catalog, card, spending.lines, monthly, tried),
          value,
        )
      : null
    const plan: OfferPlan | null = tried
      ? offerPlan(card, value, minimum, tried)
      : null
    const firstYearValue = roundCents(
      value - (firstYearFee ?? 0) - bonusFee(minimum),
    )
    const brandOnly =
      offer.points === undefined
        ? null
        : brandOnlyBrand(catalog, valuation.currency)
    const checked =
      catalog.checks === undefined ? null : offerChecked(card, catalog)
    const summary: OfferSummary = {
      cardId: card.id,
      cardName: card.name,
      issuer: card.issuer,
      business: card.business,
      currency: valuation.currency,
      ...(brandOnly === null ? {} : { brandOnly }),
      centsPerUnit: valuation.centsPerUnit,
      points: offer.points ?? null,
      dollars: offer.dollars ?? null,
      spend: offer.spend,
      months: offer.months,
      days: offerDays(catalog, card.id, offer) ?? null,
      outside: outsideNames(catalog, card.id, offer) ?? null,
      validTo: offer.valid_to ?? null,
      varies: offer.varies === true,
      note: offer.note ?? null,
      annualFee: card.annual_fee ?? null,
      firstYearFee,
      bonusValue: roundCents(value),
      ...(history === null
        ? offerEligibility(catalog, wallet, card.id, today, held.has(card.id))
        : offerEligibility(catalog, history, card.id, today, true)),
      firstYearValue,
      credits,
      firstYearValueIfCreditsUsed: roundCents(firstYearValue + credits),
      freeNights: year.nights,
      plan,
      held: held.has(card.id),
      lastVerified: checked?.day ?? offerCheckedOn(card),
      ...(checked === null
        ? {}
        : { checked: checked.day, checkedBy: checked.by }),
      verifiedBy: card.verified_by,
      offerHigh: offerHigh(catalog, card, today),
    }
    if (membership === null) offers.push(summary)
    else membersOnly.push({ ...summary, membership })
  }
  offers.sort(offerOrder)
  membersOnly.sort(offerOrder)

  const cardName = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.name ?? id
  // Only where a card ranked ahead, or one named, was counted that way.
  const direct = directBookingListText(
    offers.flatMap((o) =>
      only !== null || (o.plan?.twoYears ?? 0) > 0
        ? (bookedDirect.get(o.cardId) ?? [])
        : [],
    ),
  )
  const assumed = runs[0]?.assumed
  const counted = catalog.cards.filter(
    (c) => held.has(c.id) || offers.some((o) => o.cardId === c.id),
  )
  const notes = [
    only === null
      ? `Compares the ${String(catalog.cards.length)} cards earnrate knows, not every card on the market.`
      : `Compares only the cards you named: ${listed(only.map(cardName))}.`,
    `Each offer is the public one on the bank's page on the date shown; earnrate checks them twice a week. Its history line is the highest public offer earnrate has recorded for the card. That misses offers that came and went between checks, and offers sent to people directly. ${OFFERS_MAY_DIFFER} Banks also limit who can get a bonus: each card's note says how, and cards you have or had are checked against the bank's repeat-bonus rule.`,
    APPLYING_AFFECTS_CREDIT,
    `${RANKED_LEAD}: what each card ${wallet.cards.length > 0 ? 'adds to your cards' : 'earns'} on ${spending.typical ? 'typical U.S. spending' : 'your spending'}${wallet.cards.length > 0 ? ' (it takes the purchases where it earns more)' : ''}, plus the welcome bonus in year one if the minimum spend fits in the window with all your spending on it, less each year's annual fee. Year one counts the card at its standard rates${offers.some((o) => (catalog.cards.find((c) => c.id === o.cardId)?.yearly_points.length ?? 0) > 0) ? ', and points a card gives every year from year two, after its first anniversary' : ''}.`,
    `First-year value is the bonus alone at your point values, less the first year's fee${[...offers, ...membersOnly].some((o) => bonusFee(o.plan?.minimumSpend ?? null) > 0) ? ' and any IRS card fees its minimum takes' : ''}.`,
    ...linesCountSitesText(
      countedLines(catalog, spending.lines)
        .filter((l) => countsTravelSites(catalog, l))
        .map((l) => l.label),
    ),
    ...likeNotes(spending.lines),
    ...taxNotes(catalog, spending.lines, counted),
    ...(assumed === undefined ? [] : [assumed]),
    ...(direct === null ? [] : [direct]),
    CREDITS_APART,
    ...(skipped.size > 0 && only === null
      ? [skippedIssuersText(catalog, [...skipped])]
      : []),
  ]
  return { offers, membersOnly, withoutOffer, notes, typical: spending.typical }
}
