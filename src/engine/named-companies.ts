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
import {
  merchantName,
  namedOnly,
  sentencesOf,
  type ListedRule,
} from './rule-text.ts'
import {
  bareRate,
  capitalize,
  categoryPhrase,
  listed,
  possessive,
  shortDate,
} from './text.ts'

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

// The last day of the rate a rule pays, for an answer that says when it
// ends: null for one that goes on at named companies.
export function rateEnd(
  card: Pick<Card, 'rules'> | undefined,
  ruleId: string | null,
): string | null {
  const rule = card?.rules.find((r) => r.id === ruleId)
  return card === undefined ||
    rule?.valid_to === undefined ||
    narrowedTo(card, rule).length > 0
    ? null
    : rule.valid_to
}

export type NamedElsewhere = { rule: Rule; rate: number }

// The rule that would earn more than `rate` on this kind of purchase at a
// company the bank names, when this isn't one of them or none is named.
export function namedElsewhere(
  card: Card,
  held: WalletCard,
  ctx: PurchaseContext,
  rate: number,
): NamedElsewhere | null {
  const namesThis = card.rules.some(
    (r) =>
      namedOnly(r) &&
      r.match.merchants?.some((id) => ctx.merchantIds.includes(id)),
  )
  if (namesThis) return null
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

const companiesOf = (catalog: Catalog, rules: Rule[]) =>
  listed(rules.map((r) => namedCompanies(catalog, r)))

const pickTerms = (r: Rule) =>
  JSON.stringify([
    r.match.choice,
    r.rate,
    r.cap,
    r.geography,
    r.channel,
    r.requires,
  ])

// A card's rules as a list shows them, one line for each kind of purchase: a
// rate about to be kept to named companies says from when, and the rule it
// ends with or starts with isn't a line of its own. Kinds of one pick that
// changed apart go on the pick's line.
export function listedRules(
  catalog: Catalog,
  card: Card,
  today: string,
): ListedRule[] {
  const limited = (rule: Rule, named: Rule[], from: string | null) => {
    const { valid_from: _, valid_to: __, ...rest } = rule
    const sure = named.filter((r) => r.unverified === undefined)
    const unsure = named.filter((r) => r.unverified !== undefined)
    const limits = [
      `${from === null ? 'only' : `from ${shortDate(from)}, only`} at ${companiesOf(catalog, sure)}`,
      ...(from === null && unsure.length > 0
        ? [`not yet confirmed at ${companiesOf(catalog, unsure)}`]
        : []),
    ]
    return {
      ...rest,
      ids: [...new Set([rule, ...sure].map((r) => r.id))],
      limits,
    }
  }
  const out: ListedRule[] = []
  for (const rule of card.rules) {
    const next = narrowedTo(card, rule)
    const wide = card.rules.find((r) => narrowedTo(card, r).includes(rule))
    if (next.length > 0) {
      if ((rule.valid_to ?? '') >= today)
        out.push(limited(rule, next, next[0]?.valid_from ?? null))
    } else if (wide === undefined) out.push(rule)
    else if ((wide.valid_to ?? '') < today && rule.unverified === undefined)
      out.push(limited(rule, narrowedTo(card, wide), null))
  }
  return out.flatMap((rule): ListedRule[] => {
    const into = (r: ListedRule) =>
      out.find(
        (o) =>
          r.limits !== undefined &&
          o.limits === undefined &&
          r.match.choice !== undefined &&
          o.valid_from === undefined &&
          o.valid_to === undefined &&
          pickTerms(o) === pickTerms(r),
      )
    if (into(rule) !== undefined) return []
    const parts = out.filter((r) => into(r) === rule)
    if (parts.length === 0) return [rule]
    const all = [rule, ...parts]
    const excluded = (kind: 'categories' | 'merchants') =>
      all.flatMap((r) => r.exclude?.[kind] ?? [])
    return [
      {
        ...rule,
        match: {
          ...rule.match,
          categories: all.flatMap((r) => r.match.categories ?? []),
        },
        exclude: {
          ...rule.exclude,
          categories: excluded('categories'),
          merchants: excluded('merchants'),
        },
        note: [...new Set(all.flatMap((r) => sentencesOf(r.note)))].join(' '),
        ids: all.flatMap((r) => r.ids ?? [r.id]),
        limits: parts.flatMap((r) =>
          (r.limits ?? []).map(
            (l) =>
              `${capitalize(listed((r.match.categories ?? []).map((c) => categoryPhrase(catalog, c))))}: ${l}`,
          ),
        ),
      },
    ]
  })
}
