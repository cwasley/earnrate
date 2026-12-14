import { FEE_CHECK_WORDS_MAX } from '../src/engine/fee-check.ts'

// Held cards whose closed section passes FEE_CHECK_WORDS_MAX only with the
// line on credits not yet marked (`ifMarkedLine`), each at its most words,
// with none or one of its credits marked.
// The engine's own budget (`feeCheckCollapsed`) leaves that line out; a new
// card here, or a higher count, is a question for the maintainer.
export const IF_MARKED_OVER: Readonly<Record<string, number>> = {
  'amex-business-platinum': 61,
  'amex-delta-skymiles-platinum': 63,
  'amex-delta-skymiles-platinum-business': 64,
  'amex-delta-skymiles-reserve': 64,
  'amex-delta-skymiles-reserve-business': 64,
  'amex-marriott-bonvoy-brilliant': 61,
  'amex-platinum': 62,
  'bilt-palladium': 65,
  'capital-one-venture-x': 62,
  'capital-one-venture-x-business': 62,
  'chase-aeroplan': 66,
  'chase-sapphire-reserve': 61,
  'citi-aadvantage-executive': 65,
  'citi-aadvantage-globe': 62,
  'citi-strata-elite': 63,
}

export const closedWordsMax = (
  cardId: string,
  ifMarkedLine: string | null,
): number =>
  ifMarkedLine === null
    ? FEE_CHECK_WORDS_MAX
    : (IF_MARKED_OVER[cardId] ?? FEE_CHECK_WORDS_MAX)
