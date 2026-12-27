import { pickPeriod } from '../../src/engine/link-codes.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { cards } from './format.ts'

// The day a card's picks counted from when a choice's last chip was turned
// off: picked again, even after its Settings were closed, it counts from it
// too. Kept while the page is open and never saved: card id → choice id → day.
const cleared = new Map<string, Map<string, string>>()

export function noteCleared(cardId: string, choiceId: string, day: string) {
  cleared.set(
    cardId,
    (cleared.get(cardId) ?? new Map<string, string>()).set(choiceId, day),
  )
}

// A day that has come changes nothing: picks made from then on count at once.
export function clearedStarts(
  cardId: string,
  today: string,
): { pickStarts?: Record<string, string> } {
  const days = [...(cleared.get(cardId) ?? [])].filter(([, day]) => day > today)
  return days.length > 0 ? { pickStarts: Object.fromEntries(days) } : {}
}

export function forgetCleared() {
  cleared.clear()
}

// The wallet now shown: forgets a card that's gone and a choice picked again.
export function clearedIn(wallet: Wallet | null) {
  for (const [cardId, days] of cleared) {
    const card = cards.get(cardId)
    const held = wallet?.cards.find((c) => c.id === cardId)
    if (!card || !held) {
      cleared.delete(cardId)
      continue
    }
    for (const [choiceId, day] of days)
      if (
        [held.chosen, held.next_chosen].some(
          (set) =>
            set?.period === pickPeriod(card, day) && set.picks[choiceId],
        )
      )
        days.delete(choiceId)
  }
}
