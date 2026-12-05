import {
  categoryResolution,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Merchant } from '../schema/merchant.ts'
import type { Wallet } from '../schema/wallet.ts'
import {
  exploreCards,
  matchesFilters,
  topOf,
  type Exploration,
  type ExploreOptions,
} from './explore.ts'
import {
  effectiveMemberships,
  ifMemberLines,
  membershipsAssumed,
  membershipsThatCount,
  rowMembership,
} from './memberships.ts'
import { namedStore, travelSiteOnly } from './text.ts'
import { bonusStatus } from './bonus.ts'
import { byEarning, EPSILON, isClose, type Earning } from './compare.ts'
import { periodKey } from './periods.ts'
import { ABROAD, recommend } from './recommend.ts'
import { currencyValuation } from './valuation.ts'
import { checklist } from './checklist.ts'
import { setupNotes } from './setup.ts'
import {
  capitalize,
  CREDITS_LEFT_OUT,
  feeText,
  heldName,
  listed,
  money,
  paymentNote,
  pct,
  pointValuesText,
  shortDate,
  possessive,
} from './text.ts'
import type { MerchantResolution, RankedCard } from './types.ts'

// `merchant` is a merchant id.
// `phrase` is the label mid-sentence, when lowercasing a category's label or
// keeping a store's name isn't it; `search` is what its quick pick searches
// for, when the label isn't it.
// `travel` makes a category row rank booking with each card's own travel
// site too (`travelSources`): `lodging` for hotels and stays, `other` for
// every other kind of travel. `category` is the direct booking it's named
// for, which its quick pick and pages use.
export type CheatSheetItem = { phrase?: string; search?: string } & (
  | { label: string; category: string; travel?: 'lodging' | 'other' }
  | { label: string; merchant: string }
)

const midSentence = (item: CheatSheetItem) =>
  item.phrase ?? ('merchant' in item ? item.label : item.label.toLowerCase())

// The everyday kinds of purchase: the cheat sheet's rows and the site's
// quick picks.
export const EVERYDAY_PURCHASES: CheatSheetItem[] = [
  { label: 'Groceries', category: 'grocery.supermarket' },
  { label: 'Dining', category: 'dining' },
  { label: 'Gas', category: 'gas' },
  { label: 'Amazon', merchant: 'amazon' },
  { label: 'Costco', merchant: 'costco' },
  {
    label: 'Flights & travel',
    category: 'travel',
    travel: 'other',
    phrase: 'flights and travel',
    search: 'Travel',
  },
  { label: 'Hotels', category: 'travel.hotels', travel: 'lodging' },
  {
    label: 'Streaming (Netflix)',
    merchant: 'netflix',
    phrase: 'streaming (Netflix)',
  },
  { label: 'Drugstores', category: 'drugstore' },
  { label: 'Everything else', category: 'other' },
]

// What a quick pick searches for: "Streaming (Netflix)" searches "Netflix",
// since streaming bonuses follow each issuer's list of services.
export const quickPickText = (item: CheatSheetItem) =>
  item.search ?? namedStore(item.label) ?? item.label

// What each booking through a card's travel site (`kind: booking`) is for,
// in the words a cheat sheet row's reminder uses, and the site's name as the
// booking's own name gives it; data says what's booked only in that name.
// Stays go on the Hotels row, flights on Flights & travel, and the rest on
// neither: a car-rental-only rate shouldn't head a row read as flights. A
// whole site (`kind: portal`) goes on both. tests/cheat-sheet.test.ts fails
// when a booking merchant is missing here.
type Books = { what: string; site: string; row: 'lodging' | 'other' | null }
const stay = (what: string, site: string): Books => ({
  what,
  site,
  row: 'lodging',
})
const flights = (site: string): Books => ({
  what: 'flights',
  site,
  row: 'other',
})
const neither = (what: string, site: string): Books => ({
  what,
  site,
  row: null,
})
export const SITE_BOOKINGS: Readonly<Record<string, Books>> = {
  'amex-travel-hotels': stay('hotels', 'Amex Travel'),
  'airbnb-amex-travel': stay('Airbnb stays', 'Amex Travel'),
  'amex-travel-flights': flights('Amex Travel'),
  'amex-travel-car-rentals': neither('car rentals', 'Amex Travel'),
  'amex-travel-cruises': neither('cruises', 'Amex Travel'),
  'renowned-hotels-chase-travel': stay(
    'Renowned Hotels and Resorts stays',
    'Chase Travel',
  ),
  'usbank-travel-center-hotels': stay('hotels', 'U.S. Bank Travel Center'),
  'usbank-travel-center-car-rentals': neither(
    'car rentals',
    'U.S. Bank Travel Center',
  ),
  'capital-one-travel-hotels': stay('hotels', 'Capital One Travel'),
  'capital-one-travel-vacation-rentals': stay(
    'vacation rentals',
    'Capital One Travel',
  ),
  'capital-one-travel-flights': flights('Capital One Travel'),
  'capital-one-travel-car-rentals': neither(
    'car rentals',
    'Capital One Travel',
  ),
  'capital-one-travel-activities': neither('activities', 'Capital One Travel'),
  'capital-one-business-travel-hotels': stay(
    'hotels',
    'Capital One Business Travel',
  ),
  'capital-one-business-travel-vacation-rentals': stay(
    'vacation rentals',
    'Capital One Business Travel',
  ),
  'capital-one-business-travel-flights': flights('Capital One Business Travel'),
  'capital-one-business-travel-car-rentals': neither(
    'car rentals',
    'Capital One Business Travel',
  ),
  'citi-travel-hotels': stay('hotels', 'Citi Travel'),
  'citi-travel-flights': flights('Citi Travel'),
  'citi-travel-car-rentals': neither('car rentals', 'Citi Travel'),
  'citi-travel-attractions': neither('attractions', 'Citi Travel'),
  'bilt-travel-hotels': stay('hotels', 'Bilt Travel'),
  'bilt-travel-flights': flights('Bilt Travel'),
}

// What a travel row ranks: the direct bookings (the row's categories) and,
// after them, the travel-site bookings for the row that some card's rule
// names (`cardIds`' rules; every card's with null). A site no rule names
// earns what plain travel does, so it adds nothing.
export type TravelSource =
  { kind: 'category'; id: string } | { kind: 'site'; merchant: Merchant }

export function travelSources(
  catalog: Catalog,
  travel: 'lodging' | 'other',
  cardIds: readonly string[] | null,
): TravelSource[] {
  const lodging = (id: string) =>
    id === 'travel.hotels' || id.startsWith('travel.hotels.')
  const categories = catalog.categories
    .map((c) => c.id)
    .filter(
      (id) =>
        (id === 'travel' || id.startsWith('travel.')) &&
        (travel === 'lodging' ? lodging(id) : !lodging(id)),
    )
  const named = new Set(
    catalog.cards
      .filter((c) => cardIds === null || cardIds.includes(c.id))
      .flatMap((c) => c.rules.flatMap((r) => r.match.merchants ?? [])),
  )
  const seen = new Set<string>()
  const sites = [
    ...catalog.merchants.overrides,
    ...catalog.merchants.seed,
  ].filter((m) => {
    if (seen.has(m.id)) return false
    seen.add(m.id)
    return (
      m.kind !== undefined &&
      (m.category === 'travel' || m.category.startsWith('travel.')) &&
      named.has(m.id) &&
      (m.kind === 'portal' || SITE_BOOKINGS[m.id]?.row === travel)
    )
  })
  return [
    ...categories.map((id) => ({ kind: 'category' as const, id })),
    ...sites.map((merchant) => ({ kind: 'site' as const, merchant })),
  ]
}

// Where a row's purchase is made: a store, a kind of purchase, or a travel
// site's booking.
type RowSource = TravelSource | { kind: 'store'; id: string }

const itemSource = (item: CheatSheetItem): RowSource =>
  'merchant' in item
    ? { kind: 'store', id: item.merchant }
    : { kind: 'category', id: item.category }

function sourceResolution(
  catalog: Catalog,
  source: RowSource,
  label: string,
): MerchantResolution {
  const id = source.kind === 'site' ? source.merchant.id : source.id
  const found =
    source.kind === 'category'
      ? categoryResolution(catalog, id, null)
      : resolveMerchantById(catalog, id, null)
  if (!found) throw new Error(`unknown merchant '${id}' for ${label}`)
  return found
}

type Ranked = RankedCard & { network?: string }

// The source a travel row names, in the ranking's own tie order
// (`byEarning`), then direct booking before a travel site, then the order
// given.
function bestSource<F extends { source: RowSource; top: Ranked | undefined }>(
  catalog: Catalog,
  valuations: Wallet['valuations'],
  found: F[],
): F | undefined {
  const facts = (t: Ranked): Earning => {
    const range = currencyValuation(catalog, { valuations }, t.currency).range
    return {
      returnPct: t.effectiveReturnPct,
      upside: t.rate * (range?.[1] ?? t.centsPerUnit),
      rateReturnPct: t.rate * t.centsPerUnit,
      capped: t.capped,
      network:
        t.network ??
        catalog.cards.find((c) => c.id === t.cardId)?.network ??
        '',
    }
  }
  const order = (f: F) => (f.source.kind === 'site' ? 1 : 0)
  let best: F | undefined
  for (const f of found) {
    if (f.top === undefined) {
      best ??= f
      continue
    }
    if (best?.top === undefined) {
      best = f
      continue
    }
    // At an equal return, booking direct beats a travel site (no
    // site-only fine print), before the usual tie order.
    const [a, b] = [facts(f.top), facts(best.top)]
    const cmp =
      Math.abs(b.returnPct - a.returnPct) > EPSILON
        ? b.returnPct - a.returnPct
        : order(f) - order(best) || byEarning(a, b)
    if (cmp < 0) best = f
  }
  return best
}

// The reminder under a row whose pick earns its rate only through a travel
// site, and the site's short name for small surfaces.
function siteOnly(
  source: RowSource | undefined,
): { reminder: string; via: string } | null {
  if (source?.kind !== 'site') return null
  const books = SITE_BOOKINGS[source.merchant.id]
  return books
    ? { reminder: travelSiteOnly(books.what, books.site), via: books.site }
    : {
        reminder: travelSiteOnly(null, source.merchant.name),
        via: source.merchant.name,
      }
}

export type CheatSheetRow = {
  label: string
  cardId: string | null // null when none of the cards work there
  cardName: string | null // the checkout label when the wallet has one
  effectiveReturnPct: number | null
  matchedRule: string | null
  membership: string | null // the membership its rate needs
  note: string | null // the top card's first warning, e.g. a cap nearly used
  // The travel site its card's rate needs, by its short name ("Chase
  // Travel"), for surfaces with no room for the note's reminder.
  via?: string
}

export type CheatSheet = {
  scope: 'wallet' | 'all cards' // whose cards each row picks from
  quarter: string // "Q4 2026"
  date: string
  rows: CheatSheetRow[]
  notes: string[] // what the wallet still needs: picks, activations, missing quarters
  // From every card: cards that need a membership the person hasn't given,
  // where they'd beat a row's card. "If you have a Sam's Club membership:
  // Sam's Club Mastercard, 5% for gas."
  membersOnly: string[]
  assumptions: string[]
}

// The best card in the wallet for each everyday kind of purchase on `date`,
// with caps, picks and activations as the wallet has them. Memberships the
// caller states itself (`stated`) aren't repeated; point values it names are
// marked as the person's saved ones.
export function cheatSheet(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
  items: CheatSheetItem[] = EVERYDAY_PURCHASES,
  stated: { values?: readonly string[]; memberships?: readonly string[] } = {},
): CheatSheet {
  const held = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  const ranked: { phrase: string; cards: RankedCard[] }[] = []
  const rank = (merchant: MerchantResolution) => {
    const rec = recommend(
      catalog,
      wallet,
      {
        merchant: merchant.input,
        amount: null,
        channel: null,
        date,
        country: 'US',
      },
      merchant,
      { credits: false },
    )
    // The card that earns the most, even when a welcome bonus would take the
    // pick for one purchase: the sheet is for the whole quarter.
    return { cards: rec.ranked, top: rec.decision ? rec.ranked[0] : undefined }
  }
  const rows = items.map((item): CheatSheetRow => {
    const sources: RowSource[] =
      'category' in item && item.travel !== undefined
        ? travelSources(
            catalog,
            item.travel,
            wallet.cards.map((c) => c.id),
          )
        : [itemSource(item)]
    const found = sources.map((source) => ({
      source,
      ...rank(sourceResolution(catalog, source, item.label)),
    }))
    const best = bestSource(catalog, wallet.valuations, found) ?? found[0]
    const top = best?.top
    const site = top ? siteOnly(best.source) : null
    ranked.push({ phrase: midSentence(item), cards: best?.cards ?? [] })
    return {
      label: item.label,
      cardId: top?.cardId ?? null,
      cardName: top ? (top.checkoutLabel ?? top.cardName) : null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: rowMembership(
        catalog,
        top?.cardId ?? null,
        top?.matchedRule ?? null,
      ),
      note:
        [site?.reminder, top?.warnings[0]]
          .filter((t) => t !== undefined)
          .join(' ') || null,
      ...(site ? { via: site.via } : {}),
    }
  })
  const abroad = abroadRow(catalog, wallet, date)
  rows.push(abroad.row)
  const bonuses = wallet.cards.flatMap((held) => {
    const status = bonusStatus(catalog, wallet, held, date)
    if (status?.state !== 'open') return []
    const name = heldName(catalog, held)
    // Rows where the bonus card matches the row's card, or is close to it
    // (as single answers mention it).
    const matches: string[] = []
    const near: string[] = []
    for (const { phrase, cards } of ranked) {
      const best = cards[0]?.effectiveReturnPct
      const own = cards.find((c) => c.cardId === held.id)?.effectiveReturnPct
      if (best === undefined || own === undefined) continue
      if (best - own < EPSILON) matches.push(phrase)
      else if (isClose(own, best)) near.push(phrase)
    }
    const where = [
      ...(matches.length > 0
        ? [`matches the listed card on ${listed(matches)}`]
        : []),
      ...(near.length > 0
        ? [`comes within a percentage point on ${listed(near)}`]
        : []),
    ]
    return [
      `Working on ${possessive(name)} welcome bonus: ${money(status.remaining ?? 0)} more by ${shortDate(status.deadline ?? date)}. ${
        where.length > 0
          ? `It ${where.join(' and ')}, so ${matches.length + near.length === 1 ? "that's the place" : 'those are the places'} to use it.`
          : 'It trails the listed cards everywhere, so use it on everyday spending only as needed to reach the bonus.'
      }`,
    ]
  })
  // Picks and activations as the to-do list says them, with dates.
  const todo = checklist(catalog, wallet, date).filter(
    (i) => i.kind === 'pick' || i.kind === 'activate',
  )
  const notes = [
    ...new Set([
      ...bonuses,
      ...todo.map((i) => i.text),
      ...wallet.cards.flatMap((held) =>
        setupNotes(catalog, wallet, held, date)
          .filter((n) => n.kind !== 'pick' && n.kind !== 'activation')
          .map((n) => n.text),
      ),
    ]),
  ]
  const paying = paymentNote(
    wallet.cards.flatMap((held) => {
      const card = catalog.cards.find((c) => c.id === held.id)
      return card ? [{ name: held.checkout_label ?? card.name, card }] : []
    }),
  )
  if (paying !== null) notes.push(paying)
  const [year, q] = (periodKey('quarter', date, null) ?? '').split('-')
  return {
    scope: 'wallet',
    quarter: `${q ?? ''} ${year ?? ''}`,
    date,
    rows,
    notes,
    membersOnly: [],
    assumptions: sheetAssumptions(
      catalog,
      [...ranked.flatMap((r) => r.cards.slice(0, 1)), ...abroad.top],
      membershipsThatCount(
        catalog,
        held,
        rows.flatMap((r) => (r.membership === null ? [] : [r.membership])),
      ),
      true,
      stated,
      held,
    ),
  }
}

// What the rows counted: the memberships, and the point values of the
// cards they pick. From the person's own cards, `memberships` are the ones
// a row needs, of those they have (`held`): when they have some but no row
// needs one, nothing is said.
function sheetAssumptions(
  catalog: Catalog,
  picked: { currency: string; centsPerUnit: number }[],
  memberships: string[],
  own: boolean,
  stated: { values?: readonly string[]; memberships?: readonly string[] } = {},
  held: readonly string[] = [],
): string[] {
  const values = pointValuesText(catalog, picked, stated.values)
  const said = stated.memberships ?? []
  const counted = memberships.filter((m) => !said.includes(m))
  const quiet = own && counted.length === 0 && held.length > 0
  return [
    CREDITS_LEFT_OUT,
    ...(quiet ? [] : [membershipsAssumed(catalog, counted, own)]),
    ...(values === null ? [] : [values]),
  ]
}

const ABROAD_LABEL = 'Abroad'

// Everyday spending outside the U.S., after each card's foreign transaction
// fee.
function abroadRow(
  catalog: Catalog,
  wallet: Wallet,
  date: string,
): { row: CheatSheetRow; top: RankedCard[] } {
  const merchant = categoryResolution(catalog, 'other', null)
  const rec = recommend(
    catalog,
    wallet,
    {
      merchant: merchant.input,
      amount: null,
      channel: null,
      date,
      country: ABROAD,
    },
    merchant,
    { credits: false },
  )
  const top = rec.decision ? rec.ranked[0] : undefined
  const knownFee = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.foreign_transaction_fee ?? 0
  const allCharge =
    rec.ranked.length > 0 && rec.ranked.every((r) => knownFee(r.cardId) > 0)
  return {
    row: {
      label: ABROAD_LABEL,
      cardId: top?.cardId ?? null,
      cardName: top ? (top.checkoutLabel ?? top.cardName) : null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: rowMembership(
        catalog,
        top?.cardId ?? null,
        top?.matchedRule ?? null,
      ),
      note: allCharge
        ? `Every card here charges a foreign transaction fee abroad; this one costs the least. ${top?.warnings[0] ?? ''}`.trim()
        : (top?.warnings[0] ?? null),
    },
    top: top === undefined ? [] : [top],
  }
}

// The best card earnrate knows for each everyday kind of purchase, for
// someone who hasn't named any cards. Each row's note says what the card
// costs or needs.
export function catalogCheatSheet(
  catalog: Catalog,
  date: string,
  options: ExploreOptions,
  items: CheatSheetItem[] = EVERYDAY_PURCHASES,
): CheatSheet {
  const beaten: { phrase: string; r: Exploration }[] = []
  const explore = (source: RowSource, label: string) =>
    exploreCards(
      catalog,
      source.kind === 'category'
        ? {
            merchant: null,
            category: source.id,
            amount: null,
            channel: null,
            date,
          }
        : {
            merchant:
              resolveMerchantById(
                catalog,
                source.kind === 'site' ? source.merchant.id : source.id,
                null,
              )?.resolvedName ?? label,
            category: null,
            amount: null,
            channel: null,
            date,
          },
      options,
    )
  const rows = items.map((item): CheatSheetRow => {
    const sources: RowSource[] =
      'category' in item && item.travel !== undefined
        ? travelSources(catalog, item.travel, null)
        : [itemSource(item)]
    const found = sources.map((source) => {
      const r = explore(source, item.label)
      return { source, r, top: r.ranked[0] }
    })
    const best = bestSource(catalog, options.valuations, found) ?? found[0]
    const site = siteOnly(best?.source)
    if (best) beaten.push({ phrase: midSentence(item), r: best.r })
    const top = best?.top
    const fee = top ? `${capitalize(feeText(top))}.` : null
    return {
      label: item.label,
      cardId: top?.cardId ?? null,
      cardName: top?.cardName ?? null,
      effectiveReturnPct: top?.effectiveReturnPct ?? null,
      matchedRule: top?.matchedRule ?? null,
      membership: top?.requirements.membership ?? null,
      note: top
        ? [site?.reminder ?? null, fee, ...top.conditions]
            .filter((n) => n !== null)
            .join(' ')
        : null,
      ...(top && site ? { via: site.via } : {}),
    }
  })
  const abroadExplored = exploreCards(
    catalog,
    {
      merchant: null,
      category: 'other',
      amount: null,
      channel: null,
      date,
      country: ABROAD,
    },
    options,
  )
  beaten.push({ phrase: 'spending abroad', r: abroadExplored })
  const abroad = abroadExplored.ranked[0]
  rows.push({
    label: ABROAD_LABEL,
    cardId: abroad?.cardId ?? null,
    cardName: abroad?.cardName ?? null,
    effectiveReturnPct: abroad?.effectiveReturnPct ?? null,
    matchedRule: abroad?.matchedRule ?? null,
    membership: abroad?.requirements.membership ?? null,
    note: abroad
      ? [`${capitalize(feeText(abroad))}.`, ...abroad.conditions].join(' ')
      : null,
  })
  const [year, q] = (periodKey('quarter', date, null) ?? '').split('-')
  return {
    scope: 'all cards',
    quarter: `${q ?? ''} ${year ?? ''}`,
    date,
    rows,
    notes: [
      paymentNote(
        catalog.cards
          .filter((card) => matchesFilters(card, options.filters))
          .map((card) => ({ name: card.name, card })),
      ),
    ].filter((n) => n !== null),
    membersOnly: membersOnlyRows(catalog, beaten),
    assumptions: sheetAssumptions(
      catalog,
      beaten.flatMap(({ r }) => r.ranked.slice(0, 1)),
      options.memberships,
      false,
      { values: options.savedValues ?? [] },
    ),
  }
}

// Each members-only card that beats a row's card, with the rows it beats
// at one rate together: "Verizon Visa Card, 4% for groceries and gas".
function membersOnlyRows(
  catalog: Catalog,
  rows: { phrase: string; r: Exploration }[],
): string[] {
  const found = new Map<
    string,
    { membership: string; card: string; rate: string; phrases: string[] }
  >()
  for (const { phrase, r } of rows) {
    for (const e of topOf(r, 1, true).membersOnly) {
      const rate = pct(e.effectiveReturnPct)
      const key = `${e.cardId} ${rate}`
      const entry = found.get(key) ?? {
        membership: e.needsMembership ?? '',
        card: e.cardName,
        rate,
        phrases: [],
      }
      entry.phrases.push(phrase)
      found.set(key, entry)
    }
  }
  // One card's rates share its line: "Costco Anywhere Visa Card by Citi,
  // 4% for gas and 3% for travel".
  const byCard = new Map<string, { membership: string; parts: string[] }>()
  for (const f of found.values()) {
    const entry = byCard.get(f.card) ?? { membership: f.membership, parts: [] }
    entry.parts.push(`${f.rate} for ${listed(f.phrases)}`)
    byCard.set(f.card, entry)
  }
  return ifMemberLines(
    catalog,
    [...byCard].map(([card, { membership, parts }]) => ({
      membership,
      text: `${card}, ${listed(parts)}`,
    })),
  )
}
