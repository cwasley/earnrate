// The site's short form of cell phone protection and rental car coverage:
// a label and the terms as a compact line, the engine's full sentence one
// tap away. The CLI and MCP answers keep the sentence (src/engine/protections.ts).
import type { Coverage, ProtectionKind } from '../src/engine/protections.ts'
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
