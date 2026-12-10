// For `yarn smoke:pack` and `yarn smoke:mcpb`: the offer date line a packed
// build should print for a card its checks/sources.json covers, the first card
// whose offer a check saw after its review with quotes unchanged since.
import { loadCatalog, loadChecks } from '../src/data/load.ts'
import { offerChecked } from '../src/engine/checked.ts'
import { offerAsOfText } from '../src/engine/next-card-text.ts'
import { inEffect, localToday } from '../src/engine/periods.ts'

export async function checkedOffer(
  file: string,
): Promise<{ cardId: string; text: string }> {
  const checks = await loadChecks(file)
  if (checks === undefined) throw new Error(`${file} is missing`)
  const catalog = { ...(await loadCatalog()), checks }
  const today = localToday()
  for (const card of catalog.cards) {
    const offer = card.welcome_offer
    if (!offer || !inEffect(offer, today) || card.requires_membership) continue
    const { day, by } = offerChecked(card, catalog)
    if (by === 'review') continue
    return {
      cardId: card.id,
      text: offerAsOfText({
        validTo: null,
        lastVerified: card.last_verified,
        checked: day,
        checkedBy: by,
      }),
    }
  }
  throw new Error(`${file} has no card whose offer check still applies`)
}
