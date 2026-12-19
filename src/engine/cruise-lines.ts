import type { Catalog } from '../schema/catalog.ts'
import type { CruiseLine } from '../schema/cruise-lines.ts'

export type OnboardBilling =
  // One currency on every sailing.
  | { kind: 'one'; currency: string }
  // By itinerary, in the line's own words; `where: null` is the currency
  // on any other sailing.
  | {
      kind: 'by-itinerary'
      currencies: { currency: string; where: string[] | null }[]
    }
  // Each ship's own currency, which the line doesn't list.
  | { kind: 'ship' }

export type OnboardAccount = {
  line: string
  billing: OnboardBilling | null
  charged: CruiseLine['charged'] | null
  hold: CruiseLine['hold'] | null
  // Where the bill's currency comes from: the line's page and its words.
  billingSources: { url: string; quote: string }[]
}

// What data/cruise-lines.yaml has on a cruise line's onboard account, or
// null for a line it doesn't list. A fact the line doesn't state is null.
export function onboardAccount(
  catalog: Catalog,
  line: string,
): OnboardAccount | null {
  const entry = catalog.cruiseLines?.find((l) => l.line === line)
  if (entry === undefined) return null
  return {
    line,
    billing: billingOf(entry),
    charged: entry.charged ?? null,
    hold: entry.hold ?? null,
    billingSources: entry.evidence
      .filter(
        (e) => e.rule.startsWith('billed_in.') || e.rule === 'ship_currency',
      )
      .map(({ url, quote }) => ({ url, quote })),
  }
}

function billingOf(entry: CruiseLine): OnboardBilling | null {
  if (entry.ship_currency) return { kind: 'ship' }
  const billed = entry.billed_in ?? []
  const only = billed[0]
  if (only === undefined) return null
  if (billed.length === 1 && only.where === undefined)
    return { kind: 'one', currency: only.currency }
  return {
    kind: 'by-itinerary',
    currencies: billed.map((b) => ({
      currency: b.currency,
      where: b.where ?? null,
    })),
  }
}
