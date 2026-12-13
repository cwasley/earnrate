import { FEE_CHECK_WORDS_MAX } from '../src/engine/fee-check.ts'

// Held cards whose closed section passes FEE_CHECK_WORDS_MAX only with the
// line on credits not yet marked (`ifMarkedLine`), each at its most words,
// with none or one of its credits marked.
// The engine's own budget (`feeCheckCollapsed`) leaves that line out; a new
// card here, or a higher count, is a question for the maintainer.
export const IF_MARKED_OVER: Readonly<Record<string, number>> = {
  'amex-business-platinum': 64,
  'amex-delta-skymiles-platinum': 66,
  'amex-delta-skymiles-reserve': 67,
  'amex-marriott-bonvoy-brilliant': 62,
  'amex-platinum': 65,
  'bilt-palladium': 68,
  'capital-one-venture-x': 65,
  'capital-one-venture-x-business': 65,
  'chase-aeroplan': 67,
  'chase-ihg-one-rewards-business': 61,
  'chase-ihg-one-rewards-premier': 61,
  'chase-ihg-one-rewards-premier-select': 61,
  'chase-sapphire-reserve': 64,
  'chase-united-club': 61,
  'citi-aadvantage-executive': 68,
  'citi-aadvantage-globe': 65,
  'citi-strata-elite': 66,
  'wells-fargo-autograph-journey': 62,
}

export const closedWordsMax = (
  cardId: string,
  ifMarkedLine: string | null,
): number =>
  ifMarkedLine === null
    ? FEE_CHECK_WORDS_MAX
    : (IF_MARKED_OVER[cardId] ?? FEE_CHECK_WORDS_MAX)
