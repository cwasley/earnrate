// Port by port: for a cruise's stops in order, what each one pays in and
// the card to bring there, from the trip page's own pick (`placeCard`),
// plus port search by name. Pure and Node-free, like the rest of the
// engine the site and the app bundle.
import type { Catalog } from '../schema/catalog.ts'
import type { Port } from '../schema/ports.ts'
import type { Wallet } from '../schema/wallet.ts'
import { countryOf, flagOf, placeWords, US_TERRITORIES } from './countries.ts'
import { capitalize, shortCardName, TERRITORY_FEES } from './text.ts'
import { foreignFeeIn } from './territories.ts'
import { placeCard, type TripCard, type TripRequest } from './trip.ts'

export const PORT_TEXT = {
  sameAsDollar: 'same as US$1',
  perDollar: (units: number) => `${String(units)} to US$1`,
  payIn: (plural: string) => `pay in ${plural}`,
  dollarsToo: 'U.S. dollars taken too',
  chooseLocal: (plural: string) =>
    `If a card machine offers U.S. dollars, choose ${plural}.`,
  territoryFees: TERRITORY_FEES,
  cruiseAccount: 'Purchases here go on your cruise account.',
  maybeCruiseAccount: 'Purchases here may go on your cruise account.',
  onAccount: (port: string) =>
    `At ${port}, purchases go on your cruise account, not straight on a card.`,
} as const

export type PortStopRequest = { port: string; date?: string | null }

export type PortByPortRequest = {
  // Null or no cards: answered from every card earnrate knows.
  wallet: Wallet | null
  stops: PortStopRequest[]
  today: string
  nameOf?: TripRequest['nameOf']
}

export type PortCurrency = { code: string; name: string; plural: string }

export type PortStop = {
  portId: string
  name: string // "Cozumel"
  country: string // "MX"
  place: string // "Mexico", "the Bahamas"
  flag: string
  date: string | null
  currency: PortCurrency | null
  dollarIsLocal: boolean
  // A source on file says U.S. dollars are widely taken there.
  dollarsTaken: boolean
  // Local units to the dollar, where the rate is fixed.
  perDollar: number | null
  // "Mexican peso · pay in pesos", "Bahamian dollar · same as US$1"
  line: string
  card: TripCard | null
  // A source on file says purchases there go on the cruise account, so
  // there's no card pick or currency tip.
  cruiseAccount: boolean
  // The port's own exception from data/ports.yaml (CocoCay's market), or at
  // a cruise line's island where none says how purchases are paid, that
  // they may go on the cruise account (the card pick is less sure).
  note: string | null
  noCard: string | null // in place of a card: NONE_SPENDABLE, NONE_USABLE
  tip: string | null // at most one
}

export type PortByPort = {
  scope: 'wallet' | 'every card'
  stops: PortStop[]
  // One card is the pick at every stop.
  everyPort: TripCard | null
  // Saved cards that charge a foreign fee, when a stop is abroad.
  keepForHome: { cardId: string; name: string; foreignFee: number | null }[]
  // Every card charges a foreign fee, said once for the stops (port ids)
  // where it reads the same.
  allCharge: { text: string; stops: string[] }[]
  // Beyond each stop's card's own (`card.assumptions`).
  assumptions: string[]
}

export function portById(catalog: Catalog, id: string): Port | null {
  return catalog.ports?.find((p) => p.id === id) ?? null
}

// "Mexico", "the Bahamas", "Puerto Rico": the place a port is in.
export function portPlace(country: string): string {
  if (country === 'US') return 'the U.S.'
  const territory = US_TERRITORIES[country]
  if (territory !== undefined) return territory
  const known = countryOf(country)
  return known === null ? country : placeWords(known)
}

export function portCurrency(
  catalog: Catalog,
  country: string,
): PortCurrency | null {
  const code = catalog.countryCurrencies?.currencies[country]
  if (code === undefined) return null
  const name = catalog.countryCurrencies?.names[code]
  return name === undefined ? null : { code, ...name }
}

function currencyLine(
  currency: PortCurrency | null,
  perDollar: number | null,
  dollarsTaken: boolean,
): string {
  if (currency === null) return ''
  if (currency.code === 'USD') return currency.name
  const after =
    perDollar === 1
      ? PORT_TEXT.sameAsDollar
      : perDollar !== null
        ? PORT_TEXT.perDollar(perDollar)
        : dollarsTaken
          ? PORT_TEXT.dollarsToo
          : null
  if (after !== null) return capitalize(`${currency.name} · ${after}`)
  // "Pay in euros", not "euro · pay in euros".
  return currency.plural.startsWith(currency.name)
    ? capitalize(PORT_TEXT.payIn(currency.plural))
    : capitalize(`${currency.name} · ${PORT_TEXT.payIn(currency.plural)}`)
}

export function portByPort(
  catalog: Catalog,
  request: PortByPortRequest,
): PortByPort {
  const wallet =
    request.wallet !== null && request.wallet.cards.length > 0
      ? request.wallet
      : null
  const money = catalog.countryCurrencies
  const picks = new Map<string, ReturnType<typeof placeCard>>()
  const pick = (country: string, date: string) => {
    const key = `${country} ${date}`
    const known = picks.get(key)
    if (known) return known
    const made = placeCard(catalog, {
      wallet,
      country,
      date,
      today: request.today,
      nameOf: request.nameOf ?? null,
    })
    picks.set(key, made)
    return made
  }

  const allCharge: PortByPort['allCharge'] = []
  const stops = request.stops.map((stop): PortStop => {
    const port = portById(catalog, stop.port)
    if (port === null) throw new Error(`unknown port '${stop.port}'`)
    const { country } = port
    const date = stop.date ?? null
    const currency = portCurrency(catalog, country)
    const dollarIsLocal = currency?.code === 'USD'
    const dollarsTaken = money?.dollars_taken.includes(country) ?? false
    const perDollar =
      currency === null ? null : (money?.pegs[currency.code] ?? null)
    const cruiseAccount = port.paid_on === 'cruise-account'
    const maybe = port.paid_on === 'maybe-cruise-account'
    const made = cruiseAccount
      ? { card: null, allCharge: null, noCard: PORT_TEXT.cruiseAccount }
      : pick(country, date ?? request.today)
    const card =
      maybe && made.card?.confidence === 'high'
        ? { ...made.card, confidence: 'medium' as const }
        : made.card
    if (country !== 'US' && made.allCharge !== null) {
      const text = made.allCharge
      const same = allCharge.find((a) => a.text === text)
      if (!same) allCharge.push({ text, stops: [port.id] })
      else if (!same.stops.includes(port.id)) same.stops.push(port.id)
    }
    return {
      portId: port.id,
      name: port.name,
      country,
      place: portPlace(country),
      flag: flagOf(country),
      date,
      currency,
      dollarIsLocal,
      dollarsTaken,
      perDollar,
      line: currencyLine(currency, perDollar, dollarsTaken),
      card,
      cruiseAccount,
      note: port.note?.text ?? (maybe ? PORT_TEXT.maybeCruiseAccount : null),
      noCard: made.noCard,
      tip:
        currency !== null && !dollarIsLocal && !cruiseAccount
          ? PORT_TEXT.chooseLocal(currency.plural)
          : null,
    }
  })

  const carded = stops.filter((s) => !s.cruiseAccount)
  const [first] = carded
  const everyPort =
    first?.card != null &&
    carded.every((s) => s.card?.cardId === first.card?.cardId)
      ? first.card
      : null

  const abroad = carded.some((s) => s.country !== 'US')
  const keepForHome =
    wallet === null || !abroad
      ? []
      : wallet.cards.flatMap((held) => {
          const card = catalog.cards.find((c) => c.id === held.id)
          if (
            !card ||
            carded.every(
              (s) =>
                s.country === 'US' ||
                foreignFeeIn(catalog, card, s.country) === 0,
            )
          )
            return []
          if (stops.some((s) => s.card?.cardId === card.id)) return []
          const name =
            request.nameOf?.(card.id) ??
            held.checkout_label ??
            shortCardName(card.name)
          return [
            {
              cardId: card.id,
              name,
              foreignFee: card.foreign_transaction_fee,
            },
          ]
        })

  const territory = stops.some((s) => US_TERRITORIES[s.country] !== undefined)
  const assumptions = territory ? [PORT_TEXT.territoryFees] : []

  return {
    scope: wallet === null ? 'every card' : 'wallet',
    stops,
    everyPort,
    keepForHome,
    allCharge,
    assumptions,
  }
}

// Search words: no accents, case or punctuation, "saint" as "st".
export function portWords(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\bsaint\b/g, 'st')
}

// Ports whose name or search words match, best first: the whole name, then
// one starting with the query, then a word in it starting with it, then a
// port in a country of that name.
export function searchPorts(
  catalog: Catalog,
  query: string,
  limit = 8,
): Port[] {
  const q = portWords(query)
  if (q === '') return []
  const rank = (port: Port): number => {
    const names = [port.name, ...port.aliases].map(portWords)
    if (names.includes(q)) return 0
    if (names.some((n) => n.startsWith(q))) return 1
    if (names.some((n) => n.split(' ').some((w) => w.startsWith(q)))) return 2
    const place = portWords(portPlace(port.country).replace(/^the /, ''))
    if (place === q || place.startsWith(q)) return 3
    return -1
  }
  return (catalog.ports ?? [])
    .map((port) => ({ port, rank: rank(port) }))
    .filter((r) => r.rank >= 0)
    .sort(
      (a, b) => a.rank - b.rank || a.port.name.localeCompare(b.port.name, 'en'),
    )
    .slice(0, limit)
    .map((r) => r.port)
}

// The port a person named: its id, or a name or search word that's only
// one port's.
export function findPort(catalog: Catalog, text: string): Port | null {
  const byId = portById(catalog, text.trim().toLowerCase())
  if (byId) return byId
  const q = portWords(text)
  const exact = (catalog.ports ?? []).filter((p) =>
    [p.name, ...p.aliases].map(portWords).includes(q),
  )
  return exact.length === 1 ? (exact[0] ?? null) : null
}
