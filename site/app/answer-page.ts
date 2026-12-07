import { BILL_CATEGORIES } from '../../src/engine/bills.ts'
import type { RankedCard, Recommendation } from '../../src/engine/types.ts'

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
