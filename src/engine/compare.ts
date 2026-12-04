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

// Fewer businesses take American Express and Discover than Visa and
// Mastercard. Among cards that earn the same, the one more places take
// comes first, before any fixed order.
const NARROW_NETWORKS: readonly string[] = ['amex', 'discover']

export const takenFewerPlaces = (network: string): boolean =>
  NARROW_NETWORKS.includes(network)

// Negative when `a` is taken at more places than `b`.
export const byAcceptance = (a: string, b: string): number =>
  Number(takenFewerPlaces(a)) - Number(takenFewerPlaces(b))
