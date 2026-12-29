// What a card's own airline, hotel or store adds to a year: the spending
// there on top of everything else, and the checked bags the card makes free.
// The fee section, the renewal to-do and Cheaper cards all count it here,
// so a held card has one figure. Node-free: earnrate.dev runs it.
import {
  findMerchant,
  merchantFamily,
  resolveMerchantById,
} from '../merchants/resolve.ts'
import type { Card, Credit } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  perkLabel,
  perkPrice,
  type Brand,
  type BrandPrice,
  type CardPerk,
} from '../schema/perks.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { creditInUse, creditPerYear, liveCredits } from './credits.ts'
import { creditLabel } from './rule-text.ts'
import {
  BRAND_BAGS_A_TRIP,
  BRAND_LEVELS,
  resolveSpendLines,
  spendLineFor,
  type BrandLevel,
  type ResolvedLine,
} from './simulate.ts'
import { listed, possessive, shortCardName, wholeDollars } from './text.ts'

export type CardBrand = Omit<Brand, 'merchant'> & {
  merchant: string
  also: string[] // other merchants whose name the card carries (Hawaiian)
  name: string
  at: ResolvedLine['merchant']
}

// The level counted where nobody has said how much they use the brand.
export const BRAND_LEVEL: BrandLevel = 'few'

export const BRAND_NAMES: Record<Brand['kind'], Record<BrandLevel, string>> = {
  airline: { rarely: 'Rarely', few: 'A few trips', often: 'Often' },
  hotel: { rarely: 'Rarely', few: 'A few stays', often: 'Often' },
  store: { rarely: 'Rarely', few: 'Sometimes', often: 'Often' },
}
// An answer in words names the level by its label: "a few trips a year",
// "shopping there sometimes".
const BRAND_DOING: Record<Brand['kind'], string> = {
  airline: 'flying it',
  hotel: 'staying there',
  store: 'shopping there',
}
const brandLevelSaid = (kind: Brand['kind'], id: BrandLevel) => {
  const label = BRAND_NAMES[kind][id].toLowerCase()
  return label.startsWith('a ')
    ? `${label} a year`
    : `${BRAND_DOING[kind]} ${label}`
}

export const shortBrand = (b: {
  name: string
  short_name?: string | undefined
}) => b.short_name ?? b.name

export const BAGS =
  BRAND_BAGS_A_TRIP === 1 ? 'one bag' : `${String(BRAND_BAGS_A_TRIP)} bags`

export function brandOf(catalog: Catalog, card: Card): CardBrand | null {
  const listing = (catalog.perks?.brands ?? []).find((b) =>
    b.cards.includes(card.id),
  )
  if (listing === undefined) return null
  const at = resolveMerchantById(catalog, listing.merchant, null)
  const named = catalog.perks?.card_names?.cards.find((c) => c.id === card.id)
  return at === null
    ? null
    : { ...listing, also: named?.of ?? [], name: at.resolvedName, at }
}

// The person's own dollars a year at the brand, its hotels and the other
// names its card carries included, and where they entered them ("Hampton
// Inn").
export type TypedThere = { yearly: number; at: string[] }

// Null when they haven't said.
export function typedAtBrand(
  catalog: Catalog,
  brand: CardBrand,
  spending: { lines: ResolvedLine[]; typical: boolean; none?: string[] },
): TypedThere | null {
  if (spending.typical) return null
  const isThere = (id: string | null) =>
    merchantFamily(catalog, id).some(
      (m) => m === brand.merchant || brand.also.includes(m),
    )
  const names = (ids: (string | null)[]) => [
    ...new Set(
      ids.flatMap((id) =>
        id === null
          ? []
          : id === brand.merchant
            ? [shortBrand(brand)]
            : [findMerchant(catalog, id)?.name ?? id],
      ),
    ),
  ]
  const there = spending.lines.filter((l) => isThere(l.merchant.merchantId))
  if (there.length > 0)
    return {
      yearly: 12 * there.reduce((sum, l) => sum + l.monthly, 0),
      at: names(there.map((l) => l.merchant.merchantId)),
    }
  const none = (spending.none ?? []).filter(isThere)
  return none.length > 0 ? { yearly: 0, at: names(none) } : null
}

// The merchants the person entered $0 for: `resolveSpendLines` leaves such a
// line out, and without this a brand would get a level's spending instead.
export const enteredNone = (
  catalog: Catalog,
  rows: readonly { what: string; monthly: number }[],
): string[] =>
  resolveSpendLines(
    catalog,
    rows
      .filter((r) => r.monthly === 0)
      .map((r) => spendLineFor(catalog, r.what, 1)),
  ).flatMap((l) => l.merchant.merchantId ?? [])

// Round trips for dollars a year at the brand: evenly between the levels, to
// a whole trip, none below the lowest and the highest's at most.
export function tripsFor(yearly: number): number {
  const dollars = yearly + 0.005
  const levels = Object.values(BRAND_LEVELS)
  const at = levels.findLastIndex((l) => dollars >= l.yearly)
  const from = levels[at]
  const to = levels[at + 1]
  if (from === undefined) return 0
  if (to === undefined) return from.trips
  const share = (dollars - from.yearly) / (to.yearly - from.yearly)
  return Math.round(from.trips + share * (to.trips - from.trips))
}

export type BrandUse = {
  brand: CardBrand
  yearly: number // dollars a year there
  trips: number
  typed: boolean // the person's own amount, not a level's
  at: string[] // the names the spending is at: "Hilton", or "Hampton Inn"
  level: BrandLevel
  lines: ResolvedLine[] // the whole spending, the brand's included
}

export const brandLine = (brand: CardBrand, yearly: number): ResolvedLine => ({
  label: brand.name,
  monthly: yearly / 12,
  merchant: brand.at,
})

// The spending a brand's card is weighed on: the person's own amount at the
// brand when they gave one, else a level's on top. Null for any other card.
export function brandUse(
  catalog: Catalog,
  card: Card,
  spending: { lines: ResolvedLine[]; typical: boolean; none?: string[] },
  level: BrandLevel = BRAND_LEVEL,
): BrandUse | null {
  const brand = brandOf(catalog, card)
  if (brand === null) return null
  const typed = typedAtBrand(catalog, brand, spending)
  if (typed !== null)
    return {
      brand,
      yearly: typed.yearly,
      trips: tripsFor(typed.yearly),
      typed: true,
      at: typed.at,
      level,
      lines: spending.lines,
    }
  const { trips, yearly } = BRAND_LEVELS[level]
  return {
    brand,
    yearly,
    trips,
    typed: false,
    at: [shortBrand(brand)],
    level,
    lines: [...spending.lines, brandLine(brand, yearly)],
  }
}

const perksOf = (catalog: Catalog, cardId: string): CardPerk[] =>
  (catalog.perks?.card_perks ?? []).find((p) => p.card === cardId)?.perks ?? []

// The card's perks counted in dollars at this brand, in the order shown.
export function pricedPerks(
  catalog: Catalog,
  cardId: string,
  brand: CardBrand | null,
): { perk: CardPerk; price: BrandPrice }[] {
  const { perks } = catalog
  if (perks === undefined || brand === null) return []
  return perksOf(catalog, cardId)
    .filter((p) => p.brand === brand.merchant)
    .sort((a, b) => a.order - b.order)
    .flatMap((perk) => {
      const price = perkPrice(perks, perk)
      return price === undefined ? [] : [{ perk, price }]
    })
}

// Statement credits that pay an airline's bag fees, read from what the card
// file says each one is for.
export const paysBagFees = (credit: Credit): boolean =>
  /\b(bag(gage)?|incidental) fees\b/i.test(credit.listed?.on ?? '')

export type CountedPerk = {
  perk: CardPerk
  price: BrandPrice
  value: number // dollars a year it adds beside the other cards
  full: number // the same with no other card
  // Another held card that already makes it free, by short name.
  given: string | null
  // Held cards' credits in use that would pay the fee without this card.
  paid: { card: string; credit: string; yearly: number }[]
  // Such a credit also comes off another held airline card's bags.
  shared: boolean
}

// What a card's counted perks add on `trips` round trips, beside the
// person's other cards: nothing where one of those already gives the same
// perk, and less what a credit they use would pay of the fee.
export function perksAdded(
  catalog: Catalog,
  cardId: string,
  brand: CardBrand | null,
  trips: number,
  others: readonly WalletCard[],
  date: string,
): CountedPerk[] {
  const held = others.flatMap((h) => {
    const card = catalog.cards.find((c) => c.id === h.id)
    return card === undefined || h.id === cardId ? [] : [{ card, held: h }]
  })
  return pricedPerks(catalog, cardId, brand).map(({ perk, price }) => {
    const full = trips * 2 * BRAND_BAGS_A_TRIP * price.each_way
    const giver = held.find(({ card }) =>
      pricedPerks(catalog, card.id, brand).some(
        (p) => p.perk.kind === perk.kind,
      ),
    )
    const paid =
      perk.kind !== 'checked-bag' || giver !== undefined || full === 0
        ? []
        : held.flatMap(({ card, held: h }) =>
            liveCredits(catalog, card, h, date)
              .filter((c) => paysBagFees(c) && creditInUse(c, h))
              .map((c) => ({
                card: shortCardName(card.name),
                credit: creditLabel(catalog, c),
                yearly: creditPerYear(c),
              })),
          )
    return {
      perk,
      price,
      full,
      value:
        giver !== undefined
          ? 0
          : Math.max(0, full - paid.reduce((sum, p) => sum + p.yearly, 0)),
      given: giver === undefined ? null : shortCardName(giver.card.name),
      paid,
      shared:
        paid.length > 0 &&
        held.some(
          ({ card }) =>
            pricedPerks(catalog, card.id, brandOf(catalog, card)).length > 0,
        ),
    }
  })
}

export const perkDollars = (perks: CountedPerk[]): number =>
  perks.reduce((sum, p) => sum + Math.round(p.value), 0)

// The checked bags a cheaper card makes free in the held card's place. They
// count at the held card's brand (`use`), and at another airline only on an
// amount the person entered there (`elsewhere`).
export function bagsInPlace(
  catalog: Catalog,
  cardId: string,
  year: {
    use: BrandUse | null
    spending: { lines: ResolvedLine[]; typical: boolean; none?: string[] }
    others: readonly WalletCard[]
    date: string
  },
): { bags: number; elsewhere: BrandCounted | null } {
  const card = catalog.cards.find((c) => c.id === cardId)
  const own = card ? brandUse(catalog, card, year.spending) : null
  const same = own?.brand.merchant === year.use?.brand.merchant
  const at = same ? year.use : own?.typed === true ? own : null
  if (at === null) return { bags: 0, elsewhere: null }
  const perks = perksAdded(
    catalog,
    cardId,
    at.brand,
    at.trips,
    year.others,
    year.date,
  )
  return {
    bags: perkDollars(perks),
    elsewhere:
      same || perks.every((p) => p.full === 0) ? null : brandCounted(at, perks),
  }
}

// "Southwest spending comes on top: $1,000 a year, about right for a few
// trips a year."
export const brandSpendingText = (
  brand: CardBrand,
  use: Pick<BrandUse, 'yearly' | 'typed' | 'at' | 'level'>,
): string =>
  use.typed
    ? use.yearly === 0
      ? `No ${shortBrand(brand)} spending is counted, ${use.at.includes(shortBrand(brand)) ? 'as you entered' : `since you entered $0 at ${listed(use.at)}`}.`
      : `The ${listed(use.at)} spending is yours: ${wholeDollars(use.yearly)} a year.`
    : `${shortBrand(brand)} spending comes on top: ${wholeDollars(use.yearly)} a year, about right for ${brandLevelSaid(brand.kind, use.level)}.`

// How a counted perk's dollars are worked out, and what they leave out
// because another card already covers it.
export function perkCountedText(brand: CardBrand, p: CountedPerk): string {
  const label = perkLabel(p.perk)
  if (p.given !== null)
    return `${label} ${label.endsWith('s') ? "aren't" : "isn't"} counted: your ${p.given} already covers that.`
  const charges = `${label}: ${shortBrand(brand)} charges ${wholeDollars(p.price.each_way)} a bag each way, counted on every flight`
  if (p.paid.length === 0) return `${charges}.`
  return `${charges}, less ${listed(p.paid.map((c) => `the ${wholeDollars(c.yearly)} ${possessive(`your ${c.card}`)} ${c.credit} credit can pay`))}.`
}

// Said where one answer, or the wallet, has two airlines' cards, so a credit
// never reads as paying both.
export const CREDIT_EACH_TEXT =
  "A credit that pays bag fees comes off each airline's card, since each is weighed by itself."

// A card's own brand as it was counted.
export type BrandCounted = {
  name: string // "Southwest"
  use: BrandUse
  perks: string[] // how the bags were counted, or why not
  paid: boolean // a held credit comes off them
}

export function brandCounted(
  use: BrandUse,
  perks: CountedPerk[],
): BrandCounted {
  const counted = perks.filter((p) => p.full > 0)
  return {
    name: shortBrand(use.brand),
    use,
    perks: [
      ...counted.map((p) => perkCountedText(use.brand, p)),
      ...(counted.some((p) => p.shared) ? [CREDIT_EACH_TEXT] : []),
    ],
    paid: counted.some((p) => p.paid.length > 0),
  }
}

// Said where the trips come from the person's own amount.
const {
  rarely,
  few,
  often,
}: Record<BrandLevel, { trips: number; yearly: number }> = BRAND_LEVELS
export const TRIPS_TEXT = `Trips come from your amount: ${String(rarely.trips)} round ${rarely.trips === 1 ? 'trip' : 'trips'} from ${wholeDollars(rarely.yearly)} a year, ${String(few.trips)} at ${wholeDollars(few.yearly)} and ${String(often.trips)} from ${wholeDollars(often.yearly)}, evenly in between.`
