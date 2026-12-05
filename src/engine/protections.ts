// Cell phone protection and rental car coverage (data/protections.yaml):
// said with an answer for a phone bill or a car rental, never ranked.
import type { Catalog } from '../schema/catalog.ts'
import type { CarRentalCoverage } from '../schema/protections.ts'
import { EPSILON } from './compare.ts'
import { listed, money, pct, possessive, USE_CARD } from './text.ts'

export type ProtectionKind = 'cell_phone' | 'car_rental'
export type Coverage = 'primary' | 'secondary'

const CATEGORY: Record<ProtectionKind, string> = {
  cell_phone: 'phone',
  car_rental: 'travel.car_rental',
}

export type ProtectionNote = {
  kind: ProtectionKind
  coverage: Coverage | null // rental cars only, when the issuer says
  cards: {
    cardId: string
    coverage: Coverage | null // this card's own; rental cars only
    max: number | null // dollars per claim
    deductible: number | null
    claims: number | null // per 12 months
  }[]
  text: string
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

function entriesFor(catalog: Catalog, kind: ProtectionKind): Entry[] {
  const p = catalog.protections
  if (!p) return []
  return kind === 'cell_phone' ? p.cell_phone : p.car_rental
}

// Whether the coverage as recorded holds for a purchase in `country`: not
// in a country the issuer leaves out, and only in the U.S. when its terms
// are stated only there. A purchase abroad with no country named (ZZ) is
// outside the U.S. but in no country left out, so its note says which.
export const coversIn = (e: Entry, country: string): boolean =>
  !(e.not_in ?? []).includes(country.toUpperCase()) &&
  (e.geography !== 'us_only' || country.toUpperCase() === 'US')

// The entries for a purchase in this category and country.
function entriesAt(
  catalog: Catalog,
  kind: ProtectionKind,
  country: string,
): Entry[] {
  return entriesFor(catalog, kind).filter((e) => coversIn(e, country))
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

const PAYS: Record<Coverage, string> = {
  primary: 'it pays before your own car insurance',
  secondary: 'it pays after your own car insurance',
}

const RENTAL_NEEDS =
  "pay for the whole rental with the card and decline the rental company's collision waiver"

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
      : `${possessive(name)} rental car coverage is ${e.coverage} (${PAYS[e.coverage]})`
  return `${what} when you ${RENTAL_NEEDS.replace('the card', 'it')}${termsText(kind, e)}.${note}`
}

// Primary coverage before secondary before unsaid; a phone's higher
// maximum first. Equal ones keep the order given.
const COVERAGE_ORDER = { primary: 0, secondary: 1 } as const
const strength = (kind: ProtectionKind, e: Entry) =>
  kind === 'car_rental'
    ? e.coverage === undefined
      ? 2
      : COVERAGE_ORDER[e.coverage]
    : -(e.max ?? 0)

// The phone line under an answer that picked a card: the pick's own
// coverage, or another card's as a trade for the pick's rate ("For cell
// phone protection, pay the bill with Amex Platinum instead (it earns 1%
// here): …").
function heldPhoneLine(
  best: Named & { e: Entry },
  pick: Named | undefined,
): string {
  const terms = termsText('cell_phone', best.e)
  if (pick?.cardId === best.cardId)
    return `${best.name} also covers your phone when you pay the monthly bill with it${terms}.`
  if (pick === undefined) return cardLine('cell_phone', best.name, best.e)
  const earns =
    best.pct === undefined
      ? ''
      : ` (it ${pick.pct !== undefined && Math.abs(pick.pct - best.pct) <= EPSILON ? 'also earns' : 'earns'} ${pct(best.pct)} here)`
  return `For cell phone protection, pay the bill with ${best.name} instead${earns}${terms}.`
}

// The person's cards that carry the protection this purchase can use where
// it's made, in one line naming the strongest (the pick when it's as strong
// as any, and for a phone whenever it has one); `cards` lists every one,
// that card first, each with its own coverage (the note's is the strongest).
// With `pick`, the answer's pick, a phone line says what using another card
// trades.
export function heldProtections(
  catalog: Catalog,
  category: string,
  cards: Named[],
  {
    country = 'US',
    pick = null,
  }: { country?: string; pick?: string | null } = {},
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
        // The pick's own phone protection is the one to name: no trade.
        (kind === 'cell_phone'
          ? Number(b.cardId === pick) - Number(a.cardId === pick)
          : 0) || strength(kind, a.e) - strength(kind, b.e),
    )
  const [best] = held
  if (!best) return []
  return [
    {
      kind,
      coverage: best.e.coverage ?? null,
      cards: held.map((h) => cardTerms(h.e)),
      text:
        kind === 'cell_phone' && pick !== null
          ? heldPhoneLine(
              best,
              cards.find((c) => c.cardId === pick),
            )
          : cardLine(kind, best.name, best.e, country),
    },
  ]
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
    .sort((a, b) => strength('car_rental', a.e) - strength('car_rental', b.e))
  if (!best) return null
  const { e } = best
  const what =
    e.coverage === undefined
      ? 'rental car coverage'
      : `${e.coverage} rental car coverage`
  const note =
    e.not_in === undefined && e.geography === undefined
      ? noteFor(e, country)
      : ''
  const trade =
    pick !== null &&
    pick.cardId !== best.cardId &&
    pick.pct > best.pct + EPSILON
      ? ` It earns ${pct(best.pct)} here, ${pick.name} ${pct(pick.pct)}.`
      : ''
  return {
    cardId: best.cardId,
    text: `${USE_CARD} ${best.name} for its ${what}: ${RENTAL_NEEDS.replace('the card', 'it')}.${note}${trade}`,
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
// apart from secondary.
export function catalogProtections(
  catalog: Catalog,
  category: string,
  cards: Named[],
  country = 'US',
): ProtectionNote[] {
  const kind = protectionFor(category)
  if (kind === null) return []
  const entries = entriesAt(catalog, kind, country)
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
        text: `Cell phone protection comes with ${namedCards(found.map((f) => f.name))} when you pay the monthly phone bill with the card.`,
      },
    ]
  }
  return (['primary', 'secondary', null] as const).flatMap((coverage) => {
    const group = found.filter((f) => (f.e.coverage ?? null) === coverage)
    if (group.length === 0) return []
    const what =
      coverage === null
        ? 'Rental car coverage'
        : `${coverage === 'primary' ? 'Primary' : 'Secondary'} rental car coverage (${PAYS[coverage]})`
    return [
      {
        kind,
        coverage,
        cards: group.map((f) => cardTerms(f.e)),
        text: `${what} comes with ${namedCards(group.map((f) => f.name))} when you ${RENTAL_NEEDS}.`,
      },
    ]
  })
}
