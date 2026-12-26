// Cruise mode on the trip page: for a wallet (or every card, with none
// saved), a cruise line, the country it sails from and the countries it
// stops in, the card to book the cruise with, the card to put on the
// onboard account, the cards to use in port, excursions, and the trip
// page's own bookings, coverage and credits for getting to the ship.
// Pure and Node-free, like the rest of the engine the site and the app
// bundle.
import {
  categoryResolution,
  resolveMerchant,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { EPSILON } from './compare.ts'
import {
  onboardAccount,
  onboardBill,
  type CruiseSource,
  type OnboardAccount,
  type OnboardBill,
} from './cruise-lines.ts'
import { isUsTerritory } from './countries.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from './explore.ts'
import { PORT_TEXT, portCurrency, type PortCurrency } from './ports.ts'
import { ABROAD, recommend } from './recommend.ts'
import { capitalize, TERRITORY_FEES } from './text.ts'
import type { MerchantResolution } from './types.ts'
import {
  abroadPicks,
  everyRanking,
  heldRanking,
  namer,
  tripCard,
  tripDay,
  tripPlan,
  type AbroadPicks,
  type Ranking,
  type TripBooking,
  type TripCard,
  type TripPlan,
  type TripReminder,
  type TripRequest,
} from './trip.ts'

export const CRUISE_TEXT = {
  onboardAbroad:
    "Onboard charges are ranked as abroad: cruise lines don't say where they run cards, so a foreign fee could apply even to a bill in dollars.",
  chooseLocal:
    'If a card machine offers U.S. dollars, choose the local currency.',
  chooseLocalShort:
    'If a card machine offers dollars, choose the local currency.',
  tomorrow: (line: string) => `${line} tomorrow`,
  cruiseTomorrow: 'Your cruise tomorrow',
  onboardAndPort: (card: string, where: string | null = null) =>
    `Put ${card} on the onboard account and use it ${where === null ? '' : `${where} and `}in port.`,
  onboard: (card: string) => `Put ${card} on the onboard account.`,
  inPort: (card: string, where: string | null = null) =>
    `Use ${card} ${where === null ? '' : `${where} and `}in port.`,
  placeTomorrow: (place: string) => `${capitalize(place)} tomorrow`,
  tripTomorrow: 'Your trip tomorrow',
  backupIs: (card: string) => `${card} is your backup.`,
} as const

const CRUISE = 'travel.cruise'
const ONBOARD = 'cruise_onboard'
const EXCURSION = 'cruise_excursion'

export type CruiseRequest = {
  // Null or no cards: answered from every card earnrate knows.
  wallet: Wallet | null
  // The cruise line's merchant id; null for a line earnrate doesn't list.
  line: string | null
  // Two-letter codes: where it sails from, and where it stops, in order.
  from: string
  ports: string[]
  dates?: { from: string; to: string } | null
  // The first place abroad as the caller names it, for the trip page's
  // bookings and coverage there.
  place?: TripRequest['place']
  // Nights on land where it sails from, before and after the cruise, within
  // the trip's dates; none when it sails from the U.S.
  stay?: { before: number; after: number } | null
  today: string
  nameOf?: TripRequest['nameOf']
}

// Places with the same picks share one group: one list for the Bahamas and
// Mexico, its own for U.S. ports.
export type CruisePortGroup = {
  countries: string[]
  home: boolean
  picks: AbroadPicks
  // U.S. ports: the card for each kind of purchase there.
  usual: TripPlan['whileThere']
  // The local currencies other than the dollar, once each.
  currencies: PortCurrency[]
  localCurrency: string | null
}

export type CruiseStay = {
  country: string
  place: string // "Italy", "the Bahamas"
  before: number
  after: number
}

export type CruiseAccount = {
  bill: OnboardBill | null
  charged: NonNullable<OnboardAccount['charged']> | null
  chargedSources: CruiseSource[]
  hold: NonNullable<OnboardAccount['hold']> | null
  holdSources: CruiseSource[]
}

export type CruisePlan = {
  scope: 'wallet' | 'every card'
  line: { id: string; name: string } | null
  // Where it sails from when that's abroad, then the ports, each once.
  places: string[]
  // Stops in the U.S. and abroad: abroad mode goes by where the phone is.
  mixed: boolean
  abroad: boolean
  dates: TripPlan['dates']
  // Nights on land where it sails from: the trip's first place abroad.
  stay: CruiseStay | null
  // Booked through a travel site, when that earns more than booking direct.
  site: TripBooking | null
  direct: TripCard | null
  onboard: TripCard | null
  // What the line's own pages say about its onboard account, for this
  // trip: only facts on file, each with its source.
  account: CruiseAccount | null
  inPort: CruisePortGroup[]
  excursions: { line: TripCard | null; port: TripCard | null }
  // The trip page's plan for the first place abroad (or the U.S.): its
  // flights and hotels, coverage and credits.
  plan: TripPlan
  assumptions: string[]
}

// The cruise lines earnrate lists, by name: merchants booked as a cruise,
// not a travel site's booking.
export function cruiseLines(catalog: Catalog): { id: string; name: string }[] {
  const byId = new Map(
    [...catalog.merchants.seed, ...catalog.merchants.overrides].map((m) => [
      m.id,
      m,
    ]),
  )
  return [...byId.values()]
    .filter((m) => m.category === CRUISE && m.kind === undefined)
    .map((m) => ({ id: m.id, name: m.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
}

export function cruisePlaces(from: string, ports: string[]): string[] {
  const all = [...(from.toUpperCase() === 'US' ? [] : [from]), ...ports].map(
    (c) => c.toUpperCase(),
  )
  return [...new Set(all)]
}

export const cruiseMixed = (places: string[]): boolean =>
  places.includes('US') && places.some((c) => c !== 'US')

const NO_FEE = { ...ALL_PERSONAL_CARDS, noAnnualFee: true, noForeignFee: true }

export function cruisePlan(
  catalog: Catalog,
  request: CruiseRequest,
): CruisePlan {
  const { today } = request
  const wallet =
    request.wallet !== null && request.wallet.cards.length > 0
      ? request.wallet
      : null
  const name = namer(catalog, wallet, request.nameOf)
  const dates = request.dates ?? null
  const date = tripDay(dates, today)
  const places = cruisePlaces(request.from, request.ports)
  if (request.ports.length === 0) throw new Error('a cruise needs a port')
  const away = places.find((c) => c !== 'US') ?? null
  const plan = tripPlan(catalog, {
    wallet,
    country: away ?? 'US',
    dates,
    place: away === null ? null : (request.place ?? null),
    today,
    nameOf: request.nameOf ?? null,
  })

  const rank = (
    place: string | MerchantResolution,
    country: string,
    noForeignFee = true,
  ): Ranking =>
    wallet === null
      ? everyRanking(catalog, place, country, date, {
          ...NO_FEE,
          noForeignFee,
        })
      : heldRanking(catalog, wallet, place, country, date, today)
  const top = (ranking: Ranking): TripCard | null => {
    const [first] = ranking.ranked
    return first ? tripCard(catalog, name, first, ranking, date) : null
  }

  const merchant = request.line
    ? resolveMerchantById(catalog, request.line, null)
    : null
  const line =
    merchant !== null && request.line !== null
      ? { id: request.line, name: merchant.resolvedName }
      : null
  const resolution = merchant ?? categoryResolution(catalog, CRUISE, null)
  const directRanking: Ranking =
    wallet === null
      ? (() => {
          const e = exploreCards(
            catalog,
            {
              merchant: null,
              category: CRUISE,
              amount: null,
              channel: null,
              date: today,
              country: 'US',
            },
            {
              filters: { ...ALL_PERSONAL_CARDS, noAnnualFee: true },
              memberships: [],
              valuations: {},
            },
            resolution,
          )
          return {
            ranked: e.ranked,
            assumptions: e.assumptions,
            confidence: e.merchant.confidence,
            noneSpendable: null,
            country: 'US',
          }
        })()
      : (() => {
          const rec = recommend(
            catalog,
            wallet,
            {
              merchant: resolution.input,
              amount: null,
              channel: null,
              date: today,
              country: 'US',
            },
            resolution,
            { credits: false, today, travelSites: false, zeroPick: true },
          )
          return {
            ranked: rec.ranked,
            assumptions: rec.assumptions,
            confidence: rec.decision?.confidence ?? resolution.confidence,
            noneSpendable: rec.decision ? null : (rec.noneSpendable ?? null),
            wallet,
            country: 'US',
          }
        })()
  const [directTop] = directRanking.ranked
  const direct =
    directTop && directRanking.noneSpendable === null
      ? tripCard(catalog, name, directTop, directRanking, today)
      : null
  const booked = plan.book.find((b) => b.category === CRUISE) ?? null
  const site =
    booked?.pick?.through != null &&
    booked.pick.effectiveReturnPct >
      (direct?.effectiveReturnPct ?? -Infinity) + EPSILON
      ? booked
      : null

  const onboardMerchant = line
    ? resolveMerchant(catalog, `${line.name} onboard`, null)
    : null
  const onboard = top(
    rank(
      onboardMerchant?.category === ONBOARD ? onboardMerchant : ONBOARD,
      ABROAD,
    ),
  )

  const groups: (CruisePortGroup & { key: string })[] = []
  let home: TripPlan | null = null
  for (const code of places) {
    if (code === 'US') {
      home ??= tripPlan(catalog, {
        wallet,
        country: 'US',
        dates,
        today,
        nameOf: request.nameOf ?? null,
      })
      groups.push({
        key: 'US',
        countries: ['US'],
        home: true,
        picks: abroadPicksOf(null),
        usual: home.whileThere,
        currencies: [],
        localCurrency: null,
      })
      continue
    }
    const picks =
      code === away
        ? abroadPicksOf(plan)
        : abroadPicks(catalog, wallet, name, code, date, today)
    const key = portGroupKey(picks)
    const currency = portCurrency(catalog, code)
    const same = groups.find((g) => g.key === key)
    if (same) {
      same.countries.push(code)
      if (
        currency !== null &&
        currency.code !== 'USD' &&
        !same.currencies.some((c) => c.code === currency.code)
      )
        same.currencies.push(currency)
    } else
      groups.push({
        key,
        countries: [code],
        home: false,
        picks,
        usual: [],
        currencies:
          currency !== null && currency.code !== 'USD' ? [currency] : [],
        localCurrency: null,
      })
  }
  const inPort = groups.map(({ key: _, ...g }) => {
    const [only] = g.currencies
    return {
      ...g,
      localCurrency:
        g.currencies.length === 0
          ? null
          : g.currencies.length === 1 && only
            ? PORT_TEXT.chooseLocal(only.plural)
            : CRUISE_TEXT.chooseLocal,
    }
  })

  // A mixed cruise's excursions may be paid abroad, so it keeps the no-fee filter.
  const excursionPort = top(rank(EXCURSION, away ?? 'US', away !== null))
  const assumptions = [
    CRUISE_TEXT.onboardAbroad,
    ...plan.assumptions,
    ...(places.some(isUsTerritory) ? [TERRITORY_FEES] : []),
  ]

  return {
    scope: wallet === null ? 'every card' : 'wallet',
    line,
    places,
    mixed: cruiseMixed(places),
    abroad: away !== null,
    dates: plan.dates,
    stay: cruiseStay(request, plan),
    site,
    direct,
    onboard,
    account: line === null ? null : cruiseAccount(catalog, line.id, request),
    inPort,
    excursions: { line: onboard, port: excursionPort },
    plan,
    assumptions,
  }
}

// Ports group only when every line they'd show is the same: each packed
// card's kinds and rates too, since a group shows its first port's.
export const portGroupKey = (picks: AbroadPicks): string =>
  JSON.stringify([
    picks.best?.cardId,
    picks.best?.rate,
    picks.second?.cardId,
    picks.second?.rate,
    picks.alsoPack.map((r) => [
      r.card.cardId,
      r.kinds.map((k) => [k.category, k.text]),
      r.backup,
    ]),
    picks.allCharge,
    picks.noBackup,
  ])

function cruiseAccount(
  catalog: Catalog,
  line: string,
  request: CruiseRequest,
): CruiseAccount | null {
  const account = onboardAccount(catalog, line)
  if (account === null) return null
  const bill = onboardBill(catalog, line, request.from, request.ports)
  if (
    bill === null &&
    account.charged === null &&
    account.holdSources.length === 0
  )
    return null
  return {
    bill,
    charged: account.charged,
    chargedSources: account.chargedSources,
    hold: account.hold,
    holdSources: account.holdSources,
  }
}

function cruiseStay(request: CruiseRequest, plan: TripPlan): CruiseStay | null {
  const nights = (n = 0) => (Number.isInteger(n) && n > 0 ? n : 0)
  const before = nights(request.stay?.before)
  const after = nights(request.stay?.after)
  const from = request.from.toUpperCase()
  if (from === 'US' || before + after <= 0 || plan.country !== from) return null
  return {
    country: from,
    place: plan.where.replace(/^in /, ''),
    before,
    after,
  }
}

function abroadPicksOf(plan: TripPlan | null): AbroadPicks {
  return {
    best: plan?.best ?? null,
    second: plan?.second ?? null,
    bestLine: plan?.bestLine ?? null,
    allCharge: plan?.allCharge ?? null,
    noFeeCards: plan?.noFeeCards ?? [],
    alsoPack: plan?.alsoPack ?? [],
    backup: plan?.backup ?? null,
    noBackup: plan?.noBackup ?? null,
  }
}

// The morning before the cruise: the card for the onboard account and for
// port, the backup, and the local-currency line when a port has one.
export function cruiseReminder(
  plan: CruisePlan,
  title: string | null = null,
): TripReminder | null {
  // Flying out to stay first, the trip starts somewhere, not on the ship.
  const stay = plan.stay
  const heading =
    title ??
    (stay !== null && stay.before > 0
      ? CRUISE_TEXT.placeTomorrow(stay.place)
      : plan.line
        ? CRUISE_TEXT.tomorrow(plan.line.name)
        : CRUISE_TEXT.cruiseTomorrow)
  const port = plan.inPort.find((g) => !g.home)
  const best = port?.picks.best ?? null
  // The stay's country is in the first group of ports abroad.
  const where =
    stay !== null && port?.countries.includes(stay.country)
      ? `in ${stay.place}`
      : null
  const parts: string[] = []
  if (plan.onboard && best && best.cardId === plan.onboard.cardId)
    parts.push(CRUISE_TEXT.onboardAndPort(plan.onboard.name, where))
  else {
    if (plan.onboard) parts.push(CRUISE_TEXT.onboard(plan.onboard.name))
    if (best) parts.push(CRUISE_TEXT.inPort(best.name, where))
  }
  const backup = port?.picks.backup ?? null
  if (backup) parts.push(CRUISE_TEXT.backupIs(backup.name))
  if (plan.inPort.some((g) => g.localCurrency !== null))
    parts.push(CRUISE_TEXT.chooseLocalShort)
  if (parts.length === 0) return null
  const body = parts.join(' ')
  return {
    title: heading,
    body,
    line: `${heading}: ${body.charAt(0).toLowerCase()}${body.slice(1)}`,
  }
}
