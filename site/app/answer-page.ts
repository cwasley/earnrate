import { BILL_CATEGORIES } from '../../src/engine/bills.ts'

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
