import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { bonusMerchantQualifies, bonusStatus } from './bonus.ts'
import { money, shortCardName, shortDate } from './text.ts'
import type { MerchantResolution, Recommendation } from './types.ts'

// For an answer from cards named in a conversation, which counts nothing
// saved about them: the welcome bonus in progress on one of them in the saved
// wallet that this purchase would count toward, in a line. Of several, the one
// with the most to spend a day. Null when there's none. The pick never moves.
// "In progress" is about today, whatever day the purchase is dated.
export function savedBonusNote(
  catalog: Catalog,
  saved: Pick<Wallet, 'valuations' | 'memberships'> & {
    heldCards: WalletCard[]
  },
  rec: Pick<Recommendation, 'decision' | 'ranked' | 'bonus'>,
  purchase: { date: string },
  merchant: MerchantResolution,
  today: string,
): string | null {
  if (rec.decision === null || rec.bonus !== null) return null
  const wallet: Wallet = {
    valuations: saved.valuations,
    memberships: saved.memberships,
    cards: saved.heldCards,
  }
  const open = saved.heldCards.flatMap((held) => {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (
      !card ||
      !rec.ranked.some((r) => r.cardId === held.id) ||
      !bonusMerchantQualifies(catalog, held.id, merchant)
    )
      return []
    const status = bonusStatus(catalog, wallet, held, purchase.date)
    if (
      status?.state !== 'open' ||
      status.remaining === null ||
      status.deadline === null ||
      purchase.date < status.opened ||
      today < status.opened ||
      today > status.deadline
    )
      return []
    return [
      {
        id: held.id,
        name: held.checkout_label ?? shortCardName(card.name),
        toGo: `${money(status.remaining)} more by ${shortDate(status.deadline)}`,
        pace: status.remaining / Math.max(1, status.daysLeft ?? 1),
      },
    ]
  })
  const [first] = open.sort((a, b) => b.pace - a.pace)
  if (first === undefined) return null
  return first.id === rec.ranked[0]?.cardId
    ? `Your saved ${first.name} has a welcome bonus in progress (${first.toGo}).`
    : `Your saved wallet has a welcome bonus in progress on ${first.name} (${first.toGo}), which this pick doesn't count.`
}
