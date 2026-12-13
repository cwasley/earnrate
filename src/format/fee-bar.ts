// The fee section's two bars and the words around them, drawn the same by
// the static card pages and /rate from a `FeeCheckView`. Node-free.
import {
  FEE_CHECK_FEE,
  FEE_CHECK_EARNS,
  type FeeCheckPartKind,
  type FeeCheckView,
} from '../engine/fee-check.ts'
import { wholeDollars } from '../engine/text.ts'

export type FeeBarRow = { label: string; value: string }

export type FeeBar = {
  // What the card earns, left to right, in percent of the full width.
  earns: FeeBarRow & {
    segments: { kind: FeeCheckPartKind | 'potential'; width: number }[]
  }
  fee: FeeBarRow & { width: number }
}

const percent = (part: number, whole: number) =>
  whole <= 0 ? 0 : Math.round((part / whole) * 1000) / 10

// Two bars on one scale: the longer of what it earns (with a held
// card's credits not yet marked) and its fee fills the width.
export function feeBar(v: FeeCheckView): FeeBar {
  const shown = v.zero === null ? v.parts.filter((p) => p.value > 0) : []
  const potential = v.potential?.value ?? 0
  const length = Math.max(v.covered + potential, v.fee)
  return {
    earns: {
      label: FEE_CHECK_EARNS,
      value: wholeDollars(v.covered),
      segments: [
        ...shown.map((p) => ({
          kind: p.kind,
          width: percent(p.value, length),
        })),
        ...(potential > 0
          ? [{ kind: 'potential' as const, width: percent(potential, length) }]
          : []),
      ],
    },
    fee: {
      label: FEE_CHECK_FEE,
      value: wholeDollars(v.fee),
      width: percent(v.fee, length),
    },
  }
}

// The legend's lines, leaving out any that would read $0: "Earns $0" over
// the bars already says nothing is covered.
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
  ].filter((l) => Math.round(l.value) > 0)
}

// Behind a tap, the perks not among the first ones shown.
export const morePerks = (shown: number, more: number) =>
  shown === 0
    ? `${String(more)} ${more === 1 ? 'perk' : 'perks'}`
    : `and ${String(more)} more`
