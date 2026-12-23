import type { Card } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { earnText } from './text.ts'
import { travelSiteOf } from './travel-sites.ts'
import type { RankedCard } from './types.ts'
import { oneRate } from './wallet-report.ts'
import { wherePhrase } from './wallet-summary.ts'

// The rule that earned a ranked card's rate, in a few words: "4x Amex
// Membership Rewards at supermarkets", or "2% cash back on everything".
export function shortReason(
  catalog: Catalog,
  card: Card,
  r: Pick<RankedCard, 'matchedRule' | 'currency' | 'through' | 'nothingOn'>,
  today: string,
): string {
  if (r.nothingOn !== undefined) return `Nothing on ${r.nothingOn}`
  const rule = card.rules.find((x) => x.id === r.matchedRule)
  // Through a travel site the rule names every booking the site pays on;
  // the one asked about is enough, and the reminder under it names the site.
  if (rule !== undefined && r.through) {
    const what = travelSiteOf(catalog, r.through.merchantId)?.what
    return `${earnText(catalog, rule.rate, r.currency)} ${what ? `on ${what}` : `at ${r.through.site}`}`
  }
  if (rule !== undefined)
    return `${earnText(catalog, rule.rate, r.currency)} ${wherePhrase(catalog, card, [rule])}`
  const base = earnText(catalog, card.base_rate, r.currency)
  return oneRate(catalog, card, today)
    ? `${base} on everything`
    : `${base} on everything else`
}
