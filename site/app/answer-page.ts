import { BILL_CATEGORIES } from '../../src/engine/bills.ts'
import { answerWording, noteOnly } from '../../src/engine/recommend.ts'
import { ruleParts } from '../../src/engine/rule-text.ts'
import { shortReason } from '../../src/engine/short-reason.ts'
import {
  askedScope,
  listed,
  money,
  placeAssumption,
  shortCardName,
  shortDate,
  wholeDollars,
} from '../../src/engine/text.ts'
import type {
  MerchantResolution,
  RankedCard,
  Recommendation,
} from '../../src/engine/types.ts'
import type { Card } from '../../src/schema/card.ts'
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
    askedScope(catalog, answer.merchant),
    place !== null && answer.assumptions.includes(place) ? place : null,
  ].filter((line) => line !== null)
}

// "How this is worked out", less what the heading already says.
export function foldedAssumptions(catalog: Catalog, answer: Answer): string[] {
  const said = underHeading(catalog, answer)
  return answer.assumptions.filter((a) => !said.includes(a))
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

export function answerReason(
  catalog: Catalog,
  card: Card,
  row: RankedCard,
  today: string,
): string | null {
  const reason = shortReason(catalog, card, row, today)
  const rule = card.rules.find((r) => r.id === row.matchedRule)
  if (!rule || row.through || !rule.match.categories) return reason
  const parts = ruleParts(catalog, rule, card)
  const list = listed(parts)
  return parts.length >= 4 &&
    reason.endsWith(list) &&
    row.reasoning.some((line) => line.includes(list))
    ? null
    : reason
}

export function walletNotes(catalog: Catalog, rec: Recommendation) {
  const callouts: string[] = []
  const why: string[] = []
  const moved = new Set<string>()
  const bonus = rec.bonus
  if (bonus && bonus.cardId === rec.decision?.cardId) {
    const remaining = money(bonus.remaining)
    const date = shortDate(bonus.deadline)
    const wording = answerWording(catalog, rec)
    const goal = wording.compact.find((line) =>
      line.startsWith(
        `Spend ${remaining} more by ${date} for the welcome bonus`,
      ),
    )
    // Recommendation.notes has no tags. Keep the original if either wording changes.
    const previous = rec.notes.find(
      (line) =>
        (line.startsWith("You're behind pace on ") ||
          line.includes(
            "earns as much here as any of your cards, so it's the pick:",
          )) &&
        line.includes(`${remaining} more to spend by ${date}`),
    )
    if (bonus.stillCosts !== undefined) {
      callouts.push(bonus.stillCosts)
      moved.add(bonus.stillCosts)
    } else if (goal && previous) {
      callouts.push(goal)
      moved.add(previous)
      if (previous.startsWith("You're behind pace on ")) {
        const pace =
          bonus.daysLeft >= 7
            ? `About ${wholeDollars(bonus.remaining / (bonus.daysLeft / 7))} a week will get you there.`
            : ''
        const detail =
          bonus.costHere && wording.details.bonus ? wording.details.bonus : pace
        why.push(
          detail ? `You're behind pace. ${detail}` : "You're behind pace.",
        )
      }
    }
  }
  if (rec.merchant.category === 'travel.hotels') {
    const pick = rec.ranked.find((row) => row.cardId === rec.decision?.cardId)
    if (pick?.through) {
      const name = pick.checkoutLabel ?? shortCardName(pick.cardName)
      for (const line of rec.notes) {
        if (line.startsWith('Booked direct or at the hotel: '))
          callouts.push(line)
        else if (line.includes(` here. ${name} wins the tie `)) why.push(line)
        else continue
        moved.add(line)
      }
    }
  }
  return { callouts, notes: rec.notes.filter((line) => !moved.has(line)), why }
}
