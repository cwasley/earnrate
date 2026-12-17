import { activationCondition, type Requirements } from '../engine/explore.ts'
import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'

// Card names, fees and requirements as earnrate.dev and its static search
// pages show them. Node-free: the site bundles it.

import { notBackdatedNote } from '../engine/dated-actions.ts'
import { membershipName, membershipText } from '../engine/memberships.ts'
import { localToday } from '../engine/periods.ts'
import { pickName } from '../engine/rule-text.ts'
import {
  activationClosed,
  CAP_PERIODS,
  capSentence,
  earnText,
  PICK_ADJECTIVES,
  PICK_PERIODS,
  pickCondition,
  shortCardName,
  shortDate,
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

  // The same conditions as one clause after a rate: " if you pick it as a
  // quarterly category, up to $2,000 a quarter". Null when one has no short
  // form that says as much, so the caller gives requirementLines instead.
  function requirementClause(
    cardId: string,
    r: Requirements,
    until: string | null = null,
    topic: string | null = null,
  ): string | null {
    const card = cards.get(cardId)
    if (!card || r.membership !== null) return null
    if (r.pick && r.activation !== null) return null
    const parts: string[] = []
    if (r.pick) {
      if (r.pick.automatic || r.pick.options.length !== 1) return null
      const when = PICK_ADJECTIVES[r.pick.period]
      const name = pickName(
        catalog,
        card,
        r.pick.choice,
        r.pick.options[0] ?? '',
      )
      // "it" reads as the page's own topic, so name a pick that doesn't
      // contain it (transit is picked as ground transportation).
      const it =
        topic === null ||
        topic
          .toLowerCase()
          .split(/\W+/)
          .some((w) => w.length >= 3 && name.toLowerCase().includes(w))
          ? 'it'
          : name
      parts.push(
        ` if you pick ${it} as a ${when === '' ? '' : `${when} `}category`,
      )
    }
    if (r.activation !== null) {
      const rule = card.rules.find((x) => x.id === r.activation)
      if (!rule || rule.activate_from !== undefined) return null
      if (activationClosed(rule, today())) return null
      const by =
        rule.activate_by === undefined ? null : shortDate(rule.activate_by)
      const issuer = issuerName(catalog, card.issuer)
      const deadline = by === null || by === until ? '' : ` by ${by}`
      parts.push(
        notBackdatedNote(catalog, card, rule.rate) === null
          ? ` if you activate it with ${issuer}${deadline}`
          : ` after activating it with ${issuer}${deadline}`,
      )
    }
    if (r.cap)
      parts.push(
        `, up to ${wholeDollars(r.cap.amount)} ${CAP_PERIODS[r.cap.period]}`,
      )
    if (until !== null) parts.push(`, through ${until}`)
    return parts.join('')
  }

  const memberName = (id: string) => membershipName(catalog, id)

  return {
    cards,
    shortName,
    feeLabel,
    requirementLines,
    requirementClause,
    membershipName: memberName,
    issuerName: (id: string) => issuerName(catalog, id),
  }
}
