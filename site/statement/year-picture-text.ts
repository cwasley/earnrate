import { HALF_CENT } from '../../src/engine/compare.ts'
import {
  dollarsAndCents,
  listed,
  roundCents,
  shortMonth,
} from '../../src/engine/text.ts'
import type { YearRecap } from '../../src/import/year.ts'
import { monthSpan } from './check.ts'
import type { PictureText } from './picture-text.ts'

export type YearPictureText = {
  title: string
  subtitle: string
  figure: string
  caption: string
  gap: string
  rows: PictureText['rows']
  months: { label: string; value: number }[] // a letter and a bar, no amount
  notes: string[]
  link: string
}

const plural = (n: number, one: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`

// "2026" when the purchases fall in one calendar year.
export const recapYear = (recap: YearRecap) =>
  recap.from.slice(0, 4) === recap.to.slice(0, 4)
    ? recap.from.slice(0, 4)
    : null

// Every word the year picture holds. Totals and card names only, so it can
// be posted: no store, no single purchase or its day, no category, no
// month's amount, no file name.
export function yearPictureText(
  recap: YearRecap,
  usedCards: string[],
  values: string | null,
): YearPictureText {
  const gain = roundCents(recap.best - recap.earned)
  const year = recapYear(recap)
  return {
    title: year ? `My ${year} in rewards` : 'My year in rewards',
    subtitle: `${monthSpan(recap.from, recap.to)} · ${plural(recap.purchases, 'purchase')}`,
    figure: dollarsAndCents(recap.earned),
    caption:
      usedCards.length <= 2
        ? `earned on ${listed(usedCards)}`
        : 'earned on the cards I used',
    gap:
      gain > HALF_CENT
        ? `${dollarsAndCents(gain)} more with the best of my cards`
        : 'I used the best of my cards all year.',
    rows: [
      {
        label: 'What I earned',
        amount: dollarsAndCents(recap.earned),
        value: recap.earned,
        quiet: true,
      },
      {
        label: 'With the best of my cards',
        amount: dollarsAndCents(recap.best),
        value: recap.best,
        quiet: false,
      },
    ],
    months: recap.months.map((m) => ({
      label: shortMonth(m.month).charAt(0),
      value: m.earned,
    })),
    notes: [
      "Before annual fees. Credits and bonuses aren't counted.",
      ...(values ? [values] : []),
    ],
    link: 'earnrate.dev/statement',
  }
}
