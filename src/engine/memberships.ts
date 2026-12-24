import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Membership } from '../schema/membership.ts'
import { inEffect } from './periods.ts'
import {
  bareRate,
  capitalize,
  choiceName,
  costsBelowZero,
  listed,
  money,
  pct,
  withArticle,
  words,
} from './text.ts'

export type MembershipCost = {
  id: string
  name: string // "Costco membership"
  annualFee: number
  cardIds: string[] // the cards that need it
}

export function membership(
  catalog: Catalog,
  id: string,
): Membership | undefined {
  return catalog.memberships.find((m) => m.id === id)
}

export function membershipName(catalog: Catalog, id: string): string {
  return membership(catalog, id)?.name ?? words(id)
}

// What a ranked card earns with a membership the ranking didn't assume,
// best first: "5% with Amazon Prime", or "Up to 5.25% with BofA Rewards
// Premier" when more than one would raise it.
export function membershipUpgradeText(
  catalog: Catalog,
  upgrades: readonly { membership: string; effectiveReturnPct: number }[],
): string | null {
  const best = upgrades[0]
  if (best === undefined) return null
  const name = membershipName(catalog, best.membership)
  if (costsBelowZero(best.effectiveReturnPct))
    return `Costs ${upgrades.length > 1 ? 'as little as ' : ''}${pct(-best.effectiveReturnPct)} with ${name}`
  return `${upgrades.length > 1 ? 'Up to ' : ''}${pct(best.effectiveReturnPct)} with ${name}`
}

// Beside a rate a saved membership gives: "with your BofA Rewards Preferred
// Plus tier". A member rate never shows without it. A tier of a group reads
// as one, without its bracketed qualifier, which would sit beside the rate's
// own brackets: "with your U.S. Bank Smartly Earning Bonus, 50% tier".
export const withYour = (catalog: Catalog, id: string) => {
  const m = membership(catalog, id)
  const name = membershipName(catalog, id).replace(/\s*\([^)]*\)$/, '')
  return `with your ${m?.group !== undefined && !/\btier\b/.test(name) ? `${name} tier` : name}`
}

// A category choice's rate for a sentence about the pick: its own name
// ("3%"), or the rate a membership the person has pays on it in place of
// the card's own ("3.75%") with `withYour` for it. `has` is
// effectiveMemberships'.
export function pickRate(
  catalog: Catalog,
  card: Card,
  choiceId: string,
  has: readonly string[],
  today: string,
): { rate: string; withYour: string | null } {
  const on = card.rules.filter(
    (r) => r.match.choice === choiceId && inEffect(r, today),
  )
  const own = Math.max(
    0,
    ...on
      .filter((r) => r.requires?.membership === undefined)
      .map((r) => r.rate),
  )
  const tier = on
    .filter(
      (r) =>
        r.requires?.membership !== undefined &&
        has.includes(r.requires.membership) &&
        r.rate > own,
    )
    .sort((a, b) => b.rate - a.rate)[0]
  const member = tier?.requires?.membership
  return tier === undefined || member === undefined
    ? { rate: choiceName(choiceId), withYour: null }
    : {
        rate: bareRate(tier.rate, card.currency),
        withYour: withYour(catalog, member),
      }
}

// A row whose rate needs a membership: "With your BofA Rewards Preferred
// Plus."
export const withYourText = (catalog: Catalog, id: string) =>
  `${capitalize(withYour(catalog, id))}.`

// The membership a card's rate here needs: its matched rule's, else the one
// the card itself needs (Costco Anywhere). Null for neither.
export function rowMembership(
  catalog: Catalog,
  cardId: string | null,
  ruleId: string | null,
): string | null {
  const card = catalog.cards.find((c) => c.id === cardId)
  return (
    card?.rules.find((r) => r.id === ruleId)?.requires?.membership ??
    card?.requires_membership ??
    null
  )
}

// Of the memberships a person has, the ones the needed ones stand for: the
// same, or another tier of one.
export function membershipsThatCount(
  catalog: Catalog,
  held: readonly string[],
  needed: readonly string[],
): string[] {
  return held.filter((m) =>
    needed.some((n) => n === m || sameGroup(catalog, m, n)),
  )
}

// Tiers of one membership: holding one, the others in its group aren't
// missing (BofA Preferred Rewards).
export function sameGroup(catalog: Catalog, a: string, b: string): boolean {
  const group = membership(catalog, a)?.group
  return group !== undefined && group === membership(catalog, b)?.group
}

// The same for a membership that raises a card's rate only at stores another
// one's members shop at (Sam's Club Plus at Sam's Club). Kept per catalog:
// simulations ask thousands of times.
const upperTiersOf = new WeakMap<Catalog, [upper: string, basic: string][]>()

function upperTiers(catalog: Catalog) {
  const found =
    upperTiersOf.get(catalog) ??
    catalog.cards.flatMap((card) =>
      card.rules.flatMap(({ match, requires }) => {
        const upper = requires?.membership
        const at = match.merchants ?? []
        return upper === undefined || at.length === 0
          ? []
          : catalog.memberships
              .filter((m) => at.every((id) => m.members_shop_at.includes(id)))
              .map((m): [string, string] => [upper, m.id])
      }),
    )
  upperTiersOf.set(catalog, found)
  return found
}

// The memberships a person has: the ones they've said, plus the one each of
// their cards can't be held without (a Costco membership for Costco
// Anywhere). Gates a rule's `requires.membership` as well as fees. Only the
// person's own cards (or those named for an answer) belong in `cardIds`.
export function effectiveMemberships(
  catalog: Catalog,
  memberships: string[],
  cardIds: string[],
): string[] {
  const out = new Set(memberships)
  for (const card of catalog.cards) {
    const id = card.requires_membership
    if (id !== undefined && cardIds.includes(card.id)) out.add(id)
  }
  // Costco Travel's reward is for Executive members, who shop there, so
  // they hold the membership that does. Read from the data, since a new
  // membership field would stop installed iPhone apps reading releases.
  const travel = catalog.costcoTravel
  if (travel && out.has(travel.executive_reward.membership))
    for (const m of catalog.memberships)
      if (m.members_shop_at.includes(travel.merchant)) out.add(m.id)
  if (out.size > 0)
    for (const [upper, basic] of upperTiers(catalog))
      if (out.has(upper)) out.add(basic)
  return [...out]
}

// Memberships the person already pays for: the ones they've said, the ones a
// card they hold needs, and the ones their spending shows (only members shop
// at Costco).
export function paidMemberships(
  catalog: Catalog,
  {
    memberships,
    heldCards = [],
    merchantIds = [],
  }: {
    memberships: string[]
    heldCards?: string[]
    merchantIds?: (string | null)[]
  },
): Set<string> {
  const paid = new Set(effectiveMemberships(catalog, memberships, heldCards))
  for (const m of catalog.memberships)
    if (m.members_shop_at.some((id) => merchantIds.includes(id))) paid.add(m.id)
  return paid
}

// What these cards' memberships add, once each, leaving out the paid ones.
export function membershipCosts(
  catalog: Catalog,
  cards: Card[],
  paid: Set<string>,
): MembershipCost[] {
  const costs = new Map<string, MembershipCost>()
  for (const card of cards) {
    const m =
      card.requires_membership === undefined
        ? undefined
        : membership(catalog, card.requires_membership)
    if (!m || paid.has(m.id)) continue
    const cost = costs.get(m.id) ?? {
      id: m.id,
      name: m.name,
      annualFee: m.annual_fee ?? 0,
      cardIds: [],
    }
    cost.cardIds.push(card.id)
    costs.set(m.id, cost)
  }
  return [...costs.values()]
}

// "a Costco membership ($65 a year)"
export function membershipText(catalog: Catalog, id: string): string {
  const m = membership(catalog, id)
  const name = withArticle(m?.name ?? words(id))
  return m?.annual_fee === undefined || m.annual_fee === 0
    ? name
    : `${name} (${money(m.annual_fee)} a year)`
}

// The card's membership as a condition, unless it's paid for.
export function membershipNeeded(
  catalog: Catalog,
  card: Card,
  paid: Set<string>,
): string[] {
  const id = card.requires_membership
  return id !== undefined && !paid.has(id)
    ? [`Needs ${membershipText(catalog, id)}.`]
    : []
}

// The membership a card can't be had without, unless the person has it.
// When every card is ranked, such a card ranks apart, named after the
// ranking: most people can't get it.
export function missingMembership(
  card: Pick<Card, 'requires_membership'>,
  has: Set<string>,
): string | null {
  const id = card.requires_membership
  return id !== undefined && !has.has(id) ? id : null
}

// The members-only results that would have placed among the first `n` of
// `ranked`; `better` is negative when its first argument ranks higher.
export function placedAmong<T, U>(
  membersOnly: T[],
  ranked: U[],
  n: number,
  better: (a: T, b: U) => number,
): T[] {
  const last = ranked[n - 1]
  return membersOnly.filter((m) => last === undefined || better(m, last) < 0)
}

export const NO_MEMBERSHIPS =
  "No memberships like Amazon Prime. A card's rate with one is named under it, and cards that need one are listed on their own."

// The memberships an answer counted, as its assumptions say them. From the
// person's own cards, none needs no note on where the others went.
export function membershipsAssumed(
  catalog: Catalog,
  ids: string[],
  own = false,
): string {
  if (ids.length === 0)
    return own ? 'No memberships like Amazon Prime.' : NO_MEMBERSHIPS
  return `Assumes these memberships: ${listed(ids.map((m) => membershipName(catalog, m)))}.`
}

// "With a Verizon wireless or Fios account, Verizon Visa Card earns 4%."
// One line per membership, in the order first named; each text is a clause
// with its verb.
export function ifMemberLines(
  catalog: Catalog,
  items: { membership: string; text: string }[],
): string[] {
  const grouped = new Map<string, string[]>()
  for (const { membership: id, text } of items) {
    const texts = grouped.get(id) ?? []
    if (!texts.includes(text)) texts.push(text)
    grouped.set(id, texts)
  }
  return [...grouped].map(
    ([id, texts]) =>
      `With ${withArticle(membershipName(catalog, id))}, ${texts.join('; ')}.`,
  )
}

// The site's checkbox for a membership: its own question, or, for one a
// card needs, "I have a Verizon wireless or Fios account".
export function askText(catalog: Catalog, m: Membership): string | null {
  if (m.ask !== undefined) return m.ask
  return catalog.cards.some((c) => c.requires_membership === m.id)
    ? `I have ${withArticle(m.name)}`
    : null
}

// Tiers of one membership as one menu, named for what the tiers share:
// "BofA Rewards tier" with Member, Preferred Plus, Preferred Honors and
// Premier.
export function tierGroups(
  catalog: Catalog,
): { group: string; label: string; tiers: { id: string; name: string }[] }[] {
  return [...new Set(catalog.memberships.flatMap((m) => m.group ?? []))].map(
    (group) => {
      const tiers = catalog.memberships.filter((m) => m.group === group)
      const names = tiers.map((m) => m.name)
      const words = names[0]?.split(' ') ?? []
      let shared = 0
      while (
        shared < words.length - 1 &&
        names.every((n) => n.split(' ')[shared] === words[shared])
      )
        shared++
      const prefix = words.slice(0, shared).join(' ').replace(/,$/, '')
      return {
        group,
        label: `${prefix} tier`,
        tiers: tiers.map((m) => ({
          id: m.id,
          name: m.name.slice(prefix.length).replace(/^,/, '').trim(),
        })),
      }
    },
  )
}
