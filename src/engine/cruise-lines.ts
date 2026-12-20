import type { Catalog } from '../schema/catalog.ts'
import type { CruiseLine } from '../schema/cruise-lines.ts'

export type OnboardBilling =
  // One currency on every sailing.
  | { kind: 'one'; currency: string }
  // By itinerary, in the line's own words; `where: null` is the currency
  // on any other sailing.
  | {
      kind: 'by-itinerary'
      currencies: { currency: string; where: string[] | null }[]
    }
  // Each ship's own currency, which the line doesn't list.
  | { kind: 'ship' }

export type CruiseSource = { url: string; quote: string }

export type OnboardAccount = {
  line: string
  billing: OnboardBilling | null
  charged: NonNullable<CruiseLine['charged']> | null
  hold: NonNullable<CruiseLine['hold']> | null
  // Where the bill's currency comes from: the line's page and its words.
  billingSources: CruiseSource[]
  // Where `charged` and `hold` come from, when they're on file.
  chargedSources: CruiseSource[]
  holdSources: CruiseSource[]
}

// What data/cruise-lines.yaml has on a cruise line's onboard account, or
// null for a line it doesn't list. A fact the line doesn't state is null.
export function onboardAccount(
  catalog: Catalog,
  line: string,
): OnboardAccount | null {
  const entry = catalog.cruiseLines?.find((l) => l.line === line)
  if (entry === undefined) return null
  return {
    line,
    billing: billingOf(entry),
    charged: entry.charged ?? null,
    hold: entry.hold ?? null,
    billingSources: sourcesOf(
      entry,
      (rule) => rule.startsWith('billed_in.') || rule === 'ship_currency',
    ),
    chargedSources:
      entry.charged === undefined
        ? []
        : sourcesOf(entry, (rule) => rule === 'charged'),
    holdSources:
      entry.hold === undefined
        ? []
        : sourcesOf(entry, (rule) => rule === 'hold'),
  }
}

const sourcesOf = (
  entry: CruiseLine,
  match: (rule: string) => boolean,
): CruiseSource[] =>
  entry.evidence
    .filter((e) => match(e.rule))
    .map(({ url, quote }) => ({ url, quote }))

function billingOf(entry: CruiseLine): OnboardBilling | null {
  if (entry.ship_currency) return { kind: 'ship' }
  const billed = entry.billed_in ?? []
  const only = billed[0]
  if (only === undefined) return null
  if (billed.length === 1 && only.where === undefined)
    return { kind: 'one', currency: only.currency }
  return {
    kind: 'by-itinerary',
    currencies: billed.map((b) => ({
      currency: b.currency,
      where: b.where ?? null,
    })),
  }
}

// The currency a cruise's bill is in, for where it sails from and its
// ports, with the line's words for it; `currency: null` when the line bills
// in each ship's own. Null when the line states none, or bills by itinerary and
// the trip's places don't settle which: never a guess.
export type OnboardBill = {
  currency: string | null
  sources: CruiseSource[]
}

export function onboardBill(
  catalog: Catalog,
  line: string,
  from: string,
  ports: string[],
): OnboardBill | null {
  const entry = catalog.cruiseLines?.find((l) => l.line === line)
  const billing = entry === undefined ? null : billingOf(entry)
  if (entry === undefined || billing === null) return null
  if (billing.kind === 'ship')
    return {
      currency: null,
      sources: sourcesOf(entry, (rule) => rule === 'ship_currency'),
    }
  const currency =
    billing.kind === 'one'
      ? billing.currency
      : itineraryCurrency(billing.currencies, from, ports)
  if (currency === null) return null
  return {
    currency,
    sources: sourcesOf(entry, (rule) => rule === `billed_in.${currency}`),
  }
}

// A line that bills by itinerary: the one currency whose itineraries the
// trip's places clearly fall in, when no other currency's itineraries could
// cover them too; the line's usual currency (no `where`) only when none of
// the itineraries it names could be this one.
export function itineraryCurrency(
  currencies: { currency: string; where: string[] | null }[],
  from: string,
  ports: string[],
): string | null {
  const trip = tripPlaces(from, ports)
  const clear = new Set<string>()
  const maybe = new Set<string>()
  for (const { currency, where } of currencies)
    for (const words of where ?? []) {
      const region = ITINERARIES[words]
      // Words with no entry here could be any trip.
      if (region === undefined) {
        maybe.add(currency)
        continue
      }
      if (clearly(region, trip)) clear.add(currency)
      if (clearly(region, trip) || possibly(region, trip)) maybe.add(currency)
    }
  const [only] = [...clear]
  if (only !== undefined)
    return clear.size === 1 && [...maybe].every((c) => c === only) ? only : null
  if (maybe.size > 0) return null
  const usual = currencies.filter((c) => c.where === null)
  return usual.length === 1 ? (usual[0]?.currency ?? null) : null
}

type TripPlaces = { from: string; all: string[] }

const tripPlaces = (from: string, ports: string[]): TripPlaces => {
  const upper = from.toUpperCase()
  return {
    from: upper,
    all: [...new Set([upper, ...ports.map((p) => p.toUpperCase())])],
  }
}

// An itinerary a line names, as places. A trip is clearly in it when every
// place (where it sails from too) is one of `within` or `gateways`, at least
// one is `within`, and it sails from one of `from` where that's given. A
// trip that stops anywhere in `touch`, or sails from one of `touchFrom`,
// may be in it. `within: null`: no trip is clearly in it.
type Itinerary = {
  within: string[] | null
  gateways?: string[]
  from?: string[]
  touch?: string[]
  touchFrom?: string[]
}

function clearly(r: Itinerary, t: TripPlaces): boolean {
  const within = r.within
  if (within === null) return false
  const allowed = new Set([...within, ...(r.gateways ?? [])])
  return (
    (r.from === undefined || r.from.includes(t.from)) &&
    t.all.every((c) => allowed.has(c)) &&
    t.all.some((c) => within.includes(c))
  )
}

const possibly = (r: Itinerary, t: TripPlaces): boolean =>
  (r.touch ?? []).some((c) => t.all.includes(c)) ||
  (r.touchFrom ?? []).includes(t.from)

// Country codes, U.S. territories as their own (PR, VI).
const MEDITERRANEAN = [
  'ES',
  'FR',
  'IT',
  'MC',
  'MT',
  'GR',
  'HR',
  'SI',
  'ME',
  'AL',
  'TR',
  'CY',
  'IL',
  'EG',
  'TN',
  'MA',
  'GI',
  'LB',
  'DZ',
  'LY',
  'BA',
]
const NORTHERN_EUROPE = [
  'NO',
  'SE',
  'DK',
  'FI',
  'IS',
  'DE',
  'NL',
  'BE',
  'EE',
  'LV',
  'LT',
  'PL',
  'GB',
  'IE',
  'FR',
  'FO',
]
const WESTERN_EUROPE = ['PT', 'ES', 'FR', 'BE', 'NL', 'GB', 'IE']
const CARIBBEAN = [
  'BS',
  'JM',
  'KY',
  'MX',
  'BZ',
  'HN',
  'CU',
  'DO',
  'HT',
  'PR',
  'VI',
  'VG',
  'AI',
  'SX',
  'MF',
  'BL',
  'AG',
  'KN',
  'MS',
  'GP',
  'DM',
  'MQ',
  'LC',
  'VC',
  'BB',
  'GD',
  'TT',
  'AW',
  'CW',
  'BQ',
  'TC',
  'CO',
  'PA',
  'CR',
]
const CENTRAL_AMERICA = ['MX', 'BZ', 'GT', 'HN', 'SV', 'NI', 'CR', 'PA']
const SOUTH_AMERICA = [
  'AR',
  'BR',
  'CL',
  'UY',
  'PE',
  'EC',
  'CO',
  'VE',
  'GY',
  'SR',
  'GF',
  'FK',
  'PY',
  'BO',
]
const ARABIAN = ['AE', 'OM', 'QA', 'BH', 'SA', 'KW']
const RED_SEA = ['EG', 'JO', 'DJ', 'ER', 'SD', ...ARABIAN]
const EAST_ASIA = ['CN', 'HK', 'JP', 'KR', 'TW', 'VN']

// Each `where` in data/cruise-lines.yaml, as the places it covers. Every
// one needs an entry (`tests/cruise-lines.test.ts`); words a trip's
// countries can't settle are `within: null`.
export const ITINERARIES: Record<string, Itinerary> = {
  // MSC Cruises
  Mediterranean: { within: MEDITERRANEAN, touch: MEDITERRANEAN },
  'Northern Europe': { within: NORTHERN_EUROPE, touch: NORTHERN_EUROPE },
  // French Antilles cruises sail from Guadeloupe and Martinique.
  Antilles: { within: CARIBBEAN, from: ['GP', 'MQ'], touch: ['GP', 'MQ'] },
  'Dubai, the Emirates and Oman': { within: ['AE', 'OM'], touch: ARABIAN },
  'MSC Grand Voyages departing from Europe': { within: null },
  Caribbean: { within: CARIBBEAN, gateways: ['US'], touch: CARIBBEAN },
  Bermuda: { within: ['BM'], gateways: ['US'], touch: ['BM'] },
  'Canada & New England': { within: ['CA', 'PM'], gateways: ['US'] },
  'South America': { within: SOUTH_AMERICA, touch: SOUTH_AMERICA },
  'South Africa': { within: ['ZA', 'NA', 'MZ'], from: ['ZA'], touch: ['ZA'] },
  China: { within: EAST_ASIA, from: ['CN', 'HK'] },
  Japan: { within: EAST_ASIA, from: ['JP'] },
  'Republic of Korea': { within: EAST_ASIA, from: ['KR'] },
  'MSC Grand Voyages going to Europe and to Australia': { within: null },
  // Southampton isn't a country: any cruise from the U.K. may be one.
  'cruises departing from Southampton': { within: null, touchFrom: ['GB'] },
  // Explora Journeys
  'Mediterranean & Western Europe': {
    within: [...MEDITERRANEAN, ...WESTERN_EUROPE],
    touch: MEDITERRANEAN,
  },
  'Iceland & Greenland': { within: ['IS', 'GL', 'FO'], touch: ['IS', 'GL'] },
  'Red Sea & Arabian Peninsula': { within: RED_SEA, touch: RED_SEA },
  'Grand Journeys between the Mediterranean and the Red Sea & Arabian Peninsula':
    { within: [...MEDITERRANEAN, ...RED_SEA] },
  'Caribbean & Central America': {
    within: [...CARIBBEAN, ...CENTRAL_AMERICA],
    gateways: ['US'],
    touch: CARIBBEAN,
  },
  Alaska: { within: ['US'], gateways: ['CA'], from: ['US', 'CA'] },
  'South America & Amazon': { within: SOUTH_AMERICA, touch: SOUTH_AMERICA },
  'Central & North America Pacific Coast': {
    within: CENTRAL_AMERICA,
    gateways: ['US', 'CA'],
  },
  'US & Canada East Coast & New England': {
    within: ['CA', 'PM'],
    gateways: ['US'],
  },
  // A crossing may leave from any Western European port, Iberia's included.
  'Transatlantic Grand Journeys': { within: null, touchFrom: WESTERN_EUROPE },
  // Princess Cruises: only "select" Australian sailings, so never clearly
  // one; a trip that stops in Australia or New Zealand may be.
  'select Australian-based itineraries': { within: null, touch: ['AU', 'NZ'] },
}
