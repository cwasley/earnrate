// A Watch purchase, checked before anything is recorded: an exact amount
// becomes a booking for the card the person saw, a typical estimate stays
// pending until confirmed on the phone or matched to an exact purchase, and
// anything the phone can't book for sure goes to review. Node-free.
import { z } from 'zod'
import { walletProblems } from '../../src/data/integrity.ts'
import { bonusTerms, countsTowardBonus } from '../../src/engine/bonus.ts'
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
  added: string | null // the held card's, so a card removed and added back is another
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
  generation: number
  expires: number // ms
}

const WatchPurchaseEvent = z.object({
  format: z.literal(WATCH_PURCHASE_FORMAT),
  pairing: z.string().min(1).max(200),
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
  removed?: true // its card left the wallet since: never booked
}

export type WatchRejected =
  'malformed' | 'newer' | 'pairing' | 'generation' | 'future' | 'late'

export type WatchReview =
  | 'late' // past the Watch's retry window
  | 'expired' // the row's token is unknown, expired or for another day
  | 'card' // not the card the row showed
  | 'card-removed'
  | 'wallet' // the saved wallet can't be read
  | 'no-ticket' // an estimate where the row has none
  | 'ticket' // an estimate that isn't the row's ticket
  | 'day' // after the phone's today, or not the instant's day in its zone
  | 'period' // a cap, credit, bonus or rate period has turned since
  | 'route' // not a purchase at a counter the phone can book
  | 'conditions' // the card's answer there has a condition the Watch can't carry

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
  // The phone's own ranking for the route, paid at the counter.
  route: (
    wallet: Wallet,
    route: WatchRoute,
    day: string,
  ) => { rec: Recommendation; paid: Channel | null }
}

export function watchPurchase(
  catalog: Catalog,
  input: {
    event: unknown
    token: WatchToken | null
    session: { pairing: string; generation: number }
    wallet: unknown
    today: string
    now: number
    seen: readonly string[] // event and delivery ids already handled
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
  const civil = civilDay(e.instant, e.zone)
  if (civil === null) return reject('malformed')
  if (
    input.seen.includes(e.event) ||
    (e.delivery != null && input.seen.includes(e.delivery))
  )
    return { outcome: 'duplicate', event: e.event }
  if (e.pairing !== input.session.pairing) return reject('pairing')
  if (e.generation !== input.session.generation) return reject('generation')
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
  if (age > WATCH_RETRY_MS) return review('late')
  if (e.day !== civil) return review('day')
  const token = input.token
  if (
    token === null ||
    token.token !== e.token ||
    token.pairing !== e.pairing ||
    token.generation !== e.generation ||
    e.instant >= token.expires ||
    e.day !== token.day
  )
    return review('expired')
  if (e.cardId !== token.cardId) return review('card')
  if (e.amount === 'estimate') {
    if (token.ticket === null) return review('no-ticket')
    if (e.cents !== token.ticket || ticketOf(token) !== token.ticket)
      return review('ticket')
  }
  const why = unbookable(catalog, deps, {
    wallet: input.wallet,
    route: token,
    day: e.day,
    today: input.today,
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
export function settleWatchEstimate(
  catalog: Catalog,
  input: {
    pending: WatchPending
    settle: WatchSettle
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
  | { ok: false; reason: WatchReview | 'amount' } {
  const { pending, settle } = input
  if (pending.removed) return { ok: false, reason: 'card-removed' }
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
  })
  if (why) return { ok: false, reason: why }
  return {
    ok: true,
    from: settle.by,
    cents: settle.cents,
    request: booking(pending.route, settle.cents, day, input.today),
  }
}

// Run on every wallet save. A removed card takes its rows' tokens with it
// and its pending estimates can't be booked, so a card removed and added
// back the same day (same id and `added`) is never mistaken for the one
// the Watch showed. An unreadable wallet changes nothing.
export function watchWalletSaved(input: {
  wallet: unknown
  tokens: readonly WatchToken[]
  pending: readonly WatchPending[]
}): { tokens: WatchToken[]; pending: WatchPending[] } {
  const parsed = WalletSchema.safeParse(input.wallet ?? {})
  if (!parsed.success)
    return { tokens: [...input.tokens], pending: [...input.pending] }
  const cards = parsed.data.cards
  const held = (route: WatchRoute) =>
    cards.some(
      (h) => h.id === route.cardId && (h.added ?? null) === route.added,
    )
  return {
    tokens: input.tokens.filter(held),
    pending: input.pending.map((p) =>
      p.removed || held(p.route) ? p : { ...p, removed: true },
    ),
  }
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

function unbookable(
  catalog: Catalog,
  deps: WatchRouteDeps,
  input: { wallet: unknown; route: WatchRoute; day: string; today: string },
): WatchReview | null {
  const { route, day, today } = input
  const parsed = WalletSchema.safeParse(input.wallet ?? {})
  if (!parsed.success || walletProblems(parsed.data, catalog).length > 0)
    return 'wallet'
  const wallet = parsed.data
  const held = wallet.cards.find((h) => h.id === route.cardId)
  if (!held || (held.added ?? null) !== route.added) return 'card-removed'
  if (day > today) return 'day'
  if (periodTurned(catalog, held, day, today)) return 'period'
  // Abroad the Watch's dollars may be another currency's.
  if (route.abroad) return 'route'
  const { rec, paid } = deps.route(wallet, route, day)
  const { merchant } = rec
  if (
    merchant.source === 'none' ||
    merchant.source === 'llm' ||
    merchant.confidence === 'low' ||
    (route.merchantId !== null && merchant.merchantId !== route.merchantId) ||
    merchant.category !== route.category ||
    merchant.channel === 'online' ||
    paid !== 'in_store' ||
    merchant.bookedVia.length > 0 ||
    merchant.bookedThrough
  )
    return 'route'
  const ranked = rec.ranked.find((r) => r.cardId === route.cardId)
  if (!ranked) return 'conditions'
  const blocked = pickBlocked({
    catalog,
    rec,
    winner: ranked,
    counter: true,
    shown: { taxNet: true, bonus: true },
  })
  return blocked ? 'conditions' : null
}

// Recorded on the phone's today, a purchase from an earlier day would count
// in the wrong period if one has turned since: a month (every cap and
// credit period starts on one), the card's year, its welcome bonus
// opening or deadline, an intro rate's end or a dated rule.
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
  return card.rules.some(
    (r) =>
      turns(r.valid_from) ||
      (r.valid_to !== undefined && turns(addDays(r.valid_to, 1))),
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

// The route behind each row the Watch shows a pick on, for the phone to
// keep under that row's token.
export function watchRoutes(
  catalog: Catalog,
  rawWallet: unknown,
  shown: WatchShown,
  store: WatchStore | null | undefined,
  kinds: readonly PlaceKind[],
): WatchRoute[] {
  const parsed = WalletSchema.safeParse(rawWallet ?? {})
  if (!parsed.success) return []
  const held = new Map(parsed.data.cards.map((h) => [h.id, h]))
  const compact = [
    ...shown.compact.everyday,
    ...shown.compact.kinds,
    ...(shown.compact.here ? [shown.compact.here] : []),
  ]
  const keys = new Set(kinds.map((k) => k.key))
  type At = Omit<
    WatchRoute,
    'rowId' | 'cardId' | 'added' | 'day' | 'ticket' | 'estimate'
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
    ...(shown.here && store
      ? [
          {
            row: shown.here,
            at: {
              query: store.query,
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
    const pick = row.open === null ? row.pick : null
    const sent = compact.find((r) => r.id === row.id)
    const card = pick ? held.get(pick.cardId) : undefined
    if (!pick || !card || sent?.cardId !== pick.cardId) return []
    const route = {
      ...at,
      rowId: row.id,
      cardId: pick.cardId,
      added: card.added ?? null,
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
