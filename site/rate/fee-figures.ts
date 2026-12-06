import { listed, wholeDollars } from '../../src/engine/text.ts'
import type { CardShare } from '../../src/engine/wallet-report.ts'

export type FeeFigure = { label: string; value: string }

// A card with an annual fee on /rate, behind its "How it adds up" tap, as
// three figures that add up: what it earns in this wallet, less its fee
// (shown as the fee, its label saying so), and its share of the headline
// figure (`cardShares`).
export function shareFigures(s: CardShare): FeeFigure[] {
  return [
    { label: 'Earns', value: wholeDollars(s.earned) },
    { label: 'Fee', value: wholeDollars(s.fee) },
    {
      label: 'Its share',
      value:
        Math.round(s.net) < 0
          ? `Costs ${wholeDollars(-s.net)}`
          : wholeDollars(s.net),
    },
  ]
}

// The one figure beside a fee card's tag: what it adds to the wallet after
// its fee (`FeeVerdict.net`), or how far short of its fee it falls, never
// with a minus.
export function feeFigure(net: number): string {
  const n = Math.round(net)
  if (n > 0) return `Adds ${wholeDollars(n)} after its fee`
  return n === 0
    ? 'About what its fee costs'
    : `${wholeDollars(-n)} short of its fee`
}

// The credits counted in what it earns: "Counts Chase Travel."
export function countedText(names: string[]): string {
  if (names.length === 0) return ''
  return `Counts ${names.length <= 3 ? listed(names) : `${String(names.length)} credits`}.`
}
