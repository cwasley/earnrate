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
    view,
    notes: view.compact.filter((line) => !shown.has(line)),
    alternatives: rec.ranked.filter((row) => row !== top),
  }
}

export function sheetConditions(row: {
  conditions: string[]
  effectiveReturnPct: number | null
  note: string | null
}) {
  return row.conditions
    .filter((line) => line === row.note || !row.note?.includes(line))
    .map((line) => rowWarning(line, row.effectiveReturnPct ?? 0))
    .join(' ')
}
