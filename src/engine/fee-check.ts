// "Is the fee worth it?" as what covers the fee. The card is counted
// alongside the alternative (a no-fee card at `fee_baseline`'s rate, or the
// person's cards), never instead of it: spending counts only where this card
// earns more. Node-free: earnrate.dev and the iPhone app run it.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  perkLabel,
  TOP_PERK_KINDS,
  type Brand,
  type CardPerk,
  type CountedPerkKind,
} from '../schema/perks.ts'
import type { Wallet } from '../schema/wallet.ts'
import {
  BAGS,
  BRAND_LEVEL,
  BRAND_NAMES,
  brandLine,
  brandOf,
  brandSpendingText,
  CREDIT_EACH_TEXT,
  perkCountedText,
  perkDollars,
  perksAdded,
  pricedPerks,
  shortBrand,
  TRIPS_TEXT,
  tripsFor,
  typedAtBrand,
} from './brand-use.ts'
import {
  catalogOn,
  linkTermsText,
  namedPerks,
  termsText,
  yearAhead,
} from './account-terms.ts'
import { EPSILON, HALF_CENT } from './compare.ts'
import {
  aloneOn,
  lineAt,
  nextToBaseline,
  PART_LABELS,
  rateWords,
  SPEND_BONUS,
  sum,
  type BaselineSide,
  type BasisRow,
  type Curve,
  type Side,
} from './fee-baseline.ts'
import { paidMembershipFor } from './checkout.ts'
import { allCreditsYear, creditChoices } from './credits.ts'
import { idealHolding } from './explore.ts'
import { feeCall } from './fee-verdict.ts'
import {
  EARNING_ONLY,
  feeLevels,
  SPENDING_LEVELS,
  type FeeBonus,
  type FeeLevel,
  type FeeLine,
  type FeeRate,
  type FeeSide,
  type FeeYear,
  type SpendingLevel,
} from './fee-worth.ts'
import { isFederalTax } from './federal-tax.ts'
import { creditWorth } from './held-text.ts'
import { membershipCosts, paidMemberships } from './memberships.ts'
import {
  addedParts,
  coveredDollars,
  renewalDue,
  type Spending,
} from './renewal.ts'
import {
  BRAND_LEVELS,
  directBookingText,
  projectedWallet,
  simulateBeside,
  taxNotes,
  typicalSpendLines,
  type BrandLevel,
  type ResolvedLine,
  type Simulation,
} from './simulate.ts'
import {
  CAP_PERIODS,
  capitalize,
  creditsOnlyIf,
  currencyName,
  FREE_NIGHT_NAME,
  inOrder,
  listed,
  MEMBERSHIP_AS_FEE,
  num,
  paidMembershipLeftOut,
  paidMembershipNeeds,
  paidMembershipNotCounted,
  pct,
  shortCardName,
  shortDate,
  sitesCountedText,
  type Voice,
  wholeDollars,
} from './text.ts'
import { currencyValuation } from './valuation.ts'
import { yearlyPointsCounted, yearlyPointsText } from './yearly-points.ts'

export const FEE_CHECK_TITLE = 'Is the fee worth it?'
export const FEE_CHECK_COUNTED = "What's counted"
export const FEE_CHECK_NOT_COUNTED = 'Not counted'
export const FEE_CHECK_COMPARED = 'Compared with'
// Over the two bars: what the card earns, then its fee.
export const FEE_CHECK_EARNS = 'Earns'
export const FEE_CHECK_FEE = 'Fee'
// Under the perks opened from "and N more", the way back.
export const FEE_CHECK_FEWER = 'Show fewer'
// The section with every dropdown closed: no more words than this, and no
// line longer than this many characters (`feeCheckCollapsed`).
export const FEE_CHECK_WORDS_MAX = 60
export const FEE_CHECK_LINE_MAX = 40
export const FEE_CHECK_PERKS_MAX = 3

export type FeeCheckAgainst = 'baseline' | 'cards'
export type FeeCheckLevelId = SpendingLevel | BrandLevel
export type FeeCheckKind = 'worth' | 'even' | 'not'
export type FeeCheckPartKind = 'credits' | 'points' | 'earning' | 'perks'

type LevelPerk = { label: string; detail: string; value: number }

type LevelBasis = {
  id: FeeCheckLevelId
  name: string // "Typical", "A few trips"
  hint: string // "About $1,990 a month on everything"
  short: string // the same beside its question: "$1,990 a month"
  lead: string // the sentence's start: "At typical spending"
  baseline: BaselineSide
  // `perks`: the counted perks beside those cards, where that differs from
  // `perks` below.
  cards: (Side & { perks?: LevelPerk[] }) | null
  // Next to the person's cards, when a travel line is booked direct for
  // every card: what's said ("Counts flights booked direct, …") and the
  // card's own site bookings still counted, in place of the basis's.
  direct: { text: string; sites: string; was: string } | null
  // Next to the person's cards, categories an issuer picks that they saved
  // none for: "Assumes the best categories for this spending: …".
  assumed: string | null
  perks: LevelPerk[] // counted here
  // What's counted as an answer in words says it, where nothing can be
  // tapped: the one brand level used, and a credit left out by what it needs.
  said: { baseline: string[]; cards: string[] | null }
}

export type FeeCheckBasis = {
  cardId: string
  name: string // "Amex Gold"
  fee: number // whole dollars
  held: boolean
  rate: number // the baseline card's, percent
  // The other comparison, when the person has cards besides this one: the
  // section then opens on it.
  cards: { name: string; note: string } | null
  tap: { kind: 'spending' | 'brand'; ask: string; level: FeeCheckLevelId }
  levels: LevelBasis[]
  // The card's credits and free nights with a dollar value. `used`: the
  // person holds the card and has marked it used; `skipped`: they hold it
  // and said they don't use it, so it's never "not yet marked".
  // `membership`: one it needs that's free only for a trial, then paid for
  // ("Instacart+").
  credits: {
    id: string
    name: string
    worth: string | null
    yearly: number
    used: boolean
    skipped: boolean
    membership: string | null
  }[]
  // Perks named, never counted, in the order shown. `top`: may be among the
  // first three.
  perks: { line: string; top: boolean }[]
  perksLabel: string // the counted perks' legend: "Checked bags"
  // A points card: its value now, the most its points can be worth, and
  // what one is called.
  points: { cents: number; top: number; unit: string } | null
  counted: { baseline: string[]; cards: string[] | null }
}

export type FeeCheckPart = {
  kind: FeeCheckPartKind
  label: string
  value: number // whole dollars a year, zero or more
}

export type FeeCheckRow = {
  label: string
  detail: string
  value: string // "+$75", "$0", "Costs $75"
  zero: boolean
}

export type FeeCheckCredits = {
  title: string // "Credits you'd use", "Credits you use"
  summary: string // "All 3 · $560/yr", "2 of 4 · $240/yr", "None marked"
  tiles: {
    id: string
    name: string
    worth: string | null
    picked: boolean
    needs: string | null // "Needs paid Instacart+"
  }[]
}

export type FeeCheckView = {
  headline: string // "Covers $95 of its $229 fee", "Covers its $325 fee"
  result: string // "$136 ahead", "$134 short", "About even"
  resultNote: string // "next to a no-fee 2% card"
  kind: FeeCheckKind
  // Next to the person's cards, when it adds nothing: its line is the
  // headline and its note takes the result's place.
  zero: { line: string; note: string } | null
  // What covers the fee, in the bar's order. They add up to `covered`.
  parts: FeeCheckPart[]
  covered: number
  fee: number
  // A held card's credits not marked used: drawn beside the bar, not in it.
  potential: { label: string; value: number } | null
  against: {
    label: string
    options: { id: FeeCheckAgainst; name: string }[]
    selected: FeeCheckAgainst
  } | null
  // Less / Typical / More, or how much the person uses the card's brand.
  // Null when no level changes the figure.
  tap: {
    kind: 'spending' | 'brand'
    ask: string
    options: { id: FeeCheckLevelId; name: string }[]
    selected: FeeCheckLevelId
    hint: string
    // What the choice means, shortened to sit on its question's line:
    // "$1,990 a month", "3 trips, $1,000 a year". What it leaves out is in
    // "What's counted".
    short: string
  } | null
  rows: { title: string; items: FeeCheckRow[] }
  // Null for a card with no perks to name.
  notCounted: { shown: string[]; more: string[] } | null
  breakEven: string | null // "Covers its fee if a mile is worth 1.15¢"
  pointValue: number | null // that value, in cents
  credits: FeeCheckCredits | null
  counted: string[]
  // `counted` for an answer in words (`LevelBasis.said`).
  said: string[]
  sentence: string
  // A held card's credits not yet marked, counted, in the answer's words:
  // "Counting its $424 in credits, it would be $308 ahead. Say which ones
  // you use and they'll be counted."
  ifMarked: string | null
  // The same without the ask, as a screen shows it under the result, where
  // the credit picker sits right below.
  ifMarkedLine: string | null
}

const LEVEL_NAMES: Record<SpendingLevel, string> = {
  less: 'Less',
  typical: 'Typical',
  more: 'More',
}
const SPENDING_ASK = 'How much do you spend?'
const BRAND_ASKS: Record<Brand['kind'], (name: string) => string> = {
  airline: (name) => `Fly ${name}?`,
  hotel: (name) => `Stay at ${name}?`,
  store: (name) => `Shop at ${name}?`,
}
const BRAND_IDS = Object.keys(BRAND_LEVELS) as BrandLevel[]
const SPENDING_IDS = Object.keys(SPENDING_LEVELS) as SpendingLevel[]

// A counted perk in the bar's legend and in the brand tap's hint.
const COUNTED_LEGEND: Record<CountedPerkKind, string> = {
  'checked-bag': 'Checked bags',
}

const UNMARKED = 'Credits not yet marked'
const IF_MARKED_ASK = "Say which ones you use and they'll be counted."
const ZERO_LINE = 'Your cards already cover it'

const wordsIn = (text: string) =>
  text.split(/\s+/).filter((w) => w !== '').length

const roundTrips = (n: number) =>
  `${String(n)} round ${n === 1 ? 'trip' : 'trips'}`
const tripCount = (n: number) => `${String(n)} ${n === 1 ? 'trip' : 'trips'}`
// Whole dollars that add up to the whole-dollar `total`: each rounded, then
// the dollar or two rounding lost or gained moved to the rows it moves
// least. Among rows it moves as little, a dollar gained goes to the first
// and a dollar lost comes from the last, so a row never shows less than
// an equal one below it.
function wholeRows(values: number[], total: number): number[] {
  const whole = values.map((v) => Math.round(v))
  let left = Math.round(total) - sum(whole)
  const step = Math.sign(left)
  const order = values
    .map((v, i) => ({ i, off: (v - (whole[i] ?? 0)) * step }))
    .sort((a, b) =>
      Math.abs(b.off - a.off) > EPSILON ? b.off - a.off : (a.i - b.i) * step,
    )
  for (let k = 0; left !== 0 && order.length > 0; k++) {
    const at = order[k % order.length]?.i ?? 0
    whole[at] = (whole[at] ?? 0) + step
    left -= step
  }
  return whole
}

// The lowest point value, from `from` up to `top`, at which the curve
// comes to `need` dollars a year; null when none does.
function pointValueFor(
  c: Curve,
  need: number,
  from: number,
  top: number,
  rate: number,
): number | null {
  const stops = [
    ...new Set(
      c.parts
        .map((p) => (p.over ?? rate) / p.rate)
        .filter((v) => v > from && v < top),
    ),
  ].sort((a, b) => a - b)
  let lo = from
  for (const hi of [...stops, top]) {
    const { slope, start } = lineAt(c, lo, rate)
    if (slope * lo + start >= need - EPSILON) return lo
    const at = slope > 0 ? (need - start) / slope : Infinity
    if (at < hi || (hi === top && at <= top + EPSILON)) return Math.min(at, top)
    lo = hi
  }
  return null
}

// Up to the next twentieth of a cent.
const roundedUp = (cents: number) => Math.ceil(cents * 20 - 1e-6) / 20

// What the card adds to the person's cards at one level, a row a line.
function cardsSide(
  catalog: Catalog,
  card: Card,
  level: { extra: number; lines: FeeLine[] | null; bonuses: FeeBonus[] },
  federal: readonly string[], // labels of lines counted after the IRS fee
): Side {
  const nameOf = (id: string) => {
    const found = catalog.cards.find((c) => c.id === id)
    return found === undefined ? id : shortCardName(found.name)
  }
  const cardNames = (s: FeeSide) => inOrder(s.cardIds.map(nameOf))
  const lineDetail = (x: FeeLine) => {
    const words = (r: FeeRate) => rateWords(r, federal.includes(x.label))
    const versus = (own: FeeRate, rival: FeeSide | null) =>
      rival === null
        ? `${words(own)} here`
        : `${words(own)} vs. ${words(rival)} on ${cardNames(rival)}`
    if (x.added >= HALF_CENT && x.part !== null)
      return `${versus(x.part.own, x.part.rival)}, on ${wholeDollars(x.part.spend)} a year`
    if (Math.abs(x.added) >= HALF_CENT) return versus(x.own, x.rival)
    const other = x.winner?.cardIds.includes(card.id) ? x.rival : x.winner
    if (other === null) return ''
    return `${cardNames(other)} already ${other.cardIds.length > 1 ? 'earn' : 'earns'} ${words(other)}`
  }
  const own = (b: FeeBonus) => b.cardId === card.id && b.milestone === null
  const unit = currencyName(catalog, card.currency)
  const bonusRow = (b: FeeBonus): BasisRow => {
    const what =
      b.milestone === null
        ? 'Whatever you spend'
        : `${wholeDollars(b.milestone.spend)} in ${CAP_PERIODS[b.milestone.period]}`
    return {
      part: 'earning',
      label: b.milestone === null ? PART_LABELS.points : SPEND_BONUS,
      detail:
        b.added < 0 && b.milestone !== null
          ? `${nameOf(b.cardId)} misses its ${wholeDollars(b.milestone.spend)} spend bonus`
          : b.cardId === card.id
            ? what
            : `${nameOf(b.cardId)}: ${what}`,
      added: b.added,
    }
  }
  const everyYear = Math.max(
    0,
    sum(level.bonuses.filter(own).map((b) => b.added)),
  )
  const { points, earning } = addedParts(level.extra, everyYear)
  const earned: BasisRow[] = [
    ...(level.lines ?? []).map((x) => ({
      part: 'earning' as const,
      label: x.label,
      detail: lineDetail(x),
      added: x.added,
    })),
    ...level.bonuses.filter((b) => !own(b)).map(bonusRow),
  ]
  return {
    points,
    earning,
    rows: [
      ...(everyYear >= HALF_CENT
        ? [
            {
              part: 'points' as const,
              label: PART_LABELS.points,
              detail: capitalize(
                listed(
                  card.yearly_points.map((y) => yearlyPointsText(y, unit)),
                ),
              ),
              added: everyYear,
            },
          ]
        : []),
      ...earned
        .filter((r) => r.added >= HALF_CENT)
        .sort((a, b) => b.added - a.added),
      ...earned
        .filter((r) => r.added <= -HALF_CENT)
        .sort((a, b) => a.added - b.added),
      ...earned.filter((r) => Math.abs(r.added) < HALF_CENT),
    ],
  }
}

// "Seat upgrades: Extra Legroom", or the label alone when that's too long
// a line.
function perkLine(perk: CardPerk): string {
  const label = perkLabel(perk)
  if (perk.with === undefined) return label
  const full = `${label}: ${perk.with}`
  return full.length <= FEE_CHECK_LINE_MAX ? full : label
}

const pointUnit = (currency: string) =>
  /miles$/i.test(currency) ? 'mile' : 'point'

// Whether a card has the section: a fee, open to applications, and a
// baseline card on file to weigh it against.
export const hasFeeCheck = (catalog: Catalog, card: Card): boolean =>
  Boolean(card.annual_fee) &&
  card.applications_closed === undefined &&
  catalog.perks?.fee_baseline !== undefined

// Null for a card with no fee section. `wallet` is the person's saved cards
// (leave out one with problems); `spending` their own amounts in place of
// the typical month.
export function feeCheckBasis(
  from: Catalog,
  card: Card,
  today: string,
  given: {
    wallet?: Wallet | null
    spending?: Spending | null
    voice?: Voice
  } = {},
): FeeCheckBasis | null {
  const catalog = catalogOn(from, today)
  const perks = catalog.perks
  const baseline = perks?.fee_baseline
  const wallet = given.wallet ?? null
  // Someone who has a card closed to applications still pays its fee.
  if (
    !hasFeeCheck(catalog, card) &&
    !wallet?.cards.some((h) => h.id === card.id)
  )
    return null
  if (!card.annual_fee || perks === undefined || baseline === undefined)
    return null
  const { rate } = baseline
  const spending = given.spending ?? null
  const valuations = wallet?.valuations ?? {}
  const held = wallet?.cards.find((h) => h.id === card.id) ?? null
  const others =
    wallet !== null &&
    wallet.cards.some(
      (h) => h.id !== card.id && catalog.cards.some((c) => c.id === h.id),
    )
  const yours = spending !== null && !spending.typical
  const base = yours ? spending.lines : typicalSpendLines(catalog)
  const federal = base
    .filter((l) => isFederalTax(l.merchant))
    .map((l) => l.label)
  const monthly = sum(base.map((l) => l.monthly))
  const name = shortCardName(card.name)
  const paid = paidMemberships(catalog, {
    memberships: wallet?.memberships ?? [],
    heldCards: (wallet?.cards ?? [])
      .filter((h) => h.id !== card.id)
      .map((h) => h.id),
    merchantIds: base.map((l) => l.merchant.merchantId),
  })
  const membershipFee = sum(
    membershipCosts(catalog, [card], paid).map((m) => m.annualFee),
  )
  const fee = Math.round(card.annual_fee + membershipFee)
  const valuation = currencyValuation(catalog, { valuations }, card.currency)
  const cents = valuation.centsPerUnit
  const currency = currencyName(catalog, card.currency)

  const brand = brandOf(catalog, card)
  // The person's own dollars a year there. They're in `base` already, so the
  // tap is on spending, not on how much they use the brand.
  const own =
    brand === null || spending === null
      ? null
      : typedAtBrand(catalog, brand, spending)
  const typed = own?.yearly ?? null
  const start = held === null ? today : (renewalDue(held, today) ?? today)
  const entry = (perks.card_perks ?? []).find((p) => p.card === card.id)
  // Its credits and perks over that year, as the renewal leaves them.
  const ahead = held && yearAhead(catalog, card, held, start)
  const inOrderShown = namedPerks(catalog, card, ahead, start).sort(
    (a, b) => a.order - b.order,
  )
  const counted = pricedPerks(catalog, card.id, brand)
  const perksOn = (trips: number, beside: boolean) =>
    perksAdded(
      catalog,
      card.id,
      brand,
      trips,
      beside ? (wallet?.cards ?? []) : [],
      start,
    )
  const perkRows = (trips: number, beside: boolean): LevelPerk[] =>
    perksOn(trips, beside).flatMap((p) =>
      p.full === 0 || p.given !== null
        ? []
        : [
            {
              label: perkLabel(p.perk),
              detail: `${String(trips * 2)} flights, ${BAGS} each, ${wholeDollars(p.price.each_way)} a bag at ${brand === null ? '' : shortBrand(brand)}`,
              value: p.value,
            },
          ],
    )
  // The card's side beside the person's cards, with the perks they change.
  const besideCards = (side: Side, trips: number): LevelBasis['cards'] =>
    perkDollars(perksOn(trips, true)) === perkDollars(perksOn(trips, false))
      ? side
      : { ...side, perks: perkRows(trips, true) }

  const baselineYear = { rate, valuations, today }
  const alone = (lines: ResolvedLine[]) =>
    aloneOn(catalog, card, lines, baselineYear)
  const besideBaseline = (lines: ResolvedLine[], run: Simulation) =>
    nextToBaseline(catalog, card, lines, baselineYear, run)
  const scaled = (factor: number) =>
    base.map((l) => ({ ...l, monthly: l.monthly * factor }))

  const typicalRun = alone(base)
  // The best picks beside the person's cards, but for categories the issuer
  // picks: `feeLevels` finds those.
  const ownPicks = () => {
    const beside =
      wallet === null || card.choices.every((c) => c.automatic)
        ? typicalRun
        : simulateBeside(
            catalog,
            projectedWallet(wallet, catalog, today).cards,
            card,
            base,
            {
              memberships: wallet.memberships,
              valuations,
              start: today,
              parts: true,
              held: wallet.cards.map((c) => c.id),
            },
          )
    return Object.fromEntries(
      Object.entries(beside.cards.at(-1)?.picks ?? {}).filter(
        ([id]) => !card.choices.some((c) => c.id === id && c.automatic),
      ),
    )
  }
  // The person's cards with this one among them, as `feeLevels` reads them.
  const withCard =
    wallet === null || !others
      ? null
      : held !== null
        ? wallet
        : {
            ...wallet,
            cards: [...wallet.cards, idealHolding(card, today, ownPicks())],
          }
  // Lines that always get a row next to the person's cards: where the card
  // earns more than its everyday rate.
  const bonusLines = base.filter(
    (line) =>
      (typicalRun.lines.find((l) => l.label === line.label)?.returnPct ?? 0) >
      card.base_rate * cents + EPSILON,
  )
  // `feeLevels` scales every line of `lines` by each of SPENDING_LEVELS.
  const nextToCards = (
    lines: ResolvedLine[],
    shown: ResolvedLine[],
    runs: (factor: number) => Simulation,
  ) => {
    if (withCard === null) return null
    const w: FeeYear = {
      card,
      lines: shown,
      typical: 1,
      yours,
      everywhere: true,
      sites: [],
      credits: null,
      unvaluedNights: [],
      held: held !== null,
      rivals: 0,
      at: (factor) => {
        const run = runs(factor)
        return { card: run, best: run }
      },
    }
    return feeLevels(catalog, w, today, withCard, {
      lines,
      typical: false,
    })
  }

  // The card's own site bookings counted, but on lines booked direct.
  const sitesOn = (direct: string[]) =>
    sitesCountedText(
      typicalRun.lines.flatMap((l) =>
        direct.includes(l.label)
          ? []
          : (l.through ?? [])
              .filter((t) => t.cardId === card.id)
              .map((t) => ({ what: t.what, site: t.site, prepaid: t.prepaid })),
      ),
    )
  const directOf = (level: FeeLevel | undefined) =>
    level?.direct == null
      ? null
      : {
          text: directBookingText(level.direct),
          sites: sitesOn(level.direct.lines),
          was: sitesOn([]),
        }
  const levels: Omit<LevelBasis, 'said'>[] = []
  if (brand !== null && typed === null) {
    for (const id of BRAND_IDS) {
      const { trips, yearly } = BRAND_LEVELS[id]
      const there = brandLine(brand, yearly)
      const lines = [...base, there]
      const run = alone(lines)
      const next = nextToCards(lines, [...bonusLines, there], () => run)
      const typical = next?.find((l) => l.level === 'typical')
      levels.push({
        id,
        name: BRAND_NAMES[brand.kind][id],
        hint:
          counted.length > 0
            ? `${roundTrips(trips)}, ${wholeDollars(yearly)} a year, ${BAGS}`
            : `About ${wholeDollars(yearly)} a year`,
        short:
          counted.length > 0
            ? `${tripCount(trips)}, ${wholeDollars(yearly)} a year`
            : `${wholeDollars(yearly)} a year`,
        lead:
          counted.length > 0
            ? `With ${roundTrips(trips)} and ${wholeDollars(yearly)} a year at ${shortBrand(brand)},`
            : `With ${wholeDollars(yearly)} a year at ${shortBrand(brand)},`,
        baseline: besideBaseline(lines, run),
        cards:
          typical === undefined
            ? null
            : besideCards(cardsSide(catalog, card, typical, federal), trips),
        direct: directOf(typical),
        assumed: typical?.assumed ?? null,
        perks: perkRows(trips, false),
      })
    }
  } else {
    const runs = new Map<number, Simulation>(
      SPENDING_IDS.map((id) => [
        SPENDING_LEVELS[id],
        id === 'typical' ? typicalRun : alone(scaled(SPENDING_LEVELS[id])),
      ]),
    )
    const next = nextToCards(
      base,
      bonusLines,
      (factor) => runs.get(factor) ?? typicalRun,
    )
    const whose = yours ? 'your' : 'typical'
    const leads: Record<SpendingLevel, string> = {
      less: `At half ${whose} spending`,
      typical: yours ? 'On your spending' : 'At typical spending',
      more: `At twice ${whose} spending`,
    }
    for (const id of SPENDING_IDS) {
      const factor = SPENDING_LEVELS[id]
      const level = next?.find((l) => l.level === id)
      const trips = tripsFor((typed ?? 0) * factor)
      levels.push({
        id,
        name: id === 'typical' && yours ? 'Yours' : LEVEL_NAMES[id],
        hint: `About ${wholeDollars(monthly * factor)} a month on everything`,
        short: `${wholeDollars(monthly * factor)} a month`,
        lead: leads[id],
        baseline: besideBaseline(
          scaled(factor),
          runs.get(factor) ?? typicalRun,
        ),
        cards:
          level === undefined
            ? null
            : besideCards(cardsSide(catalog, card, level, federal), trips),
        direct: directOf(level),
        assumed: level?.assumed ?? null,
        perks: perkRows(trips, false),
      })
    }
  }

  const choices = creditChoices(catalog, card, ahead, start, valuations)
  const credits = choices.flatMap((x) =>
    x.yearly === null || x.yearly <= 0
      ? []
      : [
          {
            id: x.id,
            name: x.name,
            worth: creditWorth(x),
            yearly: x.yearly,
            used: held !== null && x.answer === 'used',
            skipped: held !== null && x.answer === 'skipped',
            membership: paidMembershipFor(catalog, card.id, x.id),
          },
        ],
  )

  const starting = credits.filter((x) => x.membership === null)
  const leftOut = credits.filter((x) => x.membership !== null)
  const year = allCreditsYear(catalog, card, start, valuations, held)
  const onlyIf = year.creditIds.length === 0 ? '' : creditsOnlyIf(year, true)
  const yearly = yearlyPointsCounted(catalog, card)
  const saved =
    card.currency !== 'cash' && valuations[card.currency] !== undefined
  const sites = sitesOn([])
  // `said`: the level an answer in words is at; null for the screen's lines.
  // `beside`: next to the person's cards.
  const shared = (
    said: FeeCheckLevelId | null,
    beside: boolean,
    siteLine = sites,
  ) => [
    card.currency === 'cash'
      ? 'Cash back at face value.'
      : `${currency} at ${num(cents)}¢ each, ${saved ? 'your saved value' : "earnrate's default"}.`,
    `${yours ? `The spending is yours, about ${wholeDollars(monthly)} a month` : `The spending is a typical month of about ${wholeDollars(monthly)}`}, the same every month.`,
    brand === null
      ? ''
      : typed !== null
        ? brandSpendingText(brand, {
            yearly: typed,
            typed: true,
            at: own?.at ?? [],
            level: BRAND_LEVEL,
          })
        : said !== null && said in BRAND_LEVELS
          ? brandSpendingText(brand, {
              yearly: BRAND_LEVELS[said as BrandLevel].yearly,
              typed: false,
              at: [],
              level: said as BrandLevel,
            })
          : `${shortBrand(brand)} spending comes on top: ${inOrder(
              BRAND_IDS.map((id) => wholeDollars(BRAND_LEVELS[id].yearly)),
              'or',
            )} a year.`,
    ...taxNotes(catalog, base, [card]),
    siteLine,
    credits.length === 0
      ? ''
      : held !== null
        ? "Credits at face value, only the ones you've marked used."
        : starting.length === 0
          ? ''
          : `Credits at face value: ${inOrder(starting.map((x) => `${x.name} ${wholeDollars(x.yearly)}`))}.${onlyIf === '' ? '' : ` ${onlyIf}`}`,
    (given.voice === 'neutral'
      ? linkTermsText(catalog, [card.id], today)
      : held && termsText(catalog, card, held, start, today)) ?? '',
    said !== null
      ? leftOut
          .filter((x) => !x.used)
          .map((x) =>
            paidMembershipNotCounted({
              name: x.name,
              yearly: x.yearly,
              membership: x.membership ?? '',
            }),
          )
          .join(' ')
      : held !== null || leftOut.length === 0
        ? ''
        : paidMembershipLeftOut(
            leftOut.map((x) => ({
              name: x.name,
              membership: x.membership ?? '',
            })),
          ),
    year.unvaluedNightIds.length === 0
      ? ''
      : held !== null
        ? `Its ${FREE_NIGHT_NAME} isn't counted until you say what it's worth to you.`
        : `Its ${FREE_NIGHT_NAME} isn't counted: with no point cap, what it's worth depends on the hotel.`,
    yearly === null ? '' : `It counts ${yearly}.`,
    ...(brand === null || typed === 0
      ? []
      : perksOn(BRAND_LEVELS[BRAND_LEVEL].trips, beside).map((p) =>
          perkCountedText(brand, p),
        )),
    typed !== 0 &&
    perksOn(BRAND_LEVELS[BRAND_LEVEL].trips, beside).some((p) => p.shared)
      ? CREDIT_EACH_TEXT
      : '',
    typed !== null && typed > 0 && counted.length > 0 ? TRIPS_TEXT : '',
    `The regular ${wholeDollars(card.annual_fee ?? 0)} annual fee${membershipFee > 0 ? `, and ${MEMBERSHIP_AS_FEE}` : ''}; no welcome bonus or first-year rates.`,
    entry === undefined ? EARNING_ONLY : '',
  ]
  const named = inOrderShown.filter((p) => !counted.some((c) => c.perk === p))
  const [legendKind] = counted.map((x) => x.price.kind)
  const saidLevel = (said: FeeCheckLevelId | null) =>
    levels.find((l) => l.id === said)
  const saidDirect = (said: FeeCheckLevelId | null) =>
    saidLevel(said)?.direct ?? null
  const countedFor = (said: FeeCheckLevelId | null) => ({
    baseline: [
      `Compared with a no-fee card that earns ${pct(rate)} on everything. Spending counts only where this card earns more.`,
      ...shared(said, false),
    ].filter((s) => s !== ''),
    cards:
      withCard === null
        ? null
        : [
            held !== null
              ? 'What it adds is what your cards earn a year with it, less what your other cards would earn on the same spending without it, each purchase on the card that earns the most.'
              : 'What it adds is what your cards would earn a year with it, less what they earn now on the same spending, each purchase on the card that earns the most.',
            ...shared(said, true, saidDirect(said)?.sites),
            start === today
              ? ''
              : `The year counted starts at its renewal, ${shortDate(start)}.`,
            saidLevel(said)?.assumed ?? '',
            saidDirect(said)?.text ?? '',
          ].filter((s) => s !== ''),
  })

  return {
    cardId: card.id,
    name,
    fee,
    held: held !== null,
    rate,
    cards:
      withCard === null
        ? null
        : held !== null
          ? {
              name: 'Your other cards',
              note: 'next to your other cards',
            }
          : { name: 'Your cards', note: 'next to your cards' },
    tap:
      brand === null || typed !== null
        ? { kind: 'spending', ask: SPENDING_ASK, level: 'typical' }
        : {
            kind: 'brand',
            ask: BRAND_ASKS[brand.kind](shortBrand(brand)),
            level: BRAND_LEVEL,
          },
    levels: levels.map((l) => ({ ...l, said: countedFor(l.id) })),
    credits,
    perks: named.map((p) => ({
      line: perkLine(p),
      top: TOP_PERK_KINDS.has(p.kind),
    })),
    perksLabel: legendKind === undefined ? '' : COUNTED_LEGEND[legendKind],
    points:
      card.currency === 'cash' || valuation.range === null
        ? null
        : {
            cents,
            top: valuation.range[1],
            unit: pointUnit(currency),
          },
    counted: countedFor(null),
  }
}

// What the tap's short meanings leave out ("on everything", "round",
// "one bag"), said in "What's counted" under the line on spending it
// changes. Only on screen: an answer in words keeps its own lines.
function withTapNote(
  b: FeeCheckBasis,
  tapShown: boolean,
  lines: string[],
): string[] {
  const note =
    b.tap.kind === 'spending'
      ? 'Less and More are half and twice that, on everything.'
      : b.perksLabel === ''
        ? ''
        : `A trip is a round trip, with ${BAGS} checked each way.`
  if (!tapShown || note === '') return lines
  const at = lines.findIndex((l) =>
    b.tap.kind === 'spending'
      ? l.startsWith('The spending is ')
      : l.includes(' spending comes on top: '),
  )
  return at < 0
    ? [...lines, note]
    : [...lines.slice(0, at + 1), note, ...lines.slice(at + 1)]
}

// What's counted next to the person's cards at a level that books a travel
// line direct for every card: the card's own site bookings on the other
// lines, and the line that says so last.
function directCounted(
  counted: string[],
  direct: LevelBasis['direct'],
): string[] {
  if (direct === null) return counted
  return [
    ...counted.flatMap((line) =>
      direct.was !== '' && line === direct.was
        ? direct.sites === ''
          ? []
          : [direct.sites]
        : [line],
    ),
    direct.text,
  ]
}

// The section as shown with every dropdown closed, a line at a time: what
// it says, not what its switches and dropdowns are called.
export function feeCheckCollapsed(v: FeeCheckView): string[] {
  return [
    v.headline,
    ...(v.zero === null ? [] : [v.zero.note]),
    `${FEE_CHECK_EARNS} ${wholeDollars(v.covered)}`,
    ...[...v.parts, ...(v.potential === null ? [] : [v.potential])]
      .filter((p) => Math.round(p.value) > 0)
      .map((p) => `${p.label} ${wholeDollars(p.value)}`),
    `${FEE_CHECK_FEE} ${wholeDollars(v.fee)}`,
    ...(v.zero === null ? [`${v.result} ${v.resultNote}`] : []),
    ...(v.breakEven === null ? [] : [v.breakEven]),
    ...(v.tap === null ? [] : [v.tap.ask, v.tap.short]),
    ...(v.notCounted === null
      ? []
      : [FEE_CHECK_NOT_COUNTED, ...v.notCounted.shown]),
  ]
}

// The counted perks at a level, next to the person's cards or a no-fee one.
const perksIn = (l: LevelBasis, against: FeeCheckAgainst): LevelPerk[] =>
  (against === 'cards' ? l.cards?.perks : undefined) ?? l.perks

// The section after a tap: a level (Less, Typical or More, or how much the
// brand is used), the credits picked and what it's compared with. Left
// out, each is as the section opens: a held card's credits as marked, and
// every credit of a card not held but one whose membership is paid for
// after a trial.
export function feeCheckView(
  b: FeeCheckBasis,
  request: {
    level?: FeeCheckLevelId | undefined
    picked?: readonly string[] | undefined
    against?: FeeCheckAgainst | undefined
  } = {},
): FeeCheckView {
  const lv =
    b.levels.find((l) => l.id === (request.level ?? b.tap.level)) ??
    b.levels.find((l) => l.id === b.tap.level) ??
    b.levels[0]
  if (lv === undefined) throw new Error('No levels.')
  const asked = request.against ?? (b.cards === null ? 'baseline' : 'cards')
  const against: FeeCheckAgainst =
    asked === 'cards' && b.cards !== null && lv.cards !== null
      ? 'cards'
      : 'baseline'
  const side = against === 'cards' && lv.cards !== null ? lv.cards : lv.baseline
  const flat = `a no-fee ${pct(b.rate)} card`
  const resultNote =
    against === 'cards' && b.cards !== null ? b.cards.note : `next to ${flat}`

  const picked =
    request.picked ??
    b.credits
      .filter((x) => (b.held ? x.used : x.membership === null))
      .map((x) => x.id)
  const chosen = b.credits.filter((x) => picked.includes(x.id))
  const n = b.credits.length
  const credits = Math.round(sum(chosen.map((x) => x.yearly)))
  const points = Math.round(side.points)
  const earning = Math.round(side.earning)
  const lvPerks = perksIn(lv, against)
  const perkValues = lvPerks.map((p) => Math.round(p.value))
  const perks = sum(perkValues)
  const covered = coveredDollars({ credits, points, earning, perks })
  const call = feeCall(covered - credits, credits, b.fee, false)
  const fee = wholeDollars(b.fee)

  // One whose membership is paid for after a trial waits until it's marked.
  const unmarkedIds = b.held
    ? b.credits
        .filter(
          (x) => !picked.includes(x.id) && !x.skipped && x.membership === null,
        )
        .map((x) => x.id)
    : []
  const unmarked = Math.round(
    sum(
      b.credits.filter((x) => unmarkedIds.includes(x.id)).map((x) => x.yearly),
    ),
  )

  const marked =
    unmarkedIds.length === 0
      ? null
      : feeCheckView(b, {
          level: lv.id,
          against,
          picked: [...picked, ...unmarkedIds],
        })
  const creditsOnly = marked !== null && marked.covered >= b.fee
  const zero =
    against === 'cards' && covered === 0
      ? {
          line: ZERO_LINE,
          note: creditsOnly
            ? `Only its credits cover its ${fee} fee`
            : `Its ${fee} fee adds nothing for you`,
        }
      : null
  const headline =
    zero !== null
      ? zero.line
      : covered >= b.fee
        ? call.kind === 'even'
          ? `Just covers its ${fee} fee`
          : `Covers its ${fee} fee`
        : covered === 0
          ? `Covers none of its ${fee} fee`
          : `Covers ${wholeDollars(covered)} of its ${fee} fee`
  const result =
    call.kind === 'even'
      ? 'About even'
      : call.net >= 0
        ? `${wholeDollars(call.net)} ahead`
        : `${wholeDollars(-call.net)} short`

  const earningLabel =
    against === 'cards' ? PART_LABELS.adds : PART_LABELS.earning
  const every: FeeCheckPart[] = [
    { kind: 'credits', label: PART_LABELS.credits, value: credits },
    { kind: 'points', label: PART_LABELS.points, value: points },
    { kind: 'earning', label: earningLabel, value: earning },
    { kind: 'perks', label: b.perksLabel, value: perks },
  ]
  const some = every.filter((p) => p.value > 0)
  const parts =
    some.length > 0 ? some : every.filter((p) => p.kind === 'earning')
  let pointValue: number | null = null
  if (
    against === 'baseline' &&
    call.kind === 'not' &&
    b.points !== null &&
    unmarked < b.fee - covered
  ) {
    const exact = pointValueFor(
      lv.baseline.curve,
      b.fee - credits - perks,
      b.points.cents,
      b.points.top,
      b.rate,
    )
    const rounded = exact === null ? null : roundedUp(exact)
    if (
      rounded !== null &&
      rounded > b.points.cents &&
      rounded <= b.points.top + EPSILON
    )
      pointValue = rounded
  }

  const figures = (l: LevelBasis) => {
    const s = against === 'cards' && l.cards !== null ? l.cards : l.baseline
    return (
      Math.round(s.points) +
      Math.round(s.earning) +
      sum(perksIn(l, against).map((p) => Math.round(p.value)))
    )
  }
  const tap =
    new Set(b.levels.map(figures)).size > 1
      ? {
          kind: b.tap.kind,
          ask: b.tap.ask,
          options: b.levels.map((l) => ({ id: l.id, name: l.name })),
          selected: lv.id,
          hint: lv.hint,
          short: lv.short,
        }
      : null

  // Rows a card costs the person's cards (another card's missed spend
  // bonus) keep their own figures when they outweigh what it adds.
  const earned = side.rows.filter((r) => r.part === 'earning')
  const earnedSum = sum(earned.map((r) => r.added))
  const whole = wholeRows(
    earned.map((r) => r.added),
    earnedSum < 0 ? earnedSum : earning,
  )
  const rowOf = (r: { label: string; detail: string }, added: number) => ({
    label: r.label,
    detail: r.detail,
    value:
      added > 0
        ? `+${wholeDollars(added)}`
        : added < 0
          ? `Costs ${wholeDollars(-added)}`
          : '$0',
    zero: added === 0,
  })
  const earnedRows = earned.map((r, i) => rowOf(r, whole[i] ?? 0))
  const items: FeeCheckRow[] = [
    ...side.rows
      .filter((r) => r.part === 'points')
      .map((r) => rowOf(r, earnedSum < 0 ? Math.round(r.added) : points)),
    ...earnedRows.filter((r) => !r.zero),
    ...lvPerks.map((p, i) => rowOf(p, perkValues[i] ?? 0)),
    ...earnedRows.filter((r) => r.zero),
  ]
  const onlyLines = points === 0 && perks === 0 && earning > 0
  const title =
    against === 'cards'
      ? zero !== null
        ? 'Where your cards earn as much'
        : onlyLines
          ? 'Where it adds to your cards'
          : 'What it adds to your cards'
      : onlyLines
        ? 'Where it earns more'
        : 'What covers it'

  const yr = wholeDollars(sum(chosen.map((x) => x.yearly)))
  const count = `${String(chosen.length)} of ${String(n)} · ${yr}/yr`
  const creditPicker: FeeCheckCredits | null =
    n === 0
      ? null
      : {
          title: b.held ? 'Credits you use' : "Credits you'd use",
          summary:
            chosen.length === 0
              ? b.held
                ? 'None marked'
                : 'None counted'
              : n === 1
                ? `${yr}/yr`
                : chosen.length === n
                  ? `All ${String(n)} · ${yr}/yr`
                  : count,
          tiles: b.credits.map((x) => ({
            id: x.id,
            name: x.name,
            worth: x.worth,
            picked: picked.includes(x.id),
            // Marked used, the person has the membership it needs.
            needs:
              x.membership === null || x.used
                ? null
                : paidMembershipNeeds(x.membership),
          })),
        }

  const using =
    n === 0
      ? ''
      : b.held
        ? chosen.length === 0
          ? unmarked > 0
            ? ', not counting its credits yet'
            : ', not counting its credits'
          : `, with the credits you've marked used (${yr} a year)`
        : chosen.length === 0
          ? ', using none of its credits'
          : chosen.length < n
            ? `, using ${String(chosen.length)} of its ${String(n)} credits (${yr} a year)`
            : n === 1
              ? `, using its credit (${yr} a year)`
              : `, using ${n === 2 ? 'both' : `all ${String(n)}`} credits (${yr} a year)`
  const sentence =
    zero !== null
      ? `${lv.lead} your cards already cover what the ${b.name} would add, so ${creditsOnly ? `only its credits cover its ${fee} fee` : `its ${fee} fee adds nothing for you`}.`
      : `${lv.lead} the ${b.name} ${
          covered >= b.fee
            ? `covers its ${fee} fee`
            : covered === 0
              ? `covers none of its ${fee} fee`
              : `covers ${wholeDollars(covered)} of its ${fee} fee`
        } ${resultNote}, ${call.kind === 'even' ? 'about even' : result}${using}.`

  const ifMarkedLine =
    marked === null || unmarked <= 0
      ? null
      : `Counting its ${chosen.length === 0 ? '' : 'other '}${wholeDollars(unmarked)} in credits, it would be ${marked.kind === 'even' ? 'about even' : marked.result}.`
  const ifMarked =
    ifMarkedLine === null ? null : `${ifMarkedLine} ${IF_MARKED_ASK}`

  const view: FeeCheckView = {
    headline,
    result,
    resultNote,
    kind: call.kind,
    zero,
    parts,
    covered,
    fee: b.fee,
    potential: unmarked > 0 ? { label: UNMARKED, value: unmarked } : null,
    against:
      b.cards === null
        ? null
        : {
            label: FEE_CHECK_COMPARED,
            options: [
              { id: 'cards', name: b.cards.name },
              { id: 'baseline', name: capitalize(flat) },
            ],
            selected: against,
          },
    tap,
    rows: { title, items },
    notCounted: null,
    breakEven:
      pointValue === null || b.points === null
        ? null
        : `Covers its fee if a ${b.points.unit} is worth ${num(pointValue)}¢`,
    pointValue,
    credits: creditPicker,
    counted: withTapNote(
      b,
      tap !== null,
      against === 'cards' && b.counted.cards !== null
        ? directCounted(
            lv.assumed === null
              ? b.counted.cards
              : [...b.counted.cards, lv.assumed],
            lv.direct,
          )
        : b.counted.baseline,
    ),
    said: (against === 'cards' ? lv.said.cards : null) ?? lv.said.baseline,
    sentence,
    ifMarked,
    ifMarkedLine,
  }
  if (b.perks.length === 0) return view

  // The first perks that may lead, three at most and fewer when the closed
  // section would pass its word limit; the rest wait behind "and N more".
  const shown: string[] = []
  let room =
    FEE_CHECK_WORDS_MAX -
    sum(
      feeCheckCollapsed({ ...view, notCounted: { shown, more: [] } }).map(
        wordsIn,
      ),
    )
  const taken = new Set<number>()
  for (const [i, p] of b.perks.entries()) {
    if (!p.top || shown.length >= FEE_CHECK_PERKS_MAX) continue
    if (wordsIn(p.line) > room) break
    shown.push(p.line)
    taken.add(i)
    room -= wordsIn(p.line)
  }
  return {
    ...view,
    notCounted: {
      shown,
      more: b.perks.filter((_, i) => !taken.has(i)).map((p) => p.line),
    },
  }
}
