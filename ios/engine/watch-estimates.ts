import { money } from '../../src/engine/text.ts'

// One typical purchase, in whole dollars, that the Watch offers as
// "Typical estimate · $X" in place of the exact amount: a single ticket,
// never a monthly budget, and counted only once the phone confirms it or
// matches it to an exact purchase. Keyed by kind of place or category id,
// or `merchant:<id>`. Anything else has no ticket. Approved by Collin
// 2026-12-18; recheck yearly or when TYPICAL_MONTHLY_SPEND changes.
export const WATCH_TICKETS: Readonly<Record<string, number>> = {
  // Kroger card average $47.58 (Advan, May 2021), raised for prices since.
  'grocery.supermarket': 60,
  // McDonald's $10.92 and Olive Garden $51.84 (Advan, May 2021), blended.
  dining: 30,
  // McDonald's card average $10.92 (Advan, May 2021), raised for prices.
  'dining.fast_food': 15,
  // Starbucks $12.78 (Advan, May 2021) rounded down: it includes food.
  'dining.fast_food|Coffee shop': 10,
  // NACS 2025: 8.4 gallons at $3.10; Shell $24.53 (Advan, May 2021).
  gas: 25,
  // CVS $28.12 and Walgreens $28.86 (Advan, May 2021), rounded down.
  drugstore: 25,
  // Numerator 2025: about $3,213 over 33 trips.
  'merchant:costco': 100,
}

export type TicketRoute = {
  kind: string | null // a kind of place's key, when the row is one
  category: string
  merchantId: string | null
  abroad: boolean
}

// The ticket for a row, in cents: the store's own, else its kind's, else
// its category's (a Here store uses its category's). Abroad the amount is
// in another currency, so there's none.
export function watchTicket(route: TicketRoute): number | null {
  if (route.abroad) return null
  const keys = [
    route.merchantId === null ? null : `merchant:${route.merchantId}`,
    route.kind,
    route.category,
  ]
  for (const key of keys)
    if (key !== null && Object.hasOwn(WATCH_TICKETS, key))
      return (WATCH_TICKETS[key] ?? 0) * 100
  return null
}

export const watchEstimateText = (cents: number) =>
  `Typical estimate · ${money(cents / 100)}`
