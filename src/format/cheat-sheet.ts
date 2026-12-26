import type { CheatSheet } from '../engine/cheat-sheet.ts'
import { withYourText } from '../engine/memberships.ts'
import { rankedFigure } from '../engine/text.ts'
import type { Catalog } from '../schema/catalog.ts'

export function formatCheatSheet(sheet: CheatSheet, catalog: Catalog): string {
  const labelWidth = Math.max(...sheet.rows.map((r) => r.label.length))
  const cardWidth = Math.max(
    ...sheet.rows.map((r) => (r.cardName ?? 'none of your cards').length),
  )
  const lines = [
    sheet.scope === 'wallet'
      ? `Your cheat sheet for ${sheet.quarter}`
      : `The best card for each kind of purchase, ${sheet.quarter}`,
    '',
  ]
  const under = (text: string) => `  ${' '.repeat(labelWidth)}  ${text}`
  const said = new Set<string>()
  for (const row of sheet.rows) {
    lines.push(
      `  ${row.label.padEnd(labelWidth)}  ${(row.cardName ?? 'none of your cards').padEnd(cardWidth)}  ${row.effectiveReturnPct === null ? '' : rankedFigure(row.effectiveReturnPct, row.brandOnly).padStart(5)}`.trimEnd(),
    )
    // Every card's rows say it among their conditions, in the note.
    if (
      sheet.scope === 'wallet' &&
      row.membership !== null &&
      !said.has(row.membership)
    ) {
      said.add(row.membership)
      lines.push(under(withYourText(catalog, row.membership)))
    }
    if (row.note)
      lines.push(under(`${sheet.scope === 'wallet' ? '! ' : ''}${row.note}`))
  }
  if (sheet.brandOnly.length > 0) lines.push('', ...sheet.brandOnly)
  if (sheet.membersOnly.length > 0) lines.push('', ...sheet.membersOnly)
  if (sheet.notes.length > 0) lines.push('', ...sheet.notes)
  if (sheet.assumptions.length > 0) lines.push('', ...sheet.assumptions)
  return `${lines.join('\n')}\n`
}
