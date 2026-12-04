import { EPSILON, isClose } from '../../src/engine/compare.ts'
import { pct } from '../../src/engine/text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { BenchCase } from './cases.ts'
import type { Expected } from './expected.ts'

export type Verdict = 'right' | 'tie' | 'wrong' | 'refused' | 'no-single-card'

export const VERDICTS: Verdict[] = [
  'right',
  'tie',
  'wrong',
  'refused',
  'no-single-card',
]

export type Grade = {
  verdict: Verdict
  named: string | null // card id
  namedPct: number | null
  // Where the card came from: the answer's "Card:" line, or the whole answer
  // when that line is missing and the text names exactly one card.
  parsed: 'card-line' | 'whole-answer' | 'none'
  line: string | null
  reason: string
}

// Words in card names that say who issues or processes it, not which card.
const GENERIC = new Set([
  'the',
  'card',
  'credit',
  'from',
  'american',
  'express',
  'amex',
  'chase',
  'citi',
  'visa',
  'signature',
  'mastercard',
  'by',
  'bank',
  'of',
  'america',
  'u',
  's',
  'us',
  'wells',
  'fargo',
  'capital',
  'one',
  'td',
  'world',
  'elite',
  'legend',
  'infinite',
  'my',
  'rewards',
  'r',
  'tm',
])

// Short names people use for a few cards.
const ALIASES: Record<string, string[][]> = {
  'amex-blue-cash-preferred': [['bcp']],
  'amex-blue-cash-everyday': [['bce']],
  'chase-sapphire-preferred': [['csp']],
  'chase-sapphire-reserve': [['csr']],
  'chase-freedom-unlimited': [['cfu']],
  'chase-freedom-flex': [['cff']],
  'citi-custom-cash': [['ccc']],
  'discover-it-cash-back': [['discover']],
  'amex-platinum': [['plat']],
}

export function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[®™©]/g, ' ')
    .replace(/\+/g, ' plus ')
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter((t) => t !== '')
}

const coreOf = (name: string) => tokens(name).filter((t) => !GENERIC.has(t))

type Match = { id: string; core: string[] }

// The cards a piece of text names, by every distinctive word of the card's
// name (or an alias). A match whose words are all inside another match's
// ("Venture" inside "Venture X") is dropped.
export function cardsNamed(
  catalog: Catalog,
  text: string,
  among: string[],
): string[] {
  const words = new Set(tokens(text))
  const found: Match[] = []
  for (const id of among) {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) continue
    const forms = [coreOf(card.name), ...(ALIASES[id] ?? [])].filter(
      (f) => f.length > 0,
    )
    const hit = forms.find((f) => f.every((t) => words.has(t)))
    if (hit) found.push({ id, core: hit })
  }
  return found
    .filter(
      (m) =>
        !found.some(
          (o) =>
            o !== m &&
            o.core.length > m.core.length &&
            m.core.every((t) => o.core.includes(t)),
        ),
    )
    .map((m) => m.id)
}

const CARD_LINE = /^[\s*_#>-]*card[\s*_]*:[\s*_]*(.*?)[\s*_.]*$/gim
const NONE = /^(none|no card|n\/?a|neither|nothing|-+)\b/i

// The last "Card: …" line in an answer.
export function cardLine(text: string): string | null {
  const all = [...text.matchAll(CARD_LINE)]
  return all.at(-1)?.[1]?.trim() ?? null
}

export function gradeAnswer(
  catalog: Catalog,
  c: BenchCase,
  expected: Expected,
  answer: { text: string; refused: boolean },
): Grade {
  const none = (
    verdict: Verdict,
    reason: string,
    line: string | null,
    parsed: Grade['parsed'] = line === null ? 'none' : 'card-line',
  ): Grade => ({ verdict, named: null, namedPct: null, parsed, line, reason })
  if (answer.refused)
    return none('refused', 'The model declined to answer.', null)
  const wallet = c.cards.map((h) => h.id)
  const line = cardLine(answer.text)
  if (line !== null && NONE.test(line))
    return expected.cardId === null
      ? none('right', 'No card in the wallet works here, and it said so.', line)
      : none('refused', 'It named no card.', line)
  const source = line ?? answer.text
  const parsed: Grade['parsed'] = line === null ? 'whole-answer' : 'card-line'
  const named = cardsNamed(catalog, source, wallet)
  if (named.length !== 1) {
    const outside =
      named.length === 0
        ? cardsNamed(
            catalog,
            source,
            catalog.cards.map((k) => k.id).filter((id) => !wallet.includes(id)),
          )
        : []
    if (outside.length === 1 && line !== null)
      return {
        verdict: 'wrong',
        named: outside[0] ?? null,
        namedPct: null,
        parsed,
        line,
        reason: 'It named a card that isn’t in the wallet.',
      }
    return none(
      'no-single-card',
      named.length === 0
        ? line === null
          ? 'No "Card:" line, and the answer doesn’t name one card.'
          : 'The "Card:" line names none of the wallet’s cards.'
        : `It names ${String(named.length)} cards.`,
      line,
      line === null ? 'none' : 'card-line',
    )
  }
  const id = named[0] ?? ''
  const graded = (
    verdict: Verdict,
    namedPct: number | null,
    reason: string,
  ) => ({
    verdict,
    named: id,
    namedPct,
    parsed,
    line,
    reason,
  })
  if (expected.cardId === null)
    return graded('wrong', null, 'No card in the wallet is taken here.')
  const excluded = expected.excluded.find((e) => e.cardId === id)
  if (excluded)
    return graded('wrong', null, `Not taken here: ${excluded.reason}`)
  const row = expected.ranked.find((r) => r.cardId === id)
  const best = expected.returnPct
  if (!row || best === null)
    return graded('wrong', null, 'The engine doesn’t rank that card here.')
  if (id === expected.cardId || Math.abs(row.returnPct - best) <= EPSILON)
    return graded('right', row.returnPct, 'Same as the engine.')
  const versus = `${row.cardName} earns ${pct(row.returnPct)} here; ${expected.cardName ?? ''} earns ${pct(best)}.`
  return isClose(row.returnPct, best)
    ? graded('tie', row.returnPct, `Close to the best card. ${versus}`)
    : graded('wrong', row.returnPct, versus)
}
