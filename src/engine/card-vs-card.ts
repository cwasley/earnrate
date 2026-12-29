// Two cards side by side: what each earns where, each alone for a year of
// spending, and which pairs people weigh against each other. earnrate.dev's
// /compare pages and the iPhone app's Compare screen both come from here.
// Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { EPSILON, isClose } from './compare.ts'
import { openStill } from './named-companies.ts'
import { namedOnly } from './rule-text.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  idealHolding,
  type CardFilters,
  type Exploration,
  type ExploreEntry,
} from './explore.ts'
import { TRANSFER_VALUES } from './fee-worth.ts'
import { compareOffers, type OfferPlan } from './offers.ts'
import { inEffect } from './periods.ts'
import {
  bestSimulation,
  projectedWallet,
  simulateAdditions,
  simulateWallet,
  typicalSpendLines,
  type ResolvedLine,
  type Simulation,
} from './simulate.ts'
import {
  categoryPhrase,
  categoryReadsOn,
  currencyName,
  listed,
  num,
  withWelcomeBonusText,
  wholeDollars,
} from './text.ts'
import { cardValuation, type Valuation } from './valuation.ts'
import type { MerchantResolution } from './types.ts'
import {
  categoryResolution,
  findMerchant,
  merchantFamily,
  resolvePlace,
} from '../merchants/resolve.ts'

// ---------------------------------------------------------------------------
// Which cards are compared with which.

// Comparisons people search for that the sibling rule below doesn't make:
// cards from different issuers that people weigh against each other, and
// every comparison that had search visits before (Search Console, Nov 1–12
// 2026). Either order; a pair whose card is closed or gone is skipped.
export const MATCHUPS: [string, string][] = [
  ['capital-one-venture-x', 'chase-sapphire-reserve'],
  ['amex-platinum', 'chase-sapphire-reserve'],
  ['amex-gold', 'chase-sapphire-preferred'],
  ['capital-one-venture', 'chase-sapphire-preferred'],
  ['amex-platinum', 'capital-one-venture-x'],
  ['citi-double-cash', 'wells-fargo-active-cash'],
  ['chase-freedom-unlimited', 'citi-double-cash'],
  ['amex-blue-cash-preferred', 'capital-one-savor'],
  ['chase-freedom-flex', 'discover-it-cash-back'],
  ['bank-of-america-customized-cash-rewards', 'citi-custom-cash'],
  ['amex-gold', 'capital-one-savor'],
  ['chase-sapphire-preferred', 'citi-strata-premier'],
  ['capital-one-venture-x', 'citi-strata-elite'],
  ['amex-business-gold', 'chase-ink-business-preferred'],
  ['apple-card', 'citi-double-cash'],
  ['citi-double-cash', 'robinhood-gold-card'],
  ['capital-one-savor', 'wells-fargo-autograph'],
  // Searched for.
  ['bank-of-america-customized-cash-rewards', 'chase-prime-visa'],
  ['bank-of-america-customized-cash-rewards', 'sams-club-mastercard'],
  ['bank-of-america-customized-cash-rewards', 'capital-one-savor'],
  ['amex-blue-cash-everyday', 'bank-of-america-customized-cash-rewards'],
  ['capital-one-savor', 'usbank-cash-plus'],
  ['amex-business-gold', 'amex-business-platinum'],
  ['navy-federal-cash-rewards', 'navy-federal-cash-rewards-plus'],
  ['capital-one-quicksilver', 'capital-one-savor'],
  ['chase-freedom-flex', 'chase-freedom-unlimited'],
  ['chase-ink-business-cash', 'chase-ink-business-unlimited'],
  [
    'bank-of-america-customized-cash-rewards',
    'bank-of-america-unlimited-cash-rewards',
  ],
  ['chase-freedom-flex', 'chase-freedom-rise'],
  ['citi-aadvantage-mileup', 'citi-aadvantage-platinum-select'],
]

// "<a>-vs-<b>", ids in alphabetical order.
export const compareSlug = (x: string, y: string) =>
  x < y ? `${x}-vs-${y}` : `${y}-vs-${x}`

// Cards closed to applicants and store cards get no comparison of their own.
export const comparable = (card: Card) =>
  card.only_at === undefined && card.applications_closed === undefined

const fee = (c: Card) => c.annual_fee ?? 0

// A card named for a partner rather than its issuer ("PayPal Cashback
// Mastercard", from Synchrony). Two of one issuer's partner cards whose
// names start differently are for different partners, not siblings.
function differentPartners(catalog: Catalog, x: Card, y: Card): boolean {
  const issuer = catalog.issuers.find((i) => i.id === x.issuer)
  const words = [issuer?.name ?? x.issuer, ...(issuer?.search ?? [])].map((w) =>
    w.toLowerCase(),
  )
  const namesIssuer = (c: Card) =>
    words.some((w) => c.name.toLowerCase().includes(w))
  const first = (c: Card) => c.name.split(' ')[0]?.toLowerCase()
  return !namesIssuer(x) && !namesIssuer(y) && first(x) !== first(y)
}

// The open card from the same issuer, earning the same rewards, whose annual
// fee is closest; a tie goes to the pricier card, then the first id.
export function closestSibling(
  catalog: Catalog,
  card: Card,
  open: Card[] = catalog.cards.filter(comparable),
): Card | undefined {
  return open
    .filter(
      (o) =>
        o.id !== card.id &&
        o.issuer === card.issuer &&
        o.business === card.business &&
        o.currency === card.currency,
    )
    .sort(
      (x, y) =>
        Math.abs(fee(x) - fee(card)) - Math.abs(fee(y) - fee(card)) ||
        fee(y) - fee(x) ||
        x.id.localeCompare(y.id),
    )
    .filter((o) => !differentPartners(catalog, card, o))[0]
}

// The cards a card is usually weighed against: its closest sibling, then its
// matchups, open and of its kind (business or personal).
export function comparePartners(catalog: Catalog, card: Card): Card[] {
  const open = catalog.cards.filter(comparable)
  const sibling = closestSibling(catalog, card, open)
  const matched = MATCHUPS.flatMap(([x, y]) =>
    x === card.id ? [y] : y === card.id ? [x] : [],
  ).flatMap((id) => {
    const other = open.find((c) => c.id === id)
    return other && other.business === card.business ? [other] : []
  })
  return [
    ...new Map(
      [...(sibling ? [sibling] : []), ...matched].map((c) => [c.id, c]),
    ).values(),
  ]
}

// ---------------------------------------------------------------------------
// The comparison.

export type CompareCell = {
  entry: ExploreEntry | null
  excluded: string | null // why the card can't be used there
  // For a row that stands for two kinds of purchase, the one this card's
  // rate is for ("on flights"), when it isn't the row's own.
  where?: string
}

export type CompareRow = {
  label: string // "Groceries"
  where: string // "at supermarkets", for sentences
  a: CompareCell
  b: CompareCell
  winner: 'a' | 'b' | null
  // 2 for the everyday rows every comparison has, 1 for another category,
  // 0 for a single store: what "who each card suits" leads with.
  weight: number
  // The service or store a kind of purchase is counted at (streaming).
  like?: string
}

export type CardComparison = {
  a: Card
  b: Card
  rows: CompareRow[]
  // Each card used alone for a year of the spending, best picks made (or
  // the person's own, on a card they hold).
  year: { a: Simulation; b: Simulation; spend: number }
  // What one point is counted at, in cents.
  value: { a: Valuation; b: Valuation }
  // The year again with Amex and Chase points at their transfer value,
  // when either card earns them and the person hasn't set its value.
  transfer: { a: Simulation; b: Simulation; cents: number } | null
}

// Whose comparison it is. The static pages use typicalInput; the app passes
// the saved wallet's point values, memberships and its own setup of either
// card, so a held card's picks and the credits marked used count.
export type CompareInput = {
  lines: ResolvedLine[]
  typical: boolean
  memberships: string[]
  valuations: Wallet['valuations']
  holdings: WalletCard[]
}

export const typicalInput = (catalog: Catalog): CompareInput => ({
  lines: typicalSpendLines(catalog),
  typical: true,
  memberships: [],
  valuations: {},
  holdings: [],
})

export function walletInput(
  catalog: Catalog,
  wallet: Wallet | null,
): CompareInput {
  return {
    ...typicalInput(catalog),
    memberships: wallet?.memberships ?? [],
    valuations: wallet?.valuations ?? {},
    holdings: wallet?.cards ?? [],
  }
}

type RowQuery = {
  key: string
  label: string
  where: string
  q: { merchant?: string; category?: string }
  // A second kind of purchase the row stands for: each card's cell is the
  // better of the two ("Flights & travel").
  also?: string
}

const MAX_EXTRA_ROWS = 8

const categoryWhere = (catalog: Catalog, id: string) =>
  `${categoryReadsOn(catalog, id) ? 'on' : 'at'} ${categoryPhrase(catalog, id)}`

const categoryRow = (
  catalog: Catalog,
  id: string,
  label: string,
): RowQuery => ({
  key: `c:${id}`,
  label,
  where: categoryWhere(catalog, id),
  q: { category: id },
})

const storeRow = (m: { id: string; name: string }): RowQuery => ({
  key: `m:${m.id}`,
  label: m.name,
  where: `at ${m.name}`,
  q: { merchant: m.name },
})

function fixedRows(catalog: Catalog): RowQuery[] {
  const store = (id: string): RowQuery | null => {
    const m = findMerchant(catalog, id)
    return m ? storeRow(m) : null
  }
  return [
    categoryRow(catalog, 'grocery.supermarket', 'Groceries'),
    categoryRow(catalog, 'dining', 'Dining'),
    categoryRow(catalog, 'gas', 'Gas'),
    // As the cheat sheet's rows: flights with the rest of travel, hotels
    // on their own.
    {
      ...categoryRow(catalog, 'travel', 'Flights & travel'),
      where: 'on flights and travel',
      also: 'travel.flights',
    },
    categoryRow(catalog, 'travel.hotels', 'Hotels'),
    store('amazon'),
    store('costco'),
  ].filter((r): r is RowQuery => r !== null)
}

const OTHER_ROW: RowQuery = {
  key: 'c:other',
  label: 'Everything else',
  where: 'on everything else',
  q: { category: 'other' },
}

// Rows for other categories, then stores (one per rule), where either card
// earns more than its base rate today, highest rate first.
function bonusRows(
  catalog: Catalog,
  cards: Card[],
  today: string,
  taken: Set<string>,
): RowQuery[] {
  const found = new Map<string, { row: RowQuery; rate: number }>()
  // A rule on a broader category (Freedom Flex's "grocery stores") would
  // repeat a fixed row's answer (Groceries is supermarkets).
  const takenCategories = [...taken]
    .filter((k) => k.startsWith('c:'))
    .map((k) => k.slice(2))
  const broader = (id: string) =>
    takenCategories.some((t) => t.startsWith(`${id}.`))
  for (const card of cards)
    for (const rule of card.rules) {
      if (rule.rate <= card.base_rate || !inEffect(rule, today)) continue
      if (
        namedOnly(rule) &&
        (rule.unverified !== undefined || openStill(card, rule, today))
      )
        continue
      const rows: RowQuery[] = []
      // A rate kept to named companies is a row for the first of them.
      const kinds = namedOnly(rule) ? [] : (rule.match.categories ?? [])
      for (const id of kinds) {
        if (broader(id)) continue
        const name = catalog.categories.find((c) => c.id === id)?.name
        if (name) rows.push(categoryRow(catalog, id, name))
      }
      // A rule at a card's own travel site is a rate on the kinds of travel
      // the site books, which answers about those kinds count.
      for (const id of rule.match.categories?.length
        ? []
        : siteKinds(catalog, rule.match.merchants ?? [])) {
        const name = catalog.categories.find((c) => c.id === id)?.name
        if (name) rows.push(categoryRow(catalog, id, name))
      }
      const first = (kinds.length > 0 ? [] : (rule.match.merchants ?? []))
        .map((id) => findMerchant(catalog, id))
        .find((m) => m !== undefined && m.kind !== 'booking')
      if (first) rows.push(storeRow(first))
      for (const row of rows) {
        if (taken.has(row.key)) continue
        const seen = found.get(row.key)
        if (!seen || seen.rate < rule.rate)
          found.set(row.key, { row, rate: rule.rate })
      }
    }
  return [...found.values()]
    .sort(
      (x, y) =>
        Number(x.row.key.startsWith('m:')) -
          Number(y.row.key.startsWith('m:')) ||
        y.rate - x.rate ||
        x.row.label.localeCompare(y.row.label),
    )
    .slice(0, MAX_EXTRA_ROWS)
    .map((f) => f.row)
}

// The kinds of travel, other than travel as a whole, that a booking at
// these merchants counts for (data/travel-sites.yaml).
function siteKinds(catalog: Catalog, merchants: string[]): string[] {
  return [
    ...new Set(
      (catalog.travelSites ?? [])
        .filter((s) =>
          merchantFamily(catalog, s.merchant).some((id) =>
            merchants.includes(id),
          ),
        )
        .flatMap((s) => s.books.filter((k) => k !== 'travel')),
    ),
  ]
}

// Every card is compared with every card of its kind open or closed, so a
// held card closed to applicants still gets its rates.
const filtersFor = (card: Card): CardFilters => ({
  ...ALL_PERSONAL_CARDS,
  business: card.business,
  includeClosed: true,
})

// One kit compares many pairs (the static pages make dozens): each card's
// rate at each row and its year are worked out once.
export function comparisonKit(
  catalog: Catalog,
  today: string,
  input: CompareInput = typicalInput(catalog),
) {
  const resolved = new Map<string, MerchantResolution>()
  const explored = new Map<string, Exploration>()
  // Each card ranked alone: its rate there doesn't depend on any other.
  const explore = (row: RowQuery, card: Card) => {
    const key = `${row.key}|${card.id}`
    let r = explored.get(key)
    if (!r) {
      let merchant = resolved.get(row.key)
      if (!merchant) {
        merchant =
          row.q.merchant !== undefined
            ? resolvePlace(catalog, row.q.merchant, null)
            : categoryResolution(catalog, row.q.category ?? 'other', null)
        resolved.set(row.key, merchant)
      }
      r = exploreCards(
        { ...catalog, cards: [card] },
        {
          merchant: row.q.merchant ?? null,
          category: row.q.category ?? null,
          amount: null,
          channel: null,
          date: today,
        },
        {
          filters: filtersFor(card),
          memberships: input.memberships,
          valuations: input.valuations,
          travelSites: true,
        },
        merchant,
      )
      explored.set(key, r)
    }
    return r
  }
  const cell = (row: RowQuery, card: Card): CompareCell => {
    const r = explore(row, card)
    return {
      // A comparison names its two cards, so one that needs a membership
      // is compared like any other.
      entry:
        [...r.ranked, ...r.membersOnly].find((e) => e.cardId === card.id) ??
        null,
      excluded: r.excluded.find((e) => e.cardId === card.id)?.reason ?? null,
    }
  }
  // A row's cell for a card: the better of its kinds, booking direct
  // winning a tie, as in a ranking.
  const rowCell = (row: RowQuery, card: Card): CompareCell => {
    const also = row.also
    if (also === undefined) return cell(row, card)
    return [
      cell(row, card),
      {
        ...cell({ ...row, key: `c:${also}`, q: { category: also } }, card),
        where: categoryWhere(catalog, also),
      },
    ].reduce((x, y) => {
      const rx = x.entry?.effectiveReturnPct ?? -1
      const ry = y.entry?.effectiveReturnPct ?? -1
      return ry > rx + EPSILON ||
        (Math.abs(ry - rx) <= EPSILON && x.entry?.through && !y.entry?.through)
        ? y
        : x
    })
  }

  const spend = input.lines.reduce((sum, l) => sum + l.monthly * 12, 0)
  const years = new Map<string, Simulation>()
  const yearOf = (card: Card, valuations: Wallet['valuations']) => {
    const key = `${card.id}|${JSON.stringify(valuations)}`
    let sim = years.get(key)
    if (!sim) {
      sim = simulateAlone(catalog, card, today, { ...input, valuations })
      years.set(key, sim)
    }
    return sim
  }
  const transferCurrencies = (cards: Card[]) =>
    cards
      .map((c) => c.currency)
      .filter(
        (c) =>
          TRANSFER_VALUES[c] !== undefined && input.valuations[c] === undefined,
      )

  return function compare(a: Card, b: Card): CardComparison {
    const fixed = fixedRows(catalog)
    const taken = new Set(
      [...fixed, OTHER_ROW].flatMap((r) => [
        r.key,
        ...(r.also ? [`c:${r.also}`] : []),
      ]),
    )
    const queries = [
      ...fixed,
      ...bonusRows(catalog, [a, b], today, taken),
      OTHER_ROW,
    ]
    const rows = queries.map((row): CompareRow => {
      const ca = rowCell(row, a)
      const cb = rowCell(row, b)
      const ra = ca.entry?.effectiveReturnPct ?? -1
      const rb = cb.entry?.effectiveReturnPct ?? -1
      const like = resolved.get(row.key)?.like
      return {
        label: row.label,
        where: row.where,
        a: ca,
        b: cb,
        winner: ra > rb + EPSILON ? 'a' : rb > ra + EPSILON ? 'b' : null,
        weight: fixed.includes(row) ? 2 : row.key.startsWith('c:') ? 1 : 0,
        ...(like && { like: like.name }),
      }
    })
    const worth = (card: Card) =>
      cardValuation(
        catalog,
        {
          valuations: input.valuations,
          memberships: input.memberships,
          cards: [idealHolding(card, today)],
        },
        card,
      )
    const [first] = transferCurrencies([a, b])
    const cents = first === undefined ? undefined : TRANSFER_VALUES[first]
    const transferred = { ...TRANSFER_VALUES, ...input.valuations }
    return {
      a,
      b,
      rows,
      year: {
        a: yearOf(a, input.valuations),
        b: yearOf(b, input.valuations),
        spend,
      },
      value: { a: worth(a), b: worth(b) },
      transfer:
        cents === undefined
          ? null
          : { a: yearOf(a, transferred), b: yearOf(b, transferred), cents },
    }
  }
}

// A card used alone for a year. One the person holds runs as they hold it:
// their picks (the best ones where they've made none), and the statement
// credits they've marked used counted against its fee.
function simulateAlone(
  catalog: Catalog,
  card: Card,
  today: string,
  input: CompareInput,
): Simulation {
  const options = {
    filters: filtersFor(card),
    memberships: input.memberships,
    valuations: input.valuations,
    start: today,
  }
  const held = input.holdings.find((h) => h.id === card.id)
  if (!held) return bestSimulation(catalog, [], card, input.lines, options)
  const base = { valuations: input.valuations, memberships: input.memberships }
  const [holding] = projectedWallet(
    { ...base, cards: [held] },
    catalog,
    today,
  ).cards
  if (!holding) return bestSimulation(catalog, [], card, input.lines, options)
  const picks =
    holding.chosen !== undefined || card.choices.length === 0
      ? null
      : (bestSimulation(catalog, [], card, input.lines, options).cards[0]
          ?.picks ?? null)
  const setUp =
    picks === null
      ? holding
      : { ...holding, chosen: idealHolding(card, today, picks).chosen }
  return simulateWallet(
    catalog,
    { ...base, cards: [setUp] },
    input.lines,
    today,
    [card.id],
  )
}

// ---------------------------------------------------------------------------
// What the comparison says.

// Formatting for the static pages' HTML; the app's text is plain.
export type CompareMarks = {
  esc: (s: string) => string
  name: (id: string) => string // the card's name mid-sentence, marked up
  strong: (s: string) => string
}

export const PLAIN: CompareMarks = {
  esc: (s) => s,
  name: (id) => id,
  strong: (s) => s,
}

// "Counting Amex Membership Rewards at 1.7¢ … the Amex Gold comes out ahead
// instead", when either card earns Amex or Chase points; '' otherwise.
// Starts with a space, to follow the verdict.
export function transferText(
  catalog: Catalog,
  c: CardComparison,
  marks: CompareMarks = PLAIN,
): string {
  const t = c.transfer
  if (!t) return ''
  const n = marks.name
  const programs = [
    ...new Set(
      [c.a, c.b]
        .filter((k) => TRANSFER_VALUES[k.currency] !== undefined)
        .map((k) => currencyName(catalog, k.currency)),
    ),
  ]
  const before = Math.round(c.year.a.net) - Math.round(c.year.b.net)
  const gap = Math.round(t.a.net) - Math.round(t.b.net)
  const [win, lose] = gap >= 0 ? [t.a, t.b] : [t.b, t.a]
  const [winId, loseId] = gap >= 0 ? [c.a.id, c.b.id] : [c.b.id, c.a.id]
  // The other card's points, which this doesn't revalue (Capital One miles
  // against Chase's), stay where the verdict counted them, and it says so.
  const others = (['a', 'b'] as const)
    .map((s) => c.value[s])
    .filter(
      (v) => v.currency !== 'cash' && TRANSFER_VALUES[v.currency] === undefined,
    )
    .map(
      (v) =>
        `${currencyName(catalog, v.currency)} stay at ${num(v.centsPerUnit)}¢`,
    )
  const counting = `Counting ${marks.esc(listed(programs))} at ${String(t.cents)}¢ a point${others.length > 0 ? ` (${marks.esc(listed([...new Set(others)]))})` : ''}, what transferring to airlines and hotels can be worth`
  const [w, l] = [Math.round(win.net), Math.round(lose.net)]
  if (gap === 0)
    return w < 0
      ? ` ${counting}, they cost the same: about ${wholeDollars(-w)} a year each.`
      : ` ${counting}, they come out even: about ${wholeDollars(w)} a year each.`
  const flips = Math.sign(gap) !== Math.sign(before)
  const winner = marks.strong(n(winId))
  // A year that costs more than it earns is said as a cost, never as a
  // minus amount.
  if (w < 0)
    return ` ${counting}, the ${winner} ${flips ? 'costs less instead' : 'still costs less'}: about ${wholeDollars(-w)} a year against ${wholeDollars(-l)} for the ${n(loseId)}.`
  const ahead = flips ? 'comes out ahead instead' : 'still earns more'
  if (l < 0)
    return ` ${counting}, the ${winner} ${ahead}: about ${wholeDollars(w)} a year, while the ${n(loseId)} costs about ${wholeDollars(-l)} a year.`
  return ` ${counting}, the ${winner} ${ahead}: about ${wholeDollars(w)} a year against ${wholeDollars(l)} for the ${n(loseId)}.`
}

// The app's one line: which card nets more a year (or, when both cost more
// than they earn, costs less), by how much, and when the two are close by
// earnrate's "close to the best card" rule, on what each returns of the
// spending.
export function verdictText(
  c: CardComparison,
  name: (id: string) => string,
  yours: boolean,
): string {
  const lead = yours ? 'For you' : 'At typical U.S. spending'
  const [na, nb] = [Math.round(c.year.a.net), Math.round(c.year.b.net)]
  if (na === nb)
    return na < 0
      ? `${lead}, the ${name(c.a.id)} and the ${name(c.b.id)} cost the same: about ${wholeDollars(-na)} a year each after fees.`
      : `${lead}, the ${name(c.a.id)} and the ${name(c.b.id)} come out even: about ${wholeDollars(na)} a year each after fees.`
  const [win, lose, high, low] =
    na > nb ? [c.a, c.b, na, nb] : [c.b, c.a, nb, na]
  if (high < 0)
    return `${lead}, the ${name(win.id)} costs about ${wholeDollars(high - low)} less a year than the ${name(lose.id)} after fees.`
  const spend = c.year.spend
  const close =
    spend > 0 && low > 0 && isClose((low / spend) * 100, (high / spend) * 100)
  const more = `the ${name(win.id)} nets about ${wholeDollars(high - low)} more a year than the ${name(lose.id)}`
  return close ? `${lead}, it's close: ${more}.` : `${lead}, ${more}.`
}

// What the card the person doesn't hold would add beside the cards they do:
// the Next card tab's math for one card, and its welcome bonus over two
// years when they can likely get it.
export type Addition = {
  cardId: string
  extraRewards: number // a year, beyond the wallet without it
  annualFee: number
  gain: number // extraRewards less the fee
  membership: string | null // one it needs that the wallet doesn't have
  plan: OfferPlan | null // with its welcome offer, when it has one
  offer: { spend: number; months: number } | null
  ineligible: string | null
}

export function additionTo(
  catalog: Catalog,
  wallet: Wallet,
  card: Card,
  lines: ResolvedLine[],
  today: string,
): Addition | null {
  const offers = compareOffers(
    catalog,
    wallet,
    {
      kind: 'any',
      business: card.business,
      noAnnualFee: false,
      includeHeld: false,
      only: [card.id],
    },
    today,
    { lines, typical: true },
  )
  const member = offers.membersOnly.find((o) => o.cardId === card.id)
  const offer = member ?? offers.offers.find((o) => o.cardId === card.id)
  const plan = offer?.plan ?? null
  const annualFee = card.annual_fee ?? 0
  if (offer && plan)
    return {
      cardId: card.id,
      extraRewards: plan.extraRewards,
      annualFee,
      gain: plan.yearTwo,
      membership: member?.membership ?? null,
      plan,
      offer: { spend: offer.spend, months: offer.months },
      ineligible: offer.ineligible,
    }
  // No offer to rank it on: the same what-if without one.
  const { additions, membersOnly } = simulateAdditions(
    catalog,
    { ...wallet, skipped_issuers: [] },
    lines,
    {
      filters: filtersFor(card),
      memberships: wallet.memberships,
      valuations: wallet.valuations,
      start: today,
    },
    (k) => k.id === card.id,
  )
  const needs = membersOnly.find((x) => x.cardId === card.id)
  const found = needs ?? additions.find((x) => x.cardId === card.id)
  if (!found) return null
  return {
    cardId: card.id,
    extraRewards: found.extraRewards,
    annualFee,
    gain: found.gain,
    membership: needs?.membership ?? null,
    plan: null,
    offer: null,
    ineligible: null,
  }
}

// "Beside your Amex Gold, the Sapphire Preferred would add about $140 a
// year after its $95 fee.", then its first two years with the bonus.
export function additionText(
  add: Addition,
  beside: string, // "your Amex Gold", "your 3 cards"
  name: string,
): string[] {
  const feeWords = wholeDollars(add.annualFee)
  const lead =
    add.extraRewards < 0.5
      ? `Beside ${beside}, the ${name} would add nothing on this spending.`
      : add.gain >= 0.5
        ? `Beside ${beside}, the ${name} would add about ${wholeDollars(add.gain)} a year${add.annualFee > 0 ? ` after its ${feeWords} fee` : ''}.`
        : `Beside ${beside}, the ${name} would earn ${wholeDollars(add.extraRewards)} more a year, less than its ${feeWords} fee.`
  const bonus =
    add.plan !== null && add.offer !== null && add.ineligible === null
      ? [withWelcomeBonusText(add.plan, add.offer, true, add.annualFee)]
      : []
  return [lead, ...bonus]
}

export function transferReversal(
  c: CardComparison,
  name: (id: string) => string,
): string | null {
  if (!c.transfer) return null
  const before = Math.round(c.year.a.net) - Math.round(c.year.b.net)
  const after = Math.round(c.transfer.a.net) - Math.round(c.transfer.b.net)
  if (before * after >= 0) return null
  return `Transfers can put ${name(after > 0 ? c.a.id : c.b.id)} ahead.`
}

export function yearTwoCost(yearTwo: number, name: string): string | null {
  const cost = Math.round(-yearTwo)
  return cost > 0
    ? `${name} costs ${wholeDollars(cost)} more in year two.`
    : null
}
