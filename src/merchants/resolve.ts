import { EVERYDAY_PURCHASES, namedStore } from '../engine/everyday.ts'
import type { Channel, MerchantResolution } from '../engine/types.ts'
import type { Catalog } from '../schema/catalog.ts'
import { Network } from '../schema/common.ts'
import { stripProcessorPrefixes } from './descriptor.ts'
import { namesFederalTax } from './federal-tax-name.ts'
import { foreignAddress } from './foreign-address.ts'
import { fitsStore } from './longer-name.ts'
import { withSaid, withSaidOnline, withSaidPickup } from './said.ts'
import { STATE_CODE, STATE_NAME } from './states.ts'
import type { Merchant } from '../schema/merchant.ts'

// "Café" finds "cafe" and "Häagen-Dazs" "haagen dazs": accents are dropped.
const unaccented = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')

const withoutFinalPeriods = (name: string) => name.replace(/\.+$/, '').trimEnd()

export function normalizeMerchantName(input: string): string {
  const name = unaccented(stripProcessorPrefixes(input))
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\/(?:[^/\s?#\\]*@)?/, '')
    .replace(/^www\d*\./, '')
    .replace(/^([^\s/?#:]+\.[a-z]{2,})[?#:]\S*/, '$1')
    .replace(/^apple\.com\/bill\b/, 'apple.com bill')
    .replace(/\/.*$/, '')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9.&+]+/g, ' ')
    .trim()
  return withoutFinalPeriods(name).replace(/^at t$/, 'att')
}

// Built once per list of merchants, since a statement resolves hundreds of
// lines against the same catalog. Keyed by the array, so another catalog
// gets its own; a list that grew since (a test's edited copy) is rebuilt.
const indexes = new WeakMap<
  Merchant[],
  { size: number; index: Map<string, Merchant> }
>()

// A store's address on a phone, and the ones a store that sells goods also
// uses for itself. Elsewhere "shop." is another kind of purchase: Netflix's
// and Hilton's sell souvenirs, and Xfinity's "mobile." is phone service. A
// supermarket's can be a delivery service's, which may charge the card.
const PHONE_ADDRESS = ['m']
const STORE_ADDRESSES = [...PHONE_ADDRESS, 'mobile', 'shop', 'store', 'smile']
const SELLS_GOODS = new Set([
  'clothing',
  'convenience_store',
  'cosmetics',
  'department_store',
  'drugstore',
  'electronics',
  'furniture',
  'home_improvement',
  'liquor_store',
  'office_supply',
  'online_retail',
  'pet_store',
  'sporting_goods',
  'superstore',
  'toy_store',
  'warehouse_club',
])

const otherAddresses = ({ category, domains, kind }: Merchant): string[] => {
  const sellsGoods = SELLS_GOODS.has(category.split('.')[0] ?? '')
  return domains.map(normalizeMerchantName).flatMap((domain) => {
    const brand =
      kind === 'portal' ? /^([^.]+)travel\.com$/.exec(domain)?.[1] : undefined
    return [
      ...(sellsGoods ? STORE_ADDRESSES : PHONE_ADDRESS).map(
        (first) => `${first}.${domain}`,
      ),
      // chasetravel.com is also typed "chase travel.com" and travel.chase.com.
      ...(brand === undefined
        ? []
        : [`${brand} travel.com`, `travel.${brand}.com`]),
    ]
  })
}

function buildIndex(merchants: Merchant[]): Map<string, Merchant> {
  const cached = indexes.get(merchants)
  if (cached?.size === merchants.length) return cached.index
  const index = new Map<string, Merchant>()
  for (const m of merchants) {
    for (const key of [m.name, ...m.aliases, ...m.domains]) {
      index.set(normalizeMerchantName(key), m)
    }
  }
  for (const m of merchants)
    for (const key of otherAddresses(m)) if (!index.has(key)) index.set(key, m)
  indexes.set(merchants, { size: merchants.length, index })
  return index
}

export type Found = { key: string; merchant: Merchant }

// Exact match first, then the longest known name the input starts with, so
// "whole foods market santa monica" still finds Whole Foods.
// When allowCruise is unset, only ambiguous cruise prefixes need a cue.
function lookup(
  index: Map<string, Merchant>,
  query: string,
  allowCruise?: boolean,
): Found | null {
  const exact = index.get(query)
  if (exact && (exact.category !== CRUISE || allowCruise !== false))
    return { key: query, merchant: exact }
  // Each word-boundary prefix of the query, longest first: a key never ends
  // in a space, so these are the only keys it can start with.
  for (let end = query.lastIndexOf(' '); end > 0;) {
    const key = query.slice(0, end)
    const normalized = withoutFinalPeriods(key)
    const merchant = index.get(normalized)
    const remainder = query.slice(end + 1)
    if (
      merchant &&
      (merchant.category !== CRUISE ||
        (allowCruise ??
          (!AMBIGUOUS_CRUISE_NAMES.has(normalized) ||
            CRUISE_WORD.test(query) ||
            BARE_CRUISE_PURCHASE.test(remainder) ||
            CRUISE_BOOKING.test(remainder) ||
            BOOKING_A_CRUISE.test(remainder))))
    )
      return { key, merchant }
    end = query.lastIndexOf(' ', end - 1)
  }
  return null
}

// Merchants known by a short name that, alone, means them: "Budget" is the
// car rental company, "Budget Inn" isn't. Not aliases in data/merchants:
// an alias also matches the start of a longer name, in installed iPhone
// apps too.
const WHOLE_NAMES: Record<string, string> = {
  'at cosco': 'costco',
  'b&h': 'bh-photo',
  'blue bottle': 'blue-bottle-coffee',
  budget: 'budget',
  cosco: 'costco',
  iberia: 'iberia-airlines',
  knotts: 'knotts-berry-farm',
  national: 'national-car-rental',
  youtube: 'youtube-premium',
  'youtube.com': 'youtube-premium',
}

const CRUISE = 'travel.cruise'
const CRUISE_PLACE_KINDS = new Set(['travel', CRUISE, 'marina', 'port'])
const AMBIGUOUS_CRUISE_NAMES = new Set([
  'carnival',
  'royal caribbean',
  'viking',
])
const CRUISE_WORD = /\bcruises?\b/
const BARE_CRUISE_PURCHASE =
  /^(?:bookings?(?: online)?|(?:reservation|fare|deposit|ticket|sailing)s?)$/

// Gas stations run by stores code differently from regular gas stations, and
// issuers treat them differently, so "kroger gas" must not resolve to Kroger.
const STORE_GAS_WORDS = /^(gas|fuel|gas station|fuel center|fuel station)$/
const STORE_GAS_CATEGORY: Record<string, string> = {
  grocery: 'gas.grocery_store',
  'grocery.supermarket': 'gas.grocery_store',
  superstore: 'gas.superstore',
  warehouse_club: 'gas.superstore',
  convenience_store: 'gas',
}
const STORE_GAS_NOTE: Record<string, string> = {
  'gas.grocery_store':
    'Gas at a grocery store can post as gas or as a grocery purchase, depending on the location.',
  gas: 'Gas at a convenience store can post as gas or as a convenience store purchase, depending on the location.',
}

// Whether a purchase in this category is online by definition (its own or a
// parent's `channel: online`).
export function onlineCategory(catalog: Catalog, id: string): boolean {
  if (catalog.categories.find((c) => c.id === id)?.channel === 'online')
    return true
  const dot = id.lastIndexOf('.')
  return dot !== -1 && onlineCategory(catalog, id.slice(0, dot))
}

// The channel a purchase is taken to be: the one given, else online for a
// category bought only online.
export const settledChannel = (
  catalog: Catalog,
  category: string,
  channel: Channel | null,
): Channel | null =>
  channel ?? (onlineCategory(catalog, category) ? 'online' : null)

// A word and its other number: "activity" and "activities", "hotels" and
// "hotel". Only the last word changes ("car rentals").
function numberForms(words: string): string[] {
  const forms = [words]
  if (/[^aeiou]y$/.test(words)) forms.push(`${words.slice(0, -1)}ies`)
  else if (words.endsWith('ies')) forms.push(`${words.slice(0, -3)}y`)
  else if (words.endsWith('s')) forms.push(words.slice(0, -1))
  else forms.push(`${words}s`)
  return forms
}

// What a site booking is ("hotel", "car rental", "airbnb stays") in every
// form someone might type it: either number, and a two-word kind in either
// order ("rental cars").
function bookingWords(words: string): string[] {
  const parts = words.split(' ')
  const orders =
    parts.length === 2
      ? [words, `${parts[1] ?? ''} ${parts[0] ?? ''}`]
      : [words]
  return orders.flatMap(numberForms)
}

// Each travel site's names, to the site and what's booked there: built from
// the data's travel sites (`data/travel-sites.yaml`, and `kind: portal`
// merchants with `booked_via`), each booking's name ("Activity through
// Capital One Travel"), its aliases that start with the site's name ("citi
// travel activity"), what the data says it's for ("activities"), and a
// site's own `what` (AAdvantage Hotels: hotels). `kinds` are the words for
// a kind of booking anywhere: a booking's name that isn't also a store's
// ("Hotel", not "Airbnb"). Words one booking answers to are one kind
// everywhere ("car" and "car rental", "attraction" and "activity"), so a
// site's booking takes every word for its kind (`byKind`). A kind a site
// has no booking for goes to the site itself only when the site's own
// `books` covers it: `travel`, or the category of that kind's bookings on
// any site. A kind with no category in the data is covered only by `travel`.
type SiteEntry = {
  site: Merchant
  things: Map<string, Merchant>
  byKind: Map<string, Merchant>
}
type SiteIndex = {
  size: number
  sites: Map<string, SiteEntry>
  kinds: Set<string>
  kindOf: (word: string) => string
  covers: (at: SiteEntry, kind: string) => boolean
  booked: Set<string> // every word for a booking on any site
  // The kind of booking a category is ("travel.hotels": "hotel"), from what
  // the sites' bookings book: how a brand's booking is found.
  kindIn: Map<string, string>
  siteIds: Set<string>
}
const siteBookingIndexes = new WeakMap<Merchant[], SiteIndex>()
function siteBookings(catalog: Catalog): SiteIndex {
  const { overrides, seed } = catalog.merchants
  const size = overrides.length + seed.length
  const known = siteBookingIndexes.get(overrides)
  if (known?.size === size) return known
  const merchants = [...overrides, ...seed]
  const stores = new Set(
    merchants
      .filter((m) => m.kind !== 'booking')
      .flatMap((m) => [m.name, ...m.aliases].map(normalizeMerchantName)),
  )
  const entryOf = (id: string) =>
    catalog.travelSites?.find((s) => s.merchant === id)
  const parent = new Map<string, string>()
  const kindOf = (word: string): string => {
    const up = parent.get(word)
    return up === undefined || up === word ? word : kindOf(up)
  }
  const sameKind = (words: string[]) => {
    const [first, ...rest] = words.map(kindOf)
    if (first !== undefined) for (const w of rest) parent.set(w, first)
  }
  const sites: SiteIndex['sites'] = new Map()
  const kinds = new Set<string>()
  for (const site of merchants) {
    if (site.kind === 'booking') continue
    const entry = entryOf(site.id)
    if (!entry && (site.kind !== 'portal' || site.booked_via.length === 0))
      continue
    const keys = [site.name, ...site.aliases].map(normalizeMerchantName)
    const things = new Map<string, Merchant>()
    const add = (thing: string | undefined, to: Merchant, kind: boolean) => {
      if (thing === undefined) return []
      const forms = bookingWords(normalizeMerchantName(thing))
      for (const form of forms) {
        if (!things.has(form)) things.set(form, to)
        if (kind && !stores.has(form)) kinds.add(form)
      }
      return forms
    }
    sameKind(add(entry?.what, site, false))
    for (const id of site.booked_via) {
      const booking = findMerchant(catalog, id)
      if (booking?.kind !== 'booking') continue
      const words = [
        ...add(/^(.+?) through /i.exec(booking.name)?.[1], booking, true),
        ...add(entryOf(id)?.what, booking, false),
      ]
      for (const alias of booking.aliases.map(normalizeMerchantName)) {
        const key = keys.find((k) => alias.startsWith(`${k} `))
        if (key) words.push(...add(alias.slice(key.length + 1), booking, true))
      }
      sameKind(words)
    }
    const at: SiteEntry = { site, things, byKind: new Map() }
    for (const key of keys) if (!sites.has(key)) sites.set(key, at)
  }
  const categories = new Map<string, Set<string>>()
  for (const at of new Set(sites.values())) {
    for (const [word, to] of at.things) {
      const kind = kindOf(word)
      if (!at.byKind.has(kind)) at.byKind.set(kind, to)
      const of = categories.get(kind) ?? new Set()
      for (const c of entryOf(to.id)?.books ?? []) if (c !== 'travel') of.add(c)
      categories.set(kind, of)
    }
  }
  const covers = (at: SiteEntry, kind: string) => {
    const books = entryOf(at.site.id)?.books ?? []
    if (books.includes('travel')) return true
    const of = [...(categories.get(kind) ?? [])]
    return of.length > 0 && of.every((c) => books.includes(c))
  }
  const booked = new Set(
    [...new Set(sites.values())].flatMap((at) => [...at.things.keys()]),
  )
  const kindIn = new Map<string, string>()
  for (const [kind, of] of categories)
    for (const c of of) if (!kindIn.has(c)) kindIn.set(c, kind)
  const siteIds = new Set([...sites.values()].map((at) => at.site.id))
  const index = { size, sites, kinds, kindOf, covers, booked, kindIn, siteIds }
  siteBookingIndexes.set(overrides, index)
  return index
}

// A vacation rental site or agency (Airbnb, Vrbo, Expedia): booked through a
// card's site, it's the site only where the site's own `books` says
// `travel`, since no data says which of them any other site sells.
const TRAVEL = 'travel'

const BOOKING_LEAD =
  /^(?:(?:book|booking|reserve|reserving)\s+(?:(?:a|an|the|my|some)\s+)?)/
const BOOKING_NOUN = /\s+(?:booking|bookings|reservation|reservations)$/
const THING_THEN_SITE =
  /^(.+?)\s+(?:(?:booked|reserved|bought|purchased|paid|made)\s+)?(?:through|thru|via|on|with|using|from|at)\s+(?:the\s+)?(.+?)(?:\s+(?:site|website|portal|app))?$/

// What a booking typed with a site resolves to beyond a merchant of its
// own: another merchant under a name that keeps both parts ("Hilton through
// Chase Travel"), or nothing earnrate knows (a brand of another kind on a
// site that is itself one kind of booking).
type Booked =
  | {
      booked: Merchant
      name: string
      brand: string | null
      site: string
      likely?: boolean
    }
  | { none: true }

// Sites that rent out homes. No data says what they sell, so a trip's other
// bookings there are a likely answer, never a sure one.
const HOME_RENTALS = new Set([
  'airbnb',
  'evolve-vacation-rental',
  'homestay-com',
  'plum-guide',
  'vacasa',
  'vrbo',
])
const NOT_AT_HOME_RENTALS = ['flight', 'car rental', 'cruise']

// What can follow a trip that was bought. Anything else makes it a place
// ("cruise port", "airlines arena").
const TRIP_BOUGHT =
  /^(?:$|(?:to|from|for|on|in|at|with|and|next|this|online|bookings?|reservations?|tickets?|fares?|deposits?)\b|(?:rooms?|stays?|packages?)$)/

// Whether some words are one of these kinds of trip, bought.
function boughtTrip(catalog: Catalog, trips: readonly string[], text: string) {
  const kinds = trips.map((trip) => findCategory(catalog, trip))
  const words = text.replace(BOOKING_LEAD, '').split(' ')
  return words.some((_, last) => {
    const category = findCategory(catalog, words.slice(0, last + 1).join(' '))
    return (
      category !== null &&
      kinds.includes(category) &&
      TRIP_BOUGHT.test(words.slice(last + 1).join(' '))
    )
  })
}

// The same in words right after the site's name: "Vrbo plane tickets".
const tripAtHomeRental = (catalog: Catalog, site: Merchant, rest: string) =>
  HOME_RENTALS.has(site.id) && boughtTrip(catalog, NOT_AT_HOME_RENTALS, rest)

const TRIPS = [...NOT_AT_HOME_RENTALS, 'hotel']

// Words before a trip that say where it goes or that it's cheap: "Alaska
// cruise", "cheap flights".
function boughtTripTo(catalog: Catalog, text: string): boolean {
  const words = text
    .replace(BOOKING_LEAD, '')
    .replace(/^cheap /, '')
    .split(' ')
  return words.some(
    (_, i) =>
      (i === 0 || STATE_NAME.test(words.slice(0, i).join(' '))) &&
      boughtTrip(catalog, TRIPS, words.slice(i).join(' ')),
  )
}

// A trip with the brand it's with: "Disney cruise", "Delta flights". The
// brand alone is one only where `alone` says so: Costco sells Delta faucets.
function boughtBrandTrip(catalog: Catalog, text: string, alone: boolean) {
  const thing = text.replace(BOOKING_LEAD, '')
  const brand = knownStore(catalog, thing)
  if (!brand || !siteBookings(catalog).kindIn.has(brand.merchant.category))
    return false
  const rest = thing.slice(brand.key.length).trim()
  // From the name's last word, for one that says the trip itself: "United
  // Airlines tickets".
  const last = thing.slice(brand.key.lastIndexOf(' ') + 1)
  return (
    (alone && rest === '') ||
    [rest, last].some((words) => boughtTrip(catalog, TRIPS, words))
  )
}

// A trip bought at a store that has a travel site of its own ("Costco
// cruise", "hotel through Costco"), said as bought on that site. A store has
// one when a site is named the store's name and "travel".
function onOwnTravelSite(catalog: Catalog, query: string): string | null {
  const { sites } = siteBookings(catalog)
  const siteOf = (store: Merchant) =>
    sites.get(`${normalizeMerchantName(store.name)} travel`)?.site
  const storeAt = (text: string): Found | null => {
    const named = knownStore(catalog, text)
    if (named) return named
    const key = Object.keys(WHOLE_NAMES).find((k) =>
      `${text} `.startsWith(`${k} `),
    )
    const merchant = key && findMerchant(catalog, WHOLE_NAMES[key] ?? '')
    return key && merchant ? { key, merchant } : null
  }
  const first = storeAt(query)
  const site = first && siteOf(first.merchant)
  const rest = (first ? query.slice(first.key.length) : '')
    .trim()
    .replace(/^online /, '')
  if (
    site &&
    rest !== '' &&
    (boughtTripTo(catalog, rest) || boughtBrandTrip(catalog, rest, false))
  )
    return `${normalizeMerchantName(site.name)} ${rest}`
  const [, thing = '', name = ''] = THING_THEN_SITE.exec(query) ?? []
  const seller = name === '' ? null : storeAt(name)
  const through = seller?.key === name ? siteOf(seller.merchant) : undefined
  if (!through) return null
  const named = normalizeMerchantName(through.name)
  if (boughtTrip(catalog, TRIPS, thing)) return `${thing} through ${named}`
  // "Hilton with Costco" is paid with a Costco card.
  const paidWith = / (?:with|using|on) /.test(query)
  return boughtTripTo(catalog, thing) ||
    boughtBrandTrip(catalog, thing, !paidWith)
    ? `${named} ${thing.replace(BOOKING_LEAD, '')}`
    : null
}

// A booking on a card's travel site, said either way round: "activities
// booked through Capital One Travel", "hotel via Chase Travel", "Capital
// One Travel rental cars". A kind of booking a site has no booking for but
// books ("cruise through Costco Travel") is the site itself. A site's name
// then a word for a booking elsewhere that this site doesn't have ("Bilt
// Travel car", "Chase Travel airbnb") is answered as that word "through"
// the site would be, so both forms are the same place. A hotel, airline,
// rental or cruise brand booked there ("Hilton through Chase Travel") is the
// site's booking for the brand's kind, since the brand's own rates need a
// booking made with it. With no booking of that kind, it's the site itself
// only when the site has no travel-sites entry of its own: an entry says what
// the site sells, so a brand of a kind it doesn't ("Hyatt on AAdvantage
// Cars", a cruise line through U.S. Bank Travel Center) never gets its rate. Booked through an online travel
// agency (a `travel` merchant that isn't a card's site), a brand or a kind of
// booking is the agency.
function siteBooking(
  catalog: Catalog,
  query: string,
  allowCruise: boolean | undefined,
): Merchant | Booked | { through: string } | undefined {
  const { sites, kinds, kindOf, covers, booked, kindIn, siteIds } =
    siteBookings(catalog)
  const overrides = buildIndex(catalog.merchants.overrides)
  const seeds = buildIndex(catalog.merchants.seed)
  const bookingThing = (words: string) =>
    words.replace(BOOKING_LEAD, '').replace(BOOKING_NOUN, '')
  const kindAt = (at: SiteEntry, kind: string) =>
    at.byKind.get(kind) ?? (covers(at, kind) ? at.site : undefined)
  const noEntry = (at: SiteEntry) =>
    !catalog.travelSites?.some((s) => s.merchant === at.site.id)
  const siteName = (at: SiteEntry, to: Merchant) =>
    catalog.travelSites?.find((s) => s.merchant === to.id)?.site ??
    catalog.travelSites?.find((s) => s.merchant === at.site.id)?.site ??
    at.site.name
  // A kind of booking made on a site itself, named as the bookings are.
  const kindBooked = (to: Merchant, thing: string, site: string): Booked => ({
    booked: to,
    name: `${thing.charAt(0).toUpperCase()}${thing.slice(1)} through ${site}`,
    brand: null,
    site,
  })
  const thingAt = (
    at: SiteEntry,
    words: string,
  ): Merchant | Booked | undefined => {
    const thing = bookingThing(words)
    const found = at.things.get(thing)
    if (found || !kinds.has(thing)) return found
    const to = kindAt(at, kindOf(thing))
    return to === at.site ? kindBooked(to, thing, siteName(at, to)) : to
  }
  const brandIn = (words: string) => {
    const thing = bookingThing(words)
    const found = (
      lookup(overrides, thing, allowCruise) ?? lookup(seeds, thing, allowCruise)
    )?.merchant
    return found?.kind === undefined &&
      !siteIds.has(found?.id ?? '') &&
      (kindIn.has(found?.category ?? '') || found?.category === TRAVEL)
      ? found
      : undefined
  }
  const brandAt = (at: SiteEntry, words: string): Booked | undefined => {
    const brand = brandIn(words)
    if (!brand) return undefined
    const to =
      brand.category === TRAVEL
        ? kindAt(at, '')
        : (kindAt(at, kindIn.get(brand.category) ?? '') ??
          (noEntry(at) ? at.site : undefined))
    if (!to) return { none: true }
    const site = siteName(at, to)
    return {
      booked: to,
      name: `${brand.name} through ${site}`,
      brand: brand.name,
      site,
    }
  }
  const agencyNamed = (name: string) => {
    const found = overrides.get(name) ?? seeds.get(name)
    return found?.category === 'travel' &&
      found.kind === undefined &&
      !siteIds.has(found.id)
      ? found
      : undefined
  }
  const atAgency = (agency: Merchant, words: string): Booked | undefined => {
    const thing = bookingThing(words)
    const likely = (kind: string | undefined) =>
      HOME_RENTALS.has(agency.id) &&
      NOT_AT_HOME_RENTALS.some((word) => kindOf(word) === kind)
    if (kinds.has(thing))
      return {
        ...kindBooked(agency, thing, agency.name),
        likely: likely(kindOf(thing)),
      }
    const brand = brandIn(words)
    return brand
      ? {
          booked: agency,
          name: `${brand.name} through ${agency.name}`,
          brand: brand.name,
          site: agency.name,
          likely: likely(kindIn.get(brand.category)),
        }
      : undefined
  }
  const thenSite = THING_THEN_SITE.exec(query)
  if (thenSite) {
    const [, thing = '', name = ''] = thenSite
    const at = sites.get(name)
    const found = at && (thingAt(at, thing) ?? brandAt(at, thing))
    if (found) return found
    const agency = agencyNamed(name)
    const through = agency && atAgency(agency, thing)
    if (through) return through
  }
  const bare = query.replace(/^the\s+/, '')
  let best: { site: string; found: Merchant | Booked } | undefined
  let through: string | undefined
  for (const [site, at] of sites) {
    if (!bare.startsWith(`${site} `) || site.length <= (best?.site.length ?? 0))
      continue
    const words = bare.slice(site.length + 1).replace(/^for\s+/, '')
    const found = thingAt(at, words)
    const brand = found ? undefined : brandAt(at, words)
    if (found ?? brand) best = { site, found: found ?? brand ?? at.site }
    else if (booked.has(bookingThing(words)))
      through = `${words} through ${site}`
  }
  if (best) return best.found
  if (through !== undefined) return { through }
  const named =
    lookup(overrides, bare, allowCruise) ?? lookup(seeds, bare, allowCruise)
  const agency = named && agencyNamed(withoutFinalPeriods(named.key))
  return agency && bare.length > named.key.length
    ? atAgency(agency, bare.slice(named.key.length + 1))
    : undefined
}

// An accented or foreign letter in a web address makes it another site's,
// though names are matched without their accents. A phone types the
// apostrophe in "Macy’s.com" curly.
const LOOKALIKE_ADDRESS =
  /^\s*(?:https?:\/\/)?(?=[^\s/]*[^\x20-\x7e’])[^\s/]+\.[a-z]{2,}(?:[/?#:]\S*)?(?=\s|$)/i

// "netflix.com@example.com" opens example.com.
const HIDDEN_ADDRESS = /^\s*[^\s/@]+\.[a-z]{2,}(?::[^\s/@]*)?@\S/i

// "netflix-billing.com" reads as Netflix and a word once its hyphen is
// dropped, so an address with one, a "_" or a "%" has to be a store's own.
const JOINED_ADDRESS =
  /^\s*(?:https?:\/\/)?(?=[^\s/]*[-_%])[a-z0-9._%'’-]+\.[a-z]{2,}\.?(?:[/?#:]\S*)?\s*$/i

const strangersAddress = (catalog: Catalog, input: string): boolean =>
  JOINED_ADDRESS.test(input) &&
  [catalog.merchants.overrides, catalog.merchants.seed].every(
    (list) => !buildIndex(list).has(normalizeMerchantName(input)),
  )

const unknownPlace = (
  input: string,
  channel: Channel | null,
): MerchantResolution => ({
  input,
  merchantId: null,
  resolvedName: input.trim(),
  category: 'other',
  likelyMcc: null,
  accepts: null,
  ambiguity: null,
  channel,
  confidence: 'low',
  source: 'none',
  bookedVia: [],
  inference: null,
})

export function resolveMerchant(
  catalog: Catalog,
  input: string,
  channel: Channel | null,
  placeKind: string | null = null,
): MerchantResolution {
  if (
    LOOKALIKE_ADDRESS.test(input) ||
    HIDDEN_ADDRESS.test(input) ||
    strangersAddress(catalog, input)
  )
    return unknownPlace(input, channel)
  const allowCruise =
    placeKind === null ? undefined : CRUISE_PLACE_KINDS.has(placeKind)
  const onboard = allowCruise === false ? null : ONBOARD_WORD.exec(input)
  if (onboard) {
    const cruise = onboardCruise(catalog, input, onboard, channel)
    if (cruise) return cruise
  }

  const original = input.replace(/^\s*google\s*\*/i, 'Google ')
  if (original !== input) {
    const named = resolveQuery(
      catalog,
      normalizeMerchantName(original),
      input,
      channel,
      allowCruise,
    )
    if (named.merchantId !== null) return named
  }
  return resolveQuery(
    catalog,
    normalizeMerchantName(input),
    input,
    channel,
    allowCruise,
  )
}

const ONBOARD_CRUISE = 'cruise_onboard'
const ONBOARD_WORD =
  /(?:^|[\s(*-])(on(?:[-\s]+)?board|seapass)(?=$|[\s),.!?*-])/i
// A line's own name for its onboard account, which means onboard only there:
// SeaPass is Royal Caribbean's (data/cruise-lines.yaml cites its FAQ).
const ONBOARD_ACCOUNTS: Record<string, string> = {
  seapass: 'royal-caribbean',
}
// Short names that mean a cruise line only beside an onboard word, as on
// statements ("HAL ONBOARD"): alone they're too common to be aliases.
const ONBOARD_SHORT_NAMES: Record<string, string> = {
  dcl: 'disney-cruise-line',
  hal: 'holland-america',
}
const BARE_BOOKING = /^(?:booking|reservation|sailing)s?$/
const CRUISE_BOOKING =
  /\b(?:cruise|cabin|sailing|voyage)s? (?:was |were )?(?:bookings?|booked|reservations?|reserved|fares?|deposits?|tickets?|paid|purchased)\b/
const BOOKING_A_CRUISE =
  /(?:\b(?:book|booking|booked|reserve|reserving|reserved)|^(?:bookings?|reservations?|deposits?|fares?|tickets?) (?:for|of)) (?:(?:a|an|the|my|our|your) )?(?:(?:next|future|upcoming) )?(?:cruise|cabin|sailing|voyage)s?(?: tickets?)?(?=$| (?:for|from|to|with|in|on|at|next|this)\b)/

function onboardCruise(
  catalog: Catalog,
  input: string,
  onboard: RegExpExecArray,
  channel: Channel | null,
): MerchantResolution | null {
  if (!catalog.categories.some((c) => c.id === ONBOARD_CRUISE)) return null
  const overrides = buildIndex(catalog.merchants.overrides)
  const seeds = buildIndex(catalog.merchants.seed)
  const shortName = (key: string): Found | null => {
    const id = ONBOARD_SHORT_NAMES[key]
    const merchant =
      id === undefined
        ? undefined
        : (catalog.merchants.overrides.find((m) => m.id === id) ??
          catalog.merchants.seed.find((m) => m.id === id))
    return merchant ? { key, merchant } : null
  }
  const find = (words: string) =>
    lookup(overrides, words, true) ?? lookup(seeds, words, true)
  const before = normalizeMerchantName(input.slice(0, onboard.index))
  const after = normalizeMerchantName(
    input.slice(onboard.index + onboard[0].length),
  ).replace(/^the /, '')
  const first = find(before) ?? shortName(before)
  const match = first ?? find(after) ?? shortName(after.split(' ')[0] ?? '')
  if (match?.merchant.category !== CRUISE) return null
  const merchant = match.merchant
  const account = ONBOARD_ACCOUNTS[(onboard[1] ?? '').toLowerCase()]
  if (account !== undefined && account !== merchant.id) return null
  const query = normalizeMerchantName(input)
  const exact = overrides.get(query) ?? seeds.get(query)
  if (exact && exact.id !== merchant.id) return null

  const remainder = (first ? before : after).slice(match.key.length).trim()
  const details = [remainder, first ? after : before]
  const cruiseNoun = /\bcruises?$/.exec(withoutFinalPeriods(match.key))?.[0]
  const fare =
    (cruiseNoun !== undefined &&
      CRUISE_BOOKING.test(`${cruiseNoun} ${remainder}`)) ||
    details.some(
      (words) =>
        BARE_BOOKING.test(words) ||
        CRUISE_BOOKING.test(words) ||
        BOOKING_A_CRUISE.test(words),
    )
  const purchase = first ? `${remainder} ${after}`.trim() : remainder
  const throughSite = THING_THEN_SITE.exec(purchase)?.[1]
  if (
    fare ||
    (throughSite !== undefined && BARE_CRUISE_PURCHASE.test(throughSite))
  ) {
    const booking = resolveQuery(
      catalog,
      first ? `${before} ${after}`.trimEnd() : after,
      input,
      channel,
      true,
    )
    if (
      fare ||
      booking.bookedThrough !== undefined ||
      booking.source === 'none'
    )
      return booking
  }

  const source = catalog.merchants.overrides.includes(merchant)
    ? 'override'
    : 'seed'
  return {
    ...fromMerchant(catalog, merchant, source, input, channel, false),
    // Typed without capitals, a short name ("hal onboard") reads as a typo.
    resolvedName: /[A-Z]/.test(input)
      ? input.trim()
      : `${merchant.name} onboard`,
    category: ONBOARD_CRUISE,
    likelyMcc: null,
    bookedVia: [],
  }
}

function resolveQuery(
  catalog: Catalog,
  query: string,
  input: string,
  channel: Channel | null,
  allowCruise?: boolean,
): MerchantResolution {
  const overrides = buildIndex(catalog.merchants.overrides)
  const seeds = buildIndex(catalog.merchants.seed)
  const booking =
    overrides.has(query) || seeds.has(query)
      ? undefined
      : siteBooking(catalog, query, allowCruise)
  const own =
    booking || overrides.has(query) || seeds.has(query)
      ? null
      : onOwnTravelSite(catalog, query)
  if (own !== null)
    return resolveQuery(catalog, own, input, channel, allowCruise)
  if (booking && 'through' in booking)
    return resolveQuery(catalog, booking.through, input, channel, allowCruise)
  if (booking && 'none' in booking) return unknownPlace(input, channel)
  if (booking && 'booked' in booking) {
    const source = catalog.merchants.overrides.includes(booking.booked)
      ? 'override'
      : 'seed'
    return {
      ...fromMerchant(catalog, booking.booked, source, input, channel, false),
      resolvedName: booking.name,
      bookedThrough: { brand: booking.brand, site: booking.site },
      ...(booking.likely && { confidence: 'medium' as const }),
    }
  }
  if (booking) {
    const source = catalog.merchants.overrides.includes(booking)
      ? 'override'
      : 'seed'
    return fromMerchant(catalog, booking, source, input, channel, false)
  }
  const override = lookup(overrides, query, allowCruise)
  const match = override ?? lookup(seeds, query, allowCruise)
  const whole =
    match === null && Object.hasOwn(WHOLE_NAMES, query)
      ? findMerchant(catalog, WHOLE_NAMES[query] ?? '')
      : undefined
  if (whole) return fromMerchant(catalog, whole, 'seed', input, channel, false)
  const found = match?.merchant

  const office = found ? undefined : officeCategory(query)
  if (office !== undefined && catalog.categories.some((c) => c.id === office))
    return { ...categoryResolution(catalog, office, channel), input }
  if (!found) return unknownPlace(input, channel)

  const source = override ? 'override' : 'seed'
  const storeGas = STORE_GAS_CATEGORY[found.category]
  const rest = query.slice(match.key.length).trim()
  if (storeGas && STORE_GAS_WORDS.test(rest)) {
    return {
      input,
      merchantId: null,
      resolvedName: `${found.name} Gas`,
      category: storeGas,
      likelyMcc: null,
      accepts: found.in_store?.accepts ?? found.accepts ?? [...Network.options],
      ambiguity:
        STORE_GAS_NOTE[storeGas] === undefined
          ? null
          : { mayCodeAs: [found.category], note: STORE_GAS_NOTE[storeGas] },
      channel: 'in_store',
      confidence: 'medium',
      source,
      bookedVia: [],
      inference: null,
    }
  }

  const typedDomain =
    found.domains.some((d) => normalizeMerchantName(d) === query) ||
    otherAddresses(found).includes(query)
  const store = fromMerchant(
    catalog,
    found,
    source,
    input,
    channel,
    typedDomain,
  )
  return fitsStore(catalog, match, query) &&
    !tripAtHomeRental(catalog, found, rest)
    ? store
    : { ...store, confidence: 'medium' }
}

function fromMerchant(
  catalog: Catalog,
  found: Merchant,
  source: 'override' | 'seed',
  input: string,
  channel: Channel | null,
  typedDomain: boolean,
): MerchantResolution {
  const hasChannelRules =
    found.in_store !== undefined || found.online !== undefined
  const effectiveChannel =
    channel ??
    (typedDomain
      ? 'online'
      : hasChannelRules
        ? 'in_store'
        : settledChannel(catalog, found.category, null))
  const view =
    effectiveChannel === 'in_store'
      ? found.in_store
      : effectiveChannel === 'online'
        ? found.online
        : undefined

  return {
    input,
    merchantId: found.id,
    resolvedName: found.name,
    category: view?.category ?? found.category,
    likelyMcc: view?.likely_mcc ?? found.likely_mcc ?? null,
    accepts: view?.accepts ?? found.accepts ?? [...Network.options],
    ambiguity: found.ambiguity
      ? { mayCodeAs: found.ambiguity.may_code_as, note: found.ambiguity.note }
      : null,
    channel: effectiveChannel,
    confidence: found.ambiguity ? 'medium' : 'high',
    source,
    bookedVia: found.booked_via,
    inference: null,
  }
}

// Each list's first position for each id, kept like buildIndex's. A list
// edited in place keeps its length, so a found position is checked against
// the list and a miss scans it before the id counts as absent.
const idIndexes = new WeakMap<
  Merchant[],
  { size: number; index: Map<string, number> }
>()

function idIndex(merchants: Merchant[], fresh: boolean): Map<string, number> {
  const cached = idIndexes.get(merchants)
  if (!fresh && cached?.size === merchants.length) return cached.index
  const index = new Map<string, number>()
  merchants.forEach((m, at) => {
    if (!index.has(m.id)) index.set(m.id, at)
  })
  idIndexes.set(merchants, { size: merchants.length, index })
  return index
}

function byId(merchants: Merchant[], id: string): Merchant | undefined {
  let at = idIndex(merchants, false).get(id)
  if (at !== undefined && merchants[at]?.id !== id)
    at = idIndex(merchants, true).get(id)
  else if (at === undefined && merchants.some((m) => m.id === id))
    at = idIndex(merchants, true).get(id)
  return at === undefined ? undefined : merchants[at]
}

// A merchant's record by id; an override replaces the seed entry.
export function findMerchant(
  catalog: Catalog,
  id: string,
): Merchant | undefined {
  return (
    byId(catalog.merchants.overrides, id) ?? byId(catalog.merchants.seed, id)
  )
}

// The ids a card rule can name to match this merchant: its own and, for a
// brand, its parent's.
export function merchantFamily(catalog: Catalog, id: string | null): string[] {
  if (id === null) return []
  const parent = findMerchant(catalog, id)?.brand_of
  return parent === undefined ? [id] : [id, parent]
}

export function resolveMerchantById(
  catalog: Catalog,
  id: string,
  channel: Channel | null,
): MerchantResolution | null {
  const override = byId(catalog.merchants.overrides, id)
  const found = findMerchant(catalog, id)
  if (!found) return null
  return fromMerchant(
    catalog,
    found,
    override ? 'override' : 'seed',
    found.name,
    channel,
    false,
  )
}

// What many banks don't count as a purchase, where the caller says it was
// one and what kind.
export function countedAs(
  merchant: MerchantResolution,
  category: string,
): MerchantResolution {
  const bought = { ...merchant }
  delete bought.cashLike
  return { ...bought, category, confidence: 'medium', source: 'caller' }
}

// Curated merchant data always wins over a category supplied with the
// request; the caller's category wins over an unknown name or a different
// category word. A category word given another category ("cafe" with
// dining) is a question about that kind of purchase, under the word typed.
// Without `catalog` it's named by the word and keeps its channel.
export function withCallerCategory(
  merchant: MerchantResolution,
  category: string | null,
  catalog?: Catalog,
  explicitChannel: Channel | null = null,
): MerchantResolution {
  if (category === null) return merchant
  if (merchant.source === 'none')
    return { ...merchant, category, confidence: 'medium', source: 'caller' }
  // Venmo can also pay a business, and the caller says which kind.
  if (merchant.cashLike && merchant.merchantId === null && category !== 'other')
    return countedAs(merchant, category)
  if (merchant.source !== 'category' || merchant.category === category)
    return merchant
  const input = merchant.input.trim()
  if (!catalog?.categories.some((c) => c.id === category))
    return { ...withoutLike(merchant), resolvedName: input, category }
  const inferredOnline =
    merchant.channelWords === undefined &&
    onlineCategory(catalog, merchant.category)
  return {
    ...categoryResolution(
      catalog,
      category,
      explicitChannel ?? (inferredOnline ? null : merchant.channel),
    ),
    input,
    ...(merchant.channelWords && { channelWords: merchant.channelWords }),
    ...(merchant.place && { place: merchant.place }),
  }
}

// The same purchase, no longer answered as at one store.
export function withoutLike(merchant: MerchantResolution): MerchantResolution {
  if (!merchant.like) return merchant
  const rest = { ...merchant, confidence: 'high' as const }
  delete rest.like
  return rest
}

const plainWords = (s: string) =>
  unaccented(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

type CategoryWords = Record<'aliases' | 'names' | 'ids', Map<string, string>>

// Each category's aliases, name and id in plain words, to its id: the first
// category in file order wins a word, as a scan of the list would. Built
// once per categories list, which nothing changes after loading.
const wordsOf = new WeakMap<Catalog['categories'], CategoryWords>()
function categoryWords(categories: Catalog['categories']): CategoryWords {
  const known = wordsOf.get(categories)
  if (known) return known
  const words: CategoryWords = {
    aliases: new Map(),
    names: new Map(),
    ids: new Map(),
  }
  const add = (map: Map<string, string>, word: string, id: string) => {
    const plain = plainWords(word)
    if (!map.has(plain)) map.set(plain, id)
  }
  for (const c of categories) {
    for (const alias of c.aliases) add(words.aliases, alias, c.id)
    add(words.names, c.name, c.id)
    add(words.ids, c.id, c.id)
  }
  wordsOf.set(categories, words)
  return words
}

// A category from everyday words: an alias ("groceries") first, then the
// name, then the id, so "grocery" means supermarkets rather than the parent.
export function findCategory(catalog: Catalog, text: string): string | null {
  const wanted = plainWords(text.replace(/^\s*https?:\/\//i, ''))
  if (wanted === '') return null
  // "grocery store" finds "grocery stores", "drugstore" "drugstores", and
  // "home utility" "home utilities".
  const forms = [
    wanted,
    wanted.endsWith('s') ? wanted.slice(0, -1) : `${wanted}s`,
    ...(wanted.endsWith('ies')
      ? [`${wanted.slice(0, -3)}y`]
      : /[^aeiou]y$/.test(wanted)
        ? [`${wanted.slice(0, -1)}ies`]
        : []),
  ]
  const { aliases, names, ids } = categoryWords(catalog.categories)
  for (const form of forms) {
    const found = aliases.get(form) ?? names.get(form) ?? ids.get(form)
    if (found !== undefined) return found
  }
  return null
}

// "phone" alone is the phone bill, but at an amount no phone bill comes
// to it's a phone bought, counted as an electronics store purchase.
const PHONE_BOUGHT_FROM = 400
const PHONE_WORDS = /^(?:cell ?|smart ?|i)?phones?$/i

export function byAmount(
  catalog: Catalog,
  merchant: MerchantResolution,
  amount: number | null,
): MerchantResolution {
  if (
    amount === null ||
    amount < PHONE_BOUGHT_FROM ||
    merchant.source !== 'category' ||
    merchant.category !== 'phone' ||
    !PHONE_WORDS.test(merchant.input.trim())
  )
    return merchant
  return {
    ...categoryResolution(catalog, 'electronics', merchant.channel),
    input: merchant.input,
  }
}

// The store whose cheat sheet row stands for a whole kind of purchase
// ("Streaming (Netflix)"), by the category that store is in.
function storeFor(
  catalog: Catalog,
  category: string,
): MerchantResolution['like'] {
  for (const item of EVERYDAY_PURCHASES) {
    if (!('merchant' in item) || namedStore(item.label) === null) continue
    const store = findMerchant(catalog, item.merchant)
    if (store?.category === category)
      return { merchantId: store.id, name: store.name }
  }
  return undefined
}

export function categoryResolution(
  catalog: Catalog,
  category: string,
  channel: Channel | null,
): MerchantResolution {
  const found = catalog.categories.find((c) => c.id === category)
  if (!found) throw new Error(`unknown category '${category}'`)
  const like = storeFor(catalog, category)
  return {
    input: found.name,
    merchantId: null,
    resolvedName: found.name,
    category,
    likelyMcc: null,
    accepts: null,
    ambiguity: null,
    channel: settledChannel(catalog, category, channel),
    confidence: like ? 'medium' : 'high',
    source: 'category',
    bookedVia: [],
    inference: null,
    ...(like && { like }),
  }
}

// A kind of purchase at a place the person says is some other one ("Something
// else", "Other streaming"): not as at the store that stands for the kind.
export const otherInCategory = (
  catalog: Catalog,
  category: string,
  channel: Channel | null,
): MerchantResolution =>
  withoutLike(categoryResolution(catalog, category, channel))

// Words around a place that don't name it: "a restaurant", "the grocery
// store", "a gas station near me", "pay my taxes".
const LEADING =
  /^(?:(?:pay|paying|a|an|the|my|any|some|our|your|this|that|local|nearby|nearest)\s+)+/i
export const NEARBY = /\s+(?:near me|nearby|around here|close by)$/i

// Where it's paid, after what's bought: "restaurants in paris", "gas
// abroad". Never a list of places: a place name isn't read as a country.
const ABROAD_AT_END =
  /^(.+?)\s+(abroad|overseas|internationally|outside (?:of )?the u\.?s\.?)$/i
const PLACE_AT_END = /^(.+?)\s+((?:in|at)\s+\S.*)$/i

const STATE_OFFICE =
  /^(.+?) (dmv|department of motor vehicles|(?:state )?(?:department|dept\.?) of (?:revenue|taxation(?: and finance)?))$/

// A state's DMV or tax office: "colorado department of revenue".
function stateOffice(query: string): { state: string; office: string } | null {
  const [, state = '', office = ''] = STATE_OFFICE.exec(query) ?? []
  return STATE_NAME.test(state) || STATE_CODE.test(state)
    ? { state, office }
    : null
}

function officeCategory(query: string): string | undefined {
  if (query === 'department of motor vehicles') return 'government'
  if (namesFederalTax(query)) return 'government.taxes'
  const office = stateOffice(query)?.office
  if (office === undefined) return undefined
  return /revenue|taxation/.test(office) ? 'government.taxes' : 'government'
}

export function stateOfficeTitle(merchant: MerchantResolution): string | null {
  if (merchant.source !== 'category') return null
  const query = normalizeMerchantName(merchant.input)
  const found = stateOffice(query)
  if (found === null || merchant.category !== officeCategory(query)) return null
  const capitals = (words: string) =>
    words.replace(/\b(?!(?:of|and)\b)[a-z]/g, (letter) => letter.toUpperCase())
  const { state, office } = found
  return `${STATE_CODE.test(state) ? state.toUpperCase() : capitals(state)} ${office === 'dmv' ? 'DMV' : capitals(office)}`
}

// One of the 50 states or D.C., alone or after a city ("in Austin, TX"), or
// the U.S. itself: still a U.S. purchase. Georgia is left out because it's
// also a country.
const OTHER_US_PLACE =
  /^(?:(?:the\s+)?u\.?s\.?(?:a\.?)?|(?:the\s+)?united states(?: of america)?|america|washington state|d\.?c\.?|district of columbia|washington,? d\.?c\.?)$/i
export const namesUsState = (words: string): boolean => {
  const place = /^(?:in|at) (.+)$/.exec(
    words.trim().toLowerCase().replace(/\s+/g, ' '),
  )?.[1]
  if (place === undefined) return false
  // A state's name after a city needs its comma: Baja California isn't one.
  const named = [place, /, ?(\D+)$/.exec(place)?.[1] ?? '']
  const code = /(?:^|[ ,])([a-z]{2})(?: \d{5}(?:-\d{4})?)?$/.exec(place)?.[1]
  return (
    OTHER_US_PLACE.test(place) ||
    named.some((s) => s !== 'georgia' && STATE_NAME.test(s)) ||
    (code !== undefined && STATE_CODE.test(code))
  )
}

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const WHEN = new RegExp(`^in (?:${MONTH}(?: 20\\d\\d)?|20\\d\\d)$`, 'i')
// "in december" says when, not where.
export const namesWhen = (words: string): boolean =>
  WHEN.test(words.trim().replace(/\s+/g, ' '))

// How it's bought, not where, ending the text: what's bought before them
// resolves as it would alone, paid the way they name.
const CHANNEL_AT_END =
  /^(.+?)\s+(in store|in-store|in stores|in the store|in person|in app|in the app)$/i

// The store some words are or start with, and the part that names it.
export const knownStore = (
  catalog: Catalog,
  words: string,
  whole = false,
): Found | null => {
  const overrides = buildIndex(catalog.merchants.overrides)
  const seeds = buildIndex(catalog.merchants.seed)
  if (!whole) return lookup(overrides, words) ?? lookup(seeds, words)
  const merchant = overrides.get(words) ?? seeds.get(words)
  return merchant ? { key: words, merchant } : null
}

// Whether the other words typed leave it only likely to be that store, or
// what's bought there, whatever else makes the answer unsure.
export function likelyName(
  catalog: Catalog,
  merchant: MerchantResolution,
): boolean {
  const { input, merchantId, source, confidence, ambiguity, like } = merchant
  // Only the words make a store that codes one way, or a kind of purchase no
  // store stands for, less than sure.
  if (
    (merchantId !== null || (source === 'category' && !like)) &&
    confidence === 'medium' &&
    ambiguity === null
  )
    return true
  const query = normalizeMerchantName(input)
  const found = knownStore(catalog, query)
  return found?.merchant.id === merchantId && !fitsStore(catalog, found, query)
}

// What someone typed: a store earnrate knows, else a category word
// ("restaurants", "gas"), else unrecognized, with where it's paid when the
// text ends in one ("in paris", "abroad"), and the words that change what's
// bought, where or whether it's online. A map's name for a place
// (`placeKind`) has none.
export function resolvePlace(
  catalog: Catalog,
  text: string,
  channel: Channel | null,
  placeKind: string | null = null,
): MerchantResolution {
  const found = placeNamed(catalog, text, channel, placeKind)
  if (placeKind !== null) return found
  const named = (t: string) => placeNamed(catalog, t, channel, null)
  const said = withSaid(catalog, text, found, named)
  const placed = withSaidOnline(catalog, text, said, (t) =>
    resolvePlace(catalog, t, channel ?? 'online'),
  )
  return withAddressCountry(
    catalog,
    text,
    withSaidPickup(catalog, text, placed, channel, (t) =>
      withSaid(catalog, t, named(t), named),
    ),
  )
}

// "amazon.co.uk" is paid in the U.K., unless the words after it name a place
// in the U.S. or the address is on file for a store: that store's answer is
// for people in the U.S.
export function withAddressCountry(
  catalog: Catalog,
  text: string,
  found: MerchantResolution,
): MerchantResolution {
  const at = foreignAddress(text)
  if (
    !at ||
    namesUsState(PLACE_AT_END.exec(text.trim())?.[2] ?? '') ||
    resolveMerchant(catalog, at.address, null).merchantId !== null
  )
    return found
  return {
    ...found,
    place: { words: at.address, abroad: true, country: at.country },
  }
}

// A country the person gave wins over the one an address ends in.
export function atCountryGiven(
  merchant: MerchantResolution,
  given: string | null | undefined,
): MerchantResolution {
  if (given == null || merchant.place?.country === undefined) return merchant
  const { place: _, ...rest } = merchant
  return rest
}

function placeNamed(
  catalog: Catalog,
  text: string,
  channel: Channel | null,
  placeKind: string | null,
): MerchantResolution {
  const asGiven = resolveWords(catalog, text, channel, placeKind)
  const how = CHANNEL_AT_END.exec(text.trim())
  if (how) {
    const name = normalizeMerchantName(text)
    if (
      buildIndex(catalog.merchants.overrides).has(name) ||
      buildIndex(catalog.merchants.seed).has(name)
    )
      return asGiven
    const [, head = '', words = ''] = how
    const found = placeNamed(
      catalog,
      head,
      channel ?? (/app/i.test(words) ? 'online' : 'in_store'),
      placeKind,
    )
    // A store whose own name ends in such words stays itself.
    if (
      found.source === 'none' ||
      (asGiven.source !== 'none' && asGiven.merchantId !== found.merchantId)
    )
      return asGiven
    return { ...found, channelWords: words }
  }
  const abroad = ABROAD_AT_END.exec(text.trim())
  const [, head = '', words = ''] =
    abroad ?? PLACE_AT_END.exec(text.trim()) ?? []
  if (head === '') return asGiven
  const found = resolveWords(catalog, head, channel, placeKind)
  // "at" follows a store's name only: "Car Rental at Van Buren" is a
  // business's name, and "gas at costco" names a store, not a place.
  const at = /^at\s+(.*)$/i.exec(words)?.[1]
  if (
    at !== undefined &&
    (found.source === 'category' ||
      resolveWords(catalog, at, channel, placeKind).source !== 'none')
  )
    return asGiven
  // A store whose own name has "in" or "at" in it (Jack in the Box). A
  // booking through a travel site before the place is that booking, not the
  // brand the whole text starts with.
  if (
    found.source === 'none' ||
    (asGiven.source !== 'none' &&
      (asGiven.merchantId !== found.merchantId ||
        asGiven.category !== found.category) &&
      (found.bookedThrough === undefined ||
        asGiven.bookedThrough !== undefined))
  )
    return asGiven
  const qualified = CHANNEL_AT_END.test(head)
    ? placeNamed(catalog, head, channel, placeKind)
    : null
  const resolved =
    qualified?.channelWords &&
    !qualified.place &&
    qualified.merchantId === found.merchantId
      ? qualified
      : found
  return { ...resolved, place: { words, abroad: abroad !== null } }
}

// Names are tried as given first, so a store like The Home Depot keeps its
// "The".
function resolveWords(
  catalog: Catalog,
  text: string,
  channel: Channel | null,
  placeKind: string | null,
): MerchantResolution {
  const attempt = (t: string) => {
    const known = resolveMerchant(catalog, t, channel, placeKind)
    if (known.source !== 'none') return known
    const category = findCategory(catalog, t)
    return category === null
      ? known
      : { ...categoryResolution(catalog, category, channel), input: t.trim() }
  }
  const asGiven = attempt(text)
  if (asGiven.source !== 'none') return asGiven
  const bare = withoutLeadingWord(catalog, text, LEADING_WORD)
    .replace(NEARBY, '')
    .replace(LEADING, '')
  if (bare === '' || bare === text.trim()) return asGiven
  // "The National" is a restaurant, not National Car Rental: a name that
  // counts only when typed whole doesn't count once a word was dropped.
  if (Object.hasOwn(WHOLE_NAMES, normalizeMerchantName(bare))) return asGiven
  const found = attempt(bare)
  if (found.source === 'none') return asGiven
  // "Local" before a tax says whose tax it is, not where.
  return found.source === 'category' && /\blocal\b.*\btax(?:es)?\b/i.test(text)
    ? { ...found, input: `local ${bare}` }
    : found
}

const AMOUNT_WORDS = /^\$\s?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?\s+/i
const TRAILING_AMOUNT = /\s+\$?(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?$/
const LEADING_WORD = /^(at|on|for)\s+/i
const WORD_AFTER_AMOUNT = /^(at|on|for|in)\s+/i
const LAST_WORD_A_NUMBER = /\s(\d+)$/

// A store whose own name or alias ends in a whole number, typed whole:
// "Phillips 66", "Motel 6", or a tax form's: "form 1040". A dollar sign or
// cents always make it an amount.
export function namedWithNumber(catalog: Catalog, text: string): boolean {
  const typed = text.trim()
  const number = LAST_WORD_A_NUMBER.exec(typed)?.[1]
  if (number === undefined) return false
  const key = normalizeMerchantName(typed)
  if (!key.endsWith(` ${number}`)) return false
  return (
    /^(?:pay|(?:irs )?form) 1040$/.test(key) ||
    buildIndex(catalog.merchants.overrides).has(key) ||
    buildIndex(catalog.merchants.seed).has(key)
  )
}

// "at Costco" is Costco, but On The Border, OnCue's "on cue" and AT&T's "at
// and t" start with the same words: a store's own name keeps its first word,
// typed whole, or at the start of more words that name no store without it.
function withoutLeadingWord(
  catalog: Catalog,
  text: string,
  word: RegExp,
): string {
  const typed = text.trim()
  const lead = word.exec(typed)
  if (!lead) return typed
  const dropped = typed.slice(lead[0].length).trim()
  const query = normalizeMerchantName(typed)
  const first = normalizeMerchantName(lead[1] ?? '')
  const named = [
    buildIndex(catalog.merchants.overrides),
    buildIndex(catalog.merchants.seed),
  ]
    .map((index) => lookup(index, query))
    .filter((found) => found !== null && found.key.length > first.length)
  if (named.some((found) => found?.key === query)) return typed
  return named.length > 0 &&
    resolveMerchant(catalog, dropped, null).source === 'none'
    ? typed
    : dropped
}

// What someone types in one box: "$50 at Starbucks", "starbucks $50", "at
// Costco". A trailing bare number counts only after other words, so a store
// named "76" still works, and never when it ends a store's own name.
export function splitPurchaseText(
  catalog: Catalog,
  text: string,
): {
  merchant: string
  amount: number | null
} {
  let rest = text.trim()
  let amount: number | null = null
  let word = LEADING_WORD
  const lead = AMOUNT_WORDS.exec(rest)
  const named = withoutLeadingWord(catalog, rest, LEADING_WORD)
  if (lead) {
    amount = Number(`${(lead[1] ?? '').replace(/,/g, '')}${lead[2] ?? ''}`)
    rest = rest.slice(lead[0].length)
    word = WORD_AFTER_AMOUNT
  } else if (namedWithNumber(catalog, named)) {
    return { merchant: named, amount: null }
  } else {
    const trail = TRAILING_AMOUNT.exec(rest)
    if (trail && trail.index > 0) {
      amount = Number(`${(trail[1] ?? '').replace(/,/g, '')}${trail[2] ?? ''}`)
      rest = rest.slice(0, trail.index)
    }
  }
  rest = withoutLeadingWord(catalog, rest, word)
  return rest === ''
    ? { merchant: text.trim(), amount: null }
    : { merchant: rest, amount: amount !== null && amount > 0 ? amount : null }
}
