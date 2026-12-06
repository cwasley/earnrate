import { describe, expect, test } from 'vitest'
import { recapFees } from '../site/statement/recap-fees.ts'

describe("the year recap's fees", () => {
  test("a year of files carries each card's full fee", () => {
    expect(recapFees('2025-01-01', '2025-12-31', [325, 95])).toBe(420)
  })

  test('a shorter span carries its share of the fees', () => {
    expect(recapFees('2025-01-01', '2025-06-30', [365])).toBe(181)
  })

  test('cards with no fee carry none', () => {
    expect(recapFees('2025-01-01', '2025-12-31', [0, 0])).toBe(0)
  })
})
