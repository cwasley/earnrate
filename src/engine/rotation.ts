import type { Card } from '../schema/card.ts'
import { periodKey } from './periods.ts'
import { periodKeyWords, possessive } from './text.ts'

// The period of the card's rotating categories that `date` falls in, when no
// rule in the data covers it yet; null when it's covered or the card doesn't
// rotate.
export function rotationGap(card: Card, date: string): string | null {
  for (const cap of card.caps) {
    if (!cap.rotating || cap.period === 'cardmember_year') continue
    const covered = card.rules.some(
      (r) =>
        r.cap === cap.id &&
        (r.valid_from ?? '') <= date &&
        date <= (r.valid_to ?? ''),
    )
    if (!covered) return periodKey(cap.period, date, null)
  }
  return null
}

// The gap as answers tell it: only to the card's holders (a saved wallet or
// cards named for the answer) and in answers about the card itself. An
// every-card answer leaves it out: the issuer hasn't announced the period
// yet, so there's nothing for anyone else to do.
export function heldRotationGap(
  card: Card,
  date: string,
  held: readonly string[],
): string | null {
  return held.includes(card.id) ? rotationGap(card, date) : null
}

// What answers say about a gap: "Freedom Flex's rotating categories for
// Q2 2027 aren't in earnrate's data yet. ..."
export const rotationGapText = (
  name: string,
  gap: string,
  issuer = 'the issuer',
) =>
  `${possessive(name)} rotating categories for ${periodKeyWords(gap)} aren't in earnrate's data yet. An earnrate update adds them once ${issuer} announces them.`
