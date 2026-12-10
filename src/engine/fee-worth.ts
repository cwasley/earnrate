// "Is the annual fee worth it?": the monthly spending in the card's bonus
// categories at which it nets more than the best no-fee card on the same
// spending, from the year-long simulation. earnrate.dev's card pages and the
// card search answer both say it.
import type { Card, Milestone } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { EPSILON, HALF_CENT } from './compare.ts'
import { allCreditsYear, type CreditsYear } from './credits.ts'
import { matchesFilters } from './explore.ts'
import { VALUATION_PROFILES } from './profiles.ts'
import {
  renewalDue,
  renewalRuns,
  rewardsAddedBy,
  type Spending,
} from './renewal.ts'
import { creditWhere } from './rule-text.ts'
import {
  resolveSpendLines,
  simulateSingles,
  typicalSpend,
  typicalSpendLines,
  type LinePart,
  type LineResult,
  type LineSite,
  type ResolvedLine,
  type Simulation,
} from './simulate.ts'
import {
  creditsOnlyIf,
  creditsYearText,
  currencyName,
  FREE_NIGHT_NAME,
  inOrder,
  listed,
  midSentence,
  num,
  perksNoun,
  pct,
  roundCents,
  shortCardName,
  sitesCountedText,
  wholeDollars,
} from './text.ts'
import { currencyValuation } from './valuation.ts'
import { yearlyPointsCounted, yearlyPointsText } from './yearly-points.ts'

export const STEP = 50 // dollars a month between the amounts tried
export const MAX_MONTHLY = 5000
// A break-even past this many times typical spending in the card's lines
// says why it's that high.
export const HIGH_TIMES_TYPICAL = 2

// Amex Membership Rewards and Chase Ultimate Rewards at what transferring
// them can be worth: a card earning one gets the fee math again at it.
export const TRANSFER_VALUES: Record<string, number> =
  VALUATION_PROFILES['points-heavy']

export type FeeWorth = {
  card: Card
  lines: ResolvedLine[] // the spending's mix, scaled to $1 a month in all
  typical: number // dollars a month the spending puts in those lines
  yours: boolean // the person's own spending, not typical amounts
  everywhere: boolean // no line is a bonus category: the whole mix
  // Lines of the mix the card earns its rate on only through its own travel
  // site, at typical spending, by label.
  sites: (LineSite & { line: string })[]
  breakEven: number | null // dollars a month in those lines
  stopsAt: number | null // past this a cap ends its lead
  // The same with every statement credit used in full: 0 when the credits
  // alone outweigh the fee. Null without credits.
  credits: CreditsYear | null
  unvaluedNights: string[] // free nights with no cap and no value of the person's
  held: boolean // the person holds it, so can say what a night is worth
  creditsBreakEven: number | null
  creditsStopAt: number | null
  rivals: number // no-fee cards it was compared with
  // Why a break-even past typical spending in these lines is that high.
  high: HighBreakEven | null
  // With no break-even, the no-fee card that leads at typical spending.
  leader: Card | null
  at: (monthly: number) => { card: Simulation; best: Simulation }
}

// FeeWorth without the break-evens: what a year comes to at any spending.
export type FeeYear = Omit<
  FeeWorth,
  | 'breakEven'
  | 'stopsAt'
  | 'creditsBreakEven'
  | 'creditsStopAt'
  | 'high'
  | 'leader'
>

export type HighBreakEven = {
  typical: number // dollars a month the spending puts in these lines
  rival: string // the best no-fee card below the break-even, short name
  // Lines the rival earns more on there, and whether a cap of its own ends
  // that before the break-even.
  rivalAhead: ResolvedLine[]
  rivalCapped: boolean
  edgeCents: number // cents a dollar more the card earns on the whole mix
  // Points the card gives every year whatever is spent ("10,000 Capital One
  // miles every year") and their dollars: the break-even takes them off its
  // fee, and `edgeCents` leaves them out.
  yearly: { text: string; value: number } | null
}

// The best no-fee card for a mix and an amount doesn't depend on the fee
// card asking, and finding it is the slow part, so it's kept per catalog
// across calls. Every fee card at default and transfer values is about 7,300
// of these (about 3 KB each); past the limit the least recently used goes,
// to stay bounded on the hosted server.
const BEST_NO_FEE_LIMIT = 8000
const bestNoFeeRuns = new WeakMap<Catalog, Map<string, Simulation>>()

const scaled = (lines: ResolvedLine[], monthly: number) =>
  lines.map((l) => ({ ...l, monthly: l.monthly * monthly }))

// `valuations` overrides point values: the wallet's, or transfer values.
// `held` are the person's saved cards, for what their free nights are worth
// to them. `base` is the spending to weigh: typical amounts when not given.
export function feeWorthKit(
  catalog: Catalog,
  today: string,
  valuations: Wallet['valuations'] = {},
  held: WalletCard[] = [],
  base: Spending | null = null,
) {
  const yours = base !== null && !base.typical
  const typical = yours
    ? base.lines
    : resolveSpendLines(catalog, typicalSpend(catalog))
  let cache = bestNoFeeRuns.get(catalog)
  if (!cache) {
    cache = new Map()
    bestNoFeeRuns.set(catalog, cache)
  }
  const shared = cache
  const run = `${today}|${JSON.stringify(Object.entries(valuations).sort())}`

  const options = (card: Card) => ({
    filters: {
      kind: 'any' as const,
      business: card.business,
      noAnnualFee: false,
      issuer: null,
      includeClosed: false,
    },
    memberships: [],
    valuations,
    start: today,
  })

  // Only cards anyone can get: one that needs a membership (a Verizon
  // account, a credit union, Costco) isn't the no-fee alternative for most.
  const noFeeFor = new Map<boolean, Card[]>()
  const noFee = (card: Card) => {
    const business = card.business
    let found = noFeeFor.get(business)
    if (!found) {
      found = catalog.cards.filter(
        (c) =>
          c.annual_fee === 0 &&
          c.requires_membership === undefined &&
          matchesFilters(c, { ...options(card).filters, noAnnualFee: true }),
      )
      noFeeFor.set(business, found)
    }
    return found
  }

  function bestNoFee(card: Card, lines: ResolvedLine[], monthly: number) {
    const key = `${run}|${String(card.business)}|${lines.map((l) => `${l.label}:${String(l.monthly)}`).join(',')}|${String(monthly)}`
    const hit = shared.get(key)
    if (hit) {
      shared.delete(key)
      shared.set(key, hit)
      return hit
    }
    const [best] = simulateSingles(
      catalog,
      noFee(card),
      scaled(lines, monthly),
      options(card),
    )
    if (!best) throw new Error('no no-fee card to compare with')
    if (shared.size >= BEST_NO_FEE_LIMIT) {
      const oldest = shared.keys().next()
      if (!oldest.done) shared.delete(oldest.value)
    }
    shared.set(key, best)
    return best
  }

  // The card's bonus lines: those where it earns more than its own base
  // rate on the typical month, all at once with its best picks. A card that
  // picks two categories of six earns a bonus on two of them, not all six.
  function bonusLines(card: Card): {
    lines: ResolvedLine[]
    sites: FeeWorth['sites']
  } {
    const cents = currencyValuation(
      catalog,
      { valuations },
      card.currency,
    ).centsPerUnit
    const [sim] = simulateSingles(catalog, [card], typical, options(card))
    const lines = typical.filter(
      (line) =>
        (sim?.lines.find((l) => l.label === line.label)?.returnPct ?? 0) >
        card.base_rate * cents + EPSILON,
    )
    const sites = (sim?.lines ?? []).flatMap((l) =>
      (l.through ?? [])
        .filter((t) => t.cardId === card.id)
        .map((t) => ({ ...t, line: l.label })),
    )
    return { lines, sites }
  }

  // The card's year at any spending in its bonus lines, without the
  // break-even search, the slow part.
  function feeYear(card: Card): FeeYear | null {
    if (!card.annual_fee || card.applications_closed !== undefined) return null
    if (noFee(card).length === 0) return null
    const { lines: bonus, sites } = bonusLines(card)
    const everywhere = bonus.length === 0
    // Read out in this order, so everything else comes last.
    const chosen = [...(everywhere ? typical : bonus)].sort(
      (a, b) =>
        Number(a.merchant.category === 'other') -
        Number(b.merchant.category === 'other'),
    )
    const total = chosen.reduce((s, l) => s + l.monthly, 0)
    const lines = chosen.map((l) => ({ ...l, monthly: l.monthly / total }))
    const runs = new Map<number, { card: Simulation; best: Simulation }>()
    const at = (monthly: number) => {
      const hit = runs.get(monthly)
      if (hit) return hit
      const [own] = simulateSingles(catalog, [card], scaled(lines, monthly), {
        ...options(card),
        parts: true,
      })
      if (!own) throw new Error(`no simulation for ${card.id}`)
      const run = { card: own, best: bestNoFee(card, lines, monthly) }
      runs.set(monthly, run)
      return run
    }
    const own = held.find((h) => h.id === card.id) ?? null
    const year = allCreditsYear(catalog, card, today, valuations, own)
    return {
      card,
      lines,
      typical: total,
      yours,
      everywhere,
      sites: sites.filter((t) => chosen.some((l) => l.label === t.line)),
      credits: year.creditIds.length > 0 ? year : null,
      unvaluedNights: year.unvaluedNightIds,
      held: own !== null,
      rivals: noFee(card).length,
      at,
    }
  }

  function feeWorth(card: Card): FeeWorth | null {
    const y = feeYear(card)
    if (y === null) return null
    const { lines, typical: total, at, credits } = y
    const { breakEven, stopsAt } = firstLead(
      (m) => at(m).card.net > at(m).best.net,
      STEP,
    )
    const high =
      breakEven === null || breakEven <= HIGH_TIMES_TYPICAL * total
        ? null
        : highBreakEven(card, lines, breakEven, total, at)
    const leaderId =
      breakEven === null
        ? at(Math.max(STEP, Math.round(total / STEP) * STEP)).best.cards[0]
            ?.cardId
        : undefined
    const leader = catalog.cards.find((c) => c.id === leaderId) ?? null
    // The simulation counts each night at its cap; the person's own value
    // replaces that.
    const ownExtra = roundCents(
      (credits?.yearly ?? 0) -
        allCreditsYear(catalog, card, today, valuations).yearly,
    )
    const withCredits =
      credits === null
        ? { breakEven: null, stopsAt: null }
        : firstLead(
            (m) => at(m).card.netIfCreditsUsed + ownExtra > at(m).best.net,
            0,
          )
    return {
      ...y,
      breakEven,
      stopsAt,
      creditsBreakEven: withCredits.breakEven,
      creditsStopAt: withCredits.stopsAt,
      high,
      leader,
    }
  }

  const fixedYearlyPoints = (cardId: string, id: string) =>
    catalog.cards
      .find((c) => c.id === cardId)
      ?.yearly_points.find((y) => y.id === id)?.points !== undefined

  // Read halfway to the break-even, where the no-fee card still leads.
  function highBreakEven(
    feeCard: Card,
    lines: ResolvedLine[],
    breakEven: number,
    typical: number,
    at: FeeWorth['at'],
  ): HighBreakEven | null {
    const half = Math.max(STEP, Math.round(breakEven / 2 / STEP) * STEP)
    const { card, best } = at(half)
    const rival = catalog.cards.find((c) => c.id === best.cards[0]?.cardId)
    if (!rival || card.spend <= 0) return null
    const rate = (sim: Simulation, label: string) =>
      sim.lines.find((l) => l.label === label)?.returnPct ?? 0
    const rivalAhead = lines.filter(
      (l) => rate(best, l.label) > rate(card, l.label) + EPSILON,
    )
    const later = at(breakEven).best
    // Only the per-dollar part: a fixed yearly amount would make the edge
    // depend on where it's read and no longer reconcile with the break-even.
    const fixed = (sim: Simulation) =>
      sim.yearlyPoints
        .filter((y) => fixedYearlyPoints(y.cardId, y.yearlyPointsId))
        .reduce((s, y) => s + y.value, 0)
    return {
      typical,
      rival: shortCardName(rival.name),
      rivalAhead,
      rivalCapped: rivalAhead.some(
        (l) => rate(later, l.label) < rate(best, l.label) - EPSILON,
      ),
      edgeCents:
        ((card.rewards - fixed(card) - (best.rewards - fixed(best))) /
          card.spend) *
        100,
      yearly:
        fixed(card) > 0
          ? {
              text: listed(
                feeCard.yearly_points
                  .filter((y) => y.points !== undefined)
                  .map((y) =>
                    yearlyPointsText(
                      y,
                      currencyName(catalog, feeCard.currency),
                    ),
                  ),
              ),
              value: fixed(card),
            }
          : null,
    }
  }

  return { feeWorth, feeYear }
}

// The first monthly amount, from `from` up, at which `ahead` holds (to the
// nearest $10), and the amount past which it stops holding, if it does.
function firstLead(ahead: (monthly: number) => boolean, from: number) {
  let breakEven: number | null = null
  let stopsAt: number | null = null
  for (let m = from; m <= MAX_MONTHLY; m += STEP) {
    const lead = ahead(m)
    if (breakEven === null && lead) {
      let lo = m - STEP
      let hi = m
      while (m > 0 && hi - lo > 10) {
        const mid = Math.round((lo + hi) / 20) * 10
        if (mid <= lo || mid >= hi) break
        if (ahead(mid)) hi = mid
        else lo = mid
      }
      breakEven = hi
    } else if (breakEven !== null && !lead) {
      stopsAt = m - STEP
      break
    }
  }
  return { breakEven, stopsAt }
}

// Less and More beside Typical on the iPhone card page's fee section: the
// card's bonus spending at these times typical, the rest of the month as
// it is (Collin's call, 2026-12-09).
export const SPENDING_LEVELS = { less: 0.5, typical: 1, more: 2 } as const
export type SpendingLevel = keyof typeof SPENDING_LEVELS
const LEVELS = Object.keys(SPENDING_LEVELS) as SpendingLevel[]

export type FeeLevel = {
  level: SpendingLevel
  monthly: number // dollars a month in the card's bonus lines
  // Dollars a year the card earns beyond the alternative, before its
  // credits and fee: beyond the person's other cards when `wallet` is
  // given, else beyond the best no-fee card.
  extra: number
  // With `wallet`, where that comes from, from the same two years `extra`
  // is: the card's bonus lines and any other line it changes, and the spend
  // milestones and yearly points it changes. They add up to `extra`, but
  // for the cent or two rounding leaves.
  lines: FeeLine[] | null
  bonuses: FeeBonus[]
}

// What takes a line and what it returns there, in percent: an average when
// it's `split`, between cards or across a cap or a change of rate.
export type FeeRate = { rate: number; split: boolean }
export type FeeSide = FeeRate & { cardIds: string[] } // most spend first

// One spending line of the person's year, with the card and without it.
export type FeeLine = {
  label: string
  bonus: boolean // one of the card's bonus lines
  added: number // dollars a year the card adds here
  // What the card itself returns here: the line with it when it takes the
  // most of it, else on its own.
  own: FeeRate
  winner: FeeSide | null // with the card in the wallet
  rival: FeeSide | null // without it
  // Where the card takes only some of the line (another card's higher rate
  // has the rest): that spending, the card's rate on it, and what took that
  // spending without the card.
  part: { spend: number; own: FeeRate; rival: FeeSide | null } | null
}

// A spend milestone a year's spending reaches, or the points a card gives
// every year (`milestone` null), and what the card changes there.
export type FeeBonus = {
  cardId: string
  milestone: Pick<Milestone, 'spend' | 'period'> | null
  added: number
}

const lineRate = (l: LineResult): FeeRate => ({
  rate: l.returnPct,
  split: (l.parts?.length ?? l.cards.length) > 1,
})

const partsRate = (parts: LinePart[]): FeeRate => {
  const spend = parts.reduce((s, p) => s + p.spend, 0)
  return {
    rate: parts.reduce((s, p) => s + p.spend * p.returnPct, 0) / spend,
    split: parts.length > 1,
  }
}

const partKey = (p: LinePart) =>
  `${p.cardId}|${String(Math.round(p.returnPct * 1e4))}`

function partTaken(
  cardId: string,
  on: LineResult,
  off: LineResult | undefined,
): FeeLine['part'] {
  const parts = on.parts ?? []
  const mine = parts.filter((p) => p.cardId === cardId)
  const spend = mine.reduce((s, p) => s + p.spend, 0)
  if (mine.length === 0 || spend >= on.spend - HALF_CENT) return null
  const kept = new Map(
    parts.filter((p) => p.cardId !== cardId).map((p) => [partKey(p), p.spend]),
  )
  const moved = (off?.parts ?? [])
    .map((p) => ({ ...p, spend: p.spend - (kept.get(partKey(p)) ?? 0) }))
    .filter((p) => p.spend >= HALF_CENT)
    .sort((a, b) => b.spend - a.spend)
  return {
    spend: roundCents(spend),
    own: partsRate(mine),
    rival:
      moved.length === 0
        ? null
        : {
            ...partsRate(moved),
            cardIds: [...new Set(moved.map((p) => p.cardId))],
          },
  }
}

const lineSide = (l: LineResult | undefined): FeeSide | null =>
  l === undefined || l.cards.length === 0
    ? null
    : {
        ...lineRate(l),
        cardIds: l.cards.filter(
          (id) => l.parts?.some((p) => p.cardId === id) ?? true,
        ),
      }

// What each spend milestone and each card's yearly points come to with the
// card, less without it.
function bonusesAdded(
  catalog: Catalog,
  withCard: Simulation,
  without: Simulation | null,
): FeeBonus[] {
  const byKey = new Map<string, FeeBonus>()
  const add = (key: string, bonus: Omit<FeeBonus, 'added'>, value: number) =>
    byKey.set(key, { ...bonus, added: (byKey.get(key)?.added ?? 0) + value })
  for (const [s, sign] of [
    [withCard, 1],
    [without, -1],
  ] as const) {
    for (const m of s?.milestones ?? []) {
      const milestone = catalog.cards
        .find((c) => c.id === m.cardId)
        ?.milestones.find((x) => x.id === m.milestoneId)
      if (!milestone)
        throw new Error(`${m.cardId} has no milestone ${m.milestoneId}`)
      add(
        `m|${m.cardId}|${m.milestoneId}`,
        {
          cardId: m.cardId,
          milestone: { spend: milestone.spend, period: milestone.period },
        },
        sign * m.value,
      )
    }
    for (const y of s?.yearlyPoints ?? [])
      add(
        `y|${y.cardId}`,
        { cardId: y.cardId, milestone: null },
        sign * y.value,
      )
  }
  return [...byKey.values()]
    .map((b) => ({ ...b, added: roundCents(b.added) }))
    .filter((b) => Math.abs(b.added) >= HALF_CENT)
}

// The card at each spending level. With `wallet` (one that holds the card
// and others), what it adds to that wallet on `base` (the typical month when
// not given; the spending `w` was worked out on) with its bonus lines
// scaled, from the renewal year when that's near, as Keep or replace
// counted it.
export function feeLevels(
  catalog: Catalog,
  w: FeeYear,
  today: string,
  wallet: Wallet | null = null,
  base: Spending | null = null,
): FeeLevel[] {
  const typical =
    wallet === null
      ? []
      : base !== null && !base.typical
        ? base.lines
        : typicalSpendLines(catalog)
  const bonus = new Set(w.lines.map((l) => l.label))
  const held = wallet?.cards.find((h) => h.id === w.card.id)
  const start = held === undefined ? today : (renewalDue(held, today) ?? today)
  return LEVELS.map((level) => {
    const factor = SPENDING_LEVELS[level]
    const monthly = w.typical * factor
    const { card, best } = w.at(monthly)
    if (wallet === null)
      return {
        level,
        monthly,
        extra: roundCents(card.net - best.net + (w.card.annual_fee ?? 0)),
        lines: null,
        bonuses: [],
      }
    const runs = renewalRuns(
      catalog,
      wallet,
      w.card,
      start,
      {
        lines: typical.map((l) =>
          w.everywhere || bonus.has(l.label)
            ? { ...l, monthly: l.monthly * factor }
            : l,
        ),
        typical: base === null || base.typical,
      },
      true,
    )
    const extra = rewardsAddedBy(runs)
    const lines = runs.withCard.lines.flatMap((on): FeeLine[] => {
      const off = runs.without?.lines.find((l) => l.label === on.label)
      const added = roundCents(on.earned - (off?.earned ?? 0))
      const isBonus = bonus.has(on.label)
      if (!isBonus && Math.abs(added) < HALF_CENT) return []
      const winner = lineSide(on)
      const alone = card.lines.find((l) => l.label === on.label)
      return [
        {
          label: on.label,
          bonus: isBonus,
          added,
          own:
            winner?.cardIds[0] === w.card.id
              ? lineRate(on)
              : alone === undefined
                ? { rate: 0, split: false }
                : lineRate(alone),
          winner,
          rival: lineSide(off),
          part: partTaken(w.card.id, on, off),
        },
      ]
    })
    return {
      level,
      monthly,
      extra,
      lines,
      bonuses: bonusesAdded(catalog, runs.withCard, runs.without),
    }
  })
}

// The sentences take `esc` and `strong` so the card page can mark them up;
// plain text by default.
export type Markup = {
  esc: (s: string) => string
  strong: (s: string) => string
}

const PLAIN: Markup = { esc: (s) => s, strong: (s) => s }

// "supermarkets" mid-sentence, but "Amazon" keeps its capital. A line spent
// at a store and named for its kind ("Streaming services" at Netflix) reads
// as the kind.
export const lineWords = (l: ResolvedLine) =>
  l.merchant.source === 'category' || l.label !== l.merchant.resolvedName
    ? midSentence(l.label)
    : l.label

// Whole percents of `lines` that add up to 100: each share rounded down,
// then the points left over to the largest remainders.
export function wholeShares(lines: ResolvedLine[]): number[] {
  const total = lines.reduce((s, l) => s + l.monthly, 0)
  if (total <= 0) return lines.map(() => 0)
  const exact = lines.map((l) => (l.monthly / total) * 100)
  const shares = exact.map(Math.floor)
  let left = 100 - shares.reduce((s, n) => s + n, 0)
  const byRemainder = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i)
  for (const { i } of byRemainder) {
    if (left <= 0) break
    shares[i] = (shares[i] ?? 0) + 1
    left -= 1
  }
  return shares
}

// "67% supermarkets and 33% restaurants"
export function feeWorthMix(w: FeeYear): string {
  const shares = wholeShares(w.lines)
  return inOrder(
    w.lines.map((l, i) => `${pct(shares[i] ?? 0)} ${lineWords(l)}`),
  )
}

export const EARNING_ONLY =
  'This counts only what the card earns, not lounge access or other benefits.'

export function feeWorthVerdict(
  w: FeeWorth,
  name: string,
  { esc, strong }: Markup = PLAIN,
  withWhy = true,
): string {
  const fee = wholeDollars(w.card.annual_fee ?? 0)
  const where = w.everywhere
    ? 'spending'
    : `spending on ${inOrder(w.lines.map(lineWords))}`
  const verdict =
    w.breakEven === null
      ? `On earning alone, the ${esc(name)} doesn't earn more than the best no-fee card${w.leader === null ? '' : `, the ${esc(shortCardName(w.leader.name))},`} after its ${esc(fee)} fee, at any amount up to ${esc(wholeDollars(MAX_MONTHLY))} a month of ${esc(where)}.`
      : `On earning alone, the ${esc(name)} earns more than the best no-fee card, after its ${esc(fee)} fee, from about ${strong(`${esc(wholeDollars(w.breakEven))} a month`)} of ${esc(where)}${w.stopsAt === null ? '' : `, up to about ${esc(wholeDollars(w.stopsAt))} a month (past that, a spending cap ends its lead)`}.`
  const why = withWhy ? highText(w) : ''
  const sites = feeWorthSites(w)
  return [verdict, esc(sites), esc(why)].filter((s) => s !== '').join(' ')
}

// "Counts flights and hotels booked through Capital One Travel, where its
// rate is higher.": the lines it earns its rate on only through its site.
export function feeWorthSites(w: FeeYear): string {
  return sitesCountedText(
    w.sites.map((t) => ({ what: t.what, site: t.site, prepaid: t.prepaid })),
  )
}

// "That's far more than typical spending on these (about $385 a month),
// because the Ink Business Cash, a no-fee card, earns more on cell phone
// service, and TV and internet service until its spending cap runs out."
export function highText(w: FeeWorth): string {
  const h = w.high
  if (h === null) return ''
  const these = w.everywhere ? 'this spending' : 'these'
  const typical = `That's far more than ${w.yours ? 'your' : 'typical'} spending on ${these} (about ${wholeDollars(h.typical)} a month)`
  if (h.rivalAhead.length > 0) {
    const ahead = `the ${h.rival}, a no-fee card, earns more on ${inOrder(h.rivalAhead.map(lineWords))}`
    return h.rivalCapped
      ? `${typical}, because ${ahead} until its spending cap runs out.`
      : `${typical}, because ${ahead}, so this card's lead on the rest has to make up its fee.`
  }
  const edge = Math.round(h.edgeCents * 10) / 10
  const fee = w.card.annual_fee ?? 0
  const toFee =
    h.yearly !== null && h.yearly.value < fee
      ? `about ${wholeDollars(fee - h.yearly.value)} a year, its ${wholeDollars(fee)} fee less its ${h.yearly.text}`
      : `its ${wholeDollars(fee)} fee`
  return edge <= 0
    ? ''
    : `${typical}. It earns only about ${num(edge)}¢ more per dollar than the ${h.rival}, a no-fee card, and that extra has to add up to ${toFee}.`
}

// "If you transfer Chase Ultimate Rewards to airlines and hotels and count
// them at 1.7¢ each": `points` as it should appear, escaped if need be.
export const transferIfText = (points: string, cents: number) =>
  `If you transfer ${points} to airlines and hotels and count them at ${num(cents)}¢ each`

// A free night with no point cap, which the math leaves out.
function unvaluedText(w: FeeWorth): string {
  if (w.unvaluedNights.length === 0) return ''
  return w.held
    ? `Its ${FREE_NIGHT_NAME} isn't counted until you say what it's worth to you.`
    : `Its ${FREE_NIGHT_NAME} isn't counted: with no point cap, what it's worth depends on the hotel.`
}

// With every credit and free night used; empty for a card without them.
export function feeWorthCredits(
  catalog: Catalog,
  w: FeeWorth,
  markup: Markup = PLAIN,
): string {
  return [creditsSentences(catalog, w, markup), markup.esc(unvaluedText(w))]
    .filter((s) => s !== '')
    .join(' ')
}

// The no-fee card that overtakes the fee card once its credits stop being
// enough: the best one just past that amount. Null when it never does.
function overtaker(catalog: Catalog, w: FeeWorth): Card | null {
  if (w.credits === null || w.creditsStopAt === null) return null
  const id = w.at(w.creditsStopAt + STEP).best.cards[0]?.cardId
  return catalog.cards.find((c) => c.id === id) ?? null
}

function creditsSentences(
  catalog: Catalog,
  w: FeeWorth,
  { esc, strong }: Markup,
): string {
  if (w.credits === null) return ''
  const fee = wholeDollars(w.card.annual_fee ?? 0)
  // Why the credits' lead ends: a cap on the card's rate, or a rate below
  // the no-fee card's, so each dollar more narrows it.
  const why =
    w.stopsAt !== null
      ? ", since a spending cap ends this card's lead"
      : ', since each extra dollar earns less on this card than on that one'
  const rival = overtaker(catalog, w)
  const rivalName =
    rival === null ? 'the best no-fee card' : `the ${shortCardName(rival.name)}`
  const pastThat =
    w.creditsStopAt === null
      ? ''
      : `; past about ${esc(wholeDollars(w.creditsStopAt))} a month, ${esc(rivalName)} earns more${why}`
  // "all its statement credits", "its statement credit", "its free night",
  // "all its statement credits and free night", "its statement credit and
  // free night"
  const credits = w.credits.names.length - w.credits.nightIds.length
  const perks = `${w.credits.names.length > 1 && credits !== 1 ? 'all ' : ''}its ${perksNoun(w.credits, true, true)}`
  // The yearly points count too, so they're named beside the credits.
  const yearly = yearlyPointsCounted(catalog, w.card)
  const worthMore =
    yearly !== null
      ? `${w.credits.names.length === 1 ? 'it' : 'they'} and ${yearly} are worth`
      : w.credits.names.length === 1
        ? "it's worth"
        : "they're worth"
  // "$100 a year at Chase Travel" for one credit, else the list.
  const lone =
    w.credits.names.length === 1 && w.credits.nightIds.length === 0
      ? w.card.credits.find((c) => c.id === w.credits?.creditIds[0])
      : undefined
  const year =
    lone === undefined
      ? creditsYearText(w.credits)
      : `${wholeDollars(w.credits.yearly)} a year ${creditWhere(catalog, lone)}`
  const sentence =
    w.creditsBreakEven === null
      ? `Even if you'd use ${esc(perks)} (${esc(year)}), it doesn't come out ahead within ${esc(wholeDollars(MAX_MONTHLY))} a month.`
      : w.creditsBreakEven === 0 && w.creditsStopAt === 0
        ? `If you'd use ${esc(perks)} (${esc(year)}), ${worthMore} more than its ${esc(fee)} fee, but from about ${esc(wholeDollars(STEP))} a month of spending ${esc(rivalName)} earns more${why}.`
        : w.creditsBreakEven === 0
          ? `If you'd use ${esc(perks)} (${esc(year)}), ${worthMore} more than its ${esc(fee)} fee, so it comes out ahead ${w.creditsStopAt === null ? 'at any amount' : `up to about ${esc(wholeDollars(w.creditsStopAt))} a month; past that, ${esc(rivalName)} earns more${why}`}.`
          : `If you'd use ${esc(perks)} (${esc(year)}), the fee pays off from about ${strong(`${esc(wholeDollars(w.creditsBreakEven))} a month`)}${pastThat}.`
  const onlyIf = creditsOnlyIf(w.credits, true)
  return onlyIf === '' ? sentence : `${sentence} ${esc(onlyIf)}`
}

// "Assumes typical U.S. spending (the typical mix of its bonus categories:
// …)": whose spending the assumes sentence starts with.
export const feeWorthAssumesSpending = (w: FeeWorth, mix: string) =>
  w.yours
    ? `Assumes your spending (${w.everywhere ? `none of your categories earns it a bonus, so your whole mix: ${mix}` : `your mix of its bonus categories: ${mix}`})`
    : `Assumes typical U.S. spending (${w.everywhere ? `no typical category earns it a bonus, so earnrate's whole typical mix: ${mix}` : `the typical mix of its bonus categories: ${mix}`})`

export type FeeWorthAnswer = {
  annualFee: number
  mix: { label: string; share: number }[] // share in percent
  everywhere: boolean
  breakEven: number | null
  stopsAt: number | null
  creditsYearly: number | null
  creditsBreakEven: number | null
  creditsStopAt: number | null
  centsPerUnit: number
  savedValue: boolean // the wallet's point value, not earnrate's default
  rivals: number
  // At transfer value, for points that transfer and have no saved value.
  transfer: { cents: number; breakEven: number | null } | null
  text: string
  headline?: string // feeVerdict's
}

// The card page's verdict as plain text, with what it assumes, for answers:
// `sentence` is feeVerdict's.
export function feeWorthAnswer(
  catalog: Catalog,
  w: FeeWorth,
  valuations: Wallet['valuations'],
  sentence: string,
  transfer: { worth: FeeWorth | null; cents: number } | null = null,
  headline: string | null = null,
): FeeWorthAnswer {
  const { card } = w
  const { centsPerUnit } = currencyValuation(
    catalog,
    { valuations },
    card.currency,
  )
  const savedValue =
    card.currency !== 'cash' && valuations[card.currency] !== undefined
  const value =
    card.currency === 'cash'
      ? 'cash back at face value'
      : `${currencyName(catalog, card.currency)} at ${num(centsPerUnit)}¢ each (${savedValue ? 'the saved point value' : "earnrate's default"})`
  // The person's own value for the overtaking card's points, which can be
  // what puts it ahead.
  const rival = overtaker(catalog, w) ?? w.leader
  const rivalValue =
    rival === null ||
    rival.currency === 'cash' ||
    rival.currency === card.currency ||
    valuations[rival.currency] === undefined
      ? ''
      : `; ${currencyName(catalog, rival.currency)} at your ${num(currencyValuation(catalog, { valuations }, rival.currency).centsPerUnit)}¢ each`
  const mix = feeWorthMix(w)
  const membership =
    w.at(STEP).card.membershipFees > 0
      ? ', the membership it needs counted like a fee'
      : ''
  const yearly = yearlyPointsCounted(catalog, card)
  const assumes = `${feeWorthAssumesSpending(w, mix)}, the same every month for a year; ${value}${rivalValue}; the regular annual fee${membership}${yearly === null ? '' : `; ${yearly}`}; no welcome bonus or first-year rates. Compared with the best of ${String(w.rivals)} no-fee ${card.business ? 'business' : 'personal'} cards that need no membership.`
  return {
    annualFee: card.annual_fee ?? 0,
    mix: w.lines.map((l, i) => ({
      label: l.label,
      share: wholeShares(w.lines)[i] ?? 0,
    })),
    everywhere: w.everywhere,
    breakEven: w.breakEven,
    stopsAt: w.stopsAt,
    creditsYearly: w.credits?.yearly ?? null,
    creditsBreakEven: w.creditsBreakEven,
    creditsStopAt: w.creditsStopAt,
    centsPerUnit,
    savedValue,
    rivals: w.rivals,
    transfer:
      transfer === null
        ? null
        : {
            cents: transfer.cents,
            breakEven: transfer.worth?.breakEven ?? null,
          },
    text: [sentence, EARNING_ONLY, assumes].join(' '),
    ...(headline === null ? {} : { headline }),
  }
}
