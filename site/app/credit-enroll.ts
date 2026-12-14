import {
  tracksUse,
  type CreditChoice,
  type CreditState,
} from '../../src/engine/credits.ts'
import { creditSetup } from '../../src/engine/checkout.ts'
import {
  enrollCreditRow,
  listed,
  setUpReminder,
  type CreditSetup,
} from '../../src/engine/text.ts'
import { issuerName } from '../../src/format/card-text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// "Remember to activate DashPass for DoorDash and DoorDash groceries.": the
// credits marked used that pay only once set up, in the issuer's word. Marked
// used and set up are one mark, so it reminds rather than tells. Null when
// there are none.
export function enrollLine(
  catalog: Catalog,
  cardId: string,
  choices: CreditChoice[],
): string | null {
  const card = catalog.cards.find((c) => c.id === cardId)
  if (!card) return null
  const groups = bySetup(
    catalog,
    cardId,
    choices.filter((c) => c.enroll && c.answer === 'used'),
  )
  if (groups.length === 0) return null
  return setUpReminder(groups, issuerName(catalog, card.issuer))
}

const bySetup = (catalog: Catalog, cardId: string, choices: CreditChoice[]) => {
  const groups = new Map<string, { setup: CreditSetup; names: string[] }>()
  for (const c of choices) {
    const setup = creditSetup(catalog, cardId, c.id)
    const key = `${setup.verb} ${setup.with ?? ''}`
    const group = groups.get(key) ?? { setup, names: [] }
    group.names.push(c.name)
    groups.set(key, group)
  }
  return [...groups.values()]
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
  const groups = bySetup(
    catalog,
    cardId,
    choices.filter(
      (c) =>
        ids.includes(c.id) &&
        c.enroll &&
        c.answer === null &&
        card.credits.find((x) => x.id === c.id)?.listed === undefined,
    ),
  )
  if (groups.length === 0) return null
  const steps = groups.map(({ setup, names }) => {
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
