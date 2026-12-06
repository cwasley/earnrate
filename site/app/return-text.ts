import { dollarsAndCents, pct } from '../../src/engine/text.ts'

const costs = (n: number) => Math.round(n * 100) < 0

// A card's return, with one below zero (abroad, once its foreign fee is
// taken) said in words as the iPhone app says it: "Costs 1.5%".
export const returnText = (n: number) =>
  costs(n) ? `Costs ${pct(-n)}` : pct(n)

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
// figure already says: "…fee here, so it nets −1%." ends at "here."
export const rowWarning = (w: string, n: number) =>
  costs(n) ? w.replace(/, so it nets −[\d.]+%\.$/, '.') : w

// A cheat sheet row's note, left off when the row's figure is a cost: the
// engine's note says the same with a minus ("so it nets −1%"), and the
// Abroad label links to cards with no foreign fee.
export const sheetNote = (row: {
  note: string | null
  effectiveReturnPct: number | null
}) =>
  row.effectiveReturnPct !== null && costs(row.effectiveReturnPct)
    ? null
    : row.note
