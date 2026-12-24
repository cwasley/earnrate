// What an answer or page says of a card nobody can apply for. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { shortDate } from './text.ts'

// "Citi stopped taking applications for it on May 28, 2026", with no full
// stop. The day is given only when the issuer's own words for it are quoted
// (evidence rule `applications_closed`). Null for a card still open.
export function closedText(catalog: Catalog, card: Card): string | null {
  if (card.applications_closed === undefined) return null
  const issuer =
    catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer
  return card.evidence.some((e) => e.rule === 'applications_closed')
    ? `${issuer} stopped taking applications for it on ${shortDate(card.applications_closed)}`
    : `${issuer} no longer takes applications for it`
}
