import { activationGroup } from '../../src/engine/evaluate.ts'
import type { sheetWording } from '../../src/engine/cheat-sheet.ts'
import { BILL_CATEGORIES } from '../../src/engine/bills.ts'
import { answerWording, noteOnly } from '../../src/engine/recommend.ts'
import { bookedThroughAssumptions } from '../../src/engine/travel-sites.ts'
import {
  askedScope,
  placeAssumption,
  categoryPhrase,
} from '../../src/engine/text.ts'
import type {
  MerchantResolution,
  RankedCard,
  Recommendation,
} from '../../src/engine/types.ts'
import { rowWarning } from './return-text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// The cheat sheet's last row, spending outside the U.S.
export const ABROAD_ROW = 'Abroad'

export type AnswerPage = { href: string; label: string }

const under = (category: string, id: string) =>
  category === id || category.startsWith(`${id}.`)

// The page built for the moment an answer is about, if there is one.
export function answerPage(
  category: string,
  abroad: boolean,
): AnswerPage | null {
  if (abroad) return { href: '/abroad', label: 'Cards with no foreign fee' }
  if (BILL_CATEGORIES.some((id) => under(category, id)))
    return { href: '/bills', label: 'Which card for each bill' }
  return null
}

type Answer = Parameters<typeof noteOnly>[0] & {
  merchant: MerchantResolution
  assumptions: string[]
}

// Whether the answer was ranked outside the U.S.: the toggle, or words like
// "abroad" in the search, which leave the toggle as the person set it.
export const answeredAbroad = (
  answer: { merchant: MerchantResolution },
  toggle: boolean,
): boolean => toggle || answer.merchant.place?.abroad === true

// What's said under an answer's heading: what its asked words rank, and
// where it took the purchase to be paid when the search named a place.
// An answer that's only a note says none of it there.
export function underHeading(catalog: Catalog, answer: Answer): string[] {
  if (noteOnly(answer)) return []
  const place = placeAssumption(answer.merchant, false)
  return [
    catalog.categories.find((c) => c.id === answer.merchant.category)?.excludes
      ?.length
      ? askedScope(catalog, answer.merchant)
      : null,
    answer.merchant.source === 'llm'
      ? `Guess: ${categoryPhrase(catalog, answer.merchant.category)}. Check your statement to confirm.`
      : null,
    ...bookedThroughAssumptions(catalog, answer.merchant),
    ...answer.assumptions.filter((line) =>
      /^Assumes an (online|in-store)/.test(line),
    ),
    place !== null && answer.assumptions.includes(place) ? place : null,
  ].filter((line) => line !== null)
}

export function foldedAssumptions(catalog: Catalog, answer: Answer): string[] {
  const said = underHeading(catalog, answer)
  const scope = askedScope(catalog, answer.merchant)
  return [
    ...new Set([...answer.assumptions, ...(scope ? [scope] : [])]),
  ].filter((a) => !said.includes(a))
}

// The pick's travel-site reminder ("Only for prepaid flights booked through
// Chase Travel."), said under the verdict.
export const verdictReminder = (rec: Recommendation): string | null =>
  rec.ranked.find((r) => r.cardId === rec.decision?.cardId)?.reminder ?? null

// A row's reminder, which the pick's row leaves to the verdict.
export const rowReminder = (
  rec: Recommendation,
  row: RankedCard,
): string | null =>
  row.cardId === rec.decision?.cardId && verdictReminder(rec) !== null
    ? null
    : (row.reminder ?? null)

export function billExplanation(
  lines: string[],
  confidence: string | null,
  guess: boolean,
) {
  return {
    visible: confidence && guess ? [confidence] : [],
    why: confidence && !guess ? [...lines, confidence] : lines,
  }
}

// Rule notes are also appended to the matched rule. A warning or a
// booking instruction still belongs beside the rate even when repeated.
function visibleConditions(
  conditions: string[],
  rule: string[],
  keep: string[],
) {
  return conditions.filter(
    (line) =>
      keep.includes(line) ||
      !rule.some((text) => text !== line && text.endsWith(line)),
  )
}

export function rowConditions(
  row: RankedCard,
  conditions: string[],
  assumptions: string[],
) {
  return visibleConditions(conditions, row.reasoning, row.warnings)
    .map((line) => ('conditions' in row ? line : heldCondition(line)))
    .filter(
      (line) =>
        !(
          (line === 'Only online.' &&
            assumptions.some((a) => a.startsWith('Assumes an online'))) ||
          (line === 'Only in-store.' &&
            assumptions.some((a) => a.startsWith('Assumes an in-store')))
        ),
    )
}

export function walletRows(catalog: Catalog, rec: Recommendation) {
  const top = rec.ranked.find((row) => row.cardId === rec.decision?.cardId)
  const view = answerWording(catalog, rec)
  const shown = new Set([
    rec.creditLead?.text,
    rec.noneSpendable,
    rec.taxNet?.headline,
    ...rec.warnings,
    ...rec.protections.map((p) => p.lead ?? p.text),
    ...underHeading(catalog, rec),
    ...view.conditions,
  ])
  return {
    top,
    view: {
      ...view,
      conditions: top
        ? rowConditions(top, view.conditions, rec.assumptions).filter(
            (line) =>
              !(
                rec.creditLead &&
                top.reasoning.slice(1).includes(line) &&
                !top.warnings.includes(line)
              ),
          )
        : [],
    },
    notes: view.compact.filter((line) => !shown.has(line)),
    alternatives: rec.ranked.filter((row) => row !== top),
  }
}

// Only activated rules can win on a saved wallet.
function heldCondition(line: string) {
  return line === 'Requires activation.' ? 'Activated.' : line
}

export function sheetConditions(row: {
  rule: string[]
  conditions: string[]
  effectiveReturnPct: number | null
  note: string | null
}) {
  return visibleConditions(row.conditions, row.rule, row.note ? [row.note] : [])
    .filter((line) => line === row.note || !row.note?.includes(line))
    .map((line) => rowWarning(heldCondition(line), row.effectiveReturnPct ?? 0))
    .join(' ')
}

export function sheetNotes(
  catalog: Catalog,
  rows: ReturnType<typeof sheetWording>['rows'],
) {
  const notes = rows.map(sheetConditions)
  for (const [index, row] of rows.entries()) {
    const note = notes[index]
    if (!row.matchedRule || !note || row.note) continue
    const card = catalog.cards.find((c) => c.id === row.cardId)
    if (!card) continue
    const group = activationGroup(card, row.matchedRule)
    if (group.length < 2) continue
    let end = index
    while (end + 1 < rows.length) {
      const next = rows[end + 1]
      if (
        !next ||
        next.cardId !== row.cardId ||
        !next.matchedRule ||
        !group.includes(next.matchedRule) ||
        next.note ||
        notes[end + 1] !== notes[index]
      )
        break
      end++
    }
    if (end === index) continue
    const labels = rows
      .slice(index, end + 1)
      .map((r) => r.label)
      .join(' + ')
    notes[end] = labels + ': ' + note.replace('of spending', 'combined')
    notes.fill('', index, end)
  }
  return notes
}
