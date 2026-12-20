// A Watch purchase, checked before anything is recorded: an exact amount
// becomes a booking for the card the person saw, a typical estimate stays
// pending until confirmed on the phone or matched to an exact purchase, and
// anything the phone can't book for sure goes to review. Node-free.
import { z } from 'zod'
import { walletProblems } from '../../src/data/integrity.ts'
import { bonusTerms, countsTowardBonus } from '../../src/engine/bonus.ts'
import { evaluateCard, purchaseContext } from '../../src/engine/evaluate.ts'
import { addDays } from '../../src/engine/periods.ts'
import type { Channel, Recommendation } from '../../src/engine/types.ts'
import { findMerchant } from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { IsoDate } from '../../src/schema/common.ts'
import {
  WalletSchema,
  type Wallet,
  type WalletCard,
} from '../../src/schema/wallet.ts'
import type { PlaceKind } from '../../site/app/place-kinds.ts'
import { pickBlocked } from './pick-terms.ts'
import { watchEstimateText, watchTicket } from './watch-estimates.ts'
import type {
  WatchCompact,
  WatchEverydayRow,
  WatchHere,
  WatchPlaceRow,
  WatchStore,
} from './watch-tables.ts'

export const WATCH_PURCHASE_FORMAT = 1
const DAY_MS = 24 * 60 * 60 * 1000
// The Watch retries a purchase for this long; after it, the purchase is
// never booked without the person.
export const WATCH_RETRY_MS = 7 * DAY_MS
// The phone keeps handled purchase ids this long, so an older purchase
// could be one already recorded: it's refused.
export const WATCH_RECEIPT_MS = 30 * DAY_MS
export const WATCH_SKEW_MS = 5 * 60 * 1000

type KindFrom = 'apple' | 'picked' | 'guess'

// What a row with a pick stood for when the phone sent it, kept on the
// phone under the row's token: the card shown and how to book a purchase
// there. The Watch gets the token, never the route.
export type WatchRoute = {
  rowId: string
  cardId: string
  catalog: string // the card data version it was worked out with
  issued: number // ms
  query: string
  kind: string | null
  kindFrom: KindFrom | null
  merchantId: string | null
  category: string
  whole: boolean
  abroad: boolean
  day: string
  ticket: number | null // cents
  estimate: string | null // "Typical estimate · $60"
}

export type WatchToken = WatchRoute & {
  token: string
  pairing: string
  generation: number // the wallet's (WatchWalletState) when issued
  expires: number // ms
}

// The phone's wallet generation: it moves on whenever a save changes
// anything but spending tracked so far, so a card removed and added back
// the same day is a new generation. `holdings` is the key it compares.
export type WatchWalletState = { generation: number; holdings: string }

// What a store nudge's I used it was posted for, kept on the phone under
// its delivery id: the store and card the notification named, on its day.
export type WatchDelivery = { merchantId: string; cardId: string; day: string }

const WatchPurchaseEvent = z.object({
  format: z.literal(WATCH_PURCHASE_FORMAT),
  pairing: z.string().min(1).max(200),
  // The token's wallet generation, as stamped on its row
  // (`tokenGeneration`), never the snapshot's link generation.
  generation: z.number().int().nonnegative(),
  event: z.string().min(1).max(100),
  delivery: z.string().min(1).max(100).nullable().optional(),
  token: z.string().min(1).max(200),
  cardId: z.string().min(1).max(200),
  instant: z.number().int().nonnegative(),
  day: IsoDate,
  zone: z.string().min(1).max(100),
  cents: z
    .number()
    .int()
    .positive()
    .refine((n) => Number.isSafeInteger(n)),
  amount: z.enum(['exact', 'estimate']),
})
export type WatchPurchaseEvent = z.infer<typeof WatchPurchaseEvent>

// Shaped as `recordPurchase`'s request, paid at the counter on the day the
// person paid.
export type WatchBooking = {
  cardId: string
  query: string
  kind: string | null
  kindFrom: KindFrom | null
  merchantId?: string
  amount: number // dollars
  abroad: false
  whole: boolean
  counter: true
  today: string
  capturedDay: string
}

export type WatchPending = {
  event: string
  cents: number
  day: string
  text: string // "Typical estimate · $60"
  route: WatchRoute
  generation: number
  stale?: true // the wallet changed since: confirm it as a review instead
}

export type WatchRejected =
  'malformed' | 'newer' | 'pairing' | 'future' | 'late'

export type WatchReview =
  | 'late' // past the Watch's retry window
  | 'stale' // its row no longer stands as issued (`issueStands`)
  | 'used' // its nudge's I used it was already taken another way
  | 'wallet' // the saved wallet can't be read
  | 'no-ticket' // an estimate where the row has none
  | 'ticket' // an estimate that isn't the row's ticket
  | 'day' // after the phone's today, or not the instant's day in its zone
  | 'period' // a cap, credit, bonus or rate period has turned since
  | 'route' // not a purchase at a counter the phone can book
  | 'conditions' // the card's answer there has a condition the Watch can't carry

// Why the phone holds a purchase for the person after the check passed or
// apart from it (WatchBooking.swift, WatchInbox.swift): booking it was
// refused, the purchase log is full, it's from before tracked spending was
// cleared, or its Watch was disconnected before it was booked.
export type WatchPhoneReview = 'refused' | 'capacity' | 'cleared' | 'retired'

export type WatchPurchaseResult =
  | { outcome: 'exact'; event: string; cents: number; request: WatchBooking }
  | { outcome: 'estimate'; event: string; pending: WatchPending }
  | {
      outcome: 'review'
      event: string
      reason: WatchReview
      cents: number
      from: WatchPurchaseEvent['amount']
      cardId: string
      day: string
    }
  | { outcome: 'duplicate'; event: string }
  | { outcome: 'rejected'; event: string | null; reason: WatchRejected }

export type WatchRouteDeps = {
  // The phone's own ranking for the route, paid at the counter: for the
  // amount paid, or with none as the Watch's row was worked out.
  route: (
    wallet: Wallet,
    route: WatchRoute,
    day: string,
    amount: number | null, // dollars
  ) => { rec: Recommendation; paid: Channel | null }
}

export function watchPurchase(
  catalog: Catalog,
  input: {
    event: unknown
    token: WatchToken | null
    session: { pairing: string; generation: number }
    version: string // the card data in use now
    wallet: unknown
    today: string
    now: number
    seen: readonly string[] // event and delivery ids already handled
    // The nudge the event's delivery id names, when the phone still has it;
    // 'used' when its I used it went another way first.
    delivery?: WatchDelivery | 'used' | null
  },
  deps: WatchRouteDeps,
): WatchPurchaseResult {
  const raw = input.event
  const said =
    raw !== null && typeof raw === 'object' && 'event' in raw ? raw.event : null
  const id = typeof said === 'string' && said !== '' ? said : null
  const reject = (reason: WatchRejected): WatchPurchaseResult => ({
    outcome: 'rejected',
    event: id,
    reason,
  })
  const format =
    raw !== null && typeof raw === 'object' && 'format' in raw
      ? raw.format
      : null
  if (typeof format === 'number' && format > WATCH_PURCHASE_FORMAT)
    return reject('newer')
  const parsed = WatchPurchaseEvent.safeParse(raw)
  if (!parsed.success) return reject('malformed')
  const e = parsed.data
  if (
    input.seen.includes(e.event) ||
    (e.delivery != null && input.seen.includes(e.delivery))
  )
    return { outcome: 'duplicate', event: e.event }
  if (e.pairing !== input.session.pairing) return reject('pairing')
  const age = input.now - e.instant
  if (age < -WATCH_SKEW_MS) return reject('future')
  if (age > WATCH_RECEIPT_MS) return reject('late')

  const review = (reason: WatchReview): WatchPurchaseResult => ({
    outcome: 'review',
    event: e.event,
    reason,
    cents: e.cents,
    from: e.amount,
    cardId: e.cardId,
    day: e.day,
  })
  // Before any reason confirming could count: the visit is already the phone's.
  if (e.delivery != null && input.delivery === 'used') return review('used')
  if (age > WATCH_RETRY_MS) return review('late')
  if (e.day !== civilDay(e.instant, e.zone)) return review('day')
  const token = input.token
  if (!issueStands(token, e, input.session.generation)) return review('stale')
  const delivery = input.delivery === 'used' ? null : (input.delivery ?? null)
  if (e.delivery != null && !deliveryStands(delivery, token, e))
    return review('stale')
  if (e.amount === 'estimate') {
    if (
      token.generation !== input.session.generation ||
      token.catalog !== input.version
    )
      return review('stale')
    if (token.ticket === null) return review('no-ticket')
    if (e.cents !== token.ticket || ticketOf(token) !== token.ticket)
      return review('ticket')
  }
  const why = unbookable(catalog, deps, {
    wallet: input.wallet,
    route: token,
    day: e.day,
    today: input.today,
    cents: e.cents,
  })
  if (why) return review(why)
  if (e.amount === 'estimate')
    return {
      outcome: 'estimate',
      event: e.event,
      pending: {
        event: e.event,
        cents: e.cents,
        day: e.day,
        text: watchEstimateText(e.cents),
        route: routeOf(token),
        generation: token.generation,
      },
    }
  return {
    outcome: 'exact',
    event: e.event,
    cents: e.cents,
    request: booking(token, e.cents, e.day, input.today),
  }
}

export type WatchSettle =
  | { by: 'confirmed'; cents: number } // on the phone, as is or edited
  // An exact purchase it was matched to, on that purchase's day.
  | { by: 'matched'; cents: number; cardId: string; day: string }

// A pending estimate becomes one booking once the phone confirms it or
// matches it to an exact purchase, checked again against the wallet now.
// Issued under another wallet generation or card data, it's never booked
// as is: the phone asks again as a review.
export function settleWatchEstimate(
  catalog: Catalog,
  input: {
    pending: WatchPending
    settle: WatchSettle
    generation: number // the wallet's now
    version: string // the card data in use now
    wallet: unknown
    today: string
  },
  deps: WatchRouteDeps,
):
  | {
      ok: true
      from: WatchSettle['by']
      cents: number
      request: WatchBooking
    }
  | { ok: false; reason: WatchReview | 'amount' | 'card' } {
  const { pending, settle } = input
  if (
    pending.stale ||
    pending.generation !== input.generation ||
    pending.route.catalog !== input.version
  )
    return { ok: false, reason: 'stale' }
  if (!Number.isSafeInteger(settle.cents) || settle.cents < 1)
    return { ok: false, reason: 'amount' }
  if (settle.by === 'matched' && settle.cardId !== pending.route.cardId)
    return { ok: false, reason: 'card' }
  const day = settle.by === 'matched' ? settle.day : pending.day
  if (!IsoDate.safeParse(day).success) return { ok: false, reason: 'day' }
  const why = unbookable(catalog, deps, {
    wallet: input.wallet,
    route: pending.route,
    day,
    today: input.today,
    cents: settle.cents,
  })
  if (why) return { ok: false, reason: why }
  return {
    ok: true,
    from: settle.by,
    cents: settle.cents,
    request: booking(pending.route, settle.cents, day, input.today),
  }
}

// A purchase held for review, counted as the person confirms it on the
// phone at its own amount or one they enter: the route kept for it, run
// through the same checks as a booking from the Watch, on the day it was
// paid. A changed wallet or card data is what confirming settles, so
// neither is asked; a turned period, a later day, another route or a
// condition still holds it.
export function countWatchHeld(
  catalog: Catalog,
  input: {
    route: WatchRoute
    cents: number
    day: string
    wallet: unknown
    today: string
  },
  deps: WatchRouteDeps,
):
  | { ok: true; cents: number; request: WatchBooking }
  | { ok: false; reason: WatchReview | 'amount' } {
  const { route, cents, day } = input
  if (!Number.isSafeInteger(cents) || cents < 1)
    return { ok: false, reason: 'amount' }
  if (!IsoDate.safeParse(day).success) return { ok: false, reason: 'day' }
  if (
    typeof route !== 'object' ||
    typeof route.cardId !== 'string' ||
    typeof route.query !== 'string' ||
    route.abroad
  )
    return { ok: false, reason: 'route' }
  const why = unbookable(catalog, deps, {
    wallet: input.wallet,
    route,
    day,
    today: input.today,
    cents,
  })
  if (why) return { ok: false, reason: why }
  return { ok: true, cents, request: booking(route, cents, day, input.today) }
}

// Keep a row's token while its card is held so purchases can be checked
// against the wallet as it is now. A replacement belongs to another wallet.
export function watchWalletSaved(input: {
  wallet: unknown
  state: WatchWalletState | null
  tokens: readonly WatchToken[]
  pending: readonly WatchPending[]
  replaced?: boolean
}): {
  state: WatchWalletState
  tokens: WatchToken[]
  pending: WatchPending[]
} {
  const parsed = WalletSchema.safeParse(input.wallet ?? {})
  const holdings = parsed.success ? holdingsKey(parsed.data) : ''
  const last = input.state
  const generation =
    last === null
      ? 1
      : !input.replaced && holdings !== '' && holdings === last.holdings
        ? last.generation
        : last.generation + 1
  const held = new Set(parsed.success ? parsed.data.cards.map((c) => c.id) : [])
  return {
    state: { generation, holdings },
    tokens: input.replaced
      ? []
      : input.tokens.filter(
          (t) => t.generation <= generation && held.has(t.cardId),
        ),
    pending: input.pending.map((p) =>
      p.stale || p.generation === generation ? p : { ...p, stale: true },
    ),
  }
}

// The wallet without what a recorded purchase changes (cap, milestone and
// credit usage, welcome-bonus progress), hashed: FNV-1a twice, since
// JavaScriptCore has no `crypto`.
function holdingsKey(wallet: Wallet): string {
  const cards = wallet.cards.map((card) => {
    const {
      cap_usage: _cap,
      milestone_usage: _milestones,
      credit_usage: _credits,
      bonus,
      ...rest
    } = card
    if (!bonus) return rest
    const { spent: _spent, met: _met, ...terms } = bonus
    return { ...rest, bonus: terms }
  })
  const text = JSON.stringify({ ...wallet, cards }, (_key, value: unknown) =>
    value !== null && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : value,
  )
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

function issueStands(
  token: WatchToken | null,
  e: WatchPurchaseEvent,
  generation: number,
): token is WatchToken {
  return (
    token !== null &&
    token.token === e.token &&
    token.pairing === e.pairing &&
    token.generation === e.generation &&
    token.generation <= generation &&
    token.cardId === e.cardId &&
    token.day === e.day &&
    e.instant >= token.issued - WATCH_SKEW_MS &&
    e.instant <= token.expires + WATCH_SKEW_MS
  )
}

// The calendar day an instant fell on in a time zone, or null for a zone
// the engine doesn't know.
function civilDay(instant: number, zone: string): string | null {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant)
  } catch {
    return null
  }
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`
}

function booking(
  route: WatchRoute,
  cents: number,
  day: string,
  today: string,
): WatchBooking {
  return {
    cardId: route.cardId,
    query: route.query,
    kind: route.kind,
    kindFrom: route.kindFrom,
    ...(route.merchantId === null ? {} : { merchantId: route.merchantId }),
    amount: cents / 100,
    abroad: false,
    whole: route.whole,
    counter: true,
    today,
    capturedDay: day,
  }
}

const routeOf = ({
  token: _token,
  pairing: _pairing,
  generation: _generation,
  expires: _expires,
  ...route
}: WatchToken): WatchRoute => route

// The ticket the row's route has now, so one changed since it was sent
// isn't booked at the old amount. A Here store's kind is only a hint for
// an unknown store, never its ticket.
const ticketOf = (route: WatchRoute) =>
  watchTicket({
    kind: route.rowId === 'here' ? null : route.kind,
    category: route.category,
    merchantId: route.merchantId,
    abroad: route.abroad,
  })

// A purchase from a nudge's I used it books only at the store and with the
// card that nudge named, on its day.
const deliveryStands = (
  delivery: WatchDelivery | null,
  token: WatchToken,
  e: WatchPurchaseEvent,
) =>
  delivery !== null &&
  token.merchantId === delivery.merchantId &&
  token.cardId === delivery.cardId &&
  e.cardId === delivery.cardId &&
  e.day === delivery.day

// `cents`: the exact or confirmed amount. The card stays the one the Watch
// showed; its answer for that amount must match the row's, with no
// condition the Watch can't carry.
function unbookable(
  catalog: Catalog,
  deps: WatchRouteDeps,
  input: {
    wallet: unknown
    route: WatchRoute
    day: string
    today: string
    cents: number
  },
): WatchReview | null {
  const { route, day, today } = input
  const parsed = WalletSchema.safeParse(input.wallet ?? {})
  if (!parsed.success || walletProblems(parsed.data, catalog).length > 0)
    return 'wallet'
  const wallet = parsed.data
  const held = wallet.cards.find((h) => h.id === route.cardId)
  if (!held) return 'stale'
  if (day > today) return 'day'
  if (periodTurned(catalog, held, day, today)) return 'period'
  // Abroad the Watch's dollars may be another currency's.
  if (route.abroad) return 'route'
  const amount = input.cents / 100
  const { rec, paid } = deps.route(wallet, route, day, amount)
  const { merchant } = rec
  // The store the Watch showed, never another its name reads as now.
  if (route.merchantId !== null && merchant.merchantId !== route.merchantId)
    return 'route'
  if (
    merchant.source === 'none' ||
    merchant.source === 'llm' ||
    merchant.confidence === 'low' ||
    merchant.channel === 'online' ||
    paid !== 'in_store' ||
    merchant.bookedVia.length > 0 ||
    merchant.bookedThrough
  )
    return 'route'
  const ranked = rec.ranked.find((r) => r.cardId === route.cardId)
  const shown = deps
    .route(wallet, route, day, null)
    .rec.ranked.find((r) => r.cardId === route.cardId)
  if (
    !ranked ||
    !shown ||
    ranked.matchedRule !== shown.matchedRule ||
    (ranked.credit?.id ?? null) !== (shown.credit?.id ?? null)
  )
    return 'conditions'
  const blocked = pickBlocked({
    catalog,
    rec,
    winner: ranked,
    counter: true,
    shown: { taxNet: true, bonus: true },
    allowRuleNote: true,
  })
  if (blocked) return 'conditions'

  // A store's bonus can fall back to the same base rule in both rankings.
  const card = catalog.cards.find((c) => c.id === route.cardId)
  const belowStoreMinimum =
    card &&
    card.rules.some((rule) => {
      const minimum = rule.min_amount
      if (
        !rule.match.merchants?.length ||
        minimum === undefined ||
        amount >= minimum
      )
        return false
      const ctx = purchaseContext(
        catalog,
        wallet,
        merchant,
        merchant.category,
        {
          amount: minimum,
          date: day,
          country: 'US',
        },
      )
      return evaluateCard(card, held, ctx).best.rule?.id === rule.id
    })
  return belowStoreMinimum ? 'conditions' : null
}

// Recorded on the phone's today, a purchase from an earlier day would count
// in the wrong period if one has turned since: a month (every cap and
// credit period starts on one), the card's year, its welcome bonus
// opening or deadline, an intro rate's end, a dated rule, a credit's last
// day or a milestone's start.
function periodTurned(
  catalog: Catalog,
  held: WalletCard,
  from: string,
  to: string,
): boolean {
  if (from >= to) return false
  if (from.slice(0, 7) !== to.slice(0, 7)) return true
  const card = catalog.cards.find((c) => c.id === held.id)
  if (!card) return true
  const opened = held.opened ?? held.bonus?.opened ?? null
  const anniversary = held.anniversary ?? opened?.slice(5) ?? null
  const turns = (start: string | undefined) =>
    start !== undefined && from < start && start <= to
  if (anniversary !== null && turns(`${to.slice(0, 4)}-${anniversary}`))
    return true
  if (held.bonus) {
    const window = {
      opened: held.bonus.opened,
      deadline: bonusTerms(catalog, card, held.bonus).by ?? null,
    }
    if (countsTowardBonus(window, from) !== countsTowardBonus(window, to))
      return true
  }
  if (opened && card.intro_rates.some((i) => turns(addDays(opened, i.days))))
    return true
  const ends = (last: string | undefined) =>
    last !== undefined && turns(addDays(last, 1))
  return (
    card.rules.some((r) => turns(r.valid_from) || ends(r.valid_to)) ||
    card.credits.some((c) => ends(c.valid_to)) ||
    card.milestones.some((m) => turns(m.valid_from))
  )
}

type WatchShown = {
  day: string
  abroad: boolean
  everyday: WatchEverydayRow[]
  kinds: WatchPlaceRow[]
  here: WatchHere | null
  compact: WatchCompact
}

// The routes the phone can issue for recording a purchase from a Watch row.
export function watchRoutes(
  catalog: Catalog,
  rawWallet: unknown,
  shown: WatchShown,
  store: WatchStore | null | undefined,
  kinds: readonly PlaceKind[],
  issue: { version: string; now: number },
): WatchRoute[] {
  const parsed = WalletSchema.safeParse(rawWallet ?? {})
  if (!parsed.success) return []
  const held = new Set(parsed.data.cards.map((h) => h.id))
  const compact = [
    ...shown.compact.everyday,
    ...shown.compact.kinds,
    ...(shown.compact.here ? [shown.compact.here] : []),
  ]
  const keys = new Set(kinds.map((k) => k.key))
  // Here's route names the store by earnrate's own name for it, never the
  // place's name as the phone searched it: the route is kept on disk with
  // its token, and the place's name stays in memory.
  const hereId = shown.here?.detail.merchantId ?? null
  const hereName =
    hereId === null ? null : (findMerchant(catalog, hereId)?.name ?? null)
  type At = Omit<
    WatchRoute,
    'rowId' | 'cardId' | 'catalog' | 'issued' | 'day' | 'ticket' | 'estimate'
  >
  const rows: { row: WatchEverydayRow | WatchPlaceRow; at: At }[] = [
    ...shown.everyday.map((row) => {
      const [type, key] = splitId(row.id)
      const merchant = type === 'merchant' ? findMerchant(catalog, key) : null
      const kind = type === 'category' && keys.has(key) ? key : null
      return {
        row,
        at: {
          query: merchant?.name ?? row.label,
          kind,
          kindFrom: kind === null ? null : ('picked' as const),
          merchantId: merchant?.id ?? null,
          category: row.detail.category,
          whole: false,
          abroad: row.detail.country !== 'US',
        },
      }
    }),
    ...shown.kinds.map((row) => ({
      row,
      at: {
        query: row.label,
        kind: splitId(row.id)[1],
        kindFrom: 'picked' as const,
        merchantId: null,
        category: row.detail.category,
        whole: false,
        abroad: shown.abroad,
      },
    })),
    ...(shown.here && store && hereName
      ? [
          {
            row: shown.here,
            at: {
              query: hereName,
              kind: store.kind ?? null,
              kindFrom: store.kindFrom ?? null,
              merchantId: shown.here.detail.merchantId,
              category: shown.here.detail.category,
              whole: true,
              abroad: false,
            },
          },
        ]
      : []),
  ]
  return rows.flatMap(({ row, at }): WatchRoute[] => {
    if (at.abroad || row.detail.channel === 'online') return []
    const pick = row.open === null ? row.pick : null
    const sent = compact.find((r) => r.id === row.id)
    if (!pick || !held.has(pick.cardId) || sent?.cardId !== pick.cardId)
      return []
    const route = {
      ...at,
      rowId: row.id,
      cardId: pick.cardId,
      catalog: issue.version,
      issued: issue.now,
      day: shown.day,
      ticket: null,
      estimate: null,
    }
    const ticket = ticketOf(route)
    return [
      {
        ...route,
        ticket,
        estimate: ticket === null ? null : watchEstimateText(ticket),
      },
    ]
  })
}

const splitId = (id: string): [string, string] => {
  const at = id.indexOf(':')
  return at === -1 ? [id, ''] : [id.slice(0, at), id.slice(at + 1)]
}
