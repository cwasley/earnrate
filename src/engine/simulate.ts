import {
  categoryResolution,
  otherInCategory,
  findCategory,
  resolveMerchantById,
  resolvePlace,
} from '../merchants/resolve.ts'
import type { Cap, Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { linkTermsText, openingFacts, termsText } from './account-terms.ts'
import { allCreditsYear, usedCreditsYear, type CreditsYear } from './credits.ts'
import {
  bestPicks,
  lineRates,
  type LineRates,
  type MonthRate,
} from './best-picks.ts'
import {
  categoryMatches,
  earnAlike,
  evaluateCard,
  purchaseContext,
  usableAt,
  type Earning,
  type PurchaseContext,
} from './evaluate.ts'
import {
  idealHolding,
  matchesFilters,
  type CardFilters,
  type Picks,
} from './explore.ts'
import {
  membershipCosts,
  missingMembership,
  paidMemberships,
  type MembershipCost,
} from './memberships.ts'
import { irsFeePct } from './irs-fee.ts'
import { foreignFeeFor } from './recommend.ts'
import { choicePeriod, periodKey, type Period } from './periods.ts'
import {
  applyBooking,
  capBooking,
  nominalBooking,
  type CapBooking,
} from './record.ts'
import { liveMilestones, milestoneStarts, milestoneWhat } from './milestones.ts'
import { heldRotationGap } from './rotation.ts'
import { namedStore } from './everyday.ts'
import { isFederalTax } from './federal-tax.ts'
import { isTaxPayment, taxYearNote } from './tax-payments.ts'
import {
  bestThrough,
  linesCountSites,
  siteContexts,
  siteReminder,
  type SiteBooking,
  type SiteContext,
} from './travel-sites.ts'
import {
  categoryNote,
  categoryPhrase,
  categoryUnranked,
  creditsCountedText,
  currencyName,
  leftOutText,
  likeAssumption,
  foreignSpendingNotes,
  money,
  paymentNote,
  pct,
  roundCents,
  periodKeysText,
  assumedCategoriesText,
  shortCardName,
  wholeDollars,
  possessive,
  siteLineText,
  bareRate,
  inOrder,
  type Voice,
} from './text.ts'
import { pickName } from './rule-text.ts'
import type { MerchantResolution, TravelSiteBooking } from './types.ts'
import { cardValuation, countsAt } from './valuation.ts'
import { walletOn } from './wallet-on.ts'
import { yearlyPointsAmount } from './yearly-points.ts'
import {
  byAcceptance,
  EPSILON,
  HALF_CENT,
  takenFewerPlaces,
} from './compare.ts'

const MONTHS = 12
const SHORTLIST = 8 // best single cards considered for pairs
const PER_LINE = 2 // plus the best cards for each spending line

export type SpendLine = {
  merchant: string | null
  category: string | null // used when merchant is null
  monthly: number // dollars
  label?: string // in place of the category's name: "Other travel"
  other?: true // the person's words are "Other ...", not the kind itself
  typed?: string // what a tax line was called, which says whose tax it is
}

export type ResolvedLine = {
  label: string
  monthly: number
  merchant: MerchantResolution
  // Booked direct on a line that counts travel sites: no card's travel-site
  // rate counts here.
  direct?: boolean
  // Federal taxes at each card's own rate, for a caller that takes the IRS
  // fee off itself.
  beforeIrsFee?: boolean
}

// A line for a kind of travel a card's own travel site books (flights,
// hotels): each card earns the better of booking direct and its site there.
// Travel as a whole ("Other travel") and a named hotel or airline stay
// booked direct.
export const countsTravelSites = (
  catalog: Catalog,
  line: Pick<ResolvedLine, 'merchant'>,
): boolean =>
  line.merchant.source === 'category' &&
  linesCountSites(catalog, line.merchant.category)

// Where a line is paid: a store's foreign web address ("amazon.co.uk") is in
// the country it ends in, anything else in the U.S.
const paidIn = ({ merchant }: Pick<ResolvedLine, 'merchant'>) =>
  merchant.place?.country ?? 'US'

// A store's foreign address counts though the store isn't known, as one
// purchase there does: at everyday rates, less the foreign transaction fee.
export const unknownSpending = (lines: ResolvedLine[]): ResolvedLine[] =>
  lines.filter((l) => l.merchant.source === 'none' && paidIn(l) === 'US')

export type LineResult = {
  label: string
  spend: number // dollars a year
  // Dollars a year. On federal taxes, what's left after the IRS fee; a card
  // that earns less than the fee takes none of it. At a foreign store, what's
  // left after the foreign transaction fee, below zero when that's more.
  earned: number
  returnPct: number
  cards: string[] // card ids that took this spend, most first
  // Dollars a year of federal taxes each card took, by card id, only where
  // more than one did or the rest would have earned less than the IRS fee.
  taxesOnCards?: Record<string, number>
  // Cards that took some of it through their own travel site, with the
  // reminder their rate needs ("Only for hotels booked through Citi
  // Travel."). Only on lines that count travel sites, and only when one did.
  through?: LineSite[]
  // Each card and rate that took it, most spend first: more than one means
  // `returnPct` is an average. Only when asked for (`parts`), so it stays
  // out of the MCP answers, whose output schema doesn't declare it.
  parts?: LinePart[]
}

export type LinePart = {
  cardId: string
  spend: number // dollars a year
  returnPct: number
}

type PartSum = { cardId: string; spend: number; earned: number }

export type LineSite = TravelSiteBooking & {
  cardId: string
  what: string // what's booked there, mid-sentence: "hotels"
  reminder: string
}

// One event per split, then any unallocated balance for that line and month.
// Earnings and site bookings reference shared catalog data. Treat them as read-only.
export type SimulationAllocation = {
  lineIndex: number // in the original input, before countedLines
  date: string
  amount: number
} & (
  | {
      kind: 'allocated'
      cardId: string
      earned: number // unrounded purchase rewards in dollars
      best: Earning
      nominal: Earning
      booking: CapBooking | null // can differ from nominal for minimum amounts
      through: SiteBooking | null
    }
  | { kind: 'unallocated' }
  // Federal taxes no card here earns more than the fee on: paid without one.
  | { kind: 'not_worth_fee' }
)

export type Simulation = {
  cards: { cardId: string; picks: Picks }[]
  spend: number // dollars a year
  rewards: number // dollars a year, at the point values given
  annualFees: number
  // Memberships these cards need that the person doesn't already pay for,
  // counted like annual fees. Rankings never have any: a card that needs
  // one is simulated for a member. A card simulated on its own can.
  memberships: MembershipCost[]
  membershipFees: number
  // Statement credits a cardholder uses on cards they already hold, at
  // face value each period, and free nights they use at their "up to"
  // value: counted against the fees, so in `net`.
  heldCredits: number
  net: number // rewards plus heldCredits, minus annual fees and membership fees
  // Statement credits and free nights on the cards not held, a year. Left
  // out of `net`: they're worth it only to someone who'd spend there anyway.
  otherCredits: number
  netIfCreditsUsed: number // net plus otherCredits
  credits: SimulatedCredits[] // each card with credits
  lines: LineResult[]
  // Spend milestones the year's spending on a card reaches; their points
  // are in `rewards`.
  milestones: SimulatedMilestone[]
  // Points each card gives every year with no enrolling: in `rewards`.
  yearlyPoints: SimulatedYearlyPoints[]
  // What each card took and earned, its milestones and yearly points
  // included: the cards' `rewards` add up to the simulation's.
  byCard: CardResult[]
  notes: string[]
  // The categories counted for cards whose issuer picks them, where the
  // person saved none (`simulateHeld`).
  assumed?: string
}

export type CardResult = {
  cardId: string
  spend: number // dollars a year
  rewards: number // dollars a year, at the point values given
}

export type SimulatedCredits = CreditsYear & {
  held: boolean // counted in net: the person holds the card and uses these
}

export type SimulatedMilestone = {
  cardId: string
  milestoneId: string
  points: number | null
  value: number // dollars, at the point values given
}

export type SimulatedYearlyPoints = {
  cardId: string
  yearlyPointsId: string
  points: number // in the card's currency
  value: number // dollars, at the point values given
}

export type SimulateOptions = {
  filters: CardFilters
  memberships: string[]
  valuations: Wallet['valuations']
  start: string // YYYY-MM-DD; the year simulated starts in this month
  held?: string[] // cards the person already has
  parts?: boolean // each line's `parts`
}

export function resolveSpendLines(
  catalog: Catalog,
  lines: SpendLine[],
): ResolvedLine[] {
  const resolved = lines
    .filter((l) => l.monthly > 0)
    .map((l) => {
      const merchant =
        l.merchant !== null
          ? resolvePlace(catalog, l.merchant, null)
          : (l.other ? otherInCategory : categoryResolution)(
              catalog,
              l.category ?? 'other',
              null,
            )
      return {
        label: l.label ?? merchant.resolvedName,
        monthly: l.monthly,
        merchant:
          l.typed === undefined ? merchant : { ...merchant, input: l.typed },
      }
    })
  return foldLines(catalog, resolved)
}

export const otherLabel = (name: string) =>
  `Other ${name.charAt(0).toLowerCase()}${name.slice(1)}`

// Federal taxes count less the IRS fee and any other tax doesn't, so a year
// has at most one line of each: "Taxes" and "Other taxes". Lines are found by
// label, and a shared link carries only these two names.
function foldTaxes(catalog: Catalog, lines: ResolvedLine[]): ResolvedLine[] {
  const folded: ResolvedLine[] = []
  for (const line of lines) {
    const { category } = line.merchant
    if (!isTaxPayment(category)) {
      folded.push(line)
      continue
    }
    const merchant = categoryResolution(catalog, category, null)
    const label = isFederalTax(line.merchant)
      ? merchant.resolvedName
      : otherLabel(merchant.resolvedName)
    const at = folded.findIndex(
      (l) => l.label === label && l.merchant.category === category,
    )
    const same = folded[at]
    if (same) folded[at] = { ...same, monthly: same.monthly + line.monthly }
    else
      folded.push({ ...line, label, merchant: { ...merchant, input: label } })
  }
  return folded
}

// A kind answered as at one store (streaming) is a purchase there.
const boughtAt = (
  catalog: Catalog,
  merchant: MerchantResolution,
): MerchantResolution =>
  (merchant.like &&
    resolveMerchantById(catalog, merchant.like.merchantId, merchant.channel)) ??
  merchant

// What a line's rates come from, besides how it's paid.
const boughtAs = (at: MerchantResolution): string =>
  JSON.stringify([
    at.source === 'category',
    at.merchantId,
    at.category,
    at.likelyMcc,
    at.accepts,
    at.giftCard,
    at.inside,
    at.cashLike,
    at.bookedThrough,
  ])

const nameOf = (l: ResolvedLine) => l.label.toLowerCase()

function samePurchase(
  catalog: Catalog,
  a: ResolvedLine,
  b: ResolvedLine,
): boolean {
  const at = boughtAt(catalog, a.merchant)
  const other = boughtAt(catalog, b.merchant)
  return (
    boughtAs(at) === boughtAs(other) &&
    (at.channel === other.channel || earnAlike(catalog, at, other))
  )
}

function foldSame(catalog: Catalog, lines: ResolvedLine[]): ResolvedLine[] {
  const folded: ResolvedLine[] = []
  for (const line of lines) {
    const at = folded.findIndex(
      (l) => nameOf(l) === nameOf(line) && samePurchase(catalog, l, line),
    )
    const first = folded[at]
    if (first) {
      const plain = [first, line].find((l) => !l.merchant.channelWords)
      folded[at] = {
        ...(plain ?? first),
        monthly: first.monthly + line.monthly,
      }
    } else folded.push(line)
  }
  return folded
}

// Lines that only share a name, each by a name of its own: how it's paid, or
// what was typed.
function nameApart(lines: ResolvedLine[]): ResolvedLine[] {
  const typed = (l: ResolvedLine) => l.merchant.input.trim()
  return lines.map((line) => {
    const alike = lines.filter((l) => nameOf(l) === nameOf(line))
    if (alike.length === 1) return line
    const how = line.merchant.channelWords
    if (how !== undefined)
      return { ...line, label: `${line.label} ${how.toLowerCase()}` }
    const plain = alike.filter((l) => !l.merchant.channelWords)
    const keeps =
      plain.find((l) => typed(l).toLowerCase() === nameOf(l)) ?? plain[0]
    return line === keeps ? line : { ...line, label: typed(line) }
  })
}

// Lines are found by label, so no two may share one. The same purchase in
// other words ("dining" and "restaurants"), or paid in a way no card tells
// apart ("restaurants in store"), is one line. Two that only share a name
// both stay ("Amazon" and "Amazon in store", "Target" and "target.com").
export function foldLines(
  catalog: Catalog,
  lines: ResolvedLine[],
): ResolvedLine[] {
  let folded = foldSame(catalog, foldTaxes(catalog, lines))
  // Twice, since what was typed can be a third line's name.
  for (let pass = 0; pass < 2; pass++)
    folded = foldSame(catalog, nameApart(folded))
  return folded
}

// Spending a card can be assumed to pay: an unranked category's (rent) is
// left out of the year, and its note says why.
export function countedLines(
  catalog: Catalog,
  lines: ResolvedLine[],
): ResolvedLine[] {
  return lines.filter((l) => !categoryUnranked(catalog, l.merchant.category))
}

// Said once for spending counted as at one store of its kind (streaming).
export const likeNotes = (lines: ResolvedLine[]): string[] => [
  ...new Set(lines.flatMap((l) => likeAssumption(l.merchant) ?? [])),
]

// Said once for a year with taxes in it, on these personal or business cards.
export const taxNotes = (
  catalog: Catalog,
  lines: ResolvedLine[],
  cards: readonly { business: boolean }[],
): string[] => [
  ...new Set(
    lines.flatMap(
      (l) => taxYearNote(catalog, l.merchant, cards, l.monthly) ?? [],
    ),
  ),
]

// With only such spending there's no year to simulate: why, or null.
export function nothingCounted(
  catalog: Catalog,
  lines: ResolvedLine[],
): string | null {
  if (lines.length === 0 || countedLines(catalog, lines).length > 0) return null
  const why = lines.flatMap((l) => [
    leftOutText(l.label),
    categoryNote(catalog, l.merchant.category) ?? [],
  ])
  return [...new Set(why.flat()), 'Add other spending to compare cards.'].join(
    ' ',
  )
}

function monthDates(start: string): string[] {
  const year = Number(start.slice(0, 4))
  const month = Number(start.slice(5, 7)) - 1
  return Array.from({ length: MONTHS }, (_, i) => {
    const y = year + Math.floor((month + i) / 12)
    const m = ((month + i) % 12) + 1
    return `${String(y)}-${String(m).padStart(2, '0')}-15`
  })
}

const PERIOD_MONTHS: Record<Exclude<Period, 'half_year'>, number> = {
  month: 1,
  quarter: 3,
  calendar_year: 12,
  cardmember_year: 12,
}

type CapSeed = { cardId: string; key: string; period: string; spent: number }

// A year simulated from mid-period holds part of one cap period at each end.
// Each part gets its share of the cap, the rest counted as already spent at
// the same pace, so every cap counts once a year whatever the start date.
// Returns, by month, the cap usage to set where a period starts; usage the
// wallet already has for that period stays.
function partialCapPeriods(
  cards: Card[],
  wallet: Wallet,
  dates: string[],
): Map<number, CapSeed[]> {
  const seeds = new Map<number, CapSeed[]>()
  for (const card of cards) {
    const anniversary =
      wallet.cards.find((h) => h.id === card.id)?.anniversary ?? null
    const caps = [
      ...card.caps.map((cap) => ({ key: cap.id, cap })),
      ...card.rules.flatMap((r) =>
        typeof r.cap === 'object' ? [{ key: r.id, cap: r.cap }] : [],
      ),
    ]
    for (const { key, cap } of caps) {
      const periods = dates.map((d) => periodKey(cap.period, d, anniversary))
      periods.forEach((period, i) => {
        if (period === null || periods[i - 1] === period) return
        const share =
          periods.filter((p) => p === period).length / PERIOD_MONTHS[cap.period]
        if (share >= 1) return
        const list = seeds.get(i) ?? []
        list.push({
          cardId: card.id,
          key,
          period,
          spent: cap.amount * (1 - share),
        })
        seeds.set(i, list)
      })
    }
  }
  return seeds
}

// Picks carry over from period to period, so a quarter's picks hold all year.
export function withCurrentPicks(
  card: Card,
  held: WalletCard,
  date: string,
): WalletCard {
  if (!held.chosen) return held
  return {
    ...held,
    chosen: {
      ...held.chosen,
      period:
        periodKey(choicePeriod(card) ?? 'calendar_year', date, null) ?? '',
    },
  }
}

// A line's purchase (apart from its date) and travel-site bookings, which
// the fee math needs at a hundred amounts: kept per merchant resolution and
// the memberships and cards they read. Shared, so nothing may change them;
// bookings change only cap usage, which they don't read.
type LineFrame = { context: PurchaseContext; sites: SiteContext[] }
const FRAMES_PER_MERCHANT = 64
const lineFrames = new WeakMap<
  Catalog,
  WeakMap<MerchantResolution, Map<string, LineFrame>>
>()

function lineFrame(
  catalog: Catalog,
  wallet: Wallet,
  merchant: MerchantResolution,
  start: string,
  key: string,
): LineFrame {
  let byMerchant = lineFrames.get(catalog)
  if (!byMerchant) {
    byMerchant = new WeakMap()
    lineFrames.set(catalog, byMerchant)
  }
  let frames = byMerchant.get(merchant)
  if (!frames) {
    frames = new Map()
    byMerchant.set(merchant, frames)
  }
  const hit = frames.get(key)
  if (hit) return hit
  const country = paidIn({ merchant })
  const frame: LineFrame = {
    context: purchaseContext(catalog, wallet, merchant, merchant.category, {
      amount: null,
      date: start,
      country,
    }),
    sites: countsTravelSites(catalog, { merchant })
      ? siteContexts(catalog, wallet, merchant.category, {
          amount: null,
          date: start,
          country,
          channel: merchant.channel,
        })
      : [],
  }
  if (frames.size >= FRAMES_PER_MERCHANT) frames.clear()
  frames.set(key, frame)
  return frame
}

function framesFor(
  catalog: Catalog,
  wallet: Wallet,
  lines: ResolvedLine[],
  start: string,
): LineFrame[] {
  const key = `${start}|${JSON.stringify(wallet.memberships)}|${JSON.stringify(wallet.cards.map((c) => c.id))}`
  return lines.map((line) =>
    lineFrame(catalog, wallet, line.merchant, start, key),
  )
}

// Spends `lines` every month for a year. Each dollar goes to the card that
// earns the most on it right then, so spend moves to another card once a
// cap runs out.
export function simulateWallet(
  catalog: Catalog,
  wallet: Wallet,
  given: ResolvedLine[],
  start: string,
  // Cards the person already has: their first year is behind them and any
  // membership they need is paid for.
  held: string[] = [],
  voice: Voice = 'you',
  parts = false,
  onAllocation?: (event: SimulationAllocation) => void,
): Simulation {
  const lines = countedLines(catalog, given)
  const cards = wallet.cards.map((held) => {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (!card) throw new Error(`${held.id} isn't in the card catalog`)
    const valuation = cardValuation(catalog, wallet, card)
    return {
      card,
      cents: valuation.centsPerUnit,
      currency: valuation.currency,
      byAmount: card.rules.some((r) => r.min_amount !== undefined),
    }
  })
  let state = wallet
  const earnedBy = new Map<string, number>()
  const pointsBy = new Map<string, number>() // in each card's own currency
  const results = lines.map(() => ({
    spend: 0,
    earned: 0,
    unpaid: 0, // federal taxes no card earns the fee back on
    byCard: new Map<string, number>(),
    sites: new Map<string, SiteContext>(),
    parts: new Map<string, PartSum>(),
  }))

  const frames = framesFor(catalog, wallet, lines, start)
  const contexts = frames.map((f) => f.context)
  const sites = frames.map((f) => f.sites)
  // Each card's cents on each line: brand-only rewards count only on a
  // line at their brand.
  const lineCents = contexts.map((ctx) =>
    cards.map(({ currency, cents }) =>
      countsAt(catalog, currency, ctx.merchantIds) ? cents : 0,
    ),
  )
  const irsFees = lines.map((line) =>
    cards.map(({ card }) =>
      line.beforeIrsFee === true
        ? 0
        : irsFeePct(catalog, line.merchant, card, line.monthly),
    ),
  )
  const foreignFees = lines.map((line) =>
    cards.map(({ card }) =>
      foreignFeeFor(catalog, card, { country: paidIn(line) }),
    ),
  )
  const dates = monthDates(start)
  const partial = partialCapPeriods(
    cards.map((c) => c.card),
    wallet,
    dates,
  )
  for (const [month, date] of dates.entries()) {
    for (const seed of partial.get(month) ?? []) {
      state = {
        ...state,
        cards: state.cards.map((h) =>
          h.id === seed.cardId && h.cap_usage[seed.key]?.period !== seed.period
            ? {
                ...h,
                cap_usage: {
                  ...h.cap_usage,
                  [seed.key]: { period: seed.period, spent: seed.spent },
                },
              }
            : h,
        ),
      }
    }
    let lineIndex = -1
    lines.forEach((line, i) => {
      if (onAllocation) lineIndex = given.indexOf(line, lineIndex + 1)
      const result = results[i]
      const base = contexts[i]
      const lineSites = line.direct === true ? [] : (sites[i] ?? [])
      if (!result || !base) return
      let left = line.monthly
      result.spend += left
      const ctx = { ...base, date }
      for (let guard = 0; left > EPSILON && guard < 20; guard++) {
        let pick: {
          card: Card
          best: Earning
          perDollar: number // after any IRS or foreign transaction fee
          irsFee: number // percent
          room: number
          site: SiteContext | null
          held: WalletCard
          nominal: Earning
          byAmount: boolean
        } | null = null
        for (const [j, { card, byAmount }] of cards.entries()) {
          if (!usableAt(card, line.merchant, paidIn(line))) continue
          const cents = lineCents[i]?.[j] ?? 0
          const raw = state.cards.find((h) => h.id === card.id)
          if (!raw) continue
          const held = withCurrentPicks(card, raw, date)
          const { evaluation, site } = bestThrough(
            card,
            held,
            evaluateCard(card, held, ctx),
            lineSites,
            date,
          )
          const { best } = evaluation
          const irsFee = irsFees[i]?.[j] ?? 0
          const perDollar =
            (best.rate * cents - irsFee - (foreignFees[i]?.[j] ?? 0)) / 100
          const room =
            best.cap && best.cap.remaining > 0 ? best.cap.remaining : Infinity
          if (!pick || perDollar > pick.perDollar + EPSILON)
            pick = {
              card,
              best,
              perDollar,
              irsFee,
              room,
              site,
              held,
              nominal: evaluation.nominal,
              byAmount,
            }
        }
        if (!pick) break
        const chosen = pick
        if (chosen.irsFee > 0 && chosen.perDollar <= EPSILON) {
          onAllocation?.({
            kind: 'not_worth_fee',
            lineIndex,
            date,
            amount: left,
          })
          result.unpaid += left
          left = 0
          break
        }
        const amount = Math.min(left, chosen.room)
        const earned = amount * chosen.perDollar
        result.earned += earned
        earnedBy.set(
          chosen.card.id,
          (earnedBy.get(chosen.card.id) ?? 0) + earned,
        )
        pointsBy.set(
          chosen.card.id,
          (pointsBy.get(chosen.card.id) ?? 0) + amount * chosen.best.rate,
        )
        result.byCard.set(
          chosen.card.id,
          (result.byCard.get(chosen.card.id) ?? 0) + amount,
        )
        // To a millionth, so float noise never splits one rate in two.
        const partKey = `${chosen.card.id}|${String(Math.round(chosen.perDollar * 1e6))}`
        const part = result.parts.get(partKey) ?? {
          cardId: chosen.card.id,
          spend: 0,
          earned: 0,
        }
        part.spend += amount
        part.earned += earned
        result.parts.set(partKey, part)
        if (chosen.site && !result.sites.has(chosen.card.id))
          result.sites.set(chosen.card.id, chosen.site)
        // A booking through the site is booked against the site's cap. The
        // month's evaluation had no amount, which only a minimum amount
        // makes matter to the booked rule.
        const at = chosen.site ?? { merchant: line.merchant, ctx }
        const booking = chosen.byAmount
          ? capBooking(
              catalog,
              {
                ...state,
                cards: state.cards.map((h) =>
                  h.id === chosen.card.id
                    ? withCurrentPicks(chosen.card, h, date)
                    : h,
                ),
              },
              {
                cardId: chosen.card.id,
                merchant: line.label,
                amount,
                date,
                channel: line.merchant.channel,
              },
              at.merchant,
              { ...at.ctx, date, amount },
            )
          : nominalBooking(chosen.card, chosen.held, chosen.nominal, amount)
        if (booking) state = applyBooking(state, booking)
        left -= amount
        onAllocation?.({
          kind: 'allocated',
          lineIndex,
          date,
          amount,
          cardId: chosen.card.id,
          earned,
          best: chosen.best,
          nominal: chosen.nominal,
          booking,
          through: chosen.site?.booking ?? null,
        })
      }
      if (left > EPSILON)
        onAllocation?.({ kind: 'unallocated', lineIndex, date, amount: left })
    })
  }

  const lineResults: LineResult[] = lines.map((line, i) => {
    const r = results[i] ?? {
      spend: 0,
      earned: 0,
      unpaid: 0,
      byCard: new Map<string, number>(),
      sites: new Map<string, SiteContext>(),
      parts: new Map<string, PartSum>(),
    }
    const cardIds = [...r.byCard].sort((a, b) => b[1] - a[1]).map(([id]) => id)
    const through = cardIds.flatMap((cardId): LineSite[] => {
      const site = r.sites.get(cardId)
      if (!site) return []
      const { booking } = site
      return [
        {
          cardId,
          merchantId: booking.merchant.id,
          site: booking.site.site,
          prepaid: booking.site.prepaid === true,
          what:
            booking.site.what ??
            categoryPhrase(catalog, line.merchant.category),
          reminder: siteReminder(
            booking.site,
            categoryPhrase(catalog, line.merchant.category),
          ),
        },
      ]
    })
    return {
      label: line.label,
      spend: roundCents(r.spend),
      earned: roundCents(r.earned),
      returnPct: r.spend > 0 ? (r.earned / r.spend) * 100 : 0,
      cards: cardIds,
      ...(isFederalTax(line.merchant) &&
      (cardIds.length > 1 || (cardIds.length === 1 && r.unpaid > EPSILON))
        ? {
            taxesOnCards: Object.fromEntries(
              [...r.byCard].map(([id, n]) => [id, roundCents(n)]),
            ),
          }
        : {}),
      ...(through.length > 0 ? { through } : {}),
      ...(parts
        ? {
            parts: [...r.parts.values()]
              .filter((p) => p.spend >= HALF_CENT)
              .sort((a, b) => b.spend - a.spend)
              .map((p) => ({
                cardId: p.cardId,
                spend: roundCents(p.spend),
                returnPct: (p.earned / p.spend) * 100,
              })),
          }
        : {}),
    }
  })
  // A year of these amounts is taken as every year's: a calendar-year or
  // cardmember-year total is the same twelve months' spending.
  const milestones: SimulatedMilestone[] = []
  const yearlyPoints: SimulatedYearlyPoints[] = []
  const milestoneNotes: string[] = []
  const lastMonth = dates.at(-1) ?? start
  for (const { card, cents } of cards) {
    const spent = results.reduce(
      (sum, r) => sum + (r.byCard.get(card.id) ?? 0),
      0,
    )
    // One that starts during the year counts, as it will the year after.
    for (const m of liveMilestones(card, lastMonth)) {
      if (spent + EPSILON < m.spend) continue
      const value = roundCents(((m.points ?? 0) * cents) / 100)
      milestones.push({
        cardId: card.id,
        milestoneId: m.id,
        points: m.points ?? null,
        value,
      })
      milestoneNotes.push(
        `${shortCardName(card.name)}: ${wholeDollars(spent)} a year on it reaches ${milestoneWhat(m)}${milestoneStarts(m, start)}${m.points === undefined ? '' : ` (about ${money(value)}, counted in its rewards)`}, assuming the same spending each year.`,
      )
    }
    // Only what the card itself took and earned counts toward a percentage.
    const earnedPoints = pointsBy.get(card.id) ?? 0
    for (const y of card.yearly_points) {
      const points = yearlyPointsAmount(y, {
        spend: spent,
        points: earnedPoints,
      })
      if (points <= 0) continue
      const value = roundCents((points * cents) / 100)
      yearlyPoints.push({
        cardId: card.id,
        yearlyPointsId: y.id,
        points,
        value,
      })
      const of =
        y.points !== undefined
          ? ''
          : y.of === 'points'
            ? `, ${pct(y.percent ?? 0)} of the ${Math.round(earnedPoints).toLocaleString('en-US')} its purchases earned`
            : `, ${pct(y.percent ?? 0)} of its ${wholeDollars(spent)} of purchases`
      milestoneNotes.push(
        `${shortCardName(card.name)}: ${points.toLocaleString('en-US')} ${currencyName(catalog, card.currency)} every year${of} (about ${money(value)}, counted in its rewards).`,
      )
    }
  }
  // From the unrounded lines: adding lines rounded to the cent drifts a
  // flat 2% on $1,000 a month to $240.01.
  const rewards = roundCents(
    results.reduce((sum, r) => sum + r.earned, 0) +
      milestones.reduce((sum, m) => sum + m.value, 0) +
      yearlyPoints.reduce((sum, y) => sum + y.value, 0),
  )
  const annualFees = cards.reduce((sum, c) => sum + (c.card.annual_fee ?? 0), 0)
  const credits: SimulatedCredits[] = cards.flatMap(({ card }) => {
    const holding = held.includes(card.id)
    const raw = wallet.cards.find((h) => h.id === card.id)
    const year =
      holding && raw
        ? usedCreditsYear(catalog, card, raw, start, wallet.valuations)
        : allCreditsYear(catalog, card, start, wallet.valuations)
    return year.creditIds.length === 0 ? [] : [{ ...year, held: holding }]
  })
  const creditSum = (heldOnes: boolean) =>
    roundCents(
      credits
        .filter((c) => c.held === heldOnes)
        .reduce((sum, c) => sum + c.yearly, 0),
    )
  const heldCredits = creditSum(true)
  const otherCredits = creditSum(false)
  const paid = paidMemberships(catalog, {
    memberships: wallet.memberships,
    heldCards: held,
    merchantIds: lines.map((l) => l.merchant.merchantId),
  })
  const memberships = membershipCosts(
    catalog,
    cards.map((c) => c.card),
    paid,
  )
  const membershipFees = memberships.reduce((sum, m) => sum + m.annualFee, 0)
  const notes: string[] = [
    ...new Set(
      given.flatMap((l) => {
        const note =
          taxYearNote(
            catalog,
            l.merchant,
            cards.map((c) => c.card),
            l.monthly,
          ) ?? categoryNote(catalog, l.merchant.category)
        if (note === null) return []
        return lines.includes(l) ? [note] : [leftOutText(l.label), note]
      }),
    ),
    ...likeNotes(lines),
    ...foreignSpendingNotes(lines.map((l) => l.merchant)),
    ...milestoneNotes,
    ...lineResults.flatMap((l) =>
      (l.through ?? []).map((t) => {
        const card = cards.find((c) => c.card.id === t.cardId)?.card
        return siteLineText(
          l.label,
          card?.short_name ?? shortCardName(card?.name ?? t.cardId),
          t.reminder,
        )
      }),
    ),
  ]
  for (const c of credits.filter((c) => c.held)) {
    const card = cards.find((x) => x.card.id === c.cardId)?.card
    if (card)
      notes.push(
        creditsCountedText(
          shortCardName(card.name),
          card.annual_fee ?? 0,
          c,
          voice,
        ),
      )
  }
  // Whoever opens a shared report isn't the one holding the cards.
  const older = voice === 'neutral' ? linkTermsText(catalog, held, start) : null
  if (older !== null) notes.push(older)
  for (const { card } of voice === 'neutral' ? [] : cards) {
    const raw = held.includes(card.id)
      ? wallet.cards.find((h) => h.id === card.id)
      : undefined
    const terms = raw && termsText(catalog, card, raw, start)
    if (terms) notes.push(`${shortCardName(card.name)}: ${terms}`)
  }
  const paying = paymentNote(
    cards.map(({ card }) => ({ name: shortCardName(card.name), card })),
  )
  if (paying !== null) notes.push(paying)
  for (const { card } of cards) {
    const gaps = [
      ...new Set(
        dates
          .map((d) => heldRotationGap(card, d, held))
          .filter((g) => g !== null),
      ),
    ]
    if (gaps.length > 0)
      notes.push(
        `${possessive(shortCardName(card.name))} rotating categories for ${periodKeysText(gaps)} aren't in earnrate's data yet, so those quarters count at its everyday rates.`,
      )
    if (card.annual_fee === undefined)
      notes.push(
        `${possessive(shortCardName(card.name))} annual fee isn't on file, so none is subtracted.`,
      )
    else if (
      !held.includes(card.id) &&
      card.first_year_fee !== undefined &&
      card.first_year_fee !== card.annual_fee
    )
      notes.push(
        `${possessive(shortCardName(card.name))} fee is ${money(card.first_year_fee)} the first year; the yearly figure uses the ${money(card.annual_fee)} that follows.`,
      )
  }
  return {
    cards: wallet.cards.map((h) => ({
      cardId: h.id,
      picks: h.chosen?.picks ?? {},
    })),
    spend: roundCents(results.reduce((sum, r) => sum + r.spend, 0)),
    rewards,
    annualFees,
    memberships,
    membershipFees,
    heldCredits,
    net: roundCents(rewards + heldCredits - annualFees - membershipFees),
    otherCredits,
    netIfCreditsUsed: roundCents(
      rewards + heldCredits + otherCredits - annualFees - membershipFees,
    ),
    credits,
    lines: lineResults,
    milestones,
    yearlyPoints,
    byCard: cards.map(({ card }) => ({
      cardId: card.id,
      spend: roundCents(
        results.reduce((sum, r) => sum + (r.byCard.get(card.id) ?? 0), 0),
      ),
      rewards: roundCents(
        (earnedBy.get(card.id) ?? 0) +
          [...milestones, ...yearlyPoints]
            .filter((m) => m.cardId === card.id)
            .reduce((sum, m) => sum + m.value, 0),
      ),
    })),
    notes,
  }
}

function combinations<T>(items: T[], size: number): T[][] {
  if (size === 0) return [[]]
  const [first, ...rest] = items
  if (first === undefined || items.length < size) return []
  return [
    ...combinations(rest, size - 1).map((c) => [first, ...c]),
    ...combinations(rest, size),
  ]
}

// Pick sets worth trying: only options that raise the card's rate on one of
// the lines, combined up to the number of picks the card allows. A choice
// with a default is also left as it is, which counts the default.
export function candidatePicks(
  catalog: Catalog,
  card: Card,
  lines: ResolvedLine[],
  memberships: string[],
  date: string,
): Picks[] {
  let sets: Picks[] = [{}]
  for (const choice of card.choices) {
    const useful = Object.keys(choice.options).filter((option) => {
      const plain = idealHolding(card, date)
      const picked = idealHolding(card, date, { [choice.id]: [option] })
      return lines.some((line) => {
        const ctx = purchaseContext(
          catalog,
          { valuations: {}, memberships, cards: [picked] },
          line.merchant,
          line.merchant.category,
          { amount: null, date, country: paidIn(line) },
        )
        return (
          evaluateCard(card, picked, ctx).best.rate >
          evaluateCard(card, plain, ctx).best.rate + EPSILON
        )
      })
    })
    if (useful.length === 0) continue
    const full = Math.min(choice.pick, useful.length)
    const combos = combinations(useful, full)
    // An issuer's own pick can land on nothing the person buys, which can
    // leave more of a shared cap for the rest.
    if (choice.automatic) {
      const useless = Object.keys(choice.options).filter(
        (o) => !useful.includes(o),
      )
      for (let n = full - 1; n >= choice.pick - useless.length && n >= 0; n--)
        combos.push(
          ...combinations(useful, n).map((c) => [
            ...c,
            ...useless.slice(0, choice.pick - n),
          ]),
        )
    }
    sets = sets.flatMap((s) => [
      ...combos.map((c) => ({ ...s, [choice.id]: c })),
      ...(choice.default ? [s] : []),
    ])
  }
  return sets
}

function walletWith(
  base: WalletCard[],
  card: Card,
  picks: Picks,
  options: Pick<SimulateOptions, 'memberships' | 'valuations' | 'start'>,
): Wallet {
  return {
    valuations: options.valuations,
    memberships: options.memberships,
    cards: [...base, idealHolding(card, options.start, picks)],
  }
}

// Pick sets depend on the lines' merchants, not their amounts, so they're
// kept per card for the merchant resolutions (by identity) asked about.
// Each caller gets its own copy.
const PICK_SETS_PER_CARD = 256
const pickSets = new WeakMap<Catalog, WeakMap<Card, Map<string, Picks[]>>>()
const merchantNumbers = new WeakMap<MerchantResolution, number>()
let merchantsNumbered = 0

function merchantNumber(merchant: MerchantResolution): number {
  let n = merchantNumbers.get(merchant)
  if (n === undefined) {
    n = ++merchantsNumbered
    merchantNumbers.set(merchant, n)
  }
  return n
}

function picksToTry(
  catalog: Catalog,
  card: Card,
  lines: ResolvedLine[],
  memberships: string[],
  date: string,
): Picks[] {
  let byCard = pickSets.get(catalog)
  if (!byCard) {
    byCard = new WeakMap()
    pickSets.set(catalog, byCard)
  }
  let sets = byCard.get(card)
  if (!sets) {
    sets = new Map()
    byCard.set(card, sets)
  }
  const key = `${date}|${JSON.stringify(memberships)}|${lines.map((l) => merchantNumber(l.merchant)).join(',')}`
  let found = sets.get(key)
  if (!found) {
    found = candidatePicks(catalog, card, lines, memberships, date)
    if (sets.size >= PICK_SETS_PER_CARD) sets.clear()
    sets.set(key, found)
  }
  return found.map((picks) =>
    Object.fromEntries(
      Object.entries(picks).map(([choice, options]) => [choice, [...options]]),
    ),
  )
}

// The best picks for `card` alongside the cards already in `base`.
export function bestSimulation(
  catalog: Catalog,
  base: WalletCard[],
  card: Card,
  lines: ResolvedLine[],
  options: Omit<SimulateOptions, 'filters'>,
): Simulation {
  let best: Simulation | null = null
  for (const picks of picksToTry(
    catalog,
    card,
    lines,
    options.memberships,
    options.start,
  )) {
    const sim = simulateWallet(
      catalog,
      walletWith(base, card, picks, options),
      lines,
      options.start,
      options.held,
      'you',
      options.parts,
    )
    if (!best || sim.net > best.net + EPSILON) best = sim
  }
  if (!best) throw new Error(`no simulation for ${card.id}`)
  return best
}

// A held card's automatic choices with nothing saved: the issuer applies the
// bonus itself, so a year counts it on the best options for the spending.
const unsavedAutomatic = (card: Card, held: WalletCard): string[] =>
  card.choices
    .filter((c) => c.automatic && (held.chosen?.picks[c.id] ?? []).length === 0)
    .map((c) => c.id)

const withPicks = (held: WalletCard, card: Card, picks: Picks, date: string) =>
  Object.keys(picks).length === 0
    ? held
    : { ...held, chosen: idealHolding(card, date, picks).chosen }

// A percentage given back every year, in dollars per dollar at `rate`.
const yearlyPerDollar = (card: Card, cents: number, rate: number) =>
  card.yearly_points.reduce(
    (sum, y) =>
      sum +
      ((y.percent ?? 0) / 100) * (y.of === 'points' ? rate : 1) * (cents / 100),
    0,
  )

// The most a card can add that isn't by the dollar: its points every year,
// and the milestones `spend` a year on it could reach.
function mostFlat(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  spend: number,
  start: string,
): number {
  const cents = cardValuation(catalog, wallet, card).centsPerUnit
  const worth = (points: number) => roundCents((points * cents) / 100)
  const milestones = liveMilestones(card, monthDates(start).at(-1) ?? start)
    .filter((m) => spend + EPSILON >= m.spend)
    .map((m) => worth(m.points ?? 0))
  // A percentage is counted by the dollar, but rounds to a whole point.
  const yearly = card.yearly_points.map((y) =>
    y.points === undefined ? cents / 200 + HALF_CENT : worth(y.points),
  )
  return [...milestones, ...yearly].reduce((sum, n) => sum + n, 0)
}

// What a card earns on each line in each month (`bestPicks`).
function ratesByLine(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  raw: WalletCard,
  lines: ResolvedLine[],
  frames: LineFrame[],
  start: string,
): LineRates[] {
  const { centsPerUnit, currency } = cardValuation(catalog, wallet, card)
  const byAmount = card.rules.some((r) => r.min_amount !== undefined)
  const dates = monthDates(start)
  const inPeriod = (key: string, cap: Cap, date: string) => {
    const periodOf = (d: string) =>
      periodKey(cap.period, d, raw.anniversary ?? null)
    const period = periodOf(date)
    const months = dates.filter((d) => periodOf(d) === period).length
    return {
      id: `${key} ${period ?? ''}`,
      room: cap.amount * Math.min(1, months / PERIOD_MONTHS[cap.period]),
    }
  }
  return lines.map((line, i) => {
    const frame = frames[i]
    if (!frame || !usableAt(card, line.merchant, paidIn(line)))
      return lineRates([])
    const cents = countsAt(catalog, currency, frame.context.merchantIds)
      ? centsPerUnit
      : 0
    const irsFee =
      line.beforeIrsFee === true
        ? 0
        : irsFeePct(catalog, line.merchant, card, line.monthly)
    const foreignFee = foreignFeeFor(catalog, card, { country: paidIn(line) })
    const worth = (rate: number) =>
      (rate * cents - irsFee - foreignFee) / 100 +
      yearlyPerDollar(card, centsPerUnit, rate)
    const months = dates.map((date): MonthRate => {
      const held = withCurrentPicks(card, raw, date)
      const bestOf = (h: WalletCard) =>
        bestThrough(
          card,
          h,
          evaluateCard(card, h, { ...frame.context, date }),
          line.direct === true ? [] : frame.sites,
          date,
        ).evaluation.best
      const { rate, cap } = bestOf(held)
      const top = worth(rate)
      // With a rate for large purchases, spending can count against a cap
      // its own rate doesn't have.
      if (byAmount || !cap || cap.period === null)
        return {
          top,
          rest: top,
          cap: null,
          booked: byAmount ? card.caps.map((c) => inPeriod(c.id, c, date)) : [],
        }
      const then = bestOf({
        ...held,
        cap_usage: {
          ...held.cap_usage,
          [cap.key]: { period: cap.period, spent: cap.cap.amount },
        },
      })
      const own = inPeriod(cap.key, cap.cap, date)
      return {
        top,
        rest: worth(then.rate),
        cap: own,
        booked: then.cap
          ? [own, inPeriod(then.cap.key, then.cap.cap, date)]
          : [own],
      }
    })
    return lineRates(months)
  })
}

const RATES_PER_CARD = 64
// Kept per held card, so every card tried beside the same ones reuses them.
const ratesHeld = new WeakMap<
  Catalog,
  WeakMap<WalletCard, Map<string, LineRates[][]>>
>()

// A card in the wallet and each way to hold it: one, or a set of picks each.
type HeldWays = { card: Card; held: WalletCard; ways: WalletCard[] }

// The year with each card held the way that earns the most together.
function bestYear(
  catalog: Catalog,
  wallet: Wallet,
  all: HeldWays[],
  given: ResolvedLine[],
  start: string,
  held: string[],
  parts: boolean,
): Simulation {
  // By id, so the wallet's order never settles a tie between categories.
  const open = all
    .filter((c) => c.ways.length > 1)
    .sort((a, b) => (a.card.id < b.card.id ? -1 : 1))
  const settled = all.filter((c) => c.ways.length === 1)
  const inWays = (sets: number[]): Wallet => ({
    ...wallet,
    cards: all.map((c) => c.ways[sets[open.indexOf(c)] ?? 0] ?? c.held),
  })
  const run = (sets: number[]) =>
    simulateWallet(catalog, inWays(sets), given, start, held, 'you', parts)
  if (open.length === 0) return run([])

  const lines = countedLines(catalog, given)
  const frames = framesFor(catalog, wallet, lines, start)
  const key = JSON.stringify([
    start,
    [...(frames[0]?.context.memberships ?? [])],
    wallet.valuations,
    lines.map((l) => [
      merchantNumber(l.merchant),
      l.monthly,
      l.direct,
      l.beforeIrsFee,
    ]),
  ])
  const kept: NonNullable<ReturnType<typeof ratesHeld.get>> =
    ratesHeld.get(catalog) ?? new WeakMap()
  ratesHeld.set(catalog, kept)
  const ratesOf = ({ card, held, ways }: HeldWays): LineRates[][] => {
    const byKey = kept.get(held) ?? new Map<string, LineRates[][]>()
    kept.set(held, byKey)
    // The card tried can change what a held card's points are worth.
    const { centsPerUnit, currency } = cardValuation(catalog, wallet, card)
    const own = `${key} ${currency} ${String(centsPerUnit)}`
    const hit = byKey.get(own)
    if (hit) return hit
    const rates = ways.map((w) =>
      ratesByLine(catalog, wallet, card, w, lines, frames, start),
    )
    if (byKey.size >= RATES_PER_CARD) byKey.clear()
    byKey.set(own, rates)
    return rates
  }
  const fixed = settled.flatMap(ratesOf)
  // Spending never goes to a card that earns less than a settled one does
  // with its caps used up, which bounds the milestones a card can reach.
  const floors = settled
    .filter((c) => c.card.yearly_points.length === 0)
    .flatMap(ratesOf)
  const mostSpend = (rates: LineRates[][]) =>
    lines.reduce((sum, line, i) => {
      const at = (r: LineRates[], m: number) => r[i]?.months[m]
      // A foreign store is paid by card even when every card loses money there.
      const least = paidIn(line) === 'US' ? 0 : -Infinity
      const months = monthDates(start).filter((_, m) => {
        const floor = Math.max(
          least,
          ...floors.map((f) => at(f, m)?.rest ?? least),
        )
        return rates.some((r) => (at(r, m)?.top ?? -1) + EPSILON >= floor)
      })
      return sum + line.monthly * months.length
    }, 0)
  const flat = all.reduce(
    (sum, c) =>
      sum + mostFlat(catalog, wallet, c.card, mostSpend(ratesOf(c)), start),
    0,
  )
  const uneven = all.some(
    ({ card }) =>
      card.yearly_points.some((y) => y.percent !== undefined) ||
      card.milestones.some((m) => m.points !== undefined),
  )
  const cents = new Map(
    all.map(({ card }) => [
      card.id,
      { card, cents: cardValuation(catalog, wallet, card).centsPerUnit },
    ]),
  )
  const best = bestPicks(
    lines.map((l) => l.monthly),
    fixed,
    open.map(ratesOf),
    flat,
    uneven,
    (which, sets) => {
      let sum = 0
      simulateWallet(
        catalog,
        inWays(sets),
        which.flatMap((i) => lines[i] ?? []),
        start,
        held,
        'you',
        false,
        (e) => {
          if (e.kind !== 'allocated') return
          const on = cents.get(e.cardId)
          sum += e.earned
          if (on)
            sum += e.amount * yearlyPerDollar(on.card, on.cents, e.best.rate)
        },
      )
      return sum
    },
    run,
  )
  return best ?? run([])
}

// `simulateWallet` for cards a person holds, with every automatic choice
// they saved nothing for on its best options for these lines beside the
// other cards (`simulation.cards` has them). A saved choice stands.
export function simulateHeld(
  catalog: Catalog,
  wallet: Wallet,
  lines: ResolvedLine[],
  start: string,
  held: string[] = [],
  parts = false,
  // A card tried beside them, whose every choice is open too.
  added: string | null = null,
): Simulation {
  const all = wallet.cards.map((h) => {
    const card = catalog.cards.find((c) => c.id === h.id)
    if (!card) throw new Error(`${h.id} isn't in the card catalog`)
    const choices =
      h.id === added ? card.choices.map((c) => c.id) : unsavedAutomatic(card, h)
    if (choices.length === 0) return { card, held: h, choices, ways: [h] }
    const tried = picksToTry(catalog, card, lines, wallet.memberships, start)
    const ways = tried.map((picks) => {
      const own = Object.entries(picks).filter(([id]) => choices.includes(id))
      const all = { ...h.chosen?.picks, ...Object.fromEntries(own) }
      return withPicks(h, card, all, start)
    })
    return { card, held: h, choices, ways }
  })
  const year = bestYear(catalog, wallet, all, lines, start, held, parts)
  const assumed = all.flatMap(({ card, held: h, choices }) => {
    if (choices.length === 0 || card.id === added) return []
    const all = year.cards.find((c) => c.cardId === card.id)?.picks ?? {}
    const picks = Object.fromEntries(
      Object.entries(all).filter(([id]) => choices.includes(id)),
    )
    const now = withPicks(h, card, picks, start)
    const names = optionsUsed(catalog, wallet, card, now, lines, start, year)
    const name = card.short_name ?? shortCardName(card.name)
    return names.length === 0 ? [] : [{ card: name, names }]
  })
  return assumed.length === 0
    ? year
    : { ...year, assumed: assumedCategoriesText(assumed) }
}

// The picked options the card took spending on in `year`, in words, each by
// only the kinds of spending it was.
function optionsUsed(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  held: WalletCard,
  given: ResolvedLine[],
  start: string,
  year: Simulation,
): string[] {
  const lines = countedLines(catalog, given)
  const used = new Map<string, string[]>() // option → categories
  framesFor(catalog, wallet, lines, start).forEach(({ context, sites }, i) => {
    if (!year.lines[i]?.cards.includes(card.id)) return
    const { best } = bestThrough(
      card,
      held,
      evaluateCard(card, held, context),
      lines[i]?.direct === true ? [] : sites,
      start,
    ).evaluation
    for (const option of best.picks ?? [])
      used.set(option, [...(used.get(option) ?? []), context.category])
  })
  return Object.entries(held.chosen?.picks ?? {}).flatMap(([id, options]) =>
    options.flatMap((option) => {
      const kinds = used.get(option)
      if (kinds === undefined) return []
      const choice = card.choices.find((c) => c.id === id)
      const covered = (choice?.options[option]?.categories ?? []).filter((c) =>
        kinds.some((k) => categoryMatches(c, k)),
      )
      return choice?.names?.[option] === undefined && covered.length > 0
        ? covered.map((c) => categoryPhrase(catalog, c))
        : [pickName(catalog, card, id, option)]
    }),
  )
}

// The best picks for `card` beside the cards a person holds, whose issuers
// may move their own.
export function simulateBeside(
  catalog: Catalog,
  base: WalletCard[],
  card: Card,
  lines: ResolvedLine[],
  options: Omit<SimulateOptions, 'filters'>,
): Simulation {
  const moves =
    card.choices.some((c) => c.automatic) ||
    base.some((h) => {
      const held = catalog.cards.find((c) => c.id === h.id)
      return held !== undefined && unsavedAutomatic(held, h).length > 0
    })
  return moves
    ? simulateHeld(
        catalog,
        walletWith(base, card, {}, options),
        lines,
        options.start,
        options.held,
        options.parts,
        card.id,
      )
    : bestSimulation(catalog, base, card, lines, options)
}

const costs = (s: Simulation) => s.annualFees + s.membershipFees

export const byNet = (a: Simulation, b: Simulation) =>
  b.net - a.net || costs(a) - costs(b)

const networkOf = (catalog: Catalog, cardId: string | undefined) =>
  catalog.cards.find((c) => c.id === cardId)?.network ?? ''

// Like `byNet`, and among setups that net the same, the one with fewer cards
// on a network fewer businesses take first (src/engine/compare.ts).
export const byNetIn =
  (catalog: Catalog) =>
  (a: Simulation, b: Simulation): number => {
    const byAmount = b.net - a.net
    if (Math.abs(byAmount) > EPSILON) return byAmount
    const narrow = (s: Simulation) =>
      s.cards.filter((c) => takenFewerPlaces(networkOf(catalog, c.cardId)))
        .length
    return costs(a) - costs(b) || narrow(a) - narrow(b)
  }

// Each card on its own with its best picks, best net first.
export function simulateSingles(
  catalog: Catalog,
  cards: Card[],
  lines: ResolvedLine[],
  options: SimulateOptions,
): Simulation[] {
  return cards
    .map((card) => bestSimulation(catalog, [], card, lines, options))
    .sort(byNetIn(catalog))
}

export type PairSimulation = Simulation & {
  // Cards that could replace the second card for the same result.
  alternatives: string[]
}

export type CatalogSimulation = {
  singles: Simulation[] // one card each, best net first
  pairs: PairSimulation[] // the best two-card wallets, best net first
  // Cards that need a membership the person hasn't given, each alone and
  // simulated for a member: out of singles and pairs.
  membersOnly: MembersOnly<Simulation>[]
}

export type MembersOnly<T> = T & { membership: string }

// What the person has: memberships given, the ones their cards need, and the
// ones their spending shows.
function membersOf(
  catalog: Catalog,
  memberships: string[],
  held: string[],
  lines: ResolvedLine[],
): Set<string> {
  return paidMemberships(catalog, {
    memberships,
    heldCards: held,
    merchantIds: lines.map((l) => l.merchant.merchantId),
  })
}

// Pairs that tie and share their first card differ only in an
// interchangeable second card (several flat 2% cards), so they fold into one.
function foldTies(pairs: Simulation[]): PairSimulation[] {
  const folded: PairSimulation[] = []
  for (const pair of pairs) {
    const [a, b] = pair.cards
    const twin = folded.find(
      (f) =>
        Math.abs(f.net - pair.net) < HALF_CENT &&
        costs(f) === costs(pair) &&
        f.cards.some((c) => c.cardId === a?.cardId || c.cardId === b?.cardId),
    )
    if (!twin) {
      folded.push({ ...pair, alternatives: [] })
      continue
    }
    const shared = new Set(twin.cards.map((c) => c.cardId))
    const other = [a, b].find((c) => c && !shared.has(c.cardId))
    if (other && !twin.alternatives.includes(other.cardId))
      twin.alternatives.push(other.cardId)
  }
  return folded
}

export function simulateCatalog(
  catalog: Catalog,
  lines: ResolvedLine[],
  options: SimulateOptions,
): CatalogSimulation {
  const has = membersOf(catalog, options.memberships, options.held ?? [], lines)
  const matching = catalog.cards.filter((c) =>
    matchesFilters(c, options.filters),
  )
  const eligible = matching.filter((c) => missingMembership(c, has) === null)
  const membersOnly = matching
    .flatMap((card) => {
      const membership = missingMembership(card, has)
      if (membership === null) return []
      const sim = bestSimulation(catalog, [], card, lines, {
        ...options,
        memberships: [...options.memberships, membership],
      })
      return [{ ...sim, membership }]
    })
    .sort(byNetIn(catalog))
  const singles = eligible
    .map((card) => bestSimulation(catalog, [], card, lines, options))
    .sort(byNetIn(catalog))

  const shortlist = new Set(
    singles.slice(0, SHORTLIST).map((s) => s.cards[0]?.cardId),
  )
  countedLines(catalog, lines).forEach((line) => {
    const best = [...singles].sort(
      (a, b) =>
        (b.lines.find((l) => l.label === line.label)?.earned ?? 0) -
        (a.lines.find((l) => l.label === line.label)?.earned ?? 0),
    )
    for (const s of best.slice(0, PER_LINE)) shortlist.add(s.cards[0]?.cardId)
  })
  // A card whose points pool into a shortlisted card's is worth more beside it.
  for (const card of eligible) {
    if (card.pools_into?.when_wallet_has.some((id) => shortlist.has(id)))
      shortlist.add(card.id)
  }
  const finalists = eligible.filter((c) => shortlist.has(c.id))
  const singleFor = new Map(singles.map((s) => [s.cards[0]?.cardId, s]))

  const pairs: Simulation[] = []
  finalists.forEach((first, i) => {
    const firstPicks = singleFor.get(first.id)?.cards[0]?.picks ?? {}
    for (const second of finalists.slice(i + 1)) {
      const base = [idealHolding(first, options.start, firstPicks)]
      pairs.push(bestSimulation(catalog, base, second, lines, options))
    }
  })
  pairs.sort(byNetIn(catalog))
  return { singles, pairs: foldTies(pairs).slice(0, 10), membersOnly }
}

export type Addition = {
  cardId: string
  picks: Picks
  extraRewards: number // dollars a year over the current wallet
  annualFee: number
  gain: number // extra rewards minus the annual fee
  credits: number // its statement credits, a year at face value; not in gain
  gainIfCreditsUsed: number // gain plus credits
  simulation: Simulation
}

export type WalletWhatIf = {
  current: Simulation
  additions: Addition[] // best gain first
  // Cards that need a membership the wallet doesn't have, each simulated
  // for a member: out of additions.
  membersOnly: MembersOnly<Addition>[]
  // Additions whose figures book a travel line direct for every card
  // (`otherWays`), with the year booked that way, which their extra
  // rewards, gain and picks come from. Their `simulation` stays each card at
  // its best, for whole-wallet figures.
  direct: (DirectBooking & { cardId: string; simulation: Simulation })[]
}

// What one card adds is counted like with like: each travel line that
// counts travel sites is booked one way for every card, all direct or each
// card through its own site. Today's way lets every card use its site; the
// other ways book direct, for every card, lines a card already held took
// through its site, where its site rate would otherwise stand against a
// direct booking. Empty when no held card did, so nothing else changes.
export type BookingWay = { lines: ResolvedLine[]; direct: number[] }

function otherWays(
  catalog: Catalog,
  given: ResolvedLine[],
  without: Simulation,
  worth: (i: number) => boolean,
): BookingWay[] {
  const flippable = given.flatMap((line, i) =>
    line.direct !== true &&
    countsTravelSites(catalog, line) &&
    (without.lines.find((l) => l.label === line.label)?.through ?? []).length >
      0 &&
    worth(i)
      ? [i]
      : [],
  )
  const ways: BookingWay[] = []
  for (let mask = 1; mask < 1 << flippable.length; mask++) {
    const direct = flippable.filter((_, bit) => (mask & (1 << bit)) !== 0)
    ways.push({
      lines: given.map((l, i) =>
        direct.includes(i) ? { ...l, direct: true } : l,
      ),
      direct,
    })
  }
  return ways
}

// Travel lines booked direct for every card, and the held cards' site
// rates that then don't count: "Freedom Flex's 5% through Chase Travel".
export type DirectBooking = {
  lines: string[] // labels
  whats: string[] // "flights", "hotels"
  // card: "Chase Freedom Flex", rate: "5%" (or "rate" when it varies)
  sites: { card: string; rate: string; site: string }[]
}

// The rate a held card earns through its own site on a line, at `start`:
// null when its site doesn't pay more there then.
function siteRate(
  catalog: Catalog,
  wallet: Wallet,
  line: ResolvedLine,
  card: Card,
  start: string,
): number | null {
  const raw = wallet.cards.find((h) => h.id === card.id)
  if (!raw) return null
  const held = withCurrentPicks(card, raw, start)
  const purchase = { amount: null, date: start, country: 'US' } as const
  const ctx = purchaseContext(
    catalog,
    wallet,
    line.merchant,
    line.merchant.category,
    purchase,
  )
  const sites = siteContexts(catalog, wallet, line.merchant.category, {
    ...purchase,
    channel: line.merchant.channel,
  })
  const { evaluation, site } = bestThrough(
    card,
    held,
    evaluateCard(card, held, ctx),
    sites,
    start,
  )
  return site === null ? null : evaluation.best.rate
}

export function directBookingFor(
  catalog: Catalog,
  wallet: Wallet, // the held cards `without` simulated
  given: ResolvedLine[],
  way: BookingWay,
  without: Simulation,
  start: string,
): DirectBooking {
  const lines = way.direct.flatMap((i) => given[i] ?? [])
  const through = lines.flatMap((line) =>
    (without.lines.find((l) => l.label === line.label)?.through ?? []).map(
      (t) => ({ line, t }),
    ),
  )
  const sites = through.flatMap(({ line, t }) => {
    const card = catalog.cards.find((c) => c.id === t.cardId)
    if (!card) return []
    const rate = siteRate(catalog, wallet, line, card, start)
    return [
      {
        card: card.short_name ?? shortCardName(card.name),
        rate: rate === null ? 'rate' : bareRate(rate, card.currency),
        site: t.site,
      },
    ]
  })
  return {
    lines: lines.map((l) => l.label),
    whats: whatsInOrder(through.map(({ t }) => t.what)),
    sites,
  }
}

const WHATS_FIRST = ['flights', 'hotels']
const whatsInOrder = (whats: string[]) =>
  [...new Set(whats)].sort(
    (a, b) =>
      (WHATS_FIRST.indexOf(a) + 1 || 99) - (WHATS_FIRST.indexOf(b) + 1 || 99),
  )
const rateValue = (rate: string) => Number.parseFloat(rate)

// "the 5% Freedom Flex earns through Chase Travel doesn't apply", a card's
// rates at one site together, lowest first: "the 5x and 10x Capital One
// Venture X earns through …". No possessive: names like "Spark Cash Plus"
// and "BofA Travel Rewards" can't take one cleanly.
function siteRates(sites: DirectBooking['sites']): {
  text: string
  one: boolean
} {
  const groups: { card: string; site: string; rates: string[] }[] = []
  for (const s of sites) {
    const g = groups.find((x) => x.card === s.card && x.site === s.site)
    if (!g) groups.push({ card: s.card, site: s.site, rates: [s.rate] })
    else if (!g.rates.includes(s.rate)) g.rates.push(s.rate)
  }
  const rates = (rs: string[]) =>
    !rs.includes('rate')
      ? inOrder([...rs].sort((a, b) => rateValue(a) - rateValue(b)))
      : rs.length > 1
        ? 'rates'
        : 'rate'
  const each = groups.map(
    (g) => `the ${rates(g.rates)} ${g.card} earns through ${g.site}`,
  )
  const one = groups.length === 1 && (groups[0]?.rates.length ?? 0) === 1
  return { text: inOrder(each), one }
}

// Said wherever a figure for one card booked a line direct: "Counts flights
// booked direct, where the 5% Freedom Flex earns through Chase Travel
// doesn't apply."
export const directBookingText = (d: DirectBooking): string => {
  const { text, one } = siteRates(d.sites)
  return `Counts ${inOrder(d.whats)} booked direct, where ${text} ${one ? "doesn't" : "don't"} apply.`
}

// The same under a list of cards, some of them counted that way, as one
// sentence a reader can carry over whole: "Where a card adds more with
// flights booked direct, its figure counts them that way, leaving out the 5%
// Freedom Flex earns through Chase Travel." Null when none is.
export function directBookingListText(ds: DirectBooking[]): string | null {
  if (ds.length === 0) return null
  const whats = whatsInOrder(ds.flatMap((d) => d.whats))
  const sites = ds.flatMap((d) => d.sites)
  return `Where a card adds more with ${inOrder(whats)} booked direct, its figure counts them that way, leaving out ${siteRates(sites).text}.`
}

// What adding a card (or keeping one) adds, like with like: `withCard` and
// `without` the year on `given` each card at its best, then each other way
// tried, keeping the one the card adds the most on. Never less than today's
// way, which wins a tie. `worth` may rule out a line (by its index in
// `given`) booking direct can't help on, to save the runs.
export function addedLikeWithLike(
  catalog: Catalog,
  given: ResolvedLine[],
  without: Simulation,
  withCard: Simulation,
  run: (lines: ResolvedLine[]) => { withCard: Simulation; without: Simulation },
  describe: (way: BookingWay) => DirectBooking,
  worth: (i: number) => boolean = () => true,
): { withCard: Simulation; without: Simulation; direct: DirectBooking | null } {
  let best = { withCard, without, direct: null as DirectBooking | null }
  let added = withCard.rewards - without.rewards
  for (const way of otherWays(catalog, given, without, worth)) {
    const tried = run(way.lines)
    const extra = tried.withCard.rewards - tried.without.rewards
    if (extra > added + EPSILON) {
      added = extra
      best = { ...tried, direct: describe(way) }
    }
  }
  return best
}

// wallet-score.ts keeps the first addition across credit answers: never let
// credits (held or the candidate's) into gain or this order.
export const gainOrder = (a: Addition, b: Addition) =>
  b.gain - a.gain || a.annualFee - b.annualFee

// The person's own wallet, set up as it would run all year: their picks carry
// over, rotating categories get activated, caps start fresh. A card earnrate
// no longer lists is left out, since it can't be simulated.
export function projectedWallet(
  saved: Wallet,
  catalog: Catalog,
  start: string,
): Wallet {
  const wallet = walletOn(catalog, saved, start)
  return {
    ...wallet,
    cards: wallet.cards.flatMap((held) => {
      const card = catalog.cards.find((c) => c.id === held.id)
      if (!card) return []
      const ideal = idealHolding(card, start, held.chosen?.picks ?? {})
      const opening = openingFacts(catalog, held, start)
      // The anniversary set there is `start`, not one the card's terms turn on.
      if (opening) delete ideal.anniversary
      return {
        ...ideal,
        ...opening,
        ...(held.checkout_label !== undefined
          ? { checkout_label: held.checkout_label }
          : {}),
        ...(held.anniversary !== undefined
          ? { anniversary: held.anniversary }
          : {}),
        ...(held.enrolled !== undefined ? { enrolled: held.enrolled } : {}),
        ...(held.skipped_credits !== undefined
          ? { skipped_credits: held.skipped_credits }
          : {}),
        ...(held.night_values !== undefined
          ? { night_values: held.night_values }
          : {}),
        // Usage confirms a credit that needs no enrolling is in use.
        ...(held.credit_usage !== undefined
          ? { credit_usage: held.credit_usage }
          : {}),
      }
    }),
  }
}

// Each card tried beside one wallet on one spending, worked out the first
// time it's asked for. Filters only choose which cards are asked about, so a
// caller that asks again with others can pass the same run; a different
// wallet (its issuers left out aside), spending, date or catalog needs a new
// one.
export type AdditionsRun = {
  current: Simulation
  tried: (card: Card) => {
    addition: Addition
    membership: string | null
    direct: WalletWhatIf['direct'][number] | null
  }
}

export function additionsRun(
  catalog: Catalog,
  wallet: Wallet,
  lines: ResolvedLine[],
  options: Pick<SimulateOptions, 'start' | 'parts'>,
): AdditionsRun {
  const projected = projectedWallet(wallet, catalog, options.start)
  const heldIds = wallet.cards.map((c) => c.id)
  const current = simulateHeld(
    catalog,
    projected,
    lines,
    options.start,
    heldIds,
  )
  const has = membersOf(catalog, wallet.memberships, heldIds, lines)
  // The held cards' year and the words for each other way, the same for
  // every card tried.
  const currents = new Map<string, Simulation>()
  const currentOn = (way: ResolvedLine[]) => {
    const key = way.map((l) => (l.direct === true ? 'd' : 's')).join('')
    let sim = currents.get(key)
    if (!sim) {
      sim = simulateHeld(catalog, projected, way, options.start, heldIds, true)
      currents.set(key, sim)
    }
    return sim
  }
  // The lowest return the held cards get on a line booked direct: a card
  // whose best there is no higher takes none of it, so booking it direct
  // can't add.
  const floors = new Map<number, number>()
  const floorOn = (i: number) => {
    let floor = floors.get(i)
    if (floor === undefined) {
      const way = lines.map((l, j) => (j === i ? { ...l, direct: true } : l))
      const parts =
        currentOn(way).lines.find((l) => l.label === lines[i]?.label)?.parts ??
        []
      floor =
        parts.length === 0 ? 0 : Math.min(...parts.map((p) => p.returnPct))
      floors.set(i, floor)
    }
    return floor
  }
  const described = new Map<string, DirectBooking>()
  const describe = (way: BookingWay) => {
    const key = way.direct.join()
    let d = described.get(key)
    if (!d) {
      d = directBookingFor(
        catalog,
        projected,
        lines,
        way,
        current,
        options.start,
      )
      described.set(key, d)
    }
    return d
  }
  const kept = new Map<string, ReturnType<AdditionsRun['tried']>>()
  const tryCard = (card: Card): ReturnType<AdditionsRun['tried']> => {
    const membership = missingMembership(card, has)
    const settings = {
      ...options,
      memberships:
        membership === null
          ? wallet.memberships
          : [...wallet.memberships, membership],
      valuations: wallet.valuations,
    }
    const simulateOn = (way: ResolvedLine[]) =>
      simulateBeside(catalog, projected.cards, card, way, {
        ...settings,
        held: heldIds,
      })
    const simulation = simulateOn(lines)
    const added = addedLikeWithLike(
      catalog,
      lines,
      current,
      simulation,
      (way) => ({ withCard: simulateOn(way), without: currentOn(way) }),
      describe,
      (i) => {
        const line = lines[i]
        if (!line) return false
        const alone = bestSimulation(
          catalog,
          [],
          card,
          [{ ...line, direct: true }],
          { ...settings, parts: true },
        )
        const best = Math.max(
          0,
          ...(alone.lines[0]?.parts ?? []).map((p) => p.returnPct),
        )
        return best > floorOn(i) + EPSILON
      },
    )
    const extraRewards = roundCents(
      added.withCard.rewards - added.without.rewards,
    )
    const annualFee = card.annual_fee ?? 0
    const gain = roundCents(extraRewards - annualFee)
    const credits = allCreditsYear(
      catalog,
      card,
      options.start,
      wallet.valuations,
    ).yearly
    const addition: Addition = {
      cardId: card.id,
      picks: added.withCard.cards.at(-1)?.picks ?? {},
      extraRewards,
      annualFee,
      gain,
      credits,
      gainIfCreditsUsed: roundCents(gain + credits),
      simulation,
    }
    return {
      addition,
      membership,
      direct:
        added.direct === null
          ? null
          : {
              ...added.direct,
              cardId: card.id,
              simulation: added.withCard,
            },
    }
  }
  return {
    current,
    tried: (card) => {
      const found = kept.get(card.id) ?? tryCard(card)
      kept.set(card.id, found)
      return found
    },
  }
}

export function simulateAdditions(
  catalog: Catalog,
  wallet: Wallet,
  lines: ResolvedLine[],
  options: SimulateOptions,
  // Only these cards are tried, beyond the filters.
  consider: (card: Card) => boolean = () => true,
  run: AdditionsRun = additionsRun(catalog, wallet, lines, options),
): WalletWhatIf {
  const held = new Set(wallet.cards.map((c) => c.id))
  const additions: Addition[] = []
  const membersOnly: MembersOnly<Addition>[] = []
  const direct: WalletWhatIf['direct'] = []
  for (const card of catalog.cards) {
    if (
      held.has(card.id) ||
      !matchesFilters(card, options.filters) ||
      !consider(card) ||
      (wallet.skipped_issuers ?? []).includes(card.issuer)
    )
      continue
    const tried = run.tried(card)
    if (tried.direct !== null) direct.push(tried.direct)
    if (tried.membership === null) additions.push(tried.addition)
    else membersOnly.push({ ...tried.addition, membership: tried.membership })
  }
  const byGain = (a: Addition, b: Addition) =>
    gainOrder(a, b) ||
    byAcceptance(networkOf(catalog, a.cardId), networkOf(catalog, b.cardId))
  additions.sort(byGain)
  membersOnly.sort(byGain)
  return { current: run.current, additions, membersOnly, direct }
}

// Rough monthly amounts for a U.S. household: the starting point when someone
// hasn't said what they spend. Answers built on them say so.
export const TYPICAL_MONTHLY_SPEND: { what: string; monthly: number }[] = [
  { what: 'Groceries', monthly: 500 },
  { what: 'Dining', monthly: 250 },
  { what: 'Gas', monthly: 150 },
  { what: 'Amazon', monthly: 100 },
  // Streaming bonuses follow each issuer's list of services, so the amount
  // is spent at one on every list, as the cheat sheet's streaming row is.
  { what: 'Streaming (Netflix)', monthly: 40 },
  { what: 'Flights', monthly: 60 },
  { what: 'Hotels', monthly: 60 },
  { what: 'Other travel', monthly: 30 },
  // From BLS Consumer Expenditure Survey 2025, Table 2500 (all consumer
  // units), yearly means over 12: cellular phone service; internet plus cable
  // and satellite TV; intracity transit plus taxi fares; prescription plus
  // nonprescription drugs. Taken out of "Everything else", so the total stays.
  // The phone bill is at a carrier Amex names, as streaming is at Netflix.
  { what: 'Cell phone (Verizon)', monthly: 115 },
  { what: 'TV and internet service', monthly: 95 },
  { what: 'Transit', monthly: 25 },
  { what: 'Drugstores', monthly: 40 },
  { what: 'Everything else', monthly: 525 },
]

// How much someone uses a co-brand card's own brand, on top of the typical
// month: round trips and dollars spent there a year, and the checked bags
// taken on each trip (paid for each way). Placeholders the maintainer
// picked (2026-12-11), not measured: change them here and nowhere else.
export const BRAND_LEVELS = {
  rarely: { trips: 1, yearly: 300 },
  few: { trips: 3, yearly: 1000 },
  often: { trips: 6, yearly: 3000 },
} as const
export type BrandLevel = keyof typeof BRAND_LEVELS
export const BRAND_BAGS_A_TRIP: number = 1

// A spending line from everyday words: a category when one matches
// ("groceries", "other travel"), otherwise a merchant ("Amazon").
export function spendLineFor(
  catalog: Catalog,
  what: string,
  monthly: number,
): SpendLine {
  const direct = findCategory(catalog, what)
  const typed = (category: string) =>
    isTaxPayment(category) ? { typed: what } : {}
  if (direct !== null)
    return { merchant: null, category: direct, monthly, ...typed(direct) }
  // "Streaming (Netflix)": spent at that store, read as the kind before it.
  const store = namedStore(what)
  const kind =
    store === null
      ? null
      : findCategory(catalog, what.slice(0, what.lastIndexOf('(')))
  const kindName = catalog.categories.find((c) => c.id === kind)?.name
  if (store !== null && kindName !== undefined)
    return { merchant: store, category: null, monthly, label: kindName }
  // "Other travel" beside "Flights" and "Hotels": the rest of the category.
  const rest = /^other\s+(.+)$/i.exec(what.trim())?.[1]
  const category = rest === undefined ? null : findCategory(catalog, rest)
  if (category === null) return { merchant: what, category: null, monthly }
  const name = catalog.categories.find((c) => c.id === category)?.name ?? ''
  return {
    merchant: null,
    category,
    monthly,
    label: otherLabel(name),
    other: true,
    ...typed(category),
  }
}

export const typicalSpend = (catalog: Catalog): SpendLine[] =>
  TYPICAL_MONTHLY_SPEND.map((t) => spendLineFor(catalog, t.what, t.monthly))

export function typicalSpendLines(catalog: Catalog): ResolvedLine[] {
  return resolveSpendLines(catalog, typicalSpend(catalog))
}

export const TYPICAL_SPEND_NOTE = `No spending was given, so this uses rough typical monthly amounts for a U.S. household: ${TYPICAL_MONTHLY_SPEND.map((t) => `${t.what} ${money(t.monthly)}`).join(', ')}. Give your own amounts for a closer answer.`
