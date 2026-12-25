// The pills under a card's name: what it earns, its annual fee, and what its
// name leaves out (a business card, a membership it needs). Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { membership } from './memberships.ts'
import {
  NO_FEE_FILTER,
  currencyName,
  listed,
  shortCardName,
  wholeDollars,
} from './text.ts'

// What the pill's color stands for: `brand` is one airline's, hotel's or
// cruise line's points, `travel` a bank's that move to them, `store` rewards
// or a card for one store, `points` any other. `none` (a card that earns
// nothing), `fee` and `note` are gray.
export type EarnKind = 'cash' | 'travel' | 'brand' | 'store' | 'points' | 'none'
export type CardPill = { kind: EarnKind | 'fee' | 'note'; text: string }

type Program = { kind: EarnKind; says: string }

const TRAVEL_BRANDS: Record<string, string> = {
  'travel.flights': 'Airline',
  'travel.hotels': 'Hotel',
  'travel.cruise': 'Cruise',
}

const programs = new WeakMap<Catalog, Map<string, Program>>()

const merchantOf = (catalog: Catalog, id: string) =>
  [...catalog.merchants.overrides, ...catalog.merchants.seed].find(
    (m) => m.id === id,
  )

// Every points currency tied to a brand, or moved to travel partners, from
// data/perks.yaml. One it says nothing about is plain points.
function programsOf(catalog: Catalog): Map<string, Program> {
  const cached = programs.get(catalog)
  if (cached) return cached
  const found = new Map<string, Program>()
  const unit = (currency: string) =>
    /miles/i.test(currencyName(catalog, currency)) ? 'miles' : 'points'
  const add = (currency: string | undefined, program: Program) => {
    if (currency !== undefined && currency !== 'cash' && !found.has(currency))
      found.set(currency, program)
  }
  const ofBrand = (currency: string | undefined, merchants: string[]) => {
    if (currency === undefined) return
    const brands = new Set(
      merchants.map(
        (id) => TRAVEL_BRANDS[merchantOf(catalog, id)?.category ?? ''],
      ),
    )
    const [brand] = brands
    add(
      currency,
      brands.size === 1 && brand !== undefined
        ? { kind: 'brand', says: `${brand} ${unit(currency)}` }
        : { kind: 'store', says: 'Store rewards' },
    )
  }
  const currencyOf = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.currency
  const perks = catalog.perks
  for (const r of perks?.card_pills?.rewards ?? [])
    add(r.currency, { kind: 'store', says: r.text })
  for (const b of perks?.brands ?? [])
    for (const id of b.cards) ofBrand(currencyOf(id), [b.merchant])
  for (const b of perks?.brand_only ?? []) ofBrand(b.currency, b.at)
  for (const c of perks?.card_names?.cards ?? [])
    if (c.of) ofBrand(currencyOf(c.id), c.of)
  for (const c of perks?.card_perks ?? []) {
    const currency = currencyOf(c.card)
    if (
      currency !== undefined &&
      c.perks.some((p) => p.kind === 'transfer-partners')
    )
      add(currency, { kind: 'travel', says: `Travel ${unit(currency)}` })
  }
  for (const { id } of catalog.currencies)
    add(id, {
      kind: 'points',
      says: unit(id) === 'miles' ? 'Miles' : 'Points',
    })
  programs.set(catalog, found)
  return found
}

// What a currency is, as its pill's color says: only `travel` points move to
// airlines and hotels.
export const currencyKind = (catalog: Catalog, currency: string): EarnKind =>
  programsOf(catalog).get(currency)?.kind ?? 'cash'

// How many people a card is for, fewest limits first: one brand's rewards, a
// business, a membership.
export const cardLimits = (catalog: Catalog, card: Card): number =>
  Number(['brand', 'store'].includes(earns(catalog, card).kind)) +
  Number(card.business) +
  Number(card.requires_membership !== undefined)

function earns(catalog: Catalog, card: Card): CardPill {
  if (
    card.base_rate === 0 &&
    card.rules.length === 0 &&
    card.milestones.length === 0
  )
    return { kind: 'none', text: 'No rewards' }
  if (card.only_at) {
    const at =
      catalog.perks?.brand_only?.find((b) => b.currency === card.currency)
        ?.name ??
      listed(
        card.only_at.map((id) => merchantOf(catalog, id)?.name ?? id),
        'or',
      )
    return { kind: 'store', text: `Only at ${at}` }
  }
  const program = programsOf(catalog).get(card.currency)
  return program === undefined
    ? { kind: 'cash', text: 'Cash back' }
    : { kind: program.kind, text: program.says }
}

// "$95 a year", "$0, then $95 a year" when the first year's differs, "No
// annual fee", or null with none on file.
function feePill(card: Card): string | null {
  const { annual_fee: fee, first_year_fee: first } = card
  if (fee === undefined) return null
  if (fee === 0) return NO_FEE_FILTER
  const year = `${wholeDollars(fee)} a year`
  return first === undefined || first === fee
    ? year
    : `${wholeDollars(first)}, then ${year}`
}

// "Costco members", for a card only they can have.
export function membersText(catalog: Catalog, id: string): string {
  const said = catalog.perks?.card_pills?.members.find(
    (m) => m.membership === id,
  )?.text
  if (said !== undefined) return said
  const name = membership(catalog, id)?.name ?? id
  return / membership$/.test(name)
    ? name.replace(/ membership$/, ' members')
    : `Needs ${name}`
}

// A card's pills in order, three at most. `name` is the name shown above
// them: a business card says so only when that name doesn't.
export function cardPills(
  catalog: Catalog,
  card: Card,
  name: string = card.short_name ?? shortCardName(card.name),
): CardPill[] {
  const fee = feePill(card)
  const note =
    card.requires_membership !== undefined
      ? membersText(catalog, card.requires_membership)
      : card.business && !/\b(business|biz)\b/i.test(name)
        ? 'Business'
        : null
  return [
    earns(catalog, card),
    ...(fee === null ? [] : [{ kind: 'fee' as const, text: fee }]),
    ...(note === null ? [] : [{ kind: 'note' as const, text: note }]),
  ]
}
