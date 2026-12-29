// A big expense as a list of purchases, for earnrate.dev's
// /welcome-offers/<event> pages and the iPhone app's big-purchase screen.
// Each purchase is resolved to earnrate's stores and categories and ranked
// the way the /best/ pages rank them; purchases ranked alike share one
// ranking. A new event is a new entry in LIFE_EVENTS; every sentence about
// a purchase comes from the store, category or card data. Node-free.
import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import { findMerchant } from '../merchants/resolve.ts'
import { EPSILON } from './compare.ts'
import { rateEnd } from './named-companies.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  type ExploreEntry,
  type ExploreOptions,
  type Exploration,
} from './explore.ts'
import { TRANSFER_VALUES } from './fee-worth.ts'
import {
  capitalize,
  categoryAs,
  categoryPhrase,
  categoryPurchases,
  categoryReadsOn,
  inOrder,
  midSentence,
  num,
  pct,
  shortCardName,
  shortDate,
} from './text.ts'

// One purchase: a store (or several of one kind) earnrate has, a category,
// or neither, when earnrate has no category for it and it counts as
// everything else (`kind` names it: "bridal shops").
export type PurchaseLine = {
  label: string
  merchants?: string[]
  category?: string
  kind?: string
}

// Words whose sentences in card rules' notes a page gathers: what each
// card's terms say about caterers, gift cards or insurance.
export type TermsWord = { word: string; what: string }

export type LifeEvent = {
  slug: string
  name: string // the hub's link: "Wedding"
  h1: string
  titles: string[] // longest first
  descriptions: string[]
  lines: PurchaseLine[]
  terms?: TermsWord[]
  // Rankings also at transfer value, and the card travel sites' rates.
  travel?: boolean
  // Business cards too, for a bill a business may pay.
  business?: boolean
  // Paid through the IRS's card processors: their fees (the pages'
  // taxes.ts, from data/tax-payments.yaml), and offers counted after the
  // fee on their minimum. The iPhone app leaves such an event out, since
  // the processors' fees stay out of the catalog.
  taxes?: boolean
  related?: string[] // other events' slugs to name first
}

export const LIFE_EVENTS: LifeEvent[] = [
  {
    slug: 'wedding',
    name: 'Wedding',
    h1: 'Best credit cards for wedding expenses',
    titles: ['Best credit cards for wedding expenses'],
    descriptions: [
      'Which card earns the most on rings, the dress, the caterer, the venue and the honeymoon, how each bill codes, and which welcome offers your budget unlocks.',
      'Which card earns the most on each wedding bill, how each codes, and which welcome offers your budget unlocks.',
    ],
    lines: [
      {
        label: 'Engagement and wedding rings',
        merchants: ['kay-jewelers', 'zales', 'jared', 'tiffany'],
      },
      { label: 'Wedding dress', category: 'clothing' },
      { label: 'Tux or suit', merchants: ['mens-wearhouse'] },
      { label: 'Photographer', kind: 'photographers' },
      { label: 'Florist', kind: 'florists' },
      { label: 'Caterer', category: 'caterers' },
      { label: 'Venue', kind: 'wedding venues' },
      { label: 'Honeymoon flights', category: 'travel.flights' },
      { label: 'Honeymoon hotels', category: 'travel.hotels' },
    ],
    terms: [{ word: 'caterer', what: 'caterers' }],
    related: ['travel'],
  },
  {
    slug: 'holiday-shopping',
    name: 'Holiday shopping',
    h1: 'Best credit cards for holiday shopping',
    titles: ['Best credit cards for holiday shopping'],
    descriptions: [
      'Which card earns the most at department stores, Amazon, electronics, clothing and toy stores, what card terms say about gift cards, and which welcome offers your spending unlocks.',
      'Which card earns the most on holiday gifts, what card terms say about gift cards, and which welcome offers your spending unlocks.',
    ],
    lines: [
      { label: 'Department stores', category: 'department_store' },
      { label: 'Amazon', merchants: ['amazon'] },
      { label: 'Other online shopping', category: 'online_retail' },
      { label: 'Electronics', category: 'electronics' },
      { label: 'Clothing', category: 'clothing' },
      { label: 'Toy stores', category: 'toy_store' },
    ],
    terms: [{ word: 'gift card', what: 'gift cards' }],
  },
  {
    slug: 'insurance-premiums',
    name: 'Insurance premiums',
    h1: 'Best credit card for paying insurance premiums',
    titles: ['Best credit card for paying insurance premiums'],
    descriptions: [
      'Insurance has no bonus category: which cards earn the most on auto, home, renters and malpractice premiums, what card terms say about insurance, and which welcome offers a premium unlocks.',
      'Which cards earn the most on insurance premiums, what card terms say about insurance, and which welcome offers a premium unlocks.',
    ],
    lines: [
      { label: 'Auto insurance, billed every 6 months', category: 'insurance' },
      { label: 'Homeowners insurance', category: 'insurance' },
      { label: 'Renters insurance', category: 'insurance' },
      {
        label: 'Professional liability (malpractice) insurance',
        category: 'insurance',
      },
    ],
    terms: [{ word: 'insurance', what: 'insurance' }],
    business: true,
  },
  {
    slug: 'moving',
    name: 'Moving',
    h1: 'Best credit cards for moving and furnishing a home',
    titles: [
      'Best credit cards for moving and furnishing a home',
      'Best credit cards for moving',
    ],
    descriptions: [
      'Which card earns the most on movers, a moving truck, furniture, home improvement and electronics, how each codes, and which welcome offers the move unlocks.',
      'Which card earns the most on each moving bill, how each codes, and which welcome offers the move unlocks.',
    ],
    lines: [
      { label: 'Movers', kind: 'moving companies' },
      {
        label: 'Moving truck',
        merchants: ['u-haul', 'penske-truck-rental', 'budget-truck-rental'],
      },
      { label: 'Furniture stores', category: 'furniture' },
      { label: 'Furniture online', merchants: ['wayfair'] },
      { label: 'Home improvement', category: 'home_improvement' },
      { label: 'Electronics', category: 'electronics' },
    ],
  },
  {
    slug: 'travel',
    name: 'A big trip',
    h1: 'Best credit cards for a big trip',
    titles: [
      'Best credit cards for a big trip or honeymoon',
      'Best credit cards for a big trip',
    ],
    descriptions: [
      'Which card earns the most on flights, hotels, car rentals and cruises, booked directly or through a card’s travel site, with points at transfer value, and which welcome offers the trip unlocks.',
      'Which card earns the most on flights, hotels, car rentals and cruises, with points at transfer value, and which welcome offers the trip unlocks.',
    ],
    lines: [
      { label: 'Flights', category: 'travel.flights' },
      { label: 'Hotels', category: 'travel.hotels' },
      { label: 'Car rentals', category: 'travel.car_rental' },
      { label: 'Cruises', category: 'travel.cruise' },
    ],
    travel: true,
  },
  {
    slug: 'taxes',
    name: 'Taxes',
    h1: 'Paying taxes with a credit card for a sign-up bonus',
    titles: [
      'Pay taxes with a credit card for a sign-up bonus',
      'Paying taxes with a credit card',
    ],
    descriptions: [
      "What the IRS's card processors charge, which welcome offers a tax payment unlocks, what each is worth after the fee, and the best card past the minimum.",
      "What the IRS's card processors charge, which welcome offers a tax payment unlocks and what each is worth after the fee.",
    ],
    lines: [
      {
        label: 'Federal tax due with your return',
        category: 'government.taxes',
      },
      { label: 'Estimated tax payments', category: 'government.taxes' },
      { label: 'State and property taxes', category: 'government.taxes' },
    ],
    taxes: true,
  },
]

// How many cards each purchase's ranking shows.
export const RANKED = 3

export type ResolvedLine = {
  line: PurchaseLine
  category: string
  merchants: Merchant[]
}

export function resolveLine(
  catalog: Catalog,
  line: PurchaseLine,
): ResolvedLine {
  const merchants = (line.merchants ?? []).map((id) => {
    const m = findMerchant(catalog, id)
    if (!m) throw new Error(`${line.label}: no store ${id}`)
    return m
  })
  const category = merchants[0]?.category ?? line.category ?? 'other'
  if (!catalog.categories.some((c) => c.id === category))
    throw new Error(`${line.label}: no category ${category}`)
  return { line, category, merchants }
}

const query = (r: ResolvedLine, date: string) => ({
  merchant: r.merchants[0]?.name ?? null,
  category: r.merchants.length > 0 ? null : r.category,
  amount: null,
  channel: null,
  date,
})

// Purchases ranked alike share one ranking.
export type EventGroup = {
  key: string
  title: string // "Everything else", "Amazon"
  own: boolean // a store with its own ranking, not its category's
  phrase: string // for sentences: "on everything else", "at Amazon"
  categories: string[]
  lines: ResolvedLine[]
  personal: Exploration
  transfer: Exploration | null
  business: Exploration | null
}

// A kind of travel counts each card's own travel site, as /best/ does.
const OPTIONS: ExploreOptions = {
  filters: ALL_PERSONAL_CARDS,
  memberships: [],
  valuations: {},
  travelSites: true,
}

// The top cards, leaving out any whose rule here isn't confirmed yet.
export function shownEntries(catalog: Catalog, r: Exploration): ExploreEntry[] {
  return r.ranked
    .filter(
      (e) =>
        catalog.cards
          .find((c) => c.id === e.cardId)
          ?.rules.find((x) => x.id === e.matchedRule)?.unverified === undefined,
    )
    .slice(0, RANKED)
}

const rankingKey = (catalog: Catalog, r: Exploration | null) =>
  r === null
    ? ''
    : shownEntries(catalog, r)
        .map(
          (e) =>
            `${e.cardId}:${num(e.effectiveReturnPct)}:${e.through?.merchantId ?? ''}`,
        )
        .join(',')

export const categoryName = (catalog: Catalog, id: string) =>
  catalog.categories.find((c) => c.id === id)?.name ?? id

const categoryOn = (catalog: Catalog, id: string) =>
  `${id === 'other' || categoryReadsOn(catalog, id) ? 'on' : 'at'} ${categoryPhrase(catalog, id)}`

export function eventGroups(
  catalog: Catalog,
  today: string,
  event: LifeEvent,
): { resolved: ResolvedLine[]; groups: EventGroup[] } {
  const resolved = event.lines.map((l) => resolveLine(catalog, l))
  const groups: EventGroup[] = []
  for (const r of resolved) {
    const q = query(r, today)
    const personal = exploreCards(catalog, q, OPTIONS)
    const transfer = event.travel
      ? exploreCards(catalog, q, { ...OPTIONS, valuations: TRANSFER_VALUES })
      : null
    const business = event.business
      ? exploreCards(catalog, q, {
          ...OPTIONS,
          filters: { ...ALL_PERSONAL_CARDS, business: true },
        })
      : null
    const key = [personal, transfer, business]
      .map((x) => rankingKey(catalog, x))
      .join('|')
    // A store ranked unlike its category is named; otherwise the category.
    const merchant = r.merchants.length === 1 ? r.merchants[0] : undefined
    const own =
      merchant !== undefined &&
      rankingKey(catalog, personal) !==
        rankingKey(
          catalog,
          exploreCards(
            catalog,
            { ...q, merchant: null, category: r.category },
            OPTIONS,
          ),
        )
    const same = groups.find((g) => g.key === key && !g.own && !own)
    if (same) {
      same.lines.push(r)
      if (!same.categories.includes(r.category)) {
        same.categories.push(r.category)
        same.title = inOrder(
          same.categories.map((c, i) =>
            i === 0
              ? categoryName(catalog, c)
              : midSentence(categoryName(catalog, c)),
          ),
        )
        same.phrase = inOrder(
          same.categories.map((c) => categoryOn(catalog, c)),
        )
      }
      continue
    }
    groups.push({
      key,
      title: own ? merchant.name : categoryName(catalog, r.category),
      own,
      phrase: own ? `at ${merchant.name}` : categoryOn(catalog, r.category),
      categories: [r.category],
      lines: [r],
      personal,
      transfer,
      business,
    })
  }
  return { resolved, groups }
}

// The day a time-limited rate (a rotating quarter, a promo) ends, so a page
// people plan months ahead with never presents it as lasting.
export function rateEnds(catalog: Catalog, e: ExploreEntry): string | null {
  const card = catalog.cards.find((c) => c.id === e.cardId)
  const end = rateEnd(card, e.matchedRule)
  return end === null ? null : shortDate(end)
}

// " via Citi Travel" after a rate that needs the site, else nothing.
export const viaSite = (e: Pick<ExploreEntry, 'through'> | null | undefined) =>
  e?.through ? ` via ${e.through.site}` : ''

// For a sentence naming cards that tie: their one site, "travel sites" for
// several, nothing when any of them earns it booked direct.
export function viaSites(tied: Pick<ExploreEntry, 'through'>[]): string {
  if (tied.length === 0 || tied.some((e) => !e.through)) return ''
  const sites = new Set(tied.map((e) => e.through?.site))
  return sites.size === 1 ? viaSite(tied[0]) : ' via travel sites'
}

// What a sentence wraps around the words it's built from: escaped HTML and
// a bold card name on the pages, the plain words in the app.
export type Marks = {
  text: (s: string) => string
  strong: (s: string) => string
}

export const PLAIN_MARKS: Marks = { text: (s) => s, strong: (s) => s }

const shortOf = (catalog: Catalog, id: string) =>
  shortCardName(catalog.cards.find((c) => c.id === id)?.name ?? id)

// "the Citi Double Cash and 3 more earn 2%"
export function bestText(
  catalog: Catalog,
  entries: ExploreEntry[],
  marks: Marks,
): string {
  const [top] = entries
  if (!top) return 'no card earns a bonus'
  const tied = entries.filter(
    (e) => Math.abs(e.effectiveReturnPct - top.effectiveReturnPct) < EPSILON,
  )
  const name = marks.strong(marks.text(shortOf(catalog, top.cardId)))
  const ends = rateEnds(catalog, top)
  const rate = `${pct(top.effectiveReturnPct)}${marks.text(viaSites(tied))}${ends === null ? '' : ` through ${ends}`}`
  return tied.length === 1
    ? `the ${name} earns ${rate}`
    : tied.length === 2
      ? `the ${name} and ${marks.text(shortOf(catalog, tied[1]?.cardId ?? ''))} earn ${rate}`
      : `the ${name} and ${String(tied.length - 1)} more earn ${rate}`
}

// The event's answer: where most of its purchases code and the card that
// earns the most there, then the next two rankings.
export function eventAnswer(
  catalog: Catalog,
  resolved: ResolvedLine[],
  groups: EventGroup[],
  marks: Marks,
): string {
  const best = (g: EventGroup) =>
    bestText(catalog, shownEntries(catalog, g.personal), marks)
  const biggest = [...groups].sort((a, b) => b.lines.length - a.lines.length)
  const [main, ...rest] = biggest
  const lead =
    main === undefined
      ? ''
      : main.own || main.categories.length > 1 || main.lines.length === 1
        ? `${capitalize(marks.text(main.phrase))}, ${best(main)}.`
        : `${main.lines.length === resolved.length ? `All ${String(resolved.length)}` : `${String(main.lines.length)} of these ${String(resolved.length)}`} ${main.lines.length === 1 ? `counts ${marks.text(categoryAs(catalog, main.categories[0] ?? 'other'))}` : `count as ${marks.text(categoryPurchases(catalog, main.categories[0] ?? 'other'))}`}, where ${best(main)}.`
  const others = rest
    .slice(0, 2)
    .map((g) => `${marks.text(g.phrase)}, ${best(g)}`)
  return `${lead}${others.length === 0 ? '' : ` ${capitalize(others.join('; '))}.`}`
}

// Each purchase, what it counts as, and the card that earns the most there.
export type CodingRow = {
  resolved: ResolvedLine
  category: string // its name
  top: ExploreEntry | null
  ends: string | null // the day the top card's rate ends
}

export function codingRows(
  catalog: Catalog,
  resolved: ResolvedLine[],
  groups: EventGroup[],
): CodingRow[] {
  return resolved.map((r) => {
    const g = groups.find((x) => x.lines.includes(r))
    const top = g ? (shownEntries(catalog, g.personal)[0] ?? null) : null
    return {
      resolved: r,
      category: categoryName(catalog, r.category),
      top,
      ends: top === null ? null : rateEnds(catalog, top),
    }
  })
}

// How each store line codes, with the store's own note where it has one:
// "Moving truck: U-Haul, Penske and Budget usually count as car rentals."
export function storeCodingNotes(
  catalog: Catalog,
  resolved: ResolvedLine[],
  marks: Marks & { store: (m: Merchant) => string },
): string[] {
  return resolved.flatMap((r) => {
    const m = r.merchants
    if (m.length === 0) return []
    const names = m.map((x) => marks.store(x))
    // A store's note describes that one store; under a list of several it
    // reads as if it were about all of them.
    const notes =
      m.length === 1
        ? [m[0]?.note, m[0]?.ambiguity?.note].filter((n) => n !== undefined)
        : []
    return [
      `${marks.text(r.line.label)}: ${inOrder(names)} usually ${m.length === 1 ? 'counts' : 'count'} ${marks.text(categoryAs(catalog, r.category))}.${notes.map((n) => ` ${marks.text(n)}`).join('')}`,
    ]
  })
}

// Purchases earnrate has no category for, in one line.
export function noCategoryNote(
  catalog: Catalog,
  resolved: ResolvedLine[],
  marks: Marks,
): string | null {
  const kinds = [
    ...new Set(resolved.flatMap((r) => (r.line.kind ? [r.line.kind] : []))),
  ]
  return kinds.length === 0
    ? null
    : `earnrate has no category for ${marks.text(inOrder(kinds, 'or'))}, so ${kinds.length === 1 && resolved.every((r) => r.line.kind !== undefined) ? `each counts ${marks.text(categoryAs(catalog, 'other'))}` : `they count as ${marks.text(categoryPurchases(catalog, 'other'))}`} here.`
}
