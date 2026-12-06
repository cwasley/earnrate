import { pct } from '../../src/engine/text.ts'

// A card's return, with one below zero (abroad, once its foreign fee is
// taken) said in words as the iPhone app says it: "Costs 1.5%".
export const returnText = (n: number) =>
  Math.round(n * 100) < 0 ? `Costs ${pct(-n)}` : pct(n)

// A cheat sheet row's note, left off when the row's figure is a cost: the
// engine's note says the same with a minus ("so it nets −1%"), and the
// Abroad label links to cards with no foreign fee.
export const sheetNote = (row: {
  note: string | null
  effectiveReturnPct: number | null
}) =>
  row.effectiveReturnPct !== null &&
  Math.round(row.effectiveReturnPct * 100) < 0
    ? null
    : row.note
