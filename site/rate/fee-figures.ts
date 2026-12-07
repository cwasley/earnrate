import { listed, wholeDollars, type Voice } from '../../src/engine/text.ts'
import type { CardShare, FeeVerdict } from '../../src/engine/wallet-report.ts'

// `after` follows the value in plain type: "$216" then "of that".
export type FeeFigure = { label: string; value: string; after?: string }

// A card with an annual fee on /rate, behind its "How it adds up" tap: what
// it earns in this wallet, its fee (shown as the fee, its label saying so),
// and how much of that the other cards would earn without it, so the three
// come to the figure beside its tag (`feeFigure`). A card held alone, or
// one with no verdict, shows its share of the headline (`cardShares`)
// instead; with the verdict still coming, it shows the first two.
export function shareFigures(
  s: CardShare,
  v?: FeeVerdict | null,
  voice: Voice = 'you',
): FeeFigure[] {
  const figures = [
    { label: 'Earns', value: wholeDollars(s.earned) },
    { label: 'Fee', value: wholeDollars(s.fee) },
  ]
  if (v === undefined) return figures
  if (v === null || v.alone)
    return [
      ...figures,
      {
        label: 'Its share',
        value:
          Math.round(s.net) < 0
            ? `Costs ${wholeDollars(-s.net)}`
            : wholeDollars(s.net),
      },
    ]
  const kept = otherCardsEarn(s, v)
  return [
    ...figures,
    {
      label:
        voice === 'you'
          ? 'Your other cards would earn'
          : 'The other cards would earn',
      value: kept > 0 ? wholeDollars(kept) : 'None',
      after: 'of that',
    },
  ]
}

// Its earnings less its fee and what it adds after its fee, in whole
// dollars, so the figures shown add up to the one beside its tag.
export function otherCardsEarn(s: CardShare, v: FeeVerdict): number {
  return s.earned - s.fee - Math.round(v.net)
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
