// The trip page: for a wallet (or every card, with none saved), a trip in
// the U.S. or abroad and its dates if known, the card to use abroad and
// what else to pack, a backup on another network, the card to book
// flights, hotels and a rental car with, rental car and phone coverage
// where the trip goes, the travel credits to use, and for a U.S. trip the
// card for each kind of purchase there. Pure and Node-free, like the rest
// of the engine the site and the app bundle.
import {
  categoryResolution,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Card, Credit } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { TripCredit } from '../schema/perks.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { EVERYDAY_PURCHASES } from './cheat-sheet.ts'
import { EPSILON, takenFewerPlaces } from './compare.ts'
import { isUsTerritory } from './countries.ts'
import {
  creditCovers,
  creditPaysIn,
  creditStates,
  type CreditState,
} from './credits.ts'
import { categoryMatches } from './evaluate.ts'
import { introCovers, introWindows } from './intro.ts'
import {
  ALL_PERSONAL_CARDS,
  exploreCards,
  type CardFilters,
} from './explore.ts'
import {
  catalogProtections,
  heldProtections,
  placesLeftOut,
  type ProtectionNote,
} from './protections.ts'
import { ABROAD, recommend } from './recommend.ts'
import { shortReason } from './short-reason.ts'
import {
  allChargeAbroadText,
  NONE_USABLE,
  capitalize,
  categoryPhrase,
  categorySingular,
  CREDIT_THIS_PERIOD,
  creditTerms,
  dateRange,
  earnText,
  introRateText,
  listed,
  LOCAL_CURRENCY,
  money,
  NETWORK_SHORT,
  pct,
  rankedFigure,
  returnWords,
  shortCardName,
  shortDate,
} from './text.ts'
import { foreignFeeIn } from './territories.ts'
import { travelSiteOf } from './travel-sites.ts'
import type {
  Confidence,
  MerchantResolution,
  RankedCard,
  TravelSiteBooking,
} from './types.ts'

type Network = Card['network']

export type TripRequest = {
  // Null or no cards: answered from every card earnrate knows.
  wallet: Wallet | null
  // 'US' for a trip in the U.S.; ABROAD, or a two-letter country code.
  country: string
  dates?: { from: string; to: string } | null
  // The place as the caller names it ("Netherlands", the: true); without
  // one, the name comes from the code.
  place?: { name: string; the: boolean } | null
  today: string
  // How the plan's sentences name a card; else the wallet's own label or
  // the card's short name.
  nameOf?: ((cardId: string) => string) | null
}

// A card as the page shows it, with the rule its rate comes from, the
// ranking's assumptions and how sure the answer is.
export type TripCard = {
  cardId: string
  name: string
  network: Network
  annualFee: number | null
  foreignFee: number | null
  effectiveReturnPct: number
  rate: string // "2%", "Costs 1%"
  matchedRule: string | null
  reason: string // "2% cash back on everything"
  // A saved card's intro rate in `rate`: what it earns and when that ends.
  intro?: string
  confidence: Confidence
  assumptions: string[]
}

export type TripPackRow = {
  card: TripCard
  // Where it earns the most of the cards, abroad: "Dining 4%".
  kinds: {
    category: string
    label: string
    effectiveReturnPct: number
    text: string
  }[]
  backup: boolean
  text: string | null // "Backup Visa"
}

export type TripCreditRow = {
  cardId: string
  creditId: string
  name: string // "Hotel credit"
  books: string[]
  amount: number
  left: number | null // this period, when earnrate can tell
  figure: string // "$100"
  until: string | null
  // What the issuer asks beyond the booking: "with a purchase of $500 or
  // more".
  terms: string | null
  detail: string // "Chase Sapphire Preferred, through Chase Travel"
}

export type TripBooking = {
  category: string
  label: string // "Hotels"
  pick:
    | (TripCard & {
        through: TravelSiteBooking | null
        via: string | null // the travel site's short name
        reminder: string | null
      })
    | null
  // The pick's unused credit for this kind of booking, tie or not.
  credit: TripCreditRow | null
  // How the pick was chosen among cards that earn the same: 'credit' when
  // its credit named it over the engine's first card, else the engine's own
  // order; null when no card ties it.
  tie: 'credit' | 'engine' | null
  also: string | null // "Chase Freedom Flex also earns 5% on hotels."
  why: string | null
  // Every saved card earns rewards spendable only at another brand: no
  // pick, and the answer's words in its place.
  noneSpendable: string | null
}

export type TripCoverage = {
  kind: 'car_rental' | 'cell_phone'
  label: string
  where: string | null // "in Japan"; null for a phone
  // The person's card to use, with its coverage on file.
  cardId: string | null
  cardName: string | null
  coverage: 'primary' | 'secondary' | null
  // "up to $60,000"; with no country named, the places left out too.
  terms: string | null
  // Every card: how many have it there.
  count: number | null
  text: string
  note: ProtectionNote | null
}

export type TripPlan = {
  scope: 'wallet' | 'every card'
  abroad: boolean
  localCurrency: string | null
  country: string
  place: string // "Japan", "abroad", "the U.S."
  where: string // "in Japan", "in the Netherlands", "abroad"
  dates: { from: string; to: string; text: string; now: boolean } | null
  title: string
  // Abroad: the person's best card there; every card: the best no-fee card
  // with no annual fee, and the best on another network beside it.
  best: TripCard | null
  second: TripCard | null
  bestLine: string | null
  // Every saved card charges a foreign fee: said once, with every card's
  // no-fee pair.
  allCharge: string | null
  noFeeCards: TripCard[]
  alsoPack: TripPackRow[]
  backup: TripCard | null
  noBackup: string | null
  bookTitle: string
  bookNote: string | null
  book: TripBooking[]
  // Every card: the highest booking rates with an annual fee, past the
  // no-annual-fee picks.
  feeBook: { picks: TripBooking[]; text: string } | null
  coverage: TripCoverage[]
  credits: TripCreditRow[]
  whileThere: { category: string; label: string; card: TripCard }[]
  assumptions: string[]
}

export const TRIP_TEXT = {
  inUS: 'In the U.S.',
  theUS: 'the U.S.',
  abroad: 'abroad',
  abroadTitle: 'Abroad',
  bookTitle: 'Book with',
  noAnnualFee: 'No annual fee',
  bestLine: 'No annual fee, no foreign fee, two networks.',
  booked:
    'Bookings are ranked as paid before the trip, from the U.S., in U.S. dollars.',
  firstDay: (day: string) =>
    `Purchases on the trip are ranked as on ${day}, its first day.`,
  oneCard: 'Your only card: no backup on another network.',
  sameNetwork: (network: string) => `All of your cards are on ${network}.`,
  backup: (network: string) => `Backup ${network}`,
  rental: 'Rental car',
  phone: 'Phone',
  noneOnFile: 'earnrate has none on file',
  primaryCount: (n: number) =>
    `${String(n)} ${n === 1 ? 'card' : 'cards'} with primary coverage`,
  coverCount: (n: number) =>
    `${String(n)} ${n === 1 ? 'card covers' : 'cards cover'} it`,
  creditName: (what: string) => `${capitalize(what)} credit`,
  through: (site: string) => `through ${site}`,
  also: (names: string, one: boolean, rate: string, what: string) =>
    `${names} also ${one ? 'earns' : 'earn'} ${rate} on ${what}.`,
  creditWhy: (card: string, credit: string, back: boolean) =>
    `${card} is named for its ${credit}, which isn't used up.${back ? ' Once it is, the usual order comes back.' : ''}`,
  tomorrow: (place: string) => `${capitalize(place)} tomorrow`,
  tripTomorrow: 'Your trip tomorrow',
  pack: (names: string[]) => `Pack ${listed(names)}.`,
  backupIs: (card: string) => `${card} is your backup.`,
  rentFor: (card: string, coverage: string) =>
    `Rent the car with ${card} for its ${coverage} coverage.`,
  rentWith: (card: string) => `Rent the car with ${card}.`,
  useFor: (card: string, what: string) => `${card} for ${what}.`,
} as const

// The kinds of purchase a trip is made of, from the cheat sheet's: abroad,
// a card is packed for one where it earns the most.
export const TRIP_KINDS = EVERYDAY_PURCHASES.flatMap((item) =>
  'category' in item &&
  item.category !== 'other' &&
  item.category !== 'drugstore'
    ? [{ category: item.category, label: item.label, booked: item.travel }]
    : [],
)

const EVERYDAY = EVERYDAY_PURCHASES.find(
  (item) => 'category' in item && item.category === 'other',
)

// What the page books, in its order.
export const TRIP_BOOKINGS = [
  'travel.flights',
  'travel.hotels',
  'travel.car_rental',
  'travel.cruise',
] as const

const RENTAL = 'travel.car_rental'
const PHONE = 'phone'

export type Ranking = {
  ranked: RankedCard[]
  assumptions: string[]
  confidence: Confidence
  noneSpendable: string | null
  wallet?: Wallet // the saved cards ranked, for their opening dates
  country: string // where it ranks purchases
}

// Country names said with "the": "the United Kingdom", "the Czech Republic".
const TAKES_THE =
  /\b(?:United|Republic|Kingdom|Islands|Emirates|Federation|Netherlands|Philippines|Bahamas|Maldives)\b/

// Null for a code with no name: Intl hands an unknown code back as it is.
function countryName(code: string): string | null {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(code)
    return name === undefined || name === code ? null : name
  } catch {
    return null
  }
}

function cardOf(catalog: Catalog, id: string): Card {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(`unknown card '${id}'`)
  return card
}

export type Namer = (cardId: string) => string

export const namer =
  (
    catalog: Catalog,
    wallet: Wallet | null,
    nameOf: TripRequest['nameOf'],
  ): Namer =>
  (id) =>
    nameOf?.(id) ??
    wallet?.cards.find((c) => c.id === id)?.checkout_label ??
    shortCardName(catalog.cards.find((c) => c.id === id)?.name ?? id)

export function tripCard(
  catalog: Catalog,
  name: Namer,
  r: RankedCard,
  ranking: Ranking,
  date: string,
): TripCard {
  const card = cardOf(catalog, r.cardId)
  const reason = shortReason(catalog, card, r, date)
  const held = ranking.wallet?.cards.find((c) => c.id === r.cardId)
  const [intro] = held
    ? introWindows(card, held, date).filter((w) =>
        introCovers(w.intro, r.matchedRule),
      )
    : []
  return {
    cardId: r.cardId,
    name: name(r.cardId),
    network: card.network,
    annualFee: card.annual_fee ?? null,
    foreignFee: foreignFeeIn(catalog, card, ranking.country),
    effectiveReturnPct: r.effectiveReturnPct,
    rate: rankedFigure(r.effectiveReturnPct, r.brandOnly),
    matchedRule: r.matchedRule,
    reason,
    ...(intro
      ? {
          intro: introRateText(
            earnText(catalog, r.rate, r.currency),
            reason,
            intro.intro.days,
            intro.until,
          ),
        }
      : {}),
    confidence: ranking.confidence,
    assumptions: ranking.assumptions,
  }
}

// The saved cards for one kind of purchase, by rate alone, as the cheat
// sheet ranks them.
export function heldRanking(
  catalog: Catalog,
  wallet: Wallet,
  place: string | MerchantResolution,
  country: string,
  date: string,
  today: string,
  travelSites = false,
  coverCountry = country,
): Ranking {
  const merchant =
    typeof place === 'string' ? categoryResolution(catalog, place, null) : place
  const rec = recommend(
    catalog,
    wallet,
    { merchant: merchant.input, amount: null, channel: null, date, country },
    merchant,
    { credits: false, today, travelSites, coverCountry, zeroPick: true },
  )
  return {
    ranked: rec.ranked,
    assumptions: rec.assumptions,
    confidence: rec.decision?.confidence ?? merchant.confidence,
    noneSpendable: rec.decision ? null : (rec.noneSpendable ?? null),
    wallet,
    country,
  }
}

// Every personal card for one kind of purchase, narrowed by `filters`.
export function everyRanking(
  catalog: Catalog,
  place: string | MerchantResolution,
  country: string,
  date: string,
  filters: CardFilters,
  travelSites = false,
): Ranking {
  const merchant =
    typeof place === 'string' ? categoryResolution(catalog, place, null) : place
  const e = exploreCards(
    catalog,
    {
      merchant: merchant.input,
      category: merchant.category,
      amount: null,
      channel: null,
      date,
      country,
    },
    { filters, memberships: [], valuations: {}, travelSites },
    merchant,
  )
  return {
    ranked: e.ranked,
    assumptions: e.assumptions,
    confidence: e.merchant.confidence,
    noneSpendable: null,
    country,
  }
}

// The first card after `first` on another network, Visa and Mastercard
// before networks fewer places take, in ranking order otherwise.
function otherNetwork<T extends { network: Network }>(
  first: T,
  rest: T[],
): T | null {
  const others = rest.filter((c) => c.network !== first.network)
  const wide = others.filter((c) => !takenFewerPlaces(c.network))
  return wide[0] ?? others[0] ?? null
}

const networkName = (network: string) => NETWORK_SHORT[network] ?? network

// The credits a held card's trip tags name, with their state today, that
// pay in the trip's country: a U.S.-only one is never named abroad.
function taggedCredits(
  catalog: Catalog,
  card: Card,
  held: WalletCard,
  today: string,
  country: string,
): { tag: TripCredit; state: CreditState }[] {
  const tags = (catalog.perks?.trip_credits ?? []).filter(
    (t) =>
      t.card === card.id &&
      !(country !== 'US' && t.us_only === true) &&
      creditPaysIn(catalog, card.id, { id: t.credit }, country),
  )
  if (tags.length === 0) return []
  const states = creditStates(catalog, card, held, today)
  return tags.flatMap((tag) => {
    const state = states.find((s) => s.credit.id === tag.credit)
    return state ? [{ tag, state }] : []
  })
}

// Not skipped, set up where it must be, and not used up this period (a
// cardmember year with no anniversary on file can't be told used).
const unused = (s: CreditState) => !s.skipped && s.enrolled && s.left !== 0

// The travel site a credit pays at, by its short name, from its own match.
function creditSite(catalog: Catalog, credit: Credit): string | null {
  for (const id of credit.match?.merchants ?? []) {
    const site = travelSiteOf(catalog, id)
    if (site) return site.site
  }
  return null
}

function creditRow(
  catalog: Catalog,
  cardName: Namer,
  cardId: string,
  tag: TripCredit,
  state: CreditState,
): TripCreditRow {
  const [kind = 'travel'] = tag.books
  const what =
    kind === 'travel'
      ? categoryPhrase(catalog, kind)
      : (categorySingular(catalog, kind) ?? categoryPhrase(catalog, kind))
  const site = creditSite(catalog, state.credit)
  const name = cardName(cardId)
  const terms =
    creditTerms(
      state.credit.min_amount === undefined
        ? {}
        : { min_amount: state.credit.min_amount },
    ).trim() || null
  // A credit that renews within a trip's weeks says for when its figure is.
  const period = state.credit.period
  const at = site === null ? name : `${name}, ${TRIP_TEXT.through(site)}`
  const where =
    period === 'month' || period === 'quarter'
      ? `${at}, ${CREDIT_THIS_PERIOD[period]}`
      : at
  return {
    cardId,
    creditId: tag.credit,
    name: state.called ?? TRIP_TEXT.creditName(what),
    books: tag.books,
    amount: state.periodAmount,
    left: state.left,
    figure: money(state.left ?? state.periodAmount),
    until: state.until,
    terms,
    detail: terms === null ? where : `${where}, ${terms}`,
  }
}

// A held card's unused credit that pays on this booking as the card would
// make it: through its travel site, or direct for a credit on a category.
// `settles` leaves out a credit with a minimum purchase, which never decides
// a tie, as it never leads an answer (`walletCreditsAt`).
function bookingCredit(
  catalog: Catalog,
  wallet: Wallet,
  r: RankedCard,
  category: string,
  today: string,
  country: string,
  settles = false,
): { tag: TripCredit; state: CreditState } | null {
  const card = cardOf(catalog, r.cardId)
  const held = wallet.cards.find((c) => c.id === r.cardId)
  if (!held) return null
  const at =
    r.through === undefined
      ? null
      : resolveMerchantById(catalog, r.through.merchantId, null)
  const found = taggedCredits(catalog, card, held, today, country).find(
    ({ tag, state }) =>
      unused(state) &&
      !(settles && state.credit.min_amount !== undefined) &&
      (tag.books.includes('travel') ||
        tag.books.some((k) => categoryMatches(k, category))) &&
      (at !== null
        ? creditCovers(catalog, card, state.credit, at, country)
        : (state.credit.match?.categories ?? []).some((c) =>
            categoryMatches(c, category),
          )),
  )
  return found ?? null
}

function bookingPick(
  catalog: Catalog,
  name: Namer,
  r: RankedCard,
  ranking: Ranking,
  today: string,
): NonNullable<TripBooking['pick']> {
  return {
    ...tripCard(catalog, name, r, ranking, today),
    through: r.through ?? null,
    via: r.through?.site ?? null,
    reminder: r.reminder ?? null,
  }
}

// Rewards spendable only at one brand never tie: they earn nothing here.
const tiedWith = (ranked: RankedCard[]) => {
  const [top] = ranked
  return top === undefined || top.brandOnly
    ? []
    : ranked.filter(
        (r) =>
          !r.brandOnly &&
          Math.abs(r.effectiveReturnPct - top.effectiveReturnPct) <= EPSILON,
      )
}

function alsoLine(
  catalog: Catalog,
  name: Namer,
  others: RankedCard[],
  category: string,
): string | null {
  const [first] = others
  if (first === undefined) return null
  const names = others.map((r) => name(r.cardId))
  // Three or more: the first and a count, never a lone "and 1 more".
  return TRIP_TEXT.also(
    names.length <= 2
      ? listed(names)
      : `${name(first.cardId)} and ${String(names.length - 1)} more`,
    names.length === 1,
    pct(first.effectiveReturnPct),
    categoryPhrase(catalog, category),
  )
}

// Some of it used this period: its figure is what's left, not the credit.
const partUsed = (credit: TripCreditRow) =>
  credit.left !== null && credit.left > 0 && credit.left < credit.amount

const bookingLabel = (catalog: Catalog, category: string) =>
  catalog.categories.find((c) => c.id === category)?.name ?? category

// The card to book with, from the saved cards. Among cards that earn the
// same, one holding an unused credit for this booking is named with it
// (the trip page's own rule: no answer elsewhere changes); with none, the
// engine's order stands.
function heldBooking(
  catalog: Catalog,
  wallet: Wallet,
  name: Namer,
  category: string,
  today: string,
  country: string,
): { booking: TripBooking; ranking: Ranking } {
  const ranking = heldRanking(
    catalog,
    wallet,
    category,
    'US',
    today,
    today,
    true,
    country,
  )
  const tied = tiedWith(ranking.ranked)
  const credited = tied.flatMap((r) => {
    const c = bookingCredit(catalog, wallet, r, category, today, country, true)
    return c ? [{ r, c }] : []
  })
  const [withCredit, nextCredited] = credited
  const [top] = ranking.ranked
  const named = withCredit?.r ?? top
  const label = bookingLabel(catalog, category)
  if (named === undefined || ranking.noneSpendable !== null)
    return {
      booking: {
        category,
        label,
        pick: null,
        credit: null,
        tie: null,
        also: null,
        why: null,
        noneSpendable: ranking.noneSpendable,
      },
      ranking,
    }
  const held =
    withCredit?.c ??
    bookingCredit(catalog, wallet, named, category, today, country)
  const credit = held
    ? creditRow(catalog, name, named.cardId, held.tag, held.state)
    : null
  const others = tied.filter((r) => r.cardId !== named.cardId)
  const tie =
    others.length === 0
      ? null
      : named.cardId !== top?.cardId
        ? 'credit'
        : 'engine'
  return {
    booking: {
      category,
      label,
      pick: bookingPick(catalog, name, named, ranking, today),
      credit,
      tie,
      also: alsoLine(catalog, name, others, category),
      why:
        tie === 'credit' && credit
          ? TRIP_TEXT.creditWhy(
              name(named.cardId),
              partUsed(credit)
                ? credit.name.toLowerCase()
                : `${credit.figure} ${credit.name.toLowerCase()}`,
              // Once it's used, the next tied card with a credit of its own
              // is named, unless that's the engine's first anyway.
              nextCredited === undefined ||
                nextCredited.r.cardId === top?.cardId,
            )
          : null,
      noneSpendable: null,
    },
    ranking,
  }
}

// With no cards saved: the best card with no annual fee.
function everyBooking(
  catalog: Catalog,
  name: Namer,
  category: string,
  today: string,
  filters: CardFilters,
): TripBooking {
  const ranking = everyRanking(catalog, category, 'US', today, filters, true)
  const [top] = ranking.ranked
  const others = tiedWith(ranking.ranked).filter(
    (r) => r.cardId !== top?.cardId,
  )
  return {
    category,
    label: bookingLabel(catalog, category),
    pick: top ? bookingPick(catalog, name, top, ranking, today) : null,
    credit: null,
    tie: others.length === 0 ? null : 'engine',
    also: alsoLine(catalog, name, others, category),
    why: null,
    noneSpendable: null,
  }
}

// A code with no name and none passed reads as abroad anywhere, never as
// the code itself.
function placeOf(
  country: string,
  given: TripRequest['place'],
): {
  abroad: boolean
  named: boolean
  place: string
  where: string
} {
  if (country.toUpperCase() === 'US')
    return {
      abroad: false,
      named: true,
      place: TRIP_TEXT.theUS,
      where: `in ${TRIP_TEXT.theUS}`,
    }
  const generic = {
    abroad: true,
    named: false,
    place: TRIP_TEXT.abroad,
    where: TRIP_TEXT.abroad,
  }
  if (country.toUpperCase() === ABROAD) return generic
  const passed = given?.name.trim().replace(/\s+/g, ' ') ?? ''
  // A passed name that brings its own "the" keeps one.
  const bare = passed.replace(/^the\s+/i, '')
  const name = bare !== '' ? bare : countryName(country.toUpperCase())
  if (name === null) return generic
  const the =
    bare !== ''
      ? (given?.the ?? false) || bare !== passed
      : TAKES_THE.test(name)
  return {
    abroad: true,
    named: true,
    place: name,
    where: `in ${the ? `the ${name}` : name}`,
  }
}

const termsOf = (note: ProtectionNote | null): string | null => {
  const max = note?.cards[0]?.max
  return max === null || max === undefined ? null : `up to ${money(max)}`
}

function heldCoverage(
  catalog: Catalog,
  wallet: Wallet,
  name: Namer,
  country: string,
  where: string,
  rental: Ranking,
  rentalPick: string | null,
): TripCoverage[] {
  const named = (ranked: RankedCard[]) =>
    ranked.map((r) => ({
      cardId: r.cardId,
      name: name(r.cardId),
      pct: r.effectiveReturnPct,
    }))
  const [car = null] = heldProtections(catalog, RENTAL, named(rental.ranked), {
    country,
    pick: rentalPick,
  })
  const [phone = null] = heldProtections(
    catalog,
    PHONE,
    wallet.cards.map((c) => ({
      cardId: c.id,
      name: name(c.id),
    })),
  )
  const row = (
    kind: TripCoverage['kind'],
    label: string,
    at: string | null,
    note: ProtectionNote | null,
  ): TripCoverage => {
    const first = note?.cards[0] ?? null
    return {
      kind,
      label,
      where: at,
      cardId: first?.cardId ?? null,
      cardName: first ? name(first.cardId) : null,
      coverage: first?.coverage ?? null,
      terms:
        [
          termsOf(note),
          first && kind === 'car_rental'
            ? placesLeftOut(catalog, first.cardId, country)
            : null,
        ]
          .filter((x) => x !== null)
          .join(' · ') || null,
      count: null,
      text: note?.lead ?? TRIP_TEXT.noneOnFile,
      note,
    }
  }
  return [
    row('car_rental', TRIP_TEXT.rental, where, car),
    row('cell_phone', TRIP_TEXT.phone, null, phone),
  ]
}

// Every card earnrate knows that still takes applications, business cards
// too, as the protection screens count them.
function everyCoverage(
  catalog: Catalog,
  country: string,
  where: string,
): TripCoverage[] {
  const cards = catalog.cards
    .filter((c) => c.applications_closed === undefined)
    .map((c) => ({ cardId: c.id, name: shortCardName(c.name) }))
  const car = catalogProtections(catalog, RENTAL, cards, country)
  const primary = car.find((n) => n.coverage === 'primary')
  const carCount = primary
    ? primary.cards.length
    : car.reduce((n, x) => n + x.cards.length, 0)
  const phone = catalogProtections(catalog, PHONE, cards)
  const phoneCount = phone.reduce((n, x) => n + x.cards.length, 0)
  return [
    {
      kind: 'car_rental',
      label: TRIP_TEXT.rental,
      where,
      cardId: null,
      cardName: null,
      coverage: primary ? 'primary' : null,
      terms: null,
      count: carCount,
      text: primary
        ? TRIP_TEXT.primaryCount(carCount)
        : TRIP_TEXT.coverCount(carCount),
      note: primary ?? car[0] ?? null,
    },
    {
      kind: 'cell_phone',
      label: TRIP_TEXT.phone,
      where: null,
      cardId: null,
      cardName: null,
      coverage: null,
      terms: null,
      count: phoneCount,
      text: TRIP_TEXT.coverCount(phoneCount),
      note: phone[0] ?? null,
    },
  ]
}

// Every card's best pair abroad: no foreign fee, no annual fee, and a
// second card on another network.
function everyAbroad(
  catalog: Catalog,
  name: Namer,
  country: string,
  date: string,
): TripCard[] {
  const ranking = everyRanking(catalog, 'other', country, date, {
    ...ALL_PERSONAL_CARDS,
    noAnnualFee: true,
    noForeignFee: true,
  })
  const cards = ranking.ranked.map((r) =>
    tripCard(catalog, name, r, ranking, date),
  )
  const [first, ...rest] = cards
  if (first === undefined) return []
  const second = otherNetwork(first, rest)
  return second ? [first, second] : [first]
}

const feesSure = (
  catalog: Catalog,
  ranked: readonly RankedCard[],
  country: string,
) =>
  !isUsTerritory(country) &&
  ranked.every(
    (r) => cardOf(catalog, r.cardId).foreign_transaction_fee !== null,
  )

// The card for everyday purchases in one place, as the trip page picks it:
// abroad its best card there (every card: the best with no annual fee and
// no foreign fee), at home the everyday pick (every card: no annual fee).
// `allCharge` says so when every saved card charges a foreign fee. At home,
// where no saved card earns rewards spendable there, no card: `noCard`.
export function placeCard(
  catalog: Catalog,
  request: {
    wallet: Wallet | null
    country: string
    date: string
    today: string
    nameOf?: TripRequest['nameOf']
  },
): { card: TripCard | null; allCharge: string | null; noCard: string | null } {
  const wallet =
    request.wallet !== null && request.wallet.cards.length > 0
      ? request.wallet
      : null
  const { date, today } = request
  const country = request.country.toUpperCase()
  const name = namer(catalog, wallet, request.nameOf)
  const abroad = country !== 'US'
  if (wallet === null) {
    if (abroad)
      return {
        card: everyAbroad(catalog, name, country, date)[0] ?? null,
        allCharge: null,
        noCard: null,
      }
    const ranking = everyRanking(catalog, 'other', 'US', date, {
      ...ALL_PERSONAL_CARDS,
      noAnnualFee: true,
    })
    const [top] = ranking.ranked
    return {
      card: top ? tripCard(catalog, name, top, ranking, date) : null,
      allCharge: null,
      noCard: null,
    }
  }
  const ranking = heldRanking(catalog, wallet, 'other', country, date, today)
  const [top] = ranking.ranked
  if (!top) return { card: null, allCharge: null, noCard: NONE_USABLE }
  if (!abroad && ranking.noneSpendable !== null)
    return { card: null, allCharge: null, noCard: ranking.noneSpendable }
  const charge =
    abroad &&
    ranking.ranked.every(
      (r) => foreignFeeIn(catalog, cardOf(catalog, r.cardId), country) !== 0,
    )
  return {
    card: tripCard(catalog, name, top, ranking, date),
    allCharge: charge
      ? allChargeAbroadText(
          top.foreignFee ?? 0,
          top.effectiveReturnPct,
          feesSure(catalog, ranking.ranked, country),
        )
      : null,
    noCard: null,
  }
}

// The day a trip's purchases are ranked on: its first day when it's ahead,
// so a quarter's bonus is the one in effect then (bookings are made today).
export const tripDay = (
  dates: { from: string; to: string } | null,
  today: string,
): string => (dates !== null && dates.from > today ? dates.from : today)

export type AbroadPicks = Pick<
  TripPlan,
  | 'best'
  | 'second'
  | 'bestLine'
  | 'allCharge'
  | 'noFeeCards'
  | 'alsoPack'
  | 'backup'
  | 'noBackup'
>

const NO_PICKS: AbroadPicks = {
  best: null,
  second: null,
  bestLine: null,
  allCharge: null,
  noFeeCards: [],
  alsoPack: [],
  backup: null,
  noBackup: null,
}

// Abroad in one country: the card to use, what else to pack and the backup
// on another network (every card: the best no-fee pair).
export function abroadPicks(
  catalog: Catalog,
  wallet: Wallet | null,
  name: Namer,
  country: string,
  date: string,
  today: string,
): AbroadPicks {
  let best: TripCard | null = null
  let second: TripCard | null = null
  let bestLine: string | null = null
  let allCharge: string | null = null
  let noFeeCards: TripCard[] = []
  const alsoPack: TripPackRow[] = []
  let backup: TripCard | null = null
  let noBackup: string | null = null

  if (wallet === null) {
    const pair = everyAbroad(catalog, name, country, date)
    best = pair[0] ?? null
    second = pair[1] ?? null
    if (second) bestLine = TRIP_TEXT.bestLine
  }

  if (wallet !== null) {
    const ranking = heldRanking(catalog, wallet, 'other', country, date, today)
    const [top, ...rest] = ranking.ranked
    // Abroad a card whose rewards spend only at its brand is still packed
    // when it's the Abroad tab's best (Collin's call, 2026-12-14), so this
    // ignores `noneSpendable`, which bookings and while-there keep.
    if (top) {
      best = tripCard(catalog, name, top, ranking, date)
      if (
        ranking.ranked.every(
          (r) =>
            foreignFeeIn(catalog, cardOf(catalog, r.cardId), country) !== 0,
        )
      ) {
        allCharge = allChargeAbroadText(
          top.foreignFee ?? 0,
          top.effectiveReturnPct,
          feesSure(catalog, ranking.ranked, country),
        )
        noFeeCards = everyAbroad(catalog, name, country, date)
      }
      const kinds = TRIP_KINDS.map((k) => ({
        ...k,
        ranking: heldRanking(catalog, wallet, k.category, country, date, today),
      }))
      const packed = new Map<string, TripPackRow>()
      for (const k of kinds) {
        const [first] = k.ranking.ranked
        const own = k.ranking.ranked.find((r) => r.cardId === top.cardId)
        if (
          first === undefined ||
          first.cardId === top.cardId ||
          first.effectiveReturnPct <= EPSILON ||
          first.effectiveReturnPct <=
            (own?.effectiveReturnPct ?? -Infinity) + EPSILON
        )
          continue
        const row = packed.get(first.cardId) ?? {
          card: tripCard(
            catalog,
            name,
            rest.find((r) => r.cardId === first.cardId) ?? first,
            ranking,
            date,
          ),
          kinds: [],
          backup: false,
          text: null,
        }
        row.kinds.push({
          category: k.category,
          label: k.label,
          effectiveReturnPct: first.effectiveReturnPct,
          text: `${k.label} ${returnWords(first.effectiveReturnPct)}`,
        })
        packed.set(first.cardId, row)
      }
      alsoPack.push(...packed.values())
      const restCards = rest.map((r) =>
        tripCard(catalog, name, r, ranking, date),
      )
      backup = otherNetwork(best, restCards)
      if (backup) {
        const network = networkName(backup.network)
        const row = packed.get(backup.cardId)
        if (row) {
          row.backup = true
          row.text = TRIP_TEXT.backup(network)
        } else
          alsoPack.push({
            card: backup,
            kinds: [],
            backup: true,
            text: TRIP_TEXT.backup(network),
          })
      } else
        noBackup =
          wallet.cards.length === 1
            ? TRIP_TEXT.oneCard
            : TRIP_TEXT.sameNetwork(networkName(best.network))
    }
  }

  return {
    best,
    second,
    bestLine,
    allCharge,
    noFeeCards,
    alsoPack,
    backup,
    noBackup,
  }
}

export function tripPlan(catalog: Catalog, request: TripRequest): TripPlan {
  const { today } = request
  const wallet =
    request.wallet !== null && request.wallet.cards.length > 0
      ? request.wallet
      : null
  const name = namer(catalog, wallet, request.nameOf)
  const { abroad, named, place, where } = placeOf(
    request.country,
    request.place,
  )
  const country = abroad ? request.country.toUpperCase() : 'US'
  const dates = request.dates ?? null
  if (dates !== null && dates.to < dates.from)
    throw new Error(`the trip ends ${dates.to}, before it starts ${dates.from}`)
  const date = tripDay(dates, today)
  const datesOut =
    dates === null
      ? null
      : {
          from: dates.from,
          to: dates.to,
          text: dateRange(dates.from, dates.to),
          now: dates.from <= today && today <= dates.to,
        }
  const lead = abroad ? (named ? place : TRIP_TEXT.abroadTitle) : TRIP_TEXT.inUS
  const title = datesOut === null ? lead : `${lead} · ${datesOut.text}`
  const assumptions: string[] = [
    TRIP_TEXT.booked,
    ...(date === today ? [] : [TRIP_TEXT.firstDay(shortDate(date))]),
  ]

  const picks = abroad
    ? abroadPicks(catalog, wallet, name, country, date, today)
    : NO_PICKS
  const {
    best,
    second,
    bestLine,
    allCharge,
    noFeeCards,
    alsoPack,
    backup,
    noBackup,
  } = picks
  const whileThere: TripPlan['whileThere'] = []

  if (!abroad) {
    const rank = (category: string) =>
      wallet === null
        ? everyRanking(catalog, category, 'US', date, {
            ...ALL_PERSONAL_CARDS,
            noAnnualFee: true,
          })
        : heldRanking(catalog, wallet, category, 'US', date, today)
    const everyday = rank('other')
    const [base] = everyday.ranked
    if (base && everyday.noneSpendable === null) {
      for (const k of TRIP_KINDS.filter((x) => x.booked === undefined)) {
        const ranking = rank(k.category)
        const [first] = ranking.ranked
        if (
          first &&
          first.effectiveReturnPct > base.effectiveReturnPct + EPSILON
        )
          whileThere.push({
            category: k.category,
            label: k.label,
            card: tripCard(catalog, name, first, ranking, date),
          })
      }
      whileThere.push({
        category: 'other',
        label: EVERYDAY?.label ?? categoryPhrase(catalog, 'other'),
        card: tripCard(catalog, name, base, everyday, date),
      })
    }
  }

  let book: TripBooking[]
  let feeBook: TripPlan['feeBook'] = null
  let coverage: TripCoverage[]
  const credits: TripCreditRow[] = []
  if (wallet === null) {
    const noFee = { ...ALL_PERSONAL_CARDS, noAnnualFee: true }
    book = TRIP_BOOKINGS.map((k) =>
      everyBooking(catalog, name, k, today, noFee),
    )
    const fee = TRIP_BOOKINGS.flatMap((k, i) => {
      const b = everyBooking(catalog, name, k, today, ALL_PERSONAL_CARDS)
      const free = book[i]?.pick?.effectiveReturnPct ?? -Infinity
      return b.pick && b.pick.effectiveReturnPct > free + EPSILON ? [b] : []
    })
    if (fee.length > 0)
      feeBook = {
        picks: fee,
        text: fee.map((b) => `${b.label} ${b.pick?.rate ?? ''}`).join(' · '),
      }
    coverage = everyCoverage(catalog, country, where)
  } else {
    const made = TRIP_BOOKINGS.map((k) =>
      heldBooking(catalog, wallet, name, k, today, country),
    )
    book = made.map((m) => m.booking)
    const rental = made.find((m) => m.booking.category === RENTAL)
    coverage = heldCoverage(
      catalog,
      wallet,
      name,
      country,
      where,
      rental?.ranking ?? {
        ranked: [],
        assumptions: [],
        confidence: 'high',
        noneSpendable: null,
        country,
      },
      rental?.booking.pick?.cardId ?? null,
    )
    for (const held of wallet.cards) {
      const card = catalog.cards.find((c) => c.id === held.id)
      if (!card) continue
      for (const { tag, state } of taggedCredits(
        catalog,
        card,
        held,
        today,
        country,
      ))
        if (unused(state))
          credits.push(creditRow(catalog, name, card.id, tag, state))
    }
    credits.sort(
      (a, b) =>
        (b.left ?? b.amount) - (a.left ?? a.amount) ||
        a.cardId.localeCompare(b.cardId),
    )
  }

  return {
    scope: wallet === null ? 'every card' : 'wallet',
    abroad,
    localCurrency:
      abroad && catalog.countryCurrencies?.currencies[country] !== 'USD'
        ? LOCAL_CURRENCY
        : null,
    country,
    place,
    where,
    dates: datesOut,
    title,
    best,
    second,
    bestLine,
    allCharge,
    noFeeCards,
    alsoPack,
    backup,
    noBackup,
    bookTitle: TRIP_TEXT.bookTitle,
    bookNote: wallet === null ? TRIP_TEXT.noAnnualFee : null,
    book,
    feeBook,
    coverage,
    credits,
    whileThere,
    assumptions,
  }
}

export type TripReminder = {
  title: string // "Japan tomorrow"
  body: string // "Pack SoFi Unlimited 2% and Amex Gold. …"
  line: string // the two as one line: "Japan tomorrow: pack …"
}

// The morning before a trip: abroad, the cards to pack and the backup; in
// the U.S., the card to rent a car with and the first kind of purchase
// worth another card there. Only the plan's own cards, so with a wallet,
// only the person's.
export function tripReminder(plan: TripPlan): TripReminder | null {
  const title = !plan.abroad
    ? TRIP_TEXT.tripTomorrow
    : TRIP_TEXT.tomorrow(
        plan.where.startsWith('in ') ? plan.where.slice(3) : TRIP_TEXT.abroad,
      )
  const parts: string[] = []
  if (plan.abroad) {
    if (plan.best === null) return null
    parts.push(
      TRIP_TEXT.pack([
        plan.best.name,
        ...plan.alsoPack.filter((r) => !r.backup).map((r) => r.card.name),
      ]),
    )
    if (plan.backup) parts.push(TRIP_TEXT.backupIs(plan.backup.name))
    if (plan.localCurrency) parts.push(plan.localCurrency)
  } else {
    const car = plan.coverage.find((c) => c.kind === 'car_rental')
    const rental = plan.book.find((b) => b.category === RENTAL)?.pick
    if (car?.cardName && car.coverage)
      parts.push(TRIP_TEXT.rentFor(car.cardName, car.coverage))
    else if (rental) parts.push(TRIP_TEXT.rentWith(rental.name))
    // Dining is what a trip buys most of the kinds worth a card of their own.
    const first =
      plan.whileThere.find((w) => w.category === 'dining') ?? plan.whileThere[0]
    if (first)
      parts.push(TRIP_TEXT.useFor(first.card.name, first.label.toLowerCase()))
  }
  if (parts.length === 0) return null
  const body = parts.join(' ')
  return {
    title,
    body,
    line: `${title}: ${body.charAt(0).toLowerCase()}${body.slice(1)}`,
  }
}
