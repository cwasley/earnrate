import {
  tracksUse,
  type CreditChoice,
  type CreditState,
} from '../../src/engine/credits.ts'
import { creditSetup } from '../../src/engine/checkout.ts'
import {
  enrollCreditRow,
  listed,
  type CreditSetup,
} from '../../src/engine/text.ts'
import { issuerName } from '../../src/format/card-text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// "Remember to enroll in Grubhub and Resy with American Express.": the
// credits marked used that pay only once enrolled. Marked used and enrolled
// are one mark, so it reminds rather than tells. Null when there are none.
export function enrollLine(
  catalog: Catalog,
  cardId: string,
  choices: CreditChoice[],
): string | null {
  const names = choices
    .filter((c) => c.enroll && c.answer === 'used')
    .map((c) => c.name)
  const card = catalog.cards.find((c) => c.id === cardId)
  if (names.length === 0 || !card) return null
  return `Remember to enroll in ${listed(names)} with ${issuerName(catalog, card.issuer)}.`
}

// Settings opened from To do's Enroll or Activate, in To do's words:
// "Enroll in Dunkin' and Resy credits with American Express, then tap the
// ones you use." A listed credit (an airline to choose) is set up on the
// issuer's site and gets no line. Null once each is answered.
export function enrollAsk(
  catalog: Catalog,
  cardId: string,
  choices: CreditChoice[],
  ids: readonly string[],
): string | null {
  const card = catalog.cards.find((c) => c.id === cardId)
  if (!card) return null
  const groups = new Map<string, { setup: CreditSetup; names: string[] }>()
  for (const c of choices) {
    if (!ids.includes(c.id) || !c.enroll || c.answer !== null) continue
    if (card.credits.find((x) => x.id === c.id)?.listed) continue
    const setup = creditSetup(catalog, cardId, c.id)
    const key = `${setup.verb} ${setup.with ?? ''}`
    const group = groups.get(key) ?? { setup, names: [] }
    group.names.push(c.name)
    groups.set(key, group)
  }
  if (groups.size === 0) return null
  const steps = [...groups.values()].map(({ setup, names }) => {
    const named = `${listed(names)} ${names.length === 1 ? 'credit' : 'credits'}`
    const step = enrollCreditRow(named, setup).text
    return setup.with === null
      ? `${step} with ${issuerName(catalog, card.issuer)}`
      : step
  })
  return `${steps.join('. ')}, then tap the ones you use.`
}

// Settings' "Used so far" box: for a credit marked used whose use is kept.
// One that pays a subscription billed to the card pays in full each period.
export const usedSoFarShown = (c: CreditState) =>
  !c.skipped &&
  (c.credit.enroll ? c.enrolled : c.confirmed) &&
  tracksUse(c.credit)
