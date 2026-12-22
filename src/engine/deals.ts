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
  // Null when the amount itself can't be read for certain.
  reward: RewardSchema.nullable(),
  minimum: Dollars.nullable(),
  cap: Dollars.nullable(),
  // Some of the amount or terms isn't in the fields above, so the deal is
  // shown as written, gives no dollars and never leads.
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

// Only the person's word says it's added, so they can take it back.
export const isMarkedAdded = (deal: SavedDeal) =>
  deal.personAdded && deal.pageAdded !== true

// ---------------------------------------------------------------------------
// Reading an amount, its terms and its end date

// NFKC makes digits of footnote marks and fractions ("$10¹" reads $101), so
// those stay as they are, which no phrase below understands.
const plain = (text: string) =>
  text
    .replace(/\P{No}+/gu, (run) => run.normalize('NFKC'))
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()

// A deal's figures count only when every word of its amount and terms is part
// of a phrase below. Keep it that way: add a phrase that's understood, never
// a list of words to look out for. Anything left over makes the deal unclear.
const FIGURE = String.raw`\$ ?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?![\d.,]*\d|[a-z%])`
const SPENT = String.raw`${FIGURE}\+?`
const BACK = String.raw`(?:cash ?back|back)`
const GET = String.raw`(?:to )?(?:(?:earn|get|receive) )?(?:an? )?(?:(?:extra|additional) )?`
const CREDITED = String.raw`(?: (?:as|in) (?:an? )?(?:statement credits?|cash back))?`
const UP_TO = String.raw`(?:up to|max(?:imum)?(?: of)?)(?: a (?:total|maximum) of)?`
const BUY = String.raw`(?:purchase|transaction|order)`
const OFFER = String.raw`(?:(?:this )?(?:offer|deal) )?(?:is )?`
const DATE = String.raw`(\d{1,2}\/\d{1,2}(?:\/(?:\d{4}|\d{2}))?|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?)`
const only = (way: string) =>
  String.raw`${OFFER}(?:(?:valid )?(?:for |on )?${way}(?: ${BUY}s?)? only|(?:only valid|valid only|only)(?: (?:for|on))?(?: ${BUY}s?(?: made)?)? ${way}(?: ${BUY}s?)?)`
const IN_STORE = String.raw`in[- ]stores?`

type Phrase =
  | 'start'
  | 'spend'
  | 'minimum'
  | 'percent'
  | 'percent-on' // "on purchases": a limit after it could be on spending
  | 'dollars'
  | 'cap'
  | 'times'
  | 'way'
  | 'ends'
type Way = 'online' | 'in_store' | 'both'
type Said = {
  minimums: number[]
  rewards: DealReward[]
  caps: number[]
  totals: number[] // of a deal in dollars that can be used several times
  ways: Way[]
  ends: string[]
}
type Shape = {
  is: Phrase
  after: Phrase[]
  text: RegExp
  // Nothing may follow it in its sentence.
  last?: boolean
  says?: (said: Said, first: string, second: string | undefined) => void
}

const shape = (
  is: Phrase,
  after: Phrase[],
  text: string,
  says?: Shape['says'],
  last = false,
): Shape => ({
  is,
  after,
  text: new RegExp(`${text}(?=$|[ ,()])`, 'y'),
  last,
  ...(says && { says }),
})
const amountOf = (figure: string) => Number(figure.replace(/,/g, ''))
const ANY: Phrase[] = [
  'start',
  'spend',
  'minimum',
  'percent',
  'percent-on',
  'dollars',
  'cap',
  'times',
  'way',
  'ends',
]
const REWARDS: Phrase[] = ['percent', 'percent-on', 'dollars']
const minimum: Shape['says'] = (said, n) => said.minimums.push(amountOf(n))
const cap: Shape['says'] = (said, n) => said.caps.push(amountOf(n))
const dollarsBack: Shape['says'] = (said, n) =>
  said.rewards.push({ kind: 'dollars', dollars: amountOf(n) })
const percentBack: Shape['says'] = (said, n) =>
  said.rewards.push({ kind: 'percent', percent: Number(n) })
const PERCENT_BACK = String.raw`${GET}(\d{1,3}(?:\.\d{1,2})?) ?% ${BACK}${CREDITED}`

const SHAPES: Shape[] = [
  // "Spend $50 or more", "after you spend at least $50 in a single purchase"
  shape(
    'spend',
    ['start', ...REWARDS],
    String.raw`(?:(?:when|if|after|once) )?(?:you )?spend(?: (?:at least|a minimum of|a total of))? ${SPENT}(?: or more)?(?: (?:on|in) (?:(?:a|one)(?: single)? ${BUY}|one or more ${BUY}s))?`,
    minimum,
  ),
  // "by 12/1/2026", only for the spending
  shape('ends', ['spend'], `by ${DATE}`, (said, date) => said.ends.push(date)),
  // "earn 10% back", "10% cash back on purchases"
  shape(
    'percent-on',
    ['start', 'spend', 'minimum', 'ends'],
    String.raw`${PERCENT_BACK} on (?:(?:a|all|any|your) )?purchases?(?! of\b)`,
    percentBack,
  ),
  shape(
    'percent',
    ['start', 'spend', 'minimum', 'ends'],
    PERCENT_BACK,
    percentBack,
  ),
  // "get $10 back", "a $20 statement credit"
  shape(
    'dollars',
    ['start', 'spend', 'minimum', 'ends'],
    String.raw`${GET}${FIGURE} (?:${BACK}${CREDITED}|statement credit)`,
    dollarsBack,
  ),
  // "on purchases of $50 or more", "minimum purchase of $50", "$5 back on $25"
  shape(
    'minimum',
    ['start', ...REWARDS],
    String.raw`on (?:(?:a|any|your) )?(?:single )?${BUY}s? of at least ${FIGURE}`,
    minimum,
  ),
  shape(
    'minimum',
    ['start', ...REWARDS],
    String.raw`on (?:(?:a|any|your) )?(?:single )?${BUY}s? of ${FIGURE} or more`,
    minimum,
  ),
  shape(
    'minimum',
    ['start', ...REWARDS],
    String.raw`min(?:imum)? (?:spend|${BUY})(?: of| is)?:? ${FIGURE}(?: required)?`,
    minimum,
  ),
  shape(
    'minimum',
    ['start', ...REWARDS],
    String.raw`${FIGURE} min(?:imum)? (?:spend|${BUY})(?: required)?`,
    minimum,
  ),
  shape('minimum', ['dollars'], `on ${SPENT}(?: or more)?`, minimum),
  // "up to $25 back" says what it limits. "Up to $25" does only right after
  // the percent and at the end of the sentence.
  shape(
    'cap',
    ['start', 'spend', 'minimum', 'percent', 'percent-on'],
    String.raw`${UP_TO} ${FIGURE} (?:${BACK}|in cash back|(?:in )?statement credits?)`,
    cap,
  ),
  shape(
    'cap',
    ['percent'],
    String.raw`${UP_TO} ${FIGURE}(?: total| max(?:imum)?)?`,
    cap,
    true,
  ),
  // "up to 3 times (total of $30)", after what it pays each time
  shape(
    'times',
    ['dollars'],
    String.raw`up to (\d{1,2}) times(?:,? \(?(?:for )?(?:a )?total of ${FIGURE}(?: ${BACK})?\)?)?`,
    (said, times, total) => {
      const each = said.rewards.at(-1)
      if (total === undefined || each?.kind !== 'dollars') return
      // A total that isn't the sum is another kind of deal.
      if (Math.abs(Number(times) * each.dollars - amountOf(total)) > EPSILON)
        said.rewards.push({ kind: 'dollars', dollars: amountOf(total) })
      else said.totals.push(amountOf(total))
    },
    true,
  ),
  // "online or in store", "online only", "valid only on purchases made in store"
  shape(
    'way',
    ANY,
    String.raw`${OFFER}(?:valid )?(?:online (?:or|and) ${IN_STORE}|${IN_STORE} (?:or|and) online)`,
    (said) => said.ways.push('both'),
  ),
  shape('way', ANY, only('online'), (said) => said.ways.push('online')),
  shape('way', ANY, only(IN_STORE), (said) => said.ways.push('in_store')),
  // "Offer valid through 12/1/2026", "Expires Dec 1"
  shape(
    'ends',
    ANY,
    String.raw`${OFFER}(?:(?:expires|exp|ends)(?: (?:on|by))?|(?:valid|good) (?:through|thru|until)):? ${DATE}`,
    (said, date) => said.ends.push(date),
  ),
  // Harmless, and only as a whole sentence.
  shape(
    'start',
    ['start'],
    String.raw`(?:see )?(?:offer )?terms(?: and conditions)?(?: apply)?`,
    undefined,
    true,
  ),
]
const GAP = /[ ,()]*(?:and (?=.))?/y

// What one sentence says, or null when any of it isn't in a phrase above.
function readSentence(text: string): Said | null {
  const said: Said = {
    minimums: [],
    rewards: [],
    caps: [],
    totals: [],
    ways: [],
    ends: [],
  }
  const gapAt = (at: number) => {
    GAP.lastIndex = at
    return at + (GAP.exec(text)?.[0].length ?? 0)
  }
  let before: Phrase = 'start'
  let ended = false
  for (let at = gapAt(0); at < text.length;) {
    if (ended) return null
    let end: number | null = null
    for (const s of SHAPES) {
      if (!s.after.includes(before)) continue
      s.text.lastIndex = at
      const found = s.text.exec(text)
      if (found === null) continue
      s.says?.(said, found[1] ?? '', found[2])
      before = s.is
      ended = s.last ?? false
      end = s.text.lastIndex
      break
    }
    if (end === null) return null
    at = gapAt(end)
  }
  return said
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Its own store ("at Best Buy") and web address ("at bestbuy.com") say
// nothing new; anyone else's stays, and so isn't understood.
function sentences(text: string, store: string): string[] {
  const name = plain(store)
  const site = `${name.replace(/^the |[^a-z0-9]/g, '')}.com`
  const own = new RegExp(
    ` (?:at|from|with) (?:${escaped(name)}|(?:www\\.)?${escaped(site)})(?=$|[ ,();·.!])`,
    'g',
  )
  return plain(text.replace(/\n/g, ' · '))
    .replace(own, '')
    .replace(
      /\b(min|max|exp|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.(?= )/g,
      '$1',
    )
    .split(/[;·]|[.!](?=\s|$)/)
    .map((s) => s.trim())
    .filter((s) => s !== '')
}

const rewardKey = (r: DealReward) =>
  r.kind === 'percent' ? `${String(r.percent)}%` : `$${String(r.dollars)}`

export type DealTerms = Pick<
  SavedDeal,
  'reward' | 'minimum' | 'cap' | 'unclear' | 'channel' | 'ends'
>

const readAll = (text: string, store: string) =>
  sentences(text, store).map((text) => ({ text, said: readSentence(text) }))

// What talk of spending holds, in a sentence that isn't understood.
const SPEND_WORDS = /\$|\b(?:usd|dollars?|spend(?:ing)?|min(?:imum)?)\b/
// More than one purchase: "two (2) purchases", "2nd purchase", "3 times". It
// matches loosely, since a match by mistake only leaves the minimum out.
const SEVERAL = new RegExp(
  `(?:^|[ (])(?:${[
    'twice',
    String.raw`(?:[2-9]|[1-9]\d|two|three|four|five|six|seven|eight|nine|ten)(?:[ ()]+[\w-]+){0,3}[ )]+(?:purchase|transaction|time)s`,
    String.raw`(?:\d(?:nd|rd|th)|second|third|fourth|fifth)(?: [\w-]+)? (?:purchase|transaction|time)`,
  ].join('|')})\\b`,
)

// The minimum an unclear deal's terms state and its amount leaves out. Null
// when anything else the page says could be about another one.
function leftOutMinimum(deal: SavedDeal): number | null {
  const { minimum, reward } = deal
  if (!deal.unclear || minimum === null || reward === null) return null
  const inAmount = readAll(deal.amount, deal.store)
  const all = [...inAmount, ...readAll(deal.terms ?? '', deal.store)]
  if (
    inAmount.some(({ said }) => (said?.minimums.length ?? 0) > 0) ||
    all.some(
      ({ text, said }) =>
        said === null && (SPEND_WORDS.test(text) || SEVERAL.test(text)),
    ) ||
    (reward.kind === 'dollars' && reward.dollars > minimum)
  )
    return null
  const said = all.flatMap(({ said }) => said ?? [])
  const minimums = new Set(said.flatMap((s) => s.minimums))
  return minimums.size === 1 &&
    minimums.has(minimum) &&
    said
      .flatMap((s) => s.rewards)
      .every((r) => rewardKey(r) === rewardKey(reward))
    ? minimum
    : null
}

const WAY_WORDS = /\bonline\b|\bstores?\b|\bin person\b/

// The deal's figures, from its amount and terms as written on `seen`, the day
// the page was read. `channel` is the one way of buying the reader found.
export function parseTerms(
  amount: string,
  terms: string | null,
  at: { store: string; seen: string; channel?: DealTerms['channel'] },
): DealTerms {
  const inAmount = readAll(amount, at.store)
  const all = [...inAmount, ...readAll(terms ?? '', at.store)]
  const every = <T>(of: (said: Said) => T[]): T[] =>
    all.flatMap(({ said }) => (said === null ? [] : of(said)))

  const own = inAmount.flatMap(({ said }) => said?.rewards ?? [])
  const [first] = own
  const reward =
    first !== undefined &&
    inAmount.every(({ said }) => said !== null) &&
    new Set(own.map(rewardKey)).size === 1 &&
    (first.kind === 'percent'
      ? first.percent > 0 && first.percent <= 100
      : first.dollars > 0)
      ? first
      : null

  const misread = all.filter(({ said }) => said === null)
  const ways = new Set(every((s) => s.ways))
  if (at.channel && !misread.some(({ text }) => WAY_WORDS.test(text)))
    ways.add(at.channel)
  const [way] = ways

  const days = every((s) => s.ends).map((date) => parseEnds(date, at.seen))
  const over = all.some(({ text }) => OVER_SAID.test(text))
    ? parseEnds('expired', at.seen)
    : null

  const minimums = new Set(every((s) => s.minimums))
  const most = Math.max(0, ...minimums) || null
  const caps = every((s) => (reward?.kind === 'percent' ? s.caps : s.totals))
  const cap = caps.length === 0 ? null : Math.min(...caps)
  return {
    reward,
    minimum: reward === null ? null : most,
    cap: reward === null ? null : cap,
    unclear:
      reward === null ||
      misread.length > 0 ||
      minimums.size > 1 ||
      ways.size > 1 ||
      cap === 0 ||
      days.includes(null) ||
      every((s) => s.rewards).some((r) => rewardKey(r) !== rewardKey(reward)) ||
      (reward.kind === 'dollars' &&
        (every((s) => s.caps).length > 0 ||
          (most !== null && reward.dollars > most))),
    channel:
      ways.size === 1 && way !== undefined && way !== 'both' ? way : null,
    ends: days.reduce(sooner, over),
  }
}

const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec'.split('|')
const END_WORDS =
  /^(?:(?:offer|deal) )?(?:(?:expires?|expiring|exp|ends?|ending|valid|good)\b\.?:? ?)?(?:(?:on|in|through|thru|until|by)\b ?)?/
// The page says it's already over.
const OVER = /^(?:(?:this )?(?:offer|deal) )?(?:has |is )?(?:expired|ended)\b/
// The same as a sentence of the terms, which can also talk of other offers.
const OVER_SAID = new RegExp(`${OVER.source}(?: (?:on )?${DATE})?$`)
const two = (n: number) => String(n).padStart(2, '0')
const dayOf = (y: number, m: number, d: number) => {
  const day = `${String(y).padStart(4, '0')}-${two(m)}-${two(d)}`
  return isDay(day) ? day : null
}

type Ends = NonNullable<SavedDeal['ends']>
const sooner = (a: Ends | null, b: Ends | null) =>
  a === null || (b !== null && b.date < a.date) ? b : a

// A day given with no year is last year's or this one's only this lately.
const JUST_ENDED_DAYS = 90

// The last day a deal can be used, counted from the day its page was seen.
// Null when it can't be read for certain.
export function parseEnds(text: string, seen: string): Ends | null {
  if (OVER.test(plain(text))) return { date: addDays(seen, -1), counted: false }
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
  // No year: the next such day, unless it has only just passed, so "Dec 28"
  // seen on Jan 3 has ended and "7/1" seen in December is the next July.
  const from = addDays(seen, -JUST_ENDED_DAYS)
  const near = Number(seen.slice(0, 4))
  return dated(
    [near - 1, near, near + 1, near + 2]
      .flatMap((y) => dayOf(y, m, d) ?? [])
      .find((date) => date >= from) ?? null,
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
  seen: string,
): SavedDeal {
  const { ends: termsEnd, ...terms } = parseTerms(shared.amount, shared.terms, {
    store: shared.store,
    seen,
    channel: shared.channel,
  })
  const ends =
    shared.ends === null || shared.ends === ''
      ? null
      : parseEnds(shared.ends, seen)
  const own = {
    bank: share.bank,
    cardId,
    page: share.page,
    store: shared.store,
    amount: shared.amount,
    ...terms,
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
    terms: shared.terms === '' ? null : shared.terms,
    ends: sooner(ends, termsEnd),
    endsText: ends === null && shared.ends !== '' ? shared.ends : null,
    // Everything on the added page is added, unless the reader disagrees.
    pageAdded:
      share.page === 'added' ? (shared.added ?? true) || null : shared.added,
    personAdded: false,
    seen,
    hidden: false,
  }
}

const smaller = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b)

type Limits = Pick<
  SavedDeal,
  'minimum' | 'cap' | 'channel' | 'unclear' | 'ends' | 'endsText' | 'terms'
>

// Days left are counted from each read, so two can come out a day apart.
const sameEnd = (a: Ends | null, b: Ends | null) =>
  a === null ||
  b === null ||
  Math.abs(daysBetween(a.date, b.date)) <= (a.counted || b.counted ? 1 : 0)

// Every limit two readings of one deal state. What one leaves out isn't "no
// limit", and where they contradict each other the deal is unclear.
const bothLimits = (a: Limits, b: Limits): Limits => ({
  minimum: Math.max(a.minimum ?? 0, b.minimum ?? 0) || null,
  cap: smaller(a.cap, b.cap),
  channel: agree(a.channel, b.channel) ? (a.channel ?? b.channel) : null,
  unclear:
    a.unclear ||
    b.unclear ||
    !agree(a.minimum, b.minimum) ||
    !agree(a.cap, b.cap) ||
    !agree(a.channel, b.channel) ||
    !sameEnd(a.ends, b.ends),
  ends: sooner(a.ends, b.ends),
  endsText: a.endsText ?? b.endsText,
  terms: a.terms ?? b.terms,
})

// The limits of `now` with those an earlier reading stated, except an end that
// had passed when `now` was read. A page's new end takes the place of its last
// one; on an unclear deal that could be the other page's, so the sooner stays.
function limitsAfter(now: SavedDeal, before: SavedDeal): Limits {
  const samePage = now.page === before.page && !before.unclear
  const over = before.ends !== null && before.ends.date < now.seen
  return bothLimits(now, {
    ...before,
    ends: over || (samePage && now.ends !== null) ? null : before.ends,
    endsText:
      samePage && (now.ends !== null || now.endsText !== null)
        ? null
        : before.endsText,
  })
}

// Two of a share's deals can both be the one deal saved from the other page.
function byKey(deals: SavedDeal[]): SavedDeal[] {
  const one = new Map<string, SavedDeal>()
  for (const d of deals) {
    const had = one.get(d.key)
    one.set(
      d.key,
      had === undefined
        ? d
        : {
            ...had,
            ...bothLimits(had, d),
            pageAdded: had.pageAdded === d.pageAdded ? had.pageAdded : null,
          },
    )
  }
  return [...one.values()]
}

// A page can list one deal in several places. Where they differ, the reading
// that promises least. `split` holds the ones some copies call added and some
// not.
function collapse(deals: SavedDeal[]) {
  const copies = new Map<string, [SavedDeal, ...SavedDeal[]]>()
  for (const deal of deals) {
    const had = copies.get(deal.key)
    if (had === undefined) copies.set(deal.key, [deal])
    else had.push(deal)
  }
  const split = new Set<string>()
  const single = [...copies].map(([key, same]): SavedDeal => {
    const said = new Set(same.map((d) => d.pageAdded).filter((a) => a !== null))
    if (said.size > 1) split.add(key)
    const [added = null] = said
    return {
      ...same[0],
      terms: same.find((d) => d.terms !== null)?.terms ?? null,
      cap: same.map((d) => d.cap).reduce(smaller),
      unclear: same.some((d) => d.unclear),
      ends: same.map((d) => d.ends).reduce(sooner),
      endsText: same.find((d) => d.endsText !== null)?.endsText ?? null,
      pageAdded: said.size > 1 ? null : added,
    }
  })
  return { single, split }
}

// The saved deal from the same page that one only adds terms to, or leaves
// terms out of. Null unless it's the one deal for that much at that store both
// times.
function exceptTerms(
  deal: SavedDeal,
  saved: SavedDeal[],
  incoming: SavedDeal[],
): SavedDeal | null {
  const alike = (d: SavedDeal) =>
    d.page === deal.page &&
    storeKey(d.store) === storeKey(deal.store) &&
    offerKey(d) === offerKey(deal)
  const [had, ...more] = saved.filter(alike)
  const adds = <T>(before: T | null, now: T | null) =>
    before === null || before === now
  const addsTerms = (before: SavedDeal, now: SavedDeal) =>
    (before.terms === null ||
      plain(now.terms ?? '').includes(plain(before.terms))) &&
    adds(before.minimum, now.minimum) &&
    adds(before.cap, now.cap) &&
    adds(before.channel, now.channel)
  return had !== undefined &&
    more.length === 0 &&
    incoming.filter(alike).length === 1 &&
    ((addsTerms(had, deal) &&
      adds(had.ends?.date ?? null, deal.ends?.date ?? null)) ||
      addsTerms(deal, had))
    ? had
    : null
}

export type DealsMerge =
  | {
      ok: true
      deals: DealsFile
      saved: number // different deals this share holds that haven't ended
      pageSays: number | null
      full: boolean // false when it removed nothing
    }
  | {
      ok: false
      // 'share' isn't in this format or was read on no day up to today,
      // 'deals' are mostly malformed or none, 'saved' can't be read, so
      // nothing may be written over it. 'older' was read before the last read
      // of the same page.
      reason: 'share' | 'deals' | 'saved' | 'older'
    }

// A share of one card's page, read on `readOn` and saved on `today`, which can
// be days later: ends count from the first. A full read replaces that card's
// deals from that page; a partial one only adds and refreshes. Merging the
// same share twice changes nothing.
export function mergeDeals(
  saved: unknown,
  share: unknown,
  at: { cardId: string; readOn: string; today: string },
): DealsMerge {
  const file = dealsFile(saved)
  if (file === null) return { ok: false, reason: 'saved' }
  const read = ShareSchema.safeParse(share)
  const { cardId, readOn, today } = at
  if (!read.success || !isDay(today) || !isDay(readOn) || readOn > today)
    return { ok: false, reason: 'share' }
  const { bank, page, status, pageSays } = read.data

  const shared = read.data.deals.flatMap((d) => {
    const deal = SharedDealSchema.safeParse(d)
    return deal.success ? [deal.data] : []
  })
  const dropped = read.data.deals.length - shared.length
  if (dropped > shared.length || shared.length === 0)
    return { ok: false, reason: 'deals' }

  // It could bring back a deal the page has dropped since. After a partial
  // read too: `reads` no longer says there was a full one before it.
  const last = file.reads.find((r) => r.cardId === cardId && r.page === page)
  if (last !== undefined && last.day > readOn)
    return { ok: false, reason: 'older' }
  const full = status === 'full' && dropped === 0
  const { single: incoming, split } = collapse(
    shared.map((d) => toSaved(d, { bank, page }, cardId, readOn)),
  )

  const mine = file.deals.filter((d) => d.cardId === cardId)
  const others = file.deals.filter((d) => d.cardId !== cardId)
  const replaced = new Set<SavedDeal>()
  const next = incoming.flatMap((deal): SavedDeal[] => {
    const same = mine.filter(
      (d) => d.key === deal.key || (d.page !== page && sameDeal(d, deal)),
    )
    const other = same.some((d) => d.page === page)
      ? null
      : exceptTerms(deal, mine, incoming)
    const before = other === null ? same : [...same, other]
    const newer = before.filter((d) => d.seen > readOn)
    if (newer.length > 0) {
      for (const d of newer) replaced.add(d)
      return newer.map((d) => ({ ...d, ...limitsAfter(d, deal) }))
    }
    const limits = before
      .map((d) => limitsAfter(deal, d))
      .reduce(bothLimits, bothLimits(deal, deal))
    // The offers page previews a few added deals, without their terms.
    const [listed, ...more] = before.filter((d) => d.page === 'added')
    if (page === 'offers' && deal.pageAdded !== false) {
      if (listed) {
        for (const d of [listed, ...more]) replaced.add(d)
        return [
          {
            ...listed,
            ...limitsAfter(deal, listed),
            terms: listed.terms ?? deal.terms,
            seen: readOn,
            pageAdded: split.has(deal.key) ? null : listed.pageAdded,
          },
          ...more.map((d) => ({ ...d, ...limitsAfter(d, deal) })),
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
        ...limits,
        pageAdded:
          deal.pageAdded ??
          (!split.has(deal.key) && before.some((d) => d.pageAdded === true)
            ? true
            : null),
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
  const kinds = incoming.filter((d) => dealState(d, today) !== 'gone').length
  return {
    ok: true,
    deals: {
      format: DEALS_FORMAT,
      deals: byKey(deals),
      reads: [
        ...file.reads.filter((r) => r.cardId !== cardId || r.page !== page),
        { bank, cardId, page, day: readOn, full, saved: kinds, pageSays },
      ],
    },
    saved: kinds,
    pageSays,
    full,
  }
}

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
// known: a page that gives no minimum, or no cap on a percent.
export function dealDollars(
  deal: SavedDeal,
  amount: number | null,
): number | null {
  const { reward, minimum, cap, unclear } = deal
  if (reward === null || unclear || amount === null || amount <= 0) return null
  if (minimum === null || amount < minimum) return null
  if (reward.kind === 'dollars') return reward.dollars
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
  // Never part of the card's own rate or dollars. Null too when the deal is
  // for one way of buying and this purchase isn't known to be that one.
  dollars: number | null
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
export const squeezed = (name: string) =>
  storeKey(name)
    .replace(/&/g, ' and ')
    .replace(/\band\b|^the /g, '')
    .replace(/[^a-z0-9+]/g, '')

// What a business is, which its name can end in or leave out ("CVS Pharmacy").
// Any other word can name a different business of the same earnrate merchant:
// "The UPS Store" isn't UPS, "Verizon Wireless" isn't all of Verizon.
const KIND_WORDS = new Set(
  `a airline airlines airways air and auto bakery bar bbq beauty bread burger
  burgers cafe car chicken cinema cinemas club co coffee company cruise cruises
  deli donuts drug eats energy fitness food foods furniture grill grocery
  hardware insurance jewelers jewelry kitchen line lines market marketplace
  markets mexican more nursery outdoors outfitters parking parts pharmacy pizza
  pizzeria rent rental restaurant restaurants shops sports steakhouse stores
  subs supercenter supermarket supermarkets supply taco tacos tavern theaters
  theatres tools wholesale &`.split(/\s+/),
)
// The name, then without each such word at its end.
function forms(name: string): string[] {
  const words = storeKey(name).split(' ')
  const all = [squeezed(name)]
  while (words.length > 1 && KIND_WORDS.has(words.at(-1) ?? '')) {
    words.pop()
    all.push(squeezed(words.join(' ')))
  }
  return all
}
function sameName(a: string, b: string): boolean {
  const [as, bs] = [forms(a), forms(b)]
  if (as.some((form) => bs.includes(form))) return true
  const [short = '', long = ''] = [as.at(-1) ?? '', bs.at(-1) ?? ''].sort(
    (x, y) => x.length - y.length,
  )
  // A letter more is a spelling: "Tiffany's", "T.J. Max".
  return long.startsWith(short) && /^[a-z]$/.test(long.slice(short.length))
}

// Only the same store counts: the same name, or two names of one earnrate
// merchant that are the same but for the kind of business. A merchant's
// aliases can hold brands under it ("Epcot", "Le Meridien"), where a parent's
// deal may not be good, and a hotel's name must be equal. A longer name
// earnrate doesn't list and a kind of place never match.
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
  const exact = asked.filter((n) => own.has(n))
  return (store: string) => {
    const name = storeKey(store)
    if (asked.includes(name)) return true
    return (
      own.has(name) &&
      exact.some((n) => sameName(n, name)) &&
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
            state === 'had' ||
            (deal.channel !== null && deal.channel !== channel)
              ? null
              : dealDollars(deal, amount),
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
  if (own.some((h) => h.dollars === null && (!h.short || h.deal.unclear)))
    return null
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

// The bank's own words, told apart from earnrate's.
const quoted = (text: string) => `“${text}”`

// How long it lasts: a day, then an end only the page can word.
export const dealLasts = (deal: SavedDeal, today: string) =>
  [
    dealEnds(deal, today),
    deal.endsText === null
      ? null
      : quoted(deal.endsText.replace(/[\s.,;:]+$/, '')),
  ].filter((x) => x !== null)

// Added to the terms by the reader (`DealTerms.more` in DealParser.swift), so
// it isn't the bank's.
const MORE_TERMS = "More terms on the bank's page."

export function quotedTerms(terms: string): string {
  const more = terms.endsWith(MORE_TERMS)
  const own = (more ? terms.slice(0, -MORE_TERMS.length) : terms).replace(
    / · $/,
    '',
  )
  return [
    ...(own === '' ? [] : [quoted(own)]),
    ...(more ? [MORE_TERMS] : []),
  ].join(' · ')
}

// The reward as earnrate words it, or null for a deal shown as written.
const worded = (d: SavedDeal) => (d.unclear ? null : d.reward)
const asWritten = (d: SavedDeal) => d.amount.replace(/[\s.,;:]+$/, '')

export const dealBack = (d: SavedDeal) => {
  const reward = worded(d)
  return reward === null ? asWritten(d) : back(reward)
}

const back = (r: DealReward) =>
  `${r.kind === 'percent' ? pct(r.percent) : money(r.dollars)} back`

const capWords = (d: SavedDeal) =>
  d.cap === null
    ? ''
    : `, up to ${money(d.cap)}${d.reward?.kind === 'dollars' ? ' total' : ''}`

// "$20 back on $100", "10% back, up to $50", or the page's own words.
export function dealAmount(d: SavedDeal): string {
  if (worded(d) !== null)
    return `${dealBack(d)}${d.minimum === null ? '' : ` on ${money(d.minimum)}`}${capWords(d)}`
  const own = asWritten(d)
  const minimum = leftOutMinimum(d)
  return minimum === null
    ? own
    : /\bback$/i.test(own)
      ? `${own} on ${money(minimum)}`
      : `${own}, ${money(minimum)} minimum`
}

// "a 7% back deal", "an 8% back deal", "an $80 back deal".
const aBack = (r: DealReward) =>
  r.kind === 'dollars'
    ? `${aMoney(r.dollars)} back`
    : `${/^(?:8|11|18)/.test(pct(r.percent)) ? 'an' : 'a'} ${back(r)}`

// "10% back with U.S. Bank Cash+", "10% back, up to $50, with …".
export const dealWith = (d: SavedDeal, card: string) =>
  `${dealAmount(d)}${worded(d) === null || d.cap !== null ? ',' : ''} with ${card}`

const plusDeal = (d: SavedDeal) => {
  const reward = worded(d)
  return reward === null || d.minimum !== null
    ? `Plus a deal: ${dealAmount(d)}`
    : `Plus ${aBack(reward)} deal${capWords(d)}`
}

// "The 10% deal", "The $5 deal".
const theDeal = (d: SavedDeal) => {
  const reward = worded(d)
  return reward === null
    ? 'The deal'
    : `The ${reward.kind === 'percent' ? pct(reward.percent) : money(reward.dollars)} deal`
}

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
  notAddedButton: string | null // takes back "I added it"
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
        worded(deal) === null
          ? `Had a deal on ${monthDay(deal.seen.slice(5))}: ${dealAmount(deal)}`
          : `Had ${dealAmount(deal)} on ${monthDay(deal.seen.slice(5))}`,
      status: null,
      sub: `With ${at.card}. See if it's still there.`,
      pays: null,
      open: `Open ${bank}`,
      addedButton: null,
      notAddedButton: null,
      hideButton: null,
      worked,
    }
  const facts = [
    here.short && deal.minimum !== null ? `Needs ${money(deal.minimum)}` : null,
    channelOnly(deal),
    ...dealLasts(deal, at.today),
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
    notAddedButton: isMarkedAdded(deal) ? 'Not added' : null,
    hideButton: here.added ? 'Hide deal' : null,
    worked,
  }
}

// What the page leaves out. Terms that can't all be read may hold any of it.
function notShown(d: SavedDeal): string | null {
  if (d.unclear && d.terms !== null) return null
  const missing = [
    ...(d.unclear || d.minimum !== null ? [] : ['minimum']),
    ...(d.unclear || d.reward?.kind !== 'percent' || d.cap !== null
      ? []
      : ['limit']),
    ...(d.ends === null && d.endsText === null ? ['end date'] : []),
  ]
  const last = missing.pop()
  if (last === undefined) return null
  const [first = last] = missing
  return `${first === 'end date' ? 'an' : 'a'} ${missing.length === 0 ? last : `${missing.join(', ')} or ${last}`}`
}

function workedWords(
  here: DealHere,
  at: { card: string; rate: string | null },
): string {
  const { deal } = here
  const bank = DEAL_BANKS[deal.bank]
  const day = monthDay(deal.seen.slice(5))
  const missing = notShown(deal)
  const page = here.onPick ? `this card's ${bank} page` : `your ${at.card} page`
  return [
    `${theDeal(deal)} isn't counted in ${at.rate === null ? 'the rate' : `the ${at.rate}`}.`,
    here.state === 'had'
      ? `It was on ${page} on ${day}.`
      : `It's on ${page}, read ${day}.`,
    ...(here.state === 'had'
      ? []
      : [
          ...(isMarkedAdded(deal) ? ['You marked it added.'] : []),
          ...(missing === null
            ? []
            : [
                `${possessive(bank)} list doesn't show ${missing}, so check it ${here.added ? `in ${bank}` : 'when you add it'}.`,
              ]),
          ...(deal.endsText === null
            ? []
            : [`For its end, the page says ${quoted(deal.endsText)}.`]),
          ...(deal.unclear
            ? [missing === null ? 'Check its terms.' : 'Check its terms too.']
            : []),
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
      ...(isMarkedAdded(deal) ? ['You marked it added.'] : []),
    ].join(' '),
  }
}
