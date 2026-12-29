import type {
  Cap,
  Card,
  Choice,
  Credit,
  Milestone,
  PaymentMethod,
  Rule,
} from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Category } from '../schema/category.ts'
import type { TravelSite } from '../schema/travel-sites.ts'
import { Network } from '../schema/common.ts'
import type { WalletCard } from '../schema/wallet.ts'
import {
  findCategory,
  findMerchant,
  namesUsState,
  namesWhen,
  normalizeMerchantName,
  onlineCategory,
  stateOfficeTitle,
} from '../merchants/resolve.ts'
import { HALF_CENT } from './compare.ts'
import { countryOf, isUsTerritory, placeWords } from './countries.ts'
import { singleMcc } from './evaluate.ts'
import { currentPeriodEnd, daysBetween, periodKey } from './periods.ts'
import type {
  Channel,
  Confidence,
  MerchantResolution,
  RankedCard,
} from './types.ts'

// The site's and the iPhone app's card settings name this date, which
// people pick there: no answer asks for it in a typed format.
export const ANNIVERSARY = 'account anniversary'
export const addAnniversaryText = (what: string) =>
  `Add this card's ${ANNIVERSARY} so ${what} can be tracked.`

// Said with welcome offers for cards named for one answer, when the saved
// cards the person has had decided who's eligible.
export const SAVED_HISTORY_USED = 'Using your saved card history.'

export const num = (n: number) => String(Number(n.toFixed(2)))
// A value exactly as checked, or null when that takes over three decimals.
export const exactNum = (n: number) =>
  /^\d+(\.\d{1,3})?$/.test(String(n)) ? String(n) : null
export const pct = (n: number) => `${num(n).replace(/^-/, '−')}%`
// The gap between two percent rates. Never bare "points": earnrate's points
// are rewards.
export const percentagePoints = (n: number) =>
  `${num(n)} percentage ${n === 1 ? 'point' : 'points'}`
export const roundCents = (n: number) => Math.round(n * 100) / 100
// A return as people read it, never with a minus: where a foreign fee
// outweighs what a card earns, "costs 1%".
export const costsBelowZero = (n: number) => pct(n).startsWith('−')
export const returnWords = (n: number) =>
  costsBelowZero(n) ? `costs ${pct(-n)}` : pct(n)
// A headline's figure: "2% back", "nothing back" when the card earns nothing
// there or a foreign fee takes it all, or "costs 1%" past that.
export const backWords = (n: number) =>
  costsBelowZero(n)
    ? returnWords(n)
    : pct(n) === '0%'
      ? 'nothing back'
      : `${pct(n)} back`
// A row's figure: "2%", or "Costs 1%".
export const returnFigure = (n: number) => capitalize(returnWords(n))
// A row's dollars after its figure, with the space before them: "  $1.60",
// or " ($1.36)" where a foreign fee outweighs what the card earns, so the
// row reads "Costs 1.7% ($1.36)".
export const rowDollars = (earned: number) =>
  roundCents(earned) < 0
    ? ` (${dollarsAndCents(-earned)})`
    : `  ${dollarsAndCents(Math.abs(earned))}`
// "earns 2%", or "costs 1%" once a foreign fee outweighs the rate.
export const earnsWords = (n: number) =>
  costsBelowZero(n) ? returnWords(n) : `earns ${pct(n)}`

// How far a place is, as U.S. maps say it: "150 ft" up close (to the
// nearest 10), "0.3 mi" past a tenth of a mile. A no-break space keeps the
// number with its unit when a line wraps.
export function distanceText(meters: number): string {
  const feet = meters / 0.3048
  if (feet < 528)
    return `${String(Math.max(10, Math.round(feet / 10) * 10))}\u00a0ft`
  return `${(feet / 5280).toFixed(1)}\u00a0mi`
}
// Ids for a message: "amex-gold, citi-double-cash".
export const idList = (ids: string[]) => ids.join(', ')

// The ids an agent passes back, on one line of their own so the lines people
// read stay in words: "ids: cap keys restaurants, us-supermarkets; credits
// dunkin". Each group is listed in the order its lines above are; null when
// there are none.
export type IdGroup = readonly [label: string, ids: readonly string[]]
export function idsLine(groups: readonly IdGroup[]): string | null {
  const shown = groups.filter(([, ids]) => ids.length > 0)
  return shown.length === 0
    ? null
    : `ids: ${shown.map(([label, ids]) => `${label} ${ids.join(', ')}`).join('; ')}`
}
export const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
export const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1)

// "usbank.com" from "https://www.usbank.com/credit-cards/...".
export function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

// An id in words: "gas-ev-charging" reads "gas ev charging".
export const words = (id: string) => id.replace(/[-_.]/g, ' ')

const dateWords = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', {
    ...options,
    timeZone: 'UTC',
  })

// From YYYY-MM-DD, the same in every time zone: "Dec 31, 2026",
// "December 31, 2026", "December 2026".
export const shortDate = (date: string) =>
  dateWords(date, { month: 'short', day: 'numeric', year: 'numeric' })
export const longDate = (date: string) =>
  dateWords(date, { month: 'long', day: 'numeric', year: 'numeric' })
export const monthYear = (date: string) =>
  dateWords(date, { month: 'long', year: 'numeric' })
// From YYYY-MM: "Jan 2023".
export const shortMonth = (month: string) =>
  dateWords(`${month}-01`, { month: 'short', year: 'numeric' })
// From MM-DD, a day that comes each year, like an account anniversary:
// "Mar 14". A leap year, so Feb 29 reads as itself.
export const monthDay = (mmdd: string) =>
  dateWords(`2000-${mmdd}`, { month: 'short', day: 'numeric' })

// When a bonus can be activated: " between Dec 15, 2026 and Mar 14, 2027",
// " from Dec 15, 2026", " by Mar 14, 2027", or ''.
export function activateWhen(from: string | null, by: string | null): string {
  if (from === null) return by === null ? '' : ` by ${shortDate(by)}`
  return by === null
    ? ` from ${shortDate(from)}`
    : ` between ${shortDate(from)} and ${shortDate(by)}`
}

// A card someone used to have, in months: "opened Jan 2023", "closed Jun
// 2025", "bonus posted Mar 2023". `bonusReceived` is a month or 'none'.
export function pastCardMonths(p: {
  opened: string | null
  closed: string | null
  bonusReceived: string | null
  bonusMet: string | null
}): string[] {
  return [
    ...(p.opened === null ? [] : [`opened ${shortMonth(p.opened)}`]),
    ...(p.closed === null ? [] : [`closed ${shortMonth(p.closed)}`]),
    ...(p.bonusReceived === 'none'
      ? ['no welcome bonus']
      : p.bonusReceived !== null
        ? [`bonus posted ${shortMonth(p.bonusReceived)}`]
        : p.bonusMet !== null
          ? [`bonus spending reached ${shortMonth(p.bonusMet)}`]
          : []),
  ]
}

// How long from `from` to `today`: "the week", "the 6 weeks" (whole weeks
// through 8), then "the 3 months"; null under a week, so a sentence drops
// the clause rather than say "0 weeks".
export function spanWords(from: string, today: string): string | null {
  const days = daysBetween(from, today)
  if (days < 7) return null
  const weeks = Math.floor(days / 7)
  if (weeks === 1) return 'the week'
  if (weeks <= 8) return `the ${String(weeks)} weeks`
  const [y1, m1, d1] = from.split('-').map(Number)
  const [y2, m2, d2] = today.split('-').map(Number)
  const months =
    ((y2 ?? 0) - (y1 ?? 0)) * 12 +
    ((m2 ?? 0) - (m1 ?? 0)) -
    ((d2 ?? 0) < (d1 ?? 0) ? 1 : 0)
  return `the ${String(months)} months`
}

// "Oct 27 – Nov 15, 2026", "Dec 20, 2026 – Jan 4, 2027", or one day.
export function dateRange(from: string, to: string): string {
  if (from === to) return shortDate(from)
  const start =
    from.slice(0, 4) === to.slice(0, 4)
      ? dateWords(from, { month: 'short', day: 'numeric' })
      : shortDate(from)
  return `${start} – ${shortDate(to)}`
}

// "Nov 30", with the year only when it isn't this one: "Apr 1, 2027".
export const nearDate = (date: string, today: string) =>
  date.slice(0, 4) === today.slice(0, 4)
    ? dateWords(date, { month: 'short', day: 'numeric' })
    : shortDate(date)

// "Q4 2026", from an ISO date.
export const quarterYear = (date: string) =>
  `Q${String(Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1)} ${date.slice(0, 4)}`

// Built once: toLocaleString with options builds a new formatter per call.
let centsFormat: Intl.NumberFormat | undefined
let upToCentsFormat: Intl.NumberFormat | undefined
const withCents = (n: number) =>
  (centsFormat ??= new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })).format(n)
const upToCents = (n: number) =>
  (upToCentsFormat ??= new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })).format(n)

// Always cents ($4.00), for what one purchase earns. A loss reads −$4.00.
export const dollarsAndCents = (n: number) =>
  `${n < 0 ? '−' : ''}$${withCents(Math.abs(n))}`

// Whole dollars stay whole ($2,800); anything else shows cents ($0.40). A
// loss reads −$618.
export const money = (n: number, precision: 'cents' | 'whole' = 'cents') => {
  const amount = precision === 'whole' ? Math.round(n) : n
  const abs = Math.abs(amount)
  return `${amount < 0 ? '−' : ''}$${Number.isInteger(amount) ? upToCents(abs) : withCents(abs)}`
}

// Rounded to whole dollars ($2,800), for fees, caps and yearly totals.
export const wholeDollars = (n: number) => money(n, 'whole')

// "a $95 fee", "an $895 fee": the article for the amount as it's said, so
// $11,000 takes "an" and $1,100 ("one thousand one hundred") takes "a".
export function aMoney(n: number): string {
  const cents = Math.round(Math.abs(n) * 100)
  let lead = cents >= 100 ? Math.floor(cents / 100) : cents
  while (lead >= 1000) lead = Math.floor(lead / 1000)
  const an =
    n >= 0 && (lead === 11 || lead === 18 || String(lead).startsWith('8'))
  return `${an ? 'an' : 'a'} ${money(n)}`
}

// "No foreign transaction fee", "3% foreign transaction fee"
export const foreignFeeText = (fee: number | null) =>
  fee === null
    ? 'Foreign transaction fee not on file'
    : fee === 0
      ? 'No foreign transaction fee'
      : `${pct(fee)} foreign transaction fee`

export function feeText(fees: {
  annualFee: number | null
  firstYearFee: number | null
}): string {
  const { annualFee, firstYearFee } = fees
  if (annualFee === null) return 'annual fee not on file'
  if (annualFee === 0) return 'no annual fee'
  if (firstYearFee !== null && firstYearFee !== annualFee)
    return `${money(annualFee)} annual fee (${firstYearFee === 0 ? 'waived' : money(firstYearFee)} the first year)`
  return `${money(annualFee)} annual fee`
}

export function heldName(catalog: Catalog, held: WalletCard): string {
  return (
    held.checkout_label ??
    catalog.cards.find((c) => c.id === held.id)?.name ??
    held.id
  )
}

export function currencyName(catalog: Catalog, id: string): string {
  return catalog.currencies.find((c) => c.id === id)?.name ?? id
}

export function currencyLabel(catalog: Catalog, id: string): string {
  const name = currencyName(catalog, id)
  return /^[A-Z]{2,4}$/.test(id) ? `${name} (${id})` : name
}

// Mid-sentence form: "Supermarkets" becomes "supermarkets", but "TV and
// internet service" and "EV charging" keep their acronyms.
// A name mid-sentence: "gas stations", but "TV and internet service".
export const midSentence = (name: string) =>
  /^[A-Z]{2}/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1)

export function categoryPhrase(catalog: Catalog, id: string): string {
  return midSentence(catalog.categories.find((c) => c.id === id)?.name ?? id)
}

// Under a pick that earns its rate only through a travel site: "Only for
// hotels booked through Capital One Travel.", for a rate on the whole site
// "Only when booked through SoFi Travel.", and where the issuer pays only on
// bookings paid when made, "Only for prepaid hotels booked through Amex
// Travel." or "Only when prepaid through Chase Travel." Not the merchant's
// note: it can be one card's fine print.
export const travelSiteOnly = (
  what: string | null,
  site: string,
  prepaid = false,
): string =>
  what === null
    ? `Only when ${prepaid ? 'prepaid' : 'booked'} through ${site}.`
    : `Only for ${prepaid ? 'prepaid ' : ''}${what} booked through ${site}.`

// Under a pick on a network fewer businesses take, with the best card on
// another one, and what it costs where each of those nets less than nothing
// (a foreign fee). With no card on another network there's nothing to say.
export const notEverywhereText = (
  network: string,
  // `brandOnly`: it earns here, but for its own stores. `feeUnsure`: its
  // foreign fee is counted but may not be charged.
  backup: {
    card: string
    returnPct: number
    brandOnly: boolean
    feeUnsure: boolean
  },
): string =>
  `Not every business takes ${network}. If it's declined, ${backup.card} ${
    costsBelowZero(backup.returnPct)
      ? backup.feeUnsure
        ? `may cost ${pct(-backup.returnPct)}`
        : `${returnWords(backup.returnPct)} here`
      : pct(backup.returnPct) === '0%' && !backup.brandOnly
        ? backup.feeUnsure
          ? 'may earn nothing'
          : 'earns nothing here'
        : 'is your best card on another network'
  }.`

// Under a pick that earns its rate only through a travel site: the best card
// without one, for booking with the hotel or airline itself or paying at the
// desk.
export const bookedDirectText = (
  category: string,
  card: string,
  returnPct: number,
): string =>
  `Booked direct${category === 'travel.hotels' ? ' or at the hotel' : ''}: ${card}, ${pct(returnPct)}.`

// For a named hotel, airline or rental company: booking it through a card's
// own travel site instead, where that earns more.
export const siteInsteadText = (
  site: string,
  prepaid: boolean,
  card: string,
  returnPct: number,
): string =>
  `${prepaid ? 'Prepaid' : 'Booked'} through ${site} instead, ${card} earns ${pct(returnPct)}.`

// A brand booked through a travel site or agency, ranked as the booking:
// what was left out. With `named` (a card's rule names the brand), what
// that may mean for such a card. Hedged: the card data doesn't settle every
// booking the brand bills itself.
export const bookedThroughText = (
  site: string,
  brand: string,
  named: boolean,
): string =>
  named
    ? `Booked through ${site}, not with ${brand}, so a card that earns more at ${brand} may earn only its everyday rate here.`
    : `Booked through ${site}, not with ${brand}.`

// An airline's ticket bought through a travel site may still be billed by
// the airline, and issuers pay their airline rate on what the airline bills.
export const airlineBillsText = (airline: string): string =>
  `If ${airline} bills the ticket itself, its own cards may still earn their airline rate.`

// A bare travel site answered as one kind of its bookings: "Assumes a hotel
// booking."
export const assumedBookingText = (what: string): string =>
  `Assumes a ${what.replace(/s$/, '')} booking.`

// What a bare travel site's own rate covers, beside its kinds of booking.
export const ANYTHING_ELSE = 'anything else'

// For a travel site: one of its bookings that earns more than the site
// does. "If you book hotels through Capital One Travel, Venture X earns
// 10%." `name` is for a booking data/travel-sites.yaml doesn't describe.
export const bookedAsText = (
  booking: Pick<TravelSite, 'site' | 'what' | 'prepaid'> | null,
  name: string,
  card: string,
  returnPct: number,
): string => {
  const what =
    booking === null
      ? `it as ${name}`
      : `${booking.prepaid === true ? 'prepaid ' : ''}${booking.what ?? 'it'} through ${booking.site}`
  return `If you book ${what}, ${card} earns ${pct(returnPct)}.`
}

// The same for several bookings on one site that one card earns the most
// on: "If you book flights, activities or anything else through Capital One
// Travel, Sapphire Preferred earns 2%."
export const bookedAsKindsText = (
  bookings: Pick<TravelSite, 'site' | 'what' | 'prepaid'>[],
  card: string,
  returnPct: number,
  regularTravel: boolean,
): string => {
  const whats = bookings.map(
    (b) => `${b.prepaid === true ? 'prepaid ' : ''}${b.what ?? 'it'}`,
  )
  const kinds = listed(whats, 'or')
  const site = bookings[0]?.site ?? ''
  return regularTravel
    ? `For ${kinds} through ${site}, ${possessive(card)} general travel rate is worth ${pct(returnPct)} here if the site accepts the card and bills the purchase as travel.`
    : `If you book ${kinds} through ${site}, ${card} earns ${pct(returnPct)}.`
}

// A simulated spending line where a card took some of it through its own
// travel site: "Hotels: counts the Capital One Venture X rate only for
// hotels booked through Capital One Travel." No possessive, as in
// `directBookingText` beside it: some short names can't take one cleanly.
export const siteLineText = (line: string, card: string, reminder: string) =>
  `${line}: counts the ${card} rate ${reminder.charAt(0).toLowerCase()}${reminder.slice(1)}`
const SITE_LINE = /^([^:]+): counts .+ rate /

// Notes from several simulations, with the travel-site lines after the
// rest and grouped by spending line.
export function groupedNotes(notes: Iterable<string>): string[] {
  const all = [...new Set(notes)]
  const line = (n: string) => SITE_LINE.exec(n)?.[1] ?? null
  const labels = [
    ...new Set(all.map(line).filter((l): l is string => l !== null)),
  ]
  return [
    ...all.filter((n) => line(n) === null),
    ...labels.flatMap((l) => all.filter((n) => line(n) === l)),
  ]
}

// Spending a yearly figure counts at a card's rate through its own travel
// site: "Counts flights and hotels booked through Capital One Travel, where
// its rate is higher." Empty for none.
export function sitesCountedText(
  parts: { what: string; site: string; prepaid: boolean }[],
): string {
  const groups: { site: string; prepaid: boolean; what: string[] }[] = []
  for (const p of parts) {
    const group = groups.find(
      (g) => g.site === p.site && g.prepaid === p.prepaid,
    )
    if (!group)
      groups.push({ site: p.site, prepaid: p.prepaid, what: [p.what] })
    else if (!group.what.includes(p.what)) group.what.push(p.what)
  }
  if (groups.length === 0) return ''
  const each = groups.map(
    (g) =>
      `${g.prepaid ? 'prepaid ' : ''}${inOrder(g.what)} booked through ${g.site}`,
  )
  return `Counts ${inOrder(each)}, where its rate is higher.`
}

export const TRAVEL_SITES_ASSUMPTION =
  "Counts each card's rate through its own travel site where that earns more than booking direct."

// Yearly figures whose spending lines count travel sites: "Flights and
// hotels count each card's rate through its own travel site where that earns
// more than booking direct." None for no such lines.
export const linesCountSitesText = (labels: string[]): string[] =>
  labels.length === 0
    ? []
    : [
        `${inOrder(labels.map((l, i) => (i === 0 ? l : midSentence(l))))} count each card's rate through its own travel site where that earns more than booking direct.`,
      ]

// A pick whose rate needs its travel site, with a statement credit that
// pays on bookings there: "Capital One Venture X also gives $300 back each
// cardmember year at Capital One Travel."
export const siteCreditText = (card: string, credit: string) =>
  `${card} also gives ${credit}.`

// The same pick's rate is counted on the whole booking, though the part the
// credit pays earns nothing where the bank says so, and may anywhere else.
export const siteCreditAssumption = (
  card: string,
  amount: string,
  earnsOnRest: boolean,
) =>
  `Counts ${possessive(card)} rate on the whole booking; the part its ${amount} credit pays ${earnsOnRest ? 'earns' : 'may earn'} nothing.`

// One of a category, from its name: "Gas station" for "Gas stations", "Gym"
// for "Gyms and fitness", "Bakery" for "Bakeries", "Tax" for "Taxes", but
// only when the engine reads that word back as the same category. Null for
// a name with no such singular ("Travel", "Fast food").
export function categorySingular(catalog: Catalog, id: string): string | null {
  const name = catalog.categories.find((c) => c.id === id)?.name
  if (name === undefined) return null
  const first = name.split(' and ')[0] ?? name
  if (!/[^s]s$/.test(first)) return null
  const one = /[^aeiou]ies$/.test(first)
    ? `${first.slice(0, -3)}y`
    : /(x|ch|sh|ss)es$/.test(first)
      ? first.slice(0, -2)
      : first.slice(0, -1)
  return findCategory(catalog, one) === id ? one : null
}

// Categories whose name says what's bought, not who sells it, so a store
// there doesn't read as one of it ("Delta Air Lines counts as a flight").
// Kept out of data/categories.yaml: a new category field makes installed
// iPhone apps refuse every later data release.
const STORE_COUNTS_AS: Record<string, string> = {
  'travel.flights': 'airfare',
  'travel.cruise': 'a cruise line',
  'travel.car_rental': 'a car rental agency',
  'transit.rideshare': 'a rideshare or taxi',
  'transit.tolls': 'tolls',
  'government.taxes': 'taxes',
  medical: 'medical care',
  meal_kit: 'a meal kit service',
  toy_store: 'a toy or hobby store',
  shipping: 'shipping',
  entertainment: 'live entertainment',
}

// What a purchase counts as, for "counts as a supermarket": "as a
// supermarket", "as travel", "as a purchase at grocery stores" (a plural
// with no reliable singular), and "as an everyday purchase" for the rest.
export function categoryAs(catalog: Catalog, id: string): string {
  if (id === 'other') return 'as an everyday purchase'
  const said = STORE_COUNTS_AS[id]
  if (said !== undefined) return `as ${said}`
  const one = categorySingular(catalog, id)
  if (one !== null && !one.includes(' at '))
    return `as ${withArticle(/^[A-Z]{2}/.test(one) ? one : one.charAt(0).toLowerCase() + one.slice(1))}`
  const phrase = categoryPhrase(catalog, id)
  const first = phrase.split(' and ')[0] ?? phrase
  if (/[^s]s$/.test(first) && !phrase.includes(' at '))
    return `as a purchase ${categoryReadsOn(catalog, id) ? 'on' : 'at'} ${phrase}`
  return `as ${phrase}`
}

// "purchases at supermarkets", "purchases on travel", "everyday purchases".
export const categoryPurchases = (catalog: Catalog, id: string) =>
  id === 'other'
    ? 'everyday purchases'
    : `purchases ${categoryReadsOn(catalog, id) ? 'on' : 'at'} ${categoryPhrase(catalog, id)}`

// The iPhone app's About, under the date of the card data in use, when its
// engine couldn't read a newer release.
export const NEWER_DATA_NEEDS_APP = 'Newer card data needs the latest app.'

// What an answer about a kind of purchase ranks: "Ranks purchases at
// supermarkets; superstores and warehouse clubs don't count."
export function categoryScope(catalog: Catalog, id: string): string {
  const excludes = catalog.categories.find((c) => c.id === id)?.excludes ?? []
  const ranks = `Ranks ${categoryPurchases(catalog, id)}`
  return excludes.length === 0
    ? `${ranks}.`
    : `${ranks}; ${listed(excludes.map((x) => categoryPhrase(catalog, x)))} don't count.`
}

// The alias written with capitals ("IRS") that some words are, in the plural
// too, or start with.
const capitalAlias = ({ aliases }: Category, asked: string) => {
  const lower = asked.toLowerCase()
  return aliases.find((a) => {
    const alias = a.toLowerCase()
    return (
      a !== alias &&
      (lower === alias ||
        lower === `${alias}s` ||
        lower.startsWith(`${alias} `))
    )
  })
}

// The everyday words someone asked about a kind of purchase in ("groceries",
// "eating out"), which title its answer, with categoryScope underneath. Null
// for the category's own name ("supermarket" included), for a store, which
// title themselves, and for a category answered by its note alone (rent),
// which ranks nothing.
export function askedWords(
  catalog: Catalog,
  merchant: MerchantResolution,
): string | null {
  if (
    merchant.source !== 'category' ||
    categoryUnranked(catalog, merchant.category)
  )
    return null
  const category = catalog.categories.find((c) => c.id === merchant.category)
  const name = category?.name
  const plain = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/s$/, '')
  const asked = merchant.input.trim().replace(/\s+/g, ' ')
  if (asked === '' || name === undefined || plain(asked) === plain(name))
    return null
  // An alias written with capitals ("IRS") keeps them however it was typed,
  // "irs payments" included.
  const cased = category && capitalAlias(category, asked)
  return cased === undefined ? asked : `${cased}${asked.slice(cased.length)}`
}

const COFFEE_WORDS = /\b(?:coffee|cafes?)\b/

// What an answer ranks. A cafe's is coffee shops, which its category (fast
// food) goes by another name for.
export function purchaseScope(
  catalog: Catalog,
  merchant: MerchantResolution,
): string {
  const category = catalog.categories.find((c) => c.id === merchant.category)
  const place = category?.places?.find((p) => COFFEE_WORDS.test(midSentence(p)))
  const asked = askedWords(catalog, merchant)
  return place === undefined ||
    asked === null ||
    !COFFEE_WORDS.test(normalizeMerchantName(asked))
    ? categoryScope(catalog, merchant.category)
    : `Ranks purchases at ${midSentence(place)}s.`
}

// Asked words as a title: "Groceries", "EV" for "ev". A web address keeps
// its small letters.
export const askedTitle = (asked: string) =>
  /^[a-z]{1,2}$/.test(asked)
    ? asked.toUpperCase()
    : /^\S+\.[a-z]{2,}\S*$/.test(asked)
      ? asked
      : capitalize(asked)

// An answer's title for a kind of purchase: the asked words, else the
// category's name. "Groceries", "Supermarkets".
export const categoryTitle = (
  catalog: Catalog,
  merchant: MerchantResolution,
) => {
  const office = stateOfficeTitle(merchant)
  if (office) return office
  const asked = askedWords(catalog, merchant)
  return asked === null
    ? capitalize(categoryPhrase(catalog, merchant.category))
    : askedTitle(asked)
}

// The same mid-sentence: "Best cards for groceries".
export const categoryTitleMid = (
  catalog: Catalog,
  merchant: MerchantResolution,
) => {
  const office = stateOfficeTitle(merchant)
  if (office) return office
  const asked = askedWords(catalog, merchant)
  if (asked === null) return categoryPhrase(catalog, merchant.category)
  const category = catalog.categories.find((c) => c.id === merchant.category)
  return category && capitalAlias(category, asked) !== undefined
    ? asked
    : midSentence(askedTitle(asked))
}

// On the site, the line under an answer titled by asked words, which its list
// of assumptions then leaves out. Null for any other answer.
export const askedScope = (catalog: Catalog, merchant: MerchantResolution) =>
  askedWords(catalog, merchant) === null
    ? null
    : purchaseScope(catalog, merchant)

// The same for several stores: "stores that count as supermarkets".
export const categoryAsMany = (catalog: Catalog, id: string) =>
  id === 'other' ? 'as everyday purchases' : `as ${categoryPhrase(catalog, id)}`

// A category bought as a service reads "on" (streaming services); its own
// preposition or a parent's says so. Everything else reads "at".
export function categoryReadsOn(catalog: Catalog, id: string): boolean {
  const category = catalog.categories.find((c) => c.id === id)
  if (category?.preposition === 'on') return true
  // Places, though live entertainment itself is bought "on" (data can't say
  // "at": a new category field makes installed iPhone apps refuse releases).
  if (id.startsWith('entertainment.')) return false
  const dot = id.lastIndexOf('.')
  return dot !== -1 && categoryReadsOn(catalog, id.slice(0, dot))
}

const CATEGORY_NOTE_ISSUERS: Partial<Record<string, string>> = {
  'travel.cruise': 'chase',
  cruise_onboard: 'chase',
}

export function categoryNote(
  catalog: Catalog,
  id: string,
  ranked?: readonly { issuer: string }[],
): string | null {
  const note = catalog.categories.find((c) => c.id === id)?.note
  if (note !== undefined) {
    const issuer = CATEGORY_NOTE_ISSUERS[id]
    return issuer !== undefined &&
      ranked !== undefined &&
      !ranked.some((card) => card.issuer === issuer)
      ? null
      : note
  }
  const dot = id.lastIndexOf('.')
  return dot === -1 ? null : categoryNote(catalog, id.slice(0, dot), ranked)
}

// Kinds of bill whose billers commonly add a fee for paying by card:
// colleges, utilities and government offices, often through a payment
// processor. earnrate has no fee on file for any of them, so the sentence
// gives no number. Kept out of data/categories.yaml: a new category field
// makes installed iPhone apps refuse every later data release.
const CARD_FEE_BILLERS: Record<string, string> = {
  education: 'Schools',
  utilities: 'Utility companies',
  government: 'Government offices',
}

export const cardFeeWarning = (who: string) =>
  `${who} may charge a fee to pay by card, and it can be more than the card earns.`

// The warning on a purchase there. Null where the category's own note
// already speaks to a fee (taxes).
export function billerFeeText(catalog: Catalog, id: string): string | null {
  if (categoryNote(catalog, id) !== null) return null
  for (let at = id; ; at = at.slice(0, at.lastIndexOf('.'))) {
    const who = CARD_FEE_BILLERS[at]
    if (who !== undefined) return cardFeeWarning(who)
    if (!at.includes('.')) return null
  }
}

const HOME_SERVICE = /\b(?:internet|fiber|fios|wi-?fi|broadband|tv|landline)\b/i

// A phone company's discount for paying another way, and who still gets it.
// Null at any other store, on a gift card, for its home internet or TV, and
// for a card that gets the discount.
export function autoPayText(
  catalog: Pick<Catalog, 'billPrices'>,
  merchant: Pick<
    MerchantResolution,
    'input' | 'merchantId' | 'resolvedName' | 'giftCard'
  >,
  cardId: string | null,
): string | null {
  if (merchant.giftCard || HOME_SERVICE.test(merchant.input)) return null
  const found = catalog.billPrices?.auto_pay?.find(
    (a) => a.merchant === merchant.merchantId,
  )
  if (!found || (cardId !== null && found.cards.includes(cardId))) return null
  const off =
    found.per_line === undefined
      ? 'money off each line on'
      : `up to ${wholeDollars(found.per_line)} a line off`
  return `${merchant.resolvedName} takes ${off} eligible plans each month for ${found.called} from ${found.from}. Another card can lose you more than it earns.`
}

// Under a tax payment's pick: what the card nets after the lowest fee an IRS
// processor charges it. `fee` is dollars on this payment, or null with no
// amount, when `net` is in percent. `minimum`: the fee is the processor's
// dollar minimum, not its percent. `helpsBonus`: the payment could count
// toward a welcome bonus the pick wasn't already made for. Under a
// headline that says the net (`taxNetText`), `figure: false` leaves it out.
export function taxFeeText(p: {
  card: string
  business: boolean
  percent: number
  fee: number | null
  minimum: boolean
  net: number
  helpsBonus: boolean
  figure?: boolean
}): string {
  const charged =
    p.fee === null
      ? pct(p.percent)
      : p.minimum
        ? `${dollarsAndCents(p.fee)} on a payment this size`
        : `${pct(p.percent)} (${dollarsAndCents(p.fee)})`
  const size =
    p.fee === null ? pct(Math.abs(p.net)) : dollarsAndCents(Math.abs(p.net))
  const ahead = p.net >= HALF_CENT
  const about = p.figure === false ? '' : `about ${size} `
  const outcome = ahead
    ? `comes out ${about}ahead`
    : p.net <= -HALF_CENT
      ? `costs ${about}more than it earns`
      : 'about breaks even'
  const welcome =
    !ahead && p.helpsBonus
      ? ' It can still make sense when it gets you to a welcome bonus.'
      : ''
  return `After the lowest IRS ${p.business ? 'fee for business cards' : 'card fee'}, ${charged}, ${p.card} ${outcome}.${welcome}`
}

// On a federal tax that loses more than the open welcome bonus it's for is
// worth: `short` dollars on this payment, or, with no amount, on the
// `remaining` spending the bonus needs.
export const taxStillCostsText = (
  value: number,
  on: { short: number } | { remaining: number },
) =>
  `Even with its welcome bonus, worth about ${money(value)}, paying ${
    'short' in on
      ? `this by card costs about ${dollarsAndCents(on.short)}`
      : `${money(on.remaining)} of taxes by card costs`
  } more than it earns.`

// A tax payment's headline in the pick's place: what the card nets after
// the lowest IRS card fee, in dollars on a payment or in percent without
// one. Never a minus.
export function taxNetText(net: number, inDollars: boolean): string {
  const size = inDollars ? dollarsAndCents(Math.abs(net)) : pct(Math.abs(net))
  return net >= HALF_CENT
    ? `Nets about ${size} after the IRS fee`
    : net <= -HALF_CENT
      ? `Costs about ${size} after the IRS fee`
      : 'About breaks even after the IRS fee'
}

// Whether a fee card pays for itself, against the best no-fee card, a year.
// Never a minus: "$17 ahead", "Costs about $105".
export function feeYearFigure(net: number): string {
  const r = Math.round(net)
  return r >= 0
    ? `${wholeDollars(r)} ahead`
    : `Costs about ${wholeDollars(-net)}`
}

// The same as one of a few results side by side, where `even` is the
// "close to the best card" rule: "About even", "About $203 ahead",
// "Costs about $221".
export function feeYearResult(net: number, even: boolean): string {
  if (even) return 'About even'
  const r = Math.round(net)
  return r >= 0
    ? `About ${wholeDollars(r)} ahead`
    : `Costs about ${wholeDollars(-net)}`
}

const OTHER_TAX_FEES = 'State and local tax offices set their own fees.'

export const taxFeeAssumption = (processor: string) =>
  `Assumes a federal tax payment through ${processor}, the IRS processor that charges the least for this card. ${OTHER_TAX_FEES}`

// The same on a year of federal taxes, for the personal and business cards
// it's counted on. `fee`: the processor's dollar minimum where that's what a
// month's payment is charged, else null.
type YearFee = { percent: number; fee: number | null }
export function taxYearText(p: {
  personal: YearFee | null
  business: YearFee | null
}): string {
  const said = (f: YearFee) =>
    f.fee === null
      ? pct(f.percent)
      : `${dollarsAndCents(f.fee)} on a payment this size`
  const figures = [
    p.personal && said(p.personal),
    p.business &&
      (p.personal
        ? `${said(p.business)} for business cards`
        : said(p.business)),
  ].filter((f) => f !== null)
  return `Counts taxes as federal, at what's left after the lowest IRS ${p.personal ? 'card fee' : 'fee for business cards'} (${[...new Set(figures)].join(', or ')}), or $0 on a card that earns less. ${OTHER_TAX_FEES}`
}

// Leads the links to a category's cards, after its note.
export const CATEGORY_CARDS_LEAD = 'More on each card:'

// The card ids named by the note categoryNote gives.
export function categoryCards(catalog: Catalog, id: string): string[] {
  const category = catalog.categories.find((c) => c.id === id)
  if (category?.note !== undefined) return category.cards ?? []
  const dot = id.lastIndexOf('.')
  return dot === -1 ? [] : categoryCards(catalog, id.slice(0, dot))
}

export function categoryUnranked(catalog: Catalog, id: string): boolean {
  if (catalog.categories.find((c) => c.id === id)?.unranked) return true
  const dot = id.lastIndexOf('.')
  return dot !== -1 && categoryUnranked(catalog, id.slice(0, dot))
}

// A spending line a simulated year doesn't count, before its category's note.
export function leftOutText(label: string): string {
  return `${label} isn't counted in the year.`
}

export function earnText(
  catalog: Catalog,
  rate: number,
  currency: string,
): string {
  return currency === 'cash'
    ? `${pct(rate)} cash back`
    : `${num(rate)}x ${currencyName(catalog, currency)}`
}

// Where brand-only rewards can be spent, by the brand's stores' names:
// "REI", "Nordstrom or Nordstrom Rack".
export const brandOnlyWhere = (catalog: Catalog, at: readonly string[]) =>
  listed(
    at.map((id) => findMerchant(catalog, id)?.name ?? id),
    'or',
  )

// Where such rewards can be spent, short enough for a sentence: the brand's
// `name` in data/perks.yaml with "brands" when it has several stores ("Gap
// brands"), else its stores' names ("REI"). Only the cheat sheet's footer
// lists every store.
export function brandOnlyPlace(
  catalog: Catalog,
  currency: string,
): string | null {
  const b = catalog.perks?.brand_only?.find((x) => x.currency === currency)
  if (!b) return null
  if (b.name === undefined) return brandOnlyWhere(catalog, b.at)
  return b.at.length > 1 ? `${b.name} brands` : b.name
}

// When every card in the answer earns rewards spendable only at another
// brand: in the pick's place, with no pick.
// Under an answer for a payment many banks don't count as a purchase.
export const cashLikeNote = (
  catalog: Pick<Catalog, 'purchaseTerms'>,
  merchant: Pick<MerchantResolution, 'cashLike'>,
): string | null =>
  merchant.cashLike ? (catalog.purchaseTerms?.cash_like.note ?? null) : null

// "Gift cards earn nothing: American Express leaves them out."
export const earnsNothingText = (
  what: string,
  plural: boolean,
  issuer: string,
) =>
  `${what} ${plural ? 'earn' : 'earns'} nothing: ${issuer} leaves ${plural ? 'them' : 'it'} out.`

export const NONE_EARN = 'None of your cards earn on this.'

export const NONE_SPENDABLE =
  'None of your cards earns rewards you can spend here.'

// When none of the cards can be used for everyday purchases somewhere (store
// cards): in the pick's place.
export const NONE_USABLE =
  'None of your cards can be used for everyday purchases here.'

// A row's figure for such a card, where a row has room for its rate only:
// what it's worth at the brand, "1% · Gap only" for 5x at 0.2¢ a point, so
// a points multiplier never reads as a percent back.
export const brandOnlyShort = (rate: number, cents: number, brand: string) =>
  `${pct(rate * cents)} · ${brand} only`

// The brand in a row's figure: its `name` in data/perks.yaml, else its
// stores' names.
export function brandOnlyBrand(
  catalog: Catalog,
  currency: string,
): string | null {
  const b = catalog.perks?.brand_only?.find((x) => x.currency === currency)
  return b ? (b.name ?? brandOnlyWhere(catalog, b.at)) : null
}

// Said once below the cheat sheet's rows, for rewards a row's card earns
// that can be spent only at another brand: "REI Co-op Mastercard rewards can
// be spent only at REI."
export const brandOnlyText = (rewards: string, where: string) =>
  `${capitalize(rewards)} can be spent only at ${where}.`

// A pick's headline for such a card: its short figure ("2% · TJX only"),
// unless a foreign fee makes the card cost money here, which the headline
// then says instead.
export const brandOnlyHeadline = (
  n: number,
  brandOnly?: { short: string } | null,
) => (brandOnly && !costsBelowZero(n) ? brandOnly.short : null)

// A ranked card's row figure: "2%", "Costs 1%" (or the surface's own
// `figure`), or, for rewards spendable only at another brand, its short
// figure in place of "0%".
export const rankedFigure = (
  n: number,
  brandOnly?: { short: string } | null,
  figure: (n: number) => string = returnFigure,
) => (brandOnly && !costsBelowZero(n) ? brandOnly.short : figure(n))

// A card's figure after a sentence about it: " (2%)", or, for rewards
// spendable only at another brand (`where`, from `brandOnlyPlace`), where
// they can be spent, as their 0% here would mislead.
export const figureAside = (n: number, where: string | null) =>
  where !== null && !costsBelowZero(n)
    ? `, with rewards spendable only at ${where}`
    : ` (${returnWords(n)})`

// A point rate at a point value, in cents: "3% back".
export const backText = (rate: number, cents: number) =>
  `${pct(rate * cents)} back`

// The rate alone, once earnText has named the currency: "2%", "3x".
export const bareRate = (rate: number, currency: string) =>
  currency === 'cash' ? pct(rate) : `${num(rate)}x`

// For a purchase in a category bought only online, when the person didn't
// say how they're paying: "Assumes an online purchase, since Amazon sells
// online." Null otherwise.
export function onlineAssumption(
  catalog: Catalog,
  merchant: MerchantResolution,
  given: Channel | null,
): string | null {
  if (given !== null || merchant.channel === 'in_store') return null
  if (!onlineCategory(catalog, merchant.category)) return null
  return merchant.source === 'category'
    ? 'Assumes an online purchase.'
    : `Assumes an online purchase, ${sellsOnline(merchant.resolvedName)}.`
}

// An order picked up at the store, where paying online would change the pick.
export const PICKUP_ASSUMPTION =
  'Assumes an in-store purchase. An order paid online may earn the online rate.'

// For a kind of purchase answered as at one store of its kind: "Assumes a
// service like Netflix. Banks differ on which ones count."
export const likeAssumption = (merchant: MerchantResolution): string | null =>
  merchant.like
    ? `Assumes a service like ${merchant.like.name}. Banks differ on which ones count.`
    : null

export const LOCAL_CURRENCY =
  "If a card machine offers to charge you in dollars, choose the local currency. Paying in dollars adds the shop's exchange rate and fees."

// After a place an answer didn't use. The CLI says its --country option
// instead (`withCountryOption` in src/cli/args.ts).
export const SAY_ABROAD =
  "If you're paying outside the U.S., say so and foreign fees are counted."

// What an answer took from where it's paid: "abroad" sets it outside the
// U.S., and a web address in the country it ends in; other trailing words
// ("in paris", "in december") aren't read, and it's ranked at home until the
// person says otherwise.
// Null when a country came with the question.
export function placeAssumption(
  merchant: MerchantResolution,
  foreign: boolean,
): string | null {
  const place = merchant.place
  if (place === undefined) return null
  const at = place.country === undefined ? null : countryOf(place.country)
  if (at)
    return `Assumes ${place.words} charges in ${placeWords(at).replace(/\.$/, '')}.`
  if (place.abroad) return `Took "${place.words}" to mean outside the U.S.`
  if (foreign) return null
  return namesUsState(place.words)
    ? `Didn't use "${place.words}": ranked this as a U.S. purchase.`
    : `Didn't use "${place.words}": ranked this as a U.S. purchase. ${SAY_ABROAD}`
}

// Said once for a year with a foreign store's web address in it.
export function foreignSpendingNotes(
  merchants: readonly MerchantResolution[],
): string[] {
  const at = merchants.filter((m) => m.place?.country !== undefined)
  return at.length === 0
    ? []
    : [
        ...new Set(at.flatMap((m) => placeAssumption(m, true) ?? [])),
        "Spending outside the U.S. counts after each card's foreign transaction fee.",
      ]
}

// Words after "in" that could name a place outside the U.S., where the answer
// would be another one, or a country only assumed.
export const placeUnread = (
  { place }: MerchantResolution,
  foreign: boolean,
): boolean =>
  place !== undefined &&
  (place.country !== undefined ||
    (!place.abroad &&
      !foreign &&
      !namesUsState(place.words) &&
      !namesWhen(place.words)))

// The reason an online store's purchases count as online ones, for answers
// and the store's page: "since Chewy sells online".
export const sellsOnline = (name: string) => `since ${name} sells online`

export const excludedRateText = (
  excludedRate: string,
  merchant: string,
  online: { rate: string; domain: string } | null,
) =>
  `${excludedRate} doesn't count ${merchant}${online === null ? '' : `; ${online.domain} earns ${online.rate}`}.`

// "Assumes Vons counts as a supermarket; for Amex Gold, American Express
// names it as one." `namedBy` is the issuers whose own lists name the store
// as its category, with the cards in the answer that earn by those lists.
// `leftOut`: a card in the answer says its rate there leaves the store out.
export function codesAs(
  catalog: Catalog,
  merchant: MerchantResolution,
  namedBy: { issuer: string; cards: string[] }[] = [],
  leftOut = false,
): string {
  if (
    merchant.channel === 'in_store' &&
    onlineCategory(catalog, merchant.category) &&
    // Their own online rates count however they're bought.
    !['grocery.online', 'meal_kit'].includes(merchant.category)
  )
    return `${merchant.resolvedName} sells online, but you said you're buying in store, so rates for online shopping don't apply.`
  const named = namedBy
    .map((n) =>
      n.cards.length > 3
        ? `; ${n.issuer} names it as one for ${String(n.cards.length)} of its cards`
        : `; for ${listed(n.cards)}, ${n.issuer} names it as one`,
    )
    .join('')
  const name = nameInSentence(catalog, merchant)
  const bought =
    merchant.giftCard?.own && merchant.merchantId !== null
      ? withArticle(`${name} gift card`)
      : name
  const as = categoryAs(catalog, merchant.category)
  // "a hotel booked through Chase Travel", "cruises booked through …".
  const booking = bought === name && name !== merchant.resolvedName
  const several = booking && /^[a-z ]+s through /.test(name)
  const said = booking
    ? (several ? bought : withArticle(bought)).replace(
        ' through ',
        ' booked through ',
      )
    : bought
  return leftOut
    ? `Assumes most cards count ${said} ${as}${named}.`
    : `Assumes ${said} ${several ? 'count' : 'counts'} ${as}${named}.`
}

export const MERCHANT_CODE_LEAD = 'Category code:'

// Assumptions minus the merchant code, which says nothing to a shopper:
// what earnrate.dev and the iPhone app show under an answer.
export const shopperAssumptions = (lines: string[]) =>
  lines.filter((l) => !l.startsWith(MERCHANT_CODE_LEAD))

// An answer's verdict on earnrate.dev and the iPhone app: "Use Amex Gold:
// 4% back, about $3.20, plus $5 back from its Dunkin' credit."
export const USE_CARD = 'Use'
export const FOR_WELCOME_BONUS = 'for its welcome bonus'
export const BEST_CARD = 'Best card'
export const NONE_OF_YOURS = 'None of your cards work here.'

export function verdictDetail(
  effectiveReturnPct: number,
  earned: number | null,
  credit:
    | (CreditDollarWords & {
        dollars: number | null
        period: Credit['period']
        assumedUsed?: true
      })
    | null,
): string {
  return [
    backWords(effectiveReturnPct),
    ...(earned === null || pct(effectiveReturnPct) === '0%'
      ? []
      : [`about ${dollarsAndCents(Math.abs(earned))}`]),
    ...(credit?.dollars ? [`plus ${creditPlus(credit, credit.dollars)}`] : []),
    ...(credit?.assumedUsed ? [creditAssumedUsedText(credit)] : []),
  ].join(', ')
}

// After a headline's figure, for a travel site's credit earnrate can't
// track, whose part of a booking may earn nothing: "assuming its Chase
// Travel hotel credit is already used this cardmember year".
export const creditAssumedUsedText = (
  c: CreditCalled & { period: Credit['period'] },
) =>
  `assuming its ${creditCalled(c)} is already used ${CREDIT_THIS_PERIOD[c.period]}`

// "Costco takes only Visa in-store. Can't use: Amex Gold.", one line per
// reason, for the cards in a wallet an answer leaves out.
export function cantUseLines(
  excluded: { cardId: string; reason: string }[],
  name: (cardId: string) => string,
): string[] {
  const byReason = new Map<string, string[]>()
  for (const e of excluded)
    byReason.set(e.reason, [...(byReason.get(e.reason) ?? []), name(e.cardId)])
  return [...byReason].map(
    ([reason, cards]) => `${reason} Can't use: ${listed(cards)}.`,
  )
}

// The same for an answer from every card, which counts them instead.
export function leftOutLines(excluded: { reason: string }[]): string[] {
  const byReason = new Map<string, number>()
  for (const e of excluded)
    byReason.set(e.reason, (byReason.get(e.reason) ?? 0) + 1)
  return [...byReason].map(
    ([reason, count]) =>
      `${reason} ${count === 1 ? 'One card' : `${String(count)} cards`} left out.`,
  )
}

// An answer from every card says so, a pick ("Picked from …") or a list
// ("Ranked from …"), and that it isn't from the saved cards when there are
// some.
export const fromEveryCardText = (how: 'Picked' | 'Ranked', saved: boolean) =>
  `${how} from every card earnrate knows${saved ? ', not just your saved cards' : ''}.`

// Where an answer's own cards came from: a saved wallet, or named for this
// answer only (`--cards`, the MCP `cards` input), which saves nothing.
export const heldCardText = (named: boolean) =>
  named ? 'One of the cards you named.' : 'In your wallet.'
export const heldCardsEarn = (named: boolean) =>
  named ? 'The cards you named earn' : 'Your wallet earns'
// Where foreign transaction fees are more than the rewards.
export const heldCardsCost = (named: boolean) =>
  named ? 'The cards you named cost' : 'Your wallet costs'

// The iPhone app's note over an answer from every card.
export const EVERY_CARD_NOTE =
  'From every personal card earnrate knows. Add yours in My wallet to rank only those.'
export const EVERY_CARD_TOO =
  'From every personal card earnrate knows. Yours are marked.'

// A store earnrate can't place, said once: as the engine's answers say it,
// and as a screen with kinds of places to tap says it instead.
const PREPAID_GIFT_CARD =
  /^(?:an? )?(?:(?:visa|mastercard|amex|american express|prepaid) )*gift ?cards?$/i
export const unknownStoreWarning = (input: string) =>
  PREPAID_GIFT_CARD.test(input.trim())
    ? "A gift card earns what the store selling it does, so these are each card's everyday rates. Say where you're buying it for bonus rates."
    : `earnrate doesn't know "${input}" yet, so these are each card's everyday rates. Say what kind of place it is for bonus rates.`
// A store earnrate doesn't know, answered for the kind of place the asker
// gave.
export const callerCategoryWarning = (input: string, as: string) =>
  `earnrate doesn't know "${input}", so it's treated ${as} here; your statement shows how it really counts.`
export const unknownStoreExploreWarning = unknownStoreWarning
export const unknownStoreTapText = (name: string) =>
  `earnrate doesn't know “${name}” yet, so these are each card's everyday rates. Tap the kind of place it is for bonus rates.`

// A store's name inside a sentence. A travel site booking the data says
// is for a kind of thing ("activities") reads lowercase there ("earnrate
// knows activity through Capital One Travel"); a brand ("Airbnb through
// Amex Travel"), a site named for what it books ("AAdvantage Hotels") and
// every store keep their capitals.
export function nameInSentence(
  catalog: Pick<Catalog, 'travelSites'> | undefined,
  merchant: Pick<MerchantResolution, 'resolvedName' | 'bookedThrough'> & {
    merchantId?: string | null
  },
): string {
  const booked = merchant.bookedThrough
  if (booked !== undefined && !booked.assumed)
    return booked.brand === null
      ? lowerFirst(merchant.resolvedName)
      : merchant.resolvedName
  const site = catalog?.travelSites?.find(
    (s) => s.merchant === merchant.merchantId,
  )
  return site?.what !== undefined &&
    /^[a-z]/.test(site.what) &&
    site.site !== merchant.resolvedName
    ? lowerFirst(merchant.resolvedName)
    : merchant.resolvedName
}

// With one card that costs more than it earns there's nothing to recommend:
// "Wells Fargo Active Cash costs 1%", never "Use" it. The same with any
// number of cards on a federal tax, which needs no card.
export const onlyCosts = (rec: {
  ranked: { effectiveReturnPct: number }[]
  taxNet: { headline: string } | null
  bonus: { stillCosts?: string } | null
}): boolean =>
  rec.taxNet
    ? (rec.bonus === null || rec.bonus.stillCosts !== undefined) &&
      /^Costs /.test(rec.taxNet.headline)
    : rec.ranked.length === 1 &&
      rec.bonus === null &&
      costsBelowZero(rec.ranked[0]?.effectiveReturnPct ?? 0)

export const LIKELY_ANSWER = 'This is a likely answer, not a sure one.'

// How sure an answer is, said as a sentence rather than a label.
export function confidenceText(
  confidence: Confidence,
  merchant: Pick<MerchantResolution, 'source' | 'resolvedName' | 'cashLike'> & {
    merchantId?: string | null
  },
  catalog?: Pick<Catalog, 'travelSites'>,
): string {
  if (confidence === 'low') return 'This is a guess.'
  if (confidence === 'medium') return LIKELY_ANSWER
  const name = nameInSentence(catalog, merchant)
  // A kind of booking on a travel site has no name of its own to know, nor
  // does a kind of payment.
  return merchant.source === 'category' ||
    merchant.cashLike ||
    name !== merchant.resolvedName
    ? 'This is a sure answer.'
    : `earnrate knows ${name}, so this is a sure answer.`
}

// A card whose terms don't say whether a kind of place ("zoos") counts.
export const unclearTermsText = (
  card: string,
  places: string,
  pct: number,
  picked: string | null,
) =>
  `${possessive(card)} terms don't say whether ${places} count. If they do, it ${earnsWords(pct)} here${picked === null ? '' : ` when ${picked}`}.`

// The question under that notice, with kinds of places to pick from.
export const placeKindAsk = (name: string) => `What kind of place is “${name}”?`
export const SOMETHING_ELSE = 'Something else'

// The code behind "counts as a supermarket", for whoever wants it: "Usual
// merchant code: MCC 5411." Said after the plain-words assumptions, and
// left off the site, where it says nothing to a shopper.
export function merchantCodeText(
  catalog: Catalog,
  merchant: MerchantResolution,
): string | null {
  if (
    merchant.source === 'category' ||
    merchant.source === 'none' ||
    merchant.category === 'other' ||
    (merchant.channel === 'in_store' &&
      onlineCategory(catalog, merchant.category))
  )
    return null
  const mcc = merchant.likelyMcc ?? singleMcc(catalog, merchant.category)
  return mcc === null ? null : `${MERCHANT_CODE_LEAD} usually ${String(mcc)}.`
}

// Cards ranked at their own currency's value, though the person saved a
// higher one for the currency they'd combine into with another card: "Chase
// Freedom Unlimited counts as cash back at 1¢: your saved 1.5¢ for Chase
// Ultimate Rewards (UR) needs a Chase Sapphire Preferred, Chase Sapphire
// Reserve or Chase Ink Business Preferred to combine its rewards with."
export const unpooledText = (
  catalog: Catalog,
  p: {
    cards: string[]
    own: string
    ownCents: number
    pool: string
    savedCents: number
    with: string[]
  },
) =>
  `${listed(p.cards.map(shortCardName))} ${p.cards.length === 1 ? 'counts' : 'count'} as ${midSentence(currencyName(catalog, p.own))} at ${num(p.ownCents)}¢: your saved ${num(p.savedCents)}¢ for ${currencyLabel(catalog, p.pool)} needs ${withArticle(listed(p.with.map(shortCardName), 'or'))} to combine ${p.cards.length === 1 ? 'its' : 'their'} rewards with.`

// Cards ranked from every card at the value of the currency they'd combine
// into through a card the person holds: "Chase Freedom Unlimited counts as
// Chase Ultimate Rewards (UR) at 1.5¢, combined with your Sapphire
// Preferred."
export const pooledText = (
  catalog: Catalog,
  p: { cards: string[]; pool: string; cents: number; with: string[] },
) =>
  `${listed(p.cards.map(shortCardName))} ${p.cards.length === 1 ? 'counts' : 'count'} as ${currencyLabel(catalog, p.pool)} at ${num(p.cents)}¢, combined with your ${listed(p.with)}.`

export const YOUR_SAVED_VALUE = 'your saved value'

// "Points count at 1.7¢ for Amex Membership Rewards (your saved value); at
// 1¢ for Citi ThankYou points." for the currencies an answer ranks, the
// ones `saved` says are the person's own first, or null when every card
// shown earns cash.
export function pointValuesText(
  catalog: Catalog,
  shown: { currency: string; centsPerUnit: number }[],
  saved: readonly string[] = [],
): string | null {
  const values = new Map<string, number>()
  // Brand-only rewards away from their brand count at 0¢, which their
  // card's own line explains.
  for (const e of shown)
    if (e.currency !== 'cash' && e.centsPerUnit > 0)
      values.set(e.currency, e.centsPerUnit)
  if (values.size === 0) return null
  const own = [...values].filter(([id]) => saved.includes(id))
  const rest = [...values].filter(([id]) => !saved.includes(id))
  const names = (ids: [string, number][], cents: number) =>
    ids.filter(([, c]) => c === cents).map(([id]) => currencyName(catalog, id))
  const byCents = (ids: [string, number][]) =>
    [...new Set(ids.map(([, c]) => c))].map(
      (cents) => `at ${num(cents)}¢ for ${listed(names(ids, cents))}`,
    )
  if (!own.some(([, c]) => rest.some(([, r]) => r === c))) {
    const ownPart =
      own.length === 0
        ? []
        : [
            `${byCents(own).join('; ')} (${YOUR_SAVED_VALUE}${own.length === 1 ? '' : 's'})`,
          ]
    return `Points count ${[...ownPart, ...byCents(rest)].join('; ')}.`
  }
  // A value shared by a saved and a default currency is one clause.
  const clauses = [...new Set([...own, ...rest].map(([, c]) => c))].map(
    (cents) => {
      const mine = names(own, cents)
      const others = names(rest, cents)
      const marked =
        mine.length === 0
          ? []
          : [
              `${others.length === 0 ? listed(mine) : mine.join(', ')} (${YOUR_SAVED_VALUE}${mine.length === 1 ? '' : 's'})`,
            ]
      return `at ${num(cents)}¢ for ${listed([...marked, ...others])}`
    },
  )
  return `Points count ${clauses.join('; ')}.`
}

export const NETWORK_NAMES: Record<string, string> = {
  visa: 'Visa',
  mastercard: 'Mastercard',
  amex: 'American Express',
  discover: 'Discover',
  store: 'store card',
}

export const ACCEPTANCE_UNCHECKED = 'Check which cards it takes.'

export const TERRITORY_FEES =
  "In U.S. territories, foreign fees count unless a bank's terms rule them out."

export const FOREIGN_ASSUMPTION =
  'Treats this as a purchase outside the U.S.: each card is ranked after its foreign transaction fee.'

export const foreignFeeAssumption = (country: string): string =>
  isUsTerritory(country) ? TERRITORY_FEES : FOREIGN_ASSUMPTION

// The fee as a fee, never beside a card's name where it reads as a rate:
// "Citi Double Cash charges a 3% foreign transaction fee here"; with
// different fees, "Double Cash and Amex Gold charge a 3% foreign
// transaction fee and Blue Cash Preferred charges 2.7% here".
export function foreignFeesText(
  cards: readonly { name: string; fee: number }[],
  may = false,
): string {
  const groups: { fee: number; names: string[] }[] = []
  for (const c of cards) {
    const group = groups.find((g) => g.fee === c.fee)
    if (group) group.names.push(c.name)
    else groups.push({ fee: c.fee, names: [c.name] })
  }
  const parts = groups.map((g, i) => {
    const verb = may
      ? 'may charge'
      : g.names.length === 1
        ? 'charges'
        : 'charge'
    return i === 0
      ? `${listed(g.names)} ${verb} a ${pct(g.fee)} foreign transaction fee`
      : `${listed(g.names)} ${verb} ${pct(g.fee)}`
  })
  // Not `listed`: it moves a part with "and" in it to the end.
  const last = parts.pop() ?? ''
  return `${parts.length === 0 ? last : `${parts.join(', ')} and ${last}`} here`
}

// Why a card wins a tie with cards that earn the same: "because more
// businesses take Mastercard than American Express".
export const widerTakenText = (network: string, others: readonly string[]) =>
  `because more businesses take ${NETWORK_NAMES[network] ?? network} than ${listed(
    [...new Set(others)].map((n) => NETWORK_NAMES[n] ?? n),
    'or',
  )}`

// "Takes only Visa." for a store that leaves a major network out ("Takes
// only Visa in-store." when that's only how it's bought there), and
// "Takes Visa, Mastercard, American Express and Discover." for one that
// takes them all.
export function takesNetworks(
  accepts: readonly string[],
  channel: Channel | null = null,
): string {
  const names = listed(accepts.map((n) => NETWORK_NAMES[n] ?? n))
  return Network.options.every((n) => accepts.includes(n))
    ? `Takes ${names}.`
    : `Takes only ${names}${channelWhere(channel)}.`
}

// " in-store" or " online" when that's the only way a store is bought.
export const channelWhere = (channel: Channel | null) =>
  channel === 'in_store' ? ' in-store' : channel === 'online' ? ' online' : ''

// A store that leaves networks out, for a short line: "Visa only in-store",
// "Visa or Mastercard only".
export const onlyNetworksText = (
  accepts: readonly string[],
  channel: Channel | null,
) =>
  `${accepts.map((n) => NETWORK_NAMES[n] ?? n).join(' or ')} only${channelWhere(channel)}`

// A network as people say it at checkout: "an Amex", "a non-Amex card".
export const NETWORK_SHORT: Record<string, string> = {
  ...NETWORK_NAMES,
  amex: 'Amex',
}

// How a purchase is paid, mid-sentence: "2% cash back with Apple Pay".
export const PAYMENT_PHRASES: Record<PaymentMethod, string> = {
  card: 'with the card itself',
  'apple-pay': 'with Apple Pay',
  'google-pay': 'with Google Pay',
  paypal: 'through PayPal checkout',
}

export const paidText = (payment: PaymentMethod) =>
  `Counts this as paid ${PAYMENT_PHRASES[payment]}, as you said.`

export const paymentUnknownText = (
  name: string,
  payment: PaymentMethod,
  earn: string,
  standard: string,
  sent = false,
) =>
  `${sent ? 'Sent through PayPal' : capitalize(PAYMENT_PHRASES[payment])}, ${name} would earn ${earn} here, instead of the ${standard} it's ranked at. Say how you're paying to count it.`

export const amountUnknownText = (
  name: string,
  amount: number,
  earn: string,
  standard: string,
) =>
  `On a purchase of ${money(amount)} or more, ${name} would earn ${earn} here, instead of the ${standard} it's ranked at. Give the amount to count it.`

// For answers that never ask how each purchase is paid (cheat sheets and
// simulations): which cards' rates that need a way of paying are left out.
export function paymentNote(
  cards: { name: string; card: Card }[],
): string | null {
  const payments = new Set<PaymentMethod>()
  const names: string[] = []
  for (const { name, card } of cards) {
    const needs = card.rules.flatMap((r) =>
      r.requires?.payment === undefined ? [] : [r.requires.payment],
    )
    if (needs.length === 0) continue
    names.push(name)
    for (const p of needs) payments.add(p)
  }
  if (names.length === 0) return null
  return `Rates ${listed(
    [...payments].map((p) => PAYMENT_PHRASES[p]),
    'or',
  )} (${listed(names)}) aren't counted: this ranks each card by what it earns however you pay.`
}

// A name with its own "and" ("drugstores and pharmacies") would run into the
// list's: those lists use commas only, with those names last.
// "Up to $1,500 of spending a quarter, then 1% cash back"
export const capSentence = (
  cap: { amount: number; period: keyof typeof CAP_PERIODS },
  then: string,
  of = 'spending',
  aside = '', // " (shared with …)", after the period
) =>
  `Up to ${wholeDollars(cap.amount)} of ${of} ${CAP_PERIODS[cap.period]}${aside}, then ${then}`

// "a Costco membership", "an Uber credit", "a United card", "an IHG card":
// by sound. Capitals spelled aloud go by the letter's name ("an REI", "a U.S.
// Bank"), those said as a word by the word ("a LEGO", "an UGG").
export function withArticle(name: string): string {
  const [capitals] = /^[A-Z](?:[A-Z&.-]{1,5}(?![a-z])| )/.exec(name) ?? []
  const spelled =
    capitals !== undefined &&
    !/^(UGG|[B-DF-HJ-NP-TV-Z]{1,2}([AEIOU]{1,2}[B-DF-HJ-NP-TV-Z]{1,2})+[AEIOU]?)$/.test(
      capitals,
    )
  const an = spelled
    ? /^[AEFHILMNORSX]/.test(name)
    : /^([aeiou]|x[^aeiouy])/i.test(name) &&
      !/^(uni|us|ut|eu|one\b|once\b|onepay)/i.test(name)
  return `${an ? 'an' : 'a'} ${name}`
}

// A card's name as people say it: "Amex Blue Cash Preferred", not "American
// Express Blue Cash Preferred Card".
export const shortCardName = (name: string) =>
  name
    .replace(/^American Express /, 'Amex ')
    .replace(/^The (.+) Card from American Express$/, 'Amex $1')
    // The airline's own name is all that would be left.
    .replace(
      /^(Aer Lingus|British Airways|Iberia) Visa Signature Card$/,
      '$1 Visa',
    )
    // "Card" is part of Apple Card's name, not a suffix, and without it
    // "United Club" reads as the airline's lounge and the rest as the store.
    .replace(/^(Nordstrom|Kohl's) Credit Card$/, '$1 Card')
    .replace(
      / (Visa Signature |Visa Infinite )?(Credit )?(?<!^Apple |^United Club |^Kohl's |^Nordstrom )Card$/,
      '',
    )
    .replace(/ Card by /, ' by ')

// A card's short name, or a bank's, where cards are picked and room is tight:
// "BofA Customized Cash Rewards".
export const pickerName = (name: string) =>
  name.replace(/^Bank of America\b/, 'BofA')

// A card with none, on its pill and in Next card's filter.
export const NO_FEE_FILTER = 'No annual fee'

// Under suggested cards, for the banks the person chose to skip.
export const skippedIssuersText = (
  catalog: Catalog,
  issuers: readonly string[],
) =>
  `Leaves out cards from ${listed(issuers.map((i) => catalog.issuers.find((x) => x.id === i)?.name ?? i))}, as you asked.`

// Whether a name already says a label, as whole words: "Costco Anywhere Visa
// by Citi" says "Citi".
export const nameSays = (name: string, label: string) =>
  ` ${name} `.toLowerCase().includes(` ${label.toLowerCase()} `)

// "Amex Platinum's", "Capital One Savor Rewards'", and "Kohl's" as it is.
export const possessive = (name: string) =>
  /['’]s$/.test(name) ? name : name.endsWith('s') ? `${name}'` : `${name}'s`

export const listed = (parts: string[], joiner = 'and') => {
  const anded = parts.filter((p) => p.includes(' and '))
  if (anded.length > 0)
    return [...parts.filter((p) => !p.includes(' and ')), ...anded].join(', ')
  return parts.length <= 2
    ? parts.join(` ${joiner} `)
    : `${parts.slice(0, -1).join(', ')} ${joiner} ${parts.at(-1) ?? ''}`
}

// Like `listed`, for a short line: all of them when they fit in a few words,
// else the first one or two and a count: "Lululemon, Resy and 4 more". One
// left over is named, never "and 1 more".
export const listedFew = (parts: string[], room = 36) => {
  if (parts.length <= 1 || listed(parts).length <= room) return listed(parts)
  const first = [
    ...parts.filter((p) => !p.includes(' and ')),
    ...parts.filter((p) => p.includes(' and ')),
  ].slice(0, 2)
  if (first.join(', ').length > room - 8) first.splice(1)
  if (parts.length - first.length <= 1) return listed(parts)
  return `${first.join(', ')} and ${String(parts.length - first.length)} more`
}

// Options to pick from, in order: semicolons when a name has its own comma
// ("TV, internet & streaming").
export const optionList = (names: string[]) =>
  names.join(names.some((n) => n.includes(',')) ? '; ' : ', ')

// Like `listed`, in the given order: when a part has its own "and", the
// last joiner takes a comma so the parts stay apart. Not for an "and"
// inside a name ("Renowned Hotels and Resorts stays"), which can't be read
// as the joiner.
const ownAnd = (part: string, joiner: string) =>
  new RegExp(` ${joiner} (?![A-Z])`).test(part)
export const inOrder = (parts: string[], joiner = 'and') =>
  parts.length <= 1
    ? (parts[0] ?? '')
    : `${parts.slice(0, -1).join(', ')}${parts.some((p) => ownAnd(p, joiner)) ? ',' : ''} ${joiner} ${parts.at(-1) ?? ''}`

const NUMBERS: Record<string, string> = {
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
}

const CHOSEN_CATEGORY = 'chosen category'

// "five-percent" reads "5%" and "three-x" reads "3x"; other ids read as words.
export function choiceName(id: string): string {
  if (id === 'self-select') return CHOSEN_CATEGORY
  return words(
    id.replace(
      /\b(one|two|three|four|five|six)-(percent|x)\b/g,
      (_, n: string, unit: string) =>
        `${NUMBERS[n] ?? n}${unit === 'x' ? 'x' : '%'}`,
    ),
  )
}

// Period words in one place: a cap of $1,500 "a quarter", a "quarterly" cap,
// a category picked "each quarter".
export const CAP_PERIODS: Record<Cap['period'], string> = {
  month: 'a month',
  quarter: 'a quarter',
  calendar_year: 'a calendar year',
  cardmember_year: 'a cardmember year',
}

// "for 2026-Q4", or "this cardmember year": a cardmember year's key is the
// year it started, which reads as the calendar year.
export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

// A period key from periodKey in words: "for November 2026", "for Q4
// 2026", "for July through December 2026", "for 2026".
export function periodPhrase(kind: Credit['period'], key: string): string {
  const year = key.slice(0, 4)
  switch (kind) {
    case 'cardmember_year':
      return 'this cardmember year'
    case 'month':
      return `for ${MONTH_NAMES[Number(key.slice(5, 7)) - 1] ?? key} ${year}`
    case 'quarter':
      return `for ${key.slice(5)} ${year}`
    case 'half_year':
      return `for ${key.endsWith('H1') ? 'January through June' : 'July through December'} ${year}`
    case 'calendar_year':
      return `for ${key}`
  }
}

// A period key in words, without "for": "Q2 2027", "November 2026",
// "July through December 2026", "2026".
export function periodKeyWords(key: string): string {
  const year = key.slice(0, 4)
  const rest = key.slice(5)
  if (/^Q[1-4]$/.test(rest)) return `${rest} ${year}`
  if (rest === 'H1' || rest === 'H2')
    return periodPhrase('half_year', key).slice('for '.length)
  if (/^\d{2}$/.test(rest))
    return periodPhrase('month', key).slice('for '.length)
  return key
}

// Several period keys: a year's quarters in a row read as one range, "Q2–Q4
// 2027"; "Q4 2026 and Q1 2027".
export function periodKeysText(keys: readonly string[]): string {
  const parts: string[] = []
  let run: number[] = []
  let runYear = ''
  const flush = () => {
    const first = run[0]
    const last = run.at(-1)
    if (first === undefined || last === undefined) return
    parts.push(
      first === last
        ? `Q${String(first)} ${runYear}`
        : `Q${String(first)}–Q${String(last)} ${runYear}`,
    )
    run = []
  }
  for (const key of keys) {
    const quarter = /^(\d{4})-Q([1-4])$/.exec(key)
    if (!quarter) {
      flush()
      parts.push(periodKeyWords(key))
      continue
    }
    const [, year = '', q = ''] = quarter
    if (year !== runYear || run.at(-1) !== Number(q) - 1) flush()
    runYear = year
    run.push(Number(q))
  }
  flush()
  return listed(parts)
}

// "Cash+'s supermarkets cap"; a label that's a phrase of its own ("the 2
// categories you pick each quarter") goes after the noun.
export const capNamed = (owner: string, label: string) =>
  /^the /.test(label) ? `${owner} cap on ${label}` : `${owner} ${label} cap`

export const CAP_ADJECTIVES: Record<Cap['period'], string> = {
  month: 'monthly',
  quarter: 'quarterly',
  calendar_year: 'calendar-year',
  cardmember_year: 'cardmember-year',
}

// "the $15,000 calendar-year spend", for a spend bonus.
export const MILESTONE_PERIODS: Record<Milestone['period'], string> = {
  calendar_year: 'calendar-year',
  cardmember_year: 'cardmember-year',
}

export const PICK_PERIODS: Record<Choice['period'], string> = {
  month: 'each month',
  quarter: 'each quarter',
  calendar_year: 'each year',
  until_changed: 'until you change it',
}

// Beside a year that counts categories the issuer picks, where the person
// saved none: "Amex Business Gold (restaurants, gas)".
export const assumedCategoriesText = (
  cards: { card: string; names: string[] }[],
) =>
  `Assumes the best categories for this spending: ${cards.map((c) => `${c.card} (${optionList(c.names)})`).join(', ')}.`

// "a quarterly category"; a pick kept until changed has no period word.
export const PICK_ADJECTIVES: Record<Choice['period'], string> = {
  month: 'monthly',
  quarter: 'quarterly',
  calendar_year: 'yearly',
  until_changed: '',
}

type ChoiceWording = Pick<Choice, 'pick' | 'period'> & {
  automatic?: boolean | undefined
}

// "the 2 categories you pick each quarter", or for a card whose issuer
// applies the bonus itself, "the category you spend the most in each month".
// `oneOf` reads as one option of several: "one of the 2 categories …".
export function choicePhrase(c: ChoiceWording, oneOf = false): string {
  const which =
    c.pick === 1
      ? 'the category'
      : `${oneOf ? 'one of ' : ''}the ${String(c.pick)} categories`
  const when = c.period === 'until_changed' ? '' : ` ${PICK_PERIODS[c.period]}`
  return c.automatic
    ? `${which} you spend the most in${when}`
    : `${which} you pick${when}`
}

// What earning a picked rate takes, for an answer's conditions: "Needs
// dining as its top-category pick (picked each month)", or for an automatic
// choice, "Counts when dining is the category you spend the most in that
// month".
export function pickCondition(
  c: ChoiceWording,
  options: string,
  name: string,
): string {
  if (c.automatic) {
    const period = {
      month: ' that month',
      quarter: ' that quarter',
      calendar_year: ' that year',
      until_changed: '',
    }[c.period]
    return c.pick === 1
      ? `Counts when ${options} is the category you spend the most in${period}`
      : `Counts when ${options} is one of the ${String(c.pick)} categories you spend the most in${period}`
  }
  return `Needs ${options} as its ${pickCalled(name)} (${c.period === 'until_changed' ? 'kept ' : 'picked '}${PICK_PERIODS[c.period]})`
}

// A pick by its choice's name or rate: "5% pick", "chosen category".
export const pickCalled = (name: string, picks = 1) =>
  name === CHOSEN_CATEGORY ? name : `${name} ${picks === 1 ? 'pick' : 'picks'}`

// Intro rates (a card's first 365 days): "first year", "first 90 days".
export const introPeriod = (days: number) =>
  days === 365 ? 'first year' : `first ${String(days)} days`
export const introAdjective = (days: number) =>
  days === 365 ? 'first-year' : `${String(days)}-day`
// Asking for an opening date: "if it opened in the last year".
export const introSince = (days: number) =>
  days === 365 ? 'in the last year' : `in the last ${String(days)} days`

// "6% cash back in your first year, through Mar 3, 2027; 3% cash back after
// that."
export const introRateText = (
  earn: string,
  standard: string,
  days: number,
  until: string,
) =>
  `${earn} in your ${introPeriod(days)}, through ${shortDate(until)}; ${standard} after that.`

// For a card whose opening date isn't known: it's never assumed to be new.
export const introUnknownText = (
  name: string,
  earn: string,
  standard: string,
  days: number,
) =>
  `A ${introAdjective(days)} rate may apply on ${name}: ${earn} here in an account's ${introPeriod(days)}, instead of the ${standard} it's ranked at. Give the card's opening date if it opened ${introSince(days)}.`

export const introEndsText = (name: string, days: number, until: string) =>
  `${possessive(name)} ${introAdjective(days)} rate ends after ${shortDate(until)}; from then on it earns its standard rates.`

// Statement credits. Always dollars, never a percentage.
export const CREDIT_PERIODS: Record<Credit['period'], string> = {
  month: 'each month',
  quarter: 'each quarter',
  half_year: 'each half year',
  calendar_year: 'each calendar year',
  cardmember_year: 'each cardmember year',
}

export const CREDIT_THIS_PERIOD: Record<Credit['period'], string> = {
  month: 'this month',
  quarter: 'this quarter',
  half_year: 'this half year',
  calendar_year: 'this year',
  cardmember_year: 'this cardmember year',
}

export const ENROLL_FIRST = 'enroll first'

// How a credit is set up, in its issuer's word: enrolled in, activated or
// opted in to (Chase), and `with` the membership activated with the card
// that it comes with (DashPass), when it isn't the credit itself. `yearly`:
// the issuer wants it done again each year.
export type CreditVerb = 'enroll' | 'activate' | 'opt in'
export type CreditSetup = {
  verb: CreditVerb
  with: string | null
  yearly?: boolean
}
export const ENROLLED: CreditSetup = { verb: 'enroll', with: null }

const eachYear = (s: CreditSetup) => (s.yearly === true ? ' each year' : '')

// "enroll first", "activate first", "activate DashPass first", "opt in
// each year"
export const setUpFirst = (s: CreditSetup = ENROLLED) =>
  s.with !== null
    ? `${s.verb} ${s.with} first`
    : s.yearly === true
      ? `${s.verb} each year`
      : `${s.verb} first`

const DONE: Record<CreditVerb, string> = {
  enroll: 'enrolled',
  activate: 'activated',
  'opt in': 'opted in to',
}

// The wallet's mark for a credit set up, in the issuer's word: "then mark it
// activated". One mark whatever the word (`enrolled` in a wallet file).
// "in your wallet" is left off "opted in", which would read "in in".
export const markSetUp = (
  s: CreditSetup = ENROLLED,
  many = false,
  inWallet = false,
) => {
  const done = s.verb === 'opt in' ? 'opted in' : DONE[s.verb]
  const where = inWallet && s.verb !== 'opt in' ? ' in your wallet' : ''
  return `then mark ${many ? 'them' : 'it'} ${done}${where}`
}

// "Enroll in", "Activate", "Opt in to": the verb before what's set up.
const verbOn = (verb: CreditVerb) =>
  verb === 'enroll' ? 'Enroll in' : verb === 'opt in' ? 'Opt in to' : 'Activate'

// The issuer's step before marking a credit enrolled in the wallet: "enroll
// with American Express", "activate DashPass with the card", "opt in with
// Chase each year".
export const setUpStep = (s: CreditSetup = ENROLLED, issuer = 'the bank') =>
  s.with === null
    ? `${s.verb} with ${issuer}${eachYear(s)}`
    : `${s.verb} ${s.with} with the card`

// The group of cards with a credit at the store, shown before the ranking.
export const CREDIT_GROUP = 'With a statement credit'

// A credit the cardholder said they don't use, in list_wallet.
export const CREDIT_SKIPPED = "marked as one you don't use, so it isn't counted"

// A listed credit (`listed` on a card's credit): shown and counted against
// the fee like any other, never toward a purchase. A card with no annual
// fee has nothing to count it against.
const LISTED_CREDIT =
  "earnrate can't tell which purchases it covers, so it only counts against the annual fee"
const LISTED_CREDIT_NO_FEE =
  "earnrate can't tell which purchases it covers, so it isn't counted toward any purchase"
export const listedCreditText = (card: { annual_fee?: number | undefined }) =>
  (card.annual_fee ?? 0) > 0 ? LISTED_CREDIT : LISTED_CREDIT_NO_FEE
export const LISTED_CREDIT_USED =
  "earnrate can't tell which purchases it covers, so mark what you've used"

// A credit that pays a subscription billed to the card, in list_wallet:
// nothing to track once it's marked used.
export const subscriptionCreditStatus = (
  period: Credit['period'],
  confirmed: boolean,
) =>
  confirmed
    ? `counted in full ${CREDIT_PERIODS[period]} while the subscription is billed to the card`
    : `say you use it and it's counted in full ${CREDIT_PERIODS[period]}`

// What record_purchase says at a subscription credit's store: "Amex Blue
// Cash Preferred's Disney+, Hulu and ESPN credit pays this subscription each
// month, so there's nothing to track for it."
export const subscriptionPaidText = (
  card: string,
  c: Pick<CreditWords, 'name' | 'period'>,
) =>
  `${possessive(card)} ${c.name} credit pays this subscription ${CREDIT_PERIODS[c.period]}, so there's nothing to track for it.`

// What a credit is called: the issuer's own name ("Uber Cash"), or "<store>
// credit". `checkout`: it comes off the total at checkout, not back later.
export type CreditCalled = {
  name: string
  called?: string | null
  checkout?: boolean
}
export const creditCalled = (c: CreditCalled) =>
  c.called ?? `${siteFirst(c.name)} credit`

// A credit on one kind of booking at a travel site is named for the site:
// "Chase Travel hotel credit", not "hotels through Chase Travel credit".
export const siteFirst = (name: string) => {
  const m =
    /^(hotels|flights|car rentals|cruises|activities|attractions|vacation rentals) through (.+)$/.exec(
      name,
    )
  if (!m?.[1] || !m[2]) return name
  return `${m[2]} ${m[1] === 'activities' ? 'activity' : m[1].replace(/s$/, '')}`
}

// What a wallet keeps a total of, one period at a time.
export type Counted =
  { kind: 'cap' } | { kind: 'milestone' } | ({ kind: 'credit' } & CreditCalled)
export const countedName = (c: Counted): string =>
  c.kind === 'cap'
    ? 'cap'
    : c.kind === 'milestone'
      ? 'spend bonus'
      : creditCalled(c)

// "its cap is already counting Q2 2027"
export const alreadyCounting = (
  whose: string,
  names: string[],
  words: string,
): string =>
  `${whose} ${listed(names)} ${names.length === 1 ? 'is' : 'are'} already counting ${words}`

// "its Lululemon credit", or "your Uber Cash" for a balance every card on a
// network spends.
export const creditOwned = (c: CreditCalled & { from?: unknown[] | null }) =>
  `${c.from ? 'your' : 'its'} ${creditCalled(c)}`

type CreditDollarWords = CreditCalled & { from?: unknown[] | null }

// A credit that pays for the whole purchase and leaves nothing to earn on,
// as "$300 off with its Citi Travel hotel credit covers all of it" says.
export const creditCoversAll = (r: {
  charged: number | null
  credit: { dollars: number | null; earnsOnRest?: true } | null
}): boolean =>
  r.charged !== null &&
  (r.credit?.dollars ?? 0) > 0 &&
  r.charged - (r.credit?.earnsOnRest ? (r.credit.dollars ?? 0) : 0) <= 0

// "$15 back from its Lululemon credit", "$45 of your Uber Cash", "$15 off
// with its DoorDash credit".
export const creditPlus = (c: CreditDollarWords, dollars: number) =>
  c.called
    ? `${money(dollars)} of ${creditOwned(c)}`
    : c.checkout
      ? `${money(dollars)} off with ${creditOwned(c)}`
      : `${money(dollars)} back from ${creditOwned(c)}`

// "$75 back each quarter", "$15 back each month ($35 in December)", or
// inside parentheses already, "$15 back each month, $35 in December". A
// credit taken off at checkout: "$10 of Uber Cash each month", "$15 off
// each month".
export const creditBack = (
  c: Pick<Credit, 'amount' | 'period'> & {
    month_amounts?: Credit['month_amounts']
    called?: string | null
    checkout?: boolean
  },
  inParens = false,
) => {
  const months = Object.entries(c.month_amounts ?? {})
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([m, v]) => `${money(v)} in ${MONTH_NAMES[Number(m) - 1] ?? m}`)
  const back = `${money(c.amount)} ${c.called ? `of ${c.called}` : c.checkout ? 'off' : 'back'} ${CREDIT_PERIODS[c.period]}`
  if (months.length === 0) return back
  return inParens ? `${back}, ${listed(months)}` : `${back} (${listed(months)})`
}

const minPurchase = (amount: number) => `a purchase of ${money(amount)} or more`

// " on a purchase of $500 or more", " through Sep 30, 2027": the limits a
// credit's issuer sets beyond its amount and period.
export const creditTerms = (c: Pick<Credit, 'valid_to' | 'min_amount'>) =>
  `${c.min_amount === undefined ? '' : ` with ${minPurchase(c.min_amount)}`}${
    c.valid_to === undefined ? '' : ` through ${shortDate(c.valid_to)}`
  }`

// The terms after where a credit pays, set off by a comma when that has an
// aside of its own: "on one DoorDash order, such as groceries or retail,
// through Dec 31, 2029", not "…or retail through Dec 31, 2029".
export const creditTermsAfter = (
  where: string,
  c: Pick<Credit, 'valid_to' | 'min_amount'>,
  comma = false,
) => {
  const terms = creditTerms(c)
  return terms !== '' && (comma || where.includes(',')) ? `,${terms}` : terms
}

// "$75 back each quarter, then 1x Amex Membership Rewards"; a balance any
// card on a network spends: "$10 of Uber Cash each month, spent with any
// Amex card".
export const creditThen = (
  c: Pick<Credit, 'amount' | 'period' | 'valid_to' | 'min_amount'> & {
    month_amounts?: Credit['month_amounts']
    called?: string | null
    checkout?: boolean
    anyCard?: string | null
  },
  earn: string,
) =>
  `${creditBack(c)}${creditTerms(c)}, ${c.anyCard ? `spent with any ${c.anyCard} card` : `then ${earn}`}`

// Above the cards with a credit at a store: "With Uber Cash" when they're
// all one balance, "With a credit" when any comes off at checkout.
export const creditGroupTitle = (
  picks: { called: string | null; checkout: boolean }[],
) => {
  const called = new Set(picks.map((p) => p.called))
  const [only] = called
  if (called.size === 1 && only) return `With ${only}`
  return picks.some((p) => p.checkout) ? 'With a credit' : CREDIT_GROUP
}

// A store perk in an every-card answer, naming the cards that include it.
// Past five cards, the rest are counted: each card's page names its perks.
export function perkCardsText(
  perk: string,
  gives: string,
  cards: string[],
  issuer: string | null,
): string {
  const named =
    cards.length <= 5
      ? listed(cards)
      : `${cards.slice(0, 4).join(', ')} and ${String(cards.length - 4)} more${issuer === null ? '' : ` ${issuer}`} cards`
  return `${perk} (${gives}) comes free for a time with ${named} once you activate it, and applies only to orders paid with that card.`
}

// "$35 left this quarter"
export const creditLeft = (left: number, period: Credit['period']) =>
  `${money(left)} left ${CREDIT_THIS_PERIOD[period]}`

export type CreditWords = {
  name: string // "lululemon"
  called?: string | null // the bank's name for it: "Uber Cash"
  checkout?: boolean // taken off at checkout: the card is charged the rest
  earnsOnRest?: boolean // the part it covers earns nothing, as at checkout
  // A balance every card on a network spends (Uber Cash), with what each
  // held card adds to it this period.
  from?: CreditSource[] | null
  amount: number // each period's, but for the months in month_amounts
  month_amounts?: Credit['month_amounts']
  periodAmount: number // this period's
  period: Credit['period']
  enrolled: boolean
  left: number | null // this period, before the purchase
  until: string | null // the period's last day
  // When to use it by in words, where `until` can't say it (`creditUseBy`).
  by?: string
  // What it depends on, for a card whose terms change with the account's
  // opening day (`creditDepends`).
  depends?: string
  minAmount?: number | null // it pays only on a purchase this large
  setup?: CreditSetup // how the bank has it set up; enrolled in if not given
}

export type CreditSource = { cardId: string; label: string; left: number }

// "$35 from Amex Platinum and $10 from Amex Gold"
export const creditSources = (from: CreditSource[]) =>
  listed(from.map((f) => `${money(f.left)} from ${f.label}`))

// A credit that pays here comes first: what's left of it ends with its
// period, while a spend bonus or a welcome bonus can come from other
// purchases.
export function creditFirstText(
  card: string,
  c: Pick<CreditWords, 'name' | 'until' | 'by' | 'called' | 'from'>,
  spendBonus: string | null,
  welcome: { card: string; remaining: number; deadline: string } | null,
): string {
  const parts = [
    `Use ${c.from ? `your ${creditCalled(c)} with ${card}` : `${possessive(card)} ${creditCalled(c)}`} here${c.by ? `, ${c.by}` : c.until === null ? '' : `: what's left of it ends ${shortDate(c.until)}`}.`,
  ]
  if (spendBonus !== null)
    parts.push(
      `${possessive(spendBonus)} spend bonus can come with a later purchase on it.`,
    )
  if (welcome !== null)
    parts.push(
      welcomeCatchUpText(welcome.card, welcome.remaining, welcome.deadline),
    )
  return parts.join(' ')
}

// A card that leads on its credit (no amount given) shows this in place of
// a percent: "$35 credit left".
export const CREDIT_LEFT = 'credit left'
export const creditLeftFigure = (left: number, called?: string | null) =>
  `${money(left)} ${called ? `${called} left` : CREDIT_LEFT}`

// Under a card that leads on its credit: "Uber and Uber Eats credit: $15
// back each month ($35 in December)".
export const creditLeadLine = (
  c: Pick<
    CreditWords,
    | 'name'
    | 'amount'
    | 'period'
    | 'month_amounts'
    | 'called'
    | 'checkout'
    | 'from'
    | 'left'
  >,
) =>
  c.from && c.left !== null
    ? `${creditCalled(c)}: ${creditLeft(c.left, c.period)} (${creditSources(c.from)})`
    : `${creditCalled(c)}: ${creditBack(c)}`

// Why a card leads on its credit: "its Lululemon credit is worth up to $75
// this quarter". It pays only on what this card is charged, so nothing
// suggests splitting the purchase with another card. A subscription credit's use isn't tracked, so it
// says what it pays instead.
export function creditLeadDetail(
  c: Pick<CreditWords, 'name' | 'period' | 'periodAmount' | 'called'>,
  left: number,
  subscription: boolean,
): string {
  if (subscription)
    return `its ${creditCalled(c)} pays ${money(c.periodAmount)} of this subscription ${CREDIT_PERIODS[c.period]}`
  return `its ${creditCalled(c)} is worth up to ${money(left)} ${CREDIT_THIS_PERIOD[c.period]}`
}

// A balance any card on a network spends leads the answer, not one card:
// "Your Uber Cash covers up to $45 this month ($35 from Amex Platinum and
// $10 from Amex Gold)".
export const balanceLeadDetail = (
  c: Pick<CreditWords, 'name' | 'called' | 'period'> & { from: CreditSource[] },
  left: number,
) =>
  `Your ${creditCalled(c)} covers up to ${money(left)} ${CREDIT_THIS_PERIOD[c.period]} (${creditSources(c.from)})`

// Which card to spend it with: the network's best earner here. "Pay with
// Amex Blue Cash Preferred, also an Amex, for 3% on anything over."
export const balancePayText = (
  card: string,
  network: string,
  carries: boolean,
  returnPct: number,
) =>
  `Pay with ${card}${carries ? '' : `, also ${withArticle(network)},`} for ${pct(returnPct)} on anything over.`

// A card off the network earns more, but can't spend the balance.
export const balanceTradeText = (
  card: string,
  returnPct: number,
  network: string,
  c: CreditCalled,
) =>
  `${card} earns ${pct(returnPct)} here, but selecting a non-${network} card means giving up the ${creditCalled(c)}.`

// A store perk a held card gives only when it pays (DashPass), under a pick
// that isn't that card: what the pick earns over it, then what the perk does.
// The store publishes no dollar value for it, so the reader weighs the fees.
export function perkTradeText(p: {
  pick: string
  holder: string
  perk: string
  gives: string
  amount: number | null
  more: number | null // dollars the pick earns over the holder
  pickPct: number
  holderPct: number
}): string {
  const first =
    p.amount !== null
      ? p.more === null
        ? null
        : `${p.pick} earns ${dollarsAndCents(p.more)} more on this ${money(p.amount)} order.`
      : p.pickPct > p.holderPct + 1e-9
        ? `${p.pick} earns ${pct(p.pickPct)} here, ${p.holder} ${pct(p.holderPct)}.`
        : null
  const weigh =
    p.more !== null
      ? `, so if those fees would come to more than ${dollarsAndCents(p.more)}, pay with ${p.holder}.`
      : first !== null
        ? ', so weigh the fees it saves against that difference.'
        : '.'
  return [
    ...(first === null ? [] : [first]),
    `${possessive(p.holder)} ${p.perk} (${p.gives}) applies only when you pay with it${weigh}`,
  ].join(' ')
}

// With an amount: what the balance pays and what the card is charged.
export function balanceAmountText(
  c: CreditCalled & { from: CreditSource[]; period: Credit['period'] },
  card: string,
  network: string,
  applied: number,
  charged: number,
  returnPct: number,
): string {
  const sources = `(${creditSources(c.from)} ${CREDIT_THIS_PERIOD[c.period]})`
  if (charged <= 0)
    return `Your ${creditCalled(c)} covers all ${money(applied)} of this ${sources}, so any ${network} card costs you nothing here; ${card} earns the most, ${pct(returnPct)}, if the total comes to more.`
  return `${money(applied)} of your ${creditCalled(c)} pays first ${sources}, so ${card} is charged the other ${money(charged)} and earns ${pct(returnPct)} on it.`
}

// Past the credit: another card earns more, or the leader earns the most anyway.
export const creditThenText = (card: string, returnPct: number) =>
  `Once it's used up, ${card} earns ${pct(returnPct)}.`
export const creditOwnRateText = (returnPct: number, earnsOnRest: boolean) =>
  `It earns ${pct(returnPct)} on ${earnsOnRest ? 'the rest' : 'the purchase too'}, as much as any of your cards here.`

export const creditLeadText = (
  card: string,
  detail: string,
  after: string | null,
) => `${USE_CARD} ${card}: ${detail}.${after === null ? '' : ` ${after}`}`

// A credit here that pays once enrolled, for a card that isn't the pick:
// "if you've enrolled its Lululemon credit", "if you've activated DashPass
// with it", in the issuer's word.
export const ifEnrolledText = (
  card: string,
  c: Pick<CreditWords, 'name' | 'period' | 'called' | 'setup'>,
  left: number,
) => {
  const s = c.setup ?? ENROLLED
  return s.with === null
    ? `Or ${card}, if you've ${DONE[s.verb]} its ${creditCalled(c)}: ${creditLeft(left, c.period)}.`
    : `Or ${card}, if you've ${DONE[s.verb]} ${s.with} with it: its ${creditCalled(c)} has ${creditLeft(left, c.period)}.`
}

// A credit named after another store's nudge at the same stop: "Dunkin',
// where Amex Gold's Dunkin' credit has $7 left this month".
export const creditAlsoHereText = (
  store: string,
  card: string,
  c: Pick<CreditWords, 'name' | 'period' | 'called'>,
  left: number,
) =>
  `${store}, where ${possessive(card)} ${creditCalled(c)} has ${creditLeft(left, c.period)}`

// The welcome bonus a credit's pick passes over can catch up elsewhere.
export const welcomeCatchUpText = (
  card: string,
  remaining: number,
  deadline: string,
) =>
  `${possessive(card)} welcome bonus can catch up on other purchases (${money(remaining)} more to spend by ${shortDate(deadline)}).`

// Abroad, why a card working on its welcome bonus isn't the pick: "Chase
// Freedom Unlimited still needs $500 for its welcome bonus, but it charges a
// 3% foreign transaction fee here." A fee not on file, or one that `may`
// apply (a U.S. territory), is only "may".
export const welcomeFeeAbroadText = (
  card: string,
  remaining: number | null,
  fee: number | null,
  may = false,
) =>
  `${
    remaining === null
      ? `${card} is still working on its welcome bonus`
      : `${card} still needs ${money(remaining)} for its welcome bonus`
  }, but it ${
    fee === null
      ? 'may charge a foreign transaction fee'
      : `${may ? 'may charge' : 'charges'} a ${pct(fee)} foreign transaction fee`
  } here.`

// The cheat sheet's Abroad note when every card charges a foreign fee: "Every
// card here charges a foreign transaction fee abroad. With its 3% fee, this
// one costs the least: 1.5% of what you spend." The pick is the best after
// its fee, not always the lowest fee, so the fee is never called the least.
// Unless every fee is `sure` (on file, outside U.S. territories), it's "may".
export function allChargeAbroadText(
  fee: number,
  net: number,
  sure = true,
): string {
  const lead = sure
    ? `Every card here charges a foreign transaction fee abroad. With its ${pct(fee)} fee, this one`
    : `Every card here may charge a foreign transaction fee. Counting a ${pct(fee)} fee, this one`
  if (costsBelowZero(net))
    return `${lead} costs the least: ${pct(-net)} of what you spend.`
  return pct(net) === '0%'
    ? `${lead} about breaks even, and no other card here does better.`
    : `${lead} nets the most: ${pct(net)} of what you spend.`
}

export function brandOnlyAbroadText(
  catalog: Catalog,
  pick: RankedCard | undefined,
  ranked: readonly RankedCard[],
): string | null {
  if (!pick?.brandOnly || pick.foreignFee !== null) return null
  const other = ranked.find((r) => !r.brandOnly)
  if (!other?.foreignFee || !costsBelowZero(other.effectiveReturnPct))
    return null
  // An assumed fee affects ranking but isn't a fee the bank has confirmed.
  const fee = catalog.cards.find(
    (c) => c.id === other.cardId,
  )?.foreign_transaction_fee
  if (!fee) return null
  const name = other.checkoutLabel ?? shortCardName(other.cardName)
  return `Avoids ${possessive(name)} ${pct(fee)} fee abroad.`
}

export const bonusRatesText = (here: number, best: number, bestCard: string) =>
  costsBelowZero(here) || costsBelowZero(best)
    ? `Here it ${earnsWords(here)} and ${bestCard} ${earnsWords(best)}.`
    : `It earns ${pct(here)} here against ${pct(best)} on ${bestCard}.`

// A line for an answer that uses the card's credit, or says why it doesn't.
// `noRest`: it leaves nothing of the purchase to earn on.
export function creditAnswerText(
  c: CreditWords,
  dollars: number | null,
  leads = false,
  issuer?: string,
  noRest = false,
) {
  const min = c.minAmount ?? null
  if (c.from)
    return balanceAnswerText({ ...c, from: c.from }, dollars, leads, noRest)
  const credit = `${creditCalled(c)} (${creditBack(c, true)})`
  const has = c.called ? credit : withArticle(credit)
  if (!c.enrolled)
    return `Has ${has} here: ${setUpStep(c.setup, issuer)}, ${markSetUp(c.setup, false, true)}. It isn't counted until then.`
  if (c.left === null)
    return `Has ${has} here; give the card's anniversary to track it.`
  if (c.left <= 0)
    return `Its ${creditCalled(c)} is used up ${CREDIT_THIS_PERIOD[c.period]}${c.until === null || c.depends ? '' : `; it renews after ${shortDate(c.until)}`}.`
  if (dollars === null && leads)
    return `Its ${credit} has ${creditLeft(c.left, c.period)}, so it comes first while no amount is given.`
  if (dollars === null)
    return `Its ${credit} has ${creditLeft(c.left, c.period)}; give the amount to count it${min === null ? '' : ` (it needs ${minPurchase(min)})`}.`
  if (dollars <= 0 && min !== null)
    return `Its ${credit} needs ${minPurchase(min)}, so it doesn't count here.`
  const rest = noRest ? '' : ', so it earns only on the rest'
  const plus = c.checkout
    ? `${money(dollars)} off at checkout with its ${credit}${rest}`
    : `${money(dollars)} back from its ${credit}${c.earnsOnRest ? rest : ', on top of what it earns'}`
  return dollars < c.left
    ? `${plus}; ${creditLeft(roundCents(c.left - dollars), c.period)} after this.`
    : `${plus}: all that's left ${CREDIT_THIS_PERIOD[c.period]}.`
}

// A ranked card's line for a balance any card on its network spends: every
// such card gets the same dollars, and the answer's lead says how much and
// from which cards, so the row says only what paying with this one does.
function balanceAnswerText(
  c: CreditWords & { from: CreditSource[] },
  dollars: number | null,
  leads: boolean,
  noRest: boolean,
): string {
  const left = c.left ?? 0
  if (left <= 0)
    return `Your ${creditCalled(c)} is used up ${CREDIT_THIS_PERIOD[c.period]}.`
  if (dollars === null)
    return leads
      ? `Paying with it spends your ${creditCalled(c)} first, so it comes first while no amount is given.`
      : `Paying with it spends your ${creditCalled(c)} first.`
  return dollars < left
    ? `Your ${creditCalled(c)} pays all of it, with ${creditLeft(roundCents(left - dollars), c.period)} after this.`
    : noRest
      ? `Your ${creditCalled(c)} pays all of it.`
      : `Your ${creditCalled(c)} pays ${money(dollars)} of it; the card earns only on the rest.`
}

// One short line beside a ranked card: "+ $35 back from its Lululemon
// credit", "Lululemon credit: $35 left this quarter".
export function creditShort(c: CreditWords, dollars: number | null): string {
  const called = creditCalled(c)
  if (!c.enrolled) return `${called}: ${creditBack(c)}, ${setUpFirst(c.setup)}`
  if (c.left === null) return `${called}: ${creditBack(c)}`
  if (c.left <= 0) return `${called} used up ${CREDIT_THIS_PERIOD[c.period]}`
  if (dollars === null || dollars <= 0)
    return `${called}: ${creditLeft(c.left, c.period)}`
  return `+ ${creditPlus(c, dollars)}`
}

// For the to-do list: "Use your $75 lululemon credit on Amex Platinum by Dec
// 31, 2026: $35 left.", without what's left while none of it is used.
export const useCreditText = (card: string, c: CreditWords, left: number) => {
  const by = c.by
    ? ` ${c.by}`
    : c.until === null
      ? ''
      : ` by ${shortDate(c.until)}`
  const rest =
    money(left) === money(c.periodAmount) ? '' : `: ${money(left)} left`
  return c.called
    ? `Use your ${money(c.periodAmount)} of ${c.called} from ${card}${by}${rest}.`
    : `Use your ${money(c.periodAmount)} ${creditCalled(c)} on ${card}${by}${rest}.`
}

// A balance several held cards add to, told as one: "$45 Uber Cash left to
// use by Dec 31, 2026: $35 from Amex Platinum and $10 from Amex Gold."
export const useBalanceText = (
  c: Pick<CreditWords, 'called' | 'until'>,
  from: CreditSource[],
) =>
  `${creditLeftFigure(
    roundCents(from.reduce((t, f) => t + f.left, 0)),
    c.called,
  )}${c.until === null ? '' : ` to use by ${shortDate(c.until)}`}: ${creditSources(from)}.`

export const enrollCreditText = (
  card: string,
  names: string[],
  s: CreditSetup = ENROLLED,
  issuer = 'the bank',
) => {
  const credits =
    names.length === 1 ? `${names[0] ?? ''} credit` : `${listed(names)} credits`
  const mark = `${markSetUp(s, names.length > 1)}.`
  if (s.with !== null)
    return `${capitalize(s.verb)} ${s.with} with ${card} for its ${credits}, ${mark}`
  return `${verbOn(s.verb)} ${possessive(card)} ${credits} with ${issuer}${eachYear(s)}, ${mark}`
}

// A to-do row's words and button for credits to set up: "Enroll in the
// Lululemon credit", "Activate DashPass for the DoorDash credit".
export const enrollCreditRow = (named: string, s: CreditSetup = ENROLLED) =>
  s.with !== null
    ? {
        text: `${capitalize(s.verb)} ${s.with} for ${named}`,
        button: capitalize(s.verb),
      }
    : { text: `${verbOn(s.verb)} ${named}`, button: capitalize(s.verb) }

// Card settings' reminder for credits marked used that pay only once set up,
// a sentence per way they're set up: "Remember to activate StubHub and
// Peloton with Chase. Activate DashPass for DoorDash and DoorDash groceries."
export const setUpReminder = (
  groups: { setup: CreditSetup; names: string[] }[],
  issuer: string,
) =>
  groups
    .map(({ setup, names }, i) => {
      const { text } = enrollCreditRow(listed(names), setup)
      const step =
        setup.with === null ? `${text} with ${issuer}${eachYear(setup)}` : text
      return i === 0 ? `Remember to ${lowerFirst(step)}.` : `${step}.`
    })
    .join(' ')

const REPORT_CREDIT_USE = 'then tell earnrate you use the credit'

export const listedSetupText = (s: CreditSetup) =>
  `${setUpStep(s)}, ${REPORT_CREDIT_USE}`

// A listed credit that needs setting up with the issuer first (choosing the
// airline an airline fee credit pays on): enrolling there is a choice, not a
// button, so the to-do says what the credit pays on. One that comes with a
// membership says to activate that: "Activate DashPass with Sapphire
// Preferred for its DoorDash groceries credit (…)".
export const setUpCreditText = (
  card: string,
  issuer: string,
  c: {
    periodAmount: number
    name: string
    period: Credit['period']
    setup?: CreditSetup
  },
  on: string,
  fee = true,
) => {
  const what = `${c.name} credit`
  const terms = `(${money(c.periodAmount)} ${CREDIT_PERIODS[c.period]} on ${on})`
  const s = c.setup ?? ENROLLED
  const step =
    s.with === null
      ? `Set up ${possessive(card)} ${what} with ${issuer} ${terms}`
      : `${capitalize(s.verb)} ${s.with} with ${card} for its ${what} ${terms}`
  return fee
    ? `${step}. Once you say you use it, it counts against the annual fee.`
    : `${step}, ${REPORT_CREDIT_USE}.`
}

// Credits that need no enrolling and free nights, before the cardholder
// says whether they use them: they don't offset the annual fee until then.
export function askCreditText(card: string, names: string[], nights = 0) {
  const parts = [
    ...(names.length === 0
      ? []
      : [
          names.length === 1
            ? `${names[0] ?? ''} credit`
            : `${listed(names)} credits`,
        ]),
    ...(nights === 0 ? [] : [FREE_NIGHT_NAME]),
  ]
  return names.length + nights === 1
    ? `Do you use ${possessive(card)} ${parts[0] ?? ''}? Once you say you do, it counts against the annual fee.`
    : `Do you use ${possessive(card)} ${listed(parts)}? Each one you say you use counts against the annual fee.`
}

// A free night given each cardmember year, valued at its point cap.
export const FREE_NIGHT_NAME = 'anniversary free night'

export const MEMBERSHIP_AS_FEE = 'the membership it needs counted like a fee'

// A credit whose membership is free only for a trial, then paid for: its
// tile's line, "Needs paid Instacart+", and why it starts untapped.
export const paidMembershipNeeds = (membership: string) =>
  `Needs paid ${membership}`
export const paidMembershipLeftOut = (
  credits: { name: string; membership: string }[],
) =>
  `Left out until you tap ${credits.length === 1 ? 'it' : 'them'}: ${inOrder(
    credits.map(
      (c) =>
        `${c.name}, which needs ${c.membership}, free for a trial and then paid for`,
    ),
  )}.`
// The same in an answer in words, where there's nothing to tap.
export const paidMembershipNotCounted = (c: {
  name: string
  yearly: number
  membership: string
}) =>
  `The ${wholeDollars(c.yearly)} ${c.name} credit isn't counted: it needs a paid ${c.membership} membership.`

// "an anniversary free night each year, up to 40,000 IHG One Rewards points",
// or "with no point cap" for any standard room.
export const freeNightText = (
  points: number | null | undefined,
  currencyName: string,
) =>
  `${withArticle(FREE_NIGHT_NAME)} each year, ${points == null ? 'with no point cap' : `up to ${points.toLocaleString('en-US')} ${currencyName}`}`

// "up to $200 at 0.5¢ a point"
export const freeNightValueText = (value: number, cents: number) =>
  `up to ${wholeDollars(value)} at ${num(cents)}¢ a point`

// What the cardholder says a free night is worth: "worth $300 to you".
export const ownNightValueText = (value: number) =>
  `worth ${wholeDollars(value)} to you`

// A night's value, at the person's own figure or else its cap; null for a
// night with neither.
export const nightWorthText = (
  n: { value: number | null; own: number | null },
  cents: number,
): string | null =>
  n.own !== null
    ? ownNightValueText(n.own)
    : n.value === null
      ? null
      : freeNightValueText(n.value, cents)

// A night at the cardholder's value, in a list of credits.
export const ownNightName = (value: number) =>
  `${FREE_NIGHT_NAME} worth ${wholeDollars(value)} to you`

// A night with no point cap counts only at what the person says it's worth.
export const NIGHT_NOT_VALUED =
  "not counted against the annual fee until you say what it's worth to you"
export const NIGHT_UNVALUED_SHORT =
  "not counted until you say what it's worth to you"
// The same where nothing can be said back: card pages.
export const NIGHT_NO_CAP = "not valued: what it's worth depends on the hotel"

// The cheat sheet: its picks are by rate alone.
export const CREDITS_LEFT_OUT =
  'Statement credits (dollars back at a named store) are left out.'

// `nights` is the dollars of `yearly` from free nights at their cap, which
// are "up to"; `ownNightIds` are nights at the cardholder's own value.
type CreditsTotal = {
  yearly: number
  names: string[]
  nights?: number
  nightIds?: string[]
  ownNightIds?: string[]
  // A credit among them isn't a statement credit (Bilt Cash).
  mixed?: boolean
}

const nightCount = (c: CreditsTotal) => c.nightIds?.length ?? 0
const cappedCount = (c: CreditsTotal) =>
  nightCount(c) - (c.ownNightIds?.length ?? 0)
const upTo = (c: CreditsTotal) => ((c.nights ?? 0) > 0 ? 'up to ' : '')

// "statement credits", "free night", "statement credits and free night";
// `counted` says "statement credit" for just one.
export function perksNoun(
  c: CreditsTotal,
  statement = true,
  counted = false,
): string {
  const nights = nightCount(c)
  const credits = c.names.length - nights
  const noun = statement && !c.mixed ? 'statement credit' : 'credit'
  return listed([
    ...(credits === 0 ? [] : [counted && credits === 1 ? noun : `${noun}s`]),
    ...(nights === 0 ? [] : [nights === 1 ? 'free night' : 'free nights']),
  ])
}

// "$424 a year: Dunkin', Uber, Grubhub and Resy"
export const creditsYearText = (c: CreditsTotal) =>
  `${upTo(c)}${wholeDollars(c.yearly)} a year: ${listed(c.names)}`

// A held card's credits the cardholder uses, counted against its fee:
// "Amex Gold's credits you use (Dunkin' and Uber) count against its fee: $204 a year."
export function creditsCountedText(
  card: string,
  fee: number,
  c: CreditsTotal,
  voice: Voice = 'you',
): string {
  const amount = `${upTo(c)}${wholeDollars(c.yearly)} a year`
  if (nightCount(c) > 0 && c.names.length === 1) {
    const used =
      (c.ownNightIds?.length ?? 0) > 0
        ? ''
        : voice === 'you'
          ? ', which you use,'
          : ', marked as used,'
    return fee > 0
      ? `${possessive(card)} ${c.names[0] ?? ''}${used} counts against its fee: ${amount}.`
      : `${possessive(card)} ${c.names[0] ?? ''}${used} adds ${amount}.`
  }
  const one = c.names.length === 1
  const noun =
    nightCount(c) > 0 ? perksNoun(c, false) : one ? 'credit' : 'credits'
  const use = voice === 'you' ? 'you use' : 'marked as used'
  return fee > 0
    ? `${possessive(card)} ${noun} ${use} (${listed(c.names)}) ${one ? 'counts' : 'count'} against its fee: ${amount}.`
    : `${possessive(card)} ${noun} ${use} (${listed(c.names)}) ${one ? 'adds' : 'add'} ${amount}.`
}

// Rankings of cards the person doesn't hold: the honest figure leaves
// credits out, and the one with them is shown beside it.
export const CREDITS_APART =
  "Statement credits (dollars back at named stores) and yearly free nights aren't in the ranking: they're worth it only if you'd spend at those places or stay at those hotels anyway. Where a card has them, what it nets if you'd use them all is shown apart."

export const HELD_CREDITS_COUNTED =
  "Statement credits and free nights on your own cards count against their fees once you've said you use them: marked enrolled, or marked used (or already used) for ones that need no enrolling."

export const CREDITS_ONLY_IF =
  "They're worth that only if you'd spend at those places anyway."

// What "if you'd use them all" assumes, for what the total holds.
export function onlyIfText(credits: boolean, nights: boolean): string {
  if (!nights) return CREDITS_ONLY_IF
  return credits
    ? "They're worth that only if you'd spend at those places anyway, and a free night only on a stay you'd make anyway, at a hotel that costs its full point cap."
    : "A free night is worth that only on a stay you'd make anyway, at a hotel that costs its full point cap."
}

export const CREDIT_ONLY_IF =
  "It's worth that only if you'd spend there anyway."

// `counted` speaks of a lone credit in the singular. A night at the
// person's own value needs no caveat, so with only those it's empty.
export function creditsOnlyIf(c: CreditsTotal, counted = false): string {
  const nights = cappedCount(c)
  const credits = c.names.length - nightCount(c)
  if (credits === 0 && nights === 0) return ''
  if (counted && credits === 1)
    return nights === 0
      ? CREDIT_ONLY_IF
      : "The credit is worth that only if you'd spend there anyway, and a free night only on a stay you'd make anyway, at a hotel that costs its full point cap."
  return onlyIfText(credits > 0, nights > 0)
}

// Several cards' credits and free nights as one total.
export const perksTotal = (list: CreditsTotal[]): CreditsTotal => ({
  yearly: roundCents(list.reduce((sum, c) => sum + c.yearly, 0)),
  names: list.flatMap((c) => c.names),
  nights: roundCents(list.reduce((sum, c) => sum + (c.nights ?? 0), 0)),
  nightIds: list.flatMap((c) => c.nightIds ?? []),
  ownNightIds: list.flatMap((c) => c.ownNightIds ?? []),
  ...(list.some((c) => c.mixed) ? { mixed: true } : {}),
})

// " · $X if you'd use all its credits ($424 a year)", for a ranked line, or
// " · costs $X if …" when they don't cover its fee.
export function ifCreditsShort(
  c: CreditsTotal,
  net: number,
  sign = '',
  its = 'its',
): string {
  if (c.yearly <= 0) return ''
  const noun = nightCount(c) > 0 ? perksNoun(c, false) : 'credits'
  const all = nightCount(c) > 0 && c.names.length === 1 ? '' : 'all '
  const r = Math.round(net)
  const figure =
    r < 0
      ? `costs ${upTo(c) === '' ? '' : 'at least '}${money(-r)}`
      : r === 0
        ? money(0)
        : `${sign}${upTo(c)}${money(r)}`
  return ` · ${figure} if you'd use ${all}${its} ${noun} (${upTo(c)}${wholeDollars(c.yearly)} a year)`
}

// The planner's credits and free nights, kept apart from its figures: "its
// credits are $120 a year more if you'd use them all".
export const offerPerksText = (credits: number, freeNights: number) => [
  ...(credits > 0
    ? [
        `its credits are ${wholeDollars(credits)} a year more if you'd use them all`,
      ]
    : []),
  ...(freeNights > 0
    ? [
        `its ${FREE_NIGHT_NAME} is up to ${wholeDollars(freeNights)} a year more from the first anniversary, if you'd use it`,
      ]
    : []),
]

// What a card or pair comes to with every credit used, never with a minus:
// "nets $X a year", "still costs $X a year" when its credits don't cover
// its fee, or "comes out about even". With a free night at its cap, the
// figure is the most it could come to: "up to", "at least", "at best".
function withCreditsResult(
  subject: string,
  verb: string,
  dollars: number,
  nights: boolean,
): string {
  const r = Math.round(dollars)
  if (r > 0)
    return `${subject} ${verb} ${nights ? 'up to ' : ''}${money(r)} a year`
  if (r < 0)
    return `${subject} still costs ${nights ? 'at least ' : ''}${money(-r)} a year`
  return `${subject} comes out about even${nights ? ' at best' : ''}`
}

// "If you'd use all the statement credits on Amex Gold and Sapphire Reserve
// ($724 a year), the pair nets $X a year."
export const pairCreditsUsedText = (
  cards: string[],
  yearly: number,
  dollars: number,
  nights = false, // the total includes a free night, so it's "up to"
  mixed = false, // one of them isn't a statement credit (Bilt Cash)
) =>
  `If you'd use all the ${mixed ? '' : 'statement '}credits${nights ? ' and free nights' : ''} on ${listed(cards)} (${nights ? 'up to ' : ''}${wholeDollars(yearly)} a year), ${withCreditsResult('the pair', 'nets', dollars, nights)}.`

// "If you'd use all its statement credits ($424 a year: …), it nets $X a
// year." `adds` for a card beside the ones already held.
export function ifCreditsUsedText(
  c: CreditsTotal,
  dollars: number,
  verb: 'nets' | 'adds' = 'nets',
  owner = 'its', // "the Amex Gold's" beside another card
): string {
  if (nightCount(c) === 0 && !c.mixed)
    return `If you'd use all ${owner} statement credits (${creditsYearText(c)}), ${withCreditsResult('it', verb, dollars, false)}.`
  const all = c.names.length > 1 ? 'all ' : ''
  return `If you'd use ${all}${owner} ${perksNoun(c)} (${creditsYearText(c)}), ${withCreditsResult('it', verb, dollars, upTo(c) !== '')}.`
}

// What a fee card earns beside the others: "it earns about $80 a year more
// than your other cards would". Without `over`, what it earns on its own.
export function feeCardEarnsText(
  rewardsAdded: number,
  over: string | null,
  subject = 'it',
): string {
  if (over === null)
    return `${subject} earns about ${wholeDollars(rewardsAdded)} a year`
  return Math.round(rewardsAdded) > 0
    ? `${subject} earns about ${wholeDollars(rewardsAdded)} a year more than ${over}`
    : Math.round(rewardsAdded) < 0
      ? `${subject} earns about ${wholeDollars(-rewardsAdded)} a year less than ${over}`
      : `${subject} earns about the same as ${over}`
}

// Who a sentence about a set of cards speaks to: their holder ("your
// cards", "credits you use"), or anyone, as on a report someone shared
// ("these cards", "credits used").
export type Voice = 'you' | 'neutral'

// ", plus $300 in credits you use and up to $150 for its anniversary free
// night", or empty.
export function feeCardExtrasText(
  r: {
    credits: number
    freeNights: number
    ownNights: number
    bags?: number
  },
  voice: Voice = 'you',
): string {
  const creditDollars = roundCents(r.credits - r.freeNights - r.ownNights)
  const extras = [
    ...((r.bags ?? 0) > 0
      ? [`${wholeDollars(r.bags ?? 0)} in free checked bags`]
      : []),
    ...(creditDollars > 0
      ? [
          `${wholeDollars(creditDollars)} in credits ${voice === 'you' ? 'you use' : 'used'}`,
        ]
      : []),
    ...(r.freeNights > 0
      ? [`up to ${wholeDollars(r.freeNights)} for its ${FREE_NIGHT_NAME}`]
      : []),
    ...(r.ownNights > 0
      ? [
          voice === 'you'
            ? `the ${wholeDollars(r.ownNights)} its ${FREE_NIGHT_NAME} is worth to you`
            : `the ${wholeDollars(r.ownNights)} its ${FREE_NIGHT_NAME} is valued at`,
        ]
      : []),
  ]
  return extras.length > 0 ? `, plus ${listed(extras)}` : ''
}

// "$325 fee", "$795 fee, up from $0 the first year"; with its article, "an $895 fee".
function renewalFeeWords(
  r: { fee: number; firstYearFee: number | null },
  article = false,
) {
  const fee = article ? aMoney(r.fee) : money(r.fee)
  return r.firstYearFee === null
    ? `${fee} fee`
    : `${fee} fee, up from ${money(r.firstYearFee)} the first year`
}

// The fee coming and when, without whether it's worth paying: the iPhone
// app's reminder, whose tap opens Keep or replace for that. It's read
// within a month of the date, so the date has no year.
export function renewalNoticeText(
  name: string,
  r: { due: string; fee: number; firstYearFee: number | null },
): string {
  const day = dateWords(r.due, { month: 'short', day: 'numeric' })
  return `${name} renews around ${day} with ${renewalFeeWords(r, true)}.`
}

// "$1,000 a year at Southwest", the spending counted at a card's own brand;
// empty where the person's own amounts hold it already.
export const atBrandText = (
  brand: { name: string; use: { yearly: number; typed: boolean } } | null,
): string =>
  brand === null || brand.use.typed
    ? ''
    : `${wholeDollars(brand.use.yearly)} a year at ${brand.name}`

// The renewal check on the to-do list. A card well ahead gets one short
// line; one that's close or behind gets the parts of the math.
export function renewalText(
  name: string,
  issuer: string,
  r: {
    due: string
    fee: number
    firstYearFee: number | null
    rewardsAdded: number
    credits: number
    freeNights: number
    ownNights: number
    nightsNotCounted: number
    nightsNotCountedOwn: boolean
    nightsUnvalued: number
    net: number
    against: string | null
    typical: boolean
    direct?: string | null
    assumed?: string | null
    brand?: { name: string; use: { yearly: number; typed: boolean } } | null
    bags?: number
    terms?: string
  },
): string {
  const when = `${name} renews around ${shortDate(r.due)} (${renewalFeeWords(r)})`
  const direct = [r.terms, r.assumed, r.direct]
    .map((s) => (s ? ` ${s}` : ''))
    .join('')
  // The free night is what puts it ahead: give the math and name it.
  const tipped = r.freeNights > 0 && r.net >= 0 && r.net < r.freeNights
  const there = atBrandText(r.brand ?? null)
  const counting = listed([
    ...(there === '' ? [] : [there]),
    ...((r.bags ?? 0) > 0 ? ['free checked bags'] : []),
  ])
  if (r.net >= r.fee && !tipped)
    return `${when}: it's paying for itself, about ${wholeDollars(r.net)} a year ahead after the fee${counting === '' ? '' : `, counting ${counting}`}.${direct}`
  const basis = `${r.typical ? 'At typical spending' : 'On your spending'}${there === '' ? '' : ` and ${there}`}`
  const over =
    r.against === null ? 'your other cards would' : `${r.against} would`
  const earns = feeCardEarnsText(r.rewardsAdded, over)
  const credits = feeCardExtrasText(r)
  const withNight = roundCents(r.net + r.nightsNotCounted)
  const upTo = r.nightsNotCountedOwn ? '' : 'up to '
  const uncounted =
    r.nightsNotCounted > 0
      ? ` Its ${FREE_NIGHT_NAME} (${upTo}${wholeDollars(r.nightsNotCounted)}) isn't counted until you say you use it${withNight >= 0 ? `; with it, ${upTo}about ${wholeDollars(withNight)} a year ahead` : ''}.`
      : r.nightsUnvalued > 0
        ? ` Its ${FREE_NIGHT_NAME} isn't counted until you say what it's worth to you.`
        : ''
  const result =
    r.net >= 0
      ? `about ${wholeDollars(r.net)} a year ahead after the fee${tipped ? ', but only with the free night at its full value' : ''}.${direct}`
      : `about ${wholeDollars(-r.net)} a year short of the fee.${direct}${uncounted} Check with ${issuer} before the fee posts.`
  return `${when}. ${basis}, ${earns}${credits}: ${result}`
}

// A row's figure that can fall below zero, never with a minus: "$590", or
// "Costs $590".
export function costsFigure(n: number): string {
  const r = Math.round(n)
  return r < 0 ? `Costs ${money(-r)}` : money(r)
}

// A yearly figure mid-sentence, never with a minus: "$40 a year", or "costs
// $40 a year".
export function yearlyText(n: number): string {
  const r = Math.round(n)
  return r < 0 ? `costs ${money(-r)} a year` : `${money(r)} a year`
}

// What a card would add a year: "+$120 a year", or "Costs $40 a year".
export const gainYearText = (n: number) =>
  Math.round(n) < 0 ? capitalize(yearlyText(n)) : `+${wholeDollars(n)} a year`

// "earns $563 a year", or "costs $40 a year".
export const earnsYearlyText = (n: number) =>
  Math.round(n) < 0 ? yearlyText(n) : `earns ${yearlyText(n)}`

// What a wallet nets after its fees: "$420 after fees", or "it costs $599
// after fees".
export function afterFeesText(n: number): string {
  const r = Math.round(n)
  return r < 0 ? `it costs ${money(-r)} after fees` : `${money(r)} after fees`
}

// A rounded figure that can fall below zero, never with a minus: "about
// $355", or "costs about $150" when it's a loss.
export function aboutDollars(n: number): string {
  const r = Math.round(n)
  return r < 0 ? `costs about ${money(-r)}` : `about ${money(r)}`
}

// A gain or a loss over a stretch of time, never with a minus: "$800 ahead
// the first year", "about $400 ahead each year", or "costs $7 year two". A
// bare "$800 first year" beside a card reads as its fee.
export function aheadText(n: number, when: string, about = false): string {
  const r = Math.round(n)
  const a = about ? 'about ' : ''
  if (r === 0) return `about even ${when}`
  return r < 0
    ? `costs ${a}${money(-r)} ${when}`
    : `${a}${money(r)} ahead ${when}`
}

// The next-card planner's figures: "about $1,690 ahead over the first two
// years ($1,290 the first year, then $394 a year after its fee)", with no
// "after its fee" for a card with no annual fee. The lead says "ahead" or
// "costs"; a year in the brackets says so too whenever its sign differs from
// the clause before it ("$600 ahead the first year, then costs $650 a year
// after its fee"), so a cost is never left unmarked after an "ahead". Two
// years that round to the same figure are said once: "costs about $395 a
// year after its fee".
export function twoYearText(
  p: {
    yearOne: number
    yearTwo: number
    twoYears: number
  },
  annualFee: number | null = null,
): string {
  const one = Math.round(p.yearOne)
  const two = Math.round(p.yearTwo)
  const total = Math.round(p.twoYears)
  const afterFee = (annualFee ?? 0) > 0 ? ' after its fee' : ''
  if (one === two)
    return two < 0
      ? `costs about ${money(-two)} a year${afterFee}`
      : aheadText(two, `each year${afterFee}`, true)
  const markOne = Math.sign(one) !== Math.sign(total)
  const markTwo = Math.sign(two) !== Math.sign(one)
  const first =
    one === 0
      ? 'about even the first year'
      : !markOne
        ? `${money(Math.abs(one))} the first year`
        : one < 0
          ? `costs ${money(-one)} the first year`
          : `${money(one)} ahead the first year`
  const then =
    two === 0
      ? `about even each year${afterFee}`
      : two < 0
        ? `${markTwo ? 'costs ' : ''}${money(-two)} a year${afterFee}`
        : !markTwo
          ? `${money(two)} a year${afterFee}`
          : total < 0
            ? `${money(two)} a year ahead${afterFee}`
            : aheadText(two, `each year${afterFee}`)
  return `${aheadText(total, 'over the first two years', true)} (${first}, then ${then})`
}

// A card's first two years beside the cards held, after a line that already
// says what it adds a year: "With its welcome bonus, about $1,690 ahead over
// the first two years (…).", or, when its minimum spend is out of reach,
// why the bonus isn't counted and, unless that line said it, what the card
// costs.
export function withWelcomeBonusText(
  p: {
    yearOne: number
    yearTwo: number
    twoYears: number
    minimumSpend: MinimumTaken | null
  },
  offer: { spend: number; months: number },
  typical: boolean,
  annualFee: number | null = null,
): string {
  const two = twoYearText(p, annualFee)
  const costs = Math.round(p.twoYears) < 0
  if (p.minimumSpend && !p.minimumSpend.reachable) {
    const why = minimumSpendText(
      offer.spend,
      offer.months,
      p.minimumSpend,
      typical,
    )
    if (costs) return `${why} It ${two}.`
    return Math.round(p.yearOne) === Math.round(p.yearTwo)
      ? why
      : `${why} It comes out ${two}.`
  }
  return `With its welcome bonus, ${costs ? `it ${two}` : two}.`
}

// A bonus's words with the one brand its rewards can be spent at, if any:
// "Bonus worth about $500 · Carnival Cruise Line only".
export const atBrandOnly = (text: string, brandOnly: string | undefined) =>
  brandOnly === undefined ? text : `${text} · ${brandOnly} only`

// What the federal taxes a bonus takes cost to pay by card: "about $70 in IRS
// card fees".
export const irsCardFees = (dollars: number) =>
  `${Math.round(dollars) < 1 ? 'less than $1' : `about ${wholeDollars(dollars)}`} in IRS card fees`

export const itsBonusAfterFeeText = (irsFee: number) =>
  `Its bonus counts after ${irsCardFees(irsFee)}.`

// The welcome bonus less the first year's fee: "The bonus alone is worth
// about $355 after the first year's fee.", or "The bonus alone falls $150
// short of the first year's fee." `irsFee`: the fees `value` leaves out
// besides, on taxes the minimum takes.
export function bonusAloneText(
  value: number,
  firstYearFee: number | null,
  brandOnly?: string,
  irsFee?: number,
) {
  const r = Math.round(value)
  const irs = irsFee === undefined ? null : irsCardFees(irsFee)
  const after = irs === null ? '' : ` after ${irs}`
  if (brandOnly !== undefined && firstYearFee === 0)
    return `${atBrandOnly(`Bonus worth about ${money(r)}${after}`, brandOnly)}.`
  if (firstYearFee === 0)
    return `The bonus alone is worth about ${money(r)}${after}.`
  const fees = `the first year's fee${irs === null ? '' : ` and ${irs}`}`
  const text =
    r < 0
      ? `The bonus alone falls ${money(-r)} short of ${fees}`
      : `The bonus alone is worth about ${money(r)} after ${fees}`
  return `${atBrandOnly(text, brandOnly)}.`
}

type MinimumTaken = {
  reachable: boolean
  weeks?: number
  irsFee?: number
  taxesLeftOut?: true
}

// Whether a welcome offer's minimum spend fits, at the person's spending.
export function minimumSpendText(
  spend: number,
  months: number,
  m: MinimumTaken,
  typical: boolean,
): string {
  const whose = typical ? 'typical spending' : 'your spending'
  if (m.irsFee !== undefined)
    return m.reachable
      ? itsBonusAfterFeeText(m.irsFee)
      : `Reaching the ${money(spend)} minimum would cost ${irsCardFees(m.irsFee)}, more than the bonus is worth, so the bonus isn't counted.`
  if (m.taxesLeftOut)
    return `Taxes don't count toward the ${money(spend)} minimum, so the bonus isn't counted.`
  return m.reachable
    ? `The ${money(spend)} minimum takes about ${String(m.weeks ?? 0)} weeks of all ${whose}.`
    : `The ${money(spend)} minimum in ${String(months)} months is more than ${whose}, so the bonus isn't counted.`
}

type Activation = Pick<Rule, 'activate_from' | 'activate_by'>

// The issuer's dates for activating a bonus: the first day, while it's still
// ahead, and the deadlines.
function activationDates(rules: Activation[], today: string) {
  const dates = (of: (r: Activation) => string | undefined) =>
    [...new Set(rules.map(of).filter((d) => d !== undefined))].sort()
  return {
    opens: dates((r) => r.activate_from).filter((d) => d > today),
    deadlines: dates((r) => r.activate_by),
  }
}

// When to activate a bonus, from its rules' dates: "Activate with Chase
// starting Dec 15, 2026; it's free. …"
export function activationText(
  issuer: string,
  rules: Activation[],
  today: string,
): string {
  const { opens, deadlines } = activationDates(rules, today)
  const from =
    opens.length === 0 ? '' : ` starting ${listed(opens.map(shortDate), 'or')}`
  if (deadlines.length === 0)
    return `Activate with ${issuer}${from === '' ? ' first' : from}; it's free. ${issuer} hasn't given a deadline in the pages earnrate reads.`
  if (deadlines.every((d) => d < today))
    return `${possessive(issuer)} deadline to activate was ${listed(deadlines.map(shortDate), 'or')}.`
  return `Activate with ${issuer}${from === '' ? '' : `${from} and`} by ${listed(deadlines.map(shortDate), 'or')}; it's free.`
}

// A bonus's dates as a calendar quarter, "Q1 2027", when they're exactly one.
export function quarterName(from: string, to: string): string | null {
  const key = periodKey('quarter', from, null)
  if (key === null || currentPeriodEnd('quarter', from, null) !== to)
    return null
  if (!['01-01', '04-01', '07-01', '10-01'].includes(from.slice(5))) return null
  return periodPhrase('quarter', key).replace(/^for /, '')
}

// A bonus the issuer hasn't opened for activation yet, in the to-do:
// "Freedom Flex's Q1 2027 bonus at grocery stores opens for activation Dec
// 15, 2026."
export function activationOpensText(
  card: string,
  where: string,
  opens: string,
  window: { from: string | null; to: string | null; by: string | null },
): string {
  const quarter =
    window.from !== null && window.to !== null
      ? quarterName(window.from, window.to)
      : null
  const starts =
    quarter === null && window.from !== null
      ? ` (it starts ${shortDate(window.from)})`
      : ''
  return `${possessive(card)}${quarter === null ? '' : ` ${quarter}`} bonus ${where} opens for activation ${shortDate(opens)}${window.by === null ? '' : `; activate it by ${shortDate(window.by)}`}${starts}.`
}

export function activationAsOf(purchaseDate: string, today = purchaseDate) {
  return purchaseDate < today ? purchaseDate : today
}

// A bonus whose activation deadline is before `date`: only someone who
// activated in time earns it.
export function activationClosed(rule: Activation, date: string): boolean {
  return rule.activate_by !== undefined && rule.activate_by < date
}

// The purchase can be in the future, so keep the opening date even
// when it falls before the purchase.
export function activationLine(
  issuer: string,
  rule: Activation,
  date: string,
): string {
  const { activate_from: from, activate_by: by } = rule
  if (by !== undefined && activationClosed(rule, date))
    return `Activation closed ${shortDate(by)}. Only if you activated`
  if (from === undefined && by === undefined)
    return `Activate its bonus with ${issuer} first (free)`
  return `Requires activation with ${issuer}${activateWhen(from ?? null, by ?? null)}`
}

export function compactRate(
  row: Pick<RankedCard, 'effectiveReturnPct' | 'brandOnly'>,
  conditions: readonly string[],
  fits: (text: string) => boolean,
): string | null {
  const text = [
    rankedFigure(row.effectiveReturnPct, row.brandOnly),
    ...conditions,
  ].join(' · ')
  return fits(text) ? text : null
}

// What a cheat sheet's rates leave out, under its title on every surface.
export const SHEET_SCOPE = 'Rates only, no statement credits'
