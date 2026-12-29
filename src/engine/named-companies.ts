import type { Card, Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { EPSILON } from './compare.ts'
import {
  categoryMatches,
  evaluateCard,
  unpickedUpgrade,
  type PurchaseContext,
} from './evaluate.ts'
import { addDays, inEffect } from './periods.ts'
import { merchantName } from './rule-text.ts'
import { bareRate, categoryPhrase, listed, possessive } from './text.ts'

// A rate paid on one kind of purchase, and there only at the companies the
// bank names (Amex Business Gold's wireless rate from February 17, 2027): a
// rule whose match has both categories and merchants. Its `what` is the
// bank's own list of companies.

export const namedOnly = (rule: Pick<Rule, 'match'>): boolean =>
  (rule.match.categories?.length ?? 0) > 0 &&
  (rule.match.merchants?.length ?? 0) > 0

const samePurchases = (a: Rule, b: Rule) =>
  a.rate === b.rate &&
  a.match.choice === b.match.choice &&
  JSON.stringify(a.match.categories) === JSON.stringify(b.match.categories)

// The rules that take over from this one the day after it ends, at the same
// rate but only at named companies; none for any other rule.
export const narrowedTo = (card: Pick<Card, 'rules'>, rule: Rule): Rule[] =>
  rule.valid_to === undefined || namedOnly(rule)
    ? []
    : card.rules.filter(
        (r) =>
          namedOnly(r) &&
          r.valid_from === addDays(rule.valid_to ?? '', 1) &&
          samePurchases(r, rule),
      )

export type NamedElsewhere = { rule: Rule; rate: number }

// The rule that would earn more than `rate` on this kind of purchase at a
// company the bank names, when this isn't one of them or none is named.
export function namedElsewhere(
  card: Card,
  held: WalletCard,
  ctx: PurchaseContext,
  rate: number,
): NamedElsewhere | null {
  let best: NamedElsewhere | null = null
  for (const rule of card.rules) {
    const [company] = rule.match.merchants ?? []
    if (
      company === undefined ||
      !namedOnly(rule) ||
      rule.unverified !== undefined ||
      !inEffect(rule, ctx.date) ||
      !(rule.match.categories ?? []).some((c) =>
        categoryMatches(c, ctx.category),
      )
    )
      continue
    const there = { ...ctx, merchantIds: [company] }
    const { best: now } = evaluateCard(card, held, there)
    const found =
      now.rule === rule
        ? now.rate
        : (unpickedUpgrade(card, held, there, now.rate)?.rate ?? 0)
    if (found > (best?.rate ?? rate) + EPSILON) best = { rule, rate: found }
  }
  return best
}

export const namedCompanies = (catalog: Catalog, rule: Rule): string =>
  rule.what ??
  listed((rule.match.merchants ?? []).map((id) => merchantName(catalog, id)))

// "Amex Business Gold's 4x on cell phone service counts only at Verizon, …"
export const namedOnlyText = (
  catalog: Catalog,
  card: Pick<Card, 'currency'>,
  name: string,
  rule: Rule,
): string =>
  `${possessive(name)} ${bareRate(rule.rate, card.currency)} on ${listed((rule.match.categories ?? []).map((c) => categoryPhrase(catalog, c)))} counts only at ${namedCompanies(catalog, rule)}.`
