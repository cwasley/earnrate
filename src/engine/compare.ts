// Returns closer than this are equal: floating-point noise, not a difference.
export const EPSILON = 1e-9

// Dollar amounts closer than half a cent print the same.
export const HALF_CENT = 0.005

// A card close to the best one: within a percentage point, and at least
// three quarters of its rate. Answers and cheat sheets mention a welcome
// bonus card when it's this close.
export function isClose(own: number, best: number): boolean {
  return best - own <= 1 && own >= best * 0.75
}

// A fee card's year against the best no-fee card is "about even" only when
// the difference rounds to under this many dollars, either way, as well as
// passing isClose (Collin's call, 2026-12-09).
export const ABOUT_EVEN_DOLLARS = 25

export const aboutEvenGap = (net: number) =>
  Math.round(Math.abs(net)) < ABOUT_EVEN_DOLLARS

// Fewer businesses take American Express and Discover than Visa and
// Mastercard. Among cards that earn the same, the one more places take
// comes first, before any fixed order.
const NARROW_NETWORKS: readonly string[] = ['amex', 'discover']

export const takenFewerPlaces = (network: string): boolean =>
  NARROW_NETWORKS.includes(network)

// Negative when `a` is taken at more places than `b`.
export const byAcceptance = (a: string, b: string): number =>
  Number(takenFewerPlaces(a)) - Number(takenFewerPlaces(b))

// What ranking two cards for one purchase needs to know of each.
export type Earning = {
  returnPct: number
  upside: number // the return at the top of its points' value range
  rateReturnPct: number // the card's own rate, without a credit
  capped: boolean
  network: string
  // Earned only through the card's own travel site.
  site?: boolean
  // On a purchase a protection applies to (a phone bill, a car rental): how
  // well the card is covered there, lower first (`coverRanks` in
  // protections.ts). Absent for a card with none on file and for any other
  // purchase.
  cover?: number
}

const UNCOVERED = 9

// Negative when `a` ranks first: the higher return, then a rate booked
// direct over one that needs a travel site, the card better covered on a
// purchase a protection applies to, points that can be worth more, the
// better own rate (a checkout credit can cover the whole purchase), an
// uncapped rate, and the card more businesses take. Zero when only a fixed
// order is left, which the caller supplies.
export function byEarning(a: Earning, b: Earning): number {
  const byReturn = b.returnPct - a.returnPct
  if (Math.abs(byReturn) > EPSILON) return byReturn
  if (Boolean(a.site) !== Boolean(b.site)) return a.site ? 1 : -1
  const byCover = (a.cover ?? UNCOVERED) - (b.cover ?? UNCOVERED)
  if (byCover !== 0) return byCover
  const byUpside = b.upside - a.upside
  if (Math.abs(byUpside) > EPSILON) return byUpside
  const byRate = b.rateReturnPct - a.rateReturnPct
  if (Math.abs(byRate) > EPSILON) return byRate
  if (a.capped !== b.capped) return a.capped ? 1 : -1
  return byAcceptance(a.network, b.network)
}
