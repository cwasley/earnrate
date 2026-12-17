// What Costco itself adds to a Costco Travel booking, beside the card
// answer: the Executive membership's reward and when the booking's Digital
// Costco Shop Card comes, from data/costco-travel.yaml. Which cards Costco
// Travel takes is the merchant's own `accepts`. Pure and Node-free.
import type { Catalog } from '../schema/catalog.ts'
import { listed, money } from './text.ts'

export type CostcoTravelLines = {
  // The person said they're an Executive member.
  executive: boolean
  reward: string
  shopCard: string
}

export function costcoTravelLines(
  catalog: Catalog,
  merchantId: string | null,
  memberships: readonly string[],
): CostcoTravelLines | null {
  const terms = catalog.costcoTravel
  if (!terms || merchantId !== terms.merchant) return null
  const r = terms.executive_reward
  const executive = memberships.includes(r.membership)
  const who = executive
    ? 'Your Executive membership also earns'
    : 'Executive members also earn'
  return {
    executive,
    // `not_on` names the exclusions a cruise has, not all of Costco's.
    reward: `${who} Costco's ${String(r.rate)}% reward on qualifying charges after the trip, up to ${money(r.cap)} a year. Not on ${listed([...r.not_on, 'some other charges'], 'or')}.`,
    shopCard: `If your booking comes with a Digital Costco Shop Card, it's emailed about ${String(terms.shop_card_days)} days after the trip starts.`,
  }
}
