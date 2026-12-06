import { daysBetween } from '../../src/engine/periods.ts'
import { roundCents } from '../../src/engine/text.ts'
import { feeShare } from '../../src/import/best-cards.ts'

// The annual fees of the cards used, for the days the file covers. Worked
// out from the file's own span, not the every-card check, so the recap's
// caption is right from its first paint.
export function recapFees(from: string, to: string, fees: number[]): number {
  const days = from === '' ? 0 : daysBetween(from, to) + 1
  return roundCents(fees.reduce((sum, fee) => sum + feeShare(fee, days), 0))
}
