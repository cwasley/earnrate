// The deals a bank shows on its own offers page, read on the person's phone.
// They sit beside an answer: nothing here is given to recommend.ts, and no
// rate or ranking may ever come from it.
import { z } from 'zod'
import {
  findMerchant,
  normalizeMerchantName,
  resolveMerchant,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import { EPSILON } from './compare.ts'
import { addDays, daysBetween } from './periods.ts'
import { aMoney, money, monthDay, pct, possessive } from './text.ts'
import type { Channel, MerchantResolution, RankedCard } from './types.ts'

export const DEALS_FORMAT = 1

// A deal with no end date is current this many days after it was seen, then
// "had" until the second, then gone.
export const DEAL_CURRENT_DAYS = 30
export const DEAL_HAD_DAYS = 60
export const DEAL_SOON_DAYS = 7

// Below this share of the page's own count, a read is only part of the page.
const FULL_SHARE = 0.9

const Bank = z.enum(['chase', 'usbank', 'amex'])
const Page = z.enum(['offers', 'added'])
const DealChannel = z.enum(['online', 'in_store'])
export type DealBank = z.output<typeof Bank>

export const DEAL_BANKS: Record<DealBank, string> = {
  amex: 'Amex',
  chase: 'Chase',
  usbank: 'U.S. Bank',
}

const isDay = (text: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const at = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text
}
const Day = z.string().refine(isDay)
const Dollars = z.number().positive()

const ShareSchema = z.strictObject({
  format: z.literal(DEALS_FORMAT),
  bank: Bank,
  page: Page,
  status: z.enum(['full', 'partial']),
  pageSays: z.number().int().nonnegative().nullable(),
  deals: z.array(z.unknown()).max(2000),
})

const SharedDealSchema = z.strictObject({
  store: z
    .string()
    .trim()
    .max(200)
    .refine((s) => normalizeMerchantName(s) !== ''),
  // A figure below zero is a misread page, and no surface shows one.
  amount: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .refine((s) => !/(?:^|[\s(])[-−–]\s?\$?\d/.test(s)),
  terms: z.string().trim().max(5000).nullable(),
  ends: z.string().trim().max(200).nullable(),
  added: z.boolean().nullable(),
  channel: DealChannel.nullable(),
})
type SharedDeal = z.output<typeof SharedDealSchema>

const RewardSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('percent'), percent: Dollars }),
  z.strictObject({ kind: z.literal('dollars'), dollars: Dollars }),
])
export type DealReward = z.output<typeof RewardSchema>

const SavedDealSchema = z.strictObject({
  // Unique in the file, and what `editDeal` names a deal by. Never shown.
  key: z.string().min(1),
  bank: Bank,
  cardId: z.string().min(1),
  page: Page,
  store: z.string().min(1),
  amount: z.string().min(1), // as written on the page
  // Null when the amount can't be read for certain: then it's only shown as
  // written, and gives no dollars.
  reward: RewardSchema.nullable(),
  minimum: Dollars.nullable(),
  cap: Dollars.nullable(),
  // The page has a figure or a condition on who gets it that isn't in the
  // fields above, so no dollars are worked out.
  unclear: z.boolean(),
  terms: z.string().nullable(),
  // `counted`: the page gave the days left, not a date.
  ends: z.strictObject({ date: Day, counted: z.boolean() }).nullable(),
  endsText: z.string().nullable(), // an end the page gives that can't be read
  channel: DealChannel.nullable(),
  // What the page says, null when it can't be told, and the person's own
  // "I added it".
  pageAdded: z.boolean().nullable(),
  personAdded: z.boolean(),
  seen: Day,
  hidden: z.boolean(),
})
export type SavedDeal = z.output<typeof SavedDealSchema>

const DealsFileSchema = z.strictObject({
  format: z.literal(DEALS_FORMAT),
  deals: z.array(SavedDealSchema),
  // The last read of each card's page.
  reads: z.array(
    z.strictObject({
      bank: Bank,
      cardId: z.string().min(1),
      page: Page,
      day: Day,
      full: z.boolean(),
      saved: z.number().int().nonnegative(),
      pageSays: z.number().int().nonnegative().nullable(),
    }),
  ),
})
export type DealsFile = z.output<typeof DealsFileSchema>

export const NO_DEALS: DealsFile = {
  format: DEALS_FORMAT,
  deals: [],
  reads: [],
}

// What the app saved, or null when it's damaged or from a newer app. Null is
// never "no deals": a merge refuses rather than write over it.
export function dealsFile(raw: unknown): DealsFile | null {
  if (raw === null || raw === undefined) return NO_DEALS
  const read = DealsFileSchema.safeParse(raw)
  return read.success ? read.data : null
}

export const isAdded = (deal: SavedDeal) =>
  deal.pageAdded === true || deal.personAdded

// ---------------------------------------------------------------------------
// Reading an amount, its terms and its end date

const M = String.raw`\$ ?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d.,]*\d|[a-z%])\+?`
const BACK = String.raw`(?:cash ?back|back)`
const CREDITED = String.raw`(?: (?:as|in) (?:an? )?(?:statement credits?|cash back))?`
const LEAD = String.raw`(?:\b(?:earn|get|receive) )?(?:\ban? )?(?:\b(?:extra|additional) )?`
const BUY = String.raw`(?:purchases?|transactions?|orders?)`
const pattern = (...parts: string[]) =>
  parts.map((source) => new RegExp(source, 'g'))

const MINIMUMS = pattern(
  String.raw`(?:\b(?:when|if|after|once) )?(?:\byou )?\bspend(?:ing)?(?: a)?(?: minimum| total)?(?: of)?(?: at least)? ${M}(?: or more| minimum| total)?(?: (?:on|in|with) (?:a|an|a single|one)(?: or more)? ${BUY})?`,
  String.raw`\b(?:on|with) (?:an? |any )?(?:single |qualifying |eligible |minimum )?${BUY} of (?:at least )?${M}(?: or more)?`,
  String.raw`\bmin(?:imum)?\.?(?: (?:purchase|spend|order))?(?: of| is)?:? ${M}(?: required)?`,
  String.raw`${M} min(?:imum)?\b(?: (?:purchase|spend|order))?(?: required)?`,
  String.raw`\bon ${M}(?: or more)?(?: ${BUY})?`,
)
// A limit on what's spent ("up to $500 in purchases") isn't one on what comes
// back, so a cap must end there or say "back".
const CAP_ENDS = String.raw`(?: (?:total|max(?:imum)?))?(?: ${BACK}| in (?:statement credits?|cash back))?(?= ?(?:$|[.,;:()¦]|and\b))`
const CAPS = pattern(
  String.raw`(?<!\bon )\b(?:up to|max(?:imum)?(?: of)?|capped at|limit(?: of)?)(?: a)?(?: total| max(?:imum)?)?(?: of)? ${M}${CAP_ENDS}`,
  String.raw`\b(?:for )?(?:a )?total of ${M}${CAP_ENDS}`,
  String.raw`${M} max(?:imum)?\b(?: ${BACK})?`,
)
const PERCENTS = pattern(
  String.raw`${LEAD}(?<![\d.,$])(\d{1,3}(?:\.\d{1,2})?) ?% ${BACK}\b${CREDITED}`,
)
const REWARD_DOLLARS = pattern(
  String.raw`${LEAD}${M} (?:${BACK}\b${CREDITED}|statement credit\b)`,
)
const TIMES = pattern(String.raw`\bup to \d+ times\b`)
const ONLINE_ONLY = pattern(
  String.raw`\bonline(?: ${BUY})? only\b|\bonly online\b`,
)
const IN_STORE_ONLY = pattern(
  String.raw`\bin[- ]stores?(?: ${BUY})? only\b|\bonly in[- ]stores?\b`,
)

const DONE = '¦'
const LEFT_IN_AMOUNT =
  /^(?:[\s¦.,;:()&·–-]|\band\b|\bon (?:your )?purchases?\b)*$/
// A figure or a minimum still there once the patterns are taken out, or a
// deal only some people can use.
const LEFT_IN_TERMS =
  /[$%]|\bup to\b|\bat least\b|\bmin(?:imum)?\b|\bspend|\bnew (?:customers?|members?|subscribers?|users?|accounts?)\b|\bfirst[- ](?:time|purchase|order)\b/

const plain = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

function scan(text: string) {
  let rest = plain(text)
  const take = (patterns: RegExp[]): number[] =>
    patterns.flatMap((p) => {
      const found = [...rest.matchAll(p)].map((m) =>
        Number((m[1] ?? '0').replace(/,/g, '')),
      )
      rest = rest.replace(p, DONE)
      return found
    })
  const online = take(ONLINE_ONLY).length > 0
  const inStore = take(IN_STORE_ONLY).length > 0
  take(TIMES)
  const minimums = take(MINIMUMS)
  const caps = take(CAPS)
  const rewards: DealReward[] = [
    ...take(PERCENTS).map((percent) => ({ kind: 'percent' as const, percent })),
    ...take(REWARD_DOLLARS).map((dollars) => ({
      kind: 'dollars' as const,
      dollars,
    })),
  ]
  return {
    minimums,
    caps,
    rewards,
    channel:
      online === inStore
        ? null
        : online
          ? ('online' as const)
          : ('in_store' as const),
    rest,
  }
}

const rewardKey = (r: DealReward) =>
  r.kind === 'percent' ? `${String(r.percent)}%` : `$${String(r.dollars)}`

export type DealTerms = Pick<
  SavedDeal,
  'reward' | 'minimum' | 'cap' | 'unclear' | 'channel'
>

// The deal's figures, from its amount and terms as written. The whole amount
// must be understood, not a piece of it: "Up to 10% back" isn't 10% back.
export function parseTerms(amount: string, terms: string | null): DealTerms {
  const a = scan(amount)
  const t = scan(terms ?? '')
  const channel = a.channel ?? t.channel
  const [reward] = a.rewards
  if (
    reward === undefined ||
    a.rewards.length > 1 ||
    !LEFT_IN_AMOUNT.test(a.rest) ||
    (reward.kind === 'percent'
      ? reward.percent <= 0 || reward.percent > 100
      : reward.dollars <= 0)
  )
    return { reward: null, minimum: null, cap: null, unclear: true, channel }
  const minimums = new Set([...a.minimums, ...t.minimums])
  const caps = [...a.caps, ...t.caps].filter((n) => n > 0)
  const minimum = Math.max(0, ...minimums) || null
  const cap = caps.length === 0 ? null : Math.min(...caps)
  const unclear =
    minimums.size > 1 ||
    t.rewards.some((r) => rewardKey(r) !== rewardKey(reward)) ||
    LEFT_IN_TERMS.test(t.rest) ||
    (reward.kind === 'dollars' &&
      ((minimum !== null && reward.dollars > minimum) ||
        (cap !== null && cap < reward.dollars)))
  return { reward, minimum, cap, unclear, channel }
}

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec'.split('|')
const END_WORDS =
  /^(?:(?:offer|deal) )?(?:(?:expires?|expiring|exp|ends?|ending|valid|good)\b\.?:? ?)?(?:(?:on|in|through|thru|until|by)\b ?)?/
const two = (n: number) => String(n).padStart(2, '0')
const dayOf = (y: number, m: number, d: number) => {
  const day = `${String(y).padStart(4, '0')}-${two(m)}-${two(d)}`
  return isDay(day) ? day : null
}

// The last day a deal can be used, counted from the day its page was seen.
// Null when it can't be read for certain.
export function parseEnds(
  text: string,
  seen: string,
): NonNullable<SavedDeal['ends']> | null {
  const said = plain(text).replace(END_WORDS, '').replace(/\.$/, '')
  const counted = (days: number) => ({
    date: addDays(seen, days),
    counted: true,
  })
  if (said === 'today' || said === 'last day') return counted(0)
  if (said === 'tomorrow') return counted(1)
  const left =
    /^(\d{1,3}) ?(d|days?|h|hrs?|hours?)(?: (?:left|remaining))?$/.exec(said)
  if (left) {
    const n = Number(left[1])
    // Hours can run into the next day; today is the end it can't outlast.
    return left[2]?.startsWith('h') ? (n <= 24 ? counted(0) : null) : counted(n)
  }
  const dated = (date: string | null) =>
    date === null ? null : { date, counted: false }
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(said)
  if (iso) return dated(dayOf(Number(iso[1]), Number(iso[2]), Number(iso[3])))

  const slashed = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?$/.exec(said)
  const named = new RegExp(
    String.raw`^(${MONTHS.join('|')})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$`,
  ).exec(said)
  const [, month, day, year] = slashed ?? named ?? []
  if (month === undefined || day === undefined) return null
  const m = slashed ? Number(month) : MONTHS.indexOf(month) + 1
  const d = Number(day)
  if (year !== undefined)
    return dated(dayOf(Number(year.length === 2 ? `20${year}` : year), m, d))
  // No year: the nearest such day, so "Dec 28" seen on Jan 3 has ended.
  const near = Number(seen.slice(0, 4))
  return dated(
    [near - 1, near, near + 1]
      .flatMap((y) => dayOf(y, m, d) ?? [])
      .sort(
        (a, b) =>
          Math.abs(daysBetween(seen, a)) - Math.abs(daysBetween(seen, b)),
      )[0] ?? null,
  )
}

// ---------------------------------------------------------------------------
// Merging a share into what's saved

const storeKey = (store: string) => normalizeMerchantName(store)
const offerKey = (d: Pick<SavedDeal, 'reward' | 'amount'>) =>
  d.reward === null ? `“${plain(d.amount)}”` : rewardKey(d.reward)

const agree = <T>(a: T | null, b: T | null) =>
  a === null || b === null || a === b

// One deal on a card's two pages, where either may leave out its terms.
const sameDeal = (a: SavedDeal, b: SavedDeal) =>
  storeKey(a.store) === storeKey(b.store) &&
  offerKey(a) === offerKey(b) &&
  agree(a.minimum, b.minimum) &&
  agree(a.channel, b.channel)

function toSaved(
  shared: SharedDeal,
  share: { bank: DealBank; page: SavedDeal['page'] },
  cardId: string,
  today: string,
): SavedDeal {
  const { channel, ...terms } = parseTerms(shared.amount, shared.terms)
  const ends =
    shared.ends === null || shared.ends === ''
      ? null
      : parseEnds(shared.ends, today)
  const own = {
    bank: share.bank,
    cardId,
    page: share.page,
    store: shared.store,
    amount: shared.amount,
    ...terms,
    channel: shared.channel ?? channel,
  }
  return {
    key: [
      cardId,
      storeKey(own.store),
      offerKey(own),
      own.minimum ?? '',
      own.channel ?? '',
    ].join('|'),
    ...own,
    // The page says one way of buying and its terms the other.
    unclear: own.unclear || !agree(shared.channel, channel),
    terms: shared.terms === '' ? null : shared.terms,
    ends,
    endsText: ends === null && shared.ends !== '' ? shared.ends : null,
    // Everything on the added page is added, unless the reader disagrees.
    pageAdded:
      share.page === 'added' ? (shared.added ?? true) || null : shared.added,
    personAdded: false,
    seen: today,
    hidden: false,
  }
}

const smaller = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b)

// A page can list one deal in several places. Where they differ, the reading
// that promises least.
function collapse(deals: SavedDeal[]): SavedDeal[] {
  const byKey = new Map<string, SavedDeal>()
  for (const deal of deals) {
    const had = byKey.get(deal.key)
    if (had === undefined) {
      byKey.set(deal.key, deal)
      continue
    }
    const sooner =
      had.ends && deal.ends
        ? had.ends.date <= deal.ends.date
          ? had.ends
          : deal.ends
        : (had.ends ?? deal.ends)
    byKey.set(deal.key, {
      ...had,
      terms: had.terms ?? deal.terms,
      cap: smaller(had.cap, deal.cap),
      unclear: had.unclear || deal.unclear,
      ends: sooner,
      endsText: had.endsText ?? deal.endsText,
      pageAdded: agree(had.pageAdded, deal.pageAdded)
        ? (had.pageAdded ?? deal.pageAdded)
        : null,
    })
  }
  return [...byKey.values()]
}

export type DealsMerge =
  | {
      ok: true
      deals: DealsFile
      saved: number // different deals this share holds
      pageSays: number | null
      full: boolean // false when it removed nothing
    }
  | {
      ok: false
      // 'share' isn't in this format, 'deals' are mostly malformed or none,
      // 'saved' can't be read, so nothing may be written over it.
      reason: 'share' | 'deals' | 'saved'
    }

// A share of one card's page on `today`. A full read replaces that card's
// deals from that page; a partial one only adds and refreshes. Merging the
// same share twice changes nothing.
export function mergeDeals(
  saved: unknown,
  share: unknown,
  at: { cardId: string; today: string },
): DealsMerge {
  const file = dealsFile(saved)
  if (file === null) return { ok: false, reason: 'saved' }
  const read = ShareSchema.safeParse(share)
  if (!read.success || !isDay(at.today)) return { ok: false, reason: 'share' }
  const { bank, page, status, pageSays } = read.data
  const { cardId, today } = at

  const shared = read.data.deals.flatMap((d) => {
    const deal = SharedDealSchema.safeParse(d)
    return deal.success ? [deal.data] : []
  })
  const dropped = read.data.deals.length - shared.length
  if (dropped > shared.length || (shared.length === 0 && pageSays !== 0))
    return { ok: false, reason: 'deals' }

  const incoming = collapse(
    shared.map((d) => toSaved(d, { bank, page }, cardId, today)),
  )
  const full =
    status === 'full' &&
    dropped === 0 &&
    incoming.length >= FULL_SHARE * (pageSays ?? 0)

  const mine = file.deals.filter((d) => d.cardId === cardId)
  const others = file.deals.filter((d) => d.cardId !== cardId)
  const replaced = new Set<SavedDeal>()
  const next = incoming.flatMap((deal): SavedDeal[] => {
    const before = mine.filter(
      (d) => d.key === deal.key || (d.page !== page && sameDeal(d, deal)),
    )
    // The offers page previews a few added deals, without their terms.
    const listed = before.find((d) => d.page === 'added')
    if (page === 'offers' && deal.pageAdded !== false) {
      if (listed) {
        replaced.add(listed)
        return [
          { ...listed, seen: today, ends: endsAfter(deal, listed, today) },
        ]
      }
      if (
        deal.pageAdded === true &&
        mine.some(
          (d) =>
            d.page === 'added' && storeKey(d.store) === storeKey(deal.store),
        )
      )
        return []
    }
    for (const d of before) replaced.add(d)
    const said = before.some((d) => d.personAdded)
    return [
      {
        ...deal,
        ends: before.reduce(
          (ends, d) => ends ?? endsAfter(deal, d, today),
          deal.ends,
        ),
        pageAdded:
          deal.pageAdded ??
          (before.some((d) => d.pageAdded === true) ? true : null),
        personAdded:
          said && deal.pageAdded !== true && (deal.pageAdded === null || !full),
        hidden: before.some((d) => d.hidden),
      },
    ]
  })
  const kept = mine.flatMap((d): SavedDeal[] => {
    if (replaced.has(d)) return []
    if (!full) return [d]
    if (d.page === page) return []
    // The added page lists every added deal, so one it leaves out isn't.
    if (page === 'added' && isAdded(d))
      return d.pageAdded === true ? [] : [{ ...d, personAdded: false }]
    return [d]
  })
  const deals = [...others, ...kept, ...next].filter(
    (d) => dealState(d, today) !== 'gone',
  )
  return {
    ok: true,
    deals: {
      format: DEALS_FORMAT,
      deals: [...new Map(deals.map((d) => [d.key, d])).values()],
      reads: [
        ...file.reads.filter((r) => r.cardId !== cardId || r.page !== page),
        {
          bank,
          cardId,
          page,
          day: today,
          full,
          saved: incoming.length,
          pageSays,
        },
      ],
    },
    saved: incoming.length,
    pageSays,
    full,
  }
}

// A read that leaves out an end date doesn't take back one still ahead.
const endsAfter = (deal: SavedDeal, before: SavedDeal, today: string) =>
  deal.ends ??
  (before.ends !== null && before.ends.date >= today ? before.ends : null)

export type DealEdit = 'added' | 'not-added' | 'hide' | 'show'

export function editDeal(
  file: DealsFile,
  key: string,
  edit: DealEdit,
): DealsFile {
  const change: Partial<SavedDeal> =
    edit === 'added' || edit === 'not-added'
      ? { personAdded: edit === 'added' }
      : { hidden: edit === 'hide' }
  return {
    ...file,
    deals: file.deals.map((d) => (d.key === key ? { ...d, ...change } : d)),
  }
}

export const keepDealCards = (
  file: DealsFile,
  held: ReadonlySet<string>,
): DealsFile => ({
  ...file,
  deals: file.deals.filter((d) => held.has(d.cardId)),
  reads: file.reads.filter((r) => held.has(r.cardId)),
})

// ---------------------------------------------------------------------------
// The deals at one store

export type DealState = 'current' | 'had' | 'gone'

export function dealState(
  deal: Pick<SavedDeal, 'ends' | 'seen'>,
  today: string,
): DealState {
  if (deal.ends !== null) return deal.ends.date >= today ? 'current' : 'gone'
  const age = daysBetween(deal.seen, today)
  return age <= DEAL_CURRENT_DAYS
    ? 'current'
    : age <= DEAL_HAD_DAYS
      ? 'had'
      : 'gone'
}

// What the deal pays on this purchase, or null when anything about that isn't
// known: a percent with no cap on the page, dollars with no minimum on it.
export function dealDollars(
  deal: SavedDeal,
  amount: number | null,
): number | null {
  const { reward, minimum, cap, unclear } = deal
  if (reward === null || unclear || amount === null || amount <= 0) return null
  if (minimum !== null && amount < minimum) return null
  if (reward.kind === 'dollars') return minimum === null ? null : reward.dollars
  if (cap === null) return null
  return Math.min(cap, Math.floor(amount * reward.percent + EPSILON) / 100)
}

export type DealHere = {
  deal: SavedDeal
  state: 'current' | 'had'
  added: boolean
  onPick: boolean
  // It pays only the other way of buying than this purchase is made.
  otherWay: boolean
  short: boolean // the amount is under the deal's minimum
  dollars: number | null // never part of the card's own rate or dollars
}

export type DealsQuery = {
  // The store as asked, and as earnrate resolved it.
  names: readonly string[]
  merchant: Pick<MerchantResolution, 'merchantId' | 'source'>
  held: ReadonlySet<string>
  today: string
  pickId?: string | null
  amount?: number | null
  channel?: Channel | null
}

// "Barnes & Noble" and "barnes and noble" as one run of letters.
const squeezed = (name: string) =>
  storeKey(name)
    .replace(/&/g, ' and ')
    .replace(/\band\b|^the /g, '')
    .replace(/[^a-z0-9+]/g, '')

// Only the same store counts: the same name, or two names that are each
// exactly the same earnrate merchant's. A merchant's aliases can hold brands
// under it ("Epcot", "Le Meridien"), where a parent's deal may not be good,
// so one of the two names must begin the other, and a hotel's must be equal.
// A longer name earnrate doesn't list and a kind of place never match.
function storeMatcher(catalog: Catalog, query: DealsQuery) {
  const { merchantId, source } = query.merchant
  if (source === 'category') return () => false
  const asked = query.names.map(storeKey).filter((n) => n !== '')
  const found =
    merchantId === null ? undefined : findMerchant(catalog, merchantId)
  const own = new Set(
    found && found.category !== 'travel.hotels'
      ? [found.name, ...found.aliases].map(storeKey)
      : [],
  )
  const exact = asked.filter((n) => own.has(n)).map(squeezed)
  return (store: string) => {
    const name = storeKey(store)
    if (asked.includes(name)) return true
    if (exact.length === 0 || !own.has(name)) return false
    const mine = squeezed(name)
    return (
      exact.some((n) => n.startsWith(mine) || mine.startsWith(n)) &&
      resolveMerchant(catalog, store, null).merchantId === merchantId
    )
  }
}

const endOrder = (deal: SavedDeal) => deal.ends?.date ?? '9999-12-31'
export const byEnd = (a: SavedDeal, b: SavedDeal) =>
  endOrder(a).localeCompare(endOrder(b)) ||
  a.store.localeCompare(b.store) ||
  a.key.localeCompare(b.key)

// The picked card's first, then added ones, then the rest.
export function dealsAt(
  catalog: Catalog,
  file: DealsFile,
  query: DealsQuery,
): DealHere[] {
  const { held, today, pickId = null, amount = null, channel = null } = query
  const matches = storeMatcher(catalog, query)
  return file.deals
    .flatMap((deal): DealHere[] => {
      if (deal.hidden || !held.has(deal.cardId) || !matches(deal.store))
        return []
      const state = dealState(deal, today)
      if (state === 'gone') return []
      const otherWay = !agree(deal.channel, channel)
      return [
        {
          deal,
          state,
          added: isAdded(deal),
          onPick: deal.cardId === pickId,
          otherWay,
          short:
            amount !== null && deal.minimum !== null && amount < deal.minimum,
          dollars:
            state === 'had' || otherWay ? null : dealDollars(deal, amount),
        },
      ]
    })
    .sort(
      (a, b) =>
        Number(a.state === 'had') - Number(b.state === 'had') ||
        Number(a.otherWay) - Number(b.otherWay) ||
        Number(b.onPick) - Number(a.onPick) ||
        Number(b.added) - Number(a.added) ||
        byEnd(a.deal, b.deal),
    )
}

// Everything a ranked card brings on the purchase: its rate, a spend bonus
// this purchase reaches and a statement credit it pays.
export const cardEarns = (
  r: Pick<RankedCard, 'earned' | 'milestoneBonus' | 'credit'>,
): number | null =>
  r.earned === null
    ? null
    : r.earned + (r.milestoneBonus?.dollars ?? 0) + (r.credit?.dollars ?? 0)

// A deal certain enough to go above the pick: added, seen lately, not ended,
// at this store, with dollars that alone are more than all any ranked card
// earns, so its card is ahead even if it earned nothing else.
export function sureDeal(
  here: readonly DealHere[],
  at: {
    today: string
    pickId: string | null
    ranked: readonly Pick<
      RankedCard,
      'cardId' | 'earned' | 'milestoneBonus' | 'credit'
    >[]
    // The pick is there for a welcome bonus, or its card is working on one.
    forBonus: boolean
    // Abroad, booked through another site, or paid with something `ranked`
    // doesn't count.
    uncounted: boolean
  },
): (DealHere & { dollars: number }) | null {
  if (at.pickId === null || at.forBonus || at.uncounted) return null
  const earns = at.ranked.map(cardEarns)
  if (earns.length === 0 || earns.includes(null)) return null
  const most = Math.max(...earns.map((n) => n ?? 0))
  const taken = new Set(at.ranked.map((r) => r.cardId))
  const sure = here.filter(
    (h): h is DealHere & { dollars: number } =>
      h.added &&
      h.state === 'current' &&
      !h.otherWay &&
      !h.onPick &&
      taken.has(h.deal.cardId) &&
      h.deal.endsText === null &&
      h.deal.seen <= at.today &&
      daysBetween(h.deal.seen, at.today) <= DEAL_CURRENT_DAYS &&
      h.dollars !== null &&
      h.dollars > most + EPSILON,
  )
  // The pick's own added deals count for it; one whose dollars aren't known
  // could be the better of the two.
  const own = here.filter(
    (h) => h.onPick && h.added && h.state === 'current' && !h.otherWay,
  )
  if (own.some((h) => h.dollars === null && !h.short)) return null
  const ownDollars = own.reduce((sum, h) => sum + (h.dollars ?? 0), 0)
  return (
    sure
      .filter((h) => h.dollars > ownDollars + most + EPSILON)
      .sort((a, b) => b.dollars - a.dollars || byEnd(a.deal, b.deal))[0] ?? null
  )
}

// ---------------------------------------------------------------------------
// Words

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// "Ends today", "Ends Fri", "Ends Jan 30", "9 days left".
export function dealEnds(deal: SavedDeal, today: string): string | null {
  if (deal.ends === null) return null
  const { date, counted } = deal.ends
  const days = daysBetween(today, date)
  if (days <= 0) return 'Ends today'
  if (days === 1) return 'Ends tomorrow'
  if (counted) return `${String(days)} days left`
  if (days < 7)
    return `Ends ${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? ''}`
  const day = monthDay(date.slice(5))
  return days < 330 ? `Ends ${day}` : `Ends ${day}, ${date.slice(0, 4)}`
}

export const dealBack = (d: SavedDeal) =>
  d.reward === null ? d.amount : back(d.reward)

const back = (r: DealReward) =>
  `${r.kind === 'percent' ? pct(r.percent) : money(r.dollars)} back`

const capWords = (d: SavedDeal) =>
  d.cap === null
    ? ''
    : `, up to ${money(d.cap)}${d.reward?.kind === 'dollars' ? ' total' : ''}`

// "$20 back on $100", "10% back, up to $50", or the page's own words.
export const dealAmount = (d: SavedDeal): string =>
  d.reward === null
    ? d.amount
    : `${back(d.reward)}${d.minimum === null ? '' : ` on ${money(d.minimum)}`}${capWords(d)}`

// "a 7% back deal", "an 8% back deal", "an $80 back deal".
const aBack = (r: DealReward) =>
  r.kind === 'dollars'
    ? `${aMoney(r.dollars)} back`
    : `${/^(?:8|11|18)/.test(pct(r.percent)) ? 'an' : 'a'} ${back(r)}`

// "10% back with U.S. Bank Cash+", "10% back, up to $50, with …".
export const dealWith = (d: SavedDeal, card: string) =>
  `${dealAmount(d)}${d.reward === null || d.cap !== null ? ',' : ''} with ${card}`

const plusDeal = (d: SavedDeal) =>
  d.reward === null || d.minimum !== null
    ? `Plus a deal: ${dealAmount(d)}`
    : `Plus ${aBack(d.reward)} deal${capWords(d)}`

// "The 10% deal", "The $5 deal".
const theDeal = (d: SavedDeal) =>
  d.reward === null
    ? 'The deal'
    : `The ${d.reward.kind === 'percent' ? pct(d.reward.percent) : money(d.reward.dollars)} deal`

export const channelOnly = (d: SavedDeal) =>
  d.channel === null
    ? null
    : d.channel === 'online'
      ? 'Online only'
      : 'In store only'

export type DealWords = {
  title: string
  status: 'Added' | null // the word drawn in green at the start of `sub`
  sub: string
  // With an amount, what the deal pays on it, apart from the card's own
  // dollars. One not added yet reads as something still to come.
  pays: string | null
  open: string | null // "Open Chase"
  addedButton: string | null
  hideButton: string | null
  worked: string // for How this is worked out
}

export function dealWords(
  here: DealHere,
  at: {
    card: string
    today: string
    // The pick's rate as shown ("3%"), or null when it isn't one.
    rate: string | null
  },
): DealWords {
  const { deal, dollars } = here
  const bank = DEAL_BANKS[deal.bank]
  const worked = workedWords(here, at)
  if (here.state === 'had')
    return {
      title:
        deal.reward === null
          ? `Had a deal on ${monthDay(deal.seen.slice(5))}: ${deal.amount}`
          : `Had ${dealAmount(deal)} on ${monthDay(deal.seen.slice(5))}`,
      status: null,
      sub: `With ${at.card}. See if it's still there.`,
      pays: null,
      open: `Open ${bank}`,
      addedButton: null,
      hideButton: null,
      worked,
    }
  const facts = [
    here.short && deal.minimum !== null ? `Needs ${money(deal.minimum)}` : null,
    channelOnly(deal),
    dealEnds(deal, at.today),
  ].filter((x) => x !== null)
  const first =
    deal.pageAdded === false
      ? `Add it in ${bank} first`
      : `Check it's added in ${bank}`
  const pays =
    dollars === null || deal.reward?.kind !== 'percent'
      ? null
      : here.added
        ? `${money(dollars)} back on this purchase`
        : `Would be ${money(dollars)} back`
  return {
    title:
      here.onPick && !here.otherWay ? plusDeal(deal) : dealWith(deal, at.card),
    status: here.added ? 'Added' : null,
    sub: here.added
      ? ['Added', ...facts].join(' · ')
      : `${[first, ...facts].join('. ')}.`,
    pays,
    open: here.added ? null : `Open ${bank}`,
    addedButton: here.added ? null : 'I added it',
    hideButton: here.added ? 'Hide deal' : null,
    worked,
  }
}

const notShown = (d: SavedDeal) =>
  [
    d.reward?.kind === 'dollars' && d.minimum === null ? 'a minimum' : null,
    d.reward?.kind === 'percent' && d.cap === null ? 'a limit' : null,
    d.ends === null && d.endsText === null ? 'an end date' : null,
  ].filter((x) => x !== null)

function workedWords(
  here: DealHere,
  at: { card: string; rate: string | null },
): string {
  const { deal } = here
  const bank = DEAL_BANKS[deal.bank]
  const day = monthDay(deal.seen.slice(5))
  const missing = notShown(deal)
    .map((x, i) => (i === 0 ? x : x.replace(/^an? /, '')))
    .join(' or ')
  const page = here.onPick ? `this card's ${bank} page` : `your ${at.card} page`
  return [
    `${theDeal(deal)} isn't counted in ${at.rate === null ? 'the rate' : `the ${at.rate}`}.`,
    here.state === 'had'
      ? `It was on ${page} on ${day}.`
      : `It's on ${page}, read ${day}.`,
    ...(here.state === 'had'
      ? []
      : [
          ...(deal.personAdded && deal.pageAdded !== true
            ? ['You marked it added.']
            : []),
          ...(missing === ''
            ? []
            : [
                `${possessive(bank)} list doesn't show ${missing}, so check it ${here.added ? `in ${bank}` : 'when you add it'}.`,
              ]),
          ...(deal.endsText === null
            ? []
            : [`For its end, the page says “${deal.endsText}”.`]),
          ...(deal.unclear ? ['Check its terms too.'] : []),
        ]),
  ].join(' ')
}

export const WITH_DEAL = 'With your deal'
export const WITHOUT_DEAL = 'Without the deal'

// The deal in the pick's place, over the pick without it.
export function sureDealWords(
  sure: DealHere & { dollars: number },
  at: { card: string; pick: string; amount: number; today: string },
): { figure: string; line: string; worked: string } {
  const { deal, dollars } = sure
  const facts = [
    'Added',
    ...(deal.reward?.kind === 'percent' ? [dealAmount(deal)] : []),
    ...(deal.minimum === null
      ? []
      : [`${money(at.amount)} meets the ${money(deal.minimum)} minimum`]),
    channelOnly(deal),
    dealEnds(deal, at.today),
  ].filter((x) => x !== null)
  return {
    figure: `${money(dollars)} back`,
    line: `${facts.join('. ')}.`,
    worked: [
      `${at.card} goes first because its ${money(dollars)} deal alone is more than ${at.pick} earns on ${money(at.amount)}.`,
      `It's on your ${at.card} page, read ${monthDay(deal.seen.slice(5))}.`,
      ...(deal.personAdded && deal.pageAdded !== true
        ? ['You marked it added.']
        : []),
    ].join(' '),
  }
}
