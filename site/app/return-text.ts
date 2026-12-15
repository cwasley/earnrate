import {
  EVERYDAY_PURCHASES,
  type CheatSheetRow,
} from '../../src/engine/cheat-sheet.ts'
import { dollarsAndCents, pct, rankedFigure } from '../../src/engine/text.ts'

const costs = (n: number) => Math.round(n * 100) < 0

// A card's return, with one below zero (abroad, once its foreign fee is
// taken) said in words as the iPhone app says it: "Costs 1.5%".
export const returnText = (n: number) =>
  costs(n) ? `Costs ${pct(-n)}` : pct(n)

// A held card's return in a row, with rewards spendable only at another
// brand said as "1.5% · REI only" in place of "0%".
export const rowReturnText = (n: number, brandOnly?: { short: string }) =>
  rankedFigure(n, brandOnly, returnText)

// `data-cost` on a row's whole-dollar figure that reads "Costs $40", so it
// isn't shown in the reward color.
export const costMark = (n: number) => (Math.round(n) < 0 ? '' : undefined)

// `data-cost` on a return that `returnText` says as "Costs 1.5%".
export const returnCostMark = (n: number) => (costs(n) ? '' : undefined)

// "It costs 1% here, about $0.50": the verdict's second sentence for a pick
// that costs money here. A credit in the figure keeps the engine's wording.
export function costVerdict(
  n: number,
  earned: number | null,
  creditDollars: number | null,
): string | null {
  if (!costs(n) || creditDollars) return null
  const about =
    earned === null ? '' : `, about ${dollarsAndCents(Math.abs(earned))}`
  return `It costs ${pct(-n)} here${about}`
}

// An answer row's warning, without the engine's repeat of a cost the row's
// figure already says: "…fee here, so it costs 1%." ends at "here."
export const rowWarning = (w: string, n: number) =>
  costs(n) ? w.replace(/, so it (?:nets −|costs )[\d.]+%\.$/, '.') : w

// A cheat sheet row's note, left off when the row's figure is a cost: the
// engine's note says the same with a minus ("so it nets −1%"), and the
// Abroad label links to cards with no foreign fee.
export function sheetNote(
  row: CheatSheetRow | Pick<CheatSheetRow, 'note' | 'effectiveReturnPct'>,
): string | null {
  if (row.effectiveReturnPct === null) return row.note
  if (costs(row.effectiveReturnPct)) return null
  if (
    'cardId' in row &&
    row.cardId !== null &&
    !row.via &&
    EVERYDAY_PURCHASES.some(
      (item) => 'travel' in item && item.travel && item.label === row.label,
    ) &&
    !row.note?.includes('Booked direct.')
  )
    return row.note ? `Booked direct. ${row.note}` : 'Booked direct.'
  return row.note
}
