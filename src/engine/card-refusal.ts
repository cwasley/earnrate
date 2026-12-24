// Whether a bank likely won't open a card for this person, which some
// banks' terms say in place of refusing only its bonus. Node-free.
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { bonusEligibility } from './repeat-bonus.ts'
import { listed, monthYear, shortCardName } from './text.ts'

export type CardRefusal = {
  // "Chase likely won't open this card while you have your IHG One Rewards."
  text: string
  cardIds: string[] // the cards in the way: this one, once had, or others
  from: string | null // YYYY-MM the bank's wait ends, when known
}

const CARD_WORDS =
  /available to you if you do not have|\bnot (available to|for)( either \(i\))? current cardmembers|\bcard (is not|may not be) available to/i
const RULES = new Set(['repeat', 'not_with', 'welcome_offer'])

// No field says whether a rule is about the card or its bonus, so the bank's
// words on file decide. Words that don't say it's the card count as the
// bonus. tests/card-refusal.test.ts lists every card read as refusing.
export const refusesCard = (card: Card): boolean =>
  [
    card.welcome_offer?.note ?? '',
    ...card.evidence.filter((e) => RULES.has(e.rule)).map((e) => e.quote),
  ].some((words) => CARD_WORDS.test(words))

// Null for a card the person has, and where a month is missing.
export function cardRefusal(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  today: string,
): CardRefusal | null {
  const card = catalog.cards.find((c) => c.id === cardId)
  const offer = card?.welcome_offer
  if (
    card === undefined ||
    offer === undefined ||
    !refusesCard(card) ||
    wallet.cards.some((c) => c.id === cardId)
  )
    return null
  const issuer =
    catalog.issuers.find((i) => i.id === card.issuer)?.name ?? card.issuer
  const lead = `${issuer} likely won't open this card`
  const name = (id: string) => {
    const found = catalog.cards.find((c) => c.id === id)
    return found?.short_name ?? shortCardName(found?.name ?? id)
  }

  // Another bank's cards in `not_with` or `also` cost only the bonus
  // (Chase's Bonvoy cards name Amex's for that alone).
  const sameBank = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.issuer === card.issuer
  const held = wallet.cards.filter(
    (c) => offer.not_with?.includes(c.id) && sameBank(c.id),
  )
  if (held.length > 0)
    return {
      text: `${lead} while you have your ${listed(held.map((c) => c.checkout_label ?? name(c.id)))}.`,
      cardIds: held.map((c) => c.id),
      from: null,
    }

  const family = [cardId, ...(offer.repeat?.also ?? [])].filter(sameBank)
  const ruling = (ids: string[]) =>
    bonusEligibility(
      catalog,
      {
        ...wallet,
        cards: wallet.cards.filter((c) => ids.includes(c.id)),
        past_cards: (wallet.past_cards ?? []).filter((c) => ids.includes(c.id)),
      },
      cardId,
      today,
    )
  const all = ruling(family)
  if (all?.state !== 'not-yet' && all?.state !== 'once-used') return null
  const cause =
    family.find((id) => {
      const one = ruling([id])
      return one?.state === all.state && one.from === all.from
    }) ?? cardId
  const until =
    all.from === null ? '' : ` before ${monthYear(`${all.from}-01`)}`
  return {
    text:
      cause === cardId
        ? `${lead} again${until}.`
        : `${lead}${until}, because of your ${name(cause)}${offer.repeat?.from === 'bonus' ? ' bonus' : ''}.`,
    cardIds: [cause],
    from: all.from,
  }
}
