import { FEE_CHECK_WORDS_MAX } from '../src/engine/fee-check.ts'

// Held cards whose closed section passes FEE_CHECK_WORDS_MAX only with the
// line on credits not yet marked (`ifMarkedLine`), each at its most words,
// with none or one of its credits marked.
// The engine's own budget (`feeCheckCollapsed`) leaves that line out; a new
// card here, or a higher count, is a question for the maintainer.
export const IF_MARKED_OVER: Readonly<Record<string, number>> = {
  'amex-business-platinum': 62,
  'amex-delta-skymiles-platinum': 64,
  'amex-delta-skymiles-reserve': 65,
  'amex-platinum': 63,
  'bilt-palladium': 66,
  'capital-one-venture-x': 63,
  'capital-one-venture-x-business': 63,
  'chase-aeroplan': 65,
  'chase-sapphire-reserve': 62,
  'citi-aadvantage-executive': 66,
  'citi-aadvantage-globe': 63,
  'citi-strata-elite': 64,
}

export const closedWordsMax = (
  cardId: string,
  ifMarkedLine: string | null,
): number =>
  ifMarkedLine === null
    ? FEE_CHECK_WORDS_MAX
    : (IF_MARKED_OVER[cardId] ?? FEE_CHECK_WORDS_MAX)
