import { activationCondition, type Requirements } from '../engine/explore.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'

// Card names, fees and requirements as earnrate.dev and its static search
// pages show them. Node-free: the site bundles it.

import { membershipName, membershipText } from '../engine/memberships.ts'
import { localToday } from '../engine/periods.ts'
import { pickName } from '../engine/rule-text.ts'
import {
  capSentence,
  earnText,
  PICK_PERIODS,
  pickCondition,
  shortCardName,
  wholeDollars,
  words,
} from '../engine/text.ts'

// An issuer's name as people know it, from data/issuers.yaml.
export const issuerName = (catalog: Catalog, id: string) =>
  catalog.issuers.find((i) => i.id === id)?.name ?? id

export function cardText(catalog: Catalog, today: () => string = localToday) {
  const cards = new Map<string, Card>(catalog.cards.map((c) => [c.id, c]))

  const shortName = (id: string) => shortCardName(cards.get(id)?.name ?? id)

  // `membership: false` leaves out a membership the card needs, for lists
  // whose own conditions say it only when it applies.
  function feeLabel(id: string, { membership = true } = {}): string {
    const card = cards.get(id)
    const m = membership ? card?.requires_membership : undefined
    const needs = m === undefined ? '' : `; needs ${membershipText(catalog, m)}`
    const fee = card?.annual_fee
    if (fee === undefined) return 'Annual fee not on file'
    if (fee === 0) return `No annual fee${needs}`
    const first = card?.first_year_fee
    if (first !== undefined && first !== fee)
      return `${wholeDollars(fee)} a year (${first === 0 ? 'waived' : wholeDollars(first)} the first year)${needs}`
    return `${wholeDollars(fee)} a year${needs}`
  }

  // `until` is the last day a time-limited rate applies, already formatted.
  function requirementLines(
    cardId: string,
    r: Requirements,
    until: string | null = null,
  ): string[] {
    const lines: string[] = []
    const card = cards.get(cardId)
    const picks = (options: string[], choice: string) =>
      options
        .map((o) => (card ? pickName(catalog, card, choice, o) : words(o)))
        .join(' or ')
    if (r.pick)
      lines.push(
        r.pick.automatic
          ? pickCondition(
              {
                pick:
                  card?.choices.find((c) => c.id === r.pick?.choice)?.pick ?? 1,
                ...r.pick,
              },
              picks(r.pick.options, r.pick.choice),
              '',
            )
          : `Pick ${picks(r.pick.options, r.pick.choice)} as a bonus category (${PICK_PERIODS[r.pick.period]})`,
      )
    if (r.activation !== null && card)
      lines.push(activationCondition(catalog, card, r.activation, today()))
    if (r.membership !== null)
      lines.push(`With ${membershipName(catalog, r.membership)}`)
    if (until !== null) lines.push(`This rate runs through ${until}`)
    if (r.cap)
      lines.push(
        capSentence(r.cap, earnText(catalog, r.cap.thenRate, r.cap.currency)),
      )
    return lines
  }

  const memberName = (id: string) => membershipName(catalog, id)

  return {
    cards,
    shortName,
    feeLabel,
    requirementLines,
    membershipName: memberName,
    issuerName: (id: string) => issuerName(catalog, id),
  }
}
