import { bonusEligibility, type BonusEligibility } from './repeat-bonus.ts'
import type { Card, Cap, Credit, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { CheckedBy } from '../schema/checks.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { endedText } from './account-terms.ts'
import { bonusStatus, type BonusStatus } from './bonus.ts'
import { cardChecked } from './checked.ts'
import {
  activationGroup,
  capUsed,
  isActivated,
  pickedCategories,
} from './evaluate.ts'
import { introUntil, introWindows, openedOn } from './intro.ts'
import {
  effectiveMemberships,
  membershipName,
  pickRate,
  withYour,
} from './memberships.ts'
import { milestoneSummaries, type MilestoneSummary } from './milestones.ts'
import {
  creditStates,
  nightStates,
  tracksUse,
  usedCreditsYear,
} from './credits.ts'
import {
  creditWhere,
  namedOnly,
  optionName,
  ruleParts,
  mergeSiteRules,
  rulePreposition,
} from './rule-text.ts'
import { choicePeriod, daysBetween, inEffect, periodEnd } from './periods.ts'
import { STALE_AFTER_DAYS } from './recommend.ts'
import { openStill } from './named-companies.ts'
import { rotationGap } from './rotation.ts'
import { activationName, activationRules } from './setup.ts'
import { countsFromActivationText, notBackdatedRate } from './dated-actions.ts'
import {
  categoryPhrase,
  backText,
  CAP_PERIODS,
  capitalize,
  creditBack,
  creditTermsAfter,
  creditsCountedText,
  creditLeft,
  subscriptionCreditStatus,
  setUpFirst,
  markSetUp,
  listedSetupText,
  type CreditSetup,
  ENROLLED,
  currencyLabel,
  CREDIT_SKIPPED,
  LISTED_CREDIT_USED,
  earnText,
  freeNightText,
  NIGHT_NOT_VALUED,
  nightWorthText,
  listed,
  PAYMENT_PHRASES,
  periodPhrase,
  nearDate,
  shortCardName,
  shortDate,
  activateWhen,
  wholeDollars,
  words,
  NETWORK_SHORT,
} from './text.ts'
import { cardValuation, currencyValuation } from './valuation.ts'
import { lateWaiting, picksWaiting, walletOn } from './wallet-on.ts'

export type CapSummary = {
  key: string // what cap_usage and record_purchase call it
  label: string // what it covers, in words
  rules: string[] // the rules that spend against it
  amount: number
  period: Cap['period']
  currentPeriod: string | null // null for a cardmember-year cap without an anniversary
  until: string | null // the period's last day, YYYY-MM-DD
  spent: number
  remaining: number | null
  afterCap: string // what spending past it earns: "1% cash back"
}

export type CreditSummary = {
  id: string // what enrolled and credit_usage call it
  name: string // what it's for: "Lululemon"
  called: string | null // the bank's name for it: "Uber Cash"
  checkout: boolean // taken off at checkout, not a statement credit
  amount: number // dollars each period
  periodAmount: number // this period's dollars: a month can pay more
  period: Credit['period']
  enroll: boolean // the cardholder must enroll first
  setup: CreditSetup // the bank's word for it: enroll, or activate
  enrolled: boolean // enrolled, or no enrollment needed
  skipped: boolean // the cardholder doesn't use it: counted nowhere
  confirmed: boolean // said in use, so it counts against the annual fee
  currentPeriod: string | null // null for a cardmember year without an anniversary
  until: string | null // the period's last day, YYYY-MM-DD
  by?: string // when to use it by in words, where `until` can't say it
  used: number
  left: number | null
  tracked: boolean // the wallet has recorded use of it
  listed: boolean // never counted toward a purchase: used only as marked
  // It pays a subscription billed to the card: in full each period once
  // marked used, so `used` stays 0 and nothing is tracked.
  subscription: boolean
  text: string // "$75 back each quarter at Lululemon: $35 left this quarter."
}

export type FreeNightSummary = {
  id: string // what enrolled and skipped_credits call it
  name: string
  points: number | null // the most a night can cost, in the card's currency; null without a cap
  value: number | null // dollars at the wallet's point value: "up to"; null without a cap
  ownValue: number | null // dollars the user says it's worth to them, counted instead
  confirmed: boolean // said in use: counts against the annual fee
  skipped: boolean // the user doesn't use it: not counted anywhere
  text: string
}

export type CardSummary = {
  cardId: string
  cardName: string
  checkoutLabel: string | null
  issuer: string
  issuerName: string
  network: Card['network']
  onlyAt: string[] | null // merchant ids, for a store card
  bonus: BonusStatus | null
  currency: string // after pooling
  currencyName: string
  centsPerUnit: number
  // The day to show: the last check's, or the review with no check on file.
  lastVerified: string
  // With the source check's dates (Catalog.checks): the day to show and how
  // it was checked (cardChecked).
  checked?: string
  checkedBy?: CheckedBy | 'review'
  verifiedBy: string
  dataIsStale: boolean
  rotationGap: string | null // a rotating card's current period, when its categories aren't in the data
  caps: CapSummary[]
  milestones: MilestoneSummary[] // spend milestones and progress toward them
  credits: CreditSummary[] // merchant statement credits and what's left
  // Credits that ended with the terms the account opened on, in words.
  endedCredits?: string
  freeNights: FreeNightSummary[] // one a year each, after the anniversary
  // The credits and free nights the cardholder uses, a year: what counts
  // against the annual fee, and that in words.
  usedCredits: number
  usedCreditsText: string | null
  chosen: {
    period: string
    periodName: string // "November 2026"
    automatic: boolean // the bank applies it; the picks are the expected ones
    current: boolean
    until: string | null // the period's last day, YYYY-MM-DD
    picks: Record<string, string[]>
    pickNames: Record<string, string[]> // the same picks, in words
  } | null
  // Picks saved ahead that don't count yet: for the next period, or for this
  // one when they were made after the bank's last day.
  nextChosen?: {
    period: string
    now: boolean // for the period today is in
    picks: Record<string, string[]>
    pickNames: Record<string, string[]> // the same picks, in words
    from: Record<string, string> // choice id → the first day its picks count
    text: string // "Next quarter, from Apr 1: 5% on gyms and fitness"
  }
  rates: string[] // the card's best rates right now, in words
  activated: string[]
  toActivate: string[] // bonuses current or starting soon, not yet activated, in words
  toActivateIds: string[] // their rule ids
  // The same that are activated: "Q4 2026 (grocery stores, restaurants and
  // American Red Cross)".
  activatedNow: string[]
  anniversary: string | null
  opened: string | null // YYYY-MM-DD
  // For a card with intro rates: in effect today (through `until`), over, or
  // unknown without an opening date.
  intro: {
    state: 'active' | 'ended' | 'no-date'
    until: string | null
    days: number
  } | null
}

export type WalletSummary = {
  memberships: string[]
  membershipNames: string[]
  // Issuers left out of next-card answers, by id and name.
  skippedIssuers: { id: string; name: string }[]
  // Point values the wallet sets: a number, or a way of redeeming (like
  // SoFi points into a SoFi account), which `redemption` names.
  pointValues: {
    currency: string
    name: string
    centsPerUnit: number
    redemption: string | null
  }[]
  started: string | null // ISO time, for a hosted wallet
  cards: CardSummary[]
  // Cards the person used to have, with what the issuer's repeat-bonus rule
  // says now. Months are YYYY-MM.
  pastCards: PastCardSummary[]
}

export type PastCardSummary = {
  cardId: string
  cardName: string
  issuerName: string
  opened: string | null
  closed: string | null
  bonusReceived: string | null // a month, or 'none'
  bonusMet: string | null
  bonusAgain: BonusEligibility | null
}

const issuerNamed = (catalog: Catalog, id: string) =>
  catalog.issuers.find((i) => i.id === id)?.name ?? id

const matchKeys = (rule: Rule) =>
  rule.match.choice !== undefined
    ? []
    : [
        ...(rule.match.categories ?? []).map((c) => `category:${c}`),
        ...(rule.match.merchants ?? []).map((m) => `merchant:${m}`),
      ]

// "first $1,500 a quarter, combined": how much of a rate's spending earns it.
function capLimit(card: Card, shown: Rule[], rule: Rule): string {
  if (rule.cap === undefined) return ''
  const cap =
    typeof rule.cap === 'string'
      ? card.caps.find((c) => c.id === rule.cap)
      : rule.cap
  if (!cap) return ''
  const shared =
    typeof rule.cap === 'string' &&
    shown.filter((r) => r.cap === rule.cap).length > 1
  return `first ${wholeDollars(cap.amount)} ${CAP_PERIODS[cap.period]}${shared ? ', combined' : ''}`
}

// Best first. Leaves out rates behind a membership the wallet lacks and a
// lower tier an uncapped, always-on higher rate fully covers (Prime Visa's 3%
// without Prime, once Prime is held); a rate a membership the wallet has
// gives names it. Rules at the same rate share a line. With `cents`, a point
// rate also says what it's worth: "(3% back)".
export function headlineRates(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  held: WalletCard,
  currency: string,
  today: string,
  cents: number | null = null,
): string[] {
  const back = (rate: number) =>
    cents === null || currency === 'cash' ? [] : [backText(rate, cents)]
  const withBack = (line: string, rate: number, after: string[]) => {
    const notes = [...back(rate), ...after.filter((a) => a !== '')]
    return notes.length === 0 ? line : `${line} (${notes.join(', ')})`
  }
  const has = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  const shown = card.rules
    .filter(
      (r) =>
        inEffect(r, today) &&
        r.rate > card.base_rate &&
        !openStill(card, r, today) &&
        (r.requires?.membership === undefined ||
          has.includes(r.requires.membership)),
    )
    .sort((a, b) => b.rate - a.rate)
  const lines = new Map<string, Rule[]>()
  for (const r of shown) {
    const keys = matchKeys(r)
    const higher = shown
      .filter(
        (h) =>
          h.rate > r.rate &&
          h.cap === undefined &&
          (!h.requires?.activation || isActivated(card, held, h.id)),
      )
      .flatMap(matchKeys)
    if (keys.length > 0 && keys.every((k) => higher.includes(k))) continue
    // A membership tier's higher rate on the same purchases replaces the
    // card's own (BofA Rewards tiers), cap or not.
    const replaced = shown.some(
      (h) =>
        h !== r &&
        h.rate > r.rate &&
        h.requires?.membership !== undefined &&
        r.requires?.membership === undefined &&
        JSON.stringify(h.match) === JSON.stringify(r.match) &&
        JSON.stringify(h.exclude) === JSON.stringify(r.exclude),
    )
    if (replaced) continue
    const pending = r.requires?.activation && !isActivated(card, held, r.id)
    const activation = !pending
      ? ''
      : r.activate_by !== undefined && r.activate_by < today
        ? `only if you activated by ${shortDate(r.activate_by)}`
        : 'once activated'
    const payment = r.requires?.payment
    const key = [
      String(r.rate),
      capLimit(card, shown, r),
      activation,
      payment === undefined ? '' : ` ${PAYMENT_PHRASES[payment]}`,
      r.requires?.membership ?? '',
    ].join('|')
    lines.set(key, [...(lines.get(key) ?? []), r])
  }
  const rated: RateLine[] = [...lines].map(([key, rules]) => {
    const [rate = '', limit = '', activate = '', paid = '', member = ''] =
      key.split('|')
    return {
      rate: Number(rate),
      rules,
      line: withBack(
        `${earnText(catalog, Number(rate), currency)} ${wherePhrase(catalog, card, rules)}${paid}${member === '' ? '' : ` ${withYour(catalog, member)}`}`,
        Number(rate),
        [limit, activate],
      ),
    }
  })
  // A card that earns nothing on the rest (a store card away from its
  // stores) says nothing about it: never "0x on everything else".
  const own: RateLine[] = [
    ...rated,
    ...(card.base_rate <= 0 ||
    shown.some(
      (r) =>
        r.match.any &&
        r.geography !== 'foreign_only' &&
        r.requires?.payment === undefined &&
        r.min_amount === undefined &&
        r.rate > card.base_rate,
    )
      ? []
      : [
          {
            rate: card.base_rate,
            rules: [],
            line: withBack(
              `${earnText(catalog, card.base_rate, currency)} on everything${rated.length > 0 ? ' else' : ''}`,
              card.base_rate,
              [],
            ),
          },
        ]),
  ]
  return pairMemberRates(
    own,
    unlockedBy(catalog, card, has, currency, today, back),
  ).map((r) => r.line)
}

type RateLine = { rate: number; rules: Rule[]; line: string }

// A category choice as its rate: "3%", or the rate a membership the person
// has pays on it in place of the card's own, "3.75% with your BofA Rewards
// Preferred Plus". `has` is effectiveMemberships'.
export function choiceLabel(
  catalog: Catalog,
  card: Card,
  choiceId: string,
  has: readonly string[],
  today: string,
): string {
  const { rate, withYour: member } = pickRate(
    catalog,
    card,
    choiceId,
    has,
    today,
  )
  return member === null ? rate : `${rate} ${member}`
}

const sameMatch = (a: Rule, b: Rule) =>
  JSON.stringify(a.match) === JSON.stringify(b.match) &&
  JSON.stringify(a.exclude) === JSON.stringify(b.exclude) &&
  a.geography === b.geography

// A rate line, as headlineRates and the static card pages list them: the
// rules it says, none for the card's rate on everything (else).
type Paired = { rate: number; rules: Rule[] }

// The card's own line a membership's line improves: the one covering the
// same purchases, everything else for a rate on everything, else the one
// whose stores and categories it shares most. -1 when none.
function improves(own: Paired[], unlocked: Paired): number {
  const same = own.findIndex((o) =>
    o.rules.some((r) => unlocked.rules.some((u) => sameMatch(r, u))),
  )
  if (same !== -1) return same
  if (
    unlocked.rules.some(
      (u) => u.match.any === true && u.geography !== 'foreign_only',
    )
  ) {
    const base = own.findIndex((o) => o.rules.length === 0)
    if (base !== -1) return base
  }
  const keys = new Set(unlocked.rules.flatMap(matchKeys))
  let best = -1
  let most = 0
  own.forEach((o, i) => {
    const shared = new Set(
      o.rules.flatMap(matchKeys).filter((k) => keys.has(k)),
    ).size
    if (shared > most) [best, most] = [i, shared]
  })
  return best
}

// Each membership line sits right above the card's own line it improves,
// higher rates first; one that improves none goes where its rate puts it.
// The card's own lines keep their order.
export function pairMemberRates<T extends Paired>(
  own: T[],
  unlocked: T[],
): T[] {
  const above = own.map((): T[] => [])
  const alone: T[] = []
  for (const u of unlocked) {
    const i = improves(own, u)
    if (i === -1) alone.push(u)
    else above[i]?.push(u)
  }
  for (const u of alone) {
    const i = own.findIndex((o) => o.rate < u.rate)
    if (i === -1) above.push([u])
    else above[i]?.push(u)
  }
  return own
    .flatMap((o, i) => [...(above[i] ?? []).sort((a, b) => b.rate - a.rate), o])
    .concat(above.slice(own.length).flat())
}

// What a membership the person hasn't given would add: "2x Nordy Club
// points at Nordstrom with Nordy Club Ambassador". Of tiers (BofA's), only
// the one that pays the most.
function unlockedBy(
  catalog: Catalog,
  card: Card,
  has: string[],
  currency: string,
  today: string,
  back: (rate: number) => string[],
): RateLine[] {
  const byMembership = new Map<string, Rule[]>()
  for (const r of card.rules) {
    const m = r.requires?.membership
    if (m === undefined || has.includes(m) || !inEffect(r, today)) continue
    if (r.rate <= card.base_rate && r.match.any !== true) continue
    byMembership.set(m, [...(byMembership.get(m) ?? []), r])
  }
  const best = (rules: Rule[]) => Math.max(...rules.map((r) => r.rate))
  const groupOf = (id: string) =>
    catalog.memberships.find((m) => m.id === id)?.group
  const kept = [...byMembership].filter(([id, rules]) => {
    const group = groupOf(id)
    if (group === undefined) return true
    // A person holds one tier at a time: one already given rules the rest out.
    if (has.some((h) => groupOf(h) === group)) return false
    return ![...byMembership].some(
      ([other, others]) =>
        other !== id && groupOf(other) === group && best(others) > best(rules),
    )
  })
  return kept.flatMap(([id, rules]) => {
    const byRate = new Map<number, Rule[]>()
    for (const r of [...rules].sort((a, b) => b.rate - a.rate))
      byRate.set(r.rate, [...(byRate.get(r.rate) ?? []), r])
    return [...byRate].map(([rate, same]) => {
      const limit = [
        ...back(rate),
        ...new Set(same.map((r) => capLimit(card, rules, r))),
      ]
        .filter((l) => l !== '')
        .join('; ')
      return {
        rate,
        rules: same,
        line: `${earnText(catalog, rate, currency)} ${wherePhrase(catalog, card, same)} with ${membershipName(catalog, id)}${limit === '' ? '' : ` (${limit})`}`,
      }
    })
  })
}

export type ActivationDue = {
  what: string // the bonus categories, in words: "grocery stores and restaurants"
  parts: string[] // the same, one a category
  // With each part's own preposition: "at restaurants, and on home utilities"
  where: string
  from: string | null
  to: string | null
  activateFrom: string | null // when the bank opens activation
  activateBy: string | null
  ids: string[] // the group's rule ids, for update_card's activated
}

// Bonuses current or starting soon that the card hasn't activated, one per
// activation group (one activation covers a quarter's categories).
// "at gas stations and restaurants, and on transit": each rule's parts after
// its own preposition, the "at" ones first.
// "flights" beside "flights through Amex Travel" at one rate reads as
// "flights booked directly or through Amex Travel".
function directOrThrough(parts: string[]): string[] {
  const via = new Map<string, string>()
  for (const p of parts) {
    const m = / through (.+)$/.exec(p)
    if (m && parts.includes(p.slice(0, m.index)))
      via.set(p.slice(0, m.index), m[1] ?? '')
  }
  return parts
    .filter((p) => {
      const m = / through (.+)$/.exec(p)
      return !(m && via.has(p.slice(0, m.index)))
    })
    .map((p) => {
      const site = via.get(p)
      return site === undefined ? p : `${p} booked directly or through ${site}`
    })
}

export function wherePhrase(
  catalog: Catalog,
  card: Card,
  rules: Rule[],
): string {
  const parts = { at: [] as string[], on: [] as string[] }
  for (const r of mergeSiteRules(catalog, rules)) {
    const list = parts[rulePreposition(catalog, [r])]
    for (const part of ruleParts(catalog, r, card))
      if (!list.includes(part)) list.push(part)
  }
  const at = directOrThrough(parts.at)
  const on = directOrThrough(parts.on)
  return [
    ...(at.length > 0 ? [`at ${listed(at)}`] : []),
    ...(on.length > 0 ? [`on ${listed(on)}`] : []),
  ].join(at.length > 1 ? ', and ' : ' and ')
}

export function activationsDue(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  today: string,
): ActivationDue[] {
  const seen = new Set<string>()
  const out: ActivationDue[] = []
  for (const id of activationRules(card, today)) {
    if (seen.has(id) || isActivated(card, held, id)) continue
    const group = activationGroup(card, id)
    for (const g of group) seen.add(g)
    const rules = card.rules.filter((r) => group.includes(r.id))
    const first = rules[0]
    const parts = [
      ...new Set(rules.flatMap((r) => ruleParts(catalog, r, card))),
    ]
    out.push({
      what: listed(parts),
      parts,
      where: wherePhrase(catalog, card, rules),
      from: first?.valid_from ?? null,
      to: first?.valid_to ?? null,
      activateFrom: first?.activate_from ?? null,
      activateBy: first?.activate_by ?? null,
      ids: group,
    })
  }
  return out
}

// Activation groups current or starting soon that the card has activated,
// named by their quarter when they cover one.
function activatedNow(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  today: string,
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  // The activation window can close before the bonus stops earning.
  const current = card.rules
    .filter((r) => r.requires?.activation && inEffect(r, today))
    .map((r) => r.id)
  for (const id of [...current, ...activationRules(card, today)]) {
    if (seen.has(id) || !isActivated(card, held, id)) continue
    for (const g of activationGroup(card, id)) seen.add(g)
    out.push(activationName(catalog, card, id))
  }
  return out
}

function toActivate(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  today: string,
): string[] {
  return activationsDue(catalog, card, held, today).map((a) => {
    const fromDay = notBackdatedRate(catalog, card, a, held, today)
    const window = activateWhen(
      a.activateFrom !== null && a.activateFrom > today ? a.activateFrom : null,
      fromDay === null ? a.activateBy : null,
    )
    const deadline = window === '' ? '' : `activate${window}`
    const dates =
      a.from !== null && a.to !== null
        ? `${shortDate(a.from)} to ${shortDate(a.to)}`
        : ''
    const counts = fromDay === null ? '' : countsFromActivationText(fromDay)
    const when = [dates, deadline, counts].filter((x) => x !== '').join(', ')
    return `${a.what}${when === '' ? '' : ` (${when})`}`
  })
}

// Picks that carry over have no end date.
function picksPeriodName(card: Card, key: string): string {
  const period = choicePeriod(card)
  return period === null || period === 'cardmember_year'
    ? key
    : periodPhrase(period, key).replace(/^for /, '')
}

function picksUntil(card: Card, key: string): string | null {
  if (card.choices.every((c) => c.period === 'until_changed')) return null
  const period = choicePeriod(card)
  return period === null ? null : periodEnd(period, key, null)
}

function nextChosen(
  catalog: Catalog,
  card: Card,
  saved: WalletCard | undefined,
  has: readonly string[],
  today: string,
): Pick<CardSummary, 'nextChosen'> {
  const waiting = saved ? picksWaiting(card, saved, today) : null
  const choices = Object.entries(waiting?.picks ?? {})
  if (waiting === null || choices.length === 0) return {}
  const named = choices.map(([id, options]) => ({
    from: waiting.from[id] ?? '',
    label: choiceLabel(catalog, card, id, has, today),
    names: options.map((o) => optionName(catalog, card, id, o)),
  }))
  const days = [...new Set(named.map((n) => n.from))].sort()
  const starts = days.map(
    (day) =>
      `from ${nearDate(day, today)}: ${named
        .filter((n) => n.from === day)
        .map((n) => `${n.label} on ${n.names.join(', ')}`)
        .join('; ')}`,
  )
  const period = choicePeriod(card)?.replace('_', ' ') ?? 'period'
  return {
    nextChosen: {
      period: waiting.period,
      now: waiting.now,
      picks: waiting.picks,
      pickNames: Object.fromEntries(named.map((n) => [n.label, n.names])),
      from: waiting.from,
      text: waiting.now
        ? capitalize(starts.join('; '))
        : `Next ${period}, ${starts.join('; ')}`,
    },
  }
}

// The same for one card just saved: "Next quarter, from Apr 1: ...". With
// `picks`, only when one of those choices was made late and still waits.
export function nextPicksText(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  today: string,
  picks?: Record<string, string[]>,
): string | undefined {
  const card = catalog.cards.find((c) => c.id === cardId)
  const has = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  const held = wallet.cards.find((c) => c.id === cardId)
  if (!card || !held) return undefined
  const late = picks && lateWaiting(card, held, today)?.picks
  if (picks && !Object.keys(picks).some((id) => late?.[id])) return undefined
  return nextChosen(catalog, card, held, has, today).nextChosen?.text
}

// What a cap covers, in words: "supermarkets", "the rotating bonus
// categories". `key` is a shared cap's id or a rule with its own cap.
export function capLabel(catalog: Catalog, card: Card, key: string): string {
  const shared = card.caps.find((c) => c.id === key)
  if (shared?.rotating) return 'the rotating bonus categories'
  const covered = card.rules.filter((r) =>
    shared ? r.cap === key : r.id === key,
  )
  return (
    listed(
      directOrThrough([
        ...new Set(
          covered.flatMap((r) =>
            namedOnly(r) && r.match.choice === undefined
              ? (r.match.categories ?? []).map((c) =>
                  categoryPhrase(catalog, c),
                )
              : ruleParts(catalog, r, card),
          ),
        ),
      ]),
    ) || words(key)
  )
}

function capSummaries(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  currency: string,
  today: string,
): CapSummary[] {
  const caps = new Map<string, { cap: Cap; rules: string[] }>()
  for (const shared of card.caps)
    caps.set(shared.id, { cap: shared, rules: [] })
  for (const rule of card.rules) {
    if (rule.cap === undefined) continue
    if (typeof rule.cap === 'string') {
      caps.get(rule.cap)?.rules.push(rule.id)
    } else {
      caps.set(rule.id, { cap: rule.cap, rules: [rule.id] })
    }
  }
  return [...caps].map(([key, { cap, rules }]) => {
    const { period: currentPeriod, spent } = capUsed(cap, key, held, today)
    return {
      key,
      label: capLabel(catalog, card, key),
      rules,
      amount: cap.amount,
      period: cap.period,
      currentPeriod,
      until:
        currentPeriod === null
          ? null
          : periodEnd(cap.period, currentPeriod, held.anniversary ?? null),
      spent,
      remaining:
        currentPeriod === null ? null : Math.max(0, cap.amount - spent),
      afterCap: earnText(catalog, cap.then_rate, currency),
    }
  })
}

// "into a SoFi account", for a wallet that values points by a redemption.
function redemptionOf(
  catalog: Catalog,
  currency: string,
  v: Wallet['valuations'][string] | undefined,
): string | null {
  if (typeof v !== 'object' || v.redemption === undefined) return null
  const names = catalog.currencies.find(
    (c) => c.id === currency,
  )?.redemption_names
  return names?.[v.redemption] ?? `as ${words(v.redemption)}`
}

export function walletSummary(
  catalog: Catalog,
  saved: Wallet,
  today: string,
): WalletSummary {
  const wallet = walletOn(catalog, saved, today)
  const cards: CardSummary[] = []
  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (!card) continue
    const valuation = cardValuation(catalog, wallet, card)
    const checked = cardChecked(card, catalog)
    const ended = endedText(catalog, card, held, today)
    cards.push({
      cardId: card.id,
      cardName: card.name,
      checkoutLabel: held.checkout_label ?? null,
      issuer: card.issuer,
      issuerName: issuerNamed(catalog, card.issuer),
      network: card.network,
      onlyAt: card.only_at ?? null,
      bonus: bonusStatus(catalog, wallet, held, today),
      currency: valuation.currency,
      currencyName:
        valuation.currency === 'cash'
          ? 'cash back'
          : currencyLabel(catalog, valuation.currency),
      centsPerUnit: valuation.centsPerUnit,
      lastVerified: checked.day,
      ...(catalog.checks === undefined
        ? {}
        : { checked: checked.day, checkedBy: checked.by }),
      verifiedBy: card.verified_by,
      dataIsStale: daysBetween(checked.day, today) > STALE_AFTER_DAYS,
      rotationGap: rotationGap(card, today),
      caps: capSummaries(catalog, card, held, valuation.currency, today),
      milestones: milestoneSummaries(card, held, today),
      credits: creditSummaries(catalog, card, held, today),
      ...(ended === null ? {} : { endedCredits: ended }),
      freeNights: nightSummaries(catalog, wallet, card, held),
      ...usedCredits(catalog, wallet, card, held, today),
      chosen: held.chosen
        ? {
            period: held.chosen.period,
            periodName: picksPeriodName(card, held.chosen.period),
            automatic: card.choices.every((c) => c.automatic === true),
            current: pickedCategories(card, held, today).staleChoice === null,
            // Picks that carry over have no end date.
            until: picksUntil(card, held.chosen.period),
            picks: held.chosen.picks,
            pickNames: Object.fromEntries(
              Object.entries(held.chosen.picks).map(([choice, options]) => [
                choiceLabel(
                  catalog,
                  card,
                  choice,
                  effectiveMemberships(
                    catalog,
                    wallet.memberships,
                    wallet.cards.map((c) => c.id),
                  ),
                  today,
                ),
                options.map((o) => optionName(catalog, card, choice, o)),
              ]),
            ),
          }
        : null,
      ...nextChosen(
        catalog,
        card,
        saved.cards[wallet.cards.indexOf(held)],
        effectiveMemberships(
          catalog,
          wallet.memberships,
          wallet.cards.map((c) => c.id),
        ),
        today,
      ),
      rates: headlineRates(
        catalog,
        wallet,
        card,
        held,
        valuation.currency,
        today,
      ),
      activated: held.activated,
      toActivate: toActivate(catalog, card, held, today),
      toActivateIds: activationsDue(catalog, card, held, today).flatMap(
        (a) => a.ids,
      ),
      activatedNow: activatedNow(catalog, card, held, today),
      anniversary: held.anniversary ?? null,
      opened: openedOn(held),
      intro: introSummary(card, held, today),
    })
  }
  return {
    memberships: wallet.memberships,
    membershipNames: wallet.memberships.map((m) => membershipName(catalog, m)),
    pastCards: (wallet.past_cards ?? []).flatMap((p) => {
      const card = catalog.cards.find((c) => c.id === p.id)
      if (!card) return []
      return [
        {
          cardId: p.id,
          cardName: card.name,
          issuerName: issuerNamed(catalog, card.issuer),
          opened: p.opened ?? null,
          closed: p.closed ?? null,
          bonusReceived:
            p.bonus_received === undefined
              ? null
              : p.bonus_received === false
                ? 'none'
                : p.bonus_received,
          bonusMet: p.bonus_met ?? null,
          bonusAgain: wallet.cards.some((c) => c.id === p.id)
            ? null
            : bonusEligibility(catalog, wallet, p.id, today),
        },
      ]
    }),
    skippedIssuers: (wallet.skipped_issuers ?? []).map((id) => ({
      id,
      name: issuerNamed(catalog, id),
    })),
    pointValues: pointValues(catalog, wallet),
    started: null,
    cards,
  }
}

function usedCredits(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  held: WalletCard,
  today: string,
): Pick<CardSummary, 'usedCredits' | 'usedCreditsText'> {
  const used = usedCreditsYear(catalog, card, held, today, wallet.valuations)
  return {
    usedCredits: used.yearly,
    usedCreditsText:
      used.creditIds.length === 0
        ? null
        : creditsCountedText(
            shortCardName(card.name),
            card.annual_fee ?? 0,
            used,
          ),
  }
}

function nightSummaries(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  held: WalletCard,
): FreeNightSummary[] {
  const { centsPerUnit } = currencyValuation(catalog, wallet, card.currency)
  return nightStates(catalog, wallet.valuations, card, held).map((n) => {
    const status = n.skipped
      ? CREDIT_SKIPPED
      : n.worth === null
        ? NIGHT_NOT_VALUED
        : n.confirmed
          ? 'you use it, so it counts against the annual fee'
          : 'not counted against the annual fee until you say you use it'
    const worth = nightWorthText(n, centsPerUnit)
    return {
      id: n.night.id,
      name: n.name,
      points: n.points,
      value: n.value,
      ownValue: n.own,
      confirmed: n.confirmed,
      skipped: n.skipped,
      text: `${capitalize(freeNightText(n.points, currencyLabel(catalog, card.currency)))}${worth === null ? '' : ` (${worth})`}: ${status}.`,
    }
  })
}

function creditSummaries(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  today: string,
): CreditSummary[] {
  return creditStates(catalog, card, held, today).map((s) => {
    const where = creditWhere(catalog, s.credit)
    const status = s.skipped
      ? CREDIT_SKIPPED
      : !s.enrolled
        ? s.credit.listed && s.setup?.with
          ? listedSetupText(s.setup)
          : `${setUpFirst(s.setup)}, ${markSetUp(s.setup)}`
        : !tracksUse(s.credit)
          ? subscriptionCreditStatus(s.period, s.confirmed)
          : s.left === null
            ? "give the card's anniversary to track it"
            : `${creditLeft(s.left, s.period)}${s.until === null || s.by ? '' : `, through ${shortDate(s.until)}`}${s.credit.listed ? `; ${LISTED_CREDIT_USED}` : ''}`
    return {
      id: s.credit.id,
      name: s.name,
      called: s.called ?? null,
      checkout: s.checkout === true,
      amount: s.amount,
      periodAmount: s.periodAmount,
      period: s.period,
      enroll: s.credit.enroll === true,
      setup: s.setup ?? ENROLLED,
      enrolled: s.enrolled,
      skipped: s.skipped,
      confirmed: s.confirmed,
      currentPeriod: s.key,
      until: s.until,
      ...(s.by ? { by: s.by } : {}),
      used: s.used,
      left: s.left,
      tracked:
        tracksUse(s.credit) && held.credit_usage?.[s.credit.id] !== undefined,
      listed: s.credit.listed !== undefined,
      subscription: !tracksUse(s.credit),
      text: `${creditBack(s)} ${where}${creditTermsAfter(where, s.depends ? { ...s.credit, valid_to: undefined } : s.credit)}${s.anyCard ? `, spent with any ${NETWORK_SHORT[s.anyCard] ?? s.anyCard} card` : ''}: ${status}.${s.depends ? ` ${s.depends}` : ''}`,
    }
  })
}

function introSummary(
  card: Card,
  held: WalletCard,
  today: string,
): CardSummary['intro'] {
  const [first] = card.intro_rates
  if (!first) return null
  const opened = openedOn(held)
  if (opened === null)
    return { state: 'no-date', until: null, days: first.days }
  const [active] = introWindows(card, held, today)
  if (active)
    return { state: 'active', until: active.until, days: active.intro.days }
  return { state: 'ended', until: introUntil(first, opened), days: first.days }
}

function pointValues(
  catalog: Catalog,
  wallet: Wallet,
): WalletSummary['pointValues'] {
  return Object.keys(wallet.valuations)
    .filter((id) => catalog.currencies.some((c) => c.id === id))
    .map((id) => ({
      currency: id,
      name: currencyLabel(catalog, id),
      centsPerUnit: currencyValuation(catalog, wallet, id).centsPerUnit,
      redemption: redemptionOf(catalog, id, wallet.valuations[id]),
    }))
}

// The memberships and point values a wallet holds besides its cards, in
// words: what replacing or deleting it would lose.
export function savedSettingsText(catalog: Catalog, wallet: Wallet): string[] {
  return [
    ...wallet.memberships.map((m) => membershipName(catalog, m)),
    ...pointValues(catalog, wallet).map((v) =>
      v.redemption === null
        ? `${v.name} at ${String(v.centsPerUnit)}¢`
        : `${v.name} redeemed ${v.redemption}`,
    ),
  ]
}
