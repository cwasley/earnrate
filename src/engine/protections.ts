// Cell phone protection and rental car coverage (data/protections.yaml),
// for a phone bill or a car rental. The pick stays the card that earns the
// most: an answer says in one sentence what paying with the covered card
// instead gives up, and only among cards that earn exactly the same does
// the covered one come first (`coverRanks`, `byEarning` in compare.ts). A
// card with no entry has none on file, which isn't the same as none: no
// line says a card lacks it, except where its bank's own words leave the
// rental's country out (`notCovered`).
import type { Catalog } from '../schema/catalog.ts'
import { findMerchant } from '../merchants/resolve.ts'
import type { CarRentalCoverage } from '../schema/protections.ts'
import type { MerchantResolution } from './types.ts'
import { EPSILON, HALF_CENT } from './compare.ts'
import { countryOf, isUsTerritory } from './countries.ts'
import {
  costsBelowZero,
  dollarsAndCents,
  earnsWords,
  listed,
  money,
  pct,
  possessive,
  returnWords,
  roundCents,
  USE_CARD,
} from './text.ts'

export type ProtectionKind = 'cell_phone' | 'car_rental'
export type Coverage = 'primary' | 'secondary'

const CATEGORY: Record<ProtectionKind, string> = {
  cell_phone: 'phone',
  car_rental: 'travel.car_rental',
}

export type ProtectionNote = {
  kind: ProtectionKind
  coverage: Coverage | null // rental cars only, when the bank says
  cards: {
    cardId: string
    coverage: Coverage | null // this card's own; rental cars only
    max: number | null // dollars per claim
    deductible: number | null
    claims: number | null // per 12 months
  }[]
  // In an answer that picked a card, when the card the line names isn't the
  // pick: that card, and the dollars it earns less than the pick on this
  // purchase (negative when more, null with no amount).
  trade: { cardId: string; less: number | null } | null
  // A rental outside the U.S. where the places on file don't settle whether
  // this card covers it: `text` says to check the bank's guide, and `cards`
  // stays empty so nothing reads the card as covered.
  check?: string
  text: string
  // An answer's line in the pieces a page places apart: the sentence that
  // names the covered card, any trade and the cap, then what the coverage
  // means and needs. `text` adds the pick's own coverage before them and
  // the issuer's note: between them when it names places left out, else
  // after.
  lead?: string
  how?: string
}

// `pct`: what the card earns on this purchase, when the answer ranked it.
type Named = { cardId: string; name: string; pct?: number }
// A phone's entry has no coverage or note.
type Entry = CarRentalCoverage

// The protection a purchase in this category can use, if any.
export function protectionFor(category: string): ProtectionKind | null {
  for (const [kind, id] of Object.entries(CATEGORY) as [
    ProtectionKind,
    string,
  ][])
    if (category === id || category.startsWith(`${id}.`)) return kind
  return null
}

// Whether a car rental here is at a car rental company in earnrate's
// merchant data, or asked about as a kind of purchase. An unknown place
// that only resolves to car rentals (a caller's category, a guess) keeps
// car rental rates, but coverage is named, and settles ties, only here:
// a place renting motorcycles, trucks or exotic cars can look the same.
export function rentalCompany(
  catalog: Catalog,
  merchant: Pick<MerchantResolution, 'merchantId' | 'source'>,
): boolean {
  if (merchant.source === 'category') return true
  const known =
    merchant.merchantId === null
      ? undefined
      : findMerchant(catalog, merchant.merchantId)
  return known !== undefined && protectionFor(known.category) === 'car_rental'
}

// The category to look up protections for at this merchant: its own,
// except a car rental at a place `rentalCompany` doesn't know, which has
// none.
export function protectionCategory(
  catalog: Catalog,
  merchant: Pick<MerchantResolution, 'merchantId' | 'source' | 'category'>,
): string {
  return protectionFor(merchant.category) === 'car_rental' &&
    !rentalCompany(catalog, merchant)
    ? 'other'
    : merchant.category
}

function entriesFor(catalog: Catalog, kind: ProtectionKind): Entry[] {
  const p = catalog.protections
  if (!p) return []
  return kind === 'cell_phone' ? p.cell_phone : p.car_rental
}

// Abroad with no country earnrate can name: recommend.ts's ABROAD, or a code
// that isn't a country's own (UK, XI, EL), which could be a place left out.
const unnamedPlace = (country: string) =>
  countryOf(country) === null && !isUsTerritory(country)

// Whether a rental coverage holds in `country` by the places on file, or
// 'check' when they don't settle it: a blank is not worldwide. Abroad with
// no country named, one that leaves places out holds only if its note says
// which, and never if it leaves out part of a country.
function holdsIn(e: Entry, country: string): 'yes' | 'no' | 'check' {
  const at = country.toUpperCase()
  if (e.not_in?.includes(at)) return 'no'
  if (at === 'US') return 'yes'
  if (e.geography === 'us_only') return 'no'
  if (e.geography === 'worldwide') return 'yes'
  if (e.not_in === undefined || e.not_in_part?.includes(at)) return 'check'
  return unnamedPlace(at) &&
    (e.not_in_part !== undefined ||
      e.note === undefined ||
      e.note_geography === 'us_only')
    ? 'check'
    : 'yes'
}

export const coversIn = (e: Entry, country: string): boolean =>
  holdsIn(e, country) === 'yes'

// The entries for a purchase in this category and country. A phone's have
// no places.
function entriesAt(
  catalog: Catalog,
  kind: ProtectionKind,
  country: string,
): Entry[] {
  const entries = entriesFor(catalog, kind)
  return kind === 'cell_phone'
    ? entries
    : entries.filter((e) => coversIn(e, country))
}

// Abroad with no country named, the places a card's rental coverage leaves
// out, in its note's words.
export function placesLeftOut(
  catalog: Catalog,
  cardId: string,
  country: string,
): string | null {
  const e = entriesFor(catalog, 'car_rental').find((x) => x.card === cardId)
  return unnamedPlace(country) && e?.not_in !== undefined
    ? (e.note ?? null)
    : null
}

export const checkGuideText = (name: string): string =>
  `Check the bank's guide before relying on ${name} for rental car coverage there.`

// With none of the person's cards known to cover a rental there: the one to
// check, the pick first, then the strongest coverage and the best earner.
function checkFirst(
  catalog: Catalog,
  cards: Named[],
  country: string,
  pick: string | null,
): ProtectionNote[] {
  const entries = entriesFor(catalog, 'car_rental').filter(
    (e) => holdsIn(e, country) === 'check',
  )
  const [first] = cards
    .flatMap((c) => {
      const e = entries.find((x) => x.card === c.cardId)
      return e ? [{ ...c, e }] : []
    })
    .sort(
      (a, b) =>
        Number(b.cardId === pick) - Number(a.cardId === pick) ||
        coverRank('car_rental', a.e) - coverRank('car_rental', b.e) ||
        (b.pct ?? -Infinity) - (a.pct ?? -Infinity),
    )
  if (!first) return notCovered(catalog, cards, country)
  const text = checkGuideText(first.name)
  return [
    {
      kind: 'car_rental',
      coverage: null,
      cards: [],
      trade: null,
      check: first.cardId,
      text,
      lead: text,
    },
  ]
}

// With none to check either: the person's cards whose bank leaves this
// country out by name (`not_in`). U.S.-only terms aren't that.
function notCovered(
  catalog: Catalog,
  cards: Named[],
  country: string,
): ProtectionNote[] {
  const out = entriesFor(catalog, 'car_rental').filter((e) =>
    e.not_in?.includes(country.toUpperCase()),
  )
  const names = cards
    .filter((c) => out.some((e) => e.card === c.cardId))
    .map((c) => c.name)
  if (names.length === 0) return []
  const text = `${namedCards(names)} ${names.length === 1 ? "doesn't" : "don't"} cover rental cars there.`
  return [
    {
      kind: 'car_rental',
      coverage: null,
      cards: [],
      trade: null,
      text,
      lead: text,
    },
  ]
}

const cardTerms = (e: Entry): ProtectionNote['cards'][number] => ({
  cardId: e.card,
  coverage: e.coverage ?? null,
  max: e.max ?? null,
  deductible: e.deductible ?? null,
  claims: e.claims ?? null,
})

// "up to $800 a claim, $50 deductible, up to 2 claims in 12 months"; a
// rental's maximum is for the car, "up to $60,000".
function termsText(kind: ProtectionKind, e: Entry): string {
  const max = kind === 'cell_phone' ? ' a claim' : ''
  const parts = [
    ...(e.max === undefined ? [] : [`up to ${money(e.max)}${max}`]),
    ...(e.deductible === undefined
      ? []
      : [
          e.deductible === 0
            ? 'no deductible'
            : `${money(e.deductible)} deductible`,
        ]),
    ...(e.claims === undefined
      ? []
      : [
          `up to ${String(e.claims)} ${e.claims === 1 ? 'claim' : 'claims'} in 12 months`,
        ]),
  ]
  return parts.length === 0 ? '' : `: ${parts.join(', ')}`
}

// A rental coverage whose type the issuer's terms leave out: said this way,
// never as no coverage.
export const UNSAID_COVERAGE =
  "its terms on file don't say primary or secondary"

export const COVERAGE_PAYS: Record<Coverage, string> = {
  primary: 'it pays before your own car insurance',
  secondary: 'it pays after your own car insurance',
}

const RENTAL_NEEDS =
  "pay for the whole rental with the card and decline the rental company's collision waiver"

// What the cover needs, as the end of "when you …".
export const PROTECTION_NEEDS: Record<ProtectionKind, string> = {
  cell_phone: 'pay the monthly phone bill with the card',
  car_rental: RENTAL_NEEDS,
}

// The issuer's own note, unless it holds only in the U.S. and the rental
// is elsewhere. With no country (a card page), every note.
const noteFor = (e: Entry, country: string | undefined): string =>
  e.note === undefined ||
  (e.note_geography === 'us_only' &&
    country !== undefined &&
    country.toUpperCase() !== 'US')
    ? ''
    : ` ${e.note}`

function cardLine(
  kind: ProtectionKind,
  name: string,
  e: Entry,
  country?: string,
): string {
  const note = noteFor(e, country)
  if (kind === 'cell_phone')
    return `Pay the monthly phone bill with ${name} to get its cell phone protection${termsText(kind, e)}.${note}`
  const what =
    e.coverage === undefined
      ? `${name} has rental car coverage`
      : `${possessive(name)} rental car coverage is ${e.coverage} (${COVERAGE_PAYS[e.coverage]})`
  return `${what} when you ${RENTAL_NEEDS.replace('the card', 'it')}${termsText(kind, e)}.${note}`
}

// Primary rental coverage before secondary before unsaid; any phone
// protection alike.
const COVERAGE_ORDER = { primary: 0, secondary: 1 } as const
const coverRank = (kind: ProtectionKind, e: Entry) =>
  kind === 'car_rental'
    ? e.coverage === undefined
      ? 2
      : COVERAGE_ORDER[e.coverage]
    : 0

// What the cover needs, as its own sentence after the one that names it.
const NEEDS: Record<ProtectionKind, string> = {
  cell_phone: 'Pay the monthly bill with it.',
  car_rental:
    "Pay for the whole rental with it and decline the counter's collision waiver.",
}

// "cell phone protection", "primary rental car coverage"
const coverName = (kind: ProtectionKind, e: Entry): string =>
  kind === 'cell_phone'
    ? 'cell phone protection'
    : `${e.coverage === undefined ? '' : `${e.coverage} `}rental car coverage`

// The cover and its cap, "cell phone protection, up to $800 a claim with a
// $50 deductible.", and apart from it what primary or secondary means and
// what the cover needs, each a short sentence: "Pay the monthly bill with
// it." The claims limit stays in the note's `cards`, for the fine print.
function coverWords(
  kind: ProtectionKind,
  e: Entry,
): { lead: string; how: string } {
  const deductible =
    e.deductible === undefined
      ? ''
      : e.deductible === 0
        ? 'no deductible'
        : `a ${money(e.deductible)} deductible`
  const cap =
    e.max === undefined
      ? deductible === ''
        ? ''
        : ` with ${deductible}`
      : `, up to ${money(e.max)}${
          kind === 'cell_phone'
            ? ` a claim${deductible === '' ? '' : ` with ${deductible}`}`
            : ''
        }`
  const pays =
    kind === 'car_rental' && e.coverage !== undefined
      ? `It pays ${e.coverage === 'primary' ? 'before' : 'after'} your own car insurance. `
      : ''
  return {
    lead: `${coverName(kind, e)}${cap}.`,
    how: `${pays}${NEEDS[kind]}`,
  }
}

// What paying with the covered card instead of the pick gives up: dollars
// on this purchase (on a bill, `per` its period: " a year"), or the two
// rates with no amount.
function tradeWords(
  pick: Named,
  best: Named,
  amount: number | null,
  per: string,
): { less: number | null; words: string } {
  if (pick.pct === undefined || best.pct === undefined)
    return { less: null, words: '' }
  const gap = pick.pct - best.pct
  if (amount === null) {
    const pickCosts = costsBelowZero(pick.pct)
    const theirs =
      costsBelowZero(best.pct) === pickCosts
        ? pct(Math.abs(pick.pct))
        : `the ${pct(Math.abs(pick.pct))} ${pick.name} ${pickCosts ? 'costs' : 'earns'}`
    return {
      less: null,
      words:
        Math.abs(gap) <= EPSILON
          ? 'earns the same and '
          : `${earnsWords(best.pct)} here, not ${theirs}, and `,
    }
  }
  const less = roundCents((amount * gap) / 100) + 0
  return {
    less,
    words:
      Math.abs(less) < HALF_CENT
        ? 'earns the same and '
        : `earns ${dollarsAndCents(Math.abs(less))} ${less > 0 ? 'less' : 'more'}${per} and `,
  }
}

// The person's cards that carry the protection this purchase can use where
// it's made, in one line: the covered card to use (the pick when it has
// cover of its own, unless another card's rental coverage is primary and
// the pick's isn't; else the strongest coverage, and of those the card that
// earns the most), the facts that decide it and what it needs. With `pick`,
// the answer's pick, a line about another card says what using it instead
// gives up (`trade`). `cards` lists every covered card, the named one
// first, each with its own terms. With `yearly`, `amount` is a year of a
// bill, and the trade says so.
export function heldProtections(
  catalog: Catalog,
  category: string,
  cards: Named[],
  {
    country = 'US',
    pick = null,
    amount = null,
    yearly = false,
  }: {
    country?: string
    pick?: string | null
    amount?: number | null
    yearly?: boolean
  } = {},
): ProtectionNote[] {
  const kind = protectionFor(category)
  if (kind === null) return []
  const entries = entriesAt(catalog, kind, country)
  const held = cards
    .flatMap((c) => {
      const e = entries.find((x) => x.card === c.cardId)
      return e ? [{ ...c, e }] : []
    })
    .sort(
      (a, b) =>
        coverRank(kind, a.e) - coverRank(kind, b.e) ||
        Number(b.cardId === pick) - Number(a.cardId === pick) ||
        (b.pct ?? -Infinity) - (a.pct ?? -Infinity),
    )
  const [best] = held
  if (!best)
    return kind === 'car_rental'
      ? checkFirst(catalog, cards, country, pick)
      : []
  const picked = cards.find((c) => c.cardId === pick)
  const own = held.find((h) => h.cardId === pick)
  // A covered pick is traded only for primary rental coverage it lacks.
  const named =
    own !== undefined &&
    !(
      kind === 'car_rental' &&
      best.e.coverage === 'primary' &&
      own.e.coverage !== 'primary'
    )
      ? own
      : best
  const cover = coverWords(kind, named.e)
  const other = picked !== undefined && picked.cardId !== named.cardId
  const { less, words } = other
    ? tradeWords(picked, named, amount, yearly ? ' a year' : '')
    : { less: null, words: '' }
  const ownLine =
    !other || own === undefined
      ? ''
      : own.e.coverage === 'secondary'
        ? `${possessive(own.name)} own rental car coverage is secondary. `
        : `${own.name} has rental car coverage of its own, but ${UNSAID_COVERAGE}. `
  const note = noteFor(named.e, country)
  const needs =
    named.e.not_in === undefined
      ? ` ${cover.how}${note}`
      : `${note} ${cover.how}`
  const lead = `${other ? `Paying with ${named.name} instead ${words}` : `${named.name} `}comes with ${cover.lead}`
  return [
    {
      kind,
      coverage: named.e.coverage ?? null,
      cards: [named, ...held.filter((h) => h !== named)].map((h) =>
        cardTerms(h.e),
      ),
      trade: other ? { cardId: named.cardId, less } : null,
      text: `${ownLine}${lead}${needs}`,
      lead,
      how: cover.how,
    },
  ]
}

// For cards that earn exactly the same on a purchase a protection applies
// to: how well each card with one on file is covered where the purchase is
// made, lower first (primary rental coverage, secondary, unsaid; any phone
// protection alike). A card with none there isn't in it. Empty for any
// other purchase, so no other tie moves.
export function coverRanks(
  catalog: Catalog,
  category: string,
  country = 'US',
): Map<string, number> {
  const kind = protectionFor(category)
  if (kind === null) return new Map()
  return new Map(
    entriesAt(catalog, kind, country).map((e) => [e.card, coverRank(kind, e)]),
  )
}

// Why a covered card won such a tie over the cards it tied with, saying
// only what's on file: "because it comes with secondary rental car
// coverage" when none of them has any, "because its rental car coverage is
// primary" when theirs isn't, else null (secondary over a type not on file
// separates nothing a person can rely on).
export function coverReason(
  catalog: Catalog,
  category: string,
  cardId: string,
  tiedIds: string[],
  country = 'US',
): string | null {
  const kind = protectionFor(category)
  if (kind === null) return null
  const entries = entriesAt(catalog, kind, country)
  const e = entries.find((x) => x.card === cardId)
  if (!e) return null
  const others = entries.filter((x) => tiedIds.includes(x.card))
  if (others.length === 0) return `because it comes with ${coverName(kind, e)}`
  return kind === 'car_rental' &&
    e.coverage === 'primary' &&
    others.every((o) => o.coverage !== 'primary')
    ? 'because its rental car coverage is primary'
    : null
}

// A card's own protections, for its card page: one line each, with the
// issuer's quotes.
export function cardProtections(
  catalog: Catalog,
  cardId: string,
  name: string,
): {
  kind: ProtectionKind
  text: string
  evidence: { url: string; quote: string }[]
}[] {
  return (['cell_phone', 'car_rental'] as const).flatMap((kind) => {
    const e = entriesFor(catalog, kind).find((x) => x.card === cardId)
    return e
      ? [{ kind, text: cardLine(kind, name, e), evidence: e.evidence }]
      : []
  })
}

// A store nudge at a rental counter: the card to pay with for its rental
// car coverage in `country` (primary before secondary before unsaid, the
// best earner among equals, so `cards` come ranked), what the coverage
// needs, the issuer's own condition, and, when `pick` earns more there,
// what paying with it trades. A note on where it covers is left out: the
// nudge comes only where it does. Null when none of the cards covers a
// rental there.
export function counterCoverage(
  catalog: Catalog,
  cards: (Named & { pct: number })[],
  country: string,
  pick: (Named & { pct: number }) | null,
): { cardId: string; text: string } | null {
  const entries = entriesAt(catalog, 'car_rental', country)
  const [best] = cards
    .flatMap((c) => {
      const e = entries.find((x) => x.card === c.cardId)
      return e ? [{ ...c, e }] : []
    })
    .sort((a, b) => coverRank('car_rental', a.e) - coverRank('car_rental', b.e))
  if (!best) return null
  const { e } = best
  const what =
    e.coverage === undefined
      ? 'rental car coverage'
      : `${e.coverage} rental car coverage`
  const note =
    e.not_in === undefined && e.geography !== 'us_only'
      ? noteFor(e, country)
      : ''
  const trade =
    pick !== null &&
    pick.cardId !== best.cardId &&
    pick.pct > best.pct + EPSILON
      ? ` It ${earnsWords(best.pct)} here, ${pick.name} ${returnWords(pick.pct)}.`
      : ''
  return {
    cardId: best.cardId,
    text: `${USE_CARD} ${best.name} for its ${what}. ${NEEDS.car_rental}${note}${trade}`,
  }
}

// "Amex Platinum, Ink Business Preferred and 3 more cards"
function namedCards(names: string[]): string {
  return names.length <= 5
    ? listed(names)
    : `${names.slice(0, 4).join(', ')} and ${String(names.length - 4)} more cards`
}

// Every card that carries it where the purchase is made, in the order given
// (the ranking), one line per kind of coverage: primary rental coverage
// apart from secondary. These lines carry no card's note, so abroad with no
// country named a card that leaves places out isn't in them.
export function catalogProtections(
  catalog: Catalog,
  category: string,
  cards: Named[],
  country = 'US',
): ProtectionNote[] {
  const kind = protectionFor(category)
  if (kind === null) return []
  const entries = entriesAt(catalog, kind, country).filter(
    (e) => e.not_in === undefined || !unnamedPlace(country),
  )
  const found = cards.flatMap((c) => {
    const e = entries.find((x) => x.card === c.cardId)
    return e ? [{ ...c, e }] : []
  })
  if (kind === 'cell_phone') {
    if (found.length === 0) return []
    return [
      {
        kind,
        coverage: null,
        cards: found.map((f) => cardTerms(f.e)),
        trade: null,
        text: `Cell phone protection comes with ${namedCards(found.map((f) => f.name))} when you ${PROTECTION_NEEDS.cell_phone}.`,
      },
    ]
  }
  return (['primary', 'secondary', null] as const).flatMap((coverage) => {
    const group = found.filter((f) => (f.e.coverage ?? null) === coverage)
    if (group.length === 0) return []
    const what =
      coverage === null
        ? 'Rental car coverage'
        : `${coverage === 'primary' ? 'Primary' : 'Secondary'} rental car coverage (${COVERAGE_PAYS[coverage]})`
    return [
      {
        kind,
        coverage,
        cards: group.map((f) => cardTerms(f.e)),
        trade: null,
        text: `${what} comes with ${namedCards(group.map((f) => f.name))} when you ${RENTAL_NEEDS}.`,
      },
    ]
  })
}
