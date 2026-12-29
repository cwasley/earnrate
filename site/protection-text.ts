// The site's short form of cell phone protection and rental car coverage:
// a label and the terms as a compact line, the details one tap away. The
// CLI and MCP answers keep the engine's whole sentence
// (src/engine/protections.ts).
import {
  UNSAID_COVERAGE,
  type Coverage,
  type ProtectionKind,
  type ProtectionNote,
} from '../src/engine/protections.ts'
import { money } from '../src/engine/text.ts'
import type { Catalog } from '../src/schema/catalog.ts'

type Terms = {
  max: number | null
  deductible: number | null
  claims: number | null
}

export function protectionLabel(
  kind: ProtectionKind,
  coverage: Coverage | null,
): string {
  if (kind === 'cell_phone') return 'Cell phone protection'
  if (coverage === null) return 'Rental car coverage'
  return `${coverage === 'primary' ? 'Primary' : 'Secondary'} rental car coverage`
}

// "up to $800 a claim · $50 deductible · 2 claims in 12 months"; a rental's
// maximum is for the car, "up to $60,000".
export function protectionTerms(kind: ProtectionKind, t: Terms): string {
  return [
    ...(t.max === null
      ? []
      : [`up to ${money(t.max)}${kind === 'cell_phone' ? ' a claim' : ''}`]),
    ...(t.deductible === null
      ? []
      : [
          t.deductible === 0
            ? 'no deductible'
            : `${money(t.deductible)} deductible`,
        ]),
    ...(t.claims === null
      ? []
      : [
          `${String(t.claims)} ${t.claims === 1 ? 'claim' : 'claims'} in 12 months`,
        ]),
  ].join(' · ')
}

// One card's rental car coverage, primary or secondary, when its issuer
// says which.
export function protectionCoverage(
  catalog: Catalog,
  kind: ProtectionKind,
  cardId: string,
): Coverage | null {
  if (kind !== 'car_rental') return null
  return (
    catalog.protections?.car_rental.find((e) => e.card === cardId)?.coverage ??
    null
  )
}

// The issuer's own condition on one card's coverage ("For New York
// residents it's secondary inside the U.S."), when the data has one.
export function protectionNote(
  catalog: Catalog,
  kind: ProtectionKind,
  cardId: string,
): string | null {
  if (kind !== 'car_rental') return null
  return (
    catalog.protections?.car_rental.find((e) => e.card === cardId)?.note ?? null
  )
}

// Where one card's rental car coverage holds, in a few words: the issuer's
// note when it's about places, and what to do when none are on file.
export function rentalPlaces(catalog: Catalog, cardId: string): string | null {
  const e = catalog.protections?.car_rental.find((x) => x.card === cardId)
  if (e === undefined) return null
  if (e.geography === 'worldwide') return 'Worldwide'
  return e.not_in !== undefined || e.geography === 'us_only'
    ? (e.note ?? null)
    : "Outside the U.S., check the bank's guide."
}

const SHOWN = 2

// What an answer shows of one note: the trade sentence above the line
// (`above`, when the covered card isn't the pick), the line beside the
// label, and behind its tap each fact once: what the cover means and needs
// (`how`), then each card's terms and the issuer's condition, less what the
// line or the sentence above already said. A wallet's cards can mix primary
// and secondary coverage: then the line names only the strongest, the one
// the label describes.
export function protectionShown(
  catalog: Catalog,
  p: ProtectionNote,
  shortName: (id: string) => string,
): {
  above: string | null
  line: string
  how: string | null
  items: { cardId: string; text: string }[]
} {
  const coverageOf = (cardId: string) =>
    protectionCoverage(catalog, p.kind, cardId)
  const mixed = p.cards.some((c) => coverageOf(c.cardId) !== p.coverage)
  const [first] = p.cards
  const said = p.trade !== null
  const names = `${p.cards
    .slice(0, SHOWN)
    .map((c) => shortName(c.cardId))
    .join(
      ', ',
    )}${p.cards.length > SHOWN ? ` +${String(p.cards.length - SHOWN)}` : ''}`
  const termsInLine = !said && (p.cards.length === 1 || mixed)
  const line = said
    ? mixed && first
      ? shortName(first.cardId)
      : names
    : termsInLine && first
      ? [shortName(first.cardId), protectionTerms(p.kind, first)]
          .filter((x) => x !== '')
          .join(', ')
      : names
  // The trade sentence gives the first card's cap and deductible; the line,
  // with one card or a mix, all its terms.
  const unsaid = (c: Terms, i: number): Terms =>
    i > 0
      ? c
      : termsInLine
        ? { max: null, deductible: null, claims: null }
        : said
          ? { ...c, max: null, deductible: null }
          : c
  const rows = p.cards.map((c, i) => {
    const coverage = mixed ? coverageOf(c.cardId) : null
    // In a mix, a card whose type isn't on file says so, never implying it
    // has no coverage; the label already names the first card's type.
    const name =
      mixed && coverage === null
        ? `${shortName(c.cardId)} has it, but ${UNSAID_COVERAGE}`
        : shortName(c.cardId)
    return {
      cardId: c.cardId,
      name,
      note: protectionNote(catalog, p.kind, c.cardId),
      parts: [
        ...(coverage === null || i === 0 ? [] : [coverage]),
        protectionTerms(p.kind, unsaid(c, i)),
      ].filter((x) => x !== ''),
    }
  })
  // The first card's condition, when nothing else of it is left to say,
  // follows what its cover needs rather than repeat its name in a list.
  const [head] = rows
  const folded =
    head !== undefined &&
    head.parts.length === 0 &&
    head.name === shortName(head.cardId)
  const listed = rows.slice(folded ? 1 : 0)
  // Once one line is a sentence, every line ends as one.
  const sentences = listed.some(
    (r) => r.note !== null || r.name !== shortName(r.cardId),
  )
  const items = listed.map((r) => {
    const text = `${[r.name, ...r.parts].join(' · ')}${r.note === null ? '' : `. ${r.note}`}`
    return {
      cardId: r.cardId,
      text: sentences && !text.endsWith('.') ? `${text}.` : text,
    }
  })
  const needs = p.how ?? (said ? '' : p.text)
  const note = (folded && head.note) || ''
  const how = (
    p.text.includes(`${note} ${needs}`) ? [note, needs] : [needs, note]
  )
    .filter((x) => x !== '')
    .join(' ')
  return {
    above: said ? (p.lead ?? p.text) : null,
    line,
    how: how === '' ? null : how,
    items,
  }
}
