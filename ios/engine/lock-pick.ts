// The Lock Screen's pick for one named U.S. store: the person's own
// answer there, cut down to the store, card and one rule or limit, or
// nothing when any of it can't be shown for sure. Node-free, like the rest
// of the iPhone engine.
import { EPSILON } from '../../src/engine/compare.ts'
import { evaluateCard, purchaseContext } from '../../src/engine/evaluate.ts'
import { periodKey } from '../../src/engine/periods.ts'
import { shortReason } from '../../src/engine/short-reason.ts'
import {
  CAP_PERIODS,
  creditCalled,
  creditLeft,
  CREDIT_THIS_PERIOD,
  earnText,
  money,
  shortDate,
} from '../../src/engine/text.ts'
import type { Recommendation } from '../../src/engine/types.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { PICK_LINE_MAX, pickBlocked } from './pick-terms.ts'

// What the arrival decided, by ids: the card it would name, and the credit
// it would lead with. Never a card's name.
export type LockCandidate = {
  merchantId: string
  cardId: string
  credit: { creditId: string; period: string } | null
  pct: number | null // what the card earns there, for a pick by rate
}

export type LockPick = {
  store: string
  cardId: string
  name: string
  line: string // "6% cash back", "Lululemon credit: $25 left this quarter"
  limit: string | null // a cap, a credit's terms, or when the rate ends
  // What the pick was checked against: a later look that differs makes it
  // stale.
  keys: {
    day: string
    merchantId: string
    cardId: string
    ruleId: string | null
    creditId: string | null
    capId: string | null
    period: string | null
    until: string | null // the credit's period or the rate's last day
  }
}

export type LockWithheld =
  | 'wallet'
  | 'abroad'
  | 'not-named'
  | 'unsure'
  | 'no-pick'
  | 'bonus'
  | 'disagrees'
  | 'unavailable'
  | 'condition'
  | 'credit'
  | 'cap'
  | 'name'
  | 'too-long'

export type LockPickResult =
  { pick: LockPick; withheld: null } | { pick: null; withheld: LockWithheld }

export const LOCK_LINE_MAX = PICK_LINE_MAX

const withheld = (why: LockWithheld): LockPickResult => ({
  pick: null,
  withheld: why,
})

export function lockPickFor(input: {
  catalog: Catalog
  wallet: Wallet
  day: string
  country: string
  candidate: LockCandidate
  rec: Recommendation // the person's own answer at the store
  shortName: (cardId: string) => string
  // The credit was already said there this period: the pick would have to
  // name another card than the answer does.
  creditSaid?: boolean
}): LockPickResult {
  const { catalog, wallet, day, country, candidate, rec } = input
  const { merchant, decision } = rec
  if (country !== 'US' || merchant.place?.abroad) return withheld('abroad')
  if (
    (merchant.source !== 'seed' && merchant.source !== 'override') ||
    merchant.merchantId === null ||
    merchant.channel === 'online'
  )
    return withheld('not-named')
  if (merchant.merchantId !== candidate.merchantId) return withheld('disagrees')
  if (!decision || rec.noneSpendable !== undefined) return withheld('no-pick')
  if (decision.confidence !== 'high') return withheld('unsure')
  if (rec.bonus) return withheld('bonus')
  const winner = rec.ranked.find((r) => r.cardId === decision.cardId)
  const card = catalog.cards.find((c) => c.id === decision.cardId)
  const held = wallet.cards.find((h) => h.id === decision.cardId)
  if (!winner || !card || !held || winner.cardId !== candidate.cardId)
    return withheld('disagrees')
  if (pickBlocked({ catalog, rec, winner, counter: true }))
    return withheld('condition')
  if (
    winner.brandOnly ||
    winner.through ||
    winner.reminder ||
    winner.milestoneBonus
  )
    return withheld('unavailable')
  const name = input.shortName(card.id)
  if (
    wallet.cards.some(
      (h) =>
        h.checkout_label !== undefined ||
        (h.id !== card.id && input.shortName(h.id) === name),
    )
  )
    return withheld('name')
  const rule = card.rules.find((r) => r.id === winner.matchedRule)
  if (winner.matchedRule !== null && !rule) return withheld('disagrees')

  const base = {
    day,
    merchantId: merchant.merchantId,
    cardId: card.id,
    ruleId: winner.matchedRule,
  }
  const fits = (pick: LockPick): LockPickResult =>
    pick.line.length > LOCK_LINE_MAX ||
    (pick.limit?.length ?? 0) > LOCK_LINE_MAX
      ? withheld('too-long')
      : { pick, withheld: null }

  const lead = rec.creditLead
  if (lead) {
    const credit = winner.credit
    const terms = card.credits.find((c) => c.id === lead.creditId)
    const period =
      terms && periodKey(terms.period, day, held.anniversary ?? null)
    if (
      input.creditSaid === true ||
      lead.cardId !== card.id ||
      !credit ||
      !terms ||
      credit.id !== lead.creditId ||
      !credit.enrolled ||
      credit.assumedUsed ||
      credit.from !== null ||
      credit.until === null ||
      !period ||
      lead.left <= 0 ||
      candidate.credit?.creditId !== lead.creditId ||
      candidate.credit.period !== period
    )
      return withheld('credit')
    const recorded = held.credit_usage?.[lead.creditId]?.period === period
    return fits({
      store: merchant.resolvedName,
      cardId: card.id,
      name,
      line: `${creditCalled(credit)}: ${
        recorded
          ? creditLeft(lead.left, credit.period)
          : `up to ${money(lead.left)} ${CREDIT_THIS_PERIOD[credit.period]}`
      }`,
      limit: terms.note ?? null,
      keys: {
        ...base,
        creditId: lead.creditId,
        capId: null,
        period,
        until: credit.until,
      },
    })
  }
  if (candidate.credit !== null) return withheld('credit')
  if (
    candidate.pct === null ||
    Math.abs(candidate.pct - winner.effectiveReturnPct) > EPSILON
  )
    return withheld('disagrees')

  const ctx = purchaseContext(catalog, wallet, merchant, merchant.category, {
    amount: null,
    date: day,
    country,
    payment: null,
  })
  const { best } = evaluateCard(card, held, ctx, day)
  if (
    (best.rule?.id ?? null) !== winner.matchedRule ||
    Math.abs(best.rate - winner.rate) > EPSILON
  )
    return withheld('disagrees')
  const cap = best.cap
  if (cap && (cap.period === null || cap.remaining <= 0)) return withheld('cap')
  const [introEnd] = best.intro.map((w) => w.until).sort()
  if (cap && introEnd) return withheld('condition')
  const [until = null] = [rule?.valid_to, introEnd]
    .filter((d) => d !== undefined)
    .sort()
  const tracked = cap !== null && held.cap_usage[cap.key]?.period === cap.period
  // The issuer, not the person, decides which category earns it.
  const automatic =
    rule?.match.choice !== undefined &&
    card.choices.find((c) => c.id === rule.match.choice)?.automatic === true
  if (automatic && Math.abs(rule.rate - winner.rate) > EPSILON)
    return withheld('disagrees')
  const limit = cap
    ? tracked
      ? `${money(cap.remaining)} more spending earns this rate ${CREDIT_THIS_PERIOD[cap.cap.period]}.`
      : `Up to ${money(cap.cap.amount)} of spending ${CAP_PERIODS[cap.cap.period]}.`
    : until
      ? `Through ${shortDate(until)}.`
      : null
  return fits({
    store: merchant.resolvedName,
    cardId: card.id,
    name,
    line: automatic
      ? shortReason(catalog, card, winner, day)
      : earnText(catalog, winner.rate, winner.currency),
    limit,
    keys: {
      ...base,
      creditId: null,
      capId: cap?.key ?? null,
      period: cap?.period ?? null,
      until,
    },
  })
}

// ---------------------------------------------------------------------------
// The session table: every pick a shopping trip could show, worked out when
// the trip starts, while the phone is unlocked and the wallet can be read.
// An arrival comes while it's locked, so the trip looks the store up here:
// by the watched place's id, or by the named store a place found later is.
// It lives in the app's memory only, for the day it was made.

export type ShoppingRow<Art> = {
  store: string
  name: string
  art: Art
  line: string
  limit: string | null
  keys: LockPick['keys']
}

export type ShoppingTable<Art> = {
  day: string // the only day its rows hold
  // Each watched place that's a named store with a pick, and which store.
  places: { id: string; merchantId: string }[]
  // The picks, one per named store, by merchant id.
  stores: Record<string, ShoppingRow<Art>>
}

const record = (v: unknown): Record<string, unknown> | null =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null

const text = (v: unknown): v is string => typeof v === 'string'
// Swift's encoder leaves a nil out, so missing reads as null.
const textOrNull = (v: unknown): v is string | null | undefined =>
  v == null || text(v)

// A row as the app passes it back for a stop: null unless every field is
// of its kind.
export function shoppingRowOf<Art>(v: unknown): ShoppingRow<Art> | null {
  const row = record(v)
  const keys = record(row?.keys)
  if (
    !row ||
    !keys ||
    !text(row.store) ||
    !text(row.name) ||
    !text(row.line) ||
    !textOrNull(row.limit) ||
    !record(row.art) ||
    !text(keys.day) ||
    !text(keys.merchantId) ||
    !text(keys.cardId) ||
    !textOrNull(keys.ruleId) ||
    !textOrNull(keys.creditId) ||
    !textOrNull(keys.capId) ||
    !textOrNull(keys.period) ||
    !textOrNull(keys.until)
  )
    return null
  return {
    store: row.store,
    name: row.name,
    art: row.art as Art,
    line: row.line,
    limit: row.limit ?? null,
    keys: {
      day: keys.day,
      merchantId: keys.merchantId,
      cardId: keys.cardId,
      ruleId: keys.ruleId ?? null,
      creditId: keys.creditId ?? null,
      capId: keys.capId ?? null,
      period: keys.period ?? null,
      until: keys.until ?? null,
    },
  }
}

// The stores automatic nudges watch by name today, from the targets the app
// saved: only those with something to say. Targets from any earlier app
// read; anything else gives none.
export function targetStores(targets: unknown, day: string): string[] {
  const periods = record(targets)?.periods
  if (!Array.isArray(periods)) return []
  const period = periods
    .map(record)
    .find(
      (p) =>
        typeof p?.from === 'string' &&
        typeof p.until === 'string' &&
        p.from <= day &&
        day <= p.until,
    )
  const stores = record(period?.stores)
  if (!stores) return []
  return Object.entries(stores)
    .filter(([, nudge]) => record(nudge) !== null)
    .map(([id]) => id)
}

export function shoppingKindsOf(targets: unknown): string[] {
  const kinds = record(targets)?.shoppingKinds
  return Array.isArray(kinds) ? kinds.filter(text) : []
}

// The credits the nudge log says were said and whose period hasn't ended,
// by the arrival's credit key.
export function saidCredits(log: unknown, day: string): Set<string> {
  const credits = record(record(log)?.credits)
  return new Set(
    Object.entries(credits ?? {})
      .filter(([, until]) => typeof until === 'string' && until >= day)
      .map(([key]) => key),
  )
}

// The table for `day`: each watched place whose name is exactly a store
// earnrate knows, and each store automatic nudges watch by name. A place
// known only by its kind, muted, or not `exact` (Apple Maps named a part of
// the store, or the app saved it before it kept that) has no row: a kind is
// a guess, and a part's rate may differ. Each store is worked out once,
// however many places are it.
export function shoppingTableFor<Art>(input: {
  day: string
  places: unknown
  stores: string[]
  named: (query: string) => string | null
  row: (merchantId: string, watched: boolean) => ShoppingRow<Art> | null
}): ShoppingTable<Art> {
  const rows = new Map<string, ShoppingRow<Art> | null>()
  const rowFor = (id: string, watched: boolean) => {
    if (!rows.has(id)) rows.set(id, input.row(id, watched))
    return rows.get(id) ?? null
  }
  const places: ShoppingTable<Art>['places'] = []
  for (const p of Array.isArray(input.places) ? input.places : []) {
    const place = record(p)
    const { id, query, kind, muted, exact } = place ?? {}
    if (
      typeof id !== 'string' ||
      typeof query !== 'string' ||
      (kind !== undefined && kind !== null) ||
      muted === true ||
      exact !== true ||
      places.some((known) => known.id === id)
    )
      continue
    const merchantId = input.named(query)
    if (merchantId !== null && rowFor(merchantId, true))
      places.push({ id, merchantId })
  }
  for (const id of input.stores) rowFor(id, false)
  const stores: Record<string, ShoppingRow<Art>> = {}
  for (const [id, row] of [...rows].sort(([a], [b]) => a.localeCompare(b)))
    if (row) stores[id] = row
  return { day: input.day, places, stores }
}
