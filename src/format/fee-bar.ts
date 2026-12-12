// The fee section's bar and the words around it, drawn the same by the
// static card pages and /rate from a `FeeCheckView`. Node-free.
import type { FeeCheckPartKind, FeeCheckView } from '../engine/fee-check.ts'

export type FeeBar = {
  // Left to right, in percent of the bar's length.
  segments: { kind: FeeCheckPartKind; width: number }[]
  tick: number // where the fee falls, in percent
}

const percent = (part: number, whole: number) =>
  whole <= 0 ? 0 : Math.round((part / whole) * 1000) / 10

// The bar fills toward the fee, and past it when the card covers more: the
// longer of the two sets its length, so the tick stays inside.
export function feeBar(v: FeeCheckView): FeeBar {
  const shown = v.zero === null ? v.parts.filter((p) => p.value > 0) : []
  const length = Math.max(v.covered, v.fee)
  return {
    segments: shown.map((p) => ({
      kind: p.kind,
      width: percent(p.value, length),
    })),
    tick: percent(v.fee, length),
  }
}

// The legend's lines: with nothing covered, the one part that says so.
export function feeLegend(
  v: FeeCheckView,
): { kind: FeeCheckPartKind | 'potential'; label: string; value: number }[] {
  return [
    ...v.parts.map((p) => ({ kind: p.kind, label: p.label, value: p.value })),
    ...(v.potential === null
      ? []
      : [
          {
            kind: 'potential' as const,
            label: v.potential.label,
            value: v.potential.value,
          },
        ]),
  ]
}

// Behind a tap, the perks not among the first ones shown.
export const morePerks = (shown: number, more: number) =>
  shown === 0
    ? `${String(more)} ${more === 1 ? 'perk' : 'perks'}`
    : `and ${String(more)} more`
